// Builds the documentation website into website/docs/ (English) and website/docs/tr/ (Turkish):
// the guides in website/docs-src/*.md and website/docs-src/tr/*.md, plus the command and settings
// reference generated from @botream/shared (so they always match the product) with examples from
// architecture.md. The Turkish reference uses website/docs-src/tr/reference.json (English text →
// Turkish); missing entries stay English.
//
//   pnpm docs:site                         build both languages
//   node scripts/build-docs-site.mjs --prepare-tr
//                                          copy English guides without a Turkish version to tr/ (with
//                                          their heading ids pinned) and add new reference strings to
//                                          tr/reference.json, ready to translate
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { marked } from 'marked';
import { escapeHtml, renderFigure, renderImage } from './docs-render.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const shared = await import(pathToFileURL(join(root, 'packages/shared/dist/index.js')).href);
const { COMMAND_DEFINITIONS, CLAUSE_DEFINITIONS, COMMAND_CATEGORIES, COMMAND_NAMES, LOOP_ONLY_COMMANDS, SETTING_DEFINITIONS, SETTING_CATEGORIES } = shared;

const sourceDir = join(root, 'website/docs-src');
const outDir = join(root, 'website/docs');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;

// ─── Languages ───────────────────────────────────────────────────────

const UI = {
  en: {
    docs: 'Docs',
    search: 'Search the docs',
    website: 'Website',
    tutorials: 'Tutorials',
    onThisPage: 'On this page',
    previous: 'Previous',
    next: 'Next',
    generated: 'Generated',
    menu: 'Menu',
    groups: ['Getting started', 'Building tasks', 'Automating applications', 'Running automations', 'Administration', 'Reference'],
    overview: 'Overview',
    byCategory: 'By category',
    parameter: 'Parameter',
    value: 'Value',
    default: 'Default',
    description: 'Description',
    required: 'required',
    kinds: { string: 'text', number: 'number', boolean: 'true / false', enum: 'one of', identifier: 'variable name', variable: '$variable$', expression: 'condition', value: 'any value', keys: 'keys' },
    oneOf: 'one of',
    path: { file: 'A file on the agent machine.', folder: 'A folder on the agent machine.' },
    session: (kind) => `Names a ${kind} session opened earlier.`,
    code: (language) => `Code in ${language}, taken as written.`,
    block: (name, clauses) => `Block command: <code>${name}</code> … <code>end${name}</code>${clauses ? ` with ${clauses}` : ''}.`,
    oneOfParams: (list) => `Give at least one of ${list}.`,
    everyVariant: 'Parameters of every variant',
    parameters: 'Parameters',
    variantHeading: { action: 'Actions', type: 'Types', other: 'Values' },
    optional: ', optional',
    noFurther: 'No further parameters.',
    without: (param) => `Without <code>--${param}</code>`,
    clause: 'Clause',
    noParams: 'No parameters.',
    examples: 'Examples',
    commandsTitle: 'Command reference',
    commandsLead: (count) => `All ${count} Botream commands by category.`,
    commandsIntro: (count) => `Every command of the task language, ${count} in all, generated from the definitions the editor and the agent use. See <a href="dsl">The task language</a> for the syntax.`,
    categoryTitle: (category) => `${category} commands`,
    categoryLead: (category, names) => `Reference of the ${category} commands: ${names}.`,
    setting: 'Setting',
    allSettings: 'All settings',
    onOff: 'on / off',
    on: 'on',
    off: 'off',
    secret: 'secret (encrypted, never shown again)',
    text: 'text',
    emails: ' (comma-separated e-mail addresses)',
    otherLanguage: 'Türkçe',
  },
  tr: {
    docs: 'Dokümanlar',
    search: 'Belgelerde ara',
    website: 'Web sitesi',
    tutorials: 'Dersler',
    onThisPage: 'Bu sayfada',
    previous: 'Önceki',
    next: 'Sonraki',
    generated: 'Oluşturulma',
    menu: 'Menü',
    groups: ['Başlarken', 'Görev oluşturma', 'Uygulamaları otomatikleştirme', 'Otomasyonları çalıştırma', 'Yönetim', 'Referans'],
    overview: 'Genel bakış',
    byCategory: 'Kategoriye göre',
    parameter: 'Parametre',
    value: 'Değer',
    default: 'Varsayılan',
    description: 'Açıklama',
    required: 'zorunlu',
    kinds: { string: 'metin', number: 'sayı', boolean: 'true / false', enum: 'şunlardan biri', identifier: 'değişken adı', variable: '$değişken$', expression: 'koşul', value: 'herhangi bir değer', keys: 'tuşlar' },
    oneOf: 'şunlardan biri:',
    path: { file: 'Ajan makinesindeki bir dosya.', folder: 'Ajan makinesindeki bir klasör.' },
    session: (kind) => `Daha önce açılmış bir ${kind} oturumunun adı.`,
    code: (language) => `${language} kodu; yazıldığı gibi alınır.`,
    block: (name, clauses) => `Blok komutu: <code>${name}</code> … <code>end${name}</code>${clauses ? `; bölümleri: ${clauses}` : ''}.`,
    oneOfParams: (list) => `Şunlardan en az birini verin: ${list}.`,
    everyVariant: 'Tüm türlerde geçerli parametreler',
    parameters: 'Parametreler',
    variantHeading: { action: 'İşlemler', type: 'Türler', other: 'Değerler' },
    optional: ', isteğe bağlı',
    noFurther: 'Başka parametre yok.',
    without: (param) => `<code>--${param}</code> olmadan`,
    clause: 'Bölüm',
    noParams: 'Parametre yok.',
    examples: 'Örnekler',
    commandsTitle: 'Komut referansı',
    commandsLead: (count) => `Botream'in ${count} komutunun tamamı, kategorilere göre.`,
    commandsIntro: (count) => `Görev dilinin ${count} komutunun tamamı; editörün ve ajanın kullandığı tanımlardan üretilir. Söz dizimi için <a href="dsl">Görev dili</a> sayfasına bakın.`,
    categoryTitle: (category) => `${category} komutları`,
    categoryLead: (category, names) => `${category} komutlarının referansı: ${names}.`,
    setting: 'Ayar',
    allSettings: 'Tüm ayarlar',
    onOff: 'açık / kapalı',
    on: 'açık',
    off: 'kapalı',
    secret: 'gizli (şifrelenir, bir daha gösterilmez)',
    text: 'metin',
    emails: ' (virgülle ayrılmış e-posta adresleri)',
    otherLanguage: 'English',
  },
};

