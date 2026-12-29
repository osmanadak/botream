/**
 * Element picker, injected into a tab on demand. While active it highlights the element under
 * the mouse; a click captures it (the page never receives that click), Esc asks whether to cancel. All UI lives
 * in a closed shadow root so page styles cannot affect it.
 */
import type { BackgroundToPicker, CapturedElement, PickerStartReply, PickerToBackground, RecordedStep, RecorderFlushReply } from '../shared/protocol';
import { EDITOR_MARKER } from '../shared/protocol';
import { t } from '../shared/i18n';
import { editsField, keyText } from './keys';
import { webPropertiesToXPath } from '../../../packages/shared/src/dsl/element-properties';
import { buildProperties } from './properties';
import { buildCandidates, buildSelectors, normalizeTarget, visibleText } from './selectors';

const STYLE = `
  :host { all: initial; }
  .box { position: fixed; pointer-events: none; border: 2px solid #42525f; background: rgba(66, 82, 95, 0.12);
         border-radius: 3px; transition: all 60ms ease-out; z-index: 2147483647; display: none; }
  .label { position: fixed; pointer-events: none; z-index: 2147483647; display: none; max-width: 480px;
           font: 12px/1.4 Consolas, 'Cascadia Code', monospace; color: #fff; background: #111827;
           padding: 3px 8px; border-radius: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
           box-shadow: 0 4px 12px rgba(0,0,0,.2); }
  .banner { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 2147483647;
            pointer-events: none; font: 600 13px/1.4 'Segoe UI', system-ui, sans-serif; color: #fff;
            background: #42525f; padding: 8px 16px; border-radius: 999px; box-shadow: 0 8px 24px rgba(66,82,95,.35); }
  .banner span { font-weight: 400; opacity: .85; margin-left: 8px; }
  .confirm { position: fixed; inset: 0; z-index: 2147483647; display: none; align-items: center; justify-content: center;
             background: rgba(17, 24, 39, .35); font: 14px/1.5 'Segoe UI', system-ui, sans-serif; }
  .confirm.open { display: flex; }
  .dialog { width: min(400px, calc(100vw - 32px)); background: #fff; color: #374151; border-radius: 12px; padding: 20px 22px 16px;
            box-shadow: 0 16px 48px rgba(17,24,39,.3); }
  .dialog h2 { all: unset; display: block; font-weight: 600; font-size: 16px; color: #111827; margin-bottom: 6px; }
  .buttons { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
  .buttons button { all: unset; cursor: pointer; font: 600 13px/1 'Segoe UI', system-ui, sans-serif; padding: 9px 14px; border-radius: 8px;
                    border: 1px solid #d1d5db; color: #374151; background: #fff; }
  .buttons button.primary { border-color: #dc2626; background: #dc2626; color: #fff; }
  .buttons button:focus-visible { outline: 2px solid #42525f; outline-offset: 2px; }
`;

function describe(element: Element): string {
  const id = element.id ? `#${element.id}` : '';
  const classes = [...element.classList].slice(0, 2).map((name) => `.${name}`).join('');
  return `${element.localName}${id}${classes}`;
}

class Picker {
  private readonly host = document.createElement('botream-picker');
  private readonly box: HTMLDivElement;
  private readonly label: HTMLDivElement;
  /** "Cancel the capture?", asked after Esc. */
  private readonly confirm: HTMLDivElement;
  private readonly cancelButton: HTMLButtonElement;
  private current: Element | null = null;

  constructor() {
    const root = this.host.attachShadow({ mode: 'closed' });
    root.innerHTML =
      `<style>${STYLE}</style><div class="banner"></div><div class="box"></div><div class="label"></div>` +
      `<div class="confirm"><div class="dialog" role="alertdialog" aria-modal="true"><h2></h2><div class="text"></div>` +
      `<div class="buttons"><button type="button" class="keep"></button><button type="button" class="primary"></button></div></div></div>`;
    // Set as text, not markup.
    const banner = root.querySelector('.banner')!;
    banner.textContent = t('Botream: click an element to capture it');
    banner.appendChild(document.createElement('span')).textContent = t('Esc to cancel');
    this.box = root.querySelector('.box')!;
    this.label = root.querySelector('.label')!;
    this.confirm = root.querySelector('.confirm')!;
    root.querySelector('h2')!.textContent = t('Cancel the capture?');
    root.querySelector('.text')!.textContent = t('Nothing has been captured yet. Are you sure you want to cancel the capture?');
    const keep = root.querySelector<HTMLButtonElement>('button.keep')!;
    keep.textContent = t('Keep capturing');
    keep.addEventListener('click', () => this.hideConfirm());
    this.cancelButton = root.querySelector<HTMLButtonElement>('button.primary')!;
    this.cancelButton.textContent = t('Cancel capture');
    this.cancelButton.addEventListener('click', () => this.cancel());
  }

