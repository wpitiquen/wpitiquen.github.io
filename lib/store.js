'use strict';
// File-based storage. Every write goes to a temp file first and is then renamed, so a crash never
// leaves a half-written file. Writes are serialised through one queue (single-process app).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { cleanContent, defaultContent, referencedMedia } = require('./content');
const { MEDIA_RE } = require('./util');
const { starter } = require('./starter');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const HISTORY_DIR = path.join(DATA_DIR, 'history');
const MAX_HISTORY = 20;
// Public export of the published site (committed to git and built into GitHub Pages).
// Only published content and the images it uses go here: never drafts, messages or the password hash.
const SITE_DATA_DIR = path.resolve(process.env.SITE_DATA_DIR || path.join(__dirname, '..', 'site-data'));
const MAX_MESSAGES = 2000;

for (const d of [DATA_DIR, MEDIA_DIR, HISTORY_DIR]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });

const file = (n) => path.join(DATA_DIR, n);

function readJson(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
}

function writeJsonSync(p, data) {
  const tmp = `${p}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, p);
}

let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

// ---------- secret (for signing contact-form tokens) ----------
function getSecret() {
  const p = file('secret.key');
  try { return fs.readFileSync(p); } catch {
    const s = crypto.randomBytes(32);
    fs.writeFileSync(p, s, { mode: 0o600 });
    return s;
  }
}

// ---------- private editor link ----------
function getLinkKey() {
  try { const k = fs.readFileSync(file('link.key'), 'utf8').trim(); return /^[\w-]{43}$/.test(k) ? k : null; } catch { return null; }
}
function newLinkKey() {
  const k = crypto.randomBytes(32).toString('base64url');
  fs.writeFileSync(file('link.key'), k, { mode: 0o600 });
  return k;
}

// ---------- site content ----------
function init() {
  if (!fs.existsSync(file('draft.json'))) {
    // Fresh install. If this is a clone of a repo that already has a published site, start from that.
    let content = defaultContent();
    const pubFile = path.join(SITE_DATA_DIR, 'published.json');
    if (fs.existsSync(pubFile)) {
      try {
        content = cleanContent(JSON.parse(fs.readFileSync(pubFile, 'utf8')).content);
        const srcMedia = path.join(SITE_DATA_DIR, 'media');
        if (fs.existsSync(srcMedia)) for (const f of fs.readdirSync(srcMedia)) if (MEDIA_RE.test(f)) fs.copyFileSync(path.join(srcMedia, f), path.join(MEDIA_DIR, f));
      } catch (e) { console.warn('Could not read site-data/published.json, starting empty:', e.message); }
    }
    writeJsonSync(file('draft.json'), { rev: 1, updatedAt: new Date().toISOString(), content });
    writeJsonSync(file('published.json'), { publishedAt: null, content });
  }
  offerStarter();
}

// A draft nobody has touched yet opens on the starter layout. Only the draft changes: the published site stays put.
function offerStarter() {
  if (process.env.STARTER === 'off') return;
  const cur = getDraft(); const c = cleanContent(cur.content); const blank = cleanContent(defaultContent());
  const same = ['shared', 'pages', 'projects'].every((k) => JSON.stringify(c[k]) === JSON.stringify(blank[k]));
  if (!same) return;
  const next = starter(); next.settings = { ...next.settings, ...c.settings, siteTitle: c.settings.siteTitle || next.settings.siteTitle };
  writeJsonSync(file('draft.json'), { rev: cur.rev + 1, updatedAt: new Date().toISOString(), content: next });
}

function getDraft() { return readJson('draft.json'); }
function getPublished() { return readJson('published.json'); }

function isDirty(d = getDraft(), p = getPublished()) {
  return JSON.stringify(d.content) !== JSON.stringify(p.content);
}

function saveDraft(content, baseRev) {
  return serial(() => {
    const cur = getDraft();
    if (baseRev !== undefined && Number(baseRev) !== cur.rev) {
      const err = new Error('The draft was changed somewhere else (another tab?). Reload to get the latest version.');
      err.status = 409;
      throw err;
    }
    const next = { rev: cur.rev + 1, updatedAt: new Date().toISOString(), content: cleanContent(content) };
    writeJsonSync(file('draft.json'), next);
    return next;
  });
}

function publish() {
  return serial(() => {
    const d = getDraft();
    const pub = { publishedAt: new Date().toISOString(), content: d.content };
    writeJsonSync(file('published.json'), pub);
    const stamp = pub.publishedAt.replace(/[:.]/g, '-');
    writeJsonSync(path.join(HISTORY_DIR, `${stamp}.json`), pub);
    const old = fs.readdirSync(HISTORY_DIR).filter((f) => f.endsWith('.json')).sort();
    while (old.length > MAX_HISTORY) fs.unlinkSync(path.join(HISTORY_DIR, old.shift()));
    exportSiteData(pub);
    return pub;
  });
}

function exportSiteData(pub = getPublished()) {
  const mediaOut = path.join(SITE_DATA_DIR, 'media');
  fs.mkdirSync(mediaOut, { recursive: true });
  writeJsonSync(path.join(SITE_DATA_DIR, 'published.json'), pub);
  const used = referencedMedia(pub.content);
  for (const name of used) {
    const from = path.join(MEDIA_DIR, name);
    const to = path.join(mediaOut, name);
    if (MEDIA_RE.test(name) && fs.existsSync(from) && !fs.existsSync(to)) fs.copyFileSync(from, to);
  }
  for (const f of fs.readdirSync(mediaOut)) if (MEDIA_RE.test(f) && !used.has(f)) fs.unlinkSync(path.join(mediaOut, f));
}

function discardDraft() {
  return serial(() => {
    const cur = getDraft();
    const next = { rev: cur.rev + 1, updatedAt: new Date().toISOString(), content: getPublished().content };
    writeJsonSync(file('draft.json'), next);
    return next;
  });
}

const HISTORY_RE = /^[0-9TZ-]+\.json$/;
function listHistory() {
  return fs.readdirSync(HISTORY_DIR).filter((f) => HISTORY_RE.test(f)).sort().reverse()
    .map((f) => ({ id: f.replace(/\.json$/, ''), publishedAt: readJson(path.join('history', f), {}).publishedAt }));
}

function restoreToDraft(versionId) {
  return serial(() => {
    const f = `${versionId}.json`;
    if (!HISTORY_RE.test(f)) { const e = new Error('Unknown version'); e.status = 404; throw e; }
    const v = readJson(path.join('history', f), null);
    if (!v) { const e = new Error('Unknown version'); e.status = 404; throw e; }
    const cur = getDraft();
    const next = { rev: cur.rev + 1, updatedAt: new Date().toISOString(), content: cleanContent(v.content) };
    writeJsonSync(file('draft.json'), next);
    return next;
  });
}

// ---------- auth ----------
function getAuth() { return readJson('auth.json', null); }
function setAuth(a) { return serial(() => writeJsonSync(file('auth.json'), a)); }

// ---------- messages ----------
function getMessages() { return readJson('messages.json', []); }
function addMessage(m) {
  return serial(() => {
    const list = getMessages();
    list.unshift(m);
    writeJsonSync(file('messages.json'), list.slice(0, MAX_MESSAGES));
  });
}
function updateMessages(fn) {
  return serial(() => { const list = fn(getMessages()); writeJsonSync(file('messages.json'), list); return list; });
}

module.exports = {
  DATA_DIR, MEDIA_DIR, SITE_DATA_DIR, exportSiteData, init, getSecret, getLinkKey, newLinkKey, getDraft, getPublished, isDirty, saveDraft, publish, discardDraft,
  listHistory, restoreToDraft, getAuth, setAuth, getMessages, addMessage, updateMessages, serial,
};