// ─── Slugs and navigation ────────────────────────────────────────────

const TURKISH_LETTERS = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

const slugify = (text) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z]+;/g, '')
    .replace(/[çğıöşüâîû]/g, (letter) => TURKISH_LETTERS[letter])
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const categorySlug = (category) => `commands-${slugify(category)}`;

const NAV = [
  ['index', 'quick-start', 'install-server', 'install-agent', 'install-extension', 'upgrade-backup'],
  ['editor', 'recorder', 'dsl', 'variables', 'formulas', 'debugging', 'versions', 'export-import', 'documentation', 'ai'],
  ['web-automation', 'desktop-automation', 'sap', 'finding-elements', 'error-handling'],
  ['agents', 'running-tasks', 'schedules', 'triggers', 'queues', 'inbox', 'vaults', 'performance'],
  ['users-roles', 'settings', 'monitoring'],
  ['commands', ...COMMAND_CATEGORIES.map(categorySlug), 'api', 'troubleshooting'],
];
const ORDER = NAV.flat();

/** The drawing of each menu section (same order as NAV), and the arrow that shows it opens. */
const NAV_ICONS = [
  '<path d="M5 21V4h13l-2.5 4 2.5 4H5"/>',
  '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
  '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01"/>',
  '<path d="M7 4.5v15l12-7.5z"/>',
  '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  '<path d="M5 5a2 2 0 0 1 2-2h12v15H7a2 2 0 0 0-2 2zM5 20a2 2 0 0 0 2 1h12v-3"/>',
];
const NAV_CHEVRON = '<svg class="nav-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

const commandPage = new Map(COMMAND_NAMES.map((name) => [name, categorySlug(COMMAND_DEFINITIONS[name].category)]));
/** The address of a page: no .html (the server adds it, see website/.htaccess); the start page is the folder. */
const pageHref = (slug) => (slug === 'index' ? './' : slug);
const commandHref = (name) => `${pageHref(commandPage.get(name))}#${name}`;

const LABELS = { restapi: 'REST API', ocr: 'OCR', sap: 'SAP', xml: 'XML', json: 'JSON', csv: 'CSV', pdf: 'PDF', ai: 'AI', logtofile: 'Log to file', messagebox: 'Message box', runtask: 'Run task', sendkeys: 'Send keys', humantask: 'Human task' };
const commandLabel = (name) => LABELS[name] ?? name.charAt(0).toUpperCase() + name.slice(1);

// ─── Reference translations ──────────────────────────────────────────

const referencePath = join(sourceDir, 'tr', 'reference.json');

