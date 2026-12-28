'use strict';
// 观众窗口、演讲者窗口与访客大屏共用的画面同步与输入判别工具（Node 测试 / 预加载脚本 / 浏览器共用）。
(function (root) {
  const INK_COLOR = '#FF4F1F';
  const INK_WAIT = 3000;
  const INK_FADE = 600;
  const DOT_TTL = 5000;

  const SYNC_ATTR_NAMES = new Set([
    'class', 'hidden', 'disabled', 'style',
    'aria-pressed', 'aria-expanded', 'aria-checked', 'value', 'open', 'src'
  ]);

  function syncAttr(name) {
    return SYNC_ATTR_NAMES.has(name) || name.startsWith('data-') || name.startsWith('aria-');
  }

  // 判断当前事件目标是否为正在输入的可编辑控件（排除按钮类 input），输入时单键快捷键应让位
  function isEditableTarget(el) {
    if (!el || typeof el !== 'object' || el.nodeType !== 1) return false;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      const type = String(el.type || 'text').toLowerCase();
      return !['button', 'submit', 'reset', 'image'].includes(type);
    }
    if (el.isContentEditable) return true;
    if (typeof el.closest === 'function') {
      const ce = el.closest('[contenteditable]');
      if (ce && ce.getAttribute('contenteditable') !== 'false') return true;
    }
    return false;
  }

  function drawPointer(ctx, x, y, rect, style, size) {
    if (!style || !size || !Array.isArray(style.layers)) return;
    const density = Math.max(0.85, Math.min(1.35, rect.width / 1600));
    const scale = (size.px * density) / style.viewBox;
    ctx.save();
    ctx.translate(x - style.tip[0] * scale, y - style.tip[1] * scale);
    ctx.scale(scale, scale);
    for (const layer of style.layers) {
      const shape = new Path2D(layer.path);
      ctx.shadowColor = layer.shadow || 'transparent';
      ctx.shadowBlur = layer.shadow ? style.viewBox * 0.1 : 0;
      ctx.shadowOffsetY = layer.shadow ? style.viewBox * 0.04 : 0;
      if (layer.fill && layer.fill !== 'none') { ctx.fillStyle = layer.fill; ctx.fill(shape); }
      ctx.shadowColor = 'transparent';
      if (layer.stroke && layer.stroke !== 'none' && layer.lineWidth) {
        ctx.strokeStyle = layer.stroke;
        ctx.lineWidth = layer.lineWidth;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke(shape);
      }
    }
    ctx.restore();
  }

  function resolvePointerPair(catalog) {
    if (!catalog || typeof catalog !== 'object') return { style: null, size: null };
    if (catalog.style && catalog.style.layers && catalog.size && catalog.size.px) {
      return { style: catalog.style, size: catalog.size };
    }
    const val = catalog.value || { style: 'mac', size: 'small' };
    const styles = catalog.styles || [];
    const sizes = catalog.sizes || [];
    return {
      style: styles.find((x) => x.id === val.style) || styles[0] || null,
      size: sizes.find((x) => x.id === val.size) || sizes[0] || null
    };
  }

  function makeInk(canvas, getRect, initialCatalog) {
    const ctx = canvas.getContext('2d');
    const strokes = new Map();
    const win = (canvas.ownerDocument && canvas.ownerDocument.defaultView) || root;
    const rafFn = win.requestAnimationFrame ? win.requestAnimationFrame.bind(win) : (fn) => setTimeout(() => fn(Date.now()), 16);
    const nowFn = () => (win.performance && win.performance.now ? win.performance.now() : Date.now());
    let pointerCfg = resolvePointerPair(initialCatalog);
    let dot = null;
    let raf = 0;

    function frame(now) {
      raf = 0;
      const cr = canvas.getBoundingClientRect();
      if (!cr.width || !cr.height) return;
      const d = win.devicePixelRatio || 1;
      const w = Math.round(cr.width * d);
      const h = Math.round(cr.height * d);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.clearRect(0, 0, cr.width, cr.height);
      const r = getRect();
      const at = (p) => [r.left - cr.left + p[0] * r.width, r.top - cr.top + p[1] * r.height];
      const lw = Math.max(3, r.width * 0.0045);
      let alive = false;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const [id, s] of strokes) {
        let a = 1;
        if (s.endAt) {
          const t = now - s.endAt - INK_WAIT;
          if (t >= INK_FADE) { strokes.delete(id); continue; }
          if (t > 0) a = 1 - t / INK_FADE;
        }
        alive = true;
        ctx.globalAlpha = a;
        ctx.strokeStyle = INK_COLOR;
        ctx.shadowColor = 'rgba(255,79,31,.55)';
        ctx.shadowBlur = lw * 2;
        ctx.lineWidth = lw;
        ctx.beginPath();
        s.pts.forEach((p, i) => { const [x, y] = at(p); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
        if (s.pts.length === 1) { const [x, y] = at(s.pts[0]); ctx.lineTo(x + 0.01, y); }
        ctx.stroke();
      }

      ctx.globalAlpha = 1;
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      if (dot && now - dot.at > DOT_TTL) dot = null;
      if (dot) {
        alive = true;
        const [x, y] = at([dot.x, dot.y]);
        drawPointer(ctx, x, y, r, pointerCfg.style, pointerCfg.size);
      }
      if (alive) raf = rafFn(frame);
    }

    const kick = () => { if (!raf) raf = rafFn(frame); };

    return {
      setPointer(catalog) { pointerCfg = resolvePointerPair(catalog); kick(); },
      pointer(x, y) { dot = x == null ? null : { x, y, at: nowFn() }; kick(); },
      add(id, pts) {
        if (!Array.isArray(pts) || !pts.length) return;
        const s = strokes.get(id) || { pts: [], endAt: 0 };
        s.pts.push(...pts);
        strokes.set(id, s);
        kick();
      },
      end(id) { const s = strokes.get(id); if (s) s.endAt = nowFn(); kick(); },
      clear() { strokes.clear(); kick(); },
      apply(m) {
        if (!m || typeof m !== 'object') return;
        if (m.k === 'm') this.pointer(m.x, m.y);
        else if (m.k === 'l') this.pointer(null);
        else if (m.k === 's') this.add(m.id, m.pts);
        else if (m.k === 'e') this.end(m.id);
        else if (m.k === 'c') this.clear();
      }
    };
  }

  function makeHoverMirror(getStage) {
    let path = [];
    const fire = (node, type, x, y, relatedTarget, bubbles = false) => {
      const win = (node.ownerDocument && node.ownerDocument.defaultView) || root;
      const Ev = win.MouseEvent || MouseEvent;
      node.dispatchEvent(new Ev(type, { bubbles, clientX: x, clientY: y, relatedTarget }));
    };
    const clear = (x = -1, y = -1) => {
      const oldTarget = path[0] || null;
      for (const node of path) fire(node, 'mouseleave', x, y, null);
      if (oldTarget) fire(oldTarget, 'mouseout', x, y, null, true);
      path = [];
    };
    return {
      move(nx, ny) {
        const stage = getStage();
        if (!stage) return clear();
        const doc = stage.ownerDocument;
        const rect = stage.getBoundingClientRect();
        const x = rect.left + nx * rect.width;
        const y = rect.top + ny * rect.height;
        const target = doc.elementFromPoint(x, y);
        if (!target || !stage.contains(target)) return clear(x, y);

        const next = [];
        for (let node = target; node; node = node.parentElement) {
          next.push(node);
          if (node === stage) break;
        }
        const oldTarget = path[0] || null;
        const nextSet = new Set(next);
        const oldSet = new Set(path);
        for (const node of path) if (!nextSet.has(node)) fire(node, 'mouseleave', x, y, target);
        if (oldTarget !== target && oldTarget) fire(oldTarget, 'mouseout', x, y, target, true);
        for (const node of next.slice().reverse()) if (!oldSet.has(node)) fire(node, 'mouseenter', x, y, oldTarget);
        if (oldTarget !== target) fire(target, 'mouseover', x, y, oldTarget, true);
        fire(target, 'mousemove', x, y, oldTarget, true);
        path = next;
      },
      clear
    };
  }

  function hasAttr(el, name) {
    if (!el || el.nodeType !== 1) return false;
    if (typeof el.hasAttribute === 'function') return el.hasAttribute(name);
    if (typeof el.getAttribute === 'function') return el.getAttribute(name) !== null && el.getAttribute(name) !== undefined;
    return false;
  }

  function hasClass(el, cls) {
    if (!el || el.nodeType !== 1) return false;
    if (el.classList && typeof el.classList.contains === 'function') return el.classList.contains(cls);
    const raw = typeof el.getAttribute === 'function' ? el.getAttribute('class') : el.className;
    return typeof raw === 'string' && raw.split(/\s+/).includes(cls);
  }

  function findAncestor(el, pred, includeSelf) {
    let cur = includeSelf ? el : (el && el.parentNode);
    while (cur) {
      if (pred(cur)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  function isD3Root(el) {
    return hasAttr(el, 'data-3d') || hasAttr(el, 'data-scene') || hasClass(el, 'deck-3d');
  }

  function isD3SyncNode(el) {
    return hasClass(el, 'd3-sync-state');
  }

  function d3RootsOf(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return [];
    return Array.from(doc.querySelectorAll('#slides [data-3d], #slides [data-scene]'));
  }

  function closestD3Root(el, includeSelf) {
    return findAncestor(el, isD3Root, includeSelf !== false);
  }

  function isInsideD3(el) {
    return !!findAncestor(el, isD3Root, false);
  }

  function isInsideD3Chart(el) {
    return !!findAncestor(el, (n) => hasAttr(n, 'data-3d-chart'), true);
  }

  function containsD3(el) {
    return !!(el && el.nodeType === 1 && typeof el.querySelector === 'function' && el.querySelector('[data-3d], [data-scene], .deck-3d'));
  }

  function syncZonesOf(doc) {
    return Array.from(doc.querySelectorAll('#slides [data-sync]'));
  }

  function pathOf(zone, node) {
    const path = [];
    for (let n = node; n && n !== zone; n = n.parentNode) {
      if (!n.parentNode) return null;
      path.unshift(Array.prototype.indexOf.call(n.parentNode.childNodes, n));
    }
    return path;
  }

  function nodeAt(zone, path) {
    return path.reduce((n, i) => (n && n.childNodes ? n.childNodes[i] : null), zone);
  }

  function snapshotZone(zone, zi, send) {
    zone.querySelectorAll('*').forEach((el) => {
      if (isD3Root(el) || isInsideD3(el) || isInsideD3Chart(el)) return;
      const attrs = {};
      for (const a of el.attributes) if (syncAttr(a.name)) attrs[a.name] = a.value;
      send({ zi, path: pathOf(zone, el), op: 'attrs', attrs });
    });
  }

  function snapshotD3(doc, send) {
    d3RootsOf(doc).forEach((el, di) => {
      let raw = typeof el.getAttribute === 'function' ? el.getAttribute('data-3d-s') : null;
      if (!raw && typeof el.querySelector === 'function') {
        const syncNode = el.querySelector('.d3-sync-state');
        if (syncNode && typeof syncNode.getAttribute === 'function') raw = syncNode.getAttribute('data-s');
      }
      if (raw != null && raw !== '') send({ op: 'd3', di, value: String(raw) });
    });
  }

  function applyDomSync(doc, m) {
    if (!doc || !m || typeof m !== 'object') return;
    if (m.op === 'd3') {
      if (typeof m.di !== 'number') return;
      doc.documentElement.setAttribute('data-mirror', '');
      const d3Root = d3RootsOf(doc)[m.di];
      if (!d3Root) return;
      const val = m.value == null ? '' : String(m.value);
      if (typeof d3Root.setAttribute === 'function') d3Root.setAttribute('data-3d-s', val);
      const syncNode = typeof d3Root.querySelector === 'function' ? d3Root.querySelector('.d3-sync-state') : null;
      if (syncNode && typeof syncNode.setAttribute === 'function' && syncNode.getAttribute('data-s') !== val) {
        syncNode.setAttribute('data-s', val);
      }
      return;
    }
    if (!Array.isArray(m.path)) return;
    doc.documentElement.setAttribute('data-mirror', '');
    const z = syncZonesOf(doc)[m.zi];
    if (!z) return;
    const n = nodeAt(z, m.path);
    if (!n) return;
    // 防御性拦截：禁止通用 data-sync 覆盖 WebGL 3D 容器或联动图表内部节点
    if (isInsideD3(n) || isInsideD3Chart(n)) return;
    if (m.op === 'html' && (isD3Root(n) || containsD3(n))) return;
    if ((m.op === 'attr' || m.op === 'attrs') && isD3Root(n)) return;
    if (m.op === 'attr') {
      if (m.value === null) n.removeAttribute(m.name);
      else n.setAttribute(m.name, m.value);
    } else if (m.op === 'attrs' && m.attrs) {
      for (const a of Array.from(n.attributes)) if (syncAttr(a.name) && !(a.name in m.attrs)) n.removeAttribute(a.name);
      for (const [k, v] of Object.entries(m.attrs)) n.setAttribute(k, v);
    } else if (m.op === 'text') {
      n.data = m.value;
    } else if (m.op === 'html') {
      n.innerHTML = m.value;
    }
  }

  function domSyncKey(m) {
    if (!m || typeof m !== 'object') return '';
    if (m.op === 'd3' && typeof m.di === 'number') return `d3:${m.di}`;
    if (!Array.isArray(m.path)) return '';
    return `${m.zi}:${m.path.join('.')}:${m.op}:${m.name || ''}`;
  }

  function pathnameOfUrl(u, baseHref) {
    try { return new URL(u, baseHref).pathname.replace(/^\/deck(?=\/)/, ''); } catch (e) { return String(u || ''); }
  }

  function applyLbSync(doc, m) {
    if (!doc || !m || typeof m !== 'object') return;
    const lb = doc.getElementById('lb');
    const img = doc.getElementById('lbImg');
    if (!lb || !img) return;
    const closeBtn = lb.querySelector('[data-lb="close"]');
    const isOn = () => lb.classList.contains('on');
    const baseHref = (doc.defaultView && doc.defaultView.location && doc.defaultView.location.href) || 'http://localhost/';

    if (m.op === 'open') {
      if (!isOn()) {
        const imgs = Array.from(doc.querySelectorAll('.slide.on .imgslot.has img, .slide.on [data-avatar] img'));
        const hit = imgs.find((x) => pathnameOfUrl(x.currentSrc || x.src, baseHref) === pathnameOfUrl(m.src, baseHref));
        if (hit) hit.click();
        else if (m.src) {
          img.src = m.src;
          const cap = doc.getElementById('lbCap');
          if (cap) cap.textContent = m.cap || '';
          lb.classList.add('on');
          if (doc.defaultView) doc.defaultView.__lbOpen = true;
        }
      }
      if (m.xf && isOn()) applyLbSync(doc, { op: 'xf', ...m.xf });
    } else if (m.op === 'xf') {
      if (!isOn()) return;
      const r = lb.getBoundingClientRect();
      img.style.transform = `translate(${m.nx * r.width}px,${m.ny * r.height}px) scale(${m.s})`;
      const pct = doc.getElementById('lbPct');
      if (pct) pct.textContent = Math.round(m.s * 100) + '%';
      lb.classList.toggle('zoomed', m.s > 1.01);
    } else if (m.op === 'close') {
      if (isOn() && closeBtn) closeBtn.click();
      else if (isOn()) {
        lb.classList.remove('on');
        if (doc.defaultView) doc.defaultView.__lbOpen = false;
      }
    }
  }

  function mediaElsOf(doc) {
    return doc ? Array.from(doc.querySelectorAll('#slides video, #slides audio')) : [];
  }

  function applyMediaSync(doc, m) {
    if (!doc || !m || typeof m !== 'object' || typeof m.mi !== 'number') return false;
    const el = mediaElsOf(doc)[m.mi];
    if (!el) return false;
    if (typeof m.playbackRate === 'number' && Number.isFinite(m.playbackRate) && el.playbackRate !== m.playbackRate) {
      try { el.playbackRate = m.playbackRate; } catch (e) {}
    }
    if (typeof m.muted === 'boolean' && el.muted !== m.muted) {
      try { el.muted = m.muted; } catch (e) {}
    }
    if (typeof m.volume === 'number' && Number.isFinite(m.volume) && Math.abs((el.volume ?? 1) - m.volume) > 0.02) {
      try { el.volume = Math.max(0, Math.min(1, m.volume)); } catch (e) {}
    }
    if (typeof m.currentTime === 'number' && Number.isFinite(m.currentTime)) {
      const drift = Math.abs((el.currentTime || 0) - m.currentTime);
      if (m.seek || drift > 0.35) {
        try { el.currentTime = m.currentTime; } catch (e) {}
      }
    }
    if (m.paused === true) {
      if (!el.paused && typeof el.pause === 'function') el.pause();
    } else if (m.paused === false) {
      if (el.paused && typeof el.play === 'function') {
        const p = el.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            try { el.muted = true; const p2 = el.play(); if (p2 && p2.catch) p2.catch(() => {}); } catch (e) {}
          });
        }
      }
    }
    return true;
  }

  function resolveFrameNode(doc, path, hint, rx, ry) {
    if (!doc || !doc.body) return null;
    if (hint && hint.id) {
      const byId = doc.getElementById(hint.id);
      if (byId) return byId;
    }
    let cur = doc.body;
    if (Array.isArray(path)) {
      for (const i of path) {
        cur = cur && cur.children ? cur.children[i] : null;
        if (!cur) break;
      }
    } else cur = null;
    if (cur && (!hint || !hint.tag || (cur.tagName || '').toLowerCase() === hint.tag)) return cur;
    const win = doc.defaultView;
    if (win && typeof doc.elementFromPoint === 'function' && Number.isFinite(rx) && Number.isFinite(ry)) {
      const hit = doc.elementFromPoint(rx * win.innerWidth, ry * win.innerHeight);
      if (hit) return hit;
    }
    return cur;
  }

  function applyIframeSync(doc, m) {
    if (!doc || !m || typeof m !== 'object' || typeof m.fi !== 'number') return false;
    const frames = Array.from(doc.querySelectorAll('#slides iframe'));
    const target = frames[m.fi];
    if (!target) return false;
    let sameDoc = null;
    let sameWin = null;
    try { sameDoc = target.contentDocument; sameWin = target.contentWindow; } catch (e) {}
    if (sameDoc && sameWin) {
      if (m.op === 'click' || m.op === 'dblclick') {
        const el = resolveFrameNode(sameDoc, m.path, m.hint, m.rx, m.ry);
        if (!el || (el.closest && el.closest('[data-no-sync]'))) return false;
        const cx = Number.isFinite(m.rx) ? m.rx * (sameWin.innerWidth || 0) : 0;
        const cy = Number.isFinite(m.ry) ? m.ry * (sameWin.innerHeight || 0) : 0;
        const MEv = sameWin.MouseEvent || (typeof MouseEvent !== 'undefined' ? MouseEvent : null);
        const opts = { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 0 };
        if (m.op === 'dblclick' && MEv) el.dispatchEvent(new MEv('dblclick', { ...opts, detail: 2 }));
        else if (typeof el.click === 'function') el.click();
        else if (MEv) el.dispatchEvent(new MEv('click', { ...opts, detail: 1 }));
        return true;
      }
      if (m.op === 'scroll') {
        const el = m.isDoc ? (sameDoc.scrollingElement || sameDoc.documentElement || sameDoc.body) : resolveFrameNode(sameDoc, m.path, m.hint);
        if (!el) return false;
        const maxX = Math.max(0, (el.scrollWidth || 0) - (el.clientWidth || 0));
        const maxY = Math.max(0, (el.scrollHeight || 0) - (el.clientHeight || 0));
        const left = maxX > 0 && Number.isFinite(m.sx) ? Math.round(m.sx * maxX) : (Number(m.left) || 0);
        const top = maxY > 0 && Number.isFinite(m.sy) ? Math.round(m.sy * maxY) : (Number(m.top) || 0);
        if (typeof el.scrollTo === 'function') el.scrollTo({ left, top, behavior: 'instant' });
        else { el.scrollLeft = left; el.scrollTop = top; }
        return true;
      }
      if (m.op === 'input') {
        const el = resolveFrameNode(sameDoc, m.path, m.hint);
        if (!el || (el.closest && el.closest('[data-no-sync]'))) return false;
        const tag = (el.tagName || '').toUpperCase();
        const Ev = sameWin.Event || Event;
        if (tag === 'SELECT') {
          if (typeof m.selectedIndex === 'number') el.selectedIndex = m.selectedIndex;
          if (m.value !== undefined) el.value = m.value;
        } else if (tag === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
          el.checked = !!m.checked;
        } else if (tag === 'INPUT' || tag === 'TEXTAREA') {
          el.value = m.value == null ? '' : String(m.value);
        } else if (el.isContentEditable && m.value !== undefined) {
          el.textContent = String(m.value);
        }
        el.dispatchEvent(new Ev('input', { bubbles: true }));
        if (m.eventType === 'change') el.dispatchEvent(new Ev('change', { bubbles: true }));
        return true;
      }
      if (m.op === 'url' && typeof m.href === 'string' && /^https?:/i.test(m.href)) {
        const strip = (u) => u.replace(/([?&])_deck_reload=\d+&?/, '$1').replace(/[?&]$/, '');
        if (strip(sameWin.location.href) !== strip(m.href)) {
          try { sameWin.location.replace(m.href); } catch (e) {}
        }
        return true;
      }
    }
    if (target.contentWindow) {
      try { target.contentWindow.postMessage(Object.assign({ __dsReplay: 1 }, m), '*'); } catch (e) {}
    }
    if (m.op === 'url' && typeof m.href === 'string' && /^https?:/i.test(m.href)) {
      const strip = (u) => u.replace(/([?&])_deck_reload=\d+&?/, '$1').replace(/[?&]$/, '');
      if (strip(target.getAttribute('src') || target.src || '') !== strip(m.href)) {
        try { target.src = m.href; } catch (e) {}
      }
    }
    return true;
  }

  const api = {
    SYNC_ATTR_NAMES,
    syncAttr,
    isEditableTarget,
    drawPointer,
    resolvePointerPair,
    makeInk,
    makeHoverMirror,
    syncZonesOf,
    isD3Root,
    isD3SyncNode,
    d3RootsOf,
    closestD3Root,
    isInsideD3,
    isInsideD3Chart,
    containsD3,
    pathOf,
    nodeAt,
    snapshotZone,
    snapshotD3,
    applyDomSync,
    domSyncKey,
    applyLbSync,
    mediaElsOf,
    applyMediaSync,
    applyIframeSync
  };

  root.DeckStageSync = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
