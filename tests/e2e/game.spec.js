import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SHOTS = path.join(ROOT, 'test-results', 'screenshots');
const GAME_URL = '/?debug=1&seed=e2e';

async function shot(page, testInfo, name) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${testInfo.project.name}-${name}.png`) });
}

/** Collect page errors for the lifetime of a test so every test asserts a clean console. */
function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  return errors;
}

const state = (page) => page.evaluate(() => window.__reefborn.state());

async function boot(page, url = GAME_URL) {
  await page.goto(url);
  await page.waitForFunction(() => window.__reefborn && window.__reefborn.state);
  await page.waitForFunction(() => window.__reefborn.state().screen === 'start');
}

const startButton = (page) => page.locator('[data-action="start"]:visible').first();

async function startRun(page) {
  const btn = startButton(page);
  await btn.scrollIntoViewIfNeeded();
  await btn.click();
  await page.waitForFunction(() => window.__reefborn.state().screen === 'playing');
  await page.waitForTimeout(180);
}

/** Click an animated HUD button: force skips Playwright's "stable" wait (the ready/ambush bounce never settles). */
async function press(page, selector) {
  await page.locator(selector).click({ force: true });
}
async function clickEvolve(page) {
  await press(page, '#btnEvolve');
  await page.waitForTimeout(60);
}

async function evolveTo(page, stage) {
  await page.evaluate((target) => {
    const r = window.__reefborn;
    r.setInvincible(true);
    r.clearBots();
    r.addSpark(20);
    let guard = 0;
    while (r.state().stage < target && guard++ < 30) {
      const before = r.state().stage;
      r.evolve();
      if (r.state().stage === before) break;
    }
  }, stage);
  await page.waitForTimeout(120);
}

const errorLog = new WeakMap();
test.beforeEach(async ({ page }) => {
  errorLog.set(page, watchErrors(page));
});
test.afterEach(async ({ page }) => {
  expect(errorLog.get(page), 'browser console must stay clean').toEqual([]);
});

test('start screen: cartoon title, 13 creatures shown, rules, and the Dive in button', async ({ page }, testInfo) => {
  await boot(page);
  const title = page.locator('#overlayTitle');
  await expect(title).toHaveAttribute('aria-label', 'Reefborn');
  await expect(page.locator('.title-fill')).toHaveText('REEFBORN');
  await expect(page.locator('.path-item')).toHaveCount(13);
  await expect(page.locator('.path-item .path-name')).toHaveText([
    'Clownfish', 'Pufferfish', 'Sea Turtle', 'Jellyfish', 'Barracuda', 'Stonefish', 'Shark',
    'Electric Eel', 'Orca', 'Narwhal', 'Beluga', 'Flying Fish', 'Sea Eagle',
  ]);
  await expect(page.locator('.rule')).toHaveCount(9);
  // portraits actually painted
  const painted = await page.evaluate(() => {
    const canvases = [...document.querySelectorAll('.path-item canvas')];
    return canvases.every((c) => {
      const ctx = c.getContext('2d');
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 3; i < data.length; i += 4) sum += data[i];
      return sum > 500;
    });
  });
  expect(painted).toBe(true);
  await shot(page, testInfo, 'start');
  // a Dive in! button is visible straight away on touch/small screens (the bottom one on desktop)
  const quickVisible = await page.locator('.quick-start').isVisible();
  if (quickVisible) {
    await expect(startButton(page)).toBeInViewport();
  } else {
    // desktop: the primary button under the rules is visible without scrolling
    await expect(startButton(page)).toBeInViewport();
  }
  await expect(startButton(page)).toHaveText(/Dive in/i);
  await expect(startButton(page)).toBeEnabled();
  // no horizontal overflow
  const overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth, win: window.innerWidth,
    overlayScrollable: document.getElementById('overlay').scrollHeight >= document.getElementById('overlay').clientHeight,
  }));
  expect(overflow.doc).toBeLessThanOrEqual(overflow.win + 1);
  expect(overflow.overlayScrollable).toBe(true);
  // arrow keys are free to scroll the overlay (they only steer while playing)
  if (testInfo.project.name !== 'desktop') {
    const before = await page.evaluate(() => document.getElementById('overlay').scrollTop);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => document.getElementById('overlay').scrollTop);
    expect(after).toBeGreaterThan(before);
  }
});

test('wide reef: 4800×5600 looping world with Mariana Trench, orbs and ambient sea life', async ({ page }, testInfo) => {
  await boot(page);
  const s = await state(page);
  expect(s.width).toBe(4800);
  expect(s.height).toBe(5600);
  expect(s.trenchTop).toBe(2400);
  expect(s.player.x).toBe(2400);
  expect(s.islands.length).toBe(4);
  expect(s.hides.length).toBe(21);
  expect(s.hides.filter((h) => h.kind === 'seaweed')).toHaveLength(5);
  expect(s.hides.filter((h) => h.limited)).toHaveLength(8);
  expect(s.hides.filter((h) => h.limited).every((h) => h.y > 2400)).toBe(true);
  expect(s.orbs.length).toBe(8);
  expect(s.orbs.every((o) => o.y > 2400)).toBe(true);
  expect(s.trenchBots).toBeGreaterThanOrEqual(14);
  // harmless reef wildlife of several species swims around the world
  const species = s.ambient.species;
  for (const name of ['sardine', 'bluetang', 'yellowtang', 'angelfish', 'butterflyfish', 'seahorse', 'manta', 'jelly']) {
    expect(species[name], `ambient species ${name}`).toBeGreaterThanOrEqual(2);
  }
  expect(Object.keys(species).length).toBeGreaterThanOrEqual(8);
  expect(s.ambient.total).toBeGreaterThanOrEqual(180);
  expect(s.ambient.groups).toBeGreaterThanOrEqual(50);
  await startRun(page);
  await page.evaluate(() => window.__reefborn.clearBots());
  await page.waitForTimeout(450);
  await shot(page, testInfo, 'wide-reef');
});

test('Dive in: HUD is on screen, readable and correctly sized on this viewport', async ({ page }, testInfo) => {
  await boot(page);
  await startRun(page);
  const s = await state(page);
  expect(s.screen).toBe('playing');
  expect(s.stageName).toBe('Clownfish');
  await expect(page.locator('#hud')).not.toHaveClass(/is-hidden/);
  await expect(page.locator('#overlay')).toHaveClass(/is-hidden/);
  await expect(page.locator('#stageName')).toHaveText('Clownfish');
  await expect(page.locator('#stageStep')).toHaveText(/^(Stage )?1\/13$/);
  await expect(page.locator('#hpText')).toHaveText('34 / 34');
  await expect(page.locator('#xpText')).toHaveText('0 / 26');
  await expect(page.locator('#schoolText')).toHaveText('School 1/1');
  await expect(page.locator('#orbText')).toHaveText('Orbs 0/8');
  await expect(page.locator('#orbChip')).toBeVisible();
  await expect(page.locator('#btnEvolve')).toBeDisabled();
  await expect(page.locator('#btnMultiply')).toBeDisabled();
  await expect(page.locator('#btnBoost')).toBeEnabled();
  await expect(page.locator('#o2Bar')).toHaveClass(/is-hidden/);
  await expect(page.locator('#stealthChip')).not.toBeVisible();
  await expect(page.locator('#moonChip')).not.toBeVisible();
  await expect(page.locator('#btnEvolve')).toHaveAttribute('aria-label', /Evolve into Pufferfish/);
  // every interactive control sits inside the viewport and is at least 40px tall (thumb friendly)
  const vp = page.viewportSize();
  for (const sel of ['#btnBoost', '#btnEvolve', '#btnMultiply', '#btnPause', '#btnMute', '.status-card', '#schoolChip', '#orbChip']) {
    const box = await page.locator(sel).boundingBox();
    expect(box, sel + ' should have a box').toBeTruthy();
    expect(box.x, sel + ' left').toBeGreaterThanOrEqual(-0.5);
    expect(box.y, sel + ' top').toBeGreaterThanOrEqual(-0.5);
    expect(box.x + box.width, sel + ' right').toBeLessThanOrEqual(vp.width + 0.5);
    expect(box.y + box.height, sel + ' bottom').toBeLessThanOrEqual(vp.height + 0.5);
    if (sel.startsWith('#btn')) expect(box.height, sel + ' height').toBeGreaterThanOrEqual(40);
  }
  await shot(page, testInfo, 'play');
});

test('movement: keyboard on desktop, drag joystick on touch', async ({ page, context }, testInfo) => {
  await boot(page);
  await startRun(page);
  await page.evaluate(() => window.__reefborn.clearBots());
  const before = (await state(page)).player;
  if (testInfo.project.name === 'desktop') {
    await page.keyboard.down('KeyD');
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(700);
    await page.keyboard.up('KeyD');
    await page.keyboard.up('KeyW');
  } else {
    const errs = errorLog.get(page);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 120, y: 560, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 182, y: 520, id: 1 }] });
    await page.waitForTimeout(200);
    await expect(page.locator('#joystick')).toHaveClass(/active/);
    await page.waitForTimeout(550);
    await shot(page, testInfo, 'joystick');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('#joystick')).not.toHaveClass(/active/);
    expect(errs).toEqual([]);
  }
  const after = (await state(page)).player;
  expect(after.x - before.x).toBeGreaterThan(40);
  expect(before.y - after.y).toBeGreaterThan(20);
  // released: the fish coasts to a stop
  await page.waitForTimeout(600);
  const settled = (await state(page)).player;
  expect(Math.hypot(settled.vx, settled.vy)).toBeLessThan(25);
});

test('sparks: full XP lights up Evolve and Multiply, which really change the run', async ({ page }, testInfo) => {
  await boot(page);
  await startRun(page);
  await page.evaluate(() => window.__reefborn.clearBots());
  const s0 = await state(page);
  await page.evaluate((n) => window.__reefborn.addXp(n), s0.xpMax);
  await expect(page.locator('#sparkCount')).toHaveText('1');
  await expect(page.locator('#sparkBadge')).toHaveClass(/has/);
  await expect(page.locator('#btnEvolve')).toBeEnabled();
  await expect(page.locator('#btnMultiply')).toBeDisabled();
  await expect(page.locator('#multiplySub')).toContainText(/Find a glowing orb/i);
  await expect(page.locator('#btnEvolve')).toHaveClass(/ready/);
  await expect(page.locator('#toast')).toContainText(/Spark earned/);
  await page.keyboard.press('KeyQ');
  await expect(page.locator('#toast')).toContainText(/Multiply is locked/i);
  await shot(page, testInfo, 'spark-ready');
  // evolve via the button
  await clickEvolve(page);
  let s = await state(page);
  expect(s.stageName).toBe('Pufferfish');
  expect(s.hp).toBe(s.maxHp);
  await expect(page.locator('#stageName')).toHaveText('Pufferfish');
  await expect(page.locator('#btnEvolve')).toBeDisabled();
  await expect(page.locator('#btnEvolve')).toHaveAttribute('aria-label', /Evolve into Sea Turtle/);
  // multiply stays locked without an orb even with a banked Spark
  await page.evaluate((n) => window.__reefborn.addXp(n), s.xpMax);
  await expect(page.locator('#btnMultiply')).toBeDisabled();
  await expect(page.locator('#multiplySub')).toContainText(/Find a glowing orb/i);
  // collecting a glowing orb unlocks one copy slot; then Multiply works via the button
  await page.evaluate(() => window.__reefborn.collectOrb(0));
  await expect(page.locator('#orbText')).toHaveText('Orbs 1/8');
  await expect(page.locator('#schoolText')).toHaveText('School 1/2');
  await expect(page.locator('#btnMultiply')).toBeEnabled();
  await press(page, '#btnMultiply');
  await page.waitForTimeout(120);
  s = await state(page);
  expect(s.allies).toBe(1);
  expect(s.clonesMade).toBe(1);
  await expect(page.locator('#schoolText')).toHaveText('School 2/2');
  await expect(page.locator('#btnMultiply')).toBeDisabled();
  await expect(page.locator('#multiplySub')).toContainText(/Find another glowing orb/i);
  await expect(page.locator('#btnBoost')).toBeEnabled();
  // boost: click (mobile) / Space key (desktop) → dash, spends a charge, starts recharging
  if (testInfo.project.name === 'desktop') await page.keyboard.press('Space');
  else await press(page, '#btnBoost');
  await page.waitForTimeout(100);
  s = await state(page);
  expect(s.boosts).toBe(1);
  expect(s.maxBoostCharges).toBe(3);
  expect(s.boostCharges).toBeLessThan(s.maxBoostCharges);
  expect(s.boostCd).toBeGreaterThan(0);
  if (s.boostCharges > 0) {
    await expect(page.locator('#btnBoost')).toBeEnabled();
  } else {
    await expect(page.locator('#btnBoost')).toBeDisabled();
    await expect(page.locator('#boostSub')).toContainText(/Recharging/);
  }
  const banked = s.boostCharges;
  await page.waitForFunction((n) => window.__reefborn.state().boostCharges > n, banked, { timeout: 6000 });
  await expect(page.locator('#btnBoost')).toBeEnabled();
});

test('boost button is a circle with a three-segment charge ring and banks up to three boosts', async ({ page }) => {
  await boot(page);
  await startRun(page);
  await page.evaluate(() => { const r = window.__reefborn; r.clearBots(); r.teleport(1200, 1400); });
  const box = await page.locator('#btnBoost').boundingBox();
  expect(Math.abs(box.width - box.height)).toBeLessThanOrEqual(1);
  expect(box.width).toBeGreaterThan(40);
  const radius = await page.locator('#btnBoost').evaluate((el) => getComputedStyle(el).borderRadius);
  expect(radius).toMatch(/50%|999/);
  await expect(page.locator('#btnBoost .boost-ring .boost-ring-fill')).toHaveCount(3);
  let s = await state(page);
  expect(s.boostCharges).toBe(1);
  expect(s.maxBoostCharges).toBe(3);
  // wait for the bank to fill to three, then spend all three boosts in quick succession
  await page.waitForFunction(() => window.__reefborn.state().boostCharges === 3, null, { timeout: 9000 });
  await press(page, '#btnBoost');
  await page.waitForTimeout(60);
  expect((await state(page)).boostCharges).toBe(2);
  await page.waitForFunction(() => !document.getElementById('btnBoost').disabled, null, { timeout: 2000 });
  await press(page, '#btnBoost');
  await page.waitForTimeout(60);
  expect((await state(page)).boostCharges).toBe(1);
  await press(page, '#btnBoost');
  await page.waitForTimeout(60);
  s = await state(page);
  expect(s.boostCharges).toBe(0);
  expect(s.boosts).toBe(3);
  await expect(page.locator('#btnBoost')).toBeDisabled();
});

test('Mariana Trench: orbs unlock Multiply, safe zones retract, deep fish scale up and the map loops', async ({ page, context }, testInfo) => {
  await boot(page);
  await startRun(page);
  await page.evaluate(() => { const r = window.__reefborn; r.clearBots(); r.setInvincible(true); });
  // Multiply starts locked even with a spark banked
  await page.evaluate(() => window.__reefborn.addSpark(1));
  await expect(page.locator('#btnMultiply')).toBeDisabled();
  await expect(page.locator('#multiplySub')).toContainText(/Find a glowing orb/i);
  // touch the first glowing orb in the trench
  const orb = (await state(page)).orbs[0];
  await page.evaluate(([x, y]) => window.__reefborn.teleport(x, y), [orb.x, orb.y]);
  await page.waitForFunction(() => window.__reefborn.state().orbsFound === 1);
  await expect(page.locator('#orbText')).toHaveText('Orbs 1/8');
  await expect(page.locator('#schoolText')).toHaveText('School 1/2');
  await expect(page.locator('#btnMultiply')).toBeEnabled();
  await expect(page.locator('#toast')).toContainText(/Glowing Orb/i);
  await press(page, '#btnMultiply');
  await page.waitForTimeout(100);
  expect((await state(page)).allies).toBe(1);
  await expect(page.locator('#schoolText')).toHaveText('School 2/2');
  await shot(page, testInfo, 'orb-trench');
  // a deep safe zone hides briefly, then retracts and forces you to keep swimming
  const zone = (await state(page)).hides.find((h) => h.limited && h.kind === 'sponge');
  await page.evaluate(([x, y]) => window.__reefborn.teleport(x, y), [zone.x, zone.y]);
  await page.waitForFunction(() => window.__reefborn.state().hidden === true);
  await page.waitForFunction(() => window.__reefborn.state().hidden === false, null, { timeout: 7000 });
  const zs = await state(page);
  const zNow = zs.hides.find((h) => h.id === zone.id);
  expect(zNow.energy).toBe(0);
  expect(zNow.retractT).toBeGreaterThan(0);
  await expect(page.locator('#toast')).toContainText(/retracts/i);
  // deep predators get bigger and tougher the deeper they spawn
  const trenchTop = (await state(page)).trenchTop;
  const height = (await state(page)).height;
  await page.evaluate(([y]) => window.__reefborn.teleport(1200, y), [trenchTop + 220]);
  const shallowId = await page.evaluate(() => window.__reefborn.spawnHostile('viperfish', 240, 0));
  let s = await state(page);
  const shallow = s.botsDetail.find((b) => b.id === shallowId);
  expect(shallow.zone).toBe('trench');
  await page.evaluate(([y]) => window.__reefborn.teleport(1200, y), [height - 240]);
  const deepId = await page.evaluate(() => window.__reefborn.spawnHostile('viperfish', 240, 0));
  s = await state(page);
  const deep = s.botsDetail.find((b) => b.id === deepId);
  expect(deep.zone).toBe('trench');
  expect(deep.scale).toBeGreaterThan(shallow.scale * 1.25);
  expect(deep.r).toBeGreaterThan(shallow.r);
  expect(deep.maxHp).toBeGreaterThan(shallow.maxHp);
  await page.waitForTimeout(250);
  await shot(page, testInfo, 'trench');
  // the map loops left-to-right: swim past the right edge and reappear on the left
  await page.evaluate(() => window.__reefborn.teleport(4770, 1400));
  if (testInfo.project.name === 'desktop') {
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(450);
    await page.keyboard.up('KeyD');
  } else {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 120, y: 560, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 195, y: 560, id: 1 }] });
    await page.waitForTimeout(450);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await page.waitForTimeout(120);
  const wrapped = (await state(page)).player.x;
  expect(wrapped).toBeGreaterThanOrEqual(0);
  expect(wrapped).toBeLessThan(300);
});

test('looping seam rendering keeps the player and glowing orbs visible on both sides', async ({ page, context }, testInfo) => {
  await boot(page);
  await startRun(page);
  await page.evaluate(() => { const r = window.__reefborn; r.clearBots(); r.setInvincible(true); });
  const countOrange = () => page.evaluate(() => {
    const cv = document.getElementById('stage');
    const ctx = cv.getContext('2d');
    const w = cv.width, h = cv.height;
    const x0 = Math.floor(w * 0.35), x1 = Math.floor(w * 0.65);
    const y0 = Math.floor(h * 0.35), y1 = Math.floor(h * 0.65);
    const data = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    let n = 0;
    for (let i = 0; i < data.length; i += 16) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (r > 150 && r > g * 1.35 && g > b * 1.1) n++;
    }
    return n;
  });
  const waitOrange = async () => {
    let n = 0;
    for (let i = 0; i < 12; i++) {
      n = await countOrange();
      if (n > 8) return n;
      await page.waitForTimeout(120);
    }
    return n;
  };
  // near the right seam
  await page.evaluate(() => window.__reefborn.teleport(4770, 1400));
  expect(await waitOrange(), 'player visible near right seam').toBeGreaterThan(8);
  await shot(page, testInfo, 'wrap-right-seam');
  // near the left seam
  await page.evaluate(() => window.__reefborn.teleport(30, 1400));
  expect(await waitOrange(), 'player visible near left seam').toBeGreaterThan(8);
  await shot(page, testInfo, 'wrap-left-seam');
  // drive across the right seam with live interpolation (not just a teleport)
  await page.evaluate(() => window.__reefborn.teleport(4780, 1400));
  if (testInfo.project.name === 'desktop') {
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(500);
    await page.keyboard.up('KeyD');
  } else {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 120, y: 560, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 195, y: 560, id: 1 }] });
    await page.waitForTimeout(500);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  const crossed = (await state(page)).player.x;
  expect(crossed).toBeGreaterThanOrEqual(0);
  expect(crossed).toBeLessThan(400);
  expect(await waitOrange(), 'player remains visible while crossing the seam').toBeGreaterThan(8);
  await shot(page, testInfo, 'wrap-crossing');
  // near the seam AND in the dark trench, a glowing orb stays bright on top of the darkness
  const orb = await page.evaluate(() => {
    const r = window.__reefborn;
    const W = r.state().width;
    const candidates = r.state().orbs.filter((o) => !o.collected);
    candidates.sort((a, b) => Math.min(a.x, W - a.x) - Math.min(b.x, W - b.x));
    const o = candidates[0];
    r.teleport(o.x - 90, o.y);
    return o;
  });
  const countBright = () => page.evaluate(() => {
    const cv = document.getElementById('stage');
    const ctx = cv.getContext('2d');
    const w = cv.width, h = cv.height;
    const x0 = Math.floor(w * 0.25), x1 = Math.floor(w * 0.75);
    const y0 = Math.floor(h * 0.25), y1 = Math.floor(h * 0.75);
    const data = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    let n = 0;
    for (let i = 0; i < data.length; i += 16) {
      if (data[i] > 190 && data[i + 1] > 215 && data[i + 2] > 225) n++;
    }
    return n;
  });
  let bright = 0;
  for (let i = 0; i < 12; i++) {
    bright = await countBright();
    if (bright > 20) break;
    await page.waitForTimeout(120);
  }
  expect(bright, `orb ${orb.id} bright in the dark trench`).toBeGreaterThan(20);
  await shot(page, testInfo, 'seam-orb');
});

test('hostile fish eat food pellets in the water', async ({ page }) => {
  await boot(page);
  await startRun(page);
  await page.evaluate(() => {
    const r = window.__reefborn;
    r.clearBots();
    r.setInvincible(true);
    r.teleport(1200, 1400);
  });
  await page.waitForTimeout(80);
  const beforeStolen = (await state(page)).foodStolen;
  await page.evaluate(() => {
    const r = window.__reefborn;
    r.spawnHostile('pufferfish', 700, 0);
    r.spawnFoodAt('roe', 725, 0);
  });
  await page.waitForFunction((n) => window.__reefborn.state().foodStolen > n, beforeStolen, { timeout: 5000 });
  expect((await state(page)).foodStolen).toBeGreaterThan(beforeStolen);
});

test('hostiles: varied species spawn, and evolving scatters the whole school of helpers', async ({ page }, testInfo) => {
  await boot(page);
  await startRun(page);
  await page.evaluate(() => {
    const r = window.__reefborn;
    r.clearBots();
    r.setInvincible(true);
    r.teleport(1200, 1400);
    r.addSpark(4);
    r.collectOrb(0); r.collectOrb(1); r.collectOrb(2);
    r.multiply(); r.multiply(); r.multiply();
  });
  let s = await state(page);
  expect(s.allies).toBe(3);
  await expect(page.locator('#schoolText')).toHaveText('School 4/4');
  // every hostile species can be present at once and reports its own name/size
  await page.evaluate(() => {
    const r = window.__reefborn;
    for (const key of ['clownfish', 'pufferfish', 'jellyfish', 'barracuda', 'stonefish', 'shark']) r.spawnHostile(key, 260, 0);
  });
  s = await state(page);
  const species = new Set(s.botsDetail.map((b) => b.species));
  for (const key of ['clownfish', 'pufferfish', 'jellyfish', 'barracuda', 'stonefish', 'shark']) expect(species.has(key), `hostile species ${key}`).toBe(true);
  expect(s.botsDetail.find((b) => b.species === 'shark').name).toBe('Shark');
  await page.waitForTimeout(120);
  await shot(page, testInfo, 'hostiles');
  // evolving into the next animal dismisses every helper
  await page.evaluate(() => { const r = window.__reefborn; r.clearBots(); r.addSpark(1); r.evolve(); });
  s = await state(page);
  expect(s.stageName).toBe('Pufferfish');
  expect(s.allies).toBe(0);
  expect(s.alliesLost).toBeGreaterThanOrEqual(3);
  await expect(page.locator('#schoolText')).toHaveText('School 1/4');
  await expect(page.locator('#orbText')).toHaveText('Orbs 3/8');
  await expect(page.locator('#toast')).toContainText(/helpers scatter/i);
});

test('evolve: Orca appears in sequence and a double-tap cannot skip a stage', async ({ page }, testInfo) => {
  await boot(page);
  await startRun(page);
  await evolveTo(page, 7); // Electric Eel, via the debug ladder helper
  await expect(page.locator('#stageName')).toHaveText('Electric Eel');
  await expect(page.locator('#stageStep')).toHaveText(/^(Stage )?8\/13$/);
  await expect(page.locator('#btnEvolve')).toHaveAttribute('aria-label', /Evolve into Orca/);
  await expect(page.locator('#evolveSub')).toHaveText('Cleave · Orca');
  // bank enough Sparks that an undebounced double activation would skip straight past Orca
  await page.evaluate(() => window.__reefborn.addSpark(2));
  const before = await state(page);

  // two button activations in the same tick: exactly one stage, and it is Orca
  await page.evaluate(() => {
    const btn = document.getElementById('btnEvolve');
    btn.click();
    btn.click();
  });
  let s = await state(page);
  expect(s.stage).toBe(8);
  expect(s.stageName).toBe('Orca');
  expect(s.evolves).toBe(before.evolves + 1);
  expect(s.sparks).toBe(before.sparks - 1);
  await expect(page.locator('#stageName')).toHaveText('Orca');
  await expect(page.locator('#stageStep')).toHaveText(/^(Stage )?9\/13$/);
  await expect(page.locator('#evolveSub')).toHaveText('Pierce · Narwhal');
  await expect(page.locator('#btnEvolve')).toHaveAttribute('aria-label', /Evolve into Narwhal/);
  await expect(page.locator('#toast')).toContainText('Orca unlocked — Cleave!');

  // the same guard covers the E key, even when two keydowns arrive together
  await page.waitForTimeout(320);
  const beforeKey = await state(page);
  await page.evaluate(() => {
    const fire = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', key: 'e', bubbles: true }));
    fire();
    fire();
  });
  s = await state(page);
  expect(s.stage).toBe(9);
  expect(s.stageName).toBe('Narwhal');
  expect(s.evolves).toBe(beforeKey.evolves + 1);
  expect(s.sparks).toBe(beforeKey.sparks - 1);
  await expect(page.locator('#stageStep')).toHaveText(/^(Stage )?10\/13$/);

  // after the short gap a deliberate press evolves again normally
  await page.waitForTimeout(320);
  await clickEvolve(page);
  s = await state(page);
  expect(s.stage).toBe(10);
  expect(s.stageName).toBe('Beluga');
  await expect(page.locator('#stageName')).toHaveText('Beluga');
});

test('clownfish, drumsticks and the Blood Moon', async ({ page }, testInfo) => {
  await boot(page);
  await startRun(page);
  await page.evaluate(() => { const r = window.__reefborn; r.clearBots(); r.setInvincible(true); r.teleport(1200, 1400); });
  await page.waitForTimeout(120);
  // spawn a pack right next to us: the clownfish chase, get bitten, and drop drumsticks
  await page.evaluate(() => { const r = window.__reefborn; r.spawnBot(46, 6); r.spawnBot(60, -28); r.spawnBot(58, 30); });
  await page.waitForFunction(() => window.__reefborn.state().botKills >= 1, null, { timeout: 6000 });
  const s1 = await state(page);
  expect(s1.botKills).toBeGreaterThanOrEqual(1);
  expect(s1.botsDetail.some((b) => b.state === 'chase')).toBe(true);
  await page.waitForFunction(() => window.__reefborn.state().xp > 0 || window.__reefborn.state().sparks > 0, null, { timeout: 4000 });
  // drumstick XP chunk
  const before = await page.evaluate(() => window.__reefborn.state().totalXp);
  await page.evaluate(() => window.__reefborn.dropMeat(24, 0));
  await page.waitForFunction((b) => window.__reefborn.state().totalXp > b, before, { timeout: 4000 });
  const afterMeat = await page.evaluate(() => window.__reefborn.state().totalXp);
  expect(afterMeat - before).toBeGreaterThanOrEqual(12);
  // Blood Moon: chip appears, sky turns red (canvas screenshot), doubles drumstick XP
  await page.evaluate(() => window.__reefborn.startMoon());
  const s2 = await state(page);
  expect(s2.bloodMoon).toBe(true);
  await expect(page.locator('#moonChip')).toHaveClass(/is-on/);
  await expect(page.locator('#moonChip')).toBeVisible();
  await expect(page.locator('#moonTime')).toHaveText(/3:5\d/);
  await expect(page.locator('#moonChip')).toContainText('×2 meat XP');
  const xpBeforeMoonMeat = await page.evaluate(() => window.__reefborn.state().totalXp);
  await page.evaluate(() => window.__reefborn.dropMeat(24, 0));
  await page.waitForFunction((b) => window.__reefborn.state().totalXp > b, xpBeforeMoonMeat, { timeout: 4000 });
  const moonGain = (await page.evaluate(() => window.__reefborn.state().totalXp)) - xpBeforeMoonMeat;
  expect(afterMeat - before).toBeGreaterThanOrEqual(12);
  expect(moonGain).toBeGreaterThanOrEqual(24, 'a Blood Moon drumstick is worth double XP (base 12 → 24)');
  // fly up to the sky to inspect the red Blood Moon sky
  await page.evaluate(() => { const r = window.__reefborn; r.addSpark(11); let g = 0; while (r.state().stage < 11 && g++ < 20) r.evolve(); r.teleport(1200, 900); });
  await page.waitForTimeout(150);
  if (testInfo.project.name === 'desktop') {
    await page.keyboard.down('KeyW'); await page.waitForTimeout(3300); await page.keyboard.up('KeyW');
  } else {
    await page.evaluate(() => window.__reefborn.teleport(1200, 170));
  }
  await page.waitForTimeout(500);
  const sky = await state(page);
  expect(sky.bloodMoon).toBe(true);
  if (testInfo.project.name === 'desktop') expect(sky.airborne).toBe(true);
  await shot(page, testInfo, 'blood-moon');
  // end the event: chip disappears
  await page.evaluate(() => window.__reefborn.endMoon());
  await page.waitForFunction(() => !window.__reefborn.state().bloodMoon, null, { timeout: 3000 });
  await expect(page.locator('#moonChip')).not.toHaveClass(/is-on/);
});

test('hiding spots, size limits and the ambush Boost', async ({ page }, testInfo) => {
  await boot(page);
  await startRun(page);
  await page.evaluate(() => { const r = window.__reefborn; r.clearBots(); r.teleport(1200, 1400); });
  const hides = (await state(page)).hides;
  const seaweed = hides.find((h) => h.kind === 'seaweed');
  const small = hides.find((h) => h.kind === 'anemone' && h.maxR === 26);
  const large = hides.find((h) => h.kind === 'anemone' && h.maxR === 36);
  expect(hides.filter((h) => h.kind === 'seaweed').length).toBeGreaterThanOrEqual(3);
  // Clownfish hides in the seaweed
  await page.evaluate(([x, y]) => window.__reefborn.teleport(x, y), [seaweed.x, seaweed.y]);
  await page.waitForFunction(() => window.__reefborn.state().hidden === true);
  await expect(page.locator('#stealthChip')).toBeVisible();
  await expect(page.locator('#stealthChip')).toContainText(/Hidden/);
  await shot(page, testInfo, 'hidden-seaweed');
  // a clownfish right on top of us cannot hurt us while hidden
  await page.evaluate(() => { const r = window.__reefborn; const s = r.state(); r.spawnBot(30, 0); });
  const hpBefore = (await state(page)).hp;
  await page.waitForTimeout(1200);
  expect((await state(page)).hp).toBe(hpBefore);
  // Boost out: surprise chomp breaks cover and starts the cooldown
  await press(page, '#btnBoost');
  await page.waitForFunction(() => window.__reefborn.state().boostCd > 0);
  const amb = await state(page);
  expect(amb.hidden).toBe(false);
  expect(amb.ambushes).toBeGreaterThanOrEqual(1);
  await expect(page.locator('#stealthChip')).not.toBeVisible();
  // swim out into open water so the ambushed spot forgets us
  await page.evaluate(() => window.__reefborn.teleport(1200, 1400));
  await page.waitForTimeout(200);
  // grow to Barracuda (r27): the small anemone is now too small, the large one still fits
  await page.evaluate(() => { const r = window.__reefborn; r.clearBots(); r.addSpark(6); let g = 0; while (r.state().stage < 4 && g++ < 10) r.evolve(); });
  await page.waitForTimeout(120);
  expect((await state(page)).stageName).toBe('Barracuda');
  await page.evaluate(([x, y]) => window.__reefborn.teleport(x, y), [small.x, small.y]);
  await page.waitForFunction(() => window.__reefborn.state().insideHideId !== 0);
  await page.waitForTimeout(150);
  expect((await state(page)).hidden).toBe(false);
  await expect(page.locator('#toast')).toContainText(/Too big for this anemone/i);
  await page.evaluate(([x, y]) => window.__reefborn.teleport(x, y), [large.x, large.y]);
  await page.waitForFunction(() => window.__reefborn.state().hidden === true);
  // Sea Eagle (r52) cannot hide anywhere
  await page.evaluate(() => { const r = window.__reefborn; r.clearBots(); r.addSpark(12); let g = 0; while (r.state().stage < 12 && g++ < 20) r.evolve(); });
  await page.waitForFunction(() => window.__reefborn.state().stage === 12);
  if ((await state(page)).screen === 'victory') await page.locator('[data-action="keep-swimming"]').click();
  await page.waitForTimeout(3000); // let the "too big" toast throttle expire
  await page.evaluate(([x, y]) => window.__reefborn.teleport(x, y), [seaweed.x, seaweed.y]);
  await page.waitForFunction(() => window.__reefborn.state().insideHideId !== 0);
  await page.waitForTimeout(200);
  expect((await state(page)).hidden).toBe(false);
  await expect(page.locator('#toast')).toContainText(/Too big even for this seaweed/i);
});

test('islands: Sea Turtle walks on and eats fruit; Barracuda cannot climb ashore', async ({ page }, testInfo) => {
  await boot(page);
  await startRun(page);
  await evolveTo(page, 2); // Sea Turtle (walks)
  const islands = (await state(page)).islands;
  expect(islands.length).toBe(4);
  await page.evaluate(([x, y]) => window.__reefborn.teleport(x, y), [islands[0].x, islands[0].y]);
  await page.waitForFunction(() => window.__reefborn.state().onLand === true);
  await expect(page.locator('#toast')).toContainText(/Island time/);
  await page.waitForFunction(() => window.__reefborn.state().fruitEaten >= 1, null, { timeout: 9000 });
  const s = await state(page);
  expect(s.fruitEaten).toBeGreaterThanOrEqual(1);
  expect(s.xp + s.sparks * s.xpMax).toBeGreaterThan(0);
  await shot(page, testInfo, 'island');
  // Barracuda (no walks) gets pushed back into the water and cannot eat fruit
  await page.evaluate(() => { const r = window.__reefborn; r.clearBots(); r.addSpark(4); let g = 0; while (r.state().stage < 4 && g++ < 8) r.evolve(); });
  await page.waitForFunction(() => window.__reefborn.state().stage === 4);
  const eatenBefore = (await state(page)).fruitEaten;
  await page.evaluate(([x, y]) => window.__reefborn.teleport(x, y), [islands[0].x, islands[0].y]);
  await page.waitForTimeout(400);
  const s2 = await state(page);
  expect(s2.onLand).toBe(false);
  expect(Math.hypot(s2.player.x - islands[0].x, s2.player.y - islands[0].y)).toBeGreaterThan(islands[0].r);
  await page.waitForTimeout(1200);
  expect((await state(page)).fruitEaten).toBe(eatenBefore);
});

test('air: oxygen bar, surfacing, sky flight, victory, keep swimming, defeat and retry', async ({ page }, testInfo) => {
  await boot(page);
  await startRun(page);
  await evolveTo(page, 10); // Beluga: breathes air
  let s = await state(page);
  expect(s.stageName).toBe('Beluga');
  expect(s.breathes).toBe(true);
  await expect(page.locator('#o2Bar')).toBeVisible();
  await expect(page.locator('#o2Bar')).not.toHaveClass(/is-hidden/);
  await page.evaluate(() => window.__reefborn.teleport(1200, 1400));
  await page.waitForTimeout(1100);
  s = await state(page);
  expect(s.oxygen).toBeLessThan(23.5);
  expect(s.atSurface).toBe(false);
  // surface for air: oxygen refills
  await page.evaluate(() => { const r = window.__reefborn; r.setInvincible(false); r.teleport(1200, 400); });
  await page.waitForFunction(() => window.__reefborn.state().atSurface === true);
  await page.waitForFunction(() => window.__reefborn.state().oxygen >= 23.9, null, { timeout: 3000 });
  await shot(page, testInfo, 'beluga-air');
  // eagle sequence: use debug evolve to Flying Fish, fly to the sky
  await page.evaluate(() => { const r = window.__reefborn; r.setInvincible(true); r.addSpark(3); r.clearBots(); r.evolve(); r.teleport(1200, 160); });
  await page.waitForFunction(() => window.__reefborn.state().stage === 11);
  await page.waitForFunction(() => window.__reefborn.state().airborne === true);
  await page.waitForTimeout(300);
  s = await state(page);
  expect(s.stageName).toBe('Flying Fish');
  expect(s.airborne).toBe(true);
  await expect(page.locator('#o2Bar')).toHaveClass(/sky/);
  // a clownfish spawned below cannot reach the flyer
  await page.evaluate(() => { const r = window.__reefborn; r.spawnBot(0, 320); });
  const hpSky = (await state(page)).hp;
  await page.waitForTimeout(900);
  expect((await state(page)).hp).toBe(hpSky);
  await shot(page, testInfo, 'sky');
  // dive underwater: oxygen drains
  await page.evaluate(() => window.__reefborn.teleport(1200, 1500));
  await page.waitForTimeout(1300);
  s = await state(page);
  expect(s.airborne).toBe(false);
  expect(s.oxygen).toBeLessThan(20);
  // final evolution → victory overlay
  await page.evaluate(() => { const r = window.__reefborn; r.addSpark(1); r.evolve(); });
  await page.waitForFunction(() => window.__reefborn.state().screen === 'victory');
  await expect(page.locator('#overlayTitle')).toHaveText('Apex of the Reef!');
  await expect(page.locator('.stat')).toHaveCount(7);
  await expect(page.locator('#overlayPanel')).toContainText('Sea Eagle');
  await expect(page.locator('#btnEvolve')).toBeDisabled();
  await shot(page, testInfo, 'victory');
  // keep swimming: back to play with the final form
  await page.locator('[data-action="keep-swimming"]').click();
  await page.waitForFunction(() => window.__reefborn.state().screen === 'playing');
  expect((await state(page)).stageName).toBe('Sea Eagle');
  // get tuckered out → game over overlay → try again resets the run
  await page.evaluate(() => { const r = window.__reefborn; r.setInvincible(false); r.hurt(9999); });
  await page.waitForFunction(() => window.__reefborn.state().screen === 'gameover');
  await expect(page.locator('#overlayTitle')).toHaveText('Tuckered Out!');
  await expect(page.locator('#overlayPanel')).toContainText(/reef hostiles/i);
  await shot(page, testInfo, 'gameover');
  await page.locator('[data-action="play-again"]').click();
  await page.waitForFunction(() => window.__reefborn.state().screen === 'playing');
  await page.waitForTimeout(150);
  s = await state(page);
  expect(s.stage).toBe(0);
  expect(s.stageName).toBe('Clownfish');
  expect(s.time).toBeLessThan(2);
  expect(s.hp).toBe(s.maxHp);
  await expect(page.locator('#o2Bar')).toHaveClass(/is-hidden/);
});

test('pause, resume, restart run and mute toggle', async ({ page }, testInfo) => {
  await boot(page);
  await startRun(page);
  // pause with the button
  await page.locator('#btnPause').click();
  await page.waitForFunction(() => window.__reefborn.state().screen === 'paused');
  await expect(page.locator('#overlayTitle')).toHaveText('Paused');
  const tPaused = (await state(page)).time;
  await page.waitForTimeout(400);
  expect((await state(page)).time).toBe(tPaused);
  await shot(page, testInfo, 'pause');
  await page.locator('[data-action="resume"]').click();
  await page.waitForFunction(() => window.__reefborn.state().screen === 'playing');
  await page.waitForTimeout(200);
  expect((await state(page)).time).toBeGreaterThan(tPaused);
  // pause with P / Escape
  if (testInfo.project.name === 'desktop') {
    await page.keyboard.press('KeyP');
    await page.waitForFunction(() => window.__reefborn.state().screen === 'paused');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__reefborn.state().screen === 'playing');
  }
  // restart from the pause menu
  await page.locator('#btnPause').click();
  await page.waitForFunction(() => window.__reefborn.state().screen === 'paused');
  await page.locator('[data-action="restart"]').click();
  await page.waitForFunction(() => window.__reefborn.state().screen === 'playing');
  await page.waitForTimeout(120);
  expect((await state(page)).time).toBeLessThan(1);
  // mute toggle persists in the button state
  await expect(page.locator('#btnMute')).toHaveAttribute('data-muted', 'false');
  await page.locator('#btnMute').click();
  await expect(page.locator('#btnMute')).toHaveAttribute('data-muted', 'true');
  await expect(page.locator('#btnMute')).toHaveAttribute('aria-label', 'Turn sound on');
  await page.locator('#btnMute').click();
  await expect(page.locator('#btnMute')).toHaveAttribute('data-muted', 'false');
});

test('keyboard: repeats are ignored, Space activates a focused HUD button, Enter resumes a paused run', async ({ page }) => {
  await boot(page);
  await startRun(page);
  await page.evaluate(() => { const r = window.__reefborn; r.clearBots(); r.setInvincible(true); r.addSpark(1); });
  // synthetic key-repeat events must not toggle pause or mute
  const sendKey = (code, extra = {}) => page.evaluate(([c, ex]) => window.dispatchEvent(new KeyboardEvent('keydown', { code: c, key: c, bubbles: true, ...ex })), [code, extra]);
  await sendKey('KeyP', { repeat: true });
  await sendKey('KeyP', { repeat: true });
  expect((await state(page)).screen).toBe('playing');
  const muted0 = (await state(page)).muted;
  await sendKey('KeyM', { repeat: true });
  await sendKey('KeyM', { repeat: true });
  expect((await state(page)).muted).toBe(muted0);
  expect((await state(page)).screen).toBe('playing');
  // Space on a keyboard-focused HUD button activates that button instead of Boosting
  await page.evaluate(() => document.getElementById('btnEvolve').focus());
  await page.keyboard.press('Space');
  await page.waitForTimeout(150);
  let s = await state(page);
  expect(s.stageName).toBe('Pufferfish');
  expect(s.boosts).toBe(0);
  // pause, drop focus, then Enter resumes via the overlay's primary action
  await page.evaluate(() => { window.__reefborn.pause(); if (document.activeElement) document.activeElement.blur(); });
  await page.waitForFunction(() => window.__reefborn.state().screen === 'paused');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__reefborn.state().screen === 'playing');
});

test('single-file build also runs straight from file://', async ({ page }) => {
  const errors = watchErrors(page);
  const url = pathToFileURL(path.join(ROOT, 'dist', 'index.html')).href + '?debug=1&seed=file';
  await boot(page, url);
  await expect(page.locator('.title-fill')).toHaveText('REEFBORN');
  await startRun(page);
  expect((await state(page)).screen).toBe('playing');
  await page.evaluate(() => { const r = window.__reefborn; r.addXp(999); r.clearBots(); });
  await page.waitForTimeout(250);
  expect((await state(page)).sparks).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
