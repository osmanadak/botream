import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Input, Modal, Popover, Space, Table, Tooltip, type TableColumnsType } from 'antd';
import { DeleteOutlined, InsertRowBelowOutlined, InsertRowRightOutlined, SnippetsOutlined } from '@ant-design/icons';
import { formatDataTableLiteral, parseDataTableLiteral, type JsonScalar } from '@botream/shared';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { KindSelect, ScalarInput } from './ScalarInput';
import { coerce, columnKind, countColumns, countRows, rowId, type ScalarKind } from './valueModel';

interface Column {
  id: string;
  name: string;
  kind: ScalarKind;
}

interface Row {
  id: string;
  /** One cell per column, in column order. */
  cells: JsonScalar[];
}

interface TableState {
  columns: Column[];
  rows: Row[];
}

function parse(value: string | undefined): TableState {
  const table = value ? parseDataTableLiteral(value) : null;
  if (!table) return { columns: [], rows: [] };
  return {
    columns: table.columns.map((name, index) => ({ id: rowId(), name, kind: columnKind(table.rows.map((row) => row[index] ?? null)) })),
    rows: table.rows.map((cells) => ({ id: rowId(), cells: cells.slice() })),
  };
}

function serialize(state: TableState): string | undefined {
  if (state.columns.length === 0) return undefined;
  return formatDataTableLiteral({ columns: state.columns.map((column) => column.name.trim()), rows: state.rows.map((row) => row.cells) });
}

/** Problems that prevent saving the table. */
function problemsOf(columns: readonly Column[]): string[] {
  const problems: string[] = [];
  if (columns.some((column) => column.name.trim() === '')) problems.push(t('Every column needs a name.'));
  const names = columns.map((column) => column.name.trim().toLowerCase()).filter(Boolean);
  const duplicates = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
  if (duplicates.length > 0) problems.push(t('Column names must be unique: {names}.', { names: duplicates.join(', ') }));
  return problems;
}

/** Tab-separated text copied from Excel (or ; / , separated), first line = column names. */
function parsePasted(text: string): TableState | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').filter((line) => line.trim() !== '');
  if (lines.length === 0) return null;
  const separator = lines[0]!.includes('\t') ? '\t' : lines[0]!.includes(';') ? ';' : ',';
  const split = (line: string) => line.split(separator).map((cell) => cell.trim());
  const names = split(lines[0]!);
  const raw = lines.slice(1).map(split);
  const columns = names.map((name, index): Column => {
    const values = raw.map((cells) => cells[index] ?? '').filter((cell) => cell !== '');
    const kind: ScalarKind =
      values.length > 0 && values.every((cell) => /^-?\d+(?:\.\d+)?$/.test(cell))
        ? 'number'
        : values.length > 0 && values.every((cell) => /^(true|false)$/i.test(cell))
          ? 'boolean'
          : 'text';
    return { id: rowId(), name, kind };
  });
  const rows = raw.map((cells) => ({
    id: rowId(),
    cells: columns.map((column, index) => {
      const cell = cells[index] ?? '';
      if (cell === '') return column.kind === 'text' ? '' : null;
      return coerce(column.kind === 'boolean' ? cell.toLowerCase() : cell, column.kind);
    }),
  }));
  return { columns, rows };
}

interface DataTableEditorModalProps {
  open: boolean;
  value: string | undefined;
  onSave: (value: string | undefined) => void;
  onClose: () => void;
}

