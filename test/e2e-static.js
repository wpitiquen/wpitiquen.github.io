// End-to-end test of the GitHub Pages flow: edit in the editor, publish, build static, browse the static site.
// Usage: STARTER=off DATA_DIR=$(mktemp -d) SITE_DATA_DIR=/tmp/sd PORT=3101 node server.js > /tmp/server2.log &
//        node test/e2e-static.js   (needs playwright; set CHROME_PATH to use an installed Chrome)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const F = (n) => path.join(__dirname, 'fixtures', n);
const OUT = process.env.SHOTS_DIR || require('os').tmpdir();
const B = process.env.BASE_URL || 'http://127.0.0.1:3101';
const LOG = process.env.SERVER_LOG || '/tmp/server2.log';
const SD = process.env.SITE_DATA_DIR || '/tmp/sd';
const PW = 'a-very-long-test-password';
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('✗ FAIL:', m); } else console.log('✓', m); };

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  const wire = (p) => {
    p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`${p.url()} :: ${m.text()}`); });
    p.on('pageerror', (e) => errors.push(`${p.url()} :: PAGEERROR ${e.message}`));
  };
  const page = await ctx.newPage(); wire(page);
  const shot = (n, p = page) => p.screenshot({ path: path.join(OUT, `${n}.png`), fullPage: true });
  const settle = () => page.waitForFunction(() => { const s = document.querySelector('.status').textContent; return !s.includes('Saving'); });

  // setup
  await page.goto(B + '/admin');
  const code = fs.readFileSync(LOG, 'utf8').match(/setup code: ([A-F0-9]+)/)[1];
  await page.fill('input[name=code]', code); await page.fill('input[name=password]', PW); await page.fill('input[name=confirm]', PW);
  await page.click('button[type=submit]'); await page.waitForSelector('.stage'); await page.goto(B + '/admin/manage'); await page.waitForSelector('.topbar');

  // media
  await page.click('.side button:has-text("Media")');
  await page.setInputFiles('input[type=file]', [F('g0.png'), F('g1.png'), F('g2.png')]);
  await page.waitForFunction(() => document.querySelectorAll('.media-grid img').length === 3);
  ok(true, 'uploaded 3 images at once');

  // settings
  await page.click('.side button:has-text("Site settings")');
  await page.fill('.field:has-text("Site title") input', 'Studio Test');
  ok((await page.textContent('#contact-form-setup .pill')).includes('Off'), 'contact form setup card shows Off');
  await page.fill('#contact-form-setup input', 'http://bad');
  ok((await page.textContent('#contact-form-setup .pill')) === 'Not valid yet', 'non-https form address flagged');
  await page.fill('#contact-form-setup input', 'https://formspree.io/f/testform1');
  ok((await page.textContent('#contact-form-setup .pill')) === 'On after you publish', 'form address accepted');
  await page.fill('#domain-setup input', 'https://MyName.Design/');
  await page.press('#domain-setup input', 'Tab');
  ok((await page.inputValue('#domain-setup input')) === 'myname.design', 'domain normalised');
  ok((await page.$$('#domain-setup .dns-table tbody tr')).length === 9, 'DNS records listed for root domain');
  await page.screenshot({ path: path.join(OUT, 's0-settings.png') });
  await page.fill('#domain-setup input', ''); // keep sub-path build for the rest of this test

  // design
  await page.click('.side button:has-text("Design")');
  await page.selectOption('.field:has-text("Menu layout") select', 'sidebar');
  await page.selectOption('.field:has-text("Title display") select', 'overlay');
  await page.selectOption('.field:has-text("Amount of motion") select', 'expressive');

  // home: masthead + marquee + gallery
  await page.click('.side button:has-text("Pages")');
  await page.click('.row-item:has-text("Home") button:has-text("Edit")');
  await page.click('.add-block button:has-text("+ Masthead")');
  const mh = page.locator('.block-card').last();
  await mh.locator('.field:has(.label:text-is("Title")) input').fill('Design that moves');
  await mh.locator('.field:has-text("Intro text") textarea').fill('Graphic design and web development. See [work](/work).');
  await mh.locator('.field:has-text("Height") select').selectOption('tall');
  await mh.locator('button[aria-label="Move block up"]').click();
  await page.click('.add-block button:has-text("+ Moving text")');
  await page.locator('.block-card').last().locator('.field:has-text("Text") input').first().fill('Available for freelance work');
  await page.click('.add-block button:has-text("+ Photo grid")');
  const g = page.locator('.block-card').last();
  for (let i = 0; i < 3; i++) { await g.locator('button:has-text("+ Add image")').click(); await page.locator('.pick-btn').nth(i).click(); await page.waitForSelector('.modal-back', { state: 'detached' }); }
  ok((await g.locator('.ml-items li').count()) === 3, 'photo grid has 3 images');
  await g.locator('.ml-items input').first().fill('Grey test swatch');
  await shot('s1-editor-home');

  // projects with categories
  for (const [title, cat, img] of [['Alpha', 'Branding', 0], ['Beta', 'Web', 1], ['Gamma', 'Branding', 2]]) {
    await page.click('.side button:has-text("Projects")');
    await page.click('button:has-text("+ New project")');
    await page.fill('.field:has-text("Title") input', title);
    await page.fill('.field:has-text("URL") input', title.toLowerCase()); await page.press('.field:has-text("URL") input', 'Tab');
    await page.fill('.field:has-text("Category") input', cat);
    await page.uncheck('label.check:has-text("Hidden") input');
    await page.click('.media-field button:has-text("Choose image")'); await page.locator('.pick-btn').nth(img).click();
    await page.waitForSelector('.media-field img.thumb');
  }
  // work page: enable filter
  await page.click('.side button:has-text("Pages")');
  await page.click('.row-item:has-text("Work") button:has-text("Edit")');
  await page.locator('.block-card:has-text("Project grid") label.check:has-text("filter") input').check();
  await settle();

  // publish
  await page.click('.topbar button:has-text("Publish")'); await page.click('.modal button:has-text("Publish")');
  await page.waitForFunction(() => document.querySelector('.status').textContent.includes('live'));
  const pub = JSON.parse(fs.readFileSync(path.join(SD, 'published.json'), 'utf8'));
  ok(pub.content.projects.length === 3 && fs.readdirSync(path.join(SD, 'media')).filter((f) => !f.startsWith('.')).length === 3, 'publish exported content + 3 used images to site-data');
  ok(!fs.existsSync(path.join(SD, 'auth.json')) && !fs.existsSync(path.join(SD, 'messages.json')), 'no secrets in site-data');

  // build static site under a sub-path, like https://user.github.io/portfolio/
  fs.rmSync('/tmp/static-root', { recursive: true, force: true });
  console.log(execFileSync('node', [path.join(__dirname, '..', 'scripts', 'build.js'), '--src', SD, '--out', '/tmp/static-root/portfolio', '--base', '/portfolio']).toString().trim());
  const srv = spawn('python3', ['-m', 'http.server', '3200', '--bind', '127.0.0.1', '--directory', '/tmp/static-root'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const S = 'http://127.0.0.1:3200/portfolio/';

  try {
    await page.goto(S);
    await page.waitForTimeout(1500);
    ok((await page.textContent('.mh-title')).replace(/\s+/g, ' ').trim() === 'Design that moves', 'static home masthead');
    ok(await page.$eval('.b-masthead', (el) => el.closest('[data-anim]').classList.contains('in')), 'masthead revealed (motion ran)');
    ok((await page.$$('.b-marquee')).length === 1, 'moving text present');
    ok(await page.$eval('.mh-text a', (a) => a.getAttribute('href')) === '/portfolio/work', 'text link rewritten to /portfolio/work');
    await shot('s2-static-home');
    // scroll to gallery, check reveal + lightbox
    await page.locator('.b-gallery').scrollIntoViewIfNeeded(); await page.waitForTimeout(1600);
    ok(await page.$eval('.b-gallery', (el) => el.closest('[data-anim]').classList.contains('in')), 'gallery revealed on scroll');
    await page.locator('.b-gallery a.lb').first().click();
    ok(await page.isVisible('dialog.lightbox'), 'lightbox opens');
    ok((await page.textContent('.lb-count')) === '1 / 3', 'lightbox shows 1 / 3');
    ok((await page.getAttribute('dialog.lightbox img', 'alt')) === 'Grey test swatch', 'lightbox uses alt text');
    await page.keyboard.press('ArrowRight'); ok((await page.textContent('.lb-count')) === '2 / 3', 'arrow key → next image');
    await shot('s3-lightbox');
    await page.keyboard.press('Escape'); ok(!(await page.isVisible('dialog.lightbox')), 'Esc closes lightbox');

    // work page filter
    await page.click('.site-nav a:has-text("Work")'); await page.waitForLoadState();
    ok(page.url() === S + 'work/', 'nav → /portfolio/work/');
    await page.waitForTimeout(1500);
    ok((await page.$$('.card:not([hidden])')).length === 3, '3 projects shown');
    await page.click('.grid-filter button:has-text("Web")'); await page.waitForTimeout(600);
    ok((await page.$$('.card:not([hidden])')).length === 1, 'filter "Web" → 1 project');
    await page.click('.grid-filter button:has-text("All")'); await page.waitForTimeout(600);
    await page.hover('.card a'); await page.waitForTimeout(700);
    await shot('s4-static-work');
    await page.click('.card a:has-text("Alpha")'); await page.waitForLoadState();
    ok(page.url() === S + 'work/alpha/', 'card → project page');
    ok((await page.$$eval('.more .card-title', (e) => e.map((x) => x.textContent)))[0] === 'Gamma', '"More projects" lists same category first');
    await shot('s5-static-project');

    // contact page: form posts to the configured form service, with its honeypot field
    await page.goto(S + 'contact/');
    ok((await page.getAttribute('form.b-contact', 'action')) === 'https://formspree.io/f/testform1', 'static contact form posts to form service');
    ok(!!(await page.$('input[name=_gotcha]')) && !(await page.$('input[name=_t]')), 'form service honeypot present, no server token');
    const csp = await page.getAttribute('meta[http-equiv="Content-Security-Policy"]', 'content');
    ok(csp.includes("form-action 'self' https://formspree.io"), 'CSP allows posting only to the form service');

    // crawl every internal link
    const seen = new Set(); const q = [S];
    while (q.length) {
      const u = q.shift(); if (seen.has(u)) continue; seen.add(u);
      const r = await page.goto(u); ok(r.status() === 200, `crawl ${u.replace(S, '/')} → 200`);
      const hrefs = await page.$$eval('a[href^="/"]', (as) => as.map((a) => a.href.split('#')[0]));
      hrefs.forEach((h) => { if (h.startsWith(S) && !seen.has(h)) q.push(h); });
      const assets = await page.$$eval('img[src], link[href], script[src]', (els) => els.map((e) => e.src || e.href));
      for (const a of assets.filter((x) => x.startsWith('http'))) { if (!seen.has(a)) { seen.add(a); const rr = await ctx.request.get(a); if (rr.status() !== 200) ok(false, `asset ${a} → ${rr.status()}`); } }
    }

    // mobile + reduced motion
    const m = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, reducedMotion: 'reduce' });
    const mp = await m.newPage(); wire(mp);
    await mp.goto(S); await mp.waitForTimeout(300);
    ok(await mp.$eval('.b-gallery li', (el) => getComputedStyle(el).opacity === '1'), 'reduced motion: content visible immediately');
    await mp.click('.nav-toggle'); ok(await mp.isVisible('#nav-list'), 'mobile menu opens');
    await shot('s6-mobile', mp);
  } finally { srv.kill(); }

  console.log('\nConsole errors/warnings:', errors.length ? errors : 'none');
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  await browser.close();
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.error(e); process.exit(1); });
