/**
 * Reefborn — gameplay invariant checks shared by the simulator, the probe tool
 * and future test tooling. Returns a list of human-readable problems (empty = ok).
 */
import { R } from './load-engine.mjs';

export function checkGame(g) {
  const problems = [];
  const bad = (m) => { if (problems.length < 30) problems.push(m); };
  const fin = Number.isFinite;
  const W = g.width, H = g.height, pad = R.WORLD.pad;
  const p = g.player;
  if (!p) return ['missing player'];
  const st = R.STAGES[g.stage];
  if (!st) { bad(`invalid stage ${g.stage}`); return problems; }

  // Engine marks onLand when the center is at least 6px inside the shore (radius - 6); allow a small tolerance.
  const LAND_IN = 6;
  const onLandByRule = (e) => {
    for (const isl of g.islands) if (Math.hypot(e.x - isl.x, e.y - isl.y) <= isl.r - LAND_IN) return isl;
    return null;
  };

  // --- player ---
  if (!fin(p.x) || !fin(p.y) || !fin(p.vx) || !fin(p.vy) || !fin(p.facing)) bad('player non-finite position/velocity/facing');
  if (p.x < pad + p.r - 0.01 || p.x > W - pad - p.r + 0.01) bad(`player x out of bounds ${p.x.toFixed(1)}`);
  const top = R.topFor(p);
  if (p.y < top - 0.01 || p.y > H - pad - p.r + 0.01) bad(`player y out of bounds ${p.y.toFixed(1)} (top ${top})`);
  if (p.hp < -0.001 || p.hp > p.maxHp + 0.001) bad(`player hp out of range ${p.hp.toFixed(2)}/${p.maxHp}`);
  if (g.status === 'over' && p.hp !== 0) bad('defeated player should have 0 hp');
  if (g.status !== 'over' && p.hp <= 0) bad('active player should have positive hp');
  if (p.stage !== g.stage) bad('player stage mismatch');
  if (p.r !== st.r) bad('player radius mismatch');
  if (p.maxHp !== st.hp) bad('player maxHp mismatch');
  if (p.speed !== st.speed || p.dmg !== st.dmg) bad('player stats mismatch');

  // --- land ---
  const pIsl = onLandByRule(p);
  if (p.onLand) {
    if (!st.walks) bad('non-walking stage is on land');
    let close = false;
    for (const isl of g.islands) if (Math.hypot(p.x - isl.x, p.y - isl.y) <= isl.r - LAND_IN + 0.75) close = true;
    if (!close) bad('player marked onLand but not inside an island');
  } else if (st.walks && pIsl) {
    bad('land-walker inside an island but onLand is false');
  }
  if (!st.walks) {
    for (const isl of g.islands) {
      const d = Math.hypot(p.x - isl.x, p.y - isl.y);
      if (d < isl.r + p.r * 0.5 - 1.5) bad(`non-walking player inside island shore (${d.toFixed(1)} < ${(isl.r + p.r * 0.5).toFixed(1)})`);
    }
  }

  // --- oxygen ---
  if (st.breathes) {
    if (!(p.oxygen >= -0.001 && p.oxygen <= st.oxygen + 0.01)) bad(`oxygen out of range ${p.oxygen.toFixed(2)}/${st.oxygen}`);
    const canBreathe = R.isAirborne(p) || p.onLand || p.y - p.r <= R.WATER.top + R.WORLD.breathBand;
    if (p.oxygen <= 0 && g.status === 'playing' && !canBreathe && !p.invincible && !g.drowning) bad('zero oxygen underwater should be drowning');
    if (canBreathe && g.drowning) bad('drowning while at air');
    if (p.atSurface !== canBreathe) bad('atSurface flag mismatch');
  } else if (p.oxygen !== 0) {
    bad('non-breathing stage has oxygen');
  }
  if (p.airborne && !st.canFly) bad('non-flying stage airborne');
  if (p.airborne !== R.isAirborne(p)) bad('airborne flag mismatch');
  if (p.onLand && p.airborne) bad('player both on land and airborne');

  // --- hiding ---
  if (p.hidden) {
    const h = g.hides.find((x) => x.id === g.hideSpotId);
    if (!h) bad('hidden player has no matching hide spot');
    else {
      if (Math.hypot(p.x - h.x, p.y - h.y) > h.r + R.HIDE.exitPad + 2) bad('hidden player too far outside its hiding spot');
      if (p.r > h.maxR + 0.01) bad(`hidden player too big for spot (${p.r} > ${h.maxR})`);
    }
    if (p.onLand) bad('player hidden while on land');
  } else if (g.hideSpotId !== 0) {
    bad('unhidden player still has hideSpotId');
  }
  if (g.insideHideId !== 0) {
    const h = g.hides.find((x) => x.id === g.insideHideId);
    if (!h) bad('insideHideId points at a missing spot');
    else if (Math.hypot(p.x - h.x, p.y - h.y) > h.r + R.HIDE.exitPad + 2) bad('insideHideId set but player outside that spot');
  }
  if (!Number.isInteger(p.boostCharges) || p.boostCharges < 0 || p.boostCharges > R.BOOST.maxCharges) bad(`boostCharges out of range ${p.boostCharges}`);
  if (p.boostCd < -0.001 || p.boostCd > R.boostCooldown(st) + 0.001) bad(`boostCd out of range ${p.boostCd}`);
  if (p.boostCharges === R.BOOST.maxCharges && p.boostCd !== 0) bad(`full boost bank should not be recharging (boostCd ${p.boostCd})`);
  if (p.boostT < -0.001 || p.boostT > R.BOOST.dashTime + 0.001) bad(`boostT out of range ${p.boostT}`);

  // --- xp / sparks / stages ---
  if (g.sparks < 0) bad('negative sparks');
  if (!(g.xp >= 0 && g.xp < g.xpMax)) bad(`xp out of range ${g.xp}/${g.xpMax}`);
  if (g.xpMax !== R.XP_PER_SPARK[g.stage]) bad('xpMax mismatch');
  if (g.won !== (g.stage === R.MAX_STAGE)) bad('won flag mismatch');
  if (g.stage === R.MAX_STAGE && g.victoryTime === null) bad('won game missing victoryTime');
  if (g.stage < R.MAX_STAGE && g.victoryTime !== null) bad('victoryTime set before final stage');

  // --- islands ---
  if (g.islands.length !== R.ISLAND.count) bad(`island count ${g.islands.length}`);
  for (let i = 0; i < g.islands.length; i++) {
    const isl = g.islands[i];
    if (!fin(isl.x) || !fin(isl.y)) bad('island non-finite');
    if (isl.y < R.WATER.top || isl.y > H) bad('island outside water');
    if (isl.r !== R.ISLAND.radius) bad('island radius mismatch');
    for (let j = i + 1; j < g.islands.length; j++) {
      if (Math.hypot(isl.x - g.islands[j].x, isl.y - g.islands[j].y) < R.ISLAND.minSpacing * 0.6) bad('islands too close together');
    }
    const trees = g.plants.filter((pl) => pl.islandId === isl.id && pl.kind === 'tree').length;
    const bushes = g.plants.filter((pl) => pl.islandId === isl.id && pl.kind === 'bush').length;
    if (trees !== 2 || bushes !== 1) bad(`island ${isl.id} has ${trees} trees and ${bushes} bushes (expected 2 and 1)`);
  }

  // --- plants ---
  if (g.plants.length !== R.ISLAND.count * 3) bad(`plant count ${g.plants.length}`);
  for (const pl of g.plants) {
    const isl = g.islands.find((i) => i.id === pl.islandId);
    if (!isl) { bad('plant without island'); continue; }
    if (pl.kind !== 'tree' && pl.kind !== 'bush') bad(`plant bad kind ${pl.kind}`);
    if (!fin(pl.x) || !fin(pl.y)) bad('plant non-finite');
    if (Math.hypot(pl.x - isl.x, pl.y - isl.y) > isl.r - 10) bad('plant outside its island');
    if (!(pl.timer >= -0.001 && pl.timer <= R.FRUIT.produceEvery + 0.001)) bad(`plant timer out of range ${pl.timer}`);
  }

  // --- fruit ---
  const fruitByPlant = new Map();
  for (const f of g.fruits) {
    const pl = g.plants.find((x) => x.id === f.plantId);
    if (!pl) { bad('fruit without plant'); continue; }
    if (fruitByPlant.has(f.plantId)) bad('plant has more than one fruit');
    fruitByPlant.set(f.plantId, f);
    if (f.state !== 'held' && f.state !== 'falling' && f.state !== 'ground') bad(`fruit bad state ${f.state}`);
    if (!fin(f.x) || !fin(f.y)) bad('fruit non-finite');
    const isl = g.islands.find((i) => i.id === f.islandId);
    if (!isl) bad('fruit without island');
    else if (Math.hypot(f.x - isl.x, f.y - isl.y) > isl.r + 0.5) bad('fruit outside its island');
    if (f.islandId !== pl.islandId) bad('fruit island mismatch');
    if (!(f.t >= -0.001 && f.t <= R.FRUIT.fallTime + 0.01)) bad(`fruit fall timer out of range ${f.t}`);
    if (f.state === 'falling' && f.t >= R.FRUIT.fallTime + 0.001) bad('falling fruit never landed');
    if (f.eaten) bad('eaten fruit not cleaned up');
  }

  // --- hiding spots ---
  if (g.hides.length !== R.HIDE.count) bad(`hide count ${g.hides.length}`);
  const groupSum = R.HIDE.groups.reduce((a, gr) => a + gr.count, 0);
  if (groupSum !== R.HIDE.count) bad('hide groups do not sum to count');
  const kindCount = { seaweed: 0, anemone: 0 };
  for (const h of g.hides) {
    if (!fin(h.x) || !fin(h.y)) bad('hide spot non-finite');
    if (h.y < R.WATER.top || h.y > H) bad('hide spot outside water');
    if (h.kind !== 'seaweed' && h.kind !== 'anemone') bad(`hide spot bad kind ${h.kind}`);
    else kindCount[h.kind]++;
    const grp = R.HIDE.groups.find((x) => x.kind === h.kind && x.r === h.r && x.maxR === h.maxR);
    if (!grp) bad(`hide spot matches no group (${h.kind} r=${h.r} maxR=${h.maxR})`);
    for (const isl of g.islands) {
      if (Math.hypot(h.x - isl.x, h.y - isl.y) < isl.r + h.r - 0.5) bad('hide spot overlaps an island');
    }
  }
  if (kindCount.seaweed < 3) bad(`fewer than 3 seaweed patches (${kindCount.seaweed})`);

  // --- allies ---
  if (g.allies.length > R.MAX_SCHOOL) bad('too many allies');
  const allyHp = R.allyMaxHp(st), allyDmg = R.allyDmg(st);
  for (const a of g.allies) {
    if (a.stage !== g.stage) bad('ally stage mismatch');
    if (!fin(a.x) || !fin(a.y) || !fin(a.vx) || !fin(a.vy)) bad('ally non-finite');
    if (a.x < pad + a.r - 0.6 || a.x > W - pad - a.r + 0.6) bad('ally x out of bounds');
    if (a.y < top - 0.6 || a.y > H - pad - a.r + 0.6) bad('ally y out of bounds');
    if (a.hp <= 0 || a.hp > a.maxHp + 0.001) bad('ally hp out of range');
    if (a.maxHp !== allyHp || a.dmg !== allyDmg) bad('ally stats mismatch');
    if (a.dead) bad('defeated ally not cleaned up');
    if (st.walks) {
      const onRule = !!onLandByRule(a);
      if (onRule && !a.onLand) bad('ally inside an island but onLand is false');
      if (a.onLand) {
        let close = false;
        for (const isl of g.islands) if (Math.hypot(a.x - isl.x, a.y - isl.y) <= isl.r - LAND_IN + 0.75) close = true;
        if (!close) bad('ally marked onLand but not inside an island');
      }
    } else if (a.onLand) {
      bad('non-walking ally marked onLand');
    }
    if (!st.walks) {
      for (const isl of g.islands) {
        if (Math.hypot(a.x - isl.x, a.y - isl.y) < isl.r + a.r * 0.5 - 1.5) bad('non-walking ally inside island shore');
      }
    }
  }

  // --- hostiles (varied reef species, always in the water) ---
  if (g.bots.length > R.BOT.hardCap + 8) bad(`too many bots ${g.bots.length}`);
  for (const b of g.bots) {
    if (b.stage !== 0) bad('bot is not stage 0');
    const spec = R.HOSTILES.find((h) => h.key === b.species);
    if (!spec) { bad(`unknown hostile species ${b.species}`); continue; }
    if (b.hp <= 0 || b.hp > spec.hp + 0.001) bad(`bot hp out of range ${b.hp}`);
    if (!fin(b.x) || !fin(b.y) || !fin(b.vx) || !fin(b.vy)) bad('bot non-finite');
    if (b.x < pad + b.r - 0.8 || b.x > W - pad - b.r + 0.8) bad('bot x out of bounds');
    if (b.y < R.WATER.top + b.r + 10 - 0.8 || b.y > H - pad - b.r + 0.8) bad(`bot y out of bounds ${b.y.toFixed(1)}`);
    if (b.state !== 'wander' && b.state !== 'chase') bad(`bot bad state ${b.state}`);
    if (b.dead) bad('defeated bot not cleaned up');
    if (b.r !== spec.r) bad('bot radius mismatch');
    if (b.maxHp !== spec.hp) bad('bot maxHp mismatch');
    if (b.dmg !== spec.dmg || b.speed !== spec.speed || b.vision !== spec.vision) bad('bot stats mismatch');
    if (!(b.poisonT >= -0.001 && b.poisonT <= 6.01)) bad(`bot poisonT out of range ${b.poisonT}`);
    if (!(b.poisonDps >= 0 && b.poisonDps <= 12.01)) bad(`bot poisonDps out of range ${b.poisonDps}`);
    if (!(b.stunT >= -0.001 && b.stunT <= R.STATUS.stunMax + 0.01)) bad(`bot stunT out of range ${b.stunT}`);
    if (b.poisonT === 0 && b.poisonDps !== 0) bad('bot poison cleared but dps remains');
    if (spec.sting) {
      if (!(b.pulseCd >= -0.001 && b.pulseCd <= spec.sting.every + 0.01)) bad(`bot pulseCd out of range ${b.pulseCd}`);
    } else if (b.pulseCd !== 0) bad('non-stinging hostile has pulseCd');
    if (spec.lunge) {
      if (!(b.lungeCd >= -0.001 && b.lungeCd <= spec.lunge.every * 1.16 + 0.01)) bad(`bot lungeCd out of range ${b.lungeCd}`);
      if (!(b.lungeT >= -0.001 && b.lungeT <= spec.lunge.time + 0.01)) bad(`bot lungeT out of range ${b.lungeT}`);
    } else if (b.lungeCd !== 0 || b.lungeT !== 0) bad('non-lunging hostile has lunge timers');
    for (const isl of g.islands) {
      if (Math.hypot(b.x - isl.x, b.y - isl.y) < isl.r + b.r * 0.5 - 1.5) bad('hostile inside an island shore');
    }
  }

  // --- food ---
  const typeByKey = {};
  for (const t of R.FOOD.types) typeByKey[t.key] = t;
  for (const f of g.food) {
    const t = typeByKey[f.key];
    if (!t) { bad(`unknown food key ${f.key}`); continue; }
    if (!fin(f.x) || !fin(f.y)) bad('food non-finite');
    if (t.air) {
      if (f.y < 8 || f.y > R.WORLD.skyH - 8) bad(`sky food outside the sky band (${f.y.toFixed(1)})`);
    } else if (f.y < R.WATER.top + 6 || f.y > H - 20) {
      bad(`water food outside the water (${f.y.toFixed(1)})`);
    } else {
      for (const isl of g.islands) {
        if (Math.hypot(f.x - isl.x, f.y - isl.y) < isl.r + 12) bad('water food inside an island');
      }
    }
    if (f.key === 'meat' && !(f.ttl > 0)) bad('drumstick without ttl');
    if (f.key !== 'meat' && f.ttl) bad('non-meat food with ttl');
  }

  // --- Blood Moon ---
  if (g.bloodMoon) {
    if (!(g.moonLeft > 0 && g.moonLeft <= R.MOON.duration + 0.01)) bad(`blood moon active with bad timer ${g.moonLeft}`);
  } else if (g.moonLeft !== 0) {
    bad('blood moon timer set while inactive');
  }
  if (g.moonNext < 0 || g.moonNext > R.MOON.breakMax + 1) bad(`moonNext out of range ${g.moonNext}`);

  if (g.status === 'over' && !g.overReason) bad('defeat without overReason');
  if (g.status === 'over' && !['overwhelmed', 'out-of-air'].includes(g.overReason)) bad(`unknown overReason ${g.overReason}`);
  return problems;
}
