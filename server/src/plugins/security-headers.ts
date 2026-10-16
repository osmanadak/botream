import fp from 'fastify-plugin';

/**
 * The web app's sources: its own scripts only (no inline script, no eval), inline styles (antd
 * writes them at run time), pictures and fonts from the app or data:/blob: URLs (screenshots,
 * Monaco's icon font), the API and the socket on the same origin, Monaco's worker, and blob:
 * frames (the Inbox shows PDF attachments in one). No other site may frame the app.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Swagger UI starts itself with an inline script; it is a developer page, off in production. */
const OWN_POLICY_PREFIXES = ['/api/docs'];

/**
 * Security headers on every response: the content security policy, no framing (clickjacking), no
 * MIME sniffing, no referrer to other sites, and HSTS on HTTPS requests. A route that sets its own
 * policy (the Inbox attachment) keeps it.
 */
export const securityHeadersPlugin = fp(
  async (app) => {
    app.addHook('onSend', async (request, reply, payload) => {
      if (!reply.hasHeader('content-security-policy') && !OWN_POLICY_PREFIXES.some((prefix) => request.url.startsWith(prefix))) {
        reply.header('content-security-policy', CONTENT_SECURITY_POLICY);
      }
      reply.header('x-frame-options', 'DENY');
      if (!reply.hasHeader('x-content-type-options')) reply.header('x-content-type-options', 'nosniff');
      reply.header('referrer-policy', 'same-origin');
      if (request.protocol === 'https') reply.header('strict-transport-security', 'max-age=15552000');
      return payload;
    });
  },
  { name: 'security-headers' },
);
