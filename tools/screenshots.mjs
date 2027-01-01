#!/usr/bin/env node
/**
 * Reefborn — regenerate the README screenshots in docs/screenshots/ from the built game.
 *
 * Uses Playwright Chromium and the ?debug=1 hooks with a fixed seed per scene, so the
 * pictures are reproducible. Not part of the runtime game.
 *
 * Usage:
 *   npm run screenshots                         # all five scenes → docs/screenshots/*.jpg
 *   node tools/screenshots.mjs --only reef      # one scene: start | reef | blood-moon | trench | mobile
 *   node tools/screenshots.mjs --out <dir>      # write somewhere else
 *
 * Requires the Playwright Chromium browser (`npx playwright install chromium` once).
 */
import { chromium } from '@playwright/test';
import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GAME = path.join(ROOT, 'dist', 'index.html');
const DEFAULT_OUT = path.join(ROOT, 'docs', 'screenshots');

async function openScene(browser, seed, viewport, opts = {}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: opts.dpr || 1,
    hasTouch: !!opts.touch,
    isMobile: !!opts.touch,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const url = pathToFileURL(GAME).href + '?debug=1&seed=' + encodeURIComponent(seed);
  await page.goto(url);
  await page.waitForFunction(() => window.__reefborn && window.__reefborn.state);
  return { context, page, errors };
}

async function startRun(page) {
  await page.locator('[data-action="start"]:visible').first().click();
  await page.waitForFunction(() => window.__reefborn.state().screen === 'playing');
  await page.waitForTimeout(150);
}

/** Let unlock/clone/moon toasts fade so they do not cover the staged scene. */
async function waitToastGone(page) {
  await page
    .waitForFunction(() => !document.getElementById('toast').classList.contains('show'), null, { timeout: 8000 })
    .catch(() => {});
  await page.waitForTimeout(150);
}

async function snap(page, file, quality) {
  await page.screenshot({ path: file, type: 'jpeg', quality });
}

/**
 * Each scene uses the public debug hooks to stage a reproducible moment:
 *   start      – title screen with the 13-stage evolution path
 *   reef       – Beluga + 2 copies ambushing a clownfish pack between a kelp patch and an island
 *                (staged dynamically on the wide looping reef, with ambient sea life around)
 *   blood-moon – Flying Fish school gliding through the red Blood Moon sky
 *   trench     – Orca beside a glowing orb and deep predator in the dark Mariana Trench
 *   mobile     – Sea Turtles munching island fruit on a 390×844 touch phone
 */
