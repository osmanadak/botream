import { DiffEditor } from '@monaco-editor/react';
import { palette } from '@/theme/themeConfig';
import { DSL_LANGUAGE_ID, DSL_THEME, setupMonaco } from './monaco/setupMonaco';

setupMonaco();

/** Two DSL texts side by side with the differences marked (read-only). */
export function DslDiffView({ original, modified, height = '60vh' }: { original: string; modified: string; height?: string }) {
  return (
    <div style={{ height, border: `1px solid ${palette.border}`, borderRadius: 8, overflow: 'hidden' }}>
      <DiffEditor
        language={DSL_LANGUAGE_ID}
        theme={DSL_THEME}
        original={original}
        modified={modified}
        options={{
          readOnly: true,
          originalEditable: false,
          renderSideBySide: true,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          fontFamily: "'Cascadia Code', 'JetBrains Mono', Consolas, monospace",
          fontSize: 13,
          lineHeight: 22,
          automaticLayout: true,
          wordWrap: 'on',
        }}
      />
    </div>
  );
}
