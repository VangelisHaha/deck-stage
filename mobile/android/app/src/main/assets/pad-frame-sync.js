/* DeckStage 平板舞台 iframe 同步桥：由 RemoteActivity / DeckPresentation 注入。
   __DS_ROLE__ = presenter（平板主线，采集）或 audience（HDMI 外接屏，重放）。 */
(function () {
  'use strict';
  if (window.__dsPadFrameSync) return;
  window.__dsPadFrameSync = true;
  var ROLE = '__DS_ROLE__';
  var TOP = window.top === window;

  function isEditableTarget(el) {
    if (!el || !el.closest) return false;
    return !!el.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]');
  }
  function shouldSkipSync(el) {
    return !!(el && el.closest && el.closest('[data-no-sync]'));
  }
  function domPathOf(doc, node) {
    if (!doc || !node || !doc.body) return null;
    if (node === doc || node === doc.documentElement || node === doc.body) return [];
    var path = [];
    for (var cur = node; cur && cur !== doc.body; cur = cur.parentElement) {
      var parent = cur.parentElement;
      if (!parent) return null;
      var idx = Array.prototype.indexOf.call(parent.children, cur);
      if (idx < 0) return null;
      path.unshift(idx);
    }
    return path;
  }
  function elementHint(el) {
    if (!el || el.nodeType !== 1) return null;
    return {
      tag: (el.tagName || '').toLowerCase(),
      id: el.id || '',
      name: el.getAttribute && (el.getAttribute('name') || ''),
      role: el.getAttribute && (el.getAttribute('role') || '')
    };
  }
  function nodeFromPath(doc, path, hint, rx, ry) {
    if (!doc || !doc.body) return null;
    if (hint && hint.id) {
      var byId = doc.getElementById(hint.id);
      if (byId) return byId;
    }
    var cur = doc.body;
    if (Array.isArray(path)) {
      for (var i = 0; i < path.length; i++) {
        cur = cur && cur.children ? cur.children[path[i]] : null;
        if (!cur) break;
      }
    } else {
      cur = null;
    }
    if (cur && (!hint || !hint.tag || (cur.tagName || '').toLowerCase() === hint.tag)) return cur;
    var win = doc.defaultView;
    if (win && typeof doc.elementFromPoint === 'function' && Number.isFinite(rx) && Number.isFinite(ry)) {
      var hit = doc.elementFromPoint(rx * win.innerWidth, ry * win.innerHeight);
      if (hit) return hit;
    }
    return cur;
  }
  function applyControlValue(win, el, msg) {
    if (!el || shouldSkipSync(el)) return false;
    var tag = (el.tagName || '').toUpperCase();
    var Ev = win.Event || Event;
    var InputEv = win.InputEvent || Ev;
    if (tag === 'SELECT') {
      if (typeof msg.selectedIndex === 'number') el.selectedIndex = msg.selectedIndex;
      if (msg.value !== undefined) el.value = msg.value;
    } else if (tag === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
      var desc = win.HTMLInputElement && Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'checked');
      if (desc && desc.set) desc.set.call(el, !!msg.checked);
      else el.checked = !!msg.checked;
    } else if (tag === 'INPUT' || tag === 'TEXTAREA') {
      var proto = tag === 'TEXTAREA'
        ? win.HTMLTextAreaElement && win.HTMLTextAreaElement.prototype
        : win.HTMLInputElement && win.HTMLInputElement.prototype;
      var valDesc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
      var nextVal = msg.value == null ? '' : String(msg.value);
      if (valDesc && valDesc.set) valDesc.set.call(el, nextVal);
      else el.value = nextVal;
    } else if (el.isContentEditable && msg.value !== undefined) {
      el.textContent = String(msg.value);
    } else {
      return false;
    }
    el.dispatchEvent(new InputEv('input', { bubbles: true, cancelable: false }));
    if (msg.eventType === 'change') el.dispatchEvent(new Ev('change', { bubbles: true, cancelable: false }));
    return true;
  }
  function applyScrollSync(doc, msg) {
    if (!doc || !msg) return false;
    var target = msg.isDoc
      ? (doc.scrollingElement || doc.documentElement || doc.body)
      : nodeFromPath(doc, msg.path, msg.hint);
    if (!target) return false;
    var maxX = Math.max(0, (target.scrollWidth || 0) - (target.clientWidth || 0));
    var maxY = Math.max(0, (target.scrollHeight || 0) - (target.clientHeight || 0));
    var left = maxX > 0 && Number.isFinite(msg.sx) ? Math.round(msg.sx * maxX) : (Number(msg.left) || 0);
    var top = maxY > 0 && Number.isFinite(msg.sy) ? Math.round(msg.sy * maxY) : (Number(msg.top) || 0);
    if (typeof target.scrollTo === 'function') target.scrollTo({ left: left, top: top, behavior: 'instant' });
    else { target.scrollLeft = left; target.scrollTop = top; }
    return true;
  }
  function applyClickSync(win, doc, msg) {
    var target = nodeFromPath(doc, msg.path, msg.hint, msg.rx, msg.ry);
    if (!target || shouldSkipSync(target)) return false;
    var cx = Number.isFinite(msg.rx) ? msg.rx * (win.innerWidth || 0) : 0;
    var cy = Number.isFinite(msg.ry) ? msg.ry * (win.innerHeight || 0) : 0;
    var MouseEv = win.MouseEvent || MouseEvent;
    var PointerEv = win.PointerEvent || MouseEv;
    var opts = { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 0, buttons: 1 };
    if (typeof target.focus === 'function' && isEditableTarget(target)) {
      try { target.focus({ preventScroll: true }); } catch (e) {}
    }
    if (msg.op === 'dblclick') {
      target.dispatchEvent(new MouseEv('dblclick', Object.assign({}, opts, { buttons: 0, detail: 2 })));
      return true;
    }
    target.dispatchEvent(new PointerEv('pointerdown', opts));
    target.dispatchEvent(new MouseEv('mousedown', opts));
    target.dispatchEvent(new PointerEv('pointerup', Object.assign({}, opts, { buttons: 0 })));
    target.dispatchEvent(new MouseEv('mouseup', Object.assign({}, opts, { buttons: 0 })));
    if (typeof target.click === 'function') target.click();
    else target.dispatchEvent(new MouseEv('click', Object.assign({}, opts, { buttons: 0, detail: 1 })));
    return true;
  }

  function postCapture(payload) {
    try {
      var host = (window.parent && window.parent !== window) ? window.parent : window.top;
      if (host) host.postMessage(Object.assign({ __dsPadFrame: 1 }, payload), '*');
    } catch (e) {}
  }

  if (ROLE === 'presenter') {
    if (!TOP) {
      function normXY(e) {
        return [
          window.innerWidth > 0 ? Math.max(0, Math.min(1, e.clientX / window.innerWidth)) : 0,
          window.innerHeight > 0 ? Math.max(0, Math.min(1, e.clientY / window.innerHeight)) : 0
        ];
      }
      function onClick(e) {
        if (!e.isTrusted || e.button !== 0 || shouldSkipSync(e.target)) return;
        var target = (e.target && e.target.closest && e.target.closest('button, a, label, summary, [role="button"], input, select, textarea')) || e.target;
        if (!target || shouldSkipSync(target)) return;
        var xy = normXY(e);
        postCapture({
          op: e.type,
          path: domPathOf(document, target),
          hint: elementHint(target),
          rx: xy[0],
          ry: xy[1]
        });
      }
      window.addEventListener('click', onClick, true);
      window.addEventListener('dblclick', onClick, true);

      function onInput(e) {
        if (!e.isTrusted || shouldSkipSync(e.target)) return;
        var t = e.target;
        postCapture({
          op: 'input',
          eventType: e.type,
          path: domPathOf(document, t),
          hint: elementHint(t),
          value: t.isContentEditable ? t.textContent : t.value,
          checked: !!t.checked,
          selectedIndex: typeof t.selectedIndex === 'number' ? t.selectedIndex : -1
        });
      }
      window.addEventListener('input', onInput, true);
      window.addEventListener('change', onInput, true);

      var scrollRaf = 0;
      var pendingScroll = null;
      window.addEventListener('scroll', function (e) {
        var raw = e.target;
        var isDoc = raw === document || raw === document.documentElement || raw === document.body;
        var el = isDoc ? (document.scrollingElement || document.documentElement || document.body) : raw;
        if (!el || (!isDoc && shouldSkipSync(el))) return;
        var maxX = Math.max(0, (el.scrollWidth || 0) - (el.clientWidth || 0));
        var maxY = Math.max(0, (el.scrollHeight || 0) - (el.clientHeight || 0));
        pendingScroll = {
          op: 'scroll',
          isDoc: isDoc,
          path: isDoc ? [] : domPathOf(document, el),
          hint: isDoc ? null : elementHint(el),
          sx: maxX > 0 ? el.scrollLeft / maxX : 0,
          sy: maxY > 0 ? el.scrollTop / maxY : 0,
          left: el.scrollLeft || 0,
          top: el.scrollTop || 0
        };
        if (!scrollRaf) {
          scrollRaf = requestAnimationFrame(function () {
            scrollRaf = 0;
            if (pendingScroll) { postCapture(pendingScroll); pendingScroll = null; }
          });
        }
      }, { capture: true, passive: true });

      var urlTimer = 0;
      function syncUrl() {
        clearTimeout(urlTimer);
        urlTimer = setTimeout(function () { postCapture({ op: 'url', href: location.href }); }, 90);
      }
      window.addEventListener('hashchange', syncUrl);
      window.addEventListener('popstate', syncUrl);
      ['pushState', 'replaceState'].forEach(function (fn) {
        var orig = history[fn];
        if (typeof orig !== 'function') return;
        history[fn] = function () {
          var result = orig.apply(this, arguments);
          syncUrl();
          return result;
        };
      });
      syncUrl();
      return;
    }

    window.addEventListener('message', function (e) {
      var d = e.data;
      if (!d || d.__dsPadFrame !== 1) return;
      var frames = Array.prototype.slice.call(document.querySelectorAll('#slides iframe'));
      var fi = -1;
      for (var i = 0; i < frames.length; i++) {
        if (frames[i].contentWindow === e.source) { fi = i; break; }
      }
      if (fi < 0) return;
      var payload = {};
      Object.keys(d).forEach(function (k) { if (k !== '__dsPadFrame') payload[k] = d[k]; });
      payload.fi = fi;
      try {
        if (window.DeckStageHost && window.DeckStageHost.onFrame) {
          window.DeckStageHost.onFrame(JSON.stringify(payload));
        }
      } catch (err) {}
    });

    var lastFrameState = '';
    function reportFrameState() {
      try {
        var frames = Array.prototype.slice.call(document.querySelectorAll('#slides iframe'));
        var state = [];
        for (var i = 0; i < frames.length; i++) {
          var f = frames[i];
          var src = f.getAttribute('src') || '';
          var title = '';
          var href = '';
          try {
            title = (f.contentDocument && f.contentDocument.title) || '';
            href = (f.contentWindow && f.contentWindow.location.href) || '';
          } catch (e) {}
          if (!src && !title) continue;
          state.push({ fi: i, src: src, title: title, href: href });
        }
        var next = JSON.stringify(state);
        if (next === lastFrameState) return;
        lastFrameState = next;
        if (window.DeckStageHost && window.DeckStageHost.onFrameState) {
          window.DeckStageHost.onFrameState(next);
        }
      } catch (e) {}
    }
    document.addEventListener('load', reportFrameState, true);
    window.addEventListener('load', reportFrameState);
    document.addEventListener('deck:slide', reportFrameState);
    setInterval(reportFrameState, 1000);
    return;
  }

  if (!TOP) {
    var urlSyncTimer = 0;
    window.addEventListener('message', function (e) {
      if ((e.source !== window.parent && e.source !== window.top) || !e.data || e.data.__dsPadReplay !== 1) return;
      var m = e.data;
      if (m.op === 'click' || m.op === 'dblclick') applyClickSync(window, document, m);
      else if (m.op === 'scroll') applyScrollSync(document, m);
      else if (m.op === 'input') {
        var el = nodeFromPath(document, m.path, m.hint);
        if (el) applyControlValue(window, el, m);
      } else if (m.op === 'url' && typeof m.href === 'string' && /^https?:/i.test(m.href)) {
        clearTimeout(urlSyncTimer);
        urlSyncTimer = setTimeout(function () {
          var clean = function (u) { return u.replace(/([?&])_deck_reload=\d+&?/, '$1').replace(/[?&]$/, ''); };
          if (clean(location.href) !== clean(m.href)) location.replace(m.href);
        }, 140);
      }
    });
    return;
  }

  window.__dsPadReplayFrame = function (raw) {
    var m;
    try { m = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return; }
    if (!m || typeof m.fi !== 'number') return;
    var frames = Array.prototype.slice.call(document.querySelectorAll('#slides iframe'));
    var frame = frames[m.fi];
    if (!frame || !frame.contentWindow) return;
    try {
      frame.contentWindow.postMessage(Object.assign({}, m, { __dsPadReplay: 1 }), '*');
    } catch (e) {}
  };
})();