/** Every English text of the generated reference (command, variant, param and setting texts, categories). */
function referenceStrings() {
  const strings = new Set([...COMMAND_CATEGORIES, ...SETTING_CATEGORIES]);
  const params = (list) => list.forEach((param) => param.description && strings.add(param.description));
  const spec = (definition) => {
    params(definition.params);
    for (const variant of Object.values(definition.discriminator?.variants ?? {})) {
      if (variant.description) strings.add(variant.description);
      params(variant.params);
    }
    if (definition.discriminator?.whenOmitted) params(definition.discriminator.whenOmitted.params);
    if (definition.discriminator?.omittedLabel) strings.add(definition.discriminator.omittedLabel);
  };
  for (const name of COMMAND_NAMES) {
    strings.add(COMMAND_DEFINITIONS[name].description);
    spec(COMMAND_DEFINITIONS[name]);
  }
  for (const clause of Object.values(CLAUSE_DEFINITIONS)) spec(clause);
  // Setting labels stay as the web app shows them (English); only their descriptions are translated.
  for (const setting of Object.values(SETTING_DEFINITIONS)) if (setting.description) strings.add(setting.description);
  return [...strings];
}

const translations = {
  en: new Map(),
  tr: new Map(Object.entries(existsSync(referencePath) ? JSON.parse(readFileSync(referencePath, 'utf8')) : {}).filter(([, value]) => value)),
};

// ─── Examples ────────────────────────────────────────────────────────

/** Examples per command from the command reference in architecture.md (code blocks, owner = first command of the block). */
function architectureExamples() {
  const text = readFileSync(join(root, 'architecture.md'), 'utf8').replace(/\r\n/g, '\n');
  const start = text.indexOf('### COMPLETE COMMAND REFERENCE');
  const end = text.indexOf('\n## ', start + 10);
  const section = text.slice(start, end === -1 ? undefined : end);
  const blocks = [...section.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((match) => match[1].trimEnd());
  const examples = new Map();
  for (const code of blocks) {
    const first = code.split('\n').find((line) => line.trim())?.trim().split(/\s+/)[0];
    if (!first || !COMMAND_DEFINITIONS[first]) continue;
    const list = examples.get(first) ?? [];
    if (list.length < 3 && !list.includes(code)) list.push(code);
    examples.set(first, list);
  }
  // Commands that only make sense inside a loop borrow the first block using them.
  for (const name of LOOP_ONLY_COMMANDS.filter((command) => !examples.has(command))) {
    const code = blocks.find((block) => block.split('\n').some((line) => line.trim().split(/\s+/)[0] === name));
    if (code) examples.set(name, [code]);
  }
  const without = COMMAND_NAMES.filter((name) => !examples.has(name));
  if (without.length > 0) console.warn(`Commands without an example in architecture.md: ${without.join(', ')}`);
  return examples;
}
const examples = architectureExamples();

// The editor's command help shows the same examples as this reference.
function writeEditorExamples() {
  const target = join(root, 'client/src/generated/commandExamples.ts');
  mkdirSync(dirname(target), { recursive: true });
  const entries = [...examples.entries()].sort(([a], [b]) => a.localeCompare(b));
  const body = entries.map(([name, list]) => `  ${JSON.stringify(name)}: [\n${list.map((code) => `    ${JSON.stringify(code)},`).join('\n')}\n  ],`).join('\n');
  const text = `// Generated by scripts/build-docs-site.mjs from the command reference in architecture.md; do not edit.\n\n/** Examples per command, as the documentation's command reference shows them. */\nexport const COMMAND_EXAMPLES: Readonly<Record<string, readonly string[]>> = {\n${body}\n};\n`;
  if (!existsSync(target) || readFileSync(target, 'utf8') !== text) writeFileSync(target, text);
}
writeEditorExamples();

// ─── DSL highlighting ────────────────────────────────────────────────

const COMMAND_WORDS = new Set([...COMMAND_NAMES, 'elseif', 'else', 'catch', 'finally', 'endif', 'endloop', 'endtry', 'endstep']);

function highlightBotream(code) {
  return code
    .split('\n')
    .map((line) => {
      const match = /^(\s*)(\S+)(.*)$/.exec(line);
      if (!match) return escapeHtml(line);
      const [, indent, word, rest] = match;
      const head = COMMAND_WORDS.has(word) ? `<span class="tok-cmd">${escapeHtml(word)}</span>` : escapeHtml(word);
      return indent + head + highlightParams(rest);
    })
    .join('\n');
}

function highlightParams(text) {
  // Tokens: --name:, "quoted" (backtick escapes), $variable$, plain text.
  let out = '';
  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);
    const param = /^--[A-Za-z][\w-]*:?/.exec(rest);
    if (param) {
      out += `<span class="tok-param">${escapeHtml(param[0])}</span>`;
      index += param[0].length;
      continue;
    }
    if (rest[0] === '"') {
      let end = 1;
      while (end < rest.length && rest[end] !== '"') end += rest[end] === '`' ? 2 : 1;
      const quoted = rest.slice(0, end + 1);
      out += `<span class="tok-str">${highlightVariables(escapeHtml(quoted))}</span>`;
      index += quoted.length;
      continue;
    }
    const variable = /^\$[A-Za-z_][\w.[\]]*\$/.exec(rest);
    if (variable) {
      out += `<span class="tok-var">${escapeHtml(variable[0])}</span>`;
      index += variable[0].length;
      continue;
    }
    out += escapeHtml(rest[0]);
    index += 1;
  }
  return out;
}

