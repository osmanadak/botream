import { useMemo, useRef, useState } from 'react';
import { Button, Empty, Input, Segmented, Tooltip } from 'antd';
import { SearchOutlined, VerticalAlignBottomOutlined } from '@ant-design/icons';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import type { ExecutionLogDto } from '@botream/shared';
import { getLocale, t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

type LevelFilter = 'all' | 'Info' | 'Warning' | 'Error' | 'Debug';

/** "Info" shows Info and above; "Debug" shows only debug lines. */
const SHOWN: Record<LevelFilter, ReadonlySet<ExecutionLogDto['level']>> = {
  all: new Set(['Debug', 'Info', 'Warning', 'Error']),
  Info: new Set(['Info', 'Warning', 'Error']),
  Warning: new Set(['Warning', 'Error']),
  Error: new Set(['Error']),
  Debug: new Set(['Debug']),
};

const LEVEL_STYLE: Record<ExecutionLogDto['level'], { color: string; badge: string; background: string }> = {
  Debug: { color: palette.textSubtle, badge: 'DBG', background: '#f2f4f7' },
  Info: { color: palette.text, badge: 'INF', background: '#e7eef6' },
  Warning: { color: '#b45309', badge: 'WRN', background: '#fffbeb' },
  Error: { color: palette.danger, badge: 'ERR', background: '#fef2f2' },
};

const MONOSPACE = "'Cascadia Code', Consolas, monospace";

function LogRow({ log }: { log: ExecutionLogDto }) {
  const style = LEVEL_STYLE[log.level];
  return (
    <div
      className="flex gap-3 px-4 py-[3px]"
      style={{ fontFamily: MONOSPACE, fontSize: 12.5, lineHeight: '20px', background: log.level === 'Error' ? '#fff7f7' : undefined }}
    >
      <span className="shrink-0" style={{ color: palette.textSubtle }}>
        {new Date(log.timestamp).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
      </span>
      <span className="shrink-0 rounded px-1 text-center" style={{ color: style.color, background: style.background, fontSize: 11, width: 34, height: 18, lineHeight: '18px', marginTop: 1 }}>
        {style.badge}
      </span>
      <span className="w-12 shrink-0 text-right" style={{ color: palette.textSubtle }} title={log.commandType ?? undefined}>
        {log.lineNumber !== null ? `L${log.lineNumber}` : ''}
      </span>
      <span className="min-w-0 whitespace-pre-wrap break-words" style={{ color: style.color }}>
        {log.message}
      </span>
    </div>
  );
}

interface LogViewerProps {
  logs: ExecutionLogDto[];
  live: boolean;
  height?: number | string;
}

/**
 * Virtualised log list (handles hundreds of thousands of lines) with level filter, search and
 * follow mode: while following, new lines scroll into view; scrolling up pauses it.
 */
export function LogViewer({ logs, live, height }: LogViewerProps) {
  const [level, setLevel] = useState<LevelFilter>('all');
  const [search, setSearch] = useState('');
  const [following, setFollowing] = useState(true);
  const list = useRef<VirtuosoHandle>(null);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return logs.filter((log) => SHOWN[level].has(log.level) && (!term || log.message.toLowerCase().includes(term)));
  }, [logs, level, search]);
  const counts = useMemo(() => {
    const byLevel = { Warning: 0, Error: 0 };
    for (const log of logs) if (log.level === 'Warning' || log.level === 'Error') byLevel[log.level]++;
    return byLevel;
  }, [logs]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5" style={{ borderBottom: `1px solid ${palette.border}` }}>
        <Segmented<LevelFilter>
          size="small"
          value={level}
          onChange={setLevel}
          options={[
            { value: 'all', label: t('All {count}', { count: logs.length }) },
            { value: 'Info', label: t('Info +') },
            { value: 'Warning', label: t('Warnings {count}', { count: counts.Warning + counts.Error }) },
            { value: 'Error', label: t('Errors {count}', { count: counts.Error }) },
            { value: 'Debug', label: t('Debug') },
          ]}
        />
        <Input
          size="small"
          allowClear
          prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
          placeholder={t('Search in log')}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          style={{ width: 220 }}
        />
        <Tooltip title={following ? t('Following new lines') : t('Jump to the latest line and follow')}>
          <Button
            size="small"
            className="ml-auto"
            type={following ? 'primary' : 'default'}
            ghost={following}
            icon={<VerticalAlignBottomOutlined />}
            onClick={() => {
              setFollowing(true);
              list.current?.scrollToIndex({ index: 'LAST', behavior: 'smooth' });
            }}
          >
            {live ? t('Follow') : t('Latest')}
          </Button>
        </Tooltip>
      </div>
      {/* The list fills whatever height the flex layout gives this box. */}
      <div className="relative min-h-0 flex-1" style={{ background: '#fbfbfc', height }}>
        {visible.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={logs.length === 0 ? (live ? t('Waiting for log lines…') : t('No log lines')) : t('No lines match the filter')}
            className="m-0 pt-12"
          />
        ) : (
          <Virtuoso
            ref={list}
            data={visible}
            style={{ position: 'absolute', inset: 0 }}
            followOutput={following ? 'smooth' : false}
            atBottomStateChange={(atBottom) => setFollowing(atBottom)}
            atBottomThreshold={40}
            initialTopMostItemIndex={visible.length - 1}
            itemContent={(_, log) => <LogRow log={log} />}
          />
        )}
      </div>
    </div>
  );
}