  private get confirming(): boolean {
    return this.confirm.classList.contains('open');
  }

  private showConfirm(): void {
    this.confirm.classList.add('open');
    this.cancelButton.focus();
  }

  private hideConfirm(): void {
    this.confirm.classList.remove('open');
  }

  private cancel(): void {
    this.stop();
    send({ type: 'picker:cancel' });
  }

  start(): void {
    if (this.host.isConnected) return;
    document.documentElement.appendChild(this.host);
    window.addEventListener('mousemove', this.onMove, true);
    window.addEventListener('keydown', this.onKey, true);
    window.addEventListener('scroll', this.onScroll, true);
    // Swallow the whole click so pages do not navigate, submit or open menus.
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu'] as const) {
      window.addEventListener(type, this.onPointer, true);
    }
  }

  stop(): void {
    window.removeEventListener('mousemove', this.onMove, true);
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('scroll', this.onScroll, true);
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu'] as const) {
      window.removeEventListener(type, this.onPointer, true);
    }
    this.hideConfirm();
    this.host.remove();
    this.current = null;
  }

  private readonly onMove = (event: MouseEvent) => {
    if (this.confirming) return;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    if (!target || target === this.host) return;
    this.highlight(normalizeTarget(target));
  };

  private readonly onScroll = () => {
    if (this.current) this.highlight(this.current);
  };

  /** Esc asks "Cancel the capture?": Enter cancels, Esc again keeps capturing. */
  private readonly onKey = (event: KeyboardEvent) => {
    const confirming = this.confirming;
    if (event.key !== 'Escape' && !(confirming && event.key === 'Enter')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!confirming) this.showConfirm();
    else if (event.key === 'Enter') this.cancel();
    else this.hideConfirm();
  };

  private readonly onPointer = (event: Event) => {
    // The dialog's buttons (in the shadow root, so the event's target is the host) get their clicks.
    if (this.confirming && event.target === this.host) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== 'click' || !this.current || this.confirming) return;
    const element = this.current;
    this.stop();
    const rect = element.getBoundingClientRect();
    send({
      type: 'picker:result',
      element: capture(element),
      geometry: {
        rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
        viewport: { width: window.innerWidth, height: window.innerHeight },
      },
    });
  };

  private highlight(element: Element): void {
    this.current = element;
    const rect = element.getBoundingClientRect();
    Object.assign(this.box.style, {
      display: 'block',
      left: `${rect.left - 2}px`,
      top: `${rect.top - 2}px`,
      width: `${rect.width + 4}px`,
      height: `${rect.height + 4}px`,
    });
    this.label.textContent = describe(element);
    const labelTop = rect.top > 30 ? rect.top - 28 : rect.bottom + 6;
    Object.assign(this.label.style, { display: 'block', left: `${Math.max(4, rect.left)}px`, top: `${labelTop}px` });
  }
}

