import { getLanguage, t } from '../shared/i18n';
import type { ExtensionStatus, PopupToBackground } from '../shared/protocol';

const dot = document.getElementById('dot')!;
const statusText = document.getElementById('status')!;
const hint = document.getElementById('hint')!;
const reconnect = document.getElementById('reconnect') as HTMLButtonElement;
const pair = document.getElementById('pair') as HTMLButtonElement;

// The static texts of popup.html, in the browser's language.
document.documentElement.lang = getLanguage();
statusText.textContent = t('Checking…');
reconnect.textContent = t('Try again');
pair.textContent = t('Pair again');

function show(status: ExtensionStatus): void {
  if (status.capturing) {
    dot.className = 'dot busy';
    statusText.textContent = t('Capturing');
    hint.textContent = t('Click an element on the page. Press Esc to cancel.');
  } else if (status.agentConnected) {
    dot.className = 'dot ok';
    statusText.textContent = t('Connected to the Botream Agent');
    hint.textContent = t('Use the capture button next to a selector in the Botream editor, then click the element on your page.');
  } else if (status.pairingRefused) {
    dot.className = 'dot bad';
    statusText.textContent = t('Not the Botream Agent this browser is paired with');
    hint.textContent = t(
      'The program answering on this computer could not prove it is your Botream Agent, so nothing is sent to it. If the agent was reinstalled or you signed in to another Windows account, pair again.',
    );
  } else {
    dot.className = 'dot bad';
    statusText.textContent = t('Botream Agent not running');
    hint.textContent = t('Start the Botream Agent on this computer (tray icon). The extension connects to it automatically.');
  }
  reconnect.hidden = status.agentConnected || status.pairingRefused === true;
  pair.hidden = status.pairingRefused !== true;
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

pair.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'pair-again' } satisfies PopupToBackground);
  statusText.textContent = t('Connecting…');
  setTimeout(() => void refresh(), 1200);
});

void refresh();
