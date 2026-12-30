/*
 * Reefborn — tiny WebAudio synthesizer. No audio files: every sound is built from
 * oscillators and filtered noise, created lazily after the first user gesture.
 * All calls are safe no-ops when WebAudio is unavailable or sound is muted.
 */
(function () {
  const R = (globalThis.Reefborn = globalThis.Reefborn || {});

  const MIN_GAP = {
    eat: 0.045, spark: 0.05, evolve: 0.1, clone: 0.03, bite: 0.05, kill: 0.05,
    hurt: 0.07, thorns: 0.05, echo: 0.16, gale: 0.16, alert: 0.25, allyDown: 0.06,
    hide: 0.12, boost: 0.06, ambush: 0.06, breath: 0.18, breathLow: 0.6, drowning: 0.5, drown: 0.14,
    meatDrop: 0.07, moonStart: 0.5, moonEnd: 0.5, poison: 0.14, zap: 0.07, splash: 0.12, deny: 0.25, ui: 0.03, victory: 0, gameover: 0,
  };

  function createAudio() {
    let actx = null;
    let master = null;
    let noiseBuf = null;
    let muted = false;
    let eatCombo = 0;
    let lastEat = -9;
    const lastPlayed = {};

    try { muted = localStorage.getItem('reefborn.muted') === '1'; } catch (e) { /* storage unavailable */ }

    function ensure() {
      if (actx) return actx;
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      try {
        actx = new Ctor();
        master = actx.createGain();
        master.gain.value = muted ? 0 : 0.5;
        master.connect(actx.destination);
        const len = Math.floor(actx.sampleRate * 0.5);
        noiseBuf = actx.createBuffer(1, len, actx.sampleRate);
        const data = noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      } catch (e) {
        actx = null;
      }
      return actx;
    }

    function unlock() {
      ensure();
      if (actx && actx.state === 'suspended') {
        try { actx.resume(); } catch (e) { /* ignore */ }
      }
    }

    function setMuted(v) {
      muted = !!v;
      if (master && actx) {
        try { master.gain.setTargetAtTime(muted ? 0 : 0.5, actx.currentTime, 0.015); } catch (e) { master.gain.value = muted ? 0 : 0.5; }
      }
      try { localStorage.setItem('reefborn.muted', muted ? '1' : '0'); } catch (e) { /* ignore */ }
    }

    // --- primitives ---------------------------------------------------------

    function tone(type, f0, f1, when, dur, gain, dest) {
      const t0 = actx.currentTime + when;
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(Math.max(20, f0), t0);
      if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + Math.min(0.018, dur * 0.3));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(dest || master);
      o.start(t0); o.stop(t0 + dur + 0.03);
    }

    function noise(when, dur, gain, f0, f1, q) {
      const t0 = actx.currentTime + when;
      const src = actx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;
      const filt = actx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.Q.value = q || 1;
      filt.frequency.setValueAtTime(Math.max(30, f0), t0);
      if (f1 && f1 !== f0) filt.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t0 + dur);
      const g = actx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + Math.min(0.015, dur * 0.3));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(filt); filt.connect(g); g.connect(master);
      src.start(t0); src.stop(t0 + dur + 0.03);
    }

    // --- sound definitions --------------------------------------------------

    const sounds = {
      eat(ev) {
        const now = actx.currentTime;
        eatCombo = now - lastEat < 0.38 ? Math.min(7, eatCombo + 1) : 0;
        lastEat = now;
        const base = ev.key === 'golden' ? 760 : ev.key === 'roe' ? 630 : ev.key === 'meat' ? 690 : ev.key === 'fruit' ? 720 : ev.key === 'mote' ? 820 : 540;
        const f = base * Math.pow(1.0595, eatCombo);
        tone('triangle', f, f * 1.42, 0, 0.085, 0.11);
        if (ev.key === 'golden' || ev.key === 'meat') tone('sine', f * 2, f * 2.6, 0.04, 0.16, 0.07);
        if (ev.key === 'mote') tone('sine', f * 1.5, f * 2.2, 0.03, 0.18, 0.05);
        if (ev.key === 'fruit') tone('triangle', f * 1.5, f * 1.8, 0.05, 0.12, 0.06);
      },
      spark() {
        tone('triangle', 784, 784, 0, 0.14, 0.13);
        tone('triangle', 1046, 1046, 0.07, 0.16, 0.12);
        tone('sine', 1568, 1568, 0.14, 0.3, 0.1);
      },
      evolve() {
        tone('sawtooth', 160, 720, 0, 0.55, 0.055);
        noise(0, 0.5, 0.07, 500, 3600, 1.2);
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((f, i) => {
          tone('triangle', f, f, 0.06 + i * 0.075, 0.5, 0.11);
          tone('sine', f * 2, f * 2, 0.06 + i * 0.075, 0.32, 0.035);
        });
      },
      clone() {
        tone('sine', 260, 540, 0, 0.11, 0.17);
        tone('sine', 420, 840, 0.085, 0.14, 0.13);
        tone('triangle', 1040, 1200, 0.12, 0.08, 0.055);
      },
      bite() {
        noise(0, 0.055, 0.13, 1100, 320, 1.1);
        tone('square', 150, 78, 0, 0.07, 0.06);
      },
      kill() {
        tone('sine', 340, 70, 0, 0.16, 0.2);
        noise(0, 0.12, 0.1, 800, 200, 0.9);
      },
      hurt() {
        tone('sawtooth', 200, 82, 0, 0.17, 0.12);
        noise(0, 0.1, 0.08, 320, 140, 1.0);
      },
      allyDown() {
        tone('sine', 360, 120, 0, 0.2, 0.12);
        tone('triangle', 240, 90, 0.05, 0.2, 0.07);
      },
      thorns() {
        tone('square', 950, 480, 0, 0.055, 0.055);
      },
      echo() {
        tone('sine', 620, 1240, 0, 0.22, 0.1);
        tone('sine', 1240, 620, 0.09, 0.3, 0.07);
        noise(0, 0.3, 0.05, 500, 1600, 1.6);
      },
      gale() {
        noise(0, 0.4, 0.12, 320, 1700, 1.4);
        tone('triangle', 180, 90, 0, 0.32, 0.11);
      },
      hide() {
        tone('sine', 520, 260, 0, 0.16, 0.11);
        noise(0, 0.14, 0.035, 1400, 500, 1.2);
      },
      boost() {
        noise(0, 0.18, 0.13, 500, 2400, 1.3);
        tone('triangle', 240, 620, 0, 0.13, 0.1);
      },
      ambush() {
        noise(0, 0.2, 0.14, 500, 2600, 1.3);
        tone('triangle', 300, 900, 0, 0.14, 0.11);
        tone('sine', 1320, 1760, 0.05, 0.22, 0.09);
      },
      breath() {
        noise(0, 0.22, 0.05, 500, 1800, 1.4);
        tone('sine', 440, 880, 0, 0.16, 0.07);
      },
      breathLow() {
        tone('square', 660, 660, 0, 0.07, 0.05);
        tone('square', 520, 520, 0.11, 0.09, 0.05);
      },
      drowning() {
        tone('sawtooth', 300, 140, 0, 0.3, 0.09);
        tone('square', 280, 130, 0.28, 0.3, 0.07);
        noise(0, 0.5, 0.06, 300, 120, 1.0);
      },
      drown() {
        tone('sine', 240, 110, 0, 0.16, 0.11);
        noise(0, 0.1, 0.05, 420, 180, 1.0);
      },
      meatDrop() {
        tone('sine', 300, 470, 0, 0.09, 0.12);
        tone('sine', 470, 360, 0.07, 0.09, 0.08);
      },
      moonStart() {
        tone('sawtooth', 98, 196, 0, 0.9, 0.06);
        tone('triangle', 196, 294, 0.15, 0.8, 0.07);
        noise(0, 1.0, 0.05, 380, 1300, 1.2);
        tone('sine', 587, 587, 0.5, 0.5, 0.08);
        tone('sine', 880, 880, 0.62, 0.6, 0.07);
      },
      moonEnd() {
        tone('sine', 660, 440, 0, 0.35, 0.08);
        tone('sine', 440, 330, 0.2, 0.5, 0.06);
      },
      poison() {
        // queasy bubbling hiss
        noise(0, 0.22, 0.05, 900, 380, 2.2);
        tone('sine', 240, 170, 0, 0.12, 0.07);
        tone('sine', 300, 210, 0.1, 0.14, 0.06);
      },
      zap() {
        // quick cartoon electric crackle
        for (let i = 0; i < 4; i++) tone('square', 1800 - i * 260, 900 - i * 120, i * 0.035, 0.045, 0.045);
        noise(0, 0.12, 0.08, 2600, 900, 1.8);
        tone('sawtooth', 140, 90, 0, 0.14, 0.09);
      },
      splash() {
        noise(0, 0.26, 0.09, 400, 1500, 1.1);
        tone('sine', 280, 150, 0.02, 0.16, 0.07);
      },
      alert() {
        tone('square', 880, 880, 0, 0.045, 0.038);
        tone('square', 1100, 1100, 0.06, 0.05, 0.038);
      },
      deny() {
        tone('triangle', 230, 180, 0, 0.11, 0.08);
      },
      ui() {
        tone('sine', 600, 760, 0, 0.06, 0.08);
      },
      victory() {
        const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568];
        notes.forEach((f, i) => {
          tone('triangle', f, f, i * 0.095, 0.55, 0.12);
          tone('sine', f * 2, f * 2, i * 0.095 + 0.01, 0.3, 0.035);
        });
        tone('sawtooth', 130.8, 130.8, 0, 1.2, 0.04);
        noise(0.5, 1.0, 0.05, 4000, 7000, 0.8);
      },
      gameover() {
        const notes = [392, 329.6, 261.6, 196, 146.8];
        notes.forEach((f, i) => {
          tone('triangle', f, f * 0.97, i * 0.17, 0.5, 0.13);
          tone('sine', f / 2, f / 2, i * 0.17, 0.55, 0.07);
        });
        noise(0, 0.8, 0.05, 220, 80, 0.8);
      },
    };

    function play(name, ev) {
      if (muted) return;
      const fn = sounds[name];
      if (!fn) return;
      if (!ensure()) return;
      if (actx.state === 'suspended') return; // wait for the next user gesture
      const now = actx.currentTime;
      const gap = MIN_GAP[name] === undefined ? 0.05 : MIN_GAP[name];
      if (now - (lastPlayed[name] === undefined ? -9 : lastPlayed[name]) < gap) return;
      lastPlayed[name] = now;
      try { fn(ev || {}); } catch (e) { /* never let audio break the game */ }
    }

    return {
      unlock, play, setMuted,
      isMuted() { return muted; },
      toggleMuted() { setMuted(!muted); return muted; },
    };
  }

  R.Audio = { create: createAudio };
})();
