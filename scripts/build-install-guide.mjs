// Builds the installation guides, each with a cover and a table of contents: KURULUM.pdf (Turkish)
// from KURULUM.md and SETUP.pdf (English) from SETUP.md. Run with `pnpm docs:pdf` after changing a
// guide, the logo or the version.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { marked } from 'marked';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
// The full logo trimmed to its content (the root logo.png has wide transparent margins).
const logo = pathToFileURL(join(root, 'client/public/logo-full.png')).href;
const mark = pathToFileURL(join(root, 'client/public/logo-mark.png')).href;
// The documentation site's screenshots (pnpm docs:shots) and installer drawings, shared with the guides.
const docsSource = join(root, 'website/docs-src');
const docsBase = `${pathToFileURL(docsSource).href}/`;
const docsCss = readFileSync(join(docsSource, 'assets/docs.css'), 'utf8');
const figureCss = docsCss
  .slice(docsCss.indexOf('/* ── Pictures and drawings ── */'), docsCss.indexOf('/* ── Command reference ── */'))
  .replace(/url\('images\//g, `url('${docsBase}images/`);

const GUIDES = [
  {
    source: 'KURULUM.md',
    output: 'KURULUM.pdf',
    download: 'Botream-Kurulum-Kilavuzu.pdf',
    lang: 'tr',
    locale: 'tr-TR',
    title: 'Botream Kurulum Kılavuzu',
    heading: 'Kurulum<br>Kılavuzu',
    lead: "Botream RPA platformunun kurum içi kurulumu: sunucu, veritabanı, agent'lar ve tarayıcı eklentisi.",
    version: 'Sürüm',
    date: 'Tarih',
    contents: 'İçindekiler',
  },
  {
    source: 'SETUP.md',
    output: 'SETUP.pdf',
    download: 'Botream-Installation-Guide.pdf',
    lang: 'en',
    locale: 'en-US',
    title: 'Botream Installation Guide',
    heading: 'Installation<br>Guide',
    lead: 'On-premise installation of the Botream RPA platform: server, database, agents and browser extension.',
    version: 'Version',
    date: 'Date',
    contents: 'Contents',
  },
];

const slug = (text) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^a-z0-9ığüşöç]+/gi, '-')
    .replace(/^-|-$/g, '');

function buildHtml(guide) {
  const md = readFileSync(join(root, guide.source), 'utf8').replace(/^# .*\r?\n/, '');
  const sections = [];
  const renderer = new marked.Renderer();
  renderer.heading = function ({ tokens, depth }) {
    const html = this.parser.parseInline(tokens);
    const id = slug(html);
    if (depth === 2) {
      const match = html.match(/^(\d+)\.\s*(.*)$/);
      sections.push({ id, number: match?.[1] ?? '', title: match?.[2] ?? html });
      return `<h2 id="${id}">${match ? `<span class="num">${match[1]}</span>${match[2]}` : html}</h2>`;
    }
    return `<h${depth} id="${id}">${html}</h${depth}>`;
  };
  // Pictures: `images/...` from the documentation site (the Turkish guide uses images/tr/...), shown
  // at half their pixel size like on the site; ```figure blocks draw an installer page.
  renderer.image = ({ href, title, text }) => {
    const local = href.startsWith('images/');
    const file = local ? join(docsSource, href) : null;
    const png = file && href.endsWith('.png') ? readFileSync(file) : null;
    const size = png ? ` width="${Math.round(png.readUInt32BE(16) / 2)}"` : '';
    const src = local ? docsBase + href : href;
    return `<span class="shot"><img src="${src}" alt="${text}"${size}>${title ? `<span class="caption">${title}</span>` : ''}</span>`;
  };
  renderer.code = ({ text, lang }) => {
    if (lang !== 'figure') return `<pre><code>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</code></pre>`;
    const [name, ...caption] = text.trim().split('\n');
    const html = readFileSync(join(docsSource, 'figures', `${name.trim()}.html`), 'utf8').replace(/\{\{up\}\}/g, docsBase);
    return `<figure class="figure">${html}${caption.length ? `<figcaption>${marked.parseInline(caption.join(' '))}</figcaption>` : ''}</figure>`;
  };
  const body = marked.parse(md, { renderer, gfm: true });
  const toc = sections
    .map(
      (s) =>
        `<li><a href="#${s.id}"><span class="num">${s.number}</span><span>${s.title}</span></a></li>`,
    )
    .join('');
  const date = new Intl.DateTimeFormat(guide.locale, { month: 'long', year: 'numeric' }).format(
    new Date(),
  );

  return `<!doctype html>
<html lang="${guide.lang}">
<head>
<meta charset="utf-8">
<title>${guide.title}</title>
<style>
  /* The web app's palette (client/src/theme/themeConfig.ts). */
  :root { --brand: #2b64a3; --brand-dark: #16202e; --accent: #d47b06; --ink: #0f172a; --muted: #5b6779; --line: #e2e7ee; --tint: #f0f3f7; --soft: #e4edf9; --nav-bg: #16202e; --nav-text: #b4c0d1; --green: #15955a; }
  @page {
    size: A4; margin: 22mm 18mm 20mm;
    @bottom-left { content: "${guide.title}"; font: 8pt "Segoe UI", sans-serif; color: #9aa3aa; }
    @bottom-right { content: counter(page); font: 600 8.5pt "Segoe UI", sans-serif; color: #2b64a3; }
  }
  @page :first { margin: 0; @bottom-left { content: none; } @bottom-right { content: none; } }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; font: 10.2pt/1.55 "Segoe UI", system-ui, sans-serif; color: var(--ink); }

  .cover { height: 297mm; display: flex; flex-direction: column; page-break-after: always; position: relative; overflow: hidden; }
  .cover-top { flex: 1; padding: 34mm 24mm 0; }
  .cover-top img { width: 96mm; display: block; }
  .cover-rule { width: 22mm; height: 1.6mm; border-radius: 1mm; background: var(--brand); margin: 30mm 0 9mm; }
  .cover h1 { font-size: 38pt; line-height: 1.1; font-weight: 650; letter-spacing: -0.02em; margin: 0; }
  .cover p.lead { font-size: 13pt; color: var(--muted); margin: 6mm 0 0; max-width: 125mm; }
  .cover-gear { position: absolute; right: -38mm; bottom: 28mm; width: 150mm; opacity: 0.07; }
  .cover-band { background: linear-gradient(120deg, var(--brand) 0%, var(--brand-dark) 100%); color: #fff; padding: 11mm 24mm; display: flex; justify-content: space-between; align-items: flex-end; position: relative; }
  .cover-band .label { font-size: 8pt; letter-spacing: 0.14em; text-transform: uppercase; opacity: 0.75; }
  .cover-band .value { font-size: 12.5pt; font-weight: 600; margin-top: 1mm; }

  .toc { page-break-after: always; }
  .toc h2 { border: 0; padding: 0; margin: 0 0 8mm; font-size: 20pt; }
  .toc ol { list-style: none; margin: 0; padding: 0; }
  .toc li a { display: flex; align-items: center; gap: 5mm; padding: 3.6mm 0; border-bottom: 1px solid var(--line); color: var(--ink); text-decoration: none; font-size: 12pt; }
  .num { display: inline-flex; align-items: center; justify-content: center; min-width: 8.5mm; height: 8.5mm; border-radius: 2.4mm; background: var(--brand); color: #fff; font-weight: 650; font-size: 10.5pt; flex: none; }

  .intro { background: var(--tint); border-radius: 3mm; padding: 5mm 6mm 2mm; margin-bottom: 4mm; }
  h2 { font-size: 17pt; font-weight: 650; letter-spacing: -0.01em; margin: 11mm 0 4mm; padding-bottom: 2.5mm; border-bottom: 2px solid var(--line); display: flex; align-items: center; gap: 3.5mm; break-after: avoid; }
  h3 { font-size: 12pt; font-weight: 650; color: var(--brand-dark); margin: 7mm 0 2mm; break-after: avoid; }
  p { margin: 0 0 3mm; }
  a { color: var(--brand); }
  hr { display: none; }
  ul, ol { margin: 0 0 3mm; padding-left: 6mm; }
  li { margin-bottom: 1.3mm; }
  li::marker { color: var(--brand); font-weight: 600; }
  strong { font-weight: 650; }
  code { font: 9pt Consolas, "Cascadia Mono", monospace; background: #eef2f7; color: var(--brand-dark); padding: 0.3mm 1.3mm; border-radius: 1mm; }
  pre { background: #16202e; color: #e9edf0; border-radius: 2.5mm; padding: 4mm 5mm; margin: 0 0 4mm; white-space: pre-wrap; word-break: break-word; break-inside: avoid; }
  pre code { background: none; color: inherit; padding: 0; font-size: 8.2pt; line-height: 1.5; }
  table { width: 100%; border-collapse: separate; border-spacing: 0; margin: 1mm 0 5mm; font-size: 9.4pt; border: 1px solid var(--line); border-radius: 2.5mm; overflow: hidden; break-inside: avoid; }
  th { background: var(--brand); color: #fff; text-align: left; font-weight: 600; padding: 2.4mm 3.5mm; }
  td { padding: 2.4mm 3.5mm; border-top: 1px solid var(--line); vertical-align: top; }
  tbody tr:nth-child(even) td { background: #f8f9fa; }
  ${figureCss}
  .shot, .figure { break-inside: avoid; }
  .shot img { max-width: 100%; height: auto; }
  .flow > div::after { display: none; }
  blockquote { margin: 4mm 0 5mm; padding: 4mm 5mm 1.5mm; background: #fff7e8; border-left: 1.4mm solid #d47b06; border-radius: 0 2.5mm 2.5mm 0; break-inside: avoid; }
</style>
</head>
<body>
  <section class="cover">
    <div class="cover-top">
      <img src="${logo}" alt="Botream">
      <div class="cover-rule"></div>
      <h1>${guide.heading}</h1>
      <p class="lead">${guide.lead}</p>
    </div>
    <img class="cover-gear" src="${mark}" alt="">
    <div class="cover-band">
      <div><div class="label">${guide.version}</div><div class="value">${version}</div></div>
      <div style="text-align:right"><div class="label">${guide.date}</div><div class="value">${date}</div></div>
    </div>
  </section>
  <section class="toc">
    <h2>${guide.contents}</h2>
    <ol>${toc}</ol>
  </section>
  <main>${body}</main>
</body>
</html>`;
}

// Loaded from files, not setContent: the images are file:// URLs.
const workDir = mkdtempSync(join(tmpdir(), 'botream-guide-'));
// An installed browser prints the pages; no Playwright browser download is needed.
const browser = await chromium
  .launch({ channel: 'chrome' })
  .catch(() => chromium.launch({ channel: 'msedge' }));
try {
  const page = await browser.newPage();
  for (const guide of GUIDES) {
    const htmlPath = join(workDir, `${guide.lang}.html`);
    writeFileSync(htmlPath, buildHtml(guide), 'utf8');
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
    const out = join(root, guide.output);
    await page.pdf({ path: out, preferCSSPageSize: true, printBackground: true });
    // The website offers the same file for download (landing page and Install the server).
    mkdirSync(join(root, 'website', 'downloads'), { recursive: true });
    copyFileSync(out, join(root, 'website', 'downloads', guide.download));
    console.log(`Done: ${out} (and website/downloads/${guide.download})`);
  }
} finally {
  await browser.close();
  rmSync(workDir, { recursive: true, force: true });
}
