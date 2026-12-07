'use strict';
/*
 * BLOCK REGISTRY
 * Every piece of content on a page is a "block". Each block type declares:
 *   label   - name shown in the editor
 *   fields  - editable fields; the editor builds its form from these, the server validates against them
 *   render  - returns safe HTML (always escape user text with esc()/richText())
 * Every block also gets an "Entrance" animation setting automatically (COMMON_FIELDS).
 * To add a new component, add an entry here; client behaviour goes in public/site.js, keyed on data-block.
 *
 * Field types: string, text (multi-line, supports **bold** *italic* [link](url)), url, enum, bool, number,
 *              media (one uploaded image), mediaList (several images, each with alt text)
 */
const { esc, richText, siteHref, isExternal } = require('./util');

const COMMON_FIELDS = {
  anim: {
    type: 'enum', label: 'Entrance animation', default: 'inherit',
    options: ['inherit', 'none', 'fade', 'rise', 'zoom', 'slide', 'blur'],
    labels: ['Site default', 'None', 'Fade', 'Rise', 'Zoom', 'Slide in', 'Blur in'],
  },
};

function mediaUrl(name, ctx) {
  return name ? `${(ctx && ctx.root) || ''}/media/${encodeURIComponent(name)}` : '';
}

function linkAttrs(url) {
  return isExternal(url) ? ' target="_blank" rel="noopener noreferrer"' : '';
}

function projectHref(p, ctx) {
  return `${ctx.base}/work/${encodeURIComponent(p.slug)}${ctx.static ? '/' : ''}`;
}

function projectCard(p, ctx, i) {
  const cover = p.cover
    ? `<img src="${esc(mediaUrl(p.cover, ctx))}" alt="" loading="lazy" decoding="async">`
    : '<span class="card-empty" aria-hidden="true"></span>';
  const meta = [p.year, p.category || (p.tags || []).join(', ')].filter(Boolean).join(' · ');
  return `<li class="card" data-i="${i}" data-category="${esc(p.category || '')}"><a href="${esc(projectHref(p, ctx))}"><span class="card-media">${cover}</span>
<span class="card-text"><span class="card-title">${esc(p.title || 'Untitled project')}</span>${meta ? `<span class="card-meta">${esc(meta)}</span>` : ''}</span></a></li>`;
}

function splitWords(text) {
  // Each word is wrapped so CSS can stagger them in; screen readers get the plain text via aria-label.
  return String(text).split(/(\s+)/).map((w, i) => (/^\s+$/.test(w) ? w : `<span class="w" aria-hidden="true"><span data-i="${i}">${esc(w)}</span></span>`)).join('');
}

