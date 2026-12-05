/* ==========================================================================
   script.js — gallery engine
   Reads settings + list from data.js (GALLERY_CONFIG, GALLERY_DATA).
   You normally never need to edit this file.

   Memory strategy
   • Only the current page (max `pageSize` cards) exists in the DOM.
   • An image's `src` is set only when its card is near the viewport
     (lazy loading) and removed again once it is far away (virtualization).
   • Changing page removes every card and clears every `src`, so the
     previous page's images can be freed by the browser.
   • The full-size photo is requested only while the viewer is open.
   ========================================================================== */

(function () {
  'use strict';

  /* ---------- Settings ---------- */

  var CFG = window.GALLERY_CONFIG || {};
  var TITLE = (CFG.title && String(CFG.title).trim()) || 'Gallery';
  var BASE = String(CFG.baseUrl || '');
  if (BASE && BASE.charAt(BASE.length - 1) !== '/') BASE += '/';
  var PAGE_SIZE = Math.max(1, parseInt(CFG.pageSize, 10) || 50);

  var LOAD_MARGIN = '600px 0px';     // start loading this far before a card appears
  var UNLOAD_MARGIN = '2400px 0px';  // release a photo once it is this far away
  var PAGER_FULL_LIMIT = 30;         // show every page number up to this many pages

  var IMAGE_RE = /\.(jpe?g|png|webp|gif|avif)$/i;
  var VIDEO_RE = /\.(mp4|m4v|mov|webm|mkv|avi)$/i;
  var HAS_IO = 'IntersectionObserver' in window;

  /* ---------- Elements ---------- */

  var $ = function (id) { return document.getElementById(id); };
  var grid = $('grid'), pager = $('pager'), metaEl = $('meta'), emptyEl = $('empty');
  var lb = $('lightbox'), lbStage = $('lbStage'), lbImg = $('lbImg'), lbSpinner = $('lbSpinner');
  var lbError = $('lbError'), lbCount = $('lbCount');
  var lbClose = $('lbClose'), lbPrev = $('lbPrev'), lbNext = $('lbNext');

  /* ---------- Parse the list ---------- */

  function isBlank(s) {
    return !s.replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, '');
  }

  function parse(text) {
    var items = [];
    var name = null;
    var group = 0;
    var skipped = 0;
    String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).forEach(function (raw) {
      if (isBlank(raw)) return;
      var line = raw.trim();
      if (IMAGE_RE.test(line)) {
        items.push({ file: line, name: name, group: group });
      } else if (VIDEO_RE.test(line)) {
        skipped++;
      } else {
        name = line;   // a new name: shown exactly as typed
        group++;
      }
    });
    return { items: items, skipped: skipped };
  }

  var parsed = parse(window.GALLERY_DATA);
  var items = parsed.items;
  var total = items.length;
  var totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  if (parsed.skipped && window.console) {
    console.info('[gallery] Skipped ' + parsed.skipped + ' video file(s); this page only shows images.');
  }

  function linkFor(file) { return BASE + encodeURIComponent(file); }
  function imageFor(file) { return linkFor(file) + '?raw=true'; }  // GitHub blob page -> raw image

  /* ---------- Page state ---------- */

  var currentPage = 0;
  var view = [];            // items on the current page
  var loadIO = null, unloadIO = null;

  function pageFromHash() {
    var m = /page=(\d+)/.exec(location.hash);
    var n = m ? parseInt(m[1], 10) : 1;
    if (!(n >= 1)) n = 1;
    return Math.min(n, totalPages);
  }

  /* ---------- Lazy loading + virtualization ---------- */

  function loadCard(card) {
    var img = card.firstElementChild;
    if (!img || img.getAttribute('src')) return;
    card.classList.remove('error');
    img.src = card.dataset.src;
  }

  function unloadCard(card) {
    var img = card.firstElementChild;
    if (!img || !img.getAttribute('src')) return;
    img.removeAttribute('src');
    card.classList.remove('loaded', 'error');
  }

  function startObservers(cards) {
    if (!HAS_IO) {                       // very old browsers: native lazy loading
      cards.forEach(function (c) {
        c.firstElementChild.loading = 'lazy';
        loadCard(c);
      });
      return;
    }
    loadIO = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) loadCard(e.target); });
    }, { rootMargin: LOAD_MARGIN });

    unloadIO = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (!e.isIntersecting) unloadCard(e.target); });
    }, { rootMargin: UNLOAD_MARGIN });

    cards.forEach(function (c) { loadIO.observe(c); unloadIO.observe(c); });
  }

  // `load` and `error` do not bubble, so listen in the capture phase once.
  grid.addEventListener('load', function (e) {
    var card = e.target.parentNode;
    if (card && card.classList) card.classList.add('loaded');
  }, true);

  grid.addEventListener('error', function (e) {
    var img = e.target;
    if (img.tagName !== 'IMG' || !img.getAttribute('src')) return;
    img.parentNode.classList.add('error');
  }, true);

  /* ---------- Render a page ---------- */

  function teardown() {
    closeLightbox(true);
    if (loadIO) { loadIO.disconnect(); loadIO = null; }
    if (unloadIO) { unloadIO.disconnect(); unloadIO = null; }
    var imgs = grid.getElementsByTagName('img');
    for (var i = 0; i < imgs.length; i++) imgs[i].removeAttribute('src');
    grid.textContent = '';
    view = [];
  }

  function renderPage(page, scrollTop) {
    teardown();
    currentPage = page;
    grid.setAttribute('aria-busy', 'true');

    var start = (page - 1) * PAGE_SIZE;
    var slice = items.slice(start, start + PAGE_SIZE);
    var frag = document.createDocumentFragment();
    var cards = [];
    var lastGroup = -1;

    slice.forEach(function (it, i) {
      if (it.name && it.group !== lastGroup) {
        var h = document.createElement('h2');
        h.className = 'group';
        h.textContent = it.name;
        frag.appendChild(h);
      }
      lastGroup = it.group;

      var n = start + i + 1;
      var alt = it.name ? it.name : 'Photo ' + n;

      var a = document.createElement('a');
      a.className = 'card';
      a.href = linkFor(it.file);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.dataset.i = String(i);
      a.dataset.src = imageFor(it.file);
      a.setAttribute('aria-label', 'Open photo ' + n + (it.name ? ', ' + it.name : ''));

      var img = document.createElement('img');
      img.alt = alt;
      img.decoding = 'async';
      img.draggable = false;
      a.appendChild(img);

      frag.appendChild(a);
      cards.push(a);
      view.push({ url: imageFor(it.file), alt: alt, n: n });
    });

    grid.appendChild(frag);
    grid.setAttribute('aria-busy', 'false');
    emptyEl.hidden = total > 0;

    startObservers(cards);
    renderPager();
    renderMeta();
    if (scrollTop) window.scrollTo(0, 0);
  }

  function renderMeta() {
    if (!total) { metaEl.textContent = ''; return; }
    metaEl.textContent = total + (total === 1 ? ' photo' : ' photos') +
      (totalPages > 1 ? ', page ' + currentPage + ' of ' + totalPages : '');
  }

  /* ---------- Pagination (direct access to any page) ---------- */

  function pageList() {
    var list = [], i;
    if (totalPages <= PAGER_FULL_LIMIT) {
      for (i = 1; i <= totalPages; i++) list.push(i);
      return list;
    }
    var keep = {};
    keep[1] = keep[totalPages] = true;
    for (i = currentPage - 2; i <= currentPage + 2; i++) if (i >= 1 && i <= totalPages) keep[i] = true;
    var last = 0;
    for (i = 1; i <= totalPages; i++) {
      if (!keep[i]) continue;
      if (last && i - last > 1) list.push(0);   // 0 = gap
      list.push(i);
      last = i;
    }
    return list;
  }

  function renderPager() {
    if (totalPages <= 1) { pager.hidden = true; pager.textContent = ''; return; }
    var hadFocus = pager.contains(document.activeElement);
    var frag = document.createDocumentFragment();
    var currentLink = null;

    pageList().forEach(function (p) {
      if (p === 0) {
        var gap = document.createElement('span');
        gap.textContent = '…';
        gap.setAttribute('aria-hidden', 'true');
        frag.appendChild(gap);
        return;
      }
      var a = document.createElement('a');
      a.href = '#page=' + p;
      a.textContent = String(p);
      a.setAttribute('aria-label', 'Page ' + p);
      if (p === currentPage) { a.setAttribute('aria-current', 'page'); currentLink = a; }
      frag.appendChild(a);
    });

    pager.textContent = '';
    pager.appendChild(frag);
    pager.hidden = false;
    if (hadFocus && currentLink) currentLink.focus({ preventScroll: true });
  }

  /* ---------- Lightbox ---------- */

  var lbIndex = -1;
  var lbOpen = false;
  var lastFocus = null;

  function showInLightbox(i) {
    var it = view[i];
    if (!it) return;
    lbIndex = i;
    lbImg.classList.remove('ready');
    lbError.hidden = true;
    lbSpinner.classList.remove('off');
    lbImg.alt = it.alt;
    lbImg.src = it.url;
    lbCount.textContent = (i + 1) + ' / ' + view.length;
    lbPrev.disabled = i === 0;
    lbNext.disabled = i === view.length - 1;
  }

  function openLightbox(i) {
    if (!view[i]) return;
    lastFocus = document.activeElement;
    lbOpen = true;
    lb.hidden = false;
    document.documentElement.classList.add('lb-open');
    showInLightbox(i);
    lbClose.focus({ preventScroll: true });
  }

  function closeLightbox(silent) {
    if (!lbOpen) return;
    lbOpen = false;
    lb.hidden = true;
    lbImg.removeAttribute('src');          // free the full-size photo
    lbImg.classList.remove('ready');
    document.documentElement.classList.remove('lb-open');
    lbIndex = -1;
    if (!silent && lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    lastFocus = null;
  }

  function step(d) {
    var next = lbIndex + d;
    if (next >= 0 && next < view.length) showInLightbox(next);
  }

  lbImg.addEventListener('load', function () {
    if (!lbOpen) return;
    lbSpinner.classList.add('off');
    lbImg.classList.add('ready');
  });

  lbImg.addEventListener('error', function () {
    if (!lbOpen || !lbImg.getAttribute('src')) return;
    lbSpinner.classList.add('off');
    lbError.hidden = false;
  });

  lbClose.addEventListener('click', function () { closeLightbox(); });
  lbPrev.addEventListener('click', function () { step(-1); });
  lbNext.addEventListener('click', function () { step(1); });

  lbStage.addEventListener('click', function (e) {
    if (e.target !== lbImg) closeLightbox();   // click on the dark backdrop closes
  });

  document.addEventListener('keydown', function (e) {
    if (!lbOpen) return;
    if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    else if (e.key === 'Tab') {                // keep focus inside the viewer
      var f = [lbClose, lbPrev, lbNext].filter(function (b) { return !b.disabled; });
      var idx = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(idx + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  });

  // Swipe left/right on touch screens
  var tx = 0, ty = 0;
  lb.addEventListener('touchstart', function (e) {
    if (e.touches.length !== 1) return;
    tx = e.touches[0].clientX;
    ty = e.touches[0].clientY;
  }, { passive: true });

  lb.addEventListener('touchend', function (e) {
    if (!e.changedTouches.length) return;
    var dx = e.changedTouches[0].clientX - tx;
    var dy = e.changedTouches[0].clientY - ty;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
  }, { passive: true });

  // Open on click (Ctrl/Cmd/middle click still follows the real link)
  grid.addEventListener('click', function (e) {
    var card = e.target.closest ? e.target.closest('.card') : null;
    if (!card) return;
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openLightbox(parseInt(card.dataset.i, 10));
  });

  /* ---------- Start ---------- */

  document.title = TITLE;
  $('title').textContent = TITLE;

  window.addEventListener('hashchange', function () {
    var p = pageFromHash();
    if (p !== currentPage) renderPage(p, true);
  });

  renderPage(pageFromHash(), false);
})();
