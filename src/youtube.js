const YOUTUBE_HOSTS = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com',
  'youtu.be', 'www.youtu.be', 'youtube-nocookie.com', 'www.youtube-nocookie.com'
]);
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

export function extractYouTubeVideoId(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > 2048) {
    throw new YouTubeInputError('URL YouTube manquante ou invalide.');
  }

  let url;
  try {
    url = new URL(input.trim());
  } catch {
    throw new YouTubeInputError('Entre une URL YouTube complète.');
  }

  if (!['https:', 'http:'].includes(url.protocol)) {
    throw new YouTubeInputError('Le protocole de cette URL n’est pas accepté.');
  }
  if (url.username || url.password) {
    throw new YouTubeInputError('Les identifiants intégrés à l’URL ne sont pas acceptés.');
  }
  if (!YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) {
    throw new YouTubeInputError('Cette URL ne provient pas de YouTube.');
  }

  let videoId = null;
  const host = url.hostname.toLowerCase();
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    videoId = url.pathname.split('/').filter(Boolean)[0] ?? null;
  } else {
    const parts = url.pathname.split('/').filter(Boolean);
    if (url.pathname === '/watch') videoId = url.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v'].includes(parts[0])) videoId = parts[1] ?? null;
  }

  if (!videoId || !VIDEO_ID_PATTERN.test(videoId)) {
    throw new YouTubeInputError('Impossible de trouver un identifiant de vidéo YouTube valide dans cette URL.');
  }
  return videoId;
}

export class YouTubeInputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'YouTubeInputError';
    this.code = 'INVALID_YOUTUBE_URL';
    this.statusCode = 400;
  }
}

export class YouTubeApiError extends Error {
  constructor(message, statusCode = 502, code = 'YOUTUBE_API_ERROR') {
    super(message);
    this.name = 'YouTubeApiError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export async function getYouTubeVideo(input, apiKey, fetchImpl = fetch) {
  const videoId = extractYouTubeVideoId(input);
  if (!apiKey) {
    throw new YouTubeApiError('La clé YouTube Data API n’est pas configurée sur le serveur.', 503, 'YOUTUBE_API_KEY_MISSING');
  }

  const endpoint = new URL('https://www.googleapis.com/youtube/v3/videos');
  endpoint.search = new URLSearchParams({
    part: 'snippet,contentDetails,status',
    id: videoId,
    key: apiKey
  }).toString();

  let response;
  try {
    response = await fetchImpl(endpoint, { method: 'GET', signal: AbortSignal.timeout(10000) });
  } catch {
    throw new YouTubeApiError('Impossible de joindre YouTube pour le moment. Réessaie plus tard.');
  }

  if (!response.ok) {
    // Do not expose Google's response body or the API key in public errors.
    if (response.status === 403) {
      throw new YouTubeApiError('YouTube a refusé la requête. Vérifie la clé API, son activation et son quota.', 502, 'YOUTUBE_API_FORBIDDEN');
    }
    if (response.status === 404) {
      throw new YouTubeApiError('YouTube ne répond pas correctement à cette requête.', 502);
    }
    throw new YouTubeApiError('Le service YouTube a renvoyé une erreur.', 502);
  }

  let payload;
  try { payload = await response.json(); }
  catch { throw new YouTubeApiError('Réponse YouTube illisible.'); }

  const item = payload?.items?.[0];
  if (!item) {
    throw new YouTubeApiError('Vidéo introuvable, privée, supprimée ou inaccessible avec cette API.', 404, 'YOUTUBE_VIDEO_UNAVAILABLE');
  }

  const snippet = item.snippet ?? {};
  const status = item.status ?? {};
  const details = item.contentDetails ?? {};
  const thumbnails = snippet.thumbnails ?? {};
  const thumbnail = thumbnails.maxres?.url ?? thumbnails.standard?.url ?? thumbnails.high?.url ?? thumbnails.medium?.url ?? thumbnails.default?.url ?? null;

  return {
    platform: 'youtube',
    video_id: videoId,
    title: snippet.title ?? null,
    description: snippet.description ?? null,
    channel_title: snippet.channelTitle ?? null,
    channel_id: snippet.channelId ?? null,
    published_at: snippet.publishedAt ?? null,
    duration: details.duration ?? null,
    dimension: details.dimension ?? null,
    definition: details.definition ?? null,
    privacy_status: status.privacyStatus ?? null,
    embeddable: status.embeddable ?? false,
    thumbnail_url: thumbnail,
    watch_url: `https://www.youtube.com/watch?v=${videoId}`,
    embed_url: `https://www.youtube-nocookie.com/embed/${videoId}`,
    capabilities: {
      metadata: true,
      official_embed: Boolean(status.embeddable),
      download: true,
      download_access: 'internal-authenticated',
      reason: 'Téléchargement réservé au backend interne via POST /internal/v1/youtube/download (Bearer MEDIA_INTERNAL_API_KEY, droits confirmés). Aucun accès public direct.'
    }
  };
}
