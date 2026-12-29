import { useEffect, useMemo, useRef, useState } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import { App } from 'antd';
import { analyzeDsl, findNode, serializeDsl, withCanonicalLineNumbers, type Command } from '@botream/shared';
import { selectBreakpoints, useDebugStore } from '@/store/debugStore';
import { t } from '@/i18n';
import { useEditorStore } from '@/store/editorStore';
import { DSL_LANGUAGE_ID, DSL_THEME, registerVariableHotkey, setupMonaco } from './monaco/setupMonaco';

setupMonaco();

const MARKER_OWNER = 'botream-dsl';

/** Which command starts on which line of the text shown (end lines have none). */
interface CommandLines {
  lineOf: Map<string, number>;
  idAt: Map<number, string>;
  /** else / elseif / catch / finally / case / default lines: a breakpoint there goes on the first command of the section. */
  clauseAt: Map<number, string | null>;
}

function commandLines(code: string, commands: readonly Command[]): CommandLines {
  // Canonical text: number the tree. Otherwise the tree came from parsing this text and has its lines.
  const numbered = code === serializeDsl(commands) ? withCanonicalLineNumbers(commands) : commands;
  const lines: CommandLines = { lineOf: new Map(), idAt: new Map(), clauseAt: new Map() };
  const visit = (list: readonly Command[]) => {
    for (const command of list) {
      if (command.line) {
        lines.lineOf.set(command.id, command.line);
        lines.idAt.set(command.line, command.id);
      }
      if (command.body) visit(command.body);
      for (const clause of command.branches ?? []) {
        if (clause.line) lines.clauseAt.set(clause.line, clause.body[0]?.id ?? null);
        visit(clause.body);
      }
    }
  };
  visit(numbered);
  return lines;
}

export function CodeEditor() {
  const code = useEditorStore((state) => state.code);
  const commands = useEditorStore((state) => state.commands);
  const setCode = useEditorStore((state) => state.setCode);
  const taskId = useEditorStore((state) => state.taskId);
  const readOnly = useEditorStore((state) => state.readOnly);
  const breakpoints = useDebugStore(selectBreakpoints(taskId));
  const paused = useDebugStore((state) => state.paused);
  const { message } = App.useApp();
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  // Monaco mounts asynchronously; markers can only be set once it exists.
  const [mounted, setMounted] = useState(false);
  const lines = useMemo(() => commandLines(code, commands), [code, commands]);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const decorations = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);

  /**
   * F9 / a click in the gutter: the breakpoint of the command on that line. On a section line (else,
   * catch, case…) it goes on the section's first command; lines without a command say why nothing happens.
   */
  const toggleBreakpointAt = (line: number) => {
    const { taskId: current } = useEditorStore.getState();
    if (current === null) return;
    const lines = linesRef.current;
    const id = lines.idAt.get(line) ?? lines.clauseAt.get(line);
    if (id) useDebugStore.getState().toggleBreakpoint(current, id);
    else if (lines.clauseAt.has(line)) message.info(t('This section is empty: add a command to it to stop there'));
    else message.info(t('Breakpoints go on lines with a command (not on end lines, empty lines or lines with errors)'));
  };

  // Breakpoints (red dots) and the line a debug run stopped at.
  useEffect(() => {
    const monaco = monacoRef.current;
    const editor = editorRef.current;
    if (!monaco || !editor) return;
    const stoppedLine = paused?.commandId ? lines.lineOf.get(paused.commandId) : undefined;
    const items: Monaco.editor.IModelDeltaDecoration[] = breakpoints
      .map((id) => lines.lineOf.get(id))
      .filter((line): line is number => line !== undefined)
      .map((line) => ({
        range: new monaco.Range(line, 1, line, 1),
        options: { glyphMarginClassName: 'botream-breakpoint', glyphMarginHoverMessage: { value: t('Breakpoint (F9 to remove)') } },
      }));
    if (stoppedLine !== undefined) {
      items.push({
        range: new monaco.Range(stoppedLine, 1, stoppedLine, 1),
        options: {
          isWholeLine: true,
          className: paused?.reason === 'error' ? 'botream-debug-error-line' : 'botream-debug-line',
          linesDecorationsClassName: 'botream-debug-arrow',
        },
      });
    }
    decorations.current ??= editor.createDecorationsCollection();
    decorations.current.set(items);
  }, [breakpoints, paused, lines, mounted]);

  // Jump to where the run stopped.
  useEffect(() => {
    const line = paused?.commandId ? linesRef.current.lineOf.get(paused.commandId) : undefined;
    if (line !== undefined) editorRef.current?.revealLineInCenterIfOutsideViewport(line);
  }, [paused, mounted]);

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
    editor.addAction({
      id: 'botream.toggleBreakpoint',
      label: t('Toggle breakpoint'),
      keybindings: [monaco.KeyCode.F9],
      run: (current) => {
        const position = current.getPosition();
        if (position) toggleBreakpointAt(position.lineNumber);
      },
    });
    editor.onMouseDown((event) => {
      if (event.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN && event.target.position) {
        toggleBreakpointAt(event.target.position.lineNumber);
      }
    });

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
      wrapperProps={{ className: 'botream-code-editor' }}
      options={{
        readOnly,
        readOnlyMessage: { value: t('Read-only: pull the task to change it') },
        fontFamily: "'Cascadia Code', 'JetBrains Mono', Consolas, monospace",
        fontSize: 13,
        lineHeight: 22,
        minimap: { enabled: false },
        // The gutter column for breakpoints (click or F9).
        glyphMargin: true,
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
