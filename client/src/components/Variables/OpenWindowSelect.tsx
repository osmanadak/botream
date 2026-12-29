import { Alert, Button, Select, Space, Tooltip } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import type { OpenWindow } from '@botream/shared';
import { useOpenWindows } from '@/hooks/useOpenWindows';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

interface OpenWindowSelectProps {
  onPick: (window: OpenWindow) => void;
}

const windowKey = (window: OpenWindow) => `${window.title}|${window.path ?? window.processName}`;

/** Drop-down of the windows open on the agent machine (asks for the agent when several are online). */
export function OpenWindowSelect({ onPick }: OpenWindowSelectProps) {
  const { state, agents, agentId, setAgentId, refresh } = useOpenWindows(true);
  const windows = state.name === 'loaded' ? state.windows : [];

  return (
    <div className="flex flex-col gap-2">
      {state.name === 'choose-agent' && (
        <Select
          className="w-full"
          placeholder={t('Several agents are online - choose the agent machine')}
          value={agentId}
          onChange={setAgentId}
          options={agents.map((agent) => ({ value: agent.id, label: `${agent.name}${agent.machineName ? ` (${agent.machineName})` : ''}` }))}
        />
      )}
      <Space.Compact className="w-full">
        <Select<string>
          showSearch
          className="w-full"
          loading={state.name === 'loading'}
          disabled={state.name !== 'loaded'}
          placeholder={state.name === 'loaded' ? t('Choose an open window') : state.name === 'loading' ? t('Loading open windows…') : t('No window list')}
          optionFilterProp="search"
          notFoundContent={t('No matching windows')}
          onChange={(key) => {
            const window = windows.find((candidate) => windowKey(candidate) === key);
            if (window) onPick(window);
          }}
          options={windows.map((window) => ({
            value: windowKey(window),
            label: window.title,
            search: `${window.title} ${window.processName}`,
            detail: window.path ?? (window.processName || t('Store app (matched by title)')),
          }))}
          optionRender={(option) => (
            <div className="flex min-w-0 flex-col py-0.5 leading-tight">
              <span className="truncate" style={{ color: palette.textStrong }}>
                {option.data.label}
              </span>
              <span className="truncate" style={{ color: palette.textMuted, fontSize: 12 }}>
                {option.data.detail}
              </span>
            </div>
          )}
        />
        <Tooltip title={t('Refresh the window list')}>
          <Button icon={<ReloadOutlined />} aria-label={t('Refresh the window list')} onClick={refresh} disabled={state.name === 'loading'} />
        </Tooltip>
      </Space.Compact>
      {state.name === 'error' && <Alert type="warning" showIcon message={state.message} />}
    </div>
  );
}
