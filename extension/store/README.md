# Publishing the extension to the Chrome Web Store and Edge Add-ons

Chrome and Edge install an extension from outside their stores only on **managed** machines
(joined to a domain or enrolled in browser management). Published in the stores, the extension
installs through the same `ExtensionInstallForcelist` policy on every machine and the stores keep
it up to date. The Botream server keeps hosting it too, for networks without internet.

| Source | Policy entry the agent installer writes | Works on |
|---|---|---|
| `store` (default once the store ids are built in) | Chrome: `<chrome id>;https://clients2.google.com/service/update2/crx` · Edge: `<edge id>;https://edge.microsoft.com/extensionwebstorebase/v1/crx` | every machine, needs internet |
| `server` | `<server id>;<server>/extension/update.xml` in both | managed machines, no internet needed |

The agent accepts all three ids (`HKLM\SOFTWARE\Botream\Agent\ExtensionId`), whichever is installed.
Agents installed before the choice existed keep the server's extension on upgrade; `EXTENSIONSOURCE=store`
switches them.

## First publication

1. **Accounts**, in the company's name:
   - Chrome Web Store developer account: https://chrome.google.com/webstore/devconsole (one-time fee of 5 USD; verify the publisher's email and, for a business, its details).
   - Microsoft Partner Center, Edge program: https://partner.microsoft.com/dashboard/microsoftedge (free).
2. **Package**: `powershell -File installer/build-server.ps1` writes `installer/out/botream-extension-<version>.zip`
   (the store package: no `key` in the manifest). Upload this zip to both stores.
3. **Chrome Web Store**: New item → upload the zip, then fill in the tabs from [listing.md](listing.md):
   Store listing (texts, English and Turkish, pictures from `images/`), Privacy (single purpose,
   permission justifications, data usage, privacy policy URL), Distribution (**Unlisted**, all
   regions). Submit for review.
4. **Edge Add-ons**: Create new extension → upload the same zip, fill in Availability (**Hidden**),
   Properties (category, privacy policy URL, website, support) and the store listings from
   [listing.md](listing.md). Submit.
5. When both are approved, put their ids into [installer/extension-store.json](../../installer/extension-store.json)
   (the Chrome id is in the item's address in the dashboard, the Edge id under Extension identity →
   "Extension ID" or in its Edge Add-ons address), commit, and build the installers again (agent first):
   the agent installer then installs from the stores by default and offers the server as the other choice.

Reviews usually take from a day to a week; `<all_urls>` makes the review more thorough. Answer
reviewer questions from listing.md: it describes what the code does.

## Every new extension version

1. Raise `version` in `extension/public/manifest.json` (each store upload needs a higher version).
2. Build the server installer (it builds the extension and the store zip), upload the zip to both
   stores and submit. Machines update by themselves after approval; the Botream server's copy updates
   with the server.
3. Stores serve the newest version to every customer, whatever their Botream version. Keep the
   messages between extension and agent backward compatible (see extension/src/shared/protocol.ts):
   add messages and fields, never change or remove them; both sides ignore what they do not know.
