# Store listing: Botream Element Capture

Texts and answers for the Chrome Web Store (Developer Dashboard) and Edge Add-ons (Partner Center).
The pictures are in `images/` (`node extension/store/make-images.mjs` redraws them); the icon is
`extension/public/icons/icon-128.png`. Keep the texts in line with what the extension does: a store
reviewer compares them with the code.

## Common fields

| Field | Value |
|---|---|
| Name | Botream Element Capture (from the manifest) |
| Category | Chrome: Developer Tools · Edge: Developer tools |
| Language | English (default), Turkish |
| Visibility | Chrome: **Unlisted** · Edge: **Hidden** (installed by the Botream Agent installer or by link, not found by search) |
| Distribution | All regions |
| Website | https://botream.com |
| Support | info@botream.com |
| Privacy policy | https://botream.com/privacy |
| Pricing | Free (the extension; Botream is licensed separately) |

## Description: English

**Short description (max. 132 characters)**

Capture web elements and record browser steps for Botream RPA tasks, through the Botream Agent on your computer.

**Detailed description**

Botream Element Capture is the browser companion of Botream, the on-premise robotic process automation (RPA) platform. It is for people who build Botream tasks: it does nothing on its own and needs the Botream Agent running on the same computer.

• Capture elements: click Capture next to a selector in the Botream editor, then click the element on your page. Botream works out how to find it again (object properties, fallback selectors, a stable label nearby) and fills in the selector.
• Record: press Record in the editor and do the job as usual. Clicks, typed text, choices, keys and the pages you open become task commands. Password fields are never recorded.
• Preview data extraction: see the rows a table or list extraction will read, live in the editor.

Private by design: the extension talks only to the Botream Agent on this computer (ws://127.0.0.1), which passes the result to your organisation's own Botream server. Nothing goes to Botream or anyone else, and the extension does nothing until you start a capture or a recording in the editor.

Usually installed for you by the Botream Agent installer. More: https://botream.com/docs/install-extension

## Description: Turkish

**Kısa açıklama (en fazla 132 karakter)**

Botream RPA görevleri için web elementlerini yakalayın ve tarayıcı adımlarını kaydedin; bilgisayarınızdaki Botream Agent üzerinden.

**Ayrıntılı açıklama**

Botream Element Capture, kurum içi robotik süreç otomasyonu (RPA) platformu Botream'in tarayıcı eklentisidir. Botream görevi hazırlayanlar içindir: kendi başına bir şey yapmaz ve aynı bilgisayarda Botream Agent'ın çalışmasını gerektirir.

• Element yakalama: Botream editöründe bir seçicinin yanındaki Capture düğmesine, ardından sayfadaki elemente tıklayın. Botream elementi yeniden nasıl bulacağını (nesne özellikleri, yedek seçiciler, yakındaki sabit bir etiket) belirler ve seçiciyi doldurur.
• Kayıt: Editörde Record'a basın ve işi her zamanki gibi yapın. Tıklamalar, yazılan metinler, seçimler, tuşlar ve açtığınız sayfalar görev komutlarına dönüşür. Şifre alanları asla kaydedilmez.
• Veri çıkarma önizlemesi: Bir tablo ya da liste çıkarmasının okuyacağı satırları editörde canlı görün.

Gizlilik öncelikli: Eklenti yalnızca bu bilgisayardaki Botream Agent ile (ws://127.0.0.1) konuşur; agent sonucu kurumunuzun kendi Botream sunucusuna iletir. Botream'e ya da başka birine hiçbir şey gitmez ve eklenti, editörde bir yakalama ya da kayıt başlatılana kadar hiçbir şey yapmaz.

Genellikle Botream Agent kurulumu tarafından sizin için kurulur. Ayrıntılar: https://botream.com/docs/tr/install-extension

## Pictures

| Store field | File |
|---|---|
| Screenshots (1280×800), English listing | `images/screenshot-1-capture-en.png`, `images/screenshot-2-editor-en.png`, `images/screenshot-3-local-en.png` |
| Screenshots (1280×800), Turkish listing | the same names with `-tr` |
| Small promo tile (440×280) | `images/promo-small-en.png` (Turkish: `-tr`) |
| Store icon (128×128) | `extension/public/icons/icon-128.png` |

## Privacy practices (Chrome) / Properties (Edge)

**Single purpose**

Lets users of the Botream RPA platform pick elements on web pages and record their browser actions, to build automation tasks in their organisation's own Botream server.

**Permission justifications**

| Permission | Why |
|---|---|
| `scripting` | Injects the element picker and the recorder into the page the user captures or records in, and reads the items of the data extraction preview. Only after the user starts a capture, a recording or a preview in the Botream editor. |
| `tabs` | Finds the tab that shows the page a task works on (by its address) and brings it to the front for the capture; reads tab addresses and titles to match them. |
| `alarms` | Keeps the connection to the local Botream Agent: the service worker reconnects when the agent starts later. |
| `storage` | Keeps the pairing key with the Botream Agent on this computer (`chrome.storage.local`), so other local programs cannot pose as the agent. |
| Host permission `<all_urls>` | Botream automates the organisation's own web applications (ERP, accounting, internal portals) whose addresses are not known in advance; the picker must work on the page the user chooses. It also takes the picture of the visible tab shown with a captured element. |

**Remote code:** No. All code is in the package.

**Data usage**

Data collected, only during a capture, recording or preview the user starts:

- Website content: the picked element's properties and text, the page address and title, a picture of the visible tab.
- User activity: clicks, typed text (never password fields), choices and keys during a recording.

Where it goes: to the Botream Agent on the same computer over a local connection, and from there to the organisation's own Botream server. Not to Botream or any third party.

Certify all three:

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

## Notes for the reviewer (test instructions)

The extension needs the Botream Agent (a Windows program) and a Botream server, which are installed on the customer's premises. Without the agent the popup shows "Botream Agent not running", which is the expected behaviour. A test installation can be provided on request: info@botream.com.
