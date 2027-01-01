/*
 * Reefborn — browser bootstrap.
 *
 * Wires the deterministic engine to the renderer, audio, input, DOM HUD and
 * overlay screens. The game loop steps the engine at a fixed 1/60 s and renders
 * with interpolation. Overlay screens (start, pause, victory, game over) pause
 * gameplay without touching engine state.
 */
(function () {
  const R = globalThis.Reefborn;
  const { Engine, STAGES, MAX_STAGE, MAX_SCHOOL } = R;
  const clamp = R.clamp;

  const $ = (id) => document.getElementById(id);
  const els = {
    canvas: $('stage'),
    hud: $('hud'),
    statusCard: $('statusCard'),
    stageDot: $('stageDot'),
    stageName: $('stageName'),
    stageStep: $('stageStep'),
    sparkBadge: $('sparkBadge'),
    sparkCount: $('sparkCount'),
    hpBar: $('hpBar'),
    hpFill: $('hpFill'),
    hpText: $('hpText'),
    xpBar: $('xpBar'),
    xpFill: $('xpFill'),
    xpText: $('xpText'),
    o2Bar: $('o2Bar'),
    o2Fill: $('o2Fill'),
    o2Text: $('o2Text'),
    btnMute: $('btnMute'),
    btnPause: $('btnPause'),
    schoolChip: $('schoolChip'),
    schoolText: $('schoolText'),
    orbChip: $('orbChip'),
    orbText: $('orbText'),
    stealthChip: $('stealthChip'),
    moonChip: $('moonChip'),
    moonTime: $('moonTime'),
    btnEvolve: $('btnEvolve'),
    btnMultiply: $('btnMultiply'),
    btnBoost: $('btnBoost'),
    evolveTitle: $('evolveTitle'),
    evolveSub: $('evolveSub'),
    multiplySub: $('multiplySub'),
    boostSub: $('boostSub'),
    boostSegs: [$('boostSeg0'), $('boostSeg1'), $('boostSeg2')],
    toast: $('toast'),
    swimHint: $('swimHint'),
    joystick: $('joystick'),
    joystickKnob: $('joystickKnob'),
    overlay: $('overlay'),
    overlayPanel: $('overlayPanel'),
  };

  const params = new URLSearchParams(location.search);
  const DEBUG = params.get('debug') === '1';
  const FIXED_SEED = params.get('seed') || null;
  // Minimum gap between player-initiated Evolve activations (button / E key). A double-tap or
  // double-click would otherwise spend two banked Sparks and jump past the stage in between.
  const EVOLVE_TAP_GAP = 250;
  const isTouch = (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0;

  const ICON = {
    food: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.6" fill="currentColor"/><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.6" opacity=".55"/></svg>',
    evolve: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l7-7 7 7M5 19l7-7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    multiply: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>',
    hide: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.6-6 9.5-6 9.5 6 9.5 6-3.6 6-9.5 6-9.5-6-9.5-6z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/><path d="M4 20L20 4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    air: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="9.5" cy="9.5" r="2" fill="currentColor"/><path d="M12 12h5a2.5 2.5 0 11-2.5 2.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    bots: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="12" cy="19" r="1.7" fill="currentColor"/></svg>',
    tree: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21v-7" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><circle cx="12" cy="8" r="5.4" fill="currentColor"/><circle cx="6.8" cy="11.6" r="3.6" fill="currentColor"/><circle cx="17.2" cy="11.6" r="3.6" fill="currentColor"/></svg>',
    moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.4 14.8A8.8 8.8 0 019.2 3.6a8.8 8.8 0 1011.2 11.2z" fill="currentColor"/></svg>',
    orb: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5.2" fill="currentColor"/><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8" opacity=".65"/></svg>',
  };

  // ---------------------------------------------------------------------------
  // App state & helpers
  // ---------------------------------------------------------------------------

  const app = {
    screen: 'start', // start | playing | paused | victory | gameover
    game: null,
    accumulator: 0,
    victoryShown: false,
    overlayAction: null,
    lastRunWasBest: false,
    best: loadBest(),
    joystickUsed: false,
    landTipShown: false,
    lastTooBigToast: -1e9,
    lastHideFeedback: -1e9,
    lastEvolveAt: -1e9,
    toastTimeout: null,
    hintTimeout: null,
    runCounter: 0,
    lastTimestamp: 0,
  };

  let hudCache = {};

  const audio = R.Audio.create();
  const renderer = R.Render.createRenderer(els.canvas);
  const input = R.Input.create({
    canvas: els.canvas,
    joystick: els.joystick,
    knob: els.joystickKnob,
    isActive: () => app.screen === 'playing',
    onFirstJoystick() {
      app.joystickUsed = true;
      els.swimHint.classList.remove('show');
    },
  });

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  function nextSeed() {
    if (FIXED_SEED) return FIXED_SEED;
    app.runCounter++;
    return 'reef-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36);
  }
  function loadBest() {
    try {
      const raw = localStorage.getItem('reefborn.best');
      if (!raw) return null;
      const b = JSON.parse(raw);
      if (b && Number.isFinite(b.stage) && Number.isFinite(b.totalXp) && Number.isFinite(b.time)) return b;
    } catch (e) { /* ignore */ }
    return null;
  }
  function considerBest(g) {
    const st = STAGES[g.stage];
    const run = {
      stage: g.stage, stageName: st.name, time: Math.round(g.time * 10) / 10, totalXp: g.totalXp,
      botKills: g.botKills, sparksEarned: g.sparksEarned, won: !!g.won,
    };
    const b = app.best;
    const better = !b || run.stage > b.stage || (run.stage === b.stage && (run.totalXp > b.totalXp || (run.totalXp === b.totalXp && run.time > b.time)));
    if (better) {
      app.best = run;
      try { localStorage.setItem('reefborn.best', JSON.stringify(run)); } catch (e) { /* ignore */ }
      return true;
    }
    return false;
  }

  function toast(text, ms, kind) {
    els.toast.textContent = text;
    els.toast.className = 'toast show' + (kind ? ' ' + kind : '');
    if (app.toastTimeout) clearTimeout(app.toastTimeout);
    app.toastTimeout = setTimeout(() => { els.toast.classList.remove('show'); }, ms || 2000);
  }
  function hideToast() {
    if (app.toastTimeout) { clearTimeout(app.toastTimeout); app.toastTimeout = null; }
    els.toast.classList.remove('show');
  }

  // ---------------------------------------------------------------------------
  // Overlay screens
  // ---------------------------------------------------------------------------

  function showOverlay(html, primaryAction, wide) {
    app.overlayAction = primaryAction || null;
    els.overlayPanel.classList.toggle('panel-wide', !!wide);
    els.overlayPanel.innerHTML = html;
    els.overlay.classList.remove('is-hidden');
    drawOverlayCanvases();
    els.overlay.scrollTop = 0;
    // focus the first primary control that is actually visible (the quick-start button is hidden on desktop)
    let primary = null;
    for (const el of els.overlayPanel.querySelectorAll('[data-primary], .quick-start [data-action]')) {
      if (el.offsetParent !== null) { primary = el; break; }
    }
    if (primary) { try { primary.focus({ preventScroll: true }); } catch (e) { primary.focus(); } }
  }
  function hideOverlay() {
    els.overlay.classList.add('is-hidden');
    els.overlayPanel.innerHTML = '';
    app.overlayAction = null;
  }
  function drawOverlayCanvases() {
    for (const c of els.overlayPanel.querySelectorAll('canvas[data-stage]')) renderer.drawPortrait(c, Number(c.dataset.stage));
    for (const c of els.overlayPanel.querySelectorAll('canvas[data-hero]')) renderer.drawPortrait(c, Number(c.dataset.hero));
  }

  function controlsHtml(extra) {
    return `
      <div class="controls${extra ? ' ' + extra : ''}">
        <span><span class="desktop-only"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / arrows</span><span class="touch-only">Drag anywhere</span> to swim</span>
        <span><span class="desktop-only"><kbd>Space</kbd> / Boost button</span><span class="touch-only">Boost button</span> to dash &amp; chomp</span>
        <span class="desktop-only"><kbd>E</kbd> Evolve · <kbd>Q</kbd> Multiply · <kbd>P</kbd> Pause</span>
        <span class="touch-only">Tap the buttons to Evolve, Multiply or Boost</span>
      </div>`;
  }

  function startOverlayHtml() {
    const path = STAGES.map((s, i) =>
      `<div class="path-item ${i === 0 ? 'is-start' : ''} ${i === MAX_STAGE ? 'is-final' : ''}" title="${esc(s.name)}: ${esc(s.power)}"><canvas data-stage="${i}" aria-hidden="true"></canvas><span class="path-name">${esc(s.name)}</span></div>`
    ).join('');
    let best = '';
    if (app.best) {
      best = `<div class="best">Best run: ${esc(app.best.stageName || STAGES[clamp(app.best.stage | 0, 0, MAX_STAGE)].name)} · ${fmtTime(app.best.time)}${app.best.won ? ' · Apex!' : ''}</div>`;
    }
    return `
      <div class="kicker">A happy little evolution adventure</div>
      <h1 class="title" id="overlayTitle" aria-label="Reefborn"><span class="title-under" aria-hidden="true">REEFBORN</span><span class="title-fill" aria-hidden="true">REEFBORN</span></h1>
      <p class="tagline">${esc(R.TAGLINE)}</p>
      <div class="path" aria-label="Evolution path from Clownfish to Sea Eagle">${path}</div>
      <div class="btn-row quick-start"><button class="btn" type="button" data-action="start">Dive in!</button></div>
      <div class="rules">
        <div class="rule"><span class="rule-ico green">${ICON.food}</span><span><b>Munch</b> glowing food (and drumsticks dropped by defeated hostiles!) to fill your XP bar. Every full bar earns a <b>✦ Spark</b>.</span></div>
        <div class="rule"><span class="rule-ico">${ICON.evolve}</span><span><b>Evolve</b> with a Spark to become the next animal — full heal! Evolving scatters your copies, so Multiply again afterwards. Every animal has its own ability: thorns, poison, paralysis, pierce, echo, dive and more!</span></div>
        <div class="rule"><span class="rule-ico amber">${ICON.multiply}</span><span><b>Multiply</b> starts locked! Dive into the Mariana Trench and touch a <b>glowing orb</b> to unlock one more copy slot; each orb lets you Multiply one more time (spending 1 ✦ Spark per copy). Copies follow you and fight beside you — until you evolve into a new form.</span></div>
        <div class="rule"><span class="rule-ico purple">${ICON.hide}</span><span><b>Hide</b> in glowing anemones and big seaweed patches: nobody can see or bump you, and you will not bite either. Deep-sea <b>tube worms, vents and glass sponges</b> are safe zones too — but their cover retracts after a short breather, so keep swimming! Press <b>Boost</b> to pop out with a surprise chomp.</span></div>
        <div class="rule"><span class="rule-ico red">${ICON.orb}</span><span><b>The Mariana Trench</b> lies below the reef: dark water, looping left-to-right with no edges, huge fish that grow deadlier the deeper you go — and <b>glowing orbs</b> hidden at every depth.</span></div>
        <div class="rule"><span class="rule-ico sky">${ICON.air}</span><span><b>Breathe!</b> Narwhals and Belugas must surface for air. Flying Fish and Sea Eagles soar in the sky band at the top — and hold their breath when they dive. Watch your <b>oxygen</b> bar!</span></div>
        <div class="rule"><span class="rule-ico green">${ICON.tree}</span><span><b>Islands</b> are for land-walkers only (Sea Turtle and Sea Eagle). Their two trees and bush grow one fruit every 5 seconds — some falls to the ground for a snack!</span></div>
        <div class="rule"><span class="rule-ico red">${ICON.bots}</span><span><b>Wild reef hostiles</b> are everywhere from the start: swarming clownfish, spiky pufferfish, stinging jellyfish, lunging barracuda, ambushing stonefish and elite sharks!</span></div>
        <div class="rule rule-wide"><span class="rule-ico moon">${ICON.moon}</span><span><b>Blood Moon:</b> now and then the sky turns red for 4 minutes. Drumsticks give <b>×2 XP</b> and your whole school swims <b>10% faster</b>!</span></div>
      </div>
      ${controlsHtml('')}
      ${best}
      <div class="btn-row"><button class="btn" type="button" data-primary data-action="start">Dive in!</button></div>
    `;
  }

  function pauseOverlayHtml() {
    return `
      <div class="kicker">Take a breath</div>
      <h2 class="overlay-title" id="overlayTitle">Paused</h2>
      <p class="overlay-copy">The reef will wait. Probably.</p>
      <div class="btn-row" style="margin-top:15px">
        <button class="btn" type="button" data-primary data-action="resume">Keep swimming</button>
        <button class="btn secondary" type="button" data-action="restart">Start over</button>
      </div>
      ${controlsHtml('flush')}
    `;
  }

  function statsHtml(g) {
    const items = [
      ['Time swimming', fmtTime(g.time)],
      ['Final form', STAGES[g.stage].name],
      ['Sparks earned', String(g.sparksEarned)],
      ['Snacks munched', String(g.foodEaten)],
      ['Hostiles outswum', String(g.botKills)],
      ['Glowing orbs', g.orbsFound + '/' + R.TRENCH.orbs.count],
      ['School size', (g.allies.length + 1) + ' fish'],
    ];
    return '<div class="stats">' + items.map((it) => `<div class="stat"><div class="stat-value">${esc(it[1])}</div><div class="stat-label">${esc(it[0])}</div></div>`).join('') + '</div>';
  }

  function victoryHtml(g) {
    const st = STAGES[g.stage];
    return `
      <div class="kicker">You did it! · Final evolution</div>
      <h2 class="overlay-title win" id="overlayTitle">Apex of the Reef!</h2>
      <canvas class="hero-canvas" data-hero="${g.stage}" aria-hidden="true"></canvas>
      <p class="overlay-copy">You grew from a tiny <b>Clownfish</b> all the way into a mighty <b>${esc(st.name)}</b> — the ruler of sky and sea! ${esc(st.blurb)}</p>
      ${app.lastRunWasBest ? '<div class="new-best">New best run!</div>' : ''}
      ${statsHtml(g)}
      <div class="btn-row">
        <button class="btn warm" type="button" data-primary data-action="keep-swimming">Keep swimming</button>
        <button class="btn secondary" type="button" data-action="play-again">Play again</button>
      </div>
      <p class="mini-note">Keep exploring to grow your school — or start fresh as a tiny clownfish!</p>
    `;
  }

  function gameOverHtml(g) {
    const st = STAGES[g.stage];
    let copy;
    if (g.overReason === 'out-of-air') {
      copy = `You stayed underwater a little too long as a <b>${esc(st.name)}</b>! Pop up to the surface or the sky to refill your oxygen next time.`;
    } else {
      copy = `Whew! A gang of wild reef hostiles tuckered you out while you were a <b>${esc(st.name)}</b>. Shake it off and try again!`;
    }
    return `
      <div class="kicker">Game over</div>
      <h2 class="overlay-title over" id="overlayTitle">Tuckered Out!</h2>
      <canvas class="hero-canvas" data-hero="${g.stage}" aria-hidden="true"></canvas>
      <p class="overlay-copy">${copy}</p>
      ${app.lastRunWasBest ? '<div class="new-best">New best run!</div>' : ''}
      ${statsHtml(g)}
      <div class="btn-row"><button class="btn" type="button" data-primary data-action="play-again">Try again</button></div>
      <p class="mini-note">Fun tip: dive into the Mariana Trench for glowing orbs — each one unlocks another copy for Multiply — and use deep safe zones for a quick breather!</p>
    `;
  }

  // ---------------------------------------------------------------------------
  // Screen transitions
  // ---------------------------------------------------------------------------

  function startRun(forceNew) {
    const g = app.game;
    if (forceNew || !g || g.time > 0 || g.status !== 'playing') {
      app.game = Engine.createGame({ seed: nextSeed() });
    }
    app.accumulator = 0;
    app.victoryShown = false;
    app.lastRunWasBest = false;
    app.landTipShown = false;
    app.lastTooBigToast = -1e9;
    app.lastHideFeedback = -1e9;
    app.lastEvolveAt = -1e9;
    renderer.reset(app.game);
    input.reset();
    hideToast();
    hideOverlay();
    app.screen = 'playing';
    els.hud.classList.remove('is-hidden', 'is-dimmed');
    els.swimHint.classList.remove('show');
    if (app.hintTimeout) clearTimeout(app.hintTimeout);
    if (isTouch && !app.joystickUsed) {
      els.swimHint.classList.add('show');
      app.hintTimeout = setTimeout(() => els.swimHint.classList.remove('show'), 6000);
    }
    updateHud(true);
    toast('Munch snacks to fill your XP bar!', 2200);
  }

  function pause() {
    if (app.screen !== 'playing') return;
    app.screen = 'paused';
    input.reset();
    app.accumulator = 0;
    hideToast();
    els.hud.classList.add('is-dimmed');
    showOverlay(pauseOverlayHtml(), resume);
  }

  function resume() {
    if (app.screen !== 'paused') return;
    app.screen = 'playing';
    app.accumulator = 0;
    app.lastTimestamp = performance.now();
    input.reset();
    hideOverlay();
    els.hud.classList.remove('is-dimmed');
  }

  function resumeFromVictory() {
    if (app.screen !== 'victory') return;
    app.screen = 'playing';
    app.accumulator = 0;
    app.lastTimestamp = performance.now();
    input.reset();
    hideOverlay();
    els.hud.classList.remove('is-dimmed');
    toast('The reef is yours — keep exploring!', 2200, 'gold');
  }

  function onVictory() {
    if (app.screen !== 'playing') return;
    app.victoryShown = true;
    app.screen = 'victory';
    input.reset();
    app.accumulator = 0;
    hideToast();
    app.lastRunWasBest = considerBest(app.game);
    els.hud.classList.add('is-dimmed');
    showOverlay(victoryHtml(app.game), resumeFromVictory);
  }

  function onGameOver() {
    if (app.screen !== 'playing') return;
    app.screen = 'gameover';
    input.reset();
    app.accumulator = 0;
    hideToast();
    app.lastRunWasBest = considerBest(app.game);
    els.hud.classList.add('is-dimmed');
    showOverlay(gameOverHtml(app.game), () => startRun(true));
  }

  // ---------------------------------------------------------------------------
  // Player actions
  // ---------------------------------------------------------------------------

  function deny(reason) {
    let msg = 'Not yet!';
    if (reason === 'no-spark') msg = 'Need a ✦ Spark — munch snacks to fill your XP bar!';
    else if (reason === 'school-full') msg = `School full — ${MAX_SCHOOL} copies is the limit. Keep swimming!`;
    else if (reason === 'orb-locked') msg = 'Multiply is locked — find a glowing orb in the Mariana Trench!';
    else if (reason === 'max-stage') msg = "You're already the Apex of the reef — Multiply instead!";
    else if (reason === 'cooldown') msg = 'Boost is recharging — no boosts stored yet!';
    toast(msg, 1800, 'warn');
    audio.play('deny');
  }

  function afterAction() {
    drainEvents();
    if (app.game.won && !app.victoryShown && app.screen === 'playing') onVictory();
    updateHud(true);
  }

  function doEvolve() {
    if (app.screen !== 'playing') return false;
    audio.unlock();
    const res = Engine.evolve(app.game);
    if (!res.ok) { deny(res.reason); return false; }
    afterAction();
    return true;
  }

  // Evolve button / E key route through here: ignore a second activation that lands within
  // EVOLVE_TAP_GAP of a successful one so a double-tap or double-click can never skip a stage.
  // Debug hooks keep calling doEvolve() directly so tests can ladder quickly.
  function requestEvolve() {
    if (app.screen !== 'playing') return false;
    const now = performance.now();
    if (now - app.lastEvolveAt < EVOLVE_TAP_GAP) return false;
    const ok = doEvolve();
    if (ok) app.lastEvolveAt = now;
    return ok;
  }

  function doMultiply() {
    if (app.screen !== 'playing') return false;
    audio.unlock();
    const res = Engine.multiply(app.game);
    if (!res.ok) { deny(res.reason); return false; }
    afterAction();
    return true;
  }

  function doBoost() {
    if (app.screen !== 'playing') return false;
    audio.unlock();
    const res = Engine.boost(app.game);
    if (!res.ok) { deny(res.reason); return false; }
    afterAction();
    return true;
  }

  // ---------------------------------------------------------------------------
  // Events → renderer / audio / toasts
  // ---------------------------------------------------------------------------

  function soundFor(ev) {
    switch (ev.type) {
      case 'eat': return 'eat';
      case 'meatDrop': return 'meatDrop';
      case 'spark': return 'spark';
      case 'evolve': return 'evolve';
      case 'clone': return 'clone';
      case 'bite': return 'bite';
      case 'hit': return ev.cause === 'thorns' ? 'thorns' : null;
      case 'botDied': return 'kill';
      case 'hurt': return 'hurt';
      case 'allyDied': return 'allyDown';
      case 'alliesLost': return 'allyDown';
      case 'botSting': return 'poison';
      case 'pulse': return ev.kind === 'echo' ? 'echo' : ev.kind === 'zap' ? 'zap' : 'gale';
      case 'poisoned': return 'poison';
      case 'stunned': return 'zap';
      case 'land': return 'splash';
      case 'sea': return 'splash';
      case 'hideTooBig': return 'deny';
      case 'hide': return 'hide';
      case 'orb': return 'spark';
      case 'zoneRetract': return 'deny';
      case 'moonStart': return 'moonStart';
      case 'moonEnd': return 'moonEnd';
      case 'boost': return ev.ambush ? 'ambush' : 'boost';
      case 'breath': return 'breath';
      case 'breathLow': return 'breathLow';
      case 'drowning': return 'drowning';
      case 'drown': return 'drown';
      case 'alert': return 'alert';
      case 'victory': return 'victory';
      case 'gameover': return 'gameover';
      default: return null;
    }
  }

  function eventToast(ev) {
    const g = app.game;
    switch (ev.type) {
      case 'spark':
        toast(ev.count > 1 ? `✦ ${ev.count} Sparks earned — Evolve or Multiply!` : '✦ Spark earned — Evolve or Multiply!', 2400, 'gold');
        break;
      case 'evolve': {
        const st = STAGES[ev.stage];
        let extra = '';
        if (st.breathes) extra += st.canFly ? ' Soar in the sky band — and watch your air when you dive!' : ' You breathe air now: surface at the top before your air runs out!';
        else if (st.walks && !app.landTipShown) extra += ' You can walk onto islands and munch their fruit!';
        if (ev.lostAllies > 0) extra += ` Your ${ev.lostAllies} ${ev.lostAllies === 1 ? 'helper scatters' : 'helpers scatter'} — Multiply for new ones!`;
        toast(`${st.name} unlocked — ${st.power}!${extra}`, st.breathes || st.walks || ev.lostAllies > 0 ? 3800 : 2600, 'gold');
        break;
      }
      case 'clone':
        toast(`A copy of you joins the school (${ev.count}/${ev.slots || MAX_SCHOOL})`, 1600);
        break;
      case 'orb':
        toast(ev.slots >= MAX_SCHOOL
          ? `Glowing Orb! Multiply fully unlocked (${ev.count}/${ev.max})!`
          : `Glowing Orb! Multiply unlocked: +1 copy slot (${ev.count}/${ev.max})`, 3000, 'gold');
        break;
      case 'hide':
        toast(ev.limited
          ? 'Safe zone! Catch your breath — its cover will retract soon!'
          : 'Hidden! Hostiles cannot see you. Press Boost for a surprise chomp!', 2400, 'mint');
        break;
      case 'zoneRetract':
        toast('The safe zone retracts — keep swimming!', 2400, 'warn');
        break;
      case 'moonStart':
        toast('Blood Moon! Drumsticks give ×2 XP and you swim 10% faster for 4:00!', 3600, 'moon');
        break;
      case 'moonEnd':
        toast('The Blood Moon fades — back to normal speed.', 2200);
        break;
      case 'hideTooBig': {
        const now = performance.now();
        if (now - app.lastTooBigToast > 2800) {
          app.lastTooBigToast = now;
          const msg = ev.kind === 'seaweed'
            ? 'Too big even for this seaweed patch! Only smaller animals fit here.'
            : ev.kind === 'anemone'
              ? 'Too big for this anemone! Try a big seaweed patch — if you fit!'
              : `Too big for this ${ev.kind === 'tubeworm' ? 'tube worm cluster' : ev.kind === 'vent' ? 'vent garden' : 'glass sponge'}! Find a bigger safe zone.`;
          toast(msg, 2400, 'warn');
        }
        break;
      }
      case 'land':
        if (!app.landTipShown) {
          app.landTipShown = true;
          toast('Island time! The trees and bush grow fruit every 5 seconds — munch them for XP!', 3400, 'gold');
        }
        break;
      case 'breathLow':
        toast('Running low on air! Swim up to the surface or the sky band!', 2600, 'warn');
        break;
      case 'drowning':
        toast('Out of air! Head to the surface or the sky — quick!', 2400, 'warn');
        break;
      case 'allyDied':
        if (g && g.allies.length === 0) toast('Your last copy got tired out! Multiply to bring a buddy.', 2000, 'warn');
        break;
    }
  }

  function drainEvents() {
    const g = app.game;
    if (!g || !g.events.length) return;
    const list = g.events;
    g.events = [];
    for (const ev of list) {
      renderer.onEvent(ev, g);
      // wobbling across a hiding-spot rim can emit hide repeatedly: keep the chime and the
      // "Hidden!" toast to once per ~1.2 s so it never turns into a stutter
      let quiet = false;
      if (ev.type === 'hide') {
        const now = performance.now();
        quiet = now - app.lastHideFeedback < 1200;
        if (!quiet) app.lastHideFeedback = now;
      }
      const snd = quiet ? null : soundFor(ev);
      if (snd) {
        if (ev.type === 'alert') {
          const dx = ev.x - g.player.x, dy = ev.y - g.player.y;
          if (dx * dx + dy * dy < 620 * 620) audio.play(snd, ev);
        } else audio.play(snd, ev);
      }
      if (!quiet) eventToast(ev);
    }
  }

  // ---------------------------------------------------------------------------
  // HUD
  // ---------------------------------------------------------------------------

  function setText(el, key, val) {
    if (hudCache[key] !== val) { hudCache[key] = val; el.textContent = val; }
  }
  function setAttr(el, key, attr, val) {
    if (hudCache[key] !== val) { hudCache[key] = val; el.setAttribute(attr, val); }
  }
  function setClass(el, key, cls, on) {
    const k = key + ':' + cls;
    if (hudCache[k] !== on) { hudCache[k] = on; el.classList.toggle(cls, !!on); }
  }
  function setDisabled(el, key, disabled) {
    if (hudCache[key] !== disabled) { hudCache[key] = disabled; el.disabled = disabled; }
  }
  function setScale(el, key, v) {
    const r = Math.round(v * 1000) / 1000;
    if (hudCache[key] !== r) { hudCache[key] = r; el.style.transform = 'scaleX(' + r + ')'; }
  }
  function setRing(el, key, v) {
    const r = Math.round(clamp(v, 0, 1) * 1000) / 1000;
    if (hudCache[key] !== r) { hudCache[key] = r; el.style.strokeDashoffset = String(100 - r * 100); }
  }

  function updateHud(force) {
    const g = app.game;
    if (!g) return;
    if (force) hudCache = {};
    const p = g.player;
    const st = STAGES[g.stage];
    const next = g.stage < MAX_STAGE ? STAGES[g.stage + 1] : null;

    setText(els.stageName, 'stageName', st.name);
    setText(els.stageStep, 'stageStep', (typeof window !== 'undefined' && window.innerWidth < 430 ? '' : 'Stage ') + (g.stage + 1) + '/' + STAGES.length);
    if (hudCache.dot !== g.stage) {
      hudCache.dot = g.stage;
      const col = R.Render.STAGE_COLORS[g.stage];
      els.stageDot.style.background = col;
      els.stageDot.style.boxShadow = '0 0 0 2.5px #06263c, 0 0 12px ' + col;
    }

    // HP
    const hpRatio = clamp(p.hp / p.maxHp, 0, 1);
    setScale(els.hpFill, 'hpFill', hpRatio);
    setText(els.hpText, 'hpText', Math.ceil(Math.max(0, p.hp)) + ' / ' + p.maxHp);
    setAttr(els.hpBar, 'hpMax', 'aria-valuemax', String(p.maxHp));
    setAttr(els.hpBar, 'hpNow', 'aria-valuenow', String(Math.ceil(Math.max(0, p.hp))));
    setClass(els.hpBar, 'hpBar', 'low', hpRatio < 0.3);

    // XP
    setScale(els.xpFill, 'xpFill', clamp(g.xp / g.xpMax, 0, 1));
    setText(els.xpText, 'xpText', Math.floor(g.xp) + ' / ' + g.xpMax);
    setAttr(els.xpBar, 'xpMax', 'aria-valuemax', String(g.xpMax));
    setAttr(els.xpBar, 'xpNow', 'aria-valuenow', String(Math.floor(g.xp)));

    // Oxygen (only for air-breathing stages)
    const breathes = !!st.breathes;
    setClass(els.o2Bar, 'o2Bar', 'is-hidden', !breathes);
    if (breathes) {
      const maxO2 = st.oxygen;
      const o2Ratio = clamp(p.oxygen / maxO2, 0, 1);
      setScale(els.o2Fill, 'o2Fill', o2Ratio);
      setText(els.o2Text, 'o2Text', Math.ceil(Math.max(0, p.oxygen)) + 's');
      setAttr(els.o2Bar, 'o2Max', 'aria-valuemax', String(maxO2));
      setAttr(els.o2Bar, 'o2Now', 'aria-valuenow', String(Math.ceil(Math.max(0, p.oxygen))));
      setClass(els.o2Bar, 'o2Bar', 'low', p.oxygen <= maxO2 * R.OXYGEN.warnFrac && p.oxygen > 0);
      setClass(els.o2Bar, 'o2Bar', 'empty', p.oxygen <= 0);
      setClass(els.o2Bar, 'o2Bar', 'sky', !!p.airborne);
    }

    // Sparks
    const sparks = g.sparks;
    if (hudCache.sparks !== undefined && sparks > hudCache.sparks) {
      els.sparkBadge.classList.remove('pop');
      void els.sparkBadge.offsetWidth;
      els.sparkBadge.classList.add('pop');
    }
    hudCache.sparks = sparks;
    setText(els.sparkCount, 'sparkCount', String(sparks));
    setClass(els.sparkBadge, 'sparkBadge', 'has', sparks > 0);
    setClass(els.statusCard, 'statusCard', 'has-spark', sparks > 0);

    // School + orbs + stealth + Blood Moon chips
    const slots = Math.min(MAX_SCHOOL, g.orbsFound);
    setText(els.schoolText, 'school', 'School ' + (g.allies.length + 1) + '/' + (slots + 1));
    setText(els.orbText, 'orbs', 'Orbs ' + g.orbsFound + '/' + R.TRENCH.orbs.count);
    setAttr(els.orbChip, 'orbAria', 'aria-label', `Glowing orbs: ${g.orbsFound} of ${R.TRENCH.orbs.count} — collect them in the Mariana Trench to unlock Multiply slots`);
    setClass(els.orbChip, 'orbChip', 'has', g.orbsFound > 0);
    setClass(els.stealthChip, 'stealth', 'is-on', !!p.hidden);
    setClass(els.moonChip, 'moon', 'is-on', !!g.bloodMoon);
    if (g.bloodMoon) setText(els.moonTime, 'moonTime', fmtTime(Math.ceil(g.moonLeft)));

    // Evolve button
    const canEvolve = g.stage < MAX_STAGE && sparks > 0;
    setDisabled(els.btnEvolve, 'evolveDisabled', !canEvolve);
    setClass(els.btnEvolve, 'btnEvolve', 'ready', canEvolve);
    setText(els.evolveSub, 'evolveSub', next ? `${next.power} · ${next.name}` : 'Apex reached!');
    setAttr(els.btnEvolve, 'evolveAria', 'aria-label', next ? `Evolve into ${next.name}: ${next.blurb}` : 'Already at the final form, the Sea Eagle');

    // Multiply button (locked until glowing orbs unlock copy slots)
    const canMultiply = g.allies.length < MAX_SCHOOL && g.allies.length < slots && sparks > 0;
    setDisabled(els.btnMultiply, 'multiplyDisabled', !canMultiply);
    setClass(els.btnMultiply, 'btnMultiply', 'ready', canMultiply);
    let multiplySub = '+1 copy · 1 ✦';
    if (g.allies.length >= MAX_SCHOOL) multiplySub = `School full (${MAX_SCHOOL} copies)`;
    else if (g.allies.length >= slots) multiplySub = g.orbsFound > 0 ? 'Find another glowing orb' : 'Find a glowing orb in the trench';
    setText(els.multiplySub, 'multiplySub', multiplySub);
    setAttr(els.btnMultiply, 'aria-label', canMultiply
      ? 'Multiply: add a copy of yourself'
      : g.allies.length >= MAX_SCHOOL
        ? 'Multiply: school is full'
        : g.allies.length >= slots
          ? 'Multiply locked: find a glowing orb in the Mariana Trench'
          : 'Multiply: needs an Evolution Spark');

    // Boost button: circular with a three-segment charge ring (stored boosts + next recharge)
    const boostMax = R.BOOST.maxCharges;
    const charges = p.boostCharges;
    const canBoost = charges > 0;
    const hidden = !!p.hidden;
    const airborne = !!p.airborne;
    setDisabled(els.btnBoost, 'boostDisabled', !canBoost);
    setClass(els.btnBoost, 'btnBoost', 'ambush', canBoost && hidden);
    setClass(els.btnBoost, 'btnBoost', 'flying', airborne);
    const boostCdMax = R.boostCooldown(st);
    for (let i = 0; i < boostMax; i++) {
      const fill = i < charges ? 1 : i === charges && p.boostCd > 0 ? 1 - p.boostCd / boostCdMax : 0;
      setRing(els.boostSegs[i], 'boostSeg' + i, fill);
    }
    let boostSub = 'Dash + chomp!';
    if (hidden && canBoost) boostSub = 'Surprise chomp!';
    else if (!canBoost) boostSub = 'Recharging ' + p.boostCd.toFixed(1) + 's';
    else if (airborne) boostSub = 'Air dash';
    else if (p.onLand) boostSub = 'Island hop';
    setText(els.boostSub, 'boostSub', boostSub);
    const boostStatus = canBoost
      ? `${charges}/${boostMax} boosts stored`
      : `Boost is recharging (${charges}/${boostMax})`;
    setAttr(els.btnBoost, 'boostAria', 'aria-label', hidden && canBoost ? `Boost out of hiding for a surprise chomp — ${boostStatus}` : `Boost: dash and chomp nearby hostiles — ${boostStatus}`);
  }

  function updateMuteUi() {
    const m = audio.isMuted();
    els.btnMute.dataset.muted = m ? 'true' : 'false';
    els.btnMute.setAttribute('aria-label', m ? 'Turn sound on' : 'Turn sound off');
    els.btnMute.title = (m ? 'Turn sound on' : 'Turn sound off') + ' (M)';
  }
  function toggleMute() {
    audio.unlock();
    const m = audio.toggleMuted();
    updateMuteUi();
    if (!m) audio.play('ui');
  }

  // ---------------------------------------------------------------------------
  // Main loop
  // ---------------------------------------------------------------------------

  function frame(now) {
    requestAnimationFrame(frame);
    const g = app.game;
    if (!g) return;
    let dt = (now - app.lastTimestamp) / 1000;
    app.lastTimestamp = now;
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    dt = Math.min(dt, 0.1);

    let alpha = 1;
    if (app.screen === 'playing') {
      app.accumulator += dt;
      const move = input.getMove();
      let steps = 0;
      while (app.accumulator >= R.FIXED_DT && steps < 5 && app.screen === 'playing') {
        Engine.step(g, R.FIXED_DT, move);
        app.accumulator -= R.FIXED_DT;
        steps++;
        drainEvents();
        if (g.status === 'over') { onGameOver(); break; }
        if (g.won && !app.victoryShown) { onVictory(); break; }
      }
      if (steps >= 5) app.accumulator = 0;
      if (app.screen === 'playing') alpha = Math.min(1, app.accumulator / R.FIXED_DT);
    } else {
      app.accumulator = 0;
    }

    renderer.render(g, dt, alpha);
    updateHud(false);
  }

  // ---------------------------------------------------------------------------
  // Input wiring
  // ---------------------------------------------------------------------------

  els.btnEvolve.addEventListener('click', (e) => { requestEvolve(); if (e.detail > 0) e.currentTarget.blur(); });
  els.btnMultiply.addEventListener('click', (e) => { doMultiply(); if (e.detail > 0) e.currentTarget.blur(); });
  els.btnBoost.addEventListener('click', (e) => { doBoost(); if (e.detail > 0) e.currentTarget.blur(); });
  els.btnPause.addEventListener('click', (e) => { audio.unlock(); pause(); if (e.detail > 0) e.currentTarget.blur(); });
  els.btnMute.addEventListener('click', (e) => { toggleMute(); if (e.detail > 0) e.currentTarget.blur(); });

  els.overlay.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
    if (!btn) return;
    audio.unlock();
    audio.play('ui');
    const action = btn.dataset.action;
    if (action === 'start') startRun(false);
    else if (action === 'resume') resume();
    else if (action === 'restart') startRun(true);
    else if (action === 'keep-swimming') resumeFromVictory();
    else if (action === 'play-again') startRun(true);
  });

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    audio.unlock(); // any key press counts as the user gesture that starts WebAudio
    if (e.repeat) return; // holding a key never re-triggers pause, mute, evolve, boost or overlay actions
    if (e.code === 'KeyM') { toggleMute(); return; }
    const active = document.activeElement;
    const overlayButtonFocused = !!(active && active.tagName === 'BUTTON' && els.overlayPanel.contains(active));
    if (app.screen === 'playing') {
      if (e.code === 'KeyP' || e.code === 'Escape') { e.preventDefault(); pause(); return; }
      if (e.code === 'Space') {
        // a keyboard-focused HUD button keeps its normal Space activation
        if (active && active.tagName === 'BUTTON' && els.hud.contains(active)) return;
        e.preventDefault(); doBoost(); return;
      }
      if (e.code === 'KeyE') { e.preventDefault(); requestEvolve(); return; }
      if (e.code === 'KeyQ') { e.preventDefault(); doMultiply(); return; }
    } else if (app.screen === 'paused') {
      if (e.code === 'KeyP' || e.code === 'Escape') { e.preventDefault(); resume(); return; }
      if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') {
        if (overlayButtonFocused) return; // native click
        e.preventDefault();
        if (app.overlayAction) app.overlayAction();
      }
    } else if (app.screen === 'start' || app.screen === 'victory' || app.screen === 'gameover') {
      if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') {
        if (overlayButtonFocused) return; // native click
        if (app.overlayAction) { e.preventDefault(); app.overlayAction(); }
      }
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && app.screen === 'playing') pause();
  });
  window.addEventListener('blur', () => {
    if (!DEBUG && app.screen === 'playing') pause();
  });

  // ---------------------------------------------------------------------------
  // Debug hooks (only with ?debug=1) — used by browser tests and future agents
  // ---------------------------------------------------------------------------

  function installDebug() {
    window.__reefborn = {
      version: R.VERSION,
      state() {
        const g = app.game;
        const p = g.player;
        const st = STAGES[g.stage];
        return {
          screen: app.screen, seed: g.seed, time: g.time, status: g.status, overReason: g.overReason, won: g.won, victoryTime: g.victoryTime,
          width: g.width, height: g.height, trenchTop: R.TRENCH.top, ambient: renderer.ambientSummary(),
          stage: g.stage, stageName: st.name, xp: g.xp, xpMax: g.xpMax, sparks: g.sparks, sparksEarned: g.sparksEarned,
          hp: g.player.hp, maxHp: g.player.maxHp, allies: g.allies.length, maxSchool: MAX_SCHOOL, maxCopies: Math.min(MAX_SCHOOL, g.orbsFound),
          orbsFound: g.orbsFound, orbs: g.orbs.map((o) => ({ id: o.id, x: o.x, y: o.y, r: o.r, collected: !!o.collected })),
          bots: g.bots.length, trenchBots: g.bots.filter((b) => b.zone === 'trench').length, food: g.food.length, foodStolen: g.foodStolen,
          oxygen: g.player.oxygen, maxOxygen: st.breathes ? st.oxygen : 0, breathes: !!st.breathes, canFly: !!st.canFly,
          hidden: !!g.player.hidden, hideSpotId: g.hideSpotId, insideHideId: g.insideHideId, hideSuppressed: g.hideSuppressed,
          airborne: !!g.player.airborne, atSurface: !!g.player.atSurface, drowning: !!g.drowning,
          boostCd: g.player.boostCd, boostT: g.player.boostT,
          boostCharges: g.player.boostCharges, maxBoostCharges: R.BOOST.maxCharges,
          player: { x: g.player.x, y: g.player.y, px: g.player.px, py: g.player.py, vx: g.player.vx, vy: g.player.vy, facing: g.player.facing, r: g.player.r },
          onLand: !!p.onLand, fruitEaten: g.fruitEaten, fruits: g.fruits.length,
          hides: g.hides.map((h) => ({ id: h.id, kind: h.kind, x: Math.round(h.x), y: Math.round(h.y), r: h.r, maxR: h.maxR, limited: !!h.limited, energy: h.energy, retractT: h.retractT, maxStay: h.maxStay })),
          islands: g.islands.map((i) => ({ id: i.id, x: Math.round(i.x), y: Math.round(i.y), r: i.r })),
          plants: g.plants.map((pl) => ({ id: pl.id, islandId: pl.islandId, kind: pl.kind, x: Math.round(pl.x), y: Math.round(pl.y) })),
          fruitsDetail: g.fruits.map((f) => ({ id: f.id, plantId: f.plantId, islandId: f.islandId, state: f.state, x: Math.round(f.x), y: Math.round(f.y), t: f.t })),
          botsDetail: g.bots.map((b) => ({ id: b.id, species: b.species, name: R.hostileByKey(b.species).name, zone: b.zone, scale: b.scale, x: Math.round(b.x), y: Math.round(b.y), state: b.state, hp: b.hp, maxHp: b.maxHp, r: b.r, targetId: b.targetId, alertT: b.alertT })),
          alliesDetail: g.allies.map((a) => ({ id: a.id, x: Math.round(a.x), y: Math.round(a.y), hp: a.hp, maxHp: a.maxHp, stage: a.stage })),
          best: app.best, muted: audio.isMuted(), accumulator: app.accumulator,
          foodEaten: g.foodEaten, botKills: g.botKills, clonesMade: g.clonesMade, evolves: g.evolves, alliesLost: g.alliesLost, totalXp: g.totalXp,
          boosts: g.boosts, ambushes: g.ambushes,
          bloodMoon: g.bloodMoon, moonLeft: g.moonLeft, moonNext: g.moonNext, moonCount: g.moonCount,
        };
      },
      addXp(n) { Engine.addXp(app.game, n); drainEvents(); if (app.game.won && !app.victoryShown && app.screen === 'playing') onVictory(); updateHud(true); return app.game.sparks; },
      addSpark(n) { app.game.sparks += (n === undefined ? 1 : n); updateHud(true); return app.game.sparks; },
      evolve() { return doEvolve() ? app.game.stage : -1; },
      multiply() { return doMultiply() ? app.game.allies.length : -1; },
      boost() { return doBoost(); },
      hurt(n) { Engine.debug.hurtPlayer(app.game, n); drainEvents(); if (app.game.status === 'over' && app.screen === 'playing') onGameOver(); updateHud(true); return app.game.player.hp; },
      spawnBot(dx, dy, species) { return Engine.debug.spawnBotNearPlayer(app.game, dx === undefined ? 220 : dx, dy === undefined ? 0 : dy, species); },
      spawnBotAt(x, y, wanderAngle, species) { return Engine.debug.spawnBot(app.game, x, y, wanderAngle, species); },
      spawnHostile(species, dx, dy) { return Engine.debug.spawnBotNearPlayer(app.game, dx === undefined ? 220 : dx, dy === undefined ? 0 : dy, species); },
      growFruit(plantIndex) { const id = Engine.debug.growFruit(app.game, plantIndex === undefined ? 0 : plantIndex); drainEvents(); return id; },
      collectOrb(index) { const n = Engine.debug.collectOrb(app.game, index === undefined ? 0 : index); drainEvents(); updateHud(true); return n; },
      startMoon() {
        const g = app.game;
        if (!g.bloodMoon) {
          g.bloodMoon = true; g.moonLeft = R.MOON.duration; g.moonCount++;
          g.events.push({ type: 'moonStart', duration: R.MOON.duration, meatXpMul: R.MOON.meatXpMul, speedMul: R.MOON.speedMul });
          drainEvents(); updateHud(true);
        }
        return g.moonLeft;
      },
      endMoon() { if (app.game.bloodMoon) app.game.moonLeft = 0.001; return true; },
      teleport(x, y) { Engine.debug.teleport(app.game, x, y); return { x: app.game.player.x, y: app.game.player.y }; },
      clearBots() { Engine.debug.clearBots(app.game); return true; },
      setInvincible(on) { app.game.player.invincible = !!on; return app.game.player.invincible; },
      spawnFoodAt(key, dx, dy) { return Engine.debug.spawnFoodAt(app.game, key, app.game.player.x + dx, app.game.player.y + dy); },
      dropMeat(dx, dy) {
        const g = app.game;
        const id = Engine.debug.dropMeat(g, g.player.x + (dx === undefined ? 40 : dx), g.player.y + (dy === undefined ? 0 : dy));
        drainEvents();
        return id;
      },
      pause, resume,
      audio, renderer, params: Object.fromEntries(params.entries()),
    };
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  function boot() {
    renderer.resize();
    if (typeof ResizeObserver !== 'undefined') {
      try { new ResizeObserver(() => renderer.resize()).observe($('app')); } catch (e) { /* ignore */ }
    }
    window.addEventListener('resize', () => { renderer.resize(); hudCache = {}; });
    window.addEventListener('orientationchange', () => setTimeout(() => { renderer.resize(); hudCache = {}; }, 120));

    const reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    if (reduce) {
      renderer.setReducedMotion(reduce.matches);
      const onChange = (ev) => renderer.setReducedMotion(ev.matches);
      if (reduce.addEventListener) reduce.addEventListener('change', onChange);
      else if (reduce.addListener) reduce.addListener(onChange);
    }

    updateMuteUi();
    app.game = Engine.createGame({ seed: nextSeed() });
    renderer.reset(app.game);
    updateHud(true);
    els.hud.classList.add('is-hidden');
    showOverlay(startOverlayHtml(), () => startRun(false), true);
    if (DEBUG) installDebug();

    app.lastTimestamp = performance.now();
    requestAnimationFrame((t) => { app.lastTimestamp = t; requestAnimationFrame(frame); });
  }

  boot();
})();
