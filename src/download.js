import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { access, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { extractYouTubeVideoId, YouTubeInputError } from './youtube.js';

export class MediaInputError extends Error {
  constructor(message, code = 'INVALID_MEDIA_REQUEST') {
    super(message);
    this.name = 'MediaInputError';
    this.code = code;
    this.statusCode = 400;
  }
}

export class MediaProcessError extends Error {
  constructor(message, statusCode = 502, code = 'MEDIA_PROCESS_FAILED') {
    super(message);
    this.name = 'MediaProcessError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const FORMATS = new Set(['mp3', 'mp4']);

export function validateDownloadRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new MediaInputError('Corps JSON invalide.');
  }
  const { url, format, rights_confirmed } = body;
  if (rights_confirmed !== true) {
    throw new MediaInputError(
      'La confirmation des droits (rights_confirmed=true) est requise.',
      'RIGHTS_NOT_CONFIRMED'
    );
  }
  if (typeof format !== 'string' || !FORMATS.has(format)) {
    throw new MediaInputError('Le format doit être "mp3" ou "mp4".', 'INVALID_FORMAT');
  }
  let videoId;
  try {
    videoId = extractYouTubeVideoId(url);
  } catch (error) {
    if (error instanceof YouTubeInputError) {
      throw new MediaInputError(error.message, 'INVALID_YOUTUBE_URL');
    }
    throw error;
  }
  return { url: `https://www.youtube.com/watch?v=${videoId}`, videoId, format };
}

export function safeFilename(videoId, format) {
  const id = /^[A-Za-z0-9_-]{11}$/.test(videoId) ? videoId : 'video';
  return `mzouti-${id}.${format}`;
}

const MIME_TYPES = { mp3: 'audio/mpeg', mp4: 'video/mp4' };

function runProcess(command, args, { timeoutMs, cwd, env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env, PYTHONUNBUFFERED: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      detached: true
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} }
    }, timeoutMs);

    const collect = (target, chunk) => {
      const text = chunk.toString('utf8');
      if (target === 'stdout' && stdout.length < 262144) stdout += text;
      if (target === 'stderr' && stderr.length < 65536) stderr += text;
    };
    child.stdout.on('data', (chunk) => collect('stdout', chunk));
    child.stderr.on('data', (chunk) => collect('stderr', chunk));
    child.on('error', () => {
      clearTimeout(timer);
      reject(new MediaProcessError(`Processus "${command}" introuvable ou non exécutable.`, 503, 'PROCESS_UNAVAILABLE'));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new MediaProcessError('Le traitement média a dépassé le délai autorisé.', 504, 'MEDIA_TIMEOUT'));
        return;
      }
      if (code !== 0) {
        // Journalisation structurée de la cause (aucun secret : ni clé, ni cookies).
        console.error(JSON.stringify({ level: 'error', msg: 'media_process_failed', command, code, stderrTail: stderr.slice(-1200) }));
        reject(new MediaProcessError('yt-dlp/FFmpeg a échoué sur ce média.', 502, 'MEDIA_PROCESS_FAILED'));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

export function createDownloadEngine(options = {}) {
  // yt-dlp exige un chemin (fichier ou répertoire) pour --ffmpeg-location :
  // un simple nom comme « ffmpeg » n'est pas résolu via le PATH et provoque
  // « ffmpeg not found » en post-traitement. On résout le chemin absolu.
  function resolveFfmpeg(bin) {
    if (path.isAbsolute(bin) || bin.includes(path.sep)) return bin;
    try { return execFileSync('which', [bin], { encoding: 'utf8' }).trim() || bin; }
    catch { return bin; }
  }
  const ffmpegPath = resolveFfmpeg(options.ffmpegBin ?? process.env.FFMPEG_BIN ?? 'ffmpeg');
  const config = {
    ytDlpBin: options.ytDlpBin ?? process.env.YT_DLP_BIN ?? 'yt-dlp',
    ffmpegBin: ffmpegPath,
    timeoutMs: options.timeoutMs ?? Number(process.env.MEDIA_TIMEOUT_MS || 120000),
    maxBytes: options.maxBytes ?? Number(process.env.MEDIA_MAX_BYTES || 200 * 1024 * 1024),
    maxConcurrency: options.maxConcurrency ?? Number(process.env.MEDIA_MAX_CONCURRENCY || 2),
    maxDurationSeconds: options.maxDurationSeconds ?? Number(process.env.MEDIA_MAX_DURATION_SECONDS || 3600),
    tmpRoot: options.tmpRoot ?? process.env.MEDIA_TMP_DIR ?? os.tmpdir(),
    // Cookies YouTube optionnels (fichier Netscape exporté d'un compte dédié).
    // Absent par défaut : le PO Token provider bgutil (Dockerfile) suffit
    // dans la plupart des cas. Ne jamais commiter ce fichier.
    cookiesFile: options.cookiesFile ?? process.env.YOUTUBE_COOKIES_FILE ?? '',
    fetchImpl: options.fetchImpl ?? fetch
  };
  let active = 0;

  // Stratégies de clients lecteur essayées dans l'ordre (recherche 2025-2026 :
  // rotation multi-clients + PO Token bgutil). Chaque stratégie est une liste
  // de clients passée en une seule fois à yt-dlp, qui choisit le premier
  // capable de fournir des formats.
  const PLAYER_STRATEGIES = [
    'web,android_vr,tv_downgraded',
    'android_vr,tv_downgraded',
    'web_creator,tv_downgraded,android_vr',
    'mweb,tv_downgraded,web',
    'tv,web_embedded',
    null
  ];

  function clientArgs(client) {
    return client ? ['--extractor-args', `youtube:player_client=${client}`] : [];
  }

  async function cookiesArgs() {
    const file = config.cookiesFile;
    if (!file) return [];
    try {
      await access(file);
      return ['--cookies', file];
    } catch {
      return [];
    }
  }

  // Arguments communs anti-blocage : IPv4 forcé (les plages IPv6 datacenter
  // sont plus souvent contestées), runtime JS Node, composants EJS distants
  // (requis par le provider PO Token récent) et cookies si configurés.
  async function baseArgs() {
    return [
      '-4', '--no-playlist', '--no-warnings', '--restrict-filenames',
      '--js-runtimes', 'node', '--remote-components', 'ejs:github',
      ...(await cookiesArgs())
    ];
  }

  async function runWithFallback(buildArgs, timeoutMs, cwd) {
    let lastError;
    for (const client of PLAYER_STRATEGIES) {
      try {
        return await runProcess(config.ytDlpBin, await buildArgs(client), { timeoutMs, cwd });
      } catch (error) {
        lastError = error;
        // Seuls les échecs de traitement méritent un autre client lecteur.
        if (!(error instanceof MediaProcessError) || error.code !== 'MEDIA_PROCESS_FAILED') throw error;
      }
    }
    throw lastError;
  }

  // Cache mémoire des infos (10 min) : évite de marteler YouTube avec les
  // mêmes URLs et stabilise l'analyse quand le bot-check est intermittent.
  const infoCache = new Map();
  const INFO_CACHE_TTL_MS = 10 * 60 * 1000;

  // Fallback métadonnées via l'API oEmbed officielle de YouTube : jamais
  // bloquée par le bot-check, mais ne fournit ni durée ni formats.
  async function fetchOEmbedInfo(url, videoId) {
    const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
    const response = await config.fetchImpl(endpoint, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new MediaProcessError('oEmbed YouTube indisponible.');
    const payload = await response.json();
    return {
      platform: 'youtube',
      video_id: videoId,
      title: payload.title ?? null,
      duration: null,
      uploader: payload.author_name ?? null,
      is_live: false,
      availability: null,
      webpage_url: url
    };
  }

  async function getInfo(inputUrl) {
    const { url, videoId } = validateInfoUrl(inputUrl);
    const cached = infoCache.get(videoId);
    if (cached && Date.now() - cached.at < INFO_CACHE_TTL_MS) return cached.data;
    const dir = await mkdtemp(path.join(config.tmpRoot, 'mzouti-info-'));
    try {
      // Le JSON complet (formats inclus) dépasse facilement les limites de
      // collecte stdout : on le fait écrire dans un fichier par yt-dlp puis
      // on le relit intégralement, sans aucune troncature.
      // yt-dlp ajoute son suffixe « .info.json » au template de sortie :
      // le fichier produit est donc retrouvé par scan du répertoire.
      const infoTemplate = path.join(dir, 'info');
      let data;
      try {
        await runWithFallback(
          async (client) => [
            ...(await baseArgs()), '--skip-download',
            ...clientArgs(client),
            '--write-info-json', '--no-simulate', '-o', infoTemplate,
            '--match-filter', `duration <= ${config.maxDurationSeconds}`,
            '--', url
          ],
          config.timeoutMs,
          dir
        );
        let info;
        let infoPath = null;
        try {
          const produced = (await readdir(dir)).filter((name) => name.endsWith('.info.json'));
          infoPath = produced.length ? path.join(dir, produced[0]) : null;
          if (!infoPath) throw new Error('Fichier info introuvable');
          info = JSON.parse(await readFile(infoPath, 'utf8'));
        }
        catch {
          console.error(JSON.stringify({ level: 'error', msg: 'ytdlp_info_unparseable', infoPath: infoPath ?? 'absent' }));
          throw new MediaProcessError('Réponse yt-dlp illisible.');
        }
        data = {
          platform: 'youtube',
          video_id: info.id ?? videoId,
          title: info.title ?? null,
          duration: typeof info.duration === 'number' ? info.duration : null,
          uploader: info.uploader ?? info.channel ?? null,
          is_live: Boolean(info.is_live),
          availability: info.availability ?? null,
          webpage_url: info.webpage_url ?? url
        };
      } catch (error) {
        // yt-dlp bloqué (bot-check) : on sert les métadonnées oEmbed plutôt
        // qu'une erreur, l'analyse reste possible pour l'utilisateur.
        if (error instanceof MediaProcessError && error.code === 'MEDIA_PROCESS_FAILED') {
          try {
            data = await fetchOEmbedInfo(url, videoId);
            console.error(JSON.stringify({ level: 'warn', msg: 'ytdlp_info_fallback_oembed', videoId }));
          } catch {
            throw error;
          }
        } else {
          throw error;
        }
      }
      infoCache.set(videoId, { at: Date.now(), data });
      return data;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function download(request) {
    const { url, videoId, format } = validateDownloadRequest(request);
    if (active >= config.maxConcurrency) {
      throw new MediaProcessError('Trop de téléchargements simultanés.', 429, 'TOO_MANY_CONCURRENT_DOWNLOADS');
    }
    active += 1;
    let dir;
    let released = false;
    const releaseSlot = () => {
      if (released) return;
      released = true;
      active = Math.max(0, active - 1);
    };

    try {
      // mkdtemp est volontairement dans le try : toute erreur libère le slot.
      dir = await mkdtemp(path.join(config.tmpRoot, 'mzouti-media-'));
      const outputTemplate = path.join(dir, 'media.%(ext)s');
      const common = [
        '--max-filesize', String(config.maxBytes)
      ];
      let args;
      if (format === 'mp3') {
        args = [
          ...common, '-x', '--audio-format', 'mp3', '--audio-quality', '0',
          '--ffmpeg-location', config.ffmpegBin,
          '--match-filter', `duration <= ${config.maxDurationSeconds}`,
          '-o', outputTemplate, '--', url
        ];
      } else {
        args = [
          ...common,
          '-f', 'bestvideo*[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo*[height<=1080]+bestaudio/best[height<=1080][ext=mp4]/best[height<=1080]/best',
          '--merge-output-format', 'mp4',
          '--ffmpeg-location', config.ffmpegBin,
          '--match-filter', `duration <= ${config.maxDurationSeconds}`,
          '-o', outputTemplate, '--', url
        ];
      }
      await runWithFallback(
        async (client) => [...(await baseArgs()), ...clientArgs(client), ...args],
        config.timeoutMs,
        dir
      );

      const files = await readdir(dir);
      const expectedExt = format === 'mp3' ? '.mp3' : '.mp4';
      const candidates = [];
      for (const file of files) {
        const fullPath = path.join(dir, file);
        const info = await stat(fullPath).catch(() => null);
        if (info?.isFile()) candidates.push({ file, fullPath, size: info.size });
      }
      const chosen = candidates.find((c) => c.file.toLowerCase().endsWith(expectedExt)) ?? candidates[0];
      if (!chosen) {
        throw new MediaProcessError('Aucun fichier média produit par yt-dlp/FFmpeg.');
      }
      // Contrôle final indispensable : --max-filesize est une limite préventive yt-dlp,
      // pas une garantie absolue pour les flux fragmentés ou dont la taille est inconnue.
      if (chosen.size > config.maxBytes) {
        throw new MediaProcessError('Le fichier dépasse la taille maximale autorisée.', 413, 'MEDIA_TOO_LARGE');
      }
      if (chosen.size === 0) {
        throw new MediaProcessError('Le fichier média produit est vide.');
      }
      return {
        filePath: chosen.fullPath,
        filename: safeFilename(videoId, format),
        mimeType: MIME_TYPES[format],
        size: chosen.size,
        cleanup: async () => {
          try {
            if (dir) await rm(dir, { recursive: true, force: true });
          } finally {
            releaseSlot();
          }
        }
      };
    } catch (error) {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
      releaseSlot();
      throw error;
    }
  }

  return {
    getInfo,
    download,
    get activeCount() { return active; },
    config
  };
}

function validateInfoUrl(inputUrl) {
  let videoId;
  try {
    videoId = extractYouTubeVideoId(inputUrl);
  } catch (error) {
    if (error instanceof YouTubeInputError) throw new MediaInputError(error.message, 'INVALID_YOUTUBE_URL');
    throw error;
  }
  return { url: `https://www.youtube.com/watch?v=${videoId}`, videoId };
}
