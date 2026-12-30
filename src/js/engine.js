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
 *   - Clownfish bots (always stage 0) wander in packs. When one spots you or an ally it
 *     alerts its packmates and they chase and bite.
 *   - Hiding spots (anemone coves) conceal your whole school: bots cannot see or bite you,
 *     and you do not auto-attack while hidden. Boost (or leaving the cove) breaks cover;
 *     boosting out of hiding is an ambush strike with bonus damage.
 *   - The map has a sky band across the top. Winged stages (Flying Fish, Sea Eagle) can fly
 *     there, untouchable by underwater bots, and eat Sky Motes. Air-breathing stages (Beluga,
 *     Flying Fish, Sea Eagle) have an oxygen bar that drains underwater and refills in the
 *     sky or at the water's surface. At zero oxygen they start drowning.
 */
(function () {
  const R = globalThis.Reefborn;
  const TAU = Math.PI * 2;

  // ---------------------------------------------------------------------------
  // Small math helpers
  // ---------------------------------------------------------------------------

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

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

  /** Clamp an entity to the world, respecting the water top / sky band rules. */
  function clampEntity(g, e) {
    const pad = R.WORLD.pad;
    const lo = pad + e.r;
    const hiX = g.width - pad - e.r;
    const top = R.topFor(e);
    const hiY = g.height - pad - e.r;
    if (e.x < lo) { e.x = lo; if (e.vx < 0) e.vx = 0; }
    else if (e.x > hiX) { e.x = hiX; if (e.vx > 0) e.vx = 0; }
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
      version: 2,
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
      botKills: 0,
      clonesMade: 0,
      evolves: 0,
      alliesLost: 0,
      damageTaken: 0,
      boosts: 0,
      ambushes: 0,
      // hiding
      hides: [],
      hideSpotId: 0, // spot the player is hidden in (0 = not hidden)
      insideHideId: 0, // spot the player's body is inside, even if cover is suppressed
      hideSuppressed: false, // true after an ambush boost until the player leaves the cove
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
      foodBudget: 0,
      packsSpawned: 0,
      nextPackId: 1,
    };

    g.player = makePlayer(g);
    seedHides(g);
    seedFood(g);
    seedBots(g);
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
      boostCd: 0,
      boostDx: 1,
      boostDy: 0,
      oxygen: 0,
      airborne: false,
      atSurface: false,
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

  /** Pick hiding spots (anemone coves) spread across the water, away from the start. */
  function seedHides(g) {
    const H = R.HIDE;
    g.hides = [];
    const top = R.WATER.top + 230;
    const bottom = g.height - 250;
    const cx = g.width / 2, cy = R.WATER.cy;
    for (let i = 0; i < H.count; i++) {
      let placed = false;
      for (let attempt = 0; attempt < 400 && !placed; attempt++) {
        const loose = attempt > 260;
        const x = randRange(g, H.edgeMargin, g.width - H.edgeMargin);
        const y = randRange(g, top, bottom);
        if (Math.hypot(x - cx, y - cy) < H.startClear) continue;
        let ok = true;
        for (const h of g.hides) {
          const min = loose ? H.minSpacing * 0.62 : H.minSpacing;
          if (Math.hypot(x - h.x, y - h.y) < min) { ok = false; break; }
        }
        if (!ok) continue;
        g.hides.push({ id: i + 1, x, y, r: H.radius, phase: rand(g) * TAU });
        placed = true;
      }
      if (!placed) {
        const a = (i / H.count) * TAU + 0.6;
        g.hides.push({
          id: i + 1,
          x: cx + Math.cos(a) * (g.width * 0.28),
          y: cy + Math.sin(a) * ((g.height - R.WORLD.skyH) * 0.28),
          r: H.radius, phase: rand(g) * TAU,
        });
      }
    }
  }

  function randomFoodPos(g, type, minPlayerDist) {
    let x = 0, y = 0;
    for (let i = 0; i < 6; i++) {
      x = randRange(g, 36, g.width - 36);
      if (type.air) {
        y = randRange(g, R.WORLD.airFoodPad, R.WORLD.skyH - R.WORLD.airFoodPad);
      } else {
        y = randRange(g, R.WATER.top + 26, g.height - 30);
      }
      const dx = x - g.player.x, dy = y - g.player.y;
      if (dx * dx + dy * dy >= minPlayerDist * minPlayerDist) break;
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

  function makeBot(g, x, y, packId, wanderAngle) {
    const B = R.BOT;
    const padX = R.WORLD.pad + B.r;
    const topY = R.WATER.top + B.r + 10;
    x = clamp(x, padX, g.width - padX);
    y = clamp(y, topY, g.height - padX);
    if (!Number.isFinite(wanderAngle)) wanderAngle = rand(g) * TAU;
    const b = {
      id: g.nextId++,
      kind: 'bot',
      stage: 0,
      x, y, px: x, py: y,
      vx: Math.cos(wanderAngle) * B.speed * B.wanderSpeed,
      vy: Math.sin(wanderAngle) * B.speed * B.wanderSpeed,
      facing: wanderAngle,
      r: B.r,
      hp: B.hp,
      maxHp: B.hp,
      state: 'wander',
      targetId: 0,
      biteCd: rand(g) * B.biteCd,
      hitFlash: 0,
      alertT: 0,
      wanderT: randRange(g, 1.2, 3.4),
      wanderAngle,
      packId,
      dead: false,
      phase: rand(g) * TAU,
    };
    g.bots.push(b);
    return b;
  }

  /** Spawn a pack of clownfish bots in the water, away from the player. */
  function spawnPackAway(g, size, minDist) {
    const m = 230;
    const top = R.WATER.top + 250;
    const bottom = g.height - 230;
    let cx = 0, cy = 0, found = false, bestD = -1, bx = 0, by = 0;
    for (let i = 0; i < 20; i++) {
      const x = randRange(g, m, g.width - m);
      const y = randRange(g, top, bottom);
      const d = Math.hypot(x - g.player.x, y - g.player.y);
      if (d > bestD) { bestD = d; bx = x; by = y; }
      if (d >= minDist) { cx = x; cy = y; found = true; break; }
    }
    if (!found) { cx = bx; cy = by; }
    const packId = g.nextPackId++;
    const baseAngle = rand(g) * TAU;
    g.packsSpawned++;
    for (let i = 0; i < size; i++) {
      const ang = rand(g) * TAU;
      const rad = randRange(g, 18, 74);
      makeBot(g, cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad, packId, baseAngle + randRange(g, -0.5, 0.5));
    }
  }

  function seedBots(g) {
    let remaining = R.BOT.initial;
    let guard = 0;
    while (remaining > 0 && guard++ < 20) {
      const size = Math.min(remaining, randInt(g, R.BOT.packMin, R.BOT.packMax));
      spawnPackAway(g, size, 620);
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
      const dx = b.x - e.x, dy = b.y - e.y;
      const d = Math.hypot(dx, dy);
      if (d <= e.r * reachMul + b.r && d < bestD) { best = b; bestD = d; }
    }
    return best;
  }

  function botsInArc(g, e, st, reachMul, arcMul) {
    const rm = reachMul || 1, am = arcMul || 1;
    const reach = e.r * st.reach * rm;
    const arc = st.arc * am;
    const out = [];
    for (const b of g.bots) {
      if (b.dead) continue;
      const dx = b.x - e.x, dy = b.y - e.y;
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

  /**
   * Nearest alive player-side entity within range.
   * Returns null while the player is hidden or flying above the water — bots cannot
   * see or reach the school in either state.
   * When visionLimit is true the range is min(maxRange, B.vision + target.r * 2),
   * so bigger evolved animals are spotted from further away.
   */
  function nearestTarget(g, x, y, maxRange, visionLimit) {
    if (g.player.hidden || g.player.airborne) return null;
    let best = null, bestD = Infinity;
    const B = R.BOT;
    const check = (t) => {
      if (t.dead) return;
      const d = Math.hypot(t.x - x, t.y - y);
      const range = visionLimit ? Math.min(maxRange, B.vision + t.r * B.visionPerRadius) : maxRange;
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
    clampEntity(g, p);

    for (const a of g.allies) {
      a.stage = g.stage;
      a.r = st.r;
      a.maxHp = R.allyMaxHp(st);
      a.hp = a.maxHp;
      a.speed = st.speed;
      a.dmg = R.allyDmg(st);
      a.pulseCd = 0.5;
      clampEntity(g, a);
    }
    g.xpMax = R.XP_PER_SPARK[g.stage];

    g.events.push({ type: 'evolve', stage: g.stage, x: p.x, y: p.y, name: st.name, power: st.power });
    if (g.stage === R.MAX_STAGE) {
      g.won = true;
      g.victoryTime = g.time;
      g.events.push({ type: 'victory', x: p.x, y: p.y });
    }
    return { ok: true, stage: g.stage };
  }

  function multiply(g) {
    if (g.status !== 'playing') return { ok: false, reason: 'over' };
    if (g.sparks < 1) return { ok: false, reason: 'no-spark' };
    if (g.allies.length >= R.MAX_SCHOOL) return { ok: false, reason: 'school-full' };

    g.sparks--;
    g.clonesMade++;
    const p = g.player;
    const st = R.STAGES[p.stage];
    const n = g.allies.length + 1;
    const off = formationOffset(p.facing, p.r, g.allies.length, n);
    const hp = R.allyMaxHp(st);
    const a = {
      id: g.nextId++,
      kind: 'ally',
      stage: g.stage,
      x: p.x + off.x,
      y: p.y + off.y,
      px: p.x + off.x,
      py: p.y + off.y,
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
      phase: rand(g) * TAU,
    };
    clampEntity(g, a);
    g.allies.push(a);
    p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * R.ALLY.healOnClone));
    g.events.push({ type: 'clone', x: a.x, y: a.y, count: g.allies.length, id: a.id });
    return { ok: true, count: g.allies.length };
  }

  /**
   * Boost: a short dash. If not airborne it also strikes every bot in a wide arc
   * for 1.5× damage (2× and "ambush" when used to break cover from hiding).
   * Boosting while hidden makes you unhidden.
   */
  function boost(g) {
    if (!g || g.status !== 'playing') return { ok: false, reason: 'over' };
    const p = g.player;
    if (p.boostCd > 0) return { ok: false, reason: 'cooldown' };
    const B = R.BOOST;

    let dx = g.lastMoveX, dy = g.lastMoveY;
    const ml = Math.hypot(dx, dy);
    if (ml > 0.15) { dx /= ml; dy /= ml; } else { dx = Math.cos(p.facing); dy = Math.sin(p.facing); }

    const ambush = !!p.hidden;
    const airborne = R.isAirborne(p);
    if (ambush) {
      p.hidden = false;
      g.hideSpotId = 0;
      g.hideSuppressed = true; // must leave the cove before it can hide you again
      g.events.push({ type: 'unhide', x: p.x, y: p.y, reason: 'boost' });
    }

    p.facing = Math.atan2(dy, dx);
    p.boostDx = dx;
    p.boostDy = dy;
    p.boostT = B.dashTime;
    p.boostCd = B.cooldown;
    p.vx = dx * B.dashSpeed;
    p.vy = dy * B.dashSpeed;
    g.boosts++;
    if (ambush) g.ambushes++;

    let hits = 0, killed = 0;
    if (!airborne) {
      const mult = ambush ? B.ambushMul : B.dmgMul;
      const group = [p];
      for (const a of g.allies) if (!a.dead) group.push(a);
      for (const e of group) {
        const st = R.STAGES[e.stage];
        const base = e.kind === 'player' ? st.dmg : R.allyDmg(st);
        const dmg = Math.max(1, Math.round(base * mult));
        const targets = botsInArc(g, e, st, B.reachMul, B.arcMul);
        for (const b of targets) {
          if (damageBot(g, e, b, dmg, 'boost', B.knockback)) killed++;
        }
        hits += targets.length;
        if (e.kind === 'player') e.biteCd = Math.max(e.biteCd, 0.28);
      }
    }
    g.events.push({ type: 'boost', x: p.x, y: p.y, dirX: dx, dirY: dy, ambush, airborne, hits, killed });
    return { ok: true, ambush, airborne, hits, killed };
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
  // Damage
  // ---------------------------------------------------------------------------

  function aggro(g, bot, target, spread, silent) {
    if (bot.dead || !target || target.dead) return;
    bot.state = 'chase';
    bot.targetId = target.id;
    if (bot.alertT <= 0) bot.alertT = 0.7;
    if (!silent) g.events.push({ type: 'alert', x: bot.x, y: bot.y });
    if (spread) {
      const r2 = R.BOT.alertRadius * R.BOT.alertRadius;
      for (const o of g.bots) {
        if (o === bot || o.dead || o.state === 'chase') continue;
        const dx = o.x - bot.x, dy = o.y - bot.y;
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
    const f = makeFood(g, type, clamp(x, 30, g.width - 30), clamp(y, R.WATER.top + 20, g.height - 30));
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
    const xp = R.BOT.xpBase + g.player.stage * R.BOT.xpPerStage;
    let healed = 0;
    const kst = R.STAGES[killer.stage];
    if (kst.feast && !killer.dead) {
      const before = killer.hp;
      killer.hp = Math.min(killer.maxHp, killer.hp + Math.max(1, Math.round(killer.maxHp * kst.feast)));
      healed = killer.hp - before;
    }
    g.events.push({ type: 'botDied', x: bot.x, y: bot.y, xp, cause, by: killer.kind, healed });
    addXp(g, xp);
  }

  /** Returns true when the bot died. */
  function damageBot(g, attacker, bot, dmg, cause, kbOverride) {
    if (bot.dead) return false;
    bot.hp -= dmg;
    bot.hitFlash = 0.14;
    const dx = bot.x - attacker.x, dy = bot.y - attacker.y;
    const d = Math.hypot(dx, dy) || 1;
    const kb = kbOverride || (cause === 'pulse' ? 110 : 250);
    bot.vx += (dx / d) * kb;
    bot.vy += (dy / d) * kb;
    if (bot.state === 'wander' && !attacker.dead) aggro(g, bot, attacker, false, true);
    g.events.push({ type: 'hit', x: bot.x, y: bot.y, dmg, cause, target: 'bot', killed: bot.hp <= 0 });
    if (bot.hp <= 0) {
      killBot(g, attacker, bot, cause);
      return true;
    }
    return false;
  }

  function botBite(g, b, t) {
    if (b.dead || t.dead) return;
    b.biteCd = R.BOT.biteCd * (0.86 + rand(g) * 0.28);
    if (t.invincible) return;

    const tst = R.STAGES[t.stage];
    let dmg = R.BOT.dmg;
    if (tst.armor) dmg = Math.max(1, Math.round(dmg * tst.armor));
    t.hp -= dmg;
    t.hitFlash = 0.18;
    const dead = t.hp <= 0;
    g.events.push({ type: 'hurt', x: t.x, y: t.y, dmg, target: t.kind === 'player' ? 'player' : 'ally', dead });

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
    if (tst.thorns && !b.dead) damageBot(g, t, b, R.thornsFor(tst), 'thorns');
  }

  // ---------------------------------------------------------------------------
  // Movement & AI
  // ---------------------------------------------------------------------------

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
    p.boostCd = Math.max(0, p.boostCd - dt);

    // mid-dash: keep momentum along the boost direction, ignore steering
    if (p.boostT > 0) {
      p.boostT = Math.max(0, p.boostT - dt);
      const f = p.boostT / R.BOOST.dashTime;
      const bsp = R.BOOST.dashEndSpeed + (R.BOOST.dashSpeed - R.BOOST.dashEndSpeed) * f;
      p.vx = p.boostDx * bsp;
      p.vy = p.boostDy * bsp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      clampEntity(g, p);
      return;
    }

    const canFight = !p.hidden && !R.isAirborne(p);
    const aim = canFight ? nearestBotInAim(g, p, st.reach * 1.28) : null;
    if (aim) p.facing = turnToward(p.facing, Math.atan2(aim.y - p.y, aim.x - p.x), 15 * dt);
    const moving = Math.hypot(mx, my) > 0.05;
    if (!aim && moving) p.facing = turnToward(p.facing, Math.atan2(my, mx), 13 * dt);
    const k = moving ? 12 : 9;
    const a = 1 - Math.exp(-k * dt);
    const sp = p.speed * (p.hidden ? R.HIDE.speedMul : 1);
    p.vx += (mx * sp - p.vx) * a;
    p.vy += (my * sp - p.vy) * a;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    clampEntity(g, p);
  }

  function updateAlliesMovement(g, dt) {
    const p = g.player;
    const n = g.allies.length;
    if (!n) return;
    const canFight = !p.hidden && !R.isAirborne(p);
    for (let i = 0; i < n; i++) {
      const a = g.allies[i];
      if (a.dead) continue;
      const st = R.STAGES[a.stage];
      a.hitFlash = Math.max(0, a.hitFlash - dt);

      const off = formationOffset(p.facing, p.r, i, n);
      const tx = p.x + off.x, ty = p.y + off.y;
      const dx = tx - a.x, dy = ty - a.y;
      const d = Math.hypot(dx, dy);
      let dvx, dvy, k = 8;
      if (d > a.r * 0.3) {
        const arrive = clamp(d / (a.r * 1.0), 0.2, 1);
        const boostMul = p.boostT > 0 ? 2.4 : d > a.r * 2.2 ? 1.65 : 1.22;
        const sp = st.speed * boostMul * arrive;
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
      clampEntity(g, a);

      const aim = canFight ? nearestBotInAim(g, a, st.reach * 1.28) : null;
      if (aim) a.facing = turnToward(a.facing, Math.atan2(aim.y - a.y, aim.x - a.x), 13 * dt);
      else if (d < a.r * 1.3) a.facing = turnToward(a.facing, p.facing, 9 * dt);
      else if (Math.hypot(a.vx, a.vy) > 24) a.facing = turnToward(a.facing, Math.atan2(a.vy, a.vx), 9 * dt);
    }
  }

  function playerSideAttacks(g, dt) {
    const p = g.player;
    const group = [p];
    for (const a of g.allies) group.push(a);
    const passive = p.hidden || p.airborne; // hidden or flying: cooldowns tick, but no attacks
    for (const e of group) {
      if (e.dead) continue;
      const st = R.STAGES[e.stage];
      e.biteCd = Math.max(0, e.biteCd - dt);
      if (st.pulse) e.pulseCd = Math.max(0, e.pulseCd - dt);
      if (passive) continue;

      if (e.biteCd <= 0) {
        const hits = botsInArc(g, e, st);
        if (hits.length) {
          e.biteCd = st.biteCd;
          const dmg = e.kind === 'player' ? st.dmg : R.allyDmg(st);
          let killed = 0;
          for (const b of hits) if (damageBot(g, e, b, dmg, 'bite')) killed++;
          g.events.push({
            type: 'bite',
            x: e.x + Math.cos(e.facing) * e.r * 1.25,
            y: e.y + Math.sin(e.facing) * e.r * 1.25,
            by: e.kind, hits: hits.length, killed,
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
          if (!b.dead && dist(b, e) <= range + b.r * 0.5) hits.push(b);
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
    const topY = R.WATER.top + B.r + 10;
    const bottomY = g.height - R.WORLD.pad - B.r;
    const topSoft = R.WATER.top + 190;
    for (const b of g.bots) {
      if (b.dead) continue;
      b.biteCd = Math.max(0, b.biteCd - dt);
      b.hitFlash = Math.max(0, b.hitFlash - dt);
      b.alertT = Math.max(0, b.alertT - dt);

      // --- perception / state switches ---
      if (b.state === 'chase') {
        let t = findTarget(g, b.targetId);
        if (t && (g.player.hidden || g.player.airborne)) t = null;
        if (t && dist(b, t) > B.loseRange) t = null;
        const near = nearestTarget(g, b.x, b.y, B.loseRange, false);
        if (near && (!t || dist(b, near) < dist(b, t) - 30)) {
          t = near;
          b.targetId = near.id;
        }
        if (!t) {
          b.state = 'wander';
          b.targetId = 0;
          b.wanderT = 1 + rand(g) * 2;
        } else {
          const dx = t.x - b.x, dy = t.y - b.y;
          const d = Math.hypot(dx, dy) || 1;
          const sp = B.speed * B.chaseSpeed;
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
        const seen = nearestTarget(g, b.x, b.y, B.vision, true);
        if (seen) {
          aggro(g, b, seen, true, false);
          // Fall through so the bot starts chasing this very step.
          const dx = seen.x - b.x, dy = seen.y - b.y;
          const d = Math.hypot(dx, dy) || 1;
          const sp = B.speed * B.chaseSpeed;
          b._dvx = (dx / d) * sp;
          b._dvy = (dy / d) * sp;
          b._faceTarget = Math.atan2(dy, dx);
          b.wanderAngle = b._faceTarget;
        } else {
          b.wanderT -= dt;
          if (b.wanderT <= 0) {
            b.wanderT = 1.6 + rand(g) * 2.4;
            b.wanderAngle += (rand(g) - 0.5) * 1.8;
          }
          let wx = Math.cos(b.wanderAngle), wy = Math.sin(b.wanderAngle);
          const m = 190;
          if (b.x < m) wx += ((m - b.x) / m) * 1.6;
          else if (b.x > g.width - m) wx -= ((b.x - (g.width - m)) / m) * 1.6;
          if (b.y < topSoft) wy += ((topSoft - b.y) / m) * 1.6;
          else if (b.y > g.height - m) wy -= ((b.y - (g.height - m)) / m) * 1.6;
          const wl = Math.hypot(wx, wy) || 1;
          wx /= wl;
          wy /= wl;
          const sp = B.speed * B.wanderSpeed;
          b._dvx = wx * sp;
          b._dvy = wy * sp;
          b._faceTarget = Math.atan2(wy, wx);
        }
      }

      if (g.status !== 'playing') break;

      // --- separation from other bots ---
      let sx = 0, sy = 0;
      for (const o of g.bots) {
        if (o === b || o.dead) continue;
        const ox = b.x - o.x, oy = b.y - o.y;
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

      const loX = R.WORLD.pad + b.r, hiX = g.width - R.WORLD.pad - b.r;
      if (b.x < loX) { b.x = loX; if (b.vx < 0) b.vx = -b.vx * 0.4; }
      else if (b.x > hiX) { b.x = hiX; if (b.vx > 0) b.vx = -b.vx * 0.4; }
      if (b.y < topY) { b.y = topY; if (b.vy < 0) b.vy = -b.vy * 0.4; }
      else if (b.y > bottomY) { b.y = bottomY; if (b.vy > 0) b.vy = -b.vy * 0.4; }

      b.facing = turnToward(b.facing, b._faceTarget, (b.state === 'chase' ? 9 : 4) * dt);
    }
  }

  // ---------------------------------------------------------------------------
  // Hiding & oxygen
  // ---------------------------------------------------------------------------

  /**
   * Hiding spots: the whole school is hidden while the player is inside a cove and
   * cover has not been broken by an ambush boost. After an ambush boost the cove stays
   * "spent" (hideSuppressed) until the player leaves it.
   */
  function updateHide(g) {
    const p = g.player;
    let insideId = 0;
    for (const h of g.hides) {
      if (Math.hypot(p.x - h.x, p.y - h.y) <= h.r + p.r * 0.25) { insideId = h.id; break; }
    }
    g.insideHideId = insideId;
    if (insideId === 0) g.hideSuppressed = false;
    const now = insideId !== 0 && !g.hideSuppressed;
    if (now && !p.hidden) {
      p.hidden = true;
      g.hideSpotId = insideId;
      g.events.push({ type: 'hide', x: p.x, y: p.y, spotId: insideId });
    } else if (!now && p.hidden) {
      p.hidden = false;
      g.hideSpotId = 0;
      g.events.push({ type: 'unhide', x: p.x, y: p.y, reason: insideId ? 'boost' : 'left' });
    }
  }

  /**
   * Oxygen: air-breathing stages (Beluga, Flying Fish, Sea Eagle) refill while
   * airborne in the sky band or at the water's surface, and drain underwater.
   * At zero oxygen they start drowning (damage over time) until they reach air.
   */
  function updateBreath(g, dt) {
    const p = g.player;
    const st = R.STAGES[p.stage];
    p.airborne = R.isAirborne(p);
    p.atSurface = p.airborne || (p.y - p.r <= R.WATER.top + R.WORLD.breathBand);
    if (!st.breathes) {
      p.oxygen = 0;
      g.drowning = false;
      return;
    }
    const max = st.oxygen;

    if (p.airborne || p.atSurface) {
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
      const tick = Math.max(1, Math.round(p.maxHp * 0.035));
      if (g.drownAcc >= tick) {
        const dmg = Math.round(g.drownAcc);
        g.drownAcc -= dmg;
        g.damageTaken += dmg;
        const dead = p.hp <= 0;
        if (dead) p.hp = 0;
        g.events.push({ type: 'drown', x: p.x, y: p.y, dmg, target: 'player', dead });
        if (dead) endGame(g, 'out-of-air');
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
  // Food & spawning
  // ---------------------------------------------------------------------------

  function eatFood(g, collector, f) {
    f.eaten = true;
    g.foodEaten++;
    let type = R.FOOD.types[0];
    for (const t of R.FOOD.types) if (t.key === f.key) { type = t; break; }
    const xp = R.foodXpAt(type.xp, g.player.stage, collector.kind === 'ally');
    g.events.push({ type: 'eat', x: f.x, y: f.y, xp, key: f.key, by: collector.kind });
    addXp(g, xp);
  }

  function tryCollect(g, c, f, dt) {
    // Sky Motes can only be eaten while flying; water food only while submerged.
    if (!!f.air !== R.isAirborne(c)) return false;
    const dx = c.x - f.x, dy = c.y - f.y;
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
      f.x += (dx / d) * pull;
      f.y += (dy / d) * pull;
      const damp = 1 - Math.min(1, 3 * dt);
      f.vx *= damp;
      f.vy *= damp;
    }
    return false;
  }

  function updateFood(g, dt) {
    for (const f of g.food) {
      if (f.eaten) continue;
      if (f.key === 'meat') {
        f.ttl -= dt;
        if (f.ttl <= 0) { f.eaten = true; continue; }
      }
      const x0 = R.WORLD.pad + 4, x1 = g.width - R.WORLD.pad - 4;
      const y0 = f.air ? 18 : R.WATER.top + 14;
      const y1 = f.air ? R.WORLD.skyH - 18 : g.height - R.WORLD.pad - 4;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      if (f.x < x0) { f.x = x0; f.vx = Math.abs(f.vx); } else if (f.x > x1) { f.x = x1; f.vx = -Math.abs(f.vx); }
      if (f.y < y0) { f.y = y0; f.vy = Math.abs(f.vy); } else if (f.y > y1) { f.y = y1; f.vy = -Math.abs(f.vy); }

      if (tryCollect(g, g.player, f, dt)) continue;
      for (const a of g.allies) {
        if (a.dead) continue;
        if (tryCollect(g, a, f, dt)) break;
      }
    }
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

    // --- clownfish packs keep arriving, scaled to your growing legend ---
    g.packTimer -= dt;
    if (g.packTimer <= 0) {
      const cap = botCap(g);
      const alive = g.bots.length;
      if (alive < cap) {
        const size = Math.min(cap - alive, randInt(g, R.BOT.packMin, R.BOT.packMax));
        spawnPackAway(g, size, R.BOT.spawnMinDist);
        g.packTimer = R.BOT.packDelay + rand(g) * 1.2;
      } else {
        g.packTimer = 1.2;
      }
    }
  }

  function updateRegen(g, dt) {
    const p = g.player;
    if (p.hp > 0 && p.hp < p.maxHp && g.time - p.lastHurt >= R.REGEN.delay) {
      p.hp = Math.min(p.maxHp, p.hp + p.maxHp * R.REGEN.perSec * dt);
    }
  }

  // ---------------------------------------------------------------------------
  // Main step
  // ---------------------------------------------------------------------------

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
    updateHide(g);
    updateBreath(g, dt);

    if (g.status === 'playing') {
      playerSideAttacks(g, dt);
      updateBots(g, dt);
      if (g.status === 'playing') {
        updateFood(g, dt);
        updateSpawns(g, dt);
        updateRegen(g, dt);
      }
    }

    if (g.allies.some((a) => a.dead)) g.allies = g.allies.filter((a) => !a.dead);
    if (g.bots.some((b) => b.dead)) g.bots = g.bots.filter((b) => !b.dead);
    if (g.food.some((f) => f.eaten)) g.food = g.food.filter((f) => !f.eaten);
    return g;
  }

  // ---------------------------------------------------------------------------
  // Debug helpers (used by tests and browser debug hooks; deterministic)
  // ---------------------------------------------------------------------------

  function debugSpawnBot(g, x, y, wanderAngle) {
    const b = makeBot(g, x, y, -1, wanderAngle);
    return b.id;
  }
  function debugSpawnBotNearPlayer(g, dx, dy) {
    dx = Number.isFinite(dx) ? dx : 220;
    dy = Number.isFinite(dy) ? dy : 0;
    return debugSpawnBot(g, g.player.x + dx, g.player.y + dy, Math.atan2(-dy, -dx));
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
    p.x = clamp(x, R.WORLD.pad + p.r, g.width - R.WORLD.pad - p.r);
    p.y = clamp(y, R.topFor(p), g.height - R.WORLD.pad - p.r);
    p.px = p.x; p.py = p.y; p.vx = 0; p.vy = 0;
  }
  function debugSpawnFoodAt(g, key, x, y) {
    let type = R.FOOD.types[0];
    for (const t of R.FOOD.types) if (t.key === key) type = t;
    const f = makeFood(g, type, clamp(x, 20, g.width - 20), clamp(y, type.air ? 20 : R.WATER.top + 20, type.air ? R.WORLD.skyH - 20 : g.height - 20));
    g.food.push(f);
    return f.id;
  }
  function debugClearBots(g) {
    g.bots.length = 0;
  }
  function debugDropMeat(g, x, y) {
    const f = dropMeat(g, x, y);
    return f ? f.id : 0;
  }

  function summary(g) {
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
      botKills: g.botKills,
      clonesMade: g.clonesMade,
      evolves: g.evolves,
      boosts: g.boosts,
      ambushes: g.ambushes,
      allies: g.allies.length,
      alliesLost: g.alliesLost,
      bots: g.bots.length,
      food: g.food.length,
      damageTaken: g.damageTaken,
      hp: +g.player.hp.toFixed(1),
      maxHp: g.player.maxHp,
      oxygen: +g.player.oxygen.toFixed(1),
      hidden: !!g.player.hidden,
      airborne: !!g.player.airborne,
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
    _internals: { endGame, aggro, makeBot, spawnPackAway },
    debug: {
      spawnBot: debugSpawnBot,
      spawnBotNearPlayer: debugSpawnBotNearPlayer,
      hurtPlayer: debugHurtPlayer,
      teleport: debugTeleport,
      spawnFoodAt: debugSpawnFoodAt,
      clearBots: debugClearBots,
      dropMeat: debugDropMeat,
    },
  };
})();
