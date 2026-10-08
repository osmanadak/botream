import { useState } from 'react';
import Editor from '@monaco-editor/react';
import { Button, Modal, Tooltip } from 'antd';
import { ExpandOutlined } from '@ant-design/icons';
import { DSL_THEME, setupMonaco } from '@/components/Editor/monaco/setupMonaco';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

setupMonaco();

interface ScriptEditorProps {
  language: 'javascript';
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}

function ScriptMonaco({ language, value, onChange, height }: ScriptEditorProps & { height: number | string }) {
  return (
    <Editor
      language={language}
      theme={DSL_THEME}
      height={height}
      value={value ?? ''}
      onChange={(next) => onChange(next === undefined || next === '' ? undefined : next)}
      options={{
        fontFamily: "'Cascadia Code', 'JetBrains Mono', Consolas, monospace",
        fontSize: 13,
        lineNumbers: 'on',
        lineNumbersMinChars: 3,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        tabSize: 2,
        insertSpaces: true,
        automaticLayout: true,
        wordWrap: 'on',
        padding: { top: 8, bottom: 8 },
        overviewRulerBorder: false,
        hideCursorInOverviewRuler: true,
        fixedOverflowWidgets: true,
      }}
    />
  );
}

/** Code param (javascript --code): a small Monaco editor, with a larger one in a dialog. */
export function ScriptEditor(props: ScriptEditorProps) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="relative overflow-hidden rounded-md" style={{ border: `1px solid ${palette.border}` }}>
      <ScriptMonaco {...props} height={220} />
      <Tooltip title={t('Open a larger editor')}>
        <Button
          size="small"
          type="text"
          aria-label={t('Open a larger editor')}
          icon={<ExpandOutlined />}
          className="absolute top-1 right-3"
          onClick={() => setExpanded(true)}
        />
      </Tooltip>
      <Modal
        open={expanded}
        title="JavaScript"
        width="min(1100px, 92vw)"
        footer={<Button type="primary" onClick={() => setExpanded(false)}>{t('Done')}</Button>}
        onCancel={() => setExpanded(false)}
        destroyOnHidden
      >
        <div className="overflow-hidden rounded-md" style={{ border: `1px solid ${palette.border}` }}>
          <ScriptMonaco {...props} height="65vh" />
        </div>
      </Modal>
    </div>
  );
}
