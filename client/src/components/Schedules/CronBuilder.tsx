import { useEffect, useMemo, useState } from 'react';
import { Checkbox, Input, InputNumber, Select, TimePicker } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { cronError, nextRunTimes } from '@botream/shared';
import { getLocale, t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { useSchedulerStatus } from '@/hooks/useSchedules';
import { describeSchedule, weekdayName } from '@/utils/schedule';

type Mode = 'minutes' | 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'custom';

interface Parts {
  mode: Mode;
  every: number;
  minute: number;
  time: Dayjs;
  days: number[];
  dayOfMonth: number;
  custom: string;
}

const MODES: { value: Mode; label: string }[] = [
  { value: 'minutes', label: t('Every few minutes') },
  { value: 'hourly', label: t('Every hour') },
  { value: 'daily', label: t('Every day') },
  { value: 'weekdays', label: t('Weekdays ({first}–{last})', { first: weekdayName(1, 'short'), last: weekdayName(5, 'short') }) },
  { value: 'weekly', label: t('Certain days of the week') },
  { value: 'monthly', label: t('Once a month') },
  { value: 'custom', label: t('Custom (cron expression)') },
];

const WEEK_DAYS = [1, 2, 3, 4, 5, 6, 0].map((value) => ({ value, label: weekdayName(value, 'short') }));

/** cronError's own message; others come from the cron parser (English, shown as details). */
const FIELD_COUNT_ERROR = 'Use 5 fields: minute hour day-of-month month day-of-week';

const DEFAULTS: Parts = { mode: 'daily', every: 15, minute: 0, time: dayjs().hour(8).minute(0), days: [1], dayOfMonth: 1, custom: '0 8 * * *' };

function build(parts: Parts): string {
  const minute = parts.time.minute();
  const hour = parts.time.hour();
  switch (parts.mode) {
    case 'minutes':
      return `*/${parts.every} * * * *`;
    case 'hourly':
      return `${parts.minute} * * * *`;
    case 'daily':
      return `${minute} ${hour} * * *`;
    case 'weekdays':
      return `${minute} ${hour} * * 1-5`;
    case 'weekly':
      return `${minute} ${hour} * * ${[...parts.days].sort((a, b) => a - b).join(',') || '1'}`;
    case 'monthly':
      return `${minute} ${hour} ${parts.dayOfMonth} * *`;
    default:
      return parts.custom.trim();
  }
}

/** Reads an expression back into the builder; anything it cannot show is "custom". */
function parse(expression: string): Parts {
  const fields = expression.trim().split(/\s+/);
  const base: Parts = { ...DEFAULTS, mode: 'custom', custom: expression };
  if (fields.length !== 5) return base;
  const [minute, hour, dom, month, dow] = fields as [string, string, string, string, string];
  const at = (h: string, m: string) => dayjs().hour(Number(h)).minute(Number(m));
  const num = (value: string) => /^\d+$/.test(value);
  const everyMinutes = /^\*\/(\d+)$/.exec(minute);
  if (everyMinutes && hour === '*' && dom === '*' && month === '*' && dow === '*') return { ...base, mode: 'minutes', every: Number(everyMinutes[1]) };
  if (num(minute) && hour === '*' && dom === '*' && month === '*' && dow === '*') return { ...base, mode: 'hourly', minute: Number(minute) };
  if (!num(minute) || !num(hour) || month !== '*') return base;
  if (dom === '*' && dow === '*') return { ...base, mode: 'daily', time: at(hour, minute) };
  if (dom === '*' && dow === '1-5') return { ...base, mode: 'weekdays', time: at(hour, minute) };
  if (dom === '*' && /^[0-6](,[0-6])*$/.test(dow)) return { ...base, mode: 'weekly', time: at(hour, minute), days: dow.split(',').map(Number) };
  if (num(dom) && dow === '*') return { ...base, mode: 'monthly', time: at(hour, minute), dayOfMonth: Number(dom) };
  return base;
}

interface CronBuilderProps {
  value?: string;
  onChange?: (value: string) => void;
}

/** Friendly schedule picker that produces a 5-field cron expression, with a preview of the next runs. */
export function CronBuilder({ value, onChange }: CronBuilderProps) {
  const [parts, setParts] = useState<Parts>(() => (value ? parse(value) : DEFAULTS));

  // Follow the form: it sets the value after this mounts (editing loads the schedule's expression,
  // a new schedule starts empty and gets the builder's default).
  useEffect(() => {
    if (!value) onChange?.(build(parts));
    else if (value !== build(parts)) setParts(parse(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const update = (patch: Partial<Parts>) => {
    const next = { ...parts, ...patch };
    if (patch.mode && patch.mode !== 'custom') next.custom = build(next);
    if (patch.mode === 'custom') next.custom = build(parts);
    setParts(next);
    onChange?.(build(next));
  };

  const expression = build(parts);
  const error = cronError(expression);
  // Runs follow the server's clock; the preview shows them in the server's time zone too.
  const timeZone = useSchedulerStatus().data?.timeZone;
  const upcoming = useMemo(() => (error ? [] : nextRunTimes(expression, 3, new Date(), timeZone)), [expression, error, timeZone]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select<Mode> value={parts.mode} onChange={(mode) => update({ mode })} options={MODES} style={{ width: 230 }} />
        {parts.mode === 'minutes' && (
          <>
            <span style={{ color: palette.textMuted }}>{t('every')}</span>
            <Select<number>
              value={parts.every}
              onChange={(every) => update({ every })}
              options={[1, 2, 5, 10, 15, 20, 30].map((minutes) => ({ value: minutes, label: t('{minutes} min', { minutes }) }))}
              style={{ width: 100 }}
            />
          </>
        )}
        {parts.mode === 'hourly' && (
          <>
            <span style={{ color: palette.textMuted }}>{t('at minute')}</span>
            <InputNumber min={0} max={59} value={parts.minute} onChange={(minute) => update({ minute: minute ?? 0 })} style={{ width: 80 }} />
          </>
        )}
        {['daily', 'weekdays', 'weekly', 'monthly'].includes(parts.mode) && (
          <>
            {parts.mode === 'monthly' && (
              <>
                <span style={{ color: palette.textMuted }}>{t('on day')}</span>
                <InputNumber min={1} max={31} value={parts.dayOfMonth} onChange={(day) => update({ dayOfMonth: day ?? 1 })} style={{ width: 72 }} />
              </>
            )}
            <span style={{ color: palette.textMuted }}>{t('at')}</span>
            <TimePicker value={parts.time} format="HH:mm" minuteStep={5} allowClear={false} needConfirm={false} onChange={(time) => time && update({ time })} />
          </>
        )}
      </div>
      {parts.mode === 'weekly' && (
        <Checkbox.Group value={parts.days} onChange={(days) => update({ days: days as number[] })} options={WEEK_DAYS} />
      )}
      {parts.mode === 'custom' && (
        <Input
          value={parts.custom}
          onChange={(event) => update({ custom: event.target.value })}
          placeholder={t('minute hour day-of-month month day-of-week, e.g. {example}', { example: '0 8 * * 1-5' })}
          style={{ fontFamily: "'Cascadia Code', Consolas, monospace" }}
          status={error ? 'error' : undefined}
        />
      )}
      <div className="rounded-lg px-3 py-2" style={{ background: palette.pageBg, border: `1px solid ${palette.border}`, fontSize: 13 }}>
        {error ? (
          <span style={{ color: palette.danger }}>
            {error === FIELD_COUNT_ERROR ? t(FIELD_COUNT_ERROR) : (
              <>
                {t('Not a valid cron expression')}: <code>{error}</code>
              </>
            )}
          </span>
        ) : (
          <>
            <div style={{ color: palette.textStrong, fontWeight: 550 }}>
              {describeSchedule(expression)} <code style={{ color: palette.textSubtle, fontWeight: 400, marginLeft: 6 }}>{expression}</code>
            </div>
            <div style={{ color: palette.textMuted, marginTop: 2 }}>
              {t('Next:')} {upcoming.map((run) => run.toLocaleString(getLocale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone })).join('  ·  ')}
              {timeZone && timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone && <span> ({t('server time, {zone}', { zone: timeZone })})</span>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
