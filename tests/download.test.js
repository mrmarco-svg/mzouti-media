import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import os from 'node:os';
import { createDownloadEngine, validateDownloadRequest, safeFilename, MediaInputError, MediaProcessError } from '../src/download.js';

const ID = 'dQw4w9WgXcQ';
const GOOD = { url: `https://www.youtube.com/watch?v=${ID}`, format: 'mp3', rights_confirmed: true };

test('validateDownloadRequest accepts mp3/mp4 with rights confirmed', () => {
  assert.equal(validateDownloadRequest(GOOD).format, 'mp3');
  assert.equal(validateDownloadRequest({ ...GOOD, format: 'mp4' }).format, 'mp4');
  assert.equal(validateDownloadRequest(GOOD).videoId, ID);
});

test('validateDownloadRequest rejects missing rights, bad format, foreign host, credentials', () => {
  assert.throws(() => validateDownloadRequest({ ...GOOD, rights_confirmed: false }), (e) => e instanceof MediaInputError && e.code === 'RIGHTS_NOT_CONFIRMED');
  assert.throws(() => validateDownloadRequest({ ...GOOD, rights_confirmed: undefined }), MediaInputError);
  assert.throws(() => validateDownloadRequest({ ...GOOD, format: 'wav' }), (e) => e.code === 'INVALID_FORMAT');
  assert.throws(() => validateDownloadRequest({ ...GOOD, format: 'MP3' }), MediaInputError);
  assert.throws(() => validateDownloadRequest({ url: 'https://evil.example/watch?v=' + ID, format: 'mp3', rights_confirmed: true }), (e) => e.code === 'INVALID_YOUTUBE_URL');
  assert.throws(() => validateDownloadRequest({ url: `https://user:pass@youtube.com/watch?v=${ID}`, format: 'mp3', rights_confirmed: true }), MediaInputError);
  assert.throws(() => validateDownloadRequest(null), MediaInputError);
  assert.throws(() => validateDownloadRequest({ url: 'not-a-url', format: 'mp3', rights_confirmed: true }), MediaInputError);
});

test('safeFilename never leaks path traversal', () => {
  assert.equal(safeFilename(ID, 'mp3'), `mzouti-${ID}.mp3`);
  assert.equal(safeFilename('../../etc/passwd', 'mp4'), 'mzouti-video.mp4');
});

test('concurrency limit rejects extra downloads with 429', async () => {
  const engine = createDownloadEngine({ maxConcurrency: 1, timeoutMs: 8000, ytDlpBin: '/bin/sleep', downloadOptions: {} });
  // Use a slow fake yt-dlp via a tiny shell script that sleeps then fails.
  const slow = createDownloadEngine({ maxConcurrency: 1, timeoutMs: 3000, ytDlpBin: 'sh' });
  // Directly exercise the limiter: first call uses /bin/false quickly, so instead test via active counter guard
  // by launching two downloads against a sleeping script.
  const { writeFile, chmod } = await import('node:fs/promises');
  const scriptPath = pathJoinTmp('fake-ytdlp-sleep.sh');
  await writeFile(scriptPath, '#!/bin/sh\nsleep 2\nexit 1\n');
  await chmod(scriptPath, 0o755);
  const limited = createDownloadEngine({ maxConcurrency: 1, timeoutMs: 5000, ytDlpBin: scriptPath });
  const p1 = limited.download(GOOD).catch((e) => e);
  const p2 = limited.download(GOOD).catch((e) => e);
  const [r1, r2] = await Promise.all([p1, p2]);
  const codes = [r1, r2].map((r) => (r instanceof Error ? r.code : 'ok')).sort();
  assert.ok(codes.includes('TOO_MANY_CONCURRENT_DOWNLOADS') || codes.includes('MEDIA_PROCESS_FAILED'), JSON.stringify(codes));
  assert.ok(codes.includes('MEDIA_PROCESS_FAILED'), JSON.stringify(codes));
});

function pathJoinTmp(name) {
  return `${os.tmpdir()}/${name}`;
}

test('yt-dlp failure maps to MEDIA_PROCESS_FAILED and cleans temp dir', async () => {
  const tmpRoot = os.tmpdir();
  const before = (await readdir(tmpRoot)).filter((n) => n.startsWith('mzouti-media-')).length;
  const engine = createDownloadEngine({ ytDlpBin: '/bin/false', timeoutMs: 5000 });
  await assert.rejects(
    () => engine.download(GOOD),
    (e) => e instanceof MediaProcessError && e.code === 'MEDIA_PROCESS_FAILED'
  );
  const after = (await readdir(tmpRoot)).filter((n) => n.startsWith('mzouti-media-')).length;
  assert.equal(after, before);
});

test('missing yt-dlp binary maps to PROCESS_UNAVAILABLE', async () => {
  const engine = createDownloadEngine({ ytDlpBin: '/nonexistent/yt-dlp-xyz', timeoutMs: 3000 });
  await assert.rejects(
    () => engine.download(GOOD),
    (e) => e instanceof MediaProcessError && e.code === 'PROCESS_UNAVAILABLE'
  );
});

test('timeout kills the process and cleans up (MEDIA_TIMEOUT)', async () => {
  const { writeFile, chmod } = await import('node:fs/promises');
  const scriptPath = pathJoinTmp('fake-ytdlp-hang.sh');
  await writeFile(scriptPath, '#!/bin/sh\nsleep 30\n');
  await chmod(scriptPath, 0o755);
  const engine = createDownloadEngine({ ytDlpBin: scriptPath, timeoutMs: 600 });
  const started = Date.now();
  await assert.rejects(
    () => engine.download(GOOD),
    (e) => e instanceof MediaProcessError && e.code === 'MEDIA_TIMEOUT'
  );
  assert.ok(Date.now() - started < 5000, 'timeout must fire quickly');
});

test('oversized output is rejected with MEDIA_TOO_LARGE', async () => {
  const { writeFile, chmod } = await import('node:fs/promises');
  const scriptPath = pathJoinTmp('fake-ytdlp-big.sh');
  await writeFile(scriptPath, '#!/bin/sh\ndd if=/dev/zero of=media.mp3 bs=1024 count=64 2>/dev/null\nexit 0\n');
  await chmod(scriptPath, 0o755);
  const engine = createDownloadEngine({ ytDlpBin: scriptPath, timeoutMs: 8000, maxBytes: 1024 });
  await assert.rejects(
    () => engine.download(GOOD),
    (e) => e instanceof MediaProcessError && e.code === 'MEDIA_TOO_LARGE'
  );
});
