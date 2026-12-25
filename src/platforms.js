// MZOUTI Media is an internal multi-platform backend. Integrations are enabled one at a time.
// Only YouTube is active in this release; roadmap entries are not advertised as functional.
// Public access goes exclusively through MARCO-XMD1 (MEDIA_INTERNAL_API_KEY, server-to-server).
export const platforms = [
  { id: 'youtube', name: 'YouTube', status: 'active', enabled: true, phase: 1, capabilities: ['video-metadata', 'official-embed', 'media-download-internal', 'audio-mp3', 'video-mp4'] },
  { id: 'tiktok', name: 'TikTok', status: 'planned', enabled: false, phase: 2, capabilities: [] },
  { id: 'instagram', name: 'Instagram', status: 'planned', enabled: false, phase: 2, capabilities: [] },
  { id: 'facebook', name: 'Facebook', status: 'planned', enabled: false, phase: 2, capabilities: [] },
  { id: 'x', name: 'X', status: 'planned', enabled: false, phase: 2, capabilities: [] },
  { id: 'reddit', name: 'Reddit', status: 'planned', enabled: false, phase: 2, capabilities: [] },
  { id: 'pinterest', name: 'Pinterest', status: 'planned', enabled: false, phase: 2, capabilities: [] },
  { id: 'vimeo', name: 'Vimeo', status: 'planned', enabled: false, phase: 2, capabilities: [] },
  { id: 'dailymotion', name: 'Dailymotion', status: 'planned', enabled: false, phase: 2, capabilities: [] },
  { id: 'twitch', name: 'Twitch', status: 'planned', enabled: false, phase: 2, capabilities: [] },
  { id: 'soundcloud', name: 'SoundCloud', status: 'planned', enabled: false, phase: 2, capabilities: [] },
  { id: 'audiomack', name: 'Audiomack', status: 'planned', enabled: false, phase: 2, capabilities: [] },
  { id: 'telegram', name: 'Telegram', status: 'planned', enabled: false, phase: 2, capabilities: [] },
  { id: 'google-drive', name: 'Google Drive', status: 'planned', enabled: false, phase: 2, capabilities: [] },
  { id: 'dropbox', name: 'Dropbox', status: 'planned', enabled: false, phase: 2, capabilities: [] }
];