const SCENES = {
  start: {
    seed: 'reefborn',
    viewport: { width: 1440, height: 810 },
    file: 'start.jpg',
    async run(page, file) {
      await page.waitForTimeout(500);
      await snap(page, file, 90);
      return 'start screen';
    },
  },
  reef: {
    seed: 'tide',
    viewport: { width: 1440, height: 810 },
    file: 'reef.jpg',
    async run(page, file) {
      await startRun(page);
      await page.evaluate(() => {
        const r = window.__reefborn;
        r.setInvincible(true);
        r.clearBots();
        r.addSpark(14);
        let guard = 0;
        while (r.state().stage < 10 && guard++ < 24) r.evolve(); // Beluga
        r.addSpark(6);
        r.collectOrb(0); r.collectOrb(1);
        guard = 0;
        while (r.state().allies < 2 && guard++ < 12) r.multiply();
        // pick a kelp patch near an island and stage the school in clear water between them
        const s = r.state();
        const clear = (x, y) => !s.hides.some((h) => Math.hypot(h.x - x, h.y - y) < h.r + 80) &&
          !s.islands.some((isl) => Math.hypot(isl.x - x, isl.y - y) < isl.r + 80);
        let pick = null;
        for (const h of s.hides.filter((x) => x.kind === 'seaweed')) {
          for (const isl of s.islands) {
            const d = Math.hypot(h.x - isl.x, h.y - isl.y);
            for (const f of [0.5, 0.58, 0.42]) {
              const px = isl.x + (h.x - isl.x) * f, py = isl.y + (h.y - isl.y) * f;
              if (d > 320 && clear(px, py) && (!pick || d < pick.d)) pick = { px, py, d };
            }
          }
        }
        if (pick) r.teleport(pick.px, pick.py);
      });
      await waitToastGone(page);
      await page.waitForTimeout(1000); // let the copies settle into formation
      await page.keyboard.down('KeyD');
      await page.waitForTimeout(140);
      await page.keyboard.up('KeyD');
      await page.waitForTimeout(700);
      await page.evaluate(() => {
        const r = window.__reefborn;
        r.spawnBot(150, -35);
        r.spawnBot(175, 30);
        r.spawnBot(130, 70);
        r.spawnBot(200, -80);
      });
      await page.waitForTimeout(330); // mid-scuffle: chomps, alert bubbles, XP pops
      await snap(page, file, 90);
      const s = await page.evaluate(() => window.__reefborn.state());
      return `${s.stageName} + ${s.allies} copies, ${s.bots} clownfish left`;
    },
  },
  'blood-moon': {
    seed: 'moonfly',
    viewport: { width: 1440, height: 810 },
    file: 'blood-moon.jpg',
    async run(page, file) {
      await startRun(page);
      await page.evaluate(() => {
        const r = window.__reefborn;
        r.setInvincible(true);
        r.clearBots();
        r.addSpark(14);
        let guard = 0;
        while (r.state().stage < 11 && guard++ < 20) r.evolve(); // Flying Fish
        r.addSpark(3);
        r.collectOrb(0); r.collectOrb(1); r.collectOrb(2);
        guard = 0;
        while (r.state().allies < 3 && guard++ < 8) r.multiply();
        r.startMoon();
        r.teleport(660, 190); // into the sky band near the Blood Moon
      });
      await waitToastGone(page);
      await page.waitForTimeout(1300);
      await page.evaluate(() => window.__reefborn.teleport(660, 175));
      await page.waitForTimeout(500);
      await snap(page, file, 90);
      const s = await page.evaluate(() => window.__reefborn.state());
      return `${s.stageName} + ${s.allies} copies, airborne=${s.airborne}, bloodMoon=${s.bloodMoon}`;
    },
  },
  trench: {
    seed: 'trench',
    viewport: { width: 1440, height: 810 },
    file: 'trench.jpg',
    async run(page, file) {
      await startRun(page);
      await page.evaluate(() => {
        const r = window.__reefborn;
        r.setInvincible(true);
        r.clearBots();
        r.addSpark(20);
        let guard = 0;
        while (r.state().stage < 8 && guard++ < 20) r.evolve(); // Orca (non-breather)
        r.teleport(1500, 1400);
        const orbs = r.state().orbs.slice().sort((a, b) => a.y - b.y);
        const orb = orbs[2];
        r.teleport(orb.x - 170, orb.y + 40);
      });
      await waitToastGone(page);
      await page.waitForTimeout(700);
      await page.evaluate(() => {
        const r = window.__reefborn;
        r.spawnHostile('anglerfish', 330, -20);
        r.spawnHostile('viperfish', 390, 110);
      });
      await page.waitForTimeout(450);
      await snap(page, file, 90);
      const s = await page.evaluate(() => window.__reefborn.state());
      return `${s.stageName} in trench depth ${Math.round(s.player.y)}, orbs ${s.orbsFound}/${s.orbs.length}`;
    },
  },
  mobile: {
    seed: 'tide',
    viewport: { width: 390, height: 844 },
    dpr: 2,
    touch: true,
    file: 'mobile.jpg',
    async run(page, file) {
      await startRun(page);
      await page.evaluate(() => {
        const r = window.__reefborn;
        r.setInvincible(true);
        r.clearBots();
        const isl = r.state().islands[0];
        r.addSpark(6);
        let guard = 0;
        while (r.state().stage < 2 && guard++ < 6) r.evolve(); // Sea Turtle (walks on land)
        r.addSpark(3);
        r.collectOrb(0); r.collectOrb(1);
        guard = 0;
        while (r.state().allies < 2 && guard++ < 5) r.multiply();
        r.teleport(isl.x - 46, isl.y + 14);
      });
      await waitToastGone(page);
      await page.waitForTimeout(900);
      // waddle right across the island so the school fans out behind the player
      await page.keyboard.down('KeyD');
      await page.waitForTimeout(330);
      await page.keyboard.up('KeyD');
      await page.waitForTimeout(1100);
      await snap(page, file, 88);
      const s = await page.evaluate(() => window.__reefborn.state());
      return `${s.stageName} + ${s.allies} copies on island, fruit eaten=${s.fruitEaten}`;
    },
  },
};

function parseArgs(argv) {
  const args = { out: DEFAULT_OUT, only: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') args.help = true;
    else if (a === '--out') {
      const v = argv[++i];
      if (!v) throw new Error('screenshots: --out needs a directory');
      args.out = path.resolve(v);
    } else if (a === '--only') {
      const v = argv[++i];
      if (!v || !(v in SCENES)) throw new Error(`screenshots: --only must be one of ${Object.keys(SCENES).join(', ')}`);
      args.only = v;
    } else throw new Error(`screenshots: unknown option ${a}`);
  }
  return args;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  if (args.help) {
    console.log(`Usage: node tools/screenshots.mjs [--out <dir>] [--only <scene>]

Regenerates the README screenshots from dist/index.html using Playwright Chromium + ?debug=1.
Scenes: ${Object.keys(SCENES).join(', ')} (default: all → docs/screenshots/)`);
    return;
  }
  try {
    await access(GAME);
  } catch (e) {
    console.error('screenshots: dist/index.html is missing — run `npm run build` first');
    process.exit(1);
  }
  await mkdir(args.out, { recursive: true });
  const browser = await chromium.launch();
  let failed = false;
  try {
    for (const [name, scene] of Object.entries(SCENES)) {
      if (args.only && args.only !== name) continue;
      const { context, page, errors } = await openScene(browser, scene.seed, scene.viewport, scene);
      const file = path.join(args.out, scene.file);
      const note = await scene.run(page, file);
      await context.close();
      if (errors.length) {
        failed = true;
        console.error(`screenshots: ${name} had page errors: ${errors.join('; ')}`);
      } else {
        console.log(`screenshots: ${path.relative(ROOT, file)} — ${note}`);
      }
    }
  } finally {
    await browser.close();
  }
  if (failed) process.exit(1);
}

main().catch((err) => {
  const msg = String(err && err.message ? err.message : err);
  if (/Executable doesn't exist|browserType\.launch/.test(msg)) {
    console.error('screenshots: Playwright Chromium is not installed — run `npx playwright install chromium` (and `npm install` for the package).');
  } else {
    console.error('screenshots:', msg);
  }
  process.exit(1);
});
