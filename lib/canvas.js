'use strict';
// Server side of the visual grid editor: strict validation of canvas data and HTML rendering.
// Layout, CSS and markup structure live in public/canvas.js, which the editor also uses.
const Canvas = require('../public/canvas');
const { esc, id, safeUrl, siteHref, isExternal, IMAGE_RE, VIDEO_RE, FONT_RE } = require('./util');

const ID_RE = /^[a-z][a-f0-9]{6,24}$/;
const VOID = new Set(['img', 'input', 'br']);
const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

// ---------- validation: everything is rebuilt from the field specs, unknown keys are dropped ----------
function value(f, v, fonts) {
  switch (f.t) {
    case 'num': {
      if (v === null || v === '' || typeof v === 'boolean') return f.def;
      const x = Number(v);
      if (!Number.isFinite(x)) return f.def;
      const k = 10 ** f.dec;
      return Math.min(f.max, Math.max(f.min, Math.round(x * k) / k));
    }
    case 'enum': return f.opts.includes(v) ? v : f.def;
    case 'bool': return v === undefined ? f.def : v === true;
    case 'color': return v === '' ? '' : Canvas.HEX.test(String(v || '').toLowerCase()) ? String(v).toLowerCase() : f.def;
    case 'str': return v === undefined || v === null ? f.def : String(v).replace(CTRL, '').slice(0, f.max);
    case 'url': return safeUrl(String(v || '').slice(0, 600));
    case 'media': return (f.kind === 'video' ? VIDEO_RE : IMAGE_RE).test(String(v || '')) ? String(v) : '';
    case 'font': return fonts.has(v) ? v : f.def;
    default: return f.def;
  }
}
function clean(spec, src, fonts) {
  const out = {};
  for (const k of Object.keys(spec)) out[k] = value(spec[k], src ? src[k] : undefined, fonts);
  return out;
}

function cleanRuns(runs, fonts) {
  let left = 20000;
  const out = [];
  for (const r of Array.isArray(runs) ? runs.slice(0, 2000) : []) {
    if (!r || typeof r.t !== 'string' || left <= 0) continue;
    const t = r.t.replace(/\r\n?/g, '\n').replace(CTRL, '').slice(0, left);
    left -= t.length;
    const s = {};
    for (const [k, f] of Object.entries(Canvas.RUN)) {
      if (!r.s || typeof r.s !== 'object' || r.s[k] === undefined || r.s[k] === null) continue;
      const v = value(f, r.s[k], fonts);
      if (v !== undefined && (v !== '' || f.t === 'str')) s[k] = v;
    }
    out.push({ t, s });
  }
  return Canvas.mergeRuns(out);
}

function cleanRows(rows) {
  const list = (Array.isArray(rows) ? rows : []).slice(0, 500).filter((r) => r && Array.isArray(r.c));
  const width = Math.min(12, Math.max(1, ...list.map((r) => r.c.length)));
  return list.map((r) => ({ c: Array.from({ length: width }, (_, i) => String(r.c[i] ?? '').replace(/\r\n?/g, '\n').replace(CTRL, '').slice(0, 2000)), l: safeUrl(String(r.l || '').slice(0, 600)) }));
}

function cleanItems(list, ctx) {
  return (Array.isArray(list) ? list : []).slice(0, 400).map((it) => {
    if (!it || typeof it !== 'object' || !Object.hasOwn(Canvas.KINDS, String(it.kind))) return null;
    const o = { id: ID_RE.test(String(it.id || '')) && !ctx.ids.has(it.id) ? it.id : id('i'), kind: it.kind, ...clean(Canvas.itemSpec(it.kind), it, ctx.fonts) };
    ctx.ids.add(o.id);
    if (o.kind === 'text') o.runs = cleanRuns(it.runs, ctx.fonts);
    if (o.kind === 'table') o.rows = cleanRows(it.rows);
    if (o.kind === 'embed') o.url = Canvas.parseEmbed(o.url) ? o.url.trim() : '';
    o.m = it.m && typeof it.m === 'object' ? clean(Canvas.PHONE_BOX, it.m, ctx.fonts) : null;
    return o;
  }).filter(Boolean);
}

const fontIds = (custom) => new Set([...Canvas.FONTS, ...Canvas.SYSTEM_FONTS, ...custom].map((f) => f.id));

function cleanShared(s) {
  s = s && typeof s === 'object' ? s : {};
  const seen = new Set();
  const custom = (Array.isArray(s.fonts) ? s.fonts : []).slice(0, 40).map((f) => {
    if (!f || !FONT_RE.test(String(f.file || ''))) return null;
    const fid = `u${f.file.slice(0, 24)}`; // derived from the file, so it is always a safe CSS name
    if (seen.has(fid)) return null;
    seen.add(fid);
    return { id: fid, name: String(f.name || 'My font').replace(CTRL, '').replace(/["\\<>]/g, '').trim().slice(0, 60) || 'My font', file: f.file };
  }).filter(Boolean);
  const fonts = fontIds(custom);
  return { grid: clean(Canvas.GRID, s.grid, fonts), style: clean(Canvas.SITE_STYLE, s.style, fonts), fonts: custom, items: cleanItems(s.items, { fonts, ids: new Set() }) };
}

function cleanCanvas(c, ctx) {
  if (!c || typeof c !== 'object') return null;
  const fonts = fontIds(ctx.shared.fonts);
  return { ...clean(Canvas.PAGE_STYLE, c, fonts), items: cleanItems(c.items, { fonts, ids: ctx.ids }) };
}

function canvasMedia(content, set) {
  const scan = (it) => [it.src, it.poster, it.peek].forEach((m) => { if (m) set.add(m); });
  content.shared.items.forEach(scan);
  for (const p of content.pages.concat(content.projects)) {
    if (!p.canvas) continue;
    if (p.canvas.bgImage) set.add(p.canvas.bgImage);
    p.canvas.items.forEach(scan);
  }
  content.shared.fonts.forEach((f) => set.add(f.file));
}

// ---------- rendering ----------
function html(node) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return esc(node);
  if (node.raw !== undefined) return node.raw;
  const [tag, attrs, kids] = node;
  const a = Object.entries(attrs).filter(([, v]) => v !== undefined && v !== null && v !== false)
    .map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${esc(v)}"`)).join('');
  return VOID.has(tag) ? `<${tag}${a}>` : `<${tag}${a}>${kids.map(html).join('')}</${tag}>`;
}

function renderCanvas(page, ctx) {
  const { BLOCKS } = require('./blocks');
  const norm = (p) => p.replace(/[?#].*$/, '').replace(/\/+$/, '') || '/';
  const href = (url) => {
    let h = siteHref(url, ctx);
    if (ctx.static && /^\/[^.?#]*[^/.?#]$/.test(h)) h += '/'; // static hosts serve folders: skip the redirect
    return h;
  };
  return html(Canvas.pageTree(ctx.content, page, {
    media: (name) => `${ctx.root || ''}/media/${name}`,
    href,
    external: isExternal,
    current: (url) => url.startsWith('/') && norm(url) === norm(ctx.path || '/'),
    form: (item) => {
      const raw = BLOCKS.contactForm.render(item, ctx);
      return raw ? { raw } : null;
    },
  }));
}

module.exports = { cleanShared, cleanCanvas, canvasMedia, renderCanvas };
