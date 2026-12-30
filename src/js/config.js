/*
 * Reefborn — game configuration and tuning.
 *
 * Every gameplay constant lives here so that balance can be tuned in one place
 * and the headless simulator, unit tests and the browser game all share the exact
 * same numbers. This file is a plain browser-safe IIFE attached to globalThis.Reefborn.
 */
(function () {
  const R = (globalThis.Reefborn = globalThis.Reefborn || {});

  R.VERSION = '0.1.0';
  R.TITLE = 'Reefborn';
  R.TAGLINE = 'Eat. Evolve. Multiply. Rule the reef.';

  // The world is a top-down reef: water fills most of it, with a sunlit "sky band"
  // across the top (the surface / air). Winged stages can fly in the sky band and
  // must hold their breath when they dive; the Beluga stays in the water and must
  // surface in the top water band to breathe.
  R.WORLD = Object.freeze({
    width: 2400,
    height: 2400,
    pad: 34,
    skyH: 300, // y < skyH is air (sky band)
    waterPad: 16, // water surface line sits just below the sky band
    breathBand: 48, // depth below the surface where an air-breather can gulp air
    airFoodPad: 28,
  });
  R.WATER = Object.freeze({
    top: R.WORLD.skyH + R.WORLD.waterPad, // top boundary for swimming creatures
    bottom: R.WORLD.height - R.WORLD.pad,
    cx: R.WORLD.width / 2,
    cy: R.WORLD.skyH + (R.WORLD.height - R.WORLD.pad - R.WORLD.skyH) / 2,
  });

  R.FIXED_DT = 1 / 60;
  R.MAX_SCHOOL = 8; // allies; the player + 8 copies = a school of 9

  // XP needed to earn one Evolution Spark while at each stage (one per stage).
  R.XP_PER_SPARK = Object.freeze([14, 24, 36, 50, 66, 84, 104, 126, 150]);
  R.XP_STAGE_SCALE = 0.4; // food XP grows with stage to keep pace with larger bars

  /*
   * Evolution ladder. Bots are always the first stage (Clownfish) and never evolve.
   * reach: bite range as a multiple of body radius (+ target radius).
   * arc: half-angle in radians of the bite cone.
   * breathes: needs air; `oxygen` is seconds of air before drowning while submerged.
   * canFly: may enter the sky band (y < WORLD.skyH) and is untouchable there.
   * pulse: periodic area damage: { kind, every, mul, range }.
   */
  R.STAGES = Object.freeze([
    Object.freeze({
      key: 'clownfish',
      name: 'Clownfish',
      power: 'Underdog',
      blurb: 'Tiny, scrappy and bottom of the food chain. Every legend starts here.',
      r: 15, speed: 212, hp: 34, dmg: 6, biteCd: 0.42, reach: 1.15, arc: 0.95,
    }),
    Object.freeze({
      key: 'pufferfish',
      name: 'Pufferfish',
      power: 'Thorns',
      blurb: 'Thorns: anything that bites you gets pricked right back.',
      r: 19, speed: 198, hp: 54, dmg: 9, biteCd: 0.48, reach: 1.15, arc: 1.0,
      thorns: true,
    }),
    Object.freeze({
      key: 'turtle',
      name: 'Sea Turtle',
      power: 'Shell',
      blurb: 'Shell: takes 35% less damage from every bite.',
      r: 24, speed: 186, hp: 92, dmg: 12, biteCd: 0.52, reach: 1.15, arc: 1.0,
      armor: 0.65,
    }),
    Object.freeze({
      key: 'barracuda',
      name: 'Barracuda',
      power: 'Swift',
      blurb: 'Swift: the fastest hunter in the reef. Strike first, strike fast.',
      r: 27, speed: 244, hp: 104, dmg: 17, biteCd: 0.38, reach: 1.2, arc: 0.95,
    }),
    Object.freeze({
      key: 'shark',
      name: 'Shark',
      power: 'Feast',
      blurb: 'Feast: heals 8% of its health every time it munches a clownfish.',
      r: 33, speed: 222, hp: 156, dmg: 26, biteCd: 0.44, reach: 1.22, arc: 1.05,
      feast: 0.08,
    }),
    Object.freeze({
      key: 'orca',
      name: 'Orca',
      power: 'Cleave',
      blurb: 'Cleave: bites every enemy caught in a wide arc.',
      r: 40, speed: 210, hp: 232, dmg: 34, biteCd: 0.47, reach: 1.3, arc: 1.25,
    }),
    Object.freeze({
      key: 'beluga',
      name: 'Beluga',
      power: 'Echo',
      blurb: 'Echo: sonar pulses sting nearby clownfish. Breathes air — surface at the top of the water before your oxygen runs out.',
      r: 44, speed: 216, hp: 292, dmg: 40, biteCd: 0.48, reach: 1.34, arc: 1.3,
      breathes: true, oxygen: 24,
      pulse: Object.freeze({ kind: 'echo', every: 1.1, mul: 0.3, range: 2.3 }),
    }),
    Object.freeze({
      key: 'flyingfish',
      name: 'Flying Fish',
      power: 'Flight',
      blurb: 'Flight: spreads its fins and soars through the sky band. It holds its breath underwater, so watch your oxygen when you dive.',
      r: 45, speed: 240, hp: 320, dmg: 44, biteCd: 0.42, reach: 1.3, arc: 1.2,
      breathes: true, oxygen: 20, canFly: true,
    }),
    Object.freeze({
      key: 'seaeagle',
      name: 'Sea Eagle',
      power: 'Skybound',
      blurb: 'Skybound: rules the sky and the sea, with a buffeting Gale around it. Breathes air in the sky and holds its breath underwater.',
      r: 52, speed: 228, hp: 390, dmg: 52, biteCd: 0.44, reach: 1.42, arc: 1.4,
      breathes: true, oxygen: 26, canFly: true,
      pulse: Object.freeze({ kind: 'gale', every: 1.0, mul: 0.34, range: 2.35 }),
    }),
  ]);
  R.MAX_STAGE = R.STAGES.length - 1;

  // Oxygen tuning for air-breathing stages (Beluga, Flying Fish, Sea Eagle).
  R.OXYGEN = Object.freeze({
    refillPerSec: 45, // seconds of air gained per second at the surface / in the sky
    drownFracPerSec: 0.07, // fraction of max HP lost per second once oxygen hits 0
    warnFrac: 0.25, // low-oxygen warning threshold
  });

  // Copies of yourself are slightly less sturdy than the original.
  R.ALLY = Object.freeze({
    hpMul: 0.7,
    dmgMul: 0.78,
    foodXpMul: 0.65,
    healOnClone: 0.15,
  });

  // Bots: always Clownfish, always the weak first stage. Danger comes from numbers.
  R.BOT = Object.freeze({
    r: 15,
    speed: 172,
    hp: 14,
    dmg: 3,
    biteCd: 0.9,
    bitePad: 6,
    vision: 360,
    visionPerRadius: 1.5,
    alertRadius: 230,
    loseRange: 820,
    wanderSpeed: 0.42,
    chaseSpeed: 1.06,
    separation: 170,
    xpBase: 4,
    xpPerStage: 2,
    baseCap: 12,
    capPerStage: 5,
    capPerAlly: 2,
    capPer35s: 1,
    hardCap: 44,
    initial: 11,
    packMin: 3,
    packMax: 5,
    packDelay: 2.4,
    packFirstDelay: 6,
    spawnMinDist: 760,
  });

  R.FOOD = Object.freeze({
    types: Object.freeze([
      Object.freeze({ key: 'plankton', name: 'Plankton', xp: 1, r: 6.5, weight: 70, color: '#7dffc4', glow: '#16d99a' }),
      Object.freeze({ key: 'roe', name: 'Roe', xp: 3, r: 8.5, weight: 24, color: '#ffb347', glow: '#ff7a1a' }),
      Object.freeze({ key: 'golden', name: 'Golden Roe', xp: 8, r: 11, weight: 6, color: '#ffe45c', glow: '#ffab00' }),
      // Sky Motes only appear in the sky band and can only be eaten while flying.
      Object.freeze({ key: 'mote', name: 'Sky Mote', xp: 5, r: 8.5, weight: 0, color: '#d4fbff', glow: '#38c8ff', air: true }),
      // Cartoon drumsticks drop from defeated wild clownfish; never spawned by the food refiller.
      Object.freeze({ key: 'meat', name: 'Drumstick Snack', xp: 12, r: 12, weight: 0, color: '#ff927e', glow: '#ff5f6d' }),
    ]),
    targets: Object.freeze({ plankton: 300, roe: 95, golden: 25, mote: 46 }),
    refillPerSec: 34,
    magnetRangeMul: 2.0,
    magnetPad: 34,
    magnetPull: 190,
    minSpawnDist: 150,
  });

  // Tuning for the cartoon drumsticks dropped by defeated clownfish.
  R.MEAT = Object.freeze({
    xp: 12, // base XP (scales with stage and ally share like other food)
    ttl: 26, // seconds before an uneaten drumstick vanishes
    max: 24, // oldest uneaten drumstick is removed beyond this count
  });

  // Hiding spots (anemone coves): inside one you are hidden — nobody can see or bite
  // you, and you will not auto-attack. Boosting breaks cover with an ambush strike.
  R.HIDE = Object.freeze({
    count: 7,
    radius: 84,
    minSpacing: 470,
    edgeMargin: 280,
    startClear: 380,
    speedMul: 0.9,
  });

  // Boost: a short dash + strike on a cooldown. From hiding it is an ambush (extra damage)
  // and makes you unhidden. While airborne it is just a dash (no strike).
  R.BOOST = Object.freeze({
    cooldown: 3.2,
    dashSpeed: 600,
    dashEndSpeed: 210,
    dashTime: 0.22,
    dmgMul: 1.5,
    ambushMul: 2.0,
    reachMul: 1.3,
    arcMul: 1.35,
    knockback: 430,
  });

  // Catch your breath: out-of-combat regeneration for the player.
  R.REGEN = Object.freeze({ delay: 5, perSec: 0.02 });

  R.getStage = function (index) {
    return R.STAGES[Math.max(0, Math.min(R.STAGES.length - 1, index | 0))];
  };
  /** True when this stage needs to breathe air (Beluga and the winged stages). */
  R.stageBreathes = function (st) {
    return !!st.breathes;
  };
  R.allyMaxHp = function (st) {
    return Math.max(1, Math.round(st.hp * R.ALLY.hpMul));
  };
  R.allyDmg = function (st) {
    return Math.max(1, Math.round(st.dmg * R.ALLY.dmgMul));
  };
  R.thornsFor = function (st) {
    return Math.max(1, Math.round(st.dmg * 0.8));
  };
  R.foodXpAt = function (baseXp, stage, isAlly) {
    let xp = Math.max(1, Math.round(baseXp * (1 + R.XP_STAGE_SCALE * stage)));
    if (isAlly) xp = Math.max(1, Math.round(xp * R.ALLY.foodXpMul));
    return xp;
  };
  /** Is this entity flying above the water? Only winged stages in the sky band. */
  R.isAirborne = function (e) {
    const st = R.STAGES[e.stage];
    return !!(st && st.canFly) && e.y < R.WORLD.skyH;
  };
  /** Top y allowed for an entity's center (winged stages may enter the sky band). */
  R.topFor = function (e) {
    const st = R.STAGES[e.stage];
    return (st && st.canFly ? R.WORLD.pad : R.WATER.top) + e.r;
  };

  R.clamp = function (v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  };
})();
