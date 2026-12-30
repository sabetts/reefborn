/*
 * Reefborn — input: keyboard (WASD / arrow keys) and a floating touch joystick
 * that starts wherever a finger (or mouse) presses on the ocean canvas.
 * Works with multi-touch because the joystick tracks a single pointer id, while
 * the action buttons are separate DOM elements handled by main.js.
 */
(function () {
  const R = (globalThis.Reefborn = globalThis.Reefborn || {});

  const KEYMAP = {
    KeyW: [0, -1], ArrowUp: [0, -1],
    KeyS: [0, 1], ArrowDown: [0, 1],
    KeyA: [-1, 0], ArrowLeft: [-1, 0],
    KeyD: [1, 0], ArrowRight: [1, 0],
  };
  const JOY_RADIUS = 48;
  const JOY_DEAD = 0.12;

  function createInput(opts) {
    const canvas = opts.canvas;
    const joyEl = opts.joystick || null;
    const knobEl = opts.knob || null;
    const keys = new Set();
    const isActive = typeof opts.isActive === 'function' ? opts.isActive : () => true;
    let joy = null;
    let joyVec = { x: 0, y: 0 };
    let onFirstJoystick = opts.onFirstJoystick || null;

    function onKeyDown(e) {
      if (!KEYMAP[e.code]) return;
      // Only steer (and swallow arrow keys) while the game is actually being played;
      // on overlays the arrow keys stay free to scroll the panel.
      if (!isActive()) return;
      keys.add(e.code);
      if (!e.ctrlKey && !e.metaKey && !e.altKey) e.preventDefault();
    }
    function onKeyUp(e) {
      keys.delete(e.code);
    }
    function clearKeys() { keys.clear(); }

    function reset() {
      clearKeys();
      endJoy();
    }

    function endJoy() {
      if (!joy) return;
      try { if (canvas.hasPointerCapture && canvas.hasPointerCapture(joy.id)) canvas.releasePointerCapture(joy.id); } catch (e) { /* ignore */ }
      joy = null;
      joyVec.x = 0; joyVec.y = 0;
      if (joyEl) joyEl.classList.remove('active');
    }

    function updateJoyVisual(dx, dy) {
      if (joyEl) {
        joyEl.classList.add('active');
        joyEl.style.left = (joy.ox - 0) + 'px';
        joyEl.style.top = (joy.oy - 0) + 'px';
      }
      if (knobEl) knobEl.style.transform = `translate(${dx * JOY_RADIUS}px, ${dy * JOY_RADIUS}px)`;
      // keep the origin inside the viewport so the base is always fully visible
    }

    function onPointerDown(e) {
      if (joy) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      joy = { id: e.pointerId, ox: e.clientX, oy: e.clientY };
      try {
        if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
      } catch (err) { /* ignore */ }
      joyVec.x = 0; joyVec.y = 0;
      updateJoyVisual(0, 0);
      if (onFirstJoystick) { const cb = onFirstJoystick; onFirstJoystick = null; cb(); }
    }

    function onPointerMove(e) {
      if (!joy || e.pointerId !== joy.id) return;
      e.preventDefault();
      let dx = e.clientX - joy.ox, dy = e.clientY - joy.oy;
      const d = Math.hypot(dx, dy);
      if (d > 0.001) {
        const delta = d - JOY_RADIUS;
        if (delta > 0) {
          // Slide the base toward the finger once past the rim, so long drags stay comfortable.
          const k = Math.min(1, (delta / d) * Math.min(1, d / (JOY_RADIUS * 2.2)));
          joy.ox += dx * k;
          joy.oy += dy * k;
          dx = e.clientX - joy.ox;
          dy = e.clientY - joy.oy;
        }
      }
      const dl = Math.hypot(dx, dy);
      const cl = Math.min(1, dl / JOY_RADIUS);
      let vx = dl > 0.001 ? (dx / dl) * cl : 0;
      let vy = dl > 0.001 ? (dy / dl) * cl : 0;
      if (Math.hypot(vx, vy) < JOY_DEAD) { vx = 0; vy = 0; }
      joyVec.x = vx; joyVec.y = vy;
      // knob position is relative to the (possibly slid) base
      updateJoyVisual(Math.max(-1, Math.min(1, dx / JOY_RADIUS)), Math.max(-1, Math.min(1, dy / JOY_RADIUS)));
    }

    function onPointerUp(e) {
      if (!joy || e.pointerId !== joy.id) return;
      endJoy();
    }

    canvas.addEventListener('pointerdown', onPointerDown, { passive: false });
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearKeys);
    document.addEventListener('visibilitychange', () => { if (document.hidden) { clearKeys(); endJoy(); } });

    function getMove() {
      if (joy) {
        const m = Math.hypot(joyVec.x, joyVec.y);
        if (m > 0.01) return { moveX: joyVec.x, moveY: joyVec.y };
      }
      let x = 0, y = 0;
      for (const code of keys) {
        const v = KEYMAP[code];
        if (v) { x += v[0]; y += v[1]; }
      }
      const l = Math.hypot(x, y);
      if (l > 1) { x /= l; y /= l; }
      return { moveX: x, moveY: y };
    }

    return {
      getMove,
      reset,
      isJoystickActive() { return !!joy; },
    };
  }

  R.Input = { create: createInput };
})();
