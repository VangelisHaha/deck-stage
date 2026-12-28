'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');

const Sync = require('../kernel/stage-sync');
const IframeSync = require('../src/iframe-sync');
const { RemoteServer } = require('../src/remote');
const { lanInterfaces, lanAddresses } = require('../src/util');

test('isEditableTarget 识别输入框、下拉框与富文本，放行普通按钮与容器', () => {
  const mk = (tag, extra = {}) => ({ nodeType: 1, tagName: tag, ...extra });
  assert.equal(Sync.isEditableTarget(mk('INPUT', { type: 'text' })), true);
  assert.equal(Sync.isEditableTarget(mk('INPUT', { type: 'search' })), true);
  assert.equal(Sync.isEditableTarget(mk('TEXTAREA')), true);
  assert.equal(Sync.isEditableTarget(mk('SELECT')), true);
  assert.equal(Sync.isEditableTarget(mk('DIV', { isContentEditable: true })), true);
  assert.equal(Sync.isEditableTarget(mk('SPAN', {
    closest: (sel) => (sel === '[contenteditable]' ? { getAttribute: () => 'true' } : null)
  })), true);

  assert.equal(Sync.isEditableTarget(mk('INPUT', { type: 'button' })), false);
  assert.equal(Sync.isEditableTarget(mk('INPUT', { type: 'submit' })), false);
  assert.equal(Sync.isEditableTarget(mk('BUTTON')), false);
  assert.equal(Sync.isEditableTarget(mk('DIV')), false);
  assert.equal(Sync.isEditableTarget(null), false);
});

test('applyDomSync 同步属性、文本和 HTML 并打上 data-mirror 标记', () => {
  const attrs = new Map([['class', 'tab']]);
  const textNode = { nodeType: 3, data: '旧文案' };
  const btn = {
    nodeType: 1,
    childNodes: [textNode],
    innerHTML: '',
    attributes: [{ name: 'class', value: 'tab' }, { name: 'data-old', value: '1' }],
    setAttribute(k, v) { attrs.set(k, v); },
    removeAttribute(k) { attrs.delete(k); }
  };
  const zone = { nodeType: 1, childNodes: [btn] };
  let mirrored = false;
  const doc = {
    documentElement: { setAttribute(k) { if (k === 'data-mirror') mirrored = true; } },
    querySelectorAll: (sel) => (sel === '#slides [data-sync]' ? [zone] : [])
  };

  Sync.applyDomSync(doc, { zi: 0, path: [0], op: 'attr', name: 'class', value: 'tab is-active' });
  assert.equal(mirrored, true);
  assert.equal(attrs.get('class'), 'tab is-active');

  Sync.applyDomSync(doc, { zi: 0, path: [0, 0], op: 'text', value: '新文案' });
  assert.equal(textNode.data, '新文案');

  Sync.applyDomSync(doc, { zi: 0, path: [0], op: 'attrs', attrs: { class: 'tab done' } });
  assert.equal(attrs.has('data-old'), false);
  assert.equal(attrs.get('class'), 'tab done');
});

