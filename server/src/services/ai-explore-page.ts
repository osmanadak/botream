/** An interactive element of a page snapshot, numbered by the agent (see WebExplorer.cs). */
export interface PageElement {
  n: number;
  tag: string;
  type?: string;
  role?: string;
  text?: string;
  /** The name a person reads for it: its label, or the text written before the field. */
  label?: string;
  placeholder?: string;
  value?: string;
  checked?: boolean;
  selected?: boolean;
  disabled?: boolean;
  readonly?: boolean;
  required?: boolean;
  /** aria-expanded: an open (true) or closed (false) menu, list or section. */
  expanded?: boolean;
  /** aria-haspopup: it opens a menu, listbox, dialog... */
  popup?: string;
  /** What a date or time field takes (type=date: yyyy-MM-dd). */
  format?: string;
  min?: string;
  max?: string;
  href?: string;
  options?: string[];
  optionCount?: number;
  /** Where it is: a dialog, menu, form or section, with its title. */
  context?: string;
  /** The iframe it is in. */
  frame?: string;
  shadow?: boolean;
  offscreen?: boolean;
  /** Another element is on top of it (an overlay, a sticky header...). */
  covered?: boolean;
}

export interface PageToday {
  date: string;
  time: string;
  weekday: string;
  locale: string;
  timeZone: string;
  /** Today as the browser writes it for its locale, e.g. 07.10.2026. */
  localDate: string;
}

export interface Snapshot {
  url: string;
  title: string;
  text: string;
  elements: PageElement[];
  /** The open dialog's title: only the dialog's elements are listed. */
  dialog?: string;
  /** The browser's clock (agents of older versions send none). */
  today?: PageToday;
}

const quote = (text: string) => `"${text.replaceAll('"', "'")}"`;

/** `[3] button "Search"`, `[7] input type=email label="E-mail" value="a@b.c" in form "Login"`: one line for the model. */
export function describeElement(element: PageElement): string {
  const kind = [element.tag, element.type ? `type=${element.type}` : null, element.role ? `role=${element.role}` : null].filter(Boolean).join(' ');
  const parts = [
    `[${element.n}] ${kind}`,
    element.text ? quote(element.text) : null,
    element.label && element.label !== element.text ? `label=${quote(element.label)}` : null,
    element.placeholder ? `placeholder=${quote(element.placeholder)}` : null,
    element.value ? `value=${quote(element.value)}` : null,
    element.checked !== undefined ? (element.checked ? 'checked' : 'unchecked') : null,
    element.selected ? 'selected' : null,
    element.expanded !== undefined ? (element.expanded ? 'expanded' : 'collapsed') : null,
    element.popup ? `opens a ${element.popup}` : null,
    element.format ? `format ${element.format}` : null,
    element.min || element.max ? `range ${element.min ?? ''}..${element.max ?? ''}` : null,
    element.required ? 'required' : null,
    element.readonly ? 'read-only' : null,
    element.disabled ? 'disabled' : null,
    element.href ? `href=${element.href}` : null,
    element.options ? `options=${JSON.stringify(element.options)}${element.optionCount ? ` (${element.optionCount} in all)` : ''}` : null,
    element.context ? `in ${element.context}` : null,
    element.frame ? `[frame ${element.frame}]` : null,
    element.covered ? '(covered by another element)' : null,
    element.offscreen ? '(scroll to see it)' : null,
  ];
  return parts.filter(Boolean).join(' ');
}

/** What identifies an element across snapshots (numbers change every time). */
function identity(element: PageElement): string {
  return [element.frame ?? '', element.tag, element.role ?? '', element.type ?? '', element.text ?? '', element.label ?? '', element.href ?? ''].join('|');
}

function name(element: PageElement): string {
  return element.text || element.label || element.placeholder || element.tag;
}

/**
 * What an action changed on the page, for the model's history: a new page, a dialog, elements
 * that appeared (a menu or list opened) or went away, a field's new value; "nothing visible
 * changed" tells the model the action had no effect and another way is needed.
 */
export function describeChange(before: Snapshot | null, after: Snapshot | null): string {
  if (!before || !after) return '';
  if (after.url !== before.url) return `the page changed to ${after.url}${after.title && after.title !== before.title ? ` ("${after.title}")` : ''}`;
  const changes: string[] = [];
  if (after.dialog && after.dialog !== before.dialog) changes.push(`a dialog opened: "${after.dialog}"`);
  if (before.dialog && !after.dialog) changes.push('the dialog closed');
  if (after.title !== before.title) changes.push(`the title is now "${after.title}"`);

  const was = new Map<string, PageElement>();
  for (const element of before.elements) was.set(identity(element), element);
  const is = new Map<string, PageElement>();
  for (const element of after.elements) is.set(identity(element), element);
  const appeared = after.elements.filter((element) => !was.has(identity(element)));
  const vanished = before.elements.filter((element) => !is.has(identity(element)));
  if (appeared.length > 0) {
    const sample = appeared.slice(0, 8).map((element) => `[${element.n}] "${name(element).slice(0, 40)}"`).join(', ');
    changes.push(`${appeared.length} element${appeared.length === 1 ? '' : 's'} appeared: ${sample}${appeared.length > 8 ? ', …' : ''}`);
  }
  if (vanished.length > 0) changes.push(`${vanished.length} element${vanished.length === 1 ? '' : 's'} went away`);

  for (const element of after.elements) {
    const old = was.get(identity(element));
    if (!old) continue;
    if (old.value !== element.value && element.value !== undefined) changes.push(`[${element.n}] "${name(element).slice(0, 40)}" now has value "${element.value}"`);
    if (old.expanded !== element.expanded && element.expanded !== undefined) changes.push(`[${element.n}] "${name(element).slice(0, 40)}" is now ${element.expanded ? 'expanded' : 'collapsed'}`);
    if (old.checked !== element.checked && element.checked !== undefined) changes.push(`[${element.n}] "${name(element).slice(0, 40)}" is now ${element.checked ? 'checked' : 'unchecked'}`);
  }
  if (changes.length === 0) return after.text === before.text ? 'nothing visible changed' : 'the text on the page changed';
  return changes.slice(0, 6).join('; ');
}

/** The browser's date and time, for values relative to today. */
export function describeToday(today: PageToday | undefined): string {
  if (!today) return '';
  return `Today in the browser: ${today.weekday} ${today.date} ${today.time} (time zone ${today.timeZone}, locale ${today.locale}, written ${today.localDate}).`;
}
