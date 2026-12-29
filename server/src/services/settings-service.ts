import {
  ADMIN_ROLE_NAME,
  SETTING_DEFINITIONS,
  SETTING_KEYS,
  settingValueSchema,
  type SettingDefinition,
  type SettingDto,
  type SettingKey,
  type SettingValues,
} from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import type { SecretBox } from '../utils/secret-box.js';
import { isAdmin } from './access-service.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';

function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTING_DEFINITIONS, key);
}

function definitionOf(key: SettingKey): SettingDefinition {
  return SETTING_DEFINITIONS[key];
}

/** A stored value that no longer matches its definition falls back to the default. */
function decode(definition: SettingDefinition, stored: string): boolean | number | string {
  try {
    const parsed = settingValueSchema(definition).safeParse(JSON.parse(stored));
    return parsed.success ? parsed.data : definition.defaultValue;
  } catch {
    return definition.defaultValue;
  }
}

/**
 * Settings that say where a stored secret is sent. Changing one needs the secret again in the same
 * save: otherwise Manage settings could point the server at a host of one's own and receive a
 * password the API never shows.
 */
const SECRET_ENDPOINTS: { secret: SettingKey; endpoints: SettingKey[]; message: string }[] = [
  { secret: 'ldap.bindPassword', endpoints: ['ldap.url', 'ldap.bindUser'], message: 'Enter the bind password again when changing the directory server or the bind account' },
  { secret: 'smtp.password', endpoints: ['smtp.host', 'smtp.username'], message: 'Enter the SMTP password again when changing the mail server or the user name' },
  { secret: 'ai.apiKey', endpoints: ['ai.baseUrl'], message: 'Enter the API key again when changing the AI address' },
];

/**
 * Directory sign-in decides who becomes Admin (a fake directory server could vouch for any account
 * in the Admin groups), so it is changed by members of the Admin role only.
 */
const ADMIN_ONLY_PREFIX = 'ldap.';

/**
 * Global settings in the SystemSetting table (a missing row means the default). Values are read
 * from the database on every call, so a change applies immediately on every code path. Secrets
 * are encrypted at rest and never leave the server through the API.
 */
export class SettingsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly secrets: SecretBox,
    private readonly audit: AuditService,
  ) {}

  async get<K extends SettingKey>(key: K): Promise<SettingValues[K]> {
    const row = await this.prisma.systemSetting.findUnique({ where: { settingKey: key } });
    return this.valueOf(key, row?.settingValue ?? null) as SettingValues[K];
  }

  /** Several settings in one query. */
  async getMany<K extends SettingKey>(keys: readonly K[]): Promise<Pick<SettingValues, K>> {
    const rows = await this.prisma.systemSetting.findMany({ where: { settingKey: { in: [...keys] } } });
    const stored = new Map(rows.map((row) => [row.settingKey, row.settingValue]));
    const values = {} as Record<K, unknown>;
    for (const key of keys) values[key] = this.valueOf(key, stored.get(key) ?? null);
    return values as Pick<SettingValues, K>;
  }

  async list(): Promise<SettingDto[]> {
    const rows = await this.prisma.systemSetting.findMany({ include: { updatedBy: { select: { username: true } } } });
    const byKey = new Map(rows.map((row) => [row.settingKey, row]));
    return SETTING_KEYS.map((key) => {
      const definition = definitionOf(key);
      const row = byKey.get(key);
      const secret = definition.type === 'secret';
      return {
        key,
        value: secret ? null : row ? decode(definition, row.settingValue) : definition.defaultValue,
        hasValue: row !== undefined && row.settingValue !== '',
        isDefault: row === undefined,
        updatedAt: row?.updatedAt.toISOString() ?? null,
        updatedBy: row?.updatedBy?.username ?? null,
      };
    });
  }

  /** Validates every value first, then writes them all (nothing is saved when one is invalid). */
  async update(values: Record<string, boolean | number | string>, actor: AuthUser, ipAddress: string): Promise<SettingDto[]> {
    const changes: { key: SettingKey; stored: string | null }[] = [];
    for (const [key, raw] of Object.entries(values)) {
      if (!isSettingKey(key)) throw AppError.badRequest(`Unknown setting '${key}'`);
      const definition = definitionOf(key);
      const parsed = settingValueSchema(definition).safeParse(raw);
      if (!parsed.success) throw AppError.badRequest(`${definition.label}: ${parsed.error.issues[0]?.message ?? 'invalid value'}`);
      const value = parsed.data;
      if (key === 'audit.retentionDays' && typeof value === 'number' && value > 0 && value < 30) {
        throw AppError.badRequest(`${definition.label}: keep the audit log for at least 30 days (or 0 for forever)`);
      }
      if (definition.type === 'secret') {
        changes.push({ key, stored: value === '' ? null : this.secrets.encrypt(String(value)) });
      } else {
        changes.push({ key, stored: JSON.stringify(value) });
      }
    }
    if (changes.length === 0) return this.list();
    await this.assertAllowedChanges(changes.map(({ key }) => key), values, actor);

    await this.prisma.$transaction(
      changes.map(({ key, stored }) => {
        if (stored === null) return this.prisma.systemSetting.deleteMany({ where: { settingKey: key } });
        const definition = definitionOf(key);
        return this.prisma.systemSetting.upsert({
          where: { settingKey: key },
          create: { settingKey: key, settingValue: stored, category: definition.category, description: definition.label, updatedById: actor.id },
          update: { settingValue: stored, updatedById: actor.id },
        });
      }),
    );
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.settingsUpdate,
      entityType: 'SystemSetting',
      // Secret values never reach the audit log.
      details: Object.fromEntries(changes.map(({ key }) => [key, definitionOf(key).type === 'secret' ? '(changed)' : values[key]])),
      ipAddress,
    });
    return this.list();
  }

  /** Keys that really change (a form may send every value again). */
  private async assertAllowedChanges(keys: SettingKey[], values: Record<string, boolean | number | string>, actor: AuthUser): Promise<void> {
    const current = await this.getMany(keys);
    const changed = keys.filter((key) =>
      definitionOf(key).type === 'secret' ? values[key] !== '' || current[key] !== '' : current[key] !== settingValueSchema(definitionOf(key)).parse(values[key]),
    );
    if (changed.some((key) => key.startsWith(ADMIN_ONLY_PREFIX)) && !isAdmin(actor)) {
      throw AppError.forbidden(`Only members of the ${ADMIN_ROLE_NAME} role can change the directory (LDAP) settings`);
    }
    for (const { secret, endpoints, message } of SECRET_ENDPOINTS) {
      if (!endpoints.some((key) => changed.includes(key)) || keys.includes(secret)) continue;
      if ((await this.get(secret)) === '') continue; // nothing stored that could leave
      throw AppError.badRequest(message);
    }
  }

  private valueOf(key: SettingKey, stored: string | null): boolean | number | string {
    const definition = definitionOf(key);
    if (stored === null) return definition.defaultValue;
    if (definition.type !== 'secret') return decode(definition, stored);
    try {
      return this.secrets.decrypt(stored);
    } catch {
      return ''; // encrypted with another key: treat as not set
    }
  }
}
