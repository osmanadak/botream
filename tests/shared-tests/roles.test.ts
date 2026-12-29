import { describe, expect, it } from 'vitest';
import {
  createUserRequestSchema,
  DEFAULT_ROLES,
  PERMISSION_GROUPS,
  PERMISSIONS,
  saveRoleRequestSchema,
  SETTING_DEFINITIONS,
  updateRoleRequestSchema,
  updateUserRequestSchema,
  userDtoSchema,
} from '@botream/shared';

const user = { username: 'jane.doe', email: 'jane@test.local', password: 'Secret123' };

describe('permissions', () => {
  it('puts every permission in exactly one group, with a label and a description', () => {
    const grouped = PERMISSION_GROUPS.flatMap((group) => group.permissions.map((entry) => entry.key));
    expect([...grouped].sort()).toEqual([...PERMISSIONS].sort());
    for (const entry of PERMISSION_GROUPS.flatMap((group) => group.permissions)) {
      expect(entry.label.length).toBeGreaterThan(0);
      expect(entry.description.length).toBeGreaterThan(0);
    }
  });

  it('seeds Admin as the system role and the others as ordinary roles', () => {
    expect(DEFAULT_ROLES.map((role) => [role.name, role.isSystem])).toEqual([
      ['Admin', true],
      ['Developer', false],
      ['Runner', false],
      ['User', false],
    ]);
    expect(DEFAULT_ROLES.find((role) => role.name === 'Runner')!.permissions).toEqual(['tasks.run']);
  });

  it('no longer has directory group settings (they live on the roles)', () => {
    expect(Object.keys(SETTING_DEFINITIONS).filter((key) => key.endsWith('Groups'))).toEqual([]);
  });
});

describe('user and role requests', () => {
  it('reads roles, or the older single role, and needs at least one', () => {
    expect(createUserRequestSchema.parse({ ...user, roles: ['Runner', 'Developer', 'runner'] }).roles).toEqual(['Runner', 'Developer']);
    expect(createUserRequestSchema.parse({ ...user, role: 'Runner' })).toMatchObject({ roles: ['Runner'] });
    expect(createUserRequestSchema.parse({ ...user, role: 'Runner' })).not.toHaveProperty('role');
    expect(createUserRequestSchema.safeParse({ ...user }).success).toBe(false);
    expect(createUserRequestSchema.safeParse({ ...user, roles: [] }).success).toBe(false);
    expect(updateUserRequestSchema.parse({ firstName: 'Rita' })).not.toHaveProperty('roles');
    expect(updateUserRequestSchema.parse({ role: 'Developer' })).toEqual({ roles: ['Developer'] });
    expect(updateUserRequestSchema.safeParse({ roles: [] }).success).toBe(false);
  });

  it('validates role names, permissions and directory groups', () => {
    expect(saveRoleRequestSchema.parse({ name: ' Auditor ', permissions: ['audit.view', 'audit.view'] })).toEqual({ name: 'Auditor', permissions: ['audit.view'], directoryGroups: [] });
    expect(saveRoleRequestSchema.safeParse({ name: '', permissions: [] }).success).toBe(false);
    expect(saveRoleRequestSchema.safeParse({ name: 'x'.repeat(51), permissions: [] }).success).toBe(false);
    expect(saveRoleRequestSchema.safeParse({ name: 'A', permissions: ['root'] }).success).toBe(false);
    expect(saveRoleRequestSchema.parse({ name: 'A', directoryGroups: ['Ops', 'ops', ' *  '] }).directoryGroups).toEqual(['Ops', '*']);
    expect(updateRoleRequestSchema.parse({ description: null })).toEqual({ description: null });
  });

  it('describes a user with roles, permissions and the deprecated role', () => {
    const dto = {
      id: 1,
      username: 'a',
      email: 'a@b.c',
      firstName: null,
      lastName: null,
      roles: ['Admin', 'Runner'],
      permissions: ['tasks.run'],
      role: 'Admin',
      isActive: true,
      lastLoginAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      authSource: 'local',
    };
    expect(userDtoSchema.parse(dto)).toEqual(dto);
    expect(userDtoSchema.safeParse({ ...dto, permissions: ['everything'] }).success).toBe(false);
  });
});
