'use strict';
// 一次放映：内置服务 + 观众窗口 + 演讲者窗口 + 投屏布局 + 防息屏 + 可选热刷新。
const fs = require('fs');
const path = require('path');
const { BrowserWindow, Notification, powerSaveBlocker, screen, session, webFrameMain } = require('electron');
const { startServer } = require('./server');
const { JPEG_PATCH_JS, START_EXPORT_JS } = require('./export');
const { Services } = require('./services');
const { buildSubframeScript } = require('./iframe-sync');
const { domSyncKey } = require('../kernel/stage-sync');
const { fitWindow16x9, stablePort, readDeckTitle } = require('./util');

const PRELOAD = path.join(__dirname, 'deck-preload.js');
const STAGE_SYNC_PRELOAD = path.join(__dirname, '..', 'kernel', 'stage-sync.js');
const sameRect = (a, b) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const BG = { audience: '#000000', presenter: '#0F0F0E' };

let syncPreloadRegistered = false;
function ensureStageSyncPreload() {
  if (syncPreloadRegistered) return;
  if (session && session.defaultSession && typeof session.defaultSession.registerPreloadScript === 'function') {
    session.defaultSession.registerPreloadScript({
      id: 'deckstage-stage-sync',
      type: 'frame',
      filePath: STAGE_SYNC_PRELOAD
    });
    syncPreloadRegistered = true;
  }
}

// 计算放映前与默认开播的屏幕分配：双屏默认观众去外接屏、演讲者留主屏；单屏默认观众用窗口模式（方便会议共享窗口）。
// 若用户在同一屏幕数量下手动保存过偏好且目标屏幕仍在，沿用用户选择；热插拔外接屏导致屏幕数变化时自动回退智能默认。
function computePlayTargets(displays, primary, saved = null) {
  const validIds = new Set(displays.map((d) => String(d.id)));
  const external = displays.find((d) => d.id !== primary.id);
  let audience = external ? String(external.id) : 'window';
  let presenter = String(primary.id);

  if (saved && typeof saved === 'object' && saved.screens === displays.length) {
    if (saved.audience === 'window' || validIds.has(String(saved.audience))) audience = String(saved.audience);
    if (saved.presenter === 'window' || validIds.has(String(saved.presenter))) presenter = String(saved.presenter);
  }

  const list = displays.map((d, i) => ({
    id: String(d.id),
    mode: 'screen',
    displayId: d.id,
    label: `屏幕 ${i + 1} · ${d.label || (d.id === primary.id ? '内置显示器' : '外接显示器')} ${d.size.width}×${d.size.height}`,
    checked: audience === String(d.id)
  })).concat([{
    id: 'window',
    mode: 'window',
    displayId: primary.id,
    label: '窗口模式（共享窗口用）',
    checked: audience === 'window'
  }]);

  return { list, audience, presenter, screens: displays.length };
}

class Presentation {
  constructor(root, { onEnd, onChange, onLiveEvent, getPointer, confirmServices, resync }) {
    this.root = root;
    this.resync = resync || null; // 远端稿子：把最新内容同步到本机的函数
    this.services = new Services(root, { confirm: confirmServices, notify: (m) => this.notify(m) });
    this.onEnd = onEnd;
    this.onChange = onChange;
    this.onLiveEvent = onLiveEvent || (() => {});
    this.getPointer = getPointer || (() => null);
    this.server = null;
    this.audience = null;
    this.presenter = null;
    this.target = null;     // audience target: { mode: 'screen' | 'window', displayId }
    this.presenterTarget = null;
    this.manual = false;    // 用户手动选过投屏位置后，热插拔不再自动改
    this.blackout = false;
    this.ending = false;
    this.interactions = { byId: new Map(), recent: [] };
    this.blocker = null;
    this.watcher = null;
    this.watchTimer = null;
    this.windowBounds = null;
    this.screenHandlers = [];
    this.displayTimer = null;
    this.lastApply = 0;
    this.lastEsc = 0;
    this.typing = false;  // 兼容旧字段
    this.typingByKind = { presenter: false, audience: false }; // 任一窗口输入框或目录聚焦时，单键放映快捷键让位
    this.overlay = false; // 目录或操作指引开着：Esc 先关它们
    this.lightbox = { audience: false, presenter: false }; // 点图放大的灯箱开着：Esc 先关它
    this.lbState = null;
    this.domSyncMap = new Map();
    this.visitorQrMode = 'off'; // 'off' | 'full' | 'corner'
    this.startedAt = Date.now();
    this.reloadSeq = 0;
    this.remoteEnabled = false;
    this.remoteVisitors = 0;
    this.remoteRemotes = 0;
    this.shareOnly = false;
    // 遥控端要用的稿子信息：每页标题、台词、建议用时，以及当前页和计时起点
    this.title = readDeckTitle(root);
    this.slides = [];
    this.cur = 0;
    this.t0 = 0;        // 离开封面开始总计时，和稿子自带的演讲者视图口径一致
    this.pageAt = Date.now();
  }

