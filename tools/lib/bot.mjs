/**
 * Reefborn — deterministic autopilot used by tools/simulate.mjs and tools/probe.mjs.
 *
 * The autopilot only produces player inputs and calls Engine.evolve / Engine.multiply /
 * Engine.boost — exactly what a human can do — so simulations exercise the real rules.
 * It is not part of the shipped game.
 *
 * Behaviour:
 *   - Evolves first whenever it can: evolving scatters every helper, so building copies before
 *     a stage-up would waste Sparks. Once at max stage it builds up to `cloneTarget` copies
 *     (plans still differ for the post-victory school).
 *   - Eats the most valuable nearby food (sky motes only while flying).
 *   - Uses Boost when any hostile is in strike range.
 *   - Retreats to an anemone to recover when hurt, stays hidden until healed.
 *   - Air-breathers surface (Beluga) or take off into the sky (Flying Fish, Sea Eagle) when
 *     oxygen runs low; winged autopilots eat Sky Motes while their air refills, then dive again.
 */
import { R, Engine, STAGES, MAX_STAGE, MAX_SCHOOL, BOT, WATER } from './load-engine.mjs';

export const BOT_VERSION = 'reefbot-1';

function norm(x, y) {
  const l = Math.hypot(x, y);
  if (l < 1e-6) return { moveX: 0, moveY: 0 };
  return { moveX: x / l, moveY: y / l };
}

