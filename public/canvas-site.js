// Behaviour for pages made on the grid: entrance motion, scroll speed, autoplaying video,
// hover previews and the lightbox. No dependencies and no network requests of its own.
(function () {
  'use strict';
  var root = document.documentElement;
  var all = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };
  var still = window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.classList.contains('motion-none');

  // A skipped page transition is normal, not an error.
  window.addEventListener('unhandledrejection', function (e) {
    if (e.reason && /Transition was (aborted|skipped)/i.test(String(e.reason.message || ''))) e.preventDefault();
  });

  // ---- entrance ----
  var anim = all('[data-anim]');
  if (!still && 'IntersectionObserver' in window) {
    anim.forEach(function (el) { el.style.setProperty('--delay', (Number(el.getAttribute('data-delay')) || 0) + 'ms'); });
    root.classList.add('js');
    var io = new IntersectionObserver(function (list) {
      list.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('on'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -6% 0px' });
    anim.forEach(function (el) { io.observe(el); });
    // items inside the bottom 6% of a page can never cross that line, so reveal everything at the end
    window.addEventListener('scroll', function () {
      if (window.innerHeight + window.scrollY >= root.scrollHeight - 4) anim.forEach(function (el) { el.classList.add('on'); });
    }, { passive: true });
  }

  // ---- scroll speed: negative drifts slower than the page, positive faster ----
  var movers = still ? [] : all('[data-speed]').map(function (el) { return { el: el, k: Number(el.getAttribute('data-speed')) / 100 }; });
  if (movers.length) {
    var queued = false;
    var move = function () {
      queued = false;
      var phone = window.innerWidth < 640;
      movers.forEach(function (m) {
        if (phone) { m.el.style.translate = ''; return; }
        var top = m.el.offsetTop + m.el.offsetHeight / 2;
        // items on the first screen start exactly where they were placed
        var from = Math.max(0, top - window.innerHeight / 2);
        m.el.style.translate = '0 ' + ((window.scrollY - from) * -m.k).toFixed(1) + 'px';
      });
    };
    var ask = function () { if (!queued) { queued = true; requestAnimationFrame(move); } };
    window.addEventListener('scroll', ask, { passive: true });
    window.addEventListener('resize', ask);
    move();
  }

  // ---- background video: plays only while visible ----
  var vids = all('video[data-auto]');
  vids.forEach(function (v) {
    v.muted = true;
    if (still) { v.controls = true; return; }
    if (!('IntersectionObserver' in window)) { v.play().catch(function () {}); return; }
    new IntersectionObserver(function (list) {
      if (list[list.length - 1].isIntersecting) v.play().catch(function () { v.controls = true; }); else v.pause();
    }).observe(v);
  });

  // ---- hover preview ----
  var peeks = all('[data-peek]');
  if (peeks.length && window.matchMedia('(hover: hover)').matches) {
    var box = document.createElement('div'); box.className = 'peek'; box.setAttribute('aria-hidden', 'true');
    var pic = document.createElement('img'); pic.alt = ''; box.append(pic); document.body.append(box);
    peeks.forEach(function (el) {
      el.addEventListener('pointerenter', function () { pic.src = el.getAttribute('data-peek'); box.classList.add('on'); });
      el.addEventListener('pointerleave', function () { box.classList.remove('on'); });
      el.addEventListener('pointermove', function (e) {
        var w = box.offsetWidth; var h = box.offsetHeight;
        var x = e.clientX + 24 + w > window.innerWidth ? e.clientX - 24 - w : e.clientX + 24;
        var y = Math.min(Math.max(8, e.clientY - h / 2), window.innerHeight - h - 8);
        box.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      });
    });
  }

  // ---- lightbox ----
  var links = all('a.lb');
  if (links.length && typeof HTMLDialogElement === 'function') {
    var dlg = document.createElement('dialog'); dlg.className = 'lightbox'; dlg.setAttribute('aria-label', 'Image viewer');
    var big = document.createElement('img'); dlg.append(big); document.body.append(dlg);
    var at = 0;
    var show = function (i) { at = (i + links.length) % links.length; big.src = links[at].href; big.alt = links[at].getAttribute('data-alt') || ''; };
    links.forEach(function (a, i) { a.addEventListener('click', function (e) { e.preventDefault(); show(i); dlg.showModal(); }); });
    dlg.addEventListener('click', function () { dlg.close(); });
    dlg.addEventListener('keydown', function (e) { if (e.key === 'ArrowRight') show(at + 1); if (e.key === 'ArrowLeft') show(at - 1); });
  }
})();
