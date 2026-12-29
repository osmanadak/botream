import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { Button, Checkbox, Input, Popover, Select, type InputProps, type InputRef } from 'antd';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

/**
 * `keys` params: text with special keys in brackets (`Hello[TAB]World[ENTER]`, `[CTRL+A]`, `[[`
 * for a literal `[`), read as the agent reads them (Botream.Agent.Core/Input/KeySequence.cs).
 */

/** Key names and aliases the agent knows → the name it uses. */
const KEY_ALIASES: Readonly<Record<string, string>> = {
  ENTER: 'ENTER',
  RETURN: 'ENTER',
  TAB: 'TAB',
  ESC: 'ESC',
  ESCAPE: 'ESC',
  SPACE: 'SPACE',
  BACKSPACE: 'BACKSPACE',
  BKSP: 'BACKSPACE',
  DELETE: 'DELETE',
  DEL: 'DELETE',
  INSERT: 'INSERT',
  INS: 'INSERT',
  HOME: 'HOME',
  END: 'END',
  PAGEUP: 'PAGEUP',
  PGUP: 'PAGEUP',
  PAGEDOWN: 'PAGEDOWN',
  PGDN: 'PAGEDOWN',
  UP: 'UP',
  DOWN: 'DOWN',
  LEFT: 'LEFT',
  RIGHT: 'RIGHT',
  CAPSLOCK: 'CAPSLOCK',
  NUMLOCK: 'NUMLOCK',
  SCROLLLOCK: 'SCROLLLOCK',
  PRINTSCREEN: 'PRINTSCREEN',
  PRTSC: 'PRINTSCREEN',
  PAUSE: 'PAUSE',
  APPS: 'APPS',
  MENU: 'APPS',
  CTRL: 'CTRL',
  CONTROL: 'CTRL',
  ALT: 'ALT',
  SHIFT: 'SHIFT',
  WIN: 'WIN',
  WINDOWS: 'WIN',
  ...Object.fromEntries(
    Array.from({ length: 24 }, (_, index) => [`F${index + 1}`, `F${index + 1}`]),
  ),
};

const MODIFIERS = ['CTRL', 'ALT', 'SHIFT', 'WIN'] as const;

/** How a key is written on the keyboard. */
const KEY_LABELS: Readonly<Record<string, string>> = {
  ENTER: 'Enter',
  TAB: 'Tab',
  ESC: 'Esc',
  SPACE: 'Space',
  BACKSPACE: 'Backspace',
  DELETE: 'Delete',
  INSERT: 'Insert',
  HOME: 'Home',
  END: 'End',
  PAGEUP: 'Page Up',
  PAGEDOWN: 'Page Down',
  UP: '↑',
  DOWN: '↓',
  LEFT: '←',
  RIGHT: '→',
  CAPSLOCK: 'Caps Lock',
  NUMLOCK: 'Num Lock',
  SCROLLLOCK: 'Scroll Lock',
  PRINTSCREEN: 'Print Screen',
  PAUSE: 'Pause',
  APPS: 'Menu',
  CTRL: 'Ctrl',
  ALT: 'Alt',
  SHIFT: 'Shift',
  WIN: 'Win',
};

export type KeysPart =
  | { kind: 'text'; source: string }
  | { kind: 'key'; source: string; keys: string[] }
  | { kind: 'invalid'; source: string };

/** The canonical keys of a bracket's content (`ctrl+a` → CTRL, A), or null when the agent refuses it. */
function bracketKeys(content: string): string[] | null {
  const parts = content
    .toUpperCase()
    .split('+')
    .map((part) => part.trim());
  if (parts.some((part) => part.length === 0)) return null;
  const keys: string[] = [];
  for (const [index, part] of parts.entries()) {
    const canonical = KEY_ALIASES[part] ?? (/^[A-Z0-9]$/.test(part) ? part : undefined);
    if (canonical === undefined) return null;
    const last = index === parts.length - 1;
    if (!last && !(MODIFIERS as readonly string[]).includes(canonical)) return null;
    keys.push(canonical);
  }
  return keys;
}

/** The text in parts, each holding its exact source (so the parts joined give the text back). */
export function splitKeys(value: string): KeysPart[] {
  const parts: KeysPart[] = [];
  let text = '';
  const flush = () => {
    if (text) parts.push({ kind: 'text', source: text });
    text = '';
  };
  for (let index = 0; index < value.length; index++) {
    if (value[index] !== '[') {
      text += value[index];
      continue;
    }
    if (value[index + 1] === '[') {
      text += '[[';
      index++;
      continue;
    }
    const close = value.indexOf(']', index + 1);
    flush();
    if (close < 0) {
      parts.push({ kind: 'invalid', source: value.slice(index) });
      return parts;
    }
    const source = value.slice(index, close + 1);
    const keys = bracketKeys(value.slice(index + 1, close));
    parts.push(keys ? { kind: 'key', source, keys } : { kind: 'invalid', source });
    index = close;
  }
  flush();
  return parts;
}

