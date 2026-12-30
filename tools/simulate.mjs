#!/usr/bin/env node
/**
 * Reefborn — headless balance & stability simulator.
 *
 * Runs batches of seeded games with the deterministic autopilot from lib/bot.mjs
 * against the exact engine the browser uses, checks gameplay invariants every
 * half-second and prints aggregate stats. Exits non-zero on sanity problems,
 * timeouts or (with --require-wins) when no game is won.
 *
 * Usage:
 *   node tools/simulate.mjs [--games 12] [--seed sim] [--plan balanced|evolve-first|school-first|full-school]
 *                           [--clone-target N] [--max-time 600] [--no-hides] [--no-boost] [--json] [--verbose]
 */
import { R, Engine, FIXED_DT, STAGES, MAX_STAGE, XP_PER_SPARK, MAX_SCHOOL } from './lib/load-engine.mjs';
import { createAutopilot, BOT_VERSION } from './lib/bot.mjs';
import { checkGame } from './lib/sanity.mjs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const PLANS = { 'evolve-first': 0, balanced: 2, 'school-first': 4, 'full-school': 8 };

/**
 * Run one seeded game with the autopilot. Returns a detailed result object.
 */
export function runGame(seed, options = {}) {
  const opts = {
    maxTime: options.maxTime || 600,
    cloneTarget: options.cloneTarget === undefined ? 2 : options.cloneTarget,
    useHides: options.useHides !== false,
    useBoost: options.useBoost !== false,
    stopOnWin: options.stopOnWin !== false,
  };
  const g = Engine.createGame({ seed });
  const bot = createAutopilot(opts);
  const problems = [];
  const counts = {};
  let skyTime = 0, hiddenTime = 0, hiddenRecoverTime = 0, lowAirTime = 0, drowningTime = 0;
  let moonTime = 0, moonMeatEaten = 0, moonMeatXp = 0;
  let step = 0;
  let firstSparkAt = null, firstMoonAt = null;
  while (g.status === 'playing' && g.time < opts.maxTime) {
    if (opts.stopOnWin && g.won && g.time > g.victoryTime + 1.0) break;
    const input = bot.decide(g, FIXED_DT);
    Engine.step(g, FIXED_DT, input);
    for (const ev of g.events) {
      counts[ev.type] = (counts[ev.type] || 0) + 1;
      if (ev.type === 'spark' && firstSparkAt === null) firstSparkAt = g.time;
      if (ev.type === 'moonStart' && firstMoonAt === null) firstMoonAt = g.time;
      if (ev.type === 'eat' && ev.key === 'meat' && ev.moon) { moonMeatEaten++; moonMeatXp += ev.xp; }
    }
    g.events.length = 0;
    skyTime += g.player.airborne ? FIXED_DT : 0;
    if (g.player.hidden) {
      hiddenTime += FIXED_DT;
      if (g.player.hp / g.player.maxHp < 0.45) hiddenRecoverTime += FIXED_DT;
    }
    if (STAGES[g.stage].breathes) {
      if (g.player.oxygen <= 0) lowAirTime += FIXED_DT;
      if (g.drowning) drowningTime += FIXED_DT;
    }
    moonTime += g.bloodMoon ? FIXED_DT : 0;
    // invariants are checked every quarter second, and on every step while drowning
    if (g.drowning || ++step % 15 === 0) {
      for (const prob of checkGame(g)) if (problems.length < 12) problems.push(`t=${g.time.toFixed(1)}s: ${prob}`);
    }
  }
  const timedOut = g.status === 'playing' && !g.won;
  const summary = Engine.summary(g);
  return {
    seed, options: opts, summary, counts, problems, timedOut,
    skyTime, hiddenTime, hiddenRecoverTime, lowAirTime, drowningTime, moonTime, moonMeatEaten, moonMeatXp,
    firstSparkAt, firstMoonAt,
  };
}

