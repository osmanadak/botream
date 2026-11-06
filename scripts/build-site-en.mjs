/**
 * Builds website-en: the English-only copy of the site, ready to upload, from website/. The home
 * page takes its texts from the page's EN dictionary and loses the language switch; the privacy
 * policy and the documentation keep only their English versions. Change the site in website/ and
 * run this again; website-en is overwritten.
 *
 *   pnpm site:en             after pnpm site:downloads and pnpm docs:site
 *
 * Like website/, it belongs at the root of a domain (.htaccess, links to /). The MSI files and
 * api-config.php are copied but not committed (.gitignore).
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(root, 'website');
const target = join(root, 'website-en');

const TITLE = 'Botream — On-premise robotic process automation';
const DESCRIPTION = 'Botream: record the repetitive work in web and desktop applications, refine it, have robots run it and measure the time you win back. Entirely on-premise.';
const TURKISH = /[çğıİöşüÇĞÖŞÜ]/;

const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const escapeText = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = (text) => escapeText(text).replace(/"/g, '&quot;');

/** Replaces exactly what must be there: a page that changed shape fails here, not on the live site. */
function swap(text, pattern, replacement, what) {
  if (typeof pattern === 'string' ? !text.includes(pattern) : !text.match(pattern)) throw new Error(`Not found: ${what}`);
  return text.replace(pattern, replacement);
}

function failOnTurkish(text, file) {
  const line = text.split('\n').find((candidate) => TURKISH.test(candidate));
  if (line) throw new Error(`${file} still has Turkish text: ${line.trim().slice(0, 160)}`);
}

