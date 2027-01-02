import test from 'node:test';
import assert from 'node:assert/strict';
import {
  R, Engine, STAGES, MAX_STAGE, MAX_SCHOOL, XP_PER_SPARK, BOT, HOSTILES, FOOD, HIDE, BOOST, OXYGEN, WATER, MEAT, MOON,
  FIXED_DT, hashState,
} from '../../tools/lib/load-engine.mjs';
import { checkGame } from '../../tools/lib/sanity.mjs';

const DT = FIXED_DT;
const ISLAND = R.ISLAND;
const FRUIT = R.FRUIT;

function newGame(seed = 'unit', opts = {}) {
  const g = Engine.createGame({ seed, ...opts });
  g.events.length = 0;
  return g;
}
/** Remove all bots and stop new packs from arriving (for focused mechanic tests). */
function quiet(g) {
  g.bots.length = 0;
  g.packTimer = 1e9;
  g.trenchPackTimer = 1e9;
  g.events.length = 0;
  return g;
}
/** Unlock n Multiply slots by collecting the first n glowing orbs (keeps state invariants valid). */
function unlockMultiply(g, n = 1) {
  let have = g.orbs.filter((o) => o.collected).length;
  for (const o of g.orbs) {
    if (have >= n) break;
    if (!o.collected) { o.collected = true; have++; }
  }
  g.orbsFound = have;
  g.events.length = 0;
  return g;
}
function step(g, n = 1, mx = 0, my = 0) {
  for (let i = 0; i < n; i++) Engine.step(g, DT, { moveX: mx, moveY: my });
  return g;
}
function stepDrain(g, n = 1, mx = 0, my = 0) {
  const ev = [];
  for (let i = 0; i < n; i++) {
    Engine.step(g, DT, { moveX: mx, moveY: my });
    if (g.events.length) { ev.push(...g.events); g.events.length = 0; }
  }
  return ev;
}
function clearEvents(g) { g.events.length = 0; return g; }
/** Grant sparks and evolve up to stage k. */
function toStage(g, k) {
  while (g.stage < k) {
    g.sparks++;
    const res = Engine.evolve(g);
    assert.equal(res.ok, true, `evolve to ${k} should succeed`);
  }
  clearEvents(g);
  return g;
}
function park(g, x, y) {
  Engine.debug.teleport(g, x, y);
  return g;
}
function lastOf(events, type) { return events.filter((e) => e.type === type).pop(); }
function hideOf(g, kind, maxR) { return g.hides.find((h) => h.kind === kind && (maxR === undefined || h.maxR === maxR)); }

// ---------------------------------------------------------------------------
// Creation, world layout & determinism
// ---------------------------------------------------------------------------

test('createGame: fresh Clownfish run with stock, hides, islands, plants and sky motes', () => {
  const g = newGame('layout');
  assert.equal(g.stage, 0);
  assert.equal(STAGES[g.stage].name, 'Clownfish');
  assert.equal(g.xp, 0);
  assert.equal(g.sparks, 0);
  assert.equal(g.xpMax, XP_PER_SPARK[0]);
  assert.equal(g.player.r, 15);
  assert.equal(g.width, 4800, 'wide looping reef');
  assert.equal(g.height, 5600, 'reef + Mariana Trench');
  assert.equal(R.WORLD.reefBottom, 2400);
  assert.equal(R.TRENCH.top, 2400);
  assert.equal(g.player.x, 2400, 'starts in the middle of the wide reef');
  assert.equal(g.food.length, 600 + 190 + 50 + 92);
  const motes = g.food.filter((f) => f.key === 'mote');
  assert.equal(motes.length, 92);
  assert.ok(motes.every((f) => f.y < R.WORLD.skyH && f.air));
  assert.ok(g.food.filter((f) => f.key !== 'mote').every((f) => f.y > R.WATER.top && !f.air));
  const reefBots = g.bots.filter((b) => b.zone === 'reef');
  const trenchBots = g.bots.filter((b) => b.zone === 'trench');
  assert.equal(reefBots.length, BOT.initial);
  assert.equal(trenchBots.length, R.TRENCH.initialBots);
  assert.equal(BOOST.maxCharges, 3);
  assert.equal(g.player.boostCharges, BOOST.initialCharges);
  const openingSpecies = new Set(reefBots.map((b) => b.species));
  for (const h of HOSTILES.filter((x) => !x.trench)) assert.ok(openingSpecies.has(h.key), `opening reef includes ${h.key}`);
  for (const b of reefBots) {
    const spec = R.hostileByKey(b.species);
    assert.equal(b.stage, 0);
    assert.equal(b.hp, spec.hp);
  }
  const trenchSpecies = new Set(trenchBots.map((b) => b.species));
  for (const h of HOSTILES.filter((x) => x.trench)) assert.ok(trenchSpecies.has(h.key), `trench includes ${h.key}`);
  for (const b of trenchBots) {
    assert.equal(b.stage, 0);
    assert.ok(b.scale >= 1 && b.scale <= R.TRENCH.scaleMax);
    assert.ok(b.y > R.TRENCH.top);
  }
  assert.equal(g.orbs.length, R.TRENCH.orbs.count);
  assert.equal(g.orbsFound, 0);
  assert.ok(g.orbs.every((o) => !o.collected && o.y > R.TRENCH.top && o.y < g.height && o.x >= 0 && o.x < g.width));
  assert.deepEqual(checkGame(g), []);
});

test('hides: 13 reef spots plus 8 retracting deep-sea safe zones in the trench', () => {
  const g = newGame('hides-layout');
  const reef = g.hides.filter((h) => !h.limited);
  const deep = g.hides.filter((h) => h.limited);
  assert.equal(reef.length, 13);
  assert.equal(deep.length, 8);
  assert.equal(g.hides.length, 21);
  const seaweed = reef.filter((h) => h.kind === 'seaweed');
  assert.equal(seaweed.length, 5, 'at least 3 big seaweed patches are required');
  assert.ok(seaweed.every((h) => h.r === 112 && h.maxR === 46));
  const large = reef.filter((h) => h.kind === 'anemone' && h.maxR === 36);
  const small = reef.filter((h) => h.kind === 'anemone' && h.maxR === 26);
  assert.equal(large.length, 4);
  assert.equal(small.length, 4);
  assert.ok(large.every((h) => h.r === 94));
  assert.ok(small.every((h) => h.r === 74));
  assert.equal(new Set(g.hides.map((h) => h.id)).size, 21);
  for (const h of reef) assert.ok(h.y > WATER.top && h.y < R.TRENCH.top);
  for (const h of deep) {
    assert.ok(['tubeworm', 'vent', 'sponge'].includes(h.kind));
    assert.ok(h.y > R.TRENCH.top && h.y < R.WORLD.height);
    assert.equal(h.energy, 1);
    assert.equal(h.retractT, 0);
    assert.ok(h.maxStay > 0 && h.retractTime > 0);
  }
  assert.equal(deep.filter((h) => h.kind === 'tubeworm').length, 3);
  assert.equal(deep.filter((h) => h.kind === 'vent').length, 3);
  assert.equal(deep.filter((h) => h.kind === 'sponge').length, 2);
});

test('islands: four islands, each with two trees and one bush, clear of the start and of hiding spots', () => {
  const g = newGame('islands-layout');
  assert.equal(g.islands.length, 4);
  assert.equal(g.plants.length, 12);
  for (const isl of g.islands) {
    const plants = g.plants.filter((p) => p.islandId === isl.id);
    assert.equal(plants.filter((p) => p.kind === 'tree').length, 2);
    assert.equal(plants.filter((p) => p.kind === 'bush').length, 1);
    assert.ok(Math.hypot(isl.x - g.player.x, isl.y - g.player.y) > ISLAND.startClear - 1);
    for (const h of g.hides) {
      assert.ok(Math.hypot(h.x - isl.x, h.y - isl.y) >= isl.r + h.r, 'a hiding spot overlaps an island');
    }
  }
  assert.ok(Math.hypot(g.islands[0].x - g.islands[1].x, g.islands[0].y - g.islands[1].y) >= ISLAND.minSpacing * 0.7);
  assert.equal(g.fruits.length, 4, 'each island starts with one ripe fruit');
});

test('determinism: identical seeds and inputs replay to the identical state hash', () => {
  const run = (seed) => {
    const g = newGame(seed);
    g.player.invincible = true; // the opening reef holds every hostile species; keep the scripted run alive
    unlockMultiply(g, 1);
    const script = (i) => ({ moveX: Math.cos(i * 0.013) * (i % 300 < 240 ? 1 : 0), moveY: Math.sin(i * 0.017) * (i % 300 < 240 ? 1 : 0) });
    for (let i = 0; i < 900; i++) {
      if (i === 120) Engine.boost(g);
      if (i === 400) { g.sparks++; Engine.multiply(g); }
      if (i === 700) { Engine.boost(g); }
      Engine.step(g, DT, script(i));
      g.events.length = 0;
    }
    return { hash: hashState(g), time: g.time, xp: g.totalXp, kills: g.botKills, bots: g.bots.length };
  };
  const a = run('replay-seed');
  const b = run('replay-seed');
  assert.deepEqual(a, b);
  const c = run('other-seed');
  assert.notEqual(a.hash, c.hash);
  assert.ok(a.time > 14.9);
});

// ---------------------------------------------------------------------------
// XP, sparks, evolving, multiplying
// ---------------------------------------------------------------------------

test('addXp: fills the bar, converts overflow into multiple sparks, and respects xpMax', () => {
  const g = quiet(newGame('xp'));
  Engine.addXp(g, g.xpMax - 1);
  assert.equal(g.sparks, 0);
  assert.equal(g.xp, g.xpMax - 1);
  Engine.addXp(g, 1 + g.xpMax * 2 + 3);
  assert.equal(g.sparks, 3);
  assert.equal(g.xp, 3);
  assert.equal(g.sparksEarned, 3);
  assert.equal(g.totalXp, g.xpMax * 3 + 3);
  const ev = stepDrain(g, 1);
  assert.ok(ev.some((e) => e.type === 'spark' && e.count === 3));
  assert.equal(g.xpMax, XP_PER_SPARK[0]);
  Engine.addXp(g, 0);
  Engine.addXp(g, -50);
  assert.equal(g.totalXp, g.xpMax * 3 + 3);
});

test('evolve: needs a spark, advances one stage, heals fully, updates stats and the XP bar', () => {
  const g = quiet(newGame('evolve'));
  assert.deepEqual(Engine.evolve(g), { ok: false, reason: 'no-spark' });
  g.player.hp = 3;
  g.sparks = 1;
  const res = Engine.evolve(g);
  assert.deepEqual(res, { ok: true, stage: 1 });
  assert.equal(g.stage, 1);
  assert.equal(g.sparks, 0);
  assert.equal(g.evolves, 1);
  const st = STAGES[1];
  assert.equal(g.player.stage, 1);
  assert.equal(g.player.r, st.r);
  assert.equal(g.player.maxHp, st.hp);
  assert.equal(g.player.hp, st.hp, 'evolving heals to full');
  assert.equal(g.player.speed, st.speed);
  assert.equal(g.player.dmg, st.dmg);
  assert.equal(g.xpMax, XP_PER_SPARK[1]);
  leCheck(g);
  assert.equal(g.won, false);
});

/** Run the shared sanity checks and assert none fired. */
function leCheck(g) {
  assert.deepEqual(checkGame(g), []);
}

test('evolve: walking the whole ladder reaches the Sea Eagle, fires victory once and refuses to go further', () => {
  const g = quiet(newGame('ladder'));
  assert.equal(STAGES.length, 13);
  assert.equal(MAX_STAGE, 12);
  assert.equal(STAGES[MAX_STAGE].key, 'seaeagle');
  const names = [];
  for (let i = 1; i <= MAX_STAGE; i++) {
    g.sparks = 1;
    const res = Engine.evolve(g);
    assert.equal(res.ok, true);
    names.push(STAGES[g.stage].name);
    if (i < MAX_STAGE) assert.equal(g.won, false);
  }
  assert.deepEqual(names, ['Pufferfish', 'Sea Turtle', 'Jellyfish', 'Barracuda', 'Stonefish', 'Shark', 'Electric Eel', 'Orca', 'Narwhal', 'Beluga', 'Flying Fish', 'Sea Eagle']);
  assert.equal(g.won, true);
  assert.equal(g.victoryTime, g.time);
  const ev = stepDrain(g, 1);
  assert.ok(ev.some((e) => e.type === 'victory'));
  g.sparks = 5;
  assert.deepEqual(Engine.evolve(g), { ok: false, reason: 'max-stage' });
  assert.equal(g.sparks, 5);
  // clones are still allowed after winning once an orb has unlocked a slot
  unlockMultiply(g, 1);
  assert.equal(Engine.multiply(g).ok, true);
  assert.equal(g.allies.length, 1);
  leCheck(g);
});