export function createAutopilot(opts = {}) {
  const cloneTarget = Math.max(0, Math.min(MAX_SCHOOL, opts.cloneTarget === undefined ? 2 : opts.cloneTarget | 0));
  const useHides = opts.useHides !== false;
  const useBoost = opts.useBoost !== false;
  const useSky = opts.useSky !== false;

  function spendSparks(g) {
    let guard = 0;
    while (g.sparks > 0 && guard++ < 16) {
      let res;
      if (g.stage < MAX_STAGE) {
        // Evolving scatters the whole school, so no point multiplying before a stage-up.
        res = Engine.evolve(g);
      } else if (g.allies.length < cloneTarget && g.allies.length < g.orbsFound && g.allies.length < MAX_SCHOOL) {
        res = Engine.multiply(g);
      } else break;
      if (!res.ok) break;
    }
  }

  function wrapDX(g, dx) {
    const W = g.width;
    dx = ((dx % W) + W) % W;
    if (dx > W / 2) dx -= W;
    return dx;
  }
  const wdist = (g, ax, ay, bx, by) => Math.hypot(wrapDX(g, ax - bx), ay - by);

  function moveToward(g, p, tx, ty, scale) {
    const dx = wrapDX(g, tx - p.x), dy = ty - p.y;
    const d = Math.hypot(dx, dy);
    if (d < 14) return { moveX: 0, moveY: 0 };
    const m = Math.min(1, d / 40) * (scale === undefined ? 1 : scale);
    return { moveX: (dx / d) * m, moveY: (dy / d) * m };
  }

  function nearestHide(g, p) {
    let best = null, bd = Infinity;
    for (const h of g.hides) {
      if (p.r > h.maxR) continue;
      if (h.limited && (h.retractT > 0 || h.energy <= 0.35)) continue;
      const d = wdist(g, h.x, h.y, p.x, p.y);
      if (d < bd) { bd = d; best = h; }
    }
    return best ? { h: best, d: bd } : null;
  }

  function nearestAirPocket(g, p) {
    let best = null, bd = Infinity;
    const rangeMul = R.TRENCH.airPocketRangeMul;
    for (const h of g.hides) {
      if (!h.limited || h.retractT > 0 || h.energy <= 0) continue;
      const d = wdist(g, h.x, h.y, p.x, p.y);
      if (d < bd) { bd = d; best = h; }
    }
    if (!best) return null;
    const inside = bd <= best.r * rangeMul;
    return { h: best, d: bd, inside };
  }

  function nearestOrb(g, p) {
    let best = null, bestScore = Infinity;
    for (const o of g.orbs) {
      if (o.collected) continue;
      const d = wdist(g, o.x, o.y, p.x, p.y);
      const depth = Math.max(0, o.y - R.TRENCH.top);
      const score = d + depth * 2.2;
      if (score < bestScore) { bestScore = score; best = o; }
    }
    return best ? { o: best, d: wdist(g, best.x, best.y, p.x, p.y) } : null;
  }

  function bestFood(g, p, airMode, maxDist) {
    let best = null, bestScore = 0;
    for (const f of g.food) {
      if (f.eaten) continue;
      if (!!f.air !== airMode) continue;
      const d = wdist(g, f.x, f.y, p.x, p.y);
      if (d > maxDist) continue;
      const type = R.FOOD.types.find((t) => t.key === f.key);
      if (!type) continue;
      let value = R.foodXpAt(type.xp, p.stage, false);
      if (airMode) value *= 1.25;
      if (f.key === 'meat') value *= 1.15;
      const score = value / (d + 70);
      if (score > bestScore) { bestScore = score; best = f; }
    }
    // Land-walkers also consider ripe island fruit (which also counts as a rest stop).
    const st = STAGES[p.stage];
    if (st.walks) {
      for (const f of g.fruits) {
        if (f.eaten || f.state === 'falling') continue;
        const d = wdist(g, f.x, f.y, p.x, p.y);
        if (d > maxDist + 400) continue;
        const value = R.foodXpAt(R.FRUIT.xp, p.stage, false) * 1.35;
        const score = value / (d + 70);
        if (score > bestScore) { bestScore = score; best = f; }
      }
    }
    return best;
  }

  /** Nearest hostile that is actively chasing, with its distance (b null if none). */
  function nearestChaser(g, p) {
    let best = null, bd = Infinity;
    for (const b of g.bots) {
      if (b.state !== 'chase' || b.stunT > 0) continue;
      const d = wdist(g, b.x, b.y, p.x, p.y);
      if (d < bd) { bd = d; best = b; }
    }
    return { b: best, d: bd };
  }

  function decide(g) {
    spendSparks(g);
    const p = g.player;
    const st = STAGES[p.stage];
    const t = g.time;
    const hpRatio = p.hp / p.maxHp;
    const maxO2 = st.breathes ? st.oxygen : 0;

    // --- threats & boost ---
    let nearThreat = 0, fleeX = 0, fleeY = 0, closestBot = null, closestD = Infinity;
    for (const b of g.bots) {
      const dx = wrapDX(g, b.x - p.x), dy = b.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < closestD) { closestD = d; closestBot = b; }
      if (b.state === 'chase' && d < 380) {
        nearThreat++;
        const w = 1 / Math.max(70, d);
        fleeX -= (dx / d) * w;
        fleeY -= (dy / d) * w;
      }
    }
    if (useBoost && p.boostCharges > 0 && !p.airborne && !p.hidden && closestBot && closestD < p.r * st.reach * 1.3 + closestBot.r + 14) {
      Engine.boost(g);
    }

    const airOk = !st.breathes || p.oxygen > maxO2 * 0.45 || p.atSurface || p.airborne;

    // --- if hidden: stay while recovering, otherwise step out ---
    if (p.hidden) {
      const curHide = g.hides.find((x) => x.id === g.hideSpotId) || g.hides[0];
      const limitedOut = curHide.limited && (curHide.energy < 0.35 || curHide.retractT > 0);
      const needRecover = hpRatio < 0.45 && airOk && !limitedOut;
      const needAir = st.breathes && p.oxygen < maxO2 * 0.4 && !p.atSurface;
      // If a chaser comes too close to the hiding spot, burst out with an ambush Boost.
      const chaseNear = nearestChaser(g, p);
      if (useBoost && p.boostCharges > 0 && chaseNear.b && chaseNear.d < p.r * st.reach * 1.25 + chaseNear.b.r + 18) {
        Engine.boost(g);
      }
      if (needRecover && !needAir) return { moveX: 0, moveY: 0 };
      const dir = wrapDX(g, p.x - curHide.x) >= 0 ? 1 : -1;
      return moveToward(g, p, curHide.x + dir * (curHide.r + p.r + 90), curHide.y, 1);
    }

    // --- oxygen management ---
    if (st.breathes && !p.airborne) {
      const pocket = nearestAirPocket(g, p);
      const lowAir = p.oxygen < maxO2 * 0.32;
      if (pocket && pocket.inside && p.oxygen < maxO2 * 0.86) {
        return moveToward(g, p, pocket.h.x, pocket.h.y, 0.5);
      }
      if (lowAir && !p.atSurface) {
        const surfaceY = st.canFly ? R.WORLD.skyH - 130 : R.WATER.top + p.r + 34;
        const surfaceDist = Math.max(0, p.y - surfaceY);
        if (p.y > R.TRENCH.top && pocket && pocket.d < surfaceDist) return moveToward(g, p, pocket.h.x, pocket.h.y, 1);
        return moveToward(g, p, p.x, surfaceY, 1);
      }
      if (p.atSurface && p.oxygen < maxO2 * 0.86) {
        if (st.canFly && useSky) {
          const m = bestFood(g, p, true, 700);
          if (m) return moveToward(g, p, m.x, m.y, 1);
          return moveToward(g, p, p.x + 50 * Math.sin(t * 0.6), R.WORLD.skyH - 130, 0.7);
        }
        // Beluga hanging at the surface for air: nibble nearby surface food, drift gently
        const f = bestFood(g, p, false, 300);
        if (f && p.oxygen > maxO2 * 0.5) return moveToward(g, p, f.x, f.y, 0.9);
        return moveToward(g, p, p.x + 40 * Math.sin(t * 0.5), R.WATER.top + p.r + 32, 0.5);
      }
    }

    // --- winged autopilot while flying ---
    if (st.canFly && useSky && p.airborne) {
      if (p.oxygen < maxO2 * 0.95 || hpRatio < 0.5) {
        const m = bestFood(g, p, true, 700);
        if (m) return moveToward(g, p, m.x, m.y, 1);
        return moveToward(g, p, p.x + 60 * Math.sin(t * 0.55), R.WORLD.skyH - 130, 0.55);
      }
      // topped up: dive for water snacks and clownfish
      const m = bestFood(g, p, false, 1200);
      if (m) return moveToward(g, p, m.x, Math.max(m.y, R.WATER.top + p.r + 70), 1);
      return moveToward(g, p, p.x + 40 * Math.sin(t * 0.5), R.WATER.top + 340, 0.85);
    }

    // --- retreat to a nearby safe zone when hurt ---
    const needRecover = hpRatio < 0.45 && p.hp < p.maxHp - 1 && airOk;
    if (useHides && needRecover && nearThreat > 0) {
      const h = nearestHide(g, p);
      if (h && h.d < 620) return moveToward(g, p, h.h.x, h.h.y, 1);
    }

    // --- glowing-orb seeking (once the school plans want copies) ---
    if (cloneTarget > 0 && g.orbsFound < cloneTarget && p.stage >= 9 && hpRatio > 0.65) {
      const goal = nearestOrb(g, p);
      if (goal && (nearThreat === 0 || goal.d < 900)) return moveToward(g, p, goal.o.x, goal.o.y, 1);
    }
    // Don't linger in the deep trench without a goal: head back up to the reef.
    if (p.y > R.TRENCH.top - 40) return moveToward(g, p, p.x, R.TRENCH.top - 170, 1);

    // --- food seeking ---
    const airMode = !!p.airborne;
    const food = bestFood(g, p, airMode, 1300);
    let tx, ty;
    if (food) {
      tx = food.x; ty = food.y;
    } else if (g.hides.length && useHides) {
      // sweep around an anemone (there is usually food nearby)
      const h = nearestHide(g, p);
      const a = t * 0.6;
      tx = h.h.x + Math.cos(a) * 220;
      ty = h.h.y + Math.sin(a) * 120;
    } else {
      tx = WATER.cx + Math.cos(t * 0.25) * 520;
      ty = WATER.cy + Math.sin(t * 0.25) * 420;
    }
    let mx = wrapDX(g, tx - p.x), my = ty - p.y;
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml; my /= ml;

    const fleeMag = Math.hypot(fleeX, fleeY);
    if (fleeMag > 1e-4) {
      if (hpRatio < 0.5 || nearThreat >= 4) {
        // kite away, still drifting toward snacks
        mx = (fleeX / fleeMag) * 0.82 + mx * 0.18;
        my = (fleeY / fleeMag) * 0.82 + my * 0.18;
      } else if (nearThreat >= 2) {
        mx -= (fleeX / fleeMag) * 0.22;
        my -= (fleeY / fleeMag) * 0.22;
      }
    }
    return norm(mx, my);
  }

  return { version: BOT_VERSION, decide, cloneTarget };
}
