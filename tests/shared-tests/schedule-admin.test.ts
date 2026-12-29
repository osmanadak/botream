import { describe, expect, it } from 'vitest';
import {
  createScheduleRequestSchema,
  cronError,
  describeCron,
  nextRunTimes,
  SETTING_DEFINITIONS,
  settingValueSchema,
  splitEmails,
  updateAgentRequestSchema,
  vaultPermissionInputSchema,
} from '@botream/shared';

describe('cron', () => {
  it('accepts five-field expressions and explains what is wrong otherwise', () => {
    expect(cronError('*/5 * * * *')).toBeNull();
    expect(cronError('0 8 * *')).toBe('Use 5 fields: minute hour day-of-month month day-of-week');
    expect(cronError('0 8 * * * *')).toMatch(/5 fields/);
    expect(cronError('61 8 * * *')).not.toBeNull();
  });

  it('computes the next run times in a time zone', () => {
    const from = new Date('2026-03-02T10:15:00Z'); // a Monday
    expect(nextRunTimes('0 12 * * *', 2, from, 'UTC').map((date) => date.toISOString())).toEqual([
      '2026-03-02T12:00:00.000Z',
      '2026-03-03T12:00:00.000Z',
    ]);
    expect(nextRunTimes('0 12 * * *', 1, from, 'Europe/Istanbul')[0]?.toISOString()).toBe('2026-03-03T09:00:00.000Z');
    expect(nextRunTimes('not a cron', 3, from)).toEqual([]);
  });

  it.each([
    ['* * * * *', 'Every minute'],
    ['*/15 * * * *', 'Every 15 minutes'],
    ['5 * * * *', 'Every hour at minute 5'],
    ['0 */2 * * *', 'Every 2 hours at minute 0'],
    ['30 7 * * *', 'Every day at 07:30'],
    ['0 9 * * 1-5', 'Weekdays at 09:00'],
    ['0 18 * * 3,5', 'Every Wednesday, Friday at 18:00'],
    ['0 6 * * 7', 'Every Sunday at 06:00'],
    ['0 6 1 * *', 'Every month on day 1 at 06:00'],
    ['0 6 1 1 *', 'Custom schedule'],
    ['0-10 6 * * *', 'Custom schedule'],
    ['0 6 * * MON', 'Custom schedule'],
    ['bad', 'Invalid schedule'],
  ])('describes %s as "%s"', (expression, description) => {
    expect(describeCron(expression)).toBe(description);
  });

  it('validates schedule requests with the cron rules', () => {
    const base = { name: 'Nightly', taskId: 1 };
    expect(createScheduleRequestSchema.safeParse({ ...base, cronExpression: '0 3 * * *' }).data).toMatchObject({
      inputs: {},
      isActive: true,
      missedExecutionPolicy: 'Skip',
    });
    const invalid = createScheduleRequestSchema.safeParse({ ...base, cronExpression: '0 3 * *' });
    expect(invalid.error?.issues[0]?.message).toMatch(/5 fields/);
  });
});

describe('system settings', () => {
  it('validates values by type and limits', () => {
    const retention = settingValueSchema(SETTING_DEFINITIONS['executions.retentionDays']);
    expect(retention.safeParse(30).success).toBe(true);
    expect(retention.safeParse(-1).success).toBe(false);
    expect(retention.safeParse(1.5).success).toBe(false);
    expect(retention.safeParse('30').success).toBe(false);

    expect(settingValueSchema(SETTING_DEFINITIONS['agents.requireApproval']).safeParse('yes').success).toBe(false);
    expect(settingValueSchema(SETTING_DEFINITIONS['smtp.password']).safeParse('secret').success).toBe(true);
  });

  it('checks email formats and trims text', () => {
    const from = settingValueSchema(SETTING_DEFINITIONS['smtp.from']);
    expect(from.safeParse('').success).toBe(true);
    expect(from.safeParse(' robots@company.com ').data).toBe('robots@company.com');
    expect(from.safeParse('robots').success).toBe(false);

    const recipients = settingValueSchema(SETTING_DEFINITIONS['notifications.scheduleFailureEmails']);
    expect(recipients.safeParse('a@x.com, b@y.com;c@z.com').success).toBe(true);
    expect(recipients.safeParse('').success).toBe(true);
    expect(recipients.safeParse('a@x.com, nope').success).toBe(false);
    expect(splitEmails(' a@x.com ; ;b@y.com, ')).toEqual(['a@x.com', 'b@y.com']);
  });

  it('has a default of the declared type for every setting', () => {
    for (const definition of Object.values(SETTING_DEFINITIONS)) {
      expect(settingValueSchema(definition).safeParse(definition.defaultValue).success).toBe(true);
    }
  });
});

describe('admin and vault requests', () => {
  it('requires something to change on an agent', () => {
    expect(updateAgentRequestSchema.safeParse({}).success).toBe(false);
    expect(updateAgentRequestSchema.safeParse({ approvalStatus: 'Approved' }).success).toBe(true);
    expect(updateAgentRequestSchema.safeParse({ approvalStatus: 'Maybe' }).success).toBe(false);
  });

  it('grants vault access to exactly one role or user, and write implies read', () => {
    expect(vaultPermissionInputSchema.safeParse({ roleId: 1, userId: 2, canRead: true, canWrite: false }).success).toBe(false);
    expect(vaultPermissionInputSchema.safeParse({ canRead: true, canWrite: false }).success).toBe(false);
    expect(vaultPermissionInputSchema.safeParse({ roleId: 1, canRead: false, canWrite: false }).success).toBe(false);
    expect(vaultPermissionInputSchema.parse({ userId: 3, canRead: false, canWrite: true })).toMatchObject({ canRead: true, canWrite: true });
  });
});
