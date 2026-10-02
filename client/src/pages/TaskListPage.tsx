import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { App, Breadcrumb, Button, Card, Dropdown, Input, Segmented, Table, Tag, Tooltip, type MenuProps, type TableProps } from 'antd';
import {
  AppstoreOutlined,
  CloudOutlined,
  DeleteOutlined,
  EditOutlined,
  FolderFilled,
  FolderOutlined,
  LaptopOutlined,
  LockOutlined,
  MoreOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import type { FolderDto, TaskSummaryDto, TaskWorkspace } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { FolderTree, type FolderSelection } from '@/components/Tasks/FolderTree';
import { TaskFormModal } from '@/components/Tasks/TaskFormModal';
import { folderPath } from '@/components/Tasks/folderPath';
import { useWorkspaceActions } from '@/components/Tasks/useWorkspaceActions';
import { useFolders, useTaskList, useTaskMutations } from '@/hooks/useTasks';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime, formatRelativeTime } from '@/utils/format';

/** A row of the main table: the selected folder's subfolders come first, then its tasks. */
type Row = { kind: 'folder'; key: string; folder: FolderDto } | { kind: 'task'; key: string; task: TaskSummaryDto };

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

const pill = (text: string, background = '#f2f4f7', color: string = palette.text) => (
  <span className="whitespace-nowrap rounded-full px-2 py-0.5" style={{ background, color, fontSize: 12, fontWeight: 500 }}>
    {text}
  </span>
);

/** Where the task stands in the user's local workspace. */
function LocalStatus({ task }: { task: TaskSummaryDto }) {
  const local = task.local;
  if (!local) return null;
  if (local.kind === 'clone') {
    const outdated = task.versionNumber !== null && local.baseVersionNumber !== task.versionNumber;
    return (
      <Tooltip title={outdated ? `Version ${task.versionNumber} has been pushed since` : 'A read-only copy of a public version'}>
        <span className="inline-flex items-center gap-1.5">
          {pill(`Clone of v${local.baseVersionNumber}`)}
          {outdated && pill('Outdated', '#fff7e6', palette.warning)}
        </span>
      </Tooltip>
    );
  }
  if (task.versionNumber === null) return pill('New · never pushed', '#eef4ff', '#3538cd');
  return (
    <span className="inline-flex items-center gap-1.5">
      {pill(`Pulled from v${local.baseVersionNumber}`, '#eef4ff', '#3538cd')}
      {local.modified && pill('Modified', '#fff7e6', palette.warning)}
    </span>
  );
}

