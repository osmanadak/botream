import { useState } from 'react';
import { Button, Input } from 'antd';
import { CodeOutlined, TableOutlined } from '@ant-design/icons';
import { parseExtractColumns, type CommandParams } from '@botream/shared';
import { t } from '@/i18n';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import type { ParamPatch } from '../elementProperties';
import { ExtractDataWizard } from './ExtractDataWizard';
import { readLabel } from './extractTexts';
import { useExtractWizard } from './extractWizardStore';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12 };

interface ExtractColumnsEditorProps {
  params: CommandParams;
  onChange: (patch: ParamPatch) => void;
}

/**
 * --columns of `capture --action:extract` in the properties panel: the columns as a readable list
 * (name, what is read, where in the item) with the Extract data wizard to make or change them,
 * and the JSON to edit by hand.
 */
export function ExtractColumnsEditor({ params, onChange }: ExtractColumnsEditorProps) {
  const selectedId = useEditorStore((state) => state.selectedId);
  const wizardFor = useExtractWizard((state) => state.commandId);
  const openWizard = useExtractWizard((state) => state.open);
  const closeWizard = useExtractWizard((state) => state.close);
  const [asText, setAsText] = useState(false);
  const { columns, problem } = parseExtractColumns(params.columns);
  const hasColumns = params.columns !== undefined && params.columns.trim() !== '';

  return (
    <div className="flex flex-col gap-2">
      {hasColumns && !problem && !asText && (
        <ol className="m-0 flex list-none flex-col gap-1 p-0">
          {columns.map((column, index) => (
            <li key={`${column.name}-${index}`} className="rounded-md px-2 py-1" style={{ background: palette.primarySoft }}>
              <div className="flex items-baseline gap-2">
                <span style={{ fontWeight: 600, color: palette.textStrong, fontSize: 13 }}>{column.name}</span>
                <span style={{ color: palette.textMuted, fontSize: 12 }}>{readLabel(column.read)}</span>
              </div>
              <code className="block truncate" style={{ ...MONOSPACE, color: palette.textSubtle }} title={column.path}>
                {column.path}
              </code>
            </li>
          ))}
        </ol>
      )}
      {(asText || (hasColumns && problem)) && (
        <Input.TextArea
          autoSize={{ minRows: 3, maxRows: 10 }}
          style={MONOSPACE}
          value={params.columns ?? ''}
          placeholder='[{"name":"Title","path":".//h3","read":"text"}]'
          onChange={(event) => onChange({ columns: event.target.value === '' ? undefined : event.target.value })}
        />
      )}
      {!hasColumns && !asText && (
        <div style={{ color: palette.textSubtle, fontSize: 12.5 }}>
          {t('Click two items of a list in the page and the values you want: the wizard makes the columns.')}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type={hasColumns ? 'default' : 'primary'} icon={<TableOutlined />} onClick={() => selectedId && openWizard(selectedId)}>
          {hasColumns ? t('Edit in wizard') : t('Extract data…')}
        </Button>
        <Button type="text" icon={<CodeOutlined />} onClick={() => setAsText((value) => !value)}>
          {asText ? t('Show as list') : t('Edit as text')}
        </Button>
      </div>
      <ExtractDataWizard open={wizardFor !== null && wizardFor === selectedId} params={params} onFinish={onChange} onClose={closeWizard} />
    </div>
  );
}
