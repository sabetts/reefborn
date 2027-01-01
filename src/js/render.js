/*
 * Reefborn — canvas 2D renderer.
 *
 * Everything is drawn procedurally: no images, spritesheets or fonts are loaded.
 * Food sprites are pre-rendered once into small offscreen canvases; fish, coral,
 * kelp, particles and overlays are vector paths. The renderer owns purely visual
 * state (camera, particles, floating text, decor) and never mutates the engine game.
 */
(function () {
  const R = globalThis.Reefborn;
  const TAU = Math.PI * 2;
  const clamp = R.clamp;
  const lerp = (a, b, t) => a + (b - a) * t;

  const STAGE_ZOOM = [1, 0.965, 0.93, 0.9, 0.875, 0.85, 0.825, 0.8, 0.78, 0.76, 0.74, 0.72, 0.7];
  const STAGE_COLORS = ['#ffb347', '#ffd76a', '#6fe0a8', '#ff9ad5', '#8fd8ff', '#e0b87a', '#c3d8ef', '#ffe66d', '#f4f8ff', '#9fd8ff', '#e3f4ff', '#6fc4ff', '#ffd27a'];
  const FOOD_COLORS = { plankton: '#7ef7c8', roe: '#ffb454', golden: '#ffe36e', mote: '#bfe9ff', meat: '#ff9a86', fruit: '#ff9a8a' };
  const HOSTILE_COLORS = {
    clownfish: '#ff9a4d', pufferfish: '#ffd84d', jellyfish: '#ff9ad5', barracuda: '#82d0f5', stonefish: '#c9985b', shark: '#82b6e6',
    viperfish: '#73e3d0', anglerfish: '#c58cff', gulper: '#ff8f9e', goblinshark: '#ff9dbd',
  };
  const CORAL_COLORS = ['#ff6f9c', '#ff9a3d', '#b07cff', '#ffd23f', '#2fe0c0'];
  const STAR_COLORS = ['#ff7b7b', '#ffb02e', '#c07cff'];
  const SHELL_COLORS = ['#ffe9d6', '#ffd0e0', '#cfe9ff'];
  const ROCK_TONES = ['#2a7296', '#236588', '#327ea4'];
  const KELP_COLORS = ['#17b58a', '#12a69c'];
  const GRASS_COLORS = ['#3fd69b', '#2fc7b4', '#63e07a'];
  // [width, height] divisors for fitting each species into a portrait canvas.
  const PORTRAIT_FIT = {
    clownfish: [3.9, 2.4], pufferfish: [3.2, 2.9], turtle: [3.7, 2.6], jellyfish: [4.3, 3.1], barracuda: [4.5, 2.1],
    stonefish: [3.5, 2.9], shark: [4.2, 3.1], eel: [4.3, 2.8], orca: [3.9, 3.2], narwhal: [5.0, 2.9],
    beluga: [4.0, 2.9], flyingfish: [2.8, 4.9], seaeagle: [3.5, 4.8],
  };

  // ---------------------------------------------------------------------------
  // Tiny utilities
  // ---------------------------------------------------------------------------

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Deterministic hash for decor shapes (float seed -> 0..1). */
  function h01(n) {
    let t = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
    t ^= t >>> 13;
    t = Math.imul(t, 0xc2b2ae35);
    return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
  }

  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    const full = h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h;
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
  }
  function rgba(hex, a) {
    const c = hexToRgb(hex);
    return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  }

  function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  // ---------------------------------------------------------------------------
  // Fish art. All species are drawn in local space: +x is forward, unit = body radius u.
  // ---------------------------------------------------------------------------

  function drawEye(ctx, ex, ey, er, pr, dark, angry) {
    ctx.beginPath(); ctx.arc(ex, ey, er, 0, TAU); ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.strokeStyle = dark; ctx.lineWidth = Math.max(1, er * 0.22); ctx.stroke();
    ctx.beginPath(); ctx.arc(ex + er * 0.22, ey + er * 0.02, pr, 0, TAU); ctx.fillStyle = dark; ctx.fill();
    ctx.beginPath(); ctx.arc(ex + er * 0.34, ey - pr * 0.4, Math.max(0.7, pr * 0.4), 0, TAU); ctx.fillStyle = '#ffffff'; ctx.fill();
    if (angry) {
      ctx.strokeStyle = dark; ctx.lineWidth = Math.max(1.2, er * 0.3); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(ex - er * 1.15, ey - er * 0.95); ctx.lineTo(ex + er * 0.95, ey - er * 0.35); ctx.stroke();
    }
  }

  function drawClownfish(ctx, u, o) {
    const t = o.time;
    const wag = Math.sin(t * (7 + o.speed * 0.018) + o.phase) * 0.34;
    const bodyCol = o.bot ? '#ff7040' : '#ff9a2e';
    const bodyCol2 = o.bot ? '#ff5628' : '#ff7d1a';
    const line = o.bot ? '#3a1206' : '#2e1508';
    const lw = Math.max(1.6, u * 0.14);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    // tail
    ctx.save(); ctx.translate(-u * 1.06, 0); ctx.rotate(wag);
    ctx.beginPath();
    ctx.moveTo(u * 0.06, 0);
    ctx.quadraticCurveTo(-u * 0.42, -u * 0.28, -u * 0.86, -u * 0.56);
    ctx.quadraticCurveTo(-u * 0.62, 0, -u * 0.86, u * 0.56);
    ctx.quadraticCurveTo(-u * 0.42, u * 0.28, u * 0.06, 0);
    ctx.closePath();
    ctx.fillStyle = bodyCol2; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();

    // dorsal fin
    ctx.beginPath();
    ctx.moveTo(-u * 0.5, -u * 0.58);
    ctx.quadraticCurveTo(-u * 0.32, -u * 1.14, u * 0.22, -u * 0.62);
    ctx.closePath();
    ctx.fillStyle = bodyCol2; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();

    // pectoral fin
    ctx.save(); ctx.translate(u * 0.16, u * 0.3); ctx.rotate(0.55 + Math.sin(t * 9 + o.phase) * 0.3);
    ctx.beginPath(); ctx.ellipse(0, u * 0.3, u * 0.17, u * 0.38, 0, 0, TAU);
    ctx.fillStyle = '#ffe08a'; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw * 0.8; ctx.stroke();
    ctx.restore();

    // body
    ctx.beginPath(); ctx.ellipse(0, 0, u * 1.16, u * 0.72, 0, 0, TAU); ctx.fillStyle = bodyCol; ctx.fill();

    // white bands clipped to body
    ctx.save();
    ctx.beginPath(); ctx.ellipse(0, 0, u * 1.16, u * 0.72, 0, 0, TAU); ctx.clip();
    for (const b of [[-0.62, 0.23, -0.14], [-0.02, 0.27, -0.05], [0.57, 0.21, 0.09]]) {
      ctx.save(); ctx.translate(u * b[0], 0); ctx.rotate(b[2]);
      ctx.fillStyle = '#fff7ea'; ctx.fillRect(-u * b[1] / 2, -u * 1.1, u * b[1], u * 2.2);
      ctx.strokeStyle = line; ctx.lineWidth = lw * 0.55;
      ctx.beginPath();
      ctx.moveTo(-u * b[1] / 2, -u * 1.1); ctx.lineTo(-u * b[1] / 2, u * 1.1);
      ctx.moveTo(u * b[1] / 2, -u * 1.1); ctx.lineTo(u * b[1] / 2, u * 1.1);
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    ctx.beginPath(); ctx.ellipse(-u * 0.05, -u * 0.4, u * 0.95, u * 0.24, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(50,10,0,0.16)';
    ctx.beginPath(); ctx.ellipse(-u * 0.05, u * 0.46, u * 0.95, u * 0.22, 0, 0, TAU); ctx.fill();
    ctx.restore();

    // outline
    ctx.beginPath(); ctx.ellipse(0, 0, u * 1.16, u * 0.72, 0, 0, TAU);
    ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();

    // rosy cheek, eye + mouth
    ctx.fillStyle = 'rgba(255,105,140,.42)';
    ctx.beginPath(); ctx.ellipse(u * 0.42, u * 0.3, u * 0.17, u * 0.1, 0, 0, TAU); ctx.fill();
    drawEye(ctx, u * 0.72, -u * 0.17, u * 0.21, u * 0.1, line, !!o.bot);
    ctx.strokeStyle = line; ctx.lineWidth = lw * 0.7;
    ctx.beginPath(); ctx.moveTo(u * 1.08, u * 0.1); ctx.quadraticCurveTo(u * 1.0, u * 0.24, u * 0.88, u * 0.2); ctx.stroke();
  }

  function drawPufferfish(ctx, u, o) {
    const t = o.time;
    const wag = Math.sin(t * (6 + o.speed * 0.014) + o.phase) * 0.28;
    const line = '#3d2404';
    const body = '#ffd84d';
    const fin = '#ffb02e';
    const spike = '#fff8d6';
    const lw = Math.max(1.6, u * 0.13);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    // tail
    ctx.save(); ctx.translate(-u * 0.9, 0); ctx.rotate(wag);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-u * 0.56, -u * 0.34);
    ctx.quadraticCurveTo(-u * 0.4, 0, -u * 0.56, u * 0.34); ctx.closePath();
    ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();

    // spikes around the body
    const n = 18;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + 0.15;
      const rx = u * 0.98, ry = u * 0.9;
      const bx = Math.cos(a) * rx, by = Math.sin(a) * ry;
      const tx = Math.cos(a) * (rx + u * 0.28), ty = Math.sin(a) * (ry + u * 0.28);
      const px = -Math.sin(a) * u * 0.14, py = Math.cos(a) * u * 0.14;
      ctx.beginPath(); ctx.moveTo(bx + px, by + py); ctx.lineTo(tx, ty); ctx.lineTo(bx - px, by - py); ctx.closePath();
      ctx.fillStyle = spike; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw * 0.75; ctx.stroke();
    }

    // body
    ctx.beginPath(); ctx.ellipse(0, 0, u * 1.02, u * 0.94, 0, 0, TAU); ctx.fillStyle = body; ctx.fill();
    ctx.save();
    ctx.beginPath(); ctx.ellipse(0, 0, u * 1.02, u * 0.94, 0, 0, TAU); ctx.clip();
    const g = ctx.createRadialGradient(-u * 0.2, -u * 0.3, u * 0.1, 0, 0, u * 1.1);
    g.addColorStop(0, 'rgba(255,247,205,.8)');
    g.addColorStop(0.6, 'rgba(255,220,120,.12)');
    g.addColorStop(1, 'rgba(150,90,10,.3)');
    ctx.fillStyle = g; ctx.fillRect(-u * 1.2, -u * 1.2, u * 2.4, u * 2.4);
    ctx.fillStyle = 'rgba(170,110,20,.36)';
    for (const s of [[-0.45, -0.35, 0.15], [-0.15, -0.55, 0.1], [-0.6, 0.15, 0.13], [-0.3, 0.45, 0.12], [0.05, 0.62, 0.1], [0.3, -0.62, 0.11]]) {
      ctx.beginPath(); ctx.arc(u * s[0], u * s[1], u * s[2], 0, TAU); ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = line; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.ellipse(0, 0, u * 1.02, u * 0.94, 0, 0, TAU); ctx.stroke();

    // pectoral fins
    for (const side of [-1, 1]) {
      ctx.save(); ctx.translate(u * 0.22, side * u * 0.55); ctx.rotate(side * (0.7 + Math.sin(t * 8 + o.phase) * 0.25));
      ctx.beginPath(); ctx.ellipse(0, side * u * 0.2, u * 0.13, u * 0.3, 0, 0, TAU);
      ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw * 0.8; ctx.stroke();
      ctx.restore();
    }

    // pouty lips
    ctx.beginPath(); ctx.ellipse(u * 0.99, -u * 0.08, u * 0.15, u * 0.1, 0.2, 0, TAU);
    ctx.fillStyle = '#ff9c7a'; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw * 0.7; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(u * 1.0, u * 0.1, u * 0.14, u * 0.09, -0.2, 0, TAU);
    ctx.fillStyle = '#ff8a6a'; ctx.fill(); ctx.stroke();

    // rosy cheek + eyes (top-down, both sides visible)
    ctx.fillStyle = 'rgba(255,110,140,.42)';
    ctx.beginPath(); ctx.ellipse(u * 0.36, u * 0.2, u * 0.17, u * 0.1, 0, 0, TAU); ctx.fill();
    drawEye(ctx, u * 0.56, -u * 0.34, u * 0.2, u * 0.095, line, false);
    drawEye(ctx, u * 0.58, u * 0.3, u * 0.15, u * 0.072, line, false);
  }

  function drawTurtle(ctx, u, o) {
    const t = o.time;
    const flap = Math.sin(t * (4.2 + o.speed * 0.008) + o.phase);
    const line = '#0b3828';
    const skin = '#86d96f';
    const skinDark = '#5fbd5e';
    const shell = '#33b083';
    const shellLight = '#86e3b8';
    const shellDark = '#1d7a5c';
    const lw = Math.max(1.6, u * 0.12);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    // rear flippers
    for (const side of [-1, 1]) {
      ctx.save(); ctx.translate(-u * 0.72, side * u * 0.56); ctx.rotate(side * (0.95 + flap * 0.14));
      ctx.beginPath(); ctx.ellipse(-u * 0.22, side * u * 0.12, u * 0.34, u * 0.17, 0, 0, TAU);
      ctx.fillStyle = skinDark; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
      ctx.restore();
    }
    // front flippers
    for (const side of [-1, 1]) {
      ctx.save(); ctx.translate(u * 0.42, side * u * 0.68); ctx.rotate(side * (0.38 + flap * 0.34));
      ctx.beginPath(); ctx.ellipse(u * 0.2, side * u * 0.38, u * 0.58, u * 0.21, 0, 0, TAU);
      ctx.fillStyle = skin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
      ctx.restore();
    }
    // head
    ctx.beginPath(); ctx.ellipse(u * 1.12, 0, u * 0.44, u * 0.34, 0, 0, TAU);
    ctx.fillStyle = skin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.fillStyle = '#08251c';
    ctx.beginPath(); ctx.arc(u * 1.3, -u * 0.18, u * 0.065, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(u * 1.3, u * 0.18, u * 0.065, 0, TAU); ctx.fill();

    // shell
    ctx.beginPath(); ctx.ellipse(0, 0, u * 1.06, u * 0.94, 0, 0, TAU); ctx.fillStyle = shell; ctx.fill();
    ctx.save();
    ctx.beginPath(); ctx.ellipse(0, 0, u * 1.06, u * 0.94, 0, 0, TAU); ctx.clip();
    ctx.strokeStyle = shellLight; ctx.lineWidth = u * 0.14;
    ctx.beginPath(); ctx.ellipse(0, 0, u * 0.99, u * 0.87, 0, 0, TAU); ctx.stroke();
    ctx.strokeStyle = shellDark; ctx.lineWidth = lw * 1.15;
    ctx.beginPath(); ctx.ellipse(0, 0, u * 0.36, u * 0.3, 0, 0, TAU); ctx.stroke();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + Math.PI / 6;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * u * 0.36, Math.sin(a) * u * 0.3);
      ctx.lineTo(Math.cos(a) * u * 0.98, Math.sin(a) * u * 0.86);
      ctx.stroke();
    }
    const g = ctx.createRadialGradient(-u * 0.35, -u * 0.4, u * 0.05, -u * 0.1, -u * 0.1, u * 1.2);
    g.addColorStop(0, 'rgba(215,255,230,.42)');
    g.addColorStop(0.55, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(0,30,20,.3)');
    ctx.fillStyle = g; ctx.fillRect(-u * 1.2, -u * 1.2, u * 2.4, u * 2.4);
    ctx.restore();
    ctx.strokeStyle = line; ctx.lineWidth = lw * 1.2;
    ctx.beginPath(); ctx.ellipse(0, 0, u * 1.06, u * 0.94, 0, 0, TAU); ctx.stroke();
  }

  function drawBarracuda(ctx, u, o) {
    const t = o.time;
    const wag = Math.sin(t * (9 + o.speed * 0.02) + o.phase) * 0.3;
    const line = '#082a45';
    const body = '#82d0f5';
    const back = '#3390dc';
    const belly = '#f0fbff';
    const fin = '#3f9fe0';
    const lw = Math.max(1.5, u * 0.115);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const bodyPath = () => {
      ctx.beginPath();
      ctx.moveTo(u * 1.62, 0);
      ctx.quadraticCurveTo(u * 1.0, -u * 0.56, -u * 0.2, -u * 0.46);
      ctx.quadraticCurveTo(-u * 0.95, -u * 0.38, -u * 1.26, -u * 0.16);
      ctx.lineTo(-u * 1.26, u * 0.16);
      ctx.quadraticCurveTo(-u * 0.95, u * 0.38, -u * 0.2, u * 0.46);
      ctx.quadraticCurveTo(u * 1.0, u * 0.56, u * 1.62, 0);
      ctx.closePath();
    };

    // forked tail
    ctx.save(); ctx.translate(-u * 1.2, 0); ctx.rotate(wag);
    ctx.beginPath();
    ctx.moveTo(u * 0.08, 0); ctx.lineTo(-u * 0.72, -u * 0.62);
    ctx.quadraticCurveTo(-u * 0.44, -u * 0.1, -u * 0.2, 0);
    ctx.quadraticCurveTo(-u * 0.44, u * 0.1, -u * 0.72, u * 0.62);
    ctx.closePath();
    ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();

    // fins
    ctx.beginPath(); ctx.moveTo(-u * 0.35, -u * 0.4); ctx.quadraticCurveTo(-u * 0.1, -u * 0.86, u * 0.25, -u * 0.4); ctx.closePath();
    ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-u * 0.55, u * 0.36); ctx.quadraticCurveTo(-u * 0.58, u * 0.72, -u * 0.2, u * 0.4); ctx.closePath();
    ctx.fillStyle = fin; ctx.fill(); ctx.stroke();

    // body
    bodyPath(); ctx.fillStyle = body; ctx.fill();
    ctx.save(); ctx.clip();
    const g = ctx.createLinearGradient(0, -u * 0.55, 0, u * 0.55);
    g.addColorStop(0, back);
    g.addColorStop(0.42, 'rgba(120,180,210,0)');
    g.addColorStop(0.62, belly);
    g.addColorStop(1, 'rgba(255,255,255,.8)');
    ctx.fillStyle = g; ctx.fillRect(-u * 1.4, -u * 0.7, u * 3.2, u * 1.4);
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = u * 0.06;
    ctx.beginPath(); ctx.moveTo(-u * 1.0, -u * 0.08); ctx.quadraticCurveTo(0, -u * 0.22, u * 1.3, -u * 0.04); ctx.stroke();
    ctx.strokeStyle = 'rgba(25,63,92,.28)'; ctx.lineWidth = u * 0.07;
    for (const bx of [-0.55, -0.15, 0.3]) {
      ctx.beginPath(); ctx.moveTo(u * bx, -u * 0.5); ctx.lineTo(u * (bx - 0.12), -u * 0.08); ctx.stroke();
    }
    ctx.restore();
    bodyPath(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();

    // jaw + teeth
    ctx.strokeStyle = line; ctx.lineWidth = lw * 0.75;
    ctx.beginPath(); ctx.moveTo(u * 1.58, u * 0.04); ctx.quadraticCurveTo(u * 1.2, u * 0.18, u * 0.9, u * 0.12); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 4; i++) {
      const tx = u * (1.42 - i * 0.13);
      ctx.beginPath(); ctx.moveTo(tx, -u * 0.02); ctx.lineTo(tx - u * 0.05, u * 0.1); ctx.lineTo(tx + u * 0.05, u * 0.08); ctx.closePath(); ctx.fill();
    }

    // pectoral fin
    ctx.save(); ctx.translate(u * 0.35, u * 0.26); ctx.rotate(0.6 + Math.sin(t * 9 + o.phase) * 0.25);
    ctx.beginPath(); ctx.ellipse(-u * 0.05, u * 0.2, u * 0.12, u * 0.32, 0, 0, TAU);
    ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw * 0.8; ctx.stroke();
    ctx.restore();

    // rosy cheek, eye stripe + eye
    ctx.fillStyle = 'rgba(255,105,150,.42)';
    ctx.beginPath(); ctx.ellipse(u * 0.58, u * 0.24, u * 0.16, u * 0.09, 0, 0, TAU); ctx.fill();
    ctx.save(); ctx.translate(u * 1.0, -u * 0.13); ctx.rotate(-0.2);
    ctx.fillStyle = 'rgba(18,50,75,.55)'; ctx.fillRect(-u * 0.24, -u * 0.06, u * 0.48, u * 0.12);
    ctx.restore();
    drawEye(ctx, u * 1.02, -u * 0.17, u * 0.19, u * 0.09, line, false);
  }

  function drawShark(ctx, u, o, pal) {
    const t = o.time;
    const wag = Math.sin(t * (7 + o.speed * 0.016) + o.phase) * 0.26;
    const p = pal || {};
    const line = p.line || '#08243c';
    const body = p.body || '#82b6e6';
    const dark = p.dark || '#4a86c2';
    const belly = p.belly || '#eaf5fc';
    const fin = p.fin || '#5b9ad2';
    const lw = Math.max(1.5, u * 0.115);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const bodyPath = () => {
      ctx.beginPath();
      ctx.moveTo(u * 1.42, u * 0.02);
      ctx.quadraticCurveTo(u * 1.15, -u * 0.5, u * 0.35, -u * 0.64);
      ctx.quadraticCurveTo(-u * 0.5, -u * 0.68, -u * 1.16, -u * 0.2);
      ctx.lineTo(-u * 1.16, u * 0.2);
      ctx.quadraticCurveTo(-u * 0.5, u * 0.62, u * 0.25, u * 0.62);
      ctx.quadraticCurveTo(u * 1.05, u * 0.58, u * 1.42, u * 0.02);
      ctx.closePath();
    };

    // crescent tail
    ctx.save(); ctx.translate(-u * 1.16, 0); ctx.rotate(wag);
    ctx.beginPath();
    ctx.moveTo(0, -u * 0.12);
    ctx.quadraticCurveTo(-u * 0.35, -u * 0.5, -u * 0.84, -u * 0.98);
    ctx.quadraticCurveTo(-u * 0.55, -u * 0.32, -u * 0.4, 0);
    ctx.quadraticCurveTo(-u * 0.55, u * 0.32, -u * 0.72, u * 0.74);
    ctx.quadraticCurveTo(-u * 0.3, u * 0.42, 0, u * 0.12);
    ctx.closePath();
    ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();

    // dorsal fin
    ctx.beginPath();
    ctx.moveTo(-u * 0.2, -u * 0.56);
    ctx.quadraticCurveTo(u * 0.22, -u * 0.84, -u * 0.1, -u * 1.36);
    ctx.quadraticCurveTo(-u * 0.42, -u * 0.94, -u * 0.52, -u * 0.5);
    ctx.closePath();
    ctx.fillStyle = dark; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();

    // pectoral fins
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(u * 0.38, side * u * 0.42);
      ctx.quadraticCurveTo(u * 0.1, side * u * 1.0, -u * 0.4, side * u * 1.24);
      ctx.quadraticCurveTo(-u * 0.22, side * u * 0.72, -u * 0.08, side * u * 0.42);
      ctx.closePath();
      ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    }

    // body
    bodyPath(); ctx.fillStyle = body; ctx.fill();
    ctx.save(); ctx.clip();
    const g = ctx.createLinearGradient(0, -u * 0.7, 0, u * 0.68);
    g.addColorStop(0, dark);
    g.addColorStop(0.35, 'rgba(90,125,150,0)');
    g.addColorStop(0.62, 'rgba(220,235,242,.22)');
    g.addColorStop(1, belly);
    ctx.fillStyle = g; ctx.fillRect(-u * 1.4, -u * 0.8, u * 3, u * 1.6);
    ctx.strokeStyle = 'rgba(12,36,56,.55)'; ctx.lineWidth = lw * 0.8;
    for (const gx of [0.42, 0.56, 0.7]) {
      ctx.beginPath(); ctx.moveTo(u * gx, -u * 0.2); ctx.quadraticCurveTo(u * (gx - 0.08), 0, u * gx, u * 0.2); ctx.stroke();
    }
    ctx.restore();
    bodyPath(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();

    // mouth + teeth
    ctx.strokeStyle = line; ctx.lineWidth = lw * 0.8;
    ctx.beginPath(); ctx.moveTo(u * 1.36, u * 0.14); ctx.quadraticCurveTo(u * 1.05, u * 0.32, u * 0.8, u * 0.2); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 3; i++) {
      const tx = u * (1.22 - i * 0.11);
      ctx.beginPath(); ctx.moveTo(tx, u * 0.16); ctx.lineTo(tx - u * 0.045, u * 0.29 - i * 0.015); ctx.lineTo(tx + u * 0.04, u * 0.21); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,120,160,.4)';
    ctx.beginPath(); ctx.ellipse(u * 0.6, u * 0.32, u * 0.15, u * 0.085, 0, 0, TAU); ctx.fill();
    drawEye(ctx, u * 0.94, -u * 0.18, u * 0.16, u * 0.072, line, false);
  }

  function drawOrca(ctx, u, o) {
    const t = o.time;
    const wag = Math.sin(t * (6 + o.speed * 0.014) + o.phase) * 0.24;
    const line = '#04101c';
    const black = '#1e3049';
    const sheen = '#41628a';
    const white = '#ffffff';
    const lw = Math.max(1.5, u * 0.11);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const bodyPath = () => {
      ctx.beginPath();
      ctx.moveTo(u * 1.34, 0);
      ctx.quadraticCurveTo(u * 1.24, -u * 0.5, u * 0.5, -u * 0.68);
      ctx.quadraticCurveTo(-u * 0.35, -u * 0.76, -u * 1.12, -u * 0.22);
      ctx.lineTo(-u * 1.12, u * 0.22);
      ctx.quadraticCurveTo(-u * 0.35, u * 0.74, u * 0.5, u * 0.68);
      ctx.quadraticCurveTo(u * 1.24, u * 0.5, u * 1.34, 0);
      ctx.closePath();
    };

    // tail flukes
    ctx.save(); ctx.translate(-u * 1.1, 0); ctx.rotate(wag);
    ctx.beginPath();
    ctx.moveTo(0, -u * 0.16);
    ctx.quadraticCurveTo(-u * 0.3, -u * 0.45, -u * 0.74, -u * 0.88);
    ctx.quadraticCurveTo(-u * 0.46, -u * 0.35, -u * 0.34, 0);
    ctx.quadraticCurveTo(-u * 0.46, u * 0.35, -u * 0.74, u * 0.88);
    ctx.quadraticCurveTo(-u * 0.3, u * 0.45, 0, u * 0.16);
    ctx.closePath();
    ctx.fillStyle = black; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();

    // pectoral paddles
    for (const side of [-1, 1]) {
      ctx.save(); ctx.translate(u * 0.42, side * u * 0.44); ctx.rotate(side * (0.5 + Math.sin(t * 7 + o.phase) * 0.12));
      ctx.beginPath(); ctx.ellipse(-u * 0.05, side * u * 0.42, u * 0.24, u * 0.46, 0, 0, TAU);
      ctx.fillStyle = black; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
      ctx.restore();
    }

    // dorsal fin
    ctx.beginPath();
    ctx.moveTo(-u * 0.08, -u * 0.56);
    ctx.quadraticCurveTo(u * 0.2, -u * 0.9, -u * 0.28, -u * 1.38);
    ctx.quadraticCurveTo(-u * 0.38, -u * 0.9, -u * 0.44, -u * 0.52);
    ctx.closePath();
    ctx.fillStyle = black; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();

    // body
    bodyPath(); ctx.fillStyle = black; ctx.fill();
    ctx.save(); ctx.clip();
    const g = ctx.createLinearGradient(0, -u * 0.7, 0, u * 0.7);
    g.addColorStop(0, sheen);
    g.addColorStop(0.34, 'rgba(30,48,66,0)');
    ctx.fillStyle = g; ctx.fillRect(-u * 1.4, -u * 0.8, u * 2.8, u * 1.6);
    ctx.fillStyle = white;
    ctx.beginPath(); ctx.ellipse(-u * 0.12, u * 0.52, u * 0.52, u * 0.19, -0.12, 0, TAU); ctx.fill(); // flank patch
    ctx.beginPath(); ctx.ellipse(u * 0.72, -u * 0.34, u * 0.31, u * 0.155, -0.25, 0, TAU); ctx.fill(); // eye patch
    ctx.beginPath(); ctx.ellipse(u * 1.08, u * 0.24, u * 0.28, u * 0.2, 0.3, 0, TAU); ctx.fill(); // chin
    ctx.fillStyle = 'rgba(200,220,235,.5)';
    ctx.beginPath(); ctx.ellipse(-u * 0.62, -u * 0.42, u * 0.24, u * 0.11, 0.3, 0, TAU); ctx.fill(); // saddle
    ctx.restore();
    bodyPath(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();

    // eye
    ctx.fillStyle = '#04101c'; ctx.beginPath(); ctx.arc(u * 0.83, -u * 0.3, u * 0.075, 0, TAU); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(u * 0.81, -u * 0.32, u * 0.026, 0, TAU); ctx.fill();
    // mouth
    ctx.strokeStyle = 'rgba(240,250,255,.5)'; ctx.lineWidth = lw * 0.75;
    ctx.beginPath(); ctx.moveTo(u * 1.28, u * 0.1); ctx.quadraticCurveTo(u * 1.0, u * 0.24, u * 0.8, u * 0.16); ctx.stroke();
  }

  function drawBeluga(ctx, u, o) {
    const t = o.time;
    const wag = Math.sin(t * (4.8 + o.speed * 0.012) + o.phase) * 0.22;
    const line = '#0f3a58';
    const body = '#ffffff';
    const shade = '#bfe1f5';
    const fin = '#dceffb';
    const lw = Math.max(1.5, u * 0.11);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const bodyPath = () => {
      ctx.beginPath();
      ctx.moveTo(u * 1.16, 0);
      ctx.bezierCurveTo(u * 1.34, -u * 0.44, u * 0.88, -u * 0.8, u * 0.12, -u * 0.73);
      ctx.quadraticCurveTo(-u * 0.5, -u * 0.64, -u * 1.1, -u * 0.2);
      ctx.lineTo(-u * 1.1, u * 0.2);
      ctx.quadraticCurveTo(-u * 0.5, u * 0.62, u * 0.15, u * 0.7);
      ctx.bezierCurveTo(u * 0.9, u * 0.78, u * 1.32, u * 0.44, u * 1.16, 0);
      ctx.closePath();
    };

    // broad fluke
    ctx.save(); ctx.translate(-u * 1.06, 0); ctx.rotate(wag);
    ctx.beginPath();
    ctx.moveTo(0, -u * 0.16);
    ctx.quadraticCurveTo(-u * 0.28, -u * 0.5, -u * 0.8, -u * 0.94);
    ctx.quadraticCurveTo(-u * 0.54, -u * 0.36, -u * 0.4, 0);
    ctx.quadraticCurveTo(-u * 0.54, u * 0.36, -u * 0.8, u * 0.94);
    ctx.quadraticCurveTo(-u * 0.28, u * 0.5, 0, u * 0.16);
    ctx.closePath();
    ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();

    // short rounded flippers (belugas have no dorsal fin)
    for (const side of [-1, 1]) {
      ctx.save(); ctx.translate(u * 0.42, side * u * 0.46); ctx.rotate(side * (0.55 + Math.sin(t * 6 + o.phase) * 0.14));
      ctx.beginPath(); ctx.ellipse(-u * 0.02, side * u * 0.32, u * 0.24, u * 0.36, 0, 0, TAU);
      ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
      ctx.restore();
    }

    // body
    bodyPath(); ctx.fillStyle = body; ctx.fill();
    ctx.save(); ctx.clip();
    const g = ctx.createLinearGradient(0, -u * 0.8, 0, u * 0.8);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.34, 'rgba(230,246,255,0)');
    g.addColorStop(0.62, 'rgba(170,212,235,.35)');
    g.addColorStop(1, shade);
    ctx.fillStyle = g; ctx.fillRect(-u * 1.4, -u * 0.9, u * 3, u * 1.8);
    // rounded melon highlight
    const rg = ctx.createRadialGradient(u * 0.72, -u * 0.12, u * 0.05, u * 0.7, 0, u * 0.62);
    rg.addColorStop(0, 'rgba(255,255,255,.9)');
    rg.addColorStop(0.7, 'rgba(255,255,255,0)');
    ctx.fillStyle = rg; ctx.fillRect(-u * 0.2, -u * 0.9, u * 1.6, u * 1.8);
    ctx.fillStyle = 'rgba(150,195,225,.3)';
    for (const s of [[-0.5, -0.36, 0.08], [-0.1, -0.5, 0.06], [0.25, -0.44, 0.07], [-0.72, 0.02, 0.07]]) {
      ctx.beginPath(); ctx.arc(u * s[0], u * s[1], u * s[2], 0, TAU); ctx.fill();
    }
    ctx.restore();
    bodyPath(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();

    // smile, blush, eye, blowhole
    ctx.strokeStyle = line; ctx.lineWidth = lw * 0.9;
    ctx.beginPath(); ctx.moveTo(u * 1.24, u * 0.12); ctx.quadraticCurveTo(u * 0.95, u * 0.38, u * 0.66, u * 0.26); ctx.stroke();
    ctx.fillStyle = 'rgba(255,150,175,.3)';
    ctx.beginPath(); ctx.ellipse(u * 0.74, u * 0.06, u * 0.15, u * 0.09, 0, 0, TAU); ctx.fill();
    drawEye(ctx, u * 0.82, -u * 0.2, u * 0.13, u * 0.068, line, false);
    ctx.fillStyle = 'rgba(30,80,110,.5)';
    ctx.beginPath(); ctx.ellipse(u * 0.34, -u * 0.06, u * 0.07, u * 0.035, 0, 0, TAU); ctx.fill();
  }

  function drawFlyingFish(ctx, u, o) {
    const t = o.time;
    const flap = Math.sin(t * (o.flying ? 8.5 : 4.6) + o.phase);
    const wag = Math.sin(t * (8 + o.speed * 0.016) + o.phase) * 0.26;
    const line = '#08275a';
    const body = '#3f9bf0';
    const dark = '#1a6fe0';
    const silver = '#eefaff';
    const fin = '#2fd2ff';
    const finLight = '#b0f4ff';
    const lw = Math.max(1.5, u * 0.11);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const bodyPath = () => {
      ctx.beginPath();
      ctx.moveTo(u * 1.34, 0);
      ctx.quadraticCurveTo(u * 0.95, -u * 0.46, u * 0.1, -u * 0.42);
      ctx.quadraticCurveTo(-u * 0.6, -u * 0.34, -u * 1.16, -u * 0.14);
      ctx.lineTo(-u * 1.16, u * 0.14);
      ctx.quadraticCurveTo(-u * 0.6, u * 0.34, u * 0.1, u * 0.42);
      ctx.quadraticCurveTo(u * 0.95, u * 0.46, u * 1.34, 0);
      ctx.closePath();
    };

    // forked tail with a longer lower lobe, like a real flying fish
    ctx.save(); ctx.translate(-u * 1.1, 0); ctx.rotate(wag);
    ctx.beginPath();
    ctx.moveTo(u * 0.06, 0);
    ctx.lineTo(-u * 0.78, -u * 0.56);
    ctx.quadraticCurveTo(-u * 0.42, -u * 0.1, -u * 0.2, 0);
    ctx.quadraticCurveTo(-u * 0.48, u * 0.16, -u * 0.9, u * 0.72);
    ctx.closePath();
    ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();

    // big wing-like pectoral fins
    for (const side of [-1, 1]) {
      ctx.save(); ctx.translate(u * 0.34, side * u * 0.3); ctx.rotate(side * (0.28 + flap * 0.2));
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(u * 0.12, side * u * 1.05, -u * 0.35, side * u * 1.86);
      ctx.quadraticCurveTo(-u * 0.6, side * u * 1.1, -u * 0.52, side * u * 0.42);
      ctx.quadraticCurveTo(-u * 0.3, side * u * 0.2, 0, 0);
      ctx.closePath();
      const wg = ctx.createLinearGradient(u * 0.1, side * u * 0.2, -u * 0.4, side * u * 1.8);
      wg.addColorStop(0, fin);
      wg.addColorStop(0.6, '#78dcff');
      wg.addColorStop(1, 'rgba(195,246,255,.85)');
      ctx.fillStyle = wg; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
      ctx.strokeStyle = 'rgba(15,70,140,.35)'; ctx.lineWidth = lw * 0.6;
      for (const k of [0.28, 0.5, 0.72]) {
        ctx.beginPath();
        ctx.moveTo(-u * 0.04, side * u * 0.08);
        ctx.quadraticCurveTo(-u * 0.12, side * (u * 0.2 + u * 0.8 * k), -u * (0.08 + 0.34 * k), side * u * (0.4 + 1.4 * k));
        ctx.stroke();
      }
      ctx.restore();
    }

    // swept dorsal fin
    ctx.beginPath(); ctx.moveTo(-u * 0.3, -u * 0.36); ctx.quadraticCurveTo(-u * 0.05, -u * 0.76, u * 0.28, -u * 0.38); ctx.closePath();
    ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();

    // body
    bodyPath(); ctx.fillStyle = body; ctx.fill();
    ctx.save(); ctx.clip();
    const g = ctx.createLinearGradient(0, -u * 0.48, 0, u * 0.48);
    g.addColorStop(0, dark);
    g.addColorStop(0.36, 'rgba(60,130,220,0)');
    g.addColorStop(0.62, silver);
    g.addColorStop(1, '#ffffff');
    ctx.fillStyle = g; ctx.fillRect(-u * 1.3, -u * 0.6, u * 3, u * 1.2);
    ctx.strokeStyle = 'rgba(180,245,255,.6)'; ctx.lineWidth = u * 0.08;
    ctx.beginPath(); ctx.moveTo(-u * 0.9, -u * 0.08); ctx.quadraticCurveTo(0, -u * 0.2, u * 1.1, -u * 0.02); ctx.stroke();
    ctx.restore();
    bodyPath(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();

    // small pelvic fins
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(-u * 0.1, side * u * 0.34);
      ctx.quadraticCurveTo(-u * 0.35, side * u * 0.72, -u * 0.5, side * u * 0.5);
      ctx.quadraticCurveTo(-u * 0.38, side * u * 0.36, -u * 0.3, side * u * 0.26);
      ctx.closePath();
      ctx.fillStyle = finLight; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw * 0.8; ctx.stroke();
    }

    // rosy cheek, big eye + mouth
    ctx.fillStyle = 'rgba(255,105,150,.42)';
    ctx.beginPath(); ctx.ellipse(u * 0.6, u * 0.22, u * 0.16, u * 0.085, 0, 0, TAU); ctx.fill();
    drawEye(ctx, u * 0.88, -u * 0.14, u * 0.2, u * 0.095, line, false);
    ctx.strokeStyle = line; ctx.lineWidth = lw * 0.75;
    ctx.beginPath(); ctx.moveTo(u * 1.3, u * 0.08); ctx.quadraticCurveTo(u * 1.05, u * 0.2, u * 0.88, u * 0.14); ctx.stroke();
  }

  function drawSeaEagle(ctx, u, o) {
    const t = o.time;
    const flapAmt = o.flying ? 0.2 : 0.09;
    const flap = Math.sin(t * (o.flying ? 5.6 : 3.2) + o.phase);
    const wag = Math.sin(t * 3.2 + o.phase) * 0.05;
    const line = '#241407';
    const brown = '#8a5a2c';
    const brownLight = '#c58a45';
    const brownDark = '#5a3416';
    const white = '#fffdf5';
    const beak = '#ffcc33';
    const lw = Math.max(1.5, u * 0.105);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    // white tail fan
    ctx.save(); ctx.translate(-u * 1.0, 0); ctx.rotate(wag);
    ctx.beginPath();
    ctx.moveTo(0, -u * 0.22);
    ctx.lineTo(-u * 0.62, -u * 0.5);
    ctx.quadraticCurveTo(-u * 0.46, 0, -u * 0.62, u * 0.5);
    ctx.lineTo(0, u * 0.22);
    ctx.closePath();
    ctx.fillStyle = white; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.strokeStyle = 'rgba(90,80,70,.35)'; ctx.lineWidth = lw * 0.6;
    for (const k of [-0.24, 0, 0.24]) {
      ctx.beginPath(); ctx.moveTo(-u * 0.06, k * u * 0.7); ctx.lineTo(-u * 0.52, k * u * 1.7); ctx.stroke();
    }
    ctx.restore();

    // wings: both sides, spread wide with fingered tips
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(u * 0.08, side * u * 0.26);
      ctx.rotate(side * (0.1 + flap * flapAmt));
      ctx.scale(1, side);
      ctx.beginPath();
      ctx.moveTo(u * 0.36, 0);
      ctx.quadraticCurveTo(u * 0.56, u * 0.55, u * 0.34, u * 1.1);
      ctx.quadraticCurveTo(u * 0.3, u * 1.45, u * 0.1, u * 1.72);
      ctx.lineTo(-u * 0.02, u * 1.5);
      ctx.lineTo(-u * 0.12, u * 1.66);
      ctx.lineTo(-u * 0.2, u * 1.4);
      ctx.lineTo(-u * 0.3, u * 1.5);
      ctx.quadraticCurveTo(-u * 0.5, u * 0.95, -u * 0.52, u * 0.42);
      ctx.quadraticCurveTo(-u * 0.34, u * 0.2, -u * 0.3, 0);
      ctx.closePath();
      const wg = ctx.createLinearGradient(0, 0, 0, u * 1.7);
      wg.addColorStop(0, brownLight);
      wg.addColorStop(0.42, brown);
      wg.addColorStop(1, brownDark);
      ctx.fillStyle = wg; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
      // feather separations on the primaries
      ctx.strokeStyle = 'rgba(30,18,10,.45)'; ctx.lineWidth = lw * 0.65;
      ctx.beginPath(); ctx.moveTo(-u * 0.02, u * 1.02); ctx.lineTo(-u * 0.02, u * 1.5); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-u * 0.1, u * 1.0); ctx.lineTo(-u * 0.12, u * 1.66); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-u * 0.18, u * 0.94); ctx.lineTo(-u * 0.2, u * 1.4); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-u * 0.26, u * 0.84); ctx.lineTo(-u * 0.3, u * 1.5); ctx.stroke();
      // covert feather arcs
      ctx.strokeStyle = 'rgba(255,225,190,.22)'; ctx.lineWidth = lw * 0.8;
      ctx.beginPath(); ctx.moveTo(u * 0.24, u * 0.34); ctx.quadraticCurveTo(u * 0.02, u * 0.66, -u * 0.28, u * 0.52); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(u * 0.12, u * 0.58); ctx.quadraticCurveTo(-u * 0.08, u * 0.82, -u * 0.34, u * 0.7); ctx.stroke();
      ctx.restore();
    }

    // body
    ctx.beginPath(); ctx.ellipse(0, 0, u * 0.94, u * 0.42, 0, 0, TAU);
    ctx.fillStyle = brown; ctx.fill();
    ctx.save(); ctx.clip();
    const bg = ctx.createLinearGradient(0, -u * 0.42, 0, u * 0.42);
    bg.addColorStop(0, brownLight); bg.addColorStop(0.45, brown); bg.addColorStop(1, brownDark);
    ctx.fillStyle = bg; ctx.fillRect(-u, -u * 0.5, u * 2, u);
    ctx.strokeStyle = 'rgba(40,26,14,.35)'; ctx.lineWidth = lw * 0.7;
    for (const fx of [-0.5, -0.25, 0, 0.25]) {
      ctx.beginPath(); ctx.moveTo(u * fx, 0); ctx.quadraticCurveTo(u * (fx - 0.1), u * 0.2, u * (fx - 0.22), u * 0.34); ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = line; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.ellipse(0, 0, u * 0.94, u * 0.42, 0, 0, TAU); ctx.stroke();

    // white ruff / head
    ctx.beginPath(); ctx.ellipse(u * 0.74, 0, u * 0.3, u * 0.34, 0, 0, TAU);
    ctx.fillStyle = '#e9e0cf'; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw * 0.8; ctx.stroke();
    ctx.beginPath(); ctx.arc(u * 1.02, 0, u * 0.36, 0, TAU);
    ctx.fillStyle = white; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    // feather tufts on the head
    ctx.strokeStyle = 'rgba(120,105,85,.45)'; ctx.lineWidth = lw * 0.7;
    ctx.beginPath(); ctx.moveTo(u * 0.86, -u * 0.12); ctx.lineTo(u * 0.74, -u * 0.24); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(u * 0.84, u * 0.12); ctx.lineTo(u * 0.72, u * 0.24); ctx.stroke();

    // hooked yellow beak
    ctx.beginPath();
    ctx.moveTo(u * 1.26, -u * 0.17);
    ctx.quadraticCurveTo(u * 1.62, -u * 0.12, u * 1.78, u * 0.08);
    ctx.quadraticCurveTo(u * 1.56, u * 0.2, u * 1.26, u * 0.17);
    ctx.closePath();
    ctx.fillStyle = beak; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.strokeStyle = 'rgba(120,70,0,.5)'; ctx.lineWidth = lw * 0.6;
    ctx.beginPath(); ctx.moveTo(u * 1.32, 0.02); ctx.quadraticCurveTo(u * 1.52, 0.04, u * 1.68, 0.08); ctx.stroke();

    // eyes
    ctx.fillStyle = '#1a120b';
    ctx.beginPath(); ctx.arc(u * 1.1, -u * 0.18, u * 0.06, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(u * 1.1, u * 0.18, u * 0.06, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.8)';
    ctx.beginPath(); ctx.arc(u * 1.12, -u * 0.2, u * 0.022, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(u * 1.12, u * 0.16, u * 0.022, 0, TAU); ctx.fill();

    // tucked yellow talons
    for (const side of [-1, 1]) {
      ctx.fillStyle = beak;
      ctx.beginPath(); ctx.ellipse(u * 0.12, side * u * 0.36, u * 0.12, u * 0.06, side * 0.4, 0, TAU); ctx.fill();
      ctx.strokeStyle = line; ctx.lineWidth = lw * 0.7; ctx.stroke();
    }
  }

  function drawJellyfish(ctx, u, o) {
    const t = o.time;
    const line = '#3a1550';
    const lw = Math.max(1.5, u * 0.12);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const sway = t * (3.2 + o.speed * 0.012) + o.phase;
    const tentacles = [
      { y: -0.48, col: '#ff8ad4', len: 1.75, amp: 0.24, ph: 0.3, w: 0.1 },
      { y: -0.24, col: '#c88bff', len: 2.05, amp: 0.3, ph: 1.4, w: 0.115 },
      { y: 0.02, col: '#ff9ad9', len: 1.9, amp: 0.26, ph: 2.6, w: 0.11 },
      { y: 0.28, col: '#b07cff', len: 2.1, amp: 0.3, ph: 3.5, w: 0.115 },
      { y: 0.5, col: '#ff7ac8', len: 1.7, amp: 0.22, ph: 4.6, w: 0.1 },
    ];
    const traceTentacle = (te) => {
      const x0 = -u * 0.42, y0 = te.y * u;
      const N = 7;
      const pts = [];
      for (let i = 0; i <= N; i++) {
        const k = i / N;
        pts.push({
          x: x0 - u * te.len * k * 0.95,
          y: y0 + Math.sin(sway + te.ph + k * 5.2) * u * te.amp * k + y0 * (1 - k) * 0.2,
        });
      }
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < N; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      ctx.lineTo(pts[N].x, pts[N].y);
      return pts;
    };
    for (const te of tentacles) {
      ctx.strokeStyle = line; ctx.lineWidth = u * te.w + lw * 1.6;
      traceTentacle(te); ctx.stroke();
      ctx.strokeStyle = te.col; ctx.lineWidth = u * te.w;
      const pts = traceTentacle(te); ctx.stroke();
      ctx.fillStyle = '#fff0c2';
      ctx.beginPath(); ctx.arc(pts[7].x, pts[7].y, u * 0.075, 0, TAU); ctx.fill();
    }
    // translucent bell with a scalloped rim
    const pulse = 1 + Math.sin(t * 4 + o.phase) * 0.04;
    const bellPath = () => {
      ctx.beginPath();
      ctx.moveTo(u * 0.98, 0);
      ctx.bezierCurveTo(u * 1.02, -u * 0.7, u * 0.5, -u * 0.96, 0, -u * 0.94);
      ctx.bezierCurveTo(-u * 0.55, -u * 0.92, -u * 1.02, -u * 0.55, -u * 0.96, 0);
      ctx.quadraticCurveTo(-u * 0.8, u * 0.26, -u * 0.62, u * 0.1);
      ctx.quadraticCurveTo(-u * 0.44, u * 0.32, -u * 0.22, u * 0.1);
      ctx.quadraticCurveTo(0, u * 0.34, u * 0.22, u * 0.1);
      ctx.quadraticCurveTo(u * 0.44, u * 0.32, u * 0.62, u * 0.1);
      ctx.quadraticCurveTo(u * 0.82, u * 0.26, u * 0.98, 0);
      ctx.closePath();
    };
    ctx.save(); ctx.scale(pulse, 2 - pulse);
    bellPath(); ctx.fillStyle = '#ff9ad8'; ctx.fill();
    ctx.save(); ctx.clip();
    const g = ctx.createRadialGradient(u * 0.2, -u * 0.35, u * 0.05, 0, -u * 0.1, u * 1.15);
    g.addColorStop(0, '#ffe6f7'); g.addColorStop(0.45, '#ff9ad8'); g.addColorStop(1, '#b072f0');
    ctx.fillStyle = g; ctx.fillRect(-u * 1.2, -u * 1.1, u * 2.4, u * 2.2);
    ctx.fillStyle = 'rgba(255,255,255,.45)';
    for (const s of [[-0.45, -0.5, 0.12], [0.1, -0.66, 0.08], [0.5, -0.4, 0.1], [-0.1, -0.28, 0.07], [-0.72, -0.15, 0.08]]) {
      ctx.beginPath(); ctx.arc(u * s[0], u * s[1], u * s[2], 0, TAU); ctx.fill();
    }
    ctx.restore();
    bellPath(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();
    // cute face
    drawEye(ctx, u * 0.42, -u * 0.2, u * 0.2, u * 0.1, line, false);
    drawEye(ctx, u * 0.74, -u * 0.12, u * 0.15, u * 0.075, line, false);
    ctx.fillStyle = 'rgba(255,130,170,.45)';
    ctx.beginPath(); ctx.ellipse(u * 0.2, u * 0.02, u * 0.15, u * 0.085, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = line; ctx.lineWidth = lw * 0.8;
    ctx.beginPath(); ctx.moveTo(u * 0.72, u * 0.12); ctx.quadraticCurveTo(u * 0.5, u * 0.28, u * 0.32, u * 0.16); ctx.stroke();
  }

  function drawStonefish(ctx, u, o) {
    const t = o.time;
    const wag = Math.sin(t * (5 + o.speed * 0.012) + o.phase) * 0.22;
    const line = '#3b2410';
    const body = '#c9985b';
    const bodyDark = '#946b39';
    const belly = '#eed7a8';
    const fin = '#b3824a';
    const spike = '#ffe9b8';
    const venom = '#ff6f8a';
    const lw = Math.max(1.5, u * 0.125);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const bodyPath = () => {
      ctx.beginPath();
      ctx.moveTo(u * 1.05, u * 0.04);
      ctx.bezierCurveTo(u * 1.12, -u * 0.46, u * 0.5, -u * 0.82, -u * 0.1, -u * 0.8);
      ctx.bezierCurveTo(-u * 0.7, -u * 0.78, -u * 1.02, -u * 0.42, -u * 1.02, 0);
      ctx.bezierCurveTo(-u * 1.02, u * 0.44, -u * 0.66, u * 0.8, -u * 0.08, u * 0.8);
      ctx.bezierCurveTo(u * 0.5, u * 0.8, u * 1.1, u * 0.5, u * 1.05, u * 0.04);
      ctx.closePath();
    };
    // tail
    ctx.save(); ctx.translate(-u * 0.96, 0); ctx.rotate(wag);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-u * 0.56, -u * 0.42); ctx.quadraticCurveTo(-u * 0.36, 0, -u * 0.56, u * 0.42); ctx.closePath();
    ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();
    // venom-tipped dorsal spines
    for (let i = 0; i < 6; i++) {
      const bx = (-0.62 + i * 0.24) * u;
      const h = (0.34 + 0.16 * Math.sin((i / 5) * Math.PI)) * u;
      ctx.beginPath();
      ctx.moveTo(bx - u * 0.1, -u * 0.66);
      ctx.lineTo(bx + u * 0.02, -u * 0.68 - h);
      ctx.lineTo(bx + u * 0.12, -u * 0.62);
      ctx.closePath();
      ctx.fillStyle = spike; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw * 0.85; ctx.stroke();
      ctx.fillStyle = venom;
      ctx.beginPath(); ctx.arc(bx + u * 0.03, -u * 0.68 - h + u * 0.05, u * 0.055, 0, TAU); ctx.fill();
    }
    // pectoral fins like stubby legs
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(u * 0.3, side * u * 0.5);
      ctx.quadraticCurveTo(u * 0.42, side * u * 1.02, -u * 0.12, side * u * 0.98);
      ctx.quadraticCurveTo(u * 0.0, side * u * 0.7, -u * 0.06, side * u * 0.5);
      ctx.closePath();
      ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    }
    // lumpy body
    bodyPath(); ctx.fillStyle = body; ctx.fill();
    ctx.save(); ctx.clip();
    const g = ctx.createLinearGradient(0, -u * 0.82, 0, u * 0.8);
    g.addColorStop(0, bodyDark); g.addColorStop(0.42, 'rgba(150,105,55,0)'); g.addColorStop(0.7, belly); g.addColorStop(1, '#f7e6c0');
    ctx.fillStyle = g; ctx.fillRect(-u * 1.2, -u * 0.9, u * 2.4, u * 1.8);
    ctx.fillStyle = 'rgba(90,55,20,.38)';
    for (const s of [[-0.5, -0.35, 0.16], [-0.1, -0.52, 0.11], [0.3, -0.45, 0.12], [-0.72, 0.12, 0.12], [0.05, 0.0, 0.1], [0.5, 0.22, 0.09], [-0.3, 0.4, 0.1]]) {
      ctx.beginPath(); ctx.arc(u * s[0], u * s[1], u * s[2], 0, TAU); ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,235,190,.35)';
    for (const s of [[-0.58, -0.5, 0.07], [0.02, -0.62, 0.05], [0.42, -0.32, 0.06], [-0.3, -0.15, 0.05]]) {
      ctx.beginPath(); ctx.arc(u * s[0], u * s[1], u * s[2], 0, TAU); ctx.fill();
    }
    ctx.restore();
    bodyPath(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    // grumpy-cute face
    drawEye(ctx, u * 0.62, -u * 0.24, u * 0.2, u * 0.1, line, false);
    drawEye(ctx, u * 0.66, u * 0.24, u * 0.17, u * 0.085, line, false);
    ctx.strokeStyle = line; ctx.lineWidth = lw * 0.9;
    ctx.beginPath(); ctx.moveTo(u * 0.62, -u * 0.46); ctx.lineTo(u * 0.86, -u * 0.38); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(u * 0.64, u * 0.46); ctx.lineTo(u * 0.86, u * 0.38); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(u * 0.98, u * 0.04); ctx.quadraticCurveTo(u * 0.88, u * 0.2, u * 0.72, u * 0.14); ctx.stroke();
    ctx.fillStyle = 'rgba(255,120,150,.35)';
    ctx.beginPath(); ctx.ellipse(u * 0.42, u * 0.08, u * 0.16, u * 0.1, 0, 0, TAU); ctx.fill();
  }

  function drawElectricEel(ctx, u, o) {
    const t = o.time;
    const line = '#0a2540';
    const body = '#3f6e9e';
    const bodyDark = '#244a72';
    const belly = '#ffe066';
    const lw = Math.max(1.5, u * 0.12);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const swim = t * (4.6 + o.speed * 0.012) + o.phase;
    const N = 12;
    const xStart = -u * 1.72, xEnd = u * 0.5;
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const k = i / N;
      const x = xStart + (xEnd - xStart) * k;
      const env = Math.sin(Math.min(1, k * 1.15) * Math.PI * 0.9 + 0.1);
      const y = Math.sin(k * 5.4 - swim) * u * 0.24 * (0.25 + 0.75 * env);
      pts.push({ x, y });
    }
    const widthAt = (k) => u * (0.12 + 0.3 * Math.pow(k, 0.75));
    const strokeBody = (extra, color, widthMul) => {
      ctx.strokeStyle = color;
      for (let i = 0; i < N; i++) {
        const k = (i + 0.5) / N;
        ctx.lineWidth = widthAt(k) * 2 * widthMul + extra;
        ctx.beginPath(); ctx.moveTo(pts[i].x, pts[i].y); ctx.lineTo(pts[i + 1].x, pts[i + 1].y); ctx.stroke();
      }
    };
    strokeBody(lw * 2, line, 1); // ink silhouette
    strokeBody(0, body, 1);
    strokeBody(0, bodyDark, 0.42); // back shading
    strokeBody(0, belly, 0.34); // bright belly stripe
    // dark spots along the back
    ctx.fillStyle = 'rgba(10,40,70,.5)';
    for (let i = 2; i < N - 1; i += 2) {
      const k = i / N;
      ctx.beginPath(); ctx.arc(pts[i].x, pts[i].y - widthAt(k) * 0.45, u * 0.07, 0, TAU); ctx.fill();
    }
    // yellow tail fan
    const tail = pts[0], tailNext = pts[1];
    const ta = Math.atan2(tail.y - tailNext.y, tail.x - tailNext.x);
    ctx.save(); ctx.translate(tail.x, tail.y); ctx.rotate(ta);
    ctx.beginPath();
    ctx.moveTo(u * 0.05, 0);
    ctx.quadraticCurveTo(-u * 0.22, -u * 0.34, -u * 0.5, -u * 0.36);
    ctx.quadraticCurveTo(-u * 0.36, 0, -u * 0.5, u * 0.36);
    ctx.quadraticCurveTo(-u * 0.22, u * 0.34, u * 0.05, 0);
    ctx.closePath();
    ctx.fillStyle = '#ffd84d'; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();
    // head
    const neck = pts[N];
    const headX = u * 0.9, headY = neck.y * 0.72;
    const ang = Math.atan2(neck.y - pts[N - 1].y, neck.x - pts[N - 1].x);
    ctx.save(); ctx.translate(headX, headY); ctx.rotate(ang * 0.7);
    ctx.beginPath(); ctx.ellipse(0, 0, u * 0.5, u * 0.36, 0, 0, TAU);
    ctx.fillStyle = body; ctx.fill();
    ctx.save(); ctx.clip();
    ctx.fillStyle = belly;
    ctx.beginPath(); ctx.ellipse(u * 0.06, u * 0.2, u * 0.4, u * 0.2, 0, 0, TAU); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = line; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.ellipse(0, 0, u * 0.5, u * 0.36, 0, 0, TAU); ctx.stroke();
    drawEye(ctx, u * 0.16, -u * 0.14, u * 0.17, u * 0.085, line, false);
    ctx.fillStyle = 'rgba(255,120,160,.4)';
    ctx.beginPath(); ctx.ellipse(u * 0.02, u * 0.06, u * 0.14, u * 0.08, 0, 0, TAU); ctx.fill();
    // toothy grin
    ctx.strokeStyle = line; ctx.lineWidth = lw * 0.85;
    ctx.beginPath(); ctx.moveTo(u * 0.46, u * 0.06); ctx.quadraticCurveTo(u * 0.24, u * 0.26, -u * 0.02, u * 0.2); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 3; i++) {
      const tx = u * (0.34 - i * 0.12);
      ctx.beginPath(); ctx.moveTo(tx, u * 0.1); ctx.lineTo(tx - u * 0.05, u * 0.22); ctx.lineTo(tx + u * 0.05, u * 0.18); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    // crackling sparks along the body
    ctx.strokeStyle = 'rgba(255,236,110,' + (0.65 + 0.35 * Math.sin(t * 12 + o.phase)).toFixed(3) + ')';
    ctx.lineWidth = Math.max(1.6, u * 0.06);
    for (const idx of [3, 6, 9]) {
      const k = idx / N;
      const sx = pts[idx].x, sy = pts[idx].y;
      const w = widthAt(k);
      ctx.beginPath();
      ctx.moveTo(sx - u * 0.16, sy - w - u * 0.24);
      ctx.lineTo(sx, sy - w - u * 0.1);
      ctx.lineTo(sx - u * 0.08, sy - w + u * 0.04);
      ctx.lineTo(sx + u * 0.08, sy - w + u * 0.2);
      ctx.stroke();
    }
  }

  function drawNarwhal(ctx, u, o) {
    const t = o.time;
    const wag = Math.sin(t * (4.8 + o.speed * 0.012) + o.phase) * 0.22;
    const line = '#12344f';
    const body = '#8fb3d9';
    const fin = '#7ea3cb';
    const belly = '#d7e8f7';
    const lw = Math.max(1.5, u * 0.115);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const bodyPath = () => {
      ctx.beginPath();
      ctx.moveTo(u * 1.1, 0);
      ctx.bezierCurveTo(u * 1.26, -u * 0.4, u * 0.84, -u * 0.72, u * 0.12, -u * 0.66);
      ctx.quadraticCurveTo(-u * 0.5, -u * 0.58, -u * 1.06, -u * 0.18);
      ctx.lineTo(-u * 1.06, u * 0.18);
      ctx.quadraticCurveTo(-u * 0.5, u * 0.56, u * 0.15, u * 0.64);
      ctx.bezierCurveTo(u * 0.86, u * 0.7, u * 1.24, u * 0.4, u * 1.1, 0);
      ctx.closePath();
    };
    // fluke
    ctx.save(); ctx.translate(-u * 1.02, 0); ctx.rotate(wag);
    ctx.beginPath();
    ctx.moveTo(0, -u * 0.16);
    ctx.quadraticCurveTo(-u * 0.28, -u * 0.5, -u * 0.78, -u * 0.92);
    ctx.quadraticCurveTo(-u * 0.52, -u * 0.36, -u * 0.38, 0);
    ctx.quadraticCurveTo(-u * 0.52, u * 0.36, -u * 0.78, u * 0.92);
    ctx.quadraticCurveTo(-u * 0.28, u * 0.5, 0, u * 0.16);
    ctx.closePath();
    ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();
    // short rounded flippers (no dorsal fin, like its beluga cousin)
    for (const side of [-1, 1]) {
      ctx.save(); ctx.translate(u * 0.38, side * u * 0.44); ctx.rotate(side * (0.55 + Math.sin(t * 6 + o.phase) * 0.14));
      ctx.beginPath(); ctx.ellipse(-u * 0.02, side * u * 0.3, u * 0.23, u * 0.34, 0, 0, TAU);
      ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
      ctx.restore();
    }
    // long spiral tusk, drawn before the body so the head overlaps its base
    ctx.beginPath();
    ctx.moveTo(u * 0.86, -u * 0.13);
    ctx.lineTo(u * 2.32, -u * 0.035);
    ctx.lineTo(u * 2.32, u * 0.035);
    ctx.lineTo(u * 0.86, u * 0.13);
    ctx.closePath();
    const tg = ctx.createLinearGradient(u * 0.86, 0, u * 2.32, 0);
    tg.addColorStop(0, '#ffe6a8'); tg.addColorStop(0.6, '#fff6d8'); tg.addColorStop(1, '#ffffff');
    ctx.fillStyle = tg; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw * 0.95; ctx.stroke();
    ctx.strokeStyle = 'rgba(150,105,40,.55)'; ctx.lineWidth = lw * 0.55;
    for (let i = 0; i < 5; i++) {
      const tx = u * (1.14 + i * 0.24);
      ctx.beginPath(); ctx.moveTo(tx, -u * (0.088 - i * 0.012)); ctx.lineTo(tx + u * 0.08, u * (0.078 - i * 0.011)); ctx.stroke();
    }
    // body
    bodyPath(); ctx.fillStyle = body; ctx.fill();
    ctx.save(); ctx.clip();
    const g = ctx.createLinearGradient(0, -u * 0.72, 0, u * 0.72);
    g.addColorStop(0, '#b6d2ee');
    g.addColorStop(0.35, 'rgba(140,180,220,0)');
    g.addColorStop(0.62, 'rgba(215,232,247,.5)');
    g.addColorStop(1, belly);
    ctx.fillStyle = g; ctx.fillRect(-u * 1.3, -u * 0.8, u * 2.8, u * 1.6);
    ctx.fillStyle = 'rgba(60,105,150,.35)';
    for (const s of [[-0.55, -0.34, 0.1], [-0.2, -0.46, 0.08], [0.2, -0.42, 0.09], [-0.8, -0.05, 0.08], [0.5, -0.36, 0.07], [-0.35, 0.02, 0.06]]) {
      ctx.beginPath(); ctx.arc(u * s[0], u * s[1], u * s[2], 0, TAU); ctx.fill();
    }
    ctx.restore();
    bodyPath(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    // smile, blush, eye
    ctx.strokeStyle = line; ctx.lineWidth = lw * 0.9;
    ctx.beginPath(); ctx.moveTo(u * 1.08, u * 0.14); ctx.quadraticCurveTo(u * 0.88, u * 0.34, u * 0.64, u * 0.24); ctx.stroke();
    ctx.fillStyle = 'rgba(255,140,170,.4)';
    ctx.beginPath(); ctx.ellipse(u * 0.66, u * 0.08, u * 0.15, u * 0.09, 0, 0, TAU); ctx.fill();
    drawEye(ctx, u * 0.72, -u * 0.2, u * 0.14, u * 0.07, line, false);
  }

  function drawViperfish(ctx, u, o) {
    const t = o.time;
    const wag = Math.sin(t * (10 + o.speed * 0.02) + o.phase) * 0.32;
    const line = '#031622';
    const body = '#1d6e86';
    const dark = '#0b3c54';
    const belly = '#73e3d0';
    const lw = Math.max(1.5, u * 0.115);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.save(); ctx.translate(-u * 1.05, 0); ctx.rotate(wag);
    ctx.beginPath(); ctx.moveTo(u * 0.1, 0); ctx.lineTo(-u * 0.72, -u * 0.7); ctx.lineTo(-u * 0.35, 0); ctx.lineTo(-u * 0.72, u * 0.7); ctx.closePath();
    ctx.fillStyle = dark; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();
    ctx.beginPath(); ctx.moveTo(u * 1.45, 0); ctx.quadraticCurveTo(u * 0.8, -u * 0.58, -u * 0.35, -u * 0.44); ctx.quadraticCurveTo(-u * 1.0, -u * 0.34, -u * 1.15, 0); ctx.quadraticCurveTo(-u * 1.0, u * 0.34, -u * 0.35, u * 0.44); ctx.quadraticCurveTo(u * 0.8, u * 0.58, u * 1.45, 0); ctx.closePath();
    ctx.fillStyle = body; ctx.fill();
    ctx.save(); ctx.clip();
    const g = ctx.createLinearGradient(0, -u * 0.55, 0, u * 0.55);
    g.addColorStop(0, dark); g.addColorStop(0.55, 'rgba(20,80,100,0)'); g.addColorStop(0.78, belly); g.addColorStop(1, '#c8fff4');
    ctx.fillStyle = g; ctx.fillRect(-u * 1.3, -u * 0.7, u * 3, u * 1.4);
    ctx.fillStyle = 'rgba(180,255,240,.75)';
    for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(-u * 0.7 + i * u * 0.28, u * 0.16, u * 0.055, 0, TAU); ctx.fill(); }
    ctx.restore();
    ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(u * 1.45, 0); ctx.quadraticCurveTo(u * 0.8, -u * 0.58, -u * 0.35, -u * 0.44); ctx.quadraticCurveTo(-u * 1.0, -u * 0.34, -u * 1.15, 0); ctx.quadraticCurveTo(-u * 1.0, u * 0.34, -u * 0.35, u * 0.44); ctx.quadraticCurveTo(u * 0.8, u * 0.58, u * 1.45, 0); ctx.stroke();
    ctx.fillStyle = '#fffbe8';
    for (let i = 0; i < 5; i++) {
      const tx = u * (1.2 - i * 0.13);
      ctx.beginPath(); ctx.moveTo(tx, u * 0.12); ctx.lineTo(tx - u * 0.055, u * 0.42 - i * u * 0.025); ctx.lineTo(tx + u * 0.055, u * 0.16); ctx.closePath(); ctx.fill();
    }
    drawEye(ctx, u * 0.95, -u * 0.16, u * 0.17, u * 0.08, line, true);
  }

  function drawAnglerfish(ctx, u, o) {
    const t = o.time;
    const line = '#062031';
    const body = '#5c3c82';
    const dark = '#2d1d4d';
    const fin = '#8d63b8';
    const lw = Math.max(1.5, u * 0.12);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(u * 1.25, u * 0.04); ctx.quadraticCurveTo(u * 0.95, -u * 0.72, u * 0.1, -u * 0.7); ctx.quadraticCurveTo(-u * 0.78, -u * 0.64, -u * 0.98, -u * 0.1); ctx.lineTo(-u * 0.98, u * 0.4); ctx.quadraticCurveTo(-u * 0.4, u * 0.7, u * 0.45, u * 0.55); ctx.quadraticCurveTo(u * 1.05, u * 0.44, u * 1.25, u * 0.04); ctx.closePath();
    ctx.fillStyle = body; ctx.fill();
    ctx.save(); ctx.clip();
    const g = ctx.createLinearGradient(0, -u * 0.7, 0, u * 0.7);
    g.addColorStop(0, dark); g.addColorStop(0.55, 'rgba(70,45,100,0)'); g.addColorStop(1, '#cda6eb');
    ctx.fillStyle = g; ctx.fillRect(-u * 1.1, -u * 0.8, u * 2.5, u * 1.6);
    ctx.fillStyle = 'rgba(20,8,40,.45)';
    for (const s of [[-0.4, 0.2, 0.12], [-0.05, 0.35, 0.09], [0.25, 0.18, 0.08], [-0.6, -0.2, 0.1]]) { ctx.beginPath(); ctx.arc(u * s[0], u * s[1], u * s[2], 0, TAU); ctx.fill(); }
    ctx.restore();
    ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(u * 1.25, u * 0.04); ctx.quadraticCurveTo(u * 0.95, -u * 0.72, u * 0.1, -u * 0.7); ctx.quadraticCurveTo(-u * 0.78, -u * 0.64, -u * 0.98, -u * 0.1); ctx.lineTo(-u * 0.98, u * 0.4); ctx.quadraticCurveTo(-u * 0.4, u * 0.7, u * 0.45, u * 0.55); ctx.quadraticCurveTo(u * 1.05, u * 0.44, u * 1.25, u * 0.04); ctx.stroke();
    // tail + fins
    ctx.save(); ctx.translate(-u * 0.96, u * 0.12); ctx.rotate(Math.sin(t * 6 + o.phase) * 0.24);
    ctx.beginPath(); ctx.moveTo(0, -u * 0.12); ctx.lineTo(-u * 0.62, -u * 0.48); ctx.lineTo(-u * 0.28, 0); ctx.lineTo(-u * 0.62, u * 0.48); ctx.closePath(); ctx.fillStyle = fin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();
    // huge toothy mouth
    ctx.fillStyle = '#160a28'; ctx.strokeStyle = line; ctx.lineWidth = lw * 0.85;
    ctx.beginPath(); ctx.moveTo(u * 1.22, u * 0.04); ctx.quadraticCurveTo(u * 0.72, u * 0.46, u * 0.2, u * 0.3); ctx.quadraticCurveTo(u * 0.72, u * 0.14, u * 1.22, u * 0.04); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff7dd';
    for (let i = 0; i < 4; i++) {
      const tx = u * (1.12 - i * 0.14);
      ctx.beginPath(); ctx.moveTo(tx, u * 0.12); ctx.lineTo(tx - u * 0.045, u * 0.38 - i * u * 0.03); ctx.lineTo(tx + u * 0.045, u * 0.16); ctx.closePath(); ctx.fill();
    }
    // glowing lure
    const lx = u * 1.28 + Math.sin(t * 1.9 + o.phase) * u * 0.42;
    const ly = -u * 0.55 + Math.cos(t * 2.3 + o.phase) * u * 0.1;
    ctx.strokeStyle = '#2b1a3d'; ctx.lineWidth = lw * 1.2; ctx.beginPath(); ctx.moveTo(u * 0.5, -u * 0.66); ctx.quadraticCurveTo(u * 0.95, -u * 1.15, lx, ly); ctx.stroke();
    const lg = ctx.createRadialGradient(lx, ly, 1, lx, ly, u * 0.8);
    lg.addColorStop(0, 'rgba(255,245,170,.95)'); lg.addColorStop(0.35, 'rgba(255,220,90,.45)'); lg.addColorStop(1, 'rgba(255,220,90,0)');
    ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(lx, ly, u * 0.8, 0, TAU); ctx.fill();
    ctx.fillStyle = '#fff7c0'; ctx.strokeStyle = line; ctx.lineWidth = lw * 0.6; ctx.beginPath(); ctx.arc(lx, ly, u * 0.13, 0, TAU); ctx.fill(); ctx.stroke();
    drawEye(ctx, u * 0.62, -u * 0.32, u * 0.13, u * 0.065, line, true);
  }

  function drawGulper(ctx, u, o) {
    const t = o.time;
    const wag = Math.sin(t * (7 + o.speed * 0.015) + o.phase) * 0.34;
    const line = '#120812';
    const body = '#351a30';
    const belly = '#d85a6c';
    const lw = Math.max(1.5, u * 0.12);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const path = () => {
      ctx.beginPath(); ctx.moveTo(u * 1.5, u * 0.08);
      ctx.bezierCurveTo(u * 1.2, -u * 0.38, u * 0.5, -u * 0.42, -u * 0.2, -u * 0.3);
      ctx.quadraticCurveTo(-u * 1.0, -u * 0.2, -u * 1.42, -u * 0.05);
      ctx.lineTo(-u * 1.42, u * 0.08);
      ctx.quadraticCurveTo(-u * 0.9, u * 0.22, -u * 0.2, u * 0.34);
      ctx.bezierCurveTo(u * 0.5, u * 0.5, u * 1.28, u * 0.42, u * 1.5, u * 0.08);
      ctx.closePath();
    };
    ctx.save(); ctx.translate(-u * 1.08, 0); ctx.rotate(wag);
    ctx.fillStyle = belly;
    ctx.beginPath(); ctx.moveTo(u * 0.1, 0); ctx.lineTo(-u * 0.78, -u * 0.5); ctx.quadraticCurveTo(-u * 0.4, -u * 0.08, -u * 0.4, 0); ctx.quadraticCurveTo(-u * 0.4, u * 0.08, -u * 0.78, u * 0.5); ctx.closePath(); ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();
    path(); ctx.fillStyle = body; ctx.fill();
    ctx.save(); ctx.clip();
    const g = ctx.createLinearGradient(0, -u * 0.35, 0, u * 0.5);
    g.addColorStop(0, 'rgba(30,10,30,.9)'); g.addColorStop(0.55, 'rgba(80,30,60,0)'); g.addColorStop(1, belly);
    ctx.fillStyle = g; ctx.fillRect(-u * 1.4, -u * 0.5, u * 3.2, u * 1.2);
    ctx.restore();
    path(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
    // giant gaping mouth
    ctx.fillStyle = '#1a0612'; ctx.strokeStyle = line; ctx.lineWidth = lw * 0.85;
    ctx.beginPath(); ctx.moveTo(u * 1.48, u * 0.08); ctx.quadraticCurveTo(u * 1.1, u * 0.62 + Math.sin(t * 4 + o.phase) * u * 0.06, u * 0.42, u * 0.52); ctx.quadraticCurveTo(u * 0.95, u * 0.32, u * 1.48, u * 0.08); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff3dd';
    for (let i = 0; i < 5; i++) {
      const tx = u * (1.32 - i * 0.14);
      ctx.beginPath(); ctx.moveTo(tx, u * 0.14); ctx.lineTo(tx - u * 0.04, u * 0.46 - i * u * 0.04); ctx.lineTo(tx + u * 0.04, u * 0.2); ctx.closePath(); ctx.fill();
    }
    drawEye(ctx, u * 1.18, -u * 0.12, u * 0.11, u * 0.055, line, true);
  }

  function drawFish(ctx, key, u, o) {
    switch (key) {
      case 'pufferfish': drawPufferfish(ctx, u, o); break;
      case 'jellyfish': drawJellyfish(ctx, u, o); break;
      case 'stonefish': drawStonefish(ctx, u, o); break;
      case 'eel': drawElectricEel(ctx, u, o); break;
      case 'narwhal': drawNarwhal(ctx, u, o); break;
      case 'turtle': drawTurtle(ctx, u, o); break;
      case 'barracuda': drawBarracuda(ctx, u, o); break;
      case 'shark': drawShark(ctx, u, o); break;
      case 'viperfish': drawViperfish(ctx, u, o); break;
      case 'anglerfish': drawAnglerfish(ctx, u, o); break;
      case 'gulper': drawGulper(ctx, u, o); break;
      case 'goblinshark': drawShark(ctx, u, o, { line: '#240b16', body: '#b95f86', dark: '#7a3558', belly: '#ffe2ee', fin: '#96466c' }); break;
      case 'orca': drawOrca(ctx, u, o); break;
      case 'beluga': drawBeluga(ctx, u, o); break;
      case 'flyingfish': drawFlyingFish(ctx, u, o); break;
      case 'seaeagle': drawSeaEagle(ctx, u, o); break;
      default: drawClownfish(ctx, u, o); break;
    }
  }

  // ---------------------------------------------------------------------------
  // Renderer
  // ---------------------------------------------------------------------------

  function createRenderer(canvas) {
    const ctx = canvas.getContext('2d', { alpha: false });
    const rnd = mulberry32(0xc0ffee);

    const st = {
      canvas, ctx,
      width: 0, height: 0, dpr: 1,
      cam: { x: 0, y: 0, zoom: 0.95 },
      clock: 0,
      shake: 0,
      snap: true,
      particles: [], texts: [], rings: [], bubbles: [],
      decor: null, decorSeed: null,
      sprites: null,
      reducedMotion: false,
      bgGrad: null, vignetteGrad: null, floorGrad: null, skyGrad: null, skyGradRed: null, shaftGrad: null,
    };

    function makeSprites() {
      const F = R.FOOD;
      const out = {};
      for (const type of F.types) {
        const R0 = type.r + 15;
        const size = Math.ceil(R0 * 2);
        const ss = 2;
        const c = document.createElement('canvas');
        c.width = c.height = size * ss;
        const x = c.getContext('2d');
        x.scale(ss, ss);
        const cx = size / 2;
        let g = x.createRadialGradient(cx, cx, type.r * 0.2, cx, cx, R0);
        g.addColorStop(0, rgba(type.glow, 0.55));
        g.addColorStop(0.4, rgba(type.glow, 0.22));
        g.addColorStop(1, rgba(type.glow, 0));
        x.fillStyle = g; x.fillRect(0, 0, size, size);
        g = x.createRadialGradient(cx - type.r * 0.34, cx - type.r * 0.38, type.r * 0.08, cx, cx, type.r);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.3, type.color);
        g.addColorStop(1, type.glow);
        x.beginPath(); x.arc(cx, cx, type.r, 0, TAU); x.fillStyle = g; x.fill();
        x.strokeStyle = '#06283f'; x.lineWidth = 2.8; x.stroke();
        x.fillStyle = 'rgba(255,255,255,.92)';
        x.beginPath(); x.ellipse(cx - type.r * 0.3, cx - type.r * 0.34, type.r * 0.28, type.r * 0.17, -0.6, 0, TAU); x.fill();
        x.fillStyle = 'rgba(255,255,255,.55)';
        x.beginPath(); x.arc(cx + type.r * 0.28, cx + type.r * 0.32, type.r * 0.12, 0, TAU); x.fill();
        out[type.key] = { canvas: c, size };
      }
      return out;
    }

    // --- decor -----------------------------------------------------------------

    function buildDecor(seed, game) {
      const hash = (R.Rng.hashSeed(seed) ^ 0x9e3779b9) >>> 0;
      const r = mulberry32(hash);
      const W = R.WORLD.width, H = R.WORLD.height;
      const waterTop = R.WATER.top;
      const reefH = Math.min(H, R.TRENCH.top);
      const items = [], vents = [], border = [], clouds = [], birds = [];
      const rr2 = (a, b) => a + (b - a) * r();
      const away = (x, y, m) => Math.hypot(x - W / 2, y - R.WATER.cy) > m;
      const islands = (game && game.islands) || [];
      const hides = (game && game.hides) || [];
      const blocked = (x, y, padIsland, padHide) => {
        for (const isl of islands) if (Math.hypot(x - isl.x, y - isl.y) < isl.r + (padIsland === undefined ? 30 : padIsland)) return true;
        for (const h of hides) if (Math.hypot(x - h.x, y - h.y) < h.r + (padHide === undefined ? 14 : padHide)) return true;
        return false;
      };
      const wy = (lo, hi) => rr2(lo, hi);
      // decor and ambient life density scale with the reef width (4800 = twice the old 2400 span)
      const span = Math.max(1, W / 2400);
      const scaled = (base) => Math.max(1, Math.round(base * span));
      const guardMax = (base) => Math.max(1, Math.round(base * span));

      // sky band: drifting clouds
      for (let i = 0, n = scaled(8); i < n; i++) {
        clouds.push({
          x: rr2(140, W - 140), y: rr2(48, R.WORLD.skyH - 118),
          s: rr2(0.8, 1.55), phase: rr2(0, TAU), speed: rr2(0.25, 0.6), alpha: rr2(0.78, 0.96),
        });
      }
      // friendly ambient seabirds gliding across the sky band (decoration only)
      for (let i = 0, n = scaled(6); i < n; i++) {
        birds.push({
          x: rr2(0, W), y: rr2(58, R.WORLD.skyH - 95), s: rr2(0.72, 1.12),
          speed: rr2(9, 22) * (r() < 0.5 ? 1 : -1), phase: rr2(0, TAU), flap: rr2(5, 8),
        });
      }

      let guard = 0;
      for (let i = 0; i < scaled(26) && guard++ < guardMax(800); i++) {
        const x = rr2(60, W - 60), y = wy(waterTop + 30, reefH - 40);
        if (blocked(x, y, 20, 6)) { i--; continue; }
        items.push({ type: 'patch', x, y, rx: rr2(110, 260), ry: rr2(60, 140), rot: rr2(0, Math.PI), tone: r() < 0.5 ? 0 : 1, alpha: rr2(0.05, 0.11) });
      }
      guard = 0;
      for (let i = 0; i < scaled(90) && guard++ < guardMax(800); i++) {
        const x = rr2(50, W - 50), y = wy(waterTop + 20, reefH - 30);
        if (blocked(x, y, 16, 8)) { i--; continue; }
        items.push({ type: 'grass', x, y, h: rr2(16, 34), n: 3 + Math.floor(r() * 4), hue: Math.floor(r() * 3), phase: rr2(0, TAU), alpha: rr2(0.3, 0.55) });
      }
      guard = 0;
      for (let i = 0; i < scaled(30) && guard++ < guardMax(800); i++) {
        const x = rr2(60, W - 60), y = wy(waterTop + 40, reefH - 50);
        if (!away(x, y, 170) || blocked(x, y, 36, 20)) { i--; continue; }
        items.push({ type: 'rock', x, y, r: rr2(14, 38), seed: r(), tone: Math.floor(r() * 3) });
      }
      guard = 0;
      for (let i = 0; i < scaled(44) && guard++ < guardMax(800); i++) {
        const x = rr2(60, W - 60), y = wy(waterTop + 90, reefH - 40);
        if (!away(x, y, 210) || blocked(x, y, 40, 26)) { i--; continue; }
        items.push({ type: 'kelp', x, y, h: rr2(55, 120), n: 2 + Math.floor(r() * 2), hue: Math.floor(r() * 2), phase: rr2(0, TAU), sway: rr2(0.7, 1.3) });
      }
      guard = 0;
      for (let i = 0; i < scaled(48) && guard++ < guardMax(800); i++) {
        const x = rr2(60, W - 60), y = wy(waterTop + 40, reefH - 50);
        if (!away(x, y, 190) || blocked(x, y, 40, 26)) { i--; continue; }
        items.push({ type: 'coral', x, y, s: rr2(0.75, 1.35), hue: Math.floor(r() * CORAL_COLORS.length), seed: r(), flip: r() < 0.5 ? -1 : 1, phase: rr2(0, TAU) });
      }
      guard = 0;
      for (let i = 0; i < scaled(14) && guard++ < guardMax(800); i++) {
        const x = rr2(70, W - 70), y = wy(waterTop + 40, reefH - 60);
        if (!away(x, y, 160) || blocked(x, y, 26, 26)) { i--; continue; }
        items.push({ type: 'star', x, y, s: rr2(6, 11), rot: rr2(0, TAU), hue: Math.floor(r() * STAR_COLORS.length) });
      }
      guard = 0;
      for (let i = 0; i < scaled(14) && guard++ < guardMax(800); i++) {
        const x = rr2(70, W - 70), y = wy(waterTop + 40, reefH - 60);
        if (!away(x, y, 160) || blocked(x, y, 26, 26)) { i--; continue; }
        items.push({ type: 'shell', x, y, s: rr2(7, 12), rot: rr2(0, TAU), hue: Math.floor(r() * SHELL_COLORS.length) });
      }
      guard = 0;
      for (let i = 0; i < scaled(6) && guard++ < guardMax(400); i++) {
        const x = rr2(180, W - 180), y = wy(waterTop + 170, reefH - 180);
        if (!away(x, y, 240) || blocked(x, y, 50, 30)) { i--; continue; }
        const v = { type: 'vent', x, y, r: rr2(12, 18), rate: rr2(0.55, 1.05), t: rr2(0, 2) };
        items.push(v); vents.push(v);
      }

      // Bottom floor edge only: the map wraps left-to-right, so there are no side walls.
      const step = 84;
      const edge = [];
      for (let x = 0; x <= W; x += step) edge.push([x, H, 0, 1]);
      for (const e of edge) {
        const off = rr2(2, 54);
        const jx = e[2] === 0 ? rr2(-22, 22) : 0;
        const jy = e[3] === 0 ? rr2(-18, 18) : 0;
        const x = e[0] + e[2] * off + jx;
        const y = e[1] + e[3] * off + jy;
        border.push({
          x, y, kind: 'rock', deep: true,
          s: rr2(1.25, 2.1), hue: 0, seed: r(),
          phase: rr2(0, TAU), flip: r() < 0.5 ? -1 : 1,
        });
      }
      // --- Mariana Trench decor: dark rocks, glowing vents and bioluminescent life ---
      guard = 0;
      for (let i = 0; i < scaled(44) && guard++ < guardMax(900); i++) {
        const x = rr2(40, W - 40), y = wy(R.TRENCH.top + 90, H - 60);
        if (blocked(x, y, 26, 22)) { i--; continue; }
        items.push({ type: 'trenchRock', x, y, r: rr2(18, 54), seed: r(), tone: Math.floor(r() * 3) });
      }
      guard = 0;
      for (let i = 0; i < scaled(34) && guard++ < guardMax(900); i++) {
        const x = rr2(40, W - 40), y = wy(R.TRENCH.top + 110, H - 70);
        if (blocked(x, y, 22, 18)) { i--; continue; }
        items.push({ type: 'deepglow', x, y, s: rr2(0.7, 1.5), hue: Math.floor(r() * 3), seed: r(), phase: rr2(0, TAU) });
      }
      guard = 0;
      for (let i = 0; i < scaled(10) && guard++ < guardMax(300); i++) {
        const x = rr2(120, W - 120), y = wy(R.TRENCH.top + 200, H - 180);
        if (blocked(x, y, 40, 30)) { i--; continue; }
        items.push({ type: 'trenchVent', x, y, r: rr2(13, 22), phase: rr2(0, TAU) });
      }
      // --- harmless ambient reef life (decoration only) -------------------------
      // Schooling sardines, blue tangs, yellow tangs, angelfish, butterflyfish,
      // drifting seahorses, gentle manta rays and little jellyfish. They scatter
      // away from the player's school and never interact with gameplay.
      const ambient = [];
      let ambientGroupId = 0;
      const addAmbient = (species, groups, perGroup, o) => {
        const groupCount = Math.max(1, Math.round(groups * span));
        for (let gi = 0; gi < groupCount; gi++) {
          const rx = rr2(o.rx[0], o.rx[1]);
          const ry = rr2(o.ry[0], o.ry[1]);
          const loX = 160 + rx, hiX = Math.max(loX + 20, W - 160 - rx);
          const loY = waterTop + 90 + ry, hiY = Math.max(loY + 20, reefH - 80 - ry);
          let ax = (loX + hiX) / 2, ay = (loY + hiY) / 2, placed = false;
          for (let attempt = 0; attempt < 60 && !placed; attempt++) {
            ax = rr2(loX, hiX); ay = rr2(loY, hiY);
            placed = true;
            for (const isl of islands) {
              if (Math.hypot(ax - isl.x, ay - isl.y) < isl.r + Math.max(rx, ry) * 0.72 + 36) { placed = false; break; }
            }
          }
          const gid = ambientGroupId++;
          const groupPhase = rr2(0, TAU);
          const w = rr2(o.w[0], o.w[1]) * (r() < 0.5 ? 1 : -1);
          for (let i = 0; i < perGroup; i++) {
            ambient.push({
              species, mode: o.mode || 'school',
              ax, ay, rx, ry, w, groupPhase, groupId: gid,
              phase: o.mode === 'school' ? (i / perGroup) * TAU + rr2(-0.35, 0.35) : rr2(0, TAU),
              slotR: o.slotR ? rr2(o.slotR[0], o.slotR[1]) : 0,
              r: rr2(o.r[0], o.r[1]),
              hue: o.hues ? Math.floor(r() * o.hues) : 0,
              flip: r() < 0.5 ? -1 : 1,
              bob: rr2(0, TAU),
            });
          }
        }
      };
      addAmbient('sardine', 6, 10, { mode: 'school', rx: [150, 270], ry: [70, 140], w: [0.3, 0.52], slotR: [16, 40], r: [4.4, 5.8] });
      addAmbient('bluetang', 4, 3, { mode: 'school', rx: [110, 210], ry: [60, 115], w: [0.26, 0.44], slotR: [24, 42], r: [7.8, 9.8] });
      addAmbient('yellowtang', 4, 2, { mode: 'school', rx: [100, 190], ry: [55, 105], w: [0.25, 0.42], slotR: [26, 44], r: [8.2, 10.4] });
      addAmbient('angelfish', 6, 1, { mode: 'drift', rx: [90, 180], ry: [50, 95], w: [0.2, 0.38], r: [10, 13] });
      addAmbient('butterflyfish', 6, 2, { mode: 'school', rx: [100, 190], ry: [55, 105], w: [0.22, 0.4], slotR: [28, 48], r: [7, 9.2] });
      addAmbient('seahorse', 6, 1, { mode: 'float', rx: [30, 65], ry: [30, 60], w: [0.16, 0.3], r: [8.5, 11] });
      addAmbient('manta', 2, 1, { mode: 'glide', rx: [280, 420], ry: [120, 190], w: [0.1, 0.2], r: [15, 20] });
      addAmbient('jelly', 4, 1, { mode: 'float', rx: [30, 70], ry: [25, 55], w: [0.12, 0.24], r: [8, 11], hues: 3 });

      return { items, vents, border, clouds, birds, ambient, seed };
    }

    function ensureDecor(game) {
      if (!st.decor || st.decorSeed !== game.seed) {
        st.decor = buildDecor(game.seed, game);
        st.decorSeed = game.seed;
        st.bubbles.length = 0;
      }
    }

    function drawCoral(it, alpha, scaleMul) {
      const color = CORAL_COLORS[it.hue % CORAL_COLORS.length];
      const s = (it.s || 1) * (scaleMul || 1);
      ctx.save();
      ctx.translate(it.x, it.y);
      ctx.scale(s * it.flip, s);
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const sway = Math.sin(st.clock * 0.7 + it.phase) * 2.6;
      const h = (i) => h01(it.seed * 1e9 + i * 7919);
      const branch = (x0, y0, ang, len, w, depth) => {
        const x1 = x0 + Math.cos(ang) * len;
        const y1 = y0 + Math.sin(ang) * len;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo((x0 + x1) / 2 + sway * 0.2, (y0 + y1) / 2, x1, y1 + sway * 0.18);
        ctx.stroke();
        if (depth > 0) {
          for (let i = 0; i < 2; i++) {
            const spread = (0.42 + h(depth * 10 + i + 1) * 0.38) * (i === 0 ? -1 : 1);
            branch(x1, y1 + sway * 0.18, ang + spread, len * (0.6 + h(depth * 20 + i + 3) * 0.18), w * 0.68, depth - 1);
          }
        }
      };
      for (let k = 0; k < 2; k++) {
        const ang = -Math.PI / 2 + (k === 0 ? -0.34 : 0.3) + (h(k + 5) - 0.5) * 0.3;
        branch(k === 0 ? -3 : 3, 4, ang, 15 * (0.9 + h(k + 9) * 0.25), 6.2, 2);
      }
      ctx.restore();
    }

    function drawRock(it, alpha, scaleMul) {
      const r = it.r * (scaleMul || 1);
      ctx.save();
      ctx.translate(it.x, it.y);
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      const n = 8;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        const rad = r * (0.78 + h01(it.seed * 1e6 + i * 31) * 0.34);
        const px = Math.cos(a) * rad, py = Math.sin(a) * rad * 0.82;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = ROCK_TONES[(it.tone || 0) % ROCK_TONES.length];
      ctx.fill();
      ctx.strokeStyle = '#06283f'; ctx.lineWidth = 2.6; ctx.stroke();
      ctx.beginPath(); ctx.ellipse(-r * 0.25, -r * 0.3, r * 0.42, r * 0.26, -0.4, 0, TAU);
      ctx.fillStyle = 'rgba(190,240,255,.32)'; ctx.fill();
      ctx.restore();
    }

    function drawKelp(it, alpha, scaleMul) {
      const s = (scaleMul || 1);
      const hgt = it.h * s;
      ctx.save();
      ctx.translate(it.x, it.y);
      ctx.globalAlpha = alpha;
      ctx.lineCap = 'round';
      const sway = Math.sin(st.clock * 0.8 * (it.sway || 1) + it.phase) * 9 * s;
      const col = KELP_COLORS[(it.hue || 0) % KELP_COLORS.length];
      for (let j = 0; j < it.n; j++) {
        const bx = (j - (it.n - 1) / 2) * 7 * s;
        const top = (it.h || 80) * s * (0.78 + 0.22 * ((j + 1) % 2));
        ctx.strokeStyle = col; ctx.lineWidth = 5 * s;
        ctx.beginPath();
        ctx.moveTo(bx, 0);
        ctx.quadraticCurveTo(bx - 10 * s + sway * 0.3, -top * 0.55, bx + 4 * s + sway, -top);
        ctx.stroke();
        ctx.fillStyle = col;
        for (let k = 1; k <= 3; k++) {
          const t = k / 3.4;
          const lx = bx - 10 * s * (1 - t) * t * 4 * 0.3 + sway * 0.3 * t * t + 4 * s * t * t + (k % 2 ? 5 : -5) * s;
          const ly = -top * t;
          ctx.beginPath(); ctx.ellipse(lx, ly, 6.5 * s, 2.6 * s, k % 2 ? -0.5 : 0.5, 0, TAU); ctx.fill();
        }
      }
      ctx.restore();
    }

    function drawGrass(it) {
      ctx.save();
      ctx.translate(it.x, it.y);
      ctx.globalAlpha = Math.min(1, it.alpha * 1.25);
      ctx.strokeStyle = GRASS_COLORS[it.hue % GRASS_COLORS.length];
      ctx.lineWidth = 2.8; ctx.lineCap = 'round';
      const mid = (it.n - 1) / 2;
      for (let i = 0; i < it.n; i++) {
        const bx = (i - mid) * 4;
        const sway = Math.sin(st.clock * 1.4 + it.phase + i * 0.9) * 4;
        ctx.beginPath();
        ctx.moveTo(bx, 0);
        ctx.quadraticCurveTo(bx + (i - mid) * 2, -it.h * 0.6, bx + (i - mid) * 5 + sway, -it.h);
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawStar(it) {
      ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(it.rot);
      ctx.globalAlpha = 0.8;
      ctx.fillStyle = STAR_COLORS[it.hue % STAR_COLORS.length];
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * TAU - Math.PI / 2;
        const rad = i % 2 === 0 ? it.s : it.s * 0.42;
        const px = Math.cos(a) * rad, py = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }

    function drawShell(it) {
      ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(it.rot);
      ctx.globalAlpha = 0.78;
      ctx.fillStyle = SHELL_COLORS[it.hue % SHELL_COLORS.length];
      ctx.beginPath(); ctx.arc(0, 0, it.s, Math.PI, TAU); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(110,90,90,.35)'; ctx.lineWidth = 1;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.sin(i * 0.45) * it.s, -Math.cos(i * 0.45) * it.s); ctx.stroke();
      }
      ctx.restore();
    }

    function drawVent(it) {
      ctx.save(); ctx.translate(it.x, it.y);
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = '#05283c';
      ctx.beginPath(); ctx.ellipse(0, 0, it.r, it.r * 0.72, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(120,205,235,.28)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.ellipse(0, 0, it.r * 0.62, it.r * 0.42, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    }

    function drawTrenchRock(it) {
      const r = it.r || 24;
      ctx.save(); ctx.translate(it.x, it.y);
      ctx.beginPath();
      const n = 7;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        const rad = r * (0.74 + h01((it.seed || 0.3) * 1e6 + i * 37) * 0.38);
        const px = Math.cos(a) * rad, py = Math.sin(a) * rad * 0.8;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = ['#132c42', '#0e2438', '#1a3448'][(it.tone || 0) % 3];
      ctx.fill();
      ctx.strokeStyle = '#040f1c'; ctx.lineWidth = 2.9; ctx.stroke();
      ctx.beginPath(); ctx.ellipse(-r * 0.25, -r * 0.3, r * 0.4, r * 0.2, -0.4, 0, TAU);
      ctx.fillStyle = 'rgba(95,205,230,.16)'; ctx.fill();
      ctx.restore();
    }

    function drawDeepGlow(it) {
      const t = st.clock;
      const pulse = 0.55 + 0.45 * Math.sin(t * 1.6 + it.phase);
      const s = it.s || 1;
      const cols = ['#5ff2e0', '#8da2ff', '#b6ff7b'];
      const col = cols[(it.hue || 0) % cols.length];
      ctx.save(); ctx.translate(it.x, it.y);
      const g = ctx.createRadialGradient(0, 0, 1, 0, 0, 30 * s);
      g.addColorStop(0, rgba(col, 0.35 + pulse * 0.25));
      g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 30 * s, 0, TAU); ctx.fill();
      ctx.strokeStyle = rgba(col, 0.8); ctx.lineWidth = 2.1 * s; ctx.lineCap = 'round';
      const sway = Math.sin(t * 1.4 + it.phase) * 4 * s;
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath(); ctx.moveTo(i * 5 * s, 4);
        ctx.quadraticCurveTo(i * 6 * s + sway * 0.5, -12 * s, i * 8 * s + sway, -24 * s - Math.abs(i) * 4 * s);
        ctx.stroke();
        ctx.fillStyle = rgba(col, 0.75 + pulse * 0.25);
        ctx.beginPath(); ctx.arc(i * 8 * s + sway, -24 * s - Math.abs(i) * 4 * s, 2.4 * s, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }

    function drawTrenchVent(it) {
      const t = st.clock;
      ctx.save(); ctx.translate(it.x, it.y);
      const r = it.r || 16;
      const pulse = 0.6 + 0.4 * Math.sin(t * 2.1 + it.phase);
      const g = ctx.createRadialGradient(0, -r * 0.4, 2, 0, -r * 0.4, r * 3.4);
      g.addColorStop(0, `rgba(255,150,70,${0.34 + pulse * 0.2})`);
      g.addColorStop(0.45, `rgba(220,80,60,${0.12 + pulse * 0.08})`);
      g.addColorStop(1, 'rgba(220,80,60,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, -r * 0.4, r * 3.4, 0, TAU); ctx.fill();
      ctx.fillStyle = '#0b1c2b'; ctx.strokeStyle = '#040d18'; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(-r, r * 0.55); ctx.quadraticCurveTo(-r * 0.55, -r * 0.25, -r * 0.32, -r * 0.9);
      ctx.lineTo(r * 0.22, -r * 0.9); ctx.quadraticCurveTo(r * 0.55, -r * 0.2, r, r * 0.55); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = `rgba(255,170,80,${0.7 + pulse * 0.3})`;
      ctx.beginPath(); ctx.ellipse(0, -r * 0.86, r * 0.25, r * 0.11, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,220,160,.22)';
      for (let k = 0; k < 3; k++) {
        const yy = -r * 1.4 - k * r * 0.75 - ((t * 18 + k * 13) % (r * 0.8));
        ctx.beginPath(); ctx.arc(Math.sin(t * 1.5 + k * 2 + it.phase) * r * 0.35, yy, r * (0.25 + k * 0.1), 0, TAU); ctx.fill();
      }
      ctx.restore();
    }

    function drawDecor(view) {
      const d = st.decor;
      if (!d) return;
      const x0 = view.x0 - 130, x1 = view.x1 + 130, y0 = view.y0 - 60, y1 = view.y1 + 200;
      const visible = (it) => it.x > x0 && it.x < x1 && it.y > y0 && it.y < y1;
      for (const it of d.items) {
        if (!visible(it)) continue;
        switch (it.type) {
          case 'patch': {
            ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(it.rot);
            ctx.fillStyle = it.tone ? `rgba(120,215,230,${it.alpha})` : `rgba(2,22,42,${it.alpha * 1.5})`;
            ctx.beginPath(); ctx.ellipse(0, 0, it.rx, it.ry, 0, 0, TAU); ctx.fill();
            ctx.restore();
            break;
          }
          case 'grass': drawGrass(it); break;
          case 'rock': drawRock(it, 1, 1); break;
          case 'kelp': drawKelp(it, 0.86, 1); break;
          case 'coral': drawCoral(it, 0.86, 1); break;
          case 'star': drawStar(it); break;
          case 'shell': drawShell(it); break;
          case 'vent': drawVent(it); break;
          case 'trenchRock': drawTrenchRock(it); break;
          case 'deepglow': drawDeepGlow(it); break;
          case 'trenchVent': drawTrenchVent(it); break;
        }
      }
      for (const it of d.border) {
        if (it.x < view.x0 - 120 || it.x > view.x1 + 120 || it.y < view.y0 - 110 || it.y > view.y1 + 190) continue;
        if (it.kind === 'coral') drawCoral(it, 0.88, 1.25);
        else if (it.kind === 'rock') {
          if (it.deep) drawTrenchRock({ x: it.x, y: it.y, r: 24 * it.s, seed: it.seed, tone: 0 });
          else drawRock({ x: it.x, y: it.y, r: 22 * it.s, seed: it.seed, tone: it.hue % 3 }, 1, 1);
        }
        else drawKelp({ x: it.x, y: it.y, h: 80, n: 3, hue: it.hue % 2, phase: it.phase, sway: 1 }, 0.8, it.s);
      }
    }

    // --- ambient reef life (decoration only; never affects gameplay) -------------

    function ambientPose(c, t, player) {
      const baseAng = c.w * t + c.groupPhase;
      let x, y, vx, vy;
      if (c.mode === 'school') {
        const cx = c.ax + Math.cos(baseAng) * c.rx;
        const cy = c.ay + Math.sin(baseAng) * c.ry;
        const swirl = t * 1.35 * (c.w >= 0 ? 1 : -1) + c.phase;
        x = cx + Math.cos(swirl) * c.slotR;
        y = cy + Math.sin(swirl * 1.27) * c.slotR * 0.7;
        vx = -Math.sin(baseAng) * c.rx * c.w;
        vy = Math.cos(baseAng) * c.ry * c.w;
      } else {
        const ang = baseAng + c.phase;
        x = c.ax + Math.cos(ang) * c.rx;
        y = c.ay + Math.sin(ang) * c.ry;
        vx = -Math.sin(ang) * c.rx * c.w;
        vy = Math.cos(ang) * c.ry * c.w;
        if (c.mode === 'float') y += Math.sin(t * 0.9 + c.bob) * 5;
      }
      // scatter softly when the player's school comes close
      const dx = x - player.x, dy = y - player.y;
      const d = Math.hypot(dx, dy) || 1;
      const fleeR = c.mode === 'school' ? 118 + player.r * 1.4 : 88 + player.r;
      let push = 0;
      if (d < fleeR) push = Math.pow(1 - d / fleeR, 1.35);
      if (push > 0) {
        const shove = (c.mode === 'school' ? 54 : 42) * push;
        x += (dx / d) * shove;
        y += (dy / d) * shove;
        vx += (dx / d) * push * 170;
        vy += (dy / d) * push * 170;
      }
      return { x, y, heading: Math.atan2(vy, vx), push };
    }

    function drawAmbientSardine(c, t) {
      const u = c.r;
      const wag = Math.sin(t * 10 + c.phase * 3.1) * 0.44;
      const line = '#09324d';
      const lw = Math.max(1.3, u * 0.3);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.save(); ctx.translate(-u, 0); ctx.rotate(wag);
      ctx.beginPath();
      ctx.moveTo(u * 0.12, 0); ctx.lineTo(-u * 0.95, -u * 0.62); ctx.lineTo(-u * 0.55, 0); ctx.lineTo(-u * 0.95, u * 0.62);
      ctx.closePath();
      ctx.fillStyle = '#4fa6cf'; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw * 0.85; ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      ctx.moveTo(-u * 0.35, -u * 0.4); ctx.quadraticCurveTo(-u * 0.05, -u * 1.02, u * 0.34, -u * 0.38);
      ctx.closePath();
      ctx.fillStyle = '#63bde3'; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw * 0.8; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(u * 1.42, 0);
      ctx.quadraticCurveTo(u * 0.55, -u * 0.68, -u * 0.9, -u * 0.2);
      ctx.lineTo(-u * 0.9, u * 0.2);
      ctx.quadraticCurveTo(u * 0.55, u * 0.68, u * 1.42, 0);
      ctx.closePath();
      const bg = ctx.createLinearGradient(0, -u * 0.65, 0, u * 0.65);
      bg.addColorStop(0, '#7ed2ef'); bg.addColorStop(0.55, '#c9f2ff'); bg.addColorStop(1, '#f7feff');
      ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
      ctx.strokeStyle = 'rgba(42,125,177,.62)'; ctx.lineWidth = Math.max(1, u * 0.24);
      ctx.beginPath(); ctx.moveTo(u * 0.95, -u * 0.03); ctx.quadraticCurveTo(u * 0.08, -u * 0.14, -u * 0.7, -u * 0.04); ctx.stroke();
      ctx.fillStyle = '#06283f'; ctx.beginPath(); ctx.arc(u * 0.74, -u * 0.12, Math.max(1.05, u * 0.2), 0, TAU); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(u * 0.8, -u * 0.19, Math.max(0.45, u * 0.07), 0, TAU); ctx.fill();
    }

    function drawAmbientBluetang(c, t) {
      const u = c.r;
      const wag = Math.sin(t * 7 + c.phase * 2.7) * 0.32;
      const line = '#05254a';
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.save(); ctx.translate(-u * 0.98, 0); ctx.rotate(wag);
      ctx.beginPath(); ctx.moveTo(u * 0.15, 0); ctx.lineTo(-u * 0.95, -u * 0.72); ctx.quadraticCurveTo(-u * 0.6, 0, -u * 0.95, u * 0.72); ctx.closePath();
      ctx.fillStyle = '#ffd83d'; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.6, u * 0.22); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#f5fbff'; ctx.beginPath(); ctx.ellipse(-u * 0.82, 0, u * 0.1, u * 0.2, 0, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-u * 0.45, -u * 0.7); ctx.quadraticCurveTo(-u * 0.1, -u * 1.2, u * 0.32, -u * 0.62); ctx.closePath();
      ctx.fillStyle = '#1e4fd8'; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.5, u * 0.2); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(0, 0, u * 1.16, u * 0.88, 0, 0, TAU);
      const bg = ctx.createLinearGradient(0, -u * 0.9, 0, u * 0.9);
      bg.addColorStop(0, '#4c86ff'); bg.addColorStop(0.55, '#2a5ff2'); bg.addColorStop(1, '#1a44c8');
      ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.8, u * 0.24); ctx.stroke();
      ctx.strokeStyle = '#0a1b58'; ctx.lineWidth = u * 0.34;
      ctx.beginPath(); ctx.moveTo(-u * 0.32, -u * 0.56); ctx.quadraticCurveTo(-u * 0.78, 0, -u * 0.32, u * 0.56); ctx.stroke();
      ctx.strokeStyle = '#2f6bff'; ctx.lineWidth = u * 0.14;
      ctx.beginPath(); ctx.moveTo(-u * 0.42, -u * 0.36); ctx.quadraticCurveTo(-u * 0.64, 0, -u * 0.42, u * 0.36); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(u * 0.15, u * 0.25, u * 0.32, u * 0.16, 0.6, 0, TAU);
      ctx.fillStyle = '#ffe14a'; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.2, u * 0.16); ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(u * 0.72, -u * 0.18, u * 0.22, 0, TAU); ctx.fill();
      ctx.fillStyle = '#06223f'; ctx.beginPath(); ctx.arc(u * 0.76, -u * 0.17, u * 0.11, 0, TAU); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(u * 0.8, -u * 0.22, u * 0.04, 0, TAU); ctx.fill();
    }

    function drawAmbientYellowtang(c, t) {
      const u = c.r;
      const wag = Math.sin(t * 7.5 + c.phase * 2.4) * 0.3;
      const line = '#5a3200';
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.save(); ctx.translate(-u * 0.98, 0); ctx.rotate(wag);
      ctx.beginPath(); ctx.moveTo(u * 0.12, 0); ctx.lineTo(-u * 0.85, -u * 0.6); ctx.lineTo(-u * 0.55, 0); ctx.lineTo(-u * 0.85, u * 0.6); ctx.closePath();
      ctx.fillStyle = '#ffd02f'; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.5, u * 0.2); ctx.stroke();
      ctx.restore();
      ctx.beginPath(); ctx.ellipse(0, 0, u * 1.08, u * 0.96, 0, 0, TAU);
      const bg = ctx.createLinearGradient(0, -u, 0, u);
      bg.addColorStop(0, '#fff27a'); bg.addColorStop(0.55, '#ffe03b'); bg.addColorStop(1, '#f6c11a');
      ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.8, u * 0.23); ctx.stroke();
      ctx.fillStyle = '#fffbe8'; ctx.beginPath(); ctx.ellipse(-u * 0.88, 0, u * 0.08, u * 0.2, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.45)'; ctx.beginPath(); ctx.ellipse(-u * 0.05, -u * 0.5, u * 0.55, u * 0.18, -0.1, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(210,150,0,.32)'; ctx.lineWidth = Math.max(0.8, u * 0.07);
      for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.moveTo(k * u * 0.3, -u * 0.68); ctx.quadraticCurveTo(k * u * 0.36, 0, k * u * 0.3, u * 0.68); ctx.stroke(); }
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(u * 0.62, -u * 0.15, u * 0.2, 0, TAU); ctx.fill();
      ctx.fillStyle = '#3a2200'; ctx.beginPath(); ctx.arc(u * 0.66, -u * 0.14, u * 0.1, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(u * 0.69, -u * 0.19, u * 0.035, 0, TAU); ctx.fill();
    }

    function drawAmbientAngelfish(c, t) {
      const u = c.r;
      const wag = Math.sin(t * 5.2 + c.phase * 2) * 0.25;
      const line = '#062b47';
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.fillStyle = '#ffcf4a'; ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.6, u * 0.19);
      ctx.beginPath(); ctx.moveTo(-u * 0.15, -u * 0.72); ctx.quadraticCurveTo(u * 0.12, -u * 1.52, -u * 0.72, -u * 1.28); ctx.quadraticCurveTo(-u * 0.5, -u * 0.9, -u * 0.58, -u * 0.45); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-u * 0.15, u * 0.72); ctx.quadraticCurveTo(u * 0.12, u * 1.52, -u * 0.72, u * 1.28); ctx.quadraticCurveTo(-u * 0.5, u * 0.9, -u * 0.58, u * 0.45); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.save(); ctx.translate(-u * 0.82, 0); ctx.rotate(wag);
      ctx.beginPath(); ctx.moveTo(u * 0.15, 0); ctx.lineTo(-u * 0.75, -u * 0.58); ctx.lineTo(-u * 0.48, 0); ctx.lineTo(-u * 0.75, u * 0.58); ctx.closePath();
      ctx.fillStyle = '#6fc0ea'; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.4, u * 0.18); ctx.stroke();
      ctx.restore();
      const body = () => {
        ctx.beginPath();
        ctx.moveTo(u * 0.92, 0);
        ctx.quadraticCurveTo(u * 0.5, -u * 0.86, -u * 0.1, -u * 0.9);
        ctx.quadraticCurveTo(-u * 0.68, -u * 0.82, -u * 0.62, 0);
        ctx.quadraticCurveTo(-u * 0.68, u * 0.82, -u * 0.1, u * 0.9);
        ctx.quadraticCurveTo(u * 0.5, u * 0.86, u * 0.92, 0);
        ctx.closePath();
      };
      body();
      const bg = ctx.createLinearGradient(0, -u * 0.9, 0, u * 0.9);
      bg.addColorStop(0, '#fff3a6'); bg.addColorStop(0.5, '#ffd45c'); bg.addColorStop(1, '#f4a92c');
      ctx.fillStyle = bg; ctx.fill();
      ctx.save(); body(); ctx.clip();
      for (let k = 0; k < 4; k++) {
        const x0 = -u * 0.48 + k * u * 0.34;
        ctx.fillStyle = k % 2 === 0 ? 'rgba(47,107,255,.85)' : 'rgba(8,38,77,.82)';
        ctx.beginPath(); ctx.moveTo(x0 + u * 0.14, -u * 1.1); ctx.quadraticCurveTo(x0 - u * 0.06, 0, x0 + u * 0.14, u * 1.1); ctx.lineTo(x0 - u * 0.06, u * 1.1); ctx.quadraticCurveTo(x0 - u * 0.26, 0, x0 - u * 0.06, -u * 1.1); ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = 'rgba(79,169,255,.35)'; ctx.beginPath(); ctx.ellipse(u * 0.4, -u * 0.35, u * 0.35, u * 0.28, -0.3, 0, TAU); ctx.fill();
      ctx.restore();
      body(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.9, u * 0.22); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(u * 0.55, -u * 0.2, u * 0.2, 0, TAU); ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1, u * 0.08); ctx.stroke();
      ctx.fillStyle = '#06233f'; ctx.beginPath(); ctx.arc(u * 0.59, -u * 0.19, u * 0.1, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(u * 0.62, -u * 0.24, u * 0.035, 0, TAU); ctx.fill();
    }

    function drawAmbientButterflyfish(c, t) {
      const u = c.r;
      const wag = Math.sin(t * 8.5 + c.phase * 2.2) * 0.33;
      const line = '#1a2e3f';
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.save(); ctx.translate(-u * 0.9, 0); ctx.rotate(wag);
      ctx.beginPath(); ctx.moveTo(u * 0.14, 0); ctx.lineTo(-u * 0.78, -u * 0.55); ctx.quadraticCurveTo(-u * 0.45, 0, -u * 0.78, u * 0.55); ctx.closePath();
      ctx.fillStyle = '#ff9f3d'; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.4, u * 0.2); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#ffe27a'; ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.3, u * 0.18);
      ctx.beginPath(); ctx.moveTo(-u * 0.25, -u * 0.62); ctx.quadraticCurveTo(0, -u * 1.05, u * 0.25, -u * 0.6); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-u * 0.25, u * 0.62); ctx.quadraticCurveTo(0, u * 1.05, u * 0.25, u * 0.6); ctx.closePath(); ctx.fill(); ctx.stroke();
      const body = () => { ctx.beginPath(); ctx.ellipse(0, 0, u * 1.02, u * 0.86, 0, 0, TAU); };
      body();
      const bg = ctx.createLinearGradient(0, -u * 0.8, 0, u * 0.8);
      bg.addColorStop(0, '#fffdf0'); bg.addColorStop(0.58, '#fff4c7'); bg.addColorStop(1, '#ffe16a');
      ctx.fillStyle = bg; ctx.fill();
      ctx.save(); body(); ctx.clip();
      ctx.fillStyle = 'rgba(255,214,61,.85)'; ctx.fillRect(-u * 1.1, -u, u * 0.85, u * 2);
      ctx.fillStyle = '#13283d';
      ctx.beginPath(); ctx.moveTo(u * 0.28, -u * 1.1); ctx.quadraticCurveTo(u * 0.12, 0, u * 0.28, u * 1.1); ctx.lineTo(u * 0.52, u * 1.1); ctx.quadraticCurveTo(u * 0.38, 0, u * 0.52, -u * 1.1); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(19,40,61,.8)'; ctx.lineWidth = u * 0.16;
      ctx.beginPath(); ctx.arc(-u * 0.55, 0, u * 0.52, -1.0, 1.0); ctx.stroke();
      ctx.restore();
      body(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.8, u * 0.22); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(u * 0.44, -u * 0.15, u * 0.19, 0, TAU); ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1, u * 0.07); ctx.stroke();
      ctx.fillStyle = '#0a2137'; ctx.beginPath(); ctx.arc(u * 0.47, -u * 0.14, u * 0.09, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(u * 0.5, -u * 0.19, u * 0.035, 0, TAU); ctx.fill();
    }

    function drawAmbientSeahorse(c, t) {
      const u = c.r;
      const line = '#4a2410';
      const sway = Math.sin(t * 1.6 + c.bob) * 0.06;
      ctx.save();
      ctx.rotate(sway);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      const tail = () => {
        ctx.beginPath();
        ctx.moveTo(0.08 * u, 0.35 * u);
        ctx.bezierCurveTo(0.55 * u, 0.85 * u, -0.05 * u, 1.35 * u, -0.38 * u, 1.05 * u);
        ctx.bezierCurveTo(-0.62 * u, 0.82 * u, -0.45 * u, 0.55 * u, -0.28 * u, 0.7 * u);
      };
      ctx.strokeStyle = line; ctx.lineWidth = u * 0.62; tail(); ctx.stroke();
      ctx.strokeStyle = '#ff9d4d'; ctx.lineWidth = u * 0.38; tail(); ctx.stroke();
      const fin = Math.sin(t * 7 + c.bob) * 0.22;
      ctx.save(); ctx.translate(-0.3 * u, 0.02 * u); ctx.rotate(-0.25 + fin);
      ctx.beginPath(); ctx.moveTo(0, -u * 0.32); ctx.quadraticCurveTo(-u * 0.75, -u * 0.42, -u * 0.58, 0); ctx.quadraticCurveTo(-u * 0.75, u * 0.42, 0, u * 0.32); ctx.closePath();
      ctx.fillStyle = '#ffe27a'; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.2, u * 0.14); ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      ctx.moveTo(0.16 * u, -0.72 * u);
      ctx.bezierCurveTo(0.62 * u, -0.42 * u, 0.48 * u, 0.05 * u, 0.18 * u, 0.4 * u);
      ctx.strokeStyle = line; ctx.lineWidth = u * 0.86; ctx.stroke();
      ctx.strokeStyle = '#ffb057'; ctx.lineWidth = u * 0.58; ctx.stroke();
      ctx.strokeStyle = 'rgba(255,232,170,.75)'; ctx.lineWidth = u * 0.2;
      ctx.beginPath(); ctx.moveTo(0.38 * u, -0.22 * u); ctx.quadraticCurveTo(0.4 * u, 0.05 * u, 0.22 * u, 0.28 * u); ctx.stroke();
      ctx.save(); ctx.translate(0.12 * u, -0.9 * u);
      ctx.fillStyle = '#ffb057'; ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.5, u * 0.17);
      ctx.beginPath(); ctx.ellipse(0, 0, u * 0.42, u * 0.38, 0, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(u * 0.24, -u * 0.16);
      ctx.quadraticCurveTo(u * 0.85, -u * 0.15, u * 0.9, u * 0.02);
      ctx.quadraticCurveTo(u * 0.6, u * 0.2, u * 0.26, u * 0.12);
      ctx.closePath(); ctx.fillStyle = '#ffc16e'; ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffcf75';
      ctx.beginPath(); ctx.moveTo(-u * 0.3, -u * 0.28); ctx.lineTo(-u * 0.42, -u * 0.62); ctx.lineTo(-u * 0.12, -u * 0.36); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-u * 0.06, -u * 0.36); ctx.lineTo(-u * 0.02, -u * 0.68); ctx.lineTo(u * 0.14, -u * 0.34); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(u * 0.12, -u * 0.06, u * 0.16, 0, TAU); ctx.fill();
      ctx.fillStyle = '#3a1c08'; ctx.beginPath(); ctx.arc(u * 0.16, -u * 0.05, u * 0.085, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(u * 0.19, -u * 0.09, u * 0.03, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,120,120,.45)'; ctx.beginPath(); ctx.arc(-u * 0.02, u * 0.1, u * 0.12, 0, TAU); ctx.fill();
      ctx.restore();
      ctx.restore();
    }

    function drawAmbientManta(c, t) {
      const u = c.r;
      const line = '#052b48';
      const flap = Math.sin(t * 1.5 + c.bob) * 0.3;
      const tip = u * (2.2 + flap);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.5, u * 0.1);
      ctx.beginPath(); ctx.moveTo(-u * 0.85, 0);
      ctx.quadraticCurveTo(-u * 1.7, Math.sin(t * 2.4 + c.bob) * u * 0.22, -u * 2.6, Math.sin(t * 2.0 + c.bob) * u * 0.32);
      ctx.stroke();
      const path = () => {
        ctx.beginPath();
        ctx.moveTo(u * 1.32, 0);
        ctx.quadraticCurveTo(u * 0.85, -u * 0.62, u * 0.2, -tip);
        ctx.quadraticCurveTo(-u * 0.35, -u * 1.3, -u * 0.92, -u * 0.36);
        ctx.quadraticCurveTo(-u * 0.55, -u * 0.12, -u * 0.86, 0);
        ctx.quadraticCurveTo(-u * 0.55, u * 0.12, -u * 0.92, u * 0.36);
        ctx.quadraticCurveTo(-u * 0.35, u * 1.3, u * 0.2, tip);
        ctx.quadraticCurveTo(u * 0.85, u * 0.62, u * 1.32, 0);
        ctx.closePath();
      };
      path();
      const bg = ctx.createLinearGradient(u * 1.2, 0, -u * 0.9, 0);
      bg.addColorStop(0, '#3c82c8'); bg.addColorStop(0.5, '#2a64a5'); bg.addColorStop(1, '#1c4a82');
      ctx.fillStyle = bg; ctx.fill();
      ctx.save(); path(); ctx.clip();
      ctx.fillStyle = 'rgba(150,215,245,.55)';
      ctx.beginPath(); ctx.ellipse(u * 0.42, -u * 0.55, u * 0.36, u * 0.16, -0.55, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(u * 0.42, u * 0.55, u * 0.36, u * 0.16, 0.55, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.12)';
      ctx.beginPath(); ctx.ellipse(0, 0, u * 0.7, u * 0.32, 0, 0, TAU); ctx.fill();
      ctx.restore();
      path(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(2.2, u * 0.17); ctx.stroke();
      ctx.fillStyle = '#1f578f'; ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.3, u * 0.1);
      ctx.beginPath(); ctx.ellipse(u * 1.14, -u * 0.24, u * 0.24, u * 0.11, 0.55, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(u * 1.14, u * 0.24, u * 0.24, u * 0.11, -0.55, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#06243d';
      ctx.beginPath(); ctx.arc(u * 0.78, -u * 0.42, u * 0.08, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(u * 0.78, u * 0.42, u * 0.08, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.8)';
      ctx.beginPath(); ctx.arc(u * 0.8, -u * 0.45, u * 0.03, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(u * 0.8, u * 0.39, u * 0.03, 0, TAU); ctx.fill();
    }

    function drawAmbientJelly(c, t) {
      const u = c.r;
      const hue = c.hue % 3;
      const bellCol = ['#ff9ad5', '#c7a4ff', '#7fe3ff'][hue];
      const rimCol = ['#ffd0ec', '#e7d8ff', '#c8f4ff'][hue];
      const line = '#33234f';
      const pulse = 1 + Math.sin(t * 2.3 + c.bob) * 0.08;
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (let k = 0; k < 4; k++) {
        const bx = (k - 1.5) * u * 0.34;
        const wig = Math.sin(t * 3.2 + c.bob + k * 1.7) * u * 0.28;
        ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.4, u * 0.2);
        ctx.beginPath(); ctx.moveTo(bx * 0.75, u * 0.05); ctx.quadraticCurveTo(bx + wig, u * 0.85, bx * 0.8 + wig * 0.6, u * 1.75); ctx.stroke();
        ctx.strokeStyle = rimCol; ctx.lineWidth = Math.max(0.7, u * 0.09);
        ctx.beginPath(); ctx.moveTo(bx * 0.75, u * 0.05); ctx.quadraticCurveTo(bx + wig, u * 0.85, bx * 0.8 + wig * 0.6, u * 1.75); ctx.stroke();
      }
      ctx.save(); ctx.scale(pulse, 2 - pulse);
      const bell = () => {
        ctx.beginPath();
        ctx.moveTo(-u * 1.0, u * 0.05);
        ctx.bezierCurveTo(-u * 1.05, -u * 0.95, -u * 0.5, -u * 1.25, 0, -u * 1.25);
        ctx.bezierCurveTo(u * 0.5, -u * 1.25, u * 1.05, -u * 0.95, u * 1.0, u * 0.05);
        ctx.quadraticCurveTo(u * 0.7, u * 0.32, u * 0.4, u * 0.05);
        ctx.quadraticCurveTo(u * 0.1, u * 0.32, -u * 0.2, u * 0.05);
        ctx.quadraticCurveTo(-u * 0.6, u * 0.32, -u * 1.0, u * 0.05);
        ctx.closePath();
      };
      bell();
      const bg = ctx.createLinearGradient(0, -u * 1.2, 0, u * 0.3);
      bg.addColorStop(0, rimCol); bg.addColorStop(0.55, bellCol); bg.addColorStop(1, bellCol);
      ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = Math.max(1.7, u * 0.16); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.beginPath(); ctx.ellipse(-u * 0.38, -u * 0.68, u * 0.24, u * 0.14, -0.55, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.4)';
      ctx.beginPath(); ctx.arc(u * 0.28, -u * 0.62, u * 0.11, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(u * 0.52, -u * 0.28, u * 0.08, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(-u * 0.22, -u * 0.24, u * 0.08, 0, TAU); ctx.fill();
      ctx.fillStyle = '#3a2356';
      ctx.beginPath(); ctx.arc(-u * 0.24, -u * 0.35, u * 0.07, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(u * 0.24, -u * 0.35, u * 0.07, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,120,150,.35)';
      ctx.beginPath(); ctx.arc(-u * 0.47, -u * 0.18, u * 0.1, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(u * 0.47, -u * 0.18, u * 0.1, 0, TAU); ctx.fill();
      ctx.restore();
    }

    function drawAmbientLife(game, view) {
      const d = st.decor;
      if (!d || !d.ambient) return;
      const t = st.clock;
      const p = game.player;
      for (const c of d.ambient) {
        const pose = ambientPose(c, t, p);
        const pad = c.r * (c.species === 'manta' ? 3.6 : c.species === 'seahorse' ? 2.6 : 2.8) + 26;
        if (pose.x < view.x0 - pad || pose.x > view.x1 + pad || pose.y < view.y0 - pad || pose.y > view.y1 + pad) continue;
        ctx.save();
        ctx.translate(pose.x, pose.y);
        ctx.globalAlpha = 0.94;
        if (c.species === 'seahorse') {
          ctx.scale(c.flip, 1);
          drawAmbientSeahorse(c, t);
        } else if (c.species === 'jelly') {
          drawAmbientJelly(c, t);
        } else {
          ctx.rotate(pose.heading);
          if (c.species === 'sardine') drawAmbientSardine(c, t);
          else if (c.species === 'bluetang') drawAmbientBluetang(c, t);
          else if (c.species === 'yellowtang') drawAmbientYellowtang(c, t);
          else if (c.species === 'angelfish') drawAmbientAngelfish(c, t);
          else if (c.species === 'butterflyfish') drawAmbientButterflyfish(c, t);
          else if (c.species === 'manta') drawAmbientManta(c, t);
        }
        ctx.restore();
      }
    }

    function ambientSummary() {
      const d = st.decor;
      if (!d || !d.ambient) return { total: 0, groups: 0, species: {} };
      const species = {};
      const groups = new Set();
      for (const c of d.ambient) { species[c.species] = (species[c.species] || 0) + 1; groups.add(c.groupId); }
      return { total: d.ambient.length, groups: groups.size, species };
    }

    // ---------------------------------------------------------------------------
    // Visual effects
    // ---------------------------------------------------------------------------

    function shake(amount) {
      if (st.reducedMotion) return;
      st.shake = Math.min(16, Math.max(st.shake, amount));
    }

    function addRing(x, y, r0, r1, color, life, width) {
      st.rings.push({ x, y, r0, r1, color, life, maxLife: life, width });
      if (st.rings.length > 70) st.rings.shift();
    }

    function mergeableText(a, b) {
      const ma = /^([+-]?)(\d+)( XP)?$/.exec(a);
      const mb = /^([+-]?)(\d+)( XP)?$/.exec(b);
      if (!ma || !mb || ma[3] !== mb[3]) return null;
      if (ma[1] && mb[1] && ma[1] !== mb[1]) return null;
      return (ma[1] || mb[1] || '') + (Number(ma[2]) + Number(mb[2])) + (ma[3] || '');
    }

    function addText(x, y, text, color, o) {
      o = o || {};
      const life = o.life || 0.85;
      // merge rapid same-coloured numbers in the same spot so bursts do not stack into unreadable piles
      for (let i = st.texts.length - 1; i >= 0; i--) {
        const t = st.texts[i];
        if (t.color !== color || t.maxLife - t.life > 0.22) continue;
        if (Math.abs(t.x - x) > 36 || Math.abs(t.y - y) > 28) continue;
        const merged = mergeableText(t.text, text);
        if (!merged) continue;
        t.text = merged;
        t.x = x + (rnd() - 0.5) * 6;
        t.y = Math.min(t.y, y);
        t.life = life;
        t.maxLife = life;
        t.vy = o.vy === undefined ? -34 : o.vy;
        t.size = Math.min(22, Math.max(t.size, o.size || 13) + 1);
        return;
      }
      st.texts.push({
        x: x + (rnd() - 0.5) * 10, y, text, color,
        life, maxLife: life,
        vy: o.vy === undefined ? -34 : o.vy, size: o.size || 13,
      });
      if (st.texts.length > 44) st.texts.shift();
    }

    function addParticles(x, y, n, color, o) {
      o = o || {};
      if (st.reducedMotion) n = Math.ceil(n * 0.3);
      for (let i = 0; i < n; i++) {
        const a = rnd() * TAU;
        const sp = (o.speed || 70) * (0.3 + rnd() * 0.85);
        const life = (o.life || 0.5) * (0.7 + rnd() * 0.6);
        st.particles.push({
          x, y,
          vx: Math.cos(a) * sp + (o.vx || 0),
          vy: Math.sin(a) * sp + (o.vy || 0),
          life, maxLife: life,
          size: (o.size || 2.5) * (0.65 + rnd() * 0.7),
          color, drag: o.drag === undefined ? 2.4 : o.drag, grav: o.grav === undefined ? -18 : o.grav,
        });
      }
      if (st.particles.length > 520) st.particles.splice(0, st.particles.length - 520);
    }

    function addBubbles(x, y, n, spread) {
      if (st.reducedMotion) n = Math.ceil(n * 0.5);
      spread = spread || 16;
      for (let i = 0; i < n; i++) {
        const life = 1.0 + rnd() * 1.2;
        st.bubbles.push({
          x: x + (rnd() - 0.5) * spread * 2, y: y + (rnd() - 0.5) * spread,
          vx: (rnd() - 0.5) * 14, vy: -(22 + rnd() * 34),
          r: 1.6 + rnd() * 2.8, life, maxLife: life, phase: rnd() * TAU,
        });
      }
      if (st.bubbles.length > 150) st.bubbles.splice(0, st.bubbles.length - 150);
    }

    function onEvent(ev, game) {
      const p = game.player;
      switch (ev.type) {
        case 'eat': {
          const col = FOOD_COLORS[ev.key] || '#9fefff';
          const big = ev.key === 'golden' || ev.key === 'mote' || ev.key === 'meat' || ev.key === 'fruit';
          const fruit = ev.key === 'fruit';
          addParticles(ev.x, ev.y, ev.key === 'meat' ? 10 : fruit ? 8 : big ? 7 : 3, col, { speed: ev.key === 'meat' ? 70 : 46, life: 0.42, size: 2.2 });
          if (fruit) addParticles(ev.x, ev.y, 4, '#7dff9a', { speed: 60, life: 0.45, size: 2.2 });
          if (ev.by === 'player' || ev.key !== 'plankton') {
            addText(ev.x, ev.y - 10, '+' + ev.xp, col, { size: ev.key === 'meat' ? 17 : fruit ? 15 : ev.key === 'golden' ? 14 : big ? 12 : 11, life: ev.key === 'meat' ? 0.85 : fruit ? 0.75 : 0.6, vy: -34 });
          }
          if (big) addRing(ev.x, ev.y, 5, ev.key === 'meat' ? 40 : 30, rgba(col, 0.75), 0.32, 2);
          break;
        }
        case 'hit': {
          const poison = ev.cause === 'poison';
          const col = ev.pierce ? '#ffd0f0' : ev.dive ? '#ffe066' : poison ? '#8dff9a' : ev.cause === 'pulse' ? '#bfe8ff' : ev.cause === 'thorns' ? '#ffd166' : ev.cause === 'boost' ? '#fff0b8' : '#ffffff';
          const big = ev.pierce || ev.dive || ev.cause === 'boost';
          addParticles(ev.x, ev.y, poison ? 2 : big ? 6 : 3, poison ? '#8dff9a' : '#ffd9c8', { speed: big ? 100 : 66, life: 0.34, size: 2 });
          addText(ev.x, ev.y - 14, String(ev.dmg), col, { size: big ? 17 : poison ? 11 : ev.cause === 'bite' ? 14 : 12, life: poison ? 0.5 : 0.62, vy: -40 });
          addRing(ev.x, ev.y, 3, 14 + Math.min(12, ev.dmg * 0.25), 'rgba(255,240,220,.55)', 0.18, 2);
          break;
        }
        case 'botDied': {
          const hcol = HOSTILE_COLORS[ev.species] || '#ff9a4d';
          addParticles(ev.x, ev.y, 14, hcol, { speed: 135, life: 0.6, size: 3 });
          addParticles(ev.x, ev.y, 6, '#fff1d6', { speed: 82, life: 0.5, size: 2.4 });
          addBubbles(ev.x, ev.y, 5, 20);
          addRing(ev.x, ev.y, 8, 46, 'rgba(255,214,150,.7)', 0.35, 2.5);
          addText(ev.x, ev.y - 26, '+' + ev.xp + ' XP', '#ffe48a', { size: 13, life: 0.9, vy: -36 });
          if (ev.healed > 0) addText(ev.x, ev.y - 42, '+' + ev.healed, '#7dffb2', { size: 12, life: 0.8, vy: -30 });
          shake(ev.by === 'player' ? 3 : 1.5);
          break;
        }
        case 'alliesLost': {
          addRing(ev.x, ev.y, p.r * 0.8, p.r * 4.2, 'rgba(180,225,255,.75)', 0.55, 3);
          addParticles(ev.x, ev.y, 18, '#9fe0ff', { speed: 150, life: 0.75, size: 2.8 });
          addBubbles(ev.x, ev.y, 8, p.r * 1.2);
          addText(ev.x, ev.y - p.r - 48, 'HELPERS SCATTER!', '#bfe8ff', { size: 15, life: 1.2, vy: -26 });
          break;
        }
        case 'botSting': {
          addRing(ev.x, ev.y, ev.r * 0.25, ev.r, 'rgba(255,150,230,.8)', 0.4, 3.5);
          addParticles(ev.x, ev.y, 8, '#ff9ad8', { speed: 110, life: 0.45, size: 2.4 });
          break;
        }
        case 'lunge': {
          addRing(ev.x, ev.y, 5, 30, 'rgba(255,140,120,.75)', 0.3, 2.5);
          addParticles(ev.x, ev.y, 5, '#ff9c82', { speed: 90, life: 0.35, size: 2.2 });
          break;
        }
        case 'bite':
          addRing(ev.x, ev.y, 2, ev.dive ? 28 : ev.by === 'player' ? 18 : 13, ev.dive ? 'rgba(255,224,102,.8)' : 'rgba(255,250,235,.5)', ev.dive ? 0.22 : 0.16, ev.dive ? 3 : 2);
          break;
        case 'hurt': {
          const isP = ev.target === 'player';
          addParticles(ev.x, ev.y, isP ? 7 : 4, '#ff8577', { speed: 92, life: 0.44, size: 2.6 });
          addText(ev.x, ev.y - 16, '-' + ev.dmg, isP ? '#ff6b6b' : '#ffb0a8', { size: isP ? 16 : 13, life: 0.8, vy: -42 });
          shake(isP ? 6 : 2.5);
          break;
        }
        case 'allyDied':
          addRing(ev.x, ev.y, 6, 40, 'rgba(120,230,255,.7)', 0.4, 2.5);
          addParticles(ev.x, ev.y, 10, '#8fe8ff', { speed: 100, life: 0.6, size: 2.6 });
          addBubbles(ev.x, ev.y, 4, 16);
          break;
        case 'spark': {
          addRing(p.x, p.y, p.r, p.r * 3.3, 'rgba(255,224,120,.85)', 0.55, 3);
          addRing(p.x, p.y, p.r * 0.5, p.r * 2.2, 'rgba(255,255,255,.6)', 0.4, 2);
          addParticles(p.x, p.y, 14, '#ffe48a', { speed: 120, life: 0.7, size: 2.8 });
          addText(p.x, p.y - p.r - 28, ev.count > 1 ? 'SPARKS!' : 'SPARK!', '#ffe48a', { size: 17, life: 1.1, vy: -30 });
          shake(2);
          break;
        }
        case 'evolve': {
          const col = STAGE_COLORS[ev.stage] || '#9fefff';
          addRing(p.x, p.y, p.r * 0.6, p.r * 4.6, 'rgba(150,240,255,.9)', 0.75, 4);
          addRing(p.x, p.y, p.r * 0.3, p.r * 3.0, rgba(col, 0.9), 0.55, 3);
          addParticles(p.x, p.y, 30, col, { speed: 190, life: 0.9, size: 3.2 });
          addParticles(p.x, p.y, 16, '#ffffff', { speed: 130, life: 0.7, size: 2.2 });
          addBubbles(p.x, p.y, 12, p.r * 1.6);
          addText(p.x, p.y - p.r - 32, String(ev.name).toUpperCase() + '!', '#ffffff', { size: 20, life: 1.3, vy: -24 });
          shake(8);
          break;
        }
        case 'clone':
          addRing(ev.x, ev.y, 4, p.r * 3, 'rgba(140,240,255,.8)', 0.45, 2.5);
          addParticles(ev.x, ev.y, 12, '#9fefff', { speed: 110, life: 0.6, size: 2.6 });
          addBubbles(ev.x, ev.y, 5, 14);
          addText(ev.x, ev.y - p.r - 20, '+1', '#bff4ff', { size: 15, life: 0.8, vy: -34 });
          break;
        case 'orb': {
          addRing(ev.x, ev.y, 8, 90, 'rgba(150,245,255,.95)', 0.8, 4.5);
          addRing(ev.x, ev.y, 4, 55, 'rgba(255,240,160,.9)', 0.6, 3.5);
          addParticles(ev.x, ev.y, 26, '#bff8ff', { speed: 190, life: 0.9, size: 3.2 });
          addParticles(ev.x, ev.y, 14, '#fff0a0', { speed: 140, life: 0.8, size: 2.6 });
          addText(ev.x, ev.y - 34, 'GLOWING ORB!', '#bff8ff', { size: 20, life: 1.4, vy: -24 });
          addText(ev.x, ev.y - 12, 'Multiply slot ' + ev.slots, '#fff0a0', { size: 14, life: 1.2, vy: -28 });
          shake(6);
          break;
        }
        case 'zoneRetract':
          addRing(ev.x, ev.y, 8, 80, 'rgba(255,180,120,.8)', 0.55, 3.5);
          addParticles(ev.x, ev.y, 12, '#c9a48b', { speed: 70, life: 0.6, size: 2.6, grav: -8 });
          break;
        case 'botEat':
          addParticles(ev.x, ev.y, 4, FOOD_COLORS[ev.key] || '#9fefff', { speed: 34, life: 0.35, size: 1.8 });
          break;
        case 'pulse': {
          if (ev.kind === 'zap') {
            const len = ev.by === 'player' ? 1 : 0.55;
            addRing(ev.x, ev.y, ev.r * 0.3, ev.r * 1.04, `rgba(255,236,90,${(0.85 * len).toFixed(2)})`, 0.42, 4.5);
            addRing(ev.x, ev.y, ev.r * 0.2, ev.r * 0.84, `rgba(190,240,255,${(0.55 * len).toFixed(2)})`, 0.32, 3);
            // crackling bolts around the ring
            for (let k = 0; k < 6; k++) {
              const a = (k / 6) * TAU + st.clock * 3 + ev.x;
              const r0 = ev.r * 0.45, r1 = ev.r * 0.98;
              const sx = ev.x + Math.cos(a) * r0, sy = ev.y + Math.sin(a) * r0;
              const ex = ev.x + Math.cos(a) * r1, ey = ev.y + Math.sin(a) * r1;
              ctx.strokeStyle = `rgba(255,236,90,${(0.85 * len).toFixed(2)})`;
              ctx.lineWidth = 3.2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
              ctx.beginPath();
              ctx.moveTo(sx, sy);
              ctx.lineTo(sx + (ex - sx) * 0.4 + Math.cos(a + 1.6) * 9, sy + (ey - sy) * 0.4 + Math.sin(a + 1.6) * 9);
              ctx.lineTo(sx + (ex - sx) * 0.72 - Math.cos(a + 1.6) * 7, sy + (ey - sy) * 0.72 - Math.sin(a + 1.6) * 7);
              ctx.lineTo(ex, ey);
              ctx.stroke();
            }
            addParticles(ev.x, ev.y, 8, '#ffe64d', { speed: 150, life: 0.4, size: 2.4 });
            shake(2);
            break;
          }
          const echo = ev.kind === 'echo';
          const col = echo ? 'rgba(170,225,255,.8)' : 'rgba(255,232,170,.82)';
          const len = ev.by === 'player' ? 1 : 0.55;
          addRing(ev.x, ev.y, ev.r * 0.3, ev.r * 1.04, col.replace(/[\d.]+\)$/, (0.8 * len).toFixed(2) + ')'), 0.5, 4);
          addRing(ev.x, ev.y, ev.r * 0.2, ev.r * 0.82, col.replace(/[\d.]+\)$/, (0.45 * len).toFixed(2) + ')'), 0.38, 3);
          addBubbles(ev.x, ev.y, echo ? 5 : 8, ev.r * 0.5);
          shake(1.2);
          break;
        }
        case 'hide':
          addRing(ev.x, ev.y, p.r * 0.8, p.r * 2.6, 'rgba(150,255,225,.8)', 0.5, 3);
          addBubbles(ev.x, ev.y, 8, p.r * 1.2);
          break;
        case 'unhide':
          addRing(ev.x, ev.y, p.r * 0.6, p.r * 2.0, 'rgba(150,240,255,.6)', 0.35, 2.5);
          addBubbles(ev.x, ev.y, 5, p.r);
          break;
        case 'boost': {
          const col = ev.ambush ? '#ffe48a' : '#bff2ff';
          addParticles(ev.x, ev.y, ev.ambush ? 18 : 12, col, {
            speed: 120, life: 0.5, size: 2.8, vx: -ev.dirX * 170, vy: -ev.dirY * 170, drag: 2.2,
          });
          addBubbles(ev.x, ev.y, ev.ambush ? 8 : 5, p.r * 0.8);
          addRing(ev.x, ev.y, p.r * 0.5, p.r * (ev.ambush ? 3.6 : 2.6), ev.ambush ? 'rgba(255,228,138,.9)' : 'rgba(160,240,255,.7)', ev.ambush ? 0.5 : 0.36, ev.ambush ? 3.5 : 2.5);
          if (ev.ambush) {
            addText(ev.x, ev.y - p.r - 30, ev.hits > 0 ? 'AMBUSH!' : 'BREAK COVER!', '#ffe48a', { size: 19, life: 1.0, vy: -26 });
          } else if (ev.pierce) {
            // extra reach streak in the dash direction for the narwhal's tusk
            const ex = ev.x + ev.dirX * p.r * 3.2, ey = ev.y + ev.dirY * p.r * 3.2;
            ctx.save();
            ctx.lineCap = 'round';
            ctx.strokeStyle = 'rgba(255,208,240,.85)'; ctx.lineWidth = 6;
            ctx.beginPath(); ctx.moveTo(ev.x + ev.dirX * p.r * 0.6, ev.y + ev.dirY * p.r * 0.6); ctx.lineTo(ex, ey); ctx.stroke();
            ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 2.4;
            ctx.beginPath(); ctx.moveTo(ev.x + ev.dirX * p.r * 0.6, ev.y + ev.dirY * p.r * 0.6); ctx.lineTo(ex, ey); ctx.stroke();
            ctx.restore();
            addText(ev.x + ev.dirX * p.r, ev.y - p.r - 30, ev.hits > 0 ? 'PIERCE!' : 'TUSK DASH!', '#ffd0f0', { size: 20, life: 1.0, vy: -26 });
            addRing(ex, ey, 4, p.r * 1.2, 'rgba(255,208,240,.8)', 0.3, 3);
          } else if (ev.dive && ev.hits > 0) {
            addText(ev.x, ev.y - p.r - 30, 'DIVE!', '#ffe066', { size: 19, life: 0.9, vy: -26 });
          } else if (ev.hits > 0) {
            addRing(ev.x + ev.dirX * p.r * 1.2, ev.y + ev.dirY * p.r * 1.2, 4, p.r * 1.5, 'rgba(255,250,225,.6)', 0.22, 2.5);
          }
          shake(ev.ambush || ev.pierce ? 6 : 3);
          break;
        }
        case 'breath':
          addRing(ev.x, ev.y, p.r * 0.6, p.r * 2.0, 'rgba(180,246,255,.75)', 0.45, 2.5);
          addBubbles(ev.x, ev.y, 6, p.r * 0.9);
          break;
        case 'breathLow':
          addText(ev.x, ev.y - p.r - 30, 'LOW AIR!', '#ffd166', { size: 16, life: 1.1, vy: -24 });
          addRing(ev.x, ev.y, p.r * 0.8, p.r * 2.4, 'rgba(255,209,102,.8)', 0.5, 3);
          break;
        case 'drowning':
          addText(ev.x, ev.y - p.r - 32, 'OUT OF AIR!', '#ff6b6b', { size: 19, life: 1.3, vy: -22 });
          addRing(ev.x, ev.y, p.r * 0.8, p.r * 2.8, 'rgba(255,107,107,.85)', 0.55, 3.5);
          addBubbles(ev.x, ev.y, 10, p.r * 0.8);
          shake(4);
          break;
        case 'drown':
          addParticles(ev.x, ev.y, 5, '#ff9a8a', { speed: 80, life: 0.45, size: 2.4 });
          addText(ev.x, ev.y - 18, '-' + ev.dmg, '#ff7b7b', { size: 15, life: 0.8, vy: -40 });
          addRing(ev.x, ev.y, p.r * 0.7, p.r * 1.9, 'rgba(255,120,120,.6)', 0.3, 2.5);
          shake(3);
          break;
        case 'meatDrop':
          addRing(ev.x, ev.y, 6, 30, 'rgba(255,160,145,.75)', 0.32, 2.5);
          addParticles(ev.x, ev.y, 7, '#ffb09a', { speed: 70, life: 0.45, size: 2.4 });
          break;
        case 'moonStart':
          addRing(p.x, p.y, p.r * 0.6, p.r * 5.5, 'rgba(255,150,90,.9)', 0.9, 4);
          addRing(p.x, p.y, p.r * 0.3, p.r * 3.4, 'rgba(255,224,160,.85)', 0.7, 3);
          addParticles(p.x, p.y, 26, '#ff9a6a', { speed: 200, life: 1.0, size: 3, drag: 1.8 });
          addParticles(p.x, p.y, 14, '#ffe2a8', { speed: 150, life: 0.9, size: 2.6, drag: 1.8 });
          addText(p.x, p.y - p.r - 42, 'BLOOD MOON!', '#ffb07a', { size: 22, life: 2.0, vy: -18 });
          shake(7);
          break;
        case 'moonEnd':
          addRing(p.x, p.y, p.r * 0.6, p.r * 3.2, 'rgba(255,190,150,.6)', 0.6, 3);
          addText(p.x, p.y - p.r - 36, 'The moon calms', '#ffe2c4', { size: 14, life: 1.4, vy: -24 });
          break;
        case 'poisoned':
          addRing(ev.x, ev.y, 6, 26, 'rgba(141,255,154,.75)', 0.35, 2.5);
          for (let k = 0; k < 4; k++) addParticles(ev.x, ev.y, 1, '#9dff8a', { speed: 42, life: 0.6, size: 2.6, grav: -70 });
          break;
        case 'stunned':
          addRing(ev.x, ev.y, 6, 30, 'rgba(255,236,90,.85)', 0.32, 3);
          addParticles(ev.x, ev.y, 6, '#ffe64d', { speed: 110, life: 0.35, size: 2.2 });
          break;
        case 'fruitGrow':
          addRing(ev.x, ev.y, 4, 22, 'rgba(255,170,150,.55)', 0.3, 2);
          break;
        case 'hideTooBig':
          addRing(ev.x, ev.y, p.r * 0.9, p.r * 2.1, 'rgba(255,210,120,.6)', 0.35, 2.5);
          break;
        case 'land':
          addParticles(ev.x, ev.y + 10, 8, '#ffe6b0', { speed: 60, life: 0.45, size: 2.4, grav: 60 });
          addRing(ev.x, ev.y, 6, p.r * 2.2, 'rgba(255,240,200,.6)', 0.35, 2.5);
          break;
        case 'sea':
          addBubbles(ev.x, ev.y, 7, p.r * 0.9);
          addRing(ev.x, ev.y, 6, p.r * 2.2, 'rgba(200,245,255,.7)', 0.35, 2.5);
          break;
        case 'alert':
          addRing(ev.x, ev.y, 6, 26, 'rgba(255,150,110,.55)', 0.35, 2);
          break;
        case 'victory': {
          addRing(p.x, p.y, p.r, p.r * 8, 'rgba(255,225,130,.9)', 1.2, 5);
          addRing(p.x, p.y, p.r * 0.5, p.r * 5, 'rgba(150,235,255,.85)', 0.9, 4);
          addParticles(p.x, p.y, 46, '#ffe48a', { speed: 260, life: 1.4, size: 3.4, drag: 1.6 });
          addParticles(p.x, p.y, 30, '#8fe8ff', { speed: 210, life: 1.3, size: 3, drag: 1.6 });
          addText(p.x, p.y - p.r - 44, 'APEX OF THE REEF', '#ffe48a', { size: 24, life: 2, vy: -20 });
          shake(10);
          break;
        }
        case 'gameover': {
          addRing(p.x, p.y, p.r, p.r * 5, 'rgba(255,110,110,.85)', 0.9, 4);
          addParticles(p.x, p.y, 26, '#ff8175', { speed: 180, life: 1.0, size: 3 });
          addBubbles(p.x, p.y, 10, p.r);
          shake(12);
          break;
        }
      }
    }

    function updateFx(dt) {
      if (dt <= 0) return;
      // particles (in-place compaction)
      let w = 0;
      for (let i = 0; i < st.particles.length; i++) {
        const pt = st.particles[i];
        pt.life -= dt;
        if (pt.life <= 0) continue;
        const drag = Math.exp(-pt.drag * dt);
        pt.vx *= drag;
        pt.vy = pt.vy * drag + pt.grav * dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        st.particles[w++] = pt;
      }
      st.particles.length = w;

      w = 0;
      for (let i = 0; i < st.rings.length; i++) {
        const r = st.rings[i];
        r.life -= dt;
        if (r.life > 0) st.rings[w++] = r;
      }
      st.rings.length = w;

      w = 0;
      for (let i = 0; i < st.texts.length; i++) {
        const t = st.texts[i];
        t.life -= dt;
        if (t.life <= 0) continue;
        t.y += t.vy * dt;
        t.vy *= Math.exp(-1.6 * dt);
        st.texts[w++] = t;
      }
      st.texts.length = w;

      w = 0;
      for (let i = 0; i < st.bubbles.length; i++) {
        const b = st.bubbles[i];
        b.life -= dt;
        if (b.life <= 0) continue;
        b.x += (b.vx + Math.sin(st.clock * 2.2 + b.phase) * 10) * dt;
        b.y += b.vy * dt;
        st.bubbles[w++] = b;
      }
      st.bubbles.length = w;

      // vents emit slow bubble streams (only near the camera to stay cheap)
      if (st.decor) {
        for (const v of st.decor.vents) {
          v.t -= dt;
          if (v.t <= 0) {
            v.t = v.rate * (0.55 + rnd() * 0.7);
            if (Math.abs(v.x - st.cam.x) < st.width / st.cam.zoom * 0.65 && Math.abs(v.y - st.cam.y) < st.height / st.cam.zoom * 0.65) {
              const life = 3.2 + rnd() * 1.5;
              st.bubbles.push({ x: v.x + (rnd() - 0.5) * v.r, y: v.y - 4, vx: (rnd() - 0.5) * 8, vy: -(24 + rnd() * 22), r: 1.6 + rnd() * 2.6, life, maxLife: life, phase: rnd() * TAU });
            }
          }
        }
      }
    }

    // ---------------------------------------------------------------------------
    // Drawing passes
    // ---------------------------------------------------------------------------

    function ensureGradients() {
      const w = st.width, h = st.height;
      if (!st.bgGrad) {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#1b84bd');
        g.addColorStop(0.5, '#126394');
        g.addColorStop(1, '#0d4a75');
        st.bgGrad = g;
      }
      if (!st.vignetteGrad) {
        const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.44, w / 2, h / 2, Math.max(w, h) * 0.82);
        g.addColorStop(0, 'rgba(1,10,20,0)');
        g.addColorStop(1, 'rgba(2,18,36,.4)');
        st.vignetteGrad = g;
      }
      if (!st.floorGrad) {
        const H = R.WORLD.height, sk = R.WORLD.skyH;
        const rf = Math.min(1, Math.max(0.05, (R.TRENCH.top - sk) / Math.max(1, H - sk)));
        const g = ctx.createLinearGradient(0, sk, 0, H);
        g.addColorStop(0, '#2aa6d4');
        g.addColorStop(rf * 0.55, '#1d88b8');
        g.addColorStop(rf * 0.92, '#156d9b');
        g.addColorStop(rf, '#0a3352');
        g.addColorStop(Math.min(1, rf + 0.14), '#041627');
        g.addColorStop(1, '#01060f');
        st.floorGrad = g;
      }
    }

    function drawCloud(x, y, s, alpha, tint) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(s, s);
      ctx.globalAlpha = alpha;
      const blob = () => {
        ctx.beginPath();
        ctx.ellipse(-36, 6, 34, 16, 0, 0, TAU);
        ctx.ellipse(0, -4, 40, 23, 0, 0, TAU);
        ctx.ellipse(38, 6, 32, 16, 0, 0, TAU);
        ctx.ellipse(6, 10, 48, 14, 0, 0, TAU);
      };
      ctx.fillStyle = tint ? 'rgba(70,10,28,.42)' : 'rgba(12,72,124,.28)';
      ctx.save(); ctx.translate(0, 6); blob(); ctx.fill(); ctx.restore();
      ctx.fillStyle = tint ? '#ffc6ba' : '#ffffff';
      blob(); ctx.fill();
      ctx.restore();
    }

    function drawBird(x, y, s, flap, red) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(s, s);
      const wy = -flap * 9;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (let pass = 0; pass < 2; pass++) {
        ctx.strokeStyle = pass === 0 ? '#05263f' : red ? '#ffe6dc' : '#ffffff';
        ctx.lineWidth = pass === 0 ? 7.5 : 4;
        ctx.beginPath();
        ctx.moveTo(-16, wy * 0.4);
        ctx.quadraticCurveTo(-8, -8 + wy, 0, 1);
        ctx.quadraticCurveTo(8, -8 + wy, 16, wy * 0.4);
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawFoam(red) {
      const W = R.WORLD.width, sk = R.WORLD.skyH, t = st.clock;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = red ? 'rgba(255,222,208,.92)' : 'rgba(255,255,255,.85)'; ctx.lineWidth = 5;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 40) {
        const u = x / W * TAU;
        const y = sk + Math.sin(u * 11 + t * 1.3) * 4 + Math.sin(u * 5 - t * 0.8) * 3;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.strokeStyle = red ? 'rgba(255,180,170,.55)' : 'rgba(180,242,255,.5)'; ctx.lineWidth = 3;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 40) {
        const u = x / W * TAU;
        const y = sk + 11 + Math.sin(u * 13 - t * 1.1 + 1.4) * 4;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    function drawBloodMoon(x, y, s, t) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(s, s);
      const halo = ctx.createRadialGradient(0, 0, 20, 0, 0, 170);
      halo.addColorStop(0, 'rgba(255,150,90,.55)');
      halo.addColorStop(0.4, 'rgba(255,110,80,.22)');
      halo.addColorStop(1, 'rgba(255,90,70,0)');
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(0, 0, 170, 0, TAU); ctx.fill();
      // chunky ink outline + glowing red-orange body
      ctx.fillStyle = '#3a120c';
      ctx.beginPath(); ctx.arc(0, 0, 62, 0, TAU); ctx.fill();
      const g = ctx.createRadialGradient(-18, -20, 6, 0, 0, 58);
      g.addColorStop(0, '#ffe6b0');
      g.addColorStop(0.45, '#ff9d5c');
      g.addColorStop(1, '#f2543f');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, 57, 0, TAU); ctx.fill();
      // craters
      ctx.fillStyle = 'rgba(150,40,30,.32)';
      for (const c of [[-20, -12, 11], [16, -22, 7], [22, 14, 12], [-12, 24, 8], [-30, 16, 5]]) {
        ctx.beginPath(); ctx.arc(c[0], c[1], c[2], 0, TAU); ctx.fill();
      }
      // glossy highlight + drifting embers
      ctx.fillStyle = 'rgba(255,245,215,.85)';
      ctx.beginPath(); ctx.ellipse(-22, -30, 11, 7, -0.6, 0, TAU); ctx.fill();
      for (let i = 0; i < 5; i++) {
        const a = t * 0.3 + i * 1.3;
        ctx.fillStyle = `rgba(255,190,110,${0.35 + 0.25 * Math.sin(t * 2 + i)})`;
        ctx.beginPath(); ctx.arc(Math.cos(a) * (92 + i * 9), Math.sin(a * 1.3) * 34, 3.2, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }

    function drawWorldFloor(view, game) {
      const W = R.WORLD.width, H = R.WORLD.height, sk = R.WORLD.skyH;
      // open sky continues far above the playfield so flying high never shows a dark edge
      if (!st.skyGrad) {
        const g = ctx.createLinearGradient(0, -340, 0, sk);
        g.addColorStop(0, '#1a63a8');
        g.addColorStop(0.52, '#2f8fd0');
        g.addColorStop(0.84, '#63c4ee');
        g.addColorStop(1, '#a8e9fb');
        st.skyGrad = g;
      }
      if (!st.skyGradRed) {
        const g = ctx.createLinearGradient(0, -340, 0, sk);
        g.addColorStop(0, '#4a0b1f');
        g.addColorStop(0.45, '#8f1830');
        g.addColorStop(0.8, '#d63a3f');
        g.addColorStop(1, '#ff8a5c');
        st.skyGradRed = g;
      }
      const mooning = !!(game && game.bloodMoon);
      ctx.fillStyle = mooning ? st.skyGradRed : st.skyGrad;
      ctx.fillRect(-900, -2200, W + 1800, 2200 + sk);
      if (mooning) {
        // crimson glow hugging the horizon
        const hg = ctx.createLinearGradient(0, sk - 150, 0, sk);
        hg.addColorStop(0, 'rgba(255,150,90,0)');
        hg.addColorStop(1, 'rgba(255,150,90,.42)');
        ctx.fillStyle = hg;
        ctx.fillRect(-900, sk - 150, W + 1800, 150);
      }

      // Seamless floor: the map loops horizontally, so the water draws edge-to-edge with no side walls.
      ctx.fillStyle = st.floorGrad;
      ctx.fillRect(-900, sk - 16, W + 1800, H - sk + 30);
      // soft depth glow along the waterline and the abyssal floor
      const tl = ctx.createLinearGradient(0, sk - 16, 0, sk + 90);
      tl.addColorStop(0, 'rgba(190,245,255,.36)');
      tl.addColorStop(1, 'rgba(190,245,255,0)');
      ctx.fillStyle = tl; ctx.fillRect(-900, sk - 16, W + 1800, 110);
      ctx.strokeStyle = 'rgba(3,22,38,.85)'; ctx.lineWidth = 9;
      ctx.beginPath(); ctx.moveTo(-900, H + 4); ctx.lineTo(W + 900, H + 4); ctx.stroke();

      // sun + clouds above the waterline
      ctx.save();
      ctx.beginPath(); ctx.rect(-900, -2200, W + 1800, 2200 + sk); ctx.clip();
      const sunX = W * 0.8, sunY = 90;
      if (!mooning && view.x0 < sunX + 250 && view.x1 > sunX - 250 && view.y0 < 360) {
        const sg = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 230);
        sg.addColorStop(0, 'rgba(255,255,225,1)');
        sg.addColorStop(0.16, 'rgba(255,246,180,.85)');
        sg.addColorStop(0.5, 'rgba(255,240,150,.28)');
        sg.addColorStop(1, 'rgba(255,240,150,0)');
        ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sunX, sunY, 230, 0, TAU); ctx.fill();
        ctx.fillStyle = '#05263f'; ctx.beginPath(); ctx.arc(sunX, sunY, 38, 0, TAU); ctx.fill();
        ctx.fillStyle = '#ffe45c'; ctx.beginPath(); ctx.arc(sunX, sunY, 34, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.beginPath(); ctx.arc(sunX - 11, sunY - 11, 10, 0, TAU); ctx.fill();
      }
      if (st.decor) {
        for (const c of st.decor.clouds) {
          const drift = Math.sin(st.clock * 0.06 * c.speed + c.phase) * 46 + st.clock * 2.2 * c.speed;
          const cx = ((c.x + drift) % (W + 320) + (W + 320)) % (W + 320) - 160;
          if (cx < view.x0 - 180 || cx > view.x1 + 180) continue;
          drawCloud(cx, c.y, c.s, c.alpha, mooning);
        }
      }
      // ambient seabirds drift across the sky
      if (st.decor && st.decor.birds) {
        const span = W + 280;
        for (const b of st.decor.birds) {
          const bx = ((b.x + st.clock * b.speed) % span + span) % span - 140;
          if (bx < view.x0 - 40 || bx > view.x1 + 40) continue;
          drawBird(bx, b.y + Math.sin(st.clock * 0.7 + b.phase) * 9, b.s, Math.sin(st.clock * b.flap + b.phase), mooning);
        }
      }
      // the Blood Moon hangs in the sky band while the event is active
      if (mooning) {
        const mx = W * 0.24, my = 118;
        if (view.x0 < mx + 230 && view.x1 > mx - 230 && view.y0 < 340) drawBloodMoon(mx, my, 1, st.clock);
      }
      ctx.restore();
      drawFoam(mooning);
    }

    /** Hiding places: anemone coves and big seaweed patches. Front fronds are drawn in the front pass. */
    function drawHides(layer, game, view) {
      const t = st.clock;
      const pr = game.player.r;
      for (const h of game.hides) {
        if (h.x < view.x0 - h.r - 60 || h.x > view.x1 + h.r + 60 || h.y < view.y0 - h.r - 60 || h.y > view.y1 + h.r + 60) continue;
        const seaweed = h.kind === 'seaweed';
        const anemone = h.kind === 'anemone';
        const limited = !!h.limited;
        const cover = limited ? (h.retractT > 0 ? 0 : clamp(h.energy === undefined ? 1 : h.energy, 0, 1)) : 1;
        const available = !limited || (h.retractT <= 0 && h.energy > 0);
        const fits = pr <= h.maxR && available;
        const inside = game.insideHideId === h.id;
        const hiddenHere = game.player.hidden && game.hideSpotId === h.id;
        const r = h.r;
        if (layer === 'back') {
          const pulse = 1 + Math.sin(t * 2 + h.phase) * 0.04;
          const g = ctx.createRadialGradient(h.x, h.y, r * 0.15, h.x, h.y, r * 1.35 * pulse);
          if (hiddenHere) g.addColorStop(0, 'rgba(110,255,205,.34)');
          else if (seaweed) g.addColorStop(0, fits ? 'rgba(60,220,150,.3)' : 'rgba(130,150,165,.22)');
          else if (anemone) g.addColorStop(0, fits ? 'rgba(150,110,255,.28)' : 'rgba(130,150,165,.22)');
          else if (h.kind === 'vent') g.addColorStop(0, fits ? `rgba(255,150,80,${(0.18 + cover * 0.14).toFixed(3)})` : 'rgba(130,150,165,.18)');
          else if (h.kind === 'tubeworm') g.addColorStop(0, fits ? `rgba(70,235,190,${(0.18 + cover * 0.14).toFixed(3)})` : 'rgba(130,150,165,.18)');
          else g.addColorStop(0, fits ? `rgba(120,180,255,${(0.18 + cover * 0.14).toFixed(3)})` : 'rgba(130,150,165,.18)');
          g.addColorStop(0.62, 'rgba(20,120,150,.14)');
          g.addColorStop(1, 'rgba(10,80,120,0)');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(h.x, h.y, r * 1.35 * pulse, 0, TAU); ctx.fill();
          const g2 = ctx.createRadialGradient(h.x, h.y, 2, h.x, h.y, r * 0.8);
          const darkA = seaweed ? 'rgba(5,56,42,.84)' : anemone ? 'rgba(30,14,58,.8)' : h.kind === 'vent' ? 'rgba(40,18,14,.78)' : h.kind === 'tubeworm' ? 'rgba(4,34,34,.8)' : 'rgba(10,26,50,.78)';
          const darkB = seaweed ? 'rgba(8,70,52,.62)' : anemone ? 'rgba(48,22,84,.6)' : h.kind === 'vent' ? 'rgba(66,30,20,.56)' : h.kind === 'tubeworm' ? 'rgba(8,58,52,.58)' : 'rgba(20,46,84,.56)';
          g2.addColorStop(0, darkA);
          g2.addColorStop(0.68, darkB);
          g2.addColorStop(1, 'rgba(18,70,95,0)');
          ctx.fillStyle = g2;
          ctx.beginPath(); ctx.arc(h.x, h.y, r * 0.8, 0, TAU); ctx.fill();
          // safe-place ring: bright when you fit and usable, dull and dotted when too big or retracted
          ctx.save();
          ctx.lineWidth = hiddenHere ? 3.5 : 2.6;
          if (!fits) {
            ctx.strokeStyle = 'rgba(200,212,222,.48)';
            ctx.setLineDash([5, 9]);
          } else {
            ctx.strokeStyle = hiddenHere ? 'rgba(160,255,225,.95)' : inside ? 'rgba(160,255,225,.65)' : 'rgba(150,240,255,.46)';
            ctx.setLineDash([12, 8]);
            ctx.lineDashOffset = -t * 14;
          }
          ctx.beginPath(); ctx.arc(h.x, h.y, r * 0.96, 0, TAU); ctx.stroke();
          // limited-cover meter: the inner arc shrinks as the safe zone wears out
          if (limited && available) {
            ctx.strokeStyle = hiddenHere ? 'rgba(255,246,180,.95)' : 'rgba(255,224,150,.66)';
            ctx.lineWidth = 3.2; ctx.setLineDash([]);
            ctx.beginPath(); ctx.arc(h.x, h.y, r * 0.76, -Math.PI / 2, -Math.PI / 2 + TAU * cover); ctx.stroke();
          }
          ctx.restore();
        }
        if (seaweed) {
          // A lush thicket of tall wavy kelp blades (no tentacle bulbs) so it reads as seaweed, not an anemone.
          const N = 16;
          for (let i = 0; i < N; i++) {
            const a0 = (i / N) * TAU + h.phase * 0.4;
            const front = Math.sin(a0) > 0.08;
            if ((layer === 'front') !== front) continue;
            const spread = 0.3 + 0.32 * (((i * 37) % 11) / 11);
            const bx = h.x + Math.cos(a0) * r * spread;
            const by = h.y + Math.sin(a0) * r * spread * 0.8 + r * 0.1;
            const len = r * (0.8 + 0.32 * (((i * 17) % 7) / 7));
            const lean = Math.cos(a0) * r * 0.34;
            const sway = Math.sin(t * 1.4 + i * 1.3 + h.phase) * r * 0.09;
            const tipX = bx + lean + sway;
            const tipY = by - len;
            const ctrlX = bx + lean * 0.35 + sway * 0.4;
            const ctrlY = by - len * 0.5;
            const w = (11 + (i % 3) * 2.6) * (r / 112);
            const col = i % 4 === 0 ? '#3fcf7a' : i % 4 === 1 ? '#2eb58f' : i % 4 === 2 ? '#5fe06a' : '#27a37c';
            ctx.save();
            ctx.lineCap = 'round'; ctx.lineJoin = 'round';
            ctx.globalAlpha = layer === 'front' ? 0.97 : 0.93;
            const trace = () => { ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY); };
            ctx.strokeStyle = '#06382a'; ctx.lineWidth = w + 7; trace(); ctx.stroke();
            ctx.strokeStyle = col; ctx.lineWidth = w; trace(); ctx.stroke();
            ctx.strokeStyle = 'rgba(255,255,255,.34)'; ctx.lineWidth = w * 0.28; trace(); ctx.stroke();
            // leafy blades sprouting off the stalk
            for (let k = 1; k <= 3; k++) {
              const kk = k / 3.6;
              const px = bx + (tipX - bx) * kk * kk * 0.9 + (ctrlX - bx) * (1 - kk) * kk * 1.2;
              const py = by + (tipY - by) * kk;
              const side = (k + i) % 2 === 0 ? -1 : 1;
              ctx.fillStyle = col; ctx.strokeStyle = '#06382a'; ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.ellipse(px + side * w * 0.95, py, w * 1.15, w * 0.42, side * 0.6 + Math.sin(t * 1.6 + i + k) * 0.12, 0, TAU);
              ctx.fill(); ctx.stroke();
            }
            ctx.restore();
          }
        } else if (anemone) {
          const N = 20;
          for (let i = 0; i < N; i++) {
            const base = (i / N) * TAU + h.phase * 0.3;
            const front = Math.sin(base) > 0.12;
            if ((layer === 'front') !== front) continue;
            const sway = Math.sin(t * 1.6 + i * 1.3 + h.phase) * 0.08;
            const a = base + sway;
            const reach = r * (1.0 + 0.06 * Math.sin(t * 1.3 + i * 2.1 + h.phase));
            const bx = h.x + Math.cos(base) * r * 0.56, by = h.y + Math.sin(base) * r * 0.56;
            const mx = h.x + Math.cos(base + sway * 2) * r * 0.82, my = h.y + Math.sin(base + sway * 2) * r * 0.82;
            const tx = h.x + Math.cos(a) * reach, ty = h.y + Math.sin(a) * reach;
            const col = i % 3 === 0 ? '#ff7ac8' : i % 3 === 1 ? '#c37dff' : '#59e3e0';
            ctx.save();
            ctx.lineCap = 'round';
            ctx.globalAlpha = layer === 'front' ? 0.96 : 0.9;
            ctx.strokeStyle = '#3a1550'; ctx.lineWidth = 12.5;
            ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(mx, my, tx, ty); ctx.stroke();
            ctx.strokeStyle = col; ctx.lineWidth = 8.2;
            ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(mx, my, tx, ty); ctx.stroke();
            ctx.strokeStyle = 'rgba(255,255,255,.42)'; ctx.lineWidth = 2.6;
            ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(mx, my, tx, ty); ctx.stroke();
            ctx.fillStyle = '#06283f'; ctx.globalAlpha = 0.96;
            ctx.beginPath(); ctx.arc(tx, ty, 6.2, 0, TAU); ctx.fill();
            ctx.fillStyle = '#fff3a8';
            ctx.beginPath(); ctx.arc(tx, ty, 3.7, 0, TAU); ctx.fill();
            ctx.restore();
          }
        } else if (h.kind === 'tubeworm') {
          // Giant tube worms: pale tubes with red plumes that pull back as cover is used up.
          const N = 14;
          for (let i = 0; i < N; i++) {
            const base = (i / N) * TAU + h.phase * 0.4;
            const front = Math.sin(base) > 0.1;
            if ((layer === 'front') !== front) continue;
            const rr2 = r * (0.34 + 0.34 * ((i * 13) % 9) / 9);
            const bx = h.x + Math.cos(base) * rr2, by = h.y + Math.sin(base) * rr2 * 0.78 + r * 0.12;
            const len = r * (0.42 + 0.2 * ((i * 7) % 5) / 5) * (0.35 + 0.65 * cover);
            const sway = Math.sin(t * 1.7 + i * 1.4 + h.phase) * r * 0.05;
            const tx = bx + Math.cos(base) * len + sway, ty = by - len;
            ctx.save(); ctx.lineCap = 'round';
            ctx.globalAlpha = layer === 'front' ? 0.98 : 0.9;
            ctx.strokeStyle = '#052a2a'; ctx.lineWidth = 11 * (r / 112);
            ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + Math.cos(base) * len * 0.25, by - len * 0.25); ctx.stroke();
            ctx.strokeStyle = cover > 0.05 ? '#d8f2df' : '#5d837f'; ctx.lineWidth = 7 * (r / 112);
            ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + Math.cos(base) * len * 0.25, by - len * 0.25); ctx.stroke();
            if (cover > 0.06) {
              ctx.strokeStyle = i % 3 === 0 ? '#ff5d7a' : i % 3 === 1 ? '#ff8a5c' : '#ffd166';
              ctx.lineWidth = 4.2 * (r / 112);
              ctx.beginPath(); ctx.moveTo(bx + Math.cos(base) * len * 0.25, by - len * 0.25);
              ctx.quadraticCurveTo(bx + Math.cos(base) * len * 0.5 + sway, by - len * 0.6, tx, ty); ctx.stroke();
              ctx.fillStyle = 'rgba(255,200,190,.85)';
              ctx.beginPath(); ctx.arc(tx, ty, 3.2 * (r / 112) * (0.4 + cover * 0.6), 0, TAU); ctx.fill();
            }
            ctx.restore();
          }
        } else if (h.kind === 'vent') {
          // Hydrothermal vent garden: glowing chimney with heat-loving stalks that fold in when spent.
          const N = 10;
          const pulse = 0.55 + 0.45 * Math.sin(t * 2.2 + h.phase);
          if (layer === 'back') {
            const vg = ctx.createRadialGradient(h.x, h.y, 4, h.x, h.y, r * 0.9);
            vg.addColorStop(0, `rgba(255,150,70,${(0.22 + cover * 0.34 + pulse * 0.08).toFixed(3)})`);
            vg.addColorStop(1, 'rgba(255,120,60,0)');
            ctx.fillStyle = vg; ctx.beginPath(); ctx.arc(h.x, h.y, r * 0.9, 0, TAU); ctx.fill();
            ctx.fillStyle = '#0b1826'; ctx.strokeStyle = '#04101c'; ctx.lineWidth = 3.2;
            ctx.beginPath(); ctx.ellipse(h.x, h.y + r * 0.18, r * 0.5, r * 0.36, 0, 0, TAU); ctx.fill(); ctx.stroke();
            ctx.fillStyle = `rgba(255,160,80,${(0.55 + cover * 0.35 + pulse * 0.1).toFixed(3)})`;
            ctx.beginPath(); ctx.ellipse(h.x, h.y + r * 0.18, r * 0.24, r * 0.13, 0, 0, TAU); ctx.fill();
            for (let k = 0; k < 3; k++) {
              const yy = h.y - r * 0.15 - k * r * 0.24 - ((t * 22 + k * 17 + h.phase * 10) % (r * 0.3));
              ctx.fillStyle = `rgba(255,190,130,${(0.12 + cover * 0.14).toFixed(3)})`;
              ctx.beginPath(); ctx.arc(h.x + Math.sin(t * 1.3 + k * 2 + h.phase) * r * 0.16, yy, r * (0.1 + k * 0.04), 0, TAU); ctx.fill();
            }
          }
          for (let i = 0; i < N; i++) {
            const base = (i / N) * TAU + h.phase * 0.3;
            const front = Math.sin(base) > 0.05;
            if ((layer === 'front') !== front) continue;
            const rr2 = r * (0.46 + 0.22 * ((i * 11) % 5) / 5);
            const bx = h.x + Math.cos(base) * rr2, by = h.y + Math.sin(base) * rr2 * 0.8 + r * 0.16;
            const len = r * (0.45 + 0.2 * ((i * 5) % 4) / 4) * (0.3 + 0.7 * cover);
            const sway = Math.sin(t * 1.8 + i * 1.2 + h.phase) * r * 0.07;
            ctx.save(); ctx.lineCap = 'round';
            ctx.strokeStyle = '#1c0d0a'; ctx.lineWidth = 8.5 * (r / 92);
            ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(bx + sway * 0.5, by - len * 0.5, bx + sway, by - len); ctx.stroke();
            ctx.strokeStyle = cover > 0.05 ? '#ff9d66' : '#66413a'; ctx.lineWidth = 5 * (r / 92);
            ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(bx + sway * 0.5, by - len * 0.5, bx + sway, by - len); ctx.stroke();
            ctx.restore();
          }
        } else if (h.kind === 'sponge') {
          // Glass sponge: delicate branching stalks that fold down when retracted.
          const N = 9;
          for (let i = 0; i < N; i++) {
            const base = (i / N) * TAU + h.phase * 0.25;
            const front = Math.sin(base) > 0.05;
            if ((layer === 'front') !== front) continue;
            const bx = h.x + Math.cos(base) * r * 0.28, by = h.y + Math.sin(base) * r * 0.22 + r * 0.12;
            const len = r * (0.52 + 0.22 * ((i * 7) % 4) / 4) * (0.25 + 0.75 * cover);
            const ang = -Math.PI / 2 + (i / N - 0.5) * 1.2;
            const tx = bx + Math.cos(ang) * len + Math.sin(t * 1.3 + i + h.phase) * r * 0.06;
            const ty = by + Math.sin(ang) * len;
            ctx.save(); ctx.lineCap = 'round';
            ctx.strokeStyle = '#0a2744'; ctx.lineWidth = 8 * (r / 74);
            ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(bx + (tx - bx) * 0.2, by + (ty - by) * 0.6, tx, ty); ctx.stroke();
            ctx.strokeStyle = cover > 0.05 ? 'rgba(155,230,255,.92)' : 'rgba(80,105,130,.8)';
            ctx.lineWidth = 4.4 * (r / 74);
            ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(bx + (tx - bx) * 0.2, by + (ty - by) * 0.6, tx, ty); ctx.stroke();
            if (cover > 0.08) {
              ctx.strokeStyle = 'rgba(200,250,255,.72)'; ctx.lineWidth = 2 * (r / 74);
              for (const dir of [-1, 1]) {
                ctx.beginPath(); ctx.moveTo(bx + (tx - bx) * 0.55, by + (ty - by) * 0.55);
                ctx.lineTo(tx + dir * r * 0.16, ty + r * 0.06); ctx.stroke();
              }
            }
            ctx.restore();
          }
        }
        if (layer === 'back' && seaweed) {
          // twinkling leaves of light inside the kelp thicket
          for (let k = 0; k < 4; k++) {
            const a = k * 1.7 + h.phase;
            const sx = h.x + Math.cos(a) * r * 0.22, sy = h.y - r * 0.05 + Math.sin(a * 1.3) * r * 0.16;
            const tw = 0.45 + 0.45 * Math.sin(t * 3 + k * 1.9 + h.phase);
            ctx.strokeStyle = `rgba(240,255,200,${(0.35 + tw * 0.55).toFixed(3)})`;
            ctx.lineWidth = 2.4; ctx.lineCap = 'round';
            const q = 5 + tw * 3;
            ctx.beginPath(); ctx.moveTo(sx - q, sy); ctx.lineTo(sx + q, sy); ctx.moveTo(sx, sy - q); ctx.lineTo(sx, sy + q); ctx.stroke();
          }
        }
        if (layer === 'back' && anemone) {
          // friendly eyes peeking out of the middle of the anemone
          const ex = h.x, ey = h.y - r * 0.16;
          const lookX = clamp((game.player.x - ex) / 200, -1, 1) * 2.4;
          const lookY = clamp((game.player.y - ey) / 200, -1, 1) * 2.0;
          const blink = Math.sin(t * 0.9 + h.phase * 3) > 0.96 ? 0.15 : 1;
          for (const sgn of [-1, 1]) {
            ctx.save();
            ctx.translate(ex + sgn * r * 0.16, ey);
            ctx.scale(1, blink);
            ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#06283f'; ctx.lineWidth = 3;
            ctx.beginPath(); ctx.ellipse(0, 0, r * 0.095, r * 0.115, 0, 0, TAU); ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#06283f';
            ctx.beginPath(); ctx.arc(lookX, lookY, r * 0.048, 0, TAU); ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.beginPath(); ctx.arc(lookX - r * 0.016, lookY - r * 0.018, r * 0.018, 0, TAU); ctx.fill();
            ctx.restore();
          }
        }
      }
      ctx.globalAlpha = 1;
    }

    // -------------------------------------------------------------------------
    // Islands, plants and fruit
    // -------------------------------------------------------------------------

    function drawIsland(isl, t) {
      const x = isl.x, y = isl.y, r = isl.r;
      // shallow turquoise water halo around the shore
      const halo = ctx.createRadialGradient(x, y, r * 0.86, x, y, r * 1.42);
      halo.addColorStop(0, 'rgba(160,248,255,.55)');
      halo.addColorStop(0.45, 'rgba(120,232,250,.22)');
      halo.addColorStop(1, 'rgba(120,232,250,0)');
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(x, y, r * 1.42, 0, TAU); ctx.fill();
      // animated foam ring
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 4.5; ctx.lineCap = 'round';
      ctx.setLineDash([26, 20]);
      ctx.lineDashOffset = -t * 16;
      ctx.beginPath(); ctx.arc(x, y, r + 9 + Math.sin(t * 1.4 + isl.id) * 2.5, 0, TAU); ctx.stroke();
      ctx.restore();
      // sandy beach
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
      const sg = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
      sg.addColorStop(0, '#fff1c4');
      sg.addColorStop(0.55, '#ffd98a');
      sg.addColorStop(1, '#f2b45f');
      ctx.fillStyle = sg; ctx.fill();
      ctx.strokeStyle = '#05263f'; ctx.lineWidth = 7; ctx.stroke();
      ctx.save();
      ctx.beginPath(); ctx.arc(x, y, r - 4, 0, TAU); ctx.clip();
      ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(x, y, r - 12, 0, TAU); ctx.stroke();
      // grassy patch (kept light so green animals like the Sea Turtle still pop)
      ctx.fillStyle = '#a6e884';
      ctx.beginPath();
      for (let i = 0; i <= 18; i++) {
        const a = (i / 18) * TAU;
        const rr2 = r * (0.6 + 0.07 * Math.sin(a * 3 + isl.id * 1.7) + 0.04 * Math.sin(a * 5 + isl.id));
        const px = x + Math.cos(a) * rr2, py = y + Math.sin(a) * rr2 * 0.9 + r * 0.06;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#05263f'; ctx.lineWidth = 5; ctx.lineJoin = 'round'; ctx.stroke();
      ctx.fillStyle = 'rgba(232,255,200,.55)';
      ctx.beginPath(); ctx.ellipse(x - r * 0.15, y - r * 0.08, r * 0.32, r * 0.2, -0.3, 0, TAU); ctx.fill();
      // pebbles on the sand
      ctx.fillStyle = 'rgba(160,110,50,.32)';
      for (const s of [[-0.74, 0.42, 3], [0.68, 0.52, 2.4], [0.8, -0.32, 2.8], [-0.42, -0.7, 2.2], [-0.82, -0.2, 2.6], [0.3, 0.78, 2.2]]) {
        ctx.beginPath(); ctx.arc(x + s[0] * r, y + s[1] * r, s[2] * 1.6, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }

    function drawPlant(pl, t) {
      const x = pl.x, y = pl.y, s = pl.s;
      const sway = Math.sin(t * 1.3 + pl.phase) * 4 * s;
      if (pl.kind === 'tree') {
        ctx.fillStyle = 'rgba(6,40,60,.28)';
        ctx.beginPath(); ctx.ellipse(x + 4, y + 6, 32 * s, 13 * s, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = '#8a5a2c'; ctx.strokeStyle = '#05263f'; ctx.lineWidth = 5; ctx.lineJoin = 'round';
        rr(ctx, x - 9 * s, y - 24 * s, 18 * s, 32 * s, 7 * s); ctx.fill(); ctx.stroke();
        const cy = y - pl.lift - 6 * s;
        const puff = (px, py, pr) => { ctx.beginPath(); ctx.arc(x + px * s + sway * 0.4, cy + py * s, pr * s, 0, TAU); };
        ctx.fillStyle = '#05263f';
        puff(-24, 6, 27); ctx.fill(); puff(24, 6, 27); ctx.fill(); puff(0, -10, 32); ctx.fill(); puff(0, 12, 28); ctx.fill();
        ctx.fillStyle = '#3fc46c';
        puff(-24, 6, 22.5); ctx.fill(); puff(24, 6, 22.5); ctx.fill(); puff(0, -10, 27.5); ctx.fill(); puff(0, 12, 23.5); ctx.fill();
        ctx.fillStyle = '#6fe08a';
        puff(-8, -14, 16); ctx.fill(); puff(16, -2, 13); ctx.fill();
        ctx.fillStyle = 'rgba(210,255,180,.55)';
        ctx.beginPath(); ctx.ellipse(x - 13 * s + sway * 0.4, cy - 16 * s, 10 * s, 5.5 * s, -0.5, 0, TAU); ctx.fill();
      } else {
        ctx.fillStyle = 'rgba(6,40,60,.25)';
        ctx.beginPath(); ctx.ellipse(x + 3, y + 4, 26 * s, 11 * s, 0, 0, TAU); ctx.fill();
        const cy = y - pl.lift - 2 * s;
        const puff = (px, py, pr) => { ctx.beginPath(); ctx.arc(x + px * s + sway * 0.5, cy + py * s, pr * s, 0, TAU); };
        ctx.fillStyle = '#05263f';
        puff(-17, 2, 17); ctx.fill(); puff(17, 2, 17); ctx.fill(); puff(0, -8, 21); ctx.fill();
        ctx.fillStyle = '#52cf7b';
        puff(-17, 2, 13.2); ctx.fill(); puff(17, 2, 13.2); ctx.fill(); puff(0, -8, 17); ctx.fill();
        ctx.fillStyle = '#86e88e';
        puff(-4, -11, 9.5); ctx.fill();
        // flowers
        for (const f of [[-12, -6], [10, -10], [4, 4]]) {
          ctx.fillStyle = '#ff7aa8';
          ctx.beginPath(); ctx.arc(x + f[0] * s + sway * 0.5, cy + f[1] * s, 4.4 * s, 0, TAU); ctx.fill();
          ctx.strokeStyle = '#05263f'; ctx.lineWidth = 2; ctx.stroke();
          ctx.fillStyle = '#ffe066';
          ctx.beginPath(); ctx.arc(x + f[0] * s + sway * 0.5, cy + f[1] * s, 1.9 * s, 0, TAU); ctx.fill();
        }
      }
    }

    function drawFruit(f, t) {
      let x = f.x, y = f.y, rot = f.rot;
      if (f.state === 'falling') {
        const k = clamp(f.t / R.FRUIT.fallTime, 0, 1);
        x = lerp(f.fx, f.x, k);
        const bounce = k > 0.82 ? Math.sin(((k - 0.82) / 0.18) * Math.PI) * 9 : 0;
        y = lerp(f.fy, f.y, k * k) - bounce;
        rot = f.rot - f.spin * (1 - k) * 2.2;
      } else {
        y += Math.sin(t * 2.6 + f.phase) * 1.6;
        rot = f.rot + Math.sin(t * 1.4 + f.phase) * 0.08;
      }
      ctx.save();
      ctx.translate(x, y);
      if (f.state !== 'held') {
        ctx.fillStyle = 'rgba(60,40,10,.22)';
        ctx.beginPath(); ctx.ellipse(0, 13, 10, 4.5, 0, 0, TAU); ctx.fill();
      }
      const halo = ctx.createRadialGradient(0, 0, 2, 0, 0, 30);
      halo.addColorStop(0, 'rgba(255,150,120,.5)');
      halo.addColorStop(0.55, 'rgba(255,150,120,.18)');
      halo.addColorStop(1, 'rgba(255,150,120,0)');
      ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(0, 0, 30, 0, TAU); ctx.fill();
      ctx.rotate(rot);
      const g = ctx.createRadialGradient(-5, -6, 1, 0, 0, 15);
      g.addColorStop(0, '#ffd3bb'); g.addColorStop(0.35, '#ff7a72'); g.addColorStop(1, '#e23d55');
      ctx.fillStyle = g; ctx.strokeStyle = '#3a120c'; ctx.lineWidth = 3.4; ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -9);
      ctx.bezierCurveTo(8, -15, 16, -7, 13, 2);
      ctx.bezierCurveTo(11, 11, 3, 14, 0, 11);
      ctx.bezierCurveTo(-3, 14, -11, 11, -13, 2);
      ctx.bezierCurveTo(-16, -7, -8, -15, 0, -9);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.78)';
      ctx.beginPath(); ctx.ellipse(-5, -4, 3.6, 2.2, -0.6, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#4a2a12'; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, -9); ctx.quadraticCurveTo(2, -15, 5, -17); ctx.stroke();
      ctx.fillStyle = '#5fd67a'; ctx.strokeStyle = '#05263f'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.ellipse(10, -17, 8, 4, -0.5, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    function drawIslands(view, game) {
      const t = st.clock;
      for (const isl of game.islands) {
        if (isl.x < view.x0 - isl.r * 1.6 || isl.x > view.x1 + isl.r * 1.6 || isl.y < view.y0 - isl.r * 1.7 || isl.y > view.y1 + isl.r * 1.6) continue;
        drawIsland(isl, t);
        const plants = game.plants.filter((p) => p.islandId === isl.id).sort((a, b) => a.y - b.y);
        for (const pl of plants) drawPlant(pl, t);
        for (const f of game.fruits) {
          if (f.islandId !== isl.id || f.eaten) continue;
          drawFruit(f, t);
        }
      }
    }

    function drawRings() {
      for (const r of st.rings) {
        const k = r.life / r.maxLife;
        const tt = 1 - k;
        const rad = r.r0 + (r.r1 - r.r0) * (1 - (1 - tt) * (1 - tt));
        ctx.globalAlpha = k;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = r.width * (0.45 + 0.55 * k);
        ctx.beginPath(); ctx.arc(r.x, r.y, Math.max(0.5, rad), 0, TAU); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    /** Cartoon drumstick dropped by a defeated clownfish. */
    function drawMeat(f, t) {
      const bob = Math.sin(t * 2.2 + f.phase) * 3;
      const wig = Math.sin(t * 1.5 + f.phase) * 0.12;
      const expiring = f.ttl < 5;
      const blink = expiring ? (Math.sin(t * 16 + f.phase) > -0.2 ? 1 : 0.35) : 1;
      const x = f.x, y = f.y + bob;
      ctx.save();
      const halo = ctx.createRadialGradient(x, y, 2, x, y, 36);
      halo.addColorStop(0, 'rgba(255,120,130,.5)');
      halo.addColorStop(0.55, 'rgba(255,110,120,.2)');
      halo.addColorStop(1, 'rgba(255,110,120,0)');
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(x, y, 36, 0, TAU); ctx.fill();
      ctx.globalAlpha = blink;
      ctx.translate(x, y);
      ctx.rotate(-0.65 + wig);
      const s = f.r / 11;
      ctx.scale(s, s);
      const line = '#4a1a14';
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      // bone sticking out of the meat
      ctx.fillStyle = '#fff6df'; ctx.strokeStyle = line; ctx.lineWidth = 2.8;
      rr(ctx, 4, -4, 17, 8, 4); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(21, -4.6, 5, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(21, 4.6, 5, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff6df';
      rr(ctx, 4.6, -3.4, 16, 6.8, 3.4); ctx.fill();
      ctx.beginPath(); ctx.arc(21, -4.6, 4.1, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(21, 4.6, 4.1, 0, TAU); ctx.fill();
      // meat blob
      const mg = ctx.createRadialGradient(-6, -7, 1, 0, 0, 22);
      mg.addColorStop(0, '#ffb59f'); mg.addColorStop(0.45, '#ff7d6c'); mg.addColorStop(1, '#e84f5c');
      ctx.fillStyle = mg; ctx.strokeStyle = line; ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(6, -12);
      ctx.bezierCurveTo(-8, -19, -23, -10, -21, 2);
      ctx.bezierCurveTo(-20, 14, -7, 18, 4, 12);
      ctx.bezierCurveTo(12, 9, 13, -9, 6, -12);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      // fatty rim + glossy highlights
      ctx.strokeStyle = 'rgba(255,238,225,.85)'; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.moveTo(-11, -11); ctx.quadraticCurveTo(-2, -15, 5, -9); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.72)';
      ctx.beginPath(); ctx.ellipse(-8, -6, 4.8, 2.8, -0.5, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.45)';
      ctx.beginPath(); ctx.arc(-1, 5, 2, 0, TAU); ctx.fill();
      // sparkle
      const a = 0.5 + 0.5 * Math.sin(t * 5 + f.phase);
      ctx.strokeStyle = `rgba(255,250,220,${0.4 + a * 0.5})`; ctx.lineWidth = 2.2;
      const sy = -16 - a * 2;
      ctx.beginPath();
      ctx.moveTo(12, sy - 4); ctx.lineTo(12, sy + 4);
      ctx.moveTo(8, sy); ctx.lineTo(16, sy);
      ctx.stroke();
      ctx.restore();
    }

    function drawOrbs(game, view) {
      const t = st.clock;
      for (const o of game.orbs) {
        if (o.collected) continue;
        if (o.x < view.x0 - 120 || o.x > view.x1 + 120 || o.y < view.y0 - 140 || o.y > view.y1 + 140) continue;
        const pulse = 0.86 + 0.14 * Math.sin(t * 2.6 + o.phase);
        const bob = Math.sin(t * 1.5 + o.phase) * 6;
        const ox = o.x, oy = o.y + bob;
        ctx.save();
        // tall glow visible in the dark trench
        const halo = ctx.createRadialGradient(ox, oy, o.r * 0.2, ox, oy, o.r * 6.2 * pulse);
        halo.addColorStop(0, 'rgba(210,255,255,.75)');
        halo.addColorStop(0.18, 'rgba(90,230,255,.42)');
        halo.addColorStop(0.5, 'rgba(90,150,255,.16)');
        halo.addColorStop(1, 'rgba(60,120,255,0)');
        ctx.fillStyle = halo;
        ctx.beginPath(); ctx.arc(ox, oy, o.r * 6.2 * pulse, 0, TAU); ctx.fill();
        // pulsing beams
        const beam = ctx.createLinearGradient(ox, oy - o.r * 5, ox, oy + o.r * 5);
        beam.addColorStop(0, 'rgba(150,245,255,0)');
        beam.addColorStop(0.5, `rgba(170,250,255,${(0.16 + 0.12 * pulse).toFixed(3)})`);
        beam.addColorStop(1, 'rgba(150,245,255,0)');
        ctx.fillStyle = beam;
        ctx.beginPath(); ctx.moveTo(ox - o.r * 0.7, oy - o.r * 5); ctx.lineTo(ox + o.r * 0.7, oy - o.r * 5);
        ctx.lineTo(ox + o.r * 1.5, oy + o.r * 5); ctx.lineTo(ox - o.r * 1.5, oy + o.r * 5); ctx.closePath(); ctx.fill();
        // orbit rings
        for (let k = 0; k < 2; k++) {
          const a = t * (k ? -1.4 : 1.1) + o.phase + k * 2.1;
          ctx.strokeStyle = k ? 'rgba(255,238,150,.9)' : 'rgba(150,245,255,.9)';
          ctx.lineWidth = 2.4;
          ctx.beginPath(); ctx.ellipse(ox, oy, o.r * (1.5 + k * 0.5), o.r * (0.52 + k * 0.16), a, 0, TAU); ctx.stroke();
        }
        // the orb itself
        const core = ctx.createRadialGradient(ox - o.r * 0.35, oy - o.r * 0.4, o.r * 0.1, ox, oy, o.r);
        core.addColorStop(0, '#ffffff');
        core.addColorStop(0.32, '#bff8ff');
        core.addColorStop(0.72, '#4bd4ff');
        core.addColorStop(1, '#2564df');
        ctx.fillStyle = core;
        ctx.beginPath(); ctx.arc(ox, oy, o.r * (0.94 + 0.06 * pulse), 0, TAU); ctx.fill();
        ctx.strokeStyle = '#05203c'; ctx.lineWidth = 3.2; ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,.9)';
        ctx.beginPath(); ctx.ellipse(ox - o.r * 0.32, oy - o.r * 0.36, o.r * 0.26, o.r * 0.16, -0.55, 0, TAU); ctx.fill();
        ctx.restore();
      }
    }

    function drawFood(game, view) {
      const t = st.clock;
      for (const f of game.food) {
        if (f.x < view.x0 - 30 || f.x > view.x1 + 30 || f.y < view.y0 - 30 || f.y > view.y1 + 30) continue;
        if (f.key === 'meat') { drawMeat(f, t); continue; }
        const sp = st.sprites[f.key];
        if (!sp) continue;
        const pulse = 1 + Math.sin(t * 2.6 + f.phase) * 0.075;
        const bob = Math.sin(t * 1.7 + f.phase) * 1.2;
        const sz = sp.size * pulse;
        ctx.globalAlpha = 0.94;
        ctx.drawImage(sp.canvas, f.x - sz / 2, f.y + bob - sz / 2, sz, sz);
        if (f.key === 'golden' || f.key === 'mote') {
          const a = 0.5 + 0.5 * Math.sin(t * 4 + f.phase);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = `rgba(255,250,210,${0.3 + a * 0.5})`;
          ctx.lineWidth = 1.4;
          const tw = f.r * (1.0 + a * 0.45), yy = f.y + bob;
          ctx.beginPath();
          ctx.moveTo(f.x - tw, yy); ctx.lineTo(f.x + tw, yy);
          ctx.moveTo(f.x, yy - tw); ctx.lineTo(f.x, yy + tw);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    function drawStatusBadge(cx, cy, color, kind) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = color; ctx.strokeStyle = '#05263f'; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.arc(0, 0, 9.5, 0, TAU); ctx.fill(); ctx.stroke();
      if (kind === 'poison') {
        ctx.fillStyle = '#0c4a24';
        ctx.beginPath(); ctx.moveTo(0, -5.6); ctx.bezierCurveTo(4, -1, 4.5, 4, 0, 4.9); ctx.bezierCurveTo(-4.5, 4, -4, -1, 0, -5.6); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.beginPath(); ctx.arc(-1.4, 1.4, 1.1, 0, TAU); ctx.fill();
      } else {
        ctx.fillStyle = '#05263f';
        ctx.beginPath();
        ctx.moveTo(1.7, -5.8); ctx.lineTo(-2.9, 0.6); ctx.lineTo(-0.2, 0.6); ctx.lineTo(-1.7, 5.9); ctx.lineTo(3.1, -0.8); ctx.lineTo(0.3, -0.8);
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }

    function drawEntity(e, kind, alpha, time, game) {
      const x = lerpX(e.px, e.x, alpha, game.width);
      let y = lerp(e.py, e.y, alpha);
      const stg = R.STAGES[e.stage];
      const flash = clamp(e.hitFlash * 4.2, 0, 0.72);
      const isBot = kind === 'bot';
      const fishKey = isBot ? (R.hostileByKey(e.species).key || 'clownfish') : stg.key;
      const chase = isBot && e.state === 'chase';
      const hiddenSchool = !isBot && game.player.hidden;
      const airborne = !isBot && R.isAirborne(e);
      if (airborne) y += Math.sin(time * 4.8 + e.phase) * 3.2 - 3;

      // rings + body are dimmed while the school is hidden
      ctx.save();
      if (hiddenSchool) ctx.globalAlpha = 0.68;

      // ground ring
      ctx.save();
      ctx.translate(x, y);
      const pulse = 1 + Math.sin(time * (chase ? 7 : 3) + e.phase) * 0.05;
      const ringR = e.r * (kind === 'player' ? 1.42 : 1.34) * pulse;
      const ringRgb = isBot ? '255,93,108' : '95,232,255';
      const ringA = kind === 'player' ? 1 : kind === 'ally' ? 0.75 : chase ? 1 : 0.6;
      ctx.strokeStyle = 'rgba(5,32,52,.8)';
      ctx.lineWidth = kind === 'player' ? 8 : 6.5;
      ctx.beginPath(); ctx.arc(0, 0, ringR, 0, TAU); ctx.stroke();
      ctx.strokeStyle = `rgba(${ringRgb},${ringA})`;
      ctx.lineWidth = kind === 'player' ? 4 : 2.8;
      if (kind === 'ally' || (hiddenSchool && kind === 'player')) ctx.setLineDash([9, 6]);
      ctx.beginPath(); ctx.arc(0, 0, ringR, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      if (airborne) {
        // soft aura to sell "above the water"
        const ag = ctx.createRadialGradient(0, 0, e.r * 0.3, 0, 0, e.r * 1.8);
        ag.addColorStop(0, 'rgba(255,255,255,.22)');
        ag.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = ag;
        ctx.beginPath(); ctx.arc(0, 0, e.r * 1.8, 0, TAU); ctx.fill();
      }
      ctx.restore();

      // body
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(e.facing);
      drawFish(ctx, fishKey, e.r, { time, speed: Math.hypot(e.vx, e.vy), phase: e.phase, bot: isBot, hostile: isBot, flying: airborne });
      if (flash > 0.01) {
        ctx.globalAlpha = (hiddenSchool ? 0.68 : 1) * flash;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.ellipse(0, 0, e.r * 1.1, e.r * 0.78, 0, 0, TAU); ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.restore();
      ctx.restore(); // hidden dim

      // clownfish status effects: poison bubbles and paralysis sparks
      if (isBot && (e.poisonT > 0 || e.stunT > 0)) {
        ctx.save();
        ctx.translate(x, y);
        if (e.poisonT > 0) {
          const pg = ctx.createRadialGradient(0, 0, e.r * 0.4, 0, 0, e.r * 1.9);
          pg.addColorStop(0, 'rgba(120,255,150,.3)');
          pg.addColorStop(1, 'rgba(120,255,150,0)');
          ctx.fillStyle = pg;
          ctx.beginPath(); ctx.arc(0, 0, e.r * 1.9, 0, TAU); ctx.fill();
          // sickly green tint over the whole clownfish
          ctx.fillStyle = 'rgba(120,255,140,.34)';
          ctx.strokeStyle = 'rgba(10,70,30,.8)'; ctx.lineWidth = 2.6;
          ctx.beginPath(); ctx.ellipse(0, 0, e.r * 0.95, e.r * 0.72, 0, 0, TAU); ctx.fill(); ctx.stroke();
          for (let k = 0; k < 4; k++) {
            const kk = ((time * 0.9 + k * 0.25 + e.phase) % 1 + 1) % 1;
            const bx = Math.sin(time * 2 + k * 2.1 + e.phase) * e.r * 0.9;
            const by = -e.r * 0.3 - kk * e.r * 1.9;
            ctx.globalAlpha = (1 - kk) * 0.9;
            ctx.fillStyle = '#9dff8a';
            ctx.strokeStyle = '#0a3a1c'; ctx.lineWidth = 1.8;
            ctx.beginPath(); ctx.arc(bx, by, 3 + k * 0.5, 0, TAU); ctx.fill(); ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
        if (e.stunT > 0) {
          ctx.lineJoin = 'round'; ctx.lineCap = 'round';
          for (let pass = 0; pass < 2; pass++) {
            ctx.strokeStyle = pass === 0 ? '#05263f' : '#ffe64d';
            ctx.lineWidth = pass === 0 ? 5.4 : 2.6;
            for (let k = 0; k < 3; k++) {
              const a = time * 7 + k * (TAU / 3) + e.phase;
              const rr2 = e.r * 1.58;
              const ox = Math.cos(a) * rr2, oy = Math.sin(a) * rr2;
              ctx.beginPath();
              ctx.moveTo(ox - 6, oy - 8);
              ctx.lineTo(ox + 2, oy - 2);
              ctx.lineTo(ox - 3, oy + 2);
              ctx.lineTo(ox + 6, oy + 9);
              ctx.stroke();
            }
          }
          // little dizzy stars above a stunned bot
          for (let k = 0; k < 2; k++) {
            const a = time * 5 + k * Math.PI + e.phase;
            const sx = Math.cos(a) * e.r * 0.8, sy = -e.r * 1.5 + Math.sin(a * 2) * 3;
            ctx.fillStyle = '#ffe64d'; ctx.strokeStyle = '#05263f'; ctx.lineWidth = 2.2;
            ctx.beginPath();
            for (let i = 0; i < 8; i++) {
              const aa = (i / 8) * TAU, rad = i % 2 === 0 ? 8 : 3.4;
              const px = sx + Math.cos(aa) * rad, py = sy + Math.sin(aa) * rad;
              if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.closePath(); ctx.fill(); ctx.stroke();
          }
        }
        ctx.restore();
      }

      // health bar
      const ratio = clamp(e.hp / e.maxHp, 0, 1);
      if (ratio < 0.999 && !hiddenSchool) {
        const bw = Math.max(28, e.r * 2.1), bh = 4.6;
        const bx = x - bw / 2, by = y - e.r - 16;
        ctx.fillStyle = 'rgba(3,18,30,.8)';
        rr(ctx, bx, by, bw, bh, bh / 2); ctx.fill();
        ctx.fillStyle = isBot ? '#ff6b5e' : ratio < 0.3 ? '#ff5d73' : '#5cf0a8';
        rr(ctx, bx + 1, by + 1, Math.max(2, (bw - 2) * ratio), bh - 2, (bh - 2) / 2); ctx.fill();
      }

      // status badges under the clownfish: green drop = poisoned, yellow bolt = paralyzed
      if (isBot && (e.poisonT > 0 || e.stunT > 0)) {
        let bx = x - 20;
        const by = y + e.r * 0.9 + 15;
        if (e.poisonT > 0) { drawStatusBadge(bx + 9, by, '#7dff9a', 'poison'); bx += 21; }
        if (e.stunT > 0) drawStatusBadge(bx + 9, by, '#ffe64d', 'stun');
      }

      // alert bubble
      if (isBot && e.alertT > 0) {
        const k = clamp(e.alertT / 0.7, 0, 1);
        const pop = 1 + Math.sin(k * Math.PI) * 0.28;
        const yy = y - e.r - 38 - (1 - k) * 5;
        ctx.save();
        ctx.translate(x, yy);
        ctx.scale(pop, pop);
        ctx.fillStyle = '#ffe36e';
        ctx.strokeStyle = 'rgba(50,30,0,.55)'; ctx.lineWidth = 2;
        rr(ctx, -9, -13, 18, 22, 7); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-4, 8); ctx.lineTo(0, 14); ctx.lineTo(4, 8); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#3a2200';
        ctx.font = '900 16px ui-rounded, "Segoe UI", system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('!', 0, -1.5);
        ctx.restore();
      }
    }

    function drawEntities(game, alpha, view) {
      const t = st.clock;
      const cullPad = 90;
      const visible = (e) => {
        if (!view) return true;
        const ix = lerpX(e.px, e.x, alpha, game.width);
        return ix > view.x0 - cullPad && ix < view.x1 + cullPad && e.y > view.y0 - cullPad && e.y < view.y1 + cullPad;
      };
      for (const b of game.bots) if (visible(b)) drawEntity(b, 'bot', alpha, t, game);
      for (const a of game.allies) if (visible(a)) drawEntity(a, 'ally', alpha, t, game);
      drawEntity(game.player, 'player', alpha, t, game);
    }

    function drawPlayerMarker(game, alpha) {
      const t = st.clock;
      const p = game.player;
      const px = lerpX(p.px, p.x, alpha, game.width), py = lerp(p.py, p.y, alpha);
      const airborne = R.isAirborne(p);
      const hpRatio = clamp(p.hp / p.maxHp, 0, 1);
      const bob = Math.sin(t * 3.2) * 2.2;
      const flyOff = airborne ? Math.sin(t * 4.8 + p.phase) * 3.2 - 9 : 0;
      const my = py - p.r - (hpRatio < 0.999 && !p.hidden ? 34 : 24) - bob + flyOff;
      ctx.save();
      ctx.globalAlpha = p.hidden ? 0.85 : 1;
      ctx.translate(px, my);
      ctx.fillStyle = '#ffe066';
      ctx.strokeStyle = '#05263f'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 11); ctx.lineTo(-11, -7); ctx.lineTo(0, -2); ctx.lineTo(11, -7);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    function drawEffects(offset, W) {
      const off = offset || 0;
      const camX = st.cam.x - off;
      // bubbles
      ctx.lineWidth = 1.2;
      for (const b of st.bubbles) {
        const k = clamp(b.life / b.maxLife, 0, 1);
        ctx.globalAlpha = Math.min(1, k * 2.2) * 0.72;
        ctx.strokeStyle = 'rgba(205,242,255,.85)';
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.stroke();
        ctx.fillStyle = 'rgba(190,235,255,.14)'; ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.6)';
        ctx.beginPath(); ctx.arc(b.x - b.r * 0.3, b.y - b.r * 0.3, Math.max(0.5, b.r * 0.24), 0, TAU); ctx.fill();
      }
      // particles
      for (const pt of st.particles) {
        const k = clamp(pt.life / pt.maxLife, 0, 1);
        ctx.globalAlpha = k;
        ctx.fillStyle = pt.color;
        ctx.beginPath(); ctx.arc(pt.x, pt.y, Math.max(0.4, pt.size * (0.45 + 0.55 * k)), 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;
      // floating texts
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const zoomNow = st.cam.zoom || 1;
      const textHalf = Math.max(20, st.width / (2 * zoomNow) - 72 / zoomNow);
      const textHalfH = st.height / (2 * zoomNow);
      const yMin = st.cam.y - textHalfH + 58 / zoomNow;
      const yMax = st.cam.y + textHalfH - 150 / zoomNow;
      for (const t of st.texts) {
        // Only render the floating text in the copy nearest the camera so clamping
        // never duplicates it at both screen edges near the seam.
        const nearestOff = Math.round((st.cam.x - t.x) / W) * W;
        if (nearestOff !== off) continue;
        const k = clamp(t.life / t.maxLife, 0, 1);
        ctx.globalAlpha = Math.min(1, k * 2.4);
        ctx.font = `900 ${t.size}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(2,16,28,.82)';
        ctx.lineWidth = Math.max(3, t.size * 0.26);
        const tx = clamp(t.x, camX - textHalf, camX + textHalf);
        const ty = yMax > yMin ? clamp(t.y, yMin, yMax) : t.y;
        ctx.strokeText(t.text, tx, ty);
        ctx.fillStyle = t.color;
        ctx.fillText(t.text, tx, ty);
      }
      ctx.globalAlpha = 1;
    }

    function drawScreenFx(game, alpha) {
      const w = st.width, h = st.height, t = st.clock;
      const pl = game.player;
      const W = game.width;
      const depth = clamp((pl.y - R.TRENCH.top) / Math.max(1, R.TRENCH.bottom - R.TRENCH.top), 0, 1);
      const darkT = clamp((pl.y - (R.TRENCH.top - 260)) / 520, 0, 1);
      // light shafts from the surface (fade out in the deep)
      ctx.save();
      ctx.globalAlpha = (1 - depth * 0.9) * (1 - darkT * 0.35);
      ctx.globalCompositeOperation = 'lighter';
      if (!st.shaftGrad) {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, 'rgba(255,255,255,.075)');
        g.addColorStop(0.6, 'rgba(210,245,255,.025)');
        g.addColorStop(1, 'rgba(210,245,255,0)');
        st.shaftGrad = g;
      }
      ctx.fillStyle = st.shaftGrad;
      for (let i = 0; i < 5; i++) {
        const x = ((i + 0.5) / 5) * w + Math.sin(t * 0.12 + i * 1.7) * w * 0.05;
        const bw = w * (0.07 + 0.035 * (i % 2));
        const slant = h * 0.24;
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.35, 0);
        ctx.lineTo(x + bw * 0.35, 0);
        ctx.lineTo(x + bw * 1.7 + slant, h);
        ctx.lineTo(x + bw * 0.9 + slant, h);
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();

      // drifting motes
      for (let i = 0; i < 16; i++) {
        const mx = ((i * 173.7 + t * (5 + (i % 3) * 4) + Math.sin(t * 0.4 + i) * 20) % (w + 40) + (w + 40)) % (w + 40) - 20;
        const my = ((i * 291.3 + t * (2 + (i % 2) * 3) + Math.cos(t * 0.3 + i * 2) * 18) % (h + 40) + (h + 40)) % (h + 40) - 20;
        ctx.fillStyle = `rgba(185,236,255,${0.09 + 0.07 * (i % 3)})`;
        ctx.beginPath(); ctx.arc(mx, my, 1 + (i % 2) * 0.7, 0, TAU); ctx.fill();
      }

      // Blood Moon warm tint over the whole scene
      if (game.bloodMoon) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 1.5);
        ctx.fillStyle = `rgba(255,86,64,${0.085 + 0.03 * pulse})`;
        ctx.fillRect(0, 0, w, h);
        const mg = ctx.createLinearGradient(0, 0, 0, h * 0.75);
        mg.addColorStop(0, `rgba(255,110,70,${0.17 + 0.05 * pulse})`);
        mg.addColorStop(1, 'rgba(255,110,70,0)');
        ctx.fillStyle = mg;
        ctx.fillRect(0, 0, w, h * 0.75);
      }

      // Mariana Trench darkness: deep water closes in around the player's light.
      if (darkT > 0.01) {
        const a = darkT * (0.34 + depth * 0.52);
        const lg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * (0.16 - depth * 0.04), w / 2, h / 2, Math.max(w, h) * (0.82 - depth * 0.14));
        lg.addColorStop(0, 'rgba(2,8,20,0)');
        lg.addColorStop(0.42 + depth * 0.08, `rgba(2,8,20,${(a * 0.55).toFixed(3)})`);
        lg.addColorStop(1, `rgba(1,4,12,${a.toFixed(3)})`);
        ctx.fillStyle = lg;
        ctx.fillRect(0, 0, w, h);
        if (depth > 0.25) {
          const pulse = 0.5 + 0.5 * Math.sin(t * 1.4);
          ctx.fillStyle = `rgba(8,16,42,${((depth - 0.25) * 0.18).toFixed(3)})`;
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = `rgba(80,190,230,${(0.04 + pulse * 0.03).toFixed(3)})`;
          ctx.lineWidth = 2;
          ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
        }
      }

      // Emissive orb glow on top of the darkness so glowing orbs stay bright in the deep.
      if (darkT > 0.01) {
        const zoomE = st.cam.zoom;
        for (const o of game.orbs) {
          if (o.collected) continue;
          const sx = wrapDXW(o.x - st.cam.x, W) * zoomE + w / 2;
          const sy = (o.y - st.cam.y) * zoomE + h / 2;
          const rad = o.r * 9 * zoomE;
          if (sx < -rad || sx > w + rad || sy < -rad || sy > h + rad) continue;
          const pulse = 0.82 + 0.18 * Math.sin(t * 2.6 + o.phase);
          const eg = ctx.createRadialGradient(sx, sy, 1, sx, sy, rad * pulse);
          eg.addColorStop(0, 'rgba(235,255,255,.95)');
          eg.addColorStop(0.16, 'rgba(130,240,255,.62)');
          eg.addColorStop(0.48, 'rgba(80,160,255,.2)');
          eg.addColorStop(1, 'rgba(60,120,255,0)');
          ctx.fillStyle = eg;
          ctx.beginPath(); ctx.arc(sx, sy, rad * pulse, 0, TAU); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,.85)';
          ctx.beginPath(); ctx.arc(sx, sy, o.r * 0.34 * zoomE, 0, TAU); ctx.fill();
        }
        // live deep safe zones glow faintly through the dark and release air bubbles
        for (const zone of game.hides) {
          if (!zone.limited || zone.retractT > 0 || zone.energy <= 0) continue;
          const sx = wrapDXW(zone.x - st.cam.x, W) * zoomE + w / 2;
          const sy = (zone.y - st.cam.y) * zoomE + h / 2;
          const rad = zone.r * 1.65 * zoomE;
          if (sx < -rad || sx > w + rad || sy < -rad || sy > h + rad) continue;
          const eg = ctx.createRadialGradient(sx, sy, 2, sx, sy, rad);
          const tint = zone.kind === 'vent' ? '255,150,80' : zone.kind === 'tubeworm' ? '110,255,220' : '150,210,255';
          eg.addColorStop(0, `rgba(${tint},.26)`);
          eg.addColorStop(0.55, `rgba(${tint},.09)`);
          eg.addColorStop(1, `rgba(${tint},0)`);
          ctx.fillStyle = eg;
          ctx.beginPath(); ctx.arc(sx, sy, rad, 0, TAU); ctx.fill();
          for (let k = 0; k < 3; k++) {
            const ph = ((t * 0.32 + k * 0.37 + zone.phase * 0.1) % 1 + 1) % 1;
            const bx = sx + Math.sin(t * 1.4 + k * 2.1 + zone.phase) * zone.r * 0.42 * zoomE;
            const by = sy - ph * zone.r * 1.3 * zoomE;
            ctx.strokeStyle = `rgba(190,245,255,${(0.45 * (1 - ph)).toFixed(3)})`;
            ctx.lineWidth = 1.8;
            ctx.beginPath(); ctx.arc(bx, by, 2.4 * zoomE + k, 0, TAU); ctx.stroke();
          }
        }
      }

      // off-screen indicators for hostiles that are actively hunting you
      const zoom = st.cam.zoom;
      const margin = 26;
      let shown = 0;
      ctx.save();
      for (const b of game.bots) {
        if (shown >= 10) break;
        if (b.state !== 'chase') continue;
        const sx = wrapDXW(b.x - st.cam.x, W) * zoom + w / 2;
        const sy = (b.y - st.cam.y) * zoom + h / 2;
        if (sx > -10 && sx < w + 10 && sy > -10 && sy < h + 10) continue;
        const cx = clamp(sx, margin, w - margin), cy = clamp(sy, margin, h - margin);
        const ang = Math.atan2(sy - h / 2, sx - w / 2);
        const pulse = 0.75 + 0.25 * Math.sin(t * 8 + b.phase);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ang);
        ctx.fillStyle = '#ff5d6c';
        ctx.globalAlpha = 0.65 + 0.35 * pulse;
        ctx.strokeStyle = '#05263f'; ctx.lineWidth = 3.5; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-9, -11); ctx.lineTo(-4, 0); ctx.lineTo(-9, 11); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.restore();
        shown++;
      }
      ctx.restore();

      // low health / drowning warning vignette
      const p = game.player;
      const lowHp = p.hp / p.maxHp < 0.3;
      const suffocating = !!game.drowning;
      if (game.status === 'playing' && (lowHp || suffocating)) {
        const a = 0.18 + 0.13 * Math.sin(t * 6);
        const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.32, w / 2, h / 2, Math.max(w, h) * 0.72);
        g.addColorStop(0, 'rgba(255,40,60,0)');
        g.addColorStop(1, suffocating && !lowHp ? `rgba(160,40,255,${a})` : `rgba(255,40,60,${a})`);
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }

      // vignette
      ctx.fillStyle = st.vignetteGrad;
      ctx.fillRect(0, 0, w, h);
    }

    // ---------------------------------------------------------------------------
    // Public API
    // ---------------------------------------------------------------------------

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(300, Math.round(rect.width || window.innerWidth || 390));
      const h = Math.max(300, Math.round(rect.height || window.innerHeight || 844));
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      if (w === st.width && h === st.height && dpr === st.dpr) return;
      st.width = w; st.height = h; st.dpr = dpr;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      st.bgGrad = null; st.vignetteGrad = null; st.shaftGrad = null;
    }

    function reset(game) {
      ensureSprites();
      ensureDecor(game);
      resize();
      const p = game.player;
      st.cam.x = p.x; st.cam.y = p.y;
      st.cam.zoom = baseZoom() * STAGE_ZOOM[p.stage];
      st.snap = true;
      st.shake = 0;
      st.clock = 0;
      st.particles.length = 0; st.texts.length = 0; st.rings.length = 0; st.bubbles.length = 0;
    }

    function ensureSprites() {
      if (!st.sprites) st.sprites = makeSprites();
    }

    function baseZoom() {
      const w = st.width || 390, h = st.height || 844;
      return clamp(Math.min(w / 760, h / 560), 0.95, 1.36);
    }

    function wrapXW(x, W) { return ((x % W) + W) % W; }
    function wrapDXW(dx, W) { dx = ((dx % W) + W) % W; return dx > W / 2 ? dx - W : dx; }
    function lerpX(a, b, k, W) { return wrapXW(a + wrapDXW(b - a, W) * k, W); }

    function render(game, dt, alpha) {
      if (!st.width || !st.height) resize();
      if (!st.sprites) ensureSprites();
      dt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.05);
      alpha = alpha === undefined ? 1 : clamp(alpha, 0, 1);
      st.clock += dt;
      ensureDecor(game);
      ensureGradients();

      const p = game.player;
      const W = game.width;
      const px = lerpX(p.px, p.x, alpha, W), py = lerp(p.py, p.y, alpha);

      // camera (wraps around the looping reef)
      const zoomTarget = baseZoom() * STAGE_ZOOM[p.stage];
      const tx = wrapXW(px + clamp(p.vx * 0.08, -36, 36), W);
      const ty = py + clamp(p.vy * 0.08, -36, 36);
      if (st.snap) {
        st.cam.x = tx; st.cam.y = ty; st.cam.zoom = zoomTarget; st.snap = false;
      } else {
        const ck = 1 - Math.exp(-6 * dt), zk = 1 - Math.exp(-2.6 * dt);
        st.cam.x = wrapXW(st.cam.x + wrapDXW(tx - st.cam.x, W) * ck, W);
        st.cam.y += (ty - st.cam.y) * ck;
        st.cam.zoom += (zoomTarget - st.cam.zoom) * zk;
      }
      st.shake = Math.max(0, st.shake - st.shake * 7 * dt - 7 * dt);
      const shx = st.shake > 0.05 ? (rnd() * 2 - 1) * st.shake : 0;
      const shy = st.shake > 0.05 ? (rnd() * 2 - 1) * st.shake : 0;

      updateFx(dt);

      const c = ctx;
      c.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = st.bgGrad;
      c.fillRect(0, 0, st.width, st.height);

      c.save();
      const zoom = st.cam.zoom;
      c.translate(st.width / 2 + shx, st.height / 2 + shy);
      c.scale(zoom, zoom);
      c.translate(-st.cam.x, -st.cam.y);
      const view = {
        x0: st.cam.x - st.width / 2 / zoom - 30,
        x1: st.cam.x + st.width / 2 / zoom + 30,
        y0: st.cam.y - st.height / 2 / zoom - 30,
        y1: st.cam.y + st.height / 2 / zoom + 30,
      };

      // Draw the looping world copies that overlap the viewport (seamless left/right wrap).
      const offsets = [0];
      if (view.x0 < 0) offsets.push(-W);
      if (view.x1 > W) offsets.push(W);
      for (const off of offsets) {
        const v = off === 0 ? view : { x0: view.x0 - off, x1: view.x1 - off, y0: view.y0, y1: view.y1 };
        c.save();
        // Clip each world copy to its own [off, off + W] tile so oversized backgrounds
        // cannot overpaint a neighbouring copy near the seam.
        c.beginPath();
        c.rect(off - 0.5, -4000, W + 1, 16000);
        c.clip();
        c.translate(off, 0);
        drawWorldFloor(v, game);
        drawHides('back', game, v);
        drawDecor(v);
        drawIslands(v, game);
        drawAmbientLife(game, v);
        drawRings();
        drawOrbs(game, v);
        drawFood(game, v);
        drawEntities(game, alpha, v);
        drawHides('front', game, v);
        drawPlayerMarker(game, alpha);
        drawEffects(off, W);
        c.restore();
      }
      c.restore();

      drawScreenFx(game, alpha);
    }

    /** Draw a static portrait of a stage (for the start screen and victory panel). */
    function drawPortrait(targetCanvas, stageIndex) {
      const stg = R.STAGES[clamp(stageIndex | 0, 0, R.STAGES.length - 1)];
      const w = targetCanvas.clientWidth || 56;
      const h = targetCanvas.clientHeight || 44;
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      targetCanvas.width = Math.round(w * dpr);
      targetCanvas.height = Math.round(h * dpr);
      const c = targetCanvas.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, h);
      const col = STAGE_COLORS[clamp(stageIndex | 0, 0, STAGE_COLORS.length - 1)];
      const glow = c.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, Math.max(w, h) * 0.56);
      glow.addColorStop(0, rgba(col, 0.24));
      glow.addColorStop(1, rgba(col, 0));
      c.fillStyle = glow;
      c.fillRect(0, 0, w, h);
      const fit = PORTRAIT_FIT[stg.key] || [3.95, 2.55];
      const u = Math.min(w / fit[0], h / fit[1]);
      c.save();
      c.translate(w / 2 - u * 0.18, h / 2 + u * 0.02);
      drawFish(c, stg.key, u, { time: 1.4, speed: 120, phase: 0.9 + stageIndex, bot: false, flying: true });
      c.restore();
    }

    return {
      resize, reset, render, onEvent, drawPortrait, ambientSummary,
      setReducedMotion(v) { st.reducedMotion = !!v; },
      _state: st,
    };
  }

  R.Render = { createRenderer, STAGE_COLORS };
})();
