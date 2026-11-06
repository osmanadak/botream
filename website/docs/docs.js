// Botream docs: search over window.BOTREAM_SEARCH, the mobile menu, and the "On this page" highlight.
(() => {
  // Links have no .html (the web server adds it); opened from disk, the files need it.
  const fromDisk = window.location.protocol === 'file:';
  const diskHref = (href) => {
    const match = /^([^#?:]*?)(\/?)([?#].*)?$/.exec(href);
    if (!match || /^[a-z]+:/i.test(href) || /\.[a-z0-9]+$/i.test(match[1])) return href;
    const [, path, slash, rest = ''] = match;
    if (!path && !slash) return href;
    return (path.endsWith('/') || slash || path === '.' || path === '..' || path.endsWith('/.') || path.endsWith('/..') ? path.replace(/\/?$/, '/') + 'index.html' : path + '.html') + rest;
  };
  if (fromDisk) {
    document.addEventListener('click', (event) => {
      const link = event.target.closest('a[href]');
      if (link) link.setAttribute('href', diskHref(link.getAttribute('href')));
    }, true);
  }
  const input = document.getElementById('search');
  const box = document.getElementById('search-results');
  const pages = window.BOTREAM_SEARCH || [];
  let active = -1;

  const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const mark = (text, terms) => {
    let html = escape(text);
    for (const term of terms) html = html.replace(new RegExp(`(^|[^\\p{L}\\p{N}])(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'giu'), '$1<mark>$2</mark>');
    return html;
  };

  // Words match at their start, and hyphens count as spaces: "self heal" finds "Self-healing", not "itself".
  // One character per character, so positions in the folded text are positions in the original (+1).
  const fold = (text) => ' ' + text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ' ');
  const has = (folded, term) => folded.includes(' ' + term);
  const count = (folded, term) => folded.split(' ' + term).length - 1;

  function search(query) {
    const terms = fold(query).split(/\s+/).filter((term) => term.length > 1);
    if (terms.length === 0) return [];
    const results = [];
    for (const page of pages) {
      const title = fold(page.title);
      const text = fold(page.text);
      // A heading that matches every term links to its section.
      const heading = page.headings.find((entry) => terms.every((term) => has(fold(entry.text), term)));
      // Every word, or all but one of several (the docs may say it differently).
      const matched = terms.filter((term) => has(title, term) || has(text, term)).length;
      if (!heading && matched < Math.max(1, terms.length - (terms.length > 2 ? 1 : 0))) continue;
      let score = matched * 20;
      for (const term of terms) {
        if (has(title, term)) score += 10;
        if (heading) score += 6;
        score += Math.min(5, count(text, term));
      }
      const at = text.indexOf(' ' + terms[0]);
      const snippet = at >= 0 ? page.text.slice(Math.max(0, at - 50), at + 110) : page.text.slice(0, 140);
      results.push({ page, heading, snippet, score });
    }
    return results.sort((a, b) => b.score - a.score).slice(0, 12);
  }

  function render() {
    const query = input.value.trim();
    if (!query) {
      box.hidden = true;
      return;
    }
    const terms = fold(query).split(/\s+/).filter((term) => term.length > 1);
    const results = search(query);
    active = -1;
    box.innerHTML = results.length
      ? results
          .map(
            ({ page, heading, snippet }) =>
              `<a href="${page.url}${heading ? `#${heading.id}` : ''}"><div class="r-title">${mark(page.title, terms)}</div>${heading ? `<div class="r-section">${mark(heading.text, terms)}</div>` : ''}<div class="r-snippet">…${mark(snippet, terms)}…</div></a>`,
          )
          .join('')
      : `<div class="empty">${document.documentElement.lang === 'tr' ? 'Sonuç bulunamadı' : 'Nothing found'}</div>`;
    box.hidden = false;
  }

  if (input && box) {
    input.addEventListener('input', render);
    input.addEventListener('focus', render);
    input.addEventListener('keydown', (event) => {
      const links = [...box.querySelectorAll('a')];
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        active = (active + (event.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length;
        links.forEach((link, index) => link.classList.toggle('active', index === active));
      } else if (event.key === 'Enter' && links.length > 0) {
        const link = links[active] || links[0];
        window.location.href = fromDisk ? diskHref(link.getAttribute('href')) : link.href;
      } else if (event.key === 'Escape') {
        box.hidden = true;
        input.blur();
      }
    });
    document.addEventListener('click', (event) => {
      if (!event.target.closest('.search')) box.hidden = true;
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === '/' && document.activeElement !== input) {
        event.preventDefault();
        input.focus();
      }
    });
  }

  // Mobile menu: the button opens it; a link, Escape or a tap outside closes it.
  const menu = document.querySelector('.menu-button');
  const setMenu = (open) => {
    document.body.classList.toggle('nav-open', open);
    menu?.setAttribute('aria-expanded', String(open));
  };
  menu?.addEventListener('click', () => setMenu(!document.body.classList.contains('nav-open')));
  document.querySelector('.sidebar')?.addEventListener('click', (event) => {
    if (event.target.closest('a')) setMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.body.classList.contains('nav-open')) {
      setMenu(false);
      menu?.focus();
    }
  });
  document.addEventListener('click', (event) => {
    if (document.body.classList.contains('nav-open') && !event.target.closest('.sidebar, .menu-button')) setMenu(false);
  });
  // Menu sections: the current page's section stays open; what the reader opens or closes is kept between pages.
  const sidebar = document.querySelector('.sidebar');
  const NAV_KEY = 'botream-docs-nav';
  let navState = {};
  try { navState = JSON.parse(localStorage.getItem(NAV_KEY)) || {}; } catch { /* private mode */ }
  for (const section of sidebar?.querySelectorAll('details') ?? []) {
    const key = section.dataset.nav;
    if (key in navState && !section.querySelector('[aria-current="page"]')) section.open = navState[key];
    section.querySelector('summary').addEventListener('click', () => {
      navState[key] = !section.open;
      try { localStorage.setItem(NAV_KEY, JSON.stringify(navState)); } catch { /* private mode */ }
    });
  }

  // The current page in view in the menu (only the menu scrolls, not the page).
  const current = sidebar?.querySelector('[aria-current="page"]');
  if (sidebar && current) sidebar.scrollTop = current.offsetTop - sidebar.clientHeight / 2;

  // "On this page": the section in view.
  const links = [...document.querySelectorAll('.toc a')];
  const targets = links.map((link) => document.getElementById(decodeURIComponent(link.hash.slice(1)))).filter(Boolean);
  if (targets.length > 0 && 'IntersectionObserver' in window) {
    const visible = new Set();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) entry.isIntersecting ? visible.add(entry.target) : visible.delete(entry.target);
        const current = targets.find((target) => visible.has(target));
        if (!current) return;
        links.forEach((link) => link.classList.toggle('active', link.hash === `#${current.id}`));
      },
      { rootMargin: '-70px 0px -65% 0px' },
    );
    targets.forEach((target) => observer.observe(target));
  }
})();
