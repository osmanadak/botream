import { Client, InvalidCredentialsError } from 'ldapts';
import type { DirectoryTestResult } from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import { sortedRoleNames } from './access-service.js';
import type { SettingsService } from './settings-service.js';

/** What a directory answers to a wrong password (fakes in tests throw it too). */
export { InvalidCredentialsError };

/** The part of an LDAP client the directory sign-in uses (ldapts' Client; a fake in tests). */
export interface DirectoryConnection {
  bind(dn: string, password: string): Promise<void>;
  search(base: string, options: { scope: 'sub'; filter: string; attributes: string[]; sizeLimit?: number }): Promise<{ searchEntries: DirectoryEntry[] }>;
  unbind(): Promise<void>;
}

export type DirectoryEntry = { dn: string } & Record<string, unknown>;

export type DirectoryConnect = (url: string, verifyCertificate: boolean) => DirectoryConnection;

/** An account the directory vouched for (its password was right). */
export interface DirectoryUser {
  username: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  dn: string;
  /** DNs of the groups it belongs to (nested ones too in Active Directory). */
  groups: string[];
  /** Its Botream roles: every role whose directory groups name one of its groups (empty: it may not sign in). */
  roles: string[];
}

/** A role as directory sign-in sees it. */
export interface DirectoryRole {
  name: string;
  isSystem: boolean;
  /** Group names (CN) or DNs; `*` admits every directory user. */
  groups: readonly string[];
}

/** The directory answered, but not with a usable account. */
export class DirectoryRejection extends Error {
  constructor(
    readonly reason: 'invalid_password' | 'unknown_user' | 'not_configured',
    message: string,
  ) {
    super(message);
  }
}

/** The directory could not be reached or refused the lookup account. */
export class DirectoryUnavailable extends Error {}

/** Active Directory's "member of, also through nested groups" matching rule. */
const IN_CHAIN = '1.2.840.113556.1.4.1941';
const USER_ATTRIBUTES = ['mail', 'userPrincipalName', 'givenName', 'sn', 'displayName', 'memberOf'];

/** RFC 4515: a value inside a search filter. */
export function escapeFilterValue(value: string): string {
  return value.replace(/[\\*()\0]/g, (char) => `\\${char.charCodeAt(0).toString(16).padStart(2, '0')}`);
}

/** `COMPANY\ali`, `ali@company.local` and `ali` all mean ali. */
export function plainUsername(input: string): string {
  const trimmed = input.trim();
  const backslash = trimmed.lastIndexOf('\\');
  const withoutDomain = backslash >= 0 ? trimmed.slice(backslash + 1) : trimmed;
  const at = withoutDomain.indexOf('@');
  return at > 0 ? withoutDomain.slice(0, at) : withoutDomain;
}

/** The value of `CN=Botream Admins,OU=…`'s first part: `Botream Admins`. */
function commonName(dn: string): string {
  const match = /^\s*[A-Za-z]+=((?:\\.|[^,\\])*)/.exec(dn);
  return (match?.[1] ?? dn).replace(/\\(.)/g, '$1').trim();
}

/** Group names separated by commas; DNs (which contain commas themselves) by semicolons or lines. */
export function splitList(value: string): string[] {
  return value
    .split(/[;\n]/)
    .flatMap((part) => (part.includes('=') ? [part] : part.split(',')))
    .map((part) => part.trim())
    .filter(Boolean);
}

function text(entry: DirectoryEntry, attribute: string): string | null {
  const key = Object.keys(entry).find((name) => name.toLowerCase() === attribute.toLowerCase());
  const value = key ? entry[key] : undefined;
  const first = Array.isArray(value) ? value[0] : value;
  if (first === undefined || first === null) return null;
  const result = Buffer.isBuffer(first) ? first.toString('utf8') : String(first);
  return result.trim() === '' ? null : result.trim();
}

function texts(entry: DirectoryEntry, attribute: string): string[] {
  const key = Object.keys(entry).find((name) => name.toLowerCase() === attribute.toLowerCase());
  const value = key ? entry[key] : undefined;
  const values: unknown[] = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  return values.map((item) => (Buffer.isBuffer(item) ? item.toString('utf8') : String(item))).filter(Boolean);
}

/** ldapts over the given URL(s): the first that answers. */
export const ldaptsConnect: DirectoryConnect = (url, verifyCertificate) =>
  new Client({ url, timeout: 10_000, connectTimeout: 10_000, ...(url.startsWith('ldaps:') ? { tlsOptions: { rejectUnauthorized: verifyCertificate } } : {}) });

/**
 * Sign-in against Active Directory or another LDAP directory: the password is checked by binding
 * as the user (never stored), the account's details and groups are read, and it gets every role
 * whose directory groups include one of its groups.
 */
export class DirectoryService {
  constructor(
    private readonly settings: SettingsService,
    private readonly connect: DirectoryConnect = ldaptsConnect,
    private readonly prisma?: PrismaClient,
  ) {}

  /** The roles with directory groups, as directory sign-in matches them. */
  private async directoryRoles(): Promise<DirectoryRole[]> {
    if (!this.prisma) return [];
    const roles = await this.prisma.role.findMany({ where: { directoryGroups: { not: null } }, select: { name: true, isSystem: true, directoryGroups: true } });
    return roles.map((role) => ({ name: role.name, isSystem: role.isSystem, groups: parseDirectoryGroups(role.directoryGroups) }));
  }

  async isEnabled(): Promise<boolean> {
    return this.settings.get('ldap.enabled');
  }

