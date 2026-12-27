// Browser test: pages at every width. Text wraps and its box grows, nothing collides, the columns hold, photos keep
// their shape. Then the editor itself in small windows. Starts its own server and folders:  node test/e2e-fluid.js
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const Canvas = require('../public/canvas'); const { starter } = require('../lib/starter'); const { cleanContent } = require('../lib/content');
const ROOT = path.join(__dirname, '..'); const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-fluid-')); const SHOTS = process.env.SHOTS_DIR || TMP;
let fails = 0; const ok = (c, m, extra) => { if (!c) fails++; console.log(c ? '✓' : '✗ FAIL:', m, c || extra === undefined ? '' : JSON.stringify(extra).slice(0, 900)); };
const WIDTHS = [280, 320, 360, 390, 430, 480, 540, 600, 639, 640, 700, 768, 820, 900, 1024, 1180, 1280, 1440, 1680, 1920, 2560, 3440, 5120];

// ---------- a page made to break: long text beside and over photos, side by side columns, a panel behind text ----------
const PHOTO = 'a'.repeat(24) + '.jpg'; const WORDS = 'Grown from a sentence that keeps going so the box has to hug every extra line it is given. ';
let k = 0; const make = (kind, o) => ({ ...Canvas.defaults(Canvas.itemSpec(kind)), id: `i${String(++k).padStart(11, '0')}`, kind, ...o });
const text = (t, o) => make('text', { runs: [{ t, s: {} }], size: 14, lead: 1.2, ...o });
function stress() {
  const c = starter(); const page = c.pages.find((p) => p.slug === 'lab'); const auto = c.pages.find((p) => p.slug === 'journal');
  const m = (x, y, w, h) => ({ x, y, w, h });
  page.canvas.items = [
    make('image', { name: 'beside', src: PHOTO, x: 0, y: 20, w: 4, h: 30, m: m(0, 30, 3, 20) }),
    text(WORDS.repeat(5), { name: 'long', x: 4, y: 20, w: 2, h: 17, m: m(3, 30, 3, 40) }), text(WORDS, { name: 'col', x: 6, y: 20, w: 2, h: 5, m: m(0, 72, 6, 5) }),
    text('Caption under the photo', { name: 'caption', x: 0, y: 51, w: 4, h: 2, m: m(0, 52, 3, 4) }),
    make('shape', { name: 'panel', shape: 'rect', fill: '#dddddd', x: 0, y: 56, w: 3, h: 12, m: m(0, 80, 6, 14) }), text(WORDS.repeat(2), { name: 'on panel', x: 0, y: 57, w: 3, h: 8, m: m(0, 81, 6, 11) }),
    make('image', { name: 'behind', src: PHOTO, x: 3, y: 56, w: 5, h: 24, m: m(0, 96, 6, 20) }), text(WORDS.repeat(2), { name: 'over photo', x: 4, y: 58, w: 2, h: 9, color: '#ffffff', m: m(0, 98, 3, 12) }),
    make('shape', { name: 'dot', shape: 'ellipse', x: 0, y: 82, w: 1, h: 16, m: m(0, 118, 2, 12) }),
    text('Big words', { name: 'big', x: 0, y: 100, w: 8, h: 26, size: 250, sizeM: 76, lead: 1, m: m(0, 132, 6, 8) }), text('After everything', { name: 'after', x: 0, y: 128, w: 8, h: 2, m: m(0, 142, 6, 2) }),
  ];
  auto.canvas.phone = 'auto'; auto.canvas.items = page.canvas.items.map((i) => ({ ...i, id: `i${String(++k).padStart(11, '0')}`, m: null }));
  return cleanContent(JSON.parse(JSON.stringify(c)));
}
const names = {}; const content = stress(); content.pages.forEach((p) => p.canvas.items.forEach((i) => { names[`i-${i.id}`] = i.name || (i.runs ? Canvas.plain(i).slice(0, 20) : i.kind); }));
fs.mkdirSync(`${TMP}/src/media`, { recursive: true }); fs.copyFileSync(path.join(__dirname, 'fixtures/test.jpg'), `${TMP}/src/media/${PHOTO}`); fs.writeFileSync(`${TMP}/src/published.json`, JSON.stringify({ publishedAt: null, content }));
execFileSync('node', ['scripts/build.js', '--src', `${TMP}/src`, '--out', `${TMP}/dist`], { cwd: ROOT });
const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript', woff2: 'font/woff2', jpg: 'image/jpeg' };
const files = http.createServer((q, s) => { let f = path.join(TMP, 'dist', q.url.split('?')[0]); if (f.endsWith('/')) f += 'index.html'; if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': TYPES[f.split('.').pop()] || 'text/plain' }); fs.createReadStream(f).pipe(s); }).listen(0);

function look(gap) {
  const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top + scrollY, r: r.right, b: r.bottom + scrollY, w: r.width, h: r.height }; };
  const out = { side: document.documentElement.scrollWidth - innerWidth, items: {}, spill: [], split: [], small: [], cols: getComputedStyle(document.querySelector('.cv-flow')).gridTemplateColumns.split(' ').map(parseFloat), gap };
  document.querySelectorAll('.cv-item').forEach((e) => {
    if (!e.offsetWidth) return; const t = e.querySelector('.tx,.tb,form'); const b = box(e); out.items[e.id] = b; if (!t) return;
    b.text = t.scrollHeight; b.size = parseFloat(getComputedStyle(t).fontSize); if (t.offsetHeight > e.offsetHeight + 1.5) out.spill.push([e.id, t.offsetHeight, e.offsetHeight]); if (b.size < 12.9) out.small.push([e.id, b.size]);
    if (b.x < -1 || b.r > innerWidth + 1 || t.scrollWidth > t.clientWidth + 2) out.spill.push([e.id, 'sideways']);
    const w = document.createTreeWalker(t, 4); let n; while ((n = w.nextNode())) for (const m of n.data.matchAll(/[^\s\-–]+/g)) { const g = document.createRange(); g.setStart(n, m.index); g.setEnd(n, m.index + m[0].length); const rs = [...g.getClientRects()]; if (rs.length > 1 && Math.abs(rs[0].top - rs[rs.length - 1].top) > 3) out.split.push(m[0]); }
  });
  return out;
}

