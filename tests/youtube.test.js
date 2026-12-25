import test from 'node:test';
import assert from 'node:assert/strict';
import { extractYouTubeVideoId, getYouTubeVideo, YouTubeInputError, YouTubeApiError } from '../src/youtube.js';

const ID = 'dQw4w9WgXcQ';

test('extracts video ID from supported YouTube URL formats', () => {
  for (const url of [
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}?si=abc`,
    `https://m.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://youtube.com/live/${ID}`
  ]) assert.equal(extractYouTubeVideoId(url), ID);
});

test('rejects foreign hosts, malformed IDs and embedded credentials', () => {
  assert.throws(() => extractYouTubeVideoId('https://evil.example/watch?v=' + ID), YouTubeInputError);
  assert.throws(() => extractYouTubeVideoId('https://youtube.com/watch?v=bad'), YouTubeInputError);
  assert.throws(() => extractYouTubeVideoId(`https://user:pass@youtube.com/watch?v=${ID}`), YouTubeInputError);
  assert.throws(() => extractYouTubeVideoId('javascript:alert(1)'), YouTubeInputError);
});

test('does not call YouTube without a configured API key', async () => {
  await assert.rejects(() => getYouTubeVideo(`https://youtu.be/${ID}`, ''), error => error instanceof YouTubeApiError && error.statusCode === 503);
});

test('returns normalized metadata and declares internal-only download', async () => {
  const fakeFetch = async (url) => {
    assert.equal(new URL(url).searchParams.get('id'), ID);
    return new Response(JSON.stringify({ items: [{
      snippet: { title: 'Demo', channelTitle: 'Channel', channelId: 'UC123', publishedAt: '2026-01-01T00:00:00Z', thumbnails: { high: { url: 'https://i.ytimg.com/vi/demo/hqdefault.jpg' } } },
      contentDetails: { duration: 'PT3M20S', dimension: '2d', definition: 'hd' },
      status: { privacyStatus: 'public', embeddable: true }
    }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const data = await getYouTubeVideo(`https://youtu.be/${ID}`, 'test-key', fakeFetch);
  assert.equal(data.video_id, ID);
  assert.equal(data.title, 'Demo');
  assert.equal(data.capabilities.download, true);
  assert.equal(data.capabilities.download_access, 'internal-authenticated');
  assert.equal(data.capabilities.official_embed, true);
});

test('keeps MZOUTI Media multi-platform with YouTube as the first active integration', async () => {
  const { platforms } = await import('../src/platforms.js');
  const active = platforms.filter(platform => platform.enabled);
  assert.deepEqual(active.map(platform => platform.id), ['youtube']);
  assert.ok(platforms.some(platform => platform.id === 'tiktok' && platform.status === 'planned' && !platform.enabled));
  assert.ok(platforms.some(platform => platform.id === 'instagram' && platform.status === 'planned' && !platform.enabled));
  assert.ok(platforms.find(p => p.id === 'youtube').capabilities.includes('media-download-internal'));
});