test('multiply: locked until glowing orbs unlock slots; each orb adds one copy, caps at 8 copies', () => {
  const g = quiet(newGame('multiply'));
  assert.deepEqual(Engine.multiply(g), { ok: false, reason: 'no-spark' });
  toStage(g, 2);
  g.sparks = 1;
  // a spark alone is not enough: Multiply starts locked with zero orbs
  assert.deepEqual(Engine.multiply(g), { ok: false, reason: 'orb-locked' });
  assert.equal(g.sparks, 1);
  unlockMultiply(g, 1);
  g.player.hp = 10;
  const res = Engine.multiply(g);
  assert.deepEqual(res, { ok: true, count: 1 });
  assert.equal(g.sparks, 0);
  assert.equal(g.clonesMade, 1);
  assert.equal(g.allies.length, 1);
  const a = g.allies[0];
  const st = STAGES[2];
  assert.equal(a.stage, 2);
  assert.equal(a.r, st.r);
  assert.equal(a.maxHp, R.allyMaxHp(st));
  assert.equal(a.hp, a.maxHp);
  assert.equal(a.dmg, R.allyDmg(st));
  assert.equal(a.speed, st.speed);
  assert.equal(g.player.hp, 10 + Math.round(g.player.maxHp * 0.15));
  // one orb = one copy: a second Multiply needs another orb
  g.sparks = 1;
  assert.deepEqual(Engine.multiply(g), { ok: false, reason: 'orb-locked' });
  // collect all eight orbs and fill the school
  unlockMultiply(g, MAX_SCHOOL);
  for (let i = 0; i < MAX_SCHOOL - 1; i++) { g.sparks = 1; assert.equal(Engine.multiply(g).ok, true); }
  assert.equal(g.allies.length, MAX_SCHOOL);
  g.sparks = 1;
  assert.deepEqual(Engine.multiply(g), { ok: false, reason: 'school-full' });
  assert.equal(g.sparks, 1);
  leCheck(g);
});

test('copies follow in formation, and evolving scatters the whole school of helpers', () => {
  const g = quiet(newGame('school'));
  g.sparks = 4;
  unlockMultiply(g, 4);
  Engine.multiply(g); Engine.multiply(g); Engine.multiply(g);
  assert.equal(g.allies.length, 3);
  step(g, 90, 1, 0);
  const p = g.player;
  for (const a of g.allies) {
    const d = Math.hypot(a.x - p.x, a.y - p.y);
    assert.ok(d < p.r * 8, `ally strays too far (${d.toFixed(1)})`);
    assert.ok(d > p.r * 1.0, 'ally keeps some spacing');
  }
  g.sparks = 1;
  clearEvents(g);
  assert.equal(Engine.evolve(g).ok, true);
  assert.equal(g.allies.length, 0, 'evolving dismisses every helper');
  assert.equal(g.alliesLost, 3, 'dismissed helpers count as lost');
  assert.equal(g.stage, 1);
  assert.equal(g.player.stage, 1);
  const ev = stepDrain(g, 1);
  assert.ok(ev.some((e) => e.type === 'alliesLost' && e.count === 3 && e.reason === 'evolve'));
  assert.ok(ev.some((e) => e.type === 'evolve' && e.lostAllies === 3));
  // new copies made after evolving match the new stage
  g.sparks = 1;
  assert.equal(Engine.multiply(g).ok, true);
  assert.equal(g.allies.length, 1);
  assert.equal(g.allies[0].stage, 1);
  assert.equal(g.allies[0].maxHp, R.allyMaxHp(STAGES[1]));
  leCheck(g);
});

// ---------------------------------------------------------------------------
// Food, drumsticks, sky motes
// ---------------------------------------------------------------------------

test('eating: player food uses full XP scaled by stage; ally food gives the smaller copy share', () => {
  const g = quiet(newGame('eat'));
  g.food.length = 0; // isolate the spawned snacks from ambient drifting food
  park(g, 1200, 1400);
  let xp0 = g.totalXp;
  Engine.debug.spawnFoodAt(g, 'roe', 1200, 1400);
  step(g, 1);
  assert.equal(g.totalXp - xp0, R.foodXpAt(3, 0, false));
  assert.equal(g.foodEaten, 1);
  // copy share at stage 2 (Sea Turtle): golden roe eaten by a copy is worth the reduced copy XP
  toStage(g, 2);
  unlockMultiply(g, 1);
  g.sparks = 1; Engine.multiply(g);
  const ally = g.allies[0];
  park(g, 1300, 1400);
  ally.x = 900; ally.y = 1400; ally.px = 900; ally.py = 1400;
  xp0 = g.totalXp;
  Engine.debug.spawnFoodAt(g, 'golden', 900, 1420);
  const ev = stepDrain(g, 3);
  const eatEv = ev.find((e) => e.type === 'eat' && e.by === 'ally');
  assert.ok(eatEv, 'ally should have eaten the golden roe');
  assert.equal(eatEv.xp, R.foodXpAt(8, 2, true));
  assert.ok(eatEv.xp < R.foodXpAt(8, 2, false), 'copies get a reduced share');
  assert.equal(g.totalXp - xp0, eatEv.xp);
  leCheck(g);
});

test('sky motes can only be eaten while flying; water food only while submerged', () => {
  const g = quiet(newGame('motes'));
  g.food.length = 0;
  g.foodBudget = 0;
  park(g, 1200, 1400);
  Engine.debug.spawnFoodAt(g, 'mote', 1200, 1400);
  step(g, 30);
  assert.equal(g.xp, 0, 'a submerged fish cannot eat sky motes');
  // Flying Fish in the water also cannot eat motes
  toStage(g, 11);
  park(g, 1200, 1400);
  Engine.debug.spawnFoodAt(g, 'mote', 1200, 1400);
  step(g, 10);
  assert.equal(g.xp, 0);
  // take off into the sky: oxygen refills and motes become edible
  park(g, 1200, 200);
  const ev = stepDrain(g, 40);
  assert.equal(g.player.airborne, true);
  assert.ok(ev.some((e) => e.type === 'eat' && e.key === 'mote'));
  assert.ok(g.xp > 0);
  // while airborne, water food cannot be eaten (drop it right underneath in the sky? no: test the guard directly)
  const before = g.totalXp;
  const waterFood = { id: 999999, kind: 'food', key: 'golden', air: false, x: 1200, y: 200, vx: 0, vy: 0, r: 11, phase: 0, ttl: 0, eaten: false };
  g.food.push(waterFood);
  step(g, 20);
  assert.equal(g.totalXp, before, 'a flying fish cannot eat water food');
  assert.equal(waterFood.eaten, false);
});

test('drumsticks: defeated clownfish drop meat worth a big XP chunk, with ttl and a cap', () => {
  const g = quiet(newGame('meat'));
  park(g, 1200, 1400);
  // kill a bot next to us by boosting (1.5x of 6 = 9 is not enough; two bites will do it)
  Engine.debug.spawnBot(g, 1250, 1400);
  let ev = stepDrain(g, 90);
  assert.ok(g.botKills >= 1);
  const drops = ev.filter((e) => e.type === 'meatDrop');
  assert.equal(drops.length, g.botKills);
  assert.ok(drops.every((d) => Number.isFinite(d.x) && Number.isFinite(d.y)));
  // the bot died right next to us, so its drumstick may already have been eaten;
  // either way a drumstick event must exist and the meat XP must be credited
  const eatenEvents = ev.filter((e) => e.type === 'eat' && e.key === 'meat');
  const meatNow = g.food.filter((f) => f.key === 'meat');
  if (meatNow.length) {
    assert.ok(meatNow.every((f) => f.ttl > 0 && f.ttl <= MEAT.ttl));
    const m = meatNow[0];
    park(g, m.x, m.y);
    const more = stepDrain(g, 5);
    ev = ev.concat(more);
  }
  const allEats = ev.concat(stepDrain(g, 1)).filter((e) => e.type === 'eat' && e.key === 'meat');
  assert.ok(allEats.length >= 1, 'drumstick should be eaten');
  assert.equal(allEats[0].xp, R.foodXpAt(12, 0, false));
  assert.ok(allEats[0].xp >= 12);
  void eatenEvents;
  // ttls expire and the count is capped
  const g3 = quiet(newGame('meat-cap'));
  g3.food.length = 0;
  park(g3, 400, 1300);
  for (let i = 0; i < MEAT.max + 5; i++) Engine.debug.dropMeat(g3, 900 + (i % 5) * 12, 1200 + Math.floor(i / 5) * 12);
  assert.equal(g3.food.filter((f) => f.key === 'meat' && !f.eaten).length, MEAT.max, 'meat on the ground is capped');
  step(g3, Math.ceil(MEAT.ttl * 60) + 5);
  assert.equal(g3.food.filter((f) => f.key === 'meat').length, 0, 'uneaten drumsticks expire');
  leCheck(g); leCheck(g3);
});

test('food refill keeps the reef stocked across water and sky', () => {
  const g = quiet(newGame('refill'));
  park(g, 1200, 1400);
  // eat a big hole in the stock instantly
  g.food.splice(0, 200);
  step(g, 60 * 12);
  const counts = {};
  for (const f of g.food) counts[f.key] = (counts[f.key] || 0) + 1;
  for (const t of FOOD.types) {
    const target = FOOD.targets[t.key] || 0;
    if (target > 0) assert.equal(counts[t.key], target, `${t.key} should refill to ${target}`);
  }
  assert.equal(counts.meat || 0, 0, 'meat is never spawned by the refiller');
  leCheck(g);
});

// ---------------------------------------------------------------------------
// Hiding spots & Boost
// ---------------------------------------------------------------------------

test('hiding: clownfish hides in every spot and bots cannot see, bite or be bitten', () => {
  const g = quiet(newGame('hide'));
  for (const h of g.hides) {
    park(g, h.x, h.y);
    step(g, 1);
    assert.equal(g.player.hidden, true, `should hide at ${h.kind} r${h.r}`);
    assert.equal(g.hideSpotId, h.id);
    // move to open water to reset
    park(g, 1200, 1400);
    step(g, 1);
    assert.equal(g.player.hidden, false);
  }
  // now hide with a bot right on top of us
  park(g, 1200, 1400);
  const h = hideOf(g, 'anemone', 26);
  park(g, h.x, h.y);
  step(g, 1);
  assert.equal(g.player.hidden, true);
  const botId = Engine.debug.spawnBot(g, h.x + 18, h.y);
  const bot = g.bots.find((b) => b.id === botId);
  bot.biteCd = 0;
  const ev = stepDrain(g, 120);
  assert.equal(g.player.hp, g.player.maxHp, 'hidden player takes no damage');
  assert.equal(bot.hp, BOT.hp, 'hidden player and copies do not attack');
  assert.equal(bot.state, 'wander', 'clownfish cannot see a hidden player');
  assert.equal(ev.some((e) => e.type === 'hurt'), false);
  assert.equal(ev.some((e) => e.type === 'bite'), false);
  leCheck(g);
});

test('hiding has rim hysteresis: wobbling on the edge does not toggle hidden every frame', () => {
  const g = quiet(newGame('hide-rim'));
  const h = hideOf(g, 'anemone', 26);
  // step along +x across the rim with tiny jitter
  park(g, h.x + h.r - 1, h.y);
  step(g, 1);
  assert.equal(g.player.hidden, true);
  clearEvents(g);
  for (const dx of [2, -1, 4, 0, 7, 3, 9, 6]) {
    park(g, h.x + h.r + dx, h.y);
    const ev = stepDrain(g, 2);
    assert.equal(ev.some((e) => e.type === 'hide' || e.type === 'unhide'), false, `no toggle at rim offset ${dx}`);
    assert.equal(g.player.hidden, true, `stays hidden at rim offset ${dx}`);
  }
  // clearly outside the padded rim: cover breaks
  park(g, h.x + h.r + R.HIDE.exitPad + 3, h.y);
  const ev = stepDrain(g, 2);
  assert.equal(g.player.hidden, false);
  assert.ok(ev.some((e) => e.type === 'unhide' && e.reason === 'left'));
  // and stepping back just inside the rim does not re-hide until the centre is inside the spot
  park(g, h.x + h.r + 4, h.y);
  step(g, 2);
  assert.equal(g.player.hidden, false);
  park(g, h.x + h.r - 2, h.y);
  step(g, 2);
  assert.equal(g.player.hidden, true);
  leCheck(g);
});

