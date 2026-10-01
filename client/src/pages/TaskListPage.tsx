import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { App, Breadcrumb, Button, Card, Dropdown, Input, Table, Tooltip, type MenuProps, type TableProps } from 'antd';
import { AppstoreOutlined, DeleteOutlined, EditOutlined, FolderFilled, FolderOutlined, MoreOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import type { FolderDto, TaskSummaryDto } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { FolderTree, type FolderSelection } from '@/components/Tasks/FolderTree';
import { TaskFormModal } from '@/components/Tasks/TaskFormModal';
import { folderPath } from '@/components/Tasks/folderPath';
import { useFolders, useTaskList, useTaskMutations } from '@/hooks/useTasks';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime, formatRelativeTime } from '@/utils/format';

/** A row of the main table: the selected folder's subfolders come first, then its tasks. */
type Row = { kind: 'folder'; key: string; folder: FolderDto } | { kind: 'task'; key: string; task: TaskSummaryDto };

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export default function TaskListPage() {
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  // The selected folder lives in the URL (?folder=12), so leaving a task returns to its folder.
  const [searchParams, setSearchParams] = useSearchParams();
  const folderParam = Number(searchParams.get('folder'));
  const folder: FolderSelection = Number.isInteger(folderParam) && folderParam > 0 ? folderParam : 'all';
  const setFolder = (selection: FolderSelection) => setSearchParams(selection === 'all' ? {} : { folder: String(selection) }, { replace: true });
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

  const muted = (text: string) => <span style={{ color: palette.textSubtle }}>{text}</span>;

  const columns: TableProps<Row>['columns'] = [
    {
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
    },
    {
      title: 'Folder',
      key: 'folder',
      width: 220,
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
    },
    {
      title: 'Version',
      key: 'version',
      width: 110,
      render: (_, row) =>
        row.kind === 'folder' ? null : row.task.versionNumber ? (
          <span className="rounded-full px-2 py-0.5" style={{ background: '#f2f4f7', fontSize: 12, fontWeight: 500 }}>
            v{row.task.versionNumber}
          </span>
        ) : (
          <span style={{ color: palette.textSubtle, fontSize: 13 }}>Draft</span>
        ),
    },
    {
      title: 'Updated',
      key: 'updated',
      width: 160,
      render: (_, row) =>
        row.kind === 'folder' ? null : (
          <Tooltip title={formatDateTime(row.task.updatedAt)}>
            <span style={{ color: palette.textMuted }}>{formatRelativeTime(row.task.updatedAt)}</span>
          </Tooltip>
        ),
    },
    {
      title: 'Owner',
      key: 'owner',
      width: 140,
      render: (_, row) => (row.kind === 'folder' ? null : <span style={{ color: palette.textMuted }}>{row.task.createdBy}</span>),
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
              onClick: () => (row.kind === 'folder' ? setFolder(row.folder.id) : navigate(`/tasks/${row.task.id}`)),
              style: { cursor: 'pointer' },
            })}
            locale={{ emptyText: search ? 'Nothing matches your search' : 'This folder is empty — create a task or a subfolder' }}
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
