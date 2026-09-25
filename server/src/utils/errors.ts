import type { output, ZodType } from 'zod';

export interface ValidationIssue {
  path: string;
  message: string;
}

/** An error whose message is safe to return to API clients. */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly issues?: ValidationIssue[],
  ) {
    super(message);
    this.name = 'AppError';
  }

  static badRequest(message: string, issues?: ValidationIssue[]): AppError {
    return new AppError(400, 'BAD_REQUEST', message, issues);
  }

  static unauthorized(message = 'Authentication required'): AppError {
    return new AppError(401, 'UNAUTHORIZED', message);
  }

  static forbidden(message = 'You do not have permission to perform this action'): AppError {
    return new AppError(403, 'FORBIDDEN', message);
  }

  static notFound(message = 'Resource not found'): AppError {
    return new AppError(404, 'NOT_FOUND', message);
  }

  static conflict(message: string): AppError {
    return new AppError(409, 'CONFLICT', message);
  }
}

/** Parses untrusted input with a Zod schema, throwing a 400 AppError on failure. */
export function parseOrThrow<S extends ZodType>(schema: S, data: unknown): output<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    throw AppError.badRequest('Request validation failed', issues);
  }
  return result.data;
}