const BLOCKS = {
  masthead: {
    label: 'Masthead',
    fields: {
      eyebrow: { type: 'string', label: 'Small text above the title', max: 80 },
      title: { type: 'string', label: 'Title', max: 160 },
      text: { type: 'text', label: 'Intro text', max: 2000 },
      image: { type: 'media', label: 'Background image (optional)' },
      overlay: { type: 'enum', label: 'Image tint', options: ['dark', 'light', 'none'], labels: ['Dark', 'Light', 'None'], default: 'dark' },
      height: { type: 'enum', label: 'Height', options: ['auto', 'tall', 'screen'], labels: ['Fit content', 'Tall', 'Full screen'], default: 'auto' },
      align: { type: 'enum', label: 'Alignment', options: ['left', 'center'], labels: ['Left', 'Centered'], default: 'left' },
      effect: { type: 'enum', label: 'Title motion', options: ['words', 'none', 'parallax'], labels: ['Words rise in', 'None', 'Parallax background'], default: 'words' },
      buttonLabel: { type: 'string', label: 'Button label', max: 60 },
      buttonUrl: { type: 'url', label: 'Button link' },
    },
    render(b, ctx) {
      if (!b.title && !b.text && !b.image && !b.eyebrow) return '';
      const url = siteHref(b.buttonUrl, ctx);
      const title = b.title
        ? (b.effect === 'words' ? `<h1 class="mh-title split" aria-label="${esc(b.title)}">${splitWords(b.title)}</h1>` : `<h1 class="mh-title">${esc(b.title)}</h1>`)
        : '';
      return `<div class="b-masthead h-${esc(b.height)} a-${esc(b.align)}${b.image ? ` has-image tint-${esc(b.overlay)}` : ''}${b.effect === 'parallax' ? ' parallax' : ''}">
${b.image ? `<div class="mh-bg" aria-hidden="true"><img src="${esc(mediaUrl(b.image, ctx))}" alt="" decoding="async"></div>` : ''}
<div class="mh-inner">${b.eyebrow ? `<p class="mh-eyebrow">${esc(b.eyebrow)}</p>` : ''}${title}${b.text ? `<div class="mh-text">${richText(b.text, ctx)}</div>` : ''}${
  b.buttonLabel && url ? `<p class="mh-cta"><a class="btn btn-primary" href="${esc(url)}"${linkAttrs(url)}>${esc(b.buttonLabel)}</a></p>` : ''}</div>
</div>`;
    },
  },
  heading: {
    label: 'Heading',
    fields: {
      text: { type: 'string', label: 'Text', max: 200 },
      level: { type: 'enum', label: 'Size', options: ['1', '2', '3'], labels: ['Large', 'Medium', 'Small'], default: '2' },
    },
    render(b) {
      if (!b.text) return '';
      const l = Number(b.level) || 2;
      return `<h${l} class="b-heading">${esc(b.text)}</h${l}>`;
    },
  },
  text: {
    label: 'Text',
    fields: {
      text: { type: 'text', label: 'Text', max: 20000, help: 'Blank line = new paragraph. **bold**, *italic*, [link text](https://…)' },
      size: { type: 'enum', label: 'Size', options: ['body', 'lead'], labels: ['Normal', 'Large intro'], default: 'body' },
    },
    render(b, ctx) {
      if (!b.text) return '';
      return `<div class="b-text s-${esc(b.size)}">${richText(b.text, ctx)}</div>`;
    },
  },
  image: {
    label: 'Image',
    fields: {
      src: { type: 'media', label: 'Image' },
      alt: { type: 'string', label: 'Alt text (describe the image)', max: 300 },
      caption: { type: 'string', label: 'Caption', max: 300 },
      width: { type: 'enum', label: 'Width', options: ['contained', 'full'], labels: ['Contained', 'Full width'], default: 'contained' },
      lightbox: { type: 'bool', label: 'Open larger on click', default: true },
    },
    render(b, ctx) {
      if (!b.src) return '';
      const src = esc(mediaUrl(b.src, ctx));
      const img = `<img src="${src}" alt="${esc(b.alt)}" loading="lazy" decoding="async">`;
      return `<figure class="b-image w-${esc(b.width)}">${b.lightbox ? `<a class="lb" href="${src}" data-alt="${esc(b.alt)}">${img}</a>` : img}${
        b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ''}</figure>`;
    },
  },
  gallery: {
    label: 'Photo grid',
    fields: {
      images: { type: 'mediaList', label: 'Images', max: 60 },
      layout: { type: 'enum', label: 'Layout', options: ['grid', 'masonry', 'strip'], labels: ['Even grid', 'Masonry', 'Scrolling strip'], default: 'grid' },
      columns: { type: 'enum', label: 'Columns', options: ['2', '3', '4'], default: '3' },
      lightbox: { type: 'bool', label: 'Open larger on click', default: true },
    },
    render(b, ctx) {
      if (!b.images.length) return '';
      const items = b.images.map((im, i) => {
        const src = esc(mediaUrl(im.src, ctx));
        const img = `<img src="${src}" alt="${esc(im.alt)}" loading="lazy" decoding="async">`;
        return `<li data-i="${i}">${b.lightbox ? `<a class="lb" href="${src}" data-alt="${esc(im.alt)}" data-group="g">${img}</a>` : img}</li>`;
      }).join('');
      return `<ul class="b-gallery l-${esc(b.layout)} cols-${esc(b.columns)}">${items}</ul>`;
    },
  },
  marquee: {
    label: 'Moving text',
    fields: {
      text: { type: 'string', label: 'Text', max: 200 },
      speed: { type: 'enum', label: 'Speed', options: ['slow', 'medium', 'fast'], labels: ['Slow', 'Medium', 'Fast'], default: 'medium' },
      direction: { type: 'enum', label: 'Direction', options: ['left', 'right'], labels: ['Right to left', 'Left to right'], default: 'left' },
      size: { type: 'enum', label: 'Size', options: ['m', 'l', 'xl'], labels: ['Medium', 'Large', 'Huge'], default: 'l' },
    },
    render(b) {
      if (!b.text) return '';
      const run = `<span>${esc(b.text)}</span><span aria-hidden="true">${esc(b.text)}</span>`;
      return `<div class="b-marquee sp-${esc(b.speed)} dir-${esc(b.direction)} sz-${esc(b.size)}"><p class="sr-only">${esc(b.text)}</p><div class="mq-track" aria-hidden="true">${run}${run}</div></div>`;
    },
  },
  button: {
    label: 'Button link',
    fields: {
      label: { type: 'string', label: 'Label', max: 80 },
      url: { type: 'url', label: 'Link (https://…, /page, or mailto:)' },
      style: { type: 'enum', label: 'Style', options: ['primary', 'secondary'], labels: ['Filled', 'Outline'], default: 'primary' },
    },
    render(b, ctx) {
      const url = siteHref(b.url, ctx);
      if (!b.label || !url) return '';
      return `<p class="b-button"><a class="btn btn-${esc(b.style)}" href="${esc(url)}"${linkAttrs(url)}>${esc(b.label)}</a></p>`;
    },
  },
  projectGrid: {
    label: 'Project grid',
    fields: {
      featuredOnly: { type: 'bool', label: 'Only show featured projects', default: false },
      category: { type: 'string', label: 'Only this category (empty = all)', max: 60 },
      showFilter: { type: 'bool', label: 'Show category filter buttons', default: false },
      columns: { type: 'enum', label: 'Columns', options: ['1', '2', '3', '4'], default: '3' },
      limit: { type: 'number', label: 'Max projects (0 = all)', min: 0, max: 100, default: 0 },
      emptyText: { type: 'string', label: 'Text when there are no projects', max: 200, default: 'No projects yet.' },
    },
    render(b, ctx) {
      let list = ctx.content.projects.filter((p) => !p.hidden);
      if (b.featuredOnly) list = list.filter((p) => p.featured);
      if (b.category) list = list.filter((p) => (p.category || '').toLowerCase() === b.category.toLowerCase());
      if (b.limit > 0) list = list.slice(0, b.limit);
      if (!list.length) return b.emptyText ? `<p class="b-empty">${esc(b.emptyText)}</p>` : '';
      const cats = [...new Set(list.map((p) => p.category).filter(Boolean))];
      const filter = b.showFilter && cats.length > 1
        ? `<div class="grid-filter" role="group" aria-label="Filter projects"><button type="button" aria-pressed="true" data-filter="">All</button>${cats.map((c) => `<button type="button" aria-pressed="false" data-filter="${esc(c)}">${esc(c)}</button>`).join('')}</div>`
        : '';
      return `${filter}<ul class="b-grid cols-${esc(b.columns)}">${list.map((p, i) => projectCard(p, ctx, i)).join('')}</ul>`;
    },
  },
  contactForm: {
    label: 'Contact form',
    fields: {
      submitLabel: { type: 'string', label: 'Button label', max: 40, default: 'Send message' },
      successText: { type: 'string', label: 'Message after sending', max: 300, default: 'Thanks, your message was sent.' },
    },
    render(b, ctx) {
      // On a static host (GitHub Pages) there is no server: the form posts to the optional form service
      // set in Site settings, or is left out entirely.
      const endpoint = ctx.content.settings.formEndpoint;
      if (ctx.static && !endpoint) return '';
      const q = ctx.query || {};
      let status = '';
      if (q.sent === '1') status = `<p class="form-status ok" role="status">${esc(b.successText || 'Thanks, your message was sent.')}</p>`;
      else if (q.error) status = '<p class="form-status err" role="alert">Your message could not be sent. Please check the fields and try again in a minute.</p>';
      const disabled = ctx.preview ? ' disabled' : '';
      const action = ctx.static ? endpoint : '/contact';
      return `<form class="b-contact" id="contact" method="post" action="${esc(action)}">
${status}
${ctx.static ? '' : `<input type="hidden" name="_t" value="${esc(ctx.formToken || '')}">
<input type="hidden" name="_return" value="${esc(ctx.path || '/')}">`}
<div class="hp" aria-hidden="true"><label>Leave this empty<input type="text" name="${ctx.static ? '_gotcha' : 'website'}" tabindex="-1" autocomplete="off"></label></div>
<label>Name<input type="text" name="name" required maxlength="100" autocomplete="name"></label>
<label>Email<input type="email" name="email" required maxlength="200" autocomplete="email"></label>
<label>Message<textarea name="message" required minlength="10" maxlength="5000" rows="6"></textarea></label>
<button class="btn btn-primary" type="submit"${disabled}>${esc(b.submitLabel || 'Send message')}</button>
${ctx.preview ? '<p class="form-note">The form is disabled in preview.</p>' : ''}
</form>`;
    },
  },
  spacer: {
    label: 'Spacer',
    fields: { size: { type: 'enum', label: 'Size', options: ['s', 'm', 'l'], labels: ['Small', 'Medium', 'Large'], default: 'm' } },
    render(b) { return `<div class="b-spacer s-${esc(b.size)}" aria-hidden="true"></div>`; },
  },
  divider: {
    label: 'Divider',
    fields: {},
    render() { return '<hr class="b-divider">'; },
  },
};

function renderBlocks(blocks, ctx) {
  return (blocks || []).map((b) => {
    const def = BLOCKS[b.type];
    if (!def) return '';
    const html = def.render(b, ctx);
    if (!html) return '';
    const anim = b.anim && b.anim !== 'inherit' ? b.anim : (b.type === 'spacer' ? 'none' : ctx.content.settings.theme.entrance || 'rise');
    return `<section class="block" data-block="${esc(b.type)}" data-anim="${esc(anim)}">${html}</section>`;
  }).join('\n');
}

// Schema sent to the editor (no render functions).
function publicSchema() {
  const out = {};
  for (const [k, v] of Object.entries(BLOCKS)) out[k] = { label: v.label, fields: { ...v.fields, ...COMMON_FIELDS } };
  return out;
}

module.exports = { BLOCKS, COMMON_FIELDS, renderBlocks, publicSchema, mediaUrl, projectHref };
