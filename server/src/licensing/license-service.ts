import type { KeyObject } from 'node:crypto';
import {
  licenseBlocksRuns,
  licenseFileSchema,
  type LicenseCheckResult,
  type LicenseData,
  type LicenseDto,
  type LicenseInfoDto,
  type LicenseStatus,
  type LicenseStatusDto,
  type LicenseUploadResult,
  type LicenseUsage,
  type Permission,
} from '@task1/shared';
import type { License, Prisma, PrismaClient } from '../generated/prisma/client.js';
import { isAdmin, permissionsOf, type AccessService } from '../services/access-service.js';
import { AUDIT_ACTIONS, type AuditService } from '../services/audit-service.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { daysLeft, isPast, licenseStatusAt, trialLastDay, trialStatusAt } from './license-status.js';
import { LicenseStateKeeper, type LicenseStateStore } from './license-state.js';
import { hasValidSignature, loadLicensePublicKey, readLicenseFile } from './license-verifier.js';

/** SystemSetting row holding the sealed trial start and last time seen (a plain date before they were sealed). */
export const TRIAL_STARTED_SETTING = 'license.trialStartedAt';

/** The user seats of a license and the permission that takes one. */
const USER_SEATS = [
  { permission: 'users.manage', seat: 'administrators', one: 'Administrator', name: 'Administrators', what: 'users who manage users and roles', exceptAdmins: false },
  // Members of the Admin role edit tasks too, but take only an Administrator seat.
  { permission: 'tasks.edit', seat: 'botCreators', one: 'Bot Creator', name: 'Bot Creators', what: 'users outside the Admin role who edit tasks', exceptAdmins: true },
] as const satisfies readonly { permission: Permission; seat: keyof LicenseUsage; one: string; name: string; what: string; exceptAdmins: boolean }[];

/** Agents that take a Runner seat: unattended robots, and agents too old to say (counted to be safe). Workstation agents take none. */
export const RUNNER_AGENT_WHERE: Prisma.AgentWhereInput = { OR: [{ unattended: true }, { unattended: null }] };

/** "1 Administrator", "3 Administrators". */
function seats(count: number, seat: { one: string; name: string }): string {
  return `${count} ${count === 1 ? seat.one : seat.name}`;
}

/** Message shown wherever a run cannot start because the license or the trial is over. */
export function runsBlockedMessage(status: LicenseStatus, expiresAt: string | null): string {
  return status === 'trialExpired'
    ? `The Botream trial expired on ${expiresAt ?? '-'}. An administrator can upload a license under Administration → Licenses.`
    : `The Botream license expired on ${expiresAt ?? '-'}. An administrator can upload a new license under Administration → Licenses.`;
}

export interface LicenseServiceOptions {
  /** PEM of the ECDSA P-256 public key that verifies license files. */
  publicKeyPem: string;
  /** This server's key (see server-key.ts); licenses for another key are refused. */
  serverKey: string;
  /** Seals the trial start and the last time seen (see license-state.ts). */
  stateSecret: Buffer;
  /** Copies of that state on this machine (a file and the registry; none in tests). */
  machineStateStores?: readonly LicenseStateStore[];
  /** The current time (tests move it). */
  now?: () => Date;
  warn?: (message: string) => void;
}

interface InstalledLicense {
  row: License;
  data: LicenseData;
}

interface LicenseState {
  status: LicenseStatus;
  expiresAt: string | null;
  daysLeft: number | null;
  license: InstalledLicense | null;
  trialStartedAt: Date | null;
}

/**
 * Licensing: verifies and stores uploaded license files, works out the status (license or 30-day
 * trial), and refuses runs once it is over and additions beyond the licensed seats (users who
 * manage users, users who edit tasks, approved agents). Existing users and agents always keep
 * working; only additions are refused.
 */
