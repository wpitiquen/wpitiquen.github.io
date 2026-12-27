// Visual grid editor. Plain JavaScript, no build step.
// Page markup and CSS come from canvas.js (the same code that renders the live site). User text is only
// ever inserted as text nodes, so content cannot inject markup or script here.
(function () {
  'use strict';
  const C = window.Canvas;
  let csrf = document.querySelector('meta[name="csrf-token"]').content;
  const $app = document.getElementById('app');
  const isMac = /Mac|iP(hone|ad)/.test(navigator.platform);
  const MOD = isMac ? '⌘' : 'Ctrl+';

  // ---------- DOM helpers ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
    return el;
  }
  const ICONS = {
    text: 'M4 5h12M10 5v11', image: 'M3 4h14v12H3zM3 13l4-4 4 4 2-2 4 4', video: 'M3 5h14v10H3zM8.5 7.8v4.4l3.6-2.2z',
    embed: 'M7 6l-4 4 4 4M13 6l4 4-4 4', shape: 'M4 4h12v12H4z', table: 'M3 4h14M3 8h14M3 12h14M3 16h14M8 4v12', form: 'M3 5h14M3 10h14M3 15h7', undo: 'M7 5L3 9l4 4M3 9h9a4 4 0 010 8h-2', redo: 'M13 5l4 4-4 4M17 9H8a4 4 0 000 8h2',
    grid: 'M4 3v14M8 3v14M12 3v14M16 3v14', desktop: 'M2.5 4h15v9.5h-15zM7 17h6', phone: 'M6 2.5h8v15H6z', lock: 'M5 9h10v7H5zM7 9V6.5a3 3 0 016 0V9', pin: 'M10 12v5M6 12h8l-1.5-3V4h-5v5z',
    al: 'M3 5h14M3 10h8M3 15h11', ac: 'M3 5h14M6 10h8M4.5 15h11', ar: 'M3 5h14M9 10h8M6 15h11', aj: 'M3 5h14M3 10h14M3 15h14',
    vt: 'M3 3h14M10 7v10M7 10l3-3 3 3', vm: 'M3 10h14M10 2v5M10 13v5', vb: 'M3 17h14M10 3v10M7 10l3 3 3-3',
    check: 'M4 10.5l4 4 8-9', sliders: 'M3 6h8M15 6h2M13 4v4M3 14h2M9 14h8M7 12v4',
    up: 'M10 16V4M5 9l5-5 5 5', down: 'M10 4v12M5 11l5 5 5-5', dup: 'M7 7h10v10H7zM13 7V3H3v10h4', trash: 'M4 6h12M8 6V4h4v2M5.5 6l1 11h7l1-11', plus: 'M10 4v12M4 10h12', x: 'M5 5l10 10M15 5L5 15', hide: 'M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5zM4 16L16 4',
  };
  function icon(name) {
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 20 20'); s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(NS, 'path'); p.setAttribute('d', ICONS[name]); s.append(p);
    return s;
  }
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const round = (v, d) => Math.round(v * 10 ** (d || 0)) / 10 ** (d || 0);
  function rid(prefix) { const b = new Uint8Array(6); crypto.getRandomValues(b); return prefix + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''); }
  const slugify = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

  async function api(method, url, body, isForm) {
    const o = { method, headers: { 'X-CSRF-Token': csrf }, credentials: 'same-origin' };
    if (body !== undefined) { if (isForm) o.body = body; else { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); } }
    const res = await fetch('/admin/api' + url, o);
    if (res.status === 401) { location.href = '/admin/login'; throw new Error('Signed out'); }
    let data = null;
    try { data = await res.json(); } catch (e) { /* empty body */ }
    if (!res.ok) { const err = new Error((data && data.error) || `Request failed (${res.status})`); err.status = res.status; throw err; }
    return data;
  }

  // ---------- state ----------
  const S = {
    content: null, rev: 0, dirty: false, publishedAt: null, git: null,
    page: 'home', frame: 'desktop', sel: new Set(), edit: null, range: null, guides: true, tab: 'layers',
    pending: false, saving: false, error: null, conflict: false, busy: false,
    undo: [], redo: [], lastKey: null, lastAt: 0, clip: null, styleClip: null,
  };
  const pages = () => S.content.pages.concat(S.content.projects);
  const page = () => pages().find((p) => p.id === S.page) || S.content.pages[0];
  const isProject = (p) => S.content.projects.includes(p);
  const pathOf = (p) => (isProject(p) ? `/work/${p.slug}` : `/${p.slug}`);
  const listOf = (id) => [S.content.shared.items, page().canvas ? page().canvas.items : []].find((l) => l.some((i) => i.id === id));
  const items = () => S.content.shared.items.concat(page().canvas ? page().canvas.items : []);
  const item = (id) => items().find((i) => i.id === id);
  const selected = () => [...S.sel].map(item).filter(Boolean);
  const isShared = (it) => S.content.shared.items.includes(it);
  const phoneCustom = () => S.frame === 'mobile' && page().canvas && page().canvas.phone === 'custom';
  const box = (it) => (phoneCustom() ? it.m : it);

  // ---------- history + saving ----------
  function mutate(key, fn) {
    const now = Date.now();
    if (!key || key !== S.lastKey || now - S.lastAt > 900) { S.undo.push(JSON.stringify(S.content)); if (S.undo.length > 120) S.undo.shift(); S.redo = []; }
    S.lastKey = key; S.lastAt = now;
    fn();
    changed();
  }
  function changed() {
    S.pending = true; S.dirty = true;
    clearTimeout(changed.t); changed.t = setTimeout(save, 700);
    render(); status();
  }
  function travel(from, to) {
    if (!from.length) return;
    stopEdit(true);
    to.push(JSON.stringify(S.content)); S.content = JSON.parse(from.pop()); S.lastKey = null;
    if (!pages().some((p) => p.id === S.page)) S.page = 'home';
    S.sel = new Set([...S.sel].filter(item));
    changed(); panels();
  }
  const undo = () => travel(S.undo, S.redo);
  const redo = () => travel(S.redo, S.undo);

  async function save() {
    clearTimeout(changed.t);
    if (!S.pending || S.conflict) return;
    if (S.saving) { changed.t = setTimeout(save, 250); return; }
    S.saving = true; S.pending = false; S.error = null; status();
    try {
      const r = await api('PUT', '/site', { rev: S.rev, content: S.content });
      S.rev = r.rev; S.dirty = r.dirty;
      // pick up anything the server corrected (a taken URL, an out-of-range number), unless work goes on
      if (!S.pending && !S.edit && !S.busy && JSON.stringify(r.content) !== JSON.stringify(S.content)) { S.content = r.content; render(); if (!$app.contains(document.activeElement) || document.activeElement === document.body) panels(); }
    } catch (e) { S.error = e.message; if (e.status === 409) S.conflict = true; else { S.pending = true; changed.t = setTimeout(save, 5000); } }
    S.saving = false; status();
  }
  async function flush() {
    if (S.pending) await save();
    while (S.saving) await new Promise((r) => setTimeout(r, 80));
    if (S.error) throw new Error(S.error);
  }
  window.addEventListener('beforeunload', (e) => { if (S.pending || S.saving) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- toast + dialog ----------
  function toast(msg, kind) {
    document.querySelectorAll('.toast').forEach((t) => t.remove());
    const t = h('div', { class: `toast ${kind || ''}`, role: 'status', text: msg });
    document.body.append(t);
    setTimeout(() => t.remove(), kind === 'err' ? 7000 : 3200);
  }
  function dialog(title, body, actions, wide) {
    return new Promise((resolve) => {
      const d = h('dialog', { class: `dlg${wide ? ' wide' : ''}`, 'aria-label': title });
      let done = false;
      const close = (v) => { if (done) return; done = true; d.close(); d.remove(); resolve(v); };
      d.append(h('h2', { text: title }), typeof body === 'function' ? body(close) : body,
        h('div', { class: 'dlg-actions' }, (actions || [['Cancel', null]]).map(([label, v, cls]) => h('button', { type: 'button', class: `btn ${cls || ''}`, text: label, onclick: () => close(typeof v === 'function' ? v() : v) }))));
      d.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
      d.addEventListener('pointerdown', (e) => { if (e.target === d) close(null); });
      d.addEventListener('keydown', (e) => e.stopPropagation());
      document.body.append(d); d.showModal();
      const p = d.querySelector('input:not([type=file]),.btn.primary'); if (p) p.focus();
    });
  }
  const ask = (title, msg, ok, cls) => dialog(title, h('p', { text: msg }), [['Cancel', false], [ok, true, cls || 'primary']]);

  // ---------- fonts ----------
  const loaded = new Set();
  function ensureFont(id) {
    if (!id || loaded.has(id)) return;
    loaded.add(id);
    const f = C.fontInfo(id, S.content.shared); if (!f || f.stack) return;
    const src = (style) => (f.custom ? `/media/${f.file}` : `/assets/fonts/${f.id}-${style}.woff2`);
    const add = (style) => {
      const face = new FontFace(`pf-${f.id}`, `url("${src(style)}")`, { style, weight: f.custom ? '100 900' : f.min === f.max || f.id === 'space-mono' ? String(f.min) : `${f.min} ${f.max}` });
      document.fonts.add(face);
      return face.load().catch(() => toast(`Could not load ${f.label}.`, 'err'));
    };
    Promise.all([add('normal'), f.italic && !f.custom ? add('italic') : null]).then(() => { refit(); overlay(); });
  }

  // ---------- shell ----------
  const ui = {};
  // Small windows: the page gets the space, and the side panels open one at a time from a bar at the bottom.
  // On phones (tiny) they are sheets over the lower half and the phone layout is shown.
  const slim = window.matchMedia('(max-width: 1100px)'); const tiny = window.matchMedia('(max-width: 760px)');
  const away = () => { if (ui.sheetOpen && tiny.matches) sheet(null); else if (ui.sheetOpen === 'left' && slim.matches) sheet('right'); }; // clear the way for the page
  let wideFrame = 'desktop';
  function resized(e) {
    if (!ui.main) return;
    ui.sheetOpen = tiny.matches ? null : 'right'; $app.dataset.sheet = ui.sheetOpen || '';
    if (e.media === tiny.media) { if (tiny.matches) wideFrame = S.frame; const f = tiny.matches ? 'mobile' : wideFrame; if (f !== S.frame) setFrame(f); }
    hint(); overlay();
  }
  slim.addEventListener('change', resized); tiny.addEventListener('change', resized);
  function sheet(name) { ui.sheetOpen = ui.sheetOpen === name ? null : name; $app.dataset.sheet = ui.sheetOpen || ''; hint(); requestAnimationFrame(() => { refit(); overlay(); reveal(); }); }
  function reveal(block) { const it = selected()[0]; const n = it && nodes.get(it.id); if (n && slim.matches) { n.el.scrollIntoView({ block: block || 'nearest' }); overlay(); } }
  function bar() {
    if (!ui.bar) return;
    const it = S.sel.size === 1 ? selected()[0] : null; const b = (ic, t, fn, on) => h('button', { type: 'button', class: `bb${on ? ' on' : ''}`, 'aria-pressed': on === undefined ? null : String(!!on), onclick: fn }, icon(ic), h('span', { text: t }));
    const act = S.edit ? b('check', 'Done', () => stopEdit()) : !it || it.lock ? null : it.kind === 'text' ? b('text', 'Edit text', () => { away(); startEdit(it); }) : it.kind === 'table' && it.rows.length ? b('table', 'Edit cell', () => { away(); startCell(it, clamp(S.row || 0, 0, it.rows.length - 1), 0); }) : it.kind === 'image' || it.kind === 'video' ? b(it.kind, it.src ? 'Replace' : 'Choose', () => chooseMedia(it.kind).then((n) => n && setMedia(it, n))) : null;
    ui.bar.replaceChildren(...[b('plus', 'Add', () => sheet('left'), ui.sheetOpen === 'left'), act, S.sel.size && !S.edit ? b('trash', 'Delete', removeSel) : null, b('sliders', S.sel.size ? 'Design' : 'Page', () => sheet('right'), ui.sheetOpen === 'right')].filter(Boolean));
  }
  function shell() {
    $app.textContent = '';
    const ib = (ic, label, fn, extra) => h('button', { type: 'button', class: 'ib', title: label, 'aria-label': label, onclick: fn, ...extra }, icon(ic));
    ui.page = h('select', { class: 'page-pick', 'aria-label': 'Page', onchange: (e) => openPage(e.target.value) });
    ui.desk = ib('desktop', 'Desktop layout', () => setFrame('desktop')); ui.mob = ib('phone', 'Phone layout', () => setFrame('mobile'));
    ui.undo = ib('undo', `Undo (${MOD}Z)`, undo); ui.redo = ib('redo', `Redo (${isMac ? '⇧⌘' : 'Ctrl+Shift+'}Z)`, redo);
    ui.guides = ib('grid', 'Show grid (G)', () => { S.guides = !S.guides; render(); });
    ui.status = h('span', { class: 'status', 'aria-live': 'polite' });
    ui.publish = h('button', { type: 'button', class: 'btn primary', text: 'Publish', onclick: publish });
    const top = h('header', { class: 'top' },
      h('div', { class: 'grp' }, ui.page, h('button', { type: 'button', class: 'btn wide-only', text: 'New page', onclick: newPage })),
      h('div', { class: 'grp mid' }, h('div', { class: 'seg' }, ui.desk, ui.mob), ui.guides, ui.undo, ui.redo),
      h('div', { class: 'grp end' }, ui.status, h('a', { class: 'btn quiet', href: '/admin/manage', text: 'Settings' }), h('button', { type: 'button', class: 'btn wide-only', text: 'Preview', onclick: preview }), ui.publish));
    const add = [['text', 'Text', 'T'], ['image', 'Photo', 'I'], ['video', 'Video', 'V'], ['embed', 'Embed', 'E'], ['shape', 'Shape', 'S'], ['table', 'Table', 'B'], ['form', 'Form', '']];
    ui.left = h('div', { class: 'layers' });
    const left = h('nav', { class: 'left', 'aria-label': 'Add and layers' },
      h('div', { class: 'adders' }, add.map(([k, label, key]) => h('button', { type: 'button', class: 'adder', 'data-add': k, title: key ? `Add ${label.toLowerCase()} (${key})` : `Add ${label.toLowerCase()}`, onclick: () => { away(); addItem(k); } }, icon(k), h('span', { text: label })))),
      h('div', { class: 'slim-only' }, h('button', { type: 'button', class: 'btn', text: 'New page', onclick: newPage }), h('button', { type: 'button', class: 'btn', text: 'Preview', onclick: preview }), h('a', { class: 'btn', href: '/admin/manage', text: 'Settings' })),
      ui.left);
    ui.sheet = new CSSStyleSheet(); document.adoptedStyleSheets = [ui.sheet];
    ui.frame = h('div', { class: 'frame' });
    ui.over = h('div', { class: 'over' });
    ui.wrap = h('div', { class: 'frame-wrap' }, ui.frame, ui.over);
    ui.stage = h('div', { class: 'stage', tabindex: '0', 'aria-label': 'Page canvas' }, ui.wrap);
    ui.hint = h('p', { class: 'hint' });
    ui.right = h('aside', { class: 'right', 'aria-label': 'Design' }); ui.bar = h('nav', { class: 'bar', 'aria-label': 'Tools' });
    $app.append(top, left, h('div', { class: 'center' }, ui.stage, ui.hint), ui.right, ui.bar);
    ui.stage.addEventListener('pointerdown', onDown); ui.stage.addEventListener('click', onTap);
    ui.stage.addEventListener('dblclick', onDouble);
    ui.stage.addEventListener('dragover', (e) => { e.preventDefault(); ui.stage.classList.add('drop'); });
    ui.stage.addEventListener('dragleave', () => ui.stage.classList.remove('drop'));
    ui.stage.addEventListener('drop', onDrop);
    ui.stage.addEventListener('scroll', overlay, { passive: true });
    new ResizeObserver(() => { overlay(); }).observe(ui.frame);
    document.addEventListener('keydown', onKey);
    document.addEventListener('paste', onPaste); document.addEventListener('copy', onCopy); document.addEventListener('cut', onCopy);
    document.addEventListener('beforecopy', (e) => { if (!S.edit && S.sel.size && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) e.preventDefault(); }); // Safari only copies without a text selection when asked
    document.addEventListener('selectionchange', onSelection);
  }
  function status() {
    let t; let c = '';
    if (S.conflict) { t = 'Edited in another tab. Reload to continue.'; c = 'err'; } else if (S.error) { t = `Not saved: ${S.error}`; c = 'err'; } else if (S.pending || S.saving) t = 'Saving…';
    else t = S.dirty ? 'Draft saved' : S.publishedAt ? 'Published' : 'Draft saved';
    ui.status.textContent = t; ui.status.className = `status ${c}`;
    ui.undo.disabled = !S.undo.length; ui.redo.disabled = !S.redo.length;
    ui.publish.disabled = S.conflict || (!S.dirty && !!S.publishedAt && !(S.git && S.git.pending));
  }
  function topbar() {
    const group = (label, list) => h('optgroup', { label }, list.map((p) => h('option', { value: p.id, text: p.title })));
    ui.page.textContent = '';
    ui.page.append(group('Pages', S.content.pages)); if (S.content.projects.length) ui.page.append(group('Projects', S.content.projects));
    ui.page.value = page().id;
    ui.desk.classList.toggle('on', S.frame === 'desktop'); ui.mob.classList.toggle('on', S.frame === 'mobile'); ui.guides.classList.toggle('on', S.guides);
    ui.desk.setAttribute('aria-pressed', String(S.frame === 'desktop')); ui.mob.setAttribute('aria-pressed', String(S.frame === 'mobile')); ui.guides.setAttribute('aria-pressed', String(S.guides));
  }
  function openPage(id) { stopEdit(); S.page = id; S.sel.clear(); nodes.clear(); render(); panels(); ui.stage.scrollTop = 0; }
  function setFrame(f) { stopEdit(); S.frame = f; nodes.clear(); render(); refit(); panels(); }

  // ---------- drawing the page ----------
  const nodes = new Map(); // item id -> { key, el }, so unchanged items keep their DOM (no image flicker)
  function toDom(node) {
    if (typeof node === 'string') return document.createTextNode(node);
    const el = document.createElement(node[0]);
    for (const [k, v] of Object.entries(node[1])) if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? '' : v);
    if (node[0] === 'video') el.muted = true;
    node[2].forEach((c) => c && el.append(toDom(c)));
    return el;
  }
  const ectx = { editing: true, media: (n) => `/media/${n}`, href: () => '', external: () => false,
    form: (it) => ['div', { class: 'b-contact' }, [['label', {}, ['Name', ['input', { disabled: true }, []]]], ['label', {}, ['Email', ['input', { disabled: true }, []]]], ['label', {}, ['Message', ['textarea', { rows: '4', disabled: true }, []]]], ['button', { class: 'btn', type: 'button', disabled: true }, [it.submitLabel || 'Send message']]]] };

  function itemNode(it) {
    // position and style are CSS; only these fields change the markup
    const key = JSON.stringify([it.kind, it.tag, it.src, it.poster, it.url, it.alt, it.shape, it.submitLabel, it.hover, it.runs, it.rows]);
    const old = nodes.get(it.id);
    if (old && (old.key === key || S.edit === it.id)) { old.key = key; return old.el; }
    const el = toDom(C.itemTree(it, ectx));
    nodes.set(it.id, { key, el });
    return el;
  }
  function ensurePhone() {
    const p = page(); if (!p.canvas || p.canvas.phone !== 'custom') return;
    let bottom = 0; items().forEach((i) => { if (i.m) bottom = Math.max(bottom, i.m.y + i.m.h); });
    items().forEach((i) => { if (!i.m) { i.m = { x: 0, y: bottom + 2, w: C.PHONE_COLS, h: clamp(Math.round(i.h * S.content.shared.grid.rowH / 10), 2, 60) }; bottom = i.m.y + i.m.h; } });
  }
  function render() {
    const p = page();
    topbar();
    if (!p.canvas) return renderLegacy(p);
    ensurePhone();
    ui.sheet.replaceSync(C.css(S.content, { mode: S.frame, only: p.id }));
    C.usedFonts(S.content).forEach(ensureFont);
    // Re-attaching a text box that is being edited would blur it, so only the styles are refreshed then.
    if (S.edit && ui.main && ui.main.isConnected && ui.main.contains(document.activeElement)) { marks(); overlay(); return; }
    const { flow, pins } = C.pageItems(S.content, p);
    const main = h('main', { class: `cv cv-${p.id} ph-${p.canvas.phone}${pins.length ? ' has-pins' : ''}` });
    if (p.canvas.bgImage) main.append(h('div', { class: 'cv-bg' }));
    if (S.guides) {
      const g = S.content.shared.grid; const n = S.frame === 'mobile' ? C.PHONE_COLS : g.cols;
      if (S.frame === 'desktop' || p.canvas.phone === 'custom') main.append(h('div', { class: 'cv-grid guides', 'aria-hidden': 'true' }, Array.from({ length: n }, (_, i) => { const c = h('i'); c.style.gridColumn = String(i + 2); return c; })));
    }
    if (pins.length) main.append(h('header', { class: 'cv-pins' }, h('div', { class: 'cv-grid' }, pins.map(itemNode))));
    const f = h('div', { class: 'cv-grid cv-flow' }, flow.map(itemNode));
    main.append(f);
    if (!items().length) main.append(h('div', { class: 'blank' }, h('p', { text: 'This page is empty. Add text or a photo from the left, drop files here, or start from a layout.' }), h('button', { type: 'button', class: 'btn', text: 'Use the starter layout', onclick: loadStarter })));
    ui.frame.replaceChildren(main); ui.main = main;
    ui.frame.className = `frame ${S.frame}${S.busy ? ' dragging' : ''}`;
    marks(); overlay(); hint();
  }
  function marks() {
    items().forEach((it) => { const n = nodes.get(it.id); if (n) { n.el.classList.toggle('off', S.frame === 'mobile' ? it.hideM : it.hide); n.el.classList.toggle('locked', it.lock); n.el.classList.toggle('held', S.sel.has(it.id) && S.edit !== it.id && !it.lock); } });
  }
  function renderLegacy(p) {
    ui.sheet.replaceSync(''); nodes.clear(); ui.main = null;
    ui.frame.className = 'frame desktop';
    ui.frame.replaceChildren(h('div', { class: 'blank static' }, h('p', { text: `“${p.title}” was made with the old block editor.` }),
      h('button', { type: 'button', class: 'btn primary', text: 'Move it onto the grid', onclick: () => { mutate(null, () => { p.canvas = fromBlocks(p); }); panels(); } }), h('button', { type: 'button', class: 'btn', text: 'Use the starter layout', onclick: loadStarter }), h('p', { class: 'muted', text: 'Whatever you have published stays in Versions.' })));
    ui.over.textContent = '';
  }
  const newCanvas = () => ({ ...C.defaults(C.PAGE_STYLE), items: [] });
  function fromBlocks(p) {
    const c = newCanvas(); let y = 6;
    const put = (kind, o) => { const it = blank(kind); Object.assign(it, { x: 0, y, w: S.content.shared.grid.cols, h: 4 }, o); c.items.push(it); y += it.h + 2; };
    if (p.summary) put('text', { runs: [{ t: p.summary, s: {} }], w: 6 });
    (p.blocks || []).forEach((b) => {
      const strip = (t) => String(t).replace(/\*\*?([^*\n]+)\*\*?/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
      if (b.type === 'heading' && b.text) put('text', { runs: [{ t: b.text, s: {} }], tag: `h${b.level}`, size: { 1: 96, 2: 48, 3: 28 }[b.level], lead: 1, h: 6 });
      else if (b.type === 'masthead' && b.title) put('text', { runs: [{ t: b.title, s: {} }], tag: 'h1', size: 120, lead: 1, h: 8 });
      else if (b.type === 'text' && b.text) put('text', { runs: [{ t: strip(b.text), s: {} }], w: 6, h: 8 });
      else if (b.type === 'image' && b.src) put('image', { src: b.src, alt: b.alt, h: 30, bleed: b.width === 'full' });
      else if (b.type === 'gallery') b.images.forEach((im) => put('image', { src: im.src, alt: im.alt, h: 30 }));
      else if (b.type === 'button' && b.label) put('text', { runs: [{ t: b.label, s: {} }], link: b.url, deco: 'underline' });
      else if (b.type === 'contactForm') put('form', { w: 6, h: 20 });
    });
    return c;
  }

  // ---------- measurements ----------
  function metrics() {
    const w = ui.main.clientWidth; const g = S.content.shared.grid;
    if (S.frame === 'mobile') {
      const k = w / C.PHONE; const gap = Math.min(g.gap, 12) * k; const mar = clamp(g.margin, 12, 24) * k;
      return { k, cols: C.PHONE_COLS, gap, mar: Math.max(mar, gap), row: 10 * k, step: (w - 2 * Math.max(mar, gap) + gap) / C.PHONE_COLS };
    }
    const k = w / C.DESK; const gap = g.gap * k; const mar = Math.max(g.margin, g.gap) * k;
    return { k, cols: g.cols, gap, mar, row: g.rowH * k, step: (w - 2 * mar + gap) / g.cols };
  }
  function needRows(it) {
    const n = nodes.get(it.id); if (!n || !n.el.isConnected || (it.kind !== 'text' && it.kind !== 'table')) return 0;
    const tx = n.el.querySelector('.tx,.tb'); if (!tx) return 0; const m = metrics();
    return Math.max(1, Math.ceil((tx.offsetHeight + (it.pt + it.pb) * m.k - 1) / m.row));
  }
  // Text boxes hug their text: taller text always grows the box, shorter text shrinks it if it was hugging.
  const hug = new Map();
  function fit(list, shrink) {
    if (!ui.main || (S.frame === 'mobile' && !phoneCustom())) return;
    let moved = false;
    list.forEach((it) => { const b = box(it); const need = needRows(it); if (!need || !b) return; if (need > b.h || (shrink && hug.get(it.id) !== false && need < b.h)) { b.h = need; moved = true; } });
    if (moved) ui.sheet.replaceSync(C.css(S.content, { mode: S.frame, only: page().id }));
  }
  function noteHug() { hug.clear(); if (!ui.main || (S.frame === 'mobile' && !phoneCustom())) return; items().forEach((it) => { if (it.kind === 'text' || it.kind === 'table') hug.set(it.id, needRows(it) >= box(it).h); }); }
  function refit() { if (S.content && page().canvas && ui.main) { fit(items(), false); overlay(); } }

  // ---------- selection overlay ----------
  const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  function overlay() {
    if (!ui.main) return;
    ui.over.textContent = '';
    const base = ui.wrap.getBoundingClientRect();
    const sel = selected();
    sel.forEach((it) => {
      const n = nodes.get(it.id); if (!n || !n.el.isConnected) return;
      const el = n.el;
      const rot = it.rot || 0; const r = el.getBoundingClientRect();
      const w = el.offsetWidth; const hh = el.offsetHeight;
      const o = h('div', { class: `sel${S.edit === it.id ? ' editing' : ''}${isShared(it) ? ' shared' : ''}` });
      Object.assign(o.style, { width: `${w}px`, height: `${hh}px`, left: `${r.left - base.left + (r.width - w) / 2}px`, top: `${r.top - base.top + (r.height - hh) / 2}px`, rotate: `${rot}deg` });
      if (sel.length === 1 && !S.edit && !it.lock && !(S.frame === 'mobile' && !phoneCustom())) (touch ? ['e', 's', 'w'] : HANDLES).forEach((d) => { if (it.bleed && /[ew]/.test(d)) return; o.append(h('b', { class: `hd ${d}`, 'data-h': d })); });
      ui.over.append(o);
    });
  }
  function hint() {
    bar(); let t = '';
    if (touch) { ui.hint.textContent = t = S.cell || S.edit || ui.sheetOpen ? '' : S.sel.size ? 'Drag to move. Tap again to edit.' : ''; ui.hint.hidden = !t; return; }
    if (S.cell) t = 'Tab moves to the next cell. Esc when done.';
    else if (S.edit) t = `Select letters to style just those. ${isMac ? '⌥' : 'Alt+'}←/→ kerns at the cursor. Esc when done.`;
    else if (S.frame === 'mobile' && page().canvas && page().canvas.phone === 'auto') t = 'Phone layout stacks automatically. Drag anything to arrange it by hand.';
    else if (S.sel.size) t = `Drag to move on the grid. Hold ${isMac ? '⌘' : 'Ctrl'} to place freely. ${isMac ? '⌥' : 'Alt+'}arrows nudge by 1 px.`;
    ui.hint.textContent = t; ui.hint.hidden = !t;
  }
  function select(ids, keepTab) { S.sel = new Set(ids); marks(); overlay(); hint(); if (!keepTab) panels(); }

  // ---------- pointer: select, move, resize ----------
  // By touch, a swipe scrolls the page, a tap selects, and only something already selected can be dragged.
  let touch = window.matchMedia('(pointer: coarse)').matches; let slid = false;
  function onDown(e) {
    if (e.button !== 0 || !ui.main) return;
    touch = e.pointerType === 'touch'; slid = false;
    if (touch && !e.isPrimary) return;
    const hd = e.target.closest('.hd');
    if (hd) return startResize(e, hd.dataset.h);
    const el = e.target.closest('.cv-item');
    if (touch) { if (!S.edit && el && S.sel.has(el.id.slice(2)) && !el.classList.contains('locked')) startMove(e); return; }
    if (S.edit) { if (el && el.id === `i-${S.edit}` && (!S.cell || e.target.closest('.td') === cellOf())) return; stopEdit(); }
    if (e.target.closest('.blank')) return;
    document.activeElement && document.activeElement !== document.body && document.activeElement.blur();
    if (!el || el.classList.contains('locked')) { if (!e.shiftKey) select([]); if (e.target.closest('.wrap,.frame-wrap')) marquee(e); return; }
    e.preventDefault(); ui.stage.focus({ preventScroll: true });
    const id = el.id.slice(2);
    if (e.shiftKey) { const s = new Set(S.sel); if (s.has(id)) s.delete(id); else s.add(id); select(s); return; }
    if (!S.sel.has(id)) select([id]);
    startMove(e);
  }
  function onTap(e) {
    if (!touch || slid || !ui.main || e.target.closest('.blank,.hd')) return;
    const el = e.target.closest('.cv-item'); const td = e.target.closest('.td');
    if (S.edit) { if (el && el.id === `i-${S.edit}` && (!S.cell || td === cellOf())) return; stopEdit(); }
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    const it = el && !el.classList.contains('locked') && item(el.id.slice(2)); if (!it) return select([]);
    if (!S.sel.has(it.id)) { if (it.kind === 'table' && td) S.row = +td.dataset.r; return select([it.id]); }
    away();
    if (it.kind === 'text') startEdit(it, e); else if (it.kind === 'table' && td) startCell(it, +td.dataset.r, +td.dataset.c, e);
  }
  function track(e, move, end) {
    const x0 = e.clientX; const y0 = e.clientY; const s0 = ui.stage.scrollTop; let last = e; let on = false; let raf = 0;
    const tick = () => {
      raf = 0; const r = ui.stage.getBoundingClientRect();
      const v = last.clientY > r.bottom - 40 ? 12 : last.clientY < r.top + 40 ? -12 : 0;
      if (on && v) { ui.stage.scrollTop += v; run(); raf = requestAnimationFrame(tick); }
    };
    const run = () => move(last.clientX - x0, last.clientY - y0 + ui.stage.scrollTop - s0, last);
    const mv = (ev) => { last = ev; if (!on && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return; on = true; slid = true; S.busy = true; run(); if (!raf) raf = requestAnimationFrame(tick); };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); cancelAnimationFrame(raf); S.busy = false; if (end) end(on); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  }
  function startMove(e) {
    let start = null; let m = null; const key = `move${e.timeStamp}`;
    track(e, (dx, dy, ev) => {
      if (!start) {
        if (S.frame === 'mobile' && !phoneCustom()) freezePhone();
        m = metrics(); start = selected().filter((i) => !i.lock).map((i) => ({ i, b: { ...box(i) }, dx: i.dx, dy: i.dy }));
        ui.frame.classList.add('dragging');
      }
      if (!start.length) return;
      const free = (ev.metaKey || ev.ctrlKey) && S.frame === 'desktop';
      let cx = Math.round(dx / m.step); let cy = Math.round(dy / m.row);
      cx = clamp(cx, -Math.min(...start.map((s) => s.b.x)), Math.min(...start.map((s) => m.cols - s.b.x - Math.min(s.b.w, m.cols))));
      cy = Math.max(cy, -Math.min(...start.map((s) => s.b.y)));
      mutate(key, () => start.forEach((s) => {
        const b = box(s.i);
        if (!s.i.bleed) b.x = s.b.x + cx;
        b.y = s.b.y + cy;
        if (S.frame === 'desktop') { s.i.dx = free ? round(s.dx + (dx - cx * m.step) / m.k, 1) : s.dx; s.i.dy = free ? round(s.dy + (dy - cy * m.row) / m.k, 1) : s.dy; }
      }));
    }, (moved) => {
      ui.frame.classList.remove('dragging');
      if (moved) panels(); else if (touch) return; else if (S.sel.size > 1 && !e.shiftKey) { const el = e.target.closest('.cv-item'); if (el) select([el.id.slice(2)]); }
    });
  }
  function startResize(e, d) {
    e.preventDefault(); e.stopPropagation();
    const it = selected()[0]; const b0 = { ...box(it) }; const m = metrics(); const key = `size${e.timeStamp}`;
    const ratio = it.kind === 'image' || it.kind === 'video';
    noteHug(); ui.frame.classList.add('dragging');
    track(e, (dx, dy, ev) => {
      const cx = Math.round(dx / m.step); const cy = Math.round(dy / m.row);
      mutate(key, () => {
        const b = box(it); let { x, y, w, h: hh } = b0;
        if (d.includes('e')) w = clamp(b0.w + cx, 1, m.cols - b0.x);
        if (d.includes('w')) { const nx = clamp(b0.x + cx, 0, b0.x + b0.w - 1); w = b0.w + b0.x - nx; x = nx; }
        if (d.includes('s')) hh = Math.max(1, b0.h + cy);
        if (d.includes('n')) { const ny = clamp(b0.y + cy, 0, b0.y + b0.h - 1); hh = b0.h + b0.y - ny; y = ny; }
        if (ratio && ev.shiftKey && d.length === 2) { // keep the proportions the box had
          const r = (b0.w * m.step - m.gap) / (b0.h * m.row); const nh = Math.max(1, Math.round((w * m.step - m.gap) / r / m.row));
          if (d.includes('n')) y = Math.max(0, b0.y + b0.h - nh); hh = nh;
        }
        Object.assign(b, { x, y, w, h: hh });
      });
      if (it.kind === 'text' || it.kind === 'table') { fit([it], !/[ns]/.test(d)); overlay(); }
    }, () => { ui.frame.classList.remove('dragging'); panels(); });
  }
  function marquee(e) {
    const base = ui.wrap.getBoundingClientRect(); const q = h('div', { class: 'marquee' });
    track(e, (dx, dy, ev) => {
      const now = ui.wrap.getBoundingClientRect(); const x1 = e.clientX - base.left; const y1 = e.clientY - base.top; const x2 = ev.clientX - now.left; const y2 = ev.clientY - now.top;
      const r = { l: Math.min(x1, x2), t: Math.min(y1, y2), r: Math.max(x1, x2), b: Math.max(y1, y2) };
      S.sel = new Set(items().filter((i) => !i.lock).filter((i) => { const n = nodes.get(i.id); if (!n) return false; const a = n.el.getBoundingClientRect(); return a.left - now.left < r.r && a.right - now.left > r.l && a.top - now.top < r.b && a.bottom - now.top > r.t; }).map((i) => i.id));
      overlay(); ui.over.append(q); Object.assign(q.style, { left: `${r.l}px`, top: `${r.t}px`, width: `${r.r - r.l}px`, height: `${r.b - r.t}px` });
    }, (moved) => { q.remove(); if (moved) panels(); });
  }
  // Turn the automatic phone stack into real grid positions, exactly where things are now.
  function freezePhone() {
    const m = metrics(); const top = ui.main.getBoundingClientRect(); 
    mutate(null, () => {
      items().forEach((it) => {
        const n = nodes.get(it.id); if (!n) return; const r = n.el.getBoundingClientRect();
        const x = clamp(Math.round((r.left - top.left - m.mar) / m.step), 0, C.PHONE_COLS - 1);
        it.m = { x, y: Math.max(0, Math.round((r.top - top.top) / m.row)), w: clamp(Math.ceil((r.width + m.gap - 1) / m.step), 1, C.PHONE_COLS - x), h: Math.max(1, Math.ceil((r.height - 1) / m.row)) };
      });
      page().canvas.phone = 'custom';
    });
    toast('Phone layout is now arranged by hand.');
  }

  // ---------- text editing ----------
  function onDouble(e) {
    const el = e.target.closest('.cv-item'); if (!el) return;
    const it = item(el.id.slice(2)); if (!it || it.lock) return;
    if (it.kind === 'text') { if (S.edit !== it.id) startEdit(it, e); } else if (it.kind === 'table') { const td = e.target.closest('.td'); if (td) startCell(it, +td.dataset.r, +td.dataset.c, e); } else if (it.kind === 'image' || it.kind === 'video') chooseMedia(it.kind).then((n) => n && setMedia(it, n));
  }
  const txOf = (id) => { const n = nodes.get(id); return n && n.el.querySelector('.tx'); };
  function startEdit(it, e) {
    stopEdit(); select([it.id], true); noteHug();
    S.edit = it.id; S.range = [0, 0];
    const tx = txOf(it.id);
    tx.setAttribute('contenteditable', 'plaintext-only'); if (tx.contentEditable !== 'plaintext-only') tx.setAttribute('contenteditable', 'true');
    tx.setAttribute('spellcheck', 'true'); tx.setAttribute('role', 'textbox'); tx.setAttribute('aria-label', 'Edit text');
    tx.addEventListener('input', onInput);
    tx.focus({ preventScroll: true });
    if (e && document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(e.clientX, e.clientY); if (r && tx.contains(r.startContainer)) { const s = getSelection(); s.removeAllRanges(); s.addRange(r); s.modify && (s.modify('move', 'backward', 'word'), s.modify('extend', 'forward', 'word')); } } else { const s = getSelection(); s.selectAllChildren(tx); }
    overlay(); hint(); panels();
  }
  // ---------- table cells ----------
  const cellOf = () => { const n = S.cell && nodes.get(S.edit); return n && n.el.querySelector(`[data-r="${S.cell[0]}"][data-c="${S.cell[1]}"]`); };
  function startCell(it, r, c, e) {
    if (S.edit) stopEdit();
    select([it.id], true); render(); noteHug(); S.edit = it.id; S.cell = [r, c]; S.row = r; S.range = null;
    const td = cellOf(); if (!td) { S.edit = null; S.cell = null; return; }
    td.setAttribute('contenteditable', 'plaintext-only'); if (td.contentEditable !== 'plaintext-only') td.setAttribute('contenteditable', 'true');
    td.addEventListener('input', () => { const t = readRuns(td).map((x) => x.t).join('').replace(/\n$/, ''); mutate(`cell${it.id}${r}-${c}`, () => { it.rows[r].c[c] = t; it.ph = false; }); fit([it], true); overlay(); });
    td.focus({ preventScroll: true }); const s = getSelection(); s.selectAllChildren(td);
    if (e && document.caretRangeFromPoint) { const q = document.caretRangeFromPoint(e.clientX, e.clientY); if (q && td.contains(q.startContainer)) { s.removeAllRanges(); s.addRange(q); } }
    overlay(); hint(); panels();
  }
  function stopCell(silent) {
    const it = item(S.edit); const td = cellOf(); const id = S.edit; S.edit = null; S.cell = null; if (td) td.blur(); nodes.delete(id);
    if (!silent) { render(); if (it) fit([it], true); overlay(); panels(); }
  }
  function moveCell(d) { const it = item(S.edit); let [r, c] = S.cell; const w = it.rows[r].c.length; c += d; if (c >= w) { c = 0; r++; } if (c < 0) { c = w - 1; r--; } if (r < 0 || r >= it.rows.length) return stopEdit(); startCell(it, r, c); }
  function rowOp(op) {
    const it = selected()[0]; if (S.edit) stopEdit(); let r = clamp(S.row || 0, 0, Math.max(0, it.rows.length - 1)); const w = it.rows.length ? it.rows[0].c.length : 4;
    mutate(null, () => {
      if (op === 'add') { it.rows.splice(it.rows.length ? r + 1 : 0, 0, { c: Array(w).fill(''), l: '' }); if (it.rows.length > 1) r += 1; } else if (op === 'dup') { it.rows.splice(r + 1, 0, clone(it.rows[r])); r += 1; } else if (op === 'del') { it.rows.splice(r, 1); r = Math.max(0, r - 1); } else { const t = r + op; if (t >= 0 && t < it.rows.length) { [it.rows[r], it.rows[t]] = [it.rows[t], it.rows[r]]; r = t; } }
    });
    S.row = r; noteHug(); fit([it], true); if (op === 'add') startCell(it, r, 0); else { overlay(); panels(); }
  }
  function setCols(n) { const it = selected()[0]; if (S.edit) stopEdit(); mutate(null, () => it.rows.forEach((r) => { while (r.c.length < n) r.c.push(''); r.c.length = n; })); panels(); }

  function stopEdit(silent) {
    if (!S.edit) return;
    if (S.cell) return stopCell(silent);
    const it = item(S.edit); const tx = txOf(S.edit); S.edit = null; S.range = null;
    mark(null);
    if (tx) { tx.removeEventListener('input', onInput); tx.blur(); }
    if (it) {
      const before = JSON.stringify(it.runs);
      const runs = clone(it.runs); while (runs.length && /\n+$/.test(runs[runs.length - 1].t)) { const l = runs[runs.length - 1]; l.t = l.t.replace(/\n+$/, ''); if (!l.t) runs.pop(); else break; }
      it.runs = C.mergeRuns(runs); nodes.delete(it.id);
      if (!C.plain(it).trim() && !silent) { const l = listOf(it.id); l.splice(l.indexOf(it), 1); S.sel.delete(it.id); }
      if (!silent) { if (before !== JSON.stringify(it.runs) || !it.runs.length) changed(); else render(); fit([it], true); overlay(); panels(); }
    }
  }
  // Read the edited DOM back into runs. <br> and block elements some browsers insert become line breaks.
  function readRuns(tx) {
    const out = [];
    const walk = (n, s) => {
      if (n.nodeType === 3) { out.push({ t: n.data.replace(/\u00a0/g, ' '), s }); return; }
      if (n.nodeName === 'BR') { out.push({ t: '\n', s }); return; }
      if (n !== tx && n.dataset && n.dataset.s) { try { s = JSON.parse(n.dataset.s); } catch (e) { /* keep parent style */ } }
      n.childNodes.forEach((c) => walk(c, s));
    };
    walk(tx, {});
    return C.mergeRuns(out);
  }
  function onInput() {
    const it = item(S.edit); const tx = txOf(S.edit); const runs = readRuns(tx);
    const map = tx.querySelectorAll('span').length !== it.runs.length;
    mutate(`type${it.id}`, () => { it.runs = runs; it.ph = false; });
    // keep class names in step with the run list when typing removed or merged a styled piece
    if (map || !tx.childElementCount) redrawText(it, caret(tx)); else [...tx.querySelectorAll('span')].forEach((sp, i) => { sp.className = `r${i}`; });
    fit([it], true); overlay();
  }
  function redrawText(it, range) {
    const tx = txOf(it.id);
    const active = document.activeElement === tx;
    tx.replaceChildren(...it.runs.map((r, i) => { const sp = document.createElement('span'); sp.className = `r${i}`; sp.dataset.s = JSON.stringify(r.s || {}); sp.textContent = r.t; return sp; }));
    if (range) { if (active) setCaret(tx, range); S.range = range; mark(active ? null : range); }
  }
  function caret(tx) {
    const s = getSelection(); if (!s.rangeCount || !tx.contains(s.anchorNode)) return S.range;
    const at = (node, off) => { const r = document.createRange(); r.selectNodeContents(tx); r.setEnd(node, off); const f = r.cloneContents(); let n = 0; const w = (x) => { if (x.nodeType === 3) n += x.data.length; else if (x.nodeName === 'BR') n++; else x.childNodes.forEach(w); }; w(f); return n; };
    const r = s.getRangeAt(0); return [at(r.startContainer, r.startOffset), at(r.endContainer, r.endOffset)];
  }
  function domRange(tx, [a, b]) {
    const r = document.createRange(); r.selectNodeContents(tx); let pos = 0; let done = false;
    const w = document.createTreeWalker(tx, NodeFilter.SHOW_TEXT); let n; let last = null; let started = false;
    while ((n = w.nextNode())) { last = n; if (!started && a <= pos + n.length) { r.setStart(n, a - pos); started = true; } if (b <= pos + n.length) { r.setEnd(n, b - pos); done = true; break; } pos += n.length; }
    if (!done && last) r.setEnd(last, last.length);
    return r;
  }
  function setCaret(tx, range) { const s = getSelection(); s.removeAllRanges(); s.addRange(domRange(tx, range)); }
  // While the design panel has focus the browser hides the text selection, so it is painted instead.
  function mark(range) { if (!window.CSS || !CSS.highlights) return; CSS.highlights.delete('kept'); if (range && range[0] < range[1] && S.edit) CSS.highlights.set('kept', new Highlight(domRange(txOf(S.edit), range))); }
  function onSelection() {
    if (!S.edit || S.cell) return; const tx = txOf(S.edit); if (!tx || document.activeElement !== tx) { if (S.range && tx) mark(S.range); return; }
    const r = caret(tx); mark(null);
    if (r && (!S.range || r[0] !== S.range[0] || r[1] !== S.range[1])) { S.range = r; clearTimeout(onSelection.t); onSelection.t = setTimeout(() => { if (S.edit && document.activeElement === tx) panels(); }, 120); }
  }
  // The browser reports selection changes a frame late; read the live one before acting on it.
  function syncRange() { const tx = S.edit && !S.cell && txOf(S.edit); if (tx && document.activeElement === tx) S.range = caret(tx); }
  const hasRange = () => S.edit && S.range && S.range[1] > S.range[0];

  // ---------- applying design changes ----------
  function apply(patch, key) {
    syncRange();
    noteHug();
    const k = key === undefined ? `p:${Object.keys(patch).join()}:${[...S.sel].join()}:${S.range}` : key;
    mutate(k, () => {
      selected().forEach((it) => {
        if (it.id === S.edit && hasRange()) {
          const run = {}; let any = false;
          for (const f in patch) if (f in C.RUN) { run[f] = patch[f] === '' || patch[f] === (f === 'link' || f === 'shift' ? undefined : it[f]) ? null : patch[f]; any = true; } else if (f in it) it[f] = patch[f];
          if (any) { it.runs = C.styleRuns(it.runs, S.range[0], S.range[1], run); redrawText(it, S.range); }
          return;
        }
        for (const f in patch) if (f in it) {
          if (f === 'size' && it.kind === 'text') it.runs.forEach((r) => { if (r.s && r.s.size) r.s.size = round(r.s.size * patch.size / it.size, 1); });
          it[f] = patch[f];
        }
        if (it.ph && 'link' in patch) it.ph = false;
      });
    });
    fit(selected(), true); overlay();
  }
  function kern(dir, big) {
    if (S.cell) return;
    syncRange();
    const it = item(S.edit); let [a, b] = S.range || [0, 0]; if (a === b) { if (!a) return; a -= 1; }
    const cur = C.styleAt(it.runs, a).track; const v = clamp((cur === undefined ? it.track : cur) + dir * (big ? 50 : 10), -1000, 2000);
    mutate(`kern${it.id}${a}`, () => { it.runs = C.styleRuns(it.runs, a, b, { track: v === it.track ? null : v }); redrawText(it, S.range); });
    fit([it], true); overlay(); clearTimeout(kern.t); kern.t = setTimeout(panels, 250);
  }
  function setMedia(it, up) {
    mutate(null, () => {
      it.src = up.name || up; it.ph = false;
      if (up.ratio && S.frame === 'desktop') { const m = metrics(); const w = (it.bleed ? C.DESK : (it.w * m.step - m.gap) / m.k); it.h = clamp(Math.round(w / up.ratio / S.content.shared.grid.rowH), 1, 400); }
    });
    panels();
  }

  // ---------- adding, removing, arranging ----------
  function blank(kind) { const o = { id: rid('i'), kind, ...clone(C.defaults(C.itemSpec(kind))), m: null }; if (kind === 'text') o.runs = []; if (kind === 'table') o.rows = []; return o; }
  function viewRow() { const m = metrics(); const top = ui.stage.getBoundingClientRect().top - ui.main.getBoundingClientRect().top; return Math.max(0, Math.round((top + ui.stage.clientHeight * 0.3) / (S.frame === 'desktop' ? m.row : m.row * 2))); }
  function place(list) {
    if (!page().canvas) mutate(null, () => { page().canvas = newCanvas(); });
    mutate(null, () => page().canvas.items.push(...list));
    select(list.map((i) => i.id));
  }
  async function addItem(kind, preset) {
    stopEdit(); if (!page().canvas) { mutate(null, () => { page().canvas = fromBlocks(page()); }); }
    const g = S.content.shared.grid; const it = blank(kind); const half = Math.ceil(g.cols / 3);
    Object.assign(it, { y: viewRow(), w: half, h: Math.round({ text: 40, image: 480, video: 480, embed: 360, shape: 200, table: 120, form: 420 }[kind] / g.rowH) }, preset);
    if (kind === 'text' && !it.runs.length) it.runs = [{ t: 'New text', s: {} }];
    if (kind === 'table') { it.w = g.cols; const q = Math.max(1, Math.floor(g.cols / 4)); it.starts = [0, 1, 2, 3].map((i) => i * q + 1).join(' '); it.rows = [['Year', 'Project', 'Role', 'Link'], ['2026', 'Project title', 'Design', '']].map((c) => ({ c, l: '' })); }
    if (kind === 'form') it.w = Math.min(g.cols, half + 1);
    if (kind === 'embed') { it.w = Math.min(g.cols, half * 2); const url = await askEmbed(''); if (!url) return; it.url = url; const m = metrics(); it.h = S.frame === 'desktop' ? Math.round((it.w * m.step - m.gap) / m.k * 9 / 16 / g.rowH) : it.h; }
    if ((kind === 'image' || kind === 'video') && !it.src) { const up = await chooseMedia(kind); if (!up) return; place([it]); setMedia(it, up); reveal('center'); return; }
    place([it]);
    if (kind === 'text') { fit([it], true); startEdit(item(it.id)); } reveal('center');
  }
  function askEmbed(cur) {
    const inp = h('input', { type: 'url', value: cur, placeholder: 'https://youtu.be/…', 'aria-label': 'Link', class: 'wide-in' }); const err = h('p', { class: 'err', role: 'alert' });
    return dialog('Embed a video or prototype', (close) => {
      const go = () => { if (C.parseEmbed(inp.value)) close(inp.value.trim()); else err.textContent = 'That link isn’t from YouTube, Vimeo or Figma. Copy the address of the video or prototype itself.'; };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
      return h('div', null, h('p', { text: 'Paste a link from YouTube, Vimeo or Figma.' }), inp, err, h('button', { type: 'button', class: 'btn primary', text: 'Add embed', onclick: go }));
    });
  }
  function removeSel() { const ids = S.sel; if (!ids.size) return; mutate(null, () => { S.content.shared.items = S.content.shared.items.filter((i) => !ids.has(i.id) || i.lock); page().canvas.items = page().canvas.items.filter((i) => !ids.has(i.id) || i.lock); }); select([]); }
  function copies(list, down) { return list.map((s) => { const c = clone(s); c.id = rid('i'); c.y += down; if (c.m) c.m.y += down; return c; }); }
  function duplicate() { const l = selected(); if (l.length) place(copies(l, 2)); }
  function order(dir) {
    mutate(null, () => { for (const l of [S.content.shared.items, page().canvas.items]) { const s = l.filter((i) => S.sel.has(i.id)); if (!s.length) continue; const idx = l.indexOf(s[0]); const rest = l.filter((i) => !S.sel.has(i.id)); const at = dir === 'top' ? rest.length : dir === 'bottom' ? 0 : clamp(idx + dir, 0, rest.length); rest.splice(at, 0, ...s); l.splice(0, l.length, ...rest); } });
    layers();
  }
  function toShared(on) { mutate(null, () => selected().forEach((it) => { const from = on ? page().canvas.items : S.content.shared.items; const to = on ? S.content.shared.items : page().canvas.items; const i = from.indexOf(it); if (i >= 0) { from.splice(i, 1); to.push(it); } })); panels(); }
  function nudge(dx, dy, e) {
    const list = selected().filter((i) => !i.lock); if (!list.length) return;
    if (S.frame === 'mobile' && !phoneCustom()) freezePhone();
    const m = metrics();
    mutate(`nudge${[...S.sel]}`, () => list.forEach((it) => {
      const b = box(it);
      if (e.altKey && S.frame === 'desktop') { const k = e.shiftKey ? 10 : 1; it.dx = clamp(it.dx + dx * k, -C.DESK, C.DESK); it.dy = clamp(it.dy + dy * k, -C.DESK, C.DESK); } else if (e.shiftKey) { b.w = clamp(b.w + dx, 1, m.cols - b.x); b.h = Math.max(1, b.h + dy); } else { if (!it.bleed) b.x = clamp(b.x + dx, 0, m.cols - Math.min(b.w, m.cols)); b.y = Math.max(0, b.y + dy); }
    }));
    clearTimeout(nudge.t); nudge.t = setTimeout(panels, 200);
  }

  // ---------- keyboard ----------
  function onKey(e) {
    if (!S.content || document.querySelector('dialog[open]')) return;
    const mod = e.metaKey || e.ctrlKey; const k = e.key.toLowerCase(); const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !e.target.closest('.stage');
    if (mod && k === 'z' && !inField) { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
    if (mod && k === 's') { e.preventDefault(); return flush().then(() => toast('Draft saved.')).catch((x) => toast(x.message, 'err')); }
    if (inField) { if (e.key === 'Escape') e.target.blur(); return; }
    if (S.edit) {
      if (e.key === 'Escape') { e.preventDefault(); stopEdit(); ui.stage.focus({ preventScroll: true }); } else if (S.cell && e.key === 'Tab') { e.preventDefault(); moveCell(e.shiftKey ? -1 : 1); } else if (e.altKey && (k === 'arrowleft' || k === 'arrowright')) { e.preventDefault(); kern(k === 'arrowright' ? 1 : -1, e.shiftKey); } else if (mod && 'biu'.includes(k)) {
        e.preventDefault(); syncRange(); if (hasRange()) { const it = item(S.edit); const st = { ...it, ...C.styleAt(it.runs, S.range[0]) }; apply(k === 'b' ? { weight: st.weight >= 600 ? 400 : 700 } : k === 'i' ? { italic: !st.italic } : { deco: st.deco === 'underline' ? 'none' : 'underline' }); panels(); }
      }
      return;
    }
    if (e.target.closest('button,a,[role=listbox]') && [' ', 'Enter'].includes(e.key)) return;
    const arrows = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
    if (arrows && S.sel.size) { e.preventDefault(); return nudge(arrows[0], arrows[1], e); }
    if (mod) {
      if (k === 'd') { e.preventDefault(); duplicate(); } else if (k === 'a') { e.preventDefault(); select(page().canvas ? page().canvas.items.filter((i) => !i.lock).map((i) => i.id) : []); } else if (k === 'c' && S.sel.size && e.altKey) copyStyle();
      return;
    }
    if (e.altKey) return;
    if (e.key === 'Escape') return select([]);
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return removeSel(); }
    if (e.key === 'Enter' && S.sel.size === 1 && selected()[0].kind === 'text') { e.preventDefault(); return startEdit(selected()[0]); }
    if (k === ']') return order(1); if (k === '[') return order(-1);
    if (k === 'g') { S.guides = !S.guides; return render(); }
    const add = { t: 'text', i: 'image', v: 'video', e: 'embed', s: 'shape', b: 'table' }[k]; if (add) { e.preventDefault(); addItem(add); }
  }
  // Items travel through the real clipboard, so they also paste into another tab of the editor, and their words into any app.
  const CLIP = 'application/x-portfolio-items';
  function onCopy(e) {
    if (S.edit || !S.sel.size || document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA)$/.test(e.target.tagName) || (String(getSelection()) && !ui.stage.contains(getSelection().anchorNode))) return;
    const list = selected().filter((i) => e.type === 'copy' || !i.lock); if (!list.length) return;
    e.preventDefault(); e.clipboardData.setData(CLIP, JSON.stringify(list)); e.clipboardData.setData('text/plain', list.filter((i) => i.kind === 'text').map(C.plain).join('\n'));
    if (e.type === 'cut') removeSel();
  }
  async function onPaste(e) {
    if (S.edit || document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    const files = [...e.clipboardData.files]; const text = e.clipboardData.getData('text/plain').trim();
    if (files.length) { e.preventDefault(); return addFiles(files); }
    let own = null; try { own = JSON.parse(e.clipboardData.getData(CLIP) || 'null'); } catch (err) { /* not ours */ }
    if (Array.isArray(own)) { own = own.filter((i) => i && Object.hasOwn(C.KINDS, i.kind)).map((i) => ({ ...blank(i.kind), ...i })); e.preventDefault(); if (own.length) place(copies(own, 2)); return; }
    if (C.parseEmbed(text)) { e.preventDefault(); const g = S.content.shared.grid; const it = blank('embed'); Object.assign(it, { url: text, y: viewRow(), w: Math.ceil(g.cols / 2), h: Math.round(380 / g.rowH) }); return place([it]); }
    if (text) { e.preventDefault(); const it = blank('text'); Object.assign(it, { y: viewRow(), w: Math.ceil(S.content.shared.grid.cols / 2), runs: [{ t: text.slice(0, 20000), s: {} }] }); place([it]); fit([it], true); overlay(); }
  }
  function onDrop(e) {
    e.preventDefault(); ui.stage.classList.remove('drop'); const files = [...e.dataTransfer.files]; if (!files.length || !ui.main) return;
    const m = metrics(); const r = ui.main.getBoundingClientRect();
    addFiles(files, S.frame === 'desktop' ? { x: clamp(Math.floor((e.clientX - r.left - m.mar) / m.step), 0, m.cols - 1), y: Math.max(0, Math.round((e.clientY - r.top) / m.row)) } : null);
  }
  async function addFiles(files, at) {
    const g = S.content.shared.grid; let x = at ? at.x : 0; let y = at ? at.y : viewRow(); const made = [];
    for (const f of files) {
      let up; try { up = await upload(f); } catch (err) { toast(`${f.name}: ${err.message}`, 'err'); continue; }
      if (up.kind === 'font') { addFont(up, f.name); continue; }
      const it = blank(up.kind); const w = Math.min(Math.ceil(g.cols / 3), g.cols); if (x + w > g.cols) x = Math.max(0, g.cols - w);
      const m = metrics(); const px = S.frame === 'desktop' ? (w * m.step - m.gap) / m.k : 460;
      Object.assign(it, { src: up.name, x, y, w, h: clamp(Math.round(px / (up.ratio || 1.5) / g.rowH), 1, 200) }); made.push(it);
      x += w; if (x + w > g.cols) { x = 0; y += it.h + 1; }
    }
    if (made.length) place(made);
  }

  // ---------- media ----------
  // Big photos are resized to 2600 px and re-encoded before upload, so pages stay fast.
  async function shrink(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); const k = Math.min(1, 2600 / Math.max(bmp.width, bmp.height));
      const cv = h('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k); cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      if (k === 1 && file.size < 900 * 1024 && file.type !== 'image/jpeg') return file;
      const out = await new Promise((r) => cv.toBlob(r, 'image/webp', 0.88)); return out && (k < 1 || out.size < file.size || file.type === 'image/jpeg') ? out : file;
    } catch (e) { return file; }
  }
  const mediaKind = (name) => (/\.(mp4|webm)$/.test(name) ? 'video' : /\.(woff2?|ttf|otf)$/.test(name) ? 'font' : 'image');
  function ratioOf(name) {
    return new Promise((res) => {
      const k = mediaKind(name); const t = setTimeout(() => res(0), 6000); const ok = (v) => { clearTimeout(t); res(v); };
      if (k === 'image') { const i = new Image(); i.onload = () => ok(i.naturalWidth / i.naturalHeight); i.onerror = () => ok(0); i.src = `/media/${name}`; } else if (k === 'video') { const v = document.createElement('video'); v.preload = 'metadata'; v.muted = true; v.onloadedmetadata = () => { if (!v.videoWidth) toast('This video’s format may not play in browsers. Export it as H.264 MP4.', 'err'); ok(v.videoWidth / v.videoHeight || 0); }; v.onerror = () => { toast('This video won’t play in browsers. Export it as H.264 MP4.', 'err'); ok(0); }; v.src = `/media/${name}`; } else ok(0);
    });
  }
  async function upload(file) {
    if (/\.hei[cf]$/i.test(file.name)) throw new Error('HEIC photos don’t show in most browsers. Export it as JPG first.');
    toast('Uploading…'); const fd = new FormData(); fd.append('file', await shrink(file), 'upload');
    const r = await api('POST', '/media', fd, true); document.querySelectorAll('.toast').forEach((t) => t.remove());
    return { name: r.name, kind: mediaKind(r.name), ratio: await ratioOf(r.name) };
  }
  function chooseMedia(kind) {
    const accept = { image: 'image/jpeg,image/png,image/webp,image/gif', video: 'video/mp4,video/webm,video/quicktime', font: '.woff2,.woff,.ttf,.otf' }[kind]; const noun = { image: 'photo', video: 'video', font: 'typeface' }[kind];
    return dialog(`Choose a ${noun}`, (close) => {
      const inp = h('input', { type: 'file', accept, class: 'file', 'aria-label': `Upload a ${noun}` }); const err = h('p', { class: 'err', role: 'alert' });
      const send = async (f) => { if (!f) return; err.textContent = ''; try { const up = await upload(f); if (up.kind !== kind) { err.textContent = `That file isn’t a ${noun}.`; return; } close({ ...up, file: f.name }); } catch (e) { err.textContent = e.message; } };
      inp.addEventListener('change', () => send(inp.files[0]));
      const zone = h('label', { class: 'zone' }, inp, h('span', { text: `Drop a ${noun} here or click to browse` }), kind === 'video' ? h('span', { class: 'muted', text: 'MP4 or WebM, up to 60 MB. For longer videos, embed from YouTube or Vimeo.' }) : null);
      zone.addEventListener('dragover', (e) => { e.preventDefault(); }); zone.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); send(e.dataTransfer.files[0]); });
      const lib = h('div', { class: 'lib' });
      if (kind !== 'font') api('GET', '/media').then((l) => { l.filter((m) => mediaKind(m.name) === kind).forEach((m) => lib.append(h('button', { type: 'button', class: 'lib-b', 'aria-label': `Use this ${noun}`, onclick: async () => close({ name: m.name, ratio: await ratioOf(m.name) }) }, kind === 'image' ? h('img', { src: `/media/${m.name}`, alt: '', loading: 'lazy' }) : h('video', { src: `/media/${m.name}`, muted: true, preload: 'metadata' })))); }).catch((e) => { err.textContent = e.message; });
      return h('div', null, zone, err, lib);
    }, null, true);
  }
  function addFont(up, name) { const f = { id: `u${up.name.slice(0, 24)}`, name: name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '), file: up.name }; mutate(null, () => { if (!S.content.shared.fonts.some((x) => x.id === f.id)) S.content.shared.fonts.push(f); }); ensureFont(f.id); toast(`${f.name} added to your typefaces.`); panels(); return f.id; }

  // ---------- layers ----------
  const label = (it) => it.name || (it.kind === 'table' && it.rows.length ? it.rows[0].c.filter(Boolean).join(', ').slice(0, 40) : '') || (it.kind === 'text' ? C.plain(it).replace(/\s+/g, ' ').trim().slice(0, 40) || 'Empty text' : C.KINDS[it.kind].label);
  function layers() {
    ui.left.textContent = ''; if (!page().canvas) return;
    const list = (title, l) => l.length && ui.left.append(h('h2', { text: title }), h('ul', null, [...l].reverse().map((it) => h('li', null, h('button', { type: 'button', class: `layer${S.sel.has(it.id) ? ' on' : ''}${it.hide ? ' off' : ''}`, 'aria-pressed': String(S.sel.has(it.id)), onclick: (e) => { stopEdit(); away(); if (e.shiftKey) select([...S.sel, it.id]); else { select([it.id]); const n = nodes.get(it.id); if (n) n.el.scrollIntoView({ block: 'nearest' }); overlay(); } } }, icon(it.kind), h('span', { text: label(it) }), it.lock ? icon('lock') : it.pin ? icon('pin') : null)))));
    list('On every page', S.content.shared.items); list('This page', page().canvas.items);
  }

  // ---------- design panel controls ----------
  function row(lab, ...kids) { return h('div', { class: 'row' }, h('span', { class: 'lab', text: lab }), h('div', { class: 'ctl' }, kids)); }
  function num(lab, get, set, o) {
    o = o || {}; const show = () => { const v = get(); return v === undefined || v === null ? '' : String(round(v, 3)); };
    const inp = h('input', { type: 'text', inputmode: 'decimal', value: show(), 'aria-label': o.aria || lab, placeholder: o.placeholder || '' }); const step = o.step || 1;
    const put = (v) => { v = clamp(round(v, 3), o.min === undefined ? -1e4 : o.min, o.max === undefined ? 1e5 : o.max); set(v); inp.value = String(v); };
    inp.addEventListener('change', () => { const v = parseFloat(inp.value.replace(',', '.')); if (Number.isFinite(v)) put(v); else if (o.empty !== undefined && !inp.value.trim()) set(o.empty); inp.value = show(); });
    inp.addEventListener('focus', () => inp.select());
    inp.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); put((parseFloat(inp.value) || 0) + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1)); } if (e.key === 'Enter') inp.blur(); });
    const cap = h('span', { class: 'cap', title: 'Drag to change', text: lab });
    cap.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') return; e.preventDefault(); const v0 = parseFloat(show()) || 0; const mv = (ev) => put(v0 + Math.round((ev.clientX - e.clientX) / 3) * step); const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); }; window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); });
    return h('label', { class: 'num' }, cap, inp, o.unit ? h('span', { class: 'unit', text: o.unit }) : null);
  }
  function pick(lab, val, opts, set) { const s = h('select', { 'aria-label': lab }, opts.map(([v, t]) => h('option', { value: v, text: t }))); s.value = val; s.addEventListener('change', () => set(s.value)); return s; }
  function seg(lab, val, opts, set) { const g = h('div', { class: 'seg', role: 'group', 'aria-label': lab }); opts.forEach(([v, ic, t]) => { const b = h('button', { type: 'button', class: `ib${v === val ? ' on' : ''}`, title: t, 'aria-label': t, 'aria-pressed': String(v === val), onclick: () => { set(v); g.querySelectorAll('button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); } }, ICONS[ic] ? icon(ic) : h('span', { text: ic })); g.append(b); }); return g; }
  function check(lab, val, set) { const i = h('input', { type: 'checkbox', 'aria-label': lab }); i.checked = !!val; i.addEventListener('change', () => set(i.checked)); return h('label', { class: 'chk' }, i, h('span', { text: lab })); }
  function textIn(lab, val, set, o) { o = o || {}; const i = h(o.lines ? 'textarea' : 'input', { value: val || '', rows: o.lines || null, placeholder: o.placeholder || '', maxlength: o.max || 300, 'aria-label': lab, list: o.list || null, spellcheck: o.list ? 'false' : null }); i.addEventListener(o.late ? 'change' : 'input', () => set(i.value, i)); return i; }
  function siteColors() { const s = new Set(); JSON.stringify(S.content).replace(/"(#[0-9a-f]{6})"/g, (m, c) => { s.add(c); return m; }); return [...s].slice(0, 14); }
  function color(lab, val, set, o) {
    o = o || {}; const native = h('input', { type: 'color', value: val || o.fallback || '#000000', 'aria-label': lab }); const hex = h('input', { type: 'text', class: 'hex', value: val || '', placeholder: o.none || 'None', maxlength: 7, 'aria-label': `${lab} hex`, spellcheck: 'false' });
    const sw = h('span', { class: `swatch${val ? '' : ' none'}` }, native); const paint = (v) => { sw.classList.toggle('none', !v); native.style.setProperty('--c', v || 'transparent'); hex.value = v; if (v) native.value = v; }; paint(val || '');
    native.addEventListener('input', () => { set(native.value); paint(native.value); });
    hex.addEventListener('change', () => { let v = hex.value.trim().toLowerCase(); if (v && v[0] !== '#') v = `#${v}`; if (/^#[0-9a-f]{3}$/.test(v)) v = `#${[...v.slice(1)].map((c) => c + c).join('')}`; if (v === '' && !o.need) { set(''); paint(''); } else if (C.HEX.test(v)) { set(v); paint(v); } else hex.value = val || ''; });
    const dots = h('div', { class: 'dots' }, siteColors().map((c) => { const b = h('button', { type: 'button', class: 'dot', title: c, 'aria-label': `Use ${c}`, onclick: () => { set(c); paint(c); } }); b.style.background = c; return b; }));
    return h('div', { class: 'color' }, h('div', { class: 'color-top' }, sw, hex, !o.need ? h('button', { type: 'button', class: 'ib sm', title: 'Clear', 'aria-label': `Clear ${lab.toLowerCase()}`, onclick: () => { set(''); paint(''); } }, icon('x')) : null), dots);
  }
  function fontPick(val, set, inherit) {
    const cur = C.fontInfo(val, S.content.shared); const b = h('button', { type: 'button', class: 'font-b', text: cur ? cur.label : inherit, onclick: async () => {
      const id = await dialog('Typeface', (close) => {
        const q = h('input', { type: 'search', placeholder: 'Search typefaces', 'aria-label': 'Search typefaces', class: 'wide-in' }); const list = h('div', { class: 'fonts' });
        const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { ensureFont(e.target.dataset.f); io.unobserve(e.target); } }), { root: list });
        const draw = () => { list.textContent = ''; const all = S.content.shared.fonts.map((f) => C.fontInfo(f.id, S.content.shared)).concat(C.FONTS, C.SYSTEM_FONTS).filter((f) => f.label.toLowerCase().includes(q.value.toLowerCase())); if (inherit && !q.value) list.append(h('button', { type: 'button', class: 'font-o', text: inherit, onclick: () => close({ id: '' }) })); let grp = ''; all.forEach((f) => { if (f.group !== grp) { grp = f.group; list.append(h('h3', { text: grp })); } const o = h('button', { type: 'button', class: `font-o${f.id === val ? ' on' : ''}`, 'data-f': f.id, text: f.label, onclick: () => close({ id: f.id }) }); o.style.fontFamily = C.fontStack(f.id, S.content.shared); list.append(o); io.observe(o); }); if (!all.length) list.append(h('p', { class: 'muted', text: 'No typeface by that name. You can upload your own.' })); };
        q.addEventListener('input', draw); draw(); return h('div', null, q, list);
      }, [['Upload a typeface', 'upload'], ['Cancel', null]]);
      if (id === 'upload') { const up = await chooseMedia('font'); if (up) { const f = addFont(up, up.file || 'My font'); set(f); panels(); } } else if (id) { set(id.id); panels(); }
    } }); if (cur) { ensureFont(cur.id); b.style.fontFamily = C.fontStack(cur.id, S.content.shared); } return b;
  }
  const open = new Set(['Position', 'Table', 'Type', 'Color', 'Photo', 'Video', 'Embed', 'Shape', 'Form', 'Page', 'Background', 'Link']);
  function sect(title, ...kids) { const d = h('details', { class: 'sect' }, h('summary', { text: title }), h('div', { class: 'sect-b' }, kids)); d.open = open.has(title); d.addEventListener('toggle', () => { if (d.open) open.add(title); else open.delete(title); }); return d; }
  const two = (...k) => h('div', { class: 'two' }, k);
  function linkIn(val, set) { return textIn('Link', val, (v, el) => { v = v.trim(); if (v && !/^(https?:\/\/|mailto:|\/|#)/i.test(v)) v = /@/.test(v) ? `mailto:${v}` : `https://${v}`; el.value = v; set(v); }, { late: true, list: 'page-links', placeholder: '/about or https://…', max: 600 }); }

  // ---------- design panel ----------
  function panels() {
    if (!S.content) return; topbar(); layers(); status();
    const keep = ui.right.scrollTop; ui.right.textContent = '';
    ui.right.append(h('datalist', { id: 'page-links' }, pages().map((p) => h('option', { value: pathOf(p), text: p.title }))));
    const sel = selected();
    if (!page().canvas) return; if (sel.length) itemPanel(sel); else pagePanel();
    ui.right.scrollTop = keep;
  }
  function itemPanel(sel) {
    const it = sel[0]; const many = sel.length > 1; const all = (k) => sel.every((i) => i.kind === k); const P = ui.right;
    const g = (k) => (hasRange() && k in C.RUN ? (C.styleAt(it.runs, S.range[0])[k] ?? it[k]) : it[k]); const set = (k) => (v) => apply({ [k]: v });
    const btn = (ic, t, fn, on) => h('button', { type: 'button', class: `ib${on ? ' on' : ''}`, title: t, 'aria-label': t, 'aria-pressed': on === undefined ? null : String(!!on), onclick: fn }, icon(ic));
    P.append(h('div', { class: 'head' }, h('strong', { text: many ? `${sel.length} items` : hasRange() ? 'Selected letters' : C.KINDS[it.kind].label }), h('div', { class: 'grp' },
      btn('up', 'Bring forward (])', () => order(1)), btn('down', 'Send backward ([)', () => order(-1)), btn('lock', it.lock ? 'Unlock' : 'Lock', () => { apply({ lock: !it.lock }); panels(); }, it.lock), btn('dup', `Duplicate (${MOD}D)`, duplicate), btn('trash', 'Delete', removeSel))));

    if (all('text')) {
      const desk = (t) => num(t, () => g('size'), set('size'), { min: 4, max: 800, unit: 'px' });
      const phoneSz = () => num('Phone size', () => it.sizeM || undefined, (v) => apply({ sizeM: v }), { min: 0, max: 400, placeholder: 'Auto', empty: 0 });
      const f = C.fontInfo(g('font') || S.content.shared.style.font, S.content.shared);
      P.append(sect('Type',
        fontPick(g('font'), set('font'), `Site typeface (${C.fontInfo(S.content.shared.style.font, S.content.shared).label})`),
        two(S.frame === 'mobile' && !hasRange() ? phoneSz() : desk('Size'), num('Weight', () => g('weight'), set('weight'), { min: f.min, max: f.max, step: 10 })),
        two(num('Leading', () => it.lead, set('lead'), { min: 0.5, max: 4, step: 0.01 }), num('Tracking', () => g('track'), set('track'), { min: -300, max: 2000, step: 1 })),
        two(num('Word space', () => it.word, set('word'), { min: -500, max: 3000, step: 5 }), hasRange() ? num('Shift up', () => g('shift') || 0, (v) => apply({ shift: v || '' }), { min: -400, max: 400, step: 5 }) : S.frame === 'mobile' ? desk('Desktop size') : phoneSz()),
        h('div', { class: 'line' }, seg('Align', it.align, [['left', 'al', 'Align left'], ['center', 'ac', 'Align center'], ['right', 'ar', 'Align right'], ['justify', 'aj', 'Justify']], set('align')), seg('Vertical', it.valign, [['top', 'vt', 'Top'], ['middle', 'vm', 'Middle'], ['bottom', 'vb', 'Bottom']], set('valign'))),
        h('div', { class: 'line' }, seg('Case', it.caps, [['none', 'Aa', 'As typed'], ['uppercase', 'AA', 'Uppercase'], ['lowercase', 'aa', 'Lowercase'], ['capitalize', 'Ab', 'Title case']], set('caps')), h('button', { type: 'button', class: `ib tx-i${g('italic') ? ' on' : ''}`, title: 'Italic', 'aria-label': 'Italic', 'aria-pressed': String(!!g('italic')), onclick: () => { apply({ italic: !g('italic') }); panels(); } }, 'I'), h('button', { type: 'button', class: `ib tx-u${g('deco') === 'underline' ? ' on' : ''}`, title: 'Underline', 'aria-label': 'Underline', 'aria-pressed': String(g('deco') === 'underline'), onclick: () => { apply({ deco: g('deco') === 'underline' ? 'none' : 'underline' }); panels(); } }, 'U'), h('button', { type: 'button', class: `ib tx-s${g('deco') === 'line-through' ? ' on' : ''}`, title: 'Strikethrough', 'aria-label': 'Strikethrough', 'aria-pressed': String(g('deco') === 'line-through'), onclick: () => { apply({ deco: g('deco') === 'line-through' ? 'none' : 'line-through' }); panels(); } }, 'S')),
        h('div', { class: 'line' }, check('Font kerning', it.kern, set('kern')), check('Balance lines', it.balance, set('balance'))),
        !many ? row('Reads as', pick('Reads as', it.tag, [['p', 'Paragraph'], ['h1', 'Page title (H1)'], ['h2', 'Heading (H2)'], ['h3', 'Subheading (H3)'], ['div', 'Plain']], set('tag'))) : null));
      P.append(sect('Color', row('Text', color('Text color', g('color'), set('color'), { none: 'Page', fallback: S.content.shared.style.color })), hasRange() ? null : row('Hover', color('Hover color', it.hc, set('hc'), { none: 'Same' })), hasRange() ? null : row('Behind', color('Background', it.bg, set('bg')))));
    }
    if (!many && it.kind === 'text' && !hasRange()) P.append(sect('Hover photo', mediaRow(it.peek, 'image', (up) => { apply({ peek: up ? up.name || up : '' }, null); panels(); }), h('p', { class: 'muted', text: 'Follows the pointer while someone hovers this text.' })));
    if (!many && (it.kind === 'image' || it.kind === 'video')) {
      const v = it.kind === 'video';
      P.append(sect(v ? 'Video' : 'Photo', mediaRow(it.src, it.kind, (up) => { if (up) setMedia(it, up); else { apply({ src: '' }, null); panels(); } }),
        row('Fit', pick('Fit', it.fit, [['cover', 'Fill the box'], ['contain', 'Show all of it']], set('fit'))),
        two(num('Focus X', () => it.px, set('px'), { min: 0, max: 100, unit: '%' }), num('Focus Y', () => it.py, set('py'), { min: 0, max: 100, unit: '%' })),
        v ? h('div', { class: 'line' }, check('Autoplay, muted', it.auto, set('auto')), check('Loop', it.loop, set('loop')), check('Controls', it.controls, set('controls'))) : check('Open larger on click', it.lightbox, set('lightbox')),
        v ? row('Poster', mediaRow(it.poster, 'image', (up) => { apply({ poster: up ? up.name || up : '' }, null); panels(); })) : null,
        row('Describe it', textIn('Description for screen readers', it.alt, set('alt'), { placeholder: 'For screen readers' }))));
    }
    if (!many && it.kind === 'embed') P.append(sect('Embed', h('p', { class: 'muted', text: it.url || 'No link yet' }), h('button', { type: 'button', class: 'btn', text: 'Change link', onclick: async () => { const url = await askEmbed(it.url); if (url) { apply({ url }, null); panels(); } } }), row('Title', textIn('Title', it.alt, set('alt'), { placeholder: 'For screen readers' }))));
    if (all('shape')) P.append(sect('Shape', row('Shape', pick('Shape', it.shape, [['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['line', 'Line']], (v) => { apply({ shape: v, ...(v === 'line' ? { h: 1 } : {}) }); panels(); })), row('Fill', color('Fill', it.fill, set('fill'))), it.shape === 'line' ? num('Thickness', () => it.thick, set('thick'), { min: 0.5, max: 200, step: 0.5, unit: 'px' }) : null));
    if (!many && it.kind === 'table') {
      const f = C.fontInfo(it.font || S.content.shared.style.font, S.content.shared); const r = clamp(S.row || 0, 0, Math.max(0, it.rows.length - 1)); const nc = it.rows.length ? it.rows[0].c.length : 0;
      P.append(sect('Table', h('div', { class: 'rowbar' }, h('span', { text: it.rows.length ? `Row ${r + 1} of ${it.rows.length}` : 'No rows' }), btn('plus', 'Add row below', () => rowOp('add')), btn('dup', 'Duplicate row', () => rowOp('dup')), btn('up', 'Move row up', () => rowOp(-1)), btn('down', 'Move row down', () => rowOp(1)), btn('trash', 'Delete row', () => rowOp('del'))),
        it.rows.length ? row('Row link', linkIn(it.rows[r].l, (v) => mutate(null, () => { it.rows[r].l = v; }))) : null,
        num('Columns', () => nc, (v) => setCols(Math.round(v)), { min: 1, max: 12 }), row('Start at', textIn('Grid column where each cell starts', it.starts, set('starts'), { late: true, placeholder: '1 3 5 7', max: 80 })), two(num('Line', () => it.lineW, set('lineW'), { min: 0, max: 40, step: 0.5, unit: 'px' }), num('Row space', () => it.gapY, set('gapY'), { min: 0, max: 200, unit: 'px' })), row('Line', color('Line color', it.line, set('line'), { none: 'Text' })), check('Line above the first row', it.top, set('top'))));
      P.append(sect('Type', fontPick(it.font, set('font'), 'Site typeface'), two(num('Size', () => it.size, set('size'), { min: 4, max: 200, unit: 'px' }), num('Weight', () => it.weight, set('weight'), { min: f.min, max: f.max, step: 10 })), two(num('Leading', () => it.lead, set('lead'), { min: 0.5, max: 4, step: 0.01 }), num('Tracking', () => it.track, set('track'), { min: -300, max: 2000 })), row('Color', color('Table text color', it.color, set('color'), { none: 'Page' })), row('Hover', color('Hover color', it.hc, set('hc'), { none: 'Same' })), num('Phone size', () => it.sizeM || undefined, set('sizeM'), { min: 0, max: 200, placeholder: 'Auto', empty: 0 })));
    }
    if (!many && it.kind === 'form') P.append(sect('Form', fontPick(it.font, set('font'), 'Site typeface'), num('Size', () => it.size, set('size'), { min: 8, max: 80, unit: 'px' }), row('Color', color('Color', it.color, set('color'), { none: 'Page' })), row('Button', textIn('Button label', it.submitLabel, set('submitLabel'), { max: 40 })), S.content.settings.formEndpoint ? null : h('p', { class: 'warn-t' }, 'Hidden on the live site until you connect a form address in ', h('a', { href: '/admin/manage', text: 'Settings' }), '.')));

    if (hasRange()) { P.append(sect('Link', linkIn(C.styleAt(it.runs, S.range[0]).link, (v) => apply({ link: v })))); return; }
    if (!many && it.kind !== 'form' && it.kind !== 'embed' && it.kind !== 'table') P.append(sect('Link', linkIn(it.link, set('link'))));

    const b = box(it); const bset = (k) => (v) => { noteHug(); mutate(`b${k}`, () => sel.forEach((i) => { box(i)[k] = v; })); if (k === 'w') fit(sel, true); overlay(); };
    const m = S.frame === 'mobile'; const cols = m ? C.PHONE_COLS : S.content.shared.grid.cols;
    if (!m || phoneCustom()) P.append(sect('Position', two(num('Column', () => b.x + 1, (v) => bset('x')(Math.round(v) - 1), { min: 1, max: cols }), num('Row', () => b.y + 1, (v) => bset('y')(Math.round(v) - 1), { min: 1, max: 4000 })), two(num('Width', () => b.w, (v) => bset('w')(Math.round(v)), { min: 1, max: cols, unit: 'col' }), num('Height', () => b.h, (v) => bset('h')(Math.round(v)), { min: 1, max: 2000, unit: 'row' })),
      m ? null : two(num('Offset X', () => it.dx, set('dx'), { min: -1440, max: 1440, unit: 'px' }), num('Offset Y', () => it.dy, set('dy'), { min: -1440, max: 1440, unit: 'px' })), m ? null : num('Rotate', () => it.rot, set('rot'), { min: -360, max: 360, unit: '°' }),
      check('Edge to edge', it.bleed, (v) => { apply({ bleed: v }); panels(); }), check('Show on every page', isShared(it), toShared), check('Stay on screen while scrolling', it.pin, (v) => { apply({ pin: v }); panels(); })));
    P.append(sect('Spacing and box', h('div', { class: 'two' }, [['pt', 'Top'], ['pr', 'Right'], ['pb', 'Bottom'], ['pl', 'Left']].map(([k, t]) => num(t, () => it[k], set(k), { min: 0, max: 400, unit: 'px', aria: `Padding ${t.toLowerCase()}` }))), two(num('Corners', () => it.radius, set('radius'), { min: 0, max: 1000, unit: 'px' }), num('Border', () => it.bw, set('bw'), { min: 0, max: 60, unit: 'px' })), it.bw ? row('Border', color('Border color', it.bc, set('bc'), { need: true })) : null,
      two(num('Opacity', () => it.opacity, set('opacity'), { min: 0, max: 100, unit: '%' }), pick('Blend', it.blend, C.BLENDS.map((x) => [x, x[0].toUpperCase() + x.slice(1)]), set('blend')))));
    P.append(sect('Motion', row('Appear', pick('Appear', it.anim, [['none', 'No motion'], ['fade', 'Fade'], ['rise', 'Rise'], ['mask', 'Reveal'], ['blur', 'Focus in'], ['scale', 'Grow']], set('anim'))), two(num('Delay', () => it.delay, set('delay'), { min: 0, max: 5000, step: 50, unit: 'ms' }), num('Scroll speed', () => it.speed, set('speed'), { min: -100, max: 100, step: 5 })), row('Hover', pick('Hover', it.hover, [['none', 'No change'], ['fade', 'Fade'], ['underline', 'Underline text'], ['shift', 'Slide right'], ['zoom', 'Zoom photo'], ['color', 'Gray to color']], set('hover')))));
    P.append(sect('Visibility', check('Hide on desktop and phone', it.hide, set('hide')), check('Hide on phone', it.hideM, set('hideM')), !many ? row('Layer name', textIn('Layer name', it.name, (v) => { apply({ name: v }); layers(); }, { max: 60 })) : null));
  }
  function mediaRow(name, kind, set) {
    const noun = kind === 'video' ? 'video' : 'photo';
    return h('div', { class: 'media-row' }, name ? (kind === 'video' ? h('video', { src: `/media/${name}`, muted: true, preload: 'metadata' }) : h('img', { src: `/media/${name}`, alt: '' })) : null, h('button', { type: 'button', class: 'btn', text: name ? `Replace ${noun}` : `Choose ${noun}`, onclick: async () => { const up = await chooseMedia(kind); if (up) set(up); } }), name ? h('button', { type: 'button', class: 'ib', title: 'Remove', 'aria-label': `Remove ${noun}`, onclick: () => set('') }, icon('x')) : null);
  }
  function pagePanel() {
    const p = page(); const c = p.canvas; const sh = S.content.shared; const P = ui.right; const cs = (k) => (v) => { mutate(`c${k}`, () => { c[k] = v; }); }; const ss = (k) => (v) => { noteHug(); mutate(`s${k}`, () => { sh.style[k] = v; }); }; const core = p.core;
    const st = S.content.settings;
    P.append(h('div', { class: 'head' }, h('strong', { text: isProject(p) ? 'Project page' : 'Page' }), !core ? h('button', { type: 'button', class: 'ib', title: 'Delete page', 'aria-label': 'Delete page', onclick: deletePage }, icon('trash')) : null));
    P.append(sect('Page', row('Name', textIn('Page name', p.title, (v) => { mutate('title', () => { p.title = v; }); topbar(); }, { max: 80 })), core ? null : row('Address', textIn('Page address', p.slug, (v, el) => { v = slugify(v) || p.slug; el.value = v; mutate(null, () => { p.slug = v; if (isProject(p)) p.hidden = false; }); }, { late: true, max: 60 })), row('Search text', textIn('Description for search engines', isProject(p) ? p.summary : p.seoDescription, (v) => mutate('seo', () => { p[isProject(p) ? 'summary' : 'seoDescription'] = v; }), { lines: 2 })), num('Space below', () => c.extra, cs('extra'), { min: 0, max: 400, unit: 'row' }), h('button', { type: 'button', class: 'btn', text: 'Duplicate page', onclick: duplicatePage })));
    P.append(sect('Background', row('Color', color('Page background', c.bg, cs('bg'), { none: 'Site', fallback: sh.style.bg })), row('Text', color('Page text color', c.color, cs('color'), { none: 'Site', fallback: sh.style.color })), mediaRow(c.bgImage, 'image', (up) => { cs('bgImage')(up ? up.name || up : ''); panels(); }),
      c.bgImage ? [row('Fit', pick('Background fit', c.bgFit, [['cover', 'Fill'], ['contain', 'Fit inside'], ['tile', 'Repeat']], cs('bgFit'))), two(num('Focus X', () => c.bgX, cs('bgX'), { min: 0, max: 100, unit: '%' }), num('Focus Y', () => c.bgY, cs('bgY'), { min: 0, max: 100, unit: '%' })), check('Stay still while scrolling', c.bgFixed, cs('bgFixed')), row('Tint', color('Tint color', c.tint, cs('tint'), { none: 'Black' })), num('Tint strength', () => c.tintA, cs('tintA'), { min: 0, max: 100, unit: '%' })] : null));
    P.append(sect('Phone layout', pick('Phone layout', c.phone, [['auto', 'Stack automatically'], ['custom', 'Arranged by hand']], (v) => { if (v === 'custom') { setFrame('mobile'); if (!phoneCustom()) freezePhone(); } else mutate(null, () => { c.phone = 'auto'; }); panels(); })));
    P.append(h('div', { class: 'head' }, h('strong', { text: 'Whole site' })));
    P.append(sect('Site style', row('Site name', textIn('Site name', st.siteTitle, (v) => mutate('sn', () => { st.siteTitle = v; }), { max: 80 })), fontPick(sh.style.font, (v) => { ss('font')(v || 'inter'); fit(items(), true); }, null), row('Background', color('Site background', sh.style.bg, ss('bg'), { need: true })), row('Text', color('Site text color', sh.style.color, ss('color'), { need: true })), row('Highlight', color('Text highlight color', sh.style.select, ss('select'), { none: 'Browser' })), row('Link hover', color('Link hover color', sh.style.linkHover, ss('linkHover'), { none: 'Same' })), row('Current link', pick('Current page link', sh.style.active, [['none', 'No change'], ['underline', 'Underline'], ['fade', 'Fade']], ss('active'))), row('Fixed items', pick('Blend for fixed items', sh.style.pinBlend, C.BLENDS.map((x) => [x, x === 'difference' ? 'Invert over photos' : x[0].toUpperCase() + x.slice(1)]), ss('pinBlend')))));
    const gs = (k) => (v) => { v = Math.round(v); const old = sh.grid[k]; if (v === old) return; mutate(`g${k}`, () => {
      const every = sh.items.concat(...pages().filter((x) => x.canvas).map((x) => x.canvas.items));
      // keep the design looking the same when the grid gets finer or coarser
      if (k === 'cols') every.forEach((i) => { const a = Math.round(i.x * v / old); const b = Math.round((i.x + i.w) * v / old); i.x = clamp(a, 0, v - 1); i.w = clamp(b - a, 1, v - i.x); if (i.kind === 'table') i.starts = i.starts.split(/[^0-9]+/).filter(Boolean).map((q) => Math.round((q - 1) * v / old) + 1).join(' '); });
      if (k === 'rowH') every.forEach((i) => { i.y = Math.round(i.y * old / v); i.h = Math.max(1, Math.round(i.h * old / v)); });
      sh.grid[k] = v; }); };
    P.append(sect('Grid', two(num('Columns', () => sh.grid.cols, gs('cols'), { min: 2, max: 24 }), num('Row height', () => sh.grid.rowH, gs('rowH'), { min: 4, max: 200, unit: 'px' })), two(num('Gutter', () => sh.grid.gap, gs('gap'), { min: 0, max: 120, unit: 'px' }), num('Margin', () => sh.grid.margin, gs('margin'), { min: 0, max: 400, unit: 'px' }))));
    P.append(sect('Your typefaces', sh.fonts.length ? h('ul', { class: 'fl' }, sh.fonts.map((f) => h('li', null, h('span', { text: f.name }), h('button', { type: 'button', class: 'ib', title: 'Remove', 'aria-label': `Remove ${f.name}`, onclick: () => { mutate(null, () => { sh.fonts = sh.fonts.filter((x) => x !== f); const drop = (o) => { if (o && o.font === f.id) o.font = ''; }; if (sh.style.font === f.id) sh.style.font = 'inter'; sh.items.concat(...pages().filter((x) => x.canvas).map((x) => x.canvas.items)).forEach((i) => { drop(i); (i.runs || []).forEach((r) => { if (r.s && r.s.font === f.id) delete r.s.font; }); }); }); nodes.clear(); render(); panels(); } }, icon('x'))))) : h('p', { class: 'muted', text: 'Upload WOFF2, WOFF, TTF or OTF files you have a web licence for.' }), h('button', { type: 'button', class: 'btn', text: 'Upload a typeface', onclick: async () => { const up = await chooseMedia('font'); if (up) addFont(up, up.file || 'My font'); } })));
    P.append(sect('Motion', check('Allow motion on the site', st.theme.motion !== 'none', (v) => mutate(null, () => { st.theme.motion = v ? 'subtle' : 'none'; }))));
  }
  function copyStyle() { const it = selected()[0]; S.styleClip = { kind: it.kind, s: clone(it) }; toast('Style copied. Select another item and press ' + (isMac ? '⌥⌘V' : 'Ctrl+Alt+V') + '.'); }
  function pasteStyle() { if (!S.styleClip) return; const skip = new Set(['id', 'kind', 'x', 'y', 'w', 'h', 'dx', 'dy', 'm', 'runs', 'src', 'alt', 'rows', 'starts', 'url', 'link', 'name', 'tag', 'peek', 'poster', 'pin', 'lock', 'hide', 'hideM', 'submitLabel', 'successText']); const o = {}; for (const k in S.styleClip.s) if (!skip.has(k)) o[k] = S.styleClip.s[k]; apply(o, null); panels(); }
  document.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.altKey && e.code === 'KeyV' && S.sel.size && !S.edit) { e.preventDefault(); pasteStyle(); } if ((e.metaKey || e.ctrlKey) && e.altKey && e.code === 'KeyC' && S.sel.size && !S.edit) { e.preventDefault(); copyStyle(); } });

  // ---------- pages ----------
  async function newPage() {
    const name = h('input', { type: 'text', placeholder: 'Page name', 'aria-label': 'Page name', class: 'wide-in', maxlength: 80 }); const kind = pick('Kind', 'project', [['project', 'Project (address /work/name)'], ['page', 'Page (address /name)']], () => {});
    const r = await dialog('New page', h('div', { class: 'stack' }, name, kind), [['Cancel', null], ['Create page', () => ({ name: name.value.trim(), kind: kind.value }), 'primary']]); if (!r) return;
    const title = r.name || (r.kind === 'project' ? 'Untitled project' : 'Untitled page'); const id = rid(r.kind === 'project' ? 'w' : 'p'); const list = r.kind === 'project' ? S.content.projects : S.content.pages;
    let slug = slugify(title) || 'page'; const base = slug; for (let n = 2; list.some((p) => p.slug === slug); n++) slug = `${base}-${n}`;
    const p = r.kind === 'project' ? { id, title, slug, year: '', category: '', summary: '', tags: [], cover: '', featured: false, hidden: false, blocks: [], canvas: newCanvas() } : { id, core: false, title, slug, showInNav: true, seoDescription: '', blocks: [], canvas: newCanvas() };
    mutate(null, () => list.push(p)); openPage(id);
  }
  function duplicatePage() {
    const p = page(); const list = isProject(p) ? S.content.projects : S.content.pages; const c = clone(p); c.id = rid(isProject(p) ? 'w' : 'p'); c.core = isProject(p) ? undefined : false; c.title = `${p.title} copy`; c.slug = slugify(c.title); c.canvas.items.forEach((i) => { i.id = rid('i'); });
    mutate(null, () => list.splice(list.indexOf(p) + 1, 0, c)); openPage(c.id);
  }
  async function deletePage() { const p = page(); if (!(await ask('Delete this page?', `“${p.title}” and everything on it will be removed from the draft. You can undo this.`, 'Delete page', 'danger'))) return; const back = 'home'; mutate(null, () => { S.content.pages = S.content.pages.filter((x) => x !== p); S.content.projects = S.content.projects.filter((x) => x !== p); S.page = back; }); openPage(back); }
  async function loadStarter() {
    const has = pages().some((p) => (p.canvas ? p.canvas.items : p.blocks || []).length); if (has && !(await ask('Replace with the starter layout?', 'This replaces every page in the draft. The live site stays as it is, and you can undo.', 'Replace'))) return;
    try { const c = await api('GET', '/starter'); mutate(null, () => { const keep = S.content.settings; S.content = c; S.content.settings = { ...c.settings, ...keep, siteTitle: keep.siteTitle || c.settings.siteTitle }; }); nodes.clear(); openPage('home'); } catch (e) { toast(e.message, 'err'); }
  }

  // ---------- preview + publish ----------
  async function preview() { stopEdit(); const w = window.open('about:blank', '_blank'); try { await flush(); } catch (e) { toast(e.message, 'err'); } if (w) { w.opener = null; w.location = `/admin/preview${pathOf(page())}`.replace(/\/$/, ''); } }
  async function publish() {
    stopEdit(); const live = S.git && S.git.enabled;
    if (live && !S.git.main) { toast(`This copy of the site is on the “${S.git.branch}” branch, so publishing would not reach your live site. Switch it to main first.`, 'err'); return; }
    const left = [...new Set([['every page', S.content.shared.items], ...pages().filter((p) => p.canvas).map((p) => [p.title, p.canvas.items])].filter(([, l]) => l.some((i) => i.ph && !i.hide)).map(([t]) => t))];
    const note = left.length ? `Starter text is still on: ${left.join(', ')}. ` : '';
    if (!(await ask('Publish your site?', note + (live ? 'Visitors will see this version in about a minute.' : 'Visitors will see this version straight away.'), 'Publish'))) return;
    ui.publish.disabled = true; ui.publish.textContent = 'Publishing…';
    try {
      await flush(); const r = await api('POST', '/publish'); S.rev = r.rev; S.dirty = r.dirty; S.publishedAt = r.publishedAt;
      if (live) { await api('POST', '/git/push'); S.git = await api('GET', '/git'); toast('Published. Your live site updates in about a minute.', 'ok'); } else toast('Published.', 'ok');
    } catch (e) { toast(e.message, 'err'); if (live) S.git = await api('GET', '/git').catch(() => S.git); }
    ui.publish.textContent = 'Publish'; status();
  }

  // ---------- start ----------
  Promise.all([api('GET', '/site'), api('GET', '/git').catch(() => null)]).then(([r, git]) => {
    Object.assign(S, { content: r.content, rev: r.rev, dirty: r.dirty, publishedAt: r.publishedAt, git });
    const at = decodeURIComponent(location.hash.slice(1)); if (pages().some((p) => p.id === at)) S.page = at;
    if (tiny.matches) { S.frame = 'mobile'; S.guides = false; } else ui.sheetOpen = 'right';
    ['inter'].forEach(ensureFont); shell(); $app.dataset.sheet = ui.sheetOpen || ''; render(); panels();
    document.fonts.ready.then(() => { refit(); overlay(); });
  }).catch((e) => { $app.textContent = ''; $app.append(h('p', { class: 'loading', text: e.message })); });
})();
