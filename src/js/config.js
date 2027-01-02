/*
 * Reefborn — game configuration and tuning.
 *
 * Every gameplay constant lives here so that balance can be tuned in one place
 * and the headless simulator, unit tests and the browser game all share the exact
 * same numbers. This file is a plain browser-safe IIFE attached to globalThis.Reefborn.
 */
(function () {
  const R = (globalThis.Reefborn = globalThis.Reefborn || {});

  R.VERSION = '0.2.0';
  R.TITLE = 'Reefborn';
  R.TAGLINE = 'Eat. Evolve. Multiply. Rule the reef.';

  // The world is a top-down reef: water fills most of it, with a sunlit "sky band"
  // across the top (the surface / air). Winged stages can fly in the sky band and
  // must hold their breath when they dive; whale stages (Narwhal, Beluga) stay in
  // the water and must surface in the top water band to breathe.
  // The map loops horizontally (x wraps with no left/right edge). Below the sunlit
  // reef lies the deep, dark Mariana Trench (`R.TRENCH.top` to the bottom).
  R.WORLD = Object.freeze({
    width: 4800, // wraps left-to-right: a long looping reef to explore
    height: 5600, // 2400 sunlit reef + 3200 deep Mariana Trench
    reefBottom: 2400, // below this is trench darkness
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
    cy: R.WORLD.skyH + (R.WORLD.reefBottom - R.WORLD.skyH) / 2,
  });

  R.FIXED_DT = 1 / 60;
  R.MAX_SCHOOL = 8; // allies; the player + 8 copies = a school of 9

  // XP needed to earn one Evolution Spark at each stage (one entry per stage).
  R.XP_PER_SPARK = Object.freeze([26, 44, 66, 94, 128, 168, 214, 270, 336, 414, 506, 614, 740]);
  R.XP_STAGE_SCALE = 0.12; // food XP grows gently with stage

  /*
   * Evolution ladder. Hostiles are separate creatures (see R.HOSTILES) and never evolve.
   *   reach / arc   bite range (× body radius + target radius) and cone half-angle (radians)
   *   thorns        bots that bite this stage take this much damage back
   *   cleave        explicit flag for the Orca's huge-arc bite (arc 2.0 rad ≈ 230° cone)
   *   armor         damage taken multiplier (Sea Turtle 0.65, Stonefish 0.8)
   *   feast         fraction of max HP healed when this stage defeats a hostile
   *   pulse         periodic area attack: { kind, every, mul, range }
   *   venom         poison: { biteDps, biteTime, touchDps, touchTime }
   *                 bites poison the victim; touchDps poisons bots that bite this stage
   *   paralyze      { time }: bites / boosts / pulses stun hostiles for this many seconds
   *   breathes      needs air; `oxygen` is seconds of air before drowning while submerged
   *   canFly        may enter the sky band (y < WORLD.skyH) and is untouchable there
   *   pierce        Boost drives the tusk through an extended reach for bonus damage
   *   dive          bites and boosts deal `diveMul` damage while swooping downward
   */
  R.STAGES = Object.freeze([
    Object.freeze({
      key: 'clownfish',
      name: 'Clownfish',
      power: 'Anemone Home',
      blurb: 'Anemone Home: feels safe in anemone coves — swims faster and slowly heals while hidden in one. Every legend starts here.',
      r: 15, speed: 212, hp: 34, dmg: 6, biteCd: 0.42, reach: 1.15, arc: 0.95,
      anemoneHome: Object.freeze({ speedMul: 1.15, regenPerSec: 0.03 }),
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
      blurb: 'Shell: takes 35% less damage from every bite. Sea Turtles can walk onto islands and munch the fruit that grows there.',
      r: 24, speed: 186, hp: 92, dmg: 12, biteCd: 0.52, reach: 1.15, arc: 1.0,
      armor: 0.65, walks: true,
    }),
    Object.freeze({
      key: 'jellyfish',
      name: 'Jellyfish',
      power: 'Venom',
      blurb: 'Venom: its stinging tentacles poison hostiles it bites, and any hostile that bites it gets poisoned too.',
      r: 25, speed: 196, hp: 112, dmg: 13, biteCd: 0.5, reach: 1.2, arc: 1.05,
      venom: Object.freeze({ biteDps: 4, biteTime: 4, touchDps: 2.5, touchTime: 3 }),
    }),
    Object.freeze({
      key: 'barracuda',
      name: 'Barracuda',
      power: 'Swift',
      blurb: 'Swift: the fastest hunter in the reef, and its Boost recharges 40% faster. Strike first, strike fast.',
      r: 27, speed: 244, hp: 128, dmg: 17, biteCd: 0.38, reach: 1.2, arc: 0.95,
      boostCdMul: 0.6,
    }),
    Object.freeze({
      key: 'stonefish',
      name: 'Stonefish',
      power: 'Poison Spines',
      blurb: 'Poison Spines: tough and slow, with venomous bites — and any hostile that bites it gets badly poisoned.',
      r: 31, speed: 172, hp: 196, dmg: 22, biteCd: 0.55, reach: 1.25, arc: 1.1,
      armor: 0.8,
      venom: Object.freeze({ biteDps: 3, biteTime: 4, touchDps: 6, touchTime: 5 }),
    }),
    Object.freeze({
      key: 'shark',
      name: 'Shark',
      power: 'Feast',
      blurb: 'Feast: heals 8% of its health every time it munches a hostile.',
      r: 33, speed: 222, hp: 214, dmg: 27, biteCd: 0.44, reach: 1.22, arc: 1.05,
      feast: 0.08,
    }),
    Object.freeze({
      key: 'eel',
      name: 'Electric Eel',
      power: 'Paralyze',
      blurb: 'Paralyze: its bites stun hostiles and it zaps everything nearby with a shocking pulse, leaving them unable to move or bite.',
      r: 35, speed: 224, hp: 244, dmg: 29, biteCd: 0.46, reach: 1.45, arc: 1.1,
      paralyze: Object.freeze({ time: 1.5 }),
      pulse: Object.freeze({ kind: 'zap', every: 1.6, mul: 0.32, range: 2.2 }),
    }),
    Object.freeze({
      key: 'orca',
      name: 'Orca',
      power: 'Cleave',
      blurb: 'Cleave: its bite sweeps a huge arc — hostiles almost all the way around it get chomped at once.',
      r: 40, speed: 210, hp: 290, dmg: 34, biteCd: 0.47, reach: 1.3, arc: 2.0,
      cleave: true,
    }),
    Object.freeze({
      key: 'narwhal',
      name: 'Narwhal',
      power: 'Pierce',
      blurb: 'Pierce: its tusk skewers hostiles when it Boosts, dealing double Boost damage and sending them flying. Breathes air — surface at the top of the water before your oxygen runs out.',
      r: 42, speed: 226, hp: 336, dmg: 37, biteCd: 0.46, reach: 1.32, arc: 1.25,
      breathes: true, oxygen: 22, pierce: true,
    }),
    Object.freeze({
      key: 'beluga',
      name: 'Beluga',
      power: 'Echo',
      blurb: 'Echo: sonar pulses sting nearby hostiles. Breathes air — surface at the top of the water before your oxygen runs out.',
      r: 44, speed: 216, hp: 384, dmg: 41, biteCd: 0.48, reach: 1.34, arc: 1.15,
      breathes: true, oxygen: 24,
      pulse: Object.freeze({ kind: 'echo', every: 1.1, mul: 0.3, range: 2.3 }),
    }),
    Object.freeze({
      key: 'flyingfish',
      name: 'Flying Fish',
      power: 'Flight',
      blurb: 'Flight: glides through the sky band 25% faster and munches Sky Motes up there. Holds its breath underwater, so watch your oxygen when you dive.',
      r: 45, speed: 240, hp: 424, dmg: 45, biteCd: 0.42, reach: 1.3, arc: 1.2,
      breathes: true, oxygen: 20, canFly: true, airSpeedMul: 1.25,
    }),
    Object.freeze({
      key: 'seaeagle',
      name: 'Sea Eagle',
      power: 'Dive',
      blurb: 'Dive: bites deal 75% more damage while swooping downward, and its Gale buffets nearby hostiles. Soars in the sky, breathes air and holds its breath underwater.',
      r: 52, speed: 228, hp: 486, dmg: 50, biteCd: 0.44, reach: 1.42, arc: 1.2,
      breathes: true, oxygen: 26, canFly: true, walks: true, dive: true, diveMul: 1.75,
      pulse: Object.freeze({ kind: 'gale', every: 1.0, mul: 0.34, range: 2.35 }),
    }),
  ]);
  R.MAX_STAGE = R.STAGES.length - 1;

  // Oxygen tuning for air-breathing stages (Narwhal, Beluga, Flying Fish, Sea Eagle).
  R.OXYGEN = Object.freeze({
    refillPerSec: 45, // seconds of air gained per second at the surface / in the sky
    drownFracPerSec: 0.07, // fraction of max HP lost per second once oxygen hits 0
    warnFrac: 0.25, // low-oxygen warning threshold
  });

  // Copies of yourself are slightly less sturdy than the original. Evolving scatters them all.
  R.ALLY = Object.freeze({
    hpMul: 0.7,
    dmgMul: 0.78,
    foodXpMul: 0.3,
    healOnClone: 0.15,
  });

  // Shared hostile tuning. R.BOT doubles as the Clownfish template so existing balance
  // numbers stay in one place; individual hostile species live in R.HOSTILES below.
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
    // Hostiles graze on loose food pellets when wandering, creating scarcity.
    foodSense: 250,
    foodEatPad: 10,
    foodScanInterval: 0.45,
    foodHaste: 1.3,
    foodHealFrac: 0.03,
  });

  /*
   * Hostile reef creatures. The waters are dangerous from the very first splash: every
   * species is present from stage 0, so a Clownfish can meet a Shark as easily as a
   * Pufferfish. Each has a distinct counter-play:
   *   unlockStage  first player stage at which new spawns may include this species
   *                (currently 0 for every species — the darkness has no gate)
   *   weight       relative chance when a new pack is rolled (only unlocked species count)
   *   min/max      pack size rolled for this species (clamped by the bot cap and maxAlive)
   *   maxAlive     optional global cap on simultaneously living members of the species
   *   armor        incoming damage multiplier (Pufferfish .72, Stonefish .62, Shark .9)
   *   thorns       fraction of melee damage reflected back at the attacker (Pufferfish)
   *   sting        periodic area sting around the hostile { every, rangeMul, mul }
   *   lunge        periodic speed burst while chasing { every, time, speedMul, range }
   *   ambush       waits motionless while wandering and lunges when prey gets close
   *   frenzy       speed boost when badly hurt { hpFrac, speedMul }
   */
  R.HOSTILES = Object.freeze([
    Object.freeze({
      key: 'clownfish', name: 'Clownfish', unlockStage: 0, weight: 16, min: 3, max: 5,
      r: R.BOT.r, speed: R.BOT.speed, hp: R.BOT.hp, dmg: R.BOT.dmg, biteCd: R.BOT.biteCd,
      vision: R.BOT.vision, chaseMul: R.BOT.chaseSpeed, wanderMul: R.BOT.wanderSpeed,
      xpBase: R.BOT.xpBase, xpPerStage: R.BOT.xpPerStage, alertRadius: R.BOT.alertRadius,
    }),
    Object.freeze({
      key: 'pufferfish', name: 'Pufferfish', unlockStage: 0, weight: 6, min: 1, max: 2, maxAlive: 5,
      r: 20, speed: 112, hp: 38, dmg: 5, biteCd: 1.05, vision: 300,
      chaseMul: 1.22, wanderMul: 0.5, xpBase: 8, xpPerStage: 3,
      armor: 0.72, thorns: 0.5,
    }),
    Object.freeze({
      key: 'jellyfish', name: 'Jellyfish', unlockStage: 0, weight: 5, min: 1, max: 2, maxAlive: 5,
      r: 23, speed: 84, hp: 30, dmg: 4, biteCd: 1.35, vision: 270,
      chaseMul: 1.3, wanderMul: 0.55, xpBase: 8, xpPerStage: 3,
      sting: Object.freeze({ every: 2.4, rangeMul: 2.1, mul: 1.25 }),
    }),
    Object.freeze({
      key: 'barracuda', name: 'Barracuda', unlockStage: 0, weight: 5, min: 1, max: 2, maxAlive: 4,
      r: 27, speed: 226, hp: 42, dmg: 7, biteCd: 0.72, vision: 470,
      chaseMul: 1.12, wanderMul: 0.55, xpBase: 12, xpPerStage: 4,
      lunge: Object.freeze({ every: 2.6, time: 0.38, speedMul: 1.55, range: 300 }),
    }),
    Object.freeze({
      key: 'stonefish', name: 'Stonefish', unlockStage: 0, weight: 4, min: 1, max: 1, maxAlive: 3,
      r: 30, speed: 96, hp: 78, dmg: 11, biteCd: 1.0, vision: 250,
      chaseMul: 1.28, wanderMul: 0, xpBase: 18, xpPerStage: 5,
      armor: 0.62, ambush: true,
    }),
    Object.freeze({
      key: 'shark', name: 'Shark', unlockStage: 0, weight: 4, min: 1, max: 1, maxAlive: 2,
      r: 37, speed: 204, hp: 128, dmg: 14, biteCd: 0.82, vision: 540,
      chaseMul: 1.12, wanderMul: 0.6, xpBase: 30, xpPerStage: 7,
      armor: 0.9, frenzy: Object.freeze({ hpFrac: 0.5, speedMul: 1.35 }),
    }),
    // --- Mariana Trench predators: bigger and nastier the deeper they spawn (R.TRENCH.scale) ---
    Object.freeze({
      key: 'viperfish', name: 'Viperfish', trench: true, unlockStage: 0, weight: 10, min: 1, max: 2, maxAlive: 8,
      r: 26, speed: 238, hp: 66, dmg: 12, biteCd: 0.62, vision: 520,
      chaseMul: 1.15, wanderMul: 0.55, xpBase: 26, xpPerStage: 6,
      lunge: Object.freeze({ every: 2.2, time: 0.4, speedMul: 1.65, range: 340 }),
    }),
    Object.freeze({
      key: 'anglerfish', name: 'Anglerfish', trench: true, unlockStage: 0, weight: 9, min: 1, max: 1, maxAlive: 6,
      r: 32, speed: 104, hp: 124, dmg: 18, biteCd: 0.95, vision: 300,
      chaseMul: 1.35, wanderMul: 0, xpBase: 34, xpPerStage: 8,
      armor: 0.78, ambush: true,
    }),
    Object.freeze({
      key: 'gulper', name: 'Gulper Eel', trench: true, unlockStage: 0, weight: 7, min: 1, max: 1, maxAlive: 5,
      r: 38, speed: 150, hp: 190, dmg: 24, biteCd: 0.85, vision: 420,
      chaseMul: 1.2, wanderMul: 0.45, xpBase: 46, xpPerStage: 10,
      armor: 0.88, frenzy: Object.freeze({ hpFrac: 0.45, speedMul: 1.45 }),
    }),
    Object.freeze({
      key: 'goblinshark', name: 'Goblin Shark', trench: true, unlockStage: 0, weight: 5, min: 1, max: 1, maxAlive: 4,
      r: 44, speed: 208, hp: 300, dmg: 30, biteCd: 0.78, vision: 620,
      chaseMul: 1.14, wanderMul: 0.55, xpBase: 64, xpPerStage: 14,
      armor: 0.82, frenzy: Object.freeze({ hpFrac: 0.5, speedMul: 1.4 }),
    }),
  ]);

  // Status effects applied to hostiles.
  R.STATUS = Object.freeze({
    poisonTick: 2, // poison damage is dealt in chunks of this much (one floating number per chunk)
    stunMax: 3, // sanity bound for stacked paralysis
  });

  R.FOOD = Object.freeze({
    types: Object.freeze([
      Object.freeze({ key: 'plankton', name: 'Plankton', xp: 1, r: 6.5, weight: 70, color: '#7dffc4', glow: '#16d99a' }),
      Object.freeze({ key: 'roe', name: 'Roe', xp: 3, r: 8.5, weight: 24, color: '#ffb347', glow: '#ff7a1a' }),
      Object.freeze({ key: 'golden', name: 'Golden Roe', xp: 8, r: 11, weight: 6, color: '#ffe45c', glow: '#ffab00' }),
      // Sky Motes only appear in the sky band and can only be eaten while flying.
      Object.freeze({ key: 'mote', name: 'Sky Mote', xp: 5, r: 8.5, weight: 0, color: '#d4fbff', glow: '#38c8ff', air: true }),
      // Cartoon drumsticks drop from defeated hostiles; never spawned by the food refiller.
      Object.freeze({ key: 'meat', name: 'Drumstick Snack', xp: 12, r: 12, weight: 0, color: '#ff927e', glow: '#ff5f6d' }),
    ]),
    targets: Object.freeze({ plankton: 600, roe: 190, golden: 50, mote: 92 }),
    refillPerSec: 34,
    magnetRangeMul: 2.0,
    magnetPad: 34,
    magnetPull: 190,
    minSpawnDist: 150,
  });

  // Tuning for the cartoon drumsticks dropped by defeated hostiles.
  R.MEAT = Object.freeze({
    xp: 12, // base XP (scales with stage and ally share like other food)
    ttl: 26, // seconds before an uneaten drumstick vanishes
    max: 24, // oldest uneaten drumstick is removed beyond this count
  });

  // Hiding places: 5 big seaweed patches, 4 large anemone coves and 4 small anemone
  // coves spread across the wide reef. Inside one you are hidden — nobody can see or bite
  // you, and you will not auto-attack. Boosting breaks cover with an ambush strike.
  // Each spot has a maximum creature radius (maxR): bigger animals only fit in the big
  // seaweed patches, and the Sea Eagle (r 52) is too big to hide anywhere.
  R.HIDE = Object.freeze({
    groups: Object.freeze([
      Object.freeze({ kind: 'seaweed', r: 112, maxR: 46, count: 5 }),
      Object.freeze({ kind: 'anemone', r: 94, maxR: 36, count: 4 }),
      Object.freeze({ kind: 'anemone', r: 74, maxR: 26, count: 4 }),
    ]),
    count: 13,
    minSpacing: 430,
    edgeMargin: 280,
    startClear: 380,
    speedMul: 0.9,
    exitPad: 10, // hysteresis: once hidden, stay hidden until the centre is this far past the rim
  });

  // The Mariana Trench: dark, dangerous deep water below the sunlit reef. Predators
  // spawn bigger and stronger the deeper they are (scale grows from scaleMin at the
  // rim to scaleMax at the trench floor). Safe zones are giant tube worms, glass
  // sponges and vent gardens; staying hidden drains their cover until their plumes
  // retract, forcing you to keep swimming. Glowing Orbs each unlock one more copy
  // that Multiply can create.
  R.TRENCH = Object.freeze({
    top: R.WORLD.reefBottom,
    bottom: R.WORLD.height - R.WORLD.pad,
    initialBots: 20,
    baseCap: 18,
    capPerStage: 2,
    hardCap: 30,
    packDelay: 3.8,
    packFirstDelay: 6,
    spawnMinDist: 720,
    scaleMin: 1.0,
    scaleMax: 2.8,
    scaleCurve: 1.2,
    foodShare: 0.28,
    darkFull: 4300,
    orbs: Object.freeze({
      count: R.MAX_SCHOOL,
      r: 23,
      depthPadTop: 340,
      depthPadBottom: 280,
      guardCount: 2,
    }),
    safeZones: Object.freeze([
      Object.freeze({ kind: 'tubeworm', r: 112, maxR: 46, count: 3, maxStay: 6, retractTime: 10, regenPerSec: 0.06 }),
      Object.freeze({ kind: 'vent', r: 92, maxR: 36, count: 3, maxStay: 5, retractTime: 9, regenPerSec: 0.05 }),
      Object.freeze({ kind: 'sponge', r: 74, maxR: 28, count: 2, maxStay: 4, retractTime: 8, regenPerSec: 0.08 }),
    ]),
    safeMargin: 160,
    safeMinSpacing: 520,
    airPocketRangeMul: 1.35, // deep safe zones trap breathable bubbles for air-breathers (even too-big ones)
  });

  // Islands: sandy land with two trees and one bush. Only stages with walks: true
  // (Sea Turtle, Sea Eagle) can climb onto land; swimmers and hostiles bump into the
  // shore. Each tree/bush grows one fruit every 5 seconds (when it has none), and half
  // of the fruit falls to the ground.
  R.ISLAND = Object.freeze({
    count: 4,
    radius: 156,
    minSpacing: 760,
    edgeMargin: 330,
    startClear: 440,
    spotClear: 70, // gap between an island shore and a hiding spot
    landSpeedMul: 0.88,
  });
  R.FRUIT = Object.freeze({
    xp: 6,
    r: 11,
    produceEvery: 5,
    fallChance: 0.5,
    fallTime: 0.55,
    heldOffset: 24,
    fallDistMin: 26,
    fallDistMax: 58,
    ripple: 1.8, // fruit rolls toward a land-walker within this × body radius
    ripplePad: 34,
  });

  // Boost: a dash + strike on a rechargeable charge. The dash starts with a big thrust,
  // then holds a 2× speed cruise for the rest of its duration. You carry up to `maxCharges`
  // stored boosts; each one recharges on the `cooldown` timer (even while you still have a
  // charge banked). From hiding it is an ambush (extra damage) and makes you unhidden.
  // While airborne it is just a dash (no strike).
  R.BOOST = Object.freeze({
    maxCharges: 3,
    initialCharges: 1,
    cooldown: 3.2,
    dashSpeed: 600, // initial thrust speed
    dashTime: 0.5, // total dash duration
    thrustTime: 0.12, // burst before settling into the cruise speed
    cruiseMul: 2.0, // sustained cruise speed × the stage's normal speed
    dmgMul: 1.5,
    ambushMul: 2.0,
    reachMul: 1.3,
    arcMul: 1.35,
    knockback: 430,
    // Narwhal Pierce: Boost damage multiplier, extra reach and knockback.
    pierceMul: 2.0,
    pierceReachMul: 1.55,
    pierceKbMul: 1.5,
  });

  // Blood Moon: a recurring event. While it glows, the sky turns red, drumsticks from
  // dropped by defeated hostiles are worth 2× XP and the whole school swims 10% faster. Lasts
  // 4 minutes; the first one arrives within the first minute or so, later ones return
  // after a short break.
  R.MOON = Object.freeze({
    firstMin: 50,
    firstMax: 80,
    duration: 240,
    breakMin: 45,
    breakMax: 85,
    meatXpMul: 2,
    speedMul: 1.1,
  });

  // Catch your breath: out-of-combat regeneration for the player.
  R.REGEN = Object.freeze({ delay: 5, perSec: 0.02 });

  R.getStage = function (index) {
    return R.STAGES[Math.max(0, Math.min(R.STAGES.length - 1, index | 0))];
  };
  /** Look up a hostile species template by key (falls back to Clownfish). */
  R.hostileByKey = function (key) {
    for (const h of R.HOSTILES) if (h.key === key) return h;
    return R.HOSTILES[0];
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
  /** Effective Boost cooldown for a stage (Barracuda's Swift shortens it). */
  R.boostCooldown = function (st) {
    return R.BOOST.cooldown * (st && st.boostCdMul ? st.boostCdMul : 1);
  };
  /** 0 at the reef/trench boundary, 1 at the trench floor. */
  R.trenchDepthFrac = function (y) {
    const T = R.TRENCH;
    const f = (y - T.top) / Math.max(1, T.bottom - T.top);
    return f < 0 ? 0 : f > 1 ? 1 : f;
  };
  /** Predator size/stat scale at depth y (1 in the reef, up to scaleMax at the floor). */
  R.trenchScaleAt = function (y) {
    const T = R.TRENCH;
    if (y < T.top) return 1;
    return T.scaleMin + (T.scaleMax - T.scaleMin) * Math.pow(R.trenchDepthFrac(y), T.scaleCurve);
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
