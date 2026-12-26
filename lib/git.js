'use strict';
// "Push live" for the local editor: commits site-data/ (published content + its images) and pushes,
// which triggers the GitHub Pages build. Uses execFile with fixed arguments (no shell), and is only
// enabled when the editor runs on this computer (HOST is loopback) and the folder is a git repo.
const { execFile } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const REPO = path.join(__dirname, '..');
const LIVE_BRANCH = 'main'; // the only branch .github/workflows/pages.yml deploys
const LOOPBACK = ['127.0.0.1', 'localhost', '::1'];

function run(args, timeout = 60000) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: REPO, timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || (err && err.message) || '').trim() });
    });
  });
}

function enabled() {
  if (process.env.GIT_PUSH === 'off') return false;
  return LOOPBACK.includes(process.env.HOST || '127.0.0.1') && fs.existsSync(path.join(REPO, '.git'));
}

async function status() {
  if (!enabled()) return { enabled: false };
  const [branch, remote, changes] = await Promise.all([
    run(['rev-parse', '--abbrev-ref', 'HEAD']),
    run(['remote', 'get-url', 'origin']),
    run(['status', '--porcelain', '--', 'site-data']),
  ]);
  const remoteUrl = remote.ok ? remote.out.replace(/\/\/[^@/]+@/, '//') : ''; // never show embedded credentials
  const owner = (remoteUrl.match(/github\.com[/:]([^/]+)\//) || [])[1] || '';
  return { enabled: true, branch: branch.out, main: branch.out === LIVE_BRANCH, remote: remoteUrl, owner, pending: changes.ok && changes.out.length > 0 };
}

async function pushLive() {
  if (!enabled()) { const e = new Error('Pushing from the editor is only available when it runs on your own computer inside the git repo.'); e.status = 400; throw e; }
  const branch = await run(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch.out !== LIVE_BRANCH) throw Object.assign(new Error(`This copy of the site is on the "${branch.out}" branch. Only ${LIVE_BRANCH} goes live, so nothing was pushed.`), { status: 409, expose: true });
  const add = await run(['add', '--', 'site-data']);
  if (!add.ok) throw Object.assign(new Error('git add failed: ' + add.err), { status: 500, expose: true });
  const staged = await run(['diff', '--cached', '--quiet', '--', 'site-data']);
  if (!staged.ok) {
    const c = await run(['commit', '-m', `Publish site ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, '--', 'site-data']);
    if (!c.ok) throw Object.assign(new Error('git commit failed: ' + c.err), { status: 500, expose: true });
  }
  const p = await run(['push', 'origin', 'HEAD'], 120000);
  if (!p.ok) throw Object.assign(new Error('git push failed. Check you are signed in to GitHub on this computer. ' + p.err.split('\n').slice(-2).join(' ')), { status: 502, expose: true });
  return { ok: true };
}

module.exports = { status, pushLive, enabled };
