'use strict';
// Content model, defaults and strict validation. Anything the editor sends is rebuilt from scratch
// here: unknown keys are dropped, strings are trimmed and length-capped, enums/urls/slugs are checked.
const { BLOCKS, COMMON_FIELDS } = require('./blocks');
const { cleanShared, cleanCanvas, canvasMedia } = require('./canvas');
const { id, slugify, SLUG_RE, safeUrl } = require('./util');

const CORE_PAGES = ['home', 'work', 'about', 'contact'];
const RESERVED_SLUGS = new Set(['admin', 'work', 'about', 'contact', 'media', 'assets', 'theme.css', 'robots.txt', 'sitemap.xml', 'api', 'open', 'home', 'index']);
const { MEDIA_RE, IMAGE_RE } = require('./util');

const THEME = {
  mode: { options: ['light', 'dark', 'auto'], default: 'light' },
  font: { options: ['sans', 'serif', 'mono'], default: 'sans' },
  width: { options: ['narrow', 'regular', 'wide'], default: 'regular' },
  headerLayout: { options: ['split', 'centered', 'sidebar'], default: 'split' },
  gridGap: { options: ['tight', 'regular', 'airy'], default: 'regular' },
  motion: { options: ['subtle', 'expressive', 'none'], default: 'subtle' },
  entrance: { options: ['rise', 'fade', 'zoom', 'slide', 'blur', 'none'], default: 'rise' },
  cardStyle: { options: ['below', 'overlay', 'minimal'], default: 'below' },
  cardRatio: { options: ['4x3', '1x1', '3x4', '16x9'], default: '4x3' },
  transitions: { options: ['fade', 'slide', 'none'], default: 'fade' },
};
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

class ValidationError extends Error {}

function str(v, max, def = '') {
  if (v === undefined || v === null) return def;
  return String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
}
function oneOf(v, options, def) { return options.includes(String(v)) ? String(v) : def; }
function bool(v) { return v === true || v === 'true' || v === 1; }
function num(v, min, max, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.round(n)));
}
function media(v) { return IMAGE_RE.test(String(v || '')) ? String(v) : ''; }
function cleanId(v, prefix) { return /^[a-z]{0,3}[a-f0-9]{6,24}$|^(home|work|about|contact)$/.test(String(v || '')) ? String(v) : id(prefix); }

function cleanBlock(b) {
  if (!b || typeof b !== 'object') return null;
  const def = BLOCKS[b.type];
  if (!def) return null;
  const out = { id: cleanId(b.id, 'b'), type: b.type };
  for (const [k, f] of Object.entries({ ...def.fields, ...COMMON_FIELDS })) {
    const v = b[k];
    switch (f.type) {
      case 'string': out[k] = str(v, f.max || 200, f.default ?? ''); break;
      case 'text': out[k] = str(v, f.max || 20000, f.default ?? ''); break;
      case 'url': out[k] = safeUrl(str(v, 500)); break;
      case 'enum': out[k] = oneOf(v, f.options, f.default ?? f.options[0]); break;
      case 'bool': out[k] = v === undefined ? !!f.default : bool(v); break;
      case 'number': out[k] = num(v, f.min ?? 0, f.max ?? 1000, f.default ?? 0); break;
      case 'media': out[k] = media(v); break;
      case 'mediaList': out[k] = (Array.isArray(v) ? v : []).slice(0, f.max || 60)
        .map((im) => ({ src: media(im && im.src), alt: str(im && im.alt, 300) })).filter((im) => im.src); break;
      default: break;
    }
  }
  return out;
}

function cleanBlocks(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 200).map(cleanBlock).filter(Boolean);
}

function cleanDomain(v) {
  const d = str(v, 253).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d) && !/github\.io$/.test(d) ? d : '';
}

