// Browser test for the private link and for editing by touch on a phone.
// Starts its own throwaway server and data folders:  node test/e2e-phone.js
const { chromium, devices } = require('playwright');
const { spawn } = require('child_process'); const fs = require('fs'); const os = require('os'); const path = require('path');
const ROOT = path.join(__dirname, '..'); const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-phone-')); const SHOTS = process.env.SHOTS_DIR || TMP;
const PORT = 3181; const B = `http://127.0.0.1:${PORT}`; const KEY = 'k'.repeat(43);
let fails = 0; const ok = (c, m, extra) => { if (!c) fails++; console.log(c ? '✓' : '✗ FAIL:', m, c || extra === undefined ? '' : JSON.stringify(extra)); };
const kids = []; process.on('exit', () => kids.forEach((k) => k.kill()));
const start = async () => { let log = ''; const s = spawn('node', ['server.js'], { cwd: ROOT, env: { ...process.env, PORT, DATA_DIR: `${TMP}/data`, SITE_DATA_DIR: `${TMP}/site-data`, GIT_PUSH: 'off', STARTER: '', TRUST_PROXY: 'loopback' } }); s.stdout.on('data', (d) => { log += d; }); s.stderr.on('data', (d) => process.stderr.write(d)); while (!log.includes('running')) await new Promise((r) => setTimeout(r, 50)); kids.push(s); return s; };