const RECORDER_STYLE = `
  :host { all: initial; }
  .hover { position: fixed; pointer-events: none; z-index: 2147483646; display: none; border: 2px dashed #dc2626;
           border-radius: 3px; background: rgba(220, 38, 38, 0.06); }
  .hover-label { position: fixed; pointer-events: none; z-index: 2147483647; display: none; max-width: 420px;
                 font: 12px/1.4 Consolas, 'Cascadia Code', monospace; color: #fff; background: rgba(17, 24, 39, .88);
                 padding: 2px 7px; border-radius: 5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .flash { position: fixed; pointer-events: none; z-index: 2147483647; display: none; border: 3px solid #16a34a;
           border-radius: 4px; background: rgba(22, 163, 74, 0.18); box-shadow: 0 0 0 4px rgba(22, 163, 74, 0.25);
           transition: opacity 400ms ease-out; }
  .flash-label { position: fixed; pointer-events: none; z-index: 2147483647; display: none; max-width: 420px;
                 font: 600 12px/1.4 'Segoe UI', system-ui, sans-serif; color: #fff; background: #16a34a;
                 padding: 3px 9px; border-radius: 5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
                 transition: opacity 400ms ease-out; }
  .bar { position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); z-index: 2147483647; display: flex; align-items: center; gap: 10px;
         max-width: min(720px, calc(100vw - 32px)); font: 600 13px/1.4 'Segoe UI', system-ui, sans-serif; color: #fff;
         background: #b91c1c; padding: 7px 8px 7px 16px; border-radius: 999px; box-shadow: 0 8px 24px rgba(185,28,28,.35); }
  .dot { flex: none; width: 10px; height: 10px; border-radius: 50%; background: #fff; animation: blink 1.2s infinite; }
  @keyframes blink { 50% { opacity: .25; } }
  .count { flex: none; font-weight: 400; opacity: .9; }
  .last { font-weight: 400; opacity: .95; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  button { all: initial; flex: none; cursor: pointer; font: 600 12px/1 'Segoe UI', system-ui, sans-serif; color: #b91c1c; background: #fff;
           padding: 6px 12px; border-radius: 999px; }
  button:hover { background: #fee2e2; }
`;

/** The clickable thing the user meant: the button/link around an icon or text, else the element itself. */
function clickable(element: Element): Element {
  return element.closest('button, a, [role="button"], [role="menuitem"], [role="tab"], [role="option"], [role="link"], summary, [onclick]') ?? element;
}

