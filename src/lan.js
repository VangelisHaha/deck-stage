'use strict';
// 平板放映的局域网反向代理：把平板请求转给 Mac 本机 8898 / 8899 / 19736，
// 并把页面里的 127.0.0.1 地址改写为同源 /_local/<port> 路径。
const http = require('http');
const net = require('net');
const zlib = require('zlib');

const LOCAL_PORTS = new Set([8898, 8899, 19736]);
const TEXT_RE = /^(?:text\/|application\/(?:javascript|json|xml|xhtml\+xml)|image\/svg\+xml)/i;
const MAX_REWRITE_BYTES = 16 * 1024 * 1024;
const HOP_HEADERS = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade'
]);

function proxyBase(port) {
  return `/_local/${Number(port)}`;
}

function proxyTarget(pathname) {
  const match = /^\/_local\/(\d+)(?:\/|$)/.exec(pathname || '');
  if (!match) return null;
  const port = Number(match[1]);
  if (!LOCAL_PORTS.has(port)) return null;
  const rest = pathname.slice(match[0].length);
  return { port, path: '/' + rest };
}

// 只改 DeckStage 自带的局域网端口，避免误改课程里普通的外部链接。
function rewriteLocalUrls(text) {
  return String(text || '').replace(
    /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|[^/\s"'<>:]+):(\d+)/gi,
    (all, rawPort) => (LOCAL_PORTS.has(Number(rawPort)) ? proxyBase(rawPort) : all)
  );
}

const PROXY_SHIM = (port) => `<script>(function(){
var P=${JSON.stringify(proxyBase(port))};
function fix(u){return typeof u==='string'&&u.charAt(0)==='/'&&u.charAt(1)!=='/'&&u.indexOf(P)!==0?P+u:u}
var f=window.fetch;if(f)window.fetch=function(input,init){
  if(typeof input==='string')input=fix(input);
  else if(input&&typeof Request!=='undefined'&&input instanceof Request){var u=fix(input.url);if(u!==input.url)input=new Request(u,input)}
  return f.call(this,input,init);
};
var xo=window.XMLHttpRequest&&XMLHttpRequest.prototype.open;
if(xo)XMLHttpRequest.prototype.open=function(method,url){var a=Array.prototype.slice.call(arguments);a[1]=fix(a[1]);return xo.apply(this,a)};
var ES=window.EventSource;if(ES)window.EventSource=function(url,opt){return new ES(fix(url),opt)};
var WS=window.WebSocket;if(WS)window.WebSocket=function(url,opt){
  if(typeof url==='string'&&url.charAt(0)==='/'&&url.charAt(1)!=='/')url=(location.protocol==='https:'?'wss://':'ws://')+location.host+P+url;
  return opt===undefined?new WS(url):new WS(url,opt);
};
})();</script>`;

function rewriteProxyText(text, port, kind) {
  const base = proxyBase(port);
  let out = rewriteLocalUrls(text);

  if (kind === 'html' || kind === 'svg' || kind === 'css') {
    out = out.replace(
      /(\b(?:src|href|action|poster|data-src|data-href)\s*=\s*["'])\/(?!\/)/gi,
      `$1${base}/`
    );
    out = out.replace(/url\(\s*(["']?)\/(?!\/)/gi, (all, quote) => `url(${quote}${base}/`);
  }

  // 页面脚本动态拼的静态资源路径先处理常见目录；接口路径由头部注入的 fetch/XHR 补丁兜底。
  out = out.replace(
    /(["'`])\/(?!\/)(api|js|vendor|desk-assets|cases-assets|fonts|docs|cases|desk|nikou-logo\.png|base\.css|cases\.css)(?=[/"'`?#])/g,
    `$1${base}/$2`
  );

  if (kind === 'html') {
    const inject = `<base href="${base}/">${PROXY_SHIM(port)}`;
    if (/<head(?:\s[^>]*)?>/i.test(out)) out = out.replace(/<head(?:\s[^>]*)?>/i, (m) => m + inject);
    else out = inject + out;
  }
  return out;
}

function isProxyText(contentType) {
  return TEXT_RE.test(String(contentType || ''));
}

function kindOf(contentType) {
  const type = String(contentType || '').toLowerCase();
  if (type.includes('html')) return 'html';
  if (type.includes('css')) return 'css';
  if (type.includes('javascript') || type.includes('ecmascript')) return 'js';
  if (type.includes('svg')) return 'svg';
  return 'text';
}

function decodeBody(buffer, encoding) {
  const enc = String(encoding || '').toLowerCase();
  if (!enc || enc === 'identity') return buffer;
  if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buffer);
  if (enc === 'deflate') return zlib.inflateSync(buffer);
  if (enc === 'br') return zlib.brotliDecompressSync(buffer);
  throw new Error(`不支持的编码 ${encoding}`);
}

function cleanCookie(value) {
  return String(value || '')
    .split(';')
    .map((x) => x.trim())
    .filter((x) => x && !/^ds_dev=/.test(x))
    .join('; ');
}

function upstreamOrigin(port) {
  return `http://127.0.0.1:${port}`;
}

function rewriteReferer(value, port) {
  try {
    const u = new URL(String(value));
    if (LOCAL_PORTS.has(Number(u.port))) return upstreamOrigin(Number(u.port)) + u.pathname + u.search;
    if (u.pathname.startsWith(proxyBase(port))) {
      return upstreamOrigin(port) + u.pathname.slice(proxyBase(port).length) + u.search;
    }
  } catch (e) { /* 非标准 Referer 原样透传 */ }
  return value;
}

function forwardHeaders(req, port, upgrade = false) {
  const out = {};
  for (const [name, value] of Object.entries(req.headers || {})) {
    if (!value || HOP_HEADERS.has(name) || name === 'host' || name === 'accept-encoding') continue;
    out[name] = value;
  }
  out.host = `127.0.0.1:${port}`;
  out['accept-encoding'] = 'identity';
  if (out.origin) out.origin = upstreamOrigin(port);
  if (out.referer) out.referer = rewriteReferer(out.referer, port);
  if (out.cookie) {
    const clean = cleanCookie(out.cookie);
    if (clean) out.cookie = clean;
    else delete out.cookie;
  }
  if (upgrade) {
    out.connection = 'Upgrade';
    if (req.headers.upgrade) out.upgrade = req.headers.upgrade;
  } else {
    out.connection = 'close';
  }
  return out;
}

function rewriteLocation(value, port) {
  const raw = String(value || '');
  if (!raw) return raw;
  if (raw.startsWith('/')) return proxyBase(port) + raw;
  return rewriteLocalUrls(raw);
}

function failure(res, code, message) {
  if (res.headersSent) return res.destroy();
  const body = `${message}\n`;
  res.writeHead(code, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function proxyHttp(req, res, { port, path }) {
  let upstream;
  try {
    upstream = http.request({
      host: '127.0.0.1',
      port,
      path,
      method: req.method,
      headers: forwardHeaders(req, port)
    }, (up) => {
      const headers = {};
      for (const [name, value] of Object.entries(up.headers || {})) {
        if (HOP_HEADERS.has(name)) continue;
        headers[name] = value;
      }
      if (headers.location) headers.location = rewriteLocation(headers.location, port);
      if (headers['content-security-policy']) {
        headers['content-security-policy'] = rewriteLocalUrls(headers['content-security-policy']);
      }
      headers['cache-control'] = 'no-store';

      const type = headers['content-type'] || '';
      const text = isProxyText(type) && !headers['content-range'] && req.method !== 'HEAD';
      const tooBig = Number(headers['content-length'] || 0) > MAX_REWRITE_BYTES;
      if (text && !tooBig) {
        const chunks = [];
        let size = 0;
        up.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_REWRITE_BYTES) { chunks.length = 0; return; }
          chunks.push(chunk);
        });
        up.on('end', () => {
          try {
            let body = decodeBody(Buffer.concat(chunks), headers['content-encoding']);
            delete headers['content-encoding'];
            body = Buffer.from(rewriteProxyText(body.toString('utf8'), port, kindOf(type)), 'utf8');
            headers['content-length'] = body.length;
            res.writeHead(up.statusCode || 200, headers);
            res.end(body);
          } catch (e) {
            failure(res, 502, `本机服务响应改写失败：${e.message}`);
          }
        });
        up.on('error', (e) => failure(res, 502, `本机服务读取失败：${e.message}`));
        return;
      }

      delete headers['content-length'];
      res.writeHead(up.statusCode || 200, headers);
      up.pipe(res);
    });
  } catch (e) {
    return failure(res, 502, `本机服务连接失败：${e.message}`);
  }
  upstream.on('error', (e) => failure(res, 502, `本机服务连接失败：${e.message}`));
  req.on('aborted', () => upstream.destroy());
  req.pipe(upstream);
}

function proxyUpgrade(req, socket, head, { port, path }) {
  const upstream = net.connect(port, '127.0.0.1', () => {
    const headers = forwardHeaders(req, port, true);
    const lines = [`${req.method || 'GET'} ${path} HTTP/1.1`];
    for (const [name, value] of Object.entries(headers)) {
      if (Array.isArray(value)) for (const item of value) lines.push(`${name}: ${item}`);
      else if (value != null) lines.push(`${name}: ${value}`);
    }
    upstream.write(lines.join('\r\n') + '\r\n\r\n');
    if (head && head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
  socket.setTimeout(0);
  return upstream;
}

module.exports = {
  LOCAL_PORTS,
  proxyBase,
  proxyTarget,
  rewriteLocalUrls,
  rewriteProxyText,
  proxyHttp,
  proxyUpgrade
};
