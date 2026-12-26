// Browser test for the visual editor: edit -> autosave -> publish -> static build -> compare with the editor.
// Starts its own throwaway server and data folders:  node test/e2e-canvas.js
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const ROOT = path.join(__dirname, '..'); const F = (n) => path.join(__dirname, 'fixtures', n);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-canvas-')); const SHOTS = process.env.SHOTS_DIR || TMP;
const PORT = 3177; const B = `http://127.0.0.1:${PORT}`; const PW = 'a-very-long-test-password';
let fails = 0; const ok = (c, m, extra) => { if (!c) fails++; console.log(c ? '✓' : '✗ FAIL:', m, c || extra === undefined ? '' : JSON.stringify(extra)); };
const near = (a, b, t = 1.5) => Math.abs(a - b) <= t;

(async () => {
  let log = '';
  const srv = spawn('node', ['server.js'], { cwd: ROOT, env: { ...process.env, PORT, DATA_DIR: `${TMP}/data`, SITE_DATA_DIR: `${TMP}/site-data`, GIT_PUSH: 'off', STARTER: 'off' } });
  srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; process.stderr.write(d); });
  while (!log.includes('running')) await new Promise((r) => setTimeout(r, 50));
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1672, height: 1000 } });
  const errors = []; const wire = (p) => { p.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/youtube|ERR_(TUNNEL|FAILED|CONNECTION|NAME)|Failed to load resource/.test(m.text() + m.location().url)) errors.push(`${p.url()} :: ${m.text()}`); }); p.on('pageerror', (e) => errors.push(`${p.url()} :: ${e.stack}`)); };
  ctx.on('page', wire);
  const p = await ctx.newPage(); const shot = (n, pg = p) => pg.screenshot({ path: `${SHOTS}/${n}.png` });
  await p.goto(`${B}/admin`);
  await p.fill('[name=code]', log.match(/code: ([A-F0-9]+)/)[1]); await p.fill('[name=password]', PW); await p.fill('[name=confirm]', PW); await p.click('button[type=submit]');
  await p.waitForSelector('.stage');
  const site = () => p.evaluate(() => fetch('/admin/api/site').then((r) => r.json()));
  const saved = async () => { await p.waitForFunction(() => /Draft saved|Published/.test(document.querySelector('.status').textContent)); await p.waitForTimeout(60); return (await site()).content; };
  const field = (l) => p.locator(`.right [aria-label="${l}"]`).first();
  const setNum = async (l, v) => { await field(l).fill(String(v)); await field(l).press('Enter'); };
  const openSect = async (t) => { const d = p.locator('.sect', { has: p.locator(`summary:text-is("${t}")`) }).first(); if (await d.getAttribute('open') === null) await d.locator('summary').click(); };
  const itemBox = (id) => p.locator(`#i-${id}`).boundingBox();
  const drag = async (x1, y1, x2, y2, mod) => { await p.mouse.move(x1, y1); await p.mouse.down(); if (mod) await p.keyboard.down(mod); await p.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 4 }); await p.mouse.move(x2, y2, { steps: 4 }); await p.mouse.up(); if (mod) await p.keyboard.up(mod); };
  const cur = async () => (await saved());

  // a clean page to work on
  await p.click('text=New page'); await p.fill('.dlg input[type=text]', 'Test Lab'); await p.selectOption('.dlg select', 'page'); await p.click('.dlg .btn.primary');
  await p.waitForSelector('.blank'); ok(true, 'new page opens empty');
  const P = async () => (await cur()).pages.find((x) => x.slug === 'test-lab');

  // --- text
  await p.click('[data-add=text]'); await p.keyboard.type('Avant garde'); await p.keyboard.press('Enter'); await p.keyboard.type('second line');
  let it = (await P()).canvas.items[0]; ok(it && it.runs.map((r) => r.t).join('').trim() === 'Avant garde\nsecond line', 'typing with a line break is saved', it && it.runs);
  // kern between A and v: caret after "A"
  await p.keyboard.press('Control+Home'); await p.keyboard.press('ArrowRight'); for (let i = 0; i < 4; i++) await p.keyboard.press('Alt+ArrowLeft');
  it = (await P()).canvas.items[0]; ok(it.runs[0].t === 'A' && it.runs[0].s.track === -40, 'Alt+arrow kerns only the letter pair at the cursor', it.runs);
  await p.keyboard.type('X'); it = (await P()).canvas.items[0]; ok(it.runs.map((r) => r.t).join('').startsWith('AXvant'), 'typing continues after kerning', it.runs); await p.keyboard.press('Backspace');
  // style a selected word
  await p.keyboard.press('Control+End'); for (let i = 0; i < 4; i++) await p.keyboard.press('Shift+ArrowLeft'); await p.waitForTimeout(250);
  ok((await p.textContent('.right .head strong')) === 'Selected letters', 'panel switches to the selected letters');
  await field('Text color hex').fill('#ff0000'); await field('Text color hex').press('Enter'); await setNum('Size', 32); await p.locator('.right [aria-label="Italic"]').click(); await field('Link').fill('example.com'); await field('Link').press('Enter');
  it = (await P()).canvas.items[0]; let r = it.runs.find((x) => x.t === 'line'); ok(r && r.s.color === '#ff0000' && r.s.size === 32 && r.s.italic === true && r.s.link === 'https://example.com', 'color, size, italic and link apply to the selected letters only', it.runs);
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.click('.layer'); 
  // whole-box type controls
  await setNum('Size', 64); await setNum('Leading', 1.1); await setNum('Tracking', -25); await setNum('Weight', 520); await setNum('Word space', 40);
  await p.click('.right .font-b'); await p.fill('.dlg input[type=search]', 'news'); await p.click('.font-o:has-text("Newsreader")'); await p.waitForTimeout(400);
  it = (await P()).canvas.items[0]; ok(it.size === 64 && it.lead === 1.1 && it.track === -25 && it.weight === 520 && it.word === 40 && it.font === 'newsreader', 'size, leading, tracking, weight, word space and typeface', it);
  ok(it.runs.find((x) => x.t === 'line').s.size === 128, 'mixed sizes keep their proportions');
  ok(await p.evaluate(() => [...document.fonts].some((f) => /newsreader/.test(f.family) && f.status === 'loaded')), 'typeface really loads');
  let need = await p.evaluate((id) => { const i = document.getElementById(`i-${id}`); return [i.offsetHeight, i.querySelector('.tx').offsetHeight]; }, it.id); ok(need[0] >= need[1] - 1 && need[0] - need[1] < 40, 'text box grows to fit its text', need);

  // --- grid placement
  const id = it.id; const m = await p.evaluate(() => { const w = document.querySelector('.cv').clientWidth; const k = w / 1440; return { k, step: (w - 40 * k + 20 * k) / 12, row: 20 * k }; });
  let bx = await itemBox(id); const y0 = it.y;
  await drag(bx.x + 30, bx.y + 20, bx.x + 30 + m.step * 3.2, bx.y + 20 + m.row * 5.3); it = (await P()).canvas.items[0]; ok(it.x === 3 && it.y === y0 + 5, 'dragging snaps to columns and rows', [it.x, it.y, y0]);
  bx = await itemBox(id); await drag(bx.x + 30, bx.y + 20, bx.x + 30 + m.step * 1.3, bx.y + 20, 'Control'); it = (await P()).canvas.items[0]; ok(it.x === 4 && it.dx > 10, 'Ctrl/Cmd drag places freely', [it.x, it.dx]);
  await p.keyboard.press('Control+z'); it = (await P()).canvas.items[0]; ok(it.x === 3 && it.dx === 0, 'undo restores the position', [it.x, it.dx]); await p.keyboard.press('Control+Shift+z'); it = (await P()).canvas.items[0]; ok(it.x === 4, 'redo'); await p.keyboard.press('Control+z');
  const hd = await p.locator('.hd.e').boundingBox(); await drag(hd.x + 4, hd.y + 4, hd.x + 4 + m.step * 2, hd.y + 4); it = (await P()).canvas.items[0]; ok(it.w === 6, 'resize handle changes the column span', it.w);
  await p.locator('.stage').focus(); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Alt+ArrowRight'); it = (await P()).canvas.items[0]; ok(it.x === 2 && it.y === y0 + 6 && it.dx === 1, 'arrow keys move by grid step and nudge by 1 px', [it.x, it.y, it.dx]);
  await setNum('Column', 1); await setNum('Row', 3); await setNum('Offset X', 0); it = (await P()).canvas.items[0]; ok(it.x === 0 && it.y === 2 && it.dx === 0, 'position fields', [it.x, it.y, it.dx]);

  // --- photo, video, embed, shape
  await p.click('[data-add=image]'); await p.setInputFiles('.dlg input[type=file]', F('test.jpg')); await p.waitForSelector('.k-image img'); await p.waitForTimeout(300);
  let c = await cur(); let im = c.pages.find((x) => x.slug === 'test-lab').canvas.items.find((x) => x.kind === 'image'); ok(im && im.src, 'photo uploads into the page', im);
  await openSect('Position'); await setNum('Column', 7); await setNum('Row', 3); await setNum('Width', 6); await p.locator('.right [aria-label="Description for screen readers"]').fill('A test photo'); 
  await p.click('[data-add=video]'); await p.setInputFiles('.dlg input[type=file]', F('clip.webm')); await p.waitForSelector('.k-video video'); await p.waitForTimeout(300); await setNum('Column', 1); await setNum('Row', 40);
  await p.click('[data-add=embed]'); await p.fill('.dlg input[type=url]', 'https://evil.example/x'); await p.click('text=Add embed'); ok((await p.textContent('.dlg .err')).includes('isn’t from'), 'unsupported embed link is explained'); await p.fill('.dlg input[type=url]', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'); await p.click('text=Add embed'); await p.waitForSelector('.k-embed iframe'); await setNum('Column', 5); await setNum('Row', 40);
  await p.click('[data-add=shape]'); await field('Fill hex').fill('#00aa55'); await field('Fill hex').press('Enter'); await setNum('Column', 1); await setNum('Row', 65); await openSect('Spacing and box'); await setNum('Corners', 30); await setNum('Opacity', 50); await setNum('Rotate', 8);
  let pg = await P(); ok(pg.canvas.items.map((x) => x.kind).join() === 'text,image,video,embed,shape', 'all item kinds saved', pg.canvas.items.map((x) => x.kind)); const sh = pg.canvas.items[4]; ok(sh.fill === '#00aa55' && sh.radius === 30 && sh.opacity === 50 && sh.rot === 8, 'shape styling', sh);

  // --- layers, duplicate, delete, every page
  await p.locator('.stage').focus(); await p.keyboard.press('Control+d'); ok((await P()).canvas.items.length === 6, 'duplicate'); await p.keyboard.press('Delete'); ok((await P()).canvas.items.length === 5, 'delete');
  await p.click('[data-add=text]'); await p.keyboard.type('William'); await p.keyboard.press('Escape'); await p.locator('label.chk:has-text("Show on every page") input').check(); await p.locator('label.chk:has-text("Stay on screen while scrolling") input').check(); await setNum('Column', 10); await setNum('Row', 1); await field('Link').fill('/test-lab'); await field('Link').press('Enter');
  c = await cur(); ok(c.shared.items.length === 1 && c.shared.items[0].pin && c.shared.items[0].link === '/test-lab', 'item shared across pages and pinned', c.shared.items);

  // --- page background
  await p.keyboard.press('Escape'); await p.locator('.stage').focus(); await p.keyboard.press('Escape'); await field('Page background hex').fill('#f0e0d0'); await field('Page background hex').press('Enter');
  await p.locator('.sect:has(summary:text-is("Background")) >> text=Choose photo').click(); await p.waitForSelector('.lib-b'); await p.click('.lib-b'); await p.waitForSelector('.cv-bg'); await setNum('Tint strength', 40);
  pg = await P(); ok(pg.canvas.bg === '#f0e0d0' && pg.canvas.bgImage && pg.canvas.tintA === 40, 'background color, photo and tint'); await p.waitForTimeout(300); await shot('editor-desktop');

  // --- site style and grid
  await openSect('Grid'); await setNum('Columns', 24); pg = await P(); ok(pg.canvas.items[1].x === 12 && pg.canvas.items[1].w === 12, 'finer grid keeps the design in place', [pg.canvas.items[1].x, pg.canvas.items[1].w]); await setNum('Columns', 12); pg = await P(); ok(pg.canvas.items[1].x === 6 && pg.canvas.items[1].w === 6, 'and back again');

  // --- hostile content sent straight to the API is cleaned
  const evil = await p.evaluate(async () => { const s = await (await fetch('/admin/api/site')).json(); const pg = s.content.pages.find((x) => x.slug === 'test-lab'); pg.canvas.items.push({ id: 'x"><script>', kind: 'text', x: 0, y: 90, w: 9, h: 2, font: 'x;}body{display:none', color: 'red;}*{}', runs: [{ t: '</style><img src=x onerror=alert(1)>', s: { link: 'javascript:alert(1)', color: 'expression(1)' } }] }, { kind: '__proto__' }, { kind: 'embed', url: 'https://evil.example/a' }); const r = await fetch('/admin/api/site', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': document.querySelector('meta[name=csrf-token]').content }, body: JSON.stringify({ rev: s.rev, content: s.content }) }); return (await r.json()).content.pages.find((x) => x.slug === 'test-lab').canvas.items.slice(5); });
  ok(evil.length === 2 && /^i[a-f0-9]+$/.test(evil[0].id) && evil[0].font === '' && evil[0].color === '' && !evil[0].runs[0].s.link && !evil[0].runs[0].s.color && evil[1].url === '', 'hostile values are dropped by the server', evil);
  await p.reload(); await p.waitForSelector('.stage'); await p.selectOption('.page-pick', { label: 'Test Lab' }); ok((await p.locator('.k-text img').count()) === 0 && (await p.textContent('.cv')).includes('onerror'), 'markup typed as text stays text');
  await p.locator('.layer', { hasText: 'onerror' }).click(); await p.locator('.stage').focus(); await p.keyboard.press('Delete'); await p.locator('.layer', { hasText: 'Embed' }).first().click(); await p.locator('.stage').focus(); await p.keyboard.press('Delete');
  pg = await P(); ok(pg.canvas.items.length === 5, 'cleaned up', pg.canvas.items.map((x) => x.kind));

  // --- phone layout
  await p.click('[aria-label="Phone layout"]'); await p.waitForTimeout(300); await shot('editor-phone-auto');
  const over = () => p.evaluate(() => { const w = document.querySelector('.cv').getBoundingClientRect(); return [...document.querySelectorAll('.cv-flow .cv-item')].filter((e) => { const r = e.getBoundingClientRect(); return r.left < w.left - 1 || r.right > w.right + 1; }).map((e) => e.id); });
  ok((await over()).length === 0, 'phone stack stays inside the screen', await over());
  bx = await itemBox(im.id); await drag(bx.x + 40, bx.y + 40, bx.x + 40, bx.y + 90); pg = await P(); ok(pg.canvas.phone === 'custom' && pg.canvas.items.every((x) => x.m), 'dragging on the phone frame switches to hand arrangement'); await shot('editor-phone-custom');
  const deskBefore = pg.canvas.items.map((x) => [x.x, x.y, x.w, x.h]).join('|'); await p.keyboard.press('ArrowDown'); pg = await P(); ok(deskBefore === pg.canvas.items.map((x) => [x.x, x.y, x.w, x.h]).join('|'), 'phone changes leave the desktop layout alone');
  const phoneRects = await p.evaluate(() => { const o = document.querySelector('.cv').getBoundingClientRect(); return [...document.querySelectorAll('.cv-flow .cv-item')].map((e) => { const r = e.getBoundingClientRect(); return [e.id, r.left - o.left, r.top - o.top, r.width, r.height]; }); });
  await p.click('[aria-label="Desktop layout"]'); await p.waitForTimeout(200);

  // --- publish, build the static site and compare it with the editor
  const ed = await p.evaluate(() => { const o = document.querySelector('.cv').getBoundingClientRect(); return { w: o.width, r: [...document.querySelectorAll('.cv-item')].filter((e) => !e.id.includes('shape')).map((e) => [e.id, (e.offsetLeft) / o.width, e.offsetTop / o.width, e.offsetWidth / o.width, e.offsetHeight / o.width]) }; });
  await p.click('.top .btn.primary'); await p.click('.dlg .btn.primary'); await p.waitForFunction(() => document.querySelector('.status').textContent === 'Published'); ok(true, 'publish');
  execFileSync('node', ['scripts/build.js', '--src', `${TMP}/site-data`, '--out', `${TMP}/dist`, '--base', '/repo'], { cwd: ROOT });
  const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript', webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png', webm: 'video/webm', woff2: 'font/woff2' };
  const stat = http.createServer((q, s) => { let f = decodeURIComponent(q.url.split('?')[0]); if (!f.startsWith('/repo')) { s.writeHead(404); return s.end(); } f = path.join(TMP, 'dist', f.slice(5)); if (f.endsWith('/')) f += 'index.html'; if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': TYPES[f.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(3178);
  const L = 'http://127.0.0.1:3178/repo';
  const v = await ctx.newPage(); await v.setViewportSize({ width: 1440, height: 900 }); const resp = await v.goto(`${L}/test-lab/`); ok(resp.status() === 200, 'static page loads'); await v.waitForTimeout(600); await shot('live-desktop', v);
  const live = await v.evaluate(() => [...document.querySelectorAll('.cv-item')].map((e) => [e.id, e.offsetLeft / 1440, e.offsetTop / 1440, e.offsetWidth / 1440, e.offsetHeight / 1440]));
  const off = ed.r.filter((a) => { const q = live.find((x) => x[0] === a[0]); return !q || [1, 2, 3, 4].some((i) => Math.abs(a[i] - q[i]) * 1440 > 2.5); }); ok(off.length === 0, 'live page matches the editor to within 2.5 px', { off, live: live.filter((l) => off.some((o) => o[0] === l[0])) });
  ok((await v.locator('.k-video video').evaluate((x) => x.readyState >= 1 && x.muted)), 'video loads on the static page');
  ok((await v.locator('.k-embed iframe').getAttribute('src')).startsWith('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'), 'embed uses the privacy-friendly player');
  ok((await v.locator('a[aria-current=page]').getAttribute('href')) === '/repo/test-lab/', 'links get the right address and current page is marked', await v.locator('a[aria-current=page]').first().getAttribute('href').catch(() => null));
  await v.mouse.wheel(0, 900); await v.waitForTimeout(400); const pin = await v.locator('.cv-pins .cv-item').boundingBox(); ok(near(pin.y, 0, 3), 'pinned item stays on screen while scrolling', pin);
  await v.setViewportSize({ width: 390, height: 844 }); await v.goto(`${L}/test-lab/`); await v.waitForTimeout(500); await shot('live-phone', v);
  const lp = await v.evaluate(() => [...document.querySelectorAll('.cv-flow .cv-item')].map((e) => { const r = e.getBoundingClientRect(); return [e.id, r.left, r.top + scrollY, r.width, r.height]; }));
  const poff = phoneRects.filter((a) => { const q = lp.find((x) => x[0] === a[0]); return !q || [1, 3, 4].some((i) => !near(a[i], q[i], 3)); }); ok(poff.length === 0, 'phone page matches the phone editor', { poff, lp });
  for (const w of [320, 390, 600, 819, 820, 1024, 1440, 2560]) { await v.setViewportSize({ width: w, height: 800 }); const sw = await v.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); ok(sw <= 0, `no sideways scrolling at ${w}px`, sw); }
  for (const s of ['/', '/work/', '/about/', '/contact/']) { const x = await v.goto(L + s); ok(x.status() === 200, `${s} still builds`); }
  const fonts = fs.readdirSync(`${TMP}/dist/assets/fonts`); ok(fonts.includes('newsreader-normal.woff2') && fonts.length < 8, 'only the typefaces in use are shipped', fonts);
  stat.close();

  // --- pages
  await p.bringToFront(); await p.locator('.stage').focus(); await p.keyboard.press('Escape'); await p.click('text=Duplicate page'); c = await cur(); ok(c.pages.some((x) => x.slug === 'test-lab-copy'), 'duplicate page'); await p.click('[aria-label="Delete page"]'); await p.click('.dlg .btn.danger'); c = await cur(); ok(!c.pages.some((x) => x.slug === 'test-lab-copy'), 'delete page');
  await p.click('a:has-text("Settings")'); await p.waitForSelector('.topbar'); ok(true, 'settings screen opens'); 
  ok(errors.length === 0, 'no console errors or blocked resources', errors);
  await b.close(); srv.kill(); console.log(fails ? `\n${fails} failed` : '\nAll passed', '| screenshots:', SHOTS); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
