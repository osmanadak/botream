import bcrypt from 'bcryptjs';
import type { AuthResponse, LoginRequest } from '@task1/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import { generateOpaqueToken, sha256 } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { signAccessToken } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import { DirectoryRejection, DirectoryUnavailable, plainUsername, type DirectoryService, type DirectoryUser } from './directory-service.js';
import { BCRYPT_ROUNDS, toUserDto, type UserSeatGuard, type UserWithRoles } from './user-service.js';
import { sortedRoleNames, USER_ROLES_INCLUDE, type AccessService } from './access-service.js';
import { LoginThrottle } from './login-throttle.js';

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

type UserWithRole = UserWithRoles;

const INVALID_CREDENTIALS = 'Invalid username or password';
const INVALID_REFRESH = 'Invalid or expired refresh token';

export class AuthService {
  private dummyHash: Promise<string> | undefined;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
    private readonly config: AuthConfig,
    private readonly directory?: DirectoryService,
    private readonly access?: AccessService,
    /** Refuses directory sign-ins that would need more licensed seats (new users, changed roles). */
    private readonly license?: Pick<UserSeatGuard, 'assertUserSeats'>,
    /** Failed sign-ins per user name (on top of the per-address rate limit of the route). */
    private readonly throttle = new LoginThrottle(),
  ) {}

  async login(input: LoginRequest, meta: ClientMeta): Promise<IssuedSession> {
    const waitMs = this.throttle.waitMs(input.username);
    if (waitMs > 0) {
      // Not even checked: the right password is refused too while the name waits.
      await this.audit.record({ userId: null, action: AUDIT_ACTIONS.loginFailed, entityType: 'User', details: { username: input.username, reason: 'throttled' }, ipAddress: meta.ipAddress });
      throw new AppError(429, 'TOO_MANY_ATTEMPTS', waitMs <= 60_000 ? 'Too many failed sign-ins. Try again in a minute.' : 'Too many failed sign-ins. Try again in a few minutes.');
    }
    try {
      const session = await this.checkedLogin(input, meta);
      this.throttle.succeed(input.username);
      return session;
    } catch (error) {
      // Wrong passwords and unknown names count; a directory that cannot be reached does not.
      if (error instanceof AppError && error.statusCode === 401 && error.message === INVALID_CREDENTIALS) this.throttle.fail(input.username);
      throw error;
    }
  }

  private async checkedLogin(input: LoginRequest, meta: ClientMeta): Promise<IssuedSession> {
    const user = await this.prisma.user.findUnique({
      where: { username: input.username },
      include: USER_ROLES_INCLUDE,
    });
    // Local accounts always sign in here; everyone else may be a directory account.
    if (user?.authSource !== 'local' && this.directory && (await this.directory.isEnabled())) {
      const directoryUser = user ?? (await this.prisma.user.findUnique({ where: { username: plainUsername(input.username).toLowerCase() }, include: USER_ROLES_INCLUDE }));
      if (directoryUser?.authSource !== 'local') return this.directoryLogin(input, meta);
    }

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
      include: USER_ROLES_INCLUDE,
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

  /**
   * Directory sign-in: the directory checks the password; the Botream account is created at the
   * first sign-in and its names, email and role (from the groups) follow the directory each time.
   */
  private async directoryLogin(input: LoginRequest, meta: ClientMeta): Promise<IssuedSession> {
    const fail = async (reason: string, userId: number | null, message = INVALID_CREDENTIALS): Promise<never> => {
      await this.audit.record({
        userId,
        action: AUDIT_ACTIONS.loginFailed,
        entityType: 'User',
        entityId: userId,
        details: { username: input.username, reason, source: 'directory' },
        ipAddress: meta.ipAddress,
      });
      throw AppError.unauthorized(message);
    };

    let account: DirectoryUser;
    try {
      account = await this.directory!.authenticate(input.username, input.password);
    } catch (error) {
      if (error instanceof DirectoryRejection) return fail(error.reason, null);
      if (error instanceof DirectoryUnavailable) return fail('directory_unavailable', null, 'The directory server cannot be reached. Try again later or ask your administrator.');
      throw error;
    }

    const existing = await this.prisma.user.findUnique({ where: { username: account.username }, include: USER_ROLES_INCLUDE });
    // A local account of the same name is never taken over by the directory.
    if (existing?.authSource === 'local') return fail('local_account_exists', existing.id);
    if (existing && !existing.isActive) return fail('inactive_user', existing.id);
    if (account.roles.length === 0) return fail('no_group', existing?.id ?? null, 'Your directory account has no access to Botream. Ask your administrator to add you to a Botream group.');

    const roles = await this.prisma.role.findMany({ where: { name: { in: account.roles } }, select: { id: true, name: true } });
    if (roles.length === 0) return fail('unknown_role', existing?.id ?? null);
    // A new account or other roles may need a license seat (Administrators, Bot Creators).
    const roleIds = roles.map((role) => role.id).sort((a, b) => a - b);
    const previousRoleIds = (existing?.roles.map((link) => link.role.id) ?? []).sort((a, b) => a - b);
    if (this.license && (!existing || roleIds.join(',') !== previousRoleIds.join(','))) {
      try {
        await this.license.assertUserSeats({ userId: existing?.id ?? null, isActive: true, roleIds });
      } catch (error) {
        if (error instanceof AppError) return fail('license_limit', existing?.id ?? null, error.message);
        throw error;
      }
    }
    const email = await this.freeEmail(account, existing?.id);
    const details = { email, firstName: account.firstName, lastName: account.lastName, lastLoginAt: new Date() };
    // The roles follow the groups at every sign-in.
    const user = await this.prisma.$transaction(async (tx) => {
      const saved = existing
        ? await tx.user.update({ where: { id: existing.id }, data: details })
        : await tx.user.create({
            // The password lives in the directory; this hash matches nothing.
            data: { ...details, username: account.username, authSource: 'directory', passwordHash: await bcrypt.hash(generateOpaqueToken(32), BCRYPT_ROUNDS) },
          });
      await tx.userRole.deleteMany({ where: { userId: saved.id } });
      await tx.userRole.createMany({ data: roles.map((role) => ({ userId: saved.id, roleId: role.id })) });
      return tx.user.findUniqueOrThrow({ where: { id: saved.id }, include: USER_ROLES_INCLUDE });
    });
    this.access?.invalidate(user.id);
    const previousRoles = existing ? sortedRoleNames(existing.roles.map((link) => link.role)) : [];
    const currentRoles = sortedRoleNames(user.roles.map((link) => link.role));
    if (!existing) {
      await this.audit.record({
        userId: user.id,
        action: AUDIT_ACTIONS.userCreate,
        entityType: 'User',
        entityId: user.id,
        details: { username: user.username, roles: currentRoles, source: 'directory', dn: account.dn },
        ipAddress: meta.ipAddress,
      });
    } else if (previousRoles.join('\n') !== currentRoles.join('\n')) {
      await this.audit.record({
        userId: user.id,
        action: AUDIT_ACTIONS.userUpdate,
        entityType: 'User',
        entityId: user.id,
        details: { changedFields: ['roles'], roles: currentRoles, previousRoles, source: 'directory groups' },
        ipAddress: meta.ipAddress,
      });
    }
    const session = await this.issueSession(user, meta);
    await this.audit.record({ userId: user.id, action: AUDIT_ACTIONS.loginSuccess, entityType: 'User', entityId: user.id, details: { source: 'directory' }, ipAddress: meta.ipAddress });
    return session;
  }

  /** The directory's address when no other account uses it, else one that cannot clash. */
  private async freeEmail(account: DirectoryUser, userId: number | undefined): Promise<string> {
    if (account.email) {
      const owner = await this.prisma.user.findUnique({ where: { email: account.email }, select: { id: true } });
      if (!owner || owner.id === userId) return account.email;
    }
    return `${account.username}@directory.invalid`;
  }

  /** Rotates the refresh token: the presented one is revoked and a new session is issued. */
  async refresh(rawToken: string, meta: ClientMeta): Promise<IssuedSession> {
    const session = await this.prisma.userSession.findUnique({
      where: { token: sha256(rawToken) },
      include: { user: { include: USER_ROLES_INCLUDE } },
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
      { id: user.id, username: user.username },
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
