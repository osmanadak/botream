// The Chrome Web Store and Edge Add-ons pictures of the extension (extension/store/images):
// three 1280×800 screenshots and the 440×280 small promo tile, in English and Turkish, drawn from
// the website's pictures. Needs Google Chrome (Playwright drives the installed one).
//
// Usage: node extension/store/make-images.mjs
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const out = join(here, 'images');
mkdirSync(out, { recursive: true });

const picture = (path) => `data:image/png;base64,${readFileSync(join(root, path)).toString('base64')}`;
const logo = picture('website/assets/logo.png');
const mark = picture('website/assets/logo-mark.png');

const TEXT = {
  en: {
    s1: ['Capture any element in Chrome or Edge', 'Click the element you want; Botream works out how to find it again, with fallbacks.'],
    s2: ['Straight into the Botream editor', 'Captured selectors and recorded steps become task commands you can edit as blocks or code.'],
    s3: ['Talks only to the agent on this computer', 'No cloud, no tracking: data goes to the local Botream Agent and on to your own Botream server.'],
    flow: ['This browser', 'Botream Agent on this PC', 'Your Botream server'],
    local: 'ws://127.0.0.1 only',
    tile: 'Element capture and recording for Botream RPA',
    popup: 'extension-connected.png',
  },
  tr: {
    s1: ["Chrome'da veya Edge'de her elementi yakalayın", 'İstediğiniz elemente tıklayın; Botream onu yedekleriyle birlikte yeniden nasıl bulacağını belirler.'],
    s2: ['Doğrudan Botream editörüne', 'Yakalanan seçiciler ve kaydedilen adımlar, blok ya da kod olarak düzenleyebileceğiniz komutlara dönüşür.'],
    s3: ['Yalnızca bu bilgisayardaki agent ile konuşur', 'Bulut yok, izleme yok: veriler yerel Botream Agent’a, oradan da kendi Botream sunucunuza gider.'],
    flow: ['Bu tarayıcı', 'Bu bilgisayardaki Botream Agent', 'Kendi Botream sunucunuz'],
    local: 'Yalnızca ws://127.0.0.1',
    tile: 'Botream RPA için element yakalama ve kayıt',
    popup: 'tr/extension-connected.png',
  },
};

const STYLE = `
  * { box-sizing: border-box; margin: 0; }
  body { width: 1280px; height: 800px; font-family: 'Segoe UI', Inter, sans-serif; color: #0f172a;
         background: radial-gradient(900px 500px at 85% -10%, #dbe7f6 0%, rgba(219,231,246,0) 60%), linear-gradient(#f7f9fc, #eef2f7);
         display: flex; flex-direction: column; align-items: center; padding: 56px 64px 0; overflow: hidden; }
  h1 { font-size: 44px; font-weight: 800; letter-spacing: -.02em; text-align: center; }
  p.lead { font-size: 21px; color: #5b6779; margin: 14px 0 34px; text-align: center; max-width: 960px; }
  .logo { position: absolute; left: 40px; top: 30px; height: 28px; }
  .shot { border-radius: 14px; overflow: hidden; border: 1px solid #e2e7ee; box-shadow: 0 24px 60px rgba(31,40,48,.18); background: #fff; }
  .shot img { display: block; }
`;

function screenshot(title, lead, body) {
  return `<html><head><style>${STYLE}</style></head><body><img class="logo" src="${logo}"><h1>${title}</h1><p class="lead">${lead}</p>${body}</body></html>`;
}

const browser = await chromium.launch({ channel: 'chrome' });
for (const [language, text] of Object.entries(TEXT)) {
  const pages = {
    'screenshot-1-capture': screenshot(...text.s1, `<div class="shot"><img src="${picture('website/assets/recorder.png')}" style="width: 900px"></div>`),
    'screenshot-2-editor': screenshot(...text.s2, `<div class="shot"><img src="${picture('website/assets/app-editor-crop.png')}" style="width: 1000px"></div>`),
    'screenshot-3-local': screenshot(
      ...text.s3,
      `<div style="display: flex; gap: 48px; align-items: center; margin-top: 60px">
         <div class="shot"><img src="${picture(`website/docs-src/images/${text.popup}`)}" style="width: 380px"></div>
         <div style="display: grid; gap: 14px; width: 520px">
           ${text.flow
             .map(
               (step, index) =>
                 `<div style="display: flex; align-items: center; gap: 16px; background: #fff; border: 1px solid #e2e7ee; border-radius: 14px; padding: 18px 22px; font-size: 21px; font-weight: 600">
                    <span style="width: 36px; height: 36px; border-radius: 10px; background: #2b64a3; color: #fff; display: grid; place-items: center; font-size: 17px">${index + 1}</span>${step}
                    ${index === 1 ? `<span style="margin-left: auto; font: 500 14px Consolas, monospace; color: #15955a">${text.local}</span>` : ''}
                  </div>`,
             )
             .join('<div style="text-align: center; color: #8a94a6; font-size: 22px">↓</div>')}
         </div>
       </div>`,
    ),
  };
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  for (const [name, html] of Object.entries(pages)) {
    await page.setContent(html);
    await page.screenshot({ path: join(out, `${name}-${language}.png`) });
  }
  await page.setViewportSize({ width: 440, height: 280 });
  await page.setContent(`<html><head><style>* { margin: 0; } body { width: 440px; height: 280px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px;
      font-family: 'Segoe UI', Inter, sans-serif; background: linear-gradient(135deg, #1d3a5f 0%, #16202e 100%); color: #fff; text-align: center; padding: 0 30px; }</style></head>
    <body><img src="${mark}" style="height: 84px; filter: brightness(0) invert(1)"><div style="font-size: 26px; font-weight: 800">Botream Element Capture</div>
    <div style="font-size: 16px; color: #c3cfdf">${text.tile}</div></body></html>`);
  await page.screenshot({ path: join(out, `promo-small-${language}.png`) });
  await page.close();
}
await browser.close();
console.log(`Pictures in ${out}`);
