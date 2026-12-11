'use strict';
// 手机遥控与访客同屏服务：绑 0.0.0.0，局域网内的手机/电脑浏览器扫码即可遥控或同步看大屏。
//   GET  /              遥控页（?t=令牌 免输配对码；?v=访客令牌 进入访客大屏）
//   GET  /api/hello     局域网探测：电脑名、地址、版本
//   POST /api/pair      提交 6 位配对码，换设备 cookie
//   GET  /api/events    SSE，推送放映状态与实时画面同步事件（光标、划线、灯箱、data-sync）
//   POST /api/cmd       next / prev / goto / black（仅遥控端可用）
//   POST /api/pad       next / prev / goto（仅平板放映端可用）
//   GET  /deck/*        当前放映稿子的只读舞台资源（已鉴权设备可用；访客端自动屏蔽 notes.js 台词）
//   GET  /_deckstage/*  放映内核资源
// 安全：可由总开关关闭；每次启动生成新令牌和配对码；已配对设备持久保留，可单独断开；配对码按 IP 限速。
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const QRCode = require('qrcode');
const { makeHandler, serveFile, send } = require('./server');
const { kernelFile } = require('./kernel');
const { lanInterfaces, lanAddresses, uaLabel } = require('./util');
const { proxyTarget, proxyHttp, proxyUpgrade, rewriteLocalUrls } = require('./lan');

const ASSET_DIR = path.join(__dirname, 'remote');
const ASSETS = {
  '/pad.html': 'pad.html',
  '/remote.css': 'remote.css', '/remote.js': 'remote.js',
  '/visitor.css': 'visitor.css', '/visitor.js': 'visitor.js'
};
const PREFERRED_PORT = 18899;
const COOKIE = 'ds_dev';
const MAX_FAILS = 5;
const LOCK_MS = 60 * 1000;
const DEVICE_COOKIE_AGE = 10 * 365 * 24 * 60 * 60;
const VISITOR_COOKIE_AGE = 24 * 60 * 60;
const HEARTBEAT_MS = 2 * 60 * 1000;

const rand = (n) => crypto.randomBytes(n).toString('base64url');
const code6 = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
function same(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function readJson(req) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 2048) { req.destroy(); return resolve(null); }
      chunks.push(c);
    });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

function json(res, code, obj, headers = {}) {
  send(res, code, JSON.stringify(obj), Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, headers));
}

function stripNotesForVisitor(state) {
  if (!state || typeof state !== 'object' || !state.slide || !('text' in state.slide)) return state;
  const { text: _text, ...slide } = state.slide;
  return { ...state, slide };
}

class RemoteServer {
  constructor({ onCommand, onInteraction, onChange, getDeckRoot, onDecks, onSelectDeck, loadDevices, saveDevices, name, version }) {
    this.onCommand = onCommand;
    this.onInteraction = onInteraction || (() => ({ ok: false, error: '互动暂不可用' }));
    this.onChange = onChange;
    this.getDeckRoot = getDeckRoot || (() => null);
    this.onDecks = onDecks || (() => ({ decks: [], current: null }));
    this.onSelectDeck = onSelectDeck || (() => ({ error: '当前没有平板共享' }));
    this.loadSavedDevices = loadDevices || (() => ({}));
    this.saveDevices = saveDevices || null;
    this.name = String(name || os.hostname() || 'DeckStage Mac').replace(/\.local$/i, '');
    this.version = String(version || '');
    this.srv = null;
    this.port = 0;
    this.token = '';
    this.visitorToken = '';
    this.tabletToken = '';
    this.code = '';
    this.preferredHost = '';
    this.devices = new Map(); // sid -> { ua, ip, at, role }
    this.conns = new Set();   // SSE 连接 { res, sid }
    this.upgrades = new Set(); // 局域网 WebSocket 代理连接
    this.fails = new Map();   // ip -> { n, until }
    this.lastState = null;
    this.keepAlive = null;
    this.cachedDeck = { root: null, handle: null };
  }

  get enabled() { return !!this.srv; }

