# Reefborn tools

Developer, testing and debugging CLI tools. Everything imports the browser-safe sources
(`src/js/config.js`, `rng.js`, `engine.js`) through `lib/load-engine.mjs`, so the tools exercise
the exact rules the shipped `dist/index.html` runs. None of these files are part of the runtime
game.

| Tool | What it does |
|---|---|
| `build.mjs` | Compile `src/` into one self-contained `dist/index.html`, validate it (CSP, no external URLs/APIs, module manifest), write it. `--check` fails when the committed file is stale; `--out <file>` writes a validated copy elsewhere. |
| `serve.mjs` | Dependency-free static server for the built game (`/`, `/index.html`, `/health`; 404 for anything else). `--port`, `--host`, `--quiet`, `--debug`. |
| `simulate.mjs` | Run batches of seeded games with the deterministic autopilot; checks invariants every half second; prints win rate, timings, endings, averages, air/cover/moon usage. Exits 1 on sanity problems, timeouts or (with `--require-wins`) zero wins. `--json` output is deterministic. |
| `probe.mjs` | Run one seeded game and print a timeline (stage, HP, XP, sparks, school, bots, oxygen, flags), notable events (evolves, clones, hides, boosts, statuses, Blood Moon...) and any invariant problems. Exits 1 when the run is unfinished or a problem is found. `--json` is deterministic. |
| `screenshots.mjs` | Regenerate the README images in `docs/screenshots/` from `dist/index.html` with Playwright Chromium and fixed-seed staged scenes (`start`, `reef` — staged dynamically between a kelp patch and an island on the wide reef, `blood-moon`, `trench`, `mobile`). `--only <scene>`, `--out <dir>`. |
| `lib/load-engine.mjs` | Import the engine IIFEs into Node; exports `Engine`, `R`/`Reefborn`, config tables, `hashState()` (cyrb53 of all gameplay state) and `drainEvents()`. |
| `lib/bot.mjs` | Deterministic autopilot (`reefbot-1`): evolves first (evolving scatters helpers), then multiplies up to the plan's `cloneTarget` at max stage only as far as collected orbs allow; from stage 9 it also detours for glowing orbs when the plan wants copies and uses deep air pockets; eats the best food (and island fruit as a land-walker), boosts in range, kites and hides in available (non-retracted) safe zones to recover, ambushes with a Boost when cornered, and manages oxygen by surfacing / flying in the sky. Only uses legal inputs and `Engine.evolve/multiply/boost`, and all distances respect the horizontal wrap. |
| `lib/sanity.mjs` | `checkGame(game)` — gameplay invariant list (wrapped x bounds, stages, 13 reef hides + 8 limited deep safe zones & retract state, orbs/orbsFound vs allies, islands/plants/fruit, air/oxygen, reef/trench bot zones + depth-scaled stats/caps & food-scan timers, status timers, food placement, Blood Moon timers, ...). Empty array = healthy. |

## Quick diagnostics

```bash
npm run build
node tools/simulate.mjs --games 10 --seed sim --plan balanced --verbose
node tools/simulate.mjs --games 6 --seed sim --plan evolve-first
node tools/simulate.mjs --games 4 --seed sim --plan full-school --no-hides
node tools/probe.mjs --seed sim-0 --every 5
node tools/probe.mjs --seed sim-0 --json | head -40
node tools/build.mjs --check
node tools/serve.mjs --debug      # http://127.0.0.1:8080/?debug=1
npm run screenshots               # refresh docs/screenshots/*.jpg for the README
node tools/screenshots.mjs --only reef --out /tmp/reef-shots
```

## Simulator options

```
--games N          number of games (default 12, max 200)
--seed PREFIX      seeds PREFIX-0 .. PREFIX-(N-1) (default "sim")
--plan NAME        evolve-first (0 copies) | balanced (2) | school-first (4) | full-school (8)
--clone-target N   override: copies to build after reaching the final stage (0..8); helpers scatter on every evolve
--max-time SEC     give up on a game after this many seconds (default 600)
--no-hides         autopilot never hides or ambushes
--no-boost         autopilot never boosts
--require-wins     exit non-zero if no game is won
--verbose, -v      one line per game
--json             single JSON report (deterministic for identical arguments)
```

## Determinism & debugging tips

- A game is fully described by its `seed` plus the input/action stream; `hashState(game)` hashes
  every gameplay-relevant field (including RNG state, hides, islands, plants, fruit, statuses).
- The browser debug hook (`?debug=1`, `window.__reefborn`) mirrors these tools: `state()` returns
  a snapshot, `addXp/addSpark/evolve/multiply/boost/hurt/spawnBot/spawnHostile/teleport/clearBots/
  dropMeat/growFruit/collectOrb/spawnFoodAt/startMoon/endMoon` drive scenarios (spawn hooks accept
  an optional hostile species key), and `renderer`/`audio` are exposed for inspection.
- Screenshots from the Playwright run land in `test-results/screenshots/<project>-<name>.png`.
