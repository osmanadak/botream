# Botream Element Capture (Chrome extension)

Picks elements on web pages and sends their selectors to the Botream editor
(the **Capture** button next to a *Selector* field).

```
Editor ──REST──▶ Server ──Socket.io──▶ Botream Agent (tray app) ──WebSocket 127.0.0.1:17311──▶ Extension
```

## Install (development)

1. Build: `pnpm -C extension build` (output in `extension/dist`).
2. Open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**.
3. **Load unpacked** and choose the `extension/dist` folder.
4. Keep the Botream Agent tray app running on the same computer. The extension icon shows a red
   `!` while it cannot reach the agent; the popup shows the connection state.

After rebuilding, press the reload button of the extension on `chrome://extensions`.

## Distribution (installed agents)

The agent installer adds the extension to the Chrome and Edge `ExtensionInstallForcelist`
policies, so users never install it by hand. Two sources (wizard: "From", silent:
`EXTENSIONSOURCE=store|server`):

- **The stores (any machine; the default once published).** The extension is published unlisted
  in the Chrome Web Store and hidden in Edge Add-ons; their ids are in
  `installer/extension-store.json`. Chrome installs it from the Chrome Web Store, Edge from Edge
  Add-ons, and the stores keep it up to date. How to publish and update: [store/README.md](store/README.md).
- **The Botream server (networks without internet).** `installer/build-server.ps1` signs the
  extension with `extension/dist.pem` (`installer/scripts/pack-extension.mjs`) and the server hosts
  the CRX and `/extension/update.xml`; the policy points at `<server>/extension/update.xml`.
  Browsers accept extensions from outside the stores only on **managed** Windows machines (joined
  to an Active Directory domain, or enrolled in Chrome Browser Cloud Management / Intune). New
  versions reach the browsers from the server by themselves. On a machine that is not managed,
  use **Load unpacked** with the `installer/out/botream-extension-<version>` folder: its manifest
  carries the public key, so the extension gets the id the installed agent accepts (an unpacked
  `extension/dist` or an unzipped store zip gets another id and the agent refuses it).

The agent accepts the server's id and both store ids. Agents installed before the stores keep the
server's extension on upgrade.
**Keep `extension/dist.pem` safe and out of git**: the extension id derives from it. A new key
means a new id, and agents installed with the old id keep asking for the old one.

## Use

1. In the editor, select a Capture or Wait command and click **Capture** next to *Selector*.
2. Switch to the tab with your page: elements are highlighted as you move the mouse.
3. Click the element. The click does not reach the page, the selector is filled in and the
   editor tab comes back to the front. **Esc** cancels.

The recommended selector is a stable CSS selector (id, `data-testid`, `name`, `aria-label`, …)
when there is one, otherwise an XPath using the element's text, otherwise the shorter
positional path. Generated ids and classes (React `:r1:`, CSS-module hashes, counters) are
avoided.

## Recording

**Record** in the editor toolbar starts a recording instead of a pick: a dashed red frame shows the
element under the mouse, each recorded step flashes green, and the red bar at the bottom shows the
last step. Clicks (double and right clicks too), text, choices, keys and shortcuts and the pages you
open are noted (passwords are left out). The agent records Windows programs at the same time.
Click **Stop** in a bar or in the editor; the steps are added to the task as commands.

## Limits

- Elements inside iframes are not supported yet (the iframe itself is selected).
- Browser pages (`chrome://`, the Web Store, the PDF viewer) cannot be captured.
- The agent accepts connections only from `chrome-extension://` origins on the loopback
  interface, so web pages cannot use it.