/** `[CTRL+A]` as on the keyboard: Ctrl+A. */
export function keyLabel(keys: readonly string[]): string {
  return keys.map((key) => KEY_LABELS[key] ?? key).join('+');
}

/** Special keys stand out: a light gray key cap with strong text. */
const KEY_STYLE: CSSProperties = {
  background: '#e9edf3',
  boxShadow: 'inset 0 0 0 1px #c3ccd8',
  color: palette.textStrong,
  borderRadius: 4,
};

const INVALID_STYLE: CSSProperties = {
  background: '#fdecec',
  boxShadow: `inset 0 0 0 1px ${palette.danger}`,
  color: palette.danger,
  borderRadius: 4,
};

/** Keys text for reading (the command blocks): each special key as a key cap. */
export function KeysText({ text }: { text: string }) {
  return (
    <>
      {splitKeys(text).map((part, index) =>
        part.kind === 'text' ? (
          <span key={index}>{part.source.replace(/\[\[/g, '[')}</span>
        ) : (
          <kbd
            key={index}
            title={part.source}
            style={{
              ...(part.kind === 'key' ? KEY_STYLE : INVALID_STYLE),
              fontFamily: 'inherit',
              fontSize: '0.92em',
              fontWeight: 600,
              padding: '0 5px',
              margin: '0 1px',
            }}
          >
            {part.kind === 'key' ? keyLabel(part.keys) : part.source}
          </kbd>
        ),
      )}
    </>
  );
}

interface KeysInputProps extends Omit<InputProps, 'value'> {
  value: string | undefined;
  /** Inserts `[KEY]` where the caret was. */
  onInsertKey: (bracket: string) => void;
}

/**
 * The keys text box: special keys are shown as key caps right in the text (a layer under the
 * input's transparent text, same font and scroll), and "Insert key" opens a key palette.
 */
export function KeysInput({ value, onInsertKey, ...inputProps }: KeysInputProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<InputRef>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [layer, setLayer] = useState<CSSProperties | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const text = value ?? '';

  // The layer covers the input element exactly, with its padding, border and font.
  const measure = useCallback(() => {
    const input = inputRef.current?.input;
    const container = containerRef.current;
    if (!input || !container) return;
    const outer = container.getBoundingClientRect();
    const inner = input.getBoundingClientRect();
    const style = getComputedStyle(input);
    setLayer({
      left: inner.left - outer.left,
      top: inner.top - outer.top,
      width: inner.width,
      height: inner.height,
      paddingLeft: style.paddingLeft,
      paddingRight: style.paddingRight,
      paddingTop: style.paddingTop,
      paddingBottom: style.paddingBottom,
      borderStyle: 'solid',
      borderColor: 'transparent',
      borderWidth: `${style.borderTopWidth} ${style.borderRightWidth} ${style.borderBottomWidth} ${style.borderLeftWidth}`,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      letterSpacing: style.letterSpacing,
      lineHeight: style.lineHeight,
    });
  }, []);

  useLayoutEffect(() => {
    measure();
    if (!containerRef.current) return;
    const observer = new ResizeObserver(measure);
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [measure]);

  const syncScroll = useCallback(() => {
    const input = inputRef.current?.input;
    if (input && layerRef.current) layerRef.current.scrollLeft = input.scrollLeft;
  }, []);
  useLayoutEffect(syncScroll, [text, syncScroll]);
  useEffect(() => {
    const input = inputRef.current?.input;
    input?.addEventListener('scroll', syncScroll);
    return () => input?.removeEventListener('scroll', syncScroll);
  }, [syncScroll]);

  const hasKeys = layer !== null && text.includes('[');

  return (
    <div className="flex w-full items-start gap-1">
      <div ref={containerRef} className="relative min-w-0 flex-1">
        <Input
          {...inputProps}
          ref={inputRef}
          value={value}
          onKeyUp={(event) => {
            inputProps.onKeyUp?.(event);
            syncScroll();
          }}
          // The layer draws the text; the input keeps the caret and the selection.
          styles={
            hasKeys
              ? { input: { color: 'transparent', caretColor: palette.textStrong } }
              : undefined
          }
        />
        {hasKeys && (
          <div
            ref={layerRef}
            aria-hidden
            className="pointer-events-none absolute overflow-hidden"
            style={{
              ...layer,
              boxSizing: 'border-box',
              whiteSpace: 'pre',
              color: palette.textStrong,
            }}
          >
            {splitKeys(text).map((part, index) =>
              part.kind === 'text' ? (
                <span key={index}>{part.source}</span>
              ) : (
                // No padding or margin: the text must stay exactly where the input has it.
                <span key={index} style={part.kind === 'key' ? KEY_STYLE : INVALID_STYLE}>
                  {part.source}
                </span>
              ),
            )}
          </div>
        )}
      </div>
      <Popover
        trigger="click"
        placement="bottomRight"
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        content={<KeyPalette onInsert={onInsertKey} />}
      >
        <Button>{t('Insert key')}</Button>
      </Popover>
    </div>
  );
}

const SECTIONS: { title: string; keys: string[] }[] = [
  { title: t('Common'), keys: ['ENTER', 'TAB', 'ESC', 'SPACE', 'BACKSPACE', 'DELETE'] },
  {
    title: t('Navigation'),
    keys: ['UP', 'DOWN', 'LEFT', 'RIGHT', 'HOME', 'END', 'PAGEUP', 'PAGEDOWN'],
  },
  { title: t('Function keys'), keys: Array.from({ length: 12 }, (_, index) => `F${index + 1}`) },
  {
    title: t('Other keys'),
    keys: ['INSERT', 'CAPSLOCK', 'NUMLOCK', 'PRINTSCREEN', 'PAUSE', 'APPS'],
  },
  {
    title: t('Shortcuts'),
    keys: [
      'CTRL+A',
      'CTRL+C',
      'CTRL+V',
      'CTRL+X',
      'CTRL+Z',
      'CTRL+S',
      'ALT+TAB',
      'ALT+F4',
      'SHIFT+TAB',
    ],
  },
];

/** What a combination can end with: letters, digits, then the named keys. */
const COMBINATION_KEYS = [
  ...Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index)),
  ...Array.from({ length: 10 }, (_, index) => String(index)),
  ...Object.keys(KEY_LABELS).filter((key) => !(MODIFIERS as readonly string[]).includes(key)),
  ...Array.from({ length: 24 }, (_, index) => `F${index + 1}`),
].map((key) => ({ value: key, label: KEY_LABELS[key] ?? key }));

const sectionTitle: CSSProperties = {
  color: palette.textSubtle,
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: 0.4,
  textTransform: 'uppercase',
};

/** Keys as key caps in groups, and a combination of modifiers with any key. Stays open to insert several. */
function KeyPalette({ onInsert }: { onInsert: (bracket: string) => void }) {
  const [modifiers, setModifiers] = useState<string[]>(['CTRL']);
  const [key, setKey] = useState<string | undefined>(undefined);

  return (
    // Fits the window: scrolls inside instead of running off the page.
    <div
      className="flex flex-col gap-3 overflow-y-auto pr-1"
      style={{
        width: 300,
        maxWidth: 'calc(100vw - 48px)',
        maxHeight: 'min(440px, calc(100vh - 220px))',
      }}
    >
      <span style={{ color: palette.textMuted, fontSize: 12 }}>
        {t('Click a key to insert it where the cursor is.')}
      </span>
      {SECTIONS.map((section) => (
        <div key={section.title} className="flex flex-col gap-1.5">
          <span style={sectionTitle}>{section.title}</span>
          <div className="flex flex-wrap gap-1">
            {section.keys.map((name) => (
              <Button
                key={name}
                size="small"
                title={`[${name}]`}
                onClick={() => onInsert(`[${name}]`)}
                style={{ ...KEY_STYLE, fontWeight: 600, minWidth: 34 }}
              >
                {keyLabel(name.split('+'))}
              </Button>
            ))}
          </div>
        </div>
      ))}
      <div className="flex flex-col gap-1.5">
        <span style={sectionTitle}>{t('Key combination')}</span>
        <Checkbox.Group
          value={modifiers}
          onChange={(next) => setModifiers(next as string[])}
          options={MODIFIERS.map((modifier) => ({ value: modifier, label: KEY_LABELS[modifier] }))}
        />
        <div className="flex gap-1">
          <Select
            size="small"
            showSearch
            value={key}
            onChange={setKey}
            options={COMBINATION_KEYS}
            placeholder={t('Key')}
            filterOption={(input, option) =>
              [option?.value, option?.label].some((text) =>
                String(text ?? '')
                  .toLowerCase()
                  .includes(input.toLowerCase()),
              )
            }
            className="min-w-0 flex-1"
            aria-label={t('Key')}
          />
          <Button
            size="small"
            type="primary"
            disabled={key === undefined}
            onClick={() => key && onInsert(`[${[...modifiers, key].join('+')}]`)}
          >
            {key ? keyLabel([...modifiers, key]) : t('Insert')}
          </Button>
        </div>
      </div>
    </div>
  );
}