  async start(hotReload, layoutTargets = null, startSlide = 0, options = {}) {
    this.shareOnly = !!options.shareOnly;
    ensureStageSyncPreload();
    await this.services.start(); // 稿子自带的后台服务（deckstage.json），先于窗口启动，页面一进来就能连上
    this.server = await startServer(this.root, stablePort(this.root));
    if (!this.shareOnly) {
      await session.defaultSession.clearCache();
      this.blocker = powerSaveBlocker.start('prevent-display-sleep');
    }

    const pageIdx = Number.isInteger(startSlide) && startSlide > 0 ? startSlide : 0;
    const hash = pageIdx > 0 ? `#p${pageIdx + 1}` : '';
    this.cur = pageIdx;
    if (pageIdx > 0) this.t0 = Date.now();
    if (this.shareOnly) {
      this.setHotReload(false);
      return;
    }

    this.target = this.defaultTarget();
    if (layoutTargets && layoutTargets.audience) {
      if (layoutTargets.audience === 'window') this.target = { mode: 'window', displayId: screen.getPrimaryDisplay().id };
      else {
        const display = this.displayById(layoutTargets.audience);
        if (display) this.target = { mode: 'screen', displayId: display.id };
      }
    }
    this.presenterTarget = layoutTargets && layoutTargets.presenter && layoutTargets.presenter !== 'window'
      ? this.displayById(layoutTargets.presenter) : null;
    this.audience = this.makeWindow('audience', `${this.server.origin}/index.html${hash}`);
    this.presenter = this.makeWindow('presenter', `${this.server.origin}/index.html?notes=1${hash}`);
    this.audience.on('closed', () => this.end());
    this.presenter.on('closed', () => {
      this.presenter = null;
      this.typing = false;
      this.typingByKind.presenter = false;
      this.overlay = false;
      this.lightbox.presenter = false;
      this.onChange();
    });

    this.applyTarget(this.target, { manual: false });
    this.audience.once('ready-to-show', () => this.audience.show());
    this.presenter.once('ready-to-show', () => { this.presenter.show(); this.presenter.focus(); });

    this.watchDisplays();
    this.setHotReload(hotReload);
  }

  // ---------- 窗口 ----------

