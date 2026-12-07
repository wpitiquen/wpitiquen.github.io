// Public-site behaviour: mobile menu, scroll-reveal motion, staggered grids, masthead parallax,
// project category filter and an accessible lightbox. No dependencies, no network requests.
// New components can hook in by looking for their [data-block="type"] elements.
(function () {
  'use strict';
  var doc = document.documentElement;
  doc.classList.add('js');
  var body = document.body;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var motionOn = !reduce && !body.classList.contains('motion-none');

  // ---- page transitions: a skipped transition (e.g. after a form post) is normal, not an error ----
  var quiet = function (vt) {
    if (!vt) return;
    ['ready', 'finished', 'updateCallbackDone'].forEach(function (k) { if (vt[k] && vt[k].catch) vt[k].catch(function () {}); });
  };
  window.addEventListener('pagereveal', function (e) { quiet(e.viewTransition); });
  window.addEventListener('pageswap', function (e) { quiet(e.viewTransition); });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    if (r && /Transition was (aborted|skipped)/i.test(String(r.message || ''))) e.preventDefault();
  });

  // ---- mobile menu ----
  var nav = document.querySelector('.site-nav');
  var btn = nav && nav.querySelector('.nav-toggle');
  if (btn) {
    btn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      btn.setAttribute('aria-expanded', String(open));
    });
  }

  // ---- stagger indexes (set through CSSOM, which the Content-Security-Policy allows) ----
  document.querySelectorAll('[data-i]').forEach(function (el) { el.style.setProperty('--i', el.getAttribute('data-i')); });

  // ---- scroll reveal ----
  var items = Array.prototype.slice.call(document.querySelectorAll('[data-anim]'));
  if (!motionOn || !('IntersectionObserver' in window)) {
    items.forEach(function (el) { el.classList.add('in'); });
  } else {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    items.forEach(function (el, n) {
      // blocks already on screen at load come in one after another
      var r = el.getBoundingClientRect();
      if (r.top < window.innerHeight) el.style.setProperty('--delay', Math.min(n, 6) * 90 + 'ms');
      io.observe(el);
    });
    // safety net: never leave content hidden (e.g. printing, odd viewports)
    window.addEventListener('beforeprint', function () { items.forEach(function (el) { el.classList.add('in'); }); });
  }

  // ---- masthead parallax ----
  var para = Array.prototype.slice.call(document.querySelectorAll('.b-masthead.parallax .mh-bg img'));
  if (motionOn && para.length) {
    var ticking = false;
    var update = function () {
      ticking = false;
      para.forEach(function (img) {
        var box = img.parentNode.getBoundingClientRect();
        if (box.bottom < 0 || box.top > window.innerHeight) return;
        var shift = (box.top / window.innerHeight) * -60;
        img.style.transform = 'translate3d(0,' + shift.toFixed(1) + 'px,0)';
      });
    };
    window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
    update();
  }

  // ---- project category filter ----
  document.querySelectorAll('.grid-filter').forEach(function (bar) {
    var grid = bar.nextElementSibling;
    bar.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-filter]');
      if (!b) return;
      var f = b.getAttribute('data-filter');
      bar.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      var swap = function () {
        grid.querySelectorAll('.card').forEach(function (c) { c.hidden = !!f && c.getAttribute('data-category') !== f; });
      };
      if (motionOn && document.startViewTransition) document.startViewTransition(swap); else swap();
    });
  });

  // ---- lightbox ----
  var links = Array.prototype.slice.call(document.querySelectorAll('a.lb'));
  if (links.length && typeof HTMLDialogElement === 'function') {
    var dlg = document.createElement('dialog');
    dlg.className = 'lightbox';
    dlg.setAttribute('aria-label', 'Image viewer');
    var img = document.createElement('img');
    var close = mk('lb-close', '×', 'Close');
    var prev = mk('lb-prev', '‹', 'Previous image');
    var next = mk('lb-next', '›', 'Next image');
    var count = document.createElement('p');
    count.className = 'lb-count';
    dlg.append(img, close, prev, next, count);
    body.append(dlg);
    var group = []; var idx = 0;
    var show = function (i) {
      idx = (i + group.length) % group.length;
      img.src = group[idx].getAttribute('href');
      img.alt = group[idx].getAttribute('data-alt') || '';
      count.textContent = group.length > 1 ? (idx + 1) + ' / ' + group.length : '';
      prev.hidden = next.hidden = group.length < 2;
    };
    links.forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        var holder = a.closest('.b-gallery');
        group = holder ? Array.prototype.slice.call(holder.querySelectorAll('a.lb')) : [a];
        show(group.indexOf(a));
        dlg.showModal();
      });
    });
    close.addEventListener('click', function () { dlg.close(); });
    prev.addEventListener('click', function () { show(idx - 1); });
    next.addEventListener('click', function () { show(idx + 1); });
    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') show(idx - 1);
      if (e.key === 'ArrowRight') show(idx + 1);
    });
  }
  function mk(cls, text, label) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = cls; b.textContent = text; b.setAttribute('aria-label', label);
    return b;
  }
})();
