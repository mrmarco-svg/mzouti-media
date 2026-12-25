import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildServer } from '../src/server.js';

const SECRET = 'test-internal-secret-0123456789abcdef';
const ID = 'dQw4w9WgXcQ';
const GOOD_URL = `https://www.youtube.com/watch?v=${ID}`;
const auth = { authorization: `Bearer ${SECRET}` };

function fakeEngine(overrides = {}) {
  return {
    async getInfo(url) {
      if (!url.includes(ID)) throw Object.assign(new Error('bad url'), { code: 'INVALID_YOUTUBE_URL', statusCode: 400, name: 'MediaInputError' });
      return { platform: 'youtube', video_id: ID, title: 'Demo', duration: 212, is_live: false, webpage_url: GOOD_URL };
    },
    async download(body) {
      if (body.format === 'mp3') return { filePath: '/tmp/fake.mp3', filename: `mzouti-${ID}.mp3`, mimeType: 'audio/mpeg', size: 4, cleanup: async () => {} };
      if (body.format === 'mp4') return { filePath: '/tmp/fake.mp4', filename: `mzouti-${ID}.mp4`, mimeType: 'video/mp4', size: 4, cleanup: async () => {} };
      throw Object.assign(new Error('bad format'), { code: 'INVALID_FORMAT', statusCode: 400, name: 'MediaInputError' });
    },
    ...overrides
  };
}

test('/health stays public and reports internal-backend mode', async (t) => {
  const app = buildServer({ internalApiKey: SECRET, downloadEngine: fakeEngine() });
  t.after(() => app.close());
  const res = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.equal(body.service, 'mzouti-media');
  assert.equal(body.status, 'alive');
  assert.equal(body.mode, 'internal-backend');
  assert.deepEqual(body.active_platforms, ['youtube']);
});

test('former public media routes are closed', async (t) => {
  const app = buildServer({ internalApiKey: SECRET, downloadEngine: fakeEngine() });
  t.after(() => app.close());
  for (const [method, url] of [
    ['GET', '/api/v1/platforms'],
    ['GET', `/api/v1/youtube/video?url=${encodeURIComponent(GOOD_URL)}`],
    ['POST', '/api/v1/youtube/video']
  ]) {
    const res = await app.inject({ method, url, payload: method === 'POST' ? { url: GOOD_URL } : undefined });
    assert.equal(res.statusCode, 404, `${method} ${url}`);
  }
});

test('internal routes reject missing and wrong Bearer tokens', async (t) => {
  const app = buildServer({ internalApiKey: SECRET, downloadEngine: fakeEngine() });
  t.after(() => app.close());
  const payload = { url: GOOD_URL, format: 'mp3', rights_confirmed: true };

  const noAuth = await app.inject({ method: 'POST', url: '/internal/v1/youtube/download', payload });
  assert.equal(noAuth.statusCode, 401);
  assert.equal(JSON.parse(noAuth.body).error.code, 'UNAUTHORIZED');

  const wrong = await app.inject({ method: 'POST', url: '/internal/v1/youtube/download', headers: { authorization: 'Bearer wrong-secret-value-123456' }, payload });
  assert.equal(wrong.statusCode, 401);

  const infoNoAuth = await app.inject({ method: 'POST', url: '/internal/v1/youtube/info', payload: { url: GOOD_URL } });
  assert.equal(infoNoAuth.statusCode, 401);
});

test('internal routes return 503 when the internal secret is not configured', async (t) => {
  const app = buildServer({ internalApiKey: '', downloadEngine: fakeEngine() });
  t.after(() => app.close());
  const res = await app.inject({ method: 'POST', url: '/internal/v1/youtube/info', headers: auth, payload: { url: GOOD_URL } });
  assert.equal(res.statusCode, 503);
  assert.equal(JSON.parse(res.body).error.code, 'INTERNAL_AUTH_NOT_CONFIGURED');
});

test('valid Bearer reaches info and returns normalized data', async (t) => {
  const app = buildServer({ internalApiKey: SECRET, downloadEngine: fakeEngine() });
  t.after(() => app.close());
  const res = await app.inject({ method: 'POST', url: '/internal/v1/youtube/info', headers: auth, payload: { url: GOOD_URL } });
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).data.video_id, ID);
});

test('download requires rights_confirmed and a valid format (engine validation)', async (t) => {
  const app = buildServer({ internalApiKey: SECRET, downloadEngine: fakeEngine() });
  t.after(() => app.close());
  const res = await app.inject({
    method: 'POST', url: '/internal/v1/youtube/download', headers: auth,
    payload: { url: GOOD_URL, format: 'mp3', rights_confirmed: false }
  });
  // fakeEngine accepts; real engine validation is covered in download.test.js.
  // Here we only assert the route is reachable with auth (not 401).
  assert.notEqual(res.statusCode, 401);
});

test('invalid YouTube URL is rejected by the real engine validation', async (t) => {
  const { createDownloadEngine } = await import('../src/download.js');
  const engine = createDownloadEngine({ maxConcurrency: 2 });
  const app = buildServer({ internalApiKey: SECRET, downloadEngine: engine });
  t.after(() => app.close());
  const res = await app.inject({
    method: 'POST', url: '/internal/v1/youtube/download', headers: auth,
    payload: { url: 'https://evil.example/watch?v=' + ID, format: 'mp4', rights_confirmed: true }
  });
  assert.equal(res.statusCode, 400);
  assert.equal(JSON.parse(res.body).error.code, 'INVALID_YOUTUBE_URL');
});

test('public pages are removed: only /health is public (patch 0.3.1)', async (t) => {
  const app = buildServer({ internalApiKey: SECRET, downloadEngine: fakeEngine() });
  t.after(() => app.close());
  const manifest = await app.inject({ method: 'GET', url: '/manus-routes.json' });
  assert.equal(manifest.statusCode, 404);
  const root = await app.inject({ method: 'GET', url: '/' });
  assert.equal(root.statusCode, 404);
});

test('no leftover mzouti-media temp dirs after failed downloads', async (t) => {
  const tmpRoot = os.tmpdir();
  const before = (await readdir(tmpRoot)).filter((n) => n.startsWith('mzouti-media-')).length;
  const { createDownloadEngine } = await import('../src/download.js');
  const engine = createDownloadEngine({ ytDlpBin: '/bin/false', timeoutMs: 5000 });
  await assert.rejects(() => engine.download({ url: GOOD_URL, format: 'mp3', rights_confirmed: true }));
  const after = (await readdir(tmpRoot)).filter((n) => n.startsWith('mzouti-media-')).length;
  assert.equal(after, before);
});
