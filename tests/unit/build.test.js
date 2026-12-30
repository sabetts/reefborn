import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildHtml, checkOutput, checkModuleManifest, validateCss, validateJs, validateOutputHtml, JS_ORDER, ALLOWED_ABSOLUTE_URLS,
} from '../../tools/build.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = path.join(ROOT, 'dist', 'index.html');
const buildUrlCheck = (html) => validateOutputHtml(html) === html;

test('committed dist/index.html is exactly the current build', async () => {
  const { fresh, existing, matches } = await checkOutput();
  assert.ok(existing, 'dist/index.html must exist — run `npm run build`');
  assert.equal(matches, true, 'dist/index.html is stale — run `npm run build`');
  assert.equal(fresh, existing);
});

test('build is deterministic and self-contained', async () => {
  const a = await buildHtml();
  const b = await buildHtml();
  assert.equal(a, b);
  assert.ok(a.startsWith('<!doctype html>'));
  assert.ok(a.includes('id="stage"'));
  assert.ok(a.includes('REEFBORN'));
  assert.ok(a.length < 700 * 1024, `payload too big: ${(a.length / 1024).toFixed(1)} KB`);
  const kb = Buffer.byteLength(a) / 1024;
  assert.ok(kb > 100, 'sanity: payload should not be empty');
});

test('artifact has one inline script, inline styles, CSP and no external resources', async () => {
  const html = await buildHtml();
  const scripts = html.match(/<script\b[^>]*>/gi) || [];
  assert.equal(scripts.length, 1);
  assert.ok(!/\bsrc\s*=/.test(scripts[0]));
  assert.match(html, /<meta\s+http-equiv="Content-Security-Policy"[^>]*default-src 'none'/i);
  assert.ok(!/https?:\/\//i.test(html.replace(/data:[a-z0-9.+-]+\/[a-z0-9.+-]+[^"')\s>]*/gi, 'data:').replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')));
  for (const api of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'serviceWorker', 'import(', 'eval(', 'new Function(']) {
    assert.ok(!html.includes(api), `artifact should not contain ${api}`);
  }
  assert.deepEqual([...ALLOWED_ABSOLUTE_URLS], ['http://www.w3.org/2000/svg']);
});

test('module manifest matches src/js exactly', async () => {
  const files = await readdir(path.join(ROOT, 'src', 'js'));
  assert.equal(checkModuleManifest(files), true);
  assert.ok(JS_ORDER.includes('engine.js') && JS_ORDER.indexOf('config.js') === 0 && JS_ORDER[JS_ORDER.length - 1] === 'main.js');
  assert.throws(() => checkModuleManifest([...files, 'extra.js']), /not in JS_ORDER/);
  assert.throws(() => checkModuleManifest(files.filter((f) => f !== 'main.js')), /missing from src\/js/);
  assert.throws(() => checkModuleManifest(files, [...JS_ORDER, 'engine.js']), /duplicated/);
});

test('validateCss rejects external resources and accepts safe CSS', () => {
  assert.equal(validateCss('.a { color: red; }'), '.a { color: red; }');
  assert.throws(() => validateCss('@import url("x.css");'), /@import/);
  assert.throws(() => validateCss('.a { background: url(https://example.com/x.png); }'), /external resources/);
  assert.throws(() => validateCss('.a { background: image-set("x.png" 1x); }'), /image-set/);
  assert.throws(() => validateCss('</style><script>'), /<\/style/);
  assert.equal(validateCss('.a { background: url(data:image/png;base64,AAAA); }').length > 0, true);
});

test('validateJs rejects network APIs and unescaped script end tags', () => {
  assert.equal(validateJs('const a = 1;'), 'const a = 1;');
  for (const [src, re] of [
    ['fetch("/x")', /fetch/],
    ['new XMLHttpRequest()', /XMLHttpRequest/],
    ['new WebSocket(url)', /WebSocket/],
    ['new EventSource(url)', /EventSource/],
    ['navigator.sendBeacon(url)', /sendBeacon/],
    ['import("./x.js")', /import/],
    ['new Image()', /Image/],
    ['new Audio("x.mp3")', /Audio/],
    ['navigator.serviceWorker.register("x")', /serviceWorker/],
    ['eval("1")', /eval/],
    ['new Function("x")', /Function/],
    ['document.createElement("img")', /createElement/],
    ['el.setAttribute("src", "/x")', /setAttribute/],
    ['const s = "</script>";', /<\/script/],
  ]) {
    assert.throws(() => validateJs(src), re);
  }
});

