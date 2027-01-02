# AGENTS.md — working on Reefborn

A single-file, dependency-free cartoon evolution game. Read `README.md` for the player-facing
rules and `tools/README.md` for the CLI tools. This file is the short handbook for future agents.

## Commands

```bash
npm run build                      # write dist/index.html from src/
npm run check:build                # fail if dist/index.html is stale
npm run test:unit                  # node:test engine/build/tools suites (fast)
npm run test:e2e                   # Playwright desktop + mobile projects (Chromium)
npm run test:all                   # build + the whole chain
npm run simulate -- --games 10 --seed sim --plan balanced [--verbose|--json]
npm run probe -- --seed sim-0
npm run screenshots                # refresh docs/screenshots/*.jpg (README images) — needs Chromium
```

- `.github/workflows/pages.yml` runs the build check, unit tests and Playwright E2E on every
  push/PR, then stages `dist/index.html` as `_site/index.html` (plus `.nojekyll`) and deploys it
  to GitHub Pages on pushes to `main`/`master` or `workflow_dispatch`. A unit test in
  `tests/unit/tools.test.js` guards its triggers, permissions, test steps and artifact layout.
- `npm test` does **not** rebuild. If you edit `src/`, run `npm run build` and commit
  `dist/index.html` together with the sources.
- E2E needs Chromium for Playwright (`npx playwright install chromium` once). The Playwright
  web server serves `dist/index.html` on port 4173. Screenshots are saved to
  `test-results/screenshots/` (ignored by git).
- Node 22+ (developed on Node 26). Only dev dependency: `@playwright/test`.

## Architecture at a glance

| File | Role |
|---|---|
| `src/js/config.js` | Every tuning number: `STAGES` (13 animals + abilities), `XP_PER_SPARK`, `BOT` base tuning, `HOSTILES` (reef + trench species roster), `FOOD`, `MEAT`, `HIDE` groups, `TRENCH` (deep scaling, orbs, limited safe zones), `ISLAND`, `FRUIT`, `BOOST`, `OXYGEN`, `MOON`, `STATUS`, `ALLY`, `WORLD`/`WATER`. Pure data + small helpers. |
| `src/js/rng.js` | `hashSeed()` (xmur3 finalizer) and `next(state)` (mulberry32 step). |
| `src/js/engine.js` | Deterministic state machine. No DOM, canvas, audio, wall-clock, `Math.random`, or hidden RNG. All state on the game object from `createGame()`. Exposes `Engine.step/addXp/evolve/multiply/boost/summary/debug`. |
| `src/js/render.js` | Canvas 2D renderer; owns only visual state (camera, decor, particles, texts, rings, bubbles). Reads the game, never mutates it. All art is vector paths. |
| `src/js/input.js` | Keyboard (`WASD`/arrows) and floating touch joystick (single tracked pointer, slides past the rim). |
| `src/js/audio.js` | WebAudio synth, throttled by `MIN_GAP`, lazy unlock on first gesture, mute persisted. Safe no-ops if audio is unavailable. |
| `src/js/main.js` | Fixed 1/60 s loop with interpolation, HUD cache updates, overlay screens, key handling, event → renderer/audio/toast routing, debug hooks behind `?debug=1`. |
| `src/index.template.html`, `src/styles.css` | Markup (CSP meta, inline favicon) and cartoon UI styles (chunky ink outlines, hard comic shadows, safe-area aware, responsive). |
| `tools/build.mjs` | Inlines CSS + `JS_ORDER` scripts, validates the artifact, writes `dist/index.html`. |
| `tools/lib/*.mjs` | `load-engine` (Node loader + `hashState`), `bot` (autopilot `reefbot-1`), `sanity` (`checkGame`). |
| `tools/simulate.mjs`, `tools/probe.mjs` | Headless balance/stability simulator and single-run timeline probe. |
| `tools/screenshots.mjs` | Regenerates the README screenshots in `docs/screenshots/` from the built game (Playwright + `?debug=1`, fixed seeds per scene). |

## Engine invariants (keep these true)

- **Determinism:** same seed + same inputs/actions ⇒ same state. Consume randomness only via
  `rand(g)`/`randRange`/`randInt` (engine RNG state), never `Math.random`/`Date` in the engine.
  When adding gameplay state, add it to `hashState()` in `tools/lib/load-engine.mjs` and to
  `checkGame()` in `tools/lib/sanity.mjs`.
