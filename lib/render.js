'use strict';
const { esc, isExternal } = require('./util');
const { renderBlocks, mediaUrl } = require('./blocks');
const { renderCanvas } = require('./canvas');
const Canvas = require('../public/canvas');

const ASSET_V = Date.now().toString(36); // cache-busting for static files per server start / build

/*
 * Render context (ctx):
 *   content  site content (draft or published)
 *   base     prefix for page links: '' (server), '/admin/preview' (draft preview) or '/repo' (GitHub Pages sub-path)
 *   root     prefix for files (assets, media, theme.css): '' or '/repo'
 *   static   true when exporting a static site (GitHub Pages): links end in '/', CSP goes in a <meta> tag
 *   preview  true in the editor's draft preview
 */

function siteName(content) {
  return content.settings.siteTitle || 'Portfolio';
}

function pageHref(p, ctx) {
  if (!p.slug) return ctx.base || '/';
  return `${ctx.base}/${p.slug}${ctx.static ? '/' : ''}`;
}

function staticCsp(content) {
  let formOrigin = '';
  try { if (content.settings.formEndpoint) formOrigin = ' ' + new URL(content.settings.formEndpoint).origin; } catch { /* ignore */ }
  return `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self'; frame-src ${Canvas.FRAME_HOSTS.join(' ')}; object-src 'none'; base-uri 'none'; form-action 'self'${formOrigin}; upgrade-insecure-requests`;
}

function layout({ content, base, root = '', preview, static: isStatic, title, description, body, path, versionTag }) {
  const ctx = { base, static: isStatic };
  const s = content.settings;
  const t = s.theme;
  const name = siteName(content);
  const nav = content.pages.filter((p) => p.showInNav && p.id !== 'home').map((p) => {
    const current = path === `/${p.slug}` || (p.id === 'work' && path.startsWith('/work/'));
    return `<li><a href="${esc(pageHref(p, ctx))}"${current ? ' aria-current="page"' : ''}>${esc(p.title)}</a></li>`;
  }).join('');
  const social = s.social.map((l) => `<li><a href="${esc(l.url)}"${isExternal(l.url) ? ' target="_blank" rel="noopener noreferrer me"' : ''}>${esc(l.label)}</a></li>`).join('');
  const fullTitle = title && title !== name ? `${title} · ${name}` : name;
  const themeHref = preview ? '/admin/preview-theme.css' : `${root}/theme.css`;
  const v = esc(versionTag || ASSET_V);
  const bodyClass = ['font', 'width', 'headerLayout', 'gridGap', 'motion', 'cardStyle', 'cardRatio', 'transitions']
    .map((k) => `${k.replace(/[A-Z]/, (c) => '-' + c.toLowerCase())}-${t[k]}`).join(' ');
  return `<!doctype html>
<html lang="en" data-theme="${esc(t.mode)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${isStatic ? `<meta http-equiv="Content-Security-Policy" content="${esc(staticCsp(content))}">\n<meta name="referrer" content="same-origin">` : ''}
<title>${esc(fullTitle)}</title>
${description ? `<meta name="description" content="${esc(description)}">` : ''}
${isStatic && s.customDomain ? `<link rel="canonical" href="https://${esc(s.customDomain)}${esc(path === '/' ? '/' : path + '/')}">` : ''}
${preview ? '<meta name="robots" content="noindex, nofollow">' : ''}
<link rel="icon" href="data:,">
<meta name="color-scheme" content="${t.mode === 'auto' ? 'light dark' : esc(t.mode)}">
<link rel="stylesheet" href="${root}/assets/site.css?v=${v}">
<link rel="stylesheet" href="${themeHref}?v=${v}">
<script src="${root}/assets/site.js?v=${v}" defer></script>
</head>
<body class="${esc(bodyClass)}">
<a class="skip-link" href="#main">Skip to content</a>
${preview ? '<div class="preview-bar" role="note">Draft preview. Visitors can\'t see these changes until you publish. <a href="/admin">Back to editor</a></div>' : ''}
<div class="shell">
<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="${esc(base || '/')}">${esc(name)}</a>
    ${nav ? `<nav class="site-nav" aria-label="Main">
      <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="nav-list">Menu</button>
      <ul id="nav-list">${nav}</ul>
    </nav>` : ''}
    ${t.headerLayout === 'sidebar' && social ? `<ul class="social side-social">${social}</ul>` : ''}
  </div>
</header>
<main id="main" class="wrap" tabindex="-1">
${body}
</main>
<footer class="site-footer">
  <div class="wrap footer-inner">
    ${social ? `<ul class="social">${social}</ul>` : ''}
    <p class="footer-text">${s.footerText ? esc(s.footerText) : `© ${new Date().getFullYear()} ${esc(name)}`}</p>
  </div>
</footer>
</div>
</body>
</html>`;
}