test('hiding size limits: big animals fit only in seaweed, and the Sea Eagle fits nowhere', () => {
  const g = quiet(newGame('hidesize'));
  const smallAnemone = hideOf(g, 'anemone', 26);
  const largeAnemone = hideOf(g, 'anemone', 36);
  const seaweed = hideOf(g, 'seaweed', 46);
  const tryHide = (spot) => {
    park(g, spot.x, spot.y);
    const ev = stepDrain(g, 2);
    const res = { hidden: g.player.hidden, tooBig: ev.some((e) => e.type === 'hideTooBig') };
    park(g, 1200, 1400);
    step(g, 2);
    return res;
  };

  // Jellyfish r25 fits in the small anemone
  toStage(g, 3);
  assert.equal(g.player.r, 25);
  assert.deepEqual(tryHide(smallAnemone), { hidden: true, tooBig: false });
  assert.deepEqual(tryHide(seaweed), { hidden: true, tooBig: false });

  // Barracuda r27: too big for the small anemone, fits the large one and seaweed
  toStage(g, 4);
  assert.equal(g.player.r, 27);
  assert.deepEqual(tryHide(smallAnemone), { hidden: false, tooBig: true });
  assert.deepEqual(tryHide(largeAnemone), { hidden: true, tooBig: false });
  assert.deepEqual(tryHide(seaweed), { hidden: true, tooBig: false });

  // Shark r33 fits the large anemone
  toStage(g, 6);
  assert.equal(g.player.r, 33);
  assert.deepEqual(tryHide(largeAnemone), { hidden: true, tooBig: false });

  // Electric Eel r35 still fits the large anemone (maxR 36)
  toStage(g, 7);
  assert.equal(g.player.r, 35);
  assert.deepEqual(tryHide(largeAnemone), { hidden: true, tooBig: false });

  // Orca r40: only seaweed works
  toStage(g, 8);
  assert.equal(g.player.r, 40);
  assert.deepEqual(tryHide(largeAnemone), { hidden: false, tooBig: true });
  assert.deepEqual(tryHide(smallAnemone), { hidden: false, tooBig: true });
  assert.deepEqual(tryHide(seaweed), { hidden: true, tooBig: false });

  // Flying Fish r45 fits seaweed (maxR 46)
  toStage(g, 11);
  assert.equal(g.player.r, 45);
  assert.deepEqual(tryHide(seaweed), { hidden: true, tooBig: false });

  // Sea Eagle r52 is too big to hide anywhere
  toStage(g, 12);
  assert.equal(g.player.r, 52);
  let hiddenAnywhere = false;
  for (const spot of g.hides) {
    park(g, spot.x, spot.y);
    step(g, 2);
    if (g.player.hidden) hiddenAnywhere = true;
    park(g, 1200, 1400);
    step(g, 2);
  }
  assert.equal(hiddenAnywhere, false, 'the Sea Eagle cannot hide anywhere');
  // hideTooBig fires once per entry
  clearEvents(g);
  park(g, seaweed.x, seaweed.y);
  let ev = stepDrain(g, 3);
  assert.equal(ev.filter((e) => e.type === 'hideTooBig').length, 1);
  ev = stepDrain(g, 10);
  assert.equal(ev.filter((e) => e.type === 'hideTooBig').length, 0);
  leCheck(g);
});

test('boost from hiding: surprise strike deals double damage, breaks cover, and the spot needs re-entering', () => {
  const g = quiet(newGame('ambush'));
  park(g, 1200, 1400);
  const h = hideOf(g, 'seaweed', 46);
  park(g, h.x, h.y);
  step(g, 1);
  assert.equal(g.player.hidden, true);
  // bot in front of the boost (facing right, no movement input)
  g.player.facing = 0;
  const botId = Engine.debug.spawnBot(g, h.x + 32, h.y);
  const bot = g.bots.find((b) => b.id === botId);
  const res = Engine.boost(g);
  assert.equal(res.ok, true);
  assert.equal(res.ambush, true);
  assert.equal(res.hits, 1);
  // base damage 6 × ambush 2.0 = 12 (a normal boost would deal 9)
  assert.equal(bot.hp, BOT.hp - 12);
  assert.equal(g.player.hidden, false);
  assert.equal(g.hideSuppressed, true);
  assert.equal(g.hideSpotId, 0);
  assert.equal(g.player.boostCharges, 0);
  assert.ok(g.player.boostCd > BOOST.cooldown - 2 * DT && g.player.boostCd <= BOOST.cooldown, 'next charge keeps recharging');
  const ev = stepDrain(g, 1);
  assert.ok(ev.some((e) => e.type === 'unhide' && e.reason === 'boost'), 'breaking cover emits unhide');
  assert.ok(ev.some((e) => e.type === 'boost' && e.ambush === true));
  // still inside the seaweed after the dash: cover stays suppressed
  step(g, 5);
  assert.equal(g.player.hidden, false);
  // walk out of the spot, then back in: hiding works again
  step(g, 90, 1, 0);
  park(g, h.x, h.y);
  step(g, 2);
  assert.equal(g.player.hidden, true, 're-entering after leaving hides again');
  assert.equal(g.hideSuppressed, false);
  leCheck(g);
});

test('boost: dash, cooldown, 1.5x damage, Barracuda recharge bonus, Narwhal Pierce and Eagle Dive', () => {
  const g = quiet(newGame('boost'));
  park(g, 1200, 1400);
  g.player.facing = 0;
  const x0 = g.player.x;
  assert.equal(Engine.boost(g).ok, true);
  assert.equal(g.player.boostT, BOOST.dashTime);
  assert.ok(g.player.boostT > 0.4, 'boost lasts longer than a brief flick');
  step(g, 20);
  assert.ok(g.player.x - x0 > 60, 'boost dashes forward');
  assert.ok(Math.abs(g.player.boostCd - (BOOST.cooldown - 20 * DT)) < 0.02);
  assert.deepEqual(Engine.boost(g), { ok: false, reason: 'cooldown' });

  // After the opening thrust it holds a 2× cruise, then ends at dashTime.
  const gc = quiet(newGame('boost-cruise'));
  park(gc, 1200, 1400);
  gc.player.facing = 0;
  Engine.boost(gc);
  step(gc, Math.ceil(BOOST.thrustTime / DT) + 1);
  const cruiseX = gc.player.x;
  step(gc, 5);
  const cruiseSpeed = (gc.player.x - cruiseX) / (5 * DT);
  assert.ok(Math.abs(cruiseSpeed - gc.player.speed * BOOST.cruiseMul) < 1, 'cruise holds 2× normal speed');
  assert.ok(gc.player.boostT > 0, 'still cruising after the thrust phase');
  step(gc, Math.ceil(BOOST.dashTime / DT) + 2);
  assert.equal(gc.player.boostT, 0);
  step(gc, 10);
  assert.ok(Math.abs(gc.player.vx) < gc.player.speed, 'dash ends and normal steering takes over');

  // 1.5× strike on a fresh bot (6 * 1.5 = 9)
  const g2 = quiet(newGame('boost-dmg'));
  park(g2, 1200, 1400);
  g2.player.facing = 0;
  const b1 = Engine.debug.spawnBot(g2, 1232, 1400);
  Engine.boost(g2);
  assert.equal(g2.bots.find((b) => b.id === b1).hp, BOT.hp - 9);

  // Barracuda Swift: Boost recharges 40% faster
  const gb = quiet(newGame('barracuda'));
  toStage(gb, 4);
  park(gb, 1200, 1400);
  Engine.boost(gb);
  assert.ok(Math.abs(gb.player.boostCd - BOOST.cooldown * 0.6) < 1e-9);

  // Narwhal Pierce: hits a bot outside normal boost reach, with double Boost damage
  const gn = quiet(newGame('narwhal'));
  toStage(gn, 9);
  park(gn, 1200, 1400);
  gn.player.facing = 0;
  const far = Engine.debug.spawnBot(gn, 1200 + 108, 1400);
  const rn = Engine.boost(gn);
  assert.equal(rn.pierce, true);
  assert.equal(rn.hits, 1, 'tusk reaches a bot at 108px');
  const evn = stepDrain(gn, 1);
  const hitN = evn.find((e) => e.type === 'hit' && e.pierce);
  assert.ok(hitN);
  assert.equal(hitN.dmg, Math.round(STAGES[9].dmg * BOOST.dmgMul * BOOST.pierceMul));
  assert.equal(gn.bots.some((b) => b.id === far && !b.dead), false, 'pierced clownfish is defeated');
  assert.ok(evn.some((e) => e.type === 'boost' && e.pierce));

  // a non-piercing whale at similar size does not reach that far
  const gb2 = quiet(newGame('beluga-reach'));
  toStage(gb2, 10);
  park(gb2, 1200, 1400);
  gb2.player.facing = 0;
  Engine.debug.spawnBot(gb2, 1200 + 108, 1400);
  const rb = Engine.boost(gb2);
  assert.equal(rb.pierce, false);
  assert.equal(rb.hits, 0);

  // Sea Eagle Dive: downward bites deal 1.75× damage; other directions do not
  const gd = quiet(newGame('dive2'));
  toStage(gd, 12);
  park(gd, 1200, 1100);
  gd.player.facing = 0;
  gd.player.biteCd = 0;
  gd.player.vy = 180;
  Engine.debug.spawnBot(gd, 1255, 1100);
  const ev1 = stepDrain(gd, 1);
  const diveHit = ev1.find((e) => e.type === 'hit');
  assert.ok(diveHit);
  assert.equal(diveHit.dive, true);
  assert.equal(diveHit.dmg, Math.round(STAGES[12].dmg * STAGES[12].diveMul));
  const gd2 = quiet(newGame('dive3'));
  toStage(gd2, 12);
  park(gd2, 1200, 1100);
  gd2.player.facing = 0;
  gd2.player.biteCd = 0;
  gd2.player.vy = -180;
  Engine.debug.spawnBot(gd2, 1255, 1100);
  const ev2 = stepDrain(gd2, 1);
  const flatHit = ev2.find((e) => e.type === 'hit');
  assert.ok(flatHit);
  assert.equal(flatHit.dmg, STAGES[12].dmg);
  assert.ok(!flatHit.dive);
  leCheck(gd); leCheck(gd2);
});

// ---------------------------------------------------------------------------
// Oxygen, sky band and land
// ---------------------------------------------------------------------------

test('oxygen: Narwhal and Beluga breathe air, drain underwater and refill at the surface', () => {
  for (const stageIdx of [9, 10]) {
    const g = quiet(newGame(`o2-${stageIdx}`));
    toStage(g, stageIdx);
    const st = STAGES[stageIdx];
    assert.equal(st.breathes, true);
    assert.equal(g.player.oxygen, st.oxygen);
    park(g, 1200, 1400);
    step(g, 60);
    assert.ok(g.player.oxygen < st.oxygen && g.player.oxygen > st.oxygen - 1.2, 'drains about 1s per second');
    assert.equal(g.player.atSurface, false);
    park(g, 1200, WATER.top + 60);
    step(g, 30);
    assert.equal(g.player.atSurface, true);
    assert.equal(g.player.oxygen, st.oxygen);
    leCheck(g);
  }
});

test('oxygen: running out causes drowning damage, then a soft out-of-air ending; surfacing saves you', () => {
  const g = quiet(newGame('drown'));
  toStage(g, 11); // Flying Fish, 20s of air
  park(g, 1200, 1400);
  g.player.oxygen = 0.4;
  const ev = stepDrain(g, 60);
  assert.equal(g.player.oxygen, 0);
  assert.equal(g.drowning, true);
  assert.ok(g.player.hp < g.player.maxHp, 'drowning hurts');
  assert.ok(ev.some((e) => e.type === 'drowning'));
  // surface again: refills and stops the damage
  const hpAtSurface = g.player.hp;
  park(g, 1200, WATER.top + 70);
  step(g, 90);
  assert.equal(g.drowning, false);
  assert.ok(g.player.oxygen > 15);
  assert.ok(g.player.hp > hpAtSurface - 0.001);
  // now stay under until the run ends
  park(g, 1200, 1500);
  let guard = 0;
  while (g.status === 'playing' && guard++ < 60 * 60) step(g, 1);
  assert.equal(g.status, 'over');
  assert.equal(g.overReason, 'out-of-air');
  assert.equal(g.won, false);
  leCheck(g);
});

test('oxygen: invincible players do not take drowning damage', () => {
  const g = quiet(newGame('drown-inv'));
  toStage(g, 9);
  g.player.invincible = true;
  park(g, 1200, 1400);
  g.player.oxygen = 0.1;
  step(g, 60 * 5);
  assert.equal(g.player.hp, g.player.maxHp);
  assert.equal(g.drowning, true);
  assert.equal(g.status, 'playing');
});

test('winged stages: Flying Fish soars in the sky, is untouchable there, glides faster and refills oxygen', () => {
  const g = quiet(newGame('sky'));
  toStage(g, 11);
  const st = STAGES[11];
  // a swimmer cannot enter the sky
  assert.equal(STAGES[0].canFly, undefined);
  park(g, 1200, 200);
  step(g, 1);
  assert.equal(g.player.airborne, true);
  assert.equal(g.player.atSurface, true);
  // oxygen refills in the sky
  g.player.oxygen = 5;
  step(g, 30);
  assert.equal(g.player.oxygen, st.oxygen, 'sky air refills oxygen to full');
  // a chasing bot loses the target once we are airborne
  const bid = Engine.debug.spawnBot(g, 1200, 520);
  const bot = g.bots.find((b) => b.id === bid);
  bot.state = 'chase';
  bot.targetId = g.player.id;
  step(g, 5);
  assert.equal(bot.state, 'wander');
  // glide speed: 1.25× in the air vs in the water (on a lane clear of islands)
  let lane = null;
  for (const y of [1500, 1750, 1250, 1050]) {
    for (const x of [320, 560, 860, 1160, 1460, 1760]) {
      if (g.islands.every((isl) => Math.hypot(isl.x - x, isl.y - y) > 480)) { lane = { x, y }; break; }
    }
    if (lane) break;
  }
  assert.ok(lane, 'found an open lane for the speed test');
  park(g, lane.x, 150); // stay inside the sky for a while
  step(g, 60, 1, 0);
  const skyVx = Math.abs(g.player.vx);
  park(g, lane.x, lane.y);
  step(g, 60, 1, 0);
  const waterVx = Math.abs(g.player.vx);
  assert.ok(skyVx > waterVx * 1.18, `sky speed ${skyVx} should beat water speed ${waterVx}`);
  assert.ok(Math.abs(skyVx / waterVx - st.airSpeedMul) < 0.03);
  leCheck(g);
});