- **Fixed step:** `R.FIXED_DT = 1/60`; `step()` clamps `dt` to `[0, 0.05]`; the browser
  accumulates real time and runs at most 5 steps per frame. Drowning ends the run on the exact
  step HP reaches zero (`overReason = 'out-of-air'`), and a defeated player deals no posthumous
  thorns/venom. Reachability is per entity: `nearestTarget`, chase revalidation, attacks and
  Boost strikes all skip any copy that is on land or airborne (and the whole school while the
  player is hidden).
- **Stages:** `STAGES[0]` is Clownfish. Hostiles keep `b.stage === 0` but carry a `species` key
  from `R.HOSTILES` with their own `r/hp/dmg/speed/vision/xp`; never assume every bot is a
  Clownfish or uses `BOT.hp/dmg`. Reef species (`trench` false/undefined) all have `unlockStage: 0`
  and are loose from the opening splash; `pickHostileSpecies(g, trenchZone)` gates by
  `unlockStage` and per-species `maxAlive` caps within that zone. `seedBots` guarantees one
  opening pack of every shallow species up to `BOT.initial`; `seedTrenchBots` seeds the deep
  roster (`R.TRENCH.initialBots` = 4 deep species + 2 guards per orb). `STAGES[12]` (Sea Eagle)
  is the final evolution; reaching it sets `won`, `victoryTime` and emits `victory` once.
  `xpMax === XP_PER_SPARK[stage]` and `0 <= xp < xpMax` (full bars convert to sparks
  immediately). `XP_PER_SPARK.length` must equal `STAGES.length`.
- **Hostiles:** `R.HOSTILES` defines Clownfish (swarm, alerts packmates), Pufferfish (armor +
  thorns reflecting bites/Boosts), Jellyfish (periodic area `sting` pulse), Barracuda (`lunge`
  speed burst while chasing), Stonefish (`ambush`: motionless while wandering, armored), Shark
  (elite, `frenzy` speed boost under half HP), plus trench species (`trench: true`): Viperfish
  (`lunge`), Anglerfish (`ambush` + armor), Gulper Eel (armor + `frenzy`) and Goblin Shark
  (elite armor + `frenzy`). `b.zone` is `'reef'` or `'trench'`; trench bots have a `b.scale`
  from `R.trenchScaleAt(y)` at spawn, scaling `r`, `maxHp` (`scale^1.25`), `dmg`, `speed`,
  `vision` and XP; reef bots stay above the trench and trench bots below `R.TRENCH.top`.
  `damageBot` applies hostile armor and thorns; `hurtTarget` is the single path for hostile
  damage to the player/copies (armor, invincibility, `alliesLost`, `endGame`). All hostile timers
  (`pulseCd`, `lungeCd`, `lungeT`) plus `zone`, `scale`, `foodId`, `foodScanCd` are in
  `hashState` and `checkGame`; a new hostile species also needs a draw key/art path and a
  renderer colour entry.
- **Evolution vs copies:** `evolve` heals the player to full, resets oxygen to the new stage's
  capacity, and **scatters the whole army of helpers**: `allies` becomes empty, `alliesLost`
  grows by the old count, an `alliesLost` event is emitted, and the `evolve` event carries
  `lostAllies`. Copies never carry over to a new stage. **Multiply starts locked**: `g.orbsFound`
  counts collected glowing orbs (0..`MAX_SCHOOL`); `maxCopies(g) = min(MAX_SCHOOL, g.orbsFound)`.
  `multiply` returns `{ ok: false, reason: 'orb-locked' }` when `allies.length >= maxCopies(g)`
  (or no orbs), and `'school-full'` only once `MAX_SCHOOL = 8` copies exist. A successful
  Multiply spends a Spark, adds a copy at the current stage with `allyMaxHp`/`allyDmg` (70% / 78%
  of the stage) and heals 15% of max HP. Sanity enforces `g.allies.length <= g.orbsFound`.