(async () => {
  let srv = await start(); const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined });
  const errors = []; ctx.on('page', (p) => { p.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); p.on('pageerror', (e) => errors.push(e.stack)); });
  const p = await ctx.newPage(); p.setDefaultTimeout(6000); const shot = (n) => p.screenshot({ path: `${SHOTS}/${n}.png` });

  // --- the link
  ok((await p.goto(`${B}/open/${KEY}`)).status() === 404, 'no link works until one is made'); fs.writeFileSync(`${TMP}/data/link.key`, KEY);
  ok((await p.goto(`${B}/open/${'x'.repeat(43)}`)).status() === 404, 'a wrong link is just a missing page'); await p.goto(`${B}/admin`); ok(p.url().endsWith('/admin/setup'), 'without the link the editor stays locked');
  ok((await ctx.request.get(`${B}/admin/api/site`)).status() === 401, 'and so does its data');
  await p.goto(`${B}/open/${KEY}`); await p.waitForSelector('.stage .cv-item', { timeout: 8000 }); ok(p.url() === `${B}/admin`, 'the link opens the editor with no sign-in, and the key leaves the address bar');
  const ck = (await ctx.cookies()).filter((c) => /pf_(sid|link)/.test(c.name)); ok(ck.length === 2 && ck.every((c) => c.httpOnly && c.sameSite === 'Strict' && c.path === '/admin'), 'cookies are locked down', ck);
  const viaProxy = await (await b.newContext()).request.get(`${B}/open/${KEY}`, { headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '203.0.113.9' } }); ok(viaProxy.headersArray().filter((h) => /set-cookie/i.test(h.name)).every((h) => /; Secure/.test(h.value)), 'cookies are HTTPS-only when opened over HTTPS');

  // --- layout
  const site = () => p.evaluate(() => fetch('/admin/api/site').then((r) => r.json())); const cur = async () => { await p.waitForFunction(() => /Draft saved|Published/.test(document.querySelector('.status').textContent)); await p.waitForTimeout(80); return (await site()).content; };
  await p.waitForTimeout(500); await shot('phone-home'); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.top').scrollWidth <= innerWidth), 'fits the screen');
  ok(await p.evaluate(() => document.querySelector('.cv').clientWidth === innerWidth), 'the page uses the full width');
  const cdp = await ctx.newCDPSession(p); const T = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const swipe = async (x1, y1, x2, y2) => { await T('touchStart', x1, y1); for (let i = 1; i <= 8; i++) { await T('touchMove', x1 + (x2 - x1) * i / 8, y1 + (y2 - y1) * i / 8); await p.waitForTimeout(16); } await T('touchEnd'); await p.waitForTimeout(350); };
  const item = (t) => p.locator('.cv-item', { hasText: t }).first(); const mid = async (l) => { const r = await l.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; }; const tool = (t) => p.locator('.bb', { hasText: t });

  // --- swipe scrolls, tap selects, drag moves
  const before = JSON.stringify((await cur()).pages[0].canvas.items); await swipe(200, 500, 200, 250); ok(await p.evaluate(() => document.querySelector('.stage').scrollTop) > 60, 'swiping over text scrolls the page'); ok(JSON.stringify((await cur()).pages[0].canvas.items) === before, 'and moves nothing');
  await swipe(200, 250, 200, 600); const intro = item('Introduce yourself'); await intro.tap(); await p.waitForTimeout(100); ok(await p.locator('.sel').count() === 1 && await tool('Edit text').count() === 1, 'a tap selects'); await shot('phone-selected');
  const y0 = (await cur()).pages[0].canvas.items.find((i) => i.runs && /Introduce/.test(i.runs[0].t)); const [cx, cy] = await mid(intro); await swipe(cx, cy, cx, cy + 60); let it = (await cur()).pages[0].canvas.items.find((i) => i.id === y0.id); ok(it.m.y > y0.m.y && it.y === y0.y, 'dragging a selected item moves it on the phone layout only', [y0.m, it.m]);
  await p.locator('[aria-label^="Undo"]').tap(); it = (await cur()).pages[0].canvas.items.find((i) => i.id === y0.id); ok(it.m.y === y0.m.y, 'undo');

  // --- write
  await p.locator(`#i-${y0.id}`).tap(); if (!(await p.locator('[contenteditable]').count())) await p.locator(`#i-${y0.id}`).tap(); ok(await p.evaluate(() => document.activeElement.isContentEditable), 'a second tap edits the text'); await p.keyboard.press('Control+a'); await p.keyboard.type('Hello from my phone'); await tool('Done').tap(); it = (await cur()).pages[0].canvas.items.find((i) => i.id === y0.id); ok(it.runs.map((r) => r.t).join('') === 'Hello from my phone', 'typing is saved', it.runs);
  await tool('Edit text').tap(); ok(await p.evaluate(() => document.activeElement.isContentEditable), 'the Edit text button works too'); await tool('Done').tap();

  // --- design sheet
  await tool('Design').tap(); await p.waitForTimeout(150); await shot('phone-design'); const vis = await p.evaluate((id) => { const r = document.getElementById(`i-${id}`).getBoundingClientRect(); const s = document.querySelector('.stage').getBoundingClientRect(); return r.bottom > s.top && r.top < s.bottom && document.querySelector('.right').offsetHeight > 200; }, y0.id); ok(vis, 'the design sheet opens and the item stays in view');
  await p.locator('.right [aria-label="Phone size"]').fill('28'); await p.locator('.right [aria-label="Phone size"]').press('Enter'); await p.locator('.right [aria-label="Text color hex"]').fill('#ff0000'); await p.locator('.right [aria-label="Text color hex"]').press('Enter'); it = (await cur()).pages[0].canvas.items.find((i) => i.id === y0.id); ok(it.sizeM === 28 && it.color === '#ff0000', 'size and color change'); ok(await p.evaluate(() => [...document.querySelectorAll('.right input[type=text],.right select')].every((e) => parseFloat(getComputedStyle(e).fontSize) >= 16)), 'fields are big enough not to trigger zoom');
  await tool('Design').tap();

  // --- add, delete, photo, table
  const n0 = (await cur()).pages[0].canvas.items.length; await p.locator('.stage').evaluate((e) => { e.scrollTop = 0; }); await tool('Add').tap(); await p.waitForTimeout(100); await shot('phone-add'); await p.locator('[data-add=text]').tap(); await p.keyboard.type('New line'); await tool('Done').tap(); ok((await cur()).pages[0].canvas.items.length === n0 + 1, 'add text'); await tool('Delete').tap(); ok((await cur()).pages[0].canvas.items.length === n0, 'delete');
  await tool('Add').tap(); await p.locator('[data-add=image]').tap(); await p.setInputFiles('.dlg input[type=file]', path.join(__dirname, 'fixtures/test.jpg')); await p.waitForSelector('.k-image img'); ok((await cur()).pages[0].canvas.items.some((i) => i.kind === 'image' && i.src), 'add a photo'); await p.waitForTimeout(200);
  await shot('phone-photo'); await p.evaluate(() => { const s = document.querySelector('.stage'); s.scrollTop += document.querySelector('.hd.s').getBoundingClientRect().top - 350; }); await p.waitForTimeout(150); const hd = await p.locator('.hd.s').boundingBox(); const h0 = (await cur()).pages[0].canvas.items.find((i) => i.kind === 'image'); if (hd && hd.y < 560) { await swipe(hd.x + 6, hd.y + 6, hd.x + 6, hd.y + 56); const h1 = (await cur()).pages[0].canvas.items.find((i) => i.kind === 'image'); ok(h1.m.h > h0.m.h, 'resize by its handle', [h0.m, h1.m]); } else ok(false, 'resize handle is on screen', hd);
  await p.selectOption('.page-pick', { label: 'Archive' }); await p.waitForTimeout(200); const cell = p.locator('.k-table [data-r="1"][data-c="0"]'); await cell.tap(); await cell.tap(); await p.keyboard.press('Control+a'); await p.keyboard.type('Solo'); await tool('Done').tap(); ok((await cur()).pages.find((x) => x.slug === 'archive').canvas.items.find((i) => i.kind === 'table').rows[1].c[0] === 'Solo', 'edit a table cell');
  await p.locator('[aria-label="Desktop layout"]').tap(); await p.waitForTimeout(250); await shot('phone-desktop-view'); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'desktop layout can be viewed on the phone');

  // --- restart, revoke, settings, sign out
  srv.kill(); await new Promise((r) => srv.on('exit', r)); srv = await start(); await p.goto(`${B}/admin`); await p.waitForSelector('.stage .cv-item'); ok(true, 'still open after the editor restarts'); await p.goto(`${B}/admin/manage`); await p.waitForSelector('.topbar'); await shot('phone-settings'); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'settings fit the screen', await p.evaluate(() => document.documentElement.scrollWidth));
  fs.writeFileSync(`${TMP}/data/link.key`, 'n'.repeat(43)); ok((await ctx.request.get(`${B}/admin/api/site`)).status() === 401, 'a new link shuts out everyone who had the old one'); await p.goto(`${B}/admin`); ok(p.url().endsWith('/admin/setup'), 'and locks the editor again');
  await p.goto(`${B}/open/${'n'.repeat(43)}`); await p.waitForSelector('.stage .cv-item'); await p.goto(`${B}/admin/manage`); await p.click('button:has-text("Sign out")'); await p.waitForURL(/setup|login/); await p.goto(`${B}/admin`); ok(p.url().endsWith('/admin/setup'), 'signing out forgets the link on that device');
  ok(!errors.length, 'no console errors', errors);
  await b.close(); srv.kill(); console.log(fails ? `\n${fails} failed` : '\nAll passed', '| screenshots:', SHOTS); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
