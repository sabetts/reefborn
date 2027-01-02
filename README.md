# Reefborn

**Eat. Evolve. Multiply. Rule the reef.**

![Reefborn gameplay: a Beluga and two copies ambushing a clownfish pack between a kelp hiding spot and a fruit island](docs/screenshots/reef.jpg)

A bright, cartoonish evolution-survival game that ships as **one dependency-free HTML file** —
`dist/index.html` — and plays on desktop and mobile. Explore a wide **4800×5600** cartoon world
that loops left-to-right with no side edges: a sunlit reef on top and the dark, dangerous
**Mariana Trench** below, full of harmless sea life and varied hostile predators. Start as the
weakest animal in the sea, a little **Clownfish**. Munch snacks, spend Evolution Sparks to
**Evolve** into the next animal (each with its own ability), dive for **glowing orbs** to
unlock **Multiply** slots, and climb all twelve evolutions to the **Sea Eagle**, apex of sky and
sea. Evolving scatters your copies, so you rebuild your helpers after each new form.

```
Clownfish → Pufferfish → Sea Turtle → Jellyfish → Barracuda → Stonefish → Shark
→ Electric Eel → Orca → Narwhal → Beluga → Flying Fish → Sea Eagle
```

## Play

Open `dist/index.html` in any modern browser (no server needed), or run:

```bash
npm install        # only needed for the Playwright browser tests
npm start          # builds, then serves dist/index.html on http://127.0.0.1:8080
```

| Action | Desktop | Touch |
|---|---|---|
| Swim | `WASD` or arrow keys | Drag anywhere on the water (floating joystick) |
| Evolve (1 ✦ Spark) | `E` or the **Evolve** button | **Evolve** button |
| Multiply (1 ✦ Spark + orb slot) | `Q` or the **Multiply** button | **Multiply** button |
| Boost (dash + chomp) | `Space` or the **Boost** button | **Boost** button |
| Pause | `P` / `Esc` or the pause button | pause button |
| Sound on/off | `M` or the speaker button | speaker button |

The start screen, pause menu and result screens are real buttons; `Enter` activates the focused
primary button. The game auto-pauses when the tab is hidden (and on window blur outside debug mode).

## How the game works

- **Food & XP** — glowing snacks cover the reef: Plankton, Roe, Golden Roe, and Sky Motes up in
  the sky band. Eating fills the XP bar; every full bar earns a **✦ Evolution Spark** (overflow
  rolls into the next bar, and sparks bank up).
- **Evolve or Multiply** — spend a spark on **Evolve** (next animal, full heal, new ability and
  bigger stats). **Multiply starts locked at zero copies!** Each **glowing orb** you find in the
  Mariana Trench unlocks one more copy slot for the rest of the run; then spend a spark to add a
  copy of your current animal that follows in formation, eats and fights (up to 8 copies = a
  school of 9). Copies are a little less tough and get a reduced share of food XP. **Evolving
  into a new form dismisses your whole army of helpers**, so copies never carry over — Multiply
  again to rebuild your school.
- **A living, looping world** — the playfield is a 4800×5600 cylinder that wraps around
  left-to-right (swim past the right edge and reappear on the left; there is no side wall). It
  has 4 fruit islands, 13 reef hiding spots and 8 deep-sea safe zones. Harmless reef animals
  swim around for company and scatter out of your way: schooling **sardines**, **blue tangs**,
  **yellow tangs**, **angelfish**, **butterflyfish**, **seahorses**, gentle **manta rays** and
  little pastel **jellyfish**, plus seabirds overhead. They are decoration only — they cannot
  hurt you, and you cannot eat or attack them.
- **The Mariana Trench** — below the sunlit reef (from y 2400 down to 5600) the water turns
  dark and deep. Huge deep-sea predators prowl there — **Viperfish** (fast lungers),
  **Anglerfish** (armored ambushers with a glowing lure), **Gulper Eels** (frenzied brutes)
  and **Goblin Sharks** (elite hunters) — and they spawn bigger and stronger the deeper you go
  (up to ~2.8× size, ~3.6× HP, ~2× damage and ~3.4× XP near the floor). They stay in the trench; the reef's
  shallow hostiles stay above it.
