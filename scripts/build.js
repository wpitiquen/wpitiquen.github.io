'use strict';
// Builds a static copy of the PUBLISHED site for GitHub Pages (or any static host).
//   node scripts/build.js [--out dist] [--base /repo-name]
// Input: site-data/published.json + site-data/media/ (written by the editor's Publish button).
// BASE_PATH (or --base) is the sub-path the site is served from, e.g. "/portfolio" for
// https://user.github.io/portfolio/. Leave empty for a custom domain or user.github.io.
const fs = require('node:fs');
const path = require('node:path');
const { cleanContent, referencedMedia, MEDIA_RE } = require('../lib/content');
const render = require('../lib/render');
const Canvas = require('../public/canvas');

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const ROOT = path.join(__dirname, '..');
const SRC = path.resolve(opt('--src', process.env.SITE_DATA_DIR || path.join(ROOT, 'site-data')));
const OUT = path.resolve(opt('--out', path.join(ROOT, 'dist')));
let BASE = String(opt('--base', process.env.BASE_PATH || '')).trim().replace(/\/+$/, '');
if (BASE && !BASE.startsWith('/')) BASE = '/' + BASE;
if (BASE && !/^(\/[A-Za-z0-9._-]+)+$/.test(BASE)) throw new Error(`Invalid base path: ${BASE}`);

const pubFile = path.join(SRC, 'published.json');
if (!fs.existsSync(pubFile)) {
  console.error(`No published site found at ${pubFile}. Open the editor and press Publish first.`);
  process.exit(1);
}
const published = JSON.parse(fs.readFileSync(pubFile, 'utf8'));
const content = cleanContent(published.content); // re-validate: the build never trusts the file blindly
// A custom domain always serves the site from the root.
if (content.settings.customDomain && BASE) { console.log(`Custom domain ${content.settings.customDomain} set: building for the root path.`); BASE = ''; }
const version = (published.publishedAt || '').replace(/\D/g, '').slice(0, 14) || Date.now().toString(36);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

function write(rel, data) {
  const p = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
}

const ctx = (p) => ({ content, base: BASE, root: BASE, static: true, preview: false, query: {}, path: p, versionTag: version });
let pages = 0;
for (const page of content.pages) {
  write(page.slug ? `${page.slug}/index.html` : 'index.html', render.renderPage(page, ctx(`/${page.slug}`)));
  pages++;
}
for (const p of content.projects.filter((x) => !x.hidden)) {
  write(`work/${p.slug}/index.html`, render.renderProject(p, ctx(`/work/${p.slug}`)));
  pages++;
}
write('404.html', render.renderNotFound(ctx('/404')));
write('theme.css', render.themeCss(content, BASE));
const domain = content.settings.customDomain;
if (domain) {
  write('CNAME', domain + '\n'); // used by most static hosts; GitHub Actions deploys set the domain in repo settings instead
  const urls = ['/', ...content.pages.filter((p) => p.slug).map((p) => `/${p.slug}/`), ...content.projects.filter((p) => !p.hidden).map((p) => `/work/${p.slug}/`)];
  write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>https://${domain}${u}</loc></url>`).join('')}</urlset>\n`);
}
write('robots.txt', `User-agent: *\nAllow: /\n${domain ? `Sitemap: https://${domain}/sitemap.xml\n` : ''}`);
write('.nojekyll', '');

fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true });
for (const f of ['site.css', 'site.js', 'canvas.css', 'canvas-site.js']) fs.copyFileSync(path.join(ROOT, 'public', f), path.join(OUT, 'assets', f));

// Only the typefaces the site uses are shipped.
const fontsIn = path.join(ROOT, 'public', 'fonts');
for (const id of Canvas.usedFonts(content)) {
  for (const f of fs.readdirSync(fontsIn).filter((x) => x === `${id}-normal.woff2` || x === `${id}-italic.woff2` || x === `${id}-bold-normal.woff2`)) {
    fs.mkdirSync(path.join(OUT, 'assets', 'fonts'), { recursive: true });
    fs.copyFileSync(path.join(fontsIn, f), path.join(OUT, 'assets', 'fonts', f));
    fs.copyFileSync(path.join(fontsIn, 'LICENSES.txt'), path.join(OUT, 'assets', 'fonts', 'LICENSES.txt'));
  }
}

let media = 0;
fs.mkdirSync(path.join(OUT, 'media'), { recursive: true });
for (const name of referencedMedia(content)) {
  if (!MEDIA_RE.test(name)) continue;
  const from = path.join(SRC, 'media', name);
  if (fs.existsSync(from)) { fs.copyFileSync(from, path.join(OUT, 'media', name)); media++; } else console.warn(`Missing file: ${name}`);
}
console.log(`Built ${pages} pages and ${media} media files into ${path.relative(process.cwd(), OUT) || '.'}${BASE ? ` (base path ${BASE})` : ''}`);
