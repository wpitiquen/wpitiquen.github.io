// CANVAS CORE. Shared by the server (page rendering), the static build and the visual editor, so what
// you see while editing is produced by exactly the same code as the live page.
//
// A page is a list of items on a column grid. Sizes are stored in "design pixels": pixels on a
// 1440-wide desktop frame or a 390-wide phone frame. In CSS they become multiples of --u, one design
// pixel at the current page width, so the whole composition scales with the screen.
// On the finished site small type stops shrinking while it is still readable (--floor). It then wraps to
// more lines, and rowTracks() lets the grid rows under it grow, so boxes keep hugging their text and
// everything below moves down with its place on the grid intact.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Canvas = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DESK = 1440;
  const PHONE = 390;
  const BREAK = 640; // below this page width the phone layout is used
  const PHONE_COLS = 6;

  // id, label, group, min weight, max weight, has italic
  const FONTS = [
    ['inter', 'Inter', 'Sans', 100, 900, 1], ['inter-tight', 'Inter Tight', 'Sans', 100, 900, 1],
    ['geist', 'Geist', 'Sans', 100, 900, 1], ['instrument-sans', 'Instrument Sans', 'Sans', 400, 700, 1],
    ['host-grotesk', 'Host Grotesk', 'Sans', 300, 800, 1], ['hanken-grotesk', 'Hanken Grotesk', 'Sans', 100, 900, 1],
    ['schibsted-grotesk', 'Schibsted Grotesk', 'Sans', 400, 900, 1], ['familjen-grotesk', 'Familjen Grotesk', 'Sans', 400, 700, 1],
    ['space-grotesk', 'Space Grotesk', 'Sans', 300, 700, 0], ['archivo', 'Archivo', 'Sans', 100, 900, 1],
    ['dm-sans', 'DM Sans', 'Sans', 100, 1000, 1], ['manrope', 'Manrope', 'Sans', 200, 800, 0],
    ['instrument-serif', 'Instrument Serif', 'Serif', 400, 400, 1], ['newsreader', 'Newsreader', 'Serif', 200, 800, 1],
    ['eb-garamond', 'EB Garamond', 'Serif', 400, 800, 1], ['cormorant', 'Cormorant', 'Serif', 300, 700, 1],
    ['playfair-display', 'Playfair Display', 'Serif', 400, 900, 1], ['fraunces', 'Fraunces', 'Serif', 100, 900, 1],
    ['bodoni-moda', 'Bodoni Moda', 'Serif', 400, 900, 1], ['libre-caslon-display', 'Libre Caslon Display', 'Serif', 400, 400, 0],
    ['bricolage-grotesque', 'Bricolage Grotesque', 'Display', 200, 800, 0], ['syne', 'Syne', 'Display', 400, 800, 0],
    ['unbounded', 'Unbounded', 'Display', 200, 900, 0], ['big-shoulders', 'Big Shoulders', 'Display', 100, 900, 0],
    ['anton', 'Anton', 'Display', 400, 400, 0], ['bebas-neue', 'Bebas Neue', 'Display', 400, 400, 0],
    ['geist-mono', 'Geist Mono', 'Mono', 100, 900, 1], ['jetbrains-mono', 'JetBrains Mono', 'Mono', 100, 800, 1],
    ['dm-mono', 'DM Mono', 'Mono', 400, 400, 1], ['fragment-mono', 'Fragment Mono', 'Mono', 400, 400, 1],
    ['space-mono', 'Space Mono', 'Mono', 400, 700, 1],
  ].map(([id, label, group, min, max, italic]) => ({ id, label, group, min, max, italic: !!italic }));
  const SYSTEM_FONTS = [
    { id: 'helvetica', label: 'Helvetica / Arial', group: 'System', min: 400, max: 700, italic: true, stack: '"Helvetica Neue",Helvetica,Arial,sans-serif' },
    { id: 'times', label: 'Times', group: 'System', min: 400, max: 700, italic: true, stack: '"Times New Roman",Times,serif' },
  ];
  const FALLBACK = { Sans: 'Helvetica,Arial,sans-serif', Serif: 'Georgia,serif', Display: 'Helvetica,Arial,sans-serif', Mono: 'ui-monospace,Menlo,monospace' };

  // ---------- field specs: the server validates against these, the editor takes defaults from them ----------
  const T = {
    int: (min, max, def) => ({ t: 'num', min, max, def, dec: 0 }),
    num: (min, max, def) => ({ t: 'num', min, max, def, dec: 3 }),
    pick: (def, ...rest) => ({ t: 'enum', opts: [def, ...rest], def }),
    bool: (def) => ({ t: 'bool', def: !!def }),
    color: (def) => ({ t: 'color', def: def || '' }),
    str: (max, def) => ({ t: 'str', max, def: def || '' }),
    url: () => ({ t: 'url', def: '' }),
    media: (kind) => ({ t: 'media', kind, def: '' }),
    font: (def) => ({ t: 'font', def: def || '' }),
  };
  const BLENDS = ['normal', 'difference', 'exclusion', 'multiply', 'screen', 'overlay'];

  const TYPE = {
    font: T.font(), size: T.num(4, 800, 16), weight: T.int(100, 1000, 400), italic: T.bool(),
    lead: T.num(0.5, 4, 1.3), track: T.num(-300, 2000, 0), word: T.num(-500, 3000, 0),
    kern: T.bool(true), align: T.pick('left', 'center', 'right', 'justify'), valign: T.pick('top', 'middle', 'bottom'),
    caps: T.pick('none', 'uppercase', 'lowercase', 'capitalize'), deco: T.pick('none', 'underline', 'line-through'),
    color: T.color(), balance: T.bool(),
  };
  const RUN = { font: T.font(), size: T.num(4, 800), weight: T.int(100, 1000), italic: T.bool(), track: T.num(-1000, 2000), color: T.color(), deco: T.pick('none', 'underline', 'line-through'), shift: T.num(-400, 400), link: T.url() };

  const COMMON = {
    x: T.int(0, 23, 0), y: T.int(0, 4000, 0), w: T.int(1, 24, 4), h: T.int(1, 2000, 4),
    dx: T.num(-1440, 1440, 0), dy: T.num(-1440, 1440, 0),
    bleed: T.bool(), pin: T.bool(), lock: T.bool(), hide: T.bool(), hideM: T.bool(), name: T.str(60),
    bg: T.color(), pt: T.num(0, 400, 0), pr: T.num(0, 400, 0), pb: T.num(0, 400, 0), pl: T.num(0, 400, 0),
    radius: T.num(0, 1000, 0), bw: T.num(0, 60, 0), bc: T.color('#000000'),
    opacity: T.int(0, 100, 100), rot: T.num(-360, 360, 0), blend: T.pick(...BLENDS),
    anim: T.pick('none', 'fade', 'rise', 'mask', 'blur', 'scale'), delay: T.int(0, 5000, 0), speed: T.int(-100, 100, 0),
    hover: T.pick('none', 'fade', 'underline', 'zoom', 'color', 'shift'),
    link: T.url(), hc: T.color(), ph: T.bool(), // hc: color while hovering; ph: still starter text
  };
  const KINDS = {
    text: { label: 'Text', fields: { ...TYPE, tag: T.pick('p', 'h1', 'h2', 'h3', 'div'), sizeM: T.num(0, 400, 0), peek: T.media('image') } },
    image: { label: 'Image', fields: { src: T.media('image'), alt: T.str(300), fit: T.pick('cover', 'contain'), px: T.int(0, 100, 50), py: T.int(0, 100, 50), lightbox: T.bool() } },
    video: { label: 'Video', fields: { src: T.media('video'), alt: T.str(300), poster: T.media('image'), fit: T.pick('cover', 'contain'), px: T.int(0, 100, 50), py: T.int(0, 100, 50), auto: T.bool(true), loop: T.bool(true), controls: T.bool() } },
    embed: { label: 'Embed', fields: { url: T.str(600), alt: T.str(300) } },
    shape: { label: 'Shape', fields: { shape: T.pick('rect', 'ellipse', 'line'), fill: T.color('#111111'), thick: T.num(0.5, 200, 1) } },
    // rows are [{ c: [cell text], l: row link }]; starts lists the grid column (within the table) where each cell begins
    table: { label: 'Table', fields: { font: T.font(), size: T.num(4, 200, 14), weight: T.int(100, 1000, 400), lead: T.num(0.5, 4, 1.15), track: T.num(-300, 2000, 0), color: T.color(), starts: T.str(80, '1 3 5 7'), line: T.color('#8f8f8f'), lineW: T.num(0, 40, 1), top: T.bool(true), gapY: T.num(0, 200, 4), sizeM: T.num(0, 200, 0) } },
    form: { label: 'Contact form', fields: { font: T.font(), size: T.num(8, 80, 16), color: T.color(), submitLabel: T.str(40, 'Send message'), successText: T.str(300, 'Thanks, your message was sent.') } },
  };
  const PHONE_BOX = { x: T.int(0, PHONE_COLS - 1, 0), y: T.int(0, 4000, 0), w: T.int(1, PHONE_COLS, PHONE_COLS), h: T.int(1, 2000, 4) };
  const GRID = { cols: T.int(2, 24, 12), rowH: T.int(4, 200, 20), gap: T.int(0, 120, 20), margin: T.int(0, 400, 20) };
  const SITE_STYLE = { font: T.font('inter'), color: T.color('#111111'), bg: T.color('#ffffff'), pinBlend: T.pick(...BLENDS), select: T.color(), linkHover: T.color(), active: T.pick('none', 'underline', 'fade') };
  const PAGE_STYLE = { bg: T.color(), color: T.color(), bgImage: T.media('image'), bgFit: T.pick('cover', 'contain', 'tile'), bgFixed: T.bool(), bgX: T.int(0, 100, 50), bgY: T.int(0, 100, 50), tint: T.color(), tintA: T.int(0, 100, 0), extra: T.int(0, 400, 4), phone: T.pick('auto', 'custom') };

  const defaults = (spec) => { const o = {}; for (const k in spec) o[k] = spec[k].def; return o; };
  const itemSpec = (kind) => ({ ...COMMON, ...KINDS[kind].fields });
  const HEX = /^#[0-9a-f]{6}$/;

  // ---------- small helpers ----------
  const n = (v) => String(Math.round(v * 10000) / 10000);
  const u = (v) => (v ? `calc(${n(v)}*var(--u))` : '0');
  const plain = (item) => (item.runs || []).map((r) => r.t).join('');
  const sorted = (items) => items.map((it, i) => [it, i]).sort((a, b) => (a[0].y - b[0].y) || (a[0].x - b[0].x) || (a[1] - b[1])).map((p) => p[0]);
  // Large type shrinks more than small type on phones, unless a phone size is set by hand.
  const phoneSize = (s) => (s <= 18 ? Math.max(s, Math.min(14, s * 1.15)) : 18 + (s - 18) * 0.3);

  function fontInfo(id, shared) {
    const f = FONTS.find((x) => x.id === id) || SYSTEM_FONTS.find((x) => x.id === id);
    if (f) return f;
    const c = ((shared && shared.fonts) || []).find((x) => x.id === id);
    return c ? { ...c, label: c.name, group: 'Yours', min: 100, max: 900, italic: true, custom: true } : null;
  }
  function fontStack(id, shared) {
    const f = fontInfo(id, shared) || FONTS[0];
    if (f.stack) return f.stack;
    return `"pf-${f.id}",${FALLBACK[f.group] || FALLBACK.Sans}`;
  }

  // Only these players may be framed; their hosts are also the only ones the security policy allows.
  const FRAME_HOSTS = ['https://www.youtube-nocookie.com', 'https://player.vimeo.com', 'https://embed.figma.com'];
  function parseEmbed(raw) {
    let url;
    try { url = new URL(String(raw || '').trim()); } catch (e) { return null; }
    if (url.protocol !== 'https:') return null;
    const host = url.hostname.replace(/^(www|m)\./, '');
    let m;
    if (host === 'youtu.be' || host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const id = host === 'youtu.be' ? url.pathname.slice(1).split('/')[0] : url.searchParams.get('v') || ((m = url.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)) && m[1]);
      return /^[A-Za-z0-9_-]{11}$/.test(id || '') ? { provider: 'YouTube', src: `${FRAME_HOSTS[0]}/embed/${id}?rel=0` } : null;
    }
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      m = url.pathname.match(/\/(\d{5,12})(?:\/([a-f0-9]{6,20}))?/);
      if (!m) return null;
      const key = m[2] || url.searchParams.get('h');
      return { provider: 'Vimeo', src: `${FRAME_HOSTS[1]}/video/${m[1]}?dnt=1${/^[a-f0-9]{6,20}$/.test(key || '') ? '&h=' + key : ''}` };
    }
    if (host === 'figma.com' || host === 'embed.figma.com') {
      m = url.pathname.match(/^\/(proto|design|file|board|slides|deck)\/([A-Za-z0-9]{10,40})/);
      if (!m) return null;
      const q = new URLSearchParams({ 'embed-host': 'portfolio' });
      for (const k of ['node-id', 'starting-point-node-id', 'scaling', 'page-id']) { const v = url.searchParams.get(k); if (v && /^[A-Za-z0-9:_-]{1,40}$/.test(v)) q.set(k, v); }
      return { provider: 'Figma', src: `${FRAME_HOSTS[2]}/${m[1] === 'file' ? 'design' : m[1]}/${m[2]}?${q}` };
    }
    return null;
  }

  // ---------- markup: a tree of [tag, attributes, children]; strings are text ----------
  // ctx: { media(name), href(url), external(url), current(url), form(item), editing }
  function itemTree(item, ctx) {
    const cls = ['cv-item', `k-${item.kind}`];
    const attrs = { id: `i-${item.id}`, class: '' };
    if (item.hover !== 'none') cls.push(`hv-${item.hover}`);
    if (!ctx.editing) {
      if (item.anim !== 'none') { attrs['data-anim'] = item.anim; if (item.delay) attrs['data-delay'] = String(item.delay); }
      if (item.speed) attrs['data-speed'] = String(item.speed);
    }
    let inner = null;
    if (item.kind === 'text') {
      if (!plain(item).trim() && !ctx.editing) return null;
      const kids = (item.runs || []).map((r, i) => {
        const s = r.s || {};
        const c = Object.keys(s).length ? `r${i}` : undefined;
        if (s.link && !item.link && !ctx.editing) return ['a', { class: c, ...linkAttrs(s.link, ctx) }, [r.t]];
        return c || ctx.editing ? ['span', { class: c, 'data-s': ctx.editing ? JSON.stringify(s) : undefined }, [r.t]] : r.t;
      });
      inner = [item.tag, { class: 'tx' }, kids];
      if (item.peek && !ctx.editing) attrs['data-peek'] = ctx.media(item.peek);
    } else if (item.kind === 'image') {
      if (!item.src) { if (!ctx.editing) return null; inner = ['div', { class: 'cv-empty' }, ['Add an image']]; } else {
        inner = ['img', { src: ctx.media(item.src), alt: item.alt, loading: ctx.editing || item.y < 30 ? undefined : 'lazy', decoding: 'async', draggable: 'false' }, []];
        if (item.lightbox && !item.link && !ctx.editing) inner = ['a', { class: 'lb', href: ctx.media(item.src), 'data-alt': item.alt }, [inner]];
      }
    } else if (item.kind === 'video') {
      if (!item.src) { if (!ctx.editing) return null; inner = ['div', { class: 'cv-empty' }, ['Add a video']]; } else {
        inner = ['video', { src: ctx.media(item.src), poster: item.poster ? ctx.media(item.poster) : undefined, 'aria-label': item.alt || undefined, playsinline: true, preload: 'metadata', muted: item.auto || undefined, loop: item.loop || undefined, controls: (item.controls || !item.auto) && !ctx.editing ? true : undefined, 'data-auto': item.auto && !ctx.editing ? '1' : undefined }, []];
      }
    } else if (item.kind === 'embed') {
      const e = parseEmbed(item.url);
      if (!e) { if (!ctx.editing) return null; inner = ['div', { class: 'cv-empty' }, ['Paste a YouTube, Vimeo or Figma link']]; } else {
        // YouTube refuses to play without a referrer, so these frames send the site's origin (never the full page address).
        inner = ['iframe', { src: e.src, title: item.alt || `${e.provider} embed`, loading: 'lazy', allow: 'autoplay; fullscreen; encrypted-media; picture-in-picture', referrerpolicy: 'strict-origin-when-cross-origin', tabindex: ctx.editing ? '-1' : undefined }, []];
      }
    } else if (item.kind === 'table') {
      if (!(item.rows || []).length) return ctx.editing ? ['div', { ...attrs, class: cls.join(' ') }, [['div', { class: 'in' }, [['div', { class: 'cv-empty' }, ['Add a row']]]]]] : null;
      inner = ['div', { class: 'tb', role: 'table', 'aria-label': item.name || undefined }, item.rows.map((r, ri) => {
        const la = r.l && !ctx.editing ? linkAttrs(r.l, ctx) : null;
        // the first filled cell carries the link; CSS stretches it over the whole row
        const li = la && la.href ? r.c.findIndex((c) => c.trim()) : -1;
        return ['div', { class: `tr${li >= 0 ? ' go' : ''}`, role: 'row' }, r.c.map((c, ci) => ['div', { class: `td c${ci}`, role: 'cell', 'data-r': ctx.editing ? String(ri) : undefined, 'data-c': ctx.editing ? String(ci) : undefined }, [ci === li ? ['a', la, [c]] : c]])];
      })];
    } else if (item.kind === 'shape') {
      inner = ['div', { class: `sh sh-${item.shape}`, 'aria-hidden': 'true' }, []];
    } else if (item.kind === 'form') {
      inner = ctx.form(item);
      if (!inner) return null;
    }
    if (item.link && !ctx.editing && item.kind !== 'form' && item.kind !== 'embed' && item.kind !== 'table') {
      const la = linkAttrs(item.link, ctx);
      const label = item.kind === 'image' ? (item.alt ? undefined : 'Open') : item.kind === 'shape' ? (item.name || 'Open') : undefined;
      if (la.href) inner = ['a', { class: 'cv-link', ...la, 'aria-label': label }, [inner]];
    }
    attrs.class = cls.join(' ');
    return ['div', attrs, [['div', { class: 'in' }, [inner]]]];
  }
  function linkAttrs(url, ctx) {
    const href = ctx.href(url);
    if (!href) return {};
    return { href, target: ctx.external(url) ? '_blank' : undefined, rel: ctx.external(url) ? 'noopener noreferrer' : undefined, 'aria-current': ctx.current && ctx.current(url) ? 'page' : undefined };
  }

  function pageItems(content, page) {
    const all = content.shared.items.concat(page.canvas.items);
    return { flow: sorted(all.filter((i) => !i.pin)), pins: sorted(all.filter((i) => i.pin)), all };
  }
  function pageTree(content, page, ctx) {
    const { flow, pins } = pageItems(content, page);
    const c = page.canvas;
    const draw = (l) => l.filter((i) => ctx.editing || !i.hide).map((i) => itemTree(i, ctx)).filter(Boolean);
    const kids = [];
    if (c.bgImage) kids.push(['div', { class: 'cv-bg', 'aria-hidden': 'true' }, []]);
    const p = draw(pins);
    if (p.length) kids.push(['header', { class: 'cv-pins' }, [['div', { class: 'cv-grid' }, p]]]);
    kids.push(['div', { class: 'cv-grid cv-flow' }, draw(flow)]);
    return ['main', { id: 'main', class: `cv cv-${page.id} ph-${c.phone}${p.length ? ' has-pins' : ''}`, tabindex: '-1' }, kids];
  }

  // ---------- CSS ----------
  function typeCss(s, shared) {
    let o = '';
    if (s.font) o += `font-family:${fontStack(s.font, shared)};`;
    if (s.weight !== undefined) o += `font-weight:${s.weight};`;
    if (s.italic !== undefined) o += `font-style:${s.italic ? 'italic' : 'normal'};`;
    if (s.track !== undefined) o += `letter-spacing:${n(s.track / 1000)}em;`;
    if (s.color) o += `color:${s.color};`;
    if (s.deco !== undefined) o += `text-decoration-line:${s.deco};`;
    return o;
  }
  // Smallest size on screen: 13px for 14px type, a little more for larger type, so sizes stay distinct.
  const sizeCss = (s, unit = '--u') => `font-size:max(min(${n(s)}px,calc(${n(1 + (s - 14) / 130)}*var(--floor))),calc(${n(s)}*var(${unit})));`;
  // Phone type from this size up fills the width like a picture does; smaller type grows more slowly.
  const BIG = 48;
  const hugs = (item) => item.kind === 'text' || item.kind === 'table' || item.kind === 'form';
  const phoneType = (item) => (item.kind === 'form' ? item.size : item.sizeM || phoneSize(item.size));

  // Row heights for one page. Rows are fixed, except the last row of every text box, which grows when the
  // text needs more room than it was given.
  function rowTracks(items, rowH, phone) {
    const at = (i) => (phone ? i.m : i);
    const list = items.filter((i) => at(i) && !i.hide && !(phone && i.hideM));
    const rows = [];
    const rank = { u: 1, w: 2 }; // which unit wins when several items share a row
    list.forEach((i) => {
      const b = at(i); let unit = 'u';
      if (phone && (i.kind !== 'shape' || i.shape === 'ellipse')) {
        const lines = i.kind === 'text' ? (b.h * rowH) / (phoneType(i) * i.lead) : 9;
        if (!hugs(i) || phoneType(i) >= BIG) unit = 'w';
        else if (lines > 1.7 && !i.bg && (i.kind !== 'text' || i.valign === 'top')) unit = 'm'; // fewer lines on a wider phone: let the box shrink too
      }
      for (let y = b.y; y < b.y + b.h; y++) { const c = rows[y] || (rows[y] = {}); if (!c.unit || (rank[unit] || 0) > (rank[c.unit] || 0)) c.unit = unit; }
      if (hugs(i)) rows[b.y + b.h - 1].grow = true;
    });
    const out = []; let last = ''; let count = 0;
    const flush = () => { if (count) out.push(count > 1 ? `repeat(${count},${last})` : last); };
    for (let y = 0; y < rows.length; y++) {
      const c = rows[y] || { unit: 'u' };
      const size = `calc(${n(rowH)}*var(--${c.unit}))`;
      const t = c.grow ? `minmax(${size},auto)` : size;
      if (t === last) count++; else { flush(); last = t; count = 1; }
    }
    flush();
    return out.length ? `grid-template-rows:${out.join(' ')};` : '';
  }
  // Pictures keep their shape when text beside them grows. One that has text on top of it grows with the text.
  function keepShape(items, rowH, phone) {
    const at = (i) => (phone ? i.m : i);
    const list = items.filter((i) => at(i) && !i.hide && !(phone && i.hideM));
    return list.filter((i) => i.kind === 'image' || i.kind === 'video' || i.kind === 'embed' || (i.kind === 'shape' && i.shape === 'ellipse')).filter((i) => {
      const a = at(i);
      return !list.some((t) => { const b = at(t); return hugs(t) && b.y >= a.y && b.y < a.y + a.h && (i.bleed || t.bleed || (b.x < a.x + a.w && a.x < b.x + b.w)); });
    }).map((i) => `#i-${i.id}{align-self:start;height:calc(${n(at(i).h * rowH)}*var(${phone ? '--w' : '--u'}));}`);
  }

  function itemCss(item, z, shared, grid, mode) {
    const id = `#i-${item.id}`;
    let box = `z-index:${z + 1};`;
    if (item.dx || item.dy) box += `left:${u(item.dx)};top:${u(item.dy)};`;
    if (item.rot) box += `rotate:${n(item.rot)}deg;`;
    if (item.opacity < 100) box += `opacity:${item.opacity / 100};`;
    if (item.blend !== 'normal') box += `mix-blend-mode:${item.blend};`;
    let inn = '';
    if (item.bg) inn += `background:${item.bg};`;
    if (item.pt || item.pr || item.pb || item.pl) inn += `padding:${u(item.pt)} ${u(item.pr)} ${u(item.pb)} ${u(item.pl)};`;
    if (item.radius) inn += `border-radius:${u(item.radius)};`;
    if (item.bw) inn += `border:${u(item.bw)} solid ${item.bc};`;
    if (item.radius && item.kind !== 'text') inn += 'overflow:hidden;';
    let css = `${id}{${box}}`; let deskX = ''; let phoneX = '';
    if (item.hc) css += `@media (hover:hover){${id}:hover .in,${id}:hover .tx,${id} .tr.go:hover{color:${item.hc};}}`;
    if (item.kind === 'text') {
      inn += `justify-content:${{ top: 'flex-start', middle: 'center', bottom: 'flex-end' }[item.valign]};`;
      css += `${id} .tx{${typeCss(item, shared)}${sizeCss(item.size)}line-height:${n(item.lead)};text-align:${item.align};` +
        `word-spacing:${n(item.word / 1000)}em;font-kerning:${item.kern ? 'normal' : 'none'};text-transform:${item.caps};${item.balance ? 'text-wrap:balance;' : ''}}`;
      (item.runs || []).forEach((r, i) => {
        const s = r.s || {};
        if (!Object.keys(s).length) return;
        css += `${id} .r${i}{${typeCss(s, shared)}${s.size ? `font-size:${n(s.size / item.size)}em;` : ''}${s.shift ? `position:relative;top:${n(-s.shift / 1000)}em;` : ''}}`;
      });
    } else if (item.kind === 'image' || item.kind === 'video') {
      css += `${id} img,${id} video{object-fit:${item.fit};object-position:${item.px}% ${item.py}%;}`;
    } else if (item.kind === 'shape') {
      css += `${id} .sh{background:${item.fill || 'transparent'};${item.shape === 'line' ? `height:max(1px,${u(item.thick)});` : ''}}`;
    } else if (item.kind === 'table') {
      const at = tableStarts(item, grid.cols);
      css += `${id} .tb{${typeCss({ font: item.font, weight: item.weight, track: item.track, color: item.color }, shared)}${sizeCss(item.size)}line-height:${n(item.lead)};}` +
        `${id} .tr{border-top:${item.lineW ? `max(1px,${u(item.lineW)})` : '0'} solid ${item.line || 'currentColor'};padding:${u(item.gapY)} 0;}${id} .tr:last-child{border-bottom:${item.lineW ? `max(1px,${u(item.lineW)})` : '0'} solid ${item.line || 'currentColor'};}${item.top ? '' : `${id} .tr:first-child{border-top:0;}`}`;
      deskX += `${id} .tr{grid-template-columns:repeat(${Math.min(item.w, grid.cols)},minmax(0,1fr));column-gap:${u(grid.gap)};}` + at.map((a, i) => `${id} .c${i}{grid-column:${a}/${at[i + 1] || -1};}`).join('');
      phoneX += `${id} .tb{${sizeCss(phoneType(item))}}`;
    } else if (item.kind === 'form') {
      css += `${id} .in{${typeCss({ font: item.font, color: item.color }, shared)}${sizeCss(item.size)}}`;
    }
    if (inn) css += `${id}>.in{${inn}}`;
    const cols = Math.min(item.x, grid.cols - 1);
    const place = item.bleed ? '1/-1' : `${cols + 2}/span ${Math.min(item.w, grid.cols - cols)}`;
    const desk = `${id}{grid-column:${place};grid-row:${item.y + 1}/span ${item.h};}${deskX}`;
    // phone: stacked by default, or its own grid position once the phone layout is customised
    const m = item.m || null;
    let phone = phoneX;
    if (item.hideM && mode !== 'mobile') phone += `${id}{display:none;}`;
    if (item.kind === 'text') phone += `${id} .tx{${sizeCss(phoneType(item), phoneType(item) >= BIG ? '--w' : '--u')}}`;
    const auto = item.kind === 'text' || item.kind === 'form' || item.kind === 'table' ? '' : item.kind === 'embed' ? 'aspect-ratio:16/9;' :
      item.kind === 'shape' && item.shape === 'line' ? `height:max(1px,${u(item.thick)});` : `aspect-ratio:${n(Math.max(0.4, aspect(item, grid)))};`;
    phone += `.ph-auto ${id}{left:0;top:0;${auto}}`;
    if (item.bleed) phone += `.ph-auto ${id}{margin-inline:calc(var(--pm)*-1);}`;
    if (m) phone += `.ph-custom ${id}{grid-column:${item.bleed ? '1/-1' : `${m.x + 2}/span ${Math.min(m.w, PHONE_COLS - m.x)}`};grid-row:${m.y + 1}/span ${m.h};}`;
    return { base: css, desk, phone };
  }
  // "1 3 7" -> [1, 3, 7], kept ascending and inside the table; missing columns are spread over what is left.
  function tableStarts(item, cols) {
    const w = Math.min(item.w, cols); const count = Math.max(1, ...(item.rows || []).map((r) => r.c.length));
    const given = String(item.starts).split(/[^0-9]+/).filter(Boolean).map(Number); const out = [];
    for (let i = 0; i < count; i++) out.push(Math.min(w, Math.max(out.length ? out[i - 1] + 1 : 1, given[i] || (out.length ? out[i - 1] + 1 : 1))));
    return out;
  }
  function aspect(item, g) {
    const col = (DESK - 2 * g.margin - (g.cols - 1) * g.gap) / g.cols;
    const w = item.bleed ? DESK : item.w * col + (item.w - 1) * g.gap;
    return w / (item.h * g.rowH);
  }

  const gridCss = (sel, cols, gap, margin, rowH) => `${sel}{grid-template-columns:calc(${n(Math.max(0, margin - gap))}*var(--u)) repeat(${cols},minmax(0,1fr)) calc(${n(Math.max(0, margin - gap))}*var(--u));column-gap:${u(gap)};grid-auto-rows:${u(rowH)};}`;

  // mode: 'site' (both layouts, switched by page width), or 'desktop' / 'mobile' for the editor's frame.
  function css(content, { root = '', mode = 'site', only } = {}) {
    const shared = content.shared;
    const st = shared.style;
    const g = shared.grid;
    const pages = content.pages.concat(content.projects).filter((p) => p.canvas && (!only || p.id === only));
    const used = new Set([st.font]);
    const scan = (it) => { if (it.font) used.add(it.font); (it.runs || []).forEach((r) => { if (r.s && r.s.font) used.add(r.s.font); }); };
    shared.items.forEach(scan); pages.forEach((p) => p.canvas.items.forEach(scan));
    let out = '';
    used.forEach((id) => { out += fontFace(id, shared, root); });
    out += `.cv{--u:calc(100cqw/${DESK});background-color:${st.bg || '#ffffff'};color:${st.color || '#111111'};font-family:${fontStack(st.font, shared)};}`;
    if (st.select) out += `::selection{background:${st.select};}`;
    if (st.linkHover) out += `@media (hover:hover){.tx a:hover{color:${st.linkHover};}}`;
    if (st.pinBlend !== 'normal') out += `.cv-pins{mix-blend-mode:${st.pinBlend};}`;
    if (st.active === 'underline') out += '.cv a[aria-current]{text-decoration-line:underline;}';
    if (st.active === 'fade') out += '.cv a[aria-current]{opacity:.45;}';
    let desk = gridCss('.cv-grid', g.cols, g.gap, g.margin, g.rowH);
    const pg = Math.min(g.gap, 12); const pmg = Math.max(12, Math.min(g.margin, 24));
    // --w follows the width exactly. On the site --u does too up to a 390 px phone, then grows at half the speed,
    // and --m (rows under running text) stops there.
    const w = `calc(100cqw/${PHONE})`;
    let phone = `.cv>*{--w:${w};--u:${mode === 'site' ? `min(${w},calc(.5px + 50cqw/${PHONE}))` : w};--m:min(${w},1px);--pm:${u(pmg)};}.ph-auto>*{--u:min(${w},1.35px);--w:var(--u);}` + gridCss('.ph-custom .cv-grid', PHONE_COLS, pg, pmg, 10);
    const add = (it, z) => { const c = itemCss(it, z, shared, g, mode); out += c.base; desk += c.desk; phone += c.phone; };
    shared.items.forEach((it, i) => add(it, i + 2000));
    pages.forEach((p) => {
      const c = p.canvas;
      const s = `.cv-${p.id}`;
      if (c.bg || c.color) out += `${s}{${c.bg ? `background-color:${c.bg};` : ''}${c.color ? `color:${c.color};` : ''}}`;
      if (c.bgImage) {
        const tint = c.tintA ? `color-mix(in srgb,${c.tint || '#000000'} ${c.tintA}%,transparent)` : '';
        const img = `url("${root}/media/${c.bgImage}")`;
        out += `${s} .cv-bg{background-image:${tint ? `linear-gradient(${tint},${tint}),` : ''}${img};background-size:${tint ? 'auto,' : ''}${c.bgFit === 'tile' ? 'auto' : c.bgFit};background-repeat:${c.bgFit === 'tile' ? 'repeat' : 'no-repeat'};background-position:${c.bgX}% ${c.bgY}%;${c.bgFixed ? 'position:sticky;top:0;height:100svh;margin-bottom:-100svh;' : ''}}`;
      }
      out += `${s} .cv-flow{padding-bottom:${u(c.extra * g.rowH)};}`;
      c.items.forEach(add);
      if (mode !== 'site') return; // the editor keeps even rows, so dragging snaps to them
      const { flow, pins } = pageItems(content, p);
      [[flow, '.cv-flow'], [pins, '.cv-pins .cv-grid']].forEach(([list, sel]) => {
        const d = rowTracks(list, g.rowH, false); const m = rowTracks(list, 10, true);
        if (d) desk += `${s} ${sel}{${d}}`;
        if (m) phone += `${s}.ph-custom ${sel}{${m}}`;
        desk += keepShape(list, g.rowH, false).map((r) => `${s} ${r}`).join('');
        phone += keepShape(list, 10, true).map((r) => `${s}.ph-custom ${r}`).join('');
      });
    });
    if (mode === 'desktop') return out + desk;
    if (mode === 'mobile') return out + phone + PHONE_BASE;
    return `${out}@container cv (min-width:${BREAK}px){${desk}}@container cv (max-width:${BREAK - 0.02}px){${phone}${PHONE_BASE}}`;
  }
  const PHONE_BASE = '.ph-auto .cv-flow{display:flex;flex-direction:column;gap:calc(20*var(--u));padding-inline:var(--pm);padding-top:var(--pm);}' +
    '.ph-auto.has-pins .cv-flow{padding-top:calc(72*var(--u));}' +
    '.ph-auto .cv-pins .cv-grid{display:flex;flex-wrap:wrap;justify-content:space-between;gap:calc(4*var(--u)) calc(16*var(--u));padding:calc(14*var(--u)) var(--pm);}' +
    '.ph-auto .cv-pins .cv-item{width:auto;}' +
    '.tr{grid-template-columns:2fr 4fr;column-gap:calc(12*var(--u));}.td{grid-column:2;}.td.c0{grid-column:1;grid-row:1/span 12;}.td:empty{display:none;}';

  function fontFace(id, shared, root) {
    const f = fontInfo(id, shared) || FONTS[0];
    if (f.stack) return '';
    const face = (url, style, weight) => `@font-face{font-family:"pf-${f.id}";src:url("${url}");font-style:${style};font-weight:${weight};font-display:swap;}`;
    if (f.custom) return face(`${root}/media/${f.file}`, 'normal', '100 900');
    const w = f.min === f.max || f.id === 'space-mono' ? String(f.min) : `${f.min} ${f.max}`;
    let o = face(`${root}/assets/fonts/${f.id}-normal.woff2`, 'normal', w);
    if (f.italic) o += face(`${root}/assets/fonts/${f.id}-italic.woff2`, 'italic', w);
    if (f.id === 'space-mono') o += face(`${root}/assets/fonts/space-mono-bold-normal.woff2`, 'normal', '700');
    return o;
  }
  function usedFonts(content) {
    const set = new Set([content.shared.style.font]);
    const scan = (it) => { if (it.font) set.add(it.font); (it.runs || []).forEach((r) => { if (r.s && r.s.font) set.add(r.s.font); }); };
    content.shared.items.forEach(scan);
    content.pages.concat(content.projects).forEach((p) => p.canvas && p.canvas.items.forEach(scan));
    return [...set];
  }

  // ---------- runs (styled text) ----------
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function mergeRuns(runs) {
    const out = [];
    for (const r of runs) {
      if (!r.t) continue;
      const last = out[out.length - 1];
      if (last && same(last.s || {}, r.s || {})) last.t += r.t; else out.push({ t: r.t, s: { ...(r.s || {}) } });
    }
    return out;
  }
  // Apply a style patch to characters [from, to). A null value removes that override.
  function styleRuns(runs, from, to, patch) {
    const out = [];
    let pos = 0;
    for (const r of runs) {
      const end = pos + r.t.length;
      const a = Math.max(from, pos) - pos;
      const b = Math.min(to, end) - pos;
      if (a >= b) out.push(r);
      else {
        if (a > 0) out.push({ t: r.t.slice(0, a), s: r.s });
        const s = { ...(r.s || {}) };
        for (const k in patch) { if (patch[k] === null) delete s[k]; else s[k] = patch[k]; }
        const o = {}; for (const k in RUN) if (s[k] !== undefined) o[k] = s[k];
        out.push({ t: r.t.slice(a, b), s: o });
        if (b < r.t.length) out.push({ t: r.t.slice(b), s: r.s });
      }
      pos = end;
    }
    return mergeRuns(out);
  }
  function styleAt(runs, pos) {
    let p = 0;
    for (const r of runs) { p += r.t.length; if (pos < p) return r.s || {}; }
    return runs.length ? runs[runs.length - 1].s || {} : {};
  }

  return { DESK, PHONE, BREAK, PHONE_COLS, PHONE_ROW: 10, FONTS, SYSTEM_FONTS, BLENDS, TYPE, RUN, COMMON, KINDS, PHONE_BOX, GRID, SITE_STYLE, PAGE_STYLE, FRAME_HOSTS, HEX,
    defaults, itemSpec, fontInfo, fontStack, fontFace, usedFonts, parseEmbed, itemTree, pageTree, pageItems, css, aspect, plain, sorted, phoneSize, mergeRuns, styleRuns, styleAt };
});