- **Glowing Orbs** — 8 bright orbs pulse at different depths and around the whole loop of the
  trench. Touch one to collect it and unlock one more Multiply slot; the HUD orb counter shows
  your progress (0/8). They are guarded by deep-sea packs, the water is dark, and the limited
  safe zones make a single non-stop sweep nearly impossible — you have to retreat, regroup and
  dive again for the deeper ones.
- **Deep-sea safe zones** — the trench has 8 themed boltholes: giant **tube worms**, glowing
  **vent gardens** and branching **glass sponges**. Hide in one for a breather while it fits
  your animal, but its cover slowly retracts (you can see the shrinking meter) and then forces
  you out; it takes several seconds to regrow before you can use it again. They also trap
  **breathable bubbles**: air-breathers (even a Sea Eagle too big to hide) refill oxygen near a
  live zone, making the deepest glowing orbs reachable by hopping between air pockets. The
  reef's 13 seaweed/anemone spots are unlimited, but the deep ones keep you moving.
- **Hungry hostiles & food scarcity** — hostile fish also graze on loose water food pellets
  (plankton, roe, golden roe and dropped drumsticks) when they are not chasing you. Each pellet
  they swallow heals them a little and leaves fewer snacks for you, so the reef's food supply
  is a real competition.
- **Wild reef hostiles** — the water is dangerous from the first splash: every shallow hostile
  species patrols the reef from stage 0, and the opening packs already include all of them. **Clownfish**
  are weak swarmers whose call alerts their packmates. **Pufferfish** are armored and prickle
  anything that bites them. **Jellyfish** drift slowly and fire a stinging area pulse.
  **Barracuda** are fast and periodically lunge. **Stonefish** lie still in ambush, armored and
  hard-hitting. **Sharks** are rare elite hunters that frenzy when badly hurt. If any hostile
  sees you or a copy it chases and bites; hiding, flying, islands and knockback still keep you
  safe.
- **Drumsticks** — every defeated hostile drops a cartoon drumstick worth a big chunk of XP
  (base 12, scales with stage, ×2 during a Blood Moon). Tougher species drop more. Uneaten
  drumsticks vanish after 26 s.
- **Boost** — a dash with a wide chomp: a big opening thrust followed by a 2× speed cruise, dealing 1.5× bite damage, or 2× ("AMBUSH!") when used to
  break cover from a hiding spot. While flying or resting on an island it is only a dash. You
  start with one stored Boost and can bank up to **three** (one recharges every 3.2 s); the
  circular Boost button shows them as three lit segments around its rim, with the next recharge
  filling in.
- **Hiding places** — 5 big seaweed patches, 4 large anemones and 4 small anemones in the reef
  (unlimited), plus the 8 time-limited deep-sea safe zones in the trench. Inside one you are
  hidden: hostiles cannot see or bite you, and you will not auto-attack. **Each spot has a
  maximum creature size:** large animals only fit in the biggest spots, and the Sea Eagle is
  too big to hide anywhere. The ring turns dull when you are too big or the zone is spent.
  Boosting out of hiding is an ambush strike and makes you unhidden; that spot will not hide
  you again until you leave and come back. Once hidden, cover holds until you move a little
  past the rim, so wobbling at the edge does not flicker hide/unhide.
- **The sky band & oxygen** — the top strip of the map is open sky. **Air-breathers** (Narwhal,
  Beluga, Flying Fish, Sea Eagle) have an oxygen bar: it drains underwater and refills in the
  sky, at the water's surface or on land. At zero oxygen you start taking drowning damage until
  you reach air (which ends the run as "out of air"). **Flying Fish and Sea Eagle** can fly in
  the sky band, where hostiles cannot reach them, and eat Sky Motes; they hold their breath
  when they dive. **Narwhal and Beluga** stay in the water and must surface to breathe.
- **Islands & fruit** — four sandy islands sit in the reef, each with **two trees and one bush**.
  Every plant grows one fruit every 5 seconds (if it has none), and about half the fruit falls
  to the ground. Fruit is worth good XP. **Only land-walkers** (Sea Turtle and Sea Eagle) can
  climb onto an island — swimmers and hostiles bump into the shore, and only land-walkers on
  the island can eat its fruit. Hostiles cannot reach or bite a land-walker while it is ashore.
- **Blood Moon** — a recurring event: the first starts 50–80 s into a run, lasts **4 minutes**,
  and returns after a 45–85 s break. While it glows, the **sky turns red**, drumsticks give
  **×2 XP**, and the whole school swims **10% faster**.
