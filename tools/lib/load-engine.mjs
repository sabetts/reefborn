/**
 * Load Reefborn's browser-safe engine sources into Node.
 *
 * config.js, rng.js and engine.js are plain IIFEs attached to globalThis.Reefborn,
 * so importing them for side effects gives Node the exact same rules the shipped
 * dist/index.html runs. No duplicate logic, no build step needed for tools/tests.
 */
import '../../src/js/config.js';
import '../../src/js/rng.js';
import '../../src/js/engine.js';

export const Reefborn = globalThis.Reefborn;
export const R = Reefborn;
export const Engine = Reefborn.Engine;
export const STAGES = Reefborn.STAGES;
export const MAX_STAGE = Reefborn.MAX_STAGE;
export const MAX_SCHOOL = Reefborn.MAX_SCHOOL;
export const XP_PER_SPARK = Reefborn.XP_PER_SPARK;
export const BOT = Reefborn.BOT;
export const HOSTILES = Reefborn.HOSTILES;
export const FOOD = Reefborn.FOOD;
export const HIDE = Reefborn.HIDE;
export const BOOST = Reefborn.BOOST;
export const OXYGEN = Reefborn.OXYGEN;
export const WATER = Reefborn.WATER;
export const MEAT = Reefborn.MEAT;
export const MOON = Reefborn.MOON;
export const WORLD = Reefborn.WORLD;
export const FIXED_DT = Reefborn.FIXED_DT;

/** Stable 53-bit string hash (cyrb53) for replay/determinism checks. */
export function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * Hash the complete gameplay state (everything that can affect future steps).
 * Events are excluded because callers may drain them at different times.
 */
export function hashState(g) {
  const bots = g.bots.map((b) => [b.id, b.species, b.zone || 'reef', r4(b.scale || 1), r4(b.x), r4(b.y), r4(b.vx), r4(b.vy), r4(b.facing), r4(b.hp), b.state, b.targetId, b.foodId || 0, r4(b.foodScanCd || 0), r4(b.biteCd), r4(b.alertT), r4(b.wanderAngle), r4(b.wanderT),
    r4(b.poisonT), r4(b.poisonDps), r4(b.poisonAcc), b.poisonSrcId, r4(b.stunT), r4(b.pulseCd), r4(b.lungeCd), r4(b.lungeT)]);
  const allies = g.allies.map((a) => [a.id, r4(a.x), r4(a.y), r4(a.vx), r4(a.vy), r4(a.facing), r4(a.hp), r4(a.maxHp), a.stage, r4(a.biteCd), r4(a.pulseCd), a.onLand ? 1 : 0]);
  const food = g.food.map((f) => [f.id, f.key, f.air ? 1 : 0, r4(f.x), r4(f.y), r4(f.vx), r4(f.vy), r4(f.ttl || 0)]);
  const hides = g.hides.map((h) => [h.id, h.kind, r4(h.x), r4(h.y), r4(h.r), r4(h.maxR), r4(h.limited ? (h.energy || 0) : 1), r4(h.retractT || 0)]);
  const orbs = g.orbs.map((o) => [o.id, r4(o.x), r4(o.y), o.collected ? 1 : 0]);
  const islands = g.islands.map((i) => [i.id, r4(i.x), r4(i.y), r4(i.r)]);
  const plants = g.plants.map((p) => [p.id, p.islandId, p.kind, r4(p.x), r4(p.y), r4(p.sorter || 0), r4(p.timer), p.fruitId]);
  const fruits = g.fruits.map((f) => [f.id, f.plantId, f.state, r4(f.x), r4(f.y), r4(f.t)]);
  const p = g.player;
  return cyrb53(JSON.stringify({
    t: r4(g.time), rng: g.rngState, status: g.status, overReason: g.overReason, won: g.won, vt: g.victoryTime, nextId: g.nextId,
    stage: g.stage, xp: g.xp, xpMax: g.xpMax, sparks: g.sparks, sparksEarned: g.sparksEarned, totalXp: g.totalXp,
    foodEaten: g.foodEaten, fruitEaten: g.fruitEaten, botKills: g.botKills, clonesMade: g.clonesMade, evolves: g.evolves, alliesLost: g.alliesLost,
    boosts: g.boosts, ambushes: g.ambushes, damageTaken: r4(g.damageTaken),
    foodStolen: g.foodStolen || 0, orbsFound: g.orbsFound || 0,
    bloodMoon: g.bloodMoon, moonLeft: r4(g.moonLeft), moonNext: r4(g.moonNext), moonCount: g.moonCount,
    hideSpotId: g.hideSpotId, insideHideId: g.insideHideId, hideSuppressed: g.hideSuppressed, lastTooBigSpot: g.lastTooBigSpot,
    breathWarned: g.breathWarned, drownWarned: g.drownWarned, drowning: g.drowning, drownAcc: r4(g.drownAcc),
    lastMoveX: r4(g.lastMoveX), lastMoveY: r4(g.lastMoveY),
    packTimer: r4(g.packTimer), trenchPackTimer: r4(g.trenchPackTimer), foodBudget: r4(g.foodBudget), packsSpawned: g.packsSpawned, nextPackId: g.nextPackId,
    p: [p.id, r4(p.x), r4(p.y), r4(p.vx), r4(p.vy), r4(p.facing), r4(p.hp), r4(p.maxHp), p.stage, r4(p.biteCd), r4(p.pulseCd),
      r4(p.boostT), r4(p.boostCd), p.boostCharges, r4(p.boostDx), r4(p.boostDy), r4(p.oxygen), p.hidden ? 1 : 0, p.airborne ? 1 : 0, p.atSurface ? 1 : 0, p.onLand ? 1 : 0, p.invincible ? 1 : 0, r4(p.lastHurt)],
    hides, orbs, islands, plants, fruits, bots, allies, food,
  }));
}

function r4(n) {
  return Math.round(n * 10000) / 10000;
}

/** Drain events into a type->count histogram (used by tools that don't need payloads). */
export function drainEvents(g) {
  const out = [];
  if (g.events.length) {
    out.push(...g.events);
    g.events.length = 0;
  }
  return out;
}
