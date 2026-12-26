const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const F = (n) => path.join(__dirname, 'fixtures', n);
const OUT = process.env.SHOTS_DIR || require('os').tmpdir();
const LOG = process.env.SERVER_LOG || '/tmp/server.log'; // file the server's stdout goes to (setup code)
// Covers the block-page tools under /admin/manage; the grid editor has its own test (e2e-canvas.js).
// Usage: STARTER=off DATA_DIR=$(mktemp -d) PORT=3100 node server.js > /tmp/server.log &  then  node test/e2e.js
const B = process.env.BASE_URL || 'http://127.0.0.1:3100';
const PW = 'a-very-long-test-password';
const log = (...a) => console.log('•', ...a);
let fails = 0;
const ok = (cond, msg) => { if (!cond) { fails++; console.log('✗ FAIL:', msg); } else console.log('✓', msg); };

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  ctx.on('page', (p) => wire(p));
  function wire(p) {
    p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${p.url()} :: ${m.text()}`); });
    p.on('pageerror', (e) => errors.push(`${p.url()} :: PAGEERROR ${e.message}`));
  }
  const page = await ctx.newPage();
  const shot = (n) => page.screenshot({ path: path.join(OUT, `${n}.png`), fullPage: true });

  // 1. public pages before setup
  for (const path of ['/', '/work', '/about', '/contact']) {
    const r = await page.goto(B + path); ok(r.status() === 200, `public ${path} loads`);
  }
  await page.goto(B + '/');
  await shot('01-public-empty-home');
  const navLinks = await page.$$eval('.site-nav a', (as) => as.map((a) => a.getAttribute('href')));
  ok(JSON.stringify(navLinks) === JSON.stringify(['/work', '/about', '/contact']), 'nav links: ' + navLinks.join(','));
  await page.click('.site-nav a[href="/work"]'); ok(page.url() === B + '/work', 'click Work nav');
  ok((await page.textContent('main')).includes('No projects yet.'), 'work empty state');
  await page.goto(B + '/contact'); await shot('02-public-contact');

  // 2. setup
  await page.goto(B + '/admin'); ok(page.url().endsWith('/admin/setup'), 'admin redirects to setup');
  const code = fs.readFileSync(LOG, 'utf8').match(/setup code: ([A-F0-9]+)/)[1];
  await page.fill('input[name=code]', 'WRONGCODE'); await page.fill('input[name=password]', PW); await page.fill('input[name=confirm]', PW);
  await page.click('button[type=submit]'); ok((await page.textContent('.alert')).includes('setup code'), 'wrong setup code rejected');
  await page.fill('input[name=code]', code); await page.fill('input[name=password]', '7charss'); await page.fill('input[name=confirm]', '7charss');
  await page.$eval('form', (f) => f.noValidate = true); await page.click('button[type=submit]');
  ok((await page.textContent('.alert')).includes('8'), 'short password rejected');
  await page.fill('input[name=code]', code); await page.fill('input[name=password]', PW); await page.fill('input[name=confirm]', PW);
  await page.click('button[type=submit]');
  await page.waitForSelector('.stage'); ok(page.url() === B + '/admin', 'setup completes, editor loads');
  await page.goto(B + '/admin/manage'); await page.waitForSelector('.topbar');
  const cookies = await ctx.cookies();
  const sid = cookies.find((c) => c.name === 'pf_sid');
  ok(sid && sid.httpOnly && sid.sameSite === 'Strict' && sid.path === '/admin', 'session cookie httpOnly, SameSite=Strict, path=/admin');
  await shot('03-editor-pages');

  // 3. settings
  await page.click('.side button:has-text("Site settings")');
  await page.fill('.field:has-text("Site title") input', 'Test Name');
  await page.fill('.field:has-text("Tagline") input', 'Tagline <script>alert(1)</script>');
  await page.click('button:has-text("+ Add link")');
  await page.locator('.social-row').nth(0).locator('input').nth(0).fill('Site');
  await page.locator('.social-row').nth(0).locator('input').nth(1).fill('https://example.com');
  await page.waitForFunction(() => document.querySelector('.status').textContent.includes('unpublished'));
  ok(true, 'autosave shows "unpublished changes"');
  await page.goto(B + '/'); ok(!(await page.textContent('body')).includes('Test Name'), 'live site unchanged before publish');
  await page.goto(B + '/admin/preview'); ok((await page.textContent('.brand')) === 'Test Name', 'preview shows draft');
  ok((await page.textContent('.tagline')).includes('<script>'), 'script tag shown as text, not executed');
  await page.goto(B + '/admin/manage'); await page.waitForSelector('.topbar');

  // 4. media
  await page.click('.side button:has-text("Media")');
  await page.setInputFiles('input[type=file]', F('test.jpg'));
  await page.waitForSelector('.media-grid img');
  ok((await page.$$('.media-grid img')).length === 1, 'image uploaded');
  const csrf = await page.$eval('meta[name=csrf-token]', (m) => m.content);
  const svgRes = await page.evaluate(async ({ csrf, svg }) => {
    const fd = new FormData(); fd.append('file', new Blob([svg], { type: 'image/png' }), 'x.png');
    const r = await fetch('/admin/api/media', { method: 'POST', headers: { 'X-CSRF-Token': csrf }, body: fd }); return r.status;
  }, { csrf, svg: fs.readFileSync(F('evil.svg'), 'utf8') });
  ok(svgRes === 415, 'SVG disguised as PNG rejected (415)');
  const mediaName = await page.$eval('.media-grid img', (i) => i.getAttribute('src'));
  const mbuf = await (await ctx.request.get(B + mediaName)).body();
  ok(!mbuf.includes('SECRETCAMERA'), 'uploaded photo has EXIF/GPS stripped');

  // 5. projects
  await page.click('.side button:has-text("Projects")');
  ok((await page.textContent('.panel')).includes('No projects yet'), 'projects empty state');
  await page.click('button:has-text("+ New project")');
  await page.fill('.field:has-text("Title") input', 'First Project');
  await page.fill('.field:has-text("URL") input', 'First Project!!'); await page.press('.field:has-text("URL") input', 'Tab');
  ok((await page.inputValue('.field:has-text("URL") input')) === 'first-project', 'slug normalised');
  await page.fill('.field:has-text("Year") input', '2026');
  await page.fill('.field:has-text("Tags") input', 'Branding, Web');
  await page.uncheck('label.check:has-text("Hidden") input');
  await page.check('label.check:has-text("Featured") input');
  await page.click('.media-field button:has-text("Choose image")');
  await page.click('.pick-btn');
  await page.waitForSelector('.media-field img.thumb'); ok(true, 'cover picked from media library');
  await page.click('.add-block button:has-text("+ Text")');
  await page.fill('.block-card textarea', 'Hello **bold** and [a link](https://example.com) and [bad](javascript:alert(1))');
  await page.click('.add-block button:has-text("+ Heading")');
  await page.locator('.block-card').nth(1).locator('input').fill('Second heading');
  await page.locator('.block-card').nth(1).locator('button[aria-label="Move block up"]').click();
  ok((await page.locator('.block-card').nth(0).locator('.block-type').textContent()) === 'Heading', 'block reordered');
  await shot('04-editor-project');

  // 6. new custom page
  await page.click('.side button:has-text("Pages")');
  await page.click('button:has-text("+ New page")');
  await page.fill('.field:has-text("Page title") input', 'Services');
  await page.fill('.field:has-text("URL") input', 'services'); await page.press('.field:has-text("URL") input', 'Tab');
  await page.click('button:has-text("← All pages")');
  const rows = page.locator('.row-item');
  ok((await rows.count()) === 5, '5 pages listed');
  await rows.nth(4).locator('button[aria-label="Move page up"]').click(); // Services above Contact
  // reserved slug test
  await page.click('button:has-text("+ New page")');
  await page.fill('.field:has-text("URL") input', 'admin'); await page.press('.field:has-text("URL") input', 'Tab');
  await page.click('button:has-text("← All pages")');
  await page.locator('.row-item').nth(5).locator('button:has-text("Delete")').click();
  await page.click('.modal button:has-text("Delete")');
  ok((await page.locator('.row-item').count()) === 5, 'custom page deleted via confirm dialog');

  // 7. design
  await page.click('.side button:has-text("Design")');
  await page.selectOption('.field:has-text("Colour mode") select', 'dark');
  await shot('05-editor-design');

  // 8. publish
  await page.waitForFunction(() => !document.querySelector('.status').textContent.includes('Saving'));
  await page.click('.topbar button:has-text("Publish")');
  await page.click('.modal button:has-text("Publish")');
  await page.waitForFunction(() => document.querySelector('.status').textContent.includes('live'));
  ok(true, 'published');

  // 9. live site
  await page.goto(B + '/');
  ok((await page.textContent('.brand')) === 'Test Name', 'live home shows title');
  ok((await page.getAttribute('html', 'data-theme')) === 'dark', 'dark theme live');
  const nav2 = await page.$$eval('.site-nav a', (as) => as.map((a) => a.textContent));
  ok(JSON.stringify(nav2) === JSON.stringify(['Work', 'About', 'Services', 'Contact']), 'nav order: ' + nav2.join(','));
  await page.click('.card a'); ok(page.url() === B + '/work/first-project', 'project card opens project');
  const bodyHtml = await page.innerHTML('main');
  ok(bodyHtml.includes('<strong>bold</strong>') && bodyHtml.includes('href="https://example.com"') && !bodyHtml.includes('javascript:'), 'rich text safe');
  await shot('06-live-project');
  await page.click('.crumb a'); ok(page.url() === B + '/work', 'breadcrumb back to work');
  await page.goto(B + '/services'); ok((await page.textContent('h1')) === 'New page', 'custom page live');
  // every link on every page resolves
  const seen = new Set(); const queue = ['/'];
  while (queue.length) {
    const p = queue.shift(); if (seen.has(p)) continue; seen.add(p);
    const r = await page.goto(B + p); ok(r.status() === 200, `crawl ${p} → 200`);
    const hrefs = await page.$$eval('a[href^="/"]', (as) => as.map((a) => a.getAttribute('href').split('#')[0]));
    hrefs.forEach((hh) => { if (hh && !seen.has(hh) && !hh.startsWith('/admin')) queue.push(hh); });
  }
  await page.goto(B + '/'); await shot('07-live-home');

  // 10. contact form
  await page.goto(B + '/contact');
  await page.fill('input[name=name]', 'Visitor'); await page.fill('input[name=email]', 'v@example.com'); await page.fill('textarea[name=message]', 'Hello there, nice site!');
  await page.click('.b-contact button'); await page.waitForLoadState();
  ok(page.url().includes('error=1'), 'form submitted too fast is rejected (time trap)');
  await page.waitForTimeout(3200);
  await page.fill('input[name=name]', 'Visitor'); await page.fill('input[name=email]', 'v@example.com'); await page.fill('textarea[name=message]', 'Hello there, nice site!');
  await page.waitForTimeout(3200);
  await page.click('.b-contact button'); await page.waitForLoadState();
  ok(page.url().includes('sent=1') && (await page.textContent('.form-status')).includes('Thanks'), 'contact form sends');
  await shot('08-contact-sent');
  // honeypot
  const hp = await page.evaluate(async () => {
    const t = document.querySelector('input[name=_t]').value;
    await new Promise((r) => setTimeout(r, 3100));
    const r = await fetch('/contact', { method: 'POST', body: new URLSearchParams({ _t: t, _return: '/contact', website: 'spam', name: 'Bot', email: 'b@b.co', message: 'buy stuff now please' }), redirect: 'manual' });
    return r.type;
  });

  // 11. messages in editor
  await page.goto(B + '/admin/manage'); await page.waitForSelector('.topbar');
  ok((await page.textContent('.side .badge')) === '1', 'unread badge = 1 (honeypot not stored)');
  await page.click('.side button:has-text("Messages")'); await page.waitForSelector('.message');
  ok((await page.$$('.message')).length === 1, 'one message in inbox');
  await page.click('.message button:has-text("Mark read")');
  await page.waitForFunction(() => !document.querySelector('.side .badge'));
  ok(true, 'mark read clears badge');

  // 12. CSRF + origin checks
  const sec = await page.evaluate(async () => {
    const a = await fetch('/admin/api/publish', { method: 'POST' });
    const b = await fetch('/admin/api/publish', { method: 'POST', headers: { 'X-CSRF-Token': 'wrong' } });
    return [a.status, b.status];
  });
  ok(sec[0] === 403 && sec[1] === 403, 'API without/with wrong CSRF token → 403');
  const xo = await ctx.request.post(B + '/admin/api/publish', { headers: { 'X-CSRF-Token': csrf, Origin: 'https://evil.example' } });
  ok(xo.status() === 403, 'cross-origin request → 403');

  // 13. versions
  await page.click('.side button:has-text("Site settings")');
  await page.fill('.field:has-text("Tagline") input', 'Changed tagline');
  await page.waitForFunction(() => document.querySelector('.status').textContent.includes('unpublished'));
  await page.click('.side button:has-text("Versions")');
  await page.click('button:has-text("Discard draft changes")'); await page.click('.modal button:has-text("Discard")');
  await page.waitForFunction(() => document.querySelector('.status').textContent.includes('live'));
  ok(true, 'discard draft resets to live');
  ok((await page.$$('.panel .row-item')).length === 1, 'one published version listed');
  await shot('09-versions');

  // 14. logout, wrong password, rate limit
  await page.click('button:has-text("Sign out")'); await page.waitForURL('**/admin/login');
  const r401 = await ctx.request.get(B + '/admin/api/site'); ok(r401.status() === 401, 'API locked after sign out');
  let last;
  for (let i = 0; i < 6; i++) { await page.fill('input[name=password]', 'wrong-password-' + i); await page.click('button[type=submit]'); last = await page.textContent('.alert'); }
  ok(last.includes('Too many'), 'login rate-limited after 5 failures: ' + last);

  // 15. mobile nav
  const m = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true });
  const mp = await m.newPage(); wire(mp);
  await mp.goto(B + '/');
  ok(!(await mp.isVisible('#nav-list')), 'mobile: menu collapsed');
  await mp.click('.nav-toggle'); ok(await mp.isVisible('#nav-list'), 'mobile: menu opens');
  await mp.screenshot({ path: path.join(OUT, '10-mobile.png'), fullPage: true });
  await mp.click('#nav-list a:has-text("About")'); ok(mp.url() === B + '/about', 'mobile: nav link works');

  console.log('\nConsole errors/warnings:', errors.length ? errors : 'none');
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
process.on('exit', () => { if (fails) process.exitCode = 1; });