const highlightVariables = (escaped) => escaped.replace(/\$[A-Za-z_][\w.[\]]*\$/g, (variable) => `<span class="tok-var">${variable}</span>`);

// ─── Markdown ────────────────────────────────────────────────────────

/** A pinned id at the end of a heading: `## Seçici sağlığı {#selector-health}`. */
const PINNED_ID = /\s*\{#([a-z0-9-]+)\}\s*$/;

/** Pictures the guides use that website/docs-src/images does not have (pnpm docs:shots makes them). */
const missingPictures = new Set();

/** `up`: the way from the page to the docs root ('' for English, '../' for a translation). */
function renderMarkdown(markdown, up = '') {
  const toc = [];
  const ids = [];
  const used = new Set();
  const unique = (id) => {
    let candidate = id || 'section';
    for (let n = 2; used.has(candidate); n++) candidate = `${id}-${n}`;
    used.add(candidate);
    return candidate;
  };
  const renderer = new marked.Renderer();
  renderer.heading = function ({ tokens, depth }) {
    let html = this.parser.parseInline(tokens);
    if (depth === 1) return '';
    const pinned = PINNED_ID.exec(html)?.[1];
    html = html.replace(PINNED_ID, '');
    const id = pinned ? unique(pinned) : unique(slugify(html));
    ids.push({ depth, id });
    if (depth <= 3) toc.push({ id, depth, text: html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'") });
    return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true">#</a>${html}</h${depth}>\n`;
  };
  renderer.code = ({ text, lang }) => {
    if (lang === 'figure') return renderFigure(text, { sourceDir, base: up, parseInline: (inline) => marked.parseInline(inline) });
    const body = lang === 'botream' ? highlightBotream(text) : escapeHtml(text);
    return `<pre class="code"><code class="language-${escapeHtml(lang || 'text')}">${body}</code></pre>\n`;
  };
  renderer.blockquote = function ({ tokens }) {
    const html = this.parser.parse(tokens);
    const kind = /^<p><strong>(Note|Tip|Warning|Important|Not|İpucu|Uyarı|Önemli):?<\/strong>/i.exec(html)?.[1]?.toLowerCase();
    const classes = { not: 'note', ipucu: 'tip', 'i̇pucu': 'tip', uyarı: 'warning', önemli: 'important' };
    return `<blockquote class="callout ${classes[kind] ?? kind ?? 'note'}">${html}</blockquote>\n`;
  };
  // Pictures live in website/docs-src/images (copied to the site); the title becomes a caption.
  // A missing picture is reported at the end, so the rest of the site can still be checked.
  renderer.image = (token) => renderImage(token, { sourceDir, base: up, lazy: true, onMissing: (href) => missingPictures.add(href) });
  renderer.table = function (token) {
    return `<div class="table-wrap">${marked.Renderer.prototype.table.call(this, token)}</div>`;
  };
  renderer.link = function ({ href, title, tokens }) {
    const text = this.parser.parseInline(tokens);
    let target = href;
    if (href.startsWith('cmd:')) {
      const name = href.slice(4);
      if (!commandPage.has(name)) throw new Error(`Unknown command link cmd:${name}`);
      target = commandHref(name);
    }
    // Links between guides are written as page.html; the site shows them without .html.
    const local = /^([a-z0-9-]+)\.html(#.*)?$/.exec(target);
    if (local) target = pageHref(local[1]) + (local[2] ?? '');
    const external = /^https?:/.test(target);
    return `<a href="${escapeHtml(target)}"${title ? ` title="${escapeHtml(title)}"` : ''}${external ? ' target="_blank" rel="noopener"' : ''}>${text}</a>`;
  };
  const html = marked.parse(markdown, { renderer, gfm: true });
  return { html, toc, ids };
}

/** The first H1 and the first paragraph. */
function pageMeta(markdown) {
  const title = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() ?? 'Botream';
  const lead = markdown.replace(/^#.*$/m, '').trim().split(/\n\s*\n/)[0]?.replace(/[*_`[\]]/g, '').replace(/\(([^)]+)\)/g, '').trim() ?? '';
  return { title, lead };
}

// ─── Prepare the Turkish sources ─────────────────────────────────────

const englishSources = () =>
  new Map(readdirSync(sourceDir).filter((file) => file.endsWith('.md')).map((file) => [file.replace(/\.md$/, ''), readFileSync(join(sourceDir, file), 'utf8')]));

/** The markdown with every heading's id pinned (`{#id}`), so a translation keeps the anchors. */
function pinHeadingIds(markdown) {
  const { ids } = renderMarkdown(markdown);
  let next = 0;
  let fence = false;
  return markdown
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence;
      if (fence) return line;
      const heading = /^(#{2,6})\s+(.*?)\s*$/.exec(line);
      if (!heading || PINNED_ID.test(line)) return line;
      const entry = ids[next++];
      return entry ? `${heading[1]} ${heading[2]} {#${entry.id}}` : line;
    })
    .join('\n');
}

if (process.argv.includes('--prepare-tr')) {
  mkdirSync(join(sourceDir, 'tr'), { recursive: true });
  let copied = 0;
  for (const [slug, markdown] of englishSources()) {
    const target = join(sourceDir, 'tr', `${slug}.md`);
    if (existsSync(target)) continue;
    writeFileSync(target, pinHeadingIds(markdown.replace(/\r\n/g, '\n')));
    copied++;
  }
  const existing = existsSync(referencePath) ? JSON.parse(readFileSync(referencePath, 'utf8')) : {};
  const merged = Object.fromEntries(referenceStrings().map((text) => [text, existing[text] ?? '']));
  writeFileSync(referencePath, `${JSON.stringify(merged, null, 2)}\n`);
  console.log(`Copied ${copied} guides to website/docs-src/tr; ${Object.values(merged).filter((value) => !value).length} of ${Object.keys(merged).length} reference texts to translate`);
  process.exit(0);
}

// ─── Building one language ───────────────────────────────────────────

const plainText = (html) =>
  html.replace(/<a class="anchor"[^>]*>#<\/a>/g, '').replace(/<pre[\s\S]*?<\/pre>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ').trim();

function buildLanguage(lang) {
  const ui = UI[lang];
  const t = (text) => translations[lang].get(text) ?? text;
  const pages = new Map();
  const dir = lang === 'en' ? outDir : join(outDir, lang);
  const up = lang === 'en' ? '' : '../';

  // Guides: the language's own version, else the English one.
  const english = englishSources();
  const own = lang === 'en' ? english : new Map(readdirSync(join(sourceDir, lang)).filter((file) => file.endsWith('.md')).map((file) => [file.replace(/\.md$/, ''), readFileSync(join(sourceDir, lang, file), 'utf8')]));
  const untranslated = [...english.keys()].filter((slug) => !own.has(slug));
  if (untranslated.length > 0 && lang !== 'en') console.warn(`${lang}: not translated yet (English shown): ${untranslated.join(', ')}`);

  const paramTable = (params) => {
    const rows = params
      .filter((param) => !param.hidden)
      .map((param) => {
        const type = param.kind === 'enum' ? `${ui.oneOf} ${param.values.map((value) => `<code>${escapeHtml(value)}</code>`).join(', ')}` : ui.kinds[param.kind] ?? param.kind;
        const notes = [param.description ? escapeHtml(t(param.description)) : '', param.pathType ? ui.path[param.pathType] : '', param.session ? ui.session(param.session) : '', param.language ? ui.code(param.language) : '']
          .filter(Boolean)
          .join(' ');
        return `<tr><td><code>--${param.name}</code>${param.required ? ` <span class="req">${ui.required}</span>` : ''}</td><td>${type}</td><td>${param.default !== undefined ? `<code>${escapeHtml(param.default)}</code>` : ''}</td><td>${notes}</td></tr>`;
      })
      .join('\n');
    return rows
      ? `<div class="table-wrap"><table class="params"><thead><tr><th>${ui.parameter}</th><th>${ui.value}</th><th>${ui.default}</th><th>${ui.description}</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : '';
  };

  const commandSection = (definition) => {
    const parts = [`<section class="command" id="${definition.name}">`];
    parts.push(`<h2 id="${definition.name}-heading"><code>${definition.name}</code> <span class="command-label">${escapeHtml(commandLabel(definition.name))}</span></h2>`);
    parts.push(`<p>${escapeHtml(t(definition.description))}</p>`);
    if (definition.kind === 'block') {
      const clauses = definition.clauses?.length ? `<code>${definition.clauses.join('</code>, <code>')}</code>` : '';
      parts.push(`<p class="block-note">${ui.block(definition.name, clauses)}</p>`);
    }
    if (definition.requiresOneOf) parts.push(`<p class="block-note">${ui.oneOfParams(`<code>--${definition.requiresOneOf.join('</code>, <code>--')}</code>`)}</p>`);
    if (definition.params.length > 0) {
      parts.push(`<h4>${definition.discriminator ? ui.everyVariant : ui.parameters}</h4>`);
      parts.push(paramTable(definition.params));
    }
    if (definition.discriminator) {
      const { param, variants, required, whenOmitted, omittedLabel } = definition.discriminator;
      const heading = ui.variantHeading[param] ?? ui.variantHeading.other;
      parts.push(`<h4>${heading} (<code>--${param}</code>${required ? '' : ui.optional})</h4>`);
      for (const [name, variant] of Object.entries(variants)) {
        parts.push(`<div class="variant"><h5 id="${definition.name}-${name}"><code>--${param}:${name}</code></h5>`);
        if (variant.description) parts.push(`<p>${escapeHtml(t(variant.description))}</p>`);
        parts.push(variant.params.length > 0 ? paramTable(variant.params) : `<p class="muted">${ui.noFurther}</p>`);
        parts.push('</div>');
      }
      if (whenOmitted) {
        parts.push(`<div class="variant"><h5>${ui.without(param)}${omittedLabel ? ` (${escapeHtml(t(omittedLabel))})` : ''}</h5>${paramTable(whenOmitted.params)}</div>`);
      }
    }
    for (const clauseName of definition.clauses ?? []) {
      const clause = CLAUSE_DEFINITIONS[clauseName];
      if (!clause) continue;
      parts.push(`<h4>${ui.clause} <code>${clauseName}</code></h4>`);
      parts.push(clause.params.length > 0 ? paramTable(clause.params) : `<p class="muted">${ui.noParams}</p>`);
    }
    const list = examples.get(definition.name) ?? [];
    if (list.length > 0) {
      parts.push(`<h4>${ui.examples}</h4>`);
      for (const example of list) parts.push(`<pre class="code"><code class="language-botream">${highlightBotream(example)}</code></pre>`);
    }
    parts.push('</section>');
    return parts.join('\n');
  };

  const settingsReference = () => {
    const toc = [];
    const sections = SETTING_CATEGORIES.map((category) => {
      const id = slugify(category);
      toc.push({ id, depth: 2, text: t(category) });
      const rows = Object.entries(SETTING_DEFINITIONS)
        .filter(([, setting]) => setting.category === category)
        .map(([key, setting]) => {
          const value =
            setting.type === 'boolean' ? ui.onOff
            : setting.type === 'number' ? `${setting.min} – ${setting.max}${setting.unit ? ` ${setting.unit}` : ''}`
            : setting.type === 'secret' ? ui.secret
            : `${ui.text}${setting.format === 'emails' ? ui.emails : ''}`;
          const fallback = setting.type === 'boolean' ? (setting.defaultValue ? ui.on : ui.off) : setting.type === 'secret' ? '' : String(setting.defaultValue ?? '');
          return `<tr id="${slugify(key)}"><td><strong>${escapeHtml(setting.label)}</strong><br><code>${escapeHtml(key)}</code></td><td>${escapeHtml(value)}</td><td>${fallback ? `<code>${escapeHtml(fallback)}</code>` : ''}</td><td>${escapeHtml(t(setting.description ?? ''))}</td></tr>`;
        })
        .join('\n');
      return `<h2 id="${id}"><a class="anchor" href="#${id}" aria-hidden="true">#</a>${escapeHtml(t(category))}</h2><div class="table-wrap"><table class="params"><thead><tr><th>${ui.setting}</th><th>${ui.value}</th><th>${ui.default}</th><th>${ui.description}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    });
    return { html: `<h2 id="reference"><a class="anchor" href="#reference" aria-hidden="true">#</a>${ui.allSettings}</h2>${sections.join('\n')}`, toc: [{ id: 'reference', depth: 2, text: ui.allSettings }, ...toc] };
  };

  const addMarkdownPage = (slug, markdown, extra = { html: '', toc: [] }) => {
    const { title, lead } = pageMeta(markdown);
    const { html, toc } = renderMarkdown(markdown, up);
    pages.set(slug, { slug, title, lead, html: html + extra.html, toc: [...toc, ...extra.toc] });
  };

  for (const slug of english.keys()) {
    const markdown = own.get(slug) ?? english.get(slug);
    addMarkdownPage(slug, markdown, slug === 'settings' ? settingsReference() : undefined);
  }

  // Commands: an index, then one page per category.
  const blocks = COMMAND_CATEGORIES.map((category) => {
    const names = COMMAND_NAMES.filter((name) => COMMAND_DEFINITIONS[name].category === category);
    const items = names.map((name) => `<li><a href="${commandHref(name)}"><code>${name}</code></a> — ${escapeHtml(t(COMMAND_DEFINITIONS[name].description).split(/(?<=\.)\s/)[0])}</li>`).join('');
    return `<h2 id="${slugify(category)}"><a class="anchor" href="#${slugify(category)}" aria-hidden="true">#</a><a href="${pageHref(categorySlug(category))}">${escapeHtml(t(category))}</a></h2><ul class="command-list">${items}</ul>`;
  });
  pages.set('commands', {
    slug: 'commands',
    title: ui.commandsTitle,
    lead: ui.commandsLead(COMMAND_NAMES.length),
    html: `<p class="lead">${ui.commandsIntro(COMMAND_NAMES.length)}</p>` + blocks.join('\n'),
    toc: COMMAND_CATEGORIES.map((category) => ({ id: slugify(category), depth: 2, text: t(category) })),
  });
  for (const category of COMMAND_CATEGORIES) {
    const names = COMMAND_NAMES.filter((name) => COMMAND_DEFINITIONS[name].category === category);
    pages.set(categorySlug(category), {
      slug: categorySlug(category),
      title: ui.categoryTitle(t(category)),
      navTitle: t(category),
      lead: ui.categoryLead(t(category), names.join(', ')),
      html: `<p class="lead">${names.map((name) => `<a href="#${name}"><code>${name}</code></a>`).join(' · ')}</p>` + names.map((name) => commandSection(COMMAND_DEFINITIONS[name])).join('\n'),
      toc: names.map((name) => ({ id: name, depth: 2, text: name })),
    });
  }

  const missing = ORDER.filter((slug) => !pages.has(slug));
  const orphans = [...pages.keys()].filter((slug) => !ORDER.includes(slug));
  if (missing.length > 0) console.warn(`${lang}: pages in the navigation without a source: ${missing.join(', ')}`);
  if (orphans.length > 0) throw new Error(`${lang}: pages not in the navigation: ${orphans.join(', ')}`);

  const navLink = (slug, current) => {
    const page = pages.get(slug);
    return `<li><a href="${pageHref(slug)}"${slug === current ? ' aria-current="page"' : ''}>${escapeHtml(slug === 'index' ? ui.overview : (page.navTitle ?? page.title))}</a></li>`;
  };

  // Sections that open and close; the one with the current page starts open (docs.js keeps the reader's choices).
  const navHtml = (current) =>
    NAV.map((slugs, group) => {
      const present = slugs.filter((slug) => pages.has(slug));
      const categories = present.filter((slug) => slug.startsWith('commands-'));
      const items = present
        .filter((slug) => !categories.includes(slug))
        .map((slug) => {
          if (slug !== 'commands') return navLink(slug, current);
          const list = categories.map((category) => navLink(category, current)).join('');
          return `${navLink(slug, current)}<li><details class="nav-sub" data-nav="commands"${categories.includes(current) ? ' open' : ''}><summary>${ui.byCategory}${NAV_CHEVRON}</summary><ul>${list}</ul></details></li>`;
        })
        .join('');
      return `<details class="nav-group" data-nav="${group}"${present.includes(current) ? ' open' : ''}><summary><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">${NAV_ICONS[group]}</svg><span>${ui.groups[group]}</span>${NAV_CHEVRON}</summary><ul>${items}</ul></details>`;
    }).join('');

  const sequence = ORDER.filter((slug) => pages.has(slug));
  const otherLang = lang === 'en' ? 'tr' : 'en';
  const otherHref = (slug) => (lang === 'en' ? `tr/${slug === 'index' ? '' : slug}` : `../${slug === 'index' ? '' : slug}`);

  const layout = (slug) => {
    const page = pages.get(slug);
    const position = sequence.indexOf(slug);
    const previous = position > 0 ? pages.get(sequence[position - 1]) : null;
    const next = position >= 0 && position < sequence.length - 1 ? pages.get(sequence[position + 1]) : null;
    const toc = page.toc.filter((entry) => entry.depth === 2 || entry.depth === 3);
    return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(page.title)} · Botream ${ui.docs}</title>
<meta name="description" content="${escapeHtml(page.lead)}">
<link rel="alternate" hreflang="${otherLang}" href="${otherHref(slug)}">
<link rel="icon" href="${up}../assets/favicon.ico" sizes="any">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${up}docs.css">
</head>
<body>
<header class="topbar">
  <button class="menu-button" aria-label="${ui.menu}" aria-expanded="false">☰</button>
  <a class="brand" href="./"><img src="${up}../assets/logo-mark.png" alt="" width="28" height="28"><span>Botream</span><span class="brand-docs">${ui.docs}</span></a>
  <div class="search">
    <input id="search" type="search" placeholder="${ui.search}   ( / )" autocomplete="off" aria-label="${ui.search}">
    <div id="search-results" class="search-results" hidden></div>
  </div>
  <a class="site-link" href="${up}../tutorials/">${ui.tutorials}</a>
  <a class="site-link" href="${up}../">${ui.website}</a>
  <a class="lang-link" href="${otherHref(slug)}" hreflang="${otherLang}" lang="${otherLang}">${ui.otherLanguage}</a>
  <span class="version">v${version}</span>
</header>
<div class="shell">
  <nav class="sidebar" aria-label="${ui.docs}"><a class="nav-site" href="${up}../">← ${ui.website}</a><a class="nav-site" href="${up}../tutorials/">${ui.tutorials}</a>${navHtml(slug)}</nav>
  <main class="content">
    <article>
      <h1>${escapeHtml(page.title)}</h1>
      ${page.html}
    </article>
    <nav class="pager">
      ${previous ? `<a class="prev" href="${pageHref(previous.slug)}"><span>${ui.previous}</span>${escapeHtml(previous.title)}</a>` : '<span></span>'}
      ${next ? `<a class="next" href="${pageHref(next.slug)}"><span>${ui.next}</span>${escapeHtml(next.title)}</a>` : '<span></span>'}
    </nav>
    <footer class="footer">Botream ${version} · ${ui.generated} ${new Date().toISOString().slice(0, 10)}</footer>
  </main>
  <aside class="toc" aria-label="${ui.onThisPage}">${toc.length > 1 ? `<div class="toc-title">${ui.onThisPage}</div><ul>${toc.map((entry) => `<li class="d${entry.depth}"><a href="#${entry.id}">${escapeHtml(entry.text)}</a></li>`).join('')}</ul>` : ''}</aside>
</div>
<script src="search-index.js"></script>
<script src="${up}docs.js"></script>
</body>
</html>
`;
  };

  mkdirSync(dir, { recursive: true });
  for (const slug of pages.keys()) writeFileSync(join(dir, `${slug}.html`), layout(slug));

  // Search: titles, headings and text per page (loaded as a script so the site also works from disk).
  const index = [...pages.values()].map((page) => ({
    url: pageHref(page.slug),
    title: page.title,
    headings: page.toc.map((entry) => ({ id: entry.id, text: entry.text })),
    text: plainText(page.html).slice(0, 15000),
  }));
  writeFileSync(join(dir, 'search-index.js'), `window.BOTREAM_SEARCH=${JSON.stringify(index)};\n`);

  // Links between pages, and their anchors, must resolve.
  const broken = [];
  const ids = new Map([...pages.values()].map((page) => [page.slug, new Set([...page.html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]))]));
  for (const page of pages.values()) {
    for (const match of page.html.matchAll(/href="([^"#:]*?)(?:\.html)?(#[^"]*)?"/g)) {
      const [, file, hash] = match;
      if (file.startsWith('../') || (!file && !hash)) continue;
      const target = file === './' ? 'index' : file || page.slug;
      if (!pages.has(target)) broken.push(`${page.slug} → ${target}.html`);
      else if (hash && hash.length > 1 && !ids.get(target).has(decodeURIComponent(hash.slice(1)))) broken.push(`${page.slug} → ${target}.html${hash}`);
    }
  }
  if (broken.length > 0) console.warn(`${lang}: broken links:\n  ${broken.join('\n  ')}`);
  const missingTexts = lang === 'en' ? 0 : referenceStrings().filter((text) => !translations[lang].has(text)).length;
  console.log(`${lang}: built ${pages.size} pages${missingTexts ? ` (${missingTexts} reference texts not translated yet)` : ''}`);
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
for (const asset of ['docs.css', 'docs.js']) copyFileSync(join(sourceDir, 'assets', asset), join(outDir, asset));
if (existsSync(join(sourceDir, 'images'))) cpSync(join(sourceDir, 'images'), join(outDir, 'images'), { recursive: true });
buildLanguage('en');
if (existsSync(join(sourceDir, 'tr'))) buildLanguage('tr');
if (missingPictures.size > 0) console.warn(`Missing pictures (run pnpm docs:shots or fix the names):\n  ${[...missingPictures].join('\n  ')}`);