function buildHome() {
  let page = read(join(source, 'index.html'));
  const literal = page.match(/const EN = (\{[\s\S]*?\n {2}\});/);
  if (!literal) throw new Error('No EN dictionary in index.html');
  const EN = new Function(`return ${literal[1]}`)();
  const text = (key) => {
    if (EN[key] === undefined) throw new Error(`No English text for ${key}`);
    return EN[key];
  };

  // The row about the Turkish interface and support only means something on the Turkish site.
  page = swap(page, /\s*<div class="cmp-row" role="row">\s*<div class="cmp-label" role="rowheader" data-i18n="cmp\.r6">[\s\S]*?data-i18n="cmp\.r6b">[\s\S]*?<\/div>\s*<\/div>/, '', 'the language row');

  // The language switch, in the page and in the styles.
  page = swap(page, /\s*<div class="lang" role="group"[\s\S]*?<\/div>/, '', 'the language switch');
  page = swap(page, /^ {2}\.lang\b.*\n/gm, '', 'the language switch styles');

  // The script: one set of form messages instead of two dictionaries and the switching code.
  page = swap(
    page,
    /\/\*\* Form messages that are not in the page[\s\S]*?(?=\n {2}\/\/ A line under the navigation)/,
    `/** Form messages. */\n  const FORM_TEXTS = ${JSON.stringify(Object.fromEntries(['c.sending', 'c.sent', 'c.failed', 'c.rate'].map((key) => [key, text(key)])))};\n`,
    'the language code',
  );
  page = swap(page, "const text = (key) => (document.documentElement.lang === 'en' ? EN : FORM_TR)[key];", 'const text = (key) => FORM_TEXTS[key];', 'the form messages');

  // Texts: the elements' contents, then the attributes.
  page = page.replace(/<([a-z0-9]+)([^<>]*?)\sdata-i18n(-html)?="([^"]+)"([^<>]*)>[\s\S]*?<\/\1>/g, (_all, tag, before, html, key, after) => `<${tag}${before}${after}>${html ? text(key) : escapeText(text(key))}</${tag}>`);
  page = page.replace(/<[a-z]+[^<>]*\sdata-i18n-alt="[^"]+"[^<>]*>/g, (tag) => {
    const key = tag.match(/\sdata-i18n-alt="([^"]+)"/)[1];
    return tag.replace(/\sdata-i18n-alt="[^"]+"/, '').replace(/\salt="[^"]*"/, ` alt="${escapeAttribute(text(key))}"`);
  });
  page = page.replace(/<[a-z]+[^<>]*\sdata-i18n-placeholder="[^"]+"[^<>]*>/g, (tag) => {
    const key = tag.match(/\sdata-i18n-placeholder="([^"]+)"/)[1];
    return tag.replace(/\sdata-i18n-placeholder="[^"]+"/, '').replace(/\splaceholder="[^"]*"/, ` placeholder="${escapeAttribute(text(key))}"`);
  });

  // The rest of the page: language, title and the Turkish versions of links.
  page = swap(page, '<html lang="tr">', '<html lang="en">', 'the page language');
  page = swap(page, /<title>[^<]*<\/title>/, `<title>${TITLE}</title>`, 'the title');
  page = swap(page, /<meta name="description" content="[^"]*">/, `<meta name="description" content="${escapeAttribute(DESCRIPTION)}">`, 'the description');
  page = swap(page, /href="docs\/tr\//g, 'href="docs/', 'the documentation links');
  page = swap(page, /href="downloads\/Botream-Kurulum-Kilavuzu\.pdf"/g, 'href="downloads/Botream-Installation-Guide.pdf"', 'the guide links');
  page = swap(page, 'aria-label="Menü"', 'aria-label="Menu"', 'the menu label');
  page = page.replace(/\sdata-(?:docs|guide)-link/g, '');

  if (/data-i18n|FORM_TR|setLanguage/.test(page)) throw new Error('index.html still has language code');
  for (const [, link] of page.matchAll(/(?:href|src)="((?:downloads|assets|docs)\/[^"#?]*)/g)) {
    if (!existsSync(join(source, link))) throw new Error(`index.html links to ${link}, which is not in the site`);
    if (link.includes('Kurulum') || link.startsWith('docs/tr')) throw new Error(`index.html links to the Turkish ${link}`);
  }
  failOnTurkish(page, 'index.html');
  writeFileSync(join(target, 'index.html'), page);
}

function buildPrivacy() {
  let page = read(join(source, 'privacy.html'));
  page = swap(page, /\s*<article data-lang-block="tr">[\s\S]*?<\/article>\n/, '\n', 'the Turkish policy');
  page = swap(page, '<article data-lang-block="en">', '<article>', 'the English policy');
  page = swap(page, /\s*<div class="lang" role="group"[\s\S]*?<\/div>/, '', 'the language switch');
  page = swap(page, /^ {2}(?:\.lang\b|\[data-lang-block\]|html\[lang="tr"\]).*\n/gm, '', 'the language styles');
  page = swap(page, /\s*\/\/ Same language choice as the home page[\s\S]*?(?=\n {2}document\.getElementById\('year'\))/, '', 'the language code');
  page = swap(page, '<html lang="tr">', '<html lang="en">', 'the page language');
  page = swap(page, /<title>[^<]*<\/title>/, '<title>Privacy policy — Botream</title>', 'the title');
  page = swap(page, /<meta name="description" content="[^"]*">/, '<meta name="description" content="Privacy policy of the Botream website, the Botream product and the Botream Element Capture browser extension.">', 'the description');
  failOnTurkish(page, 'privacy.html');
  writeFileSync(join(target, 'privacy.html'), page);
}

function buildDocs() {
  const docs = join(source, 'docs');
  cpSync(docs, join(target, 'docs'), { recursive: true, filter: (path) => !/[\\/]docs[\\/](images[\\/])?tr([\\/]|$)/.test(path) });
  const pages = readdirSync(join(target, 'docs')).filter((name) => name.endsWith('.html'));
  for (const name of pages) {
    const file = join(target, 'docs', name);
    const page = read(file);
    let english = swap(page, /<link rel="alternate" hreflang="tr"[^>]*>\n/, '', `the Turkish link of ${name}`);
    english = swap(english, /\s*<a class="lang-link"[^>]*>[^<]*<\/a>/, '', `the language link of ${name}`);
    if (/href="tr\//.test(english)) throw new Error(`${name} still links to the Turkish documentation`);
    writeFileSync(file, english);
  }
  return pages.length;
}

rmSync(target, { recursive: true, force: true });
mkdirSync(target);
cpSync(join(source, 'assets'), join(target, 'assets'), { recursive: true });
for (const name of ['.htaccess', 'api.php', 'api-config.example.php', 'api-config.php']) {
  if (existsSync(join(source, name))) copyFileSync(join(source, name), join(target, name));
}
mkdirSync(join(target, 'downloads'));
for (const name of readdirSync(join(source, 'downloads')).filter((file) => file !== 'Botream-Kurulum-Kilavuzu.pdf')) {
  copyFileSync(join(source, 'downloads', name), join(target, 'downloads', name));
}
buildHome();
buildPrivacy();
const docPages = buildDocs();

const size = readdirSync(join(target, 'downloads')).reduce((sum, name) => sum + statSync(join(target, 'downloads', name)).size, 0);
console.log(`website-en: home page, privacy policy, ${docPages} documentation pages, downloads (${Math.round(size / 1048576)} MB)`);