test('iframe 同步：重放点击、受控输入与比例滚动，并跳过 data-no-sync 元素', () => {
  let clicked = 0;
  let skippedClicked = 0;
  const events = [];

  class FakeEvent {
    constructor(type, opts = {}) { this.type = type; Object.assign(this, opts); }
  }

  let protoSetterValue = '';
  class FakeHTMLInputElement {}
  Object.defineProperty(FakeHTMLInputElement.prototype, 'value', {
    get() { return protoSetterValue; },
    set(v) { protoSetterValue = v; }
  });

  const actionBtn = {
    nodeType: 1,
    tagName: 'BUTTON',
    id: '',
    closest: () => null,
    dispatchEvent(ev) { events.push(ev.type); },
    click() { clicked += 1; }
  };
  const writeBtn = {
    nodeType: 1,
    tagName: 'BUTTON',
    id: 'dangerBtn',
    closest: (sel) => (sel === '[data-no-sync]' ? {} : null),
    dispatchEvent() {},
    click() { skippedClicked += 1; }
  };
  const searchInput = Object.assign(new FakeHTMLInputElement(), {
    nodeType: 1,
    tagName: 'INPUT',
    type: 'text',
    id: 'caseQuery',
    closest: () => null,
    dispatchEvent(ev) { events.push(ev.type); }
  });
  const scrollBox = {
    nodeType: 1,
    tagName: 'DIV',
    scrollWidth: 1000,
    clientWidth: 500,
    scrollHeight: 2000,
    clientHeight: 400,
    scrollLeft: 0,
    scrollTop: 0,
    closest: () => null
  };

  const body = {
    nodeType: 1,
    children: [actionBtn, writeBtn, searchInput, scrollBox]
  };
  for (const child of body.children) child.parentElement = body;

  const doc = {
    body,
    getElementById: (id) => body.children.find((c) => c.id === id) || null
  };
  const win = {
    innerWidth: 1200,
    innerHeight: 800,
    Event: FakeEvent,
    InputEvent: FakeEvent,
    MouseEvent: FakeEvent,
    PointerEvent: FakeEvent,
    HTMLInputElement: FakeHTMLInputElement
  };

  const path0 = IframeSync.domPathOf(doc, actionBtn);
  assert.deepEqual(path0, [0]);
  assert.equal(IframeSync.applyClickSync(win, doc, { op: 'click', path: path0, hint: { tag: 'button' }, rx: 0.2, ry: 0.3 }), true);
  assert.equal(clicked, 1);

  // 标记了 data-no-sync 的写操作按钮不会重放点击
  assert.equal(IframeSync.applyClickSync(win, doc, { op: 'click', path: [1], hint: { tag: 'button', id: 'dangerBtn' }, rx: 0.5, ry: 0.5 }), false);
  assert.equal(skippedClicked, 0);

  // 受控输入框走原型 setter 并触发 input + change
  events.length = 0;
  assert.equal(IframeSync.applyControlValue(win, searchInput, { eventType: 'change', value: 'BCC-2026' }), true);
  assert.equal(protoSetterValue, 'BCC-2026');
  assert.deepEqual(events, ['input', 'change']);

  // 滚动按可滚比例换算
  assert.equal(IframeSync.applyScrollSync(doc, { isDoc: false, path: [3], sx: 0.5, sy: 0.25 }), true);
  assert.equal(scrollBox.scrollLeft, 250);
  assert.equal(scrollBox.scrollTop, 400);
});

