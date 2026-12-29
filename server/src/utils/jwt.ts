import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { Permission } from '@botream/shared';

const ISSUER = 'botream';
const AUDIENCE = 'botream-api';
const ALGORITHM = 'HS256';

/** Who an access token was issued to. Roles and permissions are not in the token: they are read live. */
export interface TokenUser {
  id: number;
  username: string;
}

/** The signed-in user with their current roles and effective permissions (see AccessService). */
export interface AuthUser extends TokenUser {
  /** Role names, Admin first. */
  roles: string[];
  permissions: ReadonlySet<Permission>;
}

const accessTokenPayloadSchema = z.object({
  sub: z.string().regex(/^\d+$/),
  username: z.string(),
});

export function signAccessToken(user: TokenUser, secret: string, ttlSeconds: number): string {
  return jwt.sign({ username: user.username }, secret, {
    subject: String(user.id),
    issuer: ISSUER,
    audience: AUDIENCE,
    algorithm: ALGORITHM,
    expiresIn: ttlSeconds,
  });
}

/** Returns who the token was issued to, or null if the token is invalid or expired. */
export function verifyAccessToken(token: string, secret: string): TokenUser | null {
  try {
    const decoded = jwt.verify(token, secret, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: [ALGORITHM],
    });
    const payload = accessTokenPayloadSchema.safeParse(decoded);
    if (!payload.success) return null;
    return { id: Number(payload.data.sub), username: payload.data.username };
  } catch {
    return null;
  }
}
