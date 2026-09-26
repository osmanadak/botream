import { CronExpressionParser } from 'cron-parser';

/**
 * Standard 5-field cron (minute hour day-of-month month day-of-week), evaluated in the
 * server's time zone. Shared by the server (validation, next run) and the editor (preview).
 */

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Why the expression is not usable, or null when it is. */
export function cronError(expression: string): string | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return 'Use 5 fields: minute hour day-of-month month day-of-week';
  try {
    CronExpressionParser.parse(expression.trim());
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : 'Invalid cron expression';
  }
}

/** The next `count` run times after `from` (empty for an invalid expression). */
export function nextRunTimes(expression: string, count: number, from: Date = new Date(), tz?: string): Date[] {
  if (cronError(expression)) return [];
  const interval = CronExpressionParser.parse(expression.trim(), { currentDate: from, ...(tz ? { tz } : {}) });
  return Array.from({ length: count }, () => interval.next().toDate());
}

function time(hour: string, minute: string): string {
  return `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
}

const isNumber = (field: string) => /^\d+$/.test(field);

/** Plain-English description of the common shapes; "Custom schedule" for anything else. */
export function describeCron(expression: string): string {
  if (cronError(expression)) return 'Invalid schedule';
  const [minute, hour, dayOfMonth, month, dayOfWeek] = expression.trim().split(/\s+/) as [string, string, string, string, string];
  const everyDay = dayOfMonth === '*' && month === '*' && dayOfWeek === '*';

  if (minute === '*' && hour === '*' && everyDay) return 'Every minute';
  const everyMinutes = /^\*\/(\d+)$/.exec(minute);
  if (everyMinutes && hour === '*' && everyDay) return `Every ${everyMinutes[1]} minutes`;
  if (isNumber(minute) && hour === '*' && everyDay) return `Every hour at minute ${minute}`;
  const everyHours = /^\*\/(\d+)$/.exec(hour);
  if (isNumber(minute) && everyHours && everyDay) return `Every ${everyHours[1]} hours at minute ${minute}`;
  if (!isNumber(minute) || !isNumber(hour)) return 'Custom schedule';

  const at = time(hour, minute);
  if (everyDay) return `Every day at ${at}`;
  if (dayOfMonth === '*' && month === '*') {
    if (dayOfWeek === '1-5') return `Weekdays at ${at}`;
    const days = dayOfWeek.split(',');
    if (days.every((day) => /^[0-7]$/.test(day))) return `Every ${days.map((day) => DAY_NAMES[Number(day) % 7]).join(', ')} at ${at}`;
  }
  if (isNumber(dayOfMonth) && month === '*' && dayOfWeek === '*') return `Every month on day ${dayOfMonth} at ${at}`;
  return 'Custom schedule';
}