test('buildSubframeScript 只采集真实事件并校验观众窗消息来源', () => {
  const posted = [];
  const presenterListeners = new Map();
  const topProxy = { postMessage: (msg) => posted.push(msg) };
  const presenterCtx = {
    window: null,
    document: { activeElement: null, addEventListener() {}, body: { children: [] } },
    location: { href: 'http://192.168.162.9:19736/cases' },
    history: { pushState() {}, replaceState() {} },
    innerWidth: 1000,
    innerHeight: 800,
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout() {},
    requestAnimationFrame: (fn) => { fn(); return 1; },
    addEventListener: (ev, fn) => presenterListeners.set(ev, fn)
  };
  presenterCtx.window = presenterCtx;
  presenterCtx.top = topProxy;
  vm.runInNewContext(IframeSync.buildSubframeScript('presenter'), presenterCtx);

  const btn = { nodeType: 1, tagName: 'BUTTON', parentElement: presenterCtx.document.body, closest: () => null, getAttribute: () => '' };
  presenterCtx.document.body.children.push(btn);

  // 非真实点击（isTrusted = false）忽略
  presenterListeners.get('click')({ isTrusted: false, button: 0, target: btn, type: 'click', clientX: 200, clientY: 400 });
  const clickMsgs1 = posted.filter((m) => m.op === 'click');
  assert.equal(clickMsgs1.length, 0);

  // 真实点击正常上报归一化坐标和路径
  presenterListeners.get('click')({ isTrusted: true, button: 0, target: btn, type: 'click', clientX: 250, clientY: 400 });
  const clickMsgs2 = posted.filter((m) => m.op === 'click');
  assert.equal(clickMsgs2.length, 1);
  assert.deepEqual(Array.from(clickMsgs2[0].path), [0]);
  assert.equal(clickMsgs2[0].rx, 0.25);
  assert.equal(clickMsgs2[0].ry, 0.5);

  // 子帧焦点防困：普通元素按 ArrowRight / PageDown 透传翻页，按 Escape 回收焦点；输入框内按 ArrowRight 不误触翻页
  presenterListeners.get('keydown')({ key: 'ArrowRight', target: btn, preventDefault() {} });
  presenterListeners.get('keydown')({ key: 'Escape', target: btn, preventDefault() {} });
  const inputNode = { nodeType: 1, tagName: 'INPUT', type: 'text', blur() {} };
  presenterListeners.get('keydown')({ key: 'ArrowRight', target: inputNode, preventDefault() {} });
  const navMsgs = posted.filter((m) => m.op === 'nav-key');
  assert.equal(navMsgs.length, 1);
  assert.equal(navMsgs[0].dir, 1);
  assert.equal(posted.some((m) => m.op === 'refocus'), true);

  // 观众窗口子帧忽略非 window.top 发来的伪造消息
  let audienceClicked = 0;
  const audienceListeners = new Map();
  const audienceBtn = {
    nodeType: 1, tagName: 'BUTTON', closest: () => null,
    dispatchEvent() {}, click() { audienceClicked += 1; }
  };
  const audienceBody = { nodeType: 1, children: [audienceBtn] };
  audienceBtn.parentElement = audienceBody;
  class Ev { constructor(type) { this.type = type; } }
  const audienceTop = {};
  const audienceCtx = {
    window: null,
    top: audienceTop,
    document: { body: audienceBody, getElementById: () => null },
    location: { href: 'http://192.168.162.9:19736/cases', replace() {} },
    innerWidth: 1000,
    innerHeight: 800,
    Event: Ev, InputEvent: Ev, MouseEvent: Ev, PointerEvent: Ev,
    setTimeout, clearTimeout,
    addEventListener: (ev, fn) => audienceListeners.set(ev, fn)
  };
  audienceCtx.window = audienceCtx;
  vm.runInNewContext(IframeSync.buildSubframeScript('audience'), audienceCtx);

  audienceListeners.get('message')({ source: {}, data: { __dsReplay: 1, op: 'click', path: [0], rx: 0.1, ry: 0.1 } });
  assert.equal(audienceClicked, 0);

  audienceListeners.get('message')({ source: audienceTop, data: { __dsReplay: 1, op: 'click', path: [0], rx: 0.1, ry: 0.1 } });
  assert.equal(audienceClicked, 1);
});

