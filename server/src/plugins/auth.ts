import fp from 'fastify-plugin';
import type { FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { Permission } from '@botream/shared';
import type { AccessService } from '../services/access-service.js';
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
    /** Allows the request when the user has any of the permissions (403 otherwise). */
    requirePermission: (...permissions: Permission[]) => preHandlerAsyncHookHandler;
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
  async (app, options: { accessSecret: string; access: AccessService }) => {
    app.decorateRequest('user', null);

    // Default-deny: every matched /api route requires a valid access token unless marked public.
    app.addHook('onRequest', async (request) => {
      if (request.method === 'OPTIONS') return;
      // Decided by the matched route, never by the raw URL: the router decodes the path first, so
      // /%61pi/... reaches an /api route although the raw URL does not start with /api/.
      const route = request.routeOptions.url;
      if (!route) return; // unmatched route → 404 handler
      if (!route.startsWith('/api/')) return;
      if (request.routeOptions.config.public) return;

      const token = extractBearerToken(request.headers.authorization);
      const tokenUser = token ? verifyAccessToken(token, options.accessSecret) : null;
      if (!tokenUser) throw AppError.unauthorized('Invalid or expired access token');
      // Roles and permissions as they are now, so changes apply without signing in again.
      const access = await options.access.of(tokenUser.id);
      if (!access?.isActive) throw AppError.unauthorized('Invalid or expired access token');
      request.user = { id: access.id, username: access.username, roles: access.roles, permissions: access.permissions };
    });

    app.decorate('requirePermission', (...permissions: Permission[]): preHandlerAsyncHookHandler => {
      return async (request) => {
        const user = requireUser(request);
        if (!permissions.some((permission) => user.permissions.has(permission))) throw AppError.forbidden();
      };
    });
  },
  { name: 'auth' },
);
