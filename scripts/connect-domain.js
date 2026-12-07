'use strict';
// Connects your custom domain to GitHub Pages and turns on HTTPS.
//   npm run connect-domain                (uses the domain from Site settings, as last published)
//   npm run connect-domain -- example.com (or pass it explicitly)
//   add --wait to keep checking until DNS and the HTTPS certificate are ready (can take up to 24 h)
// Needs the GitHub CLI (gh) signed in. Uses execFile with fixed arguments (no shell).
const { execFile } = require('node:child_process');
const dns = require('node:dns').promises;
const fs = require('node:fs');
const path = require('node:path');
const { cleanDomain } = require('../lib/content');

const ROOT = path.join(__dirname, '..');
const PAGES_IPS = ['185.199.108.153', '185.199.109.153', '185.199.110.153', '185.199.111.153'];
const PAGES_IPV6 = ['2606:50c0:8000::153', '2606:50c0:8001::153', '2606:50c0:8002::153', '2606:50c0:8003::153'];

const run = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, { cwd: ROOT, timeout: 60000 }, (err, out, errOut) => (err ? reject(new Error(String(errOut || err.message).trim())) : resolve(String(out).trim()))));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const args = process.argv.slice(2);
  const wait = args.includes('--wait');
  let domain = cleanDomain(args.find((a) => !a.startsWith('--')) || '');
  if (!domain) {
    try { domain = JSON.parse(fs.readFileSync(path.join(ROOT, 'site-data', 'published.json'), 'utf8')).content.settings.customDomain || ''; } catch { /* none */ }
  }
  if (!domain) throw new Error('No domain. Set "Your web address" in Site settings and publish, or run: npm run connect-domain -- yourname.com');

  const remote = await run('git', ['remote', 'get-url', 'origin']);
  const m = remote.match(/github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (!m) throw new Error(`origin is not a GitHub repo: ${remote}`);
  const [, owner, repo] = m;
  const userHost = `${owner.toLowerCase()}.github.io`;
  const isApex = domain.split('.').length === 2;

  console.log(`\nDomain: ${domain}\nRepo:   ${owner}/${repo}\n`);
  console.log('DNS records to add at your domain registrar:');
  if (isApex) {
    PAGES_IPS.forEach((ip) => console.log(`  A     @    ${ip}`));
    PAGES_IPV6.forEach((ip) => console.log(`  AAAA  @    ${ip}`));
    console.log(`  CNAME www  ${userHost}`);
  } else {
    console.log(`  CNAME ${domain.split('.')[0]}  ${userHost}`);
  }
  console.log('Tip: verify the domain first at https://github.com/settings/pages (protects it from takeover).\n');

  await run('gh', ['api', '-X', 'PUT', `repos/${owner}/${repo}/pages`, '-f', `cname=${domain}`, '-f', 'build_type=workflow']);
  console.log(`✓ GitHub Pages custom domain set to ${domain}`);

  for (let attempt = 0; ; attempt++) {
    let dnsOk = false;
    try {
      if (isApex) { const ips = await dns.resolve4(domain); dnsOk = PAGES_IPS.some((ip) => ips.includes(ip)); }
      else { const c = await dns.resolveCname(domain); dnsOk = c.some((x) => x.toLowerCase().replace(/\.$/, '') === userHost); }
    } catch { dnsOk = false; }
    if (!dnsOk) console.log('… DNS does not point to GitHub Pages yet (changes can take minutes to hours).');
    else {
      try {
        await run('gh', ['api', '-X', 'PUT', `repos/${owner}/${repo}/pages`, '-F', 'https_enforced=true']);
        console.log(`✓ HTTPS enforced. Your site: https://${domain}/`);
        return;
      } catch (e) { console.log('… DNS is correct; GitHub is still issuing the HTTPS certificate.'); }
    }
    if (!wait) { console.log('\nRun again later (or add --wait) to finish turning on HTTPS.'); return; }
    await sleep(Math.min(60000 * (attempt + 1), 10 * 60000));
  }
}

main().catch((e) => { console.error('✗', e.message); process.exit(1); });
