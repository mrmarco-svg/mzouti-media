import { timingSafeEqual } from 'node:crypto';

function toBuffer(value) {
  return Buffer.from(String(value), 'utf8');
}

export function isAuthorized(request, expectedSecret) {
  if (!expectedSecret || typeof expectedSecret !== 'string' || expectedSecret.length < 16) {
    return false;
  }
  const header = request.headers?.authorization;
  if (typeof header !== 'string') return false;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return false;
  const provided = match[1].trim();
  const a = toBuffer(provided);
  const b = toBuffer(expectedSecret);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function requireInternalAuth(expectedSecret) {
  return async (request, reply) => {
    if (!expectedSecret) {
      return reply.code(503).send({
        success: false,
        error: { code: 'INTERNAL_AUTH_NOT_CONFIGURED', message: 'Clé interne non configurée sur le serveur.' }
      });
    }
    if (!isAuthorized(request, expectedSecret)) {
      return reply.code(401).send({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentification requise.' }
      });
    }
  };
}
