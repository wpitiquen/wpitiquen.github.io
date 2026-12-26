'use strict';
// Author tool: writes lib/starter.json, the layout behind "Use the starter layout" and new installs.
// Text heights are measured in a real browser, so it needs Playwright:  node scripts/make-starter.js
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const http = require('node:http'); const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const Canvas = require('../public/canvas'); const { cleanContent, defaultContent } = require('../lib/content');

const NAME = 'William Pitiquen';
const GREY = '#8f8f8f'; const LINK = '#767676'; const INK = '#000000';
let serial = 0;
const make = (kind, o) => ({ id: `s${(++serial).toString(16).padStart(8, '0')}`, kind, ...Canvas.defaults(Canvas.itemSpec(kind)), m: null, ...o });
const runs = (t) => (Array.isArray(t) ? t : [t]).map((r) => (typeof r === 'string' ? { t: r, s: {} } : { t: r[0], s: { link: r[1], color: LINK } }));
const text = (t, x, w, o) => make('text', { runs: runs(t), x, w, weight: 500, lead: 1.15, track: -8, size: 20, ph: true, ...o });
const NAV = { size: 34, lead: 1, track: -10, dy: 2, sizeM: 20 };
const BIG = { size: 68, lead: 1, track: -38, sizeM: 38 };
const HUGE = { lead: 0.86, track: -50, size: 440, anim: 'mask', ph: false };
const rule = (thick = 1, color = GREY) => make('shape', { shape: 'line', x: 0, w: 8, h: 1, thick, fill: color, name: thick > 1 ? 'Heavy rule' : 'Rule' });
const heavy = () => rule(7, INK);
const photo = (x, w, h, o) => make('image', { x, w, h, ph: true, ...o });
const table = (starts, rows, o) => make('table', { x: 0, w: 8, starts, rows: rows.map((r) => (Array.isArray(r) ? { c: r, l: '' } : r)), weight: 500, track: -8, size: 14, ph: true, ...o });

// A page is a list of groups; items in a group share a top edge. gap / mgap: rows above it on desktop / phone.
const g = (items, gap = 0, mgap = gap) => ({ items: [].concat(items), gap, mgap });
const foot = () => [g(rule(), 10, 6), g([text(NAME, 0, 3, { ...NAV, ph: false, mx: 0, mw: 4 }), text('© 2026', 3, 2, { ...NAV, ph: false, hideM: true }), text('Back to top', 6, 2, { ...NAV, color: GREY, hc: INK, blend: 'multiply', align: 'right', link: '#main', ph: false, mx: 3, mw: 3 })], 0)];
const nav = (t, link, x, o) => text(t, x, 1, { ...NAV, color: GREY, hc: INK, blend: 'multiply', link, ph: false, ...o });

const shared = [
  [rule(), 2, 2], [text(NAME, 0, 4, { ...NAV, sizeM: 24, tag: 'div', link: '/', ph: false }), 2, 2, [0, 4]], [text('Contact', 6, 2, { ...NAV, align: 'right', link: '/contact', ph: false }), 2, 2, [4, 2]],
  [rule(), 6, 5], [nav('Work', '/work', 0), 6, 5, [0, 2]], [nav('Lab', '/lab', 1), 6, 5, [2, 2]], [nav('Journal', '/journal', 2), 6, 5, [4, 2]], [nav('Archive', '/archive', 3), 6, 8, [0, 2]], [nav('About', '/about', 4), 6, 8, [2, 2]],
  [text('Instagram', 6, 2, { ...NAV, color: GREY, hc: INK, blend: 'multiply', align: 'right', alignM: 'left', link: 'https://www.instagram.com/' }), 6, 8, [4, 2]],
];
const TOP = 10; const MTOP = 11;

const job = (year, kind, title, link) => [g([text([`${year}\n${kind}\n`, ['See the project', link]], 0, 1, { size: 14, mw: 6 }), text(title, 1, 7, { ...BIG, tag: 'h2', link, hc: GREY, mx: 0, mw: 6 })], 1, 1), g(rule(), 4, 2)];
const article = (x, title, date) => [text(`${title}\n${date}`, x, 4, { tag: 'h2', mx: 0, mw: 6 }), 'Write here as if to one person. Set the scene in the first paragraph and get to the point early, because most readers decide within a few lines whether to stay.\n\nUse the second paragraph for the idea itself. What did you notice, make or change your mind about? A sketch, a screenshot or a short video can sit in either column.\n\nFinish with what you would do next. Then duplicate this column for the next entry and drag the older one down the page.'];

