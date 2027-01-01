import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStaticServer } from '../../tools/serve.mjs';
import { runGame, summarize, parseArgs, PLANS } from '../../tools/simulate.mjs';

const exec = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const NODE = process.execPath;
const SIM = path.join(ROOT, 'tools', 'simulate.mjs');
const PROBE = path.join(ROOT, 'tools', 'probe.mjs');
const SERVE = path.join(ROOT, 'tools', 'serve.mjs');
const BUILD = path.join(ROOT, 'tools', 'build.mjs');

async function runCli(file, args) {
  try {
    const { stdout, stderr } = await exec(NODE, [file, ...args], { cwd: ROOT, timeout: 60_000 });
    return { code: 0, stdout, stderr };
  } catch (e) {
    return { code: typeof e.code === 'number' ? e.code : 1, stdout: e.stdout || '', stderr: e.stderr || '' };
  }
}

async function withServer(fn) {
  const server = createStaticServer({ quiet: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try { return await fn(base); } finally { await new Promise((resolve) => server.close(resolve)); }
}

// ---------------------------------------------------------------------------
// Build CLI
// ---------------------------------------------------------------------------

test('build CLI: --help, --check passes, and --out writes a validated copy', async () => {
  const help = await runCli(BUILD, ['--help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /--check/);
  const check = await runCli(BUILD, ['--check']);
  assert.equal(check.code, 0, check.stderr);
  assert.match(check.stdout, /up to date/);
  const dir = await mkdtemp(path.join(tmpdir(), 'reefborn-build-'));
  const out = path.join(dir, 'nested', 'game.html');
  const res = await runCli(BUILD, ['--out', out]);
  assert.equal(res.code, 0, res.stderr);
  const { readFile } = await import('node:fs/promises');
  const built = await readFile(out, 'utf8');
  const committed = await readFile(path.join(ROOT, 'dist', 'index.html'), 'utf8');
  assert.equal(built, committed);
});

// ---------------------------------------------------------------------------
// Static server
// ---------------------------------------------------------------------------

test('static server: serves the built game at / and /index.html, plus /health', async () => {
  await withServer(async (base) => {
    const home = await fetch(base + '/');
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    assert.equal(home.headers.get('cache-control'), 'no-store');
    const html = await home.text();
    assert.ok(html.includes('REEFBORN'));
    assert.ok(html.includes('<canvas id="stage"'));
    const idx = await fetch(base + '/index.html');
    assert.equal(idx.status, 200);
    assert.equal(await idx.text(), html);
    const health = await fetch(base + '/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, game: 'reefborn' });
    // query strings do not change routing
    assert.equal((await fetch(base + '/?debug=1&seed=x')).status, 200);
  });
});

test('static server: HEAD, 405, 404 for sources/traversal, and no path leaks on 500', async () => {
  await withServer(async (base) => {
    const head = await fetch(base + '/', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    assert.ok(Number(head.headers.get('content-length')) > 1000);
    const post = await fetch(base + '/', { method: 'POST', body: 'x' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET, HEAD');
    for (const p of ['/src/js/main.js', '/tools/simulate.mjs', '/dist/index.html', '/package.json', '/..%2f..%2fetc/passwd', '/nope', '/index.htm', '/stage']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 404, `${p} should be 404`);
    }
    const healthHead = await fetch(base + '/health', { method: 'HEAD' });
    assert.equal(healthHead.status, 200);
  });
  // missing game file -> generic 500 without leaking the path
  const dir = await mkdtemp(path.join(tmpdir(), 'reefborn-srv-'));
  const missing = path.join(dir, 'secret-name-does-not-exist.html');
  const server = createStaticServer({ file: missing, quiet: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const r = await fetch(base + '/');
    assert.equal(r.status, 500);
    const body = await r.text();
    assert.ok(!body.includes('secret-name') && !body.includes(dir), '500 body must not leak the filesystem path');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('serve CLI: rejects bad ports and prints usage for --help', async () => {
  const help = await runCli(SERVE, ['--help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /--port/);
  const bad = await runCli(SERVE, ['--port', 'not-a-port']);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /port/);
});

// ---------------------------------------------------------------------------
// GitHub Pages workflow
// ---------------------------------------------------------------------------

test('GitHub Pages workflow tests, stages and deploys the single-file game', async () => {
  const wf = await readFile(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');
  assert.match(wf, /^name:\s*Deploy to GitHub Pages/m);
  // triggers
  assert.match(wf, /on:\s*\n\s*push:\s*\n\s*branches:\s*\[main, master\]/);
  assert.match(wf, /\n\s*pull_request:/);
  assert.match(wf, /\n\s*workflow_dispatch:/);
  // permissions required by the official Pages actions
  for (const perm of ['contents: read', 'pages: write', 'id-token: write']) assert.ok(wf.includes(perm), `workflow needs ${perm}`);
  // tests must gate the deploy
  for (const step of ['npm ci', 'npm run check:build', 'npm run test:unit', 'npx playwright install --with-deps chromium', 'npm run test:e2e']) {
    assert.ok(wf.includes(step), `workflow should run: ${step}`);
  }
  // artifact: dist/index.html copied to the site root, plus .nojekyll so Pages serves it verbatim
  assert.ok(wf.includes('cp dist/index.html _site/index.html'));
  assert.ok(wf.includes('touch _site/.nojekyll'));
  assert.match(wf, /uses:\s*actions\/configure-pages@v\d+/);
  assert.match(wf, /uses:\s*actions\/upload-pages-artifact@v\d+\s*\n\s*with:\s*\n\s*path:\s*_site/);
  assert.match(wf, /uses:\s*actions\/deploy-pages@v\d+/);
  // PRs run tests only; real deploys are serialized and target the github-pages environment
  assert.match(wf, /deploy:\s*\n\s*if:\s*github\.event_name != 'pull_request'\s*\n\s*needs:\s*build/);
  assert.ok(wf.includes("name: github-pages"));
  assert.ok(wf.includes("cancel-in-progress: false"));
  // the staged file really is the built game
  const dist = await readFile(path.join(ROOT, 'dist', 'index.html'), 'utf8');
  assert.ok(dist.includes('<canvas id="stage"'));
  assert.ok(!/<\/script/i.test(dist.slice(0, dist.indexOf('<script'))), 'single-file artifact sanity');
});

// ---------------------------------------------------------------------------
// README screenshots
// ---------------------------------------------------------------------------

test('README screenshots exist, are referenced and are generated by tools/screenshots.mjs', async () => {
  const readme = await readFile(path.join(ROOT, 'README.md'), 'utf8');
  const refs = new Set([...readme.matchAll(/docs\/screenshots\/([a-z0-9-]+\.jpg)/g)].map((m) => m[1]));
  const tool = await readFile(path.join(ROOT, 'tools', 'screenshots.mjs'), 'utf8');
  for (const name of ['reef.jpg', 'start.jpg', 'blood-moon.jpg', 'trench.jpg', 'mobile.jpg']) {
    assert.ok(refs.has(name), `README should reference docs/screenshots/${name}`);
    assert.ok(tool.includes(`'${name}'`), `tools/screenshots.mjs should produce ${name}`);
    const buf = await readFile(path.join(ROOT, 'docs', 'screenshots', name));
    assert.ok(buf.length > 20_000 && buf.length < 900 * 1024, `${name} has an unexpected size (${buf.length} bytes)`);
    assert.equal(buf[0], 0xff, `${name} should be a JPEG`);
    assert.equal(buf[1], 0xd8, `${name} should be a JPEG`);
  }
  const pkg = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.screenshots, 'node tools/screenshots.mjs');
});

// ---------------------------------------------------------------------------
// Simulator & probe
// ---------------------------------------------------------------------------

test('simulate CLI: --help and bad usage', async () => {
  const help = await runCli(SIM, ['--help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /--games/);
  assert.match(help.stdout, /--plan/);
  for (const args of [['--nope'], ['--games', '0'], ['--games', 'abc'], ['--plan', 'warp-speed'], ['--clone-target', '99'], ['--max-time', '0'], ['--seed']]) {
    const res = await runCli(SIM, args);
    assert.equal(res.code, 2, `expected usage error for ${args.join(' ')}: ${res.stderr}`);
    assert.ok(res.stderr.length > 0);
  }
});

test('simulate: seeded games finish with no invariant problems and deterministic reports', async () => {
  const meta = { seed: 'tool', plan: 'balanced', cloneTarget: 2, maxTime: 600, useHides: true, useBoost: true };
  const a = await runCli(SIM, ['--games', '2', '--seed', 'tool', '--json', '--plan', 'balanced']);
  assert.equal(a.code, 0, a.stderr);
  const b = await runCli(SIM, ['--games', '2', '--seed', 'tool', '--json', '--plan', 'balanced']);
  assert.equal(a.stdout, b.stdout, 'JSON report must be deterministic');
  const rep = JSON.parse(a.stdout);
  assert.equal(rep.games, 2);
  assert.equal(rep.wins, 2);
  assert.equal(rep.timeouts, 0);
  assert.deepEqual(rep.problems, []);
  assert.equal(rep.bot, 'reefbot-1');
  assert.equal(rep.meta.cloneTarget, 2);
  assert.deepEqual(rep.perGame.map((g) => g.seed), ['tool-0', 'tool-1']);
  // text mode mentions the important sections
  const txt = await runCli(SIM, ['--games', '1', '--seed', 'tool', '--plan', 'evolve-first', '--verbose']);
  assert.equal(txt.code, 0, txt.stderr);
  assert.match(txt.stdout, /wins\s+1\/1/);
  assert.match(txt.stdout, /endings/);
  assert.match(txt.stdout, /sanity\s+ok/);
  assert.match(txt.stdout, /tool-0\s+WON\s+Sea Eagle/);
  // unit-level API agrees with the CLI numbers
  const results = [runGame('tool-0', { cloneTarget: 2 }), runGame('tool-1', { cloneTarget: 2 })];
  const sum = summarize(results, meta);
  assert.deepEqual(sum.problems, []);
  assert.equal(sum.wins, rep.wins);
  assert.equal(sum.winTimeMedian, rep.winTimeMedian);
  assert.equal(sum.avgKills, rep.avgKills);
  // plan parsing
  assert.deepEqual(parseArgs(['--plan', 'full-school']).cloneTarget, PLANS['full-school']);
  assert.equal(parseArgs(['--clone-target', '3']).cloneTarget, 3);
  assert.equal(parseArgs(['--no-hides', '--no-boost']).useHides, false);
});

test('simulate: --require-wins fails on an unwinnable budget and probe exits 1 on unfinished games', async () => {
  const res = await runCli(SIM, ['--games', '1', '--seed', 'tool', '--max-time', '4', '--require-wins', '--json']);
  assert.equal(res.code, 1);
  const rep = JSON.parse(res.stdout);
  assert.equal(rep.wins, 0);
  assert.equal(rep.timeouts, 1);
  const probe = await runCli(PROBE, ['--seed', 'tool-0', '--max-time', '4', '--json']);
  assert.equal(probe.code, 1, 'unfinished game exits non-zero');
  const pj = JSON.parse(probe.stdout);
  assert.equal(pj.finished, false);
  assert.equal(pj.timedOut, true);
});

test('probe CLI: --help, deterministic full-run report with events and timeline', async () => {
  const help = await runCli(PROBE, ['--help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /--seed/);
  const bad = await runCli(PROBE, ['--plan', 'nope']);
  assert.equal(bad.code, 2);
  const a = await runCli(PROBE, ['--seed', 'tool-0', '--json', '--every', '30']);
  const b = await runCli(PROBE, ['--seed', 'tool-0', '--json', '--every', '30']);
  assert.equal(a.code, 0, a.stderr);
  assert.equal(a.stdout, b.stdout, 'probe JSON must be deterministic');
  const res = JSON.parse(a.stdout);
  assert.equal(res.finished, true);
  assert.equal(res.summary.won, true);
  assert.equal(res.summary.stageName, 'Sea Eagle');
  assert.deepEqual(res.problems, []);
  assert.ok(res.timeline.length >= 2);
  assert.equal(res.timeline[0].tag, 'start');
  assert.equal(res.timeline[res.timeline.length - 1].tag, 'end');
  const notes = res.events.map((e) => e.note).join('\n');
  assert.match(notes, /evolve -> Sea Eagle/);
  assert.match(notes, /BLOOD MOON starts/);
  assert.match(notes, /Barracuda defeated/, 'probe reports varied hostile species');
  assert.match(notes, /Pufferfish defeated/);
  const txt = await runCli(PROBE, ['--seed', 'tool-0', '--every', '40']);
  assert.equal(txt.code, 0, txt.stderr);
  assert.match(txt.stdout, /Reefborn probe/);
  assert.match(txt.stdout, /problems: none/);
  assert.match(txt.stdout, /Sea Eagle/);
});