test('访客大屏服务：开放真实幻灯资源、对访客屏蔽演讲台词、转发实时光标事件', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deckstage-visitor-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>大屏测试</title><section class="slide" data-t="首页">正文</section><script src="notes.js"></script><script src="/_deckstage/deck.js"></script>');
  fs.writeFileSync(path.join(dir, 'notes.js'), 'window.__NOTES = { "首页": { text: "机密演讲台词不能给访客看" } };');

  const server = new RemoteServer({
    onCommand: async () => true,
    onChange() {},
    getDeckRoot: () => dir
  });
  await server.start();

  const request = (reqPath, { cookie, waitEvent = '' } = {}) => new Promise((resolve, reject) => {
    const headers = { Connection: 'close' };
    if (cookie) headers.Cookie = cookie;
    const req = http.request({
      hostname: '127.0.0.1', port: server.port, path: reqPath, method: 'GET',
      headers, agent: new http.Agent({ keepAlive: false })
    }, (res) => {
      let text = '';
      res.on('data', (chunk) => {
        text += chunk;
        if (waitEvent && text.includes(`event: ${waitEvent}`)) {
          resolve({ status: res.statusCode, headers: res.headers, text });
          req.destroy();
        }
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.setTimeout(3000, () => req.destroy(new Error('timeout: ' + reqPath)));
    req.on('error', reject);
    req.end();
  });

  try {
    // 未鉴权不能读稿子
    assert.equal((await request('/deck/index.html')).status, 401);

    const vRes = await request('/?v=' + server.visitorToken);
    assert.equal(vRes.status, 302);
    const visitorCookie = vRes.headers['set-cookie'][0].split(';')[0];

    const rRes = await request('/?t=' + server.token);
    const remoteCookie = rRes.headers['set-cookie'][0].split(';')[0];
    const pRes = await request('/?p=' + server.tabletToken);
    assert.equal(pRes.status, 302);
    assert.equal(pRes.headers.location, '/pad.html');
    const tabletCookie = pRes.headers['set-cookie'][0].split(';')[0];

    // 访客能加载真实幻灯片与内核脚本
    const deckHtml = await request('/deck/index.html?visitor=1', { cookie: visitorCookie });
    assert.equal(deckHtml.status, 200);
    assert.match(deckHtml.text, /大屏测试/);
    assert.equal((await request('/_deckstage/deck.js', { cookie: visitorCookie })).status, 200);
    assert.equal((await request('/_deckstage/stage-sync.js')).status, 200);

    // 访客拉取 notes.js 时台词被清空，遥控端不受影响
    const visitorNotes = await request('/deck/notes.js', { cookie: visitorCookie });
    assert.equal(visitorNotes.status, 200);
    assert.doesNotMatch(visitorNotes.text, /机密演讲台词/);
    const tabletNotes = await request('/deck/notes.js', { cookie: tabletCookie });
    assert.match(tabletNotes.text, /机密演讲台词/);
    const remoteNotes = await request('/deck/notes.js', { cookie: remoteCookie });
    assert.match(remoteNotes.text, /机密演讲台词/);

    const pad = await request('/pad.html?mode=presenter', { cookie: tabletCookie });
    assert.equal(pad.status, 200);
    assert.match(pad.text, /平板放映/);
    assert.match(pad.text, /\/api\/decks/);
    assert.match(pad.text, /DeckStageHost/);

    // SSE 状态推送：遥控端保留台词，访客端剥离台词且能收到实时 pointer 事件
    server.broadcast({ live: true, deckId: '1:0', page: 0, total: 1, slide: { t: '首页', text: '机密演讲台词不能给访客看' } });
    const visitorState = await request('/api/events', { cookie: visitorCookie, waitEvent: 'state' });
    assert.match(visitorState.text, /首页/);
    assert.doesNotMatch(visitorState.text, /机密演讲台词/);

    const remoteState = await request('/api/events', { cookie: remoteCookie, waitEvent: 'state' });
    assert.match(remoteState.text, /机密演讲台词/);
    const tabletState = await request('/api/events', { cookie: tabletCookie, waitEvent: 'state' });
    assert.match(tabletState.text, /机密演讲台词/);

    const pointerStreamPromise = request('/api/events', { cookie: visitorCookie, waitEvent: 'pointer' });
    setTimeout(() => server.broadcastEvent('pointer', { k: 'm', x: 0.4, y: 0.6 }, 'visitor'), 40);
    const pointerStream = await pointerStreamPromise;
    assert.match(pointerStream.text, /"x":0\.4/);
  } finally {
    await server.stop();
  }
});

test('lanAddresses 过滤 Clash Fake-IP 与 VPN 虚拟网卡，物理网卡优先且纯虚拟网兜底可用', () => {
  const mixed = {
    lo0: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
    utun3: [
      { family: 'IPv4', internal: false, address: '198.18.0.1' },
      { family: 'IPv4', internal: false, address: '10.8.0.5' }
    ],
    docker0: [{ family: 'IPv4', internal: false, address: '172.17.0.1' }],
    en5: [{ family: 'IPv4', internal: false, address: '169.254.12.3' }, { family: 'IPv4', internal: false, address: '10.20.30.40' }],
    en0: [{ family: 'IPv4', internal: false, address: '192.168.31.88' }]
  };
  assert.deepEqual(lanAddresses(mixed), ['192.168.31.88', '10.20.30.40']);
  assert.deepEqual(lanInterfaces(mixed).map((x) => x.name), ['en0', 'en5']);

  // 仅存在 Tailscale/VPN 虚拟网卡时保留非 Fake-IP 地址兜底
  const vpnOnly = {
    utun2: [{ family: 'IPv4', internal: false, address: '198.18.0.1' }, { family: 'IPv4', internal: false, address: '100.90.1.2' }]
  };
  assert.deepEqual(lanAddresses(vpnOnly), ['100.90.1.2']);
});

test('applyMediaSync 同步播放/暂停、进度、倍速，并在自动播放受限时降级静音重试', async () => {
  let playCalls = 0;
  let pauseCalls = 0;
  const video = {
    paused: true,
    currentTime: 0,
    playbackRate: 1,
    muted: false,
    volume: 1,
    play() {
      playCalls += 1;
      if (playCalls === 1 && !this.muted) return Promise.reject(new Error('NotAllowedError'));
      this.paused = false;
      return Promise.resolve();
    },
    pause() {
      pauseCalls += 1;
      this.paused = true;
    }
  };
  const doc = { querySelectorAll: (sel) => (sel === '#slides video, #slides audio' ? [video] : []) };

  assert.equal(Sync.applyMediaSync(doc, { mi: 0, paused: false, currentTime: 8.5, playbackRate: 1.5, muted: false, volume: 0.7, seek: true }), true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(video.currentTime, 8.5);
  assert.equal(video.playbackRate, 1.5);
  assert.equal(video.muted, true);
  assert.equal(video.paused, false);
  assert.equal(playCalls, 2);

  assert.equal(Sync.applyMediaSync(doc, { mi: 0, paused: true, currentTime: 8.7 }), true);
  assert.equal(pauseCalls, 1);
  assert.equal(video.paused, true);
  assert.equal(video.currentTime, 8.5); // 偏差 <= 0.35s 不抖动重置
});

test('applyIframeSync 同源重放点击与滚动，跨域透传 postMessage 与 url', () => {
  let clicked = 0;
  const btn = { nodeType: 1, tagName: 'BUTTON', closest: () => null, click() { clicked += 1; } };
  const sameDoc = { body: { children: [btn] }, defaultView: { innerWidth: 800, innerHeight: 600 } };
  const posted = [];
  const crossFrame = {
    src: 'http://127.0.0.1:19736/cases',
    getAttribute(k) { return k === 'src' ? this.src : ''; },
    get contentDocument() { throw new Error('cross-origin'); },
    contentWindow: { postMessage(msg) { posted.push(msg); } }
  };
  const sameFrame = { contentDocument: sameDoc, contentWindow: sameDoc.defaultView };
  const doc = { querySelectorAll: (sel) => (sel === '#slides iframe' ? [sameFrame, crossFrame] : []) };

  assert.equal(Sync.applyIframeSync(doc, { fi: 0, op: 'click', path: [0], hint: { tag: 'button' }, rx: 0.2, ry: 0.3 }), true);
  assert.equal(clicked, 1);

  assert.equal(Sync.applyIframeSync(doc, { fi: 1, op: 'click', path: [0], rx: 0.5, ry: 0.5 }), true);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].__dsReplay, 1);
});

test('3D 状态同步走独立 d3 op 并按模型索引去重，禁止通用 data-sync 覆盖 WebGL 容器与联动图表', () => {
  const attrs = new Map();
  const syncNodeAttrs = new Map();
  const syncNode = {
    nodeType: 1,
    tagName: 'I',
    className: 'd3-sync-state',
    attributes: [],
    getAttribute(k) { return syncNodeAttrs.has(k) ? syncNodeAttrs.get(k) : null; },
    setAttribute(k, v) { syncNodeAttrs.set(k, String(v)); },
    hasAttribute(k) { return syncNodeAttrs.has(k); },
    removeAttribute(k) { syncNodeAttrs.delete(k); }
  };
  const canvas = {
    nodeType: 1,
    tagName: 'CANVAS',
    className: 'd3-canvas',
    styleSet: 0,
    setAttribute() { this.styleSet += 1; },
    removeAttribute() { this.styleSet += 1; }
  };
  const d3Root = {
    nodeType: 1,
    tagName: 'DIV',
    className: 'deck-3d theme-paper',
    innerHTML: 'ORIGINAL_WEBGL',
    attributes: [{ name: 'data-3d', value: 'kinematics' }],
    childNodes: [canvas, syncNode],
    getAttribute(k) {
      if (k === 'data-3d') return 'kinematics';
      if (k === 'class') return this.className;
      return attrs.has(k) ? attrs.get(k) : null;
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    hasAttribute(k) { return k === 'data-3d' || attrs.has(k); },
    removeAttribute(k) { attrs.delete(k); },
    querySelector(sel) { return sel === '.d3-sync-state' ? syncNode : null; }
  };
  canvas.parentNode = d3Root;
  syncNode.parentNode = d3Root;

  const chartBox = {
    nodeType: 1,
    tagName: 'DIV',
    innerHTML: '<svg id="live"></svg>',
    attributes: [{ name: 'data-3d-chart', value: 'kinematics' }],
    childNodes: [],
    hasAttribute(k) { return k === 'data-3d-chart'; },
    getAttribute(k) { return k === 'data-3d-chart' ? 'kinematics' : null; },
    setAttribute() {},
    removeAttribute() {}
  };
  const siblingBtn = {
    nodeType: 1,
    tagName: 'BUTTON',
    className: 'plain',
    innerHTML: '旧按钮',
    attributes: [{ name: 'class', value: 'plain' }],
    childNodes: [],
    hasAttribute() { return false; },
    getAttribute(k) { return k === 'class' ? this.className : null; },
    setAttribute(k, v) { if (k === 'class') this.className = v; },
    removeAttribute() {}
  };
  const zone = {
    nodeType: 1,
    tagName: 'DIV',
    childNodes: [d3Root, chartBox, siblingBtn],
    innerHTML: 'ZONE_ORIGINAL',
    querySelector(sel) { return sel.includes('data-3d') ? d3Root : null; },
    querySelectorAll() { return [d3Root, canvas, syncNode, chartBox, siblingBtn]; }
  };
  d3Root.parentNode = zone;
  chartBox.parentNode = zone;
  siblingBtn.parentNode = zone;

  let mirrored = false;
  const doc = {
    documentElement: { setAttribute(k) { if (k === 'data-mirror') mirrored = true; } },
    querySelectorAll(sel) {
      if (sel === '#slides [data-sync]') return [zone];
      if (sel === '#slides [data-3d], #slides [data-scene]') return [d3Root];
      return [];
    }
  };

  // domSyncKey 按模型索引去重
  assert.equal(Sync.domSyncKey({ op: 'd3', di: 0, value: '{}' }), 'd3:0');
  assert.equal(Sync.domSyncKey({ op: 'd3', di: 1, value: '{}' }), 'd3:1');

  // op: 'd3' 正确写入宿主 data-3d-s 与内部 .d3-sync-state data-s
  const payload = JSON.stringify({ cam: { az: 24, el: 16, dist: 9.5, target: [0, 1, 0] }, params: { progress: 0.52 } });
  Sync.applyDomSync(doc, { op: 'd3', di: 0, value: payload });
  assert.equal(mirrored, true);
  assert.equal(attrs.get('data-3d-s'), payload);
  assert.equal(syncNodeAttrs.get('data-s'), payload);

  // snapshotD3 能读取状态；snapshotZone 跳过 3D 根、内部节点及联动图表
  const d3Snap = [];
  Sync.snapshotD3(doc, (m) => d3Snap.push(m));
  assert.deepEqual(d3Snap, [{ op: 'd3', di: 0, value: payload }]);

  const zoneSnap = [];
  Sync.snapshotZone(zone, 0, (m) => zoneSnap.push(m));
  assert.equal(zoneSnap.length, 1);
  assert.deepEqual(zoneSnap[0].path, [2]);

  // 防御性拦截：通用 op:'html' / 'attr' 均不能破坏 3D 容器、内部节点或联动图表
  Sync.applyDomSync(doc, { zi: 0, path: [0], op: 'html', value: '<canvas class="dead"></canvas>' });
  Sync.applyDomSync(doc, { zi: 0, path: [0], op: 'attr', name: 'class', value: 'broken' });
  Sync.applyDomSync(doc, { zi: 0, path: [0, 0], op: 'attr', name: 'style', value: 'left:999px' });
  Sync.applyDomSync(doc, { zi: 0, path: [1], op: 'html', value: '<svg id="clobbered"></svg>' });
  Sync.applyDomSync(doc, { zi: 0, path: [], op: 'html', value: 'CLOBBERED_ZONE' });
  assert.equal(d3Root.innerHTML, 'ORIGINAL_WEBGL');
  assert.equal(d3Root.className, 'deck-3d theme-paper');
  assert.equal(canvas.styleSet, 0);
  assert.equal(chartBox.innerHTML, '<svg id="live"></svg>');
  assert.equal(zone.innerHTML, 'ZONE_ORIGINAL');

  // 非 3D 同级控件依然正常同步
  Sync.applyDomSync(doc, { zi: 0, path: [2], op: 'attr', name: 'class', value: 'plain is-on' });
  assert.equal(siblingBtn.className, 'plain is-on');
});