  makeWindow(kind, url) {
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 720,
      backgroundColor: BG[kind],
      frame: kind !== 'audience',
      title: kind === 'audience' ? '观众视图' : '演讲者视图',
      webPreferences: {
        preload: PRELOAD,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        spellcheck: false
      }
    });
    if (kind === 'audience') win.setAspectRatio(16 / 9);
    const wc = win.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e, u) => {
      if (e.isMainFrame !== false && new URL(u).origin !== this.server.origin) e.preventDefault();
    });
    // 子帧（内嵌网页 iframe）加载完成后注入同步桥：演讲者采集真实操作，观众窗重放
    // 跨域 iframe 在 Site Isolation 下会切换 RenderFrameHost，必须同时监听 did-frame-finish-load / did-frame-navigate
    const injectSubframe = (frame) => {
      if (!frame || frame.isDestroyed() || frame === wc.mainFrame) return;
      const u = frame.url || '';
      if (!u || u === 'about:blank') return;
      frame.executeJavaScript(buildSubframeScript(kind), true).catch(() => {});
    };
    wc.on('frame-created', (_e, details) => {
      const frame = details && details.frame;
      if (!frame || frame === wc.mainFrame) return;
      frame.on('dom-ready', () => injectSubframe(frame));
    });
    wc.on('did-frame-finish-load', (_e, isMainFrame, pid, rid) => {
      if (isMainFrame || !webFrameMain || typeof webFrameMain.fromId !== 'function') return;
      injectSubframe(webFrameMain.fromId(pid, rid));
    });
    wc.on('did-frame-navigate', (_e, _u, _http, _txt, isMainFrame, pid, rid) => {
      if (isMainFrame || !webFrameMain || typeof webFrameMain.fromId !== 'function') return;
      injectSubframe(webFrameMain.fromId(pid, rid));
    });
    wc.on('before-input-event', (e, input) => this.onKey(e, input, kind));
    wc.on('did-finish-load', () => {
      this.loadDeckInfo();
      if (kind === 'presenter') this.pushPresenterStatus();
      if (wc.mainFrame && Array.isArray(wc.mainFrame.framesInSubtree)) {
        for (const f of wc.mainFrame.framesInSubtree) injectSubframe(f);
      }
    });
    wc.on('did-navigate-in-page', () => this.syncCur());
    win.loadURL(url);
    return win;
  }

  reopenPresenter() {
    if (this.presenter) return this.presenter.focus();
    this.presenter = this.makeWindow('presenter', `${this.server.origin}/index.html?notes=1`);
    this.presenter.on('closed', () => {
      this.presenter = null;
      this.typing = false;
      this.typingByKind.presenter = false;
      this.overlay = false;
      this.lightbox.presenter = false;
      this.onChange();
    });
    this.placePresenter();
    this.presenter.once('ready-to-show', () => { this.presenter.show(); this.presenter.focus(); });
    this.onChange();
  }

  focusPresenter() {
    if (!this.presenter) return this.reopenPresenter();
    this.presenter.show();
    this.presenter.focus();
  }

  // ---------- 投屏布局 ----------

  displays() { return screen.getAllDisplays(); }

  displayById(id) { return this.displays().find((d) => String(d.id) === String(id)) || null; }

  defaultTarget() {
    const primary = screen.getPrimaryDisplay();
    const external = this.displays().find((d) => d.id !== primary.id);
    return external
      ? { mode: 'screen', displayId: external.id }
      : { mode: 'window', displayId: primary.id };
  }

  // 菜单和稿库底栏用：可选的投屏位置，windowMode 永远是最后一项
  targets() {
    const target = this.target || { mode: 'window', displayId: screen.getPrimaryDisplay().id };
    const list = this.displays().map((d, i) => ({
      id: String(d.id),
      mode: 'screen',
      displayId: d.id,
      label: `屏幕 ${i + 1} · ${d.label || (d.id === screen.getPrimaryDisplay().id ? '内置显示器' : '外接显示器')} ${d.size.width}×${d.size.height}`,
      checked: target.mode === 'screen' && target.displayId === d.id
    }));
    list.push({
      id: 'window',
      mode: 'window',
      displayId: target.displayId,
      label: '窗口模式（共享窗口用）',
      checked: target.mode === 'window'
    });
    return list;
  }

  setPresenterTarget(displayId) {
    this.presenterTarget = this.displayById(displayId) || null;
    this.placePresenter();
    this.onChange();
  }

  applyTarget(target, { manual = true } = {}) {
    if (manual) this.manual = true;
    const win = this.audience;
    if (!win || win.isDestroyed()) return;
    const display = this.displayById(target.displayId) || screen.getPrimaryDisplay();
    this.target = { mode: target.mode, displayId: display.id };
    this.lastApply = Date.now();

    const fullscreen = process.platform === 'darwin' ? win.isSimpleFullScreen() : win.isFullScreen();
    if (fullscreen) this.setFullscreen(false);
    if (this.target.mode === 'screen') {
      win.setAspectRatio(0);
      win.setBounds(display.bounds);
      this.setFullscreen(true);
    } else {
      win.setAspectRatio(16 / 9);
      win.setBounds(fitWindow16x9(display.workArea));
    }
    win.webContents.send('stage:fullscreen', this.target.mode === 'screen');
    this.placePresenter();
    this.onChange();
  }

  // macOS 保留不切换 Space 的简易全屏；Windows / Linux 使用各自支持的全屏接口。
  setFullscreen(on) {
    if (process.platform === 'darwin') this.audience.setSimpleFullScreen(on);
    else this.audience.setFullScreen(on);
  }

  placePresenter() {
    const win = this.presenter;
    if (!win || win.isDestroyed()) return;
    const target = this.target || { mode: 'window', displayId: screen.getPrimaryDisplay().id };
    const audienceDisplay = this.displayById(target.displayId) || screen.getPrimaryDisplay();
    if (target.mode === 'screen') {
      const other = this.presenterTarget || this.displays().find((d) => d.id !== audienceDisplay.id);
      if (other && other.id !== audienceDisplay.id) {
        const wa = other.workArea;
        return win.setBounds({ x: wa.x + 24, y: wa.y + 24, width: wa.width - 48, height: wa.height - 48 });
      }
    }
    // 窗口模式：演讲者窗口已经在另一块屏幕上就别动它（从全屏按 Esc 退出时，它不该跟着跳到观众那块屏）
    if (screen.getDisplayMatching(win.getBounds()).id !== audienceDisplay.id) return;
    const wa = audienceDisplay.workArea;
    const width = Math.min(1100, Math.floor(wa.width * 0.55));
    const height = Math.min(700, Math.floor(wa.height * 0.72));
    win.setBounds({ x: wa.x + wa.width - width - 24, y: wa.y + wa.height - height - 24, width, height });
  }

  // 点 Dock 图标时用：把放映的窗口拉回前台（窗口被挪走、最小化或关掉的演讲者窗口都能找回来）
  bringFront() {
    if (this.shareOnly) return false;
    if (this.presenter && !this.presenter.isDestroyed()) {
      if (this.presenter.isMinimized()) this.presenter.restore();
      this.presenter.show();
      this.presenter.focus();
    } else {
      this.reopenPresenter();
    }
    return true;
  }

  toggleFullscreen() {
    if (!this.audience) return;
    const here = screen.getDisplayMatching(this.audience.getBounds());
    this.applyTarget({ mode: this.target.mode === 'screen' ? 'window' : 'screen', displayId: here.id });
  }

  nextDisplay() {
    const list = this.displays();
    if (list.length < 2) return this.notify('只检测到一块屏幕');
    const i = list.findIndex((d) => d.id === this.target.displayId);
    this.applyTarget({ mode: this.target.mode, displayId: list[(i + 1) % list.length].id });
  }

  // 全屏、隐藏菜单栏本身就会触发 display-metrics-changed，所以：
  // 1) 防抖；2) 只在「屏幕数量变了 / 目标屏消失 / 观众窗口位置已偏离目标」时才重排，避免自己触发自己。
  watchDisplays() {
    const handle = () => {
      if (this.ending || !this.audience || this.audience.isDestroyed()) return;
      if (Date.now() - this.lastApply < 1500) return; // 刚排完布局，这批事件是自己引起的
      const display = this.displayById(this.target.displayId);
      if (!display) {
        this.applyTarget({ mode: 'window', displayId: screen.getPrimaryDisplay().id }, { manual: false });
        this.notify('外接屏已断开，观众窗口退回窗口模式');
        return;
      }
      if (!this.manual && this.target.mode === 'window') {
        const next = this.defaultTarget();
        if (next.mode === 'screen') {
          this.applyTarget(next, { manual: false });
          this.notify('检测到外接屏，观众窗口已全屏到外接屏');
          return;
        }
      }
      if (this.target.mode === 'screen' && !sameRect(this.audience.getBounds(), display.bounds)) {
        this.applyTarget(this.target, { manual: false }); // 分辨率变了，按新尺寸重排
      }
    };
    const handler = () => {
      clearTimeout(this.displayTimer);
      this.displayTimer = setTimeout(handle, 400);
    };
    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) {
      screen.on(ev, handler);
      this.screenHandlers.push([ev, handler]);
    }
  }

  // ---------- 快捷键 ----------

  setTyping(wc, on) {
    if (!this.typingByKind) this.typingByKind = { presenter: false, audience: false };
    if (this.presenter && !this.presenter.isDestroyed() && wc === this.presenter.webContents) {
      this.typingByKind.presenter = !!on;
      this.typing = !!on;
    } else if (this.audience && !this.audience.isDestroyed() && wc === this.audience.webContents) {
      this.typingByKind.audience = !!on;
    }
  }

  isWindowTyping(kind) {
    if (this.typingByKind && this.typingByKind[kind]) return true;
    return kind === 'presenter' && !!this.typing;
  }

  onKey(e, input, kind) {
    if (input.type !== 'keyDown' || input.meta || input.control || input.alt) return;
    // 灯箱（点图放大）开着时 Esc 只关灯箱；之后才是目录 / 操作指引，再是输入框失焦，最后才是投屏和结束放映
    if (this.lightbox && input.key === 'Escape' && this.lightbox[kind]) {
      const win = kind === 'presenter' ? this.presenter : this.audience;
      if (win && !win.isDestroyed()) {
        e.preventDefault();
        win.webContents.send('stage:close-lightbox');
        return;
      }
    }
    // 演讲者窗口里开着目录 / 操作指引时，Esc 先收起它们，不动投屏也不结束放映
    if (kind === 'presenter' && this.overlay && input.key === 'Escape') {
      e.preventDefault();
      if (this.presenter && !this.presenter.isDestroyed()) this.presenter.webContents.send('stage:close-overlay');
      return;
    }
    // 输入框（含内嵌网页 iframe 内输入框）聚焦时，所有单键放映快捷键让位，Esc 只让输入框失焦
    if (this.isWindowTyping(kind)) {
      if (input.key === 'Escape') {
        const win = kind === 'presenter' ? this.presenter : this.audience;
        if (win && !win.isDestroyed()) {
          e.preventDefault();
          win.webContents.send('stage:blur-editable');
        }
      }
      return;
    }
    switch (input.key.toLowerCase()) {
      case 'f': e.preventDefault(); this.toggleFullscreen(); break;
      case 'd': e.preventDefault(); this.nextDisplay(); break;
      case 'b': e.preventDefault(); this.toggleBlackout(); break;
      case 'p': e.preventDefault(); this.focusPresenter(); break;
      case 'escape':
        e.preventDefault();
        if (this.target.mode === 'screen') {
          this.applyTarget({ mode: 'window', displayId: this.target.displayId });
        } else if (Date.now() - this.lastEsc < 1500) {
          this.end(); // 窗口模式下连按两次 Esc 结束放映
        } else {
          this.lastEsc = Date.now();
          this.notify('再按一次 Esc 结束放映');
        }
        break;
      default: break;
    }
  }

  // 演讲者窗口里点图放大：同步到观众窗口与访客大屏
  relayLb(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.op === 'open') this.lbState = { op: 'open', src: msg.src || '', cap: msg.cap || '', xf: null };
    else if (msg.op === 'xf' && this.lbState) this.lbState.xf = { s: msg.s, nx: msg.nx, ny: msg.ny };
    else if (msg.op === 'close') this.lbState = null;
    if (this.audience && !this.audience.isDestroyed()) this.audience.webContents.send('stage:lb-sync', msg);
    if (this.onLiveEvent) this.onLiveEvent('lb', msg);
  }

  // 稿子里 data-sync 区块的变化：演讲者 → 观众与访客大屏；新页面载入后可恢复最新状态
  relayDom(msg) {
    if (!msg || typeof msg !== 'object') return;
    const key = domSyncKey(msg);
    if (key) {
      if (!this.domSyncMap) this.domSyncMap = new Map();
      if (this.domSyncMap.size > 2000 && !this.domSyncMap.has(key)) {
        this.domSyncMap.delete(this.domSyncMap.keys().next().value);
      }
      this.domSyncMap.set(key, msg);
    }
    if (this.audience && !this.audience.isDestroyed()) this.audience.webContents.send('stage:dom-sync', msg);
    if (this.onLiveEvent) this.onLiveEvent('dom', msg);
  }

  // 内嵌网页（iframe）内的点击、滚动、输入与地址跳转：演讲者 → 观众窗口与访客大屏
  relayIframe(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.op === 'url' && typeof msg.fi === 'number') {
      if (!this.iframeUrlMap) this.iframeUrlMap = new Map();
      this.iframeUrlMap.set(msg.fi, msg);
    }
    if (this.audience && !this.audience.isDestroyed()) this.audience.webContents.send('stage:iframe-sync', msg);
    if (this.onLiveEvent) this.onLiveEvent('iframe', msg);
  }

  // 内嵌媒体（video / audio）播放、暂停、进度与倍速：演讲者 → 观众窗口与访客大屏
  relayMedia(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.mi !== 'number') return;
    if (!this.mediaSyncMap) this.mediaSyncMap = new Map();
    this.mediaSyncMap.set(msg.mi, msg);
    if (this.audience && !this.audience.isDestroyed()) this.audience.webContents.send('stage:media-sync', msg);
    if (this.onLiveEvent) this.onLiveEvent('media', msg);
  }

  requestMediaSync() {
    if (this.presenter && !this.presenter.isDestroyed()) this.presenter.webContents.send('stage:media-sync-hello');
  }

  requestDomSync() {
    if (this.presenter && !this.presenter.isDestroyed()) this.presenter.webContents.send('stage:dom-sync-hello');
  }

  setLightbox(wc, on) {
    if (this.audience && !this.audience.isDestroyed() && wc === this.audience.webContents) this.lightbox.audience = !!on;
    else if (this.presenter && !this.presenter.isDestroyed() && wc === this.presenter.webContents) this.lightbox.presenter = !!on;
  }

  // 演讲者窗口的光点 / 划线消息转给观众窗口与访客大屏
  relayPointer(msg) {
    if (this.audience && !this.audience.isDestroyed()) this.audience.webContents.send('stage:pointer', msg);
    if (this.onLiveEvent) this.onLiveEvent('pointer', msg);
  }

  // 放映中实时切换投屏光标样式或大小：同步通知观众窗口与演讲者窗口
  updatePointer(catalog) {
    for (const win of [this.audience, this.presenter]) {
      if (win && !win.isDestroyed()) win.webContents.send('stage:pointer-config', catalog);
    }
  }

  normalizeVisitorQrMode(modeOrOn) {
    if (modeOrOn === 'full' || modeOrOn === 'corner' || modeOrOn === 'off') return modeOrOn;
    return modeOrOn ? 'full' : 'off';
  }

  toggleVisitorQr(modeOrOn, info = null) {
    const mode = this.normalizeVisitorQrMode(modeOrOn);
    this.visitorQrMode = mode;
    const payload = { mode, on: mode !== 'off', qr: info && info.visitorQr, url: info && info.visitorUrl };
    if (this.audience && !this.audience.isDestroyed()) this.audience.webContents.send('stage:visitor-qr', payload);
    if (this.presenter && !this.presenter.isDestroyed()) this.presenter.webContents.send('stage:visitor-qr-state', payload);
  }

  toggleRemoteQr(on, info = null) {
    if (!this.presenter || this.presenter.isDestroyed()) return;
    this.presenter.webContents.send('stage:remote-qr', { on: !!on, qr: info && info.qr, url: info && info.base });
  }

  toggleTabletQr(on, info = null) {
    if (!this.presenter || this.presenter.isDestroyed()) return;
    this.presenter.webContents.send('stage:tablet-qr', {
      on: !!on,
      qr: info && info.tabletQr,
      url: info && info.tabletUrl
    });
  }

  toggleBlackout() {
    this.blackout = !this.blackout;
    if (this.audience && !this.audience.isDestroyed()) this.audience.webContents.send('stage:blackout', this.blackout);
    this.onChange();
  }

  // ---------- 重载 / 热刷新 / 导出 ----------

  // 远端稿子：重载前先同步一次；同步失败就用本机现有的副本，不打断放映
  async reload() {
    if (this.resync) {
      try { await this.resync(); } catch (e) { this.notify(`远端同步失败，继续用本机副本：${e.message}`); }
    }
    this.reloadWindows();
  }

  reloadWindows() {
    this.reloadSeq = (this.reloadSeq || 0) + 1;
    if (this.domSyncMap) this.domSyncMap.clear();
    if (this.mediaSyncMap) this.mediaSyncMap.clear();
    if (this.iframeUrlMap) this.iframeUrlMap.clear();
    this.lbState = null;
    for (const win of [this.audience, this.presenter]) {
      if (win && !win.isDestroyed()) win.webContents.reloadIgnoringCache();
    }
    this.onChange();
  }

  setHotReload(on) {
    if (this.watcher) { this.watcher.close(); this.watcher = null; }
    if (!on) return;
    try {
      this.watcher = fs.watch(this.root, { recursive: true }, (_ev, name) => {
        if (name && /(^|[\\/])(lib|node_modules|\.git)([\\/]|$)/.test(name)) return;
        clearTimeout(this.watchTimer);
        this.watchTimer = setTimeout(() => this.reloadWindows(), 300);
      });
    } catch (e) { /* 监听失败不影响放映 */ }
  }

  exportPptx() {
    if (!this.audience) return;
    const wc = this.audience.webContents;
    wc.executeJavaScript(JPEG_PATCH_JS)
      .then(() => wc.executeJavaScript(START_EXPORT_JS))
      .then((ok) => { if (!ok) this.notify('稿子没有加载出内核，没法导出'); });
  }

  notify(body) {
    if (Notification.isSupported()) new Notification({ title: 'DeckStage', body, silent: true }).show();
  }

  // ---------- 遥控端 ----------

  // 读稿子里已有的数据：data-t 是标题，__NOTES[data-t] 是台词，__cur() 是当前页
  controlWindow() {
    for (const w of [this.presenter, this.audience]) if (w && !w.isDestroyed()) return w;
    return null;
  }

  async loadDeckInfo() {
    const win = this.controlWindow();
    if (!win) return;
    try {
      const raw = await win.webContents.executeJavaScript(`(function(){
        var N = window.__NOTES || {}, S = window.__slides || [];
        return JSON.stringify({
          cur: window.__cur ? window.__cur() : 0,
          slides: Array.prototype.map.call(S, function(x){
            var k = x.dataset.t || '', n = N[k] || {};
            return { t: k, sec: n.sec || 0, text: n.text || '', interactions: Array.prototype.map.call(x.querySelectorAll('[data-interaction]'), function(el){ return { id: el.getAttribute('data-interaction'), type: el.getAttribute('data-interaction-type') || 'choice', label: el.getAttribute('data-interaction-label') || el.textContent.trim().slice(0, 100), placeholder: el.getAttribute('data-interaction-placeholder') || '', options: (el.getAttribute('data-interaction-options') || '').split('|').map(function(v){ return v.trim(); }).filter(Boolean), min: Number(el.getAttribute('data-interaction-min') || 1), max: Number(el.getAttribute('data-interaction-max') || 5) }; }) };
          })
        });
      })()`);
      const info = JSON.parse(raw);
      this.slides = info.slides;
      this.cur = info.cur;
      this.pageAt = Date.now();
      this.onChange();
    } catch (e) { /* 页面还没就绪，下一次加载完成会再读 */ }
  }

  async syncCur() {
    const win = this.controlWindow();
    if (!win) return;
    try {
      const n = await win.webContents.executeJavaScript('window.__cur ? window.__cur() : 0');
      if (n === this.cur) return;
      this.cur = n;
      this.lbState = null;
      if (this.onLiveEvent) this.onLiveEvent('pointer', { k: 'c' });
      if (!this.t0 && n > 0) this.t0 = Date.now();
      this.pageAt = Date.now();
      this.onChange();
    } catch (e) { /* 窗口正在关闭 */ }
  }

  interactionList() {
    return [...this.interactions.byId.values()].map((x) => ({
      id: x.id, type: x.type, count: x.count, options: x.options, results: x.results
    }));
  }

  remoteState() {
    const cur = this.slides[this.cur] || { t: '', sec: 0, text: '' };
    const next = this.slides[this.cur + 1];
    return {
      live: true,
      deckId: `${this.startedAt || 0}:${this.reloadSeq || 0}`,
      deck: this.title,
      page: this.cur,
      total: this.slides.length,
      titles: this.slides.map((x) => x.t),
      slide: cur,
      next: next ? next.t : '',
      t0: this.t0,
      pageAt: this.pageAt,
      now: Date.now(),
      blackout: this.blackout,
      visitors: this.remoteVisitors || 0,
      pointer: this.getPointer ? this.getPointer() : null,
      lightbox: this.lbState || null,
      domSync: this.domSyncMap ? [...this.domSyncMap.values()] : [],
      mediaSync: this.mediaSyncMap ? [...this.mediaSyncMap.values()] : [],
      iframeSync: this.iframeUrlMap ? [...this.iframeUrlMap.values()] : [],
      interactions: this.interactionList()
    };
  }

  // 遥控指令。翻页走稿子自己的 __go，两个窗口靠它原有的同步机制保持一致
  async remoteCommand({ cmd, n }) {
    if (cmd === 'black') { this.toggleBlackout(); return true; }
    const win = this.controlWindow();
    if (!win) return false;
    let expr;
    if (cmd === 'next') expr = 'window.__go(window.__cur() + 1)';
    else if (cmd === 'prev') expr = 'window.__go(window.__cur() - 1)';
    else if (cmd === 'goto' && Number.isInteger(n)) expr = `window.__go(${n})`;
    else return false;
    await win.webContents.executeJavaScript(`(function(){ if (window.__go) { ${expr}; } })()`);
    return true;
  }

  pushPresenterStatus() {
    if (this.presenter && !this.presenter.isDestroyed()) {
      this.presenter.webContents.send('stage:remote-status', {
        enabled: !!this.remoteEnabled,
        visitors: this.remoteVisitors || 0,
        remotes: this.remoteRemotes || 0,
        visitorQrMode: this.visitorQrMode || 'off',
        interactions: this.interactionList()
      });
    }
  }

  setRemoteStatus({ enabled = false, visitors = 0, remotes = 0 } = {}) {
    this.remoteVisitors = Number(visitors) || 0;
    this.remoteRemotes = Number(remotes) || 0;
    this.remoteEnabled = !!enabled;
    if (!this.remoteEnabled) this.visitorQrMode = 'off';
    this.pushPresenterStatus();
  }

  async remoteInteraction({ id, type, payload }) {
    const allowed = new Set(['poll', 'choice', 'question', 'reaction', 'wordcloud', 'scale']);
    if (!allowed.has(type) || !/^[a-zA-Z0-9_.:-]{1,80}$/.test(id)) return { ok: false, error: '互动定义不合法' };
    const now = Date.now();
    this.interactions.recent = this.interactions.recent.filter((t) => t > now - 10000);
    if (this.interactions.recent.length >= 20) return { ok: false, error: '提交太频繁，请稍后再试' };
    this.interactions.recent.push(now);
    const text = typeof payload === 'string' ? payload.slice(0, 300).trim() : payload;
    if (text === '' || text == null) return { ok: false, error: '内容不能为空' };
    let item = this.interactions.byId.get(id);
    if (!item) { item = { id, type, count: 0, options: [], results: {} }; this.interactions.byId.set(id, item); }
    item.count += 1;
    const key = typeof text === 'string' ? text : JSON.stringify(text);
    item.results[key] = (item.results[key] || 0) + 1;
    this.pushPresenterStatus();
    this.onChange();
    return { ok: true };
  }

  // ---------- 结束 ----------

  async end() {
    if (this.ending) return;
    this.ending = true;
    clearTimeout(this.displayTimer);
    for (const [ev, fn] of this.screenHandlers) screen.removeListener(ev, fn);
    this.setHotReload(false);
    if (this.blocker !== null) powerSaveBlocker.stop(this.blocker);
    for (const win of [this.audience, this.presenter]) {
      if (win && !win.isDestroyed()) { win.removeAllListeners('closed'); win.destroy(); }
    }
    if (this.server) await this.server.close();
    await this.services.stop();
    this.onEnd();
  }
}

module.exports = { Presentation, computePlayTargets };
