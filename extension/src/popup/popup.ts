import type { ExtensionStatus, PopupToBackground } from '../shared/protocol';

const dot = document.getElementById('dot')!;
const statusText = document.getElementById('status')!;
const hint = document.getElementById('hint')!;
const reconnect = document.getElementById('reconnect') as HTMLButtonElement;

function show(status: ExtensionStatus): void {
  if (status.capturing) {
    dot.className = 'dot busy';
    statusText.textContent = 'Capturing';
    hint.textContent = 'Click an element on the page. Press Esc to cancel.';
  } else if (status.agentConnected) {
    dot.className = 'dot ok';
    statusText.textContent = 'Connected to the Botream Agent';
    hint.textContent = 'Use the capture button next to a selector in the Botream editor, then click the element on your page.';
  } else {
    dot.className = 'dot bad';
    statusText.textContent = 'Botream Agent not running';
    hint.textContent = 'Start the Botream Agent on this computer (tray icon). The extension connects to it automatically.';
  }
  reconnect.hidden = status.agentConnected;
}

async function refresh(): Promise<void> {
  const status = (await chrome.runtime.sendMessage({ type: 'status' } satisfies PopupToBackground)) as ExtensionStatus;
  show(status);
}

reconnect.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'reconnect' } satisfies PopupToBackground);
  statusText.textContent = 'Connecting…';
  setTimeout(() => void refresh(), 800);
});

void refresh();