// Pages made in the visual editor: no fixed header or footer, everything on the page is an item on the grid.
function canvasLayout(page, ctx, { title, description }) {
  const { content, preview, static: isStatic } = ctx;
  const root = ctx.root || '';
  const s = content.settings;
  const name = siteName(content);
  const v = esc(ctx.versionTag || ASSET_V);
  const path = ctx.path || '/';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${isStatic ? `<meta http-equiv="Content-Security-Policy" content="${esc(staticCsp(content))}">\n<meta name="referrer" content="same-origin">` : ''}
<title>${esc(title && title !== name ? `${title} · ${name}` : name)}</title>
${description ? `<meta name="description" content="${esc(description)}">` : ''}
${isStatic && s.customDomain ? `<link rel="canonical" href="https://${esc(s.customDomain)}${esc(path === '/' ? '/' : path + '/')}">` : ''}
${preview ? '<meta name="robots" content="noindex, nofollow">' : ''}
<link rel="icon" href="data:,">
<link rel="stylesheet" href="${root}/assets/canvas.css?v=${v}">
<link rel="stylesheet" href="${preview ? '/admin/preview-theme.css' : `${root}/theme.css`}?v=${v}">
<script src="${root}/assets/canvas-site.js?v=${v}" defer></script>
</head>
<body class="motion-${esc(s.theme.motion)}">
<a class="skip-link" href="#main">Skip to content</a>
${renderCanvas(page, ctx)}
</body>
</html>`;
}

function renderPage(page, ctx) {
  if (page.canvas) return canvasLayout(page, ctx, { title: page.id === 'home' ? '' : page.title, description: page.seoDescription || ctx.content.settings.description });
  const s = ctx.content.settings;
  let intro = '';
  const hasMasthead = page.blocks.some((b) => b.type === 'masthead');
  if (page.id === 'home' && !hasMasthead && (s.siteTitle || s.tagline)) {
    intro = `<section class="block intro" data-anim="${esc(s.theme.entrance)}">${s.siteTitle ? `<h1 class="b-heading">${esc(s.siteTitle)}</h1>` : ''}${s.tagline ? `<p class="tagline">${esc(s.tagline)}</p>` : ''}</section>`;
  }
  const blocks = renderBlocks(page.blocks, ctx);
  const body = intro + blocks || '<p class="b-empty">This page is empty.</p>';
  return layout({ ...ctx, title: page.id === 'home' ? '' : page.title, description: page.seoDescription || s.description, body });
}

function renderProject(p, ctx) {
  if (p.canvas) return canvasLayout(p, ctx, { title: p.title, description: p.summary || ctx.content.settings.description });
  const meta = [p.year, p.category, p.tags.join(', ')].filter(Boolean).join(' · ');
  const work = ctx.content.pages.find((x) => x.id === 'work');
  // "More projects": the next ones in the same category first, then the rest (like a collection).
  const list = ctx.content.projects.filter((x) => !x.hidden);
  const idx = list.findIndex((x) => x.id === p.id);
  const ordered = list.slice(idx + 1).concat(list.slice(0, Math.max(idx, 0)));
  const more = ordered.filter((x) => p.category && x.category === p.category).concat(ordered.filter((x) => !p.category || x.category !== p.category)).slice(0, 3);
  const { projectHref } = require('./blocks');
  const e = esc(ctx.content.settings.theme.entrance);
  const body = `<article class="project">
<header class="project-head block" data-anim="${e}">
  <p class="crumb"><a href="${esc(work ? pageHref(work, ctx) : ctx.base + '/work')}">${esc(work ? work.title : 'Work')}</a></p>
  <h1 class="b-heading">${esc(p.title)}</h1>
  ${meta ? `<p class="project-meta">${esc(meta)}</p>` : ''}
  ${p.summary ? `<p class="project-summary">${esc(p.summary)}</p>` : ''}
</header>
${p.cover ? `<figure class="block b-image w-full" data-anim="${e}"><img src="${esc(mediaUrl(p.cover, ctx))}" alt="" decoding="async"></figure>` : ''}
${renderBlocks(p.blocks, ctx)}
${more.length ? `<nav class="more block" aria-label="More projects" data-anim="${e}"><h2 class="more-title">More projects</h2><ul class="b-grid cols-3">${more.map((x, i) => `<li class="card" data-i="${i}"><a href="${esc(projectHref(x, ctx))}"><span class="card-media">${x.cover ? `<img src="${esc(mediaUrl(x.cover, ctx))}" alt="" loading="lazy">` : '<span class="card-empty" aria-hidden="true"></span>'}</span><span class="card-text"><span class="card-title">${esc(x.title)}</span></span></a></li>`).join('')}</ul></nav>` : ''}
</article>`;
  return layout({ ...ctx, title: p.title, description: p.summary || ctx.content.settings.description, body });
}

function renderNotFound(ctx) {
  return layout({ ...ctx, title: 'Page not found', body: `<section class="block"><h1 class="b-heading">Page not found</h1><p>The page you were looking for doesn't exist.</p><p class="b-button"><a class="btn btn-secondary" href="${esc(ctx.base || '/')}">Go to the home page</a></p></section>` });
}

