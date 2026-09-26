import { useEffect, useRef, useState } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import { analyzeDsl, findNode, withCanonicalLineNumbers } from '@task1/shared';
import { useEditorStore } from '@/store/editorStore';
import { DSL_LANGUAGE_ID, DSL_THEME, registerVariableHotkey, setupMonaco } from './monaco/setupMonaco';

setupMonaco();

const MARKER_OWNER = 'task1-dsl';

export function CodeEditor() {
  const code = useEditorStore((state) => state.code);
  const setCode = useEditorStore((state) => state.setCode);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  // Monaco mounts asynchronously; markers can only be set once it exists.
  const [mounted, setMounted] = useState(false);

  // Diagnostics → editor markers.
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model) return;
    const handle = window.setTimeout(() => {
      const markers = analyzeDsl(code).diagnostics.map((diagnostic) => ({
        severity: diagnostic.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
        message: diagnostic.message,
        startLineNumber: diagnostic.line,
        startColumn: diagnostic.column,
        endLineNumber: diagnostic.line,
        endColumn: Math.max(diagnostic.endColumn, diagnostic.column + 1),
      }));
      monaco.editor.setModelMarkers(model, MARKER_OWNER, markers);
    }, 150);
    return () => window.clearTimeout(handle);
  }, [code, mounted]);

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    setMounted(true);
    registerVariableHotkey(editor);

    // Jump to the block that was selected in the blocks view.
    const { commands, selectedId } = useEditorStore.getState();
    if (selectedId) {
      const line = findNode(withCanonicalLineNumbers(commands), selectedId)?.node.line;
      if (line) {
        editor.revealLineInCenter(line);
        editor.setPosition({ lineNumber: line, column: 1 });
      }
    }
    editor.focus();
  };

  return (
    <Editor
      language={DSL_LANGUAGE_ID}
      theme={DSL_THEME}
      value={code}
      onChange={(value) => setCode(value ?? '')}
      onMount={handleMount}
      wrapperProps={{ className: 'task1-code-editor' }}
      options={{
        fontFamily: "'Cascadia Code', 'JetBrains Mono', Consolas, monospace",
        fontSize: 13,
        lineHeight: 22,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        renderLineHighlight: 'line',
        tabSize: 4,
        insertSpaces: true,
        automaticLayout: true,
        padding: { top: 16, bottom: 16 },
        wordWrap: 'on',
        wrappingIndent: 'indent',
        overviewRulerBorder: false,
        hideCursorInOverviewRuler: true,
        guides: { indentation: true },
        quickSuggestions: { other: true, strings: false, comments: false },
        suggestOnTriggerCharacters: true,
        // Enter only accepts a suggestion when it changes the text; otherwise it inserts a new line.
        acceptSuggestionOnEnter: 'smart',
        fixedOverflowWidgets: true,
      }}
    />
  );
}