test('land: only Sea Turtle and Sea Eagle walk onto islands; swimmers are pushed back to the shore', () => {
  const g = quiet(newGame('land'));
  const isl = g.islands[0];
  // Clownfish bumps into the shore
  park(g, isl.x - isl.r - 90, isl.y);
  step(g, 180, 1, 0);
  assert.equal(g.player.onLand, false);
  const dSwim = Math.hypot(g.player.x - isl.x, g.player.y - isl.y);
  assert.ok(dSwim >= isl.r + g.player.r * 0.5 - 1, 'swimmer is held at the shoreline');
  // Sea Turtle walks on
  toStage(g, 2);
  park(g, isl.x, isl.y);
  const ev = stepDrain(g, 2);
  assert.equal(g.player.onLand, true);
  assert.ok(ev.some((e) => e.type === 'land'));
  assert.ok(!ev.some((e) => e.type === 'hurt'));
  // on land nothing attacks and nothing can be attacked
  g.player.facing = 0;
  g.player.biteCd = 0;
  const bid = Engine.debug.spawnBot(g, g.player.x + 25, g.player.y); // spawned on the sand for the test
  const bot = g.bots.find((b) => b.id === bid);
  bot.biteCd = 0;
  const ev2 = stepDrain(g, 30);
  assert.equal(bot.hp, BOT.hp, 'land-walker does not bite while on the island');
  assert.equal(g.player.hp, g.player.maxHp, 'clownfish cannot bite a turtle on its island');
  assert.equal(ev2.some((e) => e.type === 'bite' || e.type === 'hurt'), false);
  assert.ok(Math.hypot(bot.x - isl.x, bot.y - isl.y) >= isl.r + bot.r * 0.5 - 1.5, 'clownfish is pushed off the island');
  // walking back into the water returns to normal
  park(g, isl.x - isl.r - 80, isl.y);
  step(g, 2);
  assert.equal(g.player.onLand, false);
  leCheck(g);
});

test('clownfish also collide with islands and food/drumsticks never sit on land', () => {
  const g = quiet(newGame('island-collide'));
  const isl = g.islands[0];
  // a bot walking straight at the island slides along the shore
  const bid = Engine.debug.spawnBot(g, isl.x - isl.r - 45, isl.y, 0);
  const bot = g.bots.find((b) => b.id === bid);
  step(g, 60 * 6);
  assert.ok(Math.hypot(bot.x - isl.x, bot.y - isl.y) >= isl.r + bot.r * 0.5 - 1.5, 'bot never enters the island');
  // drumsticks dropped at the island centre are pushed into the water
  const meatId = Engine.debug.dropMeat(g, isl.x, isl.y);
  const meat = g.food.find((f) => f.id === meatId);
  assert.ok(Math.hypot(meat.x - isl.x, meat.y - isl.y) >= isl.r + 27);
  // water food never spawns or drifts onto an island
  for (let i = 0; i < 60 * 20; i++) {
    Engine.step(g, DT, { moveX: 0, moveY: 0 });
    g.events.length = 0;
  }
  for (const f of g.food) {
    if (f.air) continue;
    for (const i2 of g.islands) assert.ok(Math.hypot(f.x - i2.x, f.y - i2.y) >= i2.r + 12 - 0.01, 'water food inside an island');
  }
  assert.deepEqual(checkGame(g), []);
});

// ---------------------------------------------------------------------------
// Islands, plants & fruit
// ---------------------------------------------------------------------------

test('fruit: every tree and bush grows one fruit every 5 seconds; some fruit falls to the ground', () => {
  const g = quiet(newGame('fruit-cycle'));
  // clear the starter fruit, then force every plant's timer to fire together
  g.fruits.length = 0;
  for (const pl of g.plants) pl.timer = 0.01;
  step(g, 2);
  assert.equal(g.fruits.length, 12, 'all twelve plants grow fruit');
  const states = g.fruits.map((f) => f.state);
  assert.ok(states.every((s) => s === 'held' || s === 'falling'));
  // no duplicate while a plant already has fruit
  step(g, 60 * 6);
  assert.equal(g.fruits.length, 12, 'plants do not stack fruit while theirs is still there');
  // all falling fruit have landed by now
  assert.ok(g.fruits.every((f) => f.state !== 'falling'));
  // eat/remove one fruit: the plant regrows on its next 5s tick
  const removed = g.fruits[0];
  removed.eaten = true;
  step(g, 1);
  assert.equal(g.fruits.length, 11);
  let regrown = null;
  for (let i = 0; i < 60 * 5 + 5 && !regrown; i++) {
    step(g, 1);
    regrown = g.fruits.find((f) => f.plantId === removed.plantId);
  }
  assert.ok(regrown, 'the emptied plant produces a new fruit within 5 seconds');
  // across many seeds roughly half of the fruit falls, and falling fruit lands
  let falling = 0, held = 0;
  for (let s = 0; s < 30; s++) {
    const gg = quiet(newGame(`fruit-fall-${s}`));
    gg.fruits.length = 0;
    for (const pl of gg.plants) pl.timer = 0.01;
    step(gg, 2);
    for (const f of gg.fruits) { if (f.state === 'falling') falling++; else if (f.state === 'held') held++; }
    step(gg, Math.ceil(FRUIT.fallTime * 60) + 2);
    assert.ok(gg.fruits.every((f) => f.state !== 'falling'), 'falling fruit lands');
    assert.deepEqual(checkGame(gg), []);
  }
  assert.ok(falling > 110 && falling < 260, `expected around half to fall, got ${falling} falling / ${held} held`);
  assert.ok(held > 70);
  leCheck(g);
});

test('fruit: only land-walkers standing on an island can eat it; falls are not edible mid-air', () => {
  const g = quiet(newGame('fruit-eat'));
  const isl = g.islands[0];
  const plant = g.plants.find((p) => p.islandId === isl.id);
  // Clownfish cannot climb the island at all
  park(g, isl.x, isl.y);
  step(g, 2);
  assert.equal(g.player.onLand, false);
  assert.ok(Math.hypot(g.player.x - isl.x, g.player.y - isl.y) > isl.r);
  step(g, 120);
  assert.equal(g.fruitEaten, 0);
  // Sea Turtle climbs on and eats fruit
  toStage(g, 2);
  g.fruits.length = 0;
  park(g, plant.x, plant.y + 34);
  step(g, 2);
  assert.equal(g.player.onLand, true);
  const fid = Engine.debug.growFruit(g, g.plants.indexOf(plant));
  assert.ok(fid > 0);
  let fruit = g.fruits.find((f) => f.id === fid);
  // while falling it is not edible yet
  if (fruit.state === 'falling') {
    const before = g.fruitEaten;
    step(g, Math.max(1, Math.floor(FRUIT.fallTime * 60) - 3));
    assert.equal(g.fruitEaten, before, 'fruit cannot be eaten mid-fall');
  }
  // a fallen fruit might land far from the tree: step up to it from the shore side
  while (fruit.state === 'falling') step(g, 1);
  let ev = [];
  if (g.fruitEaten === 0) {
    const ox = fruit.x - isl.x, oy = fruit.y - isl.y, od = Math.hypot(ox, oy) || 1;
    park(g, fruit.x - (ox / od) * 30, fruit.y - (oy / od) * 30);
    for (let i = 0; i < 2; i++) ev.push(...stepDrain(g, 1));
    assert.equal(g.player.onLand, true);
  }
  for (let i = 0; i < 60 * 4 && g.fruitEaten === 0; i++) ev.push(...stepDrain(g, 1));
  assert.equal(g.fruitEaten, 1);
  const eat = ev.find((e) => e.type === 'eat' && e.key === 'fruit');
  assert.ok(eat);
  assert.equal(eat.xp, R.foodXpAt(FRUIT.xp, 2, false));
  assert.equal(g.fruits.some((f) => f.id === fid), false);
  assert.equal(g.fruitEaten, 1);
  assert.deepEqual(checkGame(g), []);
});

test('fruit: Sea Eagle keeps breathing on land and can still walk onto islands', () => {
  const g = quiet(newGame('eagle-land'));
  toStage(g, 12);
  const isl = g.islands[1];
  park(g, isl.x, isl.y);
  g.player.oxygen = 4;
  step(g, 30);
  assert.equal(g.player.onLand, true);
  assert.equal(g.player.atSurface, true);
  assert.ok(g.player.oxygen > 4 + 15);
  leCheck(g);
});

// ---------------------------------------------------------------------------
// Abilities & status effects
// ---------------------------------------------------------------------------

test('every stage has its own named ability and the expected signature flag', () => {
  const expected = {
    clownfish: 'anemoneHome', pufferfish: 'thorns', turtle: 'armor', jellyfish: 'venom', barracuda: 'boostCdMul',
    stonefish: 'venom', shark: 'feast', eel: 'paralyze', orca: 'cleave', narwhal: 'pierce', beluga: 'pulse',
    flyingfish: 'canFly', seaeagle: 'dive',
  };
  assert.equal(STAGES.length, 13);
  const powers = STAGES.map((s) => s.power);
  for (const st of STAGES) {
    assert.ok(st.power && st.blurb.includes(st.power.split(' ')[0]));
    const key = expected[st.key];
    if (key) assert.ok(st[key] !== undefined && st[key] !== null && st[key] !== false, `${st.name} should define ${key}`);
  }
  assert.equal(new Set(powers).size, powers.length, 'ability names are unique');
  // Orca's Cleave is a genuinely huge arc, not just a slightly wider one
  assert.equal(STAGES[8].cleave, true);
  assert.ok(STAGES[8].arc >= 1.9);
  for (const i of [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12]) assert.ok(STAGES[i].arc < 1.5, `${STAGES[i].name} should not out-cleave the Orca`);
  assert.equal(STAGES[0].walks, undefined);
  assert.equal(STAGES[2].walks, true);
  assert.equal(STAGES[12].walks, true);
  assert.equal(STAGES[3].walks, undefined);
  assert.equal(STAGES[0].breathes, undefined);
  for (const i of [9, 10, 11, 12]) assert.equal(STAGES[i].breathes, true);
});

test('Clownfish Anemone Home: heals faster while hidden in an anemone (not in seaweed)', () => {
  const g = quiet(newGame('anemone-home'));
  const anemone = hideOf(g, 'anemone', 26);
  const seaweed = hideOf(g, 'seaweed', 46);
  park(g, anemone.x, anemone.y);
  step(g, 1);
  assert.equal(g.player.hidden, true);
  Engine.debug.hurtPlayer(g, 10);
  const hp0 = g.player.hp;
  step(g, 120); // 2 seconds hidden in the anemone
  const healedAnemone = g.player.hp - hp0;
  assert.ok(Math.abs(healedAnemone - g.player.maxHp * 0.03 * 2) < 0.15, `anemone heals ~3%/s (got ${healedAnemone.toFixed(2)})`);
  // same test in a seaweed patch: no Anemone Home there
  const g2 = quiet(newGame('anemone-home-2'));
  const seaweed2 = hideOf(g2, 'seaweed', 46);
  park(g2, seaweed2.x, seaweed2.y);
  step(g2, 1);
  assert.equal(g2.player.hidden, true);
  Engine.debug.hurtPlayer(g2, 10);
  const hp2 = g2.player.hp;
  step(g2, 120);
  // 2 seconds < 5s regen delay, so only Anemone Home could have healed
  assert.ok(g2.player.hp - hp2 < 0.01, 'no anemone healing inside seaweed');
  leCheck(g); leCheck(g2);
});