- **Poison & paralysis** — your animals can inflict status effects on hostiles: **poisoned**
  creatures take damage over time (green bubbles) and can be defeated by it; **paralyzed**
  creatures freeze, cannot move or bite, and show dancing sparks.
- **Toughness of spirit, not gore** — everyone is a cartoon. Defeated hostiles poof into
  bubbles and drop a silly drumstick; losing shows "Tuckered Out!" and a friendly tip.

### The evolution ladder & abilities

Every animal has an ability that fits how it lives. Stats are in `src/js/config.js`.

| # | Animal | Ability | What it does |
|---|---|---|---|
| 1 | Clownfish | **Anemone Home** | Swims faster and slowly heals while hidden in an anemone cove (not seaweed). |
| 2 | Pufferfish | **Thorns** | Anything that bites it takes 80% of its bite damage right back. |
| 3 | Sea Turtle | **Shell** | Takes 35% less damage; **can walk onto islands** and eat fruit. |
| 4 | Jellyfish | **Venom** | Its bites poison hostiles (4 dmg/s for 4 s); any hostile that bites it gets poisoned too (2.5 dmg/s for 3 s). |
| 5 | Barracuda | **Swift** | Fastest swimmer; its Boost recharges 40% faster (1.9 s). |
| 6 | Stonefish | **Poison Spines** | Tough hide (20% less damage) and venomous: biting it badly poisons the biter (6 dmg/s for 5 s); its own bites poison too. |
| 7 | Shark | **Feast** | Heals 8% of max HP every time it defeats a hostile. |
| 8 | Electric Eel | **Paralyze** | Bites stun for 1.5 s, and a shocking pulse zaps and stuns everything nearby every 1.6 s. |
| 9 | Orca | **Cleave** | Its bite sweeps a huge 230° arc — flanking and lurking hostiles get chomped along with the one in front. |
| 10 | Narwhal | **Pierce** | Breathes air (surface!). Its Boost tusk skewers much further for double Boost damage and extra knockback ("PIERCE!"). |
| 11 | Beluga | **Echo** | Breathes air (surface!). Sonar pulses damage everything nearby every 1.1 s. |
| 12 | Flying Fish | **Flight** | Breathes air. Flies in the sky band (unreachable there), glides 25% faster in the air, eats Sky Motes. |
| 13 | Sea Eagle | **Dive** | Breathes air. Flies and walks on land. Bites and Boosts deal **75% more damage while swooping downward**, and a Gale pulses around it. Evolve to it to win! |

## Project layout

```
src/
  index.template.html   markup, meta/CSP, inline favicon
  styles.css            cartoon HUD, overlays and responsive layout (no external fonts)
  js/
    config.js           all tuning: stages, abilities, hostiles, food, oxygen, hides, trench, orbs, islands, fruit, boost, moon
    rng.js              xmur3 seed hash + mulberry32 step
    engine.js           deterministic gameplay engine (no DOM/canvas/time) — the single source of truth
    audio.js            tiny WebAudio synth (no audio files)
    render.js           procedural canvas 2D art: fish, anemones, deep safe zones, trench, orbs, islands, sky, Blood Moon, FX
    input.js            keyboard + floating touch joystick
    main.js             loop (fixed 1/60 s steps), HUD, overlays, audio/FX wiring, debug hooks
tools/
  build.mjs             compile src → single self-contained dist/index.html (+ validation, --check)
  serve.mjs             tiny static server for the built game
  simulate.mjs          seeded autopilot balance/stability simulator
  probe.mjs             one-game timeline + invariant report
  lib/                  browser-safe engine loader, autopilot, invariant checks
tests/
  unit/                 node:test suites (engine, build, tools)
  e2e/                  Playwright suites (desktop + touch mobile projects)
dist/index.html         the built, committed, single-file game
```

## Testing & development

```bash
npm run build          # compile src/ → dist/index.html
npm run check:build    # fail if dist/index.html is stale
npm run test:unit      # node:test: engine, build validation, tools (fast, no browser)
npm run test:e2e       # Playwright: desktop + iPhone-sized touch project (needs chromium)
npm test               # check:build + unit + e2e
npm run test:all       # build first, then the full chain
npm run simulate -- --games 10 --seed sim --plan balanced   # headless balance run
npm run probe -- --seed sim-0                               # detailed timeline for one run
npm run screenshots                                         # regenerate the README images (needs Chromium)
```

