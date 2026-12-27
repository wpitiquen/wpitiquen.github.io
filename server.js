'use strict';
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const multer = require('multer');

const store = require('./lib/store');
const auth = require('./lib/auth');
const media = require('./lib/media');
const git = require('./lib/git');
const render = require('./lib/render');
const Canvas = require('./public/canvas');
const { publicSchema } = require('./lib/blocks');
const { referencedMedia, ValidationError, MEDIA_RE } = require('./lib/content');
const { timingSafeEqualStr, safeUrl } = require('./lib/util');

const PROD = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

store.init();
const SECRET = store.getSecret();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY ? (Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY) : false);

// ---------- security headers ----------
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      fontSrc: ["'self'"],
      connectSrc: ["'self'"],
      mediaSrc: ["'self'"],
      frameSrc: Canvas.FRAME_HOSTS,
      objectSrc: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      ...(PROD ? { upgradeInsecureRequests: [] } : {}),
    },
  },
  strictTransportSecurity: { maxAge: 63072000, includeSubDomains: true },
  referrerPolicy: { policy: 'same-origin' },
  crossOriginEmbedderPolicy: false,
}));
app.use((req, res, next) => {
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  next();
});

// ---------- rate limits ----------
const limiter = (opts) => rateLimit({ standardHeaders: 'draft-8', legacyHeaders: false, ...opts });
app.use(limiter({ windowMs: 60 * 1000, limit: 1200 })); // general flood protection
const loginLimiter = limiter({
  windowMs: 15 * 60 * 1000, limit: 5, skipSuccessfulRequests: true,
  handler: (req, res) => res.status(429).type('html').send(render.loginPage({ token: auth.issuePreToken(res), error: 'Too many attempts. Wait 15 minutes and try again.' })),
});
const setupLimiter = limiter({
  windowMs: 15 * 60 * 1000, limit: 10,
  handler: (req, res) => res.status(429).type('html').send(render.loginPage({ token: auth.issuePreToken(res), error: 'Too many attempts. Wait 15 minutes and try again.', setup: true })),
});
const contactLimiter = limiter({
  windowMs: 60 * 60 * 1000, limit: 5,
  handler: (req, res) => res.redirect(303, `${returnPath(req.body && req.body._return)}?error=rate#contact`),
});
const apiLimiter = limiter({ windowMs: 60 * 1000, limit: 300 });

// ---------- static ----------
app.use('/assets', express.static(path.join(__dirname, 'public'), { maxAge: PROD ? '7d' : 0, index: false, dotfiles: 'deny' }));

app.get('/media/:name', (req, res) => {
  const name = req.params.name;
  if (!MEDIA_RE.test(name)) return notFound(req, res);
  res.set({ 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'public, max-age=31536000, immutable', 'Cross-Origin-Resource-Policy': 'same-origin' });
  res.sendFile(path.join(store.MEDIA_DIR, name), { dotfiles: 'deny' }, (err) => { if (err && !res.headersSent) notFound(req, res); });
});

// ---------- public site ----------
function formToken() {
  const ts = Date.now().toString(36);
  const sig = crypto.createHmac('sha256', SECRET).update(`contact:${ts}`).digest('base64url');
  return `${ts}.${sig}`;
}
function checkFormToken(t) {
  const [ts, sig] = String(t || '').split('.');
  if (!ts || !sig) return false;
  const want = crypto.createHmac('sha256', SECRET).update(`contact:${ts}`).digest('base64url');
  if (!timingSafeEqualStr(sig, want)) return false;
  const age = Date.now() - parseInt(ts, 36);
  return age > 3000 && age < 2 * 60 * 60 * 1000; // humans take >3s; tokens expire after 2h
}

function siteCtx(req, { preview = false } = {}) {
  const content = preview ? store.getDraft().content : store.getPublished().content;
  return { content, preview, base: preview ? '/admin/preview' : '', query: req.query, formToken: preview ? '' : formToken() };
}

function servePage(req, res, ctx, subPath) {
  const p = `/${subPath || ''}`.replace(/\/+$/, '') || '/';
  ctx.path = p;
  const work = p.match(/^\/work\/([a-z0-9-]+)$/);
  if (work) {
    const proj = ctx.content.projects.find((x) => x.slug === work[1] && (!x.hidden || ctx.preview));
    if (proj) return res.type('html').send(render.renderProject(proj, ctx));
    return notFound(req, res, ctx);
  }
  const slug = p === '/' ? '' : p.slice(1);
  const page = ctx.content.pages.find((x) => x.slug === slug);
  if (!page) return notFound(req, res, ctx);
  res.type('html').send(render.renderPage(page, ctx));
}