(async () => {
  const b = await chromium.launch(); const base = `http://127.0.0.1:${files.address().port}`; const byName = (r, n) => Object.entries(r.items).find(([id]) => names[id] === n)[1];
  const urls = ['/', '/work/', '/lab/', '/journal/', '/archive/', '/about/', '/contact/', '/work/project-title/']; const seen = {};
  await Promise.all(urls.map(async (u) => {
    const p = await b.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }); await p.goto(base + u); await p.evaluate(() => document.fonts.ready); seen[u] = {};
    for (const w of WIDTHS) { await p.setViewportSize({ width: w, height: 800 }); await p.waitForTimeout(60); seen[u][w] = await p.evaluate(look); if (u === '/lab/' && [320, 600, 640, 1024, 1920].includes(w)) await p.screenshot({ path: `${SHOTS}/fluid-${w}.png`, fullPage: true }); }
    await p.close();
  }));
  const bad = (key) => { const l = []; for (const u of urls) for (const w of WIDTHS) { const v = seen[u][w][key]; if (key === 'side' ? v > 0 : v.length) l.push([u, w, key === 'side' ? v : v.slice(0, 2).map((x) => (Array.isArray(x) ? [names[x[0]] || x[0], ...x.slice(1)] : x))]); } return l; };
  ok(!bad('side').length, `no sideways scrolling at ${WIDTHS.length} widths from 280 to 5120`, bad('side')); ok(!bad('spill').length, 'every box is as tall as its text', bad('spill'));
  ok(!bad('small').length, 'type stays readable', bad('small')); ok(!bad('split').length, 'no word is cut in two', bad('split'));

  // order on the grid: whatever starts below a text box in the same columns still does
  const hit = []; for (const [u, slug] of [['/lab/', 'lab']]) for (const w of WIDTHS) { const phone = w < Canvas.BREAK; const l = content.pages.find((p) => p.slug === slug).canvas.items; const at = (i) => (phone ? i.m : i); for (const a of l) for (const c of l) { const A = at(a); const C = at(c); if (C.y < A.y + A.h || C.x >= A.x + A.w || A.x >= C.x + C.w) continue; const ra = seen[u][w].items[`i-${a.id}`]; const rc = seen[u][w].items[`i-${c.id}`]; if (rc.y < ra.b - 1.5) hit.push([w, a.name, c.name, Math.round(ra.b - rc.y)]); } }
  ok(!hit.length, 'growing text pushes down what is under it', hit);
  const cols = []; for (const w of WIDTHS.filter((x) => x >= Canvas.BREAK)) { const r = seen['/lab/'][w]; const g = 12 * w / 1440; const edge = [0]; r.cols.forEach((c, i) => { edge[i + 1] = edge[i] + c + g; }); content.pages.find((p) => p.slug === 'lab').canvas.items.forEach((i) => { const d = r.items[`i-${i.id}`].x - edge[i.x + 1]; if (Math.abs(d) > 1) cols.push([w, i.name, d]); }); }
  ok(!cols.length, 'everything still starts on its column', cols);
  const shape = (n, from, to) => WIDTHS.filter((w) => w >= from && w < to).map((w) => { const r = byName(seen['/lab/'][w], n); return r.w / r.h; }); const even = (l) => Math.max(...l) / Math.min(...l) < 1.03;
  ok(even(shape('beside', Canvas.BREAK, 9e9)) && even(shape('beside', 0, Canvas.BREAK)) && even(shape('dot', Canvas.BREAK, 9e9)), 'a photo beside growing text keeps its shape', [shape('beside', 0, 9e9), shape('dot', 640, 9e9)]);
  const inside = []; for (const w of WIDTHS) for (const [o, i] of [['panel', 'on panel'], ['behind', 'over photo']]) { const O = byName(seen['/lab/'][w], o); const I = byName(seen['/lab/'][w], i); if (I.b > O.b + 1) inside.push([w, i, I.b - O.b]); } ok(!inside.length, 'a panel or photo behind text grows with it', inside);
  const D = content.pages.find((p) => p.slug === 'lab').canvas.items; const r0 = seen['/lab/'][1440]; const off = D.filter((i) => i.name !== 'long').map((i) => [i.name, r0.items[`i-${i.id}`].y - i.y * 10]).filter(([, d]) => Math.abs(d) > 1); ok(off.length < D.length - 1 && !off.some(([n]) => ['beside', 'col', 'long'].includes(n)), 'at the size it was designed for, nothing moves unless text needs it', off);
  const jump = []; const h = (w) => seen['/'][w].items[Object.keys(seen['/'][w].items).find((id) => names[id] && /^Introduce/.test(names[id]))].size; for (let i = 1; i < WIDTHS.length; i++) if (WIDTHS[i] !== Canvas.BREAK && h(WIDTHS[i]) < h(WIDTHS[i - 1]) - 0.1) jump.push([WIDTHS[i], h(WIDTHS[i])]); ok(!jump.length, 'type grows steadily with the window', jump);
  files.close();

  // ---------- the editor in small windows ----------
  fs.mkdirSync(`${TMP}/data`, { recursive: true }); fs.writeFileSync(`${TMP}/data/link.key`, 'k'.repeat(43)); const PORT = 3183; let log = ''; const srv = spawn('node', ['server.js'], { cwd: ROOT, env: { ...process.env, PORT, DATA_DIR: `${TMP}/data`, SITE_DATA_DIR: `${TMP}/sd`, GIT_PUSH: 'off', STARTER: '' } }); process.on('exit', () => srv.kill());
  srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; }); for (let i = 0; i < 100 && !log.includes('running'); i++) await new Promise((r) => setTimeout(r, 50));
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } }); const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(`http://127.0.0.1:${PORT}/open/${'k'.repeat(43)}`); await p.waitForSelector('.stage .cv-item'); const size = async (w, hh = 700) => { await p.setViewportSize({ width: w, height: hh }); await p.waitForTimeout(150); };
  const state = () => p.evaluate(() => ({ frame: document.querySelector('.frame').className, w: document.querySelector('.frame').offsetWidth, side: document.documentElement.scrollWidth - innerWidth, tall: document.querySelector('#app').getBoundingClientRect().bottom - innerHeight, right: !!document.querySelector('.right').offsetWidth, left: !!document.querySelector('.left').offsetWidth, bar: !!document.querySelector('.bar').offsetWidth }));
  await p.locator('.cv-item', { hasText: 'Introduce yourself' }).first().click(); const corner = await p.evaluate(() => { const s = document.querySelector('.sel').getBoundingClientRect(); return [...document.querySelectorAll('.hd')].map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.h, r.width, /w/.test(e.dataset.h) ? r.left - s.left : r.right - s.right, /s/.test(e.dataset.h) ? r.bottom - s.bottom : 0]; }); }); ok(corner.every(([d, w, x, y]) => w === 9 && (d === 'n' || d === 's' || Math.abs(x) < 6) && Math.abs(y) < 6), 'all eight handles sit on the selection', corner);
  let s = await state(); ok(s.right && s.left && !s.bar, 'large window: both panels', s);
  await size(1000); s = await state(); ok(/desktop/.test(s.frame) && s.w > 690 && s.right && !s.left && s.bar && s.side <= 0 && s.tall <= 0, 'smaller window: one panel and a bigger page', s);
  await p.click('.bar button:has-text("Design")'); await p.waitForTimeout(80); s = await state(); ok(!s.right && s.w > 950, 'close the panel to use the whole window', s); await p.click('.bar button:has-text("Add")'); s = await state(); ok(s.left && !s.right, 'open the other panel', s);
  await p.click('[data-add=text]'); await p.keyboard.type('Added in a small window'); await p.keyboard.press('Escape'); s = await state(); ok(!s.left && s.right && await p.locator('.cv-item', { hasText: 'Added in a small window' }).count() === 1, 'add and type, then its settings open', s); await p.screenshot({ path: `${SHOTS}/editor-1000.png` });
  await size(700); s = await state(); ok(/mobile/.test(s.frame) && s.w <= 480 && !s.right && s.side <= 0 && s.tall <= 0, 'very small window: phone layout at a normal size', s); await size(1300); s = await state(); ok(/desktop/.test(s.frame) && s.left && s.right && !s.bar, 'made large again: back to the desktop layout', s);
  for (const [w, hh] of [[761, 480], [400, 500], [2560, 1300], [1101, 700], [1100, 700]]) { await size(w, hh); s = await state(); ok(s.side <= 0 && s.tall <= 0 && s.w > 300, `editor fits ${w} x ${hh}`, s); }
  await size(1440, 900); await p.click('text=Preview'); ok(errors.length === 0, 'no console errors', errors);
  await b.close(); srv.kill(); console.log(fails ? `\n${fails} failed` : '\nAll passed', '| screenshots:', SHOTS); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
