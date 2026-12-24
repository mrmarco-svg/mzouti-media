import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getYouTubeVideo, YouTubeInputError, YouTubeApiError } from './youtube.js';
import { platforms } from './platforms.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const config = {
  port: Number(process.env.PORT || 8080),
  host: process.env.HOST || '0.0.0.0',
  apiKey: process.env.YOUTUBE_API_KEY || '',
  logLevel: process.env.LOG_LEVEL || 'info',
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 30),
  rateLimitWindow: process.env.RATE_LIMIT_WINDOW || '1 minute'
};

export function buildServer({ youtubeApiKey = config.apiKey, fetchImpl = fetch } = {}) {
  const app = Fastify({ logger: { level: config.logLevel }, bodyLimit: 16 * 1024 });
  app.register(helmet, { contentSecurityPolicy: false });
  app.register(rateLimit, { max: config.rateLimitMax, timeWindow: config.rateLimitWindow });

  app.get('/', async (_request, reply) => {
    const html = await readFile(path.join(__dirname, '../public/index.html'), 'utf8');
    return reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-store').send(html);
  });

  app.get('/manus-routes.json', async (_request, reply) => {
    const manifest = await readFile(path.join(__dirname, '../public/manus-routes.json'), 'utf8');
    return reply.type('application/json; charset=utf-8').header('Cache-Control', 'no-store').send(manifest);
  });

  app.get('/health', async () => ({
    success: true,
    service: 'mzouti-media',
    status: 'alive',
    version: '0.2.1',
    active_platforms: platforms.filter(platform => platform.enabled).map(platform => platform.id)
  }));

  app.get('/api/v1/platforms', async () => ({
    success: true,
    data: platforms
  }));

  app.get('/api/v1/youtube/video', async (request, reply) => {
    const input = typeof request.query?.url === 'string' ? request.query.url : '';
    try {
      const data = await getYouTubeVideo(input, youtubeApiKey, fetchImpl);
      return { success: true, data };
    } catch (error) {
      if (error instanceof YouTubeInputError || error instanceof YouTubeApiError) {
        return reply.code(error.statusCode).send({
          success: false,
          error: { code: error.code, message: error.message }
        });
      }
      request.log.error({ err: error }, 'Unexpected YouTube connector error');
      return reply.code(500).send({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Erreur interne.' } });
    }
  });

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
