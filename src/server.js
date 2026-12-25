import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { platforms } from './platforms.js';
import { requireInternalAuth } from './auth.js';
import { createDownloadEngine, MediaInputError, MediaProcessError } from './download.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const config = {
  port: Number(process.env.PORT || 8080),
  host: process.env.HOST || '0.0.0.0',
  internalApiKey: process.env.MEDIA_INTERNAL_API_KEY || '',
  logLevel: process.env.LOG_LEVEL || 'info',
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 30),
  rateLimitWindow: process.env.RATE_LIMIT_WINDOW || '1 minute'
};

function sendError(reply, error) {
  return reply.code(error.statusCode || 500).send({
    success: false,
    error: { code: error.code || 'INTERNAL_ERROR', message: error.message || 'Erreur interne.' }
  });
}

export function buildServer(options = {}) {
  const internalApiKey = options.internalApiKey ?? config.internalApiKey;
  const engine = options.downloadEngine ?? createDownloadEngine(options.downloadOptions ?? {});

  const app = Fastify({
    logger: { level: config.logLevel },
    bodyLimit: 64 * 1024
  });
  app.register(helmet, { contentSecurityPolicy: false });
  app.register(rateLimit, { max: config.rateLimitMax, timeWindow: config.rateLimitWindow });

  // Public health check only (Railway / monitors). No media route is public.
  app.get('/health', async () => ({
    success: true,
    service: 'mzouti-media',
    status: 'alive',
    version: '0.3.0',
    mode: 'internal-backend',
    active_platforms: platforms.filter((platform) => platform.enabled).map((platform) => platform.id)
  }));

  app.get('/', async (_request, reply) => {
    const html = await readFile(path.join(__dirname, '../public/index.html'), 'utf8');
    return reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-store').send(html);
  });

  app.get('/manus-routes.json', async (_request, reply) => {
    const manifest = await readFile(path.join(__dirname, '../public/manus-routes.json'), 'utf8');
    return reply.type('application/json; charset=utf-8').header('Cache-Control', 'no-store').send(manifest);
  });

  const authGuard = requireInternalAuth(internalApiKey);

  app.post('/internal/v1/youtube/info', { preHandler: authGuard }, async (request, reply) => {
    try {
      const url = typeof request.body?.url === 'string' ? request.body.url : '';
      const data = await engine.getInfo(url);
      return { success: true, data };
    } catch (error) {
      if (error instanceof MediaInputError || error instanceof MediaProcessError) {
        return sendError(reply, error);
      }
      request.log.error({ err: error }, 'Unexpected internal YouTube info error');
      return reply.code(500).send({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Erreur interne.' } });
    }
  });

  app.post('/internal/v1/youtube/download', { preHandler: authGuard }, async (request, reply) => {
    let result;
    try {
      result = await engine.download(request.body ?? {});
    } catch (error) {
      if (error instanceof MediaInputError || error instanceof MediaProcessError) {
        return sendError(reply, error);
      }
      request.log.error({ err: error }, 'Unexpected internal YouTube download error');
      return reply.code(500).send({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Erreur interne.' } });
    }

    const stream = createReadStream(result.filePath);
    let cleaned = false;
    const cleanupOnce = async () => {
      if (cleaned) return;
      cleaned = true;
      await result.cleanup().catch(() => {});
    };
    stream.on('close', cleanupOnce);
    stream.on('error', cleanupOnce);
    reply.raw.on('close', cleanupOnce);

    return reply
      .code(200)
      .type(result.mimeType)
      .header('Content-Length', String(result.size))
      .header('Content-Disposition', `attachment; filename="${result.filename}"`)
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .send(stream);
  });

  // Former public media endpoints stay closed (backend interne uniquement).
  const closedHandler = async (_request, reply) =>
    reply.code(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Route introuvable.' } });
  app.get('/api/v1/platforms', closedHandler);
  app.get('/api/v1/youtube/video', closedHandler);
  app.post('/api/v1/youtube/video', closedHandler);

  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = buildServer();
  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
  const shutdown = async () => { await app.close(); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
