import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { AuthResponse, DirectoryTestResult, PaginatedUsers, RoleDto, UserDto } from '@botream/shared';
import type { DirectoryConnection, DirectoryEntry } from '../../server/src/services/directory-service.js';
import { escapeFilterValue, InvalidCredentialsError, parseDirectoryGroups, plainUsername, rolesFor } from '../../server/src/services/directory-service.js';
import { bearer, createTestApp, login, resetData } from './setup/helpers.js';

interface Account {
  dn: string;
  sAMAccountName: string;
  uid: string;
  password: string;
  mail?: string;
  givenName?: string;
  sn?: string;
  memberOf: string[];
}

const DEVELOPERS = 'CN=Botream Developers,OU=Groups,DC=company,DC=local';
const ADMINS = 'CN=Botream Admins,OU=Groups,DC=company,DC=local';
const IT = 'CN=IT Staff,OU=Groups,DC=company,DC=local';
const LOOKUP = { dn: 'CN=svc-botream,OU=Service,DC=company,DC=local', password: 'lookup-secret' };

/** A small Active Directory: accounts, nested groups (IT Staff is a member of Botream Admins), service account. */
const directory = {
  accounts: [] as Account[],
  /** Group → groups it is a member of (for the in-chain rule). */
  parents: new Map<string, string[]>([[IT, [ADMINS]]]),
  reachable: true,
  activeDirectory: true,
  binds: [] as string[],
};

