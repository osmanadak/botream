import bcrypt from 'bcryptjs';
import type { AuthResponse, LoginRequest } from '@task1/shared';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { generateOpaqueToken, sha256 } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { signAccessToken } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import { BCRYPT_ROUNDS, toUserDto } from './user-service.js';

export interface AuthConfig {
  accessSecret: string;
  accessTtlSeconds: number;
  refreshTtlDays: number;
  refreshReuseGraceSeconds: number;
}

export interface ClientMeta {
  ipAddress: string;
  userAgent: string | null;
}

export interface IssuedSession {
  response: AuthResponse;
  refreshToken: string;
  refreshExpiresAt: Date;
}

type UserWithRole = Prisma.UserGetPayload<{ include: { role: true } }>;

const INVALID_CREDENTIALS = 'Invalid username or password';
const INVALID_REFRESH = 'Invalid or expired refresh token';

export class AuthService {
  private dummyHash: Promise<string> | undefined;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
    private readonly config: AuthConfig,
  ) {}

  async login(input: LoginRequest, meta: ClientMeta): Promise<IssuedSession> {
    const user = await this.prisma.user.findUnique({
      where: { username: input.username },
      include: { role: true },
    });

    // Always run bcrypt so response time does not reveal whether the username exists.
    const passwordOk = await bcrypt.compare(input.password, user?.passwordHash ?? (await this.getDummyHash()));

    if (!user || !passwordOk || !user.isActive) {
      const reason = !user ? 'unknown_user' : !passwordOk ? 'invalid_password' : 'inactive_user';
      await this.audit.record({
        userId: user?.id ?? null,
        action: AUDIT_ACTIONS.loginFailed,
        entityType: 'User',
        entityId: user?.id ?? null,
        details: { username: input.username, reason },
        ipAddress: meta.ipAddress,
      });
      throw AppError.unauthorized(INVALID_CREDENTIALS);
    }

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
      include: { role: true },
    });
    const session = await this.issueSession(updated, meta);
    await this.audit.record({
      userId: user.id,
      action: AUDIT_ACTIONS.loginSuccess,
      entityType: 'User',
      entityId: user.id,
      ipAddress: meta.ipAddress,
    });
    return session;
  }

  /** Rotates the refresh token: the presented one is revoked and a new session is issued. */
  async refresh(rawToken: string, meta: ClientMeta): Promise<IssuedSession> {
    const session = await this.prisma.userSession.findUnique({
      where: { token: sha256(rawToken) },
      include: { user: { include: { role: true } } },
    });
    if (!session) throw AppError.unauthorized(INVALID_REFRESH);

    const now = new Date();
    if (session.isRevoked) {
      const rotatedRecently =
        session.rotatedAt !== null &&
        now.getTime() - session.rotatedAt.getTime() <= this.config.refreshReuseGraceSeconds * 1000;
      if (!rotatedRecently) {
        if (session.rotatedAt !== null) await this.handleTokenReuse(session.userId, meta);
        throw AppError.unauthorized(INVALID_REFRESH);
      }
      // Benign race (e.g. two tabs refreshing at once): fall through and issue another session.
    }

    if (session.expiresAt <= now || !session.user.isActive) throw AppError.unauthorized(INVALID_REFRESH);

    if (!session.isRevoked) {
      await this.prisma.userSession.updateMany({
        where: { id: session.id, isRevoked: false },
        data: { isRevoked: true, rotatedAt: now },
      });
    }
    return this.issueSession(session.user, meta);
  }

  async logout(rawToken: string, meta: ClientMeta): Promise<void> {
    const session = await this.prisma.userSession.findUnique({ where: { token: sha256(rawToken) } });
    if (!session || session.isRevoked) return;

    await this.prisma.userSession.update({ where: { id: session.id }, data: { isRevoked: true } });
    await this.audit.record({
      userId: session.userId,
      action: AUDIT_ACTIONS.logout,
      entityType: 'User',
      entityId: session.userId,
      ipAddress: meta.ipAddress,
    });
  }

  private async issueSession(user: UserWithRole, meta: ClientMeta): Promise<IssuedSession> {
    const refreshToken = generateOpaqueToken();
    const refreshExpiresAt = new Date(Date.now() + this.config.refreshTtlDays * 24 * 60 * 60 * 1000);

    await this.prisma.userSession.create({
      data: {
        userId: user.id,
        token: sha256(refreshToken),
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent?.slice(0, 500) ?? null,
        expiresAt: refreshExpiresAt,
      },
    });

    const userDto = toUserDto(user);
    const accessToken = signAccessToken(
      { id: user.id, username: user.username, role: userDto.role },
      this.config.accessSecret,
      this.config.accessTtlSeconds,
    );
    return {
      response: { accessToken, expiresIn: this.config.accessTtlSeconds, user: userDto },
      refreshToken,
      refreshExpiresAt,
    };
  }

  /** A rotated token was replayed after the grace window: assume theft and end every session of the user. */
  private async handleTokenReuse(userId: number, meta: ClientMeta): Promise<void> {
    await this.prisma.userSession.updateMany({
      where: { userId, isRevoked: false },
      data: { isRevoked: true },
    });
    await this.audit.record({
      userId,
      action: AUDIT_ACTIONS.refreshTokenReuse,
      entityType: 'User',
      entityId: userId,
      details: { allSessionsRevoked: true },
      ipAddress: meta.ipAddress,
    });
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= bcrypt.hash(generateOpaqueToken(16), BCRYPT_ROUNDS);
    return this.dummyHash;
  }
}