- **World, looping & ambient life:** `WORLD` is **4800×5600** and **loops horizontally**: `x`
  wraps in `wrapX(g, x)` (no side walls; `clampEntity` wraps x and only clamps y). Use
  `wrapDX`, `wrapDistXY`/`distW` for every spatial calculation (targeting, islands, hides, food
  magnet, bot steering/separation, dropped meat, spawns) so the seam behaves like a cylinder; no
  `Math.hypot(e.x - other.x, ...)` direct x deltas across the map. The top 2400 px is the sunlit
  reef, below that `R.TRENCH.top` is the dark trench (`R.TRENCH.bottom = WORLD.height - pad`).
  Content: food targets 600/190/50/92, 13 reef hides, 8 trench safe zones, 4 islands, 8 orbs.
  Ambient sea life (schooling sardines, blue tangs, yellow tangs, angelfish, butterflyfish,
  seahorses, manta rays, little jellyfish, plus sky seabirds) is **renderer-only decoration**
  built in `render.js` `buildDecor()` from the seed (shallow reef only), culled by the view and
  scattered away from the player's school. It must never enter engine state or affect gameplay;
  `state().ambient` only exposes counts for the e2e guard. Only `g.bots` (built from
  `R.HOSTILES`) are hostile creatures. Reef pack spawns stay in the reef and aim for a ring
  roughly one screen from the player; trench packs spawn by depth (and near the player when
  diving). If a species uses a nonzero `unlockStage`, it gets a temporary weight spotlight for
  two stages. Anatomical note: the player's *Jellyfish/Stonefish* stages are different from the
  hostile species with the same art key.
- **Mariana Trench & orbs:** `R.TRENCH` owns `top`/`bottom`, deep predator scaling
  (`scaleMin` 1 → `scaleMax` 2.8, `scaleCurve` 1.2 via `R.trenchScaleAt(y)`), spawning caps, and
  `orbs` (`count = MAX_SCHOOL`, spread across shuffled x slices with orb index `i`
  placed from shallow to deep between `depthPadTop` and `depthPadBottom`, plus x/y jitter). `g.orbs` entries `{id,x,y,r,phase,collected}`; only the
  player collects by touch in `updateOrbs` (`collectOrb`), which increments `g.orbsFound` and
  emits `{type:'orb', count, max, slots}`. The darkness/lighting is renderer-only
  (`drawScreenFx` radial darkness by player y, `drawOrbs` glow) and never changes gameplay.
- **Food & scarcity:** water food lives below `WATER.top` (split reef/trench by
  `R.TRENCH.foodShare`) and never inside an island; Sky Motes live in the sky band and only feed
  airborne flyers; meat only drops from defeated hostiles (max `MEAT.max`, ttl `MEAT.ttl`, never
  spawned by the refiller); fruit belongs to island plants and only feeds land-walkers standing
  on that island. Food XP is `foodXpAt(base, stage, isAlly)`; meat and fruit count as food for XP
  but fruit uses its own list. Wandering hostiles graze on water pellets (`BOT.foodSense`,
  `foodScanInterval`, `foodHaste`, `foodHealFrac`): `b.foodId`/`b.foodScanCd` drive seeking in
  the `wander` branch of `updateBots`, eating marks `f.eaten`, increments `g.foodStolen`, heals
  the bot a little and emits `{type:'botEat'}`. Ambush species only eat what drifts into reach.
- **Hiding & limited deep safe zones:** 13 unlimited reef spots from `HIDE.groups` (5 seaweed
  r112/maxR46, 4 anemones r94/maxR36, 4 anemones r74/maxR26) plus 8 limited zones from
  `R.TRENCH.safeZones` (3 tubeworms r112/maxR46/6 s, 3 vents r92/maxR36/5 s, 2 sponges
  r74/maxR28/4 s). Hidden iff the player's centre is within a spot's `r`, `player.r <=
  spot.maxR`, cover is not suppressed, and the zone is not retracted. Hysteresis: while hidden,
  cover holds until the centre passes `r + HIDE.exitPad` (10 px); entering still requires the
  centre inside `r`. While hidden, hostiles cannot see/target the whole school (`nearestTarget`
  returns null), the school does not auto-attack, and existing chasers drop to wander. Otherwise
  reachability is per entity: any copy (or the player) that is on land or airborne is skipped as
  a target by `nearestTarget` and the chase revalidation, and skips bites/pulses/Boost strikes
  and aim assist until it is back in the water. **Boost** from hiding emits `unhide`, sets
  `hideSuppressed` until the player leaves the spot, and strikes with ambush multiplier 2.0.
  Entering a spot that is too small emits `hideTooBig` once per entry. Limited zones have
  `limited`, `maxStay`, `retractTime`, `regenPerSec`, `energy` (1→0 while hidden), and
  `retractT`; at `energy <= 0` the zone emits `zoneRetract`, forces `unhide` with reason
  `'retract'`, suppresses re-entry until the player leaves, and waits out `retractT` before
  resetting `energy = 1`. `hides` energy/retractT are in `hashState` and `checkGame`.
