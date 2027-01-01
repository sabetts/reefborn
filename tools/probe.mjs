#!/usr/bin/env node
/**
 * Reefborn — single-game probe. Runs one seeded game with the autopilot, prints a
 * readable timeline (stage, HP, oxygen, school, bots, kills, events) and lists any
 * invariant problems. Exits non-zero when the game is unfinished (neither won nor
 * ended) or any problem is found.
 *
 * Usage:
 *   node tools/probe.mjs [--seed sim-0] [--plan balanced] [--every 10] [--max-time 600]
 *                        [--no-hides] [--no-boost] [--json]
 */
import { R, Engine, FIXED_DT, STAGES, MAX_STAGE } from './lib/load-engine.mjs';
import { createAutopilot, BOT_VERSION } from './lib/bot.mjs';
import { checkGame } from './lib/sanity.mjs';
import { PLANS } from './simulate.mjs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function probeGame(seed, options = {}) {
  const opts = {
    maxTime: options.maxTime || 600,
    cloneTarget: options.cloneTarget === undefined ? 2 : options.cloneTarget,
    useHides: options.useHides !== false,
    useBoost: options.useBoost !== false,
    every: options.every || 10,
  };
  const g = Engine.createGame({ seed });
  const bot = createAutopilot(opts);
  const timeline = [];
  const problems = [];
  const events = [];
  let nextSample = 0;
  let step = 0;
  const pushSample = (tag) => {
    const p = g.player, st = STAGES[g.stage];
    const chasing = g.bots.filter((b) => b.state === 'chase').length;
    timeline.push({
      t: +g.time.toFixed(2), stage: g.stage, stageName: st.name, hp: +p.hp.toFixed(1), maxHp: p.maxHp,
      xp: +g.xp.toFixed(1), xpMax: g.xpMax, sparks: g.sparks, allies: g.allies.length, bots: g.bots.length, chasing,
      kills: g.botKills, food: g.foodEaten, oxygen: +p.oxygen.toFixed(1), hidden: !!p.hidden, airborne: !!p.airborne,
      bloodMoon: !!g.bloodMoon, moonLeft: +g.moonLeft.toFixed(1), boosts: g.boosts, ambushes: g.ambushes, tag: tag || '',
    });
  };
  pushSample('start');
  nextSample = opts.every;
  while (g.status === 'playing' && g.time < opts.maxTime) {
    if (g.won && g.time > g.victoryTime + 1.0) break;
    const input = bot.decide(g, FIXED_DT);
    Engine.step(g, FIXED_DT, input);
    for (const ev of g.events) {
      if (['spark', 'evolve', 'clone', 'alliesLost', 'hide', 'unhide', 'botDied', 'allyDied', 'boost', 'breathLow', 'drowning', 'moonStart', 'moonEnd', 'victory', 'gameover'].includes(ev.type)) {
        let note = ev.type;
        if (ev.type === 'evolve') note = `evolve -> ${STAGES[ev.stage].name}${ev.lostAllies ? ` (${ev.lostAllies} helpers scatter)` : ''}`;
        else if (ev.type === 'clone') note = `clone (${ev.count})`;
        else if (ev.type === 'alliesLost') note = `${ev.count} helpers scatter`;
        else if (ev.type === 'boost') note = `boost${ev.ambush ? ' AMBUSH' : ''} hits=${ev.hits} killed=${ev.killed}`;
        else if (ev.type === 'spark') note = `spark +${ev.count} (total ${ev.total})`;
        else if (ev.type === 'unhide') note = `unhide (${ev.reason})`;
        else if (ev.type === 'botDied') note = `${ev.name || ev.species || 'hostile'} defeated (+drumstick)`;
        else if (ev.type === 'moonStart') note = `BLOOD MOON starts (${ev.duration}s)`;
        else if (ev.type === 'moonEnd') note = 'blood moon ends';
        events.push({ t: +g.time.toFixed(2), note });
      }
    }
    g.events.length = 0;
    if (g.time >= nextSample) {
      // drain sample & check only when the sample window lands so short events are not spammed
      for (const p of checkGame(g)) if (problems.length < 15) problems.push(`t=${g.time.toFixed(1)}s: ${p}`);
      pushSample();
      nextSample += opts.every;
    }
    if (g.drowning || ++step % 15 === 0) {
      for (const p of checkGame(g)) if (problems.length < 15) problems.push(`t=${g.time.toFixed(1)}s: ${p}`);
    }
  }
  for (const p of checkGame(g)) if (problems.length < 15) problems.push(`t=${g.time.toFixed(1)}s (end): ${p}`);
  pushSample('end');
  const finished = g.status === 'over' || g.won;
  const summary = Engine.summary(g);
  return { seed, options: opts, summary, finished, timedOut: g.status === 'playing' && !g.won, timeline, events, problems };
}

