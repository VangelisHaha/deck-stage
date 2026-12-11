'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeAddress, baseAddress } = require('../mobile/www/connection');

test('手机连接支持裸 IP、端口、完整链接与 IPv6，保留显式标准端口', () => {
  assert.equal(normalizeAddress(' 192.168.1.2 '), 'http://192.168.1.2:18899/');
  assert.equal(normalizeAddress('192.168.1.2:19999'), 'http://192.168.1.2:19999/');
  assert.equal(normalizeAddress('http://192.168.1.2:80'), 'http://192.168.1.2/');
  assert.equal(normalizeAddress('192.168.1.2:80'), 'http://192.168.1.2/');
  assert.equal(normalizeAddress('https://computer.local'), 'https://computer.local/');
  assert.equal(normalizeAddress('[fd00::2]:18899'), 'http://[fd00::2]:18899/');
  assert.equal(normalizeAddress('192.168.1.2/pad.html'), 'http://192.168.1.2:18899/pad.html');
  assert.equal(normalizeAddress('http://computer.local:18899/pad.html?connect=1'), 'http://computer.local:18899/pad.html');
});

test('二维码链接保留配对令牌，舍弃无关参数', () => {
  assert.equal(normalizeAddress('http://192.168.1.2:18899/?t=abc&other=1'), 'http://192.168.1.2:18899/?t=abc');
  assert.equal(baseAddress('http://192.168.1.2:18899/pad.html?p=abc'), 'http://192.168.1.2:18899/');
});

test('拒绝本机地址、脚本协议、用户名和非遥控路径', () => {
  for (const input of ['', 'localhost:18899', '127.0.0.1', '[::1]', 'javascript://alert',
    'file:///tmp/foo', 'http://user:pass@computer.local', 'http://computer.local/admin', 'http://computer.local/#x']) {
    assert.throws(() => normalizeAddress(input), undefined, input);
  }
});

