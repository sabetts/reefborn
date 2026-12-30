/**
 * Compile Reefborn's sources into a single self-contained dist/index.html.
 *
 * Sources are plain browser-safe scripts (IIFEs attached to globalThis.Reefborn),
 * so the build is deliberately boring: read the template, inline the CSS, concatenate
 * the scripts in JS_ORDER, and validate that nothing external, network-capable or
 * unresolved remains in the artifact.
 *
 * Usage:
 *   node tools/build.mjs           write dist/index.html
 *   node tools/build.mjs --check   exit non-zero if dist/index.html is missing or stale
 *   node tools/build.mjs --out <file>   write somewhere else (still validated)
 */
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(DIST, 'index.html');

/** Explicit load order. Every file is an IIFE that attaches to globalThis.Reefborn. */
export const JS_ORDER = [
  'config.js',
  'rng.js',
  'engine.js',
  'audio.js',
  'render.js',
  'input.js',
  'main.js',
];

const STYLE_MARKER = '/* INLINE_STYLES */';
const SCRIPT_MARKER = '/* INLINE_SCRIPTS */';

// The only absolute URL allowed in the artifact is the SVG namespace inside the inline favicon data URI.
export const ALLOWED_ABSOLUTE_URLS = new Set(['http://www.w3.org/2000/svg']);