### Deploying to GitHub Pages

`.github/workflows/pages.yml` publishes the game automatically:

- Pushes to `main`/`master` (and manual `workflow_dispatch` runs) run `npm ci`,
  `npm run check:build`, the unit tests and the Playwright E2E tests; if everything passes it
  stages `dist/index.html` as `_site/index.html` (plus `.nojekyll`) and deploys it with the
  official `actions/configure-pages` + `actions/upload-pages-artifact` + `actions/deploy-pages`
  actions.
- Pull requests run the same tests but never deploy.
- One-time setup on GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
  The game then lives at `https://<owner>.github.io/<repo>/` (works on phones too; `?seed=` and
  `?debug=1` behave the same as locally).

`npm run test:e2e` needs a Chromium build for Playwright (`npx playwright install chromium` once).
It runs 18 tests on three projects: desktop 1280×800, an iPhone-class 390×844 touch device and a
small 360×640 touch phone. Playwright's web server serves `dist/index.html` on port 4173. Browser
tests use the `?debug=1` hooks (`window.__reefborn`) and save screenshots under
`test-results/screenshots/`. Unit suites: 61 engine tests, 9 build-guard tests, 10 tool tests.

See [`AGENTS.md`](AGENTS.md) for the engine invariants, determinism rules and how to add content
safely, and [`tools/README.md`](tools/README.md) for the CLI tools.

## Screenshots

<p align="center">
  <img src="docs/screenshots/start.jpg" alt="Reefborn title screen showing the 13-stage evolution path" width="49%">
  <img src="docs/screenshots/blood-moon.jpg" alt="A Flying Fish school soaring through the red Blood Moon sky" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/trench.jpg" alt="The dark Mariana Trench with a glowing orb, bioluminescence and a deep-sea predator" width="49%">
  <img src="docs/screenshots/mobile.jpg" alt="Reefborn on a phone: Sea Turtles eating fruit on an island" width="300">
</p>

All five images are captured from the built game itself: `npm run screenshots` runs
`tools/screenshots.mjs` (Playwright + the `?debug=1` hooks with fixed seeds) and rewrites
`docs/screenshots/`.

## Technical notes

- **One file, zero dependencies:** `dist/index.html` inlines all CSS and JS (about 395 KB), uses
  no network, fonts, images or audio files, and carries a strict CSP (`default-src 'none'` with
  inline style/script only). Art is drawn with Canvas 2D paths; sounds are WebAudio oscillators.
- **Deterministic core:** the engine is a pure state machine driven by `step(game, dt, input)`
  with all randomness from a seeded mulberry32 state stored on the game. The simulator, probe
  and unit tests run the exact same `src/js/engine.js` the browser runs.
- **Desktop & mobile:** responsive HUD with safe-area insets, dynamic touch joystick, big
  thumb-sized action buttons, a circular Boost button with a three-segment charge ring, the
  orb counter and trench darkness/lighting, `prefers-reduced-motion` support, and a single
  fixed-viewport layout that never scrolls except inside overlay panels.
- **Saving:** best run and mute preference live in `localStorage` (inside try/catch; the game
  works fine when storage is unavailable).
- **URL options:** `?seed=<text>` fixes the world seed; `?debug=1` exposes `window.__reefborn`
  (state snapshot, `addXp`, `addSpark`, `evolve`, `multiply`, `boost`, `hurt`, `spawnBot`,
  `spawnHostile`, `teleport`, `clearBots`, `setInvincible`, `spawnFoodAt`, `dropMeat`, `growFruit`,
  `collectOrb`, `startMoon`, `endMoon`, `pause`, `resume`). None of this is present without `?debug=1`.

## Balance snapshot

`npm run simulate -- --games 10 --seed sim --plan balanced` (reefbot-1): 10/10 seeded games
reach the Sea Eagle, median win about 2 min 24 s (range ~1:34–2:52), 0 invariant problems on the
looping reef + trench with the ten hostile species active, trench depth scaling, retracting deep
air-pocket safe zones, food-grazing hostiles and the three-charge Boost bank. Because Multiply
starts locked until orbs are found and evolving scatters helpers, the autopilot only detours for
glowing orbs after stage 9 and rarely banks a large school in these runs. A careless or idle
player is still overwhelmed by hostile packs, and ignoring the oxygen bar ends a run as "out of
air".