test('validateOutputHtml catches unresolved markers, extra scripts, external links and missing CSP', async () => {
  const ok = await buildHtml();
  assert.equal(validateOutputHtml(ok), ok);
  assert.throws(() => validateOutputHtml(ok.replace('</body>', '/* INLINE_SCRIPTS */</body>')), /unresolved marker/);
  assert.throws(() => validateOutputHtml(ok.replace('</body>', '<script>1</script></body>')), /exactly one inline/);
  assert.throws(() => validateOutputHtml(ok.replace('<script>', '<script src="https://x.test/a.js">')), /must not use src/);
  assert.throws(() => validateOutputHtml(ok.replace('</head>', '<link rel="stylesheet" href="https://x.test/a.css"></head>')), /data: URIs/);
  assert.throws(() => validateOutputHtml(ok.replace('</head>', '<link rel="stylesheet" href="style.css"></head>')), /data: URIs/);
  assert.throws(() => validateOutputHtml(ok.replace('</body>', '<img src="data:image/png;base64,AA"></body>')), /resource-loading HTML/);
  assert.throws(() => validateOutputHtml(ok.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')), /Content-Security-Policy/);
  assert.throws(() => validateOutputHtml(ok.replace('REEFBORN', 'REEFBORN https://evil.example/x')), /external URL/);
  // data: URIs remain allowed (the inline favicon), as does the SVG namespace inside them
  assert.ok(buildUrlCheck(ok));
});

test('hardened guards reject protocol-relative URLs, navigation tags, inline-style urls and bracket access', async () => {
  const ok = await buildHtml();
  assert.throws(() => validateOutputHtml(ok.replace('</head>', '<base href="//evil.example/"></head>')), /<base> or <form>/);
  assert.throws(() => validateOutputHtml(ok.replace('</body>', '<form action="//evil.example/"></form></body>')), /<base> or <form>/);
  assert.throws(() => validateOutputHtml(ok.replace('</head>', '<meta http-equiv="refresh" content="0;url=//evil.example/"></head>')), /meta refresh/);
  assert.throws(() => validateOutputHtml(ok.replace('</body>', '<a href="//evil.example/x">x</a></body>')), /protocol-relative URL attribute/);
  assert.throws(() => validateOutputHtml(ok.replace('</body>', '<div style="background:url(//evil.example/x.png)"></div></body>')), /external resources/);
  assert.throws(() => validateOutputHtml(ok.replace('</body>', '<div style="background:url(https://evil.example/x.png)"></div></body>')), /external resources|external URL/);
  assert.throws(() => validateOutputHtml(ok.replace('</body>', "<div style='background:url(rel.png)'></div></body>")), /external resources/);
  assert.throws(() => validateJs("window['fetch']('/x')"), /string-keyed network API/);
  assert.throws(() => validateJs('const w = window["XMLHttpRequest"];'), /string-keyed network API|string literals|forbidden API XMLHttpRequest/);
  assert.throws(() => validateJs('const u = "//evil.example/x.js";'), /protocol-relative/);
  assert.throws(() => validateJs('new Worker("w.js")'), /Worker/);
  assert.equal(validateJs('const style = "url(#grad)";'), 'const style = "url(#grad)";');
});

test('browser-safe sources never touch the network or resource loaders', async () => {
  const files = await readdir(path.join(ROOT, 'src', 'js'));
  for (const f of files) {
    const src = await readFile(path.join(ROOT, 'src', 'js', f), 'utf8');
    assert.doesNotThrow(() => validateJs(src, f));
  }
  const template = await readFile(path.join(ROOT, 'src', 'index.template.html'), 'utf8');
  assert.ok(!/https?:\/\//.test(template.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')));
});