function isTextField(element: Element): element is HTMLInputElement | HTMLTextAreaElement {
  if (element instanceof HTMLTextAreaElement) return true;
  if (!(element instanceof HTMLInputElement)) return false;
  return !['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'range', 'color', 'hidden'].includes(element.type);
}

function isEditable(element: Element): boolean {
  return isTextField(element) || (element as HTMLElement).isContentEditable;
}

function isToggle(element: Element): element is HTMLInputElement {
  return element instanceof HTMLInputElement && (element.type === 'checkbox' || element.type === 'radio');
}

/** How a recorded element is named on the bar and in the flash: its text, label or tag. */
function nameOf(element: Element): string {
  const label =
    visibleText(element) ??
    element.getAttribute('aria-label') ??
    element.getAttribute('placeholder') ??
    element.getAttribute('title') ??
    element.getAttribute('name') ??
    (element.id || null);
  return label ? `“${label.trim().slice(0, 40)}”` : element.localName;
}

/** The recorder's frames come back after this long even when the step's picture is not answered (ms). */
const PICTURE_WAIT_MS = 1500;

/** How long two clicks on the same element may be apart to count as a double click (ms). */
const DOUBLE_CLICK_MS = 500;

/**
 * Records what the user does in the page without getting in the way: clicks (double and right
 * clicks too), text, choices, Enter, other keys and shortcuts. A dashed frame shows the element
 * under the mouse; each recorded step flashes its element green and is named on the bar. Every
 * step goes to the service worker, which turns the recording into commands when Stop is clicked
 * here, in the editor, on the desktop, or the time is up.
 */
class Recorder {
  private readonly host = document.createElement('botream-recorder');
  private readonly hover: HTMLDivElement;
  private readonly hoverLabel: HTMLDivElement;
  private readonly flash: HTMLDivElement;
  private readonly flashLabel: HTMLDivElement;
  private readonly count: HTMLSpanElement;
  private readonly last: HTMLSpanElement;
  private steps = 0;
  /** Step pictures being taken: the recorder stays hidden until none is left. */
  private picturesPending = 0;
  private hovered: Element | null = null;
  private hoverFrame = 0;
  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  /** Text already recorded per field, so a later change event with the same value is not a second step. */
  private readonly recorded = new WeakMap<Element, string>();
  /** A text field typed in whose text is not recorded yet (it has not lost the focus). */
  private dirtyField: HTMLInputElement | HTMLTextAreaElement | null = null;
  /** Keys pressed outside form fields, collected until the focus moves or something else happens. */
  private pendingKeys: { element: Element; keys: string } | null = null;
  /** The last click, to turn a second click on the same element into a double click. */
  private lastClick: { element: Element; at: number } | null = null;
  /** The wheel turning now: the list or panel it scrolls (null: the page), the notches so far and when it started. */
  private pendingScroll: { element: Element | null; notches: number; at: number; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor() {
    const root = this.host.attachShadow({ mode: 'closed' });
    root.innerHTML =
      `<style>${RECORDER_STYLE}</style><div class="hover"></div><div class="hover-label"></div><div class="flash"></div><div class="flash-label"></div>` +
      `<div class="bar"><span class="dot"></span><span class="title"></span><span class="count"></span><span class="last"></span><button type="button"></button></div>`;
    root.querySelector('.title')!.textContent = t('Recording');
    root.querySelector('button')!.textContent = t('Stop');
    this.hover = root.querySelector('.hover')!;
    this.hoverLabel = root.querySelector('.hover-label')!;
    this.flash = root.querySelector('.flash')!;
    this.flashLabel = root.querySelector('.flash-label')!;
    this.count = root.querySelector('.count')!;
    this.last = root.querySelector('.last')!;
    root.querySelector('button')!.addEventListener('click', (event) => {
      event.stopPropagation();
      // Text still in a field is part of the recording: send it before asking to stop.
      for (const step of this.takePending()) send({ type: 'recorder:step', step });
      this.stop();
      send({ type: 'recorder:finish' });
    });
  }

  start(count: number): void {
    if (this.host.isConnected) return;
    this.steps = count;
    this.render();
    document.documentElement.appendChild(this.host);
    window.addEventListener('mousemove', this.onMove, true);
    window.addEventListener('scroll', this.onScroll, true);
    window.addEventListener('click', this.onClick, true);
    window.addEventListener('contextmenu', this.onContextMenu, true);
    window.addEventListener('input', this.onInput, true);
    window.addEventListener('change', this.onChange, true);
    window.addEventListener('keydown', this.onKey, true);
    window.addEventListener('pagehide', this.onLeave, true);
    // Passive: the recorder never slows down scrolling.
    window.addEventListener('wheel', this.onWheel, { capture: true, passive: true });
    send({ type: 'recorder:loaded', url: location.href.slice(0, 2000) });
  }

  stop(): void {
    window.removeEventListener('mousemove', this.onMove, true);
    window.removeEventListener('scroll', this.onScroll, true);
    window.removeEventListener('click', this.onClick, true);
    window.removeEventListener('contextmenu', this.onContextMenu, true);
    window.removeEventListener('input', this.onInput, true);
    window.removeEventListener('change', this.onChange, true);
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('pagehide', this.onLeave, true);
    window.removeEventListener('wheel', this.onWheel, { capture: true });
    clearTimeout(this.pendingScroll?.timer);
    this.pendingScroll = null;
    cancelAnimationFrame(this.hoverFrame);
    clearTimeout(this.flashTimer);
    this.host.remove();
    this.host.style.visibility = '';
    this.picturesPending = 0;
    this.hovered = null;
    this.dirtyField = null;
    this.pendingKeys = null;
    this.lastClick = null;
  }

  /** The step count of the whole recording changed (a step in another tab). */
  setCount(count: number): void {
    this.steps = count;
    this.render();
  }

  /** The recording ends: what is typed but not recorded yet. */
  takePending(): RecordedStep[] {
    const steps: RecordedStep[] = [];
    const scroll = this.scrollStep();
    if (scroll) steps.push(scroll);
    const field = this.dirtyField;
    if (field) {
      const step = this.textStep(field);
      if (step) steps.push(step);
    }
    const keys = this.keysStep();
    if (keys) steps.push(keys);
    return steps;
  }

  private render(): void {
    this.count.textContent = this.steps === 0 ? '' : this.steps === 1 ? t('· 1 step') : t('· {count} steps', { count: this.steps });
  }

  private record(step: RecordedStep, element: Element | null, what: string): void {
    this.steps++;
    this.render();
    this.last.textContent = `· ${what}`;
    const message = { type: 'recorder:step', step: { ...step, at: Date.now() } } as const;
    const rect = element?.getBoundingClientRect();
    if (!element || !rect || (rect.width === 0 && rect.height === 0)) {
      send(message);
      return;
    }
    // The service worker takes the page's picture for the step: the recorder's frames and bar
    // stay hidden until it is taken, then the step flashes.
    this.picturesPending++;
    this.host.style.visibility = 'hidden';
    let shown = false;
    const show = () => {
      if (shown) return;
      shown = true;
      clearTimeout(fallback);
      this.picturesPending = Math.max(0, this.picturesPending - 1);
      if (this.picturesPending === 0) this.host.style.visibility = '';
      if (element.isConnected) this.showFlash(element, what);
    };
    const fallback = setTimeout(show, PICTURE_WAIT_MS);
    const geometry = { rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height }, viewport: { width: window.innerWidth, height: window.innerHeight } };
    void chrome.runtime.sendMessage({ ...message, geometry } satisfies PickerToBackground).catch(() => undefined).finally(show);
  }

  /** Records what is pending before a new step, so the steps stay in the order they happened. */
  private flushPending(): void {
    this.flushScroll();
    const field = this.dirtyField;
    if (field) this.recordText(field);
    const keys = this.keysStep();
    if (keys) this.record(keys, null, t('Pressed {keys}', { keys: keys.keys }));
  }

  // ─── What the mouse is over ─────────────────────────────────────────

  private readonly onMove = (event: MouseEvent) => {
    const target = document.elementFromPoint(event.clientX, event.clientY);
    if (!target || target === this.host) return;
    const element = normalizeTarget(target);
    const shown = isEditable(element) || element instanceof HTMLSelectElement || isToggle(element) ? element : clickable(element);
    if (shown === this.hovered) return;
    this.hovered = shown;
    cancelAnimationFrame(this.hoverFrame);
    this.hoverFrame = requestAnimationFrame(() => this.showHover());
  };

  private readonly onScroll = () => {
    if (this.hovered) this.showHover();
  };

  private showHover(): void {
    const element = this.hovered;
    if (!element || !element.isConnected) {
      this.hover.style.display = this.hoverLabel.style.display = 'none';
      return;
    }
    const rect = element.getBoundingClientRect();
    place(this.hover, rect, 2);
    this.hoverLabel.textContent = `${element.localName} ${nameOf(element)}`;
    placeLabel(this.hoverLabel, rect);
  }

  private showFlash(element: Element, what: string): void {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    clearTimeout(this.flashTimer);
    place(this.flash, rect, 3);
    this.flashLabel.textContent = `✓ ${what}`;
    placeLabel(this.flashLabel, rect);
    this.flash.style.opacity = this.flashLabel.style.opacity = '1';
    this.flashTimer = setTimeout(() => {
      this.flash.style.opacity = this.flashLabel.style.opacity = '0';
      this.flashTimer = setTimeout(() => (this.flash.style.display = this.flashLabel.style.display = 'none'), 400);
    }, 900);
  }

  // ─── Clicks ──────────────────────────────────────────────────────────

  private targetOf(event: Event): Element | null {
    const raw = event.composedPath().find((node): node is Element => node instanceof Element && node !== this.host);
    if (!raw || this.host.contains(raw) || !event.isTrusted) return null;
    return normalizeTarget(raw);
  }

  private readonly onClick = (event: MouseEvent) => {
    const element = this.targetOf(event);
    if (!element) return;
    const target = clickable(element);
    // Fields are recorded when their value changes; a label click just focuses or toggles its field.
    if (isEditable(target) || target instanceof HTMLSelectElement || isToggle(target)) return;
    if (target instanceof HTMLLabelElement && target.control) return;
    if (target.closest('select')) return; // options of a select: recorded as the select's change
    this.flushPending();
    const now = Date.now();
    if (this.lastClick?.element === target && now - this.lastClick.at < DOUBLE_CLICK_MS && event.detail >= 2) {
      // The service worker replaces the click just recorded with the double click.
      this.lastClick = null;
      this.record({ action: 'doubleclick', element: capture(target) }, target, t('Double-clicked {name}', { name: nameOf(target) }));
      return;
    }
    this.lastClick = { element: target, at: now };
    this.record({ action: 'click', element: capture(target) }, target, t('Clicked {name}', { name: nameOf(target) }));
  };

  private readonly onContextMenu = (event: MouseEvent) => {
    const element = this.targetOf(event);
    if (!element) return;
    const target = clickable(element);
    this.flushPending();
    this.record({ action: 'rightclick', element: capture(target) }, target, t('Right-clicked {name}', { name: nameOf(target) }));
  };

  // ─── Fields ──────────────────────────────────────────────────────────

  private readonly onInput = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element) || !event.isTrusted || !isTextField(target)) return;
    if (this.dirtyField && this.dirtyField !== target) this.recordText(this.dirtyField);
    this.dirtyField = target;
  };

  private readonly onChange = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element) || !event.isTrusted) return;
    if (target instanceof HTMLSelectElement) {
      this.flushPending();
      const option = target.selectedOptions[0];
      const text = (option?.text ?? target.value).trim().slice(0, 4000);
      this.record({ action: 'select', element: capture(target), value: text }, target, t('Chose “{text}”', { text: text.slice(0, 40) }));
    } else if (isToggle(target)) {
      this.flushPending();
      this.record({ action: target.checked ? 'check' : 'uncheck', element: capture(target) }, target, t(target.checked ? 'Checked {name}' : 'Unchecked {name}', { name: nameOf(target) }));
    } else if (isTextField(target)) {
      this.recordText(target);
    }
  };

  private textStep(field: HTMLInputElement | HTMLTextAreaElement): RecordedStep | null {
    if (this.dirtyField === field) this.dirtyField = null;
    if (this.recorded.get(field) === field.value) return null;
    this.recorded.set(field, field.value);
    const secret = field instanceof HTMLInputElement && field.type === 'password';
    return { action: 'settext', element: capture(field), value: secret ? '' : field.value.slice(0, 4000), ...(secret ? { secret: true } : {}), at: Date.now() };
  }

  private recordText(field: HTMLInputElement | HTMLTextAreaElement): void {
    const keys = this.keysStep();
    if (keys) this.record(keys, null, t('Pressed {keys}', { keys: keys.keys }));
    const step = this.textStep(field);
    if (!step) return;
    const secret = step.secret === true;
    this.record(step, field, secret
        ? t('Password typed into {name} (not recorded)', { name: nameOf(field) })
        : t('Typed “{text}” into {name}', { text: (step.value ?? '').slice(0, 30), name: nameOf(field) }));
  }

  // ─── Keys ────────────────────────────────────────────────────────────

  private keysStep(): RecordedStep | null {
    const pending = this.pendingKeys;
    this.pendingKeys = null;
    if (!pending || !pending.element.isConnected || pending.keys.length === 0) return null;
    return { action: 'keys', element: capture(pending.element), keys: pending.keys.slice(0, 4000), at: Date.now() };
  }

  private readonly onKey = (event: KeyboardEvent) => {
    if (!event.isTrusted || event.repeat) return;
    const element = this.targetOf(event);
    if (!element) return;
    const press = {
      key: event.key,
      code: event.code,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      metaKey: event.metaKey,
      altGraph: event.getModifierState?.('AltGraph') ?? false,
    };
    const text = keyText(press);
    if (text === null) return;

    if (isTextField(element)) {
      if (element instanceof HTMLInputElement && element.type === 'password') {
        if (press.key !== 'Enter' && editsField(press)) return;
      } else if (editsField(press) || (press.key === 'Enter' && element instanceof HTMLTextAreaElement && !press.ctrlKey)) {
        return; // the text is recorded when the field changes
      }
      // Enter submits the form: the text typed so far first, then the submit.
      this.recordText(element);
      if (press.key === 'Enter' && !press.ctrlKey && !press.altKey && !press.shiftKey && element instanceof HTMLInputElement) {
        this.record({ action: 'submit', element: capture(element) }, element, t('Pressed Enter in {name}', { name: nameOf(element) }));
        return;
      }
      this.record({ action: 'keys', element: capture(element), keys: text }, element, t('Pressed {keys}', { keys: text }));
      return;
    }

    // Outside form fields (pages, lists, menus, rich text editors): keys are collected per element.
    const target = (element as HTMLElement).isContentEditable ? (element.closest('[contenteditable]:not([contenteditable="false"])') ?? element) : element;
    const dirty = this.dirtyField;
    if (dirty) this.recordText(dirty);
    if (this.pendingKeys && this.pendingKeys.element !== target) {
      const keys = this.keysStep();
      if (keys) this.record(keys, null, t('Pressed {keys}', { keys: keys.keys }));
    }
    this.pendingKeys = { element: target, keys: (this.pendingKeys?.keys ?? '') + text };
    // Named keys and shortcuts end the run: they usually do something (move, open, close).
    if (text.startsWith('[') && !text.startsWith('[[')) {
      const keys = this.keysStep();
      if (keys) this.record(keys, target, t('Pressed {keys}', { keys: keys.keys }));
    }
  };

  // ─── Mouse wheel ─────────────────────────────────────────────────────

  private readonly onWheel = (event: WheelEvent) => {
    // Ctrl+wheel zooms the page: not part of the task.
    if (!event.isTrusted || event.deltaY === 0 || event.ctrlKey) return;
    const element = this.targetOf(event);
    if (!element) return;
    const container = scrollContainer(element);
    // Pixels (most mice), lines or pages, as the browser reports them; one notch is about 100 px.
    const pixels = event.deltaMode === 1 ? event.deltaY * 40 : event.deltaMode === 2 ? event.deltaY * window.innerHeight : event.deltaY;
    if (this.pendingScroll && this.pendingScroll.element !== container) this.flushScroll();
    if (!this.pendingScroll) this.flushPending();
    const pending = this.pendingScroll;
    if (pending) clearTimeout(pending.timer);
    this.pendingScroll = {
      element: container,
      notches: (pending?.notches ?? 0) - pixels / 100,
      at: pending?.at ?? Date.now(),
      // A pause in the wheel ends the step.
      timer: setTimeout(() => this.flushScroll(), SCROLL_PAUSE_MS),
    };
  };

  private scrollStep(): RecordedStep | null {
    const pending = this.pendingScroll;
    this.pendingScroll = null;
    if (!pending) return null;
    clearTimeout(pending.timer);
    const amount = Math.round(pending.notches * 100) / 100;
    if (amount === 0 || (pending.element && !pending.element.isConnected)) return null;
    return { action: 'scroll', amount, ...(pending.element ? { element: capture(pending.element) } : {}), at: pending.at };
  }

  private flushScroll(): void {
    const target = this.pendingScroll?.element ?? null;
    const step = this.scrollStep();
    if (!step) return;
    const amount = step.amount ?? 0;
    this.steps++;
    this.render();
    const values = { amount: Math.abs(amount), name: target ? nameOf(target) : '' };
    const what = target
      ? t(amount > 0 ? 'Scrolled up {amount} in {name}' : 'Scrolled down {amount} in {name}', values)
      : t(amount > 0 ? 'Scrolled up {amount}' : 'Scrolled down {amount}', values);
    this.last.textContent = `· ${what}`;
    if (target) this.showFlash(target, what);
    send({ type: 'recorder:step', step });
  }

  /** The page goes away (a link, a form, the address bar): what was typed in it is sent first. */
  private readonly onLeave = () => {
    for (const step of this.takePending()) send({ type: 'recorder:step', step });
  };
}

