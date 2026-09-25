import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { roleNameSchema, type RoleName } from '@task1/shared';

const ISSUER = 'task1';
const AUDIENCE = 'task1-api';
const ALGORITHM = 'HS256';

export interface AuthUser {
  id: number;
  username: string;
  role: RoleName;
}

const accessTokenPayloadSchema = z.object({
  sub: z.string().regex(/^\d+$/),
  username: z.string(),
  role: roleNameSchema,
});

export function signAccessToken(user: AuthUser, secret: string, ttlSeconds: number): string {
  return jwt.sign({ username: user.username, role: user.role }, secret, {
    subject: String(user.id),
    issuer: ISSUER,
    audience: AUDIENCE,
    algorithm: ALGORITHM,
    expiresIn: ttlSeconds,
  });
}

/** Returns the authenticated user, or null if the token is invalid or expired. */
export function verifyAccessToken(token: string, secret: string): AuthUser | null {
  try {
    const decoded = jwt.verify(token, secret, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: [ALGORITHM],
    });
    const payload = accessTokenPayloadSchema.safeParse(decoded);
    if (!payload.success) return null;
    return { id: Number(payload.data.sub), username: payload.data.username, role: payload.data.role };
  } catch {
    return null;
  }
}