- **Boost:** charges `BOOST.maxCharges` (3), starting with `BOOST.initialCharges` (1). Each
  Boost spends one charge; while below the cap a recharge timer `boostCd` counts down
  `boostCooldown(stage)` (3.2 s; Barracuda 1.92 s) and grants one charge, resetting for the
  next (`boostCd` stays 0 when the bank is full). Spending from a full bank starts the timer;
  spending while a recharge is already running does not reset it. Dashes along the last move
  input (≥ 0.15 magnitude) or facing. No strike while airborne or on land. The dash lasts
  `dashTime` (0.5 s): an initial `dashSpeed` (600) thrust for `thrustTime` (0.12 s), then a
  sustained cruise at `cruiseMul` (2×) the stage's normal speed. Multipliers:
  `dmgMul 1.5`, `ambushMul 2.0`, Narwhal `pierceMul 2.0` with `pierceReachMul 1.55` and
  `pierceKbMul 1.5`, Sea Eagle dive ×1.75 when the Boost direction has `dy > 0.36`. Copies copy
  the player's Boost strike. The HUD button is circular with a three-segment SVG ring
  (`boostSeg0..2`): lit segments = stored charges, the next segment fills as `boostCd` runs down,
  and the button is disabled only when `boostCharges === 0`.
- **Oxygen:** only stages with `breathes` (Narwhal 22 s, Beluga 24 s, Flying Fish 20 s, Sea Eagle
  26 s). Refills at 45/s while airborne, at the water surface (within `WORLD.breathBand` of the
  top), on land, or near any live deep safe zone (`R.TRENCH.airPocketRangeMul` air pocket,
  even for animals too big to hide, so deep orbs stay reachable and sanity's `canBreathe`
  includes it while `atSurface` stays the surface/land/sky flag); drains at 1/s underwater.
  At zero: `drowning = true`, `drown` events every ~3.5% max HP, and defeat with
  `overReason = 'out-of-air'`. Invincible players take no drowning damage. Non-breathers
  always have `oxygen === 0`, `atSurface` false unless set by the rule.
- **Sky & land:** winged stages (`canFly`) may enter `y < WORLD.skyH` and are clamped ≥
  `pad + r`; everyone else clamps at `WATER.top + r`. `R.isAirborne(e)` and `R.topFor(e)` are the
  single helpers. `walks: true` stages (Sea Turtle, Sea Eagle) may enter islands; everyone else
  is pushed to `isl.r + r*0.5` by `resolveIslandCollision` and slides along the shore. `onLand`
  means centre ≤ `isl.r - 6`; walking ashore emits `land` / leaving emits `sea`.
- **Status effects:** `venom.biteDps/biteTime` on bites & boosts; `venom.touchDps/touchTime`
  when a hostile bites the venomous stage; `paralyze.time` on bites, boosts and pulses. Poison
  ticks in chunks of `STATUS.poisonTick` (2) inside `updateBots`, kills credit `poisonSrcId` (or
  the player) and drop drumsticks like any kill. Paralyzed hostiles skip movement, perception,
  bites and species timers/stings completely (`stunT` capped at `STATUS.stunMax`).
- **Abilities:** every stage has a `power` name and a matching flag the engine honours:
  `anemoneHome` (Clownfish: anemone hide speed 1.15 & +3%/s regen), `thorns` (Pufferfish),
  `armor` (Turtle .65, Stonefish .8), `venom` (Jellyfish, Stonefish), `boostCdMul` (Barracuda .6),
  `feast` (Shark 8%), `paralyze` + `pulse(zap)` (Electric Eel), `cleave` with `arc 2.0` (Orca: a true 230° sweep —
  every stage hits every hostile inside its own arc, but every other stage stays under 1.5 rad so
  the Orca is the only one that clears flankers almost all the way around),
  `pierce` + air (Narwhal), `pulse(echo)` + air (Beluga), `canFly` + `airSpeedMul 1.25` (Flying
  Fish), `dive` `diveMul 1.75` + `pulse(gale)` + `walks` (Sea Eagle). Keep a unit test in
  `tests/unit/engine.test.js` for any new ability.