/** A pause in the wheel this long (ms) ends a scroll step. */
const SCROLL_PAUSE_MS = 1000;

/**
 * What the wheel scrolls: the nearest list, panel or box around the element that scrolls by
 * itself, or null for the page.
 */
function scrollContainer(element: Element): Element | null {
  const page = new Set([document.documentElement, document.body, document.scrollingElement]);
  for (let current: Element | null = element; current && !page.has(current); current = current.parentElement) {
    const overflow = getComputedStyle(current).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay') && current.scrollHeight > current.clientHeight + 1) return current;
  }
  return null;
}

/** Puts a frame around an element rectangle (viewport coordinates). */
function place(box: HTMLDivElement, rect: DOMRect, pad: number): void {
  Object.assign(box.style, {
    display: 'block',
    left: `${rect.left - pad}px`,
    top: `${rect.top - pad}px`,
    width: `${rect.width + pad * 2}px`,
    height: `${rect.height + pad * 2}px`,
  });
}

/** Above the element, or below it when there is no room. */
function placeLabel(label: HTMLDivElement, rect: DOMRect): void {
  label.style.display = 'block';
  const top = rect.top > 30 ? rect.top - 26 : rect.bottom + 6;
  Object.assign(label.style, { left: `${Math.max(4, rect.left)}px`, top: `${top}px` });
}

