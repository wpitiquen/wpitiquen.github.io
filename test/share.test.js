'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test'), assert = require('node:assert');

const ROOT = path.join(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pf-share-'));
// Stands in for cloudflared: prints what the real one prints. FAKE=drop loses the first connection.
function fakeTool(dir) {
  const f = path.join(dir, 'cloudflared');
  fs.writeFileSync(f, `#!${process.execPath}
console.error('INF Requesting new quick Tunnel on trycloudflare.com... https://api.trycloudflare.com/tunnel');
console.error('INF |  https://two-words-here.trycloudflare.com  |');
setTimeout(() => console.error('INF Registered tunnel connection connIndex=0'), 100);
if (process.env.FAKE === 'drop' && !require('fs').existsSync(__filename + '.n')) { require('fs').writeFileSync(__filename + '.n', ''); setTimeout(() => process.exit(1), 400); }
else setInterval(() => {}, 1000);
`, { mode: 0o755 });
  return f;
}
function share(dir, port, args = [], env = {}) {
  const p = spawn(process.execPath, ['scripts/share.js', ...args], { cwd: ROOT, env: { ...process.env, DATA_DIR: path.join(dir, 'data'), SITE_DATA_DIR: path.join(dir, 'site'), PORT: String(port), GIT_PUSH: 'off', STARTER: 'off', CLOUDFLARED: path.join(dir, 'cloudflared'), ...env } });
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const exit = new Promise((r) => p.on('exit', r));
  const links = async (n = 1) => { for (let i = 0; i < 120; i++) { const m = out.match(/https:\S+\/open\/[\w-]{43}/g) || []; if (m.length >= n) return m; await new Promise((r) => setTimeout(r, 100)); } throw new Error('no link: ' + out); };
  return { p, exit, links, text: () => out, end: () => { p.kill(); return exit; } };
}

test('share prints a link that opens the editor, keeps it, and replaces it with --new', async () => {
  const dir = tmp(); fakeTool(dir);
  const a = share(dir, 3191);
  const [link] = await a.links();
  assert.ok(link.startsWith('https://two-words-here.trycloudflare.com/open/'));
  const at = `http://127.0.0.1:3191${new URL(link).pathname}`;
  const r = await fetch(at, { headers: { 'x-forwarded-proto': 'https' } });
  assert.strictEqual(r.status, 200);
  const cookies = r.headers.getSetCookie();
  assert.ok(cookies.length && cookies.every((c) => /HttpOnly/i.test(c) && /Secure/i.test(c) && /SameSite=Strict/i.test(c)));
  const admin = await fetch('http://127.0.0.1:3191/admin', { redirect: 'manual', headers: { cookie: cookies.map((c) => c.split(';')[0]).join('; ') } });
  assert.strictEqual(admin.status, 200);
  assert.strictEqual((await fetch(at.slice(0, -1) + (at.endsWith('A') ? 'B' : 'A'))).status, 404);
  assert.strictEqual((await fetch('http://127.0.0.1:3191/admin', { redirect: 'manual' })).status, 303);
  await a.end();
  await assert.rejects(fetch('http://127.0.0.1:3191/'), 'the server stops with it');

  const b = share(dir, 3191);
  assert.strictEqual((await b.links())[0], link);
  await b.end();
  const c = share(dir, 3191, ['--new']);
  assert.notStrictEqual((await c.links())[0], link);
  assert.strictEqual((await fetch(at)).status, 404);
  await c.end();
});

test('share reconnects when the tunnel drops, and refuses a busy port', async () => {
  const dir = tmp(); fakeTool(dir);
  const a = share(dir, 3192, [], { FAKE: 'drop' });
  assert.strictEqual((await a.links(2)).length, 2);
  const b = share(dir, 3192);
  assert.strictEqual(await b.exit, 1);
  assert.match(b.text(), /already running on port 3192/);
  assert.strictEqual((await fetch('http://127.0.0.1:3192/')).status, 200);
  await a.end();
});

test('share says what is missing when cloudflared is not there', async () => {
  const dir = tmp();
  const a = share(dir, 3193);
  assert.strictEqual(await a.exit, 1);
  assert.match(a.text(), /Could not start cloudflared/);
});