function notFound(req, res, ctx) {
  ctx ||= siteCtx(req);
  ctx.path ||= req.path;
  res.status(404).type('html').send(render.renderNotFound(ctx));
}

app.get('/theme.css', (req, res) => {
  res.type('css').set('Cache-Control', 'no-cache').send(render.themeCss(store.getPublished().content));
});

app.get('/healthz', (req, res) => res.type('text').send('ok'));

app.get('/robots.txt', (req, res) => res.type('text').send('User-agent: *\nDisallow: /admin\n'));

app.get('/sitemap.xml', (req, res) => {
  const origin = `${req.protocol}://${req.get('host')}`;
  const c = store.getPublished().content;
  const urls = c.pages.map((p) => `/${p.slug}`).concat(c.projects.filter((p) => !p.hidden).map((p) => `/work/${p.slug}`));
  const x = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${x(origin + u)}</loc></url>`).join('')}</urlset>`);
});

// Contact form: honeypot + signed time token + rate limit. Messages are stored for the owner's inbox;
// the owner's email address is never part of the site.
function returnPath(p) {
  const s = safeUrl(p);
  return s.startsWith('/') && !s.startsWith('/admin') ? s.split(/[?#]/)[0] : '/contact';
}
app.post('/contact', express.urlencoded({ extended: false, limit: '20kb', parameterLimit: 20 }), contactLimiter, async (req, res, next) => {
  try {
    const b = req.body || {};
    const back = returnPath(b._return);
    if (!auth.sameOrigin(req)) return res.redirect(303, `${back}?error=1#contact`);
    if (b.website) return res.redirect(303, `${back}?sent=1#contact`); // bot filled the honeypot: pretend success
    if (!checkFormToken(b._t)) return res.redirect(303, `${back}?error=1#contact`);
    const name = String(b.name || '').trim().slice(0, 100);
    const email = String(b.email || '').trim().slice(0, 200);
    const message = String(b.message || '').trim().slice(0, 5000);
    if (!name || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || message.length < 10) {
      return res.redirect(303, `${back}?error=1#contact`);
    }
    const links = (message.match(/https?:\/\//gi) || []).length;
    const spam = links > 3;
    await store.addMessage({ id: crypto.randomBytes(8).toString('hex'), name, email, message, page: back, receivedAt: new Date().toISOString(), read: false, spam });
    res.redirect(303, `${back}?sent=1#contact`);
  } catch (e) { next(e); }
});

// ---------- admin: auth ----------
const admin = express.Router();
admin.use((req, res, next) => { res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }); next(); });
const form = express.urlencoded({ extended: false, limit: '10kb', parameterLimit: 10 });

let setupCode = null;
function ensureSetupCode() {
  if (store.getAuth() || setupCode) return;
  setupCode = crypto.randomBytes(5).toString('hex').toUpperCase();
  console.log(`\n  First-time setup: open /admin and enter this setup code: ${setupCode}\n`);
}
ensureSetupCode();

admin.get('/setup', (req, res) => {
  if (auth.getSession(req) || auth.resumeLink(req, res)) return res.redirect(303, '/admin');
  if (store.getAuth()) return res.redirect(303, '/admin/login');
  res.type('html').send(render.loginPage({ token: auth.issuePreToken(res), setup: true }));
});
admin.post('/setup', form, setupLimiter, async (req, res, next) => {
  try {
    if (store.getAuth()) return res.redirect(303, '/admin/login');
    const fail = (error) => res.status(400).type('html').send(render.loginPage({ token: auth.issuePreToken(res), setup: true, error }));
    if (!auth.checkPreToken(req)) return fail('Security check failed. Please try again.');
    if (!timingSafeEqualStr(String(req.body.code || '').trim().toUpperCase(), setupCode)) return fail('That setup code is not right. Check the server console.');
    const problem = auth.passwordProblem(req.body.password);
    if (problem) return fail(problem);
    if (req.body.password !== req.body.confirm) return fail('The passwords do not match.');
    const rec = { version: crypto.randomBytes(8).toString('hex'), password: await auth.hashPassword(req.body.password), createdAt: new Date().toISOString() };
    await store.setAuth(rec);
    setupCode = null;
    auth.createSession(res, rec.version);
    res.redirect(303, '/admin');
  } catch (e) { next(e); }
});

admin.get('/login', (req, res) => {
  if (auth.getSession(req) || auth.resumeLink(req, res)) return res.redirect(303, '/admin');
  if (!store.getAuth()) return res.redirect(303, '/admin/setup');
  res.type('html').send(render.loginPage({ token: auth.issuePreToken(res) }));
});
admin.post('/login', form, loginLimiter, async (req, res, next) => {
  try {
    const rec = store.getAuth();
    if (!rec) return res.redirect(303, '/admin/setup');
    const fail = (error, code = 401) => res.status(code).type('html').send(render.loginPage({ token: auth.issuePreToken(res), error }));
    if (!auth.checkPreToken(req)) return fail('Security check failed. Please try again.', 403);
    const ok = await auth.verifyPassword(String(req.body.password || '').slice(0, 256), rec.password);
    if (!ok) return fail('Wrong password.');
    auth.destroySession(req, res); // never reuse a pre-login session id
    auth.createSession(res, rec.version);
    res.redirect(303, '/admin');
  } catch (e) { next(e); }
});

admin.post('/logout', form, (req, res) => {
  const s = auth.getSession(req);
  if (s && auth.sameOrigin(req) && timingSafeEqualStr(String(req.body._csrf || ''), s.csrf)) auth.destroySession(req, res);
  res.redirect(303, '/admin/login');
});

admin.get('/', (req, res) => {
  const s = auth.getSession(req) || auth.resumeLink(req, res);
  if (!s && !store.getAuth()) return res.redirect(303, '/admin/setup');
  if (!s) return res.redirect(303, '/admin/login');
  res.type('html').send(render.visualEditorPage(s.csrf));
});
// Everything that isn't page layout: site settings, domain, messages, versions, media library, password.
admin.get('/manage', auth.requireAuth('page'), (req, res) => {
  res.type('html').send(render.editorPage(req.session.csrf));
});

// ---------- admin: draft preview ----------
admin.get('/preview-theme.css', auth.requireAuth('page'), (req, res) => {
  res.type('css').send(render.themeCss(store.getDraft().content));
});
admin.get(['/preview', '/preview/{*rest}'], auth.requireAuth('page'), (req, res) => {
  const rest = Array.isArray(req.params.rest) ? req.params.rest.join('/') : '';
  servePage(req, res, siteCtx(req, { preview: true }), rest);
});

// ---------- admin: API ----------
const api = express.Router();
api.use(apiLimiter, express.json({ limit: '8mb' }), auth.requireAuth('api'));

function siteState() {
  const d = store.getDraft();
  const p = store.getPublished();
  return { rev: d.rev, updatedAt: d.updatedAt, content: d.content, publishedAt: p.publishedAt, dirty: store.isDirty(d, p) };
}

api.get('/site', (req, res) => {
  const unread = store.getMessages().filter((m) => !m.read && !m.spam).length;
  res.json({ ...siteState(), schema: publicSchema(), unread });
});
api.get('/starter', (req, res) => res.json(require('./lib/starter').starter()));
api.put('/site', async (req, res, next) => {
  try {
    await store.saveDraft(req.body && req.body.content, req.body && req.body.rev);
    res.json(siteState());
  } catch (e) { next(e); }
});
api.post('/publish', async (req, res, next) => { try { await store.publish(); res.json(siteState()); } catch (e) { next(e); } });
api.post('/discard', async (req, res, next) => { try { await store.discardDraft(); res.json(siteState()); } catch (e) { next(e); } });
api.get('/git', async (req, res, next) => { try { res.json(await git.status()); } catch (e) { next(e); } });
api.post('/git/push', async (req, res, next) => { try { res.json(await git.pushLive()); } catch (e) { next(e); } });
api.get('/history', (req, res) => res.json(store.listHistory()));
api.post('/history/:id/restore', async (req, res, next) => {
  try { await store.restoreToDraft(req.params.id); res.json(siteState()); } catch (e) { next(e); }
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: media.MAX_VIDEO, files: 1, fields: 0, parts: 1 } });
api.get('/media', (req, res) => {
  const used = new Set([...referencedMedia(store.getDraft().content), ...referencedMedia(store.getPublished().content)]);
  res.json(media.listMedia().map((m) => ({ ...m, used: used.has(m.name) })));
});
api.post('/media', upload.single('file'), (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file received.' });
    res.status(201).json(media.processUpload(req.file.buffer));
  } catch (e) { next(e); }
});
api.delete('/media/:name', (req, res) => {
  const used = new Set([...referencedMedia(store.getDraft().content), ...referencedMedia(store.getPublished().content)]);
  if (used.has(req.params.name)) return res.status(409).json({ error: 'This file is still used on the site (draft or live). Remove it from those pages and publish first.' });
  if (!media.deleteMedia(req.params.name)) return res.status(404).json({ error: 'Not found.' });
  res.json({ ok: true });
});

