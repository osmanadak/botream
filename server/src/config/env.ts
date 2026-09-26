import 'dotenv/config';
import { z } from 'zod';

const booleanString = z.enum(['true', 'false']).transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().startsWith('sqlserver://'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  /** A rotated refresh token may be reused within this window (parallel tabs) without being treated as theft. */
  REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().nonnegative().default(10),
  COOKIE_SECURE: booleanString.default(false),
  LOGIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(10),
  /** 32 random bytes, base64: encrypts credential passwords (AES-256-GCM). Losing it makes stored passwords unreadable. */
  CREDENTIAL_ENCRYPTION_KEY: z
    .string()
    .refine((value) => Buffer.from(value, 'base64').length === 32, 'CREDENTIAL_ENCRYPTION_KEY must be 32 bytes, base64 encoded'),
  /** Redis for schedules (BullMQ). Schedules are stored anyway; they only fire while Redis is reachable. */
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  /** Key prefix of the schedule queue in Redis (tests use their own). */
  QUEUE_PREFIX: z.string().regex(/^[A-Za-z0-9_-]+$/).default('task1'),
  /** Shared secret agents present when connecting. Unset: agent connections are refused. */
  /** Swagger UI at /api/docs and the spec at /api/docs/json (default: on except in production). */
  API_DOCS: booleanString.optional(),
  AGENT_REGISTRATION_TOKEN: z.string().min(24, 'AGENT_REGISTRATION_TOKEN must be at least 24 characters').optional(),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return result.data;
}
