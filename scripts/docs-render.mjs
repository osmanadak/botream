// Markdown pieces shared by the documentation site (build-docs-site.mjs) and the PDF installation
// guides (build-install-guide.mjs): pictures from website/docs-src/images and ```figure drawings.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * A picture with its title as the caption. `images/...` is a file in `sourceDir`, linked through
 * `base`; screenshots are taken at twice the screen's pixel density (pnpm docs:shots), so a PNG is
 * shown at half its pixel size. A missing picture is passed to `onMissing`, or stops the build.
 */
export function renderImage({ href, title, text }, { sourceDir, base, lazy = false, onMissing }) {
  const local = href.startsWith('images/');
  let size = '';
  if (local) {
    const file = join(sourceDir, href);
    if (!existsSync(file)) {
      if (!onMissing) throw new Error(`Missing picture ${href} (alt "${text}"); run pnpm docs:shots or fix the name`);
      onMissing(href);
    } else if (href.endsWith('.png')) {
      const png = readFileSync(file);
      size = ` width="${Math.round(png.readUInt32BE(16) / 2)}" height="${Math.round(png.readUInt32BE(20) / 2)}"`;
    }
  }
  const src = local ? base + href : href;
  const img = `<img src="${escapeHtml(src)}" alt="${escapeHtml(text)}"${size}${lazy ? ' loading="lazy"' : ''}>`;
  return `<span class="shot">${img}${title ? `<span class="caption">${escapeHtml(title)}</span>` : ''}</span>`;
}

/**
 * A drawing shared by both languages (website/docs-src/figures/<name>.html, e.g. an installer
 * page), written in a guide as a ```figure block: the name on the first line, the caption after.
 * `{{up}}` in the drawing becomes `base`.
 */
export function renderFigure(text, { sourceDir, base, parseInline }) {
  const [name, ...caption] = text.trim().split('\n');
  const source = join(sourceDir, 'figures', `${name.trim()}.html`);
  if (!existsSync(source)) throw new Error(`Unknown figure ${name.trim()}`);
  const html = readFileSync(source, 'utf8').replace(/\{\{up\}\}/g, base).trim();
  const label = caption.join(' ').trim();
  return `<figure class="figure">${html}${label ? `<figcaption>${parseInline(label)}</figcaption>` : ''}</figure>\n`;
}
