'use strict';
process.env.DATA_DIR ||= require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'pf-'));
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { execFileSync } = require('node:child_process');
const Canvas = require('../public/canvas');
const { cleanContent, defaultContent } = require('../lib/content');
const { starter } = require('../lib/starter');
const { stripMp4 } = require('../lib/media');

const withItems = (items) => { const c = defaultContent(); c.pages[0].canvas = { items }; return cleanContent(c).pages[0].canvas.items; };

test('embeds: only YouTube, Vimeo and Figma, always on their player address', () => {
  assert.match(Canvas.parseEmbed('https://youtu.be/dQw4w9WgXcQ').src, /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  assert.match(Canvas.parseEmbed('https://vimeo.com/76979871').src, /^https:\/\/player\.vimeo\.com\/video\/76979871/);
  assert.match(Canvas.parseEmbed('https://www.figma.com/design/AbCdEf123456/Name').src, /^https:\/\/(www|embed)\.figma\.com\//);
  for (const bad of ['', 'nope', 'javascript:alert(1)', 'https://evil.example/youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'https://vimeo.com/abc"><script>']) assert.ok(!Canvas.parseEmbed(bad), bad);
});

test('table rows are squared off, trimmed to size and their links checked', () => {
  const [t] = withItems([{ kind: 'table', rows: [{ c: ['a', 'b', 'c'], l: 'javascript:alert(1)' }, { c: ['x', 5, null, 'extra'] }, null, { c: 'no' }], starts: '1 3 }body{', top: false }]);
  assert.deepStrictEqual(t.rows.map((r) => r.c.length), [4, 4]);
  assert.deepStrictEqual(t.rows[1].c, ['x', '5', '', 'extra']);
  assert.strictEqual(t.rows[0].l, '');
  assert.strictEqual(t.top, false);
  const css = Canvas.css(cleanContent({ ...defaultContent(), pages: [{ ...defaultContent().pages[0], canvas: { items: [t] } }] }), { root: '' });
  assert.ok(!css.includes('body{'));
});

test('numbers are clamped and unknown kinds or fields dropped', () => {
  const out = withItems([{ kind: 'text', size: 1e9, w: -5, evil: 1, runs: [{ t: 'x' }] }, { kind: 'constructor' }, { kind: 'text', size: 'NaN' }]);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].size, 800);
  assert.ok(out[0].w >= 1);
  assert.ok(!('evil' in out[0]));
  assert.notStrictEqual(out[0].id, out[1].id);
});

test('the starter layout is already clean and stable', () => {
  const s = starter();
  assert.deepStrictEqual(cleanContent(JSON.parse(JSON.stringify(s))), s);
  assert.ok(s.pages.every((p) => p.canvas && p.canvas.items.every((i) => i.m)));
});

test('location data is removed from MP4 files without moving anything', () => {
  const box = (type, body) => { const b = Buffer.alloc(8 + body.length); b.writeUInt32BE(b.length, 0); b.write(type, 4, 'latin1'); body.copy(b, 8); return b; };
  const file = Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('moov', Buffer.concat([box('mvhd', Buffer.alloc(16, 1)), box('udta', Buffer.from('+34.05-118.24/'))])), box('mdat', Buffer.from('udta in the picture data'))]);
  const out = stripMp4(file);
  assert.strictEqual(out.length, file.length);
  assert.ok(!out.includes('+34.05'));
  assert.ok(out.includes('udta in the picture data'));
  assert.throws(() => stripMp4(Buffer.from([0, 0, 0, 1, 1, 1, 1, 1])));
});

test('publishing pushes main and refuses any other branch', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-git-')); const work = path.join(dir, 'work'); const g = (...a) => execFileSync('git', a, { cwd: work, stdio: 'pipe' }).toString().trim();
  fs.mkdirSync(path.join(work, 'lib'), { recursive: true }); fs.mkdirSync(path.join(work, 'site-data')); fs.copyFileSync(path.join(__dirname, '../lib/git.js'), path.join(work, 'lib/git.js')); fs.writeFileSync(path.join(work, 'site-data/published.json'), '{}');
  execFileSync('git', ['init', '--bare', '-q', '-b', 'main', path.join(dir, 'remote.git')]);
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 'test@example.com'); g('config', 'user.name', 'Test'); g('config', 'commit.gpgsign', 'false'); g('add', '.'); g('commit', '-qm', 'one'); g('remote', 'add', 'origin', path.join(dir, 'remote.git')); g('push', '-q', 'origin', 'main');
  const keep = [process.env.GIT_PUSH, process.env.HOST]; delete process.env.GIT_PUSH; delete process.env.HOST;
  try {
    const git = require(path.join(work, 'lib/git.js'));
    fs.writeFileSync(path.join(work, 'site-data/published.json'), '{"a":1}');
    assert.strictEqual((await git.status()).main, true); await git.pushLive();
    assert.strictEqual(g('rev-parse', 'HEAD'), g('ls-remote', 'origin', 'refs/heads/main').split('\t')[0]);
    g('checkout', '-qb', 'other'); fs.writeFileSync(path.join(work, 'site-data/published.json'), '{"a":2}');
    assert.strictEqual((await git.status()).main, false); await assert.rejects(git.pushLive(), /"other" branch/);
    assert.strictEqual(g('ls-remote', 'origin', 'refs/heads/other'), '');
  } finally { if (keep[0] !== undefined) process.env.GIT_PUSH = keep[0]; if (keep[1] !== undefined) process.env.HOST = keep[1]; }
});