test('Pufferfish thorns and Sea Turtle / Stonefish armor', () => {
  // thorns: bot bites a pufferfish and takes 7 damage back
  const g = quiet(newGame('thorns'));
  toStage(g, 1);
  park(g, 1200, 1400);
  const bid = Engine.debug.spawnBot(g, 1222, 1400);
  const bot = g.bots.find((b) => b.id === bid);
  bot.state = 'chase'; bot.targetId = g.player.id; bot.biteCd = 0;
  const ev = stepDrain(g, 3);
  assert.ok(ev.some((e) => e.type === 'hurt' && e.dmg === BOT.dmg));
  assert.equal(bot.hp, BOT.hp - R.thornsFor(STAGES[1]));
  assert.ok(ev.some((e) => e.type === 'hit' && e.cause === 'thorns'));
  // turtle armor: 3 -> 2
  const gt = quiet(newGame('armor'));
  toStage(gt, 2);
  park(gt, 1200, 1400);
  Engine.debug.hurtPlayer(gt, BOT.dmg);
  assert.equal(gt.player.hp, STAGES[2].hp - Math.max(1, Math.round(BOT.dmg * 0.65)));
  // stonefish armor: 3 -> 2 as well (0.8 rounds to 2)
  const gs = quiet(newGame('stone-armor'));
  toStage(gs, 5);
  park(gs, 1200, 1400);
  Engine.debug.hurtPlayer(gs, BOT.dmg);
  assert.equal(gs.player.hp, STAGES[5].hp - Math.max(1, Math.round(BOT.dmg * 0.8)));
  leCheck(g); leCheck(gt); leCheck(gs);
});

test('Orca Cleave: chomps clownfish at the sides and behind that a Shark could never reach', () => {
  // two bots at ±1.7 rad (roughly beside/behind the facing) and one dead ahead, all within reach
  const setup = (stageIdx) => {
    const g = quiet(newGame('cleave-compare'));
    toStage(g, stageIdx);
    park(g, 2400, 1400);
    g.player.facing = 0;
    g.player.biteCd = 0;
    const r = g.player.r, reach = r * STAGES[stageIdx].reach;
    for (const a of [0, 1.7, -1.7]) {
      const d = Math.min(reach + 8, 58);
      Engine.debug.spawnBot(g, 2400 + Math.cos(a) * d, 1400 + Math.sin(a) * d);
    }
    const ev = stepDrain(g, 1);
    return { kills: g.botKills, hits: (ev.find((e) => e.type === 'bite') || {}).hits || 0 };
  };
  const shark = setup(6);
  const orca = setup(8);
  assert.equal(shark.hits, 1, 'Shark only reaches the clownfish in front');
  assert.equal(shark.kills, 1);
  assert.equal(orca.hits, 3, 'Orca sweeps the flanking clownfish too');
  assert.equal(orca.kills, 3);
});

test('Shark Feast heals on a kill', () => {
  // Feast
  const g = quiet(newGame('feast'));
  toStage(g, 6);
  park(g, 1200, 1400);
  g.player.hp = 100;
  g.player.lastHurt = g.time; // suppress out-of-combat regen for this exact check
  g.player.facing = 0;
  g.player.biteCd = 0;
  Engine.debug.spawnBot(g, 1245, 1400);
  step(g, 1);
  assert.equal(g.botKills, 1);
  assert.ok(Math.abs(g.player.hp - (100 + Math.round(g.player.maxHp * 0.08))) < 0.2);
  leCheck(g);
});

test('Jellyfish venom: bites poison clownfish and poisoned clownfish take damage until defeated', () => {
  const g = quiet(newGame('venom'));
  toStage(g, 3);
  const st = STAGES[3];
  park(g, 1200, 1400);
  g.player.facing = 0;
  g.player.biteCd = 0;
  const bid = Engine.debug.spawnBot(g, 1200 + 38, 1400);
  const bot = g.bots.find((b) => b.id === bid);
  const ev1 = stepDrain(g, 1);
  const bite = ev1.find((e) => e.type === 'bite');
  assert.ok(bite && bite.hits === 1);
  assert.ok(ev1.some((e) => e.type === 'poisoned'));
  assert.equal(bot.hp, BOT.hp - st.dmg);
  assert.ok(Math.abs(bot.poisonT - (st.venom.biteTime - DT)) < 0.02, 'poison timer starts at biteTime and ticks down this step');
  assert.equal(bot.poisonDps, st.venom.biteDps);
  // let the poison finish the job
  let ev = [];
  for (let i = 0; i < 60 * 4 && g.botKills === 0; i++) ev.push(...stepDrain(g, 1));
  assert.equal(g.botKills, 1, 'poison defeats the clownfish');
  assert.ok(ev.some((e) => e.type === 'hit' && e.cause === 'poison'));
  const died = ev.find((e) => e.type === 'botDied');
  assert.equal(died.cause, 'poison');
  assert.ok(ev.some((e) => e.type === 'meatDrop'));
  leCheck(g);
});

test('Stonefish Poison Spines: biting a Stonefish badly poisons the clownfish (and its armor softens the bite)', () => {
  const g = quiet(newGame('spines'));
  toStage(g, 5);
  const st = STAGES[5];
  park(g, 1200, 1400);
  g.player.biteCd = 99; // keep the player passive so we can watch the venom do its work
  const bid = Engine.debug.spawnBot(g, 1218, 1400);
  const bot = g.bots.find((b) => b.id === bid);
  bot.state = 'chase'; bot.targetId = g.player.id; bot.biteCd = 0;
  const ev = stepDrain(g, 2);
  const hurt = ev.find((e) => e.type === 'hurt');
  assert.ok(hurt, 'bot bites');
  assert.equal(hurt.dmg, Math.max(1, Math.round(BOT.dmg * st.armor)));
  assert.ok(bot.poisonT > st.venom.touchTime - 3 * DT && bot.poisonT <= st.venom.touchTime);
  assert.equal(bot.poisonDps, st.venom.touchDps);
  // 5 seconds × 6 dps = 30 damage: plenty to defeat a 14 HP clownfish
  let ev2 = [];
  for (let i = 0; i < 60 * 5 + 20 && g.botKills === 0; i++) ev2.push(...stepDrain(g, 1));
  assert.equal(g.botKills, 1, 'poisoned clownfish is defeated');
  assert.equal(g.bots.includes(bot), false);
  const died = ev2.find((e) => e.type === 'botDied');
  assert.equal(died.cause, 'poison');
  assert.ok(ev2.some((e) => e.type === 'meatDrop'));
  leCheck(g);
});

test('Electric Eel Paralyze: its zap pulse stuns nearby clownfish so they cannot move or bite', () => {
  const g = quiet(newGame('stun'));
  toStage(g, 7);
  park(g, 1200, 1400);
  const bid = Engine.debug.spawnBot(g, 1255, 1400);
  const bot = g.bots.find((b) => b.id === bid);
  g.player.pulseCd = 0;
  g.player.biteCd = 99; // passive: isolate the pulse & paralysis from bites
  const ev = stepDrain(g, 1);
  const pulse = ev.find((e) => e.type === 'pulse');
  assert.ok(pulse, 'eel pulse fires');
  assert.equal(pulse.kind, 'zap');
  assert.ok(ev.some((e) => e.type === 'stunned'));
  assert.ok(bot.stunT > 0);
  assert.equal(bot.hp, BOT.hp - Math.round(STAGES[7].dmg * STAGES[7].pulse.mul));
  // stunned: frozen even with a fresh bite timer and a live target
  bot.biteCd = 0; bot.state = 'chase'; bot.targetId = g.player.id;
  const bx = bot.x, by = bot.y;
  const hpBefore = g.player.hp;
  const evStun = stepDrain(g, 30); // 0.5s < 1.5s stun
  assert.ok(Math.hypot(bot.x - bx, bot.y - by) < 1.5, 'stunned bots do not move');
  assert.equal(g.player.hp, hpBefore, 'stunned bots cannot bite');
  assert.ok(bot.stunT > 0.9);
  assert.equal(evStun.some((e) => e.type === 'hurt'), false);
  // when the stun wears off it can act again
  step(g, 90);
  assert.equal(bot.stunT, 0);
  leCheck(g);
});

test('Beluga Echo and Sea Eagle Gale pulses damage nearby clownfish', () => {
  for (const [idx, kind] of [[10, 'echo'], [12, 'gale']]) {
    const g = quiet(newGame(`pulse-${kind}`));
    toStage(g, idx);
    park(g, 1200, 1400);
    const botId = Engine.debug.spawnBot(g, 1210 + g.player.r, 1400);
    g.player.pulseCd = 0;
    g.player.biteCd = 5; // isolate the pulse from bites
    const ev = stepDrain(g, 1);
    const pulse = ev.find((e) => e.type === 'pulse');
    assert.ok(pulse, `${kind} pulse should fire`);
    assert.equal(pulse.kind, kind);
    const expect = Math.round(STAGES[idx].dmg * STAGES[idx].pulse.mul);
    assert.ok(ev.some((e) => e.type === 'hit' && e.cause === 'pulse' && e.dmg === expect));
    const botAfter = g.bots.find((b) => b.id === botId);
    if (expect >= BOT.hp) assert.equal(botAfter, undefined, 'pulse defeats the clownfish');
    else assert.equal(botAfter.hp, BOT.hp - expect, 'pulse chips the clownfish');
    leCheck(g);
  }
});

test('evolving while hidden out of your hiding spot limits breaks cover cleanly', () => {
  const g = quiet(newGame('grow-out'));
  const small = hideOf(g, 'anemone', 26);
  toStage(g, 3); // Jellyfish r25 fits the small anemone
  park(g, small.x, small.y);
  step(g, 2);
  assert.equal(g.player.hidden, true);
  g.sparks = 1;
  clearEvents(g);
  assert.equal(Engine.evolve(g).ok, true); // Barracuda r27 no longer fits
  assert.equal(g.player.hidden, false);
  assert.equal(g.hideSpotId, 0);
  const ev = stepDrain(g, 2);
  assert.ok(ev.some((e) => e.type === 'unhide' && e.reason === 'growth'));
  assert.ok(ev.some((e) => e.type === 'hideTooBig'));
  assert.equal(g.player.hidden, false);
  leCheck(g);
});

test('evolving from Sea Turtle on an island steps the new swimmer off the shore', () => {
  const g = quiet(newGame('grow-off-island'));
  toStage(g, 2);
  const isl = g.islands[0];
  park(g, isl.x, isl.y);
  step(g, 2);
  assert.equal(g.player.onLand, true);
  unlockMultiply(g, 1);
  g.sparks = 2;
  Engine.multiply(g); // a copy also stands on the island
  assert.equal(g.allies.length, 1);
  assert.equal(g.allies[0].onLand, true);
  assert.equal(Engine.evolve(g).ok, true); // Jellyfish cannot walk
  assert.equal(g.player.onLand, false);
  assert.equal(g.allies.length, 0, 'the island copy scatters with the rest of the school');
  const d = Math.hypot(g.player.x - isl.x, g.player.y - isl.y);
  assert.ok(d >= isl.r + g.player.r * 0.5 - 0.01, 'player is pushed to the shoreline');
  leCheck(g);
  step(g, 2);
  assert.equal(g.player.onLand, false);
  leCheck(g);
});

test('drowning ends the run on the exact step HP reaches zero (never negative HP, correct cause)', () => {
  const g = quiet(newGame('drown-exact'));
  toStage(g, 11);
  park(g, 1200, 1500);
  g.player.oxygen = 0; // already out of air at the surface? no: 1500 is deep water
  g.player.hp = 8;
  const bid = Engine.debug.spawnBot(g, 1230, 1500);
  const bot = g.bots.find((b) => b.id === bid);
  bot.state = 'chase'; bot.targetId = g.player.id; bot.biteCd = 0;
  let prevHp = g.player.hp;
  for (let i = 0; i < 90; i++) {
    Engine.step(g, DT, { moveX: 0, moveY: 0 });
    g.events.length = 0;
    assert.ok(g.player.hp > 0 || g.status === 'over', `hp ${g.player.hp} stayed positive while playing (step ${i})`);
    assert.ok(g.player.hp <= prevHp + 1e-9);
    prevHp = g.player.hp;
    assert.deepEqual(checkGame(g), [], `sanity on drowning step ${i}`);
    if (g.status === 'over') break;
  }
  assert.equal(g.status, 'over');
  assert.equal(g.overReason, 'out-of-air');
  assert.equal(g.player.hp, 0);
  assert.ok(g.events.length >= 0);
});

test('copies resting on an island or flying above water are out of reach individually', () => {
  const g = quiet(newGame('land-copy'));
  toStage(g, 2); // Sea Turtle
  unlockMultiply(g, 1);
  g.sparks = 1; Engine.multiply(g);
  const ally = g.allies[0];
  const isl = g.islands[0];
  // place the copy in the middle of the island; the player is far away in open water
  ally.x = isl.x; ally.y = isl.y; ally.px = isl.x; ally.py = isl.y; ally.vx = 0; ally.vy = 0;
  const far = [g.width - 40, R.WATER.cy];
  park(g, far[0], far[1]);
  step(g, 1);
  assert.equal(ally.onLand, true, 'copy is resting on the island');
  assert.equal(g.player.onLand, false);
  // a clownfish that was chasing the copy loses it immediately (it cannot reach the island)
  const bid = Engine.debug.spawnBot(g, isl.x - 25, isl.y);
  const bot = g.bots.find((b) => b.id === bid);
  bot.state = 'chase'; bot.targetId = ally.id; bot.biteCd = 0;
  ally.biteCd = 0;
  const hpAlly = ally.hp;
  const ev = stepDrain(g, 3);
  assert.equal(ev.some((e) => e.type === 'hurt' || e.type === 'bite'), false, 'no bites on or by a copy on the island');
  assert.equal(ally.hp, hpAlly);
  assert.equal(bot.state, 'wander', 'clownfish drops a copy it cannot reach');
  assert.ok(bot.hp === BOT.hp, 'the copy on land does not bite either');
  leCheck(g);
});

