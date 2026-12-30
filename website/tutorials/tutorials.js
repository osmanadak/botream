// The Tutorials page: plays the lessons of lessons.js in order and keeps the visitor's progress in
// localStorage ('botream-tutorials'): { last, autoplay, speed, lessons: { <slug>: { t, done } } },
// t being the second to continue from. Nothing is sent to the server.
(() => {
  const TEXTS = {
    en: {
      title: 'Learn Botream step by step', lead: 'Follow the lessons in order, or open the one you need. Your progress is saved in this browser.',
      'nav.how': 'How it works', 'nav.features': 'Features', 'nav.download': 'Download', 'nav.docs': 'Docs', 'nav.tutorials': 'Tutorials', site: 'Botream Tutorials', privacy: 'Privacy policy', menu: 'Menu', lessons: 'Lessons',
      pageTitle: 'Botream Tutorials — learn RPA step by step',
      count: (done, all) => `${done} of ${all} lessons completed`, left: (time) => `${time} left`, hours: 'h', minutes: 'min',
      start: 'Start with lesson 1', continue: (n, title) => `Continue: ${n}. ${title}`, again: 'Watch again from lesson 1',
      resume: (time) => `Continue from ${time}`, restart: 'Start from the beginning',
      upNext: 'Next lesson', upNextIn: (s) => `Next lesson in ${s} s`, playNext: 'Play next lesson', stay: 'Stay here',
      previous: '← Previous', next: 'Next →', autoplay: 'Play the next lesson automatically', speed: 'Speed',
      place: (n, all, section) => `${section} · Lesson ${n} of ${all}`, mark: 'Mark as completed', unmark: '✓ Completed · mark as not watched',
      read: 'Read this in the documentation', chapters: 'Chapters', reset: 'Reset my progress', resetAsk: 'Delete your progress in all lessons?',
      completed: 'completed', watched: (p) => `${p}% watched`, failed: 'This video could not be loaded. Check your connection and try again.',
    },
    tr: {
      title: "Botream'i adım adım öğrenin", lead: 'Dersleri sırayla izleyin ya da ihtiyacınız olanı açın. İlerlemeniz bu tarayıcıda saklanır. Videoların anlatımı İngilizcedir.',
      'nav.how': 'Nasıl çalışır', 'nav.features': 'Özellikler', 'nav.download': 'İndir', 'nav.docs': 'Dokümantasyon', 'nav.tutorials': 'Dersler', site: 'Botream Dersleri', privacy: 'Gizlilik politikası', menu: 'Menü', lessons: 'Dersler',
      pageTitle: 'Botream Dersleri — adım adım RPA eğitimi',
      count: (done, all) => `${all} dersin ${done} tanesi tamamlandı`, left: (time) => `${time} kaldı`, hours: 'sa', minutes: 'dk',
      start: '1. dersle başlayın', continue: (n, title) => `Devam edin: ${n}. ${title}`, again: '1. dersten yeniden izleyin',
      resume: (time) => `${time} konumundan devam edin`, restart: 'Baştan başlayın',
      upNext: 'Sonraki ders', upNextIn: (s) => `Sonraki ders ${s} sn sonra`, playNext: 'Sonraki dersi oynat', stay: 'Burada kal',
      previous: '← Önceki', next: 'Sonraki →', autoplay: 'Sonraki dersi otomatik oynat', speed: 'Hız',
      place: (n, all, section) => `${section} · Ders ${n} / ${all}`, mark: 'Tamamlandı olarak işaretle', unmark: '✓ Tamamlandı · izlenmedi yap',
      read: 'Dokümantasyonda okuyun', chapters: 'Bölümler', reset: 'İlerlememi sıfırla', resetAsk: 'Tüm derslerdeki ilerlemeniz silinsin mi?',
      completed: 'tamamlandı', watched: (p) => `%${p} izlendi`, failed: 'Video yüklenemedi. Bağlantınızı kontrol edip yeniden deneyin.',
    },
  };
  const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  /** The closing card of a video: a lesson counts as watched from here on. */
  const CLOSING_SECONDS = 10;
  const SAVE_EVERY_MS = 3000;
  const COUNTDOWN_SECONDS = 8;

  const $ = (id) => document.getElementById(id);
  const sections = window.BOTREAM_TUTORIALS ?? [];
  const lessons = sections.flatMap((section) => section.lessons.map((lesson) => ({ ...lesson, section })));
  lessons.forEach((lesson, index) => { lesson.index = index; });
  const bySlug = new Map(lessons.map((lesson) => [lesson.slug, lesson]));
  const video = $('video');

  // ── Progress ──
  const KEY = 'botream-tutorials';
  /** Without localStorage (blocked, private mode) the progress lasts until the page is closed. */
  let memory = {};
  function readStore() {
    let stored = memory;
    try { stored = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { /* blocked, or not our data */ }
    if (typeof stored !== 'object' || Array.isArray(stored)) stored = {};
    if (typeof stored.lessons !== 'object' || stored.lessons === null) stored.lessons = {};
    return stored;
  }
  /** Reads before writing, so another tab's progress in other lessons is kept. */
  function updateStore(change) {
    const store = readStore();
    change(store);
    memory = store;
    try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* blocked or full */ }
  }
  const progressOf = (store, lesson) => {
    const entry = store.lessons[lesson.slug] ?? {};
    const t = Number.isFinite(entry.t) ? Math.min(Math.max(entry.t, 0), lesson.duration) : 0;
    return { t, done: entry.done === true, part: entry.done === true ? 1 : t / lesson.duration };
  };

  // ── Language (shared with the landing page) ──
  let lang = null;
  try { lang = localStorage.getItem('botream-lang'); } catch { /* private mode */ }
  if (lang !== 'tr' && lang !== 'en') lang = navigator.language?.toLowerCase().startsWith('tr') ? 'tr' : 'en';
  const text = (key, ...values) => (typeof TEXTS[lang][key] === 'function' ? TEXTS[lang][key](...values) : TEXTS[lang][key]);

  const clock = (value) => {
    const s = Math.floor(value);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const length = (value) => {
    const minutes = Math.ceil(value / 60);
    const hours = Math.floor(minutes / 60);
    return [hours ? `${hours} ${text('hours')}` : '', minutes % 60 || !hours ? `${minutes % 60} ${text('minutes')}` : ''].filter(Boolean).join(' ');
  };

  // ── The current lesson ──
  let current = null;
  /** True once the saved position is set: before that the player's 0:00 must not replace it. */
  let ready = false;
  let startAt = 0;
  let savedAt = 0;
  let countdown = null;

  function save() {
    if (!current || !ready) return;
    savedAt = Date.now();
    const { slug, duration } = current;
    const t = Math.floor(video.currentTime);
    // A lesson that was only opened has no progress.
    if (t === 0 && !readStore().lessons[slug]) return;
    updateStore((store) => {
      const finished = t >= duration - CLOSING_SECONDS;
      const done = finished || store.lessons[slug]?.done === true;
      // A finished lesson starts from the beginning the next time.
      store.lessons[slug] = { t: finished ? 0 : t, ...(done ? { done } : {}) };
    });
    renderProgress();
  }

  function hideUpNext() {
    clearInterval(countdown);
    countdown = null;
    $('upnext').hidden = true;
  }

  function open(lesson, { play = false, at = null } = {}) {
    save();
    ready = false;
    hideUpNext();
    const store = readStore();
    startAt = at ?? progressOf(store, lesson).t;
    current = lesson;
    if (store.last !== lesson.slug) updateStore((next) => { next.last = lesson.slug; });
    $('failed').hidden = true;
    video.poster = `media/${lesson.file}.jpg?v=${lesson.version}`;
    video.src = `media/${lesson.file}.mp4?v=${lesson.version}`;
    renderLesson();
    renderProgress();
    showInList();
    const resumable = !play && startAt >= 5;
    $('resume').hidden = !resumable;
    $('resume-go').textContent = text('resume', clock(startAt));
    if (play) start();
  }

  /** Browsers may refuse to play without a click; the controls are there then. */
  function start() {
    $('resume').hidden = true;
    video.play().catch(() => {});
  }

  function go(lesson, options) {
    // The address names the lesson, so it can be shared and Back works.
    if (location.hash !== `#${lesson.slug}`) history.pushState(null, '', `#${lesson.slug}`);
    open(lesson, options);
  }

  /** Shows the whole player when it is scrolled out of view (or under the menu). */
  const showPlayer = () => document.querySelector('.player').scrollIntoView({ block: 'nearest' });

  const neighbour = (step) => lessons[current.index + step];

  function seek(seconds) {
    if (ready) video.currentTime = seconds;
    else startAt = seconds;
    start();
  }

  // ── Drawing ──
  function renderLesson() {
    const lesson = current;
    $('lesson-place').textContent = text('place', lesson.index + 1, lessons.length, lesson.section.title[lang]);
    $('lesson-title').textContent = lesson.title[lang];
    $('lesson-about').textContent = lesson.about[lang];
    $('lesson-docs').href = `../docs/${lang === 'tr' ? 'tr/' : ''}${lesson.docs}`;
    video.setAttribute('aria-label', lesson.title[lang]);
    document.title = `${lesson.title[lang]} · ${text('site')}`;
    $('previous').disabled = !neighbour(-1);
    $('next').disabled = !neighbour(1);
    $('previous').title = neighbour(-1)?.title[lang] ?? '';
    $('next').title = neighbour(1)?.title[lang] ?? '';
    $('chapters').replaceChildren(...lesson.chapters.map(([seconds, title]) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      const time = document.createElement('time');
      button.type = 'button';
      button.lang = 'en';
      time.textContent = clock(seconds);
      button.append(time, title);
      button.addEventListener('click', () => { hideUpNext(); seek(seconds); showPlayer(); });
      item.append(button);
      return item;
    }));
    renderChapter();
  }

  function renderChapter() {
    const now = ready ? video.currentTime : startAt;
    let active = 0;
    current.chapters.forEach(([seconds], index) => { if (now >= seconds) active = index; });
    [...$('chapters').children].forEach((item, index) => {
      if (index === active) item.firstChild.setAttribute('aria-current', 'true');
      else item.firstChild.removeAttribute('aria-current');
    });
  }

  /** The list is drawn once per language; renderProgress fills in what changes. */
  function renderList() {
    $('lessons').replaceChildren(...sections.map((section, group) => {
      const block = document.createElement('section');
      const title = document.createElement('div');
      const count = document.createElement('span');
      title.className = 'group-title';
      count.dataset.group = String(group);
      title.append(section.title[lang], count);
      const list = document.createElement('ol');
      for (const { slug } of section.lessons) {
        const lesson = bySlug.get(slug);
        const item = document.createElement('li');
        const link = document.createElement('a');
        const ring = document.createElement('span');
        const name = document.createElement('span');
        const time = document.createElement('time');
        link.href = `#${slug}`;
        link.dataset.lesson = slug;
        ring.className = 'ring';
        name.textContent = lesson.title[lang];
        time.textContent = clock(lesson.duration);
        link.append(ring, name, time);
        link.addEventListener('click', (event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey) return;
          event.preventDefault();
          go(lesson, { play: true });
          showPlayer();
        });
        item.append(link);
        list.append(item);
      }
      block.append(title, list);
      return block;
    }));
  }

  /** The lesson the Continue button opens: the last one, or the first unfinished one after it. */
  function continueWith(store) {
    const last = bySlug.get(store.last);
    if (last && !progressOf(store, last).done) return last;
    const from = last ? last.index + 1 : 0;
    return [...lessons.slice(from), ...lessons.slice(0, from)].find((lesson) => !progressOf(store, lesson).done) ?? null;
  }

  function renderProgress() {
    const store = readStore();
    let done = 0;
    let total = 0;
    let watched = 0;
    sections.forEach((section, group) => {
      const finished = section.lessons.filter((lesson) => progressOf(store, lesson).done).length;
      document.querySelector(`[data-group="${group}"]`).textContent = `${finished} / ${section.lessons.length}`;
    });
    for (const link of document.querySelectorAll('[data-lesson]')) {
      const lesson = bySlug.get(link.dataset.lesson);
      const progress = progressOf(store, lesson);
      const percent = Math.round(progress.part * 100);
      const ring = link.firstChild;
      if (progress.done) done++;
      total += lesson.duration;
      watched += lesson.duration * progress.part;
      ring.classList.toggle('done', progress.done);
      ring.style.setProperty('--p', String(percent));
      if (progress.done) ring.innerHTML = CHECK;
      else ring.textContent = String(lesson.index + 1);
      if (lesson === current) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
      const state = progress.done ? text('completed') : percent > 0 ? text('watched', percent) : '';
      link.setAttribute('aria-label', [`${lesson.index + 1}. ${lesson.title[lang]}`, clock(lesson.duration), state].filter(Boolean).join(', '));
    }
    const percent = total ? Math.round((watched / total) * 100) : 0;
    $('overall-count').textContent = text('count', done, lessons.length);
    $('overall-left').textContent = done < lessons.length ? text('left', length(total - watched)) : '';
    $('overall-bar').style.width = `${percent}%`;
    $('overall-bar').parentElement.setAttribute('aria-valuenow', String(percent));
    const target = continueWith(store);
    const fresh = Object.keys(store.lessons).length === 0;
    $('continue').textContent = !target ? text('again') : fresh ? text('start') : text('continue', target.index + 1, target.title[lang]);
    if (current) $('mark').textContent = progressOf(store, current).done ? text('unmark') : text('mark');
  }

  /** Scrolls the list (never the page) to the current lesson. */
  function showInList() {
    const box = $('lessons');
    const link = box.querySelector('[aria-current]');
    if (link && box.scrollHeight > box.clientHeight) box.scrollTop = link.offsetTop - box.clientHeight / 3;
  }

  function setLanguage(next) {
    lang = next;
    document.documentElement.lang = lang;
    document.title = text('pageTitle');
    for (const node of document.querySelectorAll('[data-t]')) node.textContent = text(node.dataset.t);
    for (const button of document.querySelectorAll('[data-lang]')) {
      button.classList.toggle('on', button.dataset.lang === lang);
      button.setAttribute('aria-pressed', String(button.dataset.lang === lang));
    }
    document.querySelector('[data-docs-link]').href = lang === 'en' ? '../docs/' : '../docs/tr/';
    document.querySelector('.nav-toggle').setAttribute('aria-label', text('menu'));
    document.querySelector('.lessons').setAttribute('aria-label', text('lessons'));
    $('previous').textContent = text('previous');
    $('next').textContent = text('next');
    renderList();
    if (current) {
      renderLesson();
      $('resume-go').textContent = text('resume', clock(startAt));
      if (!$('upnext').hidden) { $('upnext-label').textContent = text('upNext'); $('upnext-title').textContent = neighbour(1)?.title[lang] ?? ''; }
    }
    renderProgress();
    showInList();
    try { localStorage.setItem('botream-lang', lang); } catch { /* private mode */ }
  }

  // ── The player ──
  video.addEventListener('loadedmetadata', () => {
    if (startAt > 0) video.currentTime = Math.min(startAt, video.duration - 1);
    video.playbackRate = Number($('speed').value);
    ready = true;
  });
  video.addEventListener('timeupdate', () => {
    if (!ready) return;
    renderChapter();
    if (!video.paused && Date.now() - savedAt > SAVE_EVERY_MS) save();
  });
  video.addEventListener('play', () => { $('resume').hidden = true; hideUpNext(); });
  video.addEventListener('pause', save);
  // Setting the saved position also ends in "seeked": that is not a new position of the visitor.
  video.addEventListener('seeked', () => { if (Math.abs(video.currentTime - startAt) > 1) save(); });
  video.addEventListener('error', () => { if (video.getAttribute('src')) { $('failed').hidden = false; $('resume').hidden = true; } });
  video.addEventListener('ended', () => {
    save();
    const next = neighbour(1);
    if (!next) return;
    $('upnext-title').textContent = next.title[lang];
    $('upnext-label').textContent = text('upNext');
    $('upnext').hidden = false;
    if (!$('autoplay').checked) return;
    let left = COUNTDOWN_SECONDS;
    $('upnext-label').textContent = text('upNextIn', left);
    countdown = setInterval(() => {
      left--;
      if (left <= 0) go(next, { play: true, at: 0 });
      else $('upnext-label').textContent = text('upNextIn', left);
    }, 1000);
  });

  $('resume-go').addEventListener('click', start);
  $('resume-restart').addEventListener('click', () => seek(0));
  $('upnext-go').addEventListener('click', () => go(neighbour(1), { play: true, at: 0 }));
  $('upnext-cancel').addEventListener('click', hideUpNext);
  $('previous').addEventListener('click', () => go(neighbour(-1), { play: true }));
  $('next').addEventListener('click', () => go(neighbour(1), { play: true }));
  $('continue').addEventListener('click', () => {
    const target = continueWith(readStore());
    if (target && target === current) start();
    else go(target ?? lessons[0], { play: true });
    showPlayer();
  });
  $('mark').addEventListener('click', () => {
    updateStore((store) => {
      if (store.lessons[current.slug]?.done) delete store.lessons[current.slug];
      else store.lessons[current.slug] = { t: 0, done: true };
    });
    renderProgress();
  });
  $('reset').addEventListener('click', () => {
    if (!window.confirm(text('resetAsk'))) return;
    video.pause();
    updateStore((store) => { store.lessons = {}; delete store.last; });
    ready = false;
    current = null;
    go(lessons[0], { at: 0 });
  });

  const settings = readStore();
  $('autoplay').checked = settings.autoplay !== false;
  $('speed').value = [...$('speed').options].some((option) => option.value === String(settings.speed)) ? String(settings.speed) : '1';
  $('autoplay').addEventListener('change', () => {
    updateStore((store) => { store.autoplay = $('autoplay').checked; });
    if (!$('autoplay').checked && countdown) { clearInterval(countdown); countdown = null; $('upnext-label').textContent = text('upNext'); }
  });
  $('speed').addEventListener('change', () => {
    video.playbackRate = Number($('speed').value);
    updateStore((store) => { store.speed = Number($('speed').value); });
  });

  // The position is also saved when the page is left or hidden (phones do not always say "pause").
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.hidden && !video.paused) save(); });
  window.addEventListener('storage', (event) => { if (event.key === KEY || event.key === null) renderProgress(); });
  const fromAddress = () => bySlug.get(location.hash.slice(1));
  window.addEventListener('popstate', () => {
    const lesson = fromAddress() ?? lessons[0];
    if (lesson !== current) open(lesson);
  });

  // ── The menu on phones ──
  const nav = document.querySelector('header.nav');
  const toggle = document.querySelector('.nav-toggle');
  const setMenu = (opened) => { nav.classList.toggle('open', opened); toggle.setAttribute('aria-expanded', String(opened)); };
  toggle.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setMenu(false); });
  document.addEventListener('click', (event) => { if (!nav.contains(event.target)) setMenu(false); });

  $('year').textContent = String(new Date().getFullYear());
  for (const button of document.querySelectorAll('[data-lang]')) button.addEventListener('click', () => setLanguage(button.dataset.lang));
  setLanguage(lang);
  open(fromAddress() ?? continueWith(settings) ?? lessons[0]);
})();