const PAGES = {
  home: { title: 'Home', groups: [
    g(rule()),
    g(text('Introduce yourself here in two or three sentences: who you are, what you design and build, and who you do it for. Double-click any text to edit it. Drag it to move it along the grid.', 0, 5, {}), 0, 1),
    g(text('Each paragraph steps one column to the right. Use this one for how you work: the tools you reach for, the part of a project you like most, and what you want to be asked to do.', 1, 5, { mx: 1, mw: 5 })),
    g(text(['Use this one for recent work and link straight to it, like ', ['this project', '/work/project-title'], ' or ', ['something from the lab', '/lab'], '. Select a few words and add a link, a color or another typeface to just those.'], 2, 5, { mx: 1, mw: 5 })),
    g(text('Close with what you are doing now and where people can find you.', 0, 5, { mx: 0, mw: 6 })),
    g(table('1 2 3 5 7 8', [['1', 'Type\nEducation', 'Degree\nWhat you studied', 'School\nName of the school', 'Place\nCity', 'Year\n2022–2026'], ['2', 'Type\nWork', 'Role\nYour job title', 'Studio\nName of the studio', 'Place\nCity', 'Year\n2025'], ['3', 'Type\nFreelance', 'Role\nWhat you did', 'Client\nName of the client', 'Place\nCity', 'Year\n2026']], { name: 'Education and work' }), 6, 4),
    ...foot()] },
  work: { title: 'Work', groups: [g(heavy()),
    ...job('2026', 'Identity', 'Project title', '/work/project-title'), ...job('2026', 'Website', 'Another project, with a title that runs onto a second line', '/work/project-title'), ...job('2025', 'Editorial', 'Third project/\nPart two', '/work/project-title'), ...job('2025', 'Poster', 'Fourth project', '/work/project-title'), ...foot()] },
  'project-title': { project: true, title: 'Project title', groups: [g(heavy()),
    g(text('Project title', 0, 8, { ...BIG, tag: 'h1' }), 1), g(text('One sentence on what it is, who it was for and what changed because of it', 0, 8, { ...BIG, color: GREY })),
    g(text('Live now, or a link to the finished thing', 0, 8, { bg: '#e3e3e3', pt: 4, pr: 6, pb: 4, pl: 6 }), 1), g(heavy(), 1),
    g(table('1 2', [['Client', 'Who it was for'], ['Year', '2026'], ['Role', 'What you did yourself'], ['Tools', 'What you made it with'], ['Credits', 'Everyone else who worked on it\nOne name per line']], { size: 20, name: 'Project facts', top: false })), g(heavy(), 1),
    g(photo(0, 8, 80, { name: 'Lead photo' }), 2), g([photo(0, 4, 56, { name: 'Photo left' }), photo(4, 4, 56, { name: 'Photo right' })], 1),
    g(text('Tell the story between the pictures. What was the problem, what did you try, and what made you choose this version?', 1, 5, { mx: 0, mw: 6 }), 2), ...foot()] },
  lab: { title: 'Lab', style: { bg: '#ffa3d1' }, groups: [
    g(text('Lab', 0, 8, { ...HUGE, tag: 'h1', sizeM: 190 }), 1, 1),
    g(text('A page for things without a client. Change the background color or add a photo behind it from the panel on the right, with nothing selected.', 0, 5), 2),
    g([make('video', { x: 0, w: 4, h: 46, ph: true, name: 'Video left' }), make('embed', { x: 4, w: 4, h: 46, ph: true, name: 'YouTube, Vimeo or Figma' })], 4),
    g(table('1 2 5 8', [['Type', 'What it is', 'What you were testing', '2026'], ['Loop', 'Name of the experiment', 'One line on the idea', '2026'], ['Prototype', 'Name of the experiment', 'One line on the idea', '2025']], { line: INK, name: 'Experiments' }), 4), ...foot()] },
  journal: { title: 'Journal', groups: [g(rule()), (() => { const [a, t] = article(0, 'Title of the newest entry', '26.12.2026'); const [b] = article(4, 'Title of an older entry', '14.12.2026'); return [g([a, { ...b, skipM: true }], 1), g([text(t, 0, 4, { size: 14, lead: 1.25, mx: 0, mw: 6 }), { ...text(t, 4, 4, { size: 14, lead: 1.25, mx: 0, mw: 6 }), skipM: true }], 2)]; })(), ...foot()].flat() },
  archive: { title: 'Archive', groups: [g(rule()),
    g(text('Archive', 0, 8, { ...HUGE, tag: 'h1', size: 416, sizeM: 103 }), 1, 1), g(heavy(), 3, 1),
    g(table('1 2 7 8', [['Category', 'Detail', 'Place', 'Year'], ['Exhibition', 'Name of the show, name of the gallery', 'City', '2026'], ['Poster', 'Title, client or event', 'City', '2026'], ['Website', 'Title, client', 'City', '2026'], ['Talk', 'Title, name of the event', 'City', '2025'], ['Publication', 'Title, issue, publisher', 'City', '2025'], ['Workshop', 'Title, name of the school', 'City', '2025'], ['Identity', 'Title, client', 'City', '2024'], ['Award', 'Name of the award, project', 'City', '2024']], { gapY: 2, top: false, name: 'Archive' })), ...foot()] },
  about: { title: 'About', groups: [g(heavy()),
    g(text('Write one large, plain sentence about what you do and why it matters to you', 0, 8, { ...BIG, tag: 'h1' }), 1),
    g([photo(0, 3, 62, { name: 'Portrait', mx: 0, mw: 4 }), text('Then the longer version. Where you grew up, how you got into design and code, and what you keep coming back to. Three short paragraphs read better than one long one.\n\nMention the kind of work you are looking for, and whether you are free now.\n\nEnd on something that isn’t work.', 3, 4, { mx: 0, mw: 6 })], 4), g(rule(), 4),
    g(table('1 2', [['Services', 'Identity, editorial, websites'], ['Tools', 'What you design and build with'], ['Languages', 'What you speak']], { size: 20, name: 'Facts' })), ...foot()] },
  contact: { title: 'Contact', groups: [g(heavy()),
    g(text('Tell people how to reach you and what to write about', 0, 8, { ...BIG, tag: 'h1' }), 1), g(rule(), 4),
    g([text('Email', 0, 1, { mw: 2 }), text('Add your address here', 1, 5, { mx: 2, mw: 4 })], 1), g(rule(), 1), g([text('Based in', 0, 1, { mw: 2 }), text('City, country', 1, 5, { mx: 2, mw: 4 })], 1), g(rule(), 1),
    g([make('form', { x: 1, w: 4, h: 44, size: 20, ph: false, mx: 0, mw: 6, mh: 46 })], 1), ...foot()] },
};

