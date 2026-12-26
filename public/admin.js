// Portfolio editor. Plain JavaScript, no build step.
// All user text is inserted with textContent / DOM properties (never innerHTML), so content can't inject script here.
(function () {
  'use strict';

  const CSRF = document.querySelector('meta[name="csrf-token"]').content;
  let csrf = CSRF;
  const app = document.getElementById('app');

  // ---------- tiny DOM helper ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid === null || kid === undefined || kid === false) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  // ---------- API ----------
  async function api(method, url, body, isForm) {
    const opts = { method, headers: { 'X-CSRF-Token': csrf }, credentials: 'same-origin' };
    if (body !== undefined) {
      if (isForm) opts.body = body;
      else { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    }
    const res = await fetch('/admin/api' + url, opts);
    if (res.status === 401) { location.href = '/admin/login'; throw new Error('Signed out'); }
    let data = null;
    try { data = await res.json(); } catch (e) { /* empty */ }
    if (!res.ok) { const err = new Error((data && data.error) || 'Request failed (' + res.status + ')'); err.status = res.status; throw err; }
    return data;
  }

  // ---------- state ----------
  const S = {
    content: null, serverContent: null, schema: null, rev: 0, dirty: false, publishedAt: null, unread: 0,
    view: { section: 'pages', id: null },
    saving: false, pending: false, error: null, conflict: false,
  };

  function rid(prefix) {
    const b = new Uint8Array(6); crypto.getRandomValues(b);
    return prefix + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }
  function slugify(s) {
    return String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  }
  const clone = (x) => JSON.parse(JSON.stringify(x));

  // ---------- saving ----------
  let saveTimer = null;
  function changed() {
    S.pending = true;
    S.dirty = true;
    renderStatus();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 700);
  }
  async function save() {
    clearTimeout(saveTimer);
    if (!S.pending || S.conflict) return;
    if (S.saving) { saveTimer = setTimeout(save, 300); return; }
    S.saving = true; S.pending = false; S.error = null; renderStatus();
    try {
      const r = await api('PUT', '/site', { rev: S.rev, content: S.content });
      S.rev = r.rev; S.dirty = r.dirty; S.serverContent = r.content; S.publishedAt = r.publishedAt;
    } catch (e) {
      S.error = e.message; S.pending = true;
      if (e.status === 409) S.conflict = true;
    } finally {
      S.saving = false; renderStatus();
    }
  }
  async function flush() {
    if (S.pending) await save();
    while (S.saving) await new Promise((r) => setTimeout(r, 100));
    if (S.error) throw new Error(S.error);
  }
  function applyState(r) {
    S.rev = r.rev; S.dirty = r.dirty; S.content = clone(r.content); S.serverContent = r.content; S.publishedAt = r.publishedAt;
  }
  window.addEventListener('beforeunload', (e) => { if (S.pending || S.saving) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- toast + dialogs ----------
  function toast(msg, kind) {
    const t = h('div', { class: 'toast ' + (kind || ''), role: 'status', text: msg });
    document.body.append(t);
    setTimeout(() => t.classList.add('out'), 2600);
    setTimeout(() => t.remove(), 3000);
  }
  function modal(title, body, actions) {
    return new Promise((resolve) => {
      const prev = document.activeElement;
      const close = (v) => { back.remove(); document.removeEventListener('keydown', onKey); if (prev && prev.focus) prev.focus(); resolve(v); };
      const onKey = (e) => { if (e.key === 'Escape') close(null); };
      const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('h2', { text: title }), body,
        h('div', { class: 'modal-actions' }, actions.map((a) => h('button', { class: 'btn ' + (a.kind || ''), type: 'button', text: a.label, onclick: () => close(a.value) }))));
      const back = h('div', { class: 'modal-back', onclick: (e) => { if (e.target === back) close(null); } }, box);
      document.body.append(back);
      document.addEventListener('keydown', onKey);
      (box.querySelector('.btn.primary, .btn.danger') || box.querySelector('button')).focus();
    });
  }
  const confirmDialog = (title, msg, label, danger) =>
    modal(title, h('p', { text: msg }), [{ label: 'Cancel', value: false }, { label: label || 'OK', value: true, kind: danger ? 'danger' : 'primary' }]);

  // ---------- shell ----------
  let statusEl, publishBtn, mainEl, navEl, pushBtn;
  function renderShell() {
    app.textContent = '';
    statusEl = h('span', { class: 'status', 'aria-live': 'polite' });
    publishBtn = h('button', { class: 'btn primary', type: 'button', onclick: publish, text: 'Publish' });
    pushBtn = S.git && S.git.enabled ? h('button', { class: 'btn', type: 'button', onclick: pushLive, text: 'Push to GitHub', title: 'Send the published site to GitHub Pages' }) : null;
    const logout = h('form', { method: 'post', action: '/admin/logout', class: 'inline' },
      h('input', { type: 'hidden', name: '_csrf', value: csrf }), h('button', { class: 'btn ghost', type: 'submit', text: 'Sign out' }));
    const top = h('header', { class: 'topbar' },
      h('a', { class: 'logo', href: '/admin', text: '← Back to the editor' }), statusEl,
      h('div', { class: 'top-actions' },
        h('a', { class: 'btn ghost', href: '/', target: '_blank', rel: 'noopener', text: 'View live site' }),
        h('button', { class: 'btn', type: 'button', text: 'Preview draft', onclick: openPreview }),
        publishBtn, pushBtn, logout));
    navEl = h('nav', { class: 'side', 'aria-label': 'Editor sections' });
    mainEl = h('main', { class: 'panel', id: 'panel', tabindex: '-1' });
    app.append(top, h('div', { class: 'body' }, navEl, mainEl));
    renderNav(); renderStatus(); renderMain();
  }

  const SECTIONS = [
    ['pages', 'Pages'], ['projects', 'Projects'], ['design', 'Design'], ['settings', 'Site settings'],
    ['media', 'Media'], ['messages', 'Messages'], ['versions', 'Versions'],
  ];
  function renderNav() {
    navEl.textContent = '';
    navEl.append(h('ul', null, SECTIONS.map(([k, label]) => h('li', null,
      h('button', { type: 'button', class: S.view.section === k ? 'active' : '', 'aria-current': S.view.section === k ? 'page' : null, onclick: () => go(k) },
        label, k === 'messages' && S.unread ? h('span', { class: 'badge', text: String(S.unread) }) : null)))));
  }
  function go(section, id) {
    // Re-sync to the server's cleaned copy when nothing is waiting to be saved.
    if (!S.pending && !S.saving && S.serverContent) S.content = clone(S.serverContent);
    S.view = { section, id: id || null };
    renderNav(); renderMain();
    mainEl.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  function renderStatus() {
    if (!statusEl) return;
    let text; let cls = 'status';
    if (S.conflict) { text = 'Changed in another tab. Reload to continue.'; cls += ' err'; }
    else if (S.error) { text = 'Not saved: ' + S.error; cls += ' err'; }
    else if (S.saving || S.pending) text = 'Saving…';
    else if (S.dirty) { text = 'Draft saved · unpublished changes'; cls += ' warn'; }
    else text = S.publishedAt ? 'All changes are live' : 'Not published yet';
    statusEl.className = cls; statusEl.textContent = text;
    publishBtn.disabled = S.conflict || (!S.dirty && !!S.publishedAt);
    if (pushBtn) { pushBtn.disabled = !S.git.pending; pushBtn.textContent = S.git.pending ? 'Push to GitHub' : 'GitHub up to date'; }
  }

  async function refreshGit() {
    try { S.git = await api('GET', '/git'); } catch (e) { S.git = { enabled: false }; }
    renderStatus();
  }
  async function pushLive() {
    pushBtn.disabled = true; pushBtn.textContent = 'Pushing…';
    try {
      await api('POST', '/git/push');
      toast('Pushed. GitHub Pages updates in about a minute.', 'ok');
    } catch (e) { toast(e.message, 'err'); }
    await refreshGit();
  }

  async function publish() {
    publishBtn.disabled = true;
    try {
      await flush();
      const ok = await confirmDialog('Publish changes?', 'Your draft will replace what visitors currently see.', 'Publish');
      if (!ok) { renderStatus(); return; }
      applyState(await api('POST', '/publish'));
      if (S.git && S.git.enabled) {
        await refreshGit();
        toast('Published. Press "Push to GitHub" to update the live site.', 'ok');
      } else toast('Published. Your changes are live.', 'ok');
    } catch (e) { toast(e.message, 'err'); }
    renderStatus();
    if (S.view.section === 'versions') renderMain();
  }

  function currentPreviewPath() {
    const v = S.view;
    if (v.section === 'pages' && v.id) {
      const p = S.content.pages.find((x) => x.id === v.id);
      if (p) return '/' + p.slug;
    }
    if (v.section === 'projects' && v.id) {
      const p = S.content.projects.find((x) => x.id === v.id);
      if (p) return '/work/' + slugify(p.slug || p.title);
    }
    return '';
  }
  async function openPreview() {
    const w = window.open('about:blank', '_blank');
    try { await flush(); } catch (e) { toast(e.message, 'err'); }
    if (w) { w.opener = null; w.location = '/admin/preview' + currentPreviewPath(); }
  }

  // ---------- generic field builders ----------
  function field(label, input, help) {
    return h('label', { class: 'field' }, h('span', { class: 'label', text: label }), input, help ? h('span', { class: 'help', text: help }) : null);
  }
  function textInput(obj, key, opts) {
    opts = opts || {};
    const tag = opts.multiline ? 'textarea' : 'input';
    const el = h(tag, { type: opts.multiline ? null : (opts.type || 'text'), value: obj[key] == null ? '' : obj[key], maxlength: opts.max || null, rows: opts.multiline ? (opts.rows || 6) : null, placeholder: opts.placeholder || null, spellcheck: opts.spellcheck === false ? 'false' : null });
    el.addEventListener('input', () => { obj[key] = el.value; if (opts.onInput) opts.onInput(el.value); changed(); });
    if (opts.onBlur) el.addEventListener('blur', () => opts.onBlur(el));
    return el;
  }
  function selectInput(obj, key, options, labels, onChange) {
    const el = h('select', null, options.map((o, i) => h('option', { value: o, text: labels ? labels[i] : o })));
    el.value = obj[key];
    el.addEventListener('change', () => { obj[key] = el.value; changed(); if (onChange) onChange(); });
    return el;
  }
  function checkInput(obj, key, label, onChange) {
    const el = h('input', { type: 'checkbox', checked: !!obj[key] });
    el.addEventListener('change', () => { obj[key] = el.checked; changed(); if (onChange) onChange(); });
    return h('label', { class: 'check' }, el, h('span', { text: label }));
  }
  function mediaInput(obj, key, label) {
    const wrap = h('div', { class: 'field media-field' });
    function draw() {
      wrap.textContent = '';
      wrap.append(h('span', { class: 'label', text: label }));
      if (obj[key]) wrap.append(h('img', { class: 'thumb', src: '/media/' + encodeURIComponent(obj[key]), alt: '' }));
      wrap.append(h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn small', text: obj[key] ? 'Change image' : 'Choose image', onclick: async () => {
          const name = await pickMedia();
          if (name) { obj[key] = name; changed(); draw(); }
        } }),
        obj[key] ? h('button', { type: 'button', class: 'btn small ghost', text: 'Remove', onclick: () => { obj[key] = ''; changed(); draw(); } }) : null));
    }
    draw();
    return wrap;
  }
  function mediaListInput(obj, key, label) {
    if (!Array.isArray(obj[key])) obj[key] = [];
    const list = obj[key];
    const wrap = h('div', { class: 'field media-list span-all' });
    function draw() {
      wrap.textContent = '';
      wrap.append(h('span', { class: 'label', text: label + ' (' + list.length + ')' }));
      const ul = h('ul', { class: 'ml-items' });
      list.forEach((im, i) => ul.append(h('li', null,
        h('img', { src: '/media/' + encodeURIComponent(im.src), alt: '' }),
        h('input', { value: im.alt || '', placeholder: 'Alt text', maxlength: 300, 'aria-label': 'Alt text for image ' + (i + 1), oninput: (e) => { im.alt = e.target.value; changed(); } }),
        h('div', { class: 'tools' }, moveBtns(list, i, draw, 'image'),
          h('button', { type: 'button', class: 'icon danger', 'aria-label': 'Remove image', text: '✕', onclick: () => { list.splice(i, 1); changed(); draw(); } })))));
      wrap.append(ul, h('button', { type: 'button', class: 'btn small', text: '+ Add image', onclick: async () => {
        const name = await pickMedia();
        if (name) { list.push({ src: name, alt: '' }); changed(); draw(); }
      } }));
    }
    draw();
    return wrap;
  }
  function moveBtns(list, i, redraw, noun) {
    return [
      h('button', { type: 'button', class: 'icon', title: 'Move up', 'aria-label': 'Move ' + noun + ' up', disabled: i === 0, text: '↑', onclick: () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; changed(); redraw(); } }),
      h('button', { type: 'button', class: 'icon', title: 'Move down', 'aria-label': 'Move ' + noun + ' down', disabled: i === list.length - 1, text: '↓', onclick: () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; changed(); redraw(); } }),
    ];
  }

  // ---------- block editor ----------
  function newBlock(type) {
    const b = { id: rid('b'), type };
    for (const [k, f] of Object.entries(S.schema[type].fields)) {
      b[k] = f.default !== undefined ? f.default : (f.type === 'enum' ? f.options[0] : f.type === 'bool' ? false : f.type === 'number' ? 0 : f.type === 'mediaList' ? [] : '');
    }
    return b;
  }
  function blockEditor(blocks) {
    const box = h('div', { class: 'blocks' });
    function draw(focusId) {
      box.textContent = '';
      if (!blocks.length) box.append(h('p', { class: 'empty', text: 'No blocks yet. Add one below.' }));
      blocks.forEach((b, i) => {
        const def = S.schema[b.type];
        if (!def) return;
        const fields = Object.entries(def.fields).map(([k, f]) => {
          if (f.type === 'enum') return field(f.label, selectInput(b, k, f.options, f.labels));
          if (f.type === 'bool') return checkInput(b, k, f.label);
          if (f.type === 'media') return mediaInput(b, k, f.label);
          if (f.type === 'mediaList') return mediaListInput(b, k, f.label);
          if (f.type === 'number') return field(f.label, textInput(b, k, { type: 'number' }));
          if (f.type === 'text') return field(f.label, textInput(b, k, { multiline: true, max: f.max }), f.help);
          if (f.type === 'url') return field(f.label, textInput(b, k, { max: 500, placeholder: 'https://…', spellcheck: false }));
          return field(f.label, textInput(b, k, { max: f.max }), f.help);
        });
        if (b.type === 'contactForm') {
          const on = !!(S.content.settings.formEndpoint || '').trim();
          fields.unshift(h('p', { class: 'help span-all' }, on ? 'Live site: the form sends to your form service. ' : 'Live site: hidden until you connect a form service. ',
            h('button', { type: 'button', class: 'link strong', text: 'Contact form settings', onclick: () => { go('settings'); const el = document.getElementById('contact-form-setup'); if (el) el.scrollIntoView(); } })));
        }
        const card = h('div', { class: 'block-card', 'data-id': b.id },
          h('div', { class: 'block-head' },
            h('span', { class: 'block-type', text: def.label }),
            h('div', { class: 'tools' },
              moveBtns(blocks, i, () => draw(b.id), 'block'),
              h('button', { type: 'button', class: 'icon', title: 'Duplicate', 'aria-label': 'Duplicate block', text: '⧉', onclick: () => { const c = clone(b); c.id = rid('b'); blocks.splice(i + 1, 0, c); changed(); draw(c.id); } }),
              h('button', { type: 'button', class: 'icon danger', title: 'Delete', 'aria-label': 'Delete block', text: '✕', onclick: () => { blocks.splice(i, 1); changed(); draw(); } }))),
          fields.length ? h('div', { class: 'block-body' }, fields) : null);
        box.append(card);
      });
      box.append(h('div', { class: 'add-block' }, h('span', { class: 'label', text: 'Add block' }),
        Object.entries(S.schema).map(([type, def]) => h('button', { type: 'button', class: 'btn small', text: '+ ' + def.label, onclick: () => { const nb = newBlock(type); blocks.push(nb); changed(); draw(nb.id); } }))));
      if (focusId) {
        const el = box.querySelector('[data-id="' + focusId + '"]');
        if (el) { el.scrollIntoView({ block: 'nearest' }); const f = el.querySelector('input,textarea,select,button'); if (f) f.focus({ preventScroll: true }); }
      }
    }
    draw();
    return box;
  }

  // ---------- sections ----------
  function renderMain() {
    mainEl.textContent = '';
    const v = S.view;
    const map = { pages: v.id ? pageEdit : pageList, projects: v.id ? projectEdit : projectList, design, settings, media: mediaSection, messages, versions };
    (map[v.section] || pageList)();
  }
  const put = (...xs) => mainEl.append(...xs.filter((x) => x !== null && x !== undefined && x !== false));
  const title = (t, sub) => [h('h1', { text: t }), sub ? h('p', { class: 'sub', text: sub }) : null].filter(Boolean);

  function pageList() {
    const pages = S.content.pages;
    const list = h('ul', { class: 'rows' });
    function draw() {
      list.textContent = '';
      pages.forEach((p, i) => list.append(h('li', { class: 'row-item' },
        h('div', { class: 'grow' }, h('button', { type: 'button', class: 'link strong', text: p.title, onclick: () => go('pages', p.id) }),
          h('span', { class: 'muted', text: ' /' + p.slug + (p.core ? '' : '') })),
        p.id === 'home' ? h('span', { class: 'muted small', text: 'Home page' }) : checkInput(p, 'showInNav', 'In menu'),
        h('div', { class: 'tools' }, moveBtns(pages, i, draw, 'page'),
          h('button', { type: 'button', class: 'btn small', text: 'Edit', onclick: () => go('pages', p.id) }),
          p.core ? null : h('button', { type: 'button', class: 'btn small danger', text: 'Delete', onclick: async () => {
            if (await confirmDialog('Delete page?', 'Delete "' + p.title + '"? You can still undo this from Versions until you publish.', 'Delete', true)) { pages.splice(pages.indexOf(p), 1); changed(); draw(); }
          } })))));
    }
    draw();
    put(...title('Pages', 'Menu order follows this list. Home, Work, About and Contact are built in and can be hidden but not deleted.'), list,
      h('button', { type: 'button', class: 'btn primary', text: '+ New page', onclick: () => {
        const p = { id: rid('p'), core: false, title: 'New page', slug: 'new-page-' + rid('').slice(0, 4), showInNav: true, seoDescription: '', blocks: [newBlock('heading'), newBlock('text')] };
        p.blocks[0].text = 'New page'; p.blocks[0].level = '1';
        pages.push(p); changed(); go('pages', p.id);
      } }));
  }

  function slugField(obj, prefix) {
    const preview = h('span', { class: 'help', text: prefix + (obj.slug || '') });
    const input = textInput(obj, 'slug', { max: 60, spellcheck: false,
      onInput: (v) => { preview.textContent = prefix + slugify(v); },
      onBlur: (el) => { const s = slugify(el.value); if (s !== el.value) { el.value = s; obj.slug = s; changed(); } } });
    return h('label', { class: 'field' }, h('span', { class: 'label', text: 'URL' }), input, preview);
  }

  // Pages laid out on the grid are edited in the visual editor; block pages still use the list below.
  const contentEditor = (p) => (!p.canvas ? blockEditor(p.blocks) : h('div', { class: 'card' },
    h('p', { text: 'This page is laid out on the grid.' }), h('a', { class: 'btn primary', href: '/admin#' + p.id, text: 'Open in the editor' })));

  function pageEdit() {
    const p = S.content.pages.find((x) => x.id === S.view.id);
    if (!p) return go('pages');
    put(
      h('p', { class: 'crumbs' }, h('button', { type: 'button', class: 'link', text: '← All pages', onclick: () => go('pages') })),
      ...title(p.title || 'Untitled page'),
      h('div', { class: 'card grid2' },
        field('Page title (menu + browser tab)', textInput(p, 'title', { max: 80 })),
        p.core ? field('URL', h('input', { value: '/' + p.slug, disabled: true })) : slugField(p, '/'),
        field('Search engine description', textInput(p, 'seoDescription', { max: 300 }), 'Optional. Falls back to the site description.'),
        p.id === 'home' ? null : checkInput(p, 'showInNav', 'Show in menu')),
      h('h2', { text: 'Content' }),
      p.id === 'home' && !p.canvas ? h('p', { class: 'muted', text: 'The site title and tagline from Site settings appear at the top of the home page automatically.' }) : null,
      contentEditor(p));
  }

  function projectList() {
    const items = S.content.projects;
    const list = h('ul', { class: 'rows' });
    function draw() {
      list.textContent = '';
      if (!items.length) list.append(h('li', { class: 'empty', text: 'No projects yet. Projects appear in every Project grid block (Home and Work by default).' }));
      items.forEach((p, i) => list.append(h('li', { class: 'row-item' },
        p.cover ? h('img', { class: 'mini', src: '/media/' + encodeURIComponent(p.cover), alt: '' }) : h('span', { class: 'mini' }),
        h('div', { class: 'grow' }, h('button', { type: 'button', class: 'link strong', text: p.title, onclick: () => go('projects', p.id) }),
          p.hidden ? h('span', { class: 'pill', text: 'Hidden' }) : null, p.featured ? h('span', { class: 'pill', text: 'Featured' }) : null),
        h('div', { class: 'tools' }, moveBtns(items, i, draw, 'project'),
          h('button', { type: 'button', class: 'btn small', text: 'Edit', onclick: () => go('projects', p.id) }),
          h('button', { type: 'button', class: 'btn small danger', text: 'Delete', onclick: async () => {
            if (await confirmDialog('Delete project?', 'Delete "' + p.title + '"? You can still undo this from Versions until you publish.', 'Delete', true)) { items.splice(items.indexOf(p), 1); changed(); draw(); }
          } })))));
    }
    draw();
    put(...title('Projects', 'The order here is the order on the site.'), list,
      h('button', { type: 'button', class: 'btn primary', text: '+ New project', onclick: () => {
        const p = { id: rid('w'), title: 'Untitled project', slug: 'project-' + rid('').slice(0, 6), year: '', summary: '', tags: [], cover: '', featured: false, hidden: true, blocks: [] };
        items.unshift(p); changed(); go('projects', p.id);
      } }));
  }

  function projectEdit() {
    const p = S.content.projects.find((x) => x.id === S.view.id);
    if (!p) return go('projects');
    const tagsHolder = { tags: (p.tags || []).join(', ') };
    const tags = textInput(tagsHolder, 'tags', { max: 400, onInput: (v) => { p.tags = v.split(',').map((t) => t.trim()).filter(Boolean); } });
    const heading = h('h1', { text: p.title });
    put(
      h('p', { class: 'crumbs' }, h('button', { type: 'button', class: 'link', text: '← All projects', onclick: () => go('projects') })),
      heading,
      h('div', { class: 'card grid2' },
        field('Title', textInput(p, 'title', { max: 120, onInput: (v) => { heading.textContent = v || 'Untitled project'; } })),
        slugField(p, '/work/'),
        field('Year', textInput(p, 'year', { max: 20 })),
        field('Category (groups projects, like a collection)', textInput(p, 'category', { max: 60, placeholder: 'e.g. Branding' })),
        field('Tags (comma separated)', tags),
        h('div', { class: 'span2' }, field('Short summary', textInput(p, 'summary', { max: 500, multiline: true, rows: 3 }))),
        mediaInput(p, 'cover', 'Cover image (used in grids)'),
        h('div', { class: 'stack' }, checkInput(p, 'featured', 'Featured (for grids set to "featured only")'), checkInput(p, 'hidden', 'Hidden from the site'))),
      h('h2', { text: 'Project content' }),
      contentEditor(p));
  }

  function design() {
    const t = S.content.settings.theme;
    const color = h('input', { type: 'color', value: t.accent });
    color.addEventListener('input', () => { t.accent = color.value; changed(); });
    put(...title('Design', 'Neutral by default. Animation and experimental styles can be added later as new block types.'),
      h('div', { class: 'card grid2' },
        field('Colour mode', selectInput(t, 'mode', ['light', 'dark', 'auto'], ['Light', 'Dark', 'Follow visitor\'s device'])),
        field('Accent colour', color),
        field('Typeface', selectInput(t, 'font', ['sans', 'serif', 'mono'], ['Sans serif', 'Serif', 'Monospace'])),
        field('Content width', selectInput(t, 'width', ['narrow', 'regular', 'wide'], ['Narrow', 'Regular', 'Wide'])),
        field('Menu layout', selectInput(t, 'headerLayout', ['split', 'centered', 'sidebar'], ['Top: name left, menu right', 'Top: centered', 'Left sidebar'])),
        field('Spacing', selectInput(t, 'gridGap', ['tight', 'regular', 'airy'], ['Tight', 'Regular', 'Airy']))),
      h('h2', { text: 'Project covers' }),
      h('div', { class: 'card grid2' },
        field('Title display', selectInput(t, 'cardStyle', ['below', 'overlay', 'minimal'], ['Below the cover', 'On hover over the cover', 'Title only'])),
        field('Cover shape', selectInput(t, 'cardRatio', ['4x3', '1x1', '3x4', '16x9'], ['Landscape 4:3', 'Square', 'Portrait 3:4', 'Wide 16:9']))),
      h('h2', { text: 'Motion' }),
      h('div', { class: 'card grid2' },
        field('Amount of motion', selectInput(t, 'motion', ['subtle', 'expressive', 'none'], ['Subtle', 'Expressive', 'None'])),
        field('Default entrance animation', selectInput(t, 'entrance', ['rise', 'fade', 'zoom', 'slide', 'blur', 'none'], ['Rise', 'Fade', 'Zoom', 'Slide in', 'Blur in', 'None'])),
        field('Page transitions', selectInput(t, 'transitions', ['fade', 'slide', 'none'], ['Cross-fade', 'Slide up', 'None'])),
        h('p', { class: 'help', text: 'Each block can override the entrance animation. Visitors who turn on "reduce motion" on their device always get a still site.' })),
      h('p', { class: 'muted', text: 'Use "Preview draft" to see changes before publishing.' }));
  }

  function settings() {
    const s = S.content.settings;
    const socialBox = h('div', { class: 'stack' });
    function drawSocial() {
      socialBox.textContent = '';
      s.social.forEach((l, i) => socialBox.append(h('div', { class: 'row social-row' },
        field('Label', textInput(l, 'label', { max: 40, placeholder: 'Instagram' })),
        field('Link', textInput(l, 'url', { max: 500, placeholder: 'https://…', spellcheck: false })),
        h('div', { class: 'tools' }, moveBtns(s.social, i, drawSocial, 'link'),
          h('button', { type: 'button', class: 'icon danger', 'aria-label': 'Remove link', text: '✕', onclick: () => { s.social.splice(i, 1); changed(); drawSocial(); } })))));
      socialBox.append(h('button', { type: 'button', class: 'btn small', text: '+ Add link', onclick: () => { s.social.push({ label: '', url: '' }); changed(); drawSocial(); } }));
    }
    drawSocial();

    const pw = { current: '', next: '', confirm: '' };
    const pwMsg = h('p', { class: 'help', role: 'status' });
    const pwForm = h('form', { class: 'card grid2', onsubmit: async (e) => {
      e.preventDefault();
      if (pw.next !== pw.confirm) { pwMsg.textContent = 'The new passwords do not match.'; return; }
      try {
        const r = await api('POST', '/password', { current: pw.current, next: pw.next });
        csrf = r.csrf; pwForm.reset(); pwMsg.textContent = 'Password changed. Other devices were signed out.';
      } catch (err) { pwMsg.textContent = err.message; }
    } },
      field('Current password', pwInput(pw, 'current', 'current-password')),
      h('span'),
      field('New password (12+ characters)', pwInput(pw, 'next', 'new-password')),
      field('Repeat new password', pwInput(pw, 'confirm', 'new-password')),
      h('div', { class: 'span2 row' }, h('button', { class: 'btn', type: 'submit', text: 'Change password' }), pwMsg));

    put(...title('Site settings'), domainCard(s), contactFormCard(s),
      h('div', { class: 'card grid2' },
        field('Site title / your name', textInput(s, 'siteTitle', { max: 80 }), 'Shown in the header and browser tab.'),
        field('Tagline', textInput(s, 'tagline', { max: 160 }), 'Shown under the title on the home page.'),
        h('div', { class: 'span2' }, field('Site description (for search engines)', textInput(s, 'description', { max: 300, multiline: true, rows: 2 }))),
        field('Footer text', textInput(s, 'footerText', { max: 200 }), 'Leave empty for "© year + site title".')),
      h('h2', { text: 'Footer links' }), h('p', { class: 'muted', text: 'Social or external links. Your email address is never shown; visitors use the contact form.' }), h('div', { class: 'card' }, socialBox),
      h('h2', { text: 'Password' }), pwForm);
  }
  // Custom web address (e.g. yourname.com) for the live site.
  function domainCard(s) {
    S.ghUser = (S.git && S.git.owner) || 'your-github-username';
    const pill = h('span', { class: 'pill' });
    const dnsBox = h('div', { class: 'dns' });
    const clean = (v) => String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const valid = (d) => /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d) && !/github\.io$/.test(d);
    const input = textInput(s, 'customDomain', { max: 253, placeholder: 'yourname.com', spellcheck: false, onInput: check,
      onBlur: (el) => { const d = clean(el.value); if (d !== el.value) { el.value = d; s.customDomain = d; changed(); check(); } } });
    function row(type, name, value) { return h('tr', null, h('td', { text: type }), h('td', { text: name }), h('td', null, h('code', { text: value }))); }
    function check() {
      const d = clean(s.customDomain);
      dnsBox.textContent = '';
      if (!d) { pill.textContent = 'Not set'; pill.className = 'pill'; return; }
      if (!valid(d)) { pill.textContent = 'Not valid yet'; pill.className = 'pill bad'; dnsBox.append(h('p', { class: 'help', text: 'Type just the domain, like yourname.com (no https://, no slashes).' })); return; }
      pill.textContent = 'Set: connect it after publishing'; pill.className = 'pill good';
      const apex = d.split('.').length === 2;
      const rows = apex
        ? ['185.199.108.153', '185.199.109.153', '185.199.110.153', '185.199.111.153'].map((ip) => row('A', '@', ip))
          .concat(['2606:50c0:8000::153', '2606:50c0:8001::153', '2606:50c0:8002::153', '2606:50c0:8003::153'].map((ip) => row('AAAA', '@', ip)), [row('CNAME', 'www', S.ghUser + '.github.io')])
        : [row('CNAME', d.split('.')[0], S.ghUser + '.github.io')];
      dnsBox.append(h('p', { class: 'help', text: 'At the company you bought the domain from, add these DNS records (delete any old A/AAAA records on "@" first):' }),
        h('table', { class: 'dns-table' }, h('thead', null, h('tr', null, h('th', { text: 'Type' }), h('th', { text: 'Name' }), h('th', { text: 'Value' }))), h('tbody', null, rows)),
        h('p', { class: 'help', text: 'Then press Publish and Push to GitHub, and run "npm run connect-domain" in Terminal. It links the domain on GitHub and turns on HTTPS once DNS is ready (minutes to a few hours).' }));
    }
    check();
    return h('section', { class: 'card contact-setup', id: 'domain-setup' },
      h('div', { class: 'row' }, h('h2', { text: 'Your web address' }), pill),
      h('p', { class: 'muted', text: 'Use your own domain (about $10 to $15 a year from any registrar) so the address has no hosting company name in it.' }),
      field('Domain', input), dnsBox);
  }

  // Contact form for the live GitHub Pages site. Pages can't receive messages, so the form sends to a
  // form service the owner chooses (Formspree is free for small sites). Empty = form hidden on the live site.
  function contactFormCard(s) {
    const pill = h('span', { class: 'pill' });
    const msg = h('p', { class: 'help', role: 'status' });
    const input = textInput(s, 'formEndpoint', { max: 300, placeholder: 'https://formspree.io/f/xxxxxxxx', spellcheck: false, onInput: check });
    function check() {
      const v = (s.formEndpoint || '').trim();
      if (!v) { pill.textContent = 'Off: hidden on the live site'; pill.className = 'pill'; msg.textContent = ''; }
      else if (!/^https:\/\/[^\s<>"']+$/i.test(v)) { pill.textContent = 'Not valid yet'; pill.className = 'pill bad'; msg.textContent = 'The address must start with https:// and have no spaces.'; }
      else { pill.textContent = 'On after you publish'; pill.className = 'pill good'; msg.textContent = 'Messages will be sent to that service, which emails them to you. Your email address is never shown on the site.'; }
    }
    check();
    return h('section', { class: 'card contact-setup', id: 'contact-form-setup' },
      h('div', { class: 'row' }, h('h2', { text: 'Contact form on your live site' }), pill),
      h('p', { class: 'muted', text: 'GitHub Pages only serves files, so it can\'t receive messages itself. Connect a form service and the Contact form block appears on your live site.' }),
      h('ol', { class: 'steps' },
        h('li', null, 'Create a free account at ', h('a', { href: 'https://formspree.io', target: '_blank', rel: 'noopener noreferrer', text: 'formspree.io' }), ' with the email where you want messages.'),
        h('li', { text: 'Create a new form and copy its endpoint. It looks like https://formspree.io/f/abcdwxyz.' }),
        h('li', { text: 'Paste it below, then press Publish and Push to GitHub.' })),
      field('Form service address', input), msg);
  }
  function pwInput(obj, key, ac) {
    const el = h('input', { type: 'password', autocomplete: ac, maxlength: 256, required: true });
    el.addEventListener('input', () => { obj[key] = el.value; });
    return el;
  }

  // ---------- media ----------
  async function uploadFile(file) {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new Error(file.name + ': only JPG, PNG, WebP or GIF.');
    if (file.size > 10 * 1024 * 1024) throw new Error(file.name + ': larger than 10 MB.');
    const fd = new FormData(); fd.append('file', file);
    return api('POST', '/media', fd, true);
  }
  function uploader(onDone) {
    const input = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', multiple: true, class: 'sr-only', id: 'up-' + rid('') });
    const zone = h('label', { class: 'dropzone', for: input.id }, h('strong', { text: 'Upload images' }), h('span', { class: 'muted', text: 'Click or drop JPG, PNG, WebP or GIF (max 10 MB). Location data is removed automatically.' }));
    async function handle(files) {
      let last = null;
      for (const f of files) {
        try { last = await uploadFile(f); } catch (e) { toast(e.message, 'err'); }
      }
      input.value = '';
      if (last) onDone(last.name);
    }
    input.addEventListener('change', () => handle(Array.from(input.files)));
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); handle(Array.from(e.dataTransfer.files)); });
    return h('div', null, input, zone);
  }
  async function mediaSection() {
    const grid = h('ul', { class: 'media-grid' });
    async function load() {
      const items = await api('GET', '/media');
      grid.textContent = '';
      if (!items.length) grid.append(h('li', { class: 'empty', text: 'No images uploaded yet.' }));
      items.forEach((m) => grid.append(h('li', null,
        h('img', { src: '/media/' + encodeURIComponent(m.name), alt: '', loading: 'lazy' }),
        h('div', { class: 'row' }, h('span', { class: 'muted small', text: Math.round(m.size / 1024) + ' KB' + (m.used ? ' · in use' : '') }),
          h('button', { type: 'button', class: 'btn small danger', text: 'Delete', disabled: m.used, title: m.used ? 'Used on the site' : null, onclick: async () => {
            if (!(await confirmDialog('Delete image?', 'This permanently deletes the file.', 'Delete', true))) return;
            try { await api('DELETE', '/media/' + encodeURIComponent(m.name)); load(); } catch (e) { toast(e.message, 'err'); }
          } })))));
    }
    put(...title('Media', 'Images you upload can be used in Image blocks and as project covers.'), uploader(() => { load(); toast('Uploaded', 'ok'); }), grid);
    load().catch((e) => toast(e.message, 'err'));
  }
  async function pickMedia() {
    const grid = h('ul', { class: 'media-grid pick' });
    let resolveChoice;
    const chosen = new Promise((r) => { resolveChoice = r; });
    async function load() {
      const items = await api('GET', '/media');
      grid.textContent = '';
      if (!items.length) grid.append(h('li', { class: 'empty', text: 'Nothing uploaded yet. Upload an image above.' }));
      items.forEach((m) => grid.append(h('li', null, h('button', { type: 'button', class: 'pick-btn', 'aria-label': 'Use this image', onclick: () => resolveChoice(m.name) },
        h('img', { src: '/media/' + encodeURIComponent(m.name), alt: '' })))));
    }
    load().catch((e) => toast(e.message, 'err'));
    const body = h('div', null, uploader((name) => resolveChoice(name)), grid);
    const closed = modal('Choose an image', body, [{ label: 'Cancel', value: null }]);
    const result = await Promise.race([chosen, closed]);
    const back = document.querySelector('.modal-back');
    if (back && result) back.querySelector('.modal-actions button').click();
    return result;
  }

  // ---------- messages ----------
  async function messages() {
    const list = h('ul', { class: 'messages' });
    put(...title('Messages', 'Sent through your contact form. Messages with many links are marked as likely spam.'), list);
    async function load() {
      const items = await api('GET', '/messages');
      S.unread = items.filter((m) => !m.read && !m.spam).length; renderNav();
      list.textContent = '';
      if (!items.length) list.append(h('li', { class: 'empty', text: 'No messages yet.' }));
      items.forEach((m) => list.append(h('li', { class: 'message' + (m.read ? '' : ' unread') + (m.spam ? ' spam' : '') },
        h('div', { class: 'row' }, h('strong', { text: m.name }), h('a', { href: 'mailto:' + m.email, text: m.email }),
          m.spam ? h('span', { class: 'pill', text: 'Likely spam' }) : null,
          h('span', { class: 'muted small grow-left', text: new Date(m.receivedAt).toLocaleString() })),
        h('p', { class: 'msg-body', text: m.message }),
        h('div', { class: 'tools' },
          h('button', { type: 'button', class: 'btn small', text: m.read ? 'Mark unread' : 'Mark read', onclick: async () => { await api('PATCH', '/messages/' + m.id, { read: !m.read }); load(); } }),
          h('button', { type: 'button', class: 'btn small danger', text: 'Delete', onclick: async () => {
            if (await confirmDialog('Delete message?', 'This cannot be undone.', 'Delete', true)) { await api('DELETE', '/messages/' + m.id); load(); }
          } })))));
    }
    load().catch((e) => toast(e.message, 'err'));
  }

  // ---------- versions ----------
  async function versions() {
    const list = h('ul', { class: 'rows' });
    put(...title('Versions', 'Every publish is saved. Restoring copies that version into your draft; nothing goes live until you publish.'),
      h('div', { class: 'card row' }, h('span', { class: 'grow', text: S.dirty ? 'Your draft has unpublished changes.' : 'Your draft matches the live site.' }),
        h('button', { type: 'button', class: 'btn danger', text: 'Discard draft changes', disabled: !S.dirty, onclick: async () => {
          if (!(await confirmDialog('Discard draft changes?', 'Your draft goes back to what is live now.', 'Discard', true))) return;
          try { await flush(); applyState(await api('POST', '/discard')); toast('Draft reset to the live site.', 'ok'); renderStatus(); go('versions'); } catch (e) { toast(e.message, 'err'); }
        } })),
      h('h2', { text: 'Published versions' }), list);
    try {
      const items = await api('GET', '/history');
      if (!items.length) list.append(h('li', { class: 'empty', text: 'Nothing published yet.' }));
      items.forEach((v, i) => list.append(h('li', { class: 'row-item' },
        h('span', { class: 'grow', text: new Date(v.publishedAt).toLocaleString() + (i === 0 ? ' (live)' : '') }),
        h('button', { type: 'button', class: 'btn small', text: 'Restore to draft', onclick: async () => {
          if (!(await confirmDialog('Restore this version?', 'Your current draft will be replaced by this version.', 'Restore'))) return;
          try { await flush(); applyState(await api('POST', '/history/' + encodeURIComponent(v.id) + '/restore')); renderStatus(); toast('Restored to draft. Preview, then publish.', 'ok'); } catch (e) { toast(e.message, 'err'); }
        } }))));
    } catch (e) { toast(e.message, 'err'); }
  }

  // ---------- boot ----------
  (async function boot() {
    try {
      const r = await api('GET', '/site');
      S.schema = r.schema; S.unread = r.unread;
      try { S.git = await api('GET', '/git'); } catch (e) { S.git = { enabled: false }; }
      applyState(r);
      renderShell();
    } catch (e) {
      app.textContent = '';
      app.append(h('p', { class: 'loading', text: 'Could not load the editor: ' + e.message }));
    }
  })();
})();
