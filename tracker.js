// Tap/scroll/screen tracking for ux-live-testing prototypes.
//
// One copy of this logic serves two cases:
//
// 1. Prototypes inside this repo (same origin as play.html/watch.html).
//    play.html and watch.html load this file themselves and reach into the
//    prototype's iframe directly (`__uxlt.instrument(win, ...)`), so those
//    prototypes need no changes at all.
//
// 2. Prototypes hosted anywhere else (another GitHub Pages repo, Netlify,
//    a Figma Sites export...). The browser won't let play.html look inside
//    a page from another origin, so that page has to include this script
//    itself, on every page:
//
//      <script src="https://<where this repo is hosted>/tracker.js"></script>
//
//    When it sees it's framed by a page from another origin, it tracks the
//    page itself and sends events to the parent (play.html) with
//    postMessage, and accepts replay commands (tap, scroll) from the
//    parent (watch.html's live mirror and heatmap thumbnails).
//
//    If the page is opened on its own (not in an iframe), or by a parent on
//    the same origin (which instruments it directly, case 1), it does
//    nothing.
//
// What it reports:
// - events (taps, scrolls, screen changes), saved to the database for the
//   heatmap and stats. Taps carry the path of the tapped element, so the
//   mirror replays them on the same element even if its layout differs.
// - live state: the resulting value of state attributes (class, aria-*,
//   hidden, open, disabled, inline style), form values (checked, value) and
//   short text-only elements (counters, labels) whenever they change. Sent over a live channel only, never stored. The
//   mirror SETS these values rather than re-running the tap, so toggles,
//   chips, typing, sliders and transform-based carousels match the tester
//   even when replaying a tap alone would get them wrong.
(function () {
  if (window.__uxlt) return;

  var MSG = '__uxlt';

  // Scroll events are sent at most this often per scrolled element while
  // scrolling is ongoing, but the final resting position is always sent
  // (trailing edge) - dropping it is what used to leave the mirror a bit
  // off from where the tester actually stopped.
  var SCROLL_THROTTLE_MS = 100;
  // Safety net for scroll changes that fire no scroll event the tester
  // side catches in time (content above the fold expanding/collapsing,
  // momentum scrolling that only reports at the end on some mobile
  // browsers): every so often, re-check the positions of everything that
  // has scrolled and send any that changed since the last send.
  var SCROLL_HEARTBEAT_MS = 1000;
  // Live state changes are batched and sent at most this often, so an
  // animation that rewrites an inline style every frame costs a handful of
  // messages per second, not 60.
  var STATE_FLUSH_MS = 150;
  // Keep each live message well under Supabase's 256 KB broadcast limit
  // (free plan).
  var STATE_CHUNK_CHARS = 100000;
  var STATE_ATTRS = ['class', 'style', 'hidden', 'open', 'disabled',
    'aria-checked', 'aria-pressed', 'aria-selected', 'aria-expanded', 'aria-hidden', 'aria-current'];
  // Short text the prototype's own code writes ("3 selected", "12 km", a
  // price) is synced too, but only for elements holding nothing but text -
  // bigger structural changes (new list items, whole sections) are left to
  // the mirror re-running the tester's taps.
  var TEXT_MAX = 300;
  function textLeaf(el) {
    if (!el || el.nodeType !== 1 || el.firstElementChild) return false;
    var tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'TITLE') return false;
    return (el.textContent || '').length <= TEXT_MAX;
  }
  function isOurs(el) {
    return el.id === '__tapRippleStyle' || (el.classList && el.classList.contains('__tap-ripple'));
  }

  function instrument(win, opts) {
    var doc = win.document;
    if (!doc || doc.__uxltInstrumented) return;
    doc.__uxltInstrumented = true;

    var emit = opts.emit;
    var emitState = opts.emitState || function () {};
    var showTap = opts.showTap || function () { return false; };
    var fullUrl = !!opts.fullUrl;

    function locPath() {
      try {
        var l = win.location;
        var path = fullUrl ? l.origin + l.pathname : l.pathname;
        // A prototype uploaded from the dashboard is shown by upload.html
        // (?p=<name>, &f=<page>): those say which prototype and page this
        // is. Other query parameters (e.g. a restart's cache-buster) don't.
        if (/\/upload\.html$/.test(l.pathname)) {
          var q = new URLSearchParams(l.search);
          path += '?p=' + encodeURIComponent(q.get('p') || '') + (q.get('f') ? '&f=' + encodeURIComponent(q.get('f')) : '');
        }
        return path;
      } catch (e) { return ''; }
    }
    function locHash() {
      try { return win.location.hash; } catch (e) { return ''; }
    }

    ensureTapRippleStyle(doc);

    var lastRouteChangeAt = 0;
    var basePath = locPath();
    // `current` is what gets logged as screen_id (it can carry a
    // scroll-depth suffix on top of the real screen - see
    // updateScrollDepth() below); `screenBase` is the underlying real
    // screen with no such suffix.
    var screenBase = basePath;
    var current = screenBase;
    var scrollDepthBucket = 0;

    // target 'load' marks the nav sent when the page has just loaded fresh,
    // so the dashboard knows where the tester's current page state starts.
    function nav(id, target) {
      current = id;
      emit({ type: 'nav', screen_id: current, x: null, y: null, hit: null, target: target || null });
    }

    function updateScreen(target) {
      lastRouteChangeAt = Date.now();
      basePath = locPath();
      screenBase = basePath + locHash();
      scrollDepthBucket = 0;
      carouselBuckets = {};
      pendingDepth = { v: 0, h: {} };
      nav(screenBase, typeof target === 'string' ? target : null);
    }
    updateScreen('load');

    // SPA-style navigation that doesn't reload the page (pushState/
    // replaceState routers, hash routes).
    try {
      var pushState = win.history.pushState;
      var replaceState = win.history.replaceState;
      win.history.pushState = function () { pushState.apply(this, arguments); updateScreen(); };
      win.history.replaceState = function () { replaceState.apply(this, arguments); updateScreen(); };
      win.addEventListener('hashchange', updateScreen);
      win.addEventListener('popstate', updateScreen);
    } catch (e) {}

    // Fallback for prototypes that change "screens" by toggling DOM
    // visibility with plain JS - no URL or hash change at all. Fingerprints
    // which top-level elements are visible, which modals/dialogs are open
    // anywhere in the page, and which controls are in an "on" state
    // (standard ARIA state attributes and .active/.selected classes only -
    // deliberately narrow, so incidental class/style churn doesn't spam new
    // "screens"). Returning to a previously-seen combination reuses the
    // same screen id, so repeat visits still group together in the heatmap.
    function stateFingerprint() {
      try {
        var parts = [];
        Array.prototype.forEach.call(doc.body.children, function (el) {
          var style = win.getComputedStyle(el);
          if (style.display !== 'none' && style.visibility !== 'hidden' && !el.hidden) {
            parts.push(el.id || el.className || el.tagName);
          }
        });
        Array.prototype.forEach.call(doc.querySelectorAll('[role="dialog"],[aria-modal="true"],dialog[open]'), function (el) {
          var style = win.getComputedStyle(el);
          if (style.display !== 'none' && style.visibility !== 'hidden' && !el.hidden) {
            parts.push('modal:' + (el.id || el.className || el.tagName));
          }
        });
        Array.prototype.forEach.call(doc.querySelectorAll('[aria-pressed="true"],[aria-selected="true"],[aria-expanded="true"],[aria-checked="true"],.active,.selected'), function (el) {
          parts.push('on:' + (el.id || el.className || el.tagName));
        });
        return parts.join('|') || 'default';
      } catch (e) { return 'default'; }
    }
    var mutTimer = null;
    try {
      var mo = new (win.MutationObserver || MutationObserver)(function () {
        if (Date.now() - lastRouteChangeAt < 400) return;
        clearTimeout(mutTimer);
        mutTimer = setTimeout(function () {
          var candidate = basePath + '#state:' + stateFingerprint();
          if (candidate !== screenBase) {
            screenBase = candidate;
            scrollDepthBucket = 0;
            carouselBuckets = {};
            pendingDepth = { v: 0, h: {} };
            nav(screenBase);
          }
        }, 250);
      });
      mo.observe(doc.body, {
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'open', 'aria-pressed', 'aria-selected', 'aria-expanded', 'aria-checked', 'aria-modal'],
        subtree: true,
        childList: true
      });
    } catch (e) {}

    doc.addEventListener('click', function (e) {
      // Replayed taps (the mirror reproducing the tester's tap) must not
      // show up as taps of their own.
      if (e.__uxltReplay) return;
      var w = win.innerWidth || 1, h = win.innerHeight || 1;
      var hit = false, label = null;
      var el = e.target;
      var interactive = el && el.closest ? el.closest('a,button,input,select,textarea,[onclick],[role="button"],[tabindex]') : null;
      if (interactive) {
        hit = true;
        label = (interactive.getAttribute('aria-label') || interactive.getAttribute('title') ||
          (interactive.textContent || '').trim() || interactive.tagName.toLowerCase()).slice(0, 60);
      }
      var sel = '';
      if (el && el.nodeType === 1 && el.getBoundingClientRect) {
        var r = el.getBoundingClientRect();
        var rx = r.width ? (e.clientX - r.left) / r.width : 0.5;
        var ry = r.height ? (e.clientY - r.top) / r.height : 0.5;
        var path = el === doc.body ? 'body' : cssPath(doc, el);
        if (path) sel = path + '@' + rx.toFixed(3) + ',' + ry.toFixed(3);
      }
      emit({ type: 'tap', screen_id: current, x: e.clientX / w, y: e.clientY / h, hit: hit, target: label, sel: sel, t: Date.now() });

      if (showTap()) {
        var d = doc.createElement('div');
        d.className = '__tap-ripple';
        d.style.left = e.clientX + 'px';
        d.style.top = e.clientY + 'px';
        doc.body.appendChild(d);
        setTimeout(function () { d.remove(); }, 500);
      }
    }, true);

    // Splits a long page into separate heatmap "pages" once the tester has
    // scrolled past roughly half a screen and stopped there. "The page" is
    // the document itself or, in app-like prototypes that scroll an inner
    // container instead (a full-height list), that container.
    // A carousel (any other container that scrolls sideways) moved by about
    // half its width makes a new screen too, so taps on the cards it
    // brought into view land on a picture that shows them.
    var scrollSettleTimer = null;
    var carouselBuckets = {}; // short id of the carousel -> bucket
    function isMainScroller(el) {
      if (el === rootEl()) return true;
      var vh = win.innerHeight || 1;
      return el.clientHeight >= vh * 0.6 && el.scrollHeight > el.clientHeight + 4;
    }
    function shortId(str) {
      var h = 5381;
      for (var i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
      return h.toString(36).slice(0, 5);
    }
    function depthSuffix() {
      var out = scrollDepthBucket > 0 ? '~~scroll:' + scrollDepthBucket : '';
      var moved = Object.keys(carouselBuckets).filter(function (k) { return carouselBuckets[k] > 0; }).sort();
      if (moved.length) out += '~~carousel:' + moved.map(function (k) { return k + '-' + carouselBuckets[k]; }).join('.');
      return out;
    }
    function updateScrollDepth(scrollEl) {
      var changed = false;
      if (isMainScroller(scrollEl) && scrollEl.scrollTop !== undefined) {
        var vh = win.innerHeight || 1;
        var b = Math.round(scrollEl.scrollTop / (vh / 2));
        if (b !== pendingDepth.v) { pendingDepth.v = b; changed = true; }
      }
      if (scrollEl !== rootEl() && scrollEl.scrollWidth > scrollEl.clientWidth + 4) {
        var key = shortId(cssPath(doc, scrollEl));
        var hb = Math.round(scrollEl.scrollLeft / Math.max(1, scrollEl.clientWidth / 2));
        if (pendingDepth.h[key] !== hb) { pendingDepth.h[key] = hb; changed = true; }
      }
      if (!changed) return;
      clearTimeout(scrollSettleTimer);
      scrollSettleTimer = setTimeout(function () {
        var before = depthSuffix();
        scrollDepthBucket = pendingDepth.v;
        carouselBuckets = Object.assign({}, pendingDepth.h);
        var after = depthSuffix();
        if (after !== before) nav(screenBase + after);
      }, 400);
    }
    var pendingDepth = { v: 0, h: {} };

    // 'scroll' doesn't bubble, but a capture-phase listener on the
    // document still sees it for ANY descendant, so this catches nested
    // scroll containers (a product list, a modal body), not just the page.
    // Each element is throttled separately, and always gets its final
    // position sent.
    var rootEl = function () { return doc.scrollingElement || doc.documentElement; };
    var scrollState = new Map(); // element -> { lastSentAt, x, y, timer }

    function sendScroll(scrollEl) {
      var st = scrollState.get(scrollEl);
      st.timer = null;
      var x = scrollEl.scrollLeft, y = scrollEl.scrollTop;
      if (x === st.x && y === st.y) return;
      st.x = x; st.y = y; st.lastSentAt = Date.now();
      var isRoot = scrollEl === rootEl();
      emit({ type: 'scroll', screen_id: current, x: x, y: y, hit: null, target: isRoot ? '' : cssPath(doc, scrollEl) });
      updateScrollDepth(scrollEl);
    }

    function onScroll(scrollEl) {
      var st = scrollState.get(scrollEl);
      if (!st) { st = { lastSentAt: 0, x: null, y: null, timer: null }; scrollState.set(scrollEl, st); }
      if (st.timer) return; // a send is already scheduled; it reads the latest position when it fires
      var wait = SCROLL_THROTTLE_MS - (Date.now() - st.lastSentAt);
      if (wait <= 0) sendScroll(scrollEl);
      else st.timer = setTimeout(function () { sendScroll(scrollEl); }, wait);
    }

    doc.addEventListener('scroll', function (e) {
      var el = e.target;
      onScroll(el && el.nodeType === 1 ? el : rootEl());
    }, true);

    var heartbeat = setInterval(function () {
      if (!doc.defaultView) { clearInterval(heartbeat); return; }
      scrollState.forEach(function (st, el) {
        if (st.timer || !el.isConnected) return;
        if (el.scrollLeft !== st.x || el.scrollTop !== st.y) sendScroll(el);
      });
    }, SCROLL_HEARTBEAT_MS);

    // ---------- live state ----------
    // Load-time values of every element's state attributes, so a full state
    // dump (for a mirror that just loaded the page fresh) only has to send
    // what differs from a freshly loaded page.
    var baseline = new WeakMap();
    Array.prototype.forEach.call(doc.querySelectorAll('*'), function (el) {
      var b = readAttrs(el);
      if (textLeaf(el)) b.__text = el.textContent;
      baseline.set(el, b);
    });

    var pending = new Map(); // key -> change
    var flushTimer = null;
    function page() { return safePathname(win); }
    function queue(change) {
      pending.set(change[0] + '\u0000' + change[1] + change[2], change);
      if (!flushTimer) flushTimer = setTimeout(flush, STATE_FLUSH_MS);
    }
    function flush() {
      flushTimer = null;
      if (!pending.size) return;
      var changes = Array.from(pending.values());
      pending.clear();
      chunk(changes).forEach(function (c) { emitState({ page: page(), changes: c }); });
    }

    try {
      var so = new (win.MutationObserver || MutationObserver)(function (records) {
        records.forEach(function (rec) {
          var el = rec.type === 'characterData' ? rec.target.parentElement : rec.target;
          if (!el || el.nodeType !== 1 || isOurs(el)) return;
          if (rec.type === 'attributes') {
            var path = cssPath(doc, el);
            if (path) queue([path, 'a', rec.attributeName, el.getAttribute(rec.attributeName)]);
          } else if (textLeaf(el)) {
            var tpath = cssPath(doc, el);
            if (tpath) queue([tpath, 't', '', el.textContent]);
          }
        });
      });
      so.observe(doc.documentElement, { attributes: true, attributeFilter: STATE_ATTRS, subtree: true, childList: true, characterData: true });
    } catch (e) {}

    function onFormChange(e) {
      var el = e.target;
      if (!el || el.nodeType !== 1) return;
      var path = cssPath(doc, el);
      if (!path) return;
      if (el.type === 'checkbox' || el.type === 'radio') {
        queue([path, 'p', 'checked', !!el.checked]);
        // Checking a radio unchecks the others in its group without any event.
        if (el.type === 'radio' && el.name) {
          Array.prototype.forEach.call(doc.querySelectorAll('input[type="radio"]'), function (o) {
            if (o !== el && o.name === el.name) queue([cssPath(doc, o), 'p', 'checked', !!o.checked]);
          });
        }
      } else if ('value' in el) {
        queue([path, 'p', 'value', String(el.value)]);
      }
    }
    doc.addEventListener('input', onFormChange, true);
    doc.addEventListener('change', onFormChange, true);

    // Tell the watcher this page just loaded fresh on the tester's side
    // (first visit, a reload, or the organizer restarting it): whatever
    // state it remembers for this page is gone, so it should drop it and
    // start its mirror of the page from a fresh load too.
    emitState({ page: page(), changes: [], reset: true });

    // Everything that differs from a freshly loaded page, for a mirror that
    // has just (re)loaded it.
    doc.__uxltFullState = function () {
      flush();
      var changes = [];
      Array.prototype.forEach.call(doc.body ? doc.body.querySelectorAll('*') : [], function (el) {
        if (isOurs(el)) return;
        var base = baseline.get(el) || {};
        var now = readAttrs(el);
        var path = null;
        STATE_ATTRS.forEach(function (a) {
          if (base[a] === now[a]) return;
          path = path || cssPath(doc, el);
          changes.push([path, 'a', a, now[a] === undefined ? null : now[a]]);
        });
        if (textLeaf(el) && base.__text !== el.textContent) {
          changes.push([path || cssPath(doc, el), 't', '', el.textContent]);
        }
        if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
          if (el.checked !== el.defaultChecked) changes.push([path || cssPath(doc, el), 'p', 'checked', !!el.checked]);
        } else if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.value !== el.defaultValue) {
          changes.push([path || cssPath(doc, el), 'p', 'value', String(el.value)]);
        } else if (el.tagName === 'SELECT') {
          changes.push([path || cssPath(doc, el), 'p', 'value', String(el.value)]);
        }
      });
      return chunk(changes).map(function (c) { return { page: page(), changes: c, full: true }; });
    };
  }

  function readAttrs(el) {
    var o = {};
    for (var i = 0; i < STATE_ATTRS.length; i++) {
      var v = el.getAttribute(STATE_ATTRS[i]);
      if (v !== null) o[STATE_ATTRS[i]] = v;
    }
    return o;
  }
  function chunk(changes) {
    var out = [], cur = [], size = 0;
    changes.forEach(function (c) {
      var n = JSON.stringify(c).length;
      if (cur.length && size + n > STATE_CHUNK_CHARS) { out.push(cur); cur = []; size = 0; }
      cur.push(c); size += n;
    });
    if (cur.length) out.push(cur);
    return out;
  }
  function safePathname(win) {
    try { return win.location.pathname; } catch (e) { return ''; }
  }

  function fullState(win) {
    try { return win.document.__uxltFullState ? win.document.__uxltFullState() : []; } catch (e) { return []; }
  }

  // Sets the tester's state values on the mirror's copy of the page. Ignores
  // a message meant for another page (the mirror can still be loading the
  // previous one).
  function applyState(win, msg) {
    try {
      if (!msg || msg.page !== safePathname(win)) return;
      var doc = win.document;
      msg.changes.forEach(function (c) {
        var el = c[0] === 'body' ? doc.body : doc.querySelector(c[0]);
        if (!el) return;
        if (c[1] === 'a') {
          if (c[3] === null) { if (el.hasAttribute(c[2])) el.removeAttribute(c[2]); }
          else if (el.getAttribute(c[2]) !== c[3]) el.setAttribute(c[2], c[3]);
        } else if (c[1] === 'p') {
          if (el[c[2]] !== c[3]) el[c[2]] = c[3];
        } else if (c[1] === 't') {
          if (!el.firstElementChild && el.textContent !== c[3]) el.textContent = c[3];
        }
      });
    } catch (e) {}
  }

  // Injects the CSS for the tester-side tap indicator (only drawn when the
  // organizer turns it on). Idempotent per document.
  function ensureTapRippleStyle(doc) {
    if (doc.getElementById('__tapRippleStyle')) return;
    var style = doc.createElement('style');
    style.id = '__tapRippleStyle';
    style.textContent =
      '.__tap-ripple{position:fixed;width:40px;height:40px;margin-left:-20px;margin-top:-20px;' +
      'border-radius:50%;border:3px solid rgba(91,91,214,0.85);background:rgba(91,91,214,0.18);' +
      'pointer-events:none;z-index:2147483647;animation:__tap-rip 450ms ease-out forwards;}' +
      '@keyframes __tap-rip{0%{transform:scale(0.3);opacity:1;}100%{transform:scale(2.2);opacity:0;}}';
    (doc.head || doc.documentElement).appendChild(style);
  }

  // A stable-ish CSS selector path for an element, so the mirror can find
  // the SAME element in its own copy of the prototype and scroll it.
  function cssPath(doc, el) {
    if (!el || el.nodeType !== 1 || el === doc.body) return '';
    var parts = [];
    var node = el;
    var anchored = false;
    while (node && node.nodeType === 1 && node !== doc.body) {
      var part = node.tagName.toLowerCase();
      if (node.id) { parts.unshift(part + '#' + CSS.escape(node.id)); anchored = true; break; }
      var idx = 1, sib = node;
      while ((sib = sib.previousElementSibling)) { if (sib.tagName === node.tagName) idx++; }
      part += ':nth-of-type(' + idx + ')';
      parts.unshift(part);
      node = node.parentElement;
    }
    // Anchor the path at <body> (or at the nearest id) so it can't match a
    // deeper element elsewhere in the page that happens to end the same way.
    if (!anchored && node === doc.body) parts.unshift('body');
    return parts.join('>');
  }

  // ---------- replay (used by watch.html's mirror and heatmap thumbnails) ----------

  // Replays a tap at a relative (0..1) position, with the full pointer/mouse
  // event sequence so prototypes listening to pointer events react too.
  //
  // With `sel` (element path + offset within it, recorded by the tap), the
  // tap goes to that same element, at the same spot inside it, even if the
  // mirror's layout or scroll differs from the tester's. Falls back to the
  // raw screen position when there's no path or the element isn't found.
  function replayClick(win, x, y, sel) {
    try {
      var doc = win.document;
      var cx = x * win.innerWidth, cy = y * win.innerHeight;
      var el = null;
      if (sel) {
        var at = sel.lastIndexOf('@');
        var path = at > 0 ? sel.slice(0, at) : sel;
        var off = at > 0 ? sel.slice(at + 1).split(',').map(Number) : [0.5, 0.5];
        var target = path === 'body' ? doc.body : doc.querySelector(path);
        if (target) {
          var r = target.getBoundingClientRect();
          cx = r.left + r.width * off[0];
          cy = r.top + r.height * off[1];
          var under = doc.elementFromPoint(cx, cy);
          el = under && (under === target || target.contains(under)) ? under : target;
        }
      }
      if (!el) el = doc.elementFromPoint(cx, cy);
      if (!el) return;
      var base = { bubbles: true, cancelable: true, composed: true, clientX: cx, clientY: cy, view: win };
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (type) {
        var evt;
        try {
          evt = type.indexOf('pointer') === 0
            ? new win.PointerEvent(type, Object.assign({}, base, { pointerType: 'touch', isPrimary: true }))
            : new win.MouseEvent(type, base);
        } catch (e) {
          try { evt = new MouseEvent(type, base); } catch (e2) { evt = null; }
        }
        if (evt) { evt.__uxltReplay = true; el.dispatchEvent(evt); }
      });
    } catch (e) {}
  }

  // Scrolls the element at `sel` (or the page, if empty) to x/y - instantly,
  // overriding any `scroll-behavior: smooth` so the mirror doesn't trail
  // behind. If the page can't scroll that far yet (images, fonts or
  // lazy-loaded content still coming in, so the page is still shorter than
  // on the tester's device), retries a few times as it grows instead of
  // staying clamped short of the real position.
  var pendingScrollFix = new WeakMap();
  function replayScroll(win, x, y, sel) {
    try {
      var doc = win.document;
      var el = sel ? doc.querySelector(sel) : null;
      var target = el || doc.scrollingElement || doc.documentElement;
      var attempt = 0;
      clearTimeout(pendingScrollFix.get(target));
      (function apply() {
        if (el) el.scrollTo({ left: x, top: y, behavior: 'instant' });
        else win.scrollTo({ left: x, top: y, behavior: 'instant' });
        var off = Math.abs(target.scrollTop - y) > 2 || Math.abs(target.scrollLeft - x) > 2;
        if (off && attempt++ < 5) pendingScrollFix.set(target, setTimeout(apply, 200 * attempt));
      })();
    } catch (e) {}
  }

  window.__uxlt = { instrument: instrument, replayClick: replayClick, replayScroll: replayScroll,
    applyState: applyState, fullState: fullState, version: 3 };

  // ---------- standalone mode: included by a prototype hosted elsewhere ----------

  if (window.parent === window) return; // opened on its own, not framed
  var sameOriginParent = false;
  try { sameOriginParent = !!window.parent.document; } catch (e) {}
  if (sameOriginParent) return; // the parent instruments this page itself

  var tapIndicator = false;
  function post(data) {
    data[MSG] = 1;
    try { window.parent.postMessage(data, '*'); } catch (e) {}
  }
  window.addEventListener('message', function (e) {
    if (e.source !== window.parent || !e.data || !e.data[MSG]) return;
    var d = e.data;
    if (d.cmd === 'showTap') tapIndicator = !!d.on;
    else if (d.cmd === 'click') replayClick(window, d.x, d.y, d.sel);
    else if (d.cmd === 'scroll') replayScroll(window, d.x, d.y, d.sel);
    else if (d.cmd === 'state') applyState(window, d.msg);
    else if (d.cmd === 'stateRequest') fullState(window).forEach(function (m) { post({ kind: 'state', msg: m }); });
  });

  function start() {
    post({ kind: 'hello', version: 3 });
    instrument(window, {
      fullUrl: true,
      showTap: function () { return tapIndicator; },
      emit: function (evt) { post({ kind: 'event', evt: evt }); },
      emitState: function (msg) { post({ kind: 'state', msg: msg }); }
    });
  }
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