const content = defaultContent();
content.settings.siteTitle = NAME;
content.shared.grid = { cols: 8, rowH: 10, gap: 12, margin: 17 };
Object.assign(content.shared.style, { font: 'inter-tight', color: INK, bg: '#ffffff', linkHover: INK, active: 'none' });
content.shared.items = shared.map(([it]) => it);
const flat = (def) => def.groups.flat().flatMap((x) => x.items);
function assemble() {
  const wrap = (def) => ({ ...Canvas.defaults(Canvas.PAGE_STYLE), phone: 'custom', extra: 2, ...def.style, items: flat(def) });
  content.pages.forEach((p) => { p.canvas = wrap(PAGES[p.id]); p.blocks = []; });
  for (const [slug, def] of Object.entries(PAGES)) {
    if (def.project) content.projects = [{ id: 'w000000000001', title: def.title, slug, year: '', category: '', summary: '', tags: [], cover: '', featured: false, hidden: false, blocks: [], canvas: wrap(def) }];
    else if (!content.pages.some((p) => p.id === slug || p.slug === slug)) content.pages.push({ id: `p${Buffer.from(slug).toString('hex').slice(0, 12).padEnd(12, '0')}`, core: false, title: def.title, slug, showInNav: true, seoDescription: '', blocks: [], canvas: wrap(def) });
    else { const p = content.pages.find((x) => x.slug === slug); if (p && !p.core) p.canvas = wrap(def); }
  }
}
const setM = (it, m) => { it.m = { x: it.mx ?? (it.kind === 'text' || it.kind === 'table' ? 0 : Math.round(it.x * 6 / 8)), w: it.mw ?? (it.w >= 8 || it.kind === 'text' ? 6 : Math.max(1, Math.round(it.w * 6 / 8))), y: m.y, h: m.h }; };

