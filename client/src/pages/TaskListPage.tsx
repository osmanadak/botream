import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App, Button, Card, Dropdown, Input, Table, Tooltip, type MenuProps, type TableProps } from 'antd';
import { DeleteOutlined, EditOutlined, FolderOutlined, MoreOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import type { TaskSummaryDto } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { FolderTree, type FolderSelection } from '@/components/Tasks/FolderTree';
import { TaskFormModal } from '@/components/Tasks/TaskFormModal';
import { useFolders, useTaskList, useTaskMutations } from '@/hooks/useTasks';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime, formatRelativeTime } from '@/utils/format';

export default function TaskListPage() {
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const [folder, setFolder] = useState<FolderSelection>('all');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<{ open: boolean; task: TaskSummaryDto | null }>({ open: false, task: null });

  const { data: folders = [] } = useFolders();
  const { data: tasks, isFetching } = useTaskList({
    ...(folder === 'all' ? {} : { folderId: folder }),
    ...(search ? { search } : {}),
  });
  // Same query key as the unfiltered list, so it costs no extra request on "All tasks".
  const { data: allTasks } = useTaskList({});
  const { remove } = useTaskMutations();

  const folderName = (id: number | null) => (id === null ? null : folders.find((candidate) => candidate.id === id)?.name);

  const confirmDelete = (task: TaskSummaryDto) =>
    modal.confirm({
      title: `Delete “${task.name}”?`,
      content: 'The task and all of its versions will be permanently deleted.',
      okText: 'Delete',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(task.id);
          message.success('Task deleted');
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const rowActions = (task: TaskSummaryDto): MenuProps['items'] => [
    { key: 'details', icon: <EditOutlined />, label: 'Edit details', onClick: () => setForm({ open: true, task }) },
    { type: 'divider' },
    { key: 'delete', icon: <DeleteOutlined />, label: 'Delete', danger: true, onClick: () => confirmDelete(task) },
  ];

  const columns: TableProps<TaskSummaryDto>['columns'] = [
    {
      title: 'Task',
      key: 'name',
      render: (_, task) => (
        <div className="min-w-0 leading-tight">
          <div style={{ fontWeight: 600, color: palette.textStrong }}>{task.name}</div>
          <div className="truncate" style={{ color: palette.textMuted, fontSize: 13, maxWidth: 520 }}>
            {task.description || <span style={{ color: palette.textSubtle }}>No description</span>}
          </div>
        </div>
      ),
    },
    {
      title: 'Folder',
      dataIndex: 'folderId',
      width: 180,
      render: (id: number | null) =>
        folderName(id) ? (
          <span className="inline-flex items-center gap-1.5" style={{ color: palette.textMuted }}>
            <FolderOutlined /> {folderName(id)}
          </span>
        ) : (
          <span style={{ color: palette.textSubtle }}>—</span>
        ),
    },
    {
      title: 'Version',
      dataIndex: 'versionNumber',
      width: 110,
      render: (version: number | null) =>
        version ? (
          <span className="rounded-full px-2 py-0.5" style={{ background: '#f2f4f7', fontSize: 12, fontWeight: 500 }}>
            v{version}
          </span>
        ) : (
          <span style={{ color: palette.textSubtle, fontSize: 13 }}>Draft</span>
        ),
    },
    {
      title: 'Updated',
      dataIndex: 'updatedAt',
      width: 160,
      render: (value: string) => (
        <Tooltip title={formatDateTime(value)}>
          <span style={{ color: palette.textMuted }}>{formatRelativeTime(value)}</span>
        </Tooltip>
      ),
    },
    { title: 'Owner', dataIndex: 'createdBy', width: 140, render: (value: string) => <span style={{ color: palette.textMuted }}>{value}</span> },
    {
      key: 'actions',
      width: 56,
      align: 'right',
      render: (_, task) => (
        <span onClick={(event) => event.stopPropagation()}>
          <Dropdown menu={{ items: rowActions(task) }} trigger={['click']} placement="bottomRight">
            <Button type="text" icon={<MoreOutlined />} aria-label={`Actions for ${task.name}`} />
          </Dropdown>
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Tasks"
        description="Build and organize your automations."
        actions={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ open: true, task: null })}>
            New task
          </Button>
        }
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_1fr]">
        <Card styles={{ body: { padding: 12 } }}>
          <FolderTree folders={folders} totalTasks={allTasks?.length} selected={folder} onSelect={setFolder} />
        </Card>
        <Card styles={{ body: { padding: 0 } }}>
          <div className="flex items-center justify-between gap-4 px-5 py-4">
            <Input
              allowClear
              prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
              placeholder="Search tasks"
              className="max-w-sm"
              onChange={(event) => setSearch(event.target.value.trim())}
            />
            <span style={{ color: palette.textMuted, fontSize: 13 }}>
              {tasks ? `${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}` : ''}
            </span>
          </div>
          <Table<TaskSummaryDto>
            rowKey="id"
            columns={columns}
            dataSource={tasks}
            loading={isFetching}
            pagination={{ pageSize: 20, hideOnSinglePage: true, style: { padding: '0 20px' } }}
            onRow={(task) => ({ onClick: () => navigate(`/tasks/${task.id}`), style: { cursor: 'pointer' } })}
            locale={{ emptyText: search ? 'No tasks match your search' : 'No tasks here yet — create one to get started' }}
          />
        </Card>
      </div>
      <TaskFormModal
        open={form.open}
        task={form.task}
        folders={folders}
        defaultFolderId={typeof folder === 'number' ? folder : null}
        onClose={() => setForm({ open: false, task: null })}
        onCreated={(id) => {
          setForm({ open: false, task: null });
          navigate(`/tasks/${id}`);
        }}
      />
    </>
  );
}
