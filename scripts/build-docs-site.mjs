// Builds the documentation website into website/docs/: the guides in website/docs-src/*.md, plus
// the command and settings reference generated from @task1/shared (so they always match the
// product) with examples from architecture.md. Run `pnpm docs:site` (builds @task1/shared first).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { marked } from 'marked';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const shared = await import(pathToFileURL(join(root, 'packages/shared/dist/index.js')).href);
const { COMMAND_DEFINITIONS, CLAUSE_DEFINITIONS, COMMAND_CATEGORIES, COMMAND_NAMES, SETTING_DEFINITIONS, SETTING_CATEGORIES } = shared;

const sourceDir = join(root, 'website/docs-src');
const outDir = join(root, 'website/docs');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;

// ─── Navigation ──────────────────────────────────────────────────────

const slugify = (text) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z]+;/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const categorySlug = (category) => `commands-${slugify(category)}`;

const NAV = [
  { group: 'Getting started', pages: ['index', 'quick-start', 'install-server', 'install-agent', 'install-extension', 'upgrade-backup'] },
  { group: 'Building tasks', pages: ['editor', 'dsl', 'variables', 'web-automation', 'desktop-automation', 'recorder', 'finding-elements', 'error-handling', 'versions', 'debugging', 'ai'] },
  { group: 'Running automations', pages: ['agents', 'running-tasks', 'schedules', 'queues', 'vaults', 'performance'] },
  { group: 'Administration', pages: ['users-roles', 'settings', 'monitoring'] },
  { group: 'Reference', pages: ['commands', ...COMMAND_CATEGORIES.map(categorySlug), 'api', 'troubleshooting'] },
];

// ─── Command reference helpers ───────────────────────────────────────

const commandPage = new Map(COMMAND_NAMES.map((name) => [name, categorySlug(COMMAND_DEFINITIONS[name].category)]));
const commandHref = (name) => `${commandPage.get(name)}.html#${name}`;

const KIND_LABELS = {
  string: 'text',
  number: 'number',
  boolean: 'true / false',
  enum: 'one of',
  identifier: 'variable name',
  variable: '$variable$',
  expression: 'condition',
  value: 'any value',
  keys: 'keys',
};

const LABELS = { restapi: 'REST API', ocr: 'OCR', xml: 'XML', json: 'JSON', csv: 'CSV', pdf: 'PDF', ai: 'AI', logtofile: 'Log to file', messagebox: 'Message box', runtask: 'Run task', sendkeys: 'Send keys' };
const commandLabel = (name) => LABELS[name] ?? name.charAt(0).toUpperCase() + name.slice(1);

const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Examples per command from the command reference in architecture.md (code blocks, owner = first command of the block). */
function architectureExamples() {
  const text = readFileSync(join(root, 'architecture.md'), 'utf8').replace(/\r\n/g, '\n');
  const start = text.indexOf('### COMPLETE COMMAND REFERENCE');
  const end = text.indexOf('\n## ', start + 10);
  const section = text.slice(start, end === -1 ? undefined : end);
  const examples = new Map();
  for (const match of section.matchAll(/```[a-z]*\n([\s\S]*?)```/g)) {
    const code = match[1].trimEnd();
    const first = code.split('\n').find((line) => line.trim())?.trim().split(/\s+/)[0];
    if (!first || !COMMAND_DEFINITIONS[first]) continue;
    const list = examples.get(first) ?? [];
    if (list.length < 3 && !list.includes(code)) list.push(code);
    examples.set(first, list);
  }
  return examples;
}

