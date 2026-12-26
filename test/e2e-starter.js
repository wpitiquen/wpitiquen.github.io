// Browser test for the starter layout, tables, lines, hover color, your own typefaces, paste and drop.
// Starts its own throwaway server and data folders:  node test/e2e-starter.js
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const ROOT = path.join(__dirname, '..'); const F = (n) => path.join(__dirname, 'fixtures', n);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-starter-')); const SHOTS = process.env.SHOTS_DIR || TMP;
const PORT = 3179; const B = `http://127.0.0.1:${PORT}`; const PW = 'a-very-long-test-password';
let fails = 0; const ok = (c, m, extra) => { if (!c) fails++; console.log(c ? '✓' : '✗ FAIL:', m, c || extra === undefined ? '' : JSON.stringify(extra)); };

(async () => {
  // An install that already has the old, untouched, empty draft (like the one on a computer that ran the first version).
  fs.mkdirSync(`${TMP}/data`, { recursive: true }); const old = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures/old-draft.json')));
  fs.writeFileSync(`${TMP}/data/draft.json`, JSON.stringify({ rev: 7, updatedAt: '', content: old })); fs.writeFileSync(`${TMP}/data/published.json`, JSON.stringify({ publishedAt: '2026-12-07T00:00:00.000Z', content: old }));
  let log = ''; const srv = spawn('node', ['server.js'], { cwd: ROOT, env: { ...process.env, PORT, DATA_DIR: `${TMP}/data`, SITE_DATA_DIR: `${TMP}/site-data`, GIT_PUSH: 'off', STARTER: '' } });
  srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; process.stderr.write(d); });
  while (!log.includes('running')) await new Promise((r) => setTimeout(r, 50));
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1672, height: 1000 } }); await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: B });
  const errors = []; ctx.on('page', (p) => { p.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/ERR_(TUNNEL|FAILED|CONNECTION|NAME)|Failed to load resource/.test(m.text())) errors.push(`${p.url()} :: ${m.text()}`); }); p.on('pageerror', (e) => errors.push(`${p.url()} :: ${e.stack}`)); });
  const p = await ctx.newPage(); const shot = (n) => p.screenshot({ path: `${SHOTS}/${n}.png` });
  await p.goto(`${B}/admin`); await p.fill('[name=code]', log.match(/code: ([A-F0-9]+)/)[1]); await p.fill('[name=password]', PW); await p.fill('[name=confirm]', PW); await p.click('button[type=submit]'); await p.waitForSelector('.stage .cv-item');
  const site = () => p.evaluate(() => fetch('/admin/api/site').then((r) => r.json()));
  const cur = async () => { await p.waitForFunction(() => /Draft saved|Published|live/.test(document.querySelector('.status').textContent)); await p.waitForTimeout(60); return (await site()).content; };
  const pg = async (slug) => { const c = await cur(); return c.pages.concat(c.projects).find((x) => x.slug === slug); };
  const field = (l) => p.locator(`.right [aria-label="${l}"]`).first(); const setNum = async (l, v) => { await field(l).fill(String(v)); await field(l).press('Enter'); };
  const go = async (label) => { await p.selectOption('.page-pick', { label }); await p.waitForTimeout(120); };

  // --- the untouched draft becomes the starter, the live site does not change
  let c = await cur(); ok(c.pages.map((x) => x.title).join() === 'Home,Work,About,Contact,Lab,Journal,Archive' && c.projects.length === 1, 'untouched draft opens on the starter layout', c.pages.map((x) => x.title));
  ok(c.settings.siteTitle && JSON.parse(fs.readFileSync(`${TMP}/data/published.json`)).content.pages.length === 4, 'published site is left alone');
  await p.waitForTimeout(400); await shot('starter-home');
  // every text box in the starter is tall enough for its text, on both screens
  const labels = await p.locator('.page-pick option').allTextContents(); const tall = {};
  for (const frame of ['Phone', 'Desktop']) {
    await p.click(`[aria-label="${frame} layout"]`);
    for (const l of labels) { await go(l); const bad = await p.evaluate(() => [...document.querySelectorAll('.cv-item')].filter((e) => e.offsetHeight && !e.classList.contains('off') && e.querySelector('.tx,.tb') && e.querySelector('.tx,.tb').offsetHeight > e.offsetHeight + 3).map((e) => e.textContent.slice(0, 30))); if (bad.length) tall[`${frame} ${l}`] = bad; }
  }
  ok(!Object.keys(tall).length, 'no starter text overflows its box', tall);

  // --- tables
  await go('Archive'); const cell = (r, k) => p.locator(`.k-table [data-r="${r}"][data-c="${k}"]`); const table = async () => (await pg('archive')).canvas.items.find((i) => i.kind === 'table');
  const n0 = (await table()).rows.length;
  await cell(1, 0).dblclick(); await p.keyboard.press('Control+a'); await p.keyboard.type('Solo show'); await p.keyboard.press('Tab'); await p.keyboard.type('First title'); let t = await table();
  ok(t.rows[1].c[0] === 'Solo show' && t.rows[1].c[1] === 'First title' && t.ph === false, 'type in a cell, Tab moves to the next one', t.rows[1]);
  await p.keyboard.press('Shift+Tab'); await p.keyboard.type('Group show'); t = await table(); ok(t.rows[1].c[0] === 'Group show', 'Shift+Tab moves back', t.rows[1]);
  await p.keyboard.press('Escape'); await p.click('.right [aria-label="Add row below"]'); await p.keyboard.type('New row'); t = await table(); ok(t.rows.length === n0 + 1 && t.rows[2].c[0] === 'New row', 'add a row and type straight away', t.rows.slice(0, 4));
  await p.keyboard.press('Escape'); await p.click('.right [aria-label="Move row up"]'); t = await table(); ok(t.rows[1].c[0] === 'New row', 'move a row', t.rows.slice(0, 3).map((r) => r.c[0]));
  await field('Link').fill('/lab'); await field('Link').press('Enter'); t = await table(); ok(t.rows[1].l === '/lab', 'link a whole row', t.rows[1]);
  await p.click('.right [aria-label="Duplicate row"]'); await p.click('.right [aria-label="Delete row"]'); t = await table(); ok(t.rows.length === n0 + 1, 'duplicate and delete a row', t.rows.length);
  await setNum('Columns', 5); t = await table(); ok(t.rows.every((r) => r.c.length === 5), 'add a column'); await field('Grid column where each cell starts').fill('1 2 5 7 8'); await field('Grid column where each cell starts').press('Enter'); t = await table(); ok(t.starts === '1 2 5 7 8', 'columns follow the grid', t.starts);
  const xs = await p.evaluate(() => { const tr = document.querySelectorAll('.k-table .tr')[1]; const w = tr.offsetWidth; return [...tr.children].map((e) => Math.round((e.offsetLeft - tr.children[0].offsetLeft) / w * 8)); }); ok(xs.join() === '0,1,4,6,7', 'cells sit on their grid columns', xs);
  await setNum('Line', 3); await p.locator('label.chk:has-text("Line above the first row") input').check(); t = await table(); ok(t.lineW === 3 && t.top === true, 'table lines'); const h1 = await p.evaluate(() => { const i = document.querySelector('.k-table'); return [i.offsetHeight, i.querySelector('.tb').offsetHeight]; }); ok(h1[0] >= h1[1] - 1, 'table box grows with its rows', h1);
  await p.locator('.stage').focus(); await p.keyboard.press('Escape'); await shot('starter-table');
  for (let i = 0; i < 2; i++) await p.keyboard.press('Control+z'); t = await table(); ok(t.lineW === 1 && t.top === false, 'undo in a table', [t.lineW, t.top]);

  // --- line thickness and hover color
  await go('Home'); await p.locator('.layer', { hasText: 'Rule' }).first().click(); await setNum('Thickness', 12); let line = (await cur()); line = line.shared.items.concat(line.pages[0].canvas.items).filter((i) => i.kind === 'shape' && i.thick === 12); ok(line.length === 1, 'line thickness');
  const nav = p.locator('.cv-item', { hasText: /^Work$/ }).first(); await nav.click(); await field('Hover color hex').fill('#ff0000').catch(async () => { ok(false, 'hover color field exists', await p.locator('.right input').evaluateAll((x) => x.map((e) => e.getAttribute('aria-label')))); }); await field('Hover color hex').press('Enter').catch(() => {});
  c = await cur(); ok(c.shared.items.some((i) => i.hc === '#ff0000'), 'hover color is saved');

  // --- your own typeface
  await p.locator('.stage').focus(); await p.keyboard.press('Escape'); const font = path.join(ROOT, 'public/fonts', fs.readdirSync(path.join(ROOT, 'public/fonts')).find((f) => /^newsreader-normal/.test(f)));
  const drop = async (file, type, x, y) => { const data = fs.readFileSync(file).toString('base64'); const dt = await p.evaluateHandle(([d, name, ty]) => { const u = Uint8Array.from(atob(d), (k) => k.charCodeAt(0)); const q = new DataTransfer(); q.items.add(new File([u], name, { type: ty })); return q; }, [data, path.basename(file), type]); const s = await p.locator('.cv').boundingBox(); await p.locator('.stage').dispatchEvent('drop', { dataTransfer: dt, clientX: s.x + x, clientY: s.y + y }); };
  await drop(font, 'font/woff2', 100, 100); await p.waitForFunction(() => fetch('/admin/api/site').then((r) => r.json()).then((r) => r.content.shared.fonts.length === 1)); c = await cur(); ok(c.shared.fonts[0].name.toLowerCase().startsWith('newsreader'), 'drop a font file to add a typeface', c.shared.fonts);
  await p.locator('.cv-item', { hasText: 'Close with what' }).click(); await p.click('.right .font-b'); await p.locator('.dlg .font-o', { hasText: c.shared.fonts[0].name }).first().click(); await p.waitForTimeout(400); c = await cur(); ok(c.pages[0].canvas.items.some((i) => i.font === c.shared.fonts[0].id), 'use the added typeface'); ok(await p.evaluate((id) => [...document.fonts].some((f) => f.family.includes(id) && f.status === 'loaded'), c.shared.fonts[0].id), 'added typeface loads');

  // --- drop and paste
  await p.locator('.stage').focus(); await p.keyboard.press('Escape'); const dropCol = await p.evaluate(() => { const w = document.querySelector('.cv').clientWidth; const k = w / 1440; return Math.floor((760 - 17 * k) / ((w - 34 * k + 12 * k) / 8)); }); await drop(F('test.jpg'), 'image/jpeg', 760, 300); await p.waitForSelector('.k-image img'); c = await cur(); let im = c.pages[0].canvas.items.find((i) => i.kind === 'image'); ok(im && im.x === dropCol && im.src.endsWith('.webp'), 'drop a photo onto the grid where the pointer is', im && [im.x, im.y, im.src]);
  const pasteText = async (s) => { await p.locator('.stage').focus(); await p.evaluate((v) => { const d = new DataTransfer(); d.setData('text/plain', v); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, s); };
  await pasteText('https://vimeo.com/76979871'); await p.waitForSelector('.k-embed iframe'); c = await cur(); ok(c.pages[0].canvas.items.some((i) => i.kind === 'embed' && i.url.includes('vimeo')), 'paste a video link to embed it');
  await p.keyboard.press('Escape'); await pasteText('Pasted words'); c = await cur(); ok(c.pages[0].canvas.items.some((i) => i.kind === 'text' && i.runs[0] && i.runs[0].t === 'Pasted words'), 'paste text to make a text box');
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); const before = c.pages[0].canvas.items.length; await p.locator('.cv-item', { hasText: 'Pasted words' }).click(); await p.keyboard.press('Control+c'); await p.keyboard.press('Control+v'); c = await cur(); ok(c.pages[0].canvas.items.length === before + 1, 'copy and paste an item', [before, c.pages[0].canvas.items.length]); await p.keyboard.press('Control+x'); await go('Journal'); await p.locator('.stage').focus(); await p.keyboard.press('Control+v'); c = await cur(); ok(c.pages[0].canvas.items.length === before && c.pages.find((x) => x.slug === 'journal').canvas.items.some((i) => i.runs && i.runs[0] && i.runs[0].t === 'Pasted words'), 'cut on one page, paste on another'); await go('Home');

  // --- settings screen with grid pages, and coming back to one page
  await p.goto(`${B}/admin/manage`); await p.waitForSelector('.topbar'); await p.locator('button.link', { hasText: 'Archive' }).click(); await p.click('text=Open in the editor'); await p.waitForSelector('.stage .cv-item'); ok((await p.locator('.page-pick option:checked').textContent()) === 'Archive', 'settings links back to that page in the editor');

  // --- publish says what is still starter text; the static site has working links and hides empty boxes
  await p.click('.top .btn.primary'); const note = await p.textContent('.dlg'); ok(/Starter text is still on:.*Work/.test(note), 'publishing lists pages with starter text left', note); await p.click('.dlg .btn.primary'); await p.waitForFunction(() => document.querySelector('.status').textContent === 'Published');
  execFileSync('node', ['scripts/build.js', '--src', `${TMP}/site-data`, '--out', `${TMP}/dist`], { cwd: ROOT }); const D = (f) => fs.readFileSync(path.join(TMP, 'dist', f), 'utf8'); const dirs = ['', 'work/', 'lab/', 'journal/', 'archive/', 'about/', 'contact/', 'work/project-title/'];
  const dead = []; for (const d of dirs) for (const m of D(`${d}index.html`).matchAll(/<a[^>]+href="([^"]+)"/g)) { const u = m[1].replace(/&amp;/g, '&'); if (u.startsWith('/') && !fs.existsSync(path.join(TMP, 'dist', u, 'index.html'))) dead.push(`${d} -> ${u}`); if (u.startsWith('#') && !D(`${d}index.html`).includes(`id="${u.slice(1)}"`)) dead.push(`${d} -> ${u}`); } ok(!dead.length, 'every link on the finished site goes somewhere', dead);
  ok(!/cv-empty|admin/.test(dirs.map((d) => D(`${d}index.html`)).join('')), 'no editor leftovers on the finished site'); ok(/class="tr go"/.test(D('archive/index.html')), 'linked table row is a link on the site'); ok(/:hover[^}]*#ff0000/.test(D('theme.css')), 'hover color reaches the site');
  ok(errors.length === 0, 'no console errors', errors);
  await b.close(); srv.kill(); console.log(fails ? `\n${fails} failed` : '\nAll passed', '| screenshots:', SHOTS); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