function unescape(value: string): string {
  return value.replace(/\\([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function entryOf(account: Account): DirectoryEntry {
  return { dn: account.dn, sAMAccountName: account.sAMAccountName, uid: account.uid, mail: account.mail ?? [], givenName: account.givenName ?? [], sn: account.sn ?? [], memberOf: account.memberOf };
}

function connect(url: string): DirectoryConnection {
  return {
    async bind(dn, password) {
      if (!directory.reachable || url.includes('down')) throw new Error('connect ECONNREFUSED 10.0.0.1:636');
      directory.binds.push(dn);
      if (dn === LOOKUP.dn && password === LOOKUP.password) return;
      const account = directory.accounts.find((candidate) => candidate.dn === dn || `${candidate.sAMAccountName}@company.local`.toLowerCase() === dn.toLowerCase());
      if (!account || account.password !== password) throw new InvalidCredentialsError('80090308: LdapErr: DSID-0C09044E, comment: AcceptSecurityContext error');
    },
    async search(_base, { filter }) {
      const chain = /^\(member:1\.2\.840\.113556\.1\.4\.1941:=(.*)\)$/.exec(filter);
      if (chain) {
        if (!directory.activeDirectory) throw new Error('Unsupported matching rule');
        const account = directory.accounts.find((candidate) => candidate.dn === unescape(chain[1]!));
        const found = new Set<string>();
        const visit = (group: string) => {
          if (found.has(group)) return;
          found.add(group);
          for (const parent of directory.parents.get(group) ?? []) visit(parent);
        };
        for (const group of account?.memberOf ?? []) visit(group);
        return { searchEntries: [...found].map((dn) => ({ dn })) };
      }
      const match = /\((sAMAccountName|uid)=([^)]*)\)\)$/.exec(filter);
      const name = match ? unescape(match[2]!).toLowerCase() : '';
      const attribute = match?.[1] === 'uid' ? 'uid' : 'sAMAccountName';
      return { searchEntries: directory.accounts.filter((account) => account[attribute].toLowerCase() === name).map(entryOf) };
    },
    async unbind() {},
  };
}

let app: FastifyInstance;
let adminToken: string;

beforeAll(async () => {
  app = await createTestApp({ directoryConnect: connect });
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetData(app);
  directory.reachable = true;
  directory.activeDirectory = true;
  directory.binds = [];
  directory.accounts = [
    { dn: 'CN=Ali Veli,OU=Staff,DC=company,DC=local', sAMAccountName: 'Ali', uid: 'ali', password: 'ali-pass', mail: 'ali@company.com', givenName: 'Ali', sn: 'Veli', memberOf: [DEVELOPERS] },
    { dn: 'CN=Ayse Kaya,OU=Staff,DC=company,DC=local', sAMAccountName: 'ayse', uid: 'ayse', password: 'ayse-pass', memberOf: [IT] },
    { dn: 'CN=Guest,OU=Staff,DC=company,DC=local', sAMAccountName: 'guest', uid: 'guest', password: 'guest-pass', memberOf: [] },
  ];
  adminToken = (await login(app, 'admin')).body.accessToken;
  await configure({
    'ldap.enabled': true,
    'ldap.url': 'ldaps://dc01.company.local:636',
    'ldap.baseDn': 'DC=company,DC=local',
    'ldap.domain': 'company.local',
  });
  await setGroups('Admin', ['Botream Admins']);
  await setGroups('Developer', [DEVELOPERS]);
  await setGroups('Runner', ['Botream Operators']);
});

/** The directory groups of a role (Administration → Roles). */
async function setGroups(roleName: string, directoryGroups: string[]): Promise<void> {
  const roles = (await app.inject({ method: 'GET', url: '/api/roles', headers: bearer(adminToken) })).json<RoleDto[]>();
  const role = roles.find((candidate) => candidate.name === roleName)!;
  const response = await app.inject({ method: 'PUT', url: `/api/roles/${role.id}`, headers: bearer(adminToken), payload: { directoryGroups } });
  expect(response.statusCode).toBe(200);
}

async function configure(values: Record<string, boolean | string>): Promise<void> {
  const response = await app.inject({ method: 'PUT', url: '/api/settings', headers: bearer(adminToken), payload: { values } });
  expect(response.statusCode).toBe(200);
}

function signIn(username: string, password: string) {
  return app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
}

async function auditReasons(): Promise<unknown[]> {
  const entries = await app.prisma.auditLog.findMany({ where: { action: 'LOGIN_FAILED' }, orderBy: { id: 'asc' } });
  return entries.map((entry) => (JSON.parse(entry.details ?? '{}') as { reason?: string }).reason);
}

describe('directory sign-in', () => {
  it('creates the account at the first sign-in with the roles of its groups, and follows the directory afterwards', async () => {
    const first = await signIn('COMPANY\\ali', 'ali-pass');
    expect(first.statusCode).toBe(200);
    expect(first.json<AuthResponse>().user).toMatchObject({ username: 'ali', email: 'ali@company.com', firstName: 'Ali', lastName: 'Veli', roles: ['Developer'], role: 'Developer', authSource: 'directory' });
    expect(directory.binds).toContain('ali@company.local');

    // Moved into a group nested in the admin group: the next sign-in is as Admin only.
    directory.accounts[0]!.memberOf = [IT];
    const second = await signIn('ali@company.local', 'ali-pass');
    expect(second.json<AuthResponse>().user.roles).toEqual(['Admin']);
    expect(await app.prisma.user.count({ where: { username: 'ali' } })).toBe(1);

    const actions = (await app.prisma.auditLog.findMany({ where: { entityType: 'User', entityId: String(first.json<AuthResponse>().user.id) }, orderBy: { id: 'asc' } })).map((entry) => entry.action);
    expect(actions).toEqual(['USER_CREATE', 'LOGIN_SUCCESS', 'USER_UPDATE', 'LOGIN_SUCCESS']);
  });

  it('gives every role whose groups the account is in, with the union of their permissions', async () => {
    directory.accounts[0]!.memberOf = [DEVELOPERS, 'CN=Botream Operators,OU=Groups,DC=company,DC=local'];
    const user = (await signIn('ali', 'ali-pass')).json<AuthResponse>().user;
    expect(user.roles).toEqual(['Developer', 'Runner']);
    expect(user.permissions).toContain('tasks.edit');
    expect(user.permissions).not.toContain('users.manage');
  });

  it('refuses wrong passwords, unknown people, people in no group and deactivated accounts', async () => {
    expect((await signIn('ali', 'wrong')).statusCode).toBe(401);
    expect((await signIn('nobody', 'x')).statusCode).toBe(401);
    expect((await signIn('ali', '')).statusCode).toBe(400);
    const noGroup = await signIn('guest', 'guest-pass');
    expect(noGroup.statusCode).toBe(401);
    expect(noGroup.json<{ message: string }>().message).toContain('has no access to Botream');
    expect(await app.prisma.user.count({ where: { username: 'guest' } })).toBe(0);

    // * among a role's groups lets everyone in.
    await setGroups('User', ['*']);
    expect((await signIn('guest', 'guest-pass')).json<AuthResponse>().user.roles).toEqual(['User']);

    const ali = (await signIn('ali', 'ali-pass')).json<AuthResponse>().user;
    await app.inject({ method: 'DELETE', url: `/api/users/${ali.id}`, headers: bearer(adminToken) });
    expect((await signIn('ali', 'ali-pass')).statusCode).toBe(401);
    // Active Directory cannot tell an unknown name from a wrong password (and nor do we).
    expect(await auditReasons()).toEqual(['invalid_password', 'invalid_password', 'no_group', 'inactive_user']);
  });

  it('keeps local accounts local and never lets the directory take them over', async () => {
    directory.accounts.push({ dn: 'CN=Developer,OU=Staff,DC=company,DC=local', sAMAccountName: 'developer', uid: 'developer', password: 'dir-pass', memberOf: [ADMINS] });
    expect((await signIn('developer', 'Passw0rd-Test')).json<AuthResponse>().user).toMatchObject({ role: 'Developer', authSource: 'local' });
    expect((await signIn('developer', 'dir-pass')).statusCode).toBe(401);
    expect((await signIn('COMPANY\\developer', 'dir-pass')).statusCode).toBe(401);
    expect(directory.binds).toEqual([]);

    // Directory sign-in off: directory accounts cannot sign in at all.
    await signIn('ali', 'ali-pass');
    await configure({ 'ldap.enabled': false });
    expect((await signIn('ali', 'ali-pass')).statusCode).toBe(401);
  });

  it('works with a lookup account and the uid attribute (directories other than Active Directory)', async () => {
    directory.activeDirectory = false;
    directory.accounts[1]!.memberOf = [ADMINS];
    await configure({ 'ldap.bindUser': LOOKUP.dn, 'ldap.bindPassword': LOOKUP.password, 'ldap.usernameAttribute': 'uid', 'ldap.domain': '' });
    const signedIn = await signIn('ayse', 'ayse-pass');
    expect(signedIn.json<AuthResponse>().user).toMatchObject({ username: 'ayse', roles: ['Admin'], email: 'ayse@directory.invalid' });
    expect(directory.binds).toEqual([LOOKUP.dn, 'CN=Ayse Kaya,OU=Staff,DC=company,DC=local']);

    await configure({ 'ldap.bindPassword': 'changed' });
    const refused = await signIn('ayse', 'ayse-pass');
    expect(refused.statusCode).toBe(401);
    expect(refused.json<{ message: string }>().message).toContain('cannot be reached');
  });

  it('says so when the directory cannot be reached, after trying every server', async () => {
    await configure({ 'ldap.url': 'ldaps://down1:636 ldaps://dc02.company.local:636' });
    expect((await signIn('ali', 'ali-pass')).statusCode).toBe(200);
    directory.reachable = false;
    const down = await signIn('ali', 'ali-pass');
    expect(down.statusCode).toBe(401);
    expect(down.json<{ message: string }>().message).toBe('The directory server cannot be reached. Try again later or ask your administrator.');
  });

  it('leaves the password and the roles of directory accounts to the directory', async () => {
    const ali = (await signIn('ali', 'ali-pass')).json<AuthResponse>().user;
    const update = (payload: object) => app.inject({ method: 'PUT', url: `/api/users/${ali.id}`, headers: bearer(adminToken), payload });
    expect((await update({ password: 'New-Passw0rd!' })).statusCode).toBe(400);
    expect((await update({ role: 'Admin' })).statusCode).toBe(400);
    expect((await update({ roles: ['Developer', 'Runner'] })).statusCode).toBe(400);
    // The same roles (the form sends them back unchanged) are fine.
    expect((await update({ roles: ['developer'] })).statusCode).toBe(200);
    expect((await update({ firstName: 'Ali K.' })).statusCode).toBe(200);
    const users = (await app.inject({ method: 'GET', url: '/api/users?search=ali', headers: bearer(adminToken) })).json<PaginatedUsers>();
    expect(users.items.map((user: UserDto) => user.authSource)).toEqual(['directory']);
  });

  it('tests an account from the settings page without creating it', async () => {
    const test = (username: string, password: string) =>
      app.inject({ method: 'POST', url: '/api/settings/directory/test', headers: bearer(adminToken), payload: { username, password } }).then((response) => response.json<DirectoryTestResult>());
    expect(await test('ayse', 'ayse-pass')).toMatchObject({ ok: true, message: 'ayse signs in as Admin', user: { groups: [IT, ADMINS], roles: ['Admin'] } });
    expect(await test('guest', 'guest-pass')).toMatchObject({ ok: false, user: { roles: [] } });
    expect(await test('ali', 'nope')).toEqual({ ok: false, message: 'Invalid user name or password', user: null });
    expect(await app.prisma.user.count({ where: { authSource: 'directory' } })).toBe(0);
    expect(await app.prisma.auditLog.count({ where: { action: 'DIRECTORY_TEST' } })).toBe(3);
  });
});

describe('directory helpers', () => {
  it('escapes filter values and reads user names however they are written', () => {
    expect(escapeFilterValue('a*b(c)\\d')).toBe('a\\2ab\\28c\\29\\5cd');
    expect(['COMPANY\\ali', 'ali@company.local', ' ali '].map(plainUsername)).toEqual(['ali', 'ali', 'ali']);
  });

  it('gives every role whose groups match by name or DN, Admin first', () => {
    const roles = [
      { name: 'Developer', isSystem: false, groups: [DEVELOPERS] },
      { name: 'Admin', isSystem: true, groups: ['Botream Admins'] },
      { name: 'Auditors', isSystem: false, groups: [] },
    ];
    expect(rolesFor([DEVELOPERS, ADMINS], roles)).toEqual(['Admin', 'Developer']);
    expect(rolesFor(['CN=botream developers,OU=Groups,DC=company,DC=local'], roles)).toEqual(['Developer']);
    expect(rolesFor([IT], roles)).toEqual([]);
    expect(rolesFor([IT], [...roles, { name: 'Everyone', isSystem: false, groups: ['*'] }])).toEqual(['Everyone']);
  });

  it('reads stored directory groups as JSON or as the list typed in the former settings', () => {
    expect(parseDirectoryGroups('["Botream Admins","CN=A,DC=x"]')).toEqual(['Botream Admins', 'CN=A,DC=x']);
    expect(parseDirectoryGroups('Botream Admins, Botream Ops')).toEqual(['Botream Admins', 'Botream Ops']);
    expect(parseDirectoryGroups(`${DEVELOPERS};CN=Dev2,DC=x`)).toEqual([DEVELOPERS, 'CN=Dev2,DC=x']);
    expect(parseDirectoryGroups(null)).toEqual([]);
  });
});