// 真正走 HTTP：验证手机复用的配对 cookie、状态流、控制和过期链接。
test('遥控服务支持配对、状态推送、命令与过期二维码拒绝', async () => {
  const http = require('node:http');
  const { RemoteServer } = require('../src/remote');
  const commands = [];
  const selectedDecks = [];
  const server = new RemoteServer({
    onCommand: async (cmd) => { commands.push(cmd); return true; },
    onDecks: () => ({ decks: [{ id: '/decks/a', title: '课程 A' }], current: '/decks/a' }),
    onSelectDeck: async (id) => { selectedDecks.push(id); return { ok: true, current: id }; },
    onChange() {}
  });
  await server.start();
  const request = (path, { cookie, body, stream = false } = {}) => new Promise((resolve, reject) => {
    const headers = { Connection: 'close' };
    if (cookie) headers.Cookie = cookie;
    const req = http.request({ hostname: '127.0.0.1', port: server.port, path,
      method: body ? 'POST' : 'GET', headers, agent: new http.Agent({ keepAlive: false }) }, (res) => {
      let text = '';
      res.on('data', (chunk) => {
        text += chunk;
        if (stream && text.includes('event: state')) {
          resolve({ status: res.statusCode, headers: res.headers, text });
          req.destroy();
        }
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.setTimeout(3000, () => req.destroy(new Error('请求超时：' + path)));
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
  try {
    const hello = await request('/api/hello');
    assert.equal(hello.status, 200);
    const helloInfo = JSON.parse(hello.text);
    assert.equal(helloInfo.ok, true);
    assert.equal(helloInfo.name, server.name);
    assert.equal(helloInfo.version, server.version);
    assert.ok(helloInfo.base.startsWith('http://'));
    assert.equal((await request('/api/me')).status, 401);
    assert.equal((await request('/?t=expired')).status, 403);
    assert.equal((await request('/api/pair', { body: { code: 'wrong' } })).status, 403);
    const visitor = await request('/?v=' + server.visitorToken);
    assert.equal(visitor.status, 302);
    const visitorCookie = visitor.headers['set-cookie'][0].split(';')[0];
    assert.equal((await request('/api/me', { cookie: visitorCookie })).status, 200);
    const tablet = await request('/?p=' + server.tabletToken);
    assert.equal(tablet.status, 302);
    assert.equal(tablet.headers.location, '/pad.html');
    const tabletCookie = tablet.headers['set-cookie'][0].split(';')[0];
    const tabletMe = await request('/api/me', { cookie: tabletCookie });
    assert.equal(tabletMe.status, 200);
    assert.equal(JSON.parse(tabletMe.text).role, 'tablet');
    const paired = await request('/api/pair', { body: { code: server.code } });
    assert.equal(paired.status, 200);
    const cookie = paired.headers['set-cookie'][0].split(';')[0];
    assert.equal((await request('/api/me', { cookie })).status, 200);
    const pairedTablet = await request('/api/pair', { body: { code: server.code, role: 'tablet' } });
    assert.equal(pairedTablet.status, 200);
    const pairedTabletCookie = pairedTablet.headers['set-cookie'][0].split(';')[0];
    const pairedTabletMe = await request('/api/me', { cookie: pairedTabletCookie });
    assert.equal(JSON.parse(pairedTabletMe.text).role, 'tablet');
    const decks = await request('/api/decks', { cookie: tabletCookie });
    assert.equal(decks.status, 200);
    assert.deepEqual(JSON.parse(decks.text), { decks: [{ id: '/decks/a', title: '课程 A' }], current: '/decks/a' });
    assert.equal((await request('/api/decks', { cookie })).status, 403);
    assert.equal((await request('/api/decks', { cookie: pairedTabletCookie })).status, 200);
    assert.equal((await request('/api/deck', { cookie: tabletCookie, body: { id: '/decks/a' } })).status, 200);
    assert.deepEqual(selectedDecks, ['/decks/a']);
    assert.equal((await request('/api/deck', { cookie: tabletCookie, body: {} })).status, 400);
    assert.equal((await request('/api/deck', { cookie, body: { id: '/decks/a' } })).status, 403);
    const presenter = await request('/?p=' + server.tabletToken + '&mode=presenter');
    assert.equal(presenter.headers.location, '/pad.html?mode=presenter');
    server.broadcast({ live: true, page: 0, total: 2, slide: { t: '第一页', text: '台词' } });
    const stream = await request('/api/events', { cookie, stream: true });
    assert.match(stream.text, /第一页/);
    assert.equal((await request('/api/cmd', { cookie: tabletCookie, body: { cmd: 'next' } })).status, 403);
    assert.equal((await request('/api/pad', { cookie: tabletCookie, body: { cmd: 'goto', n: 2 } })).status, 200);
    assert.deepEqual(commands, [{ cmd: 'goto', n: 2 }]);
    assert.equal((await request('/api/pad', { cookie: visitorCookie, body: { cmd: 'next' } })).status, 403);
    assert.equal((await request('/api/pad', { cookie, body: { cmd: 'next' } })).status, 403);
    assert.equal((await request('/api/pad', { cookie: tabletCookie, body: { cmd: 'goto' } })).status, 400);
    await request('/api/cmd', { cookie, body: { cmd: 'next' } });
    assert.deepEqual(commands, [{ cmd: 'goto', n: 2 }, { cmd: 'next' }]);
    assert.equal((await request('/api/cmd', { cookie: visitorCookie, body: { cmd: 'next' } })).status, 403);
    const qr = await request('/?t=' + server.token);
    assert.equal(qr.status, 302);
    assert.ok(qr.headers['set-cookie']);
    server.reset();
    assert.equal((await request('/api/me', { cookie })).status, 401);
  } finally { await server.stop(); }
});

test('平板配对写入持久配置，局域网服务重启后仍可直接访问', async () => {
  const http = require('node:http');
  const { RemoteServer } = require('../src/remote');
  let saved = {};
  const options = {
    onCommand: async () => true,
    onDecks: () => ({ decks: [{ id: '/decks/a', title: '课程 A' }], current: null }),
    onSelectDeck: async (id) => ({ ok: true, current: id }),
    loadDevices: () => JSON.parse(JSON.stringify(saved)),
    saveDevices: (devices) => { saved = JSON.parse(JSON.stringify(devices)); },
    name: '测试 Mac',
    version: '9.9.9',
    onChange() {}
  };
  const request = (server, path, { cookie, body } = {}) => new Promise((resolve, reject) => {
    const headers = { Connection: 'close' };
    if (cookie) headers.Cookie = cookie;
    const req = http.request({
      hostname: '127.0.0.1', port: server.port, path,
      method: body ? 'POST' : 'GET', headers, agent: new http.Agent({ keepAlive: false })
    }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.setTimeout(3000, () => req.destroy(new Error('请求超时：' + path)));
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });

  const first = new RemoteServer(options);
  await first.start();
  let cookie;
  try {
    const paired = await request(first, '/api/pair', { body: { code: first.code, role: 'tablet' } });
    assert.equal(paired.status, 200);
    cookie = paired.headers['set-cookie'][0].split(';')[0];
    assert.equal(Object.values(saved)[0].role, 'tablet');
  } finally {
    await first.stop();
  }

  const second = new RemoteServer(options);
  await second.start();
  try {
    assert.notEqual(second.token, '');
    const me = await request(second, '/api/me', { cookie });
    assert.equal(me.status, 200);
    assert.equal(JSON.parse(me.text).role, 'tablet');
    assert.equal(JSON.parse(me.text).name, '测试 Mac');
    assert.equal((await request(second, '/api/decks', { cookie })).status, 200);
  } finally {
    await second.stop();
  }
});

test('遥控默认端口被占用时只启动一个保活定时器，关闭后全部释放', async () => {
  const http = require('node:http');
  const { RemoteServer } = require('../src/remote');
  const occupied = http.createServer();
  const ownsPort = await new Promise((resolve) => {
    occupied.once('error', () => resolve(false));
    occupied.listen(18899, '0.0.0.0', () => resolve(true));
  });
  const originalSet = global.setInterval;
  const originalClear = global.clearInterval;
  const timers = new Set();
  global.setInterval = (...args) => { const handle = originalSet(...args); timers.add(handle); return handle; };
  global.clearInterval = (handle) => { timers.delete(handle); originalClear(handle); };
  const server = new RemoteServer({ onCommand() {}, onChange() {} });
  try {
    await server.start();
    assert.notEqual(server.port, 18899);
    assert.equal(timers.size, 1);
    await server.stop();
    assert.equal(timers.size, 0);
  } finally {
    if (server.enabled) await server.stop();
    for (const handle of timers) originalClear(handle);
    global.setInterval = originalSet;
    global.clearInterval = originalClear;
    if (ownsPort) await new Promise((resolve) => occupied.close(resolve));
  }
});

test('扫码仅接受带配对令牌的遥控链接，取消以外的无关二维码给中文提示', () => {
  const { normalizeScanResult } = require('../mobile/www/connection');
  assert.equal(normalizeScanResult('http://192.168.1.2:18899/?t=token'), 'http://192.168.1.2:18899/?t=token');
  for (const value of ['hello', 'https://example.com/', 'https://example.com/path?t=abc', 'javascript://foo?t=x']) {
    assert.throws(() => normalizeScanResult(value), /请扫描 DeckStage/);
  }
});

test('连接页保存电脑、显示状态，扫码与手动连接都走统一地址处理', async () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const { normalizeAddress, baseAddress, normalizeScanResult } = require('../mobile/www/connection');
  const flush = async () => {
    for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  class Node {
    constructor(tag) {
      this.tagName = tag;
      this.children = [];
      this.className = '';
      this.value = '';
      this.hidden = false;
      this.disabled = false;
      this.textContent = '';
      this.handlers = {};
    }
    set textContent(value) { this._text = String(value); if (!value) this.children = []; }
    get textContent() { return this._text; }
    appendChild(node) { this.children.push(node); return node; }
    setAttribute(name, value) { this[name] = value; }
    addEventListener(name, fn) { this.handlers[name] = fn; }
  }
  async function scenario(result, scanError, probeInfo) {
    const ids = ['address', 'error', 'connect', 'scan', 'connectForm', 'computers', 'empty', 'savedCount'];
    const elements = Object.fromEntries(ids.map((id) => [id, new Node(id)]));
    const connections = [];
    const saved = new Map();
    let tick = null;
    const plugin = {
      scan: async () => { if (scanError) throw new Error(scanError); return result; },
      connect: async ({ url }) => connections.push(url),
      probe: async () => probeInfo || {
        ok: true, online: true, paired: true, name: '演示 Mac', host: '192.168.1.2', version: '9.9.9'
      }
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../mobile/www/app.js'), 'utf8'), {
      document: {
        getElementById: (id) => elements[id],
        createElement: (tag) => new Node(tag),
        addEventListener() {},
        visibilityState: 'visible'
      },
      window: {
        Capacitor: { Plugins: { DeckStageRemote: plugin } },
        addEventListener() {}
      },
      DeckStageConnection: { normalizeAddress, baseAddress, normalizeScanResult }, URL,
      localStorage: {
        getItem: (k) => saved.has(k) ? saved.get(k) : null,
        setItem: (k, v) => saved.set(k, v),
        removeItem: (k) => saved.delete(k)
      },
      setInterval: (fn) => { tick = fn; return 0; },
      clearInterval() {}
    });
    await flush();
    return { elements, connections, saved, flush, tick: () => tick && tick() };
  }
  const success = await scenario({ url: 'http://192.168.1.2:18899/?p=abc', cancelled: false });
  await success.elements.scan.onclick();
  await success.tick();
  await success.flush();
  assert.deepEqual(success.connections, ['http://192.168.1.2:18899/?p=abc']);
  const list = JSON.parse(success.saved.get('deckstage.computers.v2'));
  assert.equal(list[0].base, 'http://192.168.1.2:18899/');
  assert.equal(list[0].role, 'tablet');
  assert.equal(list[0].paired, true);
  assert.equal(success.elements.computers.children.length, 1);
  const rowButton = success.elements.computers.children[0].children[0];
  await rowButton.onclick();
  assert.equal(success.connections.at(-1), 'http://192.168.1.2:18899/pad.html');
  assert.equal(success.elements.scan.disabled, false);

  const cancel = await scenario({ cancelled: true });
  await cancel.elements.scan.onclick();
  assert.equal(cancel.connections.length, 0);
  assert.equal(cancel.elements.error.textContent, '');

  const unrelated = await scenario({ cancelled: false, url: 'hello' });
  await unrelated.elements.scan.onclick();
  assert.match(unrelated.elements.error.textContent, /请扫描 DeckStage/);
  assert.equal(unrelated.connections.length, 0);

  const denied = await scenario(null, '相机权限未开启');
  await denied.elements.scan.onclick();
  assert.match(denied.elements.error.textContent, /相机权限未开启/);
  assert.equal(denied.elements.scan.disabled, false);

  const manual = await scenario({ cancelled: true });
  manual.elements.address.value = '192.168.1.7:18899';
  await manual.elements.connectForm.handlers.submit({ preventDefault() {} });
  assert.equal(manual.connections[0], 'http://192.168.1.7:18899/pad.html?connect=1');
  const manualSaved = JSON.parse(manual.saved.get('deckstage.computers.v2'));
  assert.equal(manualSaved[0].base, 'http://192.168.1.7:18899/');
  assert.equal(manualSaved[0].paired, false);
});
