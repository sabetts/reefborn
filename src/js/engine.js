/*
 * Reefborn — deterministic game engine.
 *
 * Pure gameplay logic with no DOM, canvas, audio or wall-clock access. The browser
 * drives it with fixed 1/60 s steps; Node tools and unit tests step it directly.
 * Everything gameplay-relevant is stored on the game object returned by createGame().
 *
 * Core loop:
 *   - You are a Clownfish (stage 0). Food gives XP. A full XP bar earns an Evolution Spark.
 *   - Spend a Spark to EVOLVE (next animal, full heal) or MULTIPLY (add a copy of yourself).
 *     Evolving scatters your whole school of helpers — copies never carry over to a new form.
 *   - Hostile reef creatures wander in packs from the very start of every run: spiky
 *     Pufferfish, stinging Jellyfish, lunging Barracuda, ambushing Stonefish, frenzying
 *     Sharks and swarming Clownfish all share the water even with a stage-0 Clownfish. When
 *     one spots you or an ally it chases and bites.
 *   - Boost stores up to three charges (one to start, recharging one every 3.2 s).
 *   - Every animal has a signature ability (thorns, shell, venom, paralyze, feast, cleave,
 *     pierce, echo, glide, dive...) driven by the flags in R.STAGES.
 *   - Hiding places: 5 big seaweed patches, 4 large anemones, 4 small anemones. Each has a
 *     maximum creature radius: big animals only fit in the seaweed, and the Sea Eagle is
 *     too big to hide anywhere. Hidden means bots cannot see or bite you and you do not
 *     auto-attack; Boost (or leaving) breaks cover, and boosting out is an ambush strike.
 *   - The sky band across the top is air. Winged stages can fly there (safe from bots, eating
 *     Sky Motes); air-breathing stages (Narwhal, Beluga, Flying Fish, Sea Eagle) have an
 *     oxygen bar that drains underwater and refills in the sky, at the surface or on land.
 *   - Islands hold two trees and a bush. Each plant grows one fruit every 5 seconds (some
 *     fall to the ground). Only land-walking stages (Sea Turtle, Sea Eagle) can climb onto
 *     an island; swimmers and clownfish bump into the shore. Fruit only feeds land-walkers.
 *   - Defeated clownfish drop cartoon drumsticks worth a big chunk of XP.
 *   - Blood Moon: recurring 4-minute event with +10% speed and double drumstick XP.
 */
