'use strict';
// npm run share            starts the editor and prints a private link that opens it from any device, no login
// npm run share -- --new   same, with a new link; the old one stops working
// Uses a Cloudflare quick tunnel (no account). The web address changes every time this starts.
// https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const store = require('../lib/store');

const PORT = Number(process.env.PORT) || 3000;
const TOOL = 'cloudflared' + (process.platform === 'win32' ? '.exe' : '');
const kids = new Set();
let closing = false;

function findTool() {
  const dirs = [path.join(os.homedir(), '.local/tools'), ...(process.env.PATH || '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin'];
  return process.env.CLOUDFLARED || dirs.map((d) => path.join(d, TOOL)).find((f) => fs.existsSync(f));
}
const listening = () => new Promise((done) => {
  const s = net.connect(PORT, '127.0.0.1', () => { s.destroy(); done(true); });
  s.on('error', () => done(false));
});
function start(cmd, args, opts) {
  const c = spawn(cmd, args, opts);
  kids.add(c);
  c.on('error', (e) => stop(1, `Could not start ${path.basename(cmd)}: ${e.message}`));
  c.on('exit', () => kids.delete(c));
  return c;
}
function stop(code, msg) {
  if (closing) return;
  closing = true;
  if (msg) console.error(msg);
  for (const c of kids) c.kill();
  process.exitCode = code;
  setTimeout(() => process.exit(code), 3000).unref();
}

function tunnel(bin, key, tries = 0) {
  if (closing) return;
  let out = '', shown = false;
  const t = start(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], { stdio: ['ignore', 'ignore', 'pipe'] });
  t.stderr.on('data', (d) => {
    if (shown) return;
    out += d;
    const url = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/.exec(out);
    // The address only answers once a connection is registered.
    if (!url || !/Registered tunnel connection/.test(out)) return;
    shown = true;
    console.log(`\nYour editor, no login:\n${url[0]}/open/${key}\n\nAnyone with this link can edit and publish your site.\nIt works while this computer is awake and this command is running.`);
  });
  t.on('exit', () => {
    if (closing) return;
    if (!shown && tries >= 4) return stop(1, `The tunnel did not start:\n${out.trim().split('\n').slice(-5).join('\n')}`);
    const wait = shown ? 2 : 2 ** (tries + 1);
    console.log(`The tunnel closed. Trying again in ${wait} s with a new address.`);
    setTimeout(() => tunnel(bin, key, shown ? 0 : tries + 1), wait * 1000);
  });
}

(async () => {
  const bin = findTool();
  if (!bin) return stop(1, 'This needs cloudflared, a free tool from Cloudflare: https://developers.cloudflare.com/tunnel/downloads/');
  if (await listening()) return stop(1, `Something is already running on port ${PORT}. Stop the editor first, then run this again.`);
  const key = (!process.argv.includes('--new') && store.getLinkKey()) || store.newLinkKey();
  const server = start(process.execPath, [path.join(__dirname, '..', 'server.js')], { stdio: 'inherit', env: { ...process.env, HOST: '127.0.0.1', PORT: String(PORT), TRUST_PROXY: 'loopback' } });
  server.on('exit', (code) => stop(code || 1, 'The editor stopped.'));
  for (let i = 0; i < 100 && !closing && !(await listening()); i++) await new Promise((r) => setTimeout(r, 100));
  tunnel(bin, key);
})();
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => stop(0));
