import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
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
  const config = {
    ytDlpBin: options.ytDlpBin ?? process.env.YT_DLP_BIN ?? 'yt-dlp',
    ffmpegBin: options.ffmpegBin ?? process.env.FFMPEG_BIN ?? 'ffmpeg',
    timeoutMs: options.timeoutMs ?? Number(process.env.MEDIA_TIMEOUT_MS || 120000),
    maxBytes: options.maxBytes ?? Number(process.env.MEDIA_MAX_BYTES || 200 * 1024 * 1024),
    maxConcurrency: options.maxConcurrency ?? Number(process.env.MEDIA_MAX_CONCURRENCY || 2),
    maxDurationSeconds: options.maxDurationSeconds ?? Number(process.env.MEDIA_MAX_DURATION_SECONDS || 3600),
    tmpRoot: options.tmpRoot ?? process.env.MEDIA_TMP_DIR ?? os.tmpdir()
  };
  let active = 0;

  async function getInfo(inputUrl) {
    const { url, videoId } = validateInfoUrl(inputUrl);
    const dir = await mkdtemp(path.join(config.tmpRoot, 'mzouti-info-'));
    try {
      const args = [
        '--no-playlist', '--no-warnings', '--no-cookies', '--skip-download',
        '--extractor-args', 'youtube:player_client=web', '--js-runtimes', 'node',
        '--dump-single-json', '--match-filter', `duration <= ${config.maxDurationSeconds}`,
        '--', url
      ];
      const { stdout } = await runProcess(config.ytDlpBin, args, { timeoutMs: config.timeoutMs, cwd: dir });
      let info;
      try { info = JSON.parse(stdout); }
      catch {
        console.error(JSON.stringify({ level: 'error', msg: 'ytdlp_info_unparseable', stdoutHead: stdout.slice(0, 400) }));
        throw new MediaProcessError('Réponse yt-dlp illisible.');
      }
      return {
        platform: 'youtube',
        video_id: info.id ?? videoId,
        title: info.title ?? null,
        duration: typeof info.duration === 'number' ? info.duration : null,
        uploader: info.uploader ?? info.channel ?? null,
        is_live: Boolean(info.is_live),
        availability: info.availability ?? null,
        webpage_url: info.webpage_url ?? url
      };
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
        '--no-playlist', '--no-warnings', '--no-cookies', '--restrict-filenames',
        '--extractor-args', 'youtube:player_client=web', '--js-runtimes', 'node',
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
          '-f', 'bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/best[height<=1080]',
          '--merge-output-format', 'mp4',
          '--ffmpeg-location', config.ffmpegBin,
          '--match-filter', `duration <= ${config.maxDurationSeconds}`,
          '-o', outputTemplate, '--', url
        ];
      }
      await runProcess(config.ytDlpBin, args, { timeoutMs: config.timeoutMs, cwd: dir });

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
