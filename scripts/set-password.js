'use strict';
// Reset the editor password from the server's terminal: npm run set-password
// Signs out every open editor session.
const readline = require('node:readline');
const crypto = require('node:crypto');
const store = require('../lib/store');
const auth = require('../lib/auth');

function ask(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s); };
    rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); resolve(a); });
  });
}

(async () => {
  const pw = await ask('New editor password: ');
  const problem = auth.passwordProblem(pw);
  if (problem) { console.error(problem); process.exit(1); }
  if ((await ask('Repeat password: ')) !== pw) { console.error('Passwords do not match.'); process.exit(1); }
  const prev = store.getAuth() || {};
  await store.setAuth({ ...prev, version: crypto.randomBytes(8).toString('hex'), password: await auth.hashPassword(pw), changedAt: new Date().toISOString() });
  console.log('Password saved. Any open editor sessions are now signed out.');
  process.exit(0);
})();
