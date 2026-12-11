'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { proxyTarget, rewriteLocalUrls, rewriteProxyText } = require('../src/lan');

test('局域网代理只接受 DeckStage 的本机服务端口', () => {
  assert.deepEqual(proxyTarget('/_local/8899/health'), { port: 8899, path: '/health' });
  assert.deepEqual(proxyTarget('/_local/19736/cases'), { port: 19736, path: '/cases' });
  assert.deepEqual(proxyTarget('/_local/8898'), { port: 8898, path: '/' });
  assert.equal(proxyTarget('/_local/8080/x'), null);
  assert.equal(proxyTarget('/api/me'), null);
});

test('只把三个本机端口的绝对地址改写成同源路径', () => {
  assert.equal(rewriteLocalUrls('http://127.0.0.1:8899/health'), '/_local/8899/health');
  assert.equal(rewriteLocalUrls('http://localhost:19736/cases?x=1'), '/_local/19736/cases?x=1');
  assert.equal(rewriteLocalUrls('https://192.168.162.9:8898/desk'), '/_local/8898/desk');
  assert.equal(rewriteLocalUrls('http://127.0.0.1:8080/health'), 'http://127.0.0.1:8080/health');
  assert.equal(rewriteLocalUrls('https://example.com/docs'), 'https://example.com/docs');
});

test('HTML 注入 base 与 fetch/XHR/WebSocket 补丁，并改写资源路径', () => {
  const html = '<html><head></head><body><script src="/cases.js"></script><img src="/logo.png"></body></html>';
  const out = rewriteProxyText(html, 19736, 'html');
  assert.match(out, /<base href="\/_local\/19736\/">/);
  assert.match(out, /window\.fetch=function/);
  assert.match(out, /XMLHttpRequest\.prototype\.open/);
  assert.match(out, /src="\/_local\/19736\/cases\.js"/);
  assert.match(out, /src="\/_local\/19736\/logo\.png"/);
});

test('CSS 与脚本里的本机地址改写成同源路径，外部链接保持原样', () => {
  const css = '@font-face{src:url(/fonts/a.woff2)} .x{background:url("/img/a.png")}';
  const outCss = rewriteProxyText(css, 8898, 'css');
  assert.match(outCss, /url\(\/_local\/8898\/fonts\/a\.woff2\)/);
  assert.match(outCss, /url\("\/_local\/8898\/img\/a\.png"\)/);

  const js = "const SVC='http://127.0.0.1:8899'; fetch('/health'); const ext='https://example.com/x';";
  const outJs = rewriteProxyText(js, 8899, 'js');
  assert.match(outJs, /SVC='\/_local\/8899'/);
  assert.match(outJs, /fetch\('\/health'\)/);
  assert.match(outJs, /https:\/\/example\.com\/x/);
});