/** Grid editor for a data table's initial value: named, typed columns and rows of cells. */
export function DataTableEditorModal({ open, value, onSave, onClose }: DataTableEditorModalProps) {
  const [state, setState] = useState<TableState>(() => parse(value));
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasted, setPasted] = useState('');

  useEffect(() => {
    if (open) setState(parse(value));
    // Only when the dialog opens: edits stay local until Save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const problems = problemsOf(state.columns);
  const { columns, rows } = state;

  const setColumn = (index: number, patch: Partial<Column>) => {
    const column = { ...columns[index]!, ...patch };
    setState({
      columns: columns.map((existing, i) => (i === index ? column : existing)),
      // A new type converts the column's cells ("42" → 42) or empties those that do not fit.
      rows: patch.kind ? rows.map((row) => ({ ...row, cells: row.cells.map((cell, i) => (i === index ? coerce(cell, column.kind) : cell)) })) : rows,
    });
  };
  const addColumn = () =>
    setState({
      columns: [...columns, { id: rowId(), name: `Column${columns.length + 1}`, kind: 'text' }],
      rows: rows.map((row) => ({ ...row, cells: [...row.cells, ''] })),
    });
  const removeColumn = (index: number) =>
    setState({ columns: columns.filter((_, i) => i !== index), rows: rows.map((row) => ({ ...row, cells: row.cells.filter((_, i) => i !== index) })) });
  const addRow = () => setState({ columns, rows: [...rows, { id: rowId(), cells: columns.map((column) => coerce(null, column.kind)) }] });
  const setCell = (rowIndex: number, columnIndex: number, cell: JsonScalar) =>
    setState({
      columns,
      rows: rows.map((row, r) => (r === rowIndex ? { ...row, cells: row.cells.map((existing, c) => (c === columnIndex ? cell : existing)) } : row)),
    });

  const tableColumns = useMemo<TableColumnsType<Row>>(
    () => [
      {
        key: '#',
        title: '#',
        width: 44,
        fixed: 'left',
        render: (_, __, index) => <span style={{ color: palette.textSubtle, fontSize: 12 }}>{index}</span>,
      },
      ...columns.map((column, columnIndex) => ({
        key: column.id,
        width: 200,
        title: (
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1">
              <Input
                size="small"
                aria-label={t('Name of column {number}', { number: columnIndex + 1 })}
                value={column.name}
                status={column.name.trim() === '' ? 'error' : undefined}
                onChange={(event) => setColumn(columnIndex, { name: event.target.value })}
                style={{ fontWeight: 600 }}
              />
              <Tooltip title={t('Remove column')}>
                <Button size="small" type="text" icon={<DeleteOutlined />} aria-label={t('Remove column {name}', { name: column.name })} onClick={() => removeColumn(columnIndex)} />
              </Tooltip>
            </div>
            <KindSelect size="small" label={t('Type of column {name}', { name: column.name })} kind={column.kind} onChange={(kind) => setColumn(columnIndex, { kind })} />
          </div>
        ),
        render: (_: unknown, row: Row, rowIndex: number) => (
          <ScalarInput
            size="small"
            label={t('{column}, row {number}', { column: column.name, number: rowIndex })}
            kind={column.kind}
            value={row.cells[columnIndex] ?? null}
            placeholder={column.kind === 'text' ? '' : undefined}
            onChange={(cell) => setCell(rowIndex, columnIndex, cell)}
          />
        ),
      })),
      {
        key: 'actions',
        width: 44,
        fixed: 'right',
        render: (_, row) => (
          <Button
            size="small"
            type="text"
            icon={<DeleteOutlined />}
            aria-label={t('Remove row')}
            onClick={() => setState({ columns, rows: rows.filter((existing) => existing.id !== row.id) })}
          />
        ),
      },
    ],
    // The handlers only read the current state, which is part of the deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columns, rows],
  );

  const applyPaste = () => {
    const table = parsePasted(pasted);
    if (table) setState(table);
    setPasteOpen(false);
    setPasted('');
  };

  return (
    <Modal
      open={open}
      title={t('Data table')}
      width={Math.min(1000, window.innerWidth - 48)}
      okText={t('Save')}
      okButtonProps={{ disabled: problems.length > 0 }}
      onOk={() => {
        onSave(serialize(state));
        onClose();
      }}
      onCancel={onClose}
      destroyOnHidden
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button icon={<InsertRowRightOutlined />} onClick={addColumn}>
          {t('Add column')}
        </Button>
        <Button icon={<InsertRowBelowOutlined />} onClick={addRow} disabled={columns.length === 0}>
          {t('Add row')}
        </Button>
        <Popover
          open={pasteOpen}
          onOpenChange={setPasteOpen}
          trigger="click"
          placement="bottomLeft"
          title={t('Paste from Excel')}
          content={
            <div style={{ width: 380 }}>
              <div className="mb-2" style={{ color: palette.textMuted, fontSize: 12 }}>
                {t('Copy cells in Excel (first row = column names) and paste them here. This replaces the table.')}
              </div>
              <Input.TextArea
                autoFocus
                rows={6}
                value={pasted}
                onChange={(event) => setPasted(event.target.value)}
                placeholder={'Name\tAge\nAli\t30'}
                style={{ fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12 }}
              />
              <Space className="mt-2 flex justify-end">
                <Button size="small" onClick={() => setPasteOpen(false)}>
                  {t('Cancel')}
                </Button>
                <Button size="small" type="primary" disabled={pasted.trim() === ''} onClick={applyPaste}>
                  {t('Use this data')}
                </Button>
              </Space>
            </div>
          }
        >
          <Button icon={<SnippetsOutlined />}>{t('Paste from Excel')}</Button>
        </Popover>
        <span className="ml-auto" style={{ color: palette.textSubtle, fontSize: 12 }}>
          {countRows(rows.length)} · {countColumns(columns.length)}
        </span>
      </div>
      {problems.length > 0 && <Alert className="mb-3" type="error" showIcon message={problems.join(' ')} />}
      {columns.length === 0 ? (
        <div className="rounded-lg px-4 py-10 text-center" style={{ border: `1px dashed ${palette.border}`, color: palette.textMuted }}>
          {t('No columns yet. Add a column, or paste cells from Excel.')}
        </div>
      ) : (
        <Table<Row>
          size="small"
          bordered
          rowKey="id"
          pagination={false}
          dataSource={rows}
          columns={tableColumns}
          scroll={{ x: 'max-content', y: 420 }}
          locale={{ emptyText: t('No rows: the table starts empty with these columns') }}
        />
      )}
    </Modal>
  );
}
