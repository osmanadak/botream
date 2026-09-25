import fp from 'fastify-plugin';
import type { FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { RoleName } from '@task1/shared';
import { AppError } from '../utils/errors.js';
import { verifyAccessToken, type AuthUser } from '../utils/jwt.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Marks a route as reachable without an access token. Everything else under /api is protected. */
    public?: boolean;
  }
  interface FastifyRequest {
    user: AuthUser | null;
  }
  interface FastifyInstance {
    requireRole: (...roles: RoleName[]) => preHandlerAsyncHookHandler;
  }
}

/** Returns the authenticated user, or throws 401. Use inside handlers of protected routes. */
export function requireUser(request: FastifyRequest): AuthUser {
  if (!request.user) throw AppError.unauthorized();
  return request.user;
}

function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : null;
}

export const authPlugin = fp(
  async (app, options: { accessSecret: string }) => {
    app.decorateRequest('user', null);

    // Default-deny: every matched /api route requires a valid access token unless marked public.
    app.addHook('onRequest', async (request) => {
      if (request.method === 'OPTIONS') return;
      if (!request.url.startsWith('/api/')) return;
      if (!request.routeOptions.url) return; // unmatched route → 404 handler
      if (request.routeOptions.config.public) return;

      const token = extractBearerToken(request.headers.authorization);
      const user = token ? verifyAccessToken(token, options.accessSecret) : null;
      if (!user) throw AppError.unauthorized('Invalid or expired access token');
      request.user = user;
    });

    app.decorate('requireRole', (...roles: RoleName[]): preHandlerAsyncHookHandler => {
      return async (request) => {
        const user = requireUser(request);
        if (!roles.includes(user.role)) throw AppError.forbidden();
      };
    });
  },
  { name: 'auth' },
);