(async () => {
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'starter-')); fs.mkdirSync(`${TMP}/src/media`, { recursive: true });
  shared.forEach(([it, y, my, mb]) => { it.y = y; it.h = it.kind === 'shape' ? 1 : 4; it.m = { x: mb ? mb[0] : 0, w: mb ? mb[1] : 6, y: my, h: it.kind === 'shape' ? 1 : 3 }; });
  Object.values(PAGES).forEach((d) => flat(d).forEach((it) => setM(it, { y: 12, h: 2 }))); assemble();
  const files = http.createServer((q, s) => { let f = path.join(TMP, 'dist', q.url.split('?')[0]); if (f.endsWith('/')) f += 'index.html'; if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': { html: 'text/html', css: 'text/css', js: 'text/javascript', woff2: 'font/woff2' }[f.split('.').pop()] || 'text/plain' }); fs.createReadStream(f).pipe(s); }).listen(0);
  const build = () => { fs.writeFileSync(`${TMP}/src/published.json`, JSON.stringify({ publishedAt: null, content })); execFileSync('node', [path.join(__dirname, 'build.js'), '--src', `${TMP}/src`, '--out', `${TMP}/dist`]); };
  build();
  const b = await chromium.launch(); const urls = Object.entries(PAGES).map(([k, d]) => [k, d.project ? `/work/${k}/` : k === 'home' ? '/' : `/${k}/`]);
  const size = {};
  for (const [w, key] of [[1440, 'd'], [390, 'm']]) {
    const p = await b.newPage({ viewport: { width: w, height: 900 } });
    for (const [, u] of urls) { await p.goto(`http://127.0.0.1:${files.address().port}${u}`); await p.evaluate(() => document.fonts.ready); Object.assign(size[key] ||= {}, await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.cv-item')].map((e) => { const t = e.querySelector('.tx,.tb,form'); const c = t && getComputedStyle(e.querySelector('.in')); return [e.id.slice(2), t ? t.getBoundingClientRect().height + parseFloat(c.paddingTop) + parseFloat(c.paddingBottom) : 0]; })))); }
  }
  await b.close(); files.close();
  for (const d of Object.values(PAGES)) {
    let y = TOP; let my = MTOP;
    for (const grp of d.groups.flat()) {
      y += grp.gap; my += grp.mgap; let max = 0; let mrow = 0; let mline = my;
      for (const it of grp.items) {
        const measured = it.kind === 'text' || it.kind === 'table';
        if (measured) it.h = Math.max(1, Math.ceil((size.d[it.id] - 1) / 10)); it.y = y; max = Math.max(max, it.kind === 'shape' ? (it.thick > 1 ? 1 : 0) : it.h);
        const mh = measured ? Math.max(1, Math.ceil((size.m[it.id] - 1) / 10)) : it.mh || (it.kind === 'shape' ? 1 : Math.round((it.mw || 6) * 60 / Canvas.aspect(it, content.shared.grid) / 10));
        setM(it, { y: mline, h: mh }); if (it.kind !== 'text' && it.kind !== 'shape' && it.kind !== 'table') { if (it.mw === undefined) { it.m.x = 0; it.m.w = 6; } }
        if (it.skipM) { it.hideM = true; continue; }
        if (it.hideM) continue;
        // items that share a phone row stay side by side; anything overlapping drops underneath
        const next = grp.items[grp.items.indexOf(it) + 1]; const adv = it.kind === 'shape' ? (it.thick > 1 ? 1 : 0) : mh; mrow = Math.max(mrow, adv);
        const nx = next && (next.mx ?? 0); if (next && !next.hideM && nx >= it.m.x + it.m.w) continue;
        if (next && !next.skipM && !(next.hideM)) { mline += mrow + 1; mrow = 0; }
      }
      y += max; my = mline + mrow;
    }
  }
  const strip = (o) => o;
  const out = cleanContent(strip(content)); fs.writeFileSync(path.join(__dirname, '..', 'lib', 'starter.json'), JSON.stringify(out));
  console.log('starter:', out.pages.map((p) => `${p.title} ${p.canvas.items.length}`).join(', '), `| ${out.projects.length} project`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
