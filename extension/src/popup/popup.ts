import { getLanguage, t } from '../shared/i18n';
import type { ExtensionStatus, PopupToBackground } from '../shared/protocol';

const dot = document.getElementById('dot')!;
const statusText = document.getElementById('status')!;
const hint = document.getElementById('hint')!;
const reconnect = document.getElementById('reconnect') as HTMLButtonElement;

// The static texts of popup.html, in the browser's language.
document.documentElement.lang = getLanguage();
statusText.textContent = t('Checking…');
reconnect.textContent = t('Try again');

function show(status: ExtensionStatus): void {
  if (status.capturing) {
    dot.className = 'dot busy';
    statusText.textContent = t('Capturing');
    hint.textContent = t('Click an element on the page. Press Esc to cancel.');
  } else if (status.agentConnected) {
    dot.className = 'dot ok';
    statusText.textContent = t('Connected to the Botream Agent');
    hint.textContent = t('Use the capture button next to a selector in the Botream editor, then click the element on your page.');
  } else {
    dot.className = 'dot bad';
    statusText.textContent = t('Botream Agent not running');
    hint.textContent = t('Start the Botream Agent on this computer (tray icon). The extension connects to it automatically.');
  }
  reconnect.hidden = status.agentConnected;
}

async function refresh(): Promise<void> {
  const status = (await chrome.runtime.sendMessage({ type: 'status' } satisfies PopupToBackground)) as ExtensionStatus;
  show(status);
}

reconnect.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'reconnect' } satisfies PopupToBackground);
  statusText.textContent = t('Connecting…');
  setTimeout(() => void refresh(), 800);
});

void refresh();
