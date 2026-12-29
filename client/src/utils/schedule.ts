import { cronError } from '@botream/shared';
import { getLocale, t } from '@/i18n';

/** A day of the week (0 = Sunday … 6 = Saturday, 7 = Sunday too) in the app's language. */
export function weekdayName(day: number, width: 'long' | 'short' = 'long'): string {
  // 1 January 2023 was a Sunday.
  return new Intl.DateTimeFormat(getLocale(), { weekday: width }).format(new Date(2023, 0, 1 + (day % 7)));
}

function time(hour: string, minute: string): string {
  return `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
}

const isNumber = (field: string) => /^\d+$/.test(field);

/**
 * The schedule in words, in the app's language. Mirrors `describeCron` from @botream/shared (which
 * stays English for the server): the common shapes, "Custom schedule" for anything else.
 */
export function describeSchedule(expression: string): string {
  if (cronError(expression)) return t('Invalid schedule');
  const [minute, hour, dayOfMonth, month, dayOfWeek] = expression.trim().split(/\s+/) as [string, string, string, string, string];
  const everyDay = dayOfMonth === '*' && month === '*' && dayOfWeek === '*';

  if (minute === '*' && hour === '*' && everyDay) return t('Every minute');
  const everyMinutes = /^\*\/(\d+)$/.exec(minute);
  if (everyMinutes && hour === '*' && everyDay) return t('Every {count} minutes', { count: everyMinutes[1] });
  if (isNumber(minute) && hour === '*' && everyDay) return t('Every hour at minute {minute}', { minute });
  const everyHours = /^\*\/(\d+)$/.exec(hour);
  if (isNumber(minute) && everyHours && everyDay) return t('Every {count} hours at minute {minute}', { count: everyHours[1], minute });
  if (!isNumber(minute) || !isNumber(hour)) return t('Custom schedule');

  const at = time(hour, minute);
  if (everyDay) return t('Every day at {time}', { time: at });
  if (dayOfMonth === '*' && month === '*') {
    if (dayOfWeek === '1-5') return t('Weekdays at {time}', { time: at });
    const days = dayOfWeek.split(',');
    if (days.every((day) => /^[0-7]$/.test(day))) {
      return t('Every {days} at {time}', { days: days.map((day) => weekdayName(Number(day))).join(', '), time: at });
    }
  }
  if (isNumber(dayOfMonth) && month === '*' && dayOfWeek === '*') return t('Every month on day {day} at {time}', { day: dayOfMonth, time: at });
  return t('Custom schedule');
}