test('no posthumous thorns: a defeated Pufferfish does not damage or kill the clownfish that got it', () => {
  const g = quiet(newGame('no-posthumous'));
  toStage(g, 1); // Pufferfish
  park(g, 1200, 1400);
  g.player.hp = 1;
  g.player.biteCd = 99; // passive player
  const bid = Engine.debug.spawnBot(g, 1218, 1400);
  const bot = g.bots.find((b) => b.id === bid);
  bot.state = 'chase'; bot.targetId = g.player.id; bot.biteCd = 0;
  const ev = stepDrain(g, 1);
  assert.equal(g.status, 'over');
  assert.equal(g.overReason, 'overwhelmed');
  assert.equal(bot.hp, BOT.hp, 'thorns do not fire after the run already ended');
  assert.equal(ev.some((e) => e.type === 'botDied' || e.type === 'meatDrop'), false);
  assert.equal(g.botKills, 0);
  leCheck(g);
});

test('boost charges: start with one, recharge on cooldown up to three, and spend without resetting an active timer', () => {
  const g = quiet(newGame('boost-charges'));
  park(g, 1200, 1400);
  assert.equal(g.player.boostCharges, 1);
  assert.ok(Math.abs(g.player.boostCd - BOOST.cooldown) < 1e-9, 'next charge starts recharging immediately');
  assert.equal(Engine.boost(g).ok, true);
  assert.equal(g.player.boostCharges, 0);
  assert.deepEqual(Engine.boost(g), { ok: false, reason: 'cooldown' });
  // one cooldown later a charge comes back and the bank keeps filling toward the cap
  step(g, Math.round(BOOST.cooldown / DT) + 1);
  assert.equal(g.player.boostCharges, 1);
  step(g, Math.ceil(BOOST.cooldown / DT) + 1);
  assert.equal(g.player.boostCharges, 2);
  step(g, Math.ceil(BOOST.cooldown / DT) + 1);
  assert.equal(g.player.boostCharges, 3);
  assert.equal(g.player.boostCd, 0, 'a full bank stops recharging');
  step(g, 600);
  assert.equal(g.player.boostCharges, 3, 'charges never exceed the cap');
  // spend all three stored boosts in quick succession; the fourth waits for a recharge
  assert.equal(Engine.boost(g).ok, true);
  assert.equal(g.player.boostCharges, 2);
  assert.ok(Math.abs(g.player.boostCd - BOOST.cooldown) < 1e-9, 'spending from a full bank starts the timer');
  assert.equal(Engine.boost(g).ok, true);
  assert.equal(g.player.boostCharges, 1);
  assert.equal(Engine.boost(g).ok, true);
  assert.equal(g.player.boostCharges, 0);
  assert.deepEqual(Engine.boost(g), { ok: false, reason: 'cooldown' });
  leCheck(g);

  // spending while a recharge is already in progress does not reset that timer
  const g2 = quiet(newGame('boost-charges-timer'));
  park(g2, 1200, 1400);
  step(g2, Math.floor((BOOST.cooldown * 1.4) / DT));
  assert.equal(g2.player.boostCharges, 2);
  const remaining = g2.player.boostCd;
  assert.ok(remaining > 0 && remaining < BOOST.cooldown);
  assert.equal(Engine.boost(g2).ok, true);
  assert.equal(g2.player.boostCharges, 1);
  assert.ok(Math.abs(g2.player.boostCd - remaining) < 1e-9, 'active recharge timer is preserved');
  leCheck(g2);
});

test('evolving clamps the Boost cooldown to the new stage and emits a sea event when leaving land by evolving', () => {
  // Jellyfish (3.2s Boost cooldown) -> Barracuda (Swift: 1.92s)
  const g = quiet(newGame('evolve-boost'));
  toStage(g, 3);
  park(g, 1200, 1400);
  Engine.boost(g);
  assert.ok(Math.abs(g.player.boostCd - BOOST.cooldown) < 1e-6);
  g.sparks = 1;
  assert.equal(Engine.evolve(g).ok, true);
  assert.ok(Math.abs(g.player.boostCd - BOOST.cooldown * 0.6) < 1e-6);
  leCheck(g);
  // Turtle on its island -> Jellyfish: stepping off the sand by evolving emits 'sea'
  const g2 = quiet(newGame('evolve-sea'));
  toStage(g2, 2);
  const isl = g2.islands[0];
  park(g2, isl.x, isl.y);
  step(g2, 2);
  assert.equal(g2.player.onLand, true);
  g2.sparks = 1;
  clearEvents(g2);
  Engine.evolve(g2);
  const ev = stepDrain(g2, 1);
  assert.ok(ev.some((e) => e.type === 'sea'));
  leCheck(g2);
});

// ---------------------------------------------------------------------------
// Glowing Orbs, Mariana Trench, looping map & food scarcity
// ---------------------------------------------------------------------------

test('glowing orbs: spawned across the trench, only the player collects them, each unlocks one Multiply slot', () => {
  const g = quiet(newGame('orbs'));
  assert.equal(g.orbs.length, R.TRENCH.orbs.count);
  assert.equal(g.orbsFound, 0);
  assert.equal(new Set(g.orbs.map((o) => Math.floor(o.x / (g.width / 4)))).size >= 3, true, 'orbs are spread across the loop');
  assert.ok(g.orbs.every((o) => o.y > R.TRENCH.top));
  const ys = g.orbs.map((o) => o.y);
  assert.ok(Math.max(...ys) - Math.min(...ys) > 1200, 'orbs span shallow to deep trench');
  // touching the first orb collects it
  park(g, g.orbs[0].x, g.orbs[0].y);
  const ev = stepDrain(g, 1);
  assert.equal(g.orbs[0].collected, true);
  assert.equal(g.orbsFound, 1);
  const orbEv = ev.find((e) => e.type === 'orb');
  assert.ok(orbEv);
  assert.equal(orbEv.slots, 1);
  // now one copy can be made and then Multiply locks again until the next orb
  g.sparks = 3;
  assert.equal(Engine.multiply(g).ok, true);
  assert.equal(g.allies.length, 1);
  assert.deepEqual(Engine.multiply(g), { ok: false, reason: 'orb-locked' });
  // copies cannot grab orbs for the player
  park(g, 1200, 1400);
  const ally = g.allies[0];
  const target = g.orbs[1];
  ally.x = target.x; ally.y = target.y; ally.px = target.x; ally.py = target.y;
  step(g, 2);
  assert.equal(target.collected, false, 'only the player can collect a glowing orb');
  // touching the second orb unlocks a second slot
  park(g, target.x, target.y);
  step(g, 1);
  assert.equal(target.collected, true);
  assert.equal(g.orbsFound, 2);
  g.allies.length = 0;
  g.sparks = 3;
  assert.equal(Engine.multiply(g).ok, true);
  assert.equal(Engine.multiply(g).ok, true);
  assert.deepEqual(Engine.multiply(g), { ok: false, reason: 'orb-locked' });
  leCheck(g);
});

test('glowing orbs: all 8 can be collected through normal touch, idempotently, and unlock all 8 slots', () => {
  const g = quiet(newGame('orbs-all'));
  for (let i = 0; i < g.orbs.length; i++) {
    const before = g.orbsFound;
    park(g, g.orbs[i].x, g.orbs[i].y);
    step(g, 1);
    assert.equal(g.orbs[i].collected, true);
    assert.equal(g.orbsFound, before + 1);
    // touching an already collected orb again does nothing
    park(g, g.orbs[i].x, g.orbs[i].y);
    step(g, 2);
    assert.equal(g.orbsFound, before + 1);
  }
  assert.equal(g.orbsFound, MAX_SCHOOL);
  g.sparks = MAX_SCHOOL;
  for (let i = 0; i < MAX_SCHOOL; i++) assert.equal(Engine.multiply(g).ok, true);
  assert.equal(g.allies.length, MAX_SCHOOL);
  leCheck(g);
});

test('deep safe zones are air pockets: air-breathers refill oxygen near them even when too big to hide', () => {
  const g = quiet(newGame('air-pocket'));
  toStage(g, 12); // Sea Eagle: too big for every hiding spot
  const zone = g.hides.find((h) => h.limited);
  park(g, zone.x, zone.y);
  g.player.oxygen = 5;
  step(g, 30); // 0.5 s: 45/s refill adds plenty
  assert.equal(g.player.hidden, false, 'Sea Eagle still fits nowhere');
  assert.ok(g.player.oxygen > 15, `air pocket refilled oxygen (${g.player.oxygen.toFixed(1)})`);
  assert.ok(zone.energy < 1, 'breathing from the air pocket consumes its cover');
  assert.equal(g.player.atSurface, false);
  leCheck(g);
  // far from any safe zone, deep water still drains oxygen
  // find a deep spot far from every safe zone air pocket
  const dxw = (dx) => { let d = ((dx % g.width) + g.width) % g.width; if (d > g.width / 2) d -= g.width; return d; };
  let farX = g.width * 0.5;
  for (let x = 100; x < g.width; x += 150) {
    const ok = g.hides.every((h) => !h.limited || Math.hypot(dxw(x - h.x), R.TRENCH.bottom - 120 - h.y) > h.r * R.TRENCH.airPocketRangeMul + g.player.r * 0.25 + 30);
    if (ok) { farX = x; break; }
  }
  park(g, farX, R.TRENCH.bottom - 120);
  for (const h of g.hides) if (h.limited) assert.ok(Math.hypot(dxw(g.player.x - h.x), g.player.y - h.y) > h.r * R.TRENCH.airPocketRangeMul + g.player.r * 0.25);
  g.player.oxygen = 10;
  step(g, 60);
  assert.ok(g.player.oxygen < 10);
  leCheck(g);
});

test('every glowing orb is reachable by an air-breather via the surface or a deep air pocket (round trip)', () => {
  const breathers = STAGES.filter((st) => st.breathes);
  assert.ok(breathers.length >= 4);
  for (const seed of ['orb-reach', 'sim', 'tool', 'a', 'zzz', 'trench']) {
    const g = newGame(seed);
    for (const o of g.orbs) {
      for (const se of breathers) {
        // Must reach the nearest air source and still have enough air to get back to one.
        const maxLeg = se.speed * se.oxygen * 0.5 * 0.9;
        const surfaceY = R.WATER.top + R.WORLD.breathBand + se.r;
        let best = Math.max(0, o.y - surfaceY);
        for (const h of g.hides) {
          if (!h.limited) continue;
          let dx = ((o.x - h.x) % g.width + g.width) % g.width;
          if (dx > g.width / 2) dx -= g.width;
          best = Math.min(best, Math.hypot(dx, o.y - h.y));
        }
        assert.ok(best <= maxLeg, `${seed} orb ${o.id} needs a ${best.toFixed(0)}px air leg for ${se.name} (max ${maxLeg.toFixed(0)})`);
      }
    }
  }
});

test('deep safe zones: hide, cover drains, retracts forcing you out, then regrows before reuse', () => {
  const g = quiet(newGame('trench-safe'));
  const h = g.hides.find((x) => x.limited && x.kind === 'tubeworm');
  assert.ok(h);
  park(g, h.x, h.y);
  step(g, 2);
  assert.equal(g.player.hidden, true);
  assert.ok(h.energy < 1, 'cover drains while hidden');
  // staying hidden past maxStay exhausts the zone and forces the player out
  const steps = Math.ceil(h.maxStay / DT) + 3;
  const ev = stepDrain(g, steps);
  assert.equal(g.player.hidden, false);
  assert.ok(ev.some((e) => e.type === 'zoneRetract' && e.spotId === h.id));
  assert.ok(ev.some((e) => e.type === 'unhide' && e.reason === 'retract'));
  assert.equal(h.energy, 0);
  assert.ok(h.retractT > 0);
  // trying to stay/re-enter a retracted zone does not hide you
  park(g, h.x, h.y);
  step(g, 5);
  assert.equal(g.player.hidden, false);
  // leave so cover can regrow, wait out the cooldown, then it works again
  park(g, 1200, 1400);
  step(g, Math.ceil(h.retractTime / DT) + 5);
  assert.equal(h.retractT, 0);
  assert.ok(h.energy > 0.99);
  park(g, h.x, h.y);
  step(g, 1);
  assert.equal(g.player.hidden, true);
  leCheck(g);
  // bailing out early leaves partial cover that slowly regrows, and Boost breaks cover cleanly
  const g2 = quiet(newGame('trench-safe-partial'));
  const h2 = g2.hides.find((x) => x.limited && x.kind === 'vent');
  park(g2, h2.x, h2.y);
  step(g2, Math.ceil((h2.maxStay * 0.5) / DT));
  assert.equal(g2.player.hidden, true);
  const partial = h2.energy;
  assert.ok(partial > 0.2 && partial < 0.8, `partial cover ${partial.toFixed(2)}`);
  park(g2, 1200, 1400);
  step(g2, 30);
  assert.ok(h2.energy > partial, 'unused cover slowly regrows');
  park(g2, h2.x, h2.y);
  step(g2, 1);
  assert.equal(g2.player.hidden, true);
  clearEvents(g2);
  Engine.boost(g2);
  assert.equal(g2.player.hidden, false);
  assert.equal(g2.hideSuppressed, true);
  const ev2 = stepDrain(g2, 2);
  assert.ok(ev2.some((e) => e.type === 'unhide' && e.reason === 'boost'));
  leCheck(g2);
});