- **Blood Moon:** inactive until `moonNext` (first 50–80 s) elapses; active for 240 s; then
  `moonNext` 45–85 s. While active: meat XP ×2 at eat time, school speed ×1.1 (player and copies).
  `drawWorldFloor` switches to the red sky gradient, red-tinted clouds, Blood Moon in the sky,
  and `drawScreenFx` adds a warm tint.
- **Islands/plants/fruit:** 4 islands, each with 3 plants (2 trees, 1 bush). Plant timers reset
  to `FRUIT.produceEvery` (5 s) each firing and spawn only when the plant has no fruit. Fruit is
  `held`, `falling` (not edible; lands after `fallTime`) or `ground`. Land-walkers on the island
  pull fruit within `r*ripple + ripplePad` and eat within `r + fruit.r + 10`.

## Adding or changing content

1. **New stage / ability:** add the object to `R.STAGES`, add its `XP_PER_SPARK` entry, a
   `drawX` function + dispatch case + `PORTRAIT_FIT` entry in `render.js`, a `STAGE_ZOOM` and
   `STAGE_COLORS` entry (array lengths must equal `STAGES.length`), and update the ladder text in
   `README.md` / the start overlay if needed. Add engine logic behind a flag, a unit test for the
   ability, and add it to the ability table test.
2. **New food item:** add to `R.FOOD.types` (and `targets` if the refiller should spawn it);
   give it a colour in `FOOD_COLORS` in `render.js`; handle any special collection rule in
   `tryCollect`; include it in sanity checks if it changes placement rules.
3. **New hostile species:** add an entry to `R.HOSTILES` with `unlockStage`, `weight`,
   `min/max`, stats and optional `maxAlive` / `armor` / `thorns` / `sting` / `lunge` / `ambush` /
   `frenzy`; add a renderer art key/dispatch path if it is a new creature, a colour in
   `HOSTILE_COLORS`, hash/sanity coverage for any new state field, and a unit test for its
   behaviour. The hostile species key is independent from the player's `STAGES` key.
4. **Tuning:** change numbers only in `config.js`, run `npm run build`, then
   `node tools/simulate.mjs --games 10 --seed sim` across plans and check `probe` timelines.
   Keep Windows/Mac/Linux parity: no platform-specific APIs anywhere.
5. **UI changes:** keep the start screen scrollable on short phones (panel has `margin:auto` in a
   scrollable overlay), keep touch targets ≥ 40 px, keep the single-script CSP-safe inline style.
   Verify all three Playwright projects (`desktop` 1280×800, `mobile` 390×844 touch, `small`
   360×640 touch). Refresh the README images with `npm run screenshots` if the look changed.
6. **Build guards:** `tools/build.mjs` forbids external URLs (except the SVG namespace inside the
   data: favicon), resource-loading elements/tags, `fetch`/`XHR`/`WebSocket`/`EventSource`/
   `sendBeacon`/dynamic `import`/`eval`/`new Function`/service workers, and any CSS `@import` or
   non-`data:` `url()`. Do not weaken these; add a negative test if you extend validation.

## Testing matrix

- `tests/unit/engine.test.js` — 61 tests: layout/hides/safe zones/islands/plants/orbs, determinism
  hash, XP/sparks/evolve/multiply gating, formation, evolving scatters helpers, food & drumsticks
  & motes, hiding & size limits, ambush, Boost charges/cooldowns/pierce/dive, oxygen & drowning,
  sky & glide, land & fruit, every ability (including Orca Cleave vs Shark, rim hysteresis,
  evolving out of hiding / off an island, exact drowning death, per-entity land/sky reachability,
  no posthumous thorns, Boost cooldown clamp on evolve, `lastHurt` in the hash), poison/paralyze,
  Blood Moon, hostile roster/opening-pool/caps/behaviours (Puffer thorns, Jellyfish sting,
  Barracuda lunge, Stonefish ambush, Shark frenzy), glowing orbs, retracting deep safe zones,
  horizontal wrap movement/targeting, all-orb collection/idempotence, air-pocket oxygen refill
  and orb reachability, depth scaling, hostile food grazing/competition, maxAlive caps at high
  stage, hash sensitivity for new state fields, autopilot smoke run.
