/**
 * Element picker, injected into a tab on demand. While active it highlights the element under
 * the mouse; a click captures it (the page never receives that click), Esc cancels. All UI lives
 * in a closed shadow root so page styles cannot affect it.
 */
import type { BackgroundToPicker, CapturedElement, PickerStartReply, PickerToBackground } from '../shared/protocol';
import { EDITOR_MARKER } from '../shared/protocol';
import { buildProperties } from './properties';
import { buildCandidates, buildSelectors, normalizeTarget, visibleText } from './selectors';

const STYLE = `
  :host { all: initial; }
  .box { position: fixed; pointer-events: none; border: 2px solid #4f46e5; background: rgba(79, 70, 229, 0.12);
         border-radius: 3px; transition: all 60ms ease-out; z-index: 2147483647; display: none; }
  .label { position: fixed; pointer-events: none; z-index: 2147483647; display: none; max-width: 480px;
           font: 12px/1.4 Consolas, 'Cascadia Code', monospace; color: #fff; background: #111827;
           padding: 3px 8px; border-radius: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
           box-shadow: 0 4px 12px rgba(0,0,0,.2); }
  .banner { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 2147483647;
            pointer-events: none; font: 600 13px/1.4 'Segoe UI', system-ui, sans-serif; color: #fff;
            background: #4f46e5; padding: 8px 16px; border-radius: 999px; box-shadow: 0 8px 24px rgba(79,70,229,.35); }
  .banner span { font-weight: 400; opacity: .85; margin-left: 8px; }
`;

function describe(element: Element): string {
  const id = element.id ? `#${element.id}` : '';
  const classes = [...element.classList].slice(0, 2).map((name) => `.${name}`).join('');
  return `${element.localName}${id}${classes}`;
}

class Picker {
  private readonly host = document.createElement('task1-picker');
  private readonly box: HTMLDivElement;
  private readonly label: HTMLDivElement;
  private current: Element | null = null;

  constructor() {
    const root = this.host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>${STYLE}</style><div class="banner">Task1: click an element to capture it<span>Esc to cancel</span></div><div class="box"></div><div class="label"></div>`;
    this.box = root.querySelector('.box')!;
    this.label = root.querySelector('.label')!;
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
    this.host.remove();
    this.current = null;
  }

  private readonly onMove = (event: MouseEvent) => {
    const target = document.elementFromPoint(event.clientX, event.clientY);
    if (!target || target === this.host) return;
    this.highlight(normalizeTarget(target));
  };

  private readonly onScroll = () => {
    if (this.current) this.highlight(this.current);
  };

  private readonly onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.stop();
    send({ type: 'picker:cancel' });
  };

  private readonly onPointer = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== 'click' || !this.current) return;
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
 * The Task1 agent drives the picker itself in browsers a task opened (they have a fresh profile
 * without the extension): it defines this host before injecting the script, receives the
 * picker's messages through `send`, and gets `stop` back.
 */
interface AgentPickerHost {
  send: (message: PickerToBackground) => void;
  stop?: () => void;
}
const agentHost = (globalThis as { __task1PickerHost?: AgentPickerHost }).__task1PickerHost;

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
const isEditor = () => document.querySelector(EDITOR_MARKER) !== null;

if (agentHost) {
  // Driven by the agent: start right away (never in the Task1 editor itself).
  agentHost.stop = () => picker.stop();
  if (!isEditor()) picker.start();
  document.addEventListener(RETIRE_EVENT, () => picker.stop(), { once: true });
} else {
  const onMessage = (message: BackgroundToPicker, _sender: chrome.runtime.MessageSender, reply: (response: PickerStartReply) => void) => {
    if (message.type === 'picker:start') {
      const editor = isEditor();
      if (!editor) picker.start();
      reply({ started: !editor, isEditor: editor });
    } else if (message.type === 'picker:stop') {
      picker.stop();
    }
    return false;
  };
  chrome.runtime.onMessage.addListener(onMessage);
  document.addEventListener(
    RETIRE_EVENT,
    () => {
      picker.stop();
      try {
        chrome.runtime.onMessage.removeListener(onMessage);
      } catch {
        // Orphaned copy: the extension context is gone, nothing to remove.
      }
    },
    { once: true },
  );
}