(function () {
  const R = globalThis.Reefborn;
  const TAU = Math.PI * 2;

  // ---------------------------------------------------------------------------
  // Small math helpers
  // ---------------------------------------------------------------------------

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  function turnToward(cur, target, maxStep) {
    let d = (target - cur) % TAU;
    if (d > Math.PI) d -= TAU;
    if (d < -Math.PI) d += TAU;
    if (Math.abs(d) <= maxStep) return target;
    return cur + Math.sign(d) * maxStep;
  }

  function rand(g) {
    const out = R.Rng.next(g.rngState);
    g.rngState = out.state;
    return out.value;
  }
  function randRange(g, a, b) {
    return a + (b - a) * rand(g);
  }
  function randInt(g, a, b) {
    return a + Math.floor(rand(g) * (b - a + 1));
  }

  /** Horizontal wrap: the map has no left/right edge, so x loops around the world. */
  function wrapX(g, x) {
    const W = g.width;
    return ((x % W) + W) % W;
  }
  /** Shortest signed horizontal offset from b to a on the looping map. */
  function wrapDX(g, dx) {
    const W = g.width;
    dx = ((dx % W) + W) % W;
    if (dx > W / 2) dx -= W;
    return dx;
  }
  function wrapDistXY(g, x1, y1, x2, y2) {
    return Math.hypot(wrapDX(g, x1 - x2), y1 - y2);
  }
  function distW(g, a, b) {
    return wrapDistXY(g, a.x, a.y, b.x, b.y);
  }

  /** Clamp an entity to the world vertically and wrap it horizontally. */
  function clampEntity(g, e) {
    const pad = R.WORLD.pad;
    const top = R.topFor(e);
    const hiY = g.height - pad - e.r;
    e.x = wrapX(g, e.x);
    if (e.y < top) { e.y = top; if (e.vy < 0) e.vy = 0; }
    else if (e.y > hiY) { e.y = hiY; if (e.vy > 0) e.vy = 0; }
  }

  // ---------------------------------------------------------------------------
  // Creation & seeding
  // ---------------------------------------------------------------------------

  function createGame(opts) {
    opts = opts || {};
    const width = Number.isFinite(opts.width) && opts.width > 400 ? opts.width : R.WORLD.width;
    const height = Number.isFinite(opts.height) && opts.height > 900 ? opts.height : R.WORLD.height;
    const seed = opts.seed === undefined || opts.seed === null || opts.seed === '' ? 'reefborn' : String(opts.seed);
    let state = R.Rng.hashSeed(seed);
    if (state === 0) state = 1;

    const g = {
      version: 4,
      seed,
      rngState: state,
      width,
      height,
      time: 0,
      status: 'playing',
      overReason: null,
      won: false,
      victoryTime: null,
      nextId: 1,
      stage: 0,
      xp: 0,
      xpMax: R.XP_PER_SPARK[0],
      sparks: 0,
      sparksEarned: 0,
      totalXp: 0,
      foodEaten: 0,
      fruitEaten: 0,
      botKills: 0,
      clonesMade: 0,
      evolves: 0,
      alliesLost: 0,
      damageTaken: 0,
      boosts: 0,
      ambushes: 0,
      foodStolen: 0,
      // Mariana Trench glowing orbs: each one unlocks one more Multiply slot
      orbsFound: 0,
      orbs: [],
      // hiding
      hides: [],
      hideSpotId: 0, // spot the player is hidden in (0 = not hidden)
      insideHideId: 0, // spot the player's body is inside, even if cover is suppressed or too small
      hideSuppressed: false, // true after an ambush boost until the player leaves the cove
      lastTooBigSpot: 0,
      // land & islands
      islands: [],
      plants: [],
      fruits: [],
      // Blood Moon event
      bloodMoon: false,
      moonLeft: 0,
      moonNext: 0,
      moonCount: 0,
      // oxygen / air
      breathWarned: false,
      drownWarned: false,
      drowning: false,
      drownAcc: 0,
      // input echo for boost direction
      lastMoveX: 0,
      lastMoveY: 0,
      player: null,
      allies: [],
      bots: [],
      food: [],
      events: [],
      packTimer: R.BOT.packFirstDelay,
      trenchPackTimer: R.TRENCH.packFirstDelay,
      foodBudget: 0,
      packsSpawned: 0,
      nextPackId: 1,
    };

    g.player = makePlayer(g);
    seedIslands(g);
    seedHides(g);
    seedOrbs(g);
    seedFood(g);
    seedBots(g);
    seedTrenchBots(g);
    g.moonNext = randRange(g, R.MOON.firstMin, R.MOON.firstMax);
    return g;
  }

  function makePlayer(g) {
    const st = R.STAGES[0];
    const x = g.width / 2;
    const y = R.WATER.cy;
    return {
      id: g.nextId++,
      kind: 'player',
      stage: 0,
      x, y, px: x, py: y,
      vx: 0, vy: 0,
      facing: 0,
      r: st.r,
      hp: st.hp,
      maxHp: st.hp,
      speed: st.speed,
      dmg: st.dmg,
      biteCd: 0.15,
      pulseCd: 0.5,
      boostT: 0,
      boostCd: R.BOOST.initialCharges < R.BOOST.maxCharges ? R.boostCooldown(st) : 0,
      boostCharges: R.BOOST.initialCharges,
      boostDx: 1,
      boostDy: 0,
      oxygen: 0,
      airborne: false,
      atSurface: false,
      onLand: false,
      hidden: false,
      hitFlash: 0,
      lastHurt: -99,
      invincible: false,
      dead: false,
      phase: rand(g) * TAU,
    };
  }

  function makeFood(g, type, x, y) {
    return {
      id: g.nextId++,
      kind: 'food',
      key: type.key,
      air: !!type.air,
      x, y,
      vx: randRange(g, -7, 7),
      vy: randRange(g, -7, 7),
      r: type.r,
      phase: rand(g) * TAU,
      ttl: type.key === 'meat' ? R.MEAT.ttl : 0,
      eaten: false,
    };
  }

  /** Islands: sandy land with two trees and one bush each. Swimmers bump into the shore. */
  function seedIslands(g) {
    const I = R.ISLAND;
    g.islands = [];
    g.plants = [];
    g.fruits = [];
    const top = R.WATER.top + 260, bottom = Math.min(g.height - 270, R.TRENCH.top - 270);
    const cx = g.width / 2, cy = R.WATER.cy;
    for (let i = 0; i < I.count; i++) {
      let placed = false;
      for (let attempt = 0; attempt < 500 && !placed; attempt++) {
        const loose = attempt > 320;
        const x = randRange(g, I.edgeMargin, g.width - I.edgeMargin);
        const y = randRange(g, top, bottom);
        if (wrapDistXY(g, x, y, cx, cy) < I.startClear) continue;
        let ok = true;
        for (const isl of g.islands) {
          const min = loose ? I.minSpacing * 0.72 : I.minSpacing;
          if (wrapDistXY(g, x, y, isl.x, isl.y) < min) { ok = false; break; }
        }
        if (!ok) continue;
        g.islands.push({ id: i + 1, x, y, r: I.radius });
        placed = true;
      }
      if (!placed) {
        g.islands.push({ id: i + 1, x: cx + (i === 0 ? -1 : 1) * (g.width * 0.3), y: cy + (i === 0 ? -150 : 190), r: I.radius });
      }
    }
    const layout = [
      { kind: 'tree', ox: -0.42, oy: -0.16 },
      { kind: 'tree', ox: 0.38, oy: -0.26 },
      { kind: 'bush', ox: 0.0, oy: 0.38 },
    ];
    for (const isl of g.islands) {
      for (const L of layout) {
        const s = L.kind === 'tree' ? 0.95 + rand(g) * 0.2 : 0.9 + rand(g) * 0.15;
        g.plants.push({
          id: g.plants.length + 1,
          islandId: isl.id,
          kind: L.kind,
          x: isl.x + L.ox * isl.r,
          y: isl.y + L.oy * isl.r,
          s,
          lift: (L.kind === 'tree' ? 26 : 9) * s,
          phase: rand(g) * TAU,
          timer: randRange(g, 1.0, R.FRUIT.produceEvery),
          fruitId: 0,
        });
      }
    }
    // one ripe fruit per island at the start so they look alive immediately
    for (const isl of g.islands) {
      const plants = g.plants.filter((p) => p.islandId === isl.id);
      if (plants.length) spawnFruit(g, plants[Math.floor(rand(g) * plants.length) % plants.length]);
    }
  }

  /**
   * Hiding places: 13 shallow reef spots (5 big seaweed patches, 4 large anemones,
   * 4 small anemones) plus limited-use deep-ocean safe zones in the trench (giant
   * tube worms, vent gardens and glass sponges whose cover retracts as you use it).
   */
  function seedHides(g) {
    const H = R.HIDE;
    g.hides = [];
    const top = R.WATER.top + 250, bottom = Math.min(g.height - 280, R.TRENCH.top - 280);
    const cx = g.width / 2, cy = R.WATER.cy;
    const groups = [];
    for (const grp of H.groups) for (let k = 0; k < grp.count; k++) groups.push(grp);
    let id = 1;
    const clearOfIslands = (x, y, r) => {
      for (const isl of g.islands) if (wrapDistXY(g, x, y, isl.x, isl.y) < isl.r + r + R.ISLAND.spotClear) return false;
      return true;
    };
    const pushHide = (x, y, grp, limited) => {
      const h = { id: id++, x, y, r: grp.r, maxR: grp.maxR, kind: grp.kind, phase: rand(g) * TAU };
      if (limited) {
        h.limited = true;
        h.maxStay = grp.maxStay;
        h.retractTime = grp.retractTime;
        h.regenPerSec = grp.regenPerSec;
        h.energy = 1; // 1 = fully open cover, 0 = exhausted/retracted
        h.retractT = 0; // seconds left before the zone regrows
      }
      g.hides.push(h);
    };
    for (const grp of groups) {
      let placed = false;
      for (let attempt = 0; attempt < 600 && !placed; attempt++) {
        const loose = attempt > 380;
        const x = randRange(g, H.edgeMargin, g.width - H.edgeMargin);
        const y = randRange(g, top, bottom);
        if (wrapDistXY(g, x, y, cx, cy) < H.startClear) continue;
        if (!clearOfIslands(x, y, grp.r)) continue;
        let ok = true;
        for (const h of g.hides) {
          const min = (loose ? H.minSpacing * 0.62 : H.minSpacing) + (grp.r + h.r) * 0.2;
          if (wrapDistXY(g, x, y, h.x, h.y) < min) { ok = false; break; }
        }
        if (!ok) continue;
        pushHide(x, y, grp, false);
        placed = true;
      }
      if (!placed) {
        // deterministic grid scan fallback with relaxed spacing
        for (let gy = top + 130; gy < bottom && !placed; gy += 190) {
          for (let gx = H.edgeMargin; gx < g.width - H.edgeMargin && !placed; gx += 220) {
            if (wrapDistXY(g, gx, gy, cx, cy) < H.startClear) continue;
            if (!clearOfIslands(gx, gy, grp.r)) continue;
            let ok = true;
            for (const h of g.hides) if (wrapDistXY(g, gx, gy, h.x, h.y) < 250) { ok = false; break; }
            if (!ok) continue;
            pushHide(gx, gy, grp, false);
            placed = true;
          }
        }
        if (!placed) pushHide(cx, top + (id * 173) % (bottom - top), grp, false);
      }
    }

    // --- Mariana Trench safe zones (themed and time-limited) ---
    const T = R.TRENCH;
    const zTop = Math.min(g.height - T.safeMargin, T.top + T.safeMargin);
    const zBottom = Math.max(zTop + 100, g.height - T.safeMargin);
    const zoneGroups = [];
    for (const grp of T.safeZones) for (let k = 0; k < grp.count; k++) zoneGroups.push(grp);
    for (const grp of zoneGroups) {
      let placed = false;
      for (let attempt = 0; attempt < 600 && !placed; attempt++) {
        const loose = attempt > 380;
        const x = randRange(g, 80, g.width - 80);
        const y = randRange(g, zTop, zBottom);
        let ok = true;
        for (const h of g.hides) {
          const min = (loose ? T.safeMinSpacing * 0.6 : T.safeMinSpacing) + (grp.r + h.r) * 0.18;
          if (wrapDistXY(g, x, y, h.x, h.y) < min) { ok = false; break; }
        }
        if (!ok) continue;
        pushHide(x, y, grp, true);
        placed = true;
      }
      if (!placed) pushHide(randRange(g, 100, g.width - 100), zTop + (id * 233) % (zBottom - zTop), grp, true);
    }
  }

  /** Glowing Orbs scattered around the trench, each at a different depth and x slice. */
  function seedOrbs(g) {
    const O = R.TRENCH.orbs;
    const T = R.TRENCH;
    g.orbs = [];
    g.orbsFound = 0;
    const depthTop = Math.min(g.height - 200, T.top + O.depthPadTop);
    const depthBottom = Math.max(depthTop + 100, g.height - O.depthPadBottom);
    const n = O.count;
    // Spread the orbs across the loop so collecting them all takes a real tour of the trench.
    const order = [];
    for (let i = 0; i < n; i++) order.push(i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rand(g) * (i + 1));
      const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
    }
    for (let i = 0; i < n; i++) {
      const slice = (order[i] + 0.2 + rand(g) * 0.6) / n;
      const x = wrapX(g, slice * g.width);
      const f = n === 1 ? 0.5 : i / (n - 1);
      const y = depthTop + f * (depthBottom - depthTop) + randRange(g, -45, 45);
      g.orbs.push({
        id: i + 1,
        x,
        y: clamp(y, T.top + 120, g.height - 120),
        r: O.r,
        phase: rand(g) * TAU,
        collected: false,
      });
    }
  }

  function hideKind(g, spotId) {
    for (const h of g.hides) if (h.id === spotId) return h.kind;
    return '';
  }

  function randomFoodPos(g, type, minPlayerDist) {
    let x = 0, y = 0;
    for (let i = 0; i < 12; i++) {
      x = randRange(g, 36, g.width - 36);
      if (type.air) {
        y = randRange(g, R.WORLD.airFoodPad, R.WORLD.skyH - R.WORLD.airFoodPad);
      } else {
        const T = R.TRENCH;
        if (g.height > T.top + 200 && rand(g) < T.foodShare) {
          y = randRange(g, T.top + 80, g.height - 30);
        } else {
          const reefBottom = Math.min(g.height - 30, T.top - 30);
          y = randRange(g, R.WATER.top + 26, Math.max(R.WATER.top + 120, reefBottom));
        }
        let blocked = false;
        for (const isl of g.islands) if (wrapDistXY(g, x, y, isl.x, isl.y) < isl.r + 34) { blocked = true; break; }
        if (blocked) continue;
      }
      if (wrapDistXY(g, x, y, g.player.x, g.player.y) >= minPlayerDist) break;
    }
    return { x, y };
  }

  function seedFood(g) {
    const F = R.FOOD;
    for (const type of F.types) {
      const target = F.targets[type.key] || 0;
      for (let i = 0; i < target; i++) {
        const pos = randomFoodPos(g, type, 90);
        g.food.push(makeFood(g, type, pos.x, pos.y));
      }
    }
  }

  /** Resolve a hostile species template, falling back to Clownfish. */
  function hostileSpec(key) {
    return R.hostileByKey(key);
  }

  function makeBot(g, x, y, packId, wanderAngle, species) {
    const spec = typeof species === 'string' ? hostileSpec(species) : (species || R.HOSTILES[0]);
    const zone = spec.trench ? 'trench' : 'reef';
    if (zone === 'trench') y = Math.max(y, R.TRENCH.top + 40);
    else y = Math.min(y, R.TRENCH.top - 60);
    const scale = zone === 'trench' ? R.trenchScaleAt(y) : 1;
    const r = spec.r * scale;
    x = wrapX(g, x);
    const topY = (zone === 'trench' ? R.TRENCH.top + 20 : R.WATER.top + 10) + r;
    const bottomY = g.height - R.WORLD.pad - r;
    y = clamp(y, topY, Math.max(topY, bottomY));
    if (!Number.isFinite(wanderAngle)) wanderAngle = rand(g) * TAU;
    const hp = Math.max(1, Math.round(spec.hp * Math.pow(scale, 1.25)));
    const dmg = Math.max(1, Math.round(spec.dmg * (1 + (scale - 1) * 0.55)));
    const speed = spec.speed * (1 + (scale - 1) * 0.15);
    const vision = spec.vision * (1 + (scale - 1) * 0.12);
    const b = {
      id: g.nextId++,
      kind: 'bot',
      species: spec.key,
      zone,
      scale,
      stage: 0,
      x, y, px: x, py: y,
      vx: Math.cos(wanderAngle) * speed * spec.wanderMul,
      vy: Math.sin(wanderAngle) * speed * spec.wanderMul,
      facing: wanderAngle,
      r,
      hp,
      maxHp: hp,
      speed,
      dmg,
      vision,
      state: 'wander',
      targetId: 0,
      foodId: 0,
      foodScanCd: randRange(g, 0, R.BOT.foodScanInterval),
      biteCd: rand(g) * spec.biteCd,
      hitFlash: 0,
      alertT: 0,
      wanderT: randRange(g, 1.2, 3.4),
      wanderAngle,
      packId,
      dead: false,
      phase: rand(g) * TAU,
      // status effects
      poisonT: 0,
      poisonDps: 0,
      poisonAcc: 0,
      poisonSrcId: 0,
      stunT: 0,
      // species behaviour timers
      pulseCd: spec.sting ? rand(g) * spec.sting.every : 0,
      lungeCd: spec.lunge ? randRange(g, 0.6, spec.lunge.every) : 0,
      lungeT: 0,
    };
    g.bots.push(b);
    return b;
  }

  /**
   * Spawn a pack of one hostile species in the water, away from the player and islands.
   * Aim for a spot roughly a screen away from the player rather than the farthest corner,
   * so the doubled-width reef still keeps packs near enough to be encountered.
   */
  function spawnPackAway(g, size, minDist, species) {
    const spec = typeof species === 'string' ? hostileSpec(species) : (species || R.HOSTILES[0]);
    if (spec.trench) return spawnTrenchPack(g, size, minDist, spec);
    const m = 230;
    const top = R.WATER.top + 250;
    const bottom = Math.min(g.height - 230, R.TRENCH.top - 230);
    let cx = 0, cy = 0, fitFound = false, fitScore = Infinity, farD = -1, bx = 0, by = top;
    for (let i = 0; i < 30; i++) {
      const x = randRange(g, m, g.width - m);
      const y = randRange(g, top, Math.max(top + 80, bottom));
      let inIsland = false;
      for (const isl of g.islands) if (wrapDistXY(g, x, y, isl.x, isl.y) < isl.r + 130) { inIsland = true; break; }
      if (inIsland) continue;
      const d = wrapDistXY(g, x, y, g.player.x, g.player.y);
      if (d > farD) { farD = d; bx = x; by = y; }
      if (d >= minDist) {
        const score = Math.abs(d - (minDist + 240));
        if (score < fitScore) { fitScore = score; cx = x; cy = y; fitFound = true; }
      }
    }
    if (!fitFound) { cx = bx; cy = by; }
    const packId = g.nextPackId++;
    const baseAngle = rand(g) * TAU;
    g.packsSpawned++;
    for (let i = 0; i < size; i++) {
      const ang = rand(g) * TAU;
      const rad = randRange(g, 18, 74);
      makeBot(g, wrapX(g, cx + Math.cos(ang) * rad), cy + Math.sin(ang) * rad, packId, baseAngle + randRange(g, -0.5, 0.5), spec);
    }
  }

  /** Spawn a deep-sea pack somewhere in the trench (preferring around the player when diving). */
  function spawnTrenchPack(g, size, minDist, species) {
    const spec = typeof species === 'string' ? hostileSpec(species) : (species || R.HOSTILES[0]);
    const T = R.TRENCH;
    const top = T.top + 170, bottom = g.height - 190;
    const playerInTrench = g.player.y >= T.top;
    let cx = randRange(g, 80, g.width - 80), cy = randRange(g, top, bottom);
    let scoreBest = Infinity;
    for (let i = 0; i < 30; i++) {
      const x = randRange(g, 80, g.width - 80);
      const y = playerInTrench
        ? clamp(g.player.y + randRange(g, -620, 620), top, bottom)
        : randRange(g, top, bottom);
      const d = wrapDistXY(g, x, y, g.player.x, g.player.y);
      const want = Math.max(minDist, 620);
      if (playerInTrench) {
        if (d >= want) { cx = x; cy = y; break; }
        const score = Math.abs(d - want);
        if (score < scoreBest) { scoreBest = score; cx = x; cy = y; }
      } else {
        const score = Math.abs(d - (minDist + 200));
        if (score < scoreBest) { scoreBest = score; cx = x; cy = y; }
      }
    }
    const packId = g.nextPackId++;
    const baseAngle = rand(g) * TAU;
    g.packsSpawned++;
    for (let i = 0; i < size; i++) {
      const ang = rand(g) * TAU;
      const rad = randRange(g, 18, 74);
      makeBot(g, wrapX(g, cx + Math.cos(ang) * rad), clamp(cy + Math.sin(ang) * rad, top, bottom), packId, baseAngle + randRange(g, -0.5, 0.5), spec);
    }
  }

  function seedBots(g) {
    // The opening reef is a cross-section of every shallow hostile: guarantee one of
    // each species, then spend the rest of the opening budget with the weighted roll.
    let remaining = R.BOT.initial;
    for (const spec of R.HOSTILES) {
      if (spec.trench) continue;
      if (remaining <= 0) break;
      spawnPackAway(g, 1, 620, spec);
      remaining--;
    }
    let guard = 0;
    while (remaining > 0 && guard++ < 20) {
      const spec = pickHostileSpecies(g, false);
      if (!spec) break;
      let room = remaining;
      if (spec.maxAlive !== undefined) room = Math.min(room, Math.max(0, spec.maxAlive - aliveSpeciesCount(g, spec.key)));
      if (room <= 0) continue;
      const size = Math.max(1, Math.min(room, randInt(g, spec.min, spec.max)));
      spawnPackAway(g, size, 620, spec);
      remaining -= size;
    }
  }

  /** Seed the trench with deep predators, including guards around the glowing orbs. */
  function seedTrenchBots(g) {
    const T = R.TRENCH;
    const deepSpecs = R.HOSTILES.filter((h) => h.trench);
    let remaining = T.initialBots;
    for (const spec of deepSpecs) {
      if (remaining <= 0) break;
      spawnTrenchPack(g, 1, T.spawnMinDist, spec);
      remaining--;
    }
    // Guards are spawned near each orb at that orb's depth (so deeper orbs are guarded by monsters).
    for (const orb of g.orbs) {
      const guards = T.orbs.guardCount;
      for (let i = 0; i < guards && remaining > 0; i++) {
        const spec = pickHostileSpecies(g, true);
        if (!spec) break;
        const ang = rand(g) * TAU;
        const dist = randRange(g, 110, 190);
        makeBot(g, wrapX(g, orb.x + Math.cos(ang) * dist), clamp(orb.y + Math.sin(ang) * dist, T.top + 100, g.height - 120), -1, rand(g) * TAU, spec);
        remaining--;
      }
      if (remaining <= 0) break;
    }
    let guard = 0;
    while (remaining > 0 && guard++ < 30) {
      const spec = pickHostileSpecies(g, true);
      if (!spec) break;
      let room = remaining;
      if (spec.maxAlive !== undefined) room = Math.min(room, Math.max(0, spec.maxAlive - aliveSpeciesCount(g, spec.key)));
      if (room <= 0) continue;
      const size = Math.max(1, Math.min(room, randInt(g, spec.min, spec.max)));
      spawnTrenchPack(g, size, T.spawnMinDist, spec);
      remaining -= size;
    }
  }

  // ---------------------------------------------------------------------------
  // Targeting helpers
  // ---------------------------------------------------------------------------

  function nearestBotInAim(g, e, reachMul) {
    let best = null, bestD = Infinity;
    for (const b of g.bots) {
      if (b.dead) continue;
      const dx = wrapDX(g, b.x - e.x), dy = b.y - e.y;
      const d = Math.hypot(dx, dy);
      if (d <= e.r * reachMul + b.r && d < bestD) { best = b; bestD = d; }
    }
    return best;
  }

  /** Sea Eagle Dive: true while the entity is actively swimming downward. */
  function isDiving(e, st) {
    if (!st.dive) return false;
    return e.vy > st.speed * 0.36 && e.vy > 40;
  }

  function botsInArc(g, e, st, reachMul, arcMul) {
    const rm = reachMul || 1, am = arcMul || 1;
    const reach = e.r * st.reach * rm;
    const arc = st.arc * am;
    const out = [];
    for (const b of g.bots) {
      if (b.dead) continue;
      const dx = wrapDX(g, b.x - e.x), dy = b.y - e.y;
      const d = Math.hypot(dx, dy);
      if (d > reach + b.r) continue;
      if (d > e.r * 0.2) {
        let da = (Math.atan2(dy, dx) - e.facing) % TAU;
        if (da > Math.PI) da -= TAU;
        if (da < -Math.PI) da += TAU;
        if (Math.abs(da) > arc) continue;
      }
      out.push(b);
    }
    return out;
  }

  function findTarget(g, id) {
    if (!id) return null;
    if (g.player.id === id) return g.player.dead ? null : g.player;
    for (const a of g.allies) if (a.id === id) return a.dead ? null : a;
    return null;
  }

  /** Find any player-side entity (alive or recently defeated) by id; used for poison kill credit. */
  function entityById(g, id) {
    if (!id) return null;
    if (g.player.id === id) return g.player;
    for (const a of g.allies) if (a.id === id) return a;
    return null;
  }

  /**
   * Nearest alive player-side entity within range.
   * Returns null while the player's school is hidden, flying above the water, or resting
   * on an island — clownfish bots cannot see or reach them in any of those states.
   * When visionLimit is true the range is min(maxRange, B.vision + target.r * B.visionPerRadius).
   */
  function nearestTarget(g, x, y, maxRange, visionLimit, vision) {
    if (g.player.hidden) return null;
    let best = null, bestD = Infinity;
    const B = R.BOT;
    const baseVision = vision === undefined ? B.vision : vision;
    const check = (t) => {
      if (t.dead) return;
      if (t.onLand || R.isAirborne(t)) return; // resting on an island or flying: hostiles cannot reach this one
      const d = wrapDistXY(g, t.x, t.y, x, y);
      const range = visionLimit ? Math.min(maxRange, baseVision + t.r * B.visionPerRadius) : maxRange;
      if (d <= range && d < bestD) { best = t; bestD = d; }
    };
    check(g.player);
    for (const a of g.allies) check(a);
    return best;
  }

  // ---------------------------------------------------------------------------
  // XP, sparks, evolve, multiply
  // ---------------------------------------------------------------------------

  function addXp(g, amount) {
    if (!(amount > 0) || g.status !== 'playing') return;
    g.xp += amount;
    g.totalXp += amount;
    let gained = 0;
    let guard = 0;
    while (g.xp >= g.xpMax && g.xpMax > 0 && guard++ < 100) {
      g.xp -= g.xpMax;
      g.sparks++;
      g.sparksEarned++;
      gained++;
    }
    if (gained > 0) g.events.push({ type: 'spark', count: gained, total: g.sparks });
  }

  function resetBreath(g) {
    g.breathWarned = false;
    g.drownWarned = false;
    g.drowning = false;
    g.drownAcc = 0;
  }

  function evolve(g) {
    if (g.status !== 'playing') return { ok: false, reason: 'over' };
    if (g.stage >= R.MAX_STAGE) return { ok: false, reason: 'max-stage' };
    if (g.sparks < 1) return { ok: false, reason: 'no-spark' };

    g.sparks--;
    g.stage++;
    g.evolves++;
    const st = R.STAGES[g.stage];
    const p = g.player;
    p.stage = g.stage;
    p.r = st.r;
    p.maxHp = st.hp;
    p.hp = st.hp;
    p.speed = st.speed;
    p.dmg = st.dmg;
    p.biteCd = Math.min(p.biteCd, 0.12);
    p.pulseCd = 0.5;
    p.boostT = 0;
    p.oxygen = st.breathes ? st.oxygen : 0;
    p.airborne = R.isAirborne(p);
    resetBreath(g);
    p.boostCd = Math.min(p.boostCd, R.boostCooldown(st));
    const wasOnLand = !!p.onLand;
    if (!st.walks) resolveIslandCollision(g, p); // growing out of a land-walker stage steps off the island
    clampEntity(g, p);
    p.onLand = computeOnLand(g, p);
    if (wasOnLand && !p.onLand) g.events.push({ type: 'sea', x: p.x, y: p.y });
    // growing too big for the hiding spot you are in breaks cover immediately
    if (p.hidden) {
      const spot = g.hides.find((h) => h.id === g.hideSpotId);
      if (!spot || p.r > spot.maxR) {
        p.hidden = false;
        g.hideSpotId = 0;
        g.events.push({ type: 'unhide', x: p.x, y: p.y, reason: 'growth' });
      }
    }

    // Evolving into a new form scatters the whole school: copies never carry over.
    const lostAllies = g.allies.length;
    if (lostAllies > 0) {
      for (const a of g.allies) { a.dead = true; a.hp = 0; }
      g.allies.length = 0;
      g.alliesLost += lostAllies;
      g.events.push({ type: 'alliesLost', x: p.x, y: p.y, count: lostAllies, reason: 'evolve' });
    }
    g.xpMax = R.XP_PER_SPARK[g.stage];

    g.events.push({ type: 'evolve', stage: g.stage, x: p.x, y: p.y, name: st.name, power: st.power, lostAllies });
    if (g.stage === R.MAX_STAGE) {
      g.won = true;
      g.victoryTime = g.time;
      g.events.push({ type: 'victory', x: p.x, y: p.y });
    }
    return { ok: true, stage: g.stage };
  }

  /** How many copies the player may currently command (each glowing orb unlocks one). */
  function maxCopies(g) {
    return Math.max(0, Math.min(R.MAX_SCHOOL, g.orbsFound));
  }

  function multiply(g) {
    if (g.status !== 'playing') return { ok: false, reason: 'over' };
    if (g.sparks < 1) return { ok: false, reason: 'no-spark' };
    if (g.allies.length >= R.MAX_SCHOOL) return { ok: false, reason: 'school-full' };
    if (g.allies.length >= maxCopies(g)) return { ok: false, reason: 'orb-locked' };

    g.sparks--;
    g.clonesMade++;
    const p = g.player;
    const st = R.STAGES[p.stage];
    const n = g.allies.length + 1;
    const off = formationOffset(p.facing, p.r, g.allies.length, n);
    const hp = R.allyMaxHp(st);
    let ax = p.x + off.x, ay = p.y + off.y;
    if (!st.walks) {
      // keep a new copy out of any island when spawning
      for (const isl of g.islands) {
        const dx = wrapDX(g, ax - isl.x), dy = ay - isl.y, d = Math.hypot(dx, dy) || 1, minD = isl.r + st.r * 0.7;
        if (d < minD) { ax = wrapX(g, isl.x + (dx / d) * minD); ay = isl.y + (dy / d) * minD; }
      }
    }
    const a = {
      id: g.nextId++,
      kind: 'ally',
      stage: g.stage,
      x: ax, y: ay, px: ax, py: ay,
      vx: 0, vy: 0,
      facing: p.facing,
      r: st.r,
      hp,
      maxHp: hp,
      speed: st.speed,
      dmg: R.allyDmg(st),
      biteCd: 0.2,
      pulseCd: 0.5,
      hitFlash: 0,
      dead: false,
      onLand: false,
      phase: rand(g) * TAU,
    };
    clampEntity(g, a);
    a.onLand = computeOnLand(g, a);
    g.allies.push(a);
    p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * R.ALLY.healOnClone));
    g.events.push({ type: 'clone', x: a.x, y: a.y, count: g.allies.length, slots: maxCopies(g), id: a.id });
    return { ok: true, count: g.allies.length };
  }

  /** Collect a glowing trench orb: unlocks one more Multiply slot. */
  function collectOrb(g, orb) {
    if (orb.collected) return false;
    orb.collected = true;
    g.orbsFound = Math.min(R.MAX_SCHOOL, g.orbsFound + 1);
    g.events.push({
      type: 'orb',
      x: orb.x, y: orb.y, id: orb.id,
      count: g.orbsFound, max: R.TRENCH.orbs.count,
      slots: maxCopies(g),
    });
    return true;
  }

  /**
   * Boost: a dash with a big opening thrust and a 2× speed cruise. If submerged (not airborne, not on land) it also strikes every bot
   * in a wide arc for 1.5× damage (2× and "ambush" when used to break cover from hiding).
   * Narwhals pierce (double Boost damage, longer reach, bigger knockback); Sea Eagles dive
   * (extra damage when boosting downward). Boosting while hidden makes you unhidden.
   * Each Boost spends one stored charge (up to `BOOST.maxCharges`); charges recharge on the
   * stage's Boost cooldown timer.
   */
  function boost(g) {
    if (!g || g.status !== 'playing') return { ok: false, reason: 'over' };
    const p = g.player;
    if (p.boostCharges <= 0) return { ok: false, reason: 'cooldown' };
    const B = R.BOOST;
    const pst = R.STAGES[p.stage];

    let dx = g.lastMoveX, dy = g.lastMoveY;
    const ml = Math.hypot(dx, dy);
    if (ml > 0.15) { dx /= ml; dy /= ml; } else { dx = Math.cos(p.facing); dy = Math.sin(p.facing); }

    const ambush = !!p.hidden;
    const noStrike = R.isAirborne(p) || !!p.onLand;
    if (ambush) {
      p.hidden = false;
      g.hideSpotId = 0;
      g.hideSuppressed = true; // must leave the spot before it can hide you again
      g.events.push({ type: 'unhide', x: p.x, y: p.y, reason: 'boost' });
    }

    p.facing = Math.atan2(dy, dx);
    p.boostDx = dx;
    p.boostDy = dy;
    p.boostT = B.dashTime;
    p.boostCharges--;
    // A full bank has no recharge running, so spending from it starts the timer; spending
    // while already below the cap leaves the in-progress recharge untouched.
    if (p.boostCharges < B.maxCharges && p.boostCd <= 0) p.boostCd = R.boostCooldown(pst);
    p.vx = dx * B.dashSpeed;
    p.vy = dy * B.dashSpeed;
    g.boosts++;
    if (ambush) g.ambushes++;

    let hits = 0, killed = 0;
    let pierce = false, dive = false;
    if (!noStrike) {
      const baseMult = ambush ? B.ambushMul : B.dmgMul;
      pierce = !!pst.pierce;
      dive = !!pst.dive && dy > 0.36;
      const group = [p];
      for (const a of g.allies) if (!a.dead) group.push(a);
      for (const e of group) {
        if (e !== p && (e.onLand || R.isAirborne(e))) continue; // out-of-reach copies do not strike
        const st = R.STAGES[e.stage];
        const ePierce = !!st.pierce;
        const eDive = !!st.dive && (e === p ? dy > 0.36 : e.vy > st.speed * 0.36);
        let mult = baseMult;
        if (ePierce) mult *= B.pierceMul;
        if (eDive) mult *= st.diveMul;
        const base = e.kind === 'player' ? st.dmg : R.allyDmg(st);
        const dmg = Math.max(1, Math.round(base * mult));
        const targets = botsInArc(g, e, st, B.reachMul * (ePierce ? B.pierceReachMul : 1), B.arcMul);
        const kb = B.knockback * (ePierce ? B.pierceKbMul : 1);
        const extra = ePierce || eDive ? { pierce: ePierce, dive: eDive } : undefined;
        for (const b of targets) {
          if (damageBot(g, e, b, dmg, 'boost', kb, extra)) killed++;
        }
        hits += targets.length;
        if (e.kind === 'player') e.biteCd = Math.max(e.biteCd, 0.28);
      }
    }
    g.events.push({ type: 'boost', x: p.x, y: p.y, dirX: dx, dirY: dy, ambush, airborne: R.isAirborne(p), onLand: !!p.onLand, hits, killed, pierce, dive });
    return { ok: true, ambush, hits, killed, pierce, dive };
  }

  function endGame(g, reason) {
    if (g.status === 'over') return;
    g.status = 'over';
    g.overReason = reason || 'overwhelmed';
    g.player.hp = 0;
    g.player.dead = true;
    g.events.push({ type: 'gameover', time: g.time, stage: g.stage, reason: g.overReason });
  }

  // ---------------------------------------------------------------------------
  // Status effects (poison & paralysis)
  // ---------------------------------------------------------------------------

  function applyPoison(g, bot, time, dps, source) {
    if (bot.dead || !(time > 0) || !(dps > 0)) return;
    const fresh = bot.poisonT <= 0;
    const stronger = dps > bot.poisonDps + 0.01;
    bot.poisonT = Math.max(bot.poisonT, time);
    if (fresh || stronger) {
      bot.poisonDps = Math.max(bot.poisonDps, dps);
      bot.poisonSrcId = source ? source.id : 0;
      g.events.push({ type: 'poisoned', x: bot.x, y: bot.y, dps: bot.poisonDps });
    }
  }

  function applyStun(g, bot, time) {
    if (bot.dead || !(time > 0)) return;
    const fresh = bot.stunT <= 0;
    bot.stunT = Math.min(R.STATUS.stunMax, Math.max(bot.stunT, time));
    if (fresh) g.events.push({ type: 'stunned', x: bot.x, y: bot.y });
  }

  // ---------------------------------------------------------------------------
  // Damage
  // ---------------------------------------------------------------------------

  function aggro(g, bot, target, spread, silent) {
    if (bot.dead || !target || target.dead) return;
    bot.state = 'chase';
    bot.targetId = target.id;
    if (bot.alertT <= 0) bot.alertT = 0.7;
    if (!silent) g.events.push({ type: 'alert', x: bot.x, y: bot.y, species: bot.species });
    if (spread) {
      const spec = hostileSpec(bot.species);
      const alert = spec.alertRadius === undefined ? R.BOT.alertRadius : spec.alertRadius;
      const r2 = alert * alert;
      for (const o of g.bots) {
        if (o === bot || o.dead || o.state === 'chase' || o.species !== bot.species) continue;
        const dx = wrapDX(g, o.x - bot.x), dy = o.y - bot.y;
        if (dx * dx + dy * dy <= r2) {
          o.state = 'chase';
          o.targetId = target.id;
          o.alertT = 0.7;
        }
      }
    }
  }

  /** Drop a cartoon drumstick at (x, y). Capped and time-limited so the water stays tidy. */
  function dropMeat(g, x, y) {
    let type = null;
    for (const t of R.FOOD.types) if (t.key === 'meat') type = t;
    if (!type) return null;
    let meatCount = 0, oldest = null;
    for (const f of g.food) {
      if (f.eaten || f.key !== 'meat') continue;
      meatCount++;
      if (!oldest || f.id < oldest.id) oldest = f;
    }
    if (meatCount >= R.MEAT.max && oldest) oldest.eaten = true; // quietly retire the oldest drumstick
    let mx = wrapX(g, x);
    let my = clamp(y, R.WATER.top + 20, g.height - 30);
    for (const isl of g.islands) {
      let dx = wrapDX(g, mx - isl.x), dy = my - isl.y, d = Math.hypot(dx, dy);
      const minD = isl.r + 28;
      if (d < 0.001) {
        // dead centre: push toward the player (or east as a last resort) regardless of distance
        dx = wrapDX(g, g.player.x - isl.x); dy = g.player.y - isl.y; d = Math.hypot(dx, dy);
        if (d < 0.001) { dx = 1; dy = 0; d = 1; }
        mx = wrapX(g, isl.x + (dx / d) * minD); my = isl.y + (dy / d) * minD;
      } else if (d < minD) {
        mx = wrapX(g, isl.x + (dx / d) * minD); my = isl.y + (dy / d) * minD;
      }
    }
    mx = wrapX(g, mx);
    my = clamp(my, R.WATER.top + 20, g.height - 30);
    const f = makeFood(g, type, mx, my);
    f.vx *= 0.5;
    f.vy *= 0.5;
    f.ttl = R.MEAT.ttl;
    g.food.push(f);
    g.events.push({ type: 'meatDrop', x: f.x, y: f.y, id: f.id });
    return f;
  }

  function killBot(g, killer, bot, cause) {
    if (bot.dead) return;
    bot.dead = true;
    bot.hp = 0;
    g.botKills++;
    dropMeat(g, bot.x, bot.y);
    const spec = hostileSpec(bot.species);
    const baseXp = spec.xpBase + g.player.stage * spec.xpPerStage;
    const xp = Math.max(1, Math.round(baseXp * (bot.zone === 'trench' ? Math.pow(bot.scale, 1.2) : 1)));
    let healed = 0;
    const kst = R.STAGES[killer.stage];
    if (kst && kst.feast && !killer.dead) {
      const before = killer.hp;
      killer.hp = Math.min(killer.maxHp, killer.hp + Math.max(1, Math.round(killer.maxHp * kst.feast)));
      healed = killer.hp - before;
    }
    g.events.push({ type: 'botDied', x: bot.x, y: bot.y, xp, cause, by: killer.kind, healed, species: bot.species, name: spec.name, zone: bot.zone, scale: bot.scale });
    addXp(g, xp);
  }

  /**
   * Damage a hostile and apply the attacker's on-hit status effects (venom on bites/boosts,
   * paralysis on bites/boosts/pulses). Hostile armor reduces incoming damage and Pufferfish
   * thorns hurt the attacker back on bites and Boost strikes. Returns true when defeated.
   */
  function damageBot(g, attacker, bot, dmg, cause, kbOverride, extra) {
    if (bot.dead) return false;
    const spec = hostileSpec(bot.species);
    if (spec.armor) dmg = Math.max(1, Math.round(dmg * spec.armor));
    bot.hp -= dmg;
    bot.hitFlash = 0.14;
    const dx = wrapDX(g, bot.x - attacker.x), dy = bot.y - attacker.y;
    const d = Math.hypot(dx, dy) || 1;
    const kb = kbOverride || (cause === 'pulse' ? 110 : 250);
    bot.vx += (dx / d) * kb;
    bot.vy += (dy / d) * kb;
    if (bot.state === 'wander' && !attacker.dead) aggro(g, bot, attacker, false, true);
    const hitEv = { type: 'hit', x: bot.x, y: bot.y, dmg, cause, target: 'bot', killed: bot.hp <= 0, species: bot.species };
    if (extra) Object.assign(hitEv, extra);
    g.events.push(hitEv);
    if (bot.hp <= 0) {
      killBot(g, attacker, bot, cause);
      return true;
    }
    if (spec.thorns && (cause === 'bite' || cause === 'boost') && attacker && !attacker.dead) {
      const back = Math.max(1, Math.round(dmg * spec.thorns));
      hurtTarget(g, attacker, back, bot, 'thorns');
      if (g.status !== 'playing') return false; // no posthumous on-hit effects after thorns defeat the player
      if (attacker.dead) return false; // a copy that popped on the spines cannot also apply venom/paralysis
    }
    const ast = attacker.stage !== undefined ? R.STAGES[attacker.stage] : null;
    if (ast) {
      if ((cause === 'bite' || cause === 'boost') && ast.venom && ast.venom.biteDps) {
        applyPoison(g, bot, ast.venom.biteTime, ast.venom.biteDps, attacker);
      }
      if ((cause === 'bite' || cause === 'boost' || cause === 'pulse') && ast.paralyze) {
        applyStun(g, bot, ast.paralyze.time);
      }
    }
    return false;
  }

  /**
   * Apply hostile damage to a player-side target (the player or a copy). Honors armor and
   * invincibility, increments the loss counters and ends the run when the player falls.
   */
  function hurtTarget(g, t, rawDamage, attacker, cause) {
    if (!t || t.dead) return { dmg: 0, dead: true };
    if (t.invincible) return { dmg: 0, dead: false };
    const tst = R.STAGES[t.stage];
    let dmg = Math.max(1, Math.round(rawDamage));
    if (tst && tst.armor) dmg = Math.max(1, Math.round(dmg * tst.armor));
    t.hp -= dmg;
    t.hitFlash = 0.18;
    const dead = t.hp <= 0;
    g.events.push({ type: 'hurt', x: t.x, y: t.y, dmg, target: t.kind === 'player' ? 'player' : 'ally', dead, cause: cause || 'bite', species: attacker ? attacker.species : undefined });
    if (t.kind === 'player') {
      g.player.lastHurt = g.time;
      g.damageTaken += dmg;
    }
    if (dead) {
      t.hp = 0;
      if (t.kind === 'player') {
        endGame(g, 'overwhelmed');
      } else {
        t.dead = true;
        g.alliesLost++;
        g.events.push({ type: 'allyDied', x: t.x, y: t.y });
      }
    }
    return { dmg, dead };
  }

  function botBite(g, b, t) {
    if (b.dead || t.dead) return;
    const spec = hostileSpec(b.species);
    b.biteCd = spec.biteCd * (0.86 + rand(g) * 0.28);
    if (t.invincible) return;

    const res = hurtTarget(g, t, b.dmg, b, 'bite');
    if (res.dmg === 0) return;
    if (g.status !== 'playing') return; // the player was just defeated: no posthumous thorns/venom
    const tst = R.STAGES[t.stage];
    if (tst.thorns && !b.dead) damageBot(g, t, b, R.thornsFor(tst), 'thorns');
    // Venomous touch: biting a Jellyfish or Stonefish poisons the biter.
    if (tst.venom && tst.venom.touchDps && !b.dead) {
      applyPoison(g, b, tst.venom.touchTime, tst.venom.touchDps, t);
    }
  }

  // ---------------------------------------------------------------------------
  // Movement & AI
  // ---------------------------------------------------------------------------

  /** Swimmers and bots cannot enter an island; push them out and let them slide along the shore. */
  function resolveIslandCollision(g, e) {
    const st = R.STAGES[e.stage];
    if (st && st.walks) return;
    for (const isl of g.islands) {
      let dx = wrapDX(g, e.x - isl.x), dy = e.y - isl.y;
      let d = Math.hypot(dx, dy);
      if (d < 0.001) { dx = 1; dy = 0; d = 1; } // dead-centre fallback: push east
      const minD = isl.r + e.r * 0.5;
      if (d < minD) {
        const nx = dx / d, ny = dy / d;
        e.x = wrapX(g, isl.x + nx * minD);
        e.y = isl.y + ny * minD;
        const vn = e.vx * nx + e.vy * ny;
        if (vn < 0) { e.vx -= nx * vn; e.vy -= ny * vn; }
      }
    }
  }

  /** Is this entity standing on an island? Only stages with walks: true can. */
  function computeOnLand(g, e) {
    const st = R.STAGES[e.stage];
    if (!st || !st.walks) return false;
    for (const isl of g.islands) if (wrapDistXY(g, e.x, e.y, isl.x, isl.y) <= isl.r - 6) return true;
    return false;
  }

  function updateLand(g) {
    const p = g.player;
    const on = computeOnLand(g, p);
    if (on !== !!p.onLand) {
      p.onLand = on;
      g.events.push({ type: on ? 'land' : 'sea', x: p.x, y: p.y });
      if (on) {
        // stepping ashore ends any hiding state and makes the cove forget you
        g.hideSuppressed = false;
      }
    }
    for (const a of g.allies) a.onLand = computeOnLand(g, a);
  }

  /**
   * Formation slot for ally `index` of `count`, relative to the player.
   * Allies fan out behind the player in an arc that widens as the school grows,
   * so they cover the flanks without bunching up on top of each other.
   */
  function formationOffset(facing, r, index, count) {
    if (count <= 0) return { x: 0, y: 0 };
    if (count === 1) {
      const rad = r * 2.2;
      return { x: Math.cos(facing + Math.PI) * rad, y: Math.sin(facing + Math.PI) * rad };
    }
    const radMul = 2.0 + 0.42 * count;
    const rad = r * radMul;
    const span = Math.min(2.2, Math.max(0.85, (count - 1) * Math.asin(Math.min(0.95, 2.3 / (2 * radMul)))));
    const t = (index / (count - 1)) * 2 - 1;
    const ang = facing + Math.PI + t * span;
    return { x: Math.cos(ang) * rad, y: Math.sin(ang) * rad };
  }

  function updatePlayerMovement(g, dt, mx, my) {
    const p = g.player;
    const st = R.STAGES[p.stage];
    p.hitFlash = Math.max(0, p.hitFlash - dt);
    if (p.boostCharges < R.BOOST.maxCharges) {
      p.boostCd = Math.max(0, p.boostCd - dt);
      if (p.boostCd <= 0) {
        p.boostCharges++;
        p.boostCd = p.boostCharges < R.BOOST.maxCharges ? R.boostCooldown(st) : 0;
      }
    } else {
      p.boostCd = 0;
    }

    // mid-dash: keep momentum along the boost direction, ignore steering.
    // Two phases: a big initial thrust, then a sustained 2× cruise speed.
    if (p.boostT > 0) {
      p.boostT = Math.max(0, p.boostT - dt);
      const B = R.BOOST;
      const cruise = p.speed * B.cruiseMul;
      const elapsed = B.dashTime - p.boostT;
      const bsp = elapsed < B.thrustTime
        ? cruise + (B.dashSpeed - cruise) * (1 - elapsed / B.thrustTime)
        : cruise;
      p.vx = p.boostDx * bsp;
      p.vy = p.boostDy * bsp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (!st.walks) resolveIslandCollision(g, p);
      clampEntity(g, p);
      return;
    }

    const canFight = !p.hidden && !R.isAirborne(p) && !p.onLand;
    const aim = canFight ? nearestBotInAim(g, p, st.reach * 1.28) : null;
    if (aim) p.facing = turnToward(p.facing, Math.atan2(aim.y - p.y, wrapDX(g, aim.x - p.x)), 15 * dt);
    const moving = Math.hypot(mx, my) > 0.05;
    if (!aim && moving) p.facing = turnToward(p.facing, Math.atan2(my, mx), 13 * dt);
    const k = moving ? 12 : 9;
    const a = 1 - Math.exp(-k * dt);

    // speed modifiers: Blood Moon, hiding (Anemone Home), walking on land, gliding in the sky
    let speedMul = 1;
    if (g.bloodMoon) speedMul *= R.MOON.speedMul;
    if (p.hidden) {
      const home = st.anemoneHome && hideKind(g, g.hideSpotId) === 'anemone';
      speedMul *= home ? st.anemoneHome.speedMul : R.HIDE.speedMul;
    }
    if (p.onLand) speedMul *= R.ISLAND.landSpeedMul;
    if (R.isAirborne(p) && st.airSpeedMul) speedMul *= st.airSpeedMul;

    const sp = p.speed * speedMul;
    p.vx += (mx * sp - p.vx) * a;
    p.vy += (my * sp - p.vy) * a;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (!st.walks) resolveIslandCollision(g, p);
    clampEntity(g, p);
  }

  function updateAlliesMovement(g, dt) {
    const p = g.player;
    const n = g.allies.length;
    if (!n) return;
    const canFight = !p.hidden && !R.isAirborne(p) && !p.onLand;
    const moonSpeed = g.bloodMoon ? R.MOON.speedMul : 1;
    for (let i = 0; i < n; i++) {
      const a = g.allies[i];
      if (a.dead) continue;
      const st = R.STAGES[a.stage];
      a.hitFlash = Math.max(0, a.hitFlash - dt);

      const off = formationOffset(p.facing, p.r, i, n);
      const tx = wrapX(g, p.x + off.x), ty = p.y + off.y;
      const dx = wrapDX(g, tx - a.x), dy = ty - a.y;
      const d = Math.hypot(dx, dy);
      let dvx, dvy, k = 8;
      if (d > a.r * 0.3) {
        const arrive = clamp(d / (a.r * 1.0), 0.2, 1);
        const boostMul = p.boostT > 0 ? 2.4 : d > a.r * 2.2 ? 1.65 : 1.22;
        let sp = st.speed * moonSpeed * boostMul * arrive;
        if (R.isAirborne(a) && st.airSpeedMul) sp *= st.airSpeedMul;
        if (a.onLand) sp *= R.ISLAND.landSpeedMul;
        dvx = (dx / d) * sp;
        dvy = (dy / d) * sp;
      } else {
        dvx = p.vx;
        dvy = p.vy;
        k = 10;
      }
      const al = 1 - Math.exp(-k * dt);
      a.vx += (dvx - a.vx) * al;
      a.vy += (dvy - a.vy) * al;
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      if (!st.walks) resolveIslandCollision(g, a);
      clampEntity(g, a);

      const aim = canFight && !a.onLand && !R.isAirborne(a) ? nearestBotInAim(g, a, st.reach * 1.28) : null;
      if (aim) a.facing = turnToward(a.facing, Math.atan2(aim.y - a.y, wrapDX(g, aim.x - a.x)), 13 * dt);
      else if (d < a.r * 1.3) a.facing = turnToward(a.facing, p.facing, 9 * dt);
      else if (Math.hypot(a.vx, a.vy) > 24) a.facing = turnToward(a.facing, Math.atan2(a.vy, a.vx), 9 * dt);
    }
  }

  function playerSideAttacks(g, dt) {
    const p = g.player;
    const group = [p];
    for (const a of g.allies) group.push(a);
    // cooldowns tick for everyone, but a hidden school is passive, and each copy resting on
    // an island or flying above the water cannot bite or pulse until it comes back down.
    for (const e of group) {
      if (e.dead) continue;
      const st = R.STAGES[e.stage];
      e.biteCd = Math.max(0, e.biteCd - dt);
      if (st.pulse) e.pulseCd = Math.max(0, e.pulseCd - dt);
      if (p.hidden || e.onLand || R.isAirborne(e)) continue;

      if (e.biteCd <= 0) {
        const hits = botsInArc(g, e, st);
        if (hits.length) {
          e.biteCd = st.biteCd;
          const diving = isDiving(e, st);
          let dmg = e.kind === 'player' ? st.dmg : R.allyDmg(st);
          if (diving) dmg = Math.max(1, Math.round(dmg * st.diveMul));
          let killed = 0;
          for (const b of hits) {
            if (damageBot(g, e, b, dmg, 'bite', undefined, diving ? { dive: true } : undefined)) killed++;
          }
          g.events.push({
            type: 'bite',
            x: e.x + Math.cos(e.facing) * e.r * 1.25,
            y: e.y + Math.sin(e.facing) * e.r * 1.25,
            by: e.kind, hits: hits.length, killed, dive: diving,
          });
        }
      }

      if (st.pulse && e.pulseCd <= 0) {
        const pl = st.pulse;
        const range = e.r * pl.range;
        const baseDmg = e.kind === 'player' ? st.dmg : R.allyDmg(st);
        const dmg = Math.max(1, Math.round(baseDmg * pl.mul));
        const hits = [];
        for (const b of g.bots) {
          if (!b.dead && distW(g, b, e) <= range + b.r * 0.5) hits.push(b);
        }
        e.pulseCd = pl.every;
        if (hits.length) {
          let killed = 0;
          for (const b of hits) if (damageBot(g, e, b, dmg, 'pulse')) killed++;
          g.events.push({ type: 'pulse', kind: pl.kind, x: e.x, y: e.y, r: range, by: e.kind, hits: hits.length, killed });
        }
      }
    }
  }

  function updateBots(g, dt) {
    const B = R.BOT;
    // one food lookup table per step so hostile grazing does not scan the whole reef per bot
    const foodById = new Map();
    for (const f of g.food) if (!f.eaten) foodById.set(f.id, f);
    for (const b of g.bots) {
      if (b.dead) continue;
      const spec = hostileSpec(b.species);
      const isTrench = b.zone === 'trench';
      const topY = (isTrench ? R.TRENCH.top + 20 : R.WATER.top + 10) + b.r;
      const bottomY = isTrench
        ? g.height - R.WORLD.pad - b.r
        : Math.min(g.height - R.WORLD.pad - b.r, R.TRENCH.top - 25 - b.r);
      const topSoft = isTrench ? topY + 120 : R.WATER.top + 190;
      const bottomSoft = bottomY - 110;
      b.biteCd = Math.max(0, b.biteCd - dt);
      b.hitFlash = Math.max(0, b.hitFlash - dt);
      b.alertT = Math.max(0, b.alertT - dt);
      b.lungeCd = Math.max(0, b.lungeCd - dt);
      b.lungeT = Math.max(0, b.lungeT - dt);
      b.foodScanCd = Math.max(0, b.foodScanCd - dt);
      if (spec.sting) b.pulseCd = Math.max(0, b.pulseCd - dt);

      // --- poison damage over time ---
      if (b.poisonT > 0) {
        b.poisonT = Math.max(0, b.poisonT - dt);
        b.poisonAcc += b.poisonDps * dt;
        const tick = R.STATUS.poisonTick;
        while (b.poisonAcc >= tick && !b.dead) {
          b.poisonAcc -= tick;
          b.hp -= tick;
          const deadNow = b.hp <= 0;
          g.events.push({ type: 'hit', x: b.x, y: b.y, dmg: tick, cause: 'poison', target: 'bot', killed: deadNow, species: b.species });
          if (deadNow) {
            killBot(g, entityById(g, b.poisonSrcId) || g.player, b, 'poison');
          }
        }
        if (b.dead) continue;
        if (b.poisonT <= 0) { b.poisonDps = 0; b.poisonAcc = 0; b.poisonSrcId = 0; }
      }

      // --- paralysis: frozen in place, cannot move, bite or look around ---
      if (b.stunT > 0) {
        b.stunT = Math.max(0, b.stunT - dt);
        b.lungeT = 0;
        const damp = Math.exp(-10 * dt);
        b.vx *= damp;
        b.vy *= damp;
        continue;
      }

      // --- perception / state switches ---
      if (b.state === 'chase') {
        let t = findTarget(g, b.targetId);
        if (t && (g.player.hidden || t.onLand || R.isAirborne(t))) t = null;
        if (t && distW(g, b, t) > B.loseRange) t = null;
        const near = nearestTarget(g, b.x, b.y, B.loseRange, false);
        if (near && (!t || distW(g, b, near) < distW(g, b, t) - 30)) {
          t = near;
          b.targetId = near.id;
        }
        if (!t) {
          b.state = 'wander';
          b.targetId = 0;
          b.wanderT = 1 + rand(g) * 2;
        } else {
          const dx = wrapDX(g, t.x - b.x), dy = t.y - b.y;
          const d = Math.hypot(dx, dy) || 1;
          // Barracuda lunge: a telegraphed burst of speed while chasing.
          if (spec.lunge && b.lungeCd <= 0 && d <= spec.lunge.range * b.scale) {
            b.lungeT = spec.lunge.time;
            b.lungeCd = spec.lunge.every * (0.85 + rand(g) * 0.3);
            g.events.push({ type: 'lunge', x: b.x, y: b.y, species: b.species, id: b.id });
          }
          let chaseMul = spec.chaseMul;
          if (spec.frenzy && b.hp <= b.maxHp * spec.frenzy.hpFrac) chaseMul *= spec.frenzy.speedMul;
          if (spec.lunge && b.lungeT > 0) chaseMul *= spec.lunge.speedMul;
          const sp = b.speed * chaseMul;
          let dvx = (dx / d) * sp, dvy = (dy / d) * sp;
          if (d < b.r + t.r + 2) { dvx *= 0.25; dvy *= 0.25; }
          if (b.biteCd <= 0 && d <= b.r + t.r + B.bitePad) botBite(g, b, t);
          b.wanderAngle = Math.atan2(dy, dx);
          b._dvx = dvx;
          b._dvy = dvy;
          b._faceTarget = Math.atan2(dy, dx);
        }
      }

      if (b.state === 'wander') {
        const seen = nearestTarget(g, b.x, b.y, spec.vision, true, spec.vision);
        if (seen) {
          aggro(g, b, seen, true, false);
          // Fall through so the hostile starts chasing this very step.
          const dx = wrapDX(g, seen.x - b.x), dy = seen.y - b.y;
          const d = Math.hypot(dx, dy) || 1;
          const sp = b.speed * spec.chaseMul;
          b._dvx = (dx / d) * sp;
          b._dvy = (dy / d) * sp;
          b._faceTarget = Math.atan2(dy, dx);
          b.wanderAngle = b._faceTarget;
        } else {
          // --- graze on loose food pellets (scarcity pressure) ---
          const sense = B.foodSense * (isTrench ? 1 + (b.scale - 1) * 0.25 : 1);
          const scanSense = spec.ambush ? Math.min(sense, Math.max(70, b.r * 2.5)) : sense;
          const keepRange = spec.ambush ? scanSense * 1.1 : sense * 1.35;
          let food = null;
          if (b.foodId) {
            food = foodById.get(b.foodId) || null;
            if (food && food.eaten) food = null;
            if (food) {
              const fd = wrapDistXY(g, food.x, food.y, b.x, b.y);
              const sameZone = isTrench ? food.y >= R.TRENCH.top : food.y < R.TRENCH.top;
              if (food.air || !sameZone || fd > keepRange) { food = null; b.foodId = 0; }
            } else {
              b.foodId = 0;
            }
          }
          if (!food && b.foodScanCd <= 0) {
            b.foodScanCd = B.foodScanInterval * (0.8 + rand(g) * 0.5);
            let bestF = null, bestD = scanSense;
            for (const f of g.food) {
              if (f.eaten || f.air) continue;
              if (isTrench ? f.y < R.TRENCH.top : f.y >= R.TRENCH.top) continue;
              const fd = wrapDistXY(g, f.x, f.y, b.x, b.y);
              if (fd < bestD) { bestD = fd; bestF = f; }
            }
            if (bestF) { food = bestF; b.foodId = bestF.id; }
          }
          if (food) {
            const fdx = wrapDX(g, food.x - b.x), fdy = food.y - b.y;
            const fd = Math.hypot(fdx, fdy) || 1;
            if (fd <= b.r + food.r + B.foodEatPad) {
              food.eaten = true;
              g.foodStolen++;
              b.hp = Math.min(b.maxHp, b.hp + Math.max(1, Math.round(b.maxHp * B.foodHealFrac)));
              b.foodId = 0;
              b.foodScanCd = 0.2 + rand(g) * 0.35;
              b._dvx = 0;
              b._dvy = 0;
              b._faceTarget = Math.atan2(fdy, fdx);
              g.events.push({ type: 'botEat', x: food.x, y: food.y, key: food.key, species: b.species, id: b.id });
            } else if (spec.ambush) {
              // Lurkers stay put; food has to drift into reach.
              b._dvx = 0;
              b._dvy = 0;
              b._faceTarget = b.wanderAngle;
            } else {
              const sp = b.speed * Math.max(spec.wanderMul, 0.45) * B.foodHaste;
              b._dvx = (fdx / fd) * sp;
              b._dvy = (fdy / fd) * sp;
              b._faceTarget = Math.atan2(fdy, fdx);
              b.wanderAngle = b._faceTarget;
            }
          } else if (spec.ambush) {
            // Stonefish and Anglerfish lie still until something swims into reach.
            b._dvx = 0;
            b._dvy = 0;
            b._faceTarget = b.wanderAngle;
          } else {
            b.wanderT -= dt;
            if (b.wanderT <= 0) {
              b.wanderT = 1.6 + rand(g) * 2.4;
              b.wanderAngle += (rand(g) - 0.5) * 1.8;
            }
            let wx = Math.cos(b.wanderAngle), wy = Math.sin(b.wanderAngle);
            const m = 190;
            if (b.y < topSoft) wy += ((topSoft - b.y) / m) * 1.6;
            else if (b.y > bottomSoft) wy += ((bottomSoft - b.y) / m) * 1.6;
            // steer around islands while wandering (shallow reef only)
            if (!isTrench) {
              for (const isl of g.islands) {
                const ox = wrapDX(g, b.x - isl.x), oy = b.y - isl.y;
                const od = Math.hypot(ox, oy) || 1;
                const range = isl.r + 120;
                if (od < range) {
                  const push = ((range - od) / range) * 1.9;
                  wx += (ox / od) * push;
                  wy += (oy / od) * push;
                }
              }
            }
            const wl = Math.hypot(wx, wy) || 1;
            wx /= wl;
            wy /= wl;
            const sp = b.speed * spec.wanderMul;
            b._dvx = wx * sp;
            b._dvy = wy * sp;
            b._faceTarget = Math.atan2(wy, wx);
          }
        }
      }

      if (g.status !== 'playing') break;

      // Jellyfish sting: a periodic area pulse that hurts every reachable member of the school nearby.
      if (spec.sting && b.state === 'chase' && b.pulseCd <= 0) {
        const range = b.r * spec.sting.rangeMul;
        const hits = [];
        if (!g.player.hidden) {
          const check = (t) => {
            if (t.dead || t.onLand || R.isAirborne(t)) return;
            if (distW(g, b, t) <= range + t.r * 0.5) hits.push(t);
          };
          check(g.player);
          for (const a of g.allies) check(a);
        }
        if (hits.length) {
          b.pulseCd = spec.sting.every;
          const dmg = Math.max(1, Math.round(b.dmg * spec.sting.mul));
          let hurt = 0, dead = 0;
          for (const t of hits) {
            const res = hurtTarget(g, t, dmg, b, 'sting');
            if (res.dmg > 0) hurt++;
            if (res.dead) dead++;
            if (g.status !== 'playing') break;
          }
          g.events.push({ type: 'botSting', x: b.x, y: b.y, r: range, species: b.species, name: spec.name, hits: hurt, dead });
        }
      }

      if (g.status !== 'playing') break;

      // --- separation from other hostiles ---
      let sx = 0, sy = 0;
      for (const o of g.bots) {
        if (o === b || o.dead) continue;
        const ox = wrapDX(g, b.x - o.x), oy = b.y - o.y;
        const od2 = ox * ox + oy * oy;
        const minD = b.r + o.r + 2;
        if (od2 < minD * minD && od2 > 0.01) {
          const od = Math.sqrt(od2);
          const push = (minD - od) / minD;
          sx += (ox / od) * push;
          sy += (oy / od) * push;
        }
      }
      const dvx = b._dvx + sx * B.separation;
      const dvy = b._dvy + sy * B.separation;

      const a = 1 - Math.exp(-6 * dt);
      b.vx += (dvx - b.vx) * a;
      b.vy += (dvy - b.vy) * a;
      b.x += b.vx * dt;
      b.y += b.vy * dt;

      // islands block swimmers (slide along the shore), then keep hostiles in their zone
      resolveIslandCollision(g, b);
      b.x = wrapX(g, b.x);
      if (b.y < topY) { b.y = topY; if (b.vy < 0) b.vy = -b.vy * 0.4; }
      else if (b.y > bottomY) { b.y = bottomY; if (b.vy > 0) b.vy = -b.vy * 0.4; }

      b.facing = turnToward(b.facing, b._faceTarget, (b.state === 'chase' ? 9 : 4) * dt);
    }
  }

  // ---------------------------------------------------------------------------
  // Hiding & oxygen
  // ---------------------------------------------------------------------------

  /**
   * Hiding places: the whole school is hidden while the player is inside a spot that is
   * big enough (player.r <= spot.maxR) and cover has not been broken by an ambush boost.
   * Too-big creatures get a one-shot "hideTooBig" event when they swim into a spot.
   */
  function updateHide(g, dt) {
    const p = g.player;
    // Tick deep-zone retraction cooldowns and slow regrowth of unused cover.
    for (const h of g.hides) {
      if (!h.limited) continue;
      if (h.retractT > 0) {
        h.retractT = Math.max(0, h.retractT - dt);
        if (h.retractT === 0) h.energy = 1;
      } else if (h.energy < 1 && !(p.hidden && g.hideSpotId === h.id)) {
        h.energy = Math.min(1, h.energy + h.regenPerSec * dt);
      }
    }
    let inside = null;
    if (!p.onLand) {
      for (const h of g.hides) {
        if (wrapDistXY(g, p.x, p.y, h.x, h.y) <= h.r) { inside = h; break; }
      }
    }
    // Hysteresis: once hidden, cover holds until the centre passes the padded rim, so
    // wobbling on the edge of a spot cannot toggle hide/unhide every frame.
    let staySpot = null;
    if (p.hidden && !p.onLand) {
      const cur = g.hides.find((h) => h.id === g.hideSpotId);
      if (cur && p.r <= cur.maxR && wrapDistXY(g, p.x, p.y, cur.x, cur.y) <= cur.r + R.HIDE.exitPad) staySpot = cur;
    }
    g.insideHideId = inside ? inside.id : staySpot ? staySpot.id : 0;
    if (!inside && !staySpot) {
      g.hideSuppressed = false;
      g.lastTooBigSpot = 0;
    }
    if (inside && p.r > inside.maxR) {
      if (g.lastTooBigSpot !== inside.id) {
        g.lastTooBigSpot = inside.id;
        g.events.push({ type: 'hideTooBig', x: p.x, y: p.y, spotId: inside.id, kind: inside.kind, playerR: p.r, maxR: inside.maxR });
      }
    }

    // Limited deep-sea safe zones: cover is consumed while you hide (or breathe from a
    // zone's air pocket, even if you are too big to hide), then the zone retracts.
    const breathes = !!R.STAGES[p.stage].breathes;
    for (const h of g.hides) {
      if (!h.limited || h.retractT > 0) continue;
      const hiddenHere = p.hidden && g.hideSpotId === h.id;
      const inAirPocket = breathes && !p.airborne && wrapDistXY(g, p.x, p.y, h.x, h.y) <= h.r * R.TRENCH.airPocketRangeMul + p.r * 0.25;
      if (!hiddenHere && !inAirPocket) continue;
      h.energy = Math.max(0, h.energy - dt / Math.max(0.1, h.maxStay));
      if (h.energy <= 0) {
        h.energy = 0;
        h.retractT = h.retractTime;
        if (hiddenHere) {
          p.hidden = false;
          g.hideSpotId = 0;
          g.hideSuppressed = true; // must leave and let the zone regrow before hiding again
          staySpot = null;
          g.events.push({ type: 'unhide', x: p.x, y: p.y, reason: 'retract' });
        }
        g.events.push({ type: 'zoneRetract', x: h.x, y: h.y, spotId: h.id, kind: h.kind });
      }
    }

    const spot = staySpot || inside;
    const usable = !spot || !spot.limited || (spot.retractT <= 0 && spot.energy > 0);
    const now = !!spot && usable && p.r <= spot.maxR && !g.hideSuppressed;
    if (now && !p.hidden) {
      p.hidden = true;
      g.hideSpotId = spot.id;
      g.events.push({ type: 'hide', x: p.x, y: p.y, spotId: spot.id, kind: spot.kind, limited: !!spot.limited });
    } else if (!now && p.hidden) {
      const reason = inside && p.r > inside.maxR ? 'too-big' : 'left';
      p.hidden = false;
      g.hideSpotId = 0;
      g.events.push({ type: 'unhide', x: p.x, y: p.y, reason });
    }
  }

  /** Deep safe zones trap breathable bubbles: air-breathers refill near any live deep zone. */
  function inTrenchAirPocket(g, e) {
    for (const h of g.hides) {
      if (!h.limited) continue;
      if (h.retractT > 0 || h.energy <= 0) continue;
      if (wrapDistXY(g, e.x, e.y, h.x, h.y) <= h.r * R.TRENCH.airPocketRangeMul + e.r * 0.25) return true;
    }
    return false;
  }

  /**
   * Oxygen: air-breathing stages refill while flying in the sky band, at the water's
   * surface, resting on an island, or near a deep safe zone's trapped air bubbles, and
   * drain underwater. At zero oxygen they start drowning (damage over time) until they
   * reach air.
   */
  function updateBreath(g, dt) {
    const p = g.player;
    const st = R.STAGES[p.stage];
    p.airborne = R.isAirborne(p);
    p.atSurface = p.airborne || p.onLand || (p.y - p.r <= R.WATER.top + R.WORLD.breathBand);
    if (!st.breathes) {
      p.oxygen = 0;
      g.drowning = false;
      return;
    }
    const max = st.oxygen;
    const airPocket = inTrenchAirPocket(g, p);

    if (p.airborne || p.atSurface || airPocket) {
      const before = p.oxygen;
      p.oxygen = Math.min(max, p.oxygen + dt * R.OXYGEN.refillPerSec);
      g.drowning = false;
      g.drownAcc = 0;
      if (p.oxygen > max * 0.45) { g.breathWarned = false; g.drownWarned = false; }
      if (before < max && p.oxygen >= max) g.events.push({ type: 'breath', x: p.x, y: p.y });
      return;
    }

    p.oxygen = Math.max(0, p.oxygen - dt);
    if (p.oxygen > max * 0.45) g.breathWarned = false;

    if (p.oxygen <= 0) {
      g.drowning = true;
      if (!g.drownWarned) {
        g.drownWarned = true;
        g.events.push({ type: 'drowning', x: p.x, y: p.y });
      }
      if (p.invincible) return;
      const dps = p.maxHp * R.OXYGEN.drownFracPerSec;
      p.hp -= dps * dt;
      p.lastHurt = g.time;
      g.drownAcc += dps * dt;
      if (p.hp <= 0) {
        // Out of air ends the run on the very step HP reaches zero — never linger at negative HP.
        const dmg = Math.max(1, Math.round(g.drownAcc));
        g.drownAcc = 0;
        g.damageTaken += dmg;
        p.hp = 0;
        g.events.push({ type: 'drown', x: p.x, y: p.y, dmg, target: 'player', dead: true });
        endGame(g, 'out-of-air');
        return;
      }
      const tick = Math.max(1, Math.round(p.maxHp * 0.035));
      if (g.drownAcc >= tick) {
        const dmg = Math.round(g.drownAcc);
        g.drownAcc -= dmg;
        g.damageTaken += dmg;
        g.events.push({ type: 'drown', x: p.x, y: p.y, dmg, target: 'player', dead: false });
      }
      return;
    }

    g.drowning = false;
    if (!g.breathWarned && p.oxygen <= max * R.OXYGEN.warnFrac) {
      g.breathWarned = true;
      g.events.push({ type: 'breathLow', x: p.x, y: p.y, max });
    }
  }

  // ---------------------------------------------------------------------------
  // Food, fruit & spawning
  // ---------------------------------------------------------------------------

  function eatFood(g, collector, f) {
    f.eaten = true;
    g.foodEaten++;
    let type = R.FOOD.types[0];
    for (const t of R.FOOD.types) if (t.key === f.key) { type = t; break; }
    let xp = R.foodXpAt(type.xp, g.player.stage, collector.kind === 'ally');
    const moonBoost = f.key === 'meat' && g.bloodMoon;
    if (moonBoost) xp = Math.max(1, Math.round(xp * R.MOON.meatXpMul));
    g.events.push({ type: 'eat', x: f.x, y: f.y, xp, key: f.key, by: collector.kind, moon: moonBoost });
    addXp(g, xp);
  }

  function tryCollect(g, c, f, dt) {
    // Sky Motes only for airborne flyers; water food only for submerged eaters;
    // land-walkers standing on an island only munch fruit.
    if (!!f.air !== R.isAirborne(c)) return false;
    if (c.onLand) return false;
    const dx = wrapDX(g, c.x - f.x), dy = c.y - f.y;
    const d2 = dx * dx + dy * dy;
    const eatR = c.r + f.r + 5;
    if (d2 <= eatR * eatR) {
      eatFood(g, c, f);
      return true;
    }
    const magR = c.r * R.FOOD.magnetRangeMul + R.FOOD.magnetPad;
    if (d2 <= magR * magR && d2 > 0.01) {
      const d = Math.sqrt(d2);
      const pull = R.FOOD.magnetPull * (1 - d / magR + 0.25) * dt;
      f.x = wrapX(g, f.x + (dx / d) * pull);
      f.y += (dy / d) * pull;
      const damp = 1 - Math.min(1, 3 * dt);
      f.vx *= damp;
      f.vy *= damp;
    }
    return false;
  }

  /** Glowing Orbs: touch one in the trench to unlock one more Multiply copy slot. */
  function updateOrbs(g) {
    const p = g.player;
    if (p.dead) return;
    for (const o of g.orbs) {
      if (o.collected) continue;
      if (wrapDistXY(g, p.x, p.y, o.x, o.y) <= p.r + o.r + 6) collectOrb(g, o);
    }
  }

  function updateFood(g, dt) {
    for (const f of g.food) {
      if (f.eaten) continue;
      if (f.key === 'meat') {
        f.ttl -= dt;
        if (f.ttl <= 0) { f.eaten = true; continue; }
      }
      const y0 = f.air ? 18 : R.WATER.top + 14;
      const y1 = f.air ? R.WORLD.skyH - 18 : g.height - R.WORLD.pad - 4;
      f.x = wrapX(g, f.x + f.vx * dt);
      f.y += f.vy * dt;
      if (f.y < y0) { f.y = y0; f.vy = Math.abs(f.vy); } else if (f.y > y1) { f.y = y1; f.vy = -Math.abs(f.vy); }

      // water food drifts around islands instead of through them
      if (!f.air) {
        for (const isl of g.islands) {
          const dx = wrapDX(g, f.x - isl.x), dy = f.y - isl.y;
          const d = Math.hypot(dx, dy) || 1;
          const minD = isl.r + 16;
          if (d < minD) {
            const nx = dx / d, ny = dy / d;
            f.x = wrapX(g, isl.x + nx * minD);
            f.y = isl.y + ny * minD;
            const vn = f.vx * nx + f.vy * ny;
            if (vn < 0) { f.vx -= nx * vn * 1.6; f.vy -= ny * vn * 1.6; }
          }
        }
      }

      if (tryCollect(g, g.player, f, dt)) continue;
      for (const a of g.allies) {
        if (a.dead) continue;
        if (tryCollect(g, a, f, dt)) break;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Islands, plants & fruit
  // ---------------------------------------------------------------------------

  /** Grow one fruit on a plant's canopy (held) or drop it nearby on the ground (falling). */
  function spawnFruit(g, pl) {
    if (g.fruits.some((f) => f.plantId === pl.id && !f.eaten)) return null;
    const isl = g.islands.find((i) => i.id === pl.islandId);
    const F = R.FRUIT;
    const falling = rand(g) < F.fallChance;
    const ang = rand(g) * TAU;
    let x, y, fx, fy;
    if (falling) {
      const dd = randRange(g, F.fallDistMin, F.fallDistMax);
      x = pl.x + Math.cos(ang) * dd;
      y = pl.y + Math.sin(ang) * dd;
      fx = pl.x; fy = pl.y - pl.lift;
    } else {
      const dd = randRange(g, 2, F.heldOffset * 0.65);
      x = pl.x + Math.cos(ang) * dd * 1.35;
      y = pl.y - pl.lift + Math.sin(ang) * dd * 0.6;
      fx = x; fy = y;
    }
    if (isl) {
      const dx = x - isl.x, dy = y - isl.y, d = Math.hypot(dx, dy) || 1;
      const maxD = isl.r - 24;
      if (d > maxD) { x = isl.x + (dx / d) * maxD; y = isl.y + (dy / d) * maxD; }
    }
    const f = {
      id: g.nextId++,
      plantId: pl.id,
      islandId: pl.islandId,
      x, y, fx, fy,
      r: F.r,
      phase: rand(g) * TAU,
      state: falling ? 'falling' : 'held',
      t: 0,
      rot: randRange(g, -0.35, 0.35),
      spin: randRange(g, -2.5, 2.5),
      eaten: false,
    };
    g.fruits.push(f);
    pl.fruitId = f.id;
    g.events.push({ type: 'fruitGrow', x, y, falling, plantId: pl.id });
    return f;
  }

  /** Every tree and bush grows one fruit every 5 seconds (if it has none); falling fruit lands. */
  function updateFruits(g, dt) {
    const F = R.FRUIT;
    for (const pl of g.plants) {
      pl.timer -= dt;
      if (pl.timer <= 0) {
        pl.timer = F.produceEvery;
        const has = g.fruits.some((f) => f.plantId === pl.id && !f.eaten);
        if (!has) spawnFruit(g, pl);
      }
    }
    for (const f of g.fruits) {
      if (f.eaten) continue;
      if (f.state === 'falling') {
        f.t += dt;
        if (f.t >= F.fallTime) { f.t = F.fallTime; f.state = 'ground'; }
      }
    }
  }

  function eatFruit(g, c, f) {
    f.eaten = true;
    g.fruitEaten++;
    for (const pl of g.plants) if (pl.id === f.plantId) pl.fruitId = 0;
    const xp = R.foodXpAt(R.FRUIT.xp, g.player.stage, c.kind === 'ally');
    g.events.push({ type: 'eat', x: f.x, y: f.y, xp, key: 'fruit', by: c.kind });
    addXp(g, xp);
  }

  /** Land-walkers standing on an island munch ripe fruit nearby; fruit rolls toward them. */
  function collectFruits(g, dt) {
    if (!g.fruits.length) return;
    const F = R.FRUIT;
    const group = [g.player];
    for (const a of g.allies) group.push(a);
    for (const c of group) {
      if (c.dead || !c.onLand) continue;
      const st = R.STAGES[c.stage];
      if (!st.walks) continue;
      for (const f of g.fruits) {
        if (f.eaten || f.state === 'falling') continue;
        const dx = c.x - f.x, dy = c.y - f.y;
        const d2 = dx * dx + dy * dy;
        const eatR = c.r + f.r + 10;
        if (d2 <= eatR * eatR) { eatFruit(g, c, f); continue; }
        const pullR = c.r * F.ripple + F.ripplePad;
        if (d2 <= pullR * pullR && d2 > 1) {
          const d = Math.sqrt(d2);
          const step = Math.min(d * 0.5, 130 * dt * (1 - d / pullR + 0.4));
          let nx = f.x + (dx / d) * step, ny = f.y + (dy / d) * step;
          const isl = g.islands.find((i) => i.id === f.islandId);
          if (isl) {
            const ox = nx - isl.x, oy = ny - isl.y, od = Math.hypot(ox, oy) || 1;
            const maxD = isl.r - 16;
            if (od > maxD) { nx = isl.x + (ox / od) * maxD; ny = isl.y + (oy / od) * maxD; }
          }
          f.x = nx; f.y = ny;
        }
      }
    }
    if (g.fruits.some((f) => f.eaten)) g.fruits = g.fruits.filter((f) => !f.eaten);
  }

  function countFood(g, key) {
    let n = 0;
    for (const f of g.food) if (!f.eaten && f.key === key) n++;
    return n;
  }

  function botCap(g) {
    const B = R.BOT;
    return Math.min(
      B.hardCap,
      B.baseCap + g.player.stage * B.capPerStage + g.allies.length * B.capPerAlly + Math.floor(g.time / 35) * B.capPer35s
    );
  }

  function trenchBotCap(g) {
    const T = R.TRENCH;
    let speciesCap = 0;
    for (const h of R.HOSTILES) if (h.trench) speciesCap += h.maxAlive === undefined ? T.hardCap : h.maxAlive;
    return Math.min(speciesCap, T.hardCap, T.baseCap + g.player.stage * T.capPerStage + Math.floor(g.time / 40));
  }

  function aliveTrenchCount(g) {
    let n = 0;
    for (const b of g.bots) if (!b.dead && b.zone === 'trench') n++;
    return n;
  }

  function aliveReefCount(g) {
    let n = 0;
    for (const b of g.bots) if (!b.dead && b.zone !== 'trench') n++;
    return n;
  }

  function aliveSpeciesCount(g, key) {
    let n = 0;
    for (const b of g.bots) if (!b.dead && b.species === key) n++;
    return n;
  }

  /** Roll the species for the next arriving pack: only unlocked species in that zone with room. */
  function pickHostileSpecies(g, trench) {
    const stage = g.player.stage;
    const wantTrench = !!trench;
    let total = 0;
    const pool = [];
    for (const h of R.HOSTILES) {
      if (!!h.trench !== wantTrench) continue;
      if (stage < h.unlockStage) continue;
      if (h.maxAlive !== undefined && aliveSpeciesCount(g, h.key) >= h.maxAlive) continue;
      let w = h.weight;
      // spotlight freshly unlocked creatures for a couple of stages so the player meets them
      if (h.unlockStage > 0 && stage <= h.unlockStage + 1) w *= 3;
      pool.push({ h, w });
      total += w;
    }
    // No eligible species left (every species in this zone is at its maxAlive cap).
    if (!pool.length) return null;
    let roll = rand(g) * total;
    for (const e of pool) {
      roll -= e.w;
      if (roll <= 0) return e.h;
    }
    return pool[pool.length - 1].h;
  }

  function updateSpawns(g, dt) {
    const F = R.FOOD;
    // --- food refill keeps the reef (and the sky band) stocked ---
    g.foodBudget = Math.min(24, g.foodBudget + dt * F.refillPerSec);
    while (g.foodBudget >= 1) {
      let pick = null, bestDef = 0.0001;
      for (const t of F.types) {
        const target = F.targets[t.key] || 0;
        if (target <= 0) continue;
        const def = (target - countFood(g, t.key)) / target;
        if (def > bestDef) { bestDef = def; pick = t; }
      }
      if (!pick) { g.foodBudget = 0; break; }
      g.foodBudget -= 1;
      const pos = randomFoodPos(g, pick, F.minSpawnDist);
      g.food.push(makeFood(g, pick, pos.x, pos.y));
    }

    // --- hostile packs keep arriving; new species unlock as your legend grows ---
    g.packTimer -= dt;
    if (g.packTimer <= 0) {
      const cap = botCap(g);
      const alive = aliveReefCount(g);
      if (alive < cap) {
        const spec = pickHostileSpecies(g);
        let room = cap - alive;
        if (!spec) {
          g.packTimer = 1.2;
        } else {
          if (spec.maxAlive !== undefined) room = Math.min(room, Math.max(0, spec.maxAlive - aliveSpeciesCount(g, spec.key)));
          if (room > 0) {
            const size = Math.max(1, Math.min(room, randInt(g, spec.min, spec.max)));
            spawnPackAway(g, size, R.BOT.spawnMinDist, spec);
            g.packTimer = R.BOT.packDelay + rand(g) * 1.2;
          } else {
            g.packTimer = 1.2;
          }
        }
      } else {
        g.packTimer = 1.2;
      }
    }

    // --- deep trench predators keep prowling the dark below ---
    const T = R.TRENCH;
    g.trenchPackTimer -= dt;
    if (g.trenchPackTimer <= 0) {
      const tCap = trenchBotCap(g);
      const tAlive = aliveTrenchCount(g);
      if (tAlive < tCap) {
        const spec = pickHostileSpecies(g, true);
        let room = tCap - tAlive;
        if (!spec) {
          g.trenchPackTimer = 1.4;
        } else {
          if (spec.maxAlive !== undefined) room = Math.min(room, Math.max(0, spec.maxAlive - aliveSpeciesCount(g, spec.key)));
          if (room > 0) {
            const size = Math.max(1, Math.min(room, randInt(g, spec.min, spec.max)));
            spawnTrenchPack(g, size, T.spawnMinDist, spec);
            g.trenchPackTimer = T.packDelay + rand(g) * 1.3;
          } else {
            g.trenchPackTimer = 1.4;
          }
        }
      } else {
        g.trenchPackTimer = 1.4;
      }
    }
  }

  /** Blood Moon: starts after moonNext seconds, lasts MOON.duration, then a short break. */
  function updateMoon(g, dt) {
    const M = R.MOON;
    if (g.bloodMoon) {
      g.moonLeft = Math.max(0, g.moonLeft - dt);
      if (g.moonLeft <= 0) {
        g.bloodMoon = false;
        g.moonNext = randRange(g, M.breakMin, M.breakMax);
        g.events.push({ type: 'moonEnd' });
      }
    } else {
      g.moonNext = Math.max(0, g.moonNext - dt);
      if (g.moonNext <= 0) {
        g.bloodMoon = true;
        g.moonLeft = M.duration;
        g.moonCount++;
        g.events.push({ type: 'moonStart', duration: M.duration, meatXpMul: M.meatXpMul, speedMul: M.speedMul });
      }
    }
  }

  function updateRegen(g, dt) {
    const p = g.player;
    const st = R.STAGES[p.stage];
    if (!(p.hp > 0 && p.hp < p.maxHp)) return;
    if (g.time - p.lastHurt >= R.REGEN.delay) {
      p.hp = Math.min(p.maxHp, p.hp + p.maxHp * R.REGEN.perSec * dt);
    }
    // Clownfish ability — Anemone Home: slowly heals while hidden in an anemone cove.
    if (p.hidden && st.anemoneHome && hideKind(g, g.hideSpotId) === 'anemone') {
      p.hp = Math.min(p.maxHp, p.hp + p.maxHp * st.anemoneHome.regenPerSec * dt);
    }
  }

  // ---------------------------------------------------------------------------
  // Main step
  // ---------------------------------------------------------------------------

  function cleanup(g) {
    if (g.allies.some((a) => a.dead)) g.allies = g.allies.filter((a) => !a.dead);
    if (g.bots.some((b) => b.dead)) g.bots = g.bots.filter((b) => !b.dead);
    if (g.food.some((f) => f.eaten)) g.food = g.food.filter((f) => !f.eaten);
    if (g.fruits.some((f) => f.eaten)) g.fruits = g.fruits.filter((f) => !f.eaten);
  }

  function step(g, dt, input) {
    if (!g || g.status !== 'playing') return g;
    dt = Number.isFinite(dt) ? clamp(dt, 0, 0.05) : 0;
    if (dt <= 0) return g;

    let mx = input && Number.isFinite(input.moveX) ? input.moveX : 0;
    let my = input && Number.isFinite(input.moveY) ? input.moveY : 0;
    const ml = Math.hypot(mx, my);
    if (ml > 1) { mx /= ml; my /= ml; }
    g.lastMoveX = mx;
    g.lastMoveY = my;

    g.time += dt;
    const p = g.player;
    p.px = p.x; p.py = p.y;
    for (const a of g.allies) { a.px = a.x; a.py = a.y; }
    for (const b of g.bots) { b.px = b.x; b.py = b.y; }

    updatePlayerMovement(g, dt, mx, my);
    updateAlliesMovement(g, dt);
    updateLand(g);
    updateHide(g, dt);
    updateBreath(g, dt);

    if (g.status === 'playing') {
      playerSideAttacks(g, dt);
      updateBots(g, dt);
      if (g.status === 'playing') {
        updateFood(g, dt);
        updateOrbs(g);
        collectFruits(g, dt);
        updateFruits(g, dt);
        updateSpawns(g, dt);
        updateRegen(g, dt);
        updateMoon(g, dt);
      }
    }

    cleanup(g);
    return g;
  }

  // ---------------------------------------------------------------------------
  // Debug helpers (used by tests and browser debug hooks; deterministic)
  // ---------------------------------------------------------------------------

  function debugSpawnBot(g, x, y, wanderAngle, speciesKey) {
    const b = makeBot(g, x, y, -1, wanderAngle, hostileSpec(speciesKey));
    return b.id;
  }
  function debugSpawnBotNearPlayer(g, dx, dy, speciesKey) {
    dx = Number.isFinite(dx) ? dx : 220;
    dy = Number.isFinite(dy) ? dy : 0;
    return debugSpawnBot(g, g.player.x + dx, g.player.y + dy, Math.atan2(-dy, -dx), speciesKey);
  }
  function debugHurtPlayer(g, amount) {
    if (g.status !== 'playing') return;
    const p = g.player;
    const st = R.STAGES[p.stage];
    const raw = Math.max(0, Number.isFinite(amount) ? amount : 0);
    if (raw <= 0) return;
    const dmg = st.armor ? Math.max(1, Math.round(raw * st.armor)) : Math.round(raw);
    p.hp -= dmg;
    p.hitFlash = 0.18;
    p.lastHurt = g.time;
    g.damageTaken += dmg;
    const dead = p.hp <= 0;
    g.events.push({ type: 'hurt', x: p.x, y: p.y, dmg, target: 'player', dead });
    if (dead) { p.hp = 0; endGame(g, 'overwhelmed'); }
  }
  function debugTeleport(g, x, y) {
    const p = g.player;
    p.boostT = 0;
    p.x = wrapX(g, x);
    p.y = clamp(y, R.topFor(p), g.height - R.WORLD.pad - p.r);
    p.px = p.x; p.py = p.y; p.vx = 0; p.vy = 0;
  }
  function debugSpawnFoodAt(g, key, x, y) {
    let type = R.FOOD.types[0];
    for (const t of R.FOOD.types) if (t.key === key) type = t;
    const f = makeFood(g, type, wrapX(g, x), clamp(y, type.air ? 20 : R.WATER.top + 20, type.air ? R.WORLD.skyH - 20 : g.height - 20));
    g.food.push(f);
    return f.id;
  }
  function debugCollectOrb(g, index) {
    const orb = g.orbs[index | 0];
    if (!orb) return 0;
    collectOrb(g, orb);
    return g.orbsFound;
  }
  function debugClearBots(g) {
    g.bots.length = 0;
  }
  function debugDropMeat(g, x, y) {
    const f = dropMeat(g, x, y);
    return f ? f.id : 0;
  }
  function debugGrowFruit(g, plantIndex) {
    const pl = g.plants[plantIndex | 0];
    if (!pl) return 0;
    const f = spawnFruit(g, pl);
    return f ? f.id : 0;
  }

  function summary(g) {
    const hostilesBySpecies = {};
    for (const b of g.bots) if (!b.dead) hostilesBySpecies[b.species] = (hostilesBySpecies[b.species] || 0) + 1;
    return {
      seed: g.seed,
      time: +g.time.toFixed(2),
      status: g.status,
      overReason: g.overReason,
      won: g.won,
      victoryTime: g.victoryTime === null ? null : +g.victoryTime.toFixed(2),
      stage: g.stage,
      stageName: R.STAGES[g.stage].name,
      sparks: g.sparks,
      sparksEarned: g.sparksEarned,
      totalXp: g.totalXp,
      foodEaten: g.foodEaten,
      fruitEaten: g.fruitEaten,
      botKills: g.botKills,
      clonesMade: g.clonesMade,
      evolves: g.evolves,
      boosts: g.boosts,
      ambushes: g.ambushes,
      allies: g.allies.length,
      maxCopies: maxCopies(g),
      orbsFound: g.orbsFound,
      orbsRemaining: g.orbs.filter((o) => !o.collected).length,
      foodStolen: g.foodStolen,
      alliesLost: g.alliesLost,
      bots: g.bots.length,
      trenchBots: aliveTrenchCount(g),
      hostilesBySpecies,
      food: g.food.length,
      fruits: g.fruits.length,
      damageTaken: g.damageTaken,
      hp: +g.player.hp.toFixed(1),
      maxHp: g.player.maxHp,
      oxygen: +g.player.oxygen.toFixed(1),
      hidden: !!g.player.hidden,
      airborne: !!g.player.airborne,
      onLand: !!g.player.onLand,
      bloodMoon: g.bloodMoon,
      moonLeft: +g.moonLeft.toFixed(1),
      moons: g.moonCount,
    };
  }

  R.Engine = {
    createGame,
    step,
    addXp,
    evolve,
    multiply,
    boost,
    botCap,
    formationOffset,
    summary,
    _internals: { endGame, aggro, makeBot, spawnPackAway, pickHostileSpecies, spawnFruit, entityById },
    debug: {
      spawnBot: debugSpawnBot,
      spawnBotNearPlayer: debugSpawnBotNearPlayer,
      hurtPlayer: debugHurtPlayer,
      teleport: debugTeleport,
      spawnFoodAt: debugSpawnFoodAt,
      clearBots: debugClearBots,
      dropMeat: debugDropMeat,
      growFruit: debugGrowFruit,
      collectOrb: debugCollectOrb,
    },
  };
})();