- `tests/unit/build.test.js` — 9 tests: artifact freshness/determinism, CSP, validators +
  negative cases (external/protocol-relative URLs, inline-style `url()`, `<base>`/`<form>`/meta
  refresh, bracket-keyed network APIs), manifest, payload budget, source API scan.
- `tests/unit/tools.test.js` — 10 tests: build CLI, static server (methods, 404/405/500,
  traversal), simulator/probe CLIs, JSON determinism, usage errors, unfinished exit codes, the
  GitHub Pages workflow guard (triggers, permissions, test steps, `_site` artifact), and the
  README screenshot guard (all five `docs/screenshots/*.jpg` exist, are referenced, are JPEGs).
- `tests/e2e/game.spec.js` — 18 tests × 3 projects (`desktop` 1280×800, `mobile` iPhone-class
  390×844 touch, `small` 360×640 touch): start screen (13 portraits and the exact 13-name path
  including Orca, rules, reachable quick-start CTA, arrow-key overlay scrolling), wide reef +
  trench (4800×5600, 4 islands, 13 reef hides + 8 limited deep zones, 8 orbs, ambient species),
  HUD layout & target sizes, keyboard / touch joystick movement, sparks → Evolve/Multiply (locked
  until orbs)/Boost, circular Boost charge ring + banking three boosts, Mariana Trench orbs +
  retracting safe zones + depth scaling + wrap loop, seam-render visibility for player and dark
  orbs, hostile food grazing, varied hostiles +
  evolving scatters helpers, Orca in sequence + Evolve double-tap debounce, hostile fight +
  drumsticks + Blood Moon, hiding + size limits + ambush, islands + fruit, oxygen + sky +
  victory + defeat + retry, pause/mute, keyboard repeat/Space-on-focused-button/Enter-resume
  behaviour, and `file://` single-file boot.

## Gotchas

- `dist/index.html` is committed and checked; rebuild before committing.
- The browser `?debug=1` state snapshot uses short field names; if you rename engine fields,
  update `main.js` `state()`, `hashState`, `checkGame` and the e2e tests together.
- `src/js/main.js` references HUD element ids from `src/index.template.html`; keep them in sync.
- Player Evolve input (the button and the `E` key) goes through `requestEvolve()`, which ignores a
  second successful activation within `EVOLVE_TAP_GAP` (250 ms) so a double-tap/double-click can
  never spend two banked Sparks and skip a stage. The `?debug=1` `evolve()` hook calls
  `doEvolve()` directly so tests can ladder quickly — keep it that way.
- The `?debug=1` spawn hooks take an optional hostile species key: `spawnBot(dx, dy, species)`,
  `spawnBotAt(x, y, wanderAngle, species)` and `spawnHostile(species, dx, dy)`; omitting it
  spawns a Clownfish. `botsDetail` exposes each hostile's `species`, `name`, `r`, `hp` and `maxHp`.
- In the renderer, `st.bgGrad`, `vignetteGrad`, `floorGrad`, `skyGrad`, `skyGradRed` are cached per
  size; changing colours means clearing/regenerating those caches. The floor gradient is vertical
  (seamless around the horizontal loop), `render()` draws shifted world copies (`offsets` ±width)
  when the camera view crosses the seam, and camera/entity interpolation uses wrapped x
  (`lerpX`). Ambient wildlife lives in `st.decor.ambient` (built by `buildDecor`, shallow reef
  only) and is drawn in `drawAmbientLife()` between islands and gameplay entities; its counts
  scale with `world.width / 2400`. A new ambient species needs a draw function + dispatch in
  `drawAmbientLife` and an entry in the e2e ambient assertion.
- The engine's `spawnFruit` is called from `seedIslands` before the function declaration in the
  file (hoisted) — fine, but don't convert to `const` arrows without reordering.
- Copy XP share is `R.ALLY.foodXpMul = 0.3`; meat/fruit use the same rule.
- The simulator autopilot is intentionally not part of the game; keep it deterministic so
  `simulate --json` stays byte-identical for identical arguments. From stage 9 it seeks
  uncollected orbs when a plan wants copies (`cloneTarget > 0`), retreating to the reef when
  hurt/done, and uses deep air pockets; `cloneTarget` is still capped by `orbsFound`.