function themeCss(content, root = '') {
  const t = content.settings.theme;
  // accent is validated as #rrggbb, so it is safe to place in CSS.
  let css = `:root{--accent:${t.accent};}\n`;
  // Cross-page transitions (View Transitions API; browsers without it simply navigate normally).
  if (t.motion !== 'none' && t.transitions !== 'none') {
    css += '@view-transition{navigation:auto;}\n::view-transition-old(root),::view-transition-new(root){animation-duration:.45s;animation-timing-function:cubic-bezier(.16,1,.3,1);}\n';
    if (t.transitions === 'slide') css += '::view-transition-old(root){animation-name:pf-vt-out;}::view-transition-new(root){animation-name:pf-vt-in;}\n@keyframes pf-vt-out{to{opacity:0;transform:translateY(-16px);}}@keyframes pf-vt-in{from{opacity:0;transform:translateY(16px);}}\n';
  }
  return css + Canvas.css(content, { root }) + '\n';
}

// ---------- admin shells ----------
function adminDoc(title, body, { script, head = '' } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>${esc(title)}</title><link rel="icon" href="data:,">${head}<link rel="stylesheet" href="/assets/admin.css?v=${ASSET_V}">
${script ? `<script src="/assets/${script}?v=${ASSET_V}" defer></script>` : ''}</head><body class="admin">${body}</body></html>`;
}

function loginPage({ token, error, setup }) {
  const fields = setup
    ? `<label>Setup code (shown in the server console)<input name="code" required autocomplete="off" spellcheck="false"></label>
<label>New password (8+ characters)<input type="password" name="password" required minlength="8" autocomplete="new-password"></label>
<label>Repeat password<input type="password" name="confirm" required minlength="8" autocomplete="new-password"></label>`
    : '<label>Password<input type="password" name="password" required autocomplete="current-password" autofocus></label>';
  return adminDoc(setup ? 'Set up your portfolio' : 'Sign in', `<main class="auth-card">
<h1>${setup ? 'Set up your portfolio' : 'Sign in'}</h1>
${setup ? '<p>Create the password that protects your editor.</p>' : ''}
${error ? `<p class="alert" role="alert">${esc(error)}</p>` : ''}
<form method="post" action="${setup ? '/admin/setup' : '/admin/login'}">
<input type="hidden" name="_csrf" value="${esc(token)}">
${fields}
<button class="btn primary" type="submit">${setup ? 'Create password' : 'Sign in'}</button>
</form>
<p class="muted"><a href="/">← Back to site</a></p>
</main>`);
}

function openingPage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<meta http-equiv="refresh" content="0;url=/admin"><title>Portfolio editor</title></head><body><p><a href="/admin">Open the editor</a></p></body></html>`;
}

function visualEditorPage(csrf) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content"><meta name="robots" content="noindex, nofollow"><meta name="csrf-token" content="${esc(csrf)}">
<title>Editor</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/assets/canvas.css?v=${ASSET_V}"><link rel="stylesheet" href="/assets/editor.css?v=${ASSET_V}">
<script src="/assets/canvas.js?v=${ASSET_V}" defer></script><script src="/assets/editor.js?v=${ASSET_V}" defer></script></head>
<body class="ed"><div id="app"><p class="loading">Loading editor…</p></div></body></html>`;
}

function editorPage(csrf) {
  return adminDoc('Editor', '<div id="app" class="app"><p class="loading">Loading editor…</p></div>', { script: 'admin.js', head: `<meta name="csrf-token" content="${esc(csrf)}">` });
}

module.exports = { renderPage, renderProject, renderNotFound, themeCss, loginPage, openingPage, editorPage, visualEditorPage, siteName, pageHref, layout };