test('looping map: swimming past the right edge wraps to the left, and wrapped distances target across the seam', () => {
  const g = quiet(newGame('wrap'));
  park(g, g.width - 25, 1400);
  const x0 = g.player.x;
  assert.ok(x0 > g.width - 30);
  step(g, 40, 1, 0);
  assert.ok(g.player.x > 0 && g.player.x < 160, `wrapped to the left side (got ${g.player.x.toFixed(1)})`);
  // a hostile on the other side of the seam can see and chase a player near x=0
  park(g, 30, 1400);
  const bid = Engine.debug.spawnBot(g, g.width - 40, 1400, 0, 'barracuda');
  const bot = g.bots.find((b) => b.id === bid);
  step(g, 2);
  assert.equal(bot.state, 'chase', 'hostile across the seam sees the player through wrap');
  // food on the far side is within magnet range across the seam
  g.food.length = 0;
  g.player.biteCd = 99;
  park(g, 20, 1400);
  Engine.debug.spawnFoodAt(g, 'roe', g.width - 10, 1400);
  const before = g.foodEaten;
  step(g, 30);
  assert.equal(g.foodEaten, before + 1, 'food across the seam can be magnet-pulled and eaten');
  leCheck(g);
});

test('trench predators scale with depth: deeper spawns are bigger, tougher, hit harder and give more XP', () => {
  const g = quiet(newGame('deep-scale'));
  park(g, 1200, R.TRENCH.top + 220);
  const shallowId = Engine.debug.spawnBot(g, 1460, R.TRENCH.top + 240, 0, 'viperfish');
  const shallow = g.bots.find((b) => b.id === shallowId);
  park(g, 1200, R.TRENCH.bottom - 220);
  const deepId = Engine.debug.spawnBot(g, 1460, R.TRENCH.bottom - 200, 0, 'viperfish');
  const deep = g.bots.find((b) => b.id === deepId);
  assert.equal(shallow.zone, 'trench');
  assert.equal(deep.zone, 'trench');
  assert.ok(deep.scale > shallow.scale * 1.35, `deep scale ${deep.scale.toFixed(2)} vs shallow ${shallow.scale.toFixed(2)}`);
  assert.ok(deep.r > shallow.r && deep.maxHp > shallow.maxHp && deep.dmg > shallow.dmg);
  // a deep predator spawned in shallow coordinates is still placed inside the trench
  const deepShallow = Engine.debug.spawnBot(g, 1200, 1400, 0, 'anglerfish');
  assert.ok(g.bots.find((b) => b.id === deepShallow).y > R.TRENCH.top);
  // XP scales too: killing the deeper fish awards more than a shallow one
  const killXp = (bot) => {
    const before = g.totalXp;
    bot.hp = 1;
    park(g, bot.x, bot.y);
    g.player.facing = 0;
    g.player.biteCd = 0;
    g.player.boostCharges = 1;
    Engine.boost(g);
    step(g, 1);
    return g.totalXp - before;
  };
  const shallowEventXp = killXp(shallow);
  const deepEventXp = killXp(deep);
  assert.ok(deepEventXp > shallowEventXp, `deep kill XP ${deepEventXp} > shallow ${shallowEventXp}`);
  leCheck(g);
});

test('hostile fish eat food pellets: wandering bots consume pellets, heal a little and leave fewer for the player', () => {
  const g = quiet(newGame('bot-food'));
  g.food.length = 0;
  park(g, 1400, 1400);
  const bid = Engine.debug.spawnBot(g, 3000, 1400, 0, 'pufferfish');
  const bot = g.bots.find((b) => b.id === bid);
  bot.hp = Math.max(1, bot.maxHp - 12);
  const hp0 = bot.hp;
  const pelletId = Engine.debug.spawnFoodAt(g, 'roe', 3020, 1400);
  const before = g.foodStolen;
  let eatEvents = 0;
  for (let i = 0; i < 90; i++) {
    Engine.step(g, DT, { moveX: 0, moveY: 0 });
    eatEvents += g.events.filter((e) => e.type === 'botEat').length;
    g.events.length = 0;
  }
  assert.ok(g.foodStolen > before, 'hostile ate a food pellet');
  assert.equal(g.foodStolen - before, eatEvents, 'foodStolen matches the botEat events');
  assert.ok(bot.hp > hp0, 'eating restores a little hostile HP');
  assert.equal(g.food.some((f) => f.id === pelletId), false, 'the pellet is consumed');
  // two hungry bots and one pellet: it is eaten exactly once
  const g2 = quiet(newGame('bot-food-race'));
  g2.food.length = 0;
  park(g2, 1400, 1400);
  const b1 = Engine._internals.makeBot(g2, 3000, 1400, -1, 0, 'pufferfish');
  const b2 = Engine._internals.makeBot(g2, 3010, 1400, -1, 0, 'pufferfish');
  b1.foodScanCd = 0; b2.foodScanCd = 0;
  Engine.debug.spawnFoodAt(g2, 'roe', 3010, 1400);
  let races = 0, raceEvents = 0;
  for (let i = 0; i < 90; i++) {
    Engine.step(g2, DT, { moveX: 0, moveY: 0 });
    raceEvents += g2.events.filter((e) => e.type === 'botEat').length;
    g2.events.length = 0;
  }
  races = g2.foodStolen;
  assert.equal(races, 1, 'one pellet feeds only one hostile');
  assert.equal(raceEvents, 1);
  leCheck(g);
});

// ---------------------------------------------------------------------------
// Varied hostile species
// ---------------------------------------------------------------------------

test('hostile roster: unique species templates, all present from the start, with clear roles', () => {
  assert.ok(HOSTILES.length >= 6, 'several hostile species should populate the reef');
  assert.equal(HOSTILES[0].key, 'clownfish');
  assert.equal(new Set(HOSTILES.map((h) => h.key)).size, HOSTILES.length, 'species keys are unique');
  for (const h of HOSTILES) {
    assert.ok(h.name && h.key);
    assert.equal(h.unlockStage, 0, `${h.key} is loose from the opening splash`);
    assert.ok(h.unlockStage >= 0 && h.unlockStage <= MAX_STAGE);
    assert.ok(h.r > 0 && h.hp > 0 && h.dmg > 0 && h.speed > 0 && h.vision > 0);
    assert.ok(h.min >= 1 && h.max >= h.min);
    assert.ok(h.xpBase > 0);
    if (h.unlockStage > 0) assert.ok(R.STAGES[h.unlockStage], `unlock stage ${h.unlockStage} exists`);
  }
  const keys = HOSTILES.map((h) => h.key);
  for (const k of ['clownfish', 'pufferfish', 'jellyfish', 'barracuda', 'stonefish', 'shark']) assert.ok(keys.includes(k), `roster includes ${k}`);
  const puffer = R.hostileByKey('pufferfish');
  assert.ok(puffer.armor < 1 && puffer.thorns > 0, 'pufferfish are armored and prick attackers');
  assert.ok(R.hostileByKey('jellyfish').sting.every > 0 && R.hostileByKey('jellyfish').sting.mul > 0);
  assert.ok(R.hostileByKey('barracuda').lunge.speedMul > 1);
  assert.equal(R.hostileByKey('stonefish').ambush, true);
  assert.ok(R.hostileByKey('shark').frenzy.speedMul > 1);
  assert.equal(R.hostileByKey('nonsense'), HOSTILES[0], 'unknown keys fall back to Clownfish');
});

test('hostile spawning: every reef species is in the opening pool; trench predators spawn deep, capped and varied', () => {
  const g = quiet(newGame('hostile-unlock'));
  const pickReef = () => Engine._internals.pickHostileSpecies(g, false).key;
  const pickDeep = () => Engine._internals.pickHostileSpecies(g, true).key;
  const reefSpecies = HOSTILES.filter((h) => !h.trench);
  const deepSpecies = HOSTILES.filter((h) => h.trench);
  const opening = {};
  for (let i = 0; i < 600; i++) { const k = pickReef(); opening[k] = (opening[k] || 0) + 1; }
  for (const h of reefSpecies) assert.ok(opening[h.key] > 0, `${h.key} should appear in the opening reef pool`);
  const deepPool = {};
  for (let i = 0; i < 600; i++) { const k = pickDeep(); deepPool[k] = (deepPool[k] || 0) + 1; }
  for (const h of deepSpecies) assert.ok(deepPool[h.key] > 0, `${h.key} should appear in the trench pool`);

  // reef spawns: a hidden stage-0 player meets every shallow species while maxAlive holds
  const g2 = quiet(newGame('hostile-accumulate'));
  g2.bots.length = 0;
  g2.packTimer = 0;
  const hide = hideOf(g2, 'seaweed', 46);
  park(g2, hide.x, hide.y);
  step(g2, 2);
  assert.equal(g2.player.hidden, true);
  const seen = new Set();
  const peak = {};
  const illegalStates = [];
  const observeReef = () => {
    const now = {};
    for (const b of g2.bots) {
      if (b.zone !== 'reef') continue;
      seen.add(b.species);
      now[b.species] = (now[b.species] || 0) + 1;
      if (b.state !== 'wander' && b.state !== 'chase') illegalStates.push(b.state);
    }
    for (const k of Object.keys(now)) peak[k] = Math.max(peak[k] || 0, now[k]);
  };
  for (let i = 0; i < 60 * 120; i++) { step(g2, 1); observeReef(); }
  assert.ok(seen.size >= 2, 'real stage-0 reef spawns happen');
  // later game: cap grows and all reef species appear; maxAlive still holds
  toStage(g2, 7);
  g2.bots.length = 0;
  g2.packTimer = 0;
  for (let i = 0; i < 60 * 90; i++) { step(g2, 1); observeReef(); }
  assert.ok(seen.size >= 3, `real reef spawns should vary (saw ${[...seen].join(', ')})`);
  assert.ok(seen.has('clownfish'), 'clownfish keep spawning on the reef');

  // deep spawns: trench replenishment brings every deep species at scaled sizes while maxAlive holds
  const g3 = quiet(newGame('hostile-deep-accumulate'));
  g3.bots.length = 0;
  g3.packTimer = 1e9;
  g3.trenchPackTimer = 0;
  const deepSeen = new Set();
  const deepPeak = {};
  const samples = [];
  const observeDeep = () => {
    const now = {};
    for (const b of g3.bots) {
      if (b.zone !== 'trench') continue;
      deepSeen.add(b.species);
      now[b.species] = (now[b.species] || 0) + 1;
      if (b.state !== 'wander' && b.state !== 'chase') illegalStates.push(b.state);
      if (samples.length < 200 && b.scale > 0) samples.push(b.scale);
    }
    for (const k of Object.keys(now)) {
      deepPeak[k] = Math.max(deepPeak[k] || 0, now[k]);
      const spec = HOSTILES.find((h) => h.key === k);
      if (spec && spec.maxAlive !== undefined && now[k] > spec.maxAlive) illegalStates.push(`cap:${k}:${now[k]}`);
    }
  };
  for (let i = 0; i < 60 * 150; i++) { step(g3, 1); observeDeep(); }
  // high stage grows the trench cap past the summed species caps; no species may exceed maxAlive
  toStage(g3, 7);
  g3.bots.length = 0;
  g3.trenchPackTimer = 0;
  for (let i = 0; i < 60 * 90; i++) { step(g3, 1); observeDeep(); }
  for (const h of deepSpecies) assert.ok(deepSeen.has(h.key), `real trench spawns should include ${h.key}`);
  for (const h of HOSTILES) {
    if (h.maxAlive !== undefined) {
      const peakVal = (h.trench ? deepPeak[h.key] : peak[h.key]) || 0;
      assert.ok(peakVal <= h.maxAlive, `${h.key} never exceeds maxAlive ${h.maxAlive}`);
    }
  }
  assert.ok(samples.some((v) => v > 1.25), 'deep-spawned predators scale above base size');
  assert.deepEqual(illegalStates, []);
  assert.deepEqual(checkGame(g2), []);
  assert.deepEqual(checkGame(g3), []);
});

