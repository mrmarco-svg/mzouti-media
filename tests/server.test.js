import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';

const VIDEO_URL = '/api/v1/youtube/video?url=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ';

test('serves the route manifest, health status, and platform registry over HTTP', async t => {
  const app = buildServer({ youtubeApiKey: '' });
  t.after(() => app.close());

  const [manifestResponse, healthResponse, platformsResponse] = await Promise.all([
    app.inject({ method: 'GET', url: '/manus-routes.json' }),
    app.inject({ method: 'GET', url: '/health' }),
    app.inject({ method: 'GET', url: '/api/v1/platforms' })
  ]);

  assert.equal(manifestResponse.statusCode, 200);
  assert.deepEqual(JSON.parse(manifestResponse.body), {
    routes: [{ path: '/', title: 'MZOUTI Media' }]
  });

  assert.equal(healthResponse.statusCode, 200);
  assert.equal(JSON.parse(healthResponse.body).service, 'mzouti-media');

  assert.equal(platformsResponse.statusCode, 200);
  const platforms = JSON.parse(platformsResponse.body).data;
  assert.deepEqual(platforms.filter(platform => platform.enabled).map(platform => platform.id), ['youtube']);
});

test('returns a safe configuration error when the YouTube API key is absent', async t => {
  const app = buildServer({ youtubeApiKey: '' });
  t.after(() => app.close());

  const response = await app.inject({ method: 'GET', url: VIDEO_URL });

  assert.equal(response.statusCode, 503);
  assert.deepEqual(JSON.parse(response.body), {
    success: false,
    error: {
      code: 'YOUTUBE_API_KEY_MISSING',
      message: 'La clé YouTube Data API n’est pas configurée sur le serveur.'
    }
  });
});
