import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { loginRequestSchema, type AuthResponse, type UserDto } from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import type { AuthService, ClientMeta, IssuedSession } from '../services/auth-service.js';
import type { UserService } from '../services/user-service.js';
import { AppError, parseOrThrow } from '../utils/errors.js';

export const REFRESH_COOKIE = 't1_refresh';
const REFRESH_COOKIE_PATH = '/api/auth';

export interface AuthRoutesOptions {
  authService: AuthService;
  userService: UserService;
  cookieSecure: boolean;
  loginRateLimitPerMinute: number;
}

function clientMeta(request: FastifyRequest): ClientMeta {
  return { ipAddress: request.ip, userAgent: request.headers['user-agent'] ?? null };
}

export const authRoutes: FastifyPluginAsync<AuthRoutesOptions> = async (app, options) => {
  const { authService, userService, cookieSecure, loginRateLimitPerMinute } = options;

  const cookieOptions = {
    httpOnly: true,
    secure: cookieSecure,
    sameSite: 'strict' as const,
    path: REFRESH_COOKIE_PATH,
  };

  // Over HTTPS the refresh cookie is always Secure; COOKIE_SECURE forces it (e.g. TLS ends at a proxy).
  function sendSession(request: FastifyRequest, reply: FastifyReply, session: IssuedSession): AuthResponse {
    reply.setCookie(REFRESH_COOKIE, session.refreshToken, { ...cookieOptions, secure: cookieSecure || request.protocol === 'https', expires: session.refreshExpiresAt });
    return session.response;
  }

  app.post(
    '/login',
    { config: { public: true, rateLimit: { max: loginRateLimitPerMinute, timeWindow: '1 minute' } } },
    async (request, reply): Promise<AuthResponse> => {
      const body = parseOrThrow(loginRequestSchema, request.body);
      const session = await authService.login(body, clientMeta(request));
      return sendSession(request, reply, session);
    },
  );

  app.post(
    '/refresh',
    { config: { public: true, rateLimit: { max: loginRateLimitPerMinute * 3, timeWindow: '1 minute' } } },
    async (request, reply): Promise<AuthResponse> => {
      const token = request.cookies[REFRESH_COOKIE];
      if (!token) throw AppError.unauthorized('No refresh token');
      try {
        const session = await authService.refresh(token, clientMeta(request));
        return sendSession(request, reply, session);
      } catch (error) {
        reply.clearCookie(REFRESH_COOKIE, cookieOptions);
        throw error;
      }
    },
  );

  // Public so an expired access token never prevents logging out; the cookie identifies the session.
  app.post('/logout', { config: { public: true } }, async (request, reply) => {
    const token = request.cookies[REFRESH_COOKIE];
    if (token) await authService.logout(token, clientMeta(request));
    reply.clearCookie(REFRESH_COOKIE, cookieOptions);
    return reply.status(204).send();
  });

  app.get('/me', async (request): Promise<UserDto> => {
    const user = requireUser(request);
    return userService.getById(user.id);
  });
};
