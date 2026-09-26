import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Empty, Input, Modal, Select, Spin } from 'antd';
import { AppstoreOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import type { OpenWindow } from '@task1/shared';
import { useAgents } from '@/hooks/useExecutions';
import { captureService } from '@/services/captureService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage, toApiError } from '@/utils/apiError';

interface WindowPickerModalProps {
  open: boolean;
  onPick: (window: OpenWindow) => void;
  onClose: () => void;
}

type State = { name: 'loading' } | { name: 'choose-agent' } | { name: 'loaded'; windows: OpenWindow[] } | { name: 'error'; message: string };

/** Lists the windows open on the agent machine and returns the one the user chooses. */
export function WindowPickerModal({ open, onPick, onClose }: WindowPickerModalProps) {
  const { data: agents = [] } = useAgents(open);
  const online = agents.filter((agent) => agent.status !== 'Offline');
  const [agentId, setAgentId] = useState<number | undefined>();
  const [state, setState] = useState<State>({ name: 'loading' });
  const [search, setSearch] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setState({ name: 'loading' });
    captureService.listWindows(agentId).then(
      (windows) => active && setState({ name: 'loaded', windows }),
      (error: unknown) => {
        if (!active) return;
        const apiError = toApiError(error);
        if (apiError?.statusCode === 409 && apiError.message.startsWith('Several agents are online')) setState({ name: 'choose-agent' });
        else setState({ name: 'error', message: getErrorMessage(error, 'Could not list the windows') });
      },
    );
    return () => {
      active = false;
    };
  }, [open, agentId, reload]);

  useEffect(() => {
    if (open) setSearch('');
  }, [open]);

  const filtered = useMemo(() => {
    if (state.name !== 'loaded') return [];
    const term = search.trim().toLowerCase();
    return term ? state.windows.filter((window) => `${window.title} ${window.processName}`.toLowerCase().includes(term)) : state.windows;
  }, [state, search]);

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={
        <span className="flex items-center gap-2">
          <AppstoreOutlined style={{ color: palette.primary }} /> Choose a window
        </span>
      }
      footer={
        <Button icon={<ReloadOutlined />} onClick={() => setReload((value) => value + 1)} disabled={state.name === 'loading'}>
          Refresh
        </Button>
      }
      width={560}
      destroyOnHidden
    >
      {state.name === 'choose-agent' && (
        <div className="py-2">
          <div style={{ color: palette.textMuted, marginBottom: 8 }}>Several agents are online. Choose the one whose windows you want to see:</div>
          <Select
            className="w-full"
            placeholder="Agent"
            value={agentId}
            onChange={setAgentId}
            options={online.map((agent) => ({ value: agent.id, label: `${agent.name}${agent.machineName ? ` (${agent.machineName})` : ''}` }))}
          />
        </div>
      )}
      {state.name === 'error' && <Alert type="warning" showIcon message={state.message} className="my-2" />}
      {state.name === 'loading' && (
        <div className="flex justify-center py-10">
          <Spin />
        </div>
      )}
      {state.name === 'loaded' && (
        <>
          <Input
            allowClear
            autoFocus
            prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
            placeholder="Search by title or program"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="mb-3"
          />
          {filtered.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No matching windows" />
          ) : (
            <div className="-mx-2 max-h-96 overflow-y-auto">
              {filtered.map((window) => (
                <button
                  key={`${window.title}|${window.path ?? ''}`}
                  type="button"
                  onClick={() => {
                    onPick(window);
                    onClose();
                  }}
                  className="flex w-full cursor-pointer flex-col items-start rounded-lg border-0 bg-transparent px-3 py-2 text-left hover:bg-gray-100"
                >
                  <span className="w-full truncate" style={{ color: palette.textStrong, fontWeight: 500 }}>
                    {window.title}
                  </span>
                  <span className="w-full truncate" style={{ color: palette.textMuted, fontSize: 12 }}>
                    {window.path ? window.path : window.processName || 'Store app (matched by title)'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
