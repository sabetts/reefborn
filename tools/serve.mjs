/**
 * Dependency-free static server for the built game.
 *
 * Serves only the built single-file game at `/` and `/index.html`, plus `/health`.
 * Source files, node_modules, directory listings and traversal attempts are 404.
 *
 * Usage:
 *   node tools/serve.mjs [--port 8080] [--host 127.0.0.1] [--debug] [--quiet]
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_FILE = path.join(ROOT, 'dist', 'index.html');

/**
 * Create the HTTP server. Exported so unit tests can start it on an ephemeral port.
 * @param {{ file?: string, debug?: boolean, quiet?: boolean }} options
 */
export function createStaticServer(options = {}) {
  const file = options.file || DEFAULT_FILE;
  const debug = !!options.debug;
  const quiet = !!options.quiet;

  const server = createServer(async (req, res) => {
    const method = req.method || 'GET';
    let pathname = '/';
    try {
      pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
    } catch (e) {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Bad request');
      return;
    }
    const log = (status) => { if (!quiet) console.log(`${method} ${pathname} -> ${status}`); };

    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', allow: 'GET, HEAD' });
      res.end('Method not allowed');
      log(405);
      return;
    }

    if (pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ ok: true, game: 'reefborn' }));
      log(200);
      return;
    }

    if (pathname !== '/' && pathname !== '/index.html') {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      log(404);
      return;
    }

    try {
      const info = await stat(file);
      if (!info.isFile()) throw new Error('not a file');
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': body.length,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(method === 'HEAD' ? undefined : body);
      log(200);
    } catch (e) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Game build unavailable');
      log(500);
    }
  });
  return server;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage: node tools/serve.mjs [--port 8080] [--host 127.0.0.1] [--debug]\n\nServes dist/index.html at / and /index.html, plus /health. Run `npm run build` first.');
    return;
  }
  const arg = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
  };
  const port = Number(arg('--port', process.env.PORT || 8080));
  const host = arg('--host', '127.0.0.1');
  const debug = args.includes('--debug');
  const quiet = args.includes('--quiet');
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('serve: --port must be an integer between 0 and 65535');
    process.exit(1);
  }
  const server = createStaticServer({ debug, quiet });
  server.on('error', (err) => { console.error('serve:', err.message); process.exit(1); });
  server.listen(port, host, () => {
    const addr = server.address();
    const shownPort = typeof addr === 'object' && addr ? addr.port : port;
    const base = `http://${host === '0.0.0.0' ? 'localhost' : host}:${shownPort}/`;
    console.log(`Reefborn is swimming at ${base}${debug ? '?debug=1' : ''}`);
    console.log('Press Ctrl+C to stop.');
  });
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) main();