function capture(element: Element): CapturedElement {
  const selectors = buildSelectors(element);
  const value = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.value : '';
  return {
    ...selectors,
    candidates: buildCandidates(element, selectors.selector),
    properties: buildProperties(element),
    tagName: element.localName,
    text: (visibleText(element) ?? value ?? '').slice(0, 200),
    url: location.href.slice(0, 2000),
    pageTitle: document.title.slice(0, 500),
  };
}

/**
 * The Botream agent drives the picker itself in browsers a task opened (they have a fresh profile
 * without the extension): it defines this host before injecting the script, receives the
 * picker's messages through `send`, and gets `stop` back.
 */
interface AgentPickerHost {
  send: (message: PickerToBackground) => void;
  stop?: () => void;
  /**
   * `explore`: the agent's AI exploration drives the page itself and only asks for elements as
   * the recorder captures them (`__botreamCapture`); no picker is shown.
   */
  mode?: 'pick' | 'explore';
}
const agentHost = (globalThis as { __botreamPickerHost?: AgentPickerHost }).__botreamPickerHost;

function send(message: PickerToBackground): void {
  if (agentHost) agentHost.send(message);
  else void chrome.runtime.sendMessage(message).catch(() => undefined);
}

/**
 * Injected again on every capture. Each injection retires the previous one first, through a DOM
 * event that every copy listens to: after the extension is reloaded or updated, the copy in an
 * already open tab is orphaned (it can no longer receive messages) and would otherwise keep the
 * new one from installing, so the picker would never start in that tab.
 */