  /** Checks the password and reads the account; DirectoryRejection or DirectoryUnavailable otherwise. */
  async authenticate(input: string, password: string): Promise<DirectoryUser> {
    const config = await this.settings.getMany([
      'ldap.url',
      'ldap.tlsVerify',
      'ldap.baseDn',
      'ldap.domain',
      'ldap.bindUser',
      'ldap.bindPassword',
      'ldap.usernameAttribute',
    ]);
    const urls = config['ldap.url'].split(/\s+/).filter(Boolean);
    const baseDn = config['ldap.baseDn'].trim();
    const attribute = config['ldap.usernameAttribute'].trim() || 'sAMAccountName';
    const bindUser = config['ldap.bindUser'].trim();
    const domain = config['ldap.domain'].trim().replace(/^@/, '');
    if (urls.length === 0 || !baseDn) throw new DirectoryRejection('not_configured', 'The directory server and search base are not set');
    if (!bindUser && !domain) throw new DirectoryRejection('not_configured', 'Set the sign-in domain or a lookup account');
    // An empty password would be an anonymous bind, which many directories accept.
    if (password.length === 0) throw new DirectoryRejection('invalid_password', 'Invalid user name or password');
    const username = plainUsername(input);
    if (!username) throw new DirectoryRejection('unknown_user', 'Invalid user name or password');
    const filter = `(&(|(objectClass=user)(objectClass=person)(objectClass=inetOrgPerson))(${attribute}=${escapeFilterValue(username)}))`;

    let lastError: unknown;
    for (const url of urls) {
      const client = this.connect(url, config['ldap.tlsVerify']);
      try {
        // With a lookup account: find the user's DN, then check the password by binding as it.
        // Without one (Active Directory): bind as user@domain and look the account up with it.
        if (bindUser) {
          try {
            await client.bind(bindUser, config['ldap.bindPassword']);
          } catch (error) {
            if (error instanceof InvalidCredentialsError) throw new DirectoryUnavailable('The directory refused the lookup account (check its name and password)');
            throw error;
          }
        } else {
          try {
            await client.bind(`${username}@${domain}`, password);
          } catch (error) {
            if (error instanceof InvalidCredentialsError) throw new DirectoryRejection('invalid_password', 'Invalid user name or password');
            throw error;
          }
        }
        const { searchEntries } = await client.search(baseDn, { scope: 'sub', filter, attributes: [attribute, ...USER_ATTRIBUTES], sizeLimit: 2 });
        const entry = searchEntries[0];
        if (!entry) throw new DirectoryRejection('unknown_user', 'Invalid user name or password');
        if (searchEntries.length > 1) throw new DirectoryRejection('unknown_user', `Several directory accounts are named '${username}'`);
        if (bindUser) {
          try {
            await client.bind(entry.dn, password);
          } catch (error) {
            if (error instanceof InvalidCredentialsError) throw new DirectoryRejection('invalid_password', 'Invalid user name or password');
            throw error;
          }
        }
        const groups = await this.groupsOf(client, baseDn, entry);
        return {
          username: (text(entry, attribute) ?? username).toLowerCase(),
          email: text(entry, 'mail') ?? text(entry, 'userPrincipalName'),
          firstName: text(entry, 'givenName'),
          lastName: text(entry, 'sn'),
          dn: entry.dn,
          groups,
          roles: rolesFor(groups, await this.directoryRoles()),
        };
      } catch (error) {
        if (error instanceof DirectoryRejection || error instanceof DirectoryUnavailable) throw error;
        lastError = error;
      } finally {
        await client.unbind().catch(() => undefined);
      }
    }
    throw new DirectoryUnavailable(`The directory server cannot be reached: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
  }

  /** Settings → Directory → Test sign-in: what the directory says about an account, without signing in. */
  async test(username: string, password: string): Promise<DirectoryTestResult> {
    try {
      const user = await this.authenticate(username, password);
      return {
        ok: user.roles.length > 0,
        message: user.roles.length > 0 ? `${user.username} signs in as ${user.roles.join(', ')}` : `${user.username} is in none of the configured groups and cannot sign in`,
        user,
      };
    } catch (error) {
      if (error instanceof DirectoryRejection || error instanceof DirectoryUnavailable) return { ok: false, message: error.message, user: null };
      throw error;
    }
  }

  /** memberOf, plus nested groups through Active Directory's in-chain rule (other directories: memberOf only). */
  private async groupsOf(client: DirectoryConnection, baseDn: string, entry: DirectoryEntry): Promise<string[]> {
    const groups = new Map(texts(entry, 'memberOf').map((dn) => [dn.toLowerCase(), dn]));
    try {
      const nested = await client.search(baseDn, { scope: 'sub', filter: `(member:${IN_CHAIN}:=${escapeFilterValue(entry.dn)})`, attributes: ['cn'] });
      for (const group of nested.searchEntries) groups.set(group.dn.toLowerCase(), group.dn);
    } catch {
      // Not Active Directory: the direct groups have to do.
    }
    return [...groups.values()];
  }
}

/**
 * A role's stored directory groups: a JSON array (written by the Roles page), or a list as typed in
 * the former group settings (names separated by commas, DNs by semicolons).
 */
export function parseDirectoryGroups(stored: string | null): string[] {
  if (!stored || stored.trim() === '') return [];
  const text = stored.trim();
  if (text.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean);
    } catch {
      // Not JSON after all: read it as a typed list.
    }
  }
  return splitList(text);
}

/** Every role whose groups name one of the account's groups (by CN or DN) or `*`; Admin first, then by name. */
export function rolesFor(groups: readonly string[], roles: readonly DirectoryRole[]): string[] {
  const names = new Set(groups.flatMap((dn) => [dn.toLowerCase(), commonName(dn).toLowerCase()]));
  const matching = roles.filter((role) => role.groups.some((group) => group === '*' || names.has(group.toLowerCase())));
  return sortedRoleNames(matching);
}