// The game is offline-only. These APIs would let a future change quietly reintroduce loading/network calls.
export const FORBIDDEN_JS_APIS = [
  ['fetch()', /\bfetch\s*\(/],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/],
  ['WebSocket', /\bWebSocket\b/],
  ['EventSource', /\bEventSource\b/],
  ['navigator.sendBeacon', /\bsendBeacon\b/],
  ['dynamic import()', /\bimport\s*\(/],
  ['new Image()', /\bnew\s+Image\s*\(/],
  ['new Audio()', /\bnew\s+Audio\s*\(/],
  ['serviceWorker', /\bserviceWorker\b/],
  ['eval()', /\beval\s*\(/],
  ['new Function()', /\bnew\s+Function\s*\(/],
  [
    'createElement of a resource-loading tag',
    /\bcreateElement\s*\(\s*["'`](?:img|image|script|link|iframe|frame|object|embed|audio|video|source|track)["'`]/i,
  ],
  [
    'setAttribute of a resource attribute',
    /\bsetAttribute\s*\(\s*["'`](?:src|srcset|href|poster|data|action|formaction)["'`]/i,
  ],
  ['string-keyed network API access', /\[\s*["'`](?:fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|sendBeacon|serviceWorker)["'`]\s*\]/],
  ['network/loading API names as string literals', /["'`](?:XMLHttpRequest|WebSocket|EventSource|sendBeacon|serviceWorker|importScripts)["'`]/],
  ['protocol-relative URL literal', /["'`]\/\/[a-z0-9]/i],
  ['new Worker()', /\bnew\s+(?:Shared)?Worker\s*\(/],
];

/** Ensure every source module in src/js is listed exactly once in JS_ORDER. */
export function checkModuleManifest(actualFiles, order = JS_ORDER) {
  const listed = actualFiles.filter((file) => file.endsWith('.js'));
  const actual = listed.slice().sort();
  const expected = order.slice().sort();
  const unlisted = actual.filter((file) => !expected.includes(file));
  const missing = expected.filter((file) => !actual.includes(file));
  const duplicates = [
    ...new Set([...listed.filter((file, index) => listed.indexOf(file) !== index), ...order.filter((file, index) => order.indexOf(file) !== index)]),
  ];
  if (unlisted.length || missing.length || duplicates.length) {
    const details = [];
    if (unlisted.length) details.push(`not in JS_ORDER: ${unlisted.join(', ')}`);
    if (missing.length) details.push(`missing from src/js: ${missing.join(', ')}`);
    if (duplicates.length) details.push(`duplicated in JS_ORDER: ${[...new Set(duplicates)].join(', ')}`);
    throw new Error('build: src/js manifest mismatch (' + details.join('; ') + ')');
  }
  return true;
}

/** Validate CSS for anything that could load an external resource. */
export function validateCss(css) {
  if (/<\/style/i.test(css)) throw new Error('build: styles.css contains </style>');
  if (/@import\s+/i.test(css)) throw new Error('build: output must not use CSS @import');
  if (/image-set\s*\(/i.test(css)) throw new Error('build: CSS must not use image-set() to load resources');
  const urlRe = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi;
  let match;
  while ((match = urlRe.exec(css))) {
    const value = String(match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!/^data:/i.test(value)) throw new Error(`build: CSS must not load external resources (url(${value}))`);
  }
  return css;
}

/** Validate JavaScript for forbidden network/resource APIs. */
export function validateJs(source, label = 'js') {
  if (/<\/script/i.test(source)) throw new Error(`build: ${label} contains </script`);
  for (const [name, pattern] of FORBIDDEN_JS_APIS) {
    if (pattern.test(source)) throw new Error(`build: ${label} uses forbidden API ${name}`);
  }
  return source;
}

/**
 * Validate the assembled HTML artifact.
 * Throws on unresolved markers, external resources, missing CSP, or multiple scripts.
 */
export function validateOutputHtml(html) {
  for (const marker of [STYLE_MARKER, SCRIPT_MARKER, '<!-- INLINE_STYLES -->', '<!-- INLINE_SCRIPTS -->']) {
    if (html.includes(marker)) throw new Error(`build: output contains unresolved marker ${marker}`);
  }
  if (!/<meta\s+http-equiv="Content-Security-Policy"/i.test(html)) throw new Error('build: output is missing its Content-Security-Policy meta tag');
  if (!/default-src 'none'/.test(html)) throw new Error('build: CSP must keep default-src none');

  const scriptTags = html.match(/<script\b[^>]*>/gi) || [];
  if (scriptTags.length !== 1) throw new Error(`build: expected exactly one inline <script>, found ${scriptTags.length}`);
  if (/\bsrc\s*=/i.test(scriptTags[0])) throw new Error('build: script tag must not use src');

  const linkTags = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of linkTags) {
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const value = href ? String(href[1] ?? href[2] ?? href[3] ?? '') : '';
    if (!/^data:/i.test(value)) throw new Error(`build: link tag must only use data: URIs (${tag})`);
  }

  // Strip data: URIs, then reject any remaining absolute URL except the whitelisted SVG namespace.
  const stripped = html.replace(/data:[a-z0-9.+-]+\/[a-z0-9.+-]+[^"')\s>]*/gi, 'data:');
  const urlRe = /https?:\/\/[^\s"'<>)]+/gi;
  let match;
  while ((match = urlRe.exec(stripped))) {
    if (!ALLOWED_ABSOLUTE_URLS.has(match[0])) throw new Error(`build: output contains an external URL (${match[0]})`);
  }
  if (/@import\s+/i.test(html)) throw new Error('build: output must not use CSS @import');
  if (/<iframe|<object|<embed|<video|<audio|<img\b/i.test(html)) throw new Error('build: output must not contain resource-loading HTML elements');
  // navigation / form / base tags have no business in a single-file offline game
  if (/<base\b|<form\b/i.test(html)) throw new Error('build: output must not contain <base> or <form> elements');
  if (/<meta\b[^>]*http-equiv\s*=\s*["']?\s*refresh/i.test(html)) throw new Error('build: output must not contain a meta refresh');
  // protocol-relative URLs in any URL-bearing attribute
  if (/\b(?:href|src|srcset|action|formaction|poster|data|cite|xlink:href|background)\s*=\s*(?:"|')?\s*\/\//i.test(html)) {
    throw new Error('build: output contains a protocol-relative URL attribute');
  }
  // every url(...) in the document (stylesheets, inline styles) must be a data: URI or a same-document fragment
  const cssUrlRe = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi;
  let um;
  while ((um = cssUrlRe.exec(html))) {
    const value = String(um[1] ?? um[2] ?? um[3] ?? '').trim();
    if (!/^(?:data:|#)/i.test(value)) throw new Error(`build: output must not load external resources (url(${value}))`);
  }
  // string-keyed access to network APIs inside inline scripts
  const scriptBody = html.slice(html.indexOf('>', html.indexOf('<script')) + 1);
  if (/\[\s*["'`](?:fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|sendBeacon|serviceWorker)["'`]\s*\]/.test(scriptBody)) {
    throw new Error('build: output uses string-keyed access to a network API');
  }
  return html;
}

export async function buildHtml({ root = ROOT } = {}) {
  const src = path.join(root, 'src');
  const [template, css, files] = await Promise.all([
    readFile(path.join(src, 'index.template.html'), 'utf8'),
    readFile(path.join(src, 'styles.css'), 'utf8'),
    readdir(path.join(src, 'js')),
  ]);
  checkModuleManifest(files);
  if (!template.includes(STYLE_MARKER)) throw new Error('build: template is missing the style marker');
  if (!template.includes(SCRIPT_MARKER)) throw new Error('build: template is missing the script marker');

  validateCss(css);

  const scripts = [];
  for (const file of JS_ORDER) {
    const source = await readFile(path.join(src, 'js', file), 'utf8');
    validateJs(source, file);
    scripts.push(`/* ===== ${file} ===== */\n${source.trim()}\n`);
  }

  let html = template;
  html = html.replace(STYLE_MARKER, () => '\n' + css.trim() + '\n');
  html = html.replace(SCRIPT_MARKER, () => '\n' + scripts.join('\n') + '\n');
  validateOutputHtml(html);
  return html;
}

export async function checkOutput({ root = ROOT, out = OUT } = {}) {
  const fresh = await buildHtml({ root });
  let existing = null;
  try { existing = await readFile(out, 'utf8'); } catch (e) { existing = null; }
  return { fresh, existing, matches: existing === fresh };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage: node tools/build.mjs [--check] [--out <file>]\n\n  (default)      write dist/index.html\n  --check        fail if dist/index.html is missing or differs from a fresh build\n  --out <file>   write to another path (validated the same way)');
    return;
  }
  const check = args.includes('--check');
  const outIdx = args.indexOf('--out');
  const out = outIdx >= 0 && args[outIdx + 1] ? path.resolve(args[outIdx + 1]) : OUT;
  const { fresh, existing, matches } = await checkOutput({ out });
  const kb = (Buffer.byteLength(fresh) / 1024).toFixed(1);
  if (check) {
    if (matches) {
      console.log(`build: dist/index.html is up to date (${kb} KB)`);
      return;
    }
    console.error(existing === null ? 'build: dist/index.html is missing — run `npm run build`' : `build: dist/index.html is stale (${kb} KB fresh) — run \`npm run build\` and commit the result`);
    process.exit(1);
  }
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, fresh, 'utf8');
  console.log(`build: wrote ${path.relative(ROOT, out) || out} (${kb} KB, single file, zero runtime dependencies)`);
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