export class LicenseService {
  private readonly publicKey: KeyObject;
  private readonly now: () => Date;
  /** Licenses are issued for this server key and work on this server only. */
  readonly serverKey: string;
  private readonly keeper: LicenseStateKeeper;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    options: LicenseServiceOptions,
  ) {
    this.publicKey = loadLicensePublicKey(options.publicKeyPem);
    this.serverKey = options.serverKey;
    this.now = options.now ?? (() => new Date());
    this.keeper = new LicenseStateKeeper({
      database: {
        name: 'the database',
        read: async () => (await prisma.systemSetting.findUnique({ where: { settingKey: TRIAL_STARTED_SETTING } }))?.settingValue ?? null,
        write: async (value) => {
          await prisma.systemSetting.upsert({
            where: { settingKey: TRIAL_STARTED_SETTING },
            create: { settingKey: TRIAL_STARTED_SETTING, settingValue: value, category: 'License', description: 'When the 30-day trial started (sealed)' },
            update: { settingValue: value },
          });
        },
      },
      machine: options.machineStateStores ?? [],
      secret: options.stateSecret,
      earliestStart: async () => (await prisma.user.findFirst({ orderBy: { createdAt: 'asc' }, select: { createdAt: true } }))?.createdAt ?? null,
      warn: options.warn,
    });
  }

  // ─── Status ─────────────────────────────────────────────────────────

  /** For every signed-in user: no counts, no customer. */
  async status(): Promise<LicenseStatusDto> {
    const state = await this.state();
    return { status: state.status, expiresAt: state.expiresAt, daysLeft: state.daysLeft };
  }

  /** For the Licenses page (members of the Admin role). */
  async info(): Promise<LicenseInfoDto> {
    const [state, usage, rows] = await Promise.all([this.state(), this.usage(), this.prisma.license.findMany({ orderBy: [{ uploadedAt: 'desc' }, { id: 'desc' }] })]);
    const history = await this.toDtos(rows);
    return {
      status: state.status,
      expiresAt: state.expiresAt,
      daysLeft: state.daysLeft,
      serverKey: this.serverKey,
      license: state.license ? (history.find((entry) => entry.id === state.license!.row.id) ?? null) : null,
      usage,
      trialStartedAt: state.license ? null : (state.trialStartedAt?.toISOString() ?? null),
      warnings: state.license ? overuseWarnings(state.license.data, usage) : [],
      history,
    };
  }

  /** Users and agents that take a seat right now. */
  async usage(): Promise<LicenseUsage> {
    const [administrators, botCreators, runners] = await Promise.all([
      this.access.countActiveUsersWith('users.manage'),
      this.access.countActiveUsersWith('tasks.edit', { exceptAdmins: true }),
      this.prisma.agent.count({ where: { isActive: true, approvalStatus: 'Approved', ...RUNNER_AGENT_WHERE } }),
    ]);
    return { administrators, botCreators, runners };
  }

  /** Records when the trial started, if it is not known yet (the first start of the server). */
  async ensureTrialStarted(): Promise<Date> {
    return (await this.keeper.current(this.now())).trialStartedAt;
  }

  /**
   * The trial start and the time expiry is judged by: the clock, or the latest time seen when the
   * clock was turned back.
   */
  private judgedNow(): Promise<{ trialStartedAt: Date; now: Date }> {
    return this.keeper.current(this.now());
  }

  private async state(): Promise<LicenseState> {
    const { trialStartedAt, now } = await this.judgedNow();
    const license = await this.installed(now);
    if (license) {
      const lastDay = license.data.expiresAt;
      return { status: licenseStatusAt(lastDay, now), expiresAt: lastDay, daysLeft: daysLeft(lastDay, now), license, trialStartedAt: null };
    }
    const lastDay = trialLastDay(trialStartedAt);
    return { status: trialStatusAt(trialStartedAt, now), expiresAt: lastDay, daysLeft: daysLeft(lastDay, now), license: null, trialStartedAt };
  }

  /**
   * The license in force: the newest upload that has not expired, else the newest upload. Stored
   * files are verified again, so a license edited in the database, or a database moved to another
   * server, is ignored.
   */
  private async installed(now: Date): Promise<InstalledLicense | null> {
    const rows = await this.prisma.license.findMany({ orderBy: [{ uploadedAt: 'desc' }, { id: 'desc' }] });
    const valid: InstalledLicense[] = [];
    for (const row of rows) {
      const data = this.verifiedData(row);
      if (data) valid.push({ row, data });
    }
    return valid.find((entry) => !isPast(entry.data.expiresAt, now)) ?? valid[0] ?? null;
  }

  private verifiedData(row: License): LicenseData | null {
    try {
      const parsed = licenseFileSchema.safeParse(JSON.parse(row.rawJson));
      return parsed.success && parsed.data.license.serverKey === this.serverKey && hasValidSignature(parsed.data, this.publicKey) ? parsed.data.license : null;
    } catch {
      return null;
    }
  }

  // ─── Upload ─────────────────────────────────────────────────────────

  /** Verifies a file without installing it (the confirmation before the upload). */
  async check(content: string): Promise<LicenseCheckResult> {
    const file = readLicenseFile(content, this.publicKey, this.serverKey);
    await this.assertNotExpired(file.license);
    return { license: file.license, warnings: overuseWarnings(file.license, await this.usage()) };
  }

  /**
   * Installs a license file. A license with fewer seats than are in use is accepted with warnings:
   * existing users and agents keep working, only additions are refused.
   */
  async upload(content: string, actor: AuthUser, ipAddress: string): Promise<LicenseUploadResult> {
    const file = readLicenseFile(content, this.publicKey, this.serverKey);
    await this.assertNotExpired(file.license);
    const license = file.license;
    const row = await this.prisma.license.create({
      data: {
        licenseId: license.licenseId,
        customer: license.customer,
        issuedAt: new Date(license.issuedAt),
        expiresAt: new Date(`${license.expiresAt}T00:00:00Z`),
        administrators: license.administrators,
        botCreators: license.botCreators,
        runners: license.runners,
        rawJson: JSON.stringify(file),
        uploadedById: actor.id,
        uploadedAt: this.now(),
      },
    });
    const usage = await this.usage();
    const warnings = overuseWarnings(license, usage);
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.licenseUpload,
      entityType: 'License',
      entityId: row.id,
      details: {
        licenseId: license.licenseId,
        serverKey: license.serverKey,
        customer: license.customer,
        expiresAt: license.expiresAt,
        administrators: license.administrators,
        botCreators: license.botCreators,
        runners: license.runners,
        ...(warnings.length > 0 ? { warnings } : {}),
      },
      ipAddress,
    });
    return { info: await this.info(), warnings };
  }

  private async assertNotExpired(license: LicenseData): Promise<void> {
    if (isPast(license.expiresAt, (await this.judgedNow()).now)) {
      throw AppError.badRequest(`This license expired on ${license.expiresAt} and cannot be installed. Ask for a new license file.`);
    }
  }

  // ─── Enforcement ────────────────────────────────────────────────────

  /** Refuses (403) when the license or the trial is over; called before every run starts. */
  async assertRunsAllowed(): Promise<void> {
    const state = await this.state();
    if (licenseBlocksRuns(state.status)) throw new AppError(403, 'LICENSE_EXPIRED', runsBlockedMessage(state.status, state.expiresAt));
  }

  /** The Licenses page and its routes are for members of the Admin role (not a permission). */
  assertAdmin(user: AuthUser): void {
    if (!isAdmin(user)) throw AppError.forbidden('Only members of the Admin role can see and change the license');
  }

  /**
   * Before a user is created, (re)activated or gets other roles: refuses when the change raises the
   * number of active users who manage users (Administrators) or edit tasks (Bot Creators) above
   * the license. `userId` is null for a new user.
   */
  async assertUserSeats(change: { userId: number | null; isActive: boolean; roleIds: readonly number[] }): Promise<void> {
    const license = await this.seatLicense();
    if (!license) return;
    const roles = change.roleIds.length > 0 ? await this.prisma.role.findMany({ where: { id: { in: [...change.roleIds] } }, select: { isSystem: true, permissionsJson: true } }) : [];
    const permissions = new Set(permissionsOf(roles));
    const admin = roles.some((role) => role.isSystem);
    for (const seat of USER_SEATS) {
      const holders = new Set(await this.access.activeUserIdsWith(seat.permission, { exceptAdmins: seat.exceptAdmins }));
      const before = holders.size;
      if (change.userId !== null) holders.delete(change.userId);
      const takes = change.isActive && permissions.has(seat.permission) && !(seat.exceptAdmins && admin);
      const after = holders.size + (takes ? 1 : 0);
      if (after > before && after > license[seat.seat]) throw seatError(seat, license[seat.seat], before);
    }
  }

  /** Before a role gets other permissions: refuses when its active users would take seats the license does not have. */
  async assertRoleSeats(roleId: number, permissions: readonly Permission[]): Promise<void> {
    const license = await this.seatLicense();
    if (!license) return;
    const members = await this.prisma.userRole.findMany({ where: { roleId, user: { isActive: true } }, select: { userId: true, user: { select: { roles: { select: { role: { select: { isSystem: true } } } } } } } });
    for (const seat of USER_SEATS) {
      if (!permissions.includes(seat.permission)) continue;
      const holders = new Set(await this.access.activeUserIdsWith(seat.permission, { exceptAdmins: seat.exceptAdmins }));
      const before = holders.size;
      for (const member of members) {
        if (seat.exceptAdmins && member.user.roles.some((link) => link.role.isSystem)) continue;
        holders.add(member.userId);
      }
      if (holders.size > before && holders.size > license[seat.seat]) throw seatError(seat, license[seat.seat], before);
    }
  }

  /**
   * Before an agent is approved, re-activated or registers already approved: refuses beyond the
   * licensed runners. Only unattended robots take a Runner seat (`unattended` true, or null for an
   * agent too old to say); a workstation agent (false) never needs one.
   */
  async assertRunnerSeat(agentId: number | null, unattended: boolean | null): Promise<void> {
    if (unattended === false) return;
    const license = await this.seatLicense();
    if (!license) return;
    const approved = await this.prisma.agent.count({
      where: { isActive: true, approvalStatus: 'Approved', ...RUNNER_AGENT_WHERE, ...(agentId !== null ? { id: { not: agentId } } : {}) },
    });
    if (approved + 1 > license.runners) {
      throw new AppError(
        403,
        'LICENSE_LIMIT',
        `The license allows ${license.runners} ${license.runners === 1 ? 'runner' : 'runners'} (unattended robot agents) and ${approved} ${approved === 1 ? 'is' : 'are'} approved. Deactivate or reject another robot agent, install this machine as a workstation, or upload a license with more runners under Administration → Licenses.`,
      );
    }
  }

  /** The counts that limit additions: those of the license in force (none during the trial). */
  private async seatLicense(): Promise<LicenseData | null> {
    return (await this.installed((await this.judgedNow()).now))?.data ?? null;
  }

  private async toDtos(rows: License[]): Promise<LicenseDto[]> {
    const uploaderIds = [...new Set(rows.map((row) => row.uploadedById).filter((id): id is number => id !== null))];
    const uploaders = uploaderIds.length > 0 ? await this.prisma.user.findMany({ where: { id: { in: uploaderIds } }, select: { id: true, username: true } }) : [];
    const names = new Map(uploaders.map((user) => [user.id, user.username]));
    return rows.flatMap((row) => {
      const data = this.verifiedData(row);
      if (!data) return [];
      return [
        {
          id: row.id,
          licenseId: data.licenseId,
          serverKey: data.serverKey,
          customer: data.customer,
          issuedAt: data.issuedAt,
          expiresAt: data.expiresAt,
          administrators: data.administrators,
          botCreators: data.botCreators,
          runners: data.runners,
          notes: data.notes ?? null,
          uploadedAt: row.uploadedAt.toISOString(),
          uploadedBy: row.uploadedById !== null ? (names.get(row.uploadedById) ?? null) : null,
        },
      ];
    });
  }
}

function seatError(seat: (typeof USER_SEATS)[number], allowed: number, used: number): AppError {
  return new AppError(
    403,
    'LICENSE_LIMIT',
    `The license allows ${seats(allowed, seat)} (${seat.what}) and ${used} ${used === 1 ? 'is' : 'are'} in use. Take the permission from another user first, or upload a license with more ${seat.name} under Administration → Licenses.`,
  );
}

/** What is in use beyond the license's counts. */
function overuseWarnings(license: LicenseData, usage: LicenseUsage): string[] {
  const warnings: string[] = [];
  for (const seat of USER_SEATS) {
    if (usage[seat.seat] > license[seat.seat]) {
      warnings.push(`${usage[seat.seat]} ${seat.what} are active, but the license allows ${seats(license[seat.seat], seat)}. They keep working; no more can be added.`);
    }
  }
  if (usage.runners > license.runners) {
    warnings.push(`${usage.runners} unattended robot agents are approved, but the license allows ${seats(license.runners, { one: 'runner', name: 'runners' })}. They keep working; no more can be approved.`);
  }
  return warnings;
}
