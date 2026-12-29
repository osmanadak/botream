import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, App, Button, Input, InputNumber, Modal, Radio, Select, Spin, Steps, Table, Tag, Tooltip } from 'antd';
import {
  AimOutlined,
  ArrowDownOutlined,
  ArrowUpOutlined,
  CheckCircleFilled,
  DeleteOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  collectVariables,
  columnFromCapture,
  itemSelectorOptions,
  parseExtractColumns,
  serializeExtractColumns,
  uniqueColumnName,
  WEB_EXTRACT_PREVIEW_ROWS,
  type CapturedWebElement,
  type CommandParams,
  type ExtractColumn,
  type ItemSelectorOption,
  type WebExtractPreview,
  isBrowserUiElement,
} from '@botream/shared';
import { t } from '@/i18n';
import { captureService } from '@/services/captureService';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { captureBrowserUrlFor, captureWindowFor } from '../desktopCapture';
import { ElementCaptureModal } from '../ElementCaptureModal';
import type { ParamPatch } from '../elementProperties';
import { nextSelectorOf, READ_OPTIONS, readLabel } from './extractTexts';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12 };
const COLUMN_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DEFAULT_MAX_PAGES = 10;

/** What the next capture is for. */
type CaptureTarget = 'first' | 'second' | 'column' | 'next';

type PreviewState = { status: 'idle' } | { status: 'loading' } | { status: 'ok'; preview: WebExtractPreview } | { status: 'error'; message: string };

interface ExtractDataWizardProps {
  open: boolean;
  /** The block's params when the wizard opens (an existing extraction is edited). */
  params: CommandParams;
  onFinish: (patch: ParamPatch) => void;
  onClose: () => void;
}

function describeElement(element: CapturedWebElement): string {
  const text = element.text.trim();
  return `<${element.tagName}>${text ? ` “${text.length > 50 ? `${text.slice(0, 50)}…` : text}”` : ''}`;
}

function optionLabel(option: ItemSelectorOption): string {
  switch (option.kind) {
    case 'anchored':
      return t('Items of this list (found from the nearest element with an id)');
    case 'path':
      return t('Items of this list (found by their place on the page)');
    case 'class':
      return t('Every {tag} with the class “{class}” on the page', { tag: option.selector.slice(2, option.selector.indexOf('[')), class: option.className ?? '' });
  }
}

/** A column name problem, or null. */
function nameProblem(column: ExtractColumn, columns: readonly ExtractColumn[]): string | null {
  if (!column.name) return t('Give the column a name');
  if (!COLUMN_NAME.test(column.name)) return t('Letters, digits and _ only; it becomes $row.Name$');
  if (columns.filter((other) => other.name.toLowerCase() === column.name.toLowerCase()).length > 1) return t('Two columns have this name');
  return null;
}

/**
 * The Extract data wizard (UiPath "Data scraping", Automation Anywhere "Extract data"): click two
 * items of a list, then the values inside one item, then (optionally) the Next button. It writes
 * --dompath (every item), --columns, --next and --maxpages of `capture --action:extract`. When the
 * agent can read the open page, each step shows how many items were found and the first rows.
 */
