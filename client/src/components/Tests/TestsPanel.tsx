import { useState } from 'react';
import { Link } from 'react-router-dom';
import { App, Button, Dropdown, Empty, Popover, Spin, Tag, Tooltip } from 'antd';
import { CaretRightOutlined, CheckCircleFilled, CloseCircleFilled, DeleteOutlined, EditOutlined, ExperimentOutlined, LoadingOutlined, MinusCircleOutlined, MoreOutlined, PlusOutlined } from '@ant-design/icons';
import { serializeDsl, type TaskTestDto, type TaskWorkspace, type TestRunDto } from '@task1/shared';
import { isTestRunning, useTaskTestMutations, useTaskTests } from '@/hooks/useTaskTests';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatRelativeTime } from '@/utils/format';
import { TestFormModal } from './TestFormModal';

function RunBadge({ run }: { run: TestRunDto | null }) {
  if (!run) return <MinusCircleOutlined style={{ color: palette.textSubtle }} />;
  if (run.status === 'Queued' || run.status === 'Running') return <LoadingOutlined style={{ color: palette.primary }} />;
  if (run.status === 'Passed') return <CheckCircleFilled style={{ color: run.current ? palette.success : palette.textSubtle }} />;
  return <CloseCircleFilled style={{ color: run.current ? palette.danger : palette.textSubtle }} />;
}

/** What the last run checked, for the popover. */
function RunDetails({ run }: { run: TestRunDto }) {
  return (
    <div className="flex max-w-sm flex-col gap-1.5" style={{ fontSize: 12.5 }}>
      <div style={{ color: palette.textMuted }}>
        {run.status} {run.finishedAt ? formatRelativeTime(run.finishedAt) : ''} · {run.workspace === 'local' ? 'local copy' : `version ${run.versionNumber}`}
        {!run.current && ' · the task changed since'}
      </div>
      {run.message && <div style={{ color: palette.danger }}>{run.message}</div>}
      {run.checks.map((check) => (
        <div key={check.check} className="flex gap-2">
          {check.passed ? <CheckCircleFilled style={{ color: palette.success, marginTop: 3 }} /> : <CloseCircleFilled style={{ color: palette.danger, marginTop: 3 }} />}
          <div className="min-w-0">
            <div style={{ fontWeight: 550 }}>{check.check}</div>
            <div style={{ color: palette.textMuted }}>
              expected {check.expected}, got <code style={{ wordBreak: 'break-all' }}>{check.actual || '(empty)'}</code>
            </div>
          </div>
        </div>
      ))}
      {run.executionId && <Link to={`/executions/${run.executionId}`}>Open the run #{run.executionId}</Link>}
    </div>
  );
}

/**
 * The editor's Tests tab: the task's tests with their last result. They run on the local copy as
 * it is saved (or the public version when there is no local copy).
 */
export function TestsPanel() {
  const { message, modal } = App.useApp();
  const taskId = useEditorStore((state) => state.taskId);
  const commands = useEditorStore((state) => state.commands);
  const readOnly = useEditorStore((state) => state.readOnly);
  const baseVersion = useEditorStore((state) => state.baseVersionNumber);
  const dirty = useEditorStore((state) => state.savedText !== serializeDsl(state.commands));
  // A read-only editor without a local copy shows the public version.
  const workspace: TaskWorkspace = readOnly && baseVersion !== null ? 'public' : 'local';
  const { data: tests = [], isPending } = useTaskTests(taskId, workspace);
  const { run, remove } = useTaskTestMutations(taskId, workspace);
  const [form, setForm] = useState<{ open: boolean; test: TaskTestDto | null }>({ open: false, test: null });
  const running = tests.some(isTestRunning);

  const start = async (testIds?: number[]) => {
    try {
      await run.mutateAsync(testIds ? { testIds } : {});
    } catch (error) {
      message.error(getErrorMessage(error, 'The tests could not start'));
    }
  };

  const confirmDelete = (test: TaskTestDto) =>
    modal.confirm({
      title: `Delete ${test.name}?`,
      okText: 'Delete',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(test.id);
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  if (taskId === null) return null;
  const active = tests.filter((test) => test.isActive);
  const passed = active.filter((test) => test.lastRun?.status === 'Passed' && test.lastRun.current).length;
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <Button size="small" type="primary" icon={<CaretRightOutlined />} loading={running || run.isPending} disabled={active.length === 0} onClick={() => void start()}>
          Run all
        </Button>
        <Button size="small" icon={<PlusOutlined />} onClick={() => setForm({ open: true, test: null })}>
          New test
        </Button>
        {active.length > 0 && (
          <Tag bordered={false} color={passed === active.length ? 'success' : undefined} className="ml-auto" style={{ marginInlineEnd: 0 }}>
            {passed}/{active.length} passed
          </Tag>
        )}
      </div>
      {dirty && workspace === 'local' && (
        <div className="mx-3 mb-2 rounded-md px-2 py-1.5" style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: 12 }}>
          Unsaved changes: tests run the task as it is saved.
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-3">
        {isPending ? (
          <div className="flex justify-center py-8">
            <Spin size="small" />
          </div>
        ) : tests.length === 0 ? (
          <Empty
            image={<ExperimentOutlined style={{ fontSize: 36, color: palette.textSubtle }} />}
            description={<span style={{ fontSize: 12.5 }}>No tests yet. A test runs the task with sample inputs and checks what comes out.</span>}
          />
        ) : (
          tests.map((test) => (
            <div key={test.id} className="group flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-gray-100" style={{ opacity: test.isActive ? 1 : 0.55 }}>
              {test.lastRun && !isTestRunning(test) ? (
                <Popover content={<RunDetails run={test.lastRun} />} placement="right" mouseEnterDelay={0.2}>
                  <span className="cursor-default">
                    <RunBadge run={test.lastRun} />
                  </span>
                </Popover>
              ) : (
                <RunBadge run={test.lastRun} />
              )}
              <button
                type="button"
                className="min-w-0 flex-1 cursor-pointer truncate border-0 bg-transparent p-0 text-left"
                style={{ fontSize: 13, color: palette.textStrong }}
                onDoubleClick={() => setForm({ open: true, test })}
                title={test.name}
              >
                {test.name}
              </button>
              <Tooltip title="Run this test">
                <Button size="small" type="text" icon={<CaretRightOutlined />} disabled={running} onClick={() => void start([test.id])} aria-label={`Run ${test.name}`} />
              </Tooltip>
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    { key: 'edit', icon: <EditOutlined />, label: 'Edit', onClick: () => setForm({ open: true, test }) },
                    { key: 'delete', icon: <DeleteOutlined />, label: 'Delete', danger: true, onClick: () => confirmDelete(test) },
                  ],
                }}
              >
                <Button size="small" type="text" icon={<MoreOutlined />} aria-label={`Actions for ${test.name}`} />
              </Dropdown>
            </div>
          ))
        )}
      </div>
      <TestFormModal open={form.open} taskId={taskId} commands={commands} test={form.test} onClose={() => setForm({ open: false, test: null })} />
    </div>
  );
}