const RETIRE_EVENT = 'task1-picker:retire';
document.dispatchEvent(new CustomEvent(RETIRE_EVENT));

const picker = new Picker();
const recorder = new Recorder();
const isEditor = () => document.querySelector(EDITOR_MARKER) !== null;

if (agentHost?.mode === 'explore') {
  // The element as a recorded step has it, plus the --dompath its properties give (recordingToCommands does the same).
  (globalThis as { __botreamCapture?: (element: Element) => CapturedElement & { dompath: string } }).__botreamCapture = (element) => {
    const captured = capture(element);
    return { ...captured, dompath: webPropertiesToXPath(captured.properties ?? []) ?? captured.selector };
  };
} else if (agentHost) {
  // Driven by the agent: start right away (never in the Botream editor itself).
  agentHost.stop = () => picker.stop();
  if (!isEditor()) picker.start();
  document.addEventListener(RETIRE_EVENT, () => picker.stop(), { once: true });
} else {
  const onMessage = (message: BackgroundToPicker, _sender: chrome.runtime.MessageSender, reply: (response: PickerStartReply | RecorderFlushReply) => void) => {
    if (message.type === 'recorder:flush') {
      reply({ steps: recorder.takePending() });
    } else if (message.type === 'recorder:count') {
      recorder.setCount(message.count);
    } else if (message.type === 'picker:start' || message.type === 'recorder:start') {
      const editor = isEditor();
      if (!editor) {
        if (message.type === 'recorder:start') recorder.start(message.count);
        else picker.start();
      }
      reply({ started: !editor, isEditor: editor });
    } else if (message.type === 'picker:stop') {
      picker.stop();
    } else if (message.type === 'recorder:stop') {
      recorder.stop();
    }
    return false;
  };
  chrome.runtime.onMessage.addListener(onMessage);
  document.addEventListener(
    RETIRE_EVENT,
    () => {
      picker.stop();
      recorder.stop();
      try {
        chrome.runtime.onMessage.removeListener(onMessage);
      } catch {
        // Orphaned copy: the extension context is gone, nothing to remove.
      }
    },
    { once: true },
  );
}