export default function TaskListPage() {
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  // The workspace and the selected folder live in the URL (?ws=public&folder=12), so leaving a task returns there.
  const [searchParams, setSearchParams] = useSearchParams();
  const workspace: TaskWorkspace = searchParams.get('ws') === 'public' ? 'public' : 'local';
  const folderParam = Number(searchParams.get('folder'));
  const folder: FolderSelection = Number.isInteger(folderParam) && folderParam > 0 ? folderParam : 'all';
  const navigateTo = (next: { workspace?: TaskWorkspace; folder?: FolderSelection }) => {
    const ws = next.workspace ?? workspace;
    const selection = next.folder ?? folder;
    setSearchParams({ ...(ws === 'public' ? { ws } : {}), ...(selection === 'all' ? {} : { folder: String(selection) }) }, { replace: true });
  };
  const setFolder = (selection: FolderSelection) => navigateTo({ folder: selection });
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<{ open: boolean; task: TaskSummaryDto | null }>({ open: false, task: null });

  const { data: folders = [] } = useFolders(workspace);
  const { data: tasks, isFetching } = useTaskList({
    workspace,
    ...(folder === 'all' ? {} : { folderId: folder }),
    ...(search ? { search } : {}),
  });
  // Same query key as the unfiltered list, so it costs no extra request on "All tasks".
  const { data: allTasks } = useTaskList({ workspace });
  const { remove } = useTaskMutations();
  const open = (taskId: number, ws: TaskWorkspace) => navigate(`/tasks/${taskId}?ws=${ws}`);
  const actions = useWorkspaceActions({ onLocal: (task) => open(task.id, 'local') });

  // Inside a folder its subfolders are listed above its tasks (like a file explorer).
  const subfolders = useMemo(() => {
    if (folder === 'all') return [];
    const needle = search.toLowerCase();
    return folders
      .filter((candidate) => candidate.parentFolderId === folder && (!needle || candidate.name.toLowerCase().includes(needle)))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [folders, folder, search]);
  const rows: Row[] = [
    ...subfolders.map((child): Row => ({ kind: 'folder', key: `folder-${child.id}`, folder: child })),
    ...(tasks ?? []).map((task): Row => ({ kind: 'task', key: `task-${task.id}`, task })),
  ];

  // All tasks / Finance / Invoices — each part opens that folder.
  const trail = useMemo(() => {
    const chain: FolderDto[] = [];
    for (let current = folder === 'all' ? undefined : folders.find((candidate) => candidate.id === folder); current; ) {
      chain.unshift(current);
      const parentId = current.parentFolderId;
      current = parentId === null ? undefined : folders.find((candidate) => candidate.id === parentId);
    }
    return chain;
  }, [folders, folder]);

  const confirmDelete = (task: TaskSummaryDto) =>
    modal.confirm({
      title: `Delete “${task.name}”?`,
      content: 'The task, all of its versions and every local copy of it will be permanently deleted.',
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

  const rowActions = (task: TaskSummaryDto): MenuProps['items'] => {
    const workspaceItems = actions.menuItems(task, workspace);
    const neverPushed = task.versionNumber === null;
    return [
      ...workspaceItems,
      ...(workspaceItems.length > 0 ? [{ type: 'divider' as const }] : []),
      { key: 'details', icon: <EditOutlined />, label: 'Edit details', onClick: () => setForm({ open: true, task }) },
      // A task never pushed is removed by cancelling its pull.
      ...(neverPushed ? [] : [{ key: 'delete', icon: <DeleteOutlined />, label: 'Delete', danger: true, onClick: () => confirmDelete(task) }]),
    ];
  };

  const muted = (text: string) => <span style={{ color: palette.textSubtle }}>{text}</span>;

  const nameColumn: NonNullable<TableProps<Row>['columns']>[number] = {
    title: 'Name',
    key: 'name',
    render: (_, row) =>
      row.kind === 'folder' ? (
        <div className="flex min-w-0 items-center gap-3 leading-tight">
          <FolderFilled style={{ color: '#f0b429', fontSize: 20 }} />
          <div className="min-w-0">
            <div style={{ fontWeight: 600, color: palette.textStrong }}>{row.folder.name}</div>
            <div style={{ color: palette.textMuted, fontSize: 13 }}>
              {[plural(row.folder.taskCount, 'task'), row.folder.subFolderCount > 0 ? plural(row.folder.subFolderCount, 'folder') : null]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </div>
        </div>
      ) : (
        <div className="min-w-0 leading-tight">
          <div style={{ fontWeight: 600, color: palette.textStrong }}>{row.task.name}</div>
          <div className="truncate" style={{ color: palette.textMuted, fontSize: 13, maxWidth: 520 }}>
            {row.task.description || muted('No description')}
          </div>
        </div>
      ),
  };

  const folderColumn: NonNullable<TableProps<Row>['columns']>[number] = {
    title: 'Folder',
    key: 'folder',
    width: 200,
    render: (_, row) => {
      if (row.kind === 'folder') return muted('Folder');
      const path = folderPath(folders, row.task.folderId);
      return path ? (
        <span className="inline-flex items-center gap-1.5" style={{ color: palette.textMuted }}>
          <FolderOutlined /> {path}
        </span>
      ) : (
        muted('—')
      );
    },
  };

  const columns: TableProps<Row>['columns'] = [
    nameColumn,
    folderColumn,
    workspace === 'public'
      ? {
          title: 'Version',
          key: 'version',
          width: 100,
          render: (_, row) => (row.kind === 'folder' || !row.task.versionNumber ? null : pill(`v${row.task.versionNumber}`)),
        }
      : {
          title: 'Status',
          key: 'status',
          width: 230,
          render: (_, row) => (row.kind === 'folder' ? null : <LocalStatus task={row.task} />),
        },
    workspace === 'public'
      ? {
          title: 'Pulled by',
          key: 'pulled',
          width: 150,
          render: (_, row) =>
            row.kind === 'folder' ? null : row.task.pulledBy ? (
              <Tag icon={<LockOutlined />} color={row.task.local?.kind === 'pull' ? 'blue' : 'orange'} bordered={false}>
                {row.task.local?.kind === 'pull' ? 'You' : row.task.pulledBy}
              </Tag>
            ) : (
              muted('—')
            ),
        }
      : {
          title: 'Public',
          key: 'public',
          width: 90,
          render: (_, row) => (row.kind === 'folder' ? null : row.task.versionNumber ? pill(`v${row.task.versionNumber}`) : muted('—')),
        },
    {
      title: 'Updated',
      key: 'updated',
      width: 140,
      render: (_, row) => {
        if (row.kind === 'folder') return null;
        const at = workspace === 'local' && row.task.local ? row.task.local.updatedAt : row.task.updatedAt;
        return (
          <Tooltip title={formatDateTime(at)}>
            <span style={{ color: palette.textMuted }}>{formatRelativeTime(at)}</span>
          </Tooltip>
        );
      },
    },
    {
      key: 'actions',
      width: 56,
      align: 'right',
      render: (_, row) =>
        row.kind === 'folder' ? null : (
          <span onClick={(event) => event.stopPropagation()}>
            <Dropdown menu={{ items: rowActions(row.task) }} trigger={['click']} placement="bottomRight">
              <Button type="text" icon={<MoreOutlined />} aria-label={`Actions for ${row.task.name}`} />
            </Dropdown>
          </span>
        ),
    },
  ];

  const taskCount = tasks?.length ?? 0;
  const emptyText = search
    ? 'Nothing matches your search'
    : workspace === 'local'
      ? 'Nothing here yet. Create a task, or pull or clone one from Public.'
      : 'No public tasks here. Tasks become public when they are pushed.';
  return (
    <>
      <PageHeader
        title="Tasks"
        description={
          workspace === 'local'
            ? 'Your local workspace: tasks you pulled or cloned, and new ones you have not pushed yet.'
            : 'Pushed versions: what schedules and runs use. Pull a task to change it.'
        }
        actions={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ open: true, task: null })}>
            New task
          </Button>
        }
      />
      <Segmented<TaskWorkspace>
        className="mb-4"
        value={workspace}
        onChange={(value) => navigateTo({ workspace: value })}
        options={[
          { value: 'local', label: 'Local', icon: <LaptopOutlined /> },
          { value: 'public', label: 'Public', icon: <CloudOutlined /> },
        ]}
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_1fr]">
        <Card styles={{ body: { padding: 12 } }}>
          <FolderTree folders={folders} totalTasks={allTasks?.length} selected={folder} onSelect={setFolder} />
        </Card>
        <Card styles={{ body: { padding: 0 } }}>
          <div className="px-5 pt-4">
            <Breadcrumb
              items={[
                {
                  title: (
                    <a onClick={() => setFolder('all')}>
                      <AppstoreOutlined /> All tasks
                    </a>
                  ),
                },
                ...trail.map((part, index) => ({
                  title: index === trail.length - 1 ? <span style={{ fontWeight: 600, color: palette.textStrong }}>{part.name}</span> : <a onClick={() => setFolder(part.id)}>{part.name}</a>,
                })),
              ]}
            />
          </div>
          <div className="flex items-center justify-between gap-4 px-5 py-3">
            <Input
              allowClear
              prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
              placeholder={folder === 'all' ? 'Search tasks' : 'Search in this folder'}
              className="max-w-sm"
              onChange={(event) => setSearch(event.target.value.trim())}
            />
            <span style={{ color: palette.textMuted, fontSize: 13 }}>
              {tasks ? [subfolders.length > 0 ? plural(subfolders.length, 'folder') : null, plural(taskCount, 'task')].filter(Boolean).join(' · ') : ''}
            </span>
          </div>
          <Table<Row>
            rowKey="key"
            columns={columns}
            dataSource={rows}
            loading={isFetching}
            pagination={{ pageSize: 20, hideOnSinglePage: true, style: { padding: '0 20px' } }}
            onRow={(row) => ({
              // A folder opens like in a file explorer; a task opens in the editor.
              onClick: () => (row.kind === 'folder' ? setFolder(row.folder.id) : open(row.task.id, workspace)),
              style: { cursor: 'pointer' },
            })}
            locale={{ emptyText }}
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
          // New tasks start in the local workspace.
          open(id, 'local');
        }}
      />
      {actions.dialogs}
    </>
  );
}
