(function () {
  'use strict';
  const STORE = 'deckstage.computers.v2';
  const LEGACY = 'deckstage.computer';
  const address = document.getElementById('address');
  const error = document.getElementById('error');
  const button = document.getElementById('connect');
  const scan = document.getElementById('scan');
  const form = document.getElementById('connectForm');
  const computersEl = document.getElementById('computers');
  const emptyEl = document.getElementById('empty');
  const countEl = document.getElementById('savedCount');

  let computers = readComputers();
  let busy = false;
  let refreshing = false;

  function native() {
    const plugin = window.Capacitor && window.Capacitor.Plugins.DeckStageRemote;
    if (!plugin) throw new Error('请在 DeckStage Android App 中连接；浏览器请直接打开电脑的地址');
    return plugin;
  }

  function baseOf(value) {
    return DeckStageConnection.baseAddress(value);
  }

  function hostOf(base) {
    try { return new URL(base).host; } catch (_) { return base; }
  }

  function sameBase(a, b) {
    return String(a || '').replace(/\/+$/, '').toLowerCase() === String(b || '').replace(/\/+$/, '').toLowerCase();
  }

  function readComputers() {
    let list = [];
    try {
      const raw = localStorage.getItem(STORE);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) list = parsed;
    } catch (_) { list = []; }
    let legacy = '';
    try { legacy = localStorage.getItem(LEGACY) || ''; } catch (_) {}
    if (legacy) {
      try { list.push({ base: baseOf(legacy), role: 'tablet', state: 'unknown' }); } catch (_) {}
      try { localStorage.removeItem(LEGACY); } catch (_) {}
    }
    const out = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      let base;
      try { base = baseOf(item.base); } catch (_) { continue; }
      if (out.some((x) => sameBase(x.base, base))) continue;
      out.push({
        base,
        name: String(item.name || ''),
        host: String(item.host || hostOf(base)),
        version: String(item.version || ''),
        role: item.role === 'remote' ? 'remote' : 'tablet',
        paired: !!item.paired,
        lastAt: Number(item.lastAt) || 0,
        state: 'checking'
      });
    }
    return out;
  }

  function writeComputers() {
    try {
      localStorage.setItem(STORE, JSON.stringify(computers.map((c) => ({
        base: c.base,
        name: c.name,
        host: c.host,
        version: c.version,
        role: c.role,
        paired: !!c.paired,
        lastAt: c.lastAt || 0
      }))));
    } catch (_) {}
  }

  function displayName(c) {
    return c.name || hostOf(c.base);
  }

  function upsert(value, patch) {
    const base = baseOf(value);
    let computer = computers.find((c) => sameBase(c.base, base));
    if (!computer) {
      computer = { base, name: '', host: hostOf(base), version: '', role: 'tablet', paired: false, lastAt: 0, state: 'checking' };
      computers.push(computer);
    }
    Object.assign(computer, patch || {});
    computers.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
    writeComputers();
    return computer;
  }

  function remove(base) {
    computers = computers.filter((c) => !sameBase(c.base, base));
    writeComputers();
    render();
  }

  function stateText(c) {
    if (c.state === 'checking') return '检测中…';
    if (c.state === 'online') return '在线 · 已配对';
    if (c.state === 'pending') return '在线 · 待配对';
    if (c.state === 'offline') return '离线 · 检查 Mac 和 Wi-Fi';
    return '状态未知';
  }

  function stateClass(c) {
    if (c.state === 'online') return 'online';
    if (c.state === 'pending') return 'pending';
    if (c.state === 'offline') return 'offline';
    return '';
  }

  function render() {
    computersEl.textContent = '';
    emptyEl.hidden = computers.length > 0;
    countEl.textContent = computers.length ? `电脑 ${computers.length}` : '';
    for (const c of computers) {
      const row = document.createElement('div');
      row.className = 'computer';

      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'computer-open';
      const title = document.createElement('div');
      title.className = 'computer-title';
      const dot = document.createElement('span');
      dot.className = 'status-dot ' + stateClass(c);
      const name = document.createElement('b');
      name.textContent = displayName(c);
      title.appendChild(dot);
      title.appendChild(name);
      const ip = document.createElement('div');
      ip.className = 'computer-ip';
      ip.textContent = `${c.host || hostOf(c.base)}${c.paired ? ' · 已配对' : ''}${c.version ? ' · v' + c.version : ''}`;
      const status = document.createElement('div');
      status.className = 'computer-state ' + stateClass(c);
      status.textContent = stateText(c) + (c.role === 'remote' ? ' · 手机遥控' : ' · 平板选片');
      open.appendChild(title);
      open.appendChild(ip);
      open.appendChild(status);
      open.onclick = () => run(() => openComputer(c));

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'computer-remove';
      del.setAttribute('aria-label', '移除这台电脑');
      del.textContent = '×';
      del.onclick = () => remove(c.base);

      row.appendChild(open);
      row.appendChild(del);
      computersEl.appendChild(row);
    }
  }

  function setBusy(value) {
    busy = value;
    button.disabled = value;
    scan.disabled = value;
  }

  async function run(action) {
    if (busy) return;
    error.textContent = '';
    setBusy(true);
    try { await action(); }
    catch (e) { error.textContent = e.message || '连接失败，请重试'; }
    finally { setBusy(false); }
  }

  async function openComputer(computer) {
    let target = computer.base;
    if (computer.role !== 'remote') {
      target = new URL('pad.html', computer.base).href;
      if (!computer.paired) target += '?connect=1';
    }
    await native().connect({ url: target });
    computer.lastAt = Date.now();
    writeComputers();
  }

  async function connect(value) {
    const normalized = DeckStageConnection.normalizeAddress(value);
    const parsed = new URL(normalized);
    const base = baseOf(normalized);
    const token = parsed.searchParams.get('t');
    const pad = parsed.searchParams.get('p');
    const role = token ? 'remote' : 'tablet';
    const computer = upsert(base, {
      role,
      host: parsed.host,
      lastAt: Date.now(),
      state: 'checking'
    });
    address.value = base;
    render();

    let target = normalized;
    if (!token && !pad) target = new URL('pad.html?connect=1', base).href;
    await native().connect({ url: target });
    computer.lastAt = Date.now();
    writeComputers();
  }

  async function probeAll() {
    if (refreshing || !computers.length) return;
    let plugin;
    try { plugin = native(); } catch (_) { return; }
    if (typeof plugin.probe !== 'function') return;
    refreshing = true;
    for (const c of computers) c.state = 'checking';
    render();
    await Promise.all(computers.map(async (c) => {
      try {
        const info = await plugin.probe({ url: c.base });
        if (!info || info.online === false || info.ok === false) {
          c.state = 'offline';
          return;
        }
        c.name = String(info.name || c.name || '');
        c.host = String(info.host || c.host || hostOf(c.base));
        c.version = String(info.version || c.version || '');
        c.paired = !!info.paired;
        c.state = c.paired ? 'online' : 'pending';
        c.lastAt = Date.now();
      } catch (_) {
        c.state = 'offline';
      }
    }));
    refreshing = false;
    writeComputers();
    render();
  }

  try { address.value = computers[0] ? computers[0].base : localStorage.getItem(LEGACY) || ''; } catch (_) {}
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    run(() => connect(address.value));
  });
  scan.onclick = () => run(async () => {
    const result = await native().scan();
    if (!result.cancelled) await connect(DeckStageConnection.normalizeScanResult(result.url));
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') probeAll();
  });
  window.addEventListener('focus', () => probeAll());
  setInterval(probeAll, 15000);

  render();
  probeAll();
})();