export function formatProbe(res) {
  const L = [];
  const s = res.summary;
  L.push(`Reefborn probe — seed=${res.seed} · bot ${BOT_VERSION} · cloneTarget=${res.options.cloneTarget} · hides=${res.options.useHides ? 'on' : 'off'} · boost=${res.options.useBoost ? 'on' : 'off'}`);
  L.push(`result: ${s.won ? 'WON as ' + s.stageName : s.status === 'over' ? 'ended (' + s.overReason + ') as ' + s.stageName : 'UNFINISHED as ' + s.stageName} · t=${s.time}s${s.won ? ` (victory at ${s.victoryTime}s)` : ''} · kills=${s.botKills} · snacks=${s.foodEaten} · sparks=${s.sparksEarned} · boosts=${s.boosts} (ambushes ${s.ambushes}) · copies lost=${s.alliesLost}`);
  L.push(`blood moon: ${s.bloodMoon ? 'active ' + s.moonLeft + 's' : 'inactive'} · seen ${s.moons}x`);
  L.push('');
  L.push('   t     form         hp        xp        sp  school bots(chase) kills food  air   flags');
  for (const r of res.timeline) {
    const flags = [r.hidden ? 'HIDDEN' : '', r.airborne ? 'SKY' : '', r.bloodMoon ? 'MOON' : ''].filter(Boolean).join(' ');
    L.push(`${String(r.t).padStart(6)}  ${r.stageName.padEnd(11)} ${String(r.hp).padStart(5)}/${String(r.maxHp).padEnd(5)} ${String(r.xp).padStart(5)}/${String(r.xpMax).padEnd(5)} ${String(r.sparks).padStart(2)}  ${String(r.allies).padStart(2)}     ${String(r.bots).padStart(2)} (${String(r.chasing).padStart(2)})     ${String(r.kills).padStart(3)}  ${String(r.food).padStart(4)}  ${String(r.oxygen).padStart(4)}  ${flags}`);
  }
  L.push('');
  L.push('events:');
  for (const e of res.events) L.push(`  ${String(e.t).padStart(7)}s  ${e.note}`);
  L.push('');
  if (res.problems.length) {
    L.push(`problems (${res.problems.length}):`);
    for (const p of res.problems) L.push(`  ! ${p}`);
  } else L.push('problems: none');
  return L.join('\n');
}

function parse(argv) {
  const o = { seed: 'sim-0', plan: 'balanced', cloneTarget: null, maxTime: 600, every: 10, useHides: true, useBoost: true, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--json') o.json = true;
    else if (a === '--no-hides') o.useHides = false;
    else if (a === '--no-boost') o.useBoost = false;
    else if (['--seed', '--plan', '--clone-target', '--max-time', '--every'].includes(a)) {
      const v = argv[++i];
      if (v === undefined) throw new Error(`probe: ${a} needs a value`);
      if (a === '--seed') o.seed = String(v);
      else if (a === '--plan') o.plan = String(v);
      else if (a === '--clone-target') o.cloneTarget = Number(v);
      else if (a === '--max-time') o.maxTime = Number(v);
      else if (a === '--every') o.every = Number(v);
    } else throw new Error(`probe: unknown option ${a}`);
  }
  if (!(o.plan in PLANS)) throw new Error(`probe: unknown --plan "${o.plan}" (choose from ${Object.keys(PLANS).join(', ')})`);
  if (o.cloneTarget === null) o.cloneTarget = PLANS[o.plan];
  if (!(o.maxTime > 0)) throw new Error('probe: --max-time must be positive');
  if (!(o.every > 0)) throw new Error('probe: --every must be positive');
  return o;
}

async function main() {
  let o;
  try { o = parse(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  if (o.help) {
    console.log(`Usage: node tools/probe.mjs [options]

Runs one seeded game with the autopilot and prints a timeline + invariant problems.
Exits 1 when the game is unfinished (neither won nor ended) or any problem is found.

  --seed SEED         seed to probe (default "sim-0")
  --plan NAME         evolve-first | balanced | school-first | full-school
  --clone-target N    override copies-to-build-after-final-stage (0..8)
  --max-time SEC      stop after this many seconds (default 600)
  --every SEC         timeline sampling interval in seconds (default 10)
  --no-hides          autopilot ignores hiding spots
  --no-boost          autopilot never boosts
  --json              print a single JSON object (timeline + events + problems)
  --help, -h          show this help`);
    return;
  }
  const res = probeGame(o.seed, o);
  if (o.json) process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  else console.log(formatProbe(res));
  if (!res.finished || res.problems.length) process.exitCode = 1;
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) main();
