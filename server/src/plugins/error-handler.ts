import fp from 'fastify-plugin';
import type { FastifyError } from 'fastify';
import type { ApiError } from '@botream/shared';
import { Prisma } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import { isPagePath } from './web-app.js';

function toApiError(error: FastifyError | Error): ApiError | null {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      code: error.code,
      message: error.message,
      ...(error.issues ? { issues: error.issues } : {}),
    };
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    return { statusCode: 409, code: 'CONFLICT', message: 'A record with the same unique value already exists' };
  }
  // Fastify/plugin client errors (e.g. 429 from rate limit, 415, malformed JSON) are safe to expose.
  const statusCode = (error as FastifyError).statusCode;
  if (statusCode && statusCode >= 400 && statusCode < 500) {
    return { statusCode, code: (error as FastifyError).code ?? 'CLIENT_ERROR', message: error.message };
  }
  return null;
}

export interface ErrorHandlerOptions {
  /** The web app is served: unknown page paths get its index.html (client-side routing). */
  serveWebApp?: boolean;
}

export const errorHandlerPlugin = fp<ErrorHandlerOptions>(
  async (app, { serveWebApp = false }) => {
    app.setErrorHandler((error: FastifyError, request, reply) => {
      const apiError = toApiError(error);
      if (apiError) {
        return reply.status(apiError.statusCode).send(apiError);
      }
      request.log.error({ err: error }, 'Unhandled error');
      const body: ApiError = { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' };
      return reply.status(500).send(body);
    });

    app.setNotFoundHandler((request, reply) => {
      // /tasks/12, /admin/settings, ... are pages of the web app, which routes them itself.
      if (serveWebApp && (request.method === 'GET' || request.method === 'HEAD') && isPagePath(request.url)) {
        return reply.header('cache-control', 'no-cache').sendFile('index.html');
      }
      const body: ApiError = {
        statusCode: 404,
        code: 'NOT_FOUND',
        message: `Route ${request.method} ${request.url} not found`,
      };
      return reply.status(404).send(body);
    });
  },
  { name: 'error-handler' },
);