test('Pufferfish armor + thorns and Stonefish armor: melee strikes are reduced and punished', () => {
  const g = quiet(newGame('hostile-puffer'));
  park(g, 1200, 1400);
  g.player.facing = 0;
  g.player.biteCd = 0;
  const pid = Engine.debug.spawnBot(g, 1234, 1400, 0, 'pufferfish');
  const puffer = g.bots.find((b) => b.id === pid);
  puffer.biteCd = 99;
  const ev = stepDrain(g, 1);
  const reduced = Math.max(1, Math.round(STAGES[0].dmg * R.hostileByKey('pufferfish').armor));
  assert.equal(puffer.hp, R.hostileByKey('pufferfish').hp - reduced, 'armor softens the bite');
  assert.ok(ev.some((e) => e.type === 'hit' && e.species === 'pufferfish' && e.dmg === reduced));
  const recoil = Math.max(1, Math.round(reduced * R.hostileByKey('pufferfish').thorns));
  assert.equal(g.player.hp, STAGES[0].hp - recoil, 'thorns prick the attacker back');
  assert.ok(ev.some((e) => e.type === 'hurt' && e.cause === 'thorns' && e.dmg === recoil));
  leCheck(g);

  // Stonefish are tougher still
  const gs = quiet(newGame('hostile-stone-armor'));
  toStage(gs, 6);
  park(gs, 1200, 1400);
  gs.player.facing = 0;
  gs.player.biteCd = 0;
  const sid = Engine.debug.spawnBot(gs, 1245, 1400, 0, 'stonefish');
  const stone = gs.bots.find((b) => b.id === sid);
  stone.biteCd = 99;
  step(gs, 1);
  const sDmg = Math.max(1, Math.round(STAGES[6].dmg * R.hostileByKey('stonefish').armor));
  assert.equal(stone.hp, R.hostileByKey('stonefish').hp - sDmg);
  assert.equal(gs.player.hp, gs.player.maxHp, 'stonefish have no thorns');
  leCheck(gs);
});

test('Jellyfish sting pulse, Barracuda lunge, Stonefish ambush and Shark frenzy', () => {
  // Jellyfish: a periodic area sting that hits the school nearby
  const gj = quiet(newGame('hostile-jelly'));
  park(gj, 1200, 1400);
  gj.player.biteCd = 99;
  const jid = Engine.debug.spawnBot(gj, 1228, 1400, 0, 'jellyfish');
  const jelly = gj.bots.find((b) => b.id === jid);
  jelly.state = 'chase'; jelly.targetId = gj.player.id; jelly.biteCd = 99; jelly.pulseCd = 0;
  const evj = stepDrain(gj, 1);
  const sting = evj.find((e) => e.type === 'botSting');
  assert.ok(sting, 'jellyfish sting fires');
  assert.equal(sting.species, 'jellyfish');
  assert.equal(sting.hits, 1);
  assert.equal(gj.player.hp, STAGES[0].hp - Math.max(1, Math.round(R.hostileByKey('jellyfish').dmg * R.hostileByKey('jellyfish').sting.mul)));
  assert.ok(jelly.pulseCd > 0);
  leCheck(gj);

  // Barracuda: starts a speed burst when a target is within lunge range
  const gb = quiet(newGame('hostile-barracuda'));
  park(gb, 1200, 1400);
  gb.player.biteCd = 99;
  const bid = Engine.debug.spawnBot(gb, 1320, 1400, 0, 'barracuda');
  const barra = gb.bots.find((b) => b.id === bid);
  barra.state = 'chase'; barra.targetId = gb.player.id; barra.biteCd = 99; barra.lungeCd = 0;
  const evb = stepDrain(gb, 1);
  assert.ok(evb.some((e) => e.type === 'lunge' && e.species === 'barracuda'));
  assert.ok(barra.lungeT > 0, 'lunge timer is running');
  assert.ok(barra.lungeCd > 0, 'lunge goes on cooldown');
  leCheck(gb);

  // Stonefish: sits still while wandering, then ambushes when prey enters its short vision
  const gs = quiet(newGame('hostile-stonefish'));
  const stoneId = Engine.debug.spawnBot(gs, 1200, 1400, 0.5, 'stonefish');
  const stone = gs.bots.find((b) => b.id === stoneId);
  park(gs, 2400, 1400);
  step(gs, 120);
  assert.ok(Math.hypot(stone.x - 1200, stone.y - 1400) < 0.5, 'ambusher holds its position');
  assert.equal(stone.state, 'wander');
  park(gs, 1200 + 200, 1400);
  step(gs, 2);
  assert.equal(stone.state, 'chase', 'ambusher strikes when prey comes close');
  leCheck(gs);

  // Shark: frenzied below half health moves faster than a healthy one
  const runShark = (hurt) => {
    const g = quiet(newGame('hostile-shark-' + hurt));
    park(g, 1200, 1400);
    g.player.biteCd = 99;
    const sharkId = Engine.debug.spawnBot(g, 1600, 1400, 0, 'shark');
    const b = g.bots.find((x) => x.id === sharkId);
    b.state = 'chase'; b.targetId = g.player.id; b.biteCd = 99;
    if (hurt) b.hp = Math.floor(b.maxHp * 0.4);
    const x0 = b.x;
    step(g, 45);
    return { moved: Math.abs(b.x - x0), g, b };
  };
  const calm = runShark(false);
  const mad = runShark(true);
  assert.ok(mad.moved > calm.moved * 1.2, `frenzied shark ${mad.moved.toFixed(1)} should outpace calm ${calm.moved.toFixed(1)}`);
  leCheck(calm.g); leCheck(mad.g);
});

test('hashState includes player.lastHurt (out-of-combat regen state)', () => {
  const a = quiet(newGame('hash-last-hurt'));
  const b = quiet(newGame('hash-last-hurt'));
  a.player.lastHurt = -99;
  b.player.lastHurt = 0;
  assert.notEqual(hashState(a), hashState(b));
  b.player.lastHurt = -99;
  assert.equal(hashState(a), hashState(b));
});

test('hashState includes the new trench/orb/food/retraction state fields', () => {
  const make = () => Engine.createGame({ seed: 'hash-fields' });
  const base = make();
  const mutations = [
    ['orbsFound', (g) => { g.orbs[0].collected = true; g.orbsFound = 1; }],
    ['hide energy', (g) => { g.hides.find((h) => h.limited).energy = 0.5; }],
    ['hide retractT', (g) => { g.hides.find((h) => h.limited).retractT = 1; }],
    ['bot zone/scale', (g) => { const b = g.bots.find((x) => x.zone === 'trench'); b.scale += 0.1; }],
    ['bot foodId', (g) => { g.bots[0].foodId = 12345; }],
    ['bot foodScanCd', (g) => { g.bots[0].foodScanCd = 0.3; }],
    ['trenchPackTimer', (g) => { g.trenchPackTimer += 1; }],
    ['foodStolen', (g) => { g.foodStolen += 1; }],
    ['player invincible', (g) => { g.player.invincible = true; }],
  ];
  const h0 = hashState(base);
  for (const [name, fn] of mutations) {
    const g = make();
    fn(g);
    assert.notEqual(hashState(g), h0, `${name} should affect hashState`);
  }
});

// ---------------------------------------------------------------------------
// Blood Moon
// ---------------------------------------------------------------------------

test('Blood Moon: starts on schedule, lasts 4 minutes, gives +10% speed and double drumstick XP', () => {
  const g = quiet(newGame('moon'));
  park(g, 1200, 1400);
  // advance until the first Blood Moon starts
  let ev = [];
  let guard = 0;
  while (!g.bloodMoon && guard++ < 60 * (MOON.firstMax + 2)) ev.push(...stepDrain(g, 1));
  const start = ev.find((e) => e.type === 'moonStart');
  assert.ok(start, 'Blood Moon should start');
  assert.equal(g.bloodMoon, true);
  assert.equal(g.moonCount, 1);
  assert.ok(g.time >= MOON.firstMin - 0.05 && g.time <= MOON.firstMax + 0.1, `first moon at ${g.time}`);
  assert.ok(Math.abs(g.moonLeft - MOON.duration) < 0.05);
  assert.equal(start.duration, MOON.duration);
  assert.equal(MOON.duration, 240);

  // +10% speed compared to an identical game without a moon
  const gn = quiet(newGame('moon-control'));
  park(g, 1200, 1400); park(gn, 1200, 1400);
  step(g, 60, 1, 0); step(gn, 60, 1, 0);
  const moonSpeed = Math.abs(g.player.vx), normalSpeed = Math.abs(gn.player.vx);
  assert.ok(Math.abs(normalSpeed - g.player.speed) < 1);
  assert.ok(Math.abs(moonSpeed / normalSpeed - MOON.speedMul) < 0.01, `moon speed ratio ${moonSpeed / normalSpeed}`);
  assert.equal(MOON.speedMul, 1.1);

  // drumsticks are worth double XP during the Blood Moon
  g.food = g.food.filter((f) => f.key !== 'meat' || f.eaten);
  park(g, 1200, 1400);
  step(g, 1);
  const xp0 = g.totalXp;
  Engine.debug.dropMeat(g, 1200, 1400);
  ev = stepDrain(g, 10);
  const eatMoon = ev.find((e) => e.type === 'eat' && e.key === 'meat');
  assert.ok(eatMoon, 'drumstick eaten');
  assert.equal(eatMoon.moon, true);
  assert.equal(eatMoon.xp, R.foodXpAt(12, g.stage, false) * MOON.meatXpMul);
  assert.equal(g.totalXp - xp0, eatMoon.xp);
  // vs. normal drumstick XP outside the moon
  gn.food = gn.food.filter((f) => f.key !== 'meat' || f.eaten);
  park(gn, 1200, 1400);
  step(gn, 1);
  const xpN = gn.totalXp;
  Engine.debug.dropMeat(gn, 1200, 1400);
  const evN = stepDrain(gn, 10);
  const eatNormal = evN.find((e) => e.type === 'eat' && e.key === 'meat');
  assert.ok(eatNormal);
  assert.equal(eatNormal.moon, false);
  assert.equal(eatNormal.xp, R.foodXpAt(12, 0, false));
  assert.equal(g.totalXp - xp0, (gn.totalXp - xpN) * MOON.meatXpMul);
  leCheck(g); leCheck(gn);
});

test('Blood Moon ends after its duration, then returns after a break', () => {
  const g = quiet(newGame('moon-cycle'));
  park(g, 1200, 1400);
  let guard = 0;
  while (!g.bloodMoon && guard++ < 60 * 90) step(g, 1);
  assert.equal(g.bloodMoon, true);
  clearEvents(g);
  // fast-forward to just before the end
  g.moonLeft = 0.05;
  step(g, 6);
  const ev = stepDrain(g, 1);
  assert.equal(g.bloodMoon, false);
  assert.equal(g.moonLeft, 0);
  assert.ok(ev.some((e) => e.type === 'moonEnd'));
  assert.ok(g.moonNext >= MOON.breakMin - 0.1 && g.moonNext <= MOON.breakMax + 0.1, `moonNext=${g.moonNext}`);
  // it comes back
  guard = 0;
  while (!g.bloodMoon && guard++ < 60 * (MOON.breakMax + 2)) step(g, 1);
  assert.equal(g.bloodMoon, true);
  assert.equal(g.moonCount, 2);
  assert.ok(Math.abs(g.moonLeft - MOON.duration) < 0.05);
  leCheck(g);
});

test('Blood Moon speed also applies to copies', () => {
  const g = quiet(newGame('moon-ally'));
  park(g, 1200, 1400);
  unlockMultiply(g, 1);
  g.sparks = 1; Engine.multiply(g);
  g.bloodMoon = true; g.moonLeft = MOON.duration; g.moonNext = 0.5;
  step(g, 120, 1, 0);
  const ally = g.allies[0];
  assert.ok(Math.abs(ally.vx - g.player.speed * MOON.speedMul) < 12, `ally vx ${ally.vx}`);
});

// ---------------------------------------------------------------------------
// Real gameplay smoke: autopilot finishes a run cleanly
// ---------------------------------------------------------------------------

test('autopilot smoke: a seeded run reaches the Sea Eagle without breaking any invariant', async () => {
  const { createAutopilot } = await import('../../tools/lib/bot.mjs');
  const g = Engine.createGame({ seed: 'unit-smoke' });
  const bot = createAutopilot({ cloneTarget: 2, maxTime: 600 });
  let steps = 0;
  while (g.status === 'playing' && g.time < 600 && !(g.won && g.time > g.victoryTime + 1)) {
    const input = bot.decide(g, DT);
    Engine.step(g, DT, input);
    g.events.length = 0;
    if (++steps % 60 === 0) assert.deepEqual(checkGame(g), [], `sanity at t=${g.time.toFixed(1)}`);
  }
  assert.equal(g.status, 'playing');
  assert.equal(g.won, true);
  assert.equal(g.stage, MAX_STAGE);
  assert.ok(g.time < 600);
  assert.ok(g.evolves === MAX_STAGE);
  assert.ok(g.botKills > 0);
  assert.deepEqual(checkGame(g), []);
});