function median(arr) {
  if (!arr.length) return 0;
  const a = arr.slice().sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
function avg(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}
function fmt(n, d = 1) { return Number(n).toFixed(d); }
function mmss(s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

export function summarize(results, meta = {}) {
  const n = results.length;
  const wins = results.filter((r) => r.summary.won);
  const endings = { victory: 0, overwhelmed: 0, 'out-of-air': 0, timeout: 0 };
  for (const r of results) {
    if (r.summary.won) endings.victory++;
    else if (r.timedOut) endings.timeout++;
    else endings[r.summary.overReason || 'overwhelmed'] = (endings[r.summary.overReason || 'overwhelmed'] || 0) + 1;
  }
  const stageHist = STAGES.map(() => 0);
  for (const r of results) stageHist[r.summary.stage]++;
  const problems = [];
  for (const r of results) for (const p of r.problems) problems.push(`${r.seed}: ${p}`);
  return {
    bot: BOT_VERSION,
    meta,
    games: n,
    wins: wins.length,
    winRate: n ? wins.length / n : 0,
    winTimeMedian: median(wins.map((r) => r.summary.victoryTime)),
    winTimeAvg: avg(wins.map((r) => r.summary.victoryTime)),
    winTimeMin: wins.length ? Math.min(...wins.map((r) => r.summary.victoryTime)) : 0,
    winTimeMax: wins.length ? Math.max(...wins.map((r) => r.summary.victoryTime)) : 0,
    endings,
    stageHistogram: Object.fromEntries(STAGES.map((s, i) => [s.name, stageHist[i]])),
    avgTime: avg(results.map((r) => r.summary.time)),
    avgKills: avg(results.map((r) => r.summary.botKills)),
    avgFood: avg(results.map((r) => r.summary.foodEaten)),
    avgSparks: avg(results.map((r) => r.summary.sparksEarned)),
    avgAlliesLost: avg(results.map((r) => r.summary.alliesLost)),
    avgBoosts: avg(results.map((r) => r.summary.boosts)),
    avgAmbushes: avg(results.map((r) => r.summary.ambushes)),
    avgFirstSpark: avg(results.filter((r) => r.firstSparkAt !== null).map((r) => r.firstSparkAt)),
    avgFirstMoon: avg(results.filter((r) => r.firstMoonAt !== null).map((r) => r.firstMoonAt)),
    avgSkyTime: avg(results.map((r) => r.skyTime)),
    avgHiddenTime: avg(results.map((r) => r.hiddenTime)),
    avgHiddenRecoverTime: avg(results.map((r) => r.hiddenRecoverTime)),
    avgLowAirTime: avg(results.map((r) => r.lowAirTime)),
    avgMoonTime: avg(results.map((r) => r.moonTime)),
    moonMeatEaten: results.reduce((a, r) => a + r.moonMeatEaten, 0),
    moonMeatXp: results.reduce((a, r) => a + r.moonMeatXp, 0),
    timeouts: endings.timeout,
    problems,
    perGame: results.map((r) => ({
      seed: r.seed, won: r.summary.won, time: r.summary.time, victoryTime: r.summary.victoryTime, stage: r.summary.stage,
      stageName: r.summary.stageName, overReason: r.summary.overReason, kills: r.summary.botKills, food: r.summary.foodEaten,
      sparks: r.summary.sparksEarned, alliesLost: r.summary.alliesLost, boosts: r.summary.boosts, ambushes: r.summary.ambushes,
      timedOut: r.timedOut, problems: r.problems.length,
    })),
  };
}

export function formatReport(rep, verbose) {
  const L = [];
  const m = rep.meta;
  L.push(`Reefborn simulate — ${rep.bot} · plan=${m.plan || 'custom'} cloneTarget=${m.cloneTarget} hides=${m.useHides ? 'on' : 'off'} boost=${m.useBoost ? 'on' : 'off'}`);
  L.push(`seeds ${m.seed} .. ${m.seed}-${rep.games - 1} · max ${m.maxTime}s per game`);
  L.push('');
  L.push(`wins        ${rep.wins}/${rep.games} (${fmt(rep.winRate * 100, 0)}%)` + (rep.wins ? ` · win time median ${mmss(rep.winTimeMedian)} (avg ${mmss(rep.winTimeAvg)}, range ${mmss(rep.winTimeMin)}–${mmss(rep.winTimeMax)})` : ''));
  L.push(`endings     victory ${rep.endings.victory} · overwhelmed ${rep.endings.overwhelmed} · out-of-air ${rep.endings['out-of-air']} · timeout ${rep.endings.timeout}`);
  L.push(`final forms ${Object.entries(rep.stageHistogram).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
  L.push(`averages    time ${mmss(rep.avgTime)} · snacks ${fmt(rep.avgFood)} · kills ${fmt(rep.avgKills)} · sparks ${fmt(rep.avgSparks)} · copies lost ${fmt(rep.avgAlliesLost)} · boosts ${fmt(rep.avgBoosts)} (ambushes ${fmt(rep.avgAmbushes)})`);
  L.push(`first spark ${mmss(rep.avgFirstSpark)} · first Blood Moon ${mmss(rep.avgFirstMoon)} · time in moon ${mmss(rep.avgMoonTime)} · moon drumsticks eaten ${rep.moonMeatEaten} (+${rep.moonMeatXp} XP)`);
  L.push(`air & cover sky ${mmss(rep.avgSkyTime)} · hidden ${mmss(rep.avgHiddenTime)} (recovering ${mmss(rep.avgHiddenRecoverTime)}) · zero-oxygen ${mmss(rep.avgLowAirTime)}`);
  L.push(`sanity      ${rep.problems.length ? rep.problems.length + ' PROBLEM(S)' : 'ok'}`);
  for (const p of rep.problems.slice(0, 10)) L.push(`  ! ${p}`);
  if (verbose) {
    L.push('');
    for (const g of rep.perGame) {
      L.push(`  ${g.seed.padEnd(14)} ${g.won ? 'WON ' : (g.timedOut ? 'TIME' : 'OUT ')} ${g.stageName.padEnd(11)} t=${mmss(g.time).padStart(5)} ${g.won ? 'win=' + mmss(g.victoryTime) : (g.overReason || '')} kills=${g.kills} snacks=${g.food} sparks=${g.sparks} lost=${g.alliesLost} boosts=${g.boosts}/${g.ambushes}`);
    }
  }
  return L.join('\n');
}

export function parseArgs(argv) {
  const args = { games: 12, seed: 'sim', plan: 'balanced', cloneTarget: null, maxTime: 600, useHides: true, useBoost: true, json: false, verbose: false, help: false, requireWins: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') args.help = true;
    else if (a === '--json') args.json = true;
    else if (a === '--verbose' || a === '-v') args.verbose = true;
    else if (a === '--no-hides') args.useHides = false;
    else if (a === '--no-boost') args.useBoost = false;
    else if (a === '--require-wins') args.requireWins = true;
    else if (a === '--games' || a === '--seed' || a === '--plan' || a === '--clone-target' || a === '--max-time') {
      const v = argv[++i];
      if (v === undefined) throw new Error(`simulate: ${a} needs a value`);
      if (a === '--games') args.games = Number(v);
      else if (a === '--seed') args.seed = String(v);
      else if (a === '--plan') args.plan = String(v);
      else if (a === '--clone-target') args.cloneTarget = Number(v);
      else if (a === '--max-time') args.maxTime = Number(v);
    } else throw new Error(`simulate: unknown option ${a}`);
  }
  if (!Number.isInteger(args.games) || args.games < 1 || args.games > 200) throw new Error('simulate: --games must be an integer between 1 and 200');
  if (!(args.maxTime > 0) || args.maxTime > 7200) throw new Error('simulate: --max-time must be between 1 and 7200');
  if (!(args.plan in PLANS)) throw new Error(`simulate: unknown --plan "${args.plan}" (choose from ${Object.keys(PLANS).join(', ')})`);
  const ct = args.cloneTarget === null ? PLANS[args.plan] : args.cloneTarget;
  if (!Number.isInteger(ct) || ct < 0 || ct > MAX_SCHOOL) throw new Error(`simulate: --clone-target must be an integer 0..${MAX_SCHOOL}`);
  args.cloneTarget = ct;
  return args;
}

async function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  if (args.help) {
    console.log(`Usage: node tools/simulate.mjs [options]

Runs seeded headless games with the deterministic autopilot (${BOT_VERSION}) and checks invariants.

  --games N          number of games (default 12, max 200)
  --seed PREFIX      seed prefix; games use PREFIX-0 .. PREFIX-(N-1) (default "sim")
  --plan NAME        evolve-first (0 copies before evolving) | balanced (2) | school-first (4) | full-school (8)
  --clone-target N   override the plan: copies to build before each evolution (0..${MAX_SCHOOL})
  --max-time SEC     give up on a game after this many seconds (default 600)
  --no-hides         autopilot does not use hiding spots
  --no-boost         autopilot does not use Boost
  --require-wins     exit non-zero if no game is won
  --verbose, -v      print one line per game
  --json             print a single JSON report (deterministic for identical arguments)
  --help, -h         show this help

Exit codes: 0 ok · 1 sanity problems / timeouts (or no wins with --require-wins) · 2 bad usage`);
    return;
  }
  const results = [];
  for (let i = 0; i < args.games; i++) results.push(runGame(`${args.seed}-${i}`, { maxTime: args.maxTime, cloneTarget: args.cloneTarget, useHides: args.useHides, useBoost: args.useBoost }));
  const meta = { seed: args.seed, plan: args.plan, cloneTarget: args.cloneTarget, maxTime: args.maxTime, useHides: args.useHides, useBoost: args.useBoost };
  const rep = summarize(results, meta);
  if (args.json) {
    const out = { ...rep };
    delete out.meta;
    out.meta = meta;
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  } else {
    console.log(formatReport(rep, args.verbose));
  }
  const bad = rep.problems.length > 0 || rep.timeouts > 0 || (args.requireWins && rep.wins === 0);
  if (bad) process.exitCode = 1;
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) main();