api.get('/messages', (req, res) => res.json(store.getMessages()));
api.patch('/messages/:id', async (req, res, next) => {
  try {
    await store.updateMessages((l) => l.map((m) => (m.id === req.params.id ? { ...m, read: !!(req.body && req.body.read) } : m)));
    res.json({ ok: true });
  } catch (e) { next(e); }
});
api.delete('/messages/:id', async (req, res, next) => {
  try { await store.updateMessages((l) => l.filter((m) => m.id !== req.params.id)); res.json({ ok: true }); } catch (e) { next(e); }
});

api.post('/password', async (req, res, next) => {
  try {
    const { current, next: pw } = req.body || {};
    const rec = store.getAuth();
    if (!rec) return res.status(400).json({ error: 'No password is set. This editor opens with your private link.' });
    if (!(await auth.verifyPassword(String(current || '').slice(0, 256), rec.password))) return res.status(400).json({ error: 'Current password is wrong.' });
    const problem = auth.passwordProblem(pw);
    if (problem) return res.status(400).json({ error: problem });
    const updated = { ...rec, version: crypto.randomBytes(8).toString('hex'), password: await auth.hashPassword(pw), changedAt: new Date().toISOString() };
    await store.setAuth(updated);
    auth.destroyAllSessions(); // sign out everywhere, then sign this browser back in
    const s = auth.createSession(res, updated.version);
    res.json({ ok: true, csrf: s.csrf });
  } catch (e) { next(e); }
});

