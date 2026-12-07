'use strict';
process.env.DATA_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'pf-'));
const test = require('node:test');
const assert = require('node:assert');
const { cleanContent, defaultContent } = require('../lib/content');
const { richText, safeUrl } = require('../lib/util');
const { sniff } = require('../lib/media');

test('reserved and duplicate slugs are fixed', () => {
  const c = defaultContent();
  c.pages.push({ id: 'p1234567', title: 'A', slug: 'admin', blocks: [] }, { id: 'p7654321', title: 'B', slug: 'x', blocks: [] }, { id: 'pabcdef1', title: 'C', slug: 'x', blocks: [] });
  const out = cleanContent(c);
  const slugs = out.pages.filter((p) => !p.core).map((p) => p.slug);
  assert.notStrictEqual(slugs[0], 'admin');
  assert.deepStrictEqual(slugs.slice(1), ['x', 'x-2']);
});

test('core pages cannot be removed', () => {
  const out = cleanContent({ pages: [], projects: [] });
  assert.deepStrictEqual(out.pages.map((p) => p.id), ['home', 'work', 'about', 'contact']);
});

test('unknown block types and fields are dropped', () => {
  const c = defaultContent();
  c.pages[2].blocks = [{ type: 'script', html: '<script>' }, { type: 'text', text: 'hi', onclick: 'x' }];
  const b = cleanContent(c).pages[2].blocks;
  assert.strictEqual(b.length, 1);
  assert.deepStrictEqual(Object.keys(b[0]).sort(), ['anim', 'id', 'size', 'text', 'type']);
});

test('rich text escapes HTML and blocks javascript: links', () => {
  const h = richText('<img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](https://a.b)');
  assert.ok(!h.includes('<img'));
  assert.ok(!h.includes('javascript:'));
  assert.ok(h.includes('href="https://a.b"'));
});

test('safeUrl', () => {
  assert.strictEqual(safeUrl('javascript:alert(1)'), '');
  assert.strictEqual(safeUrl('//evil.com'), '');
  assert.strictEqual(safeUrl('/about'), '/about');
  assert.strictEqual(safeUrl('data:text/html,x'), '');
});

test('sniff refuses svg/html', () => {
  assert.strictEqual(sniff(Buffer.from('<svg></svg>')), null);
  assert.strictEqual(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
});

test('static render prefixes links with the GitHub Pages base path and adds a CSP meta tag', () => {
  const render = require('../lib/render');
  const c = cleanContent(defaultContent());
  c.pages[2].blocks.push({ id: 'b123456789012', type: 'text', text: '[x](/contact) [y](https://a.b)' });
  const html = render.renderPage(c.pages[2], { content: c, base: '/repo', root: '/repo', static: true, path: '/about' });
  assert.ok(html.includes('href="/repo/contact"'));
  assert.ok(html.includes('href="/repo/work/"'));
  assert.ok(html.includes('src="/repo/assets/site.js'));
  assert.ok(html.includes('http-equiv="Content-Security-Policy"'));
  assert.ok(html.includes('href="https://a.b"'));
});

test('static contact form is hidden without a form service and never posts to http', () => {
  const render = require('../lib/render');
  const c = cleanContent(defaultContent());
  const ctx = { content: c, base: '', root: '', static: true, path: '/contact' };
  assert.ok(!render.renderPage(c.pages[3], ctx).includes('<form'));
  const c2 = cleanContent({ ...c, settings: { ...c.settings, formEndpoint: 'http://insecure.example' } });
  assert.strictEqual(c2.settings.formEndpoint, '');
});

test('custom domain is validated and never a github.io address', () => {
  const { cleanDomain } = require('../lib/content');
  assert.strictEqual(cleanDomain('https://YourName.com/'), 'yourname.com');
  assert.strictEqual(cleanDomain('x.github.io'), '');
  assert.strictEqual(cleanDomain('not a domain'), '');
  assert.strictEqual(cleanDomain('evil.com"><script>'), '');
});
