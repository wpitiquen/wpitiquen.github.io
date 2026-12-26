'use strict';
const crypto = require('node:crypto');

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
function esc(v) {
  return String(v ?? '').replace(/[&<>"'`]/g, (c) => ESC[c]);
}

function id(prefix = '') {
  return prefix + crypto.randomBytes(6).toString('hex');
}

function slugify(s) {
  return String(s || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Only allow links that cannot run script: http(s), mailto, site-relative paths and in-page anchors.
function safeUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (/^https?:\/\/[^\s<>"']+$/i.test(s)) return s;
  if (/^mailto:[^\s<>"']+$/i.test(s)) return s;
  if (/^\/(?!\/)[^\s<>"']*$/.test(s)) return s;
  if (/^#[A-Za-z0-9_-]*$/.test(s)) return s;
  return '';
}

function isExternal(u) {
  return /^https?:\/\//i.test(u);
}

// Tiny, safe inline formatter: text is escaped FIRST, then a few patterns are turned into tags.
// Supports blank-line paragraphs, single-line breaks, **bold**, *italic*, [label](url).
// Site-relative links ("/about") get the current base prefixed: preview (/admin/preview) or a
// GitHub Pages sub-path (/repo-name). Everything else is returned unchanged.
function siteHref(url, ctx) {
  const u = safeUrl(url);
  if (!u) return '';
  if (u.startsWith('/') && ctx && ctx.base) return ctx.base + (u === '/' ? '/' : u);
  return u;
}

function richText(src, ctx) {
  const paras = String(src || '').replace(/\r\n?/g, '\n').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  return paras.map((p) => {
    let h = esc(p);
    h = h.replace(/\[([^\]\n]{1,200})\]\(([^)\s]{1,500})\)/g, (m, label, rawUrl) => {
      const url = siteHref(rawUrl.replace(/&amp;/g, '&'), ctx);
      if (!url) return label;
      const ext = isExternal(url) ? ' target="_blank" rel="noopener noreferrer"' : '';
      return `<a href="${esc(url)}"${ext}>${label}</a>`;
    });
    h = h.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    h = h.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    h = h.replace(/\n/g, '<br>');
    return `<p>${h}</p>`;
  }).join('\n');
}

function timingSafeEqualStr(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

// Uploaded files get random names; the extension is decided from the file's bytes at upload time.
const IMAGE_RE = /^[a-f0-9]{24}\.(?:jpg|png|webp|gif)$/;
const VIDEO_RE = /^[a-f0-9]{24}\.(?:mp4|webm)$/;
const FONT_RE = /^[a-f0-9]{24}\.(?:woff2|woff|ttf|otf)$/;
const MEDIA_RE = /^[a-f0-9]{24}\.(?:jpg|png|webp|gif|mp4|webm|woff2|woff|ttf|otf)$/;

module.exports = { IMAGE_RE, VIDEO_RE, FONT_RE, MEDIA_RE, esc, id, slugify, SLUG_RE, safeUrl, siteHref, isExternal, richText, timingSafeEqualStr };