  start() {
    if (this.srv) return Promise.resolve();
    this.restoreDevices();
    this.renew();
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => this.handle(req, res));
      srv.on('upgrade', (req, socket, head) => {
        let u;
        try { u = new URL(req.url, 'http://x'); } catch (e) { socket.destroy(); return; }
        const target = proxyTarget(u.pathname);
        if (!target) { socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); return; }
        if (!this.sidOf(req)) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return; }
        const upstream = proxyUpgrade(req, socket, head, { port: target.port, path: target.path + u.search });
        this.upgrades.add(upstream);
        const drop = () => this.upgrades.delete(upstream);
        upstream.on('close', drop);
        socket.on('close', drop);
      });
      const listen = (port) => {
        const onError = (e) => {
          srv.removeListener('listening', onListening);
          if (e.code === 'EADDRINUSE' && port !== 0) return listen(0);
          reject(e);
        };
        const onListening = () => {
          srv.removeListener('error', onError);
          this.srv = srv;
          this.port = srv.address().port;
          this.keepAlive = setInterval(() => this.write(': ping\n\n'), 15000);
          resolve();
        };
        srv.once('error', onError);
        srv.once('listening', onListening);
        srv.listen(port, '0.0.0.0');
      };
      listen(PREFERRED_PORT);
    });
  }

  async stop() {
    if (!this.srv) return;
    this.lastState = null;
    clearInterval(this.keepAlive);
    for (const c of this.conns) c.res.end();
    this.conns.clear();
    for (const up of this.upgrades) up.destroy();
    this.upgrades.clear();
    const srv = this.srv;
    this.srv = null;
    srv.closeAllConnections();
    await new Promise((r) => srv.close(() => r()));
    this.onChange();
  }

  renew() {
    this.token = rand(16);
    this.visitorToken = rand(16);
    this.tabletToken = rand(16);
    this.code = code6();
  }

  // 重置配对：新令牌 + 新配对码，所有已连设备掉线，要重新扫码
  reset() {
    this.renew();
    for (const c of this.conns) c.res.end();
    this.conns.clear();
    this.devices.clear();
    this.persistDevices();
    this.onChange();
  }

  kick(sid) {
    this.devices.delete(sid);
    for (const c of [...this.conns]) if (c.sid === sid) { c.res.end(); this.conns.delete(c); }
    this.persistDevices();
    this.onChange();
  }

  restoreDevices() {
    let saved;
    try { saved = this.loadSavedDevices(); } catch (e) { saved = null; }
    this.devices.clear();
    if (!saved || typeof saved !== 'object') return;
    for (const [sid, value] of Object.entries(saved)) {
      if (!sid || !value || typeof value !== 'object') continue;
      const role = value.role === 'tablet' ? 'tablet' : value.role === 'remote' ? 'remote' : null;
      if (!role) continue;
      this.devices.set(sid, {
        ua: String(value.ua || ''),
        ip: String(value.ip || ''),
        at: Number(value.at) || Date.now(),
        lastSeen: 0,
        role
      });
    }
  }

  persistDevices() {
    if (!this.saveDevices) return;
    const saved = {};
    for (const [sid, device] of this.devices) {
      if (!device || (device.role !== 'tablet' && device.role !== 'remote')) continue;
      saved[sid] = {
        ua: device.ua || '',
        ip: device.ip || '',
        at: device.at || Date.now(),
        lastSeen: device.lastSeen || 0,
        role: device.role
      };
    }
    try { this.saveDevices(saved); } catch (e) { /* 配置写失败不影响本次连接 */ }
  }

  setHost(host) {
    this.preferredHost = String(host || '').trim();
    this.onChange();
  }

  resolveNetwork() {
    const hosts = lanInterfaces().map((x) => ({
      name: x.name,
      address: x.address,
      url: `http://${x.address}:${this.port}`
    }));
    const urls = hosts.map((h) => h.url);
    const chosen = hosts.find((h) => h.address === this.preferredHost) || hosts[0] || null;
    const base = chosen ? chosen.url : `http://127.0.0.1:${this.port}`;
    return { host: chosen ? chosen.address : '127.0.0.1', hosts, urls, base };
  }

  async info() {
    if (!this.enabled) return { enabled: false, devices: [], hosts: [], urls: [] };
    const { host, hosts, urls, base } = this.resolveNetwork();
    const link = `${base}/?t=${this.token}`;
    const visitorLink = `${base}/?v=${this.visitorToken}`;
    const tabletLink = `${base}/?p=${this.tabletToken}`;
    const svg = await QRCode.toString(link, { type: 'svg', margin: 1, color: { dark: '#121212', light: '#FAF8F3' } });
    const visitorSvg = await QRCode.toString(visitorLink, { type: 'svg', margin: 1, color: { dark: '#121212', light: '#FAF8F3' } });
    const tabletSvg = await QRCode.toString(tabletLink, { type: 'svg', margin: 1, color: { dark: '#121212', light: '#FAF8F3' } });
    const online = new Set([...this.conns].map((c) => c.sid));
    return {
      enabled: true,
      name: this.name,
      version: this.version,
      host,
      hosts,
      base,
      urls,
      code: this.code,
      qr: 'data:image/svg+xml;utf8,' + encodeURIComponent(svg),
      visitorQr: 'data:image/svg+xml;utf8,' + encodeURIComponent(visitorSvg),
      visitorUrl: visitorLink,
      tabletQr: 'data:image/svg+xml;utf8,' + encodeURIComponent(tabletSvg),
      tabletUrl: tabletLink,
      devices: [...this.devices].map(([id, d]) => ({
        id,
        label: uaLabel(d.ua),
        ip: d.ip,
        role: d.role || 'remote',
        online: online.has(id) || Date.now() - Number(d.lastSeen || 0) < HEARTBEAT_MS,
        at: d.at || 0,
        lastSeen: d.lastSeen || 0
      }))
    };
  }

  // 给列表用的轻量摘要，不含二维码
  summary() {
    const live = new Set([...this.conns].map((c) => c.sid));
    const devices = [...this.devices].map(([id, d]) => ({
      id,
      role: d.role || 'remote',
      online: live.has(id) || Date.now() - Number(d.lastSeen || 0) < HEARTBEAT_MS
    }));
    return {
      enabled: this.enabled,
      devices: this.devices.size,
      online: devices.filter((d) => d.online).length,
      visitors: devices.filter((d) => d.role === 'visitor' && d.online).length,
      tablets: devices.filter((d) => d.role === 'tablet' && d.online).length,
      remotes: devices.filter((d) => d.role === 'remote' && d.online).length
    };
  }

  roleOf(sid) {
    const d = this.devices.get(sid);
    return (d && d.role) || 'remote';
  }

  broadcast(state) {
    this.lastState = state;
    if (!this.conns.size) return;
    let remoteChunk = null;
    let visitorChunk = null;
    for (const c of this.conns) {
      const isVisitor = this.roleOf(c.sid) === 'visitor';
      if (isVisitor) {
        if (!visitorChunk) visitorChunk = `event: state\ndata: ${JSON.stringify(stripNotesForVisitor(state))}\n\n`;
        this.writeOne(c, visitorChunk);
      } else {
        if (!remoteChunk) remoteChunk = `event: state\ndata: ${JSON.stringify(state)}\n\n`;
        this.writeOne(c, remoteChunk);
      }
    }
  }

  broadcastEvent(event, payload, roleFilter = null) {
    if (!this.conns.size) return;
    const chunk = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const c of this.conns) {
      if (roleFilter && this.roleOf(c.sid) !== roleFilter) continue;
      this.writeOne(c, chunk);
    }
  }

  writeOne(conn, chunk) {
    try { conn.res.write(chunk); } catch (e) { this.conns.delete(conn); }
  }

  write(chunk) {
    for (const c of this.conns) this.writeOne(c, chunk);
  }

  isReadonlyRole(sid) {
    return this.roleOf(sid) === 'visitor';
  }

  deckHandlerFor(root) {
    if (this.cachedDeck.root !== root) {
      this.cachedDeck = {
        root,
        handle: makeHandler(root, { transform: (text) => rewriteLocalUrls(text) })
      };
    }
    return this.cachedDeck.handle;
  }

  // ---------- 请求处理 ----------

  sidOf(req) {
    const m = new RegExp(`(?:^|; )${COOKIE}=([^;]+)`).exec(req.headers.cookie || '');
    return m && this.devices.has(m[1]) ? m[1] : null;
  }

  newDevice(req, role = 'remote') {
    const sid = rand(12);
    const now = Date.now();
    const cleanRole = role === 'tablet' ? 'tablet' : role === 'visitor' ? 'visitor' : 'remote';
    this.devices.set(sid, {
      ua: req.headers['user-agent'] || '',
      ip: (req.socket.remoteAddress || '').replace('::ffff:', ''),
      at: now,
      lastSeen: now,
      role: cleanRole
    });
    this.persistDevices();
    this.onChange();
    const age = cleanRole === 'visitor' ? VISITOR_COOKIE_AGE : DEVICE_COOKIE_AGE;
    return `${COOKIE}=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}`;
  }

  async handle(req, res) {
    let u;
    try { u = new URL(req.url, 'http://x'); } catch (e) { return send(res, 400, 'Bad request'); }
    const p = u.pathname;

    if (req.method === 'GET' && p === '/') {
      const t = u.searchParams.get('t');
      const v = u.searchParams.get('v');
      const pad = u.searchParams.get('p');
      if (t || v || pad) {
        const role = pad ? 'tablet' : v ? 'visitor' : 'remote';
        const supplied = pad || v || t;
        const expected = pad ? this.tabletToken : v ? this.visitorToken : this.token;
        if (!same(supplied, expected)) return send(res, 403, '二维码已失效，请在电脑上重新生成。', { 'Content-Type': 'text/plain; charset=utf-8' });
        const mode = u.searchParams.get('mode') === 'presenter' ? '?mode=presenter' : '';
        return send(res, 302, '', {
          Location: pad ? '/pad.html' + mode : v ? '/visitor.html' : '/',
          'Set-Cookie': this.newDevice(req, role)
        });
      }
      return serveFile(req, res, path.join(ASSET_DIR, 'index.html'));
    }
    if (req.method === 'GET' && p === '/tablet.html') return serveFile(req, res, path.join(ASSET_DIR, 'visitor.html'));
    if (req.method === 'GET' && p === '/visitor.html') return serveFile(req, res, path.join(ASSET_DIR, 'visitor.html'));
    if (req.method === 'GET' && ASSETS[p]) return serveFile(req, res, path.join(ASSET_DIR, ASSETS[p]));
    if ((req.method === 'GET' || req.method === 'HEAD') && p.startsWith('/_deckstage/')) {
      let decoded;
      try { decoded = decodeURIComponent(p); } catch (e) { return send(res, 400, 'Bad request'); }
      const kf = kernelFile(decoded);
      if (kf) return serveFile(req, res, kf);
    }

    if (req.method === 'GET' && p === '/api/visitor-info') {
      if (!this.enabled) return json(res, 404, { error: 'disabled' });
      const { base } = this.resolveNetwork();
      const svg = await QRCode.toString(`${base}/?v=${this.visitorToken}`, { type: 'svg', margin: 1, color: { dark: '#121212', light: '#FAF8F3' } });
      return json(res, 200, { qr: 'data:image/svg+xml;utf8,' + encodeURIComponent(svg), url: `${base}/?v=${this.visitorToken}` });
    }
    if (req.method === 'GET' && p === '/api/hello') {
      const { host, base } = this.resolveNetwork();
      return json(res, 200, {
        ok: true,
        name: this.name,
        host,
        base,
        port: this.port,
        version: this.version
      }, { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    }
    if (req.method === 'GET' && p === '/api/me') {
      const sid = this.sidOf(req);
      if (!sid) return json(res, 401, { error: 'auth' });
      const device = this.devices.get(sid);
      if (device) device.lastSeen = Date.now();
      const { host, base } = this.resolveNetwork();
      return json(res, 200, {
        ok: true,
        role: this.roleOf(sid),
        name: this.name,
        host,
        base,
        version: this.version
      });
    }

    if (req.method === 'POST' && p === '/api/pair') {
      const ip = req.socket.remoteAddress;
      const f = this.fails.get(ip) || { n: 0, until: 0 };
      if (f.until > Date.now()) return json(res, 429, { error: 'locked' });
      const body = await readJson(req);
      if (!body || !same(String(body.code || ''), this.code)) {
        f.n += 1;
        if (f.n >= MAX_FAILS) { f.n = 0; f.until = Date.now() + LOCK_MS; }
        this.fails.set(ip, f);
        return json(res, 403, { error: 'code' });
      }
      this.fails.delete(ip);
      const role = body && body.role === 'tablet' ? 'tablet' : 'remote';
      return json(res, 200, { ok: true, role }, { 'Set-Cookie': this.newDevice(req, role) });
    }

    const sid = this.sidOf(req);
    if (!sid) return json(res, 401, { error: 'auth' });
    const device = this.devices.get(sid);
    if (device) device.lastSeen = Date.now();

    if (req.method === 'GET' && p === '/api/decks') {
      if (this.roleOf(sid) !== 'tablet') return json(res, 403, { error: 'tablet' });
      return json(res, 200, this.onDecks());
    }

    if (req.method === 'POST' && p === '/api/deck') {
      if (this.roleOf(sid) !== 'tablet') return json(res, 403, { error: 'tablet' });
      const body = await readJson(req);
      if (!body || typeof body.id !== 'string') return json(res, 400, { error: 'bad' });
      const result = await this.onSelectDeck(body.id);
      return json(res, result && result.error ? 400 : 200, result || { ok: true });
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && (p === '/deck' || p.startsWith('/deck/'))) {
      if (p === '/deck') return send(res, 302, '', { Location: '/deck/index.html' });
      const root = this.getDeckRoot();
      if (!root) return send(res, 404, '等待放映', { 'Content-Type': 'text/plain; charset=utf-8' });
      let sub;
      try { sub = decodeURIComponent(p.slice('/deck'.length)) || '/index.html'; } catch (e) { return send(res, 400, 'Bad request'); }
      if (this.isReadonlyRole(sid) && (sub === '/notes.js' || sub.startsWith('/notes/'))) {
        return send(res, 200, req.method === 'HEAD' ? '' : 'window.__NOTES = {};\n', { 'Content-Type': 'text/javascript; charset=utf-8' });
      }
      req.url = p.slice('/deck'.length) + u.search;
      return this.deckHandlerFor(root)(req, res);
    }

    if (p.startsWith('/_local/')) {
      const target = proxyTarget(p);
      if (!target) return send(res, 404, 'Not found');
      return proxyHttp(req, res, { port: target.port, path: target.path + u.search });
    }

    if (req.method === 'GET' && p === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      const conn = { res, sid };
      this.conns.add(conn);
      if (this.lastState) {
        const payload = this.isReadonlyRole(sid) ? stripNotesForVisitor(this.lastState) : this.lastState;
        res.write(`event: state\ndata: ${JSON.stringify(payload)}\n\n`);
      }
      req.on('close', () => { this.conns.delete(conn); this.onChange(); });
      this.onChange();
      return;
    }

    if (req.method === 'POST' && p === '/api/cmd') {
      if (this.isReadonlyRole(sid) || this.roleOf(sid) === 'tablet') return json(res, 403, { error: 'readonly' });
      const body = await readJson(req);
      if (!body || typeof body.cmd !== 'string') return json(res, 400, { error: 'bad' });
      const ok = await this.onCommand(body);
      return json(res, 200, { ok: ok !== false });
    }

    if (req.method === 'POST' && p === '/api/pad') {
      if (this.roleOf(sid) !== 'tablet') return json(res, 403, { error: 'tablet' });
      const body = await readJson(req);
      const cmd = body && body.cmd;
      if (!['next', 'prev', 'goto'].includes(cmd)) return json(res, 400, { error: 'bad' });
      if (cmd === 'goto' && !Number.isInteger(body.n)) return json(res, 400, { error: 'bad' });
      const ok = await this.onCommand({ cmd, n: body.n });
      return json(res, 200, { ok: ok !== false });
    }

    if (req.method === 'POST' && p === '/api/interaction') {
      const body = await readJson(req);
      if (!body || typeof body.id !== 'string' || typeof body.type !== 'string') return json(res, 400, { error: 'bad' });
      const result = await this.onInteraction({ ...body, sid, role: this.roleOf(sid) });
      return json(res, result && result.ok === false ? 400 : 200, result || { ok: true });
    }

    return send(res, 404, 'Not found');
  }
}

module.exports = { RemoteServer, stripNotesForVisitor };