function paramRows(params) {
  return params
    .filter((param) => !param.hidden)
    .map((param) => {
      const type = param.kind === 'enum' ? `one of ${param.values.map((value) => `<code>${escapeHtml(value)}</code>`).join(', ')}` : KIND_LABELS[param.kind] ?? param.kind;
      const notes = [
        param.description ? escapeHtml(param.description) : '',
        param.pathType ? `A ${param.pathType} on the agent machine.` : '',
        param.session ? `Names a ${param.session} session opened earlier.` : '',
        param.language ? `Code in ${param.language}, taken as written.` : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `<tr><td><code>--${param.name}</code>${param.required ? ' <span class="req">required</span>' : ''}</td><td>${type}</td><td>${param.default !== undefined ? `<code>${escapeHtml(param.default)}</code>` : ''}</td><td>${notes}</td></tr>`;
    })
    .join('\n');
}

function paramTable(params) {
  const rows = paramRows(params);
  return rows ? `<div class="table-wrap"><table class="params"><thead><tr><th>Parameter</th><th>Value</th><th>Default</th><th>Description</th></tr></thead><tbody>${rows}</tbody></table></div>` : '';
}

function commandSection(definition, examples) {
  const parts = [`<section class="command" id="${definition.name}">`];
  parts.push(`<h2 id="${definition.name}-heading"><code>${definition.name}</code> <span class="command-label">${escapeHtml(commandLabel(definition.name))}</span></h2>`);
  parts.push(`<p>${escapeHtml(definition.description)}</p>`);
  if (definition.kind === 'block') {
    const clauses = definition.clauses?.length ? ` with <code>${definition.clauses.join('</code>, <code>')}</code>` : '';
    parts.push(`<p class="block-note">Block command: <code>${definition.name}</code> … <code>end${definition.name}</code>${clauses}.</p>`);
  }
  if (definition.requiresOneOf) parts.push(`<p class="block-note">Give at least one of <code>--${definition.requiresOneOf.join('</code>, <code>--')}</code>.</p>`);
  if (definition.params.length > 0) {
    parts.push(definition.discriminator ? '<h4>Parameters of every variant</h4>' : '<h4>Parameters</h4>');
    parts.push(paramTable(definition.params));
  }
  if (definition.discriminator) {
    const { param, variants, required, whenOmitted, omittedLabel } = definition.discriminator;
    const heading = param === 'action' ? 'Actions' : param === 'type' ? 'Types' : 'Values';
    parts.push(`<h4>${heading} (<code>--${param}</code>${required ? '' : ', optional'})</h4>`);
    for (const [name, variant] of Object.entries(variants)) {
      parts.push(`<div class="variant"><h5 id="${definition.name}-${name}"><code>--${param}:${name}</code></h5>`);
      if (variant.description) parts.push(`<p>${escapeHtml(variant.description)}</p>`);
      parts.push(variant.params.length > 0 ? paramTable(variant.params) : '<p class="muted">No further parameters.</p>');
      parts.push('</div>');
    }
    if (whenOmitted) {
      parts.push(`<div class="variant"><h5>Without <code>--${param}</code>${omittedLabel ? ` (${escapeHtml(omittedLabel)})` : ''}</h5>${paramTable(whenOmitted.params)}</div>`);
    }
  }
  for (const clauseName of definition.clauses ?? []) {
    const clause = CLAUSE_DEFINITIONS[clauseName];
    if (!clause) continue;
    parts.push(`<h4>Clause <code>${clauseName}</code></h4>`);
    if (clause.params.length > 0) parts.push(paramTable(clause.params));
    else parts.push('<p class="muted">No parameters.</p>');
  }
  const own = examples.get(definition.name) ?? [];
  if (own.length > 0) {
    parts.push('<h4>Examples</h4>');
    for (const example of own) parts.push(`<pre class="code"><code class="language-robira">${highlightRobira(example)}</code></pre>`);
  }
  parts.push('</section>');
  return parts.join('\n');
}

// ─── DSL highlighting ────────────────────────────────────────────────

const COMMAND_WORDS = new Set([...COMMAND_NAMES, 'elseif', 'else', 'catch', 'finally', 'endif', 'endloop', 'endtry', 'endstep']);

function highlightRobira(code) {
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

function renderMarkdown(markdown) {
  const toc = [];
  const used = new Set();
  const unique = (id) => {
    let candidate = id || 'section';
    for (let n = 2; used.has(candidate); n++) candidate = `${id}-${n}`;
    used.add(candidate);
    return candidate;
  };
  const renderer = new marked.Renderer();
  renderer.heading = function ({ tokens, depth }) {
    const html = this.parser.parseInline(tokens);
    if (depth === 1) return '';
    const id = unique(slugify(html));
    if (depth <= 3) toc.push({ id, depth, text: html.replace(/<[^>]+>/g, '') });
    return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true">#</a>${html}</h${depth}>\n`;
  };
  renderer.code = ({ text, lang }) => {
    const body = lang === 'robira' || lang === 'task1' ? highlightRobira(text) : escapeHtml(text);
    return `<pre class="code"><code class="language-${escapeHtml(lang || 'text')}">${body}</code></pre>\n`;
  };
  renderer.blockquote = function ({ tokens }) {
    const html = this.parser.parse(tokens);
    const kind = /^<p><strong>(Note|Tip|Warning|Important):?<\/strong>/i.exec(html)?.[1]?.toLowerCase();
    return `<blockquote class="callout ${kind ?? 'note'}">${html}</blockquote>\n`;
  };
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
    const external = /^https?:/.test(target);
    return `<a href="${escapeHtml(target)}"${title ? ` title="${escapeHtml(title)}"` : ''}${external ? ' target="_blank" rel="noopener"' : ''}>${text}</a>`;
  };
  const markedOptions = { renderer, gfm: true };
  const html = marked.parse(markdown, markedOptions);
  return { html, toc };
}

/** The first H1 and the first paragraph. */
function pageMeta(markdown) {
  const title = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() ?? 'Robira';
  const lead = markdown.replace(/^#.*$/m, '').trim().split(/\n\s*\n/)[0]?.replace(/[*_`[\]]/g, '').replace(/\(([^)]+)\)/g, '').trim() ?? '';
  return { title, lead };
}

// ─── Layout ──────────────────────────────────────────────────────────

const pages = new Map();

function navHtml(current) {
  return NAV.map(({ group, pages: slugs }) => {
    const items = slugs
      .filter((slug) => pages.has(slug))
      .map((slug) => {
        const page = pages.get(slug);
        const nested = slug.startsWith('commands-') ? ' class="nested"' : '';
        return `<li${nested}><a href="${slug}.html"${slug === current ? ' aria-current="page"' : ''}>${escapeHtml(page.navTitle ?? page.title)}</a></li>`;
      })
      .join('');
    return `<div class="nav-group"><div class="nav-title">${group}</div><ul>${items}</ul></div>`;
  }).join('');
}

function order() {
  return NAV.flatMap((group) => group.pages).filter((slug) => pages.has(slug));
}

function layout(slug) {
  const page = pages.get(slug);
  const sequence = order();
  const position = sequence.indexOf(slug);
  const previous = position > 0 ? pages.get(sequence[position - 1]) : null;
  const next = position >= 0 && position < sequence.length - 1 ? pages.get(sequence[position + 1]) : null;
  const toc = page.toc.filter((entry) => entry.depth === 2 || entry.depth === 3);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(page.title)} · Robira Docs</title>
<meta name="description" content="${escapeHtml(page.lead)}">
<link rel="icon" href="../assets/favicon.ico" sizes="any">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="docs.css">
</head>
<body>
<header class="topbar">
  <button class="menu-button" aria-label="Menu" aria-expanded="false">☰</button>
  <a class="brand" href="index.html"><img src="../assets/logo-mark.png" alt="" width="28" height="28"><span>Robira</span><span class="brand-docs">Docs</span></a>
  <div class="search">
    <input id="search" type="search" placeholder="Search the docs   ( / )" autocomplete="off" aria-label="Search the docs">
    <div id="search-results" class="search-results" hidden></div>
  </div>
  <a class="site-link" href="../index.html">Website</a>
  <span class="version">v${version}</span>
</header>
<div class="shell">
  <nav class="sidebar" aria-label="Documentation">${navHtml(slug)}</nav>
  <main class="content">
    <article>
      <h1>${escapeHtml(page.title)}</h1>
      ${page.html}
    </article>
    <nav class="pager">
      ${previous ? `<a class="prev" href="${previous.slug}.html"><span>Previous</span>${escapeHtml(previous.title)}</a>` : '<span></span>'}
      ${next ? `<a class="next" href="${next.slug}.html"><span>Next</span>${escapeHtml(next.title)}</a>` : '<span></span>'}
    </nav>
    <footer class="footer">Robira ${version} · Generated ${new Date().toISOString().slice(0, 10)}</footer>
  </main>
  <aside class="toc" aria-label="On this page">${toc.length > 1 ? `<div class="toc-title">On this page</div><ul>${toc.map((entry) => `<li class="d${entry.depth}"><a href="#${entry.id}">${escapeHtml(entry.text)}</a></li>`).join('')}</ul>` : ''}</aside>
</div>
<script src="search-index.js"></script>
<script src="docs.js"></script>
</body>
</html>
`;
}

// ─── Pages ───────────────────────────────────────────────────────────

const plainText = (html) => html.replace(/<a class="anchor"[^>]*>#<\/a>/g, '').replace(/<pre[\s\S]*?<\/pre>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ').trim();

function addMarkdownPage(slug, markdown, extraHtml = '', extraToc = []) {
  const { title, lead } = pageMeta(markdown);
  const { html, toc } = renderMarkdown(markdown);
  pages.set(slug, { slug, title, lead, html: html + extraHtml, toc: [...toc, ...extraToc] });
}

if (!existsSync(sourceDir)) throw new Error('website/docs-src is missing');
const sources = new Map(readdirSync(sourceDir).filter((file) => file.endsWith('.md')).map((file) => [file.replace(/\.md$/, ''), readFileSync(join(sourceDir, file), 'utf8')]));

// Settings: the guide's own text, then every setting from the registry.
function settingsReference() {
  const toc = [];
  const sections = SETTING_CATEGORIES.map((category) => {
    const id = slugify(category);
    toc.push({ id, depth: 2, text: category });
    const rows = Object.entries(SETTING_DEFINITIONS)
      .filter(([, setting]) => setting.category === category)
      .map(([key, setting]) => {
        const value =
          setting.type === 'boolean' ? 'on / off'
          : setting.type === 'number' ? `${setting.min} – ${setting.max}${setting.unit ? ` ${setting.unit}` : ''}`
          : setting.type === 'secret' ? 'secret (encrypted, never shown again)'
          : `text${setting.format === 'emails' ? ' (comma-separated e-mail addresses)' : ''}`;
        const fallback = setting.type === 'boolean' ? (setting.defaultValue ? 'on' : 'off') : setting.type === 'secret' ? '' : String(setting.defaultValue ?? '');
        return `<tr id="${slugify(key)}"><td><strong>${escapeHtml(setting.label)}</strong><br><code>${escapeHtml(key)}</code></td><td>${escapeHtml(value)}</td><td>${fallback ? `<code>${escapeHtml(fallback)}</code>` : ''}</td><td>${escapeHtml(setting.description ?? '')}</td></tr>`;
      })
      .join('\n');
    return `<h2 id="${id}"><a class="anchor" href="#${id}" aria-hidden="true">#</a>${escapeHtml(category)}</h2><div class="table-wrap"><table class="params"><thead><tr><th>Setting</th><th>Value</th><th>Default</th><th>Description</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  });
  return { html: `<h2 id="reference"><a class="anchor" href="#reference" aria-hidden="true">#</a>All settings</h2>${sections.join('\n')}`, toc: [{ id: 'reference', depth: 2, text: 'All settings' }, ...toc] };
}

for (const [slug, markdown] of sources) {
  if (slug === 'settings') {
    const reference = settingsReference();
    addMarkdownPage(slug, markdown, reference.html, reference.toc);
  } else {
    addMarkdownPage(slug, markdown);
  }
}

// Commands: an index, then one page per category.
const examples = architectureExamples();
{
  const blocks = COMMAND_CATEGORIES.map((category) => {
    const names = COMMAND_NAMES.filter((name) => COMMAND_DEFINITIONS[name].category === category);
    const items = names.map((name) => `<li><a href="${commandHref(name)}"><code>${name}</code></a> — ${escapeHtml(COMMAND_DEFINITIONS[name].description.split(/(?<=\.)\s/)[0])}</li>`).join('');
    return `<h2 id="${slugify(category)}"><a class="anchor" href="#${slugify(category)}" aria-hidden="true">#</a><a href="${categorySlug(category)}.html">${escapeHtml(category)}</a></h2><ul class="command-list">${items}</ul>`;
  });
  const intro = `<p class="lead">Every command of the task language, ${COMMAND_NAMES.length} in all, generated from the definitions the editor and the agent use. See <a href="dsl.html">The task language</a> for the syntax.</p>`;
  pages.set('commands', {
    slug: 'commands',
    title: 'Command reference',
    lead: `All ${COMMAND_NAMES.length} Robira commands by category.`,
    html: intro + blocks.join('\n'),
    toc: COMMAND_CATEGORIES.map((category) => ({ id: slugify(category), depth: 2, text: category })),
  });
  for (const category of COMMAND_CATEGORIES) {
    const names = COMMAND_NAMES.filter((name) => COMMAND_DEFINITIONS[name].category === category);
    pages.set(categorySlug(category), {
      slug: categorySlug(category),
      title: `${category} commands`,
      navTitle: category,
      lead: `Reference of the ${category} commands: ${names.join(', ')}.`,
      html: `<p class="lead">${names.map((name) => `<a href="#${name}"><code>${name}</code></a>`).join(' · ')}</p>` + names.map((name) => commandSection(COMMAND_DEFINITIONS[name], examples)).join('\n'),
      toc: names.map((name) => ({ id: name, depth: 2, text: name })),
    });
  }
}

// Every nav entry must exist; guides not in the nav are an error too (they would be unreachable).
const missing = NAV.flatMap((group) => group.pages).filter((slug) => !pages.has(slug));
const orphans = [...pages.keys()].filter((slug) => !NAV.some((group) => group.pages.includes(slug)));
if (missing.length > 0) console.warn(`Pages in the navigation without a source: ${missing.join(', ')}`);
if (orphans.length > 0) throw new Error(`Pages not in the navigation: ${orphans.join(', ')}`);

// ─── Output ──────────────────────────────────────────────────────────

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
for (const slug of pages.keys()) writeFileSync(join(outDir, `${slug}.html`), layout(slug));
for (const asset of ['docs.css', 'docs.js']) copyFileSync(join(sourceDir, 'assets', asset), join(outDir, asset));

// Search: titles, headings and text per page (loaded as a script so the site also works from disk).
const index = [...pages.values()].map((page) => ({
  url: `${page.slug}.html`,
  title: page.title,
  headings: page.toc.map((entry) => ({ id: entry.id, text: entry.text })),
  text: plainText(page.html).slice(0, 15000),
}));
writeFileSync(join(outDir, 'search-index.js'), `window.ROBIRA_SEARCH=${JSON.stringify(index)};\n`);

// Links between pages must resolve.
const broken = [];
const ids = new Map([...pages.values()].map((page) => [page.slug, new Set([...page.html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]))]));
for (const page of pages.values()) {
  for (const match of page.html.matchAll(/href="([^"#:]*?)(?:\.html)?(#[^"]*)?"/g)) {
    const [, file, hash] = match;
    if (file.startsWith('../') || (!file && !hash)) continue;
    const target = file || page.slug;
    if (!pages.has(target)) broken.push(`${page.slug} → ${target}.html`);
    else if (hash && hash.length > 1 && !ids.get(target).has(decodeURIComponent(hash.slice(1)))) broken.push(`${page.slug} → ${target}.html${hash}`);
  }
}
if (broken.length > 0) console.warn(`Broken links:\n  ${broken.join('\n  ')}`);
console.log(`Built ${pages.size} pages into website/docs`);