api.use((req, res) => res.status(404).json({ error: 'Not found.' }));
admin.use('/api', api);
app.use('/admin', admin);

// Private link. Answers with a page that moves on by itself: after a redirect from another app, browsers may
// hold back the new SameSite=Strict cookie. A wrong key looks like any other missing page.
const openLimiter = limiter({ windowMs: 15 * 60 * 1000, limit: 30, skipSuccessfulRequests: true });
app.get('/open/:key', openLimiter, (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' });
  if (!auth.openLink(req.params.key, res)) return notFound(req, res);
  res.type('html').send(render.openingPage());
});

// ---------- public pages (last, so they don't shadow anything) ----------
app.get(['/', '/{*rest}'], (req, res) => {
  const rest = Array.isArray(req.params.rest) ? req.params.rest.join('/') : '';
  servePage(req, res, siteCtx(req), rest);
});
app.use((req, res) => notFound(req, res));

// ---------- errors: never leak internals ----------
app.use((err, req, res, _next) => {
  let status = err.status || err.statusCode || 500;
  let msg = status < 500 || err.expose ? err.message : 'Something went wrong.';
  if (err instanceof ValidationError) { status = 400; msg = err.message; }
  if (err instanceof multer.MulterError) { status = 400; msg = err.code === 'LIMIT_FILE_SIZE' ? 'That file is too large. Videos can be up to 60 MB, images 20 MB.' : 'Upload rejected.'; }
  if (err.type === 'entity.too.large') msg = 'That request was too large.';
  if (status >= 500) console.error(err);
  if (req.originalUrl.startsWith('/admin/api')) return res.status(status).json({ error: msg });
  res.status(status).type('text').send(status === 500 ? 'Something went wrong.' : msg);
});

if (require.main === module) {
  app.listen(PORT, HOST, () => console.log(`Portfolio running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}  (editor: /admin)`));
}
module.exports = app;