export function ExtractDataWizard({ open, params, onFinish, onClose }: ExtractDataWizardProps) {
  const { message } = App.useApp();
  const commands = useEditorStore((state) => state.commands);
  const captureWindow = useMemo(() => captureWindowFor(commands, params.window), [commands, params.window]);
  const browserUrl = useMemo(() => captureBrowserUrlFor(commands, params.browser), [commands, params.browser]);

  const [step, setStep] = useState(0);
  const [first, setFirst] = useState<CapturedWebElement | null>(null);
  const [second, setSecond] = useState<CapturedWebElement | null>(null);
  const [options, setOptions] = useState<ItemSelectorOption[]>([]);
  const [selector, setSelector] = useState('');
  /** Root-based pattern of the items, for working out where clicked values are (null: pick the items again). */
  const [pattern, setPattern] = useState<string | null>(null);
  const [notSameKind, setNotSameKind] = useState(false);
  const [columns, setColumns] = useState<ExtractColumn[]>([]);
  const [paging, setPaging] = useState<'one' | 'several'>('one');
  const [next, setNext] = useState('');
  const [maxPages, setMaxPages] = useState(DEFAULT_MAX_PAGES);
  const [url, setUrl] = useState<string | undefined>();
  const [agentId, setAgentId] = useState<number | undefined>();
  const [capturing, setCapturing] = useState<CaptureTarget | null>(null);
  const [captureRound, setCaptureRound] = useState(0);
  const chained = useRef<CaptureTarget | null>(null);
  const [preview, setPreview] = useState<PreviewState>({ status: 'idle' });
  const [optionCounts, setOptionCounts] = useState<Record<string, number | null>>({});
  const previewAbort = useRef<AbortController | null>(null);

  // Opening starts from the block: an extraction made earlier is edited, a new one starts empty.
  useEffect(() => {
    if (!open) return;
    const existing = params.dompath ?? '';
    const parsed = params.columns ? parseExtractColumns(params.columns).columns : [];
    setFirst(null);
    setSecond(null);
    setOptions([]);
    setSelector(existing);
    // A positional selector (from an earlier wizard) still tells where clicked values are.
    setPattern(existing.startsWith('/') ? existing : null);
    setNotSameKind(false);
    setColumns(parsed);
    setNext(params.next ?? '');
    setPaging(params.next ? 'several' : 'one');
    setMaxPages(Number(params.maxpages) > 0 ? Number(params.maxpages) : DEFAULT_MAX_PAGES);
    setUrl(browserUrl);
    setPreview({ status: 'idle' });
    setOptionCounts({});
    setStep(existing && parsed.length > 0 ? 1 : 0);
    // Only when the wizard opens: later edits of the block do not reset the wizard.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const startCapture = (target: CaptureTarget) => {
    setCapturing(target);
    setCaptureRound((round) => round + 1);
  };

  const onCaptureClosed = () => {
    const following = chained.current;
    chained.current = null;
    if (following) startCapture(following);
    else setCapturing(null);
  };

  const onPicked = (element: CapturedWebElement, agent?: number) => {
    if (agent !== undefined) setAgentId(agent);
    switch (capturing) {
      case 'first':
        setFirst(element);
        setSecond(null);
        setOptions([]);
        setNotSameKind(false);
        setUrl(element.url || url);
        chained.current = 'second';
        break;
      case 'second': {
        setSecond(element);
        if (!first) break;
        const result = itemSelectorOptions(first, element);
        setOptions(result.options);
        setOptionCounts({});
        setNotSameKind(result.options.length === 0);
        if (result.options[0]) {
          setSelector(result.options[0].selector);
          setPattern(result.pattern);
        }
        break;
      }
      case 'column': {
        if (!pattern) break;
        const column = columnFromCapture(pattern, element, columns.map((existing) => existing.name));
        if (!column) {
          message.warning(t('That is not inside one of the items. Click a value inside an item.'));
          break;
        }
        setColumns((current) => [...current, { ...column, name: uniqueColumnName(column.name, current.map((existing) => existing.name)) }]);
        // Keep picking values until Esc in the page.
        chained.current = 'column';
        break;
      }
      case 'next':
        setNext(nextSelectorOf(element));
        setPaging('several');
        break;
    }
  };

  const runPreview = async (item: string, previewColumns: readonly ExtractColumn[]) => {
    previewAbort.current?.abort();
    if (!item.trim() || !url) {
      setPreview({ status: 'idle' });
      return;
    }
    const controller = new AbortController();
    previewAbort.current = controller;
    setPreview({ status: 'loading' });
    try {
      const result = await captureService.previewExtract(
        { item, url, columns: previewColumns.map(({ name, path, read }) => ({ name, path, read })), maxRows: WEB_EXTRACT_PREVIEW_ROWS, ...(agentId === undefined ? {} : { agentId }) },
        controller.signal,
      );
      if (!controller.signal.aborted) setPreview({ status: 'ok', preview: result });
    } catch (error) {
      if (!controller.signal.aborted) setPreview({ status: 'error', message: getErrorMessage(error, t('The page could not be read')) });
    }
  };

  // The preview follows the items and columns (a moment after the last change).
  const columnsKey = JSON.stringify(columns);
  useEffect(() => {
    if (!open || capturing) return;
    const timer = setTimeout(() => void runPreview(selector, columns), 500);
    return () => clearTimeout(timer);
    // runPreview reads the latest state itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selector, columnsKey, url, agentId, capturing]);

  // How many items each choice finds, so the user sees which one is right.
  const optionsKey = options.map((option) => option.selector).join('\n');
  useEffect(() => {
    if (!open || !url || options.length < 2) return;
    let cancelled = false;
    void Promise.all(
      options.map(async (option) => {
        try {
          const result = await captureService.previewExtract({ item: option.selector, url, columns: [], maxRows: 0, ...(agentId === undefined ? {} : { agentId }) });
          return [option.selector, result.count] as const;
        } catch {
          return [option.selector, null] as const;
        }
      }),
    ).then((counts) => {
      if (cancelled) return;
      const found = Object.fromEntries(counts);
      setOptionCounts(found);
      // The first choice finding too little: take one that finds a list.
      const chosen = found[selector];
      if (chosen !== undefined && chosen !== null && chosen < 2) {
        const better = options.find((option) => (found[option.selector] ?? 0) >= 2);
        if (better) setSelector(better.selector);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, optionsKey, url]);

  useEffect(() => () => previewAbort.current?.abort(), []);

  const updateColumn = (index: number, patch: Partial<ExtractColumn>) =>
    setColumns((current) => current.map((column, i) => (i === index ? { ...column, ...patch } : column)));
  const moveColumn = (index: number, by: -1 | 1) =>
    setColumns((current) => {
      const target = index + by;
      if (target < 0 || target >= current.length) return current;
      const copy = [...current];
      [copy[index], copy[target]] = [copy[target]!, copy[index]!];
      return copy;
    });

  const columnsValid = columns.length > 0 && columns.every((column) => !nameProblem(column, columns) && column.path.trim() !== '');
  const canFinish = selector.trim() !== '' && columnsValid && (paging === 'one' || next.trim() !== '');

  const finish = () => {
    const names = collectVariables(commands).map((variable) => variable.name);
    onFinish({
      dompath: selector.trim(),
      columns: serializeExtractColumns(columns.map((column) => ({ ...column, path: column.path.trim(), read: column.read.trim() || 'text' }))),
      next: paging === 'several' ? next.trim() : undefined,
      maxpages: paging === 'several' ? String(maxPages) : undefined,
      output: params.output ?? uniqueColumnName('results', names),
    });
    message.success(t('The Extract data block reads {count} column(s)', { count: columns.length }));
    onClose();
  };

  const previewInfo = (() => {
    if (!url && selector) return <Alert type="info" showIcon message={t('Click the items in the page so the wizard can show what it finds there.')} />;
    switch (preview.status) {
      case 'loading':
        return (
          <span style={{ color: palette.textMuted, fontSize: 13 }}>
            <Spin size="small" /> {t('Looking at the page…')}
          </span>
        );
      case 'error':
        return <Alert type="warning" showIcon message={t('No live preview: {reason}', { reason: preview.message })} description={t('The wizard still works; run the task to see the result.')} />;
      case 'ok':
        return (
          <Tag color={preview.preview.count >= 2 ? 'success' : 'warning'} className="m-0">
            {preview.preview.count === 1 ? t('1 item found on the page') : t('{count} items found on the page', { count: preview.preview.count })}
          </Tag>
        );
      default:
        return null;
    }
  })();

  const previewTable =
    preview.status === 'ok' && columns.length > 0 && preview.preview.rows.length > 0 ? (
      <Table
        size="small"
        bordered
        pagination={false}
        scroll={{ x: true }}
        rowKey={(_, index) => String(index)}
        columns={columns.map((column, index) => ({
          key: `${column.name}-${index}`,
          title: column.name || '?',
          dataIndex: index,
          ellipsis: true,
          render: (_: unknown, row: string[]) => <span style={{ fontSize: 12.5 }}>{row[index] || <span style={{ color: palette.textSubtle }}>{t('(empty)')}</span>}</span>,
        }))}
        dataSource={preview.preview.rows}
      />
    ) : null;

  const steps = [
    {
      title: t('Items'),
      content: (
        <div className="flex flex-col gap-3">
          <div style={{ color: palette.textMuted }}>
            {t('Click the first item, then a second item of the same kind: two product cards, two search results, two rows of a list. The wizard finds all items like them.')}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type={first ? 'default' : 'primary'} icon={<AimOutlined />} onClick={() => startCapture('first')}>
              {first ? t('Click the two items again') : t('Click the first item')}
            </Button>
            {first && !second && (
              <Button icon={<AimOutlined />} onClick={() => startCapture('second')}>
                {t('Click a second item')}
              </Button>
            )}
          </div>
          {(first || second) && (
            <div className="flex flex-col gap-1" style={{ fontSize: 13 }}>
              {first && (
                <span>
                  <CheckCircleFilled style={{ color: palette.success }} /> {t('First item:')} <code style={MONOSPACE}>{describeElement(first)}</code>
                </span>
              )}
              {second && (
                <span>
                  <CheckCircleFilled style={{ color: palette.success }} /> {t('Second item:')} <code style={MONOSPACE}>{describeElement(second)}</code>
                </span>
              )}
            </div>
          )}
          {notSameKind && (
            <Alert
              type="warning"
              showIcon
              message={t('These two do not look like items of the same list.')}
              description={t('Click the same part of two items, e.g. the whole card of two products (not the title of one and the price of the other).')}
            />
          )}
          {options.length > 1 && (
            <Radio.Group className="flex flex-col gap-1" value={selector} onChange={(event) => setSelector(event.target.value as string)}>
              {options.map((option) => (
                <Radio key={option.selector} value={option.selector} className="m-0">
                  <span className="inline-flex flex-wrap items-center gap-2">
                    {optionLabel(option)}
                    {optionCounts[option.selector] !== undefined && optionCounts[option.selector] !== null && (
                      <Tag className="m-0">{t('{count} found', { count: optionCounts[option.selector]! })}</Tag>
                    )}
                  </span>
                </Radio>
              ))}
            </Radio.Group>
          )}
          <div>
            <div className="mb-1" style={{ fontSize: 12.5, color: palette.textMuted }}>
              {t('Selector of every item')}
            </div>
            <Input style={MONOSPACE} value={selector} placeholder="//div[@id='results']/ul/li" onChange={(event) => setSelector(event.target.value)} />
          </div>
          {previewInfo}
        </div>
      ),
    },
    {
      title: t('Values'),
      content: (
        <div className="flex flex-col gap-3">
          <div style={{ color: palette.textMuted }}>
            {t('Click the values you want inside one item (title, price, link, picture…). Each click adds a column; press Esc in the page when you have them all.')}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Tooltip title={pattern ? undefined : t('Click two items first (step Items), so the wizard knows where an item starts')}>
              <Button type={columns.length === 0 ? 'primary' : 'default'} icon={<AimOutlined />} disabled={!pattern} onClick={() => startCapture('column')}>
                {t('Click values')}
              </Button>
            </Tooltip>
            <Button icon={<PlusOutlined />} onClick={() => setColumns((current) => [...current, { name: uniqueColumnName('Column', current.map((column) => column.name)), path: '.', read: 'text' }])}>
              {t('Add column')}
            </Button>
            {previewInfo}
            <Button type="text" size="small" icon={<ReloadOutlined />} disabled={!url || !selector} onClick={() => void runPreview(selector, columns)}>
              {t('Refresh preview')}
            </Button>
          </div>
          {columns.length > 0 ? (
            <ColumnsTable columns={columns} onChange={updateColumn} onMove={moveColumn} onRemove={(index) => setColumns((current) => current.filter((_, i) => i !== index))} />
          ) : (
            <div style={{ color: palette.textSubtle, fontSize: 13 }}>{t('No columns yet.')}</div>
          )}
          {previewTable}
        </div>
      ),
    },
    {
      title: t('Pages'),
      content: (
        <div className="flex flex-col gap-3">
          <Radio.Group className="flex flex-col gap-1" value={paging} onChange={(event) => setPaging(event.target.value as 'one' | 'several')}>
            <Radio value="one">{t('The data is on one page')}</Radio>
            <Radio value="several">{t('The data is on several pages: click the Next button')}</Radio>
          </Radio.Group>
          {paging === 'several' && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Button type={next ? 'default' : 'primary'} icon={<AimOutlined />} onClick={() => startCapture('next')}>
                  {next ? t('Click the Next button again') : t('Click the Next button')}
                </Button>
                <span style={{ color: palette.textMuted, fontSize: 13 }}>{t('Read at most')}</span>
                <InputNumber min={1} max={1000} value={maxPages} onChange={(value) => setMaxPages(typeof value === 'number' && value >= 1 ? Math.floor(value) : 1)} />
                <span style={{ color: palette.textMuted, fontSize: 13 }}>{t('pages')}</span>
              </div>
              <div>
                <div className="mb-1" style={{ fontSize: 12.5, color: palette.textMuted }}>
                  {t('Selector of the Next button')}
                </div>
                <Input style={MONOSPACE} value={next} placeholder="//a[normalize-space()='Next']" onChange={(event) => setNext(event.target.value)} />
              </div>
              <div style={{ color: palette.textSubtle, fontSize: 12.5 }}>
                {t('After reading a page the robot clicks Next and reads the next page. It stops on the last page (no Next button, or a disabled one), after the number of pages above, or when a page shows the same rows again.')}
              </div>
            </>
          )}
        </div>
      ),
    },
    {
      title: t('Preview'),
      content: (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {previewInfo}
            <Button type="text" size="small" icon={<ReloadOutlined />} disabled={!url || !selector} onClick={() => void runPreview(selector, columns)}>
              {t('Refresh preview')}
            </Button>
          </div>
          {previewTable ?? <div style={{ color: palette.textSubtle, fontSize: 13 }}>{t('The first rows show here when the page is open in the browser.')}</div>}
          <div style={{ color: palette.textMuted, fontSize: 13 }}>
            {paging === 'several'
              ? t('The block reads {columns} column(s) from every item, page after page (at most {pages} pages), into a data table.', { columns: columns.length, pages: maxPages })
              : t('The block reads {columns} column(s) from every item of the page into a data table.', { columns: columns.length })}
          </div>
          {!canFinish && <Alert type="warning" showIcon message={t('To finish: the items, at least one column with a name, and the Next button when the data is on several pages.')} />}
        </div>
      ),
    },
  ];

  return (
    <>
      <Modal
        open={open && capturing === null}
        onCancel={onClose}
        title={t('Extract data from a web page')}
        width={880}
        destroyOnHidden={false}
        footer={
          <div className="flex justify-between">
            <Button onClick={onClose}>{t('Cancel')}</Button>
            <div className="flex gap-2">
              {step > 0 && <Button onClick={() => setStep(step - 1)}>{t('Back')}</Button>}
              {step < steps.length - 1 && (
                <Button type="primary" disabled={step === 0 && !selector.trim()} onClick={() => setStep(step + 1)}>
                  {t('Next')}
                </Button>
              )}
              {step === steps.length - 1 && (
                <Button type="primary" disabled={!canFinish} onClick={finish}>
                  {t('Finish')}
                </Button>
              )}
            </div>
          </div>
        }
      >
        <Steps size="small" current={step} onChange={setStep} items={steps.map((entry) => ({ title: entry.title }))} className="mb-5" />
        {steps[step]!.content}
      </Modal>
      <ElementCaptureModal
        key={captureRound}
        kind="web"
        open={open && capturing !== null}
        window={captureWindow}
        browserUrl={url ?? browserUrl}
        // Page elements only: the wizard asks for no browser window elements.
        onPick={(element, agent) => {
          if (!isBrowserUiElement(element)) onPicked(element, agent);
        }}
        onClose={onCaptureClosed}
      />
    </>
  );
}

interface ColumnsTableProps {
  columns: readonly ExtractColumn[];
  onChange: (index: number, patch: Partial<ExtractColumn>) => void;
  onMove: (index: number, by: -1 | 1) => void;
  onRemove: (index: number) => void;
}

/** The columns: name, what to read, where in the item; reorder and remove. */
function ColumnsTable({ columns, onChange, onMove, onRemove }: ColumnsTableProps) {
  return (
    <div className="flex flex-col gap-2">
      {columns.map((column, index) => {
        const problem = nameProblem(column, columns);
        return (
          <div key={index} className="rounded-lg p-2" style={{ border: `1px solid ${palette.border}` }}>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="w-44"
                status={problem ? 'error' : undefined}
                value={column.name}
                placeholder={t('Name')}
                aria-label={t('Column name')}
                onChange={(event) => onChange(index, { name: event.target.value.trim() })}
              />
              <ReadSelect value={column.read} onChange={(read) => onChange(index, { read })} />
              <div className="flex-1" />
              <Button type="text" size="small" icon={<ArrowUpOutlined />} aria-label={t('Move up')} disabled={index === 0} onClick={() => onMove(index, -1)} />
              <Button type="text" size="small" icon={<ArrowDownOutlined />} aria-label={t('Move down')} disabled={index === columns.length - 1} onClick={() => onMove(index, 1)} />
              <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={t('Remove column')} onClick={() => onRemove(index)} />
            </div>
            <Input
              className="mt-1.5"
              size="small"
              style={MONOSPACE}
              value={column.path}
              addonBefore={t('In the item')}
              onChange={(event) => onChange(index, { path: event.target.value })}
            />
            {problem && <div style={{ color: palette.danger, fontSize: 12, marginTop: 4 }}>{problem}</div>}
          </div>
        );
      })}
    </div>
  );
}

/** What a column reads: the usual choices, or any attribute typed in. */
function ReadSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [search, setSearch] = useState('');
  const typed = search.trim();
  const known = READ_OPTIONS.some((option) => option.value === value);
  const options = [
    ...READ_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
    ...(!known && value ? [{ value, label: readLabel(value) }] : []),
    ...(typed && /^[A-Za-z_:][\w:.-]*$/.test(typed) && typed !== value && !READ_OPTIONS.some((option) => option.value === typed) ? [{ value: typed, label: readLabel(typed) }] : []),
  ];
  return (
    <Select
      className="w-56"
      showSearch
      value={value}
      options={options}
      onSearch={setSearch}
      filterOption={(input, option) => String(option?.label ?? '').toLowerCase().includes(input.toLowerCase()) || String(option?.value ?? '') === input.trim()}
      onChange={(next: string) => {
        onChange(next);
        setSearch('');
      }}
      aria-label={t('What to read')}
    />
  );
}