function cleanSettings(s = {}) {
  const t = s.theme || {};
  const theme = {};
  for (const [k, d] of Object.entries(THEME)) theme[k] = oneOf(t[k], d.options, d.default);
  theme.accent = HEX_RE.test(t.accent) ? t.accent.toLowerCase() : '#2f5bea';
  const social = Array.isArray(s.social) ? s.social.slice(0, 12).map((l) => ({
    label: str(l && l.label, 40), url: safeUrl(str(l && l.url, 500)),
  })).filter((l) => l.label && l.url) : [];
  return {
    siteTitle: str(s.siteTitle, 80),
    tagline: str(s.tagline, 160),
    description: str(s.description, 300),
    footerText: str(s.footerText, 200),
    // Custom web address (e.g. "yourname.com"). Lower-case hostname only; no scheme, path or port.
    customDomain: cleanDomain(s.customDomain),
    // Optional third-party form service (e.g. Formspree) for static hosting. https only.
    formEndpoint: /^https:\/\/[^\s<>"']+$/i.test(str(s.formEndpoint, 300)) ? str(s.formEndpoint, 300) : '',
    social,
    theme,
  };
}

function cleanPage(p, i, ctx) {
  const core = CORE_PAGES.includes(p && p.id) ? p.id : null;
  const title = str(p && p.title, 80) || (core ? core[0].toUpperCase() + core.slice(1) : `Page ${i + 1}`);
  let slug = core ? (core === 'home' ? '' : core) : slugify(p && p.slug) || slugify(title);
  if (!core && (!SLUG_RE.test(slug) || RESERVED_SLUGS.has(slug))) slug = `page-${id().slice(0, 6)}`;
  return {
    id: core || cleanId(p && p.id, 'p'),
    core: !!core,
    title,
    slug,
    showInNav: p && p.showInNav === undefined ? true : bool(p && p.showInNav),
    seoDescription: str(p && p.seoDescription, 300),
    blocks: cleanBlocks(p && p.blocks),
    canvas: cleanCanvas(p && p.canvas, ctx),
  };
}

function cleanProject(p, ctx) {
  const title = str(p && p.title, 120) || 'Untitled project';
  let slug = slugify((p && p.slug) || title);
  if (!SLUG_RE.test(slug)) slug = `project-${id().slice(0, 6)}`;
  const tags = (Array.isArray(p && p.tags) ? p.tags : String((p && p.tags) || '').split(','))
    .map((t) => str(t, 40)).filter(Boolean).slice(0, 12);
  return {
    id: cleanId(p && p.id, 'w'),
    title,
    slug,
    year: str(p && p.year, 20),
    category: str(p && p.category, 60),
    summary: str(p && p.summary, 500),
    tags,
    cover: media(p && p.cover),
    featured: bool(p && p.featured),
    hidden: bool(p && p.hidden),
    blocks: cleanBlocks(p && p.blocks),
    canvas: cleanCanvas(p && p.canvas, ctx),
  };
}

function uniqueSlugs(items, key = 'slug') {
  const seen = new Set();
  for (const it of items) {
    let s = it[key]; let n = 2;
    while (seen.has(s)) s = `${it[key]}-${n++}`;
    it[key] = s; seen.add(s);
  }
}

function cleanContent(c) {
  if (!c || typeof c !== 'object') throw new ValidationError('Invalid content');
  // Item ids become CSS selectors and anchors, so they must be unique across the whole site.
  const shared = cleanShared(c.shared);
  const ctx = { shared, ids: new Set(shared.items.map((i) => i.id)) };
  const pagesIn = Array.isArray(c.pages) ? c.pages.slice(0, 50) : [];
  const pages = pagesIn.map((p, i) => cleanPage(p, i, ctx));
  // Core pages must always exist exactly once.
  const ids = new Set();
  const dedup = pages.filter((p) => (ids.has(p.id) ? false : ids.add(p.id)));
  const def = defaultContent();
  for (const core of CORE_PAGES) if (!ids.has(core)) dedup.push(def.pages.find((p) => p.id === core));
  const custom = dedup.filter((p) => !p.core);
  uniqueSlugs(custom);
  const projects = (Array.isArray(c.projects) ? c.projects.slice(0, 500) : []).map((p) => cleanProject(p, ctx));
  uniqueSlugs(projects);
  const pids = new Set();
  return {
    settings: cleanSettings(c.settings),
    shared,
    pages: dedup,
    projects: projects.filter((p) => (pids.has(p.id) ? false : pids.add(p.id))),
  };
}

function defaultContent() {
  return {
    settings: cleanSettings({}),
    shared: cleanShared({}),
    pages: [
      { id: 'home', core: true, title: 'Home', slug: '', showInNav: false, seoDescription: '', blocks: [
        { id: 'b000000000001', type: 'projectGrid', featuredOnly: false, columns: '3', limit: 0, emptyText: 'No projects yet.' },
      ] },
      { id: 'work', core: true, title: 'Work', slug: 'work', showInNav: true, seoDescription: '', blocks: [
        { id: 'b000000000002', type: 'heading', text: 'Work', level: '1' },
        { id: 'b000000000003', type: 'projectGrid', featuredOnly: false, columns: '3', limit: 0, emptyText: 'No projects yet.' },
      ] },
      { id: 'about', core: true, title: 'About', slug: 'about', showInNav: true, seoDescription: '', blocks: [
        { id: 'b000000000004', type: 'heading', text: 'About', level: '1' },
        { id: 'b000000000005', type: 'text', text: '' },
      ] },
      { id: 'contact', core: true, title: 'Contact', slug: 'contact', showInNav: true, seoDescription: '', blocks: [
        { id: 'b000000000006', type: 'heading', text: 'Contact', level: '1' },
        { id: 'b000000000007', type: 'contactForm', submitLabel: 'Send message', successText: 'Thanks, your message was sent.' },
      ] },
    ],
    projects: [],
  };
}

function referencedMedia(content) {
  const set = new Set();
  const scan = (blocks) => blocks.forEach((b) => {
    if (b.type === 'image' && b.src) set.add(b.src);
    if (b.type === 'masthead' && b.image) set.add(b.image);
    if (b.type === 'gallery') b.images.forEach((im) => set.add(im.src));
  });
  content.pages.forEach((p) => scan(p.blocks));
  content.projects.forEach((p) => { if (p.cover) set.add(p.cover); scan(p.blocks); });
  canvasMedia(content, set);
  return set;
}

module.exports = { cleanDomain, cleanContent, defaultContent, referencedMedia, ValidationError, THEME, MEDIA_RE, IMAGE_RE, CORE_PAGES, RESERVED_SLUGS };
