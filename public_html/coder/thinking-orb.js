/* MorphOrb / ai-thiking-orb-and-input — porta para JS puro (sem build).
   Pílula de input que se transforma em bola, orbe de pontos, flash verde e
   cartão de resposta. Mesma timeline e mesmas curvas do componente React. */
(function () {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const fmt = (v) => String(Math.round(v * 1e4) / 1e4);

  const PILL_H = 60, BALL_SMALL = 60, ORB_D = 132, ORB_R = 66, CANVAS = 220, CARD_H = 108, FLY_D = 138;
  const pillW = () => Math.min(560, window.innerWidth - 32);
  const cardW = () => Math.min(320, window.innerWidth - 32);

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function cubicBezier(x1, y1, x2, y2) {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const sx = (t) => ((ax * t + bx) * t + cx) * t;
    const sy = (t) => ((ay * t + by) * t + cy) * t;
    const dx = (t) => (3 * ax * t + 2 * bx) * t + cx;
    const solve = (x) => {
      let t = x;
      for (let i = 0; i < 8; i++) {
        const e = sx(t) - x;
        if (Math.abs(e) < 1e-6) return t;
        const d = dx(t);
        if (Math.abs(d) < 1e-6) break;
        t -= e / d;
      }
      let lo = 0, hi = 1;
      t = x;
      for (let i = 0; i < 40; i++) {
        const e = sx(t);
        if (Math.abs(e - x) < 1e-6) break;
        if (x > e) lo = t; else hi = t;
        t = (hi - lo) / 2 + lo;
      }
      return t;
    };
    return (x) => (x <= 0 ? 0 : x >= 1 ? 1 : sy(solve(x)));
  }

  const E = {
    out: cubicBezier(0.22, 1, 0.36, 1),
    io: cubicBezier(0.65, 0, 0.35, 1),
    in: cubicBezier(0.4, 0, 1, 1),
    fly: cubicBezier(0.5, 0, 0.1, 1),
    grow: cubicBezier(0.3, 0, 0.2, 1),
    vortex: cubicBezier(0.6, 0, 0.2, 1),
    spring: cubicBezier(0.34, 1.4, 0.64, 1),
    card: cubicBezier(0.65, 0, 0.2, 1),
    lin: (t) => t,
  };
  const bez = (t, p0, c, p2) => (1 - t) * (1 - t) * p0 + 2 * (1 - t) * t * c + t * t * p2;

  /* ── timeline ── */
  const T = (ch, from, to, t0, t1, ease) => ({ ch, from, to, t0, t1, ease: ease || E.io });

  const launchTracks = (g) => [
    T('w', g.pw, g.pw - 12, 0, 100, E.out),
    T('oInput', 1, 0, 0, 160, E.in),
    T('inScale', 1, 0.6, 0, 160, E.in),
    T('oGlow', 1, 0, 0, 300, E.out),
    T('oAur', 1, 0, 0, 300, E.out),
    T('w', g.pw - 12, BALL_SMALL, 100, 560, E.io),
    T('h', PILL_H, PILL_H + 6, 380, 500, E.out),
    T('h', PILL_H + 6, BALL_SMALL, 500, 620, E.out),
    T('oPill', 1, 0, 300, 560, E.out),
    T('oBall', 0, 1, 300, 560, E.out),
    T('u', 0, 1, 620, 1500, E.fly),
    T('w', BALL_SMALL, FLY_D, 620, 1300, E.grow),
    T('h', BALL_SMALL, FLY_D, 620, 1300, E.grow),
    T('w', FLY_D, ORB_D, 1300, 1500, E.out),
    T('h', FLY_D, ORB_D, 1300, 1500, E.out),
    T('cHalo', 0, 0.6, 620, 1500, E.out),
    T('trail', 0, 1, 700, 800, E.out),
    T('trail', 1, 0, 1300, 1500, E.in),
  ];

  const ASSEMBLE = [
    T('oRing', 1, 0, 0, 300, E.out),
    T('oBall', 1, 0, 0, 260, E.out),
    T('orb.k', 0, 1, 0, 800, E.out),
    T('orb.alpha', 0, 1, 0, 800, E.out),
    T('orb.spin', 0, 0.9, 0, 800, E.out),
    T('orb.pop', 1, 1.05, 0, 420, E.out),
    T('orb.pop', 1.05, 1, 420, 800, E.io),
    T('sOp', 0, 1, 300, 620, E.out),
    T('sTy', 6, 0, 300, 620, E.out),
  ];

  const RESOLVE = [
    T('orb.sweep', 0, 1, 0, 700, E.io),
    T('orb.spin', 0.9, 0.3, 0, 700, E.out),
    T('orb.gain', 1, 0, 0, 700, E.out),
    T('orb.floor', 0, 0.95, 400, 900, E.out),
    T('orb.rad', 0, 0.15, 400, 900, E.out),
    T('orb.pop', 1, 1.04, 600, 800, E.out),
    T('orb.pop', 1.04, 1, 800, 900, E.out),
  ];

  const CONDENSE = [
    T('orb.pop', 1, 1.06, 0, 120, E.out),
    T('sOp', 1, 0, 0, 160, E.in),
    T('sTy', 0, -6, 0, 160, E.in),
    T('orb.k', 1, 0, 120, 640, E.vortex),
    T('orb.vortex', 0, 1.6, 120, 640, E.vortex),
    T('oGreen', 0, 1, 260, 700, E.spring),
    T('gs', 0.55, 1, 260, 700, E.spring),
    T('pulse', 0, 1, 320, 760, E.out),
    T('oHalo', 0, 0.35, 380, 700, E.out),
    T('orb.alpha', 1, 0, 500, 800, E.out),
  ];

  const unfoldTracks = (g, tw) => [
    T('w', ORB_D, 124, 0, 90, E.in),
    T('h', ORB_D, 124, 0, 90, E.in),
    T('w', 124, g.cw, 90, 700, E.card),
    T('h', 124, CARD_H, 90, 700, E.out),
    T('r', ORB_D / 2, 20, 90, 700, E.io),
    T('oGreen', 1, 0, 200, 560, E.out),
    T('oCard', 0, 1, 200, 560, E.out),
    T('oHalo', 0.35, 0, 300, 700, E.out),
    T('cHalo', 0.6, 0.22, 300, 700, E.out),
    T('hOp', 0, 1, 520, 840, E.out),
    T('dotS', 0, 1, 520, 840, E.spring),
    T('wp', 0, 1, 600, 600 + tw, E.lin),
    T('bloom', 1, 0.625, 700, 1200, E.io),
  ];

  const R_OUT = [
    T('oInput', 1, 0, 0, 140, E.out),
    T('oPill', 1, 0, 0, 200, E.out),
    T('oGlow', 1, 0, 0, 200, E.out),
    T('oAur', 1, 0, 0, 200, E.out),
    T('oRing', 1, 0, 0, 200, E.out),
  ];
  const R_IN = [
    T('orb.alpha', 0, 1, 0, 200, E.out),
    T('sOp', 0, 1, 0, 200, E.out),
    T('cHalo', 0, 0.6, 0, 200, E.out),
  ];
  const R_RESOLVE = [T('orb.sweep', 0, 1, 0, 250, E.io), T('orb.floor', 0, 0.95, 0, 250, E.out)];
  const R_CONDENSE = [
    T('oGreen', 0, 1, 0, 250, E.out),
    T('orb.alpha', 1, 0, 0, 250, E.out),
    T('sOp', 1, 0, 0, 250, E.out),
  ];
  const R_GREEN_OUT = [T('oGreen', 1, 0, 0, 120, E.out)];
  const rCardIn = (tw) => [
    T('oCard', 0, 1, 0, 250, E.out),
    T('hOp', 0, 1, 0, 250, E.out),
    T('wp', 0, 1, 0, tw, E.lin),
    T('bloom', 1, 0.625, 0, 250, E.out),
  ];

  const FADE = ['oGlow', 'oAur', 'oPill', 'oBall', 'oGreen', 'oCard', 'oRing', 'oInput', 'oHalo', 'sOp', 'orb.alpha', 'trail'];
  const INIT = {
    h: PILL_H, r: 999, oGlow: 1, oHalo: 0, oPill: 1, oBall: 0, oGreen: 0, oCard: 0, oRing: 1, oInput: 1, inScale: 1, oAur: 1,
    gs: 0.55, cs: 1, hOp: 0, dotS: 0, bloom: 1, u: 0, yOff: 0, trail: 0, pulse: -1, sOp: 0, sTy: 6, cHalo: 0, wp: 0,
    'orb.k': 0, 'orb.alpha': 0, 'orb.spin': 0, 'orb.pop': 1, 'orb.sweep': 0, 'orb.vortex': 0, 'orb.gain': 1, 'orb.floor': 0, 'orb.rad': 0,
  };
  const ORB_KEYS = ['k', 'alpha', 'spin', 'sweep', 'pop', 'vortex', 'gain', 'floor', 'rad'];

  /* ── orbe de pontos ── */
  const RINGS = 16;
  const DOTS = (function () {
    const rand = mulberry32(7);
    const out = [];
    for (let k = 0; k < RINGS; k++) {
      const y = 1 - ((k + 0.5) / RINGS) * 2;
      const r = Math.sqrt(1 - y * y);
      const m = Math.max(4, Math.round(30 * r));
      for (let j = 0; j < m; j++) {
        const a = (j / m) * TAU + k * 0.35;
        out.push({ x: Math.cos(a) * r, y, z: Math.sin(a) * r, u: (1 - y) / 2, seed: rand() * 6.283 });
      }
    }
    return out;
  })();
  const N = DOTS.length;
  const DX = Float32Array.from(DOTS, (d) => d.x);
  const DY = Float32Array.from(DOTS, (d) => d.y);
  const DZ = Float32Array.from(DOTS, (d) => d.z);
  const DU = Float32Array.from(DOTS, (d) => d.u);
  const DS = Float32Array.from(DOTS, (d) => d.seed);

  const G_STEPS = 24, A_STEPS = 48;
  const COLORS = (function () {
    const out = [];
    for (let gi = 0; gi <= G_STEPS; gi++) {
      const g = gi / G_STEPS;
      const r = Math.round(lerp(235, 52, g)), gg = Math.round(lerp(235, 211, g)), b = Math.round(lerp(235, 153, g));
      for (let ai = 0; ai <= A_STEPS; ai++) out.push('rgba(' + r + ',' + gg + ',' + b + ',' + (ai / A_STEPS).toFixed(3) + ')');
    }
    return out;
  })();

  function createOrb(canvas, getSpeed, isReduced) {
    const P = { k: 0, alpha: 0, spin: 0, rot: 0, sweep: 0, pop: 1, vortex: 0, gain: 1, floor: 0, rad: 0, prog: 0 };
    const ctx = canvas.getContext('2d');
    const lit = new Float32Array(N);
    const SX = new Float32Array(N), SY = new Float32Array(N), SR = new Float32Array(N), SD = new Float32Array(N);
    const SC = new Int16Array(N);
    const pw = [1, 0, 0, 0];
    let time = 0, raf = 0, last = 0, dead = false;

    const reset = () => {
      P.k = 0; P.alpha = 0; P.spin = 0; P.rot = 0; P.sweep = 0; P.pop = 1; P.vortex = 0; P.gain = 1; P.floor = 0; P.rad = 0; P.prog = 0;
      lit.fill(0);
      pw[0] = 1; pw[1] = 0; pw[2] = 0; pw[3] = 0;
      time = isReduced() ? 1.2 : 0;
    };
    reset();
    if (!ctx) return { P, ensure() {}, reset, destroy() {} };

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(CANVAS * dpr);
    canvas.height = Math.round(CANVAS * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const S = 0.6, CP = Math.cos(0.35), SP = Math.sin(0.35), C0 = CANVAS / 2;

    const draw = (dt) => {
      ctx.clearRect(0, 0, CANVAS, CANVAS);
      time += dt;
      P.rot += P.spin * dt;
      const yaw = P.rot + P.vortex, cyw = Math.cos(yaw), syw = Math.sin(yaw);
      const stepW = dt / 0.35;
      for (let q = 0; q < 4; q++) {
        const d = (q === P.prog ? 1 : 0) - pw[q];
        pw[q] += Math.abs(d) <= stepW ? d : d > 0 ? stepW : -stepW;
      }
      const decay = Math.exp(-dt / 0.5);
      const h0 = (time * 300) % N, h3 = (time * 480) % N;
      const a1 = time * 0.8, b1 = Math.sin(time * 0.5) * 0.9;
      const f1x = Math.cos(b1) * Math.cos(a1), f1y = Math.sin(b1), f1z = Math.cos(b1) * Math.sin(a1);
      const a2 = time * 0.55 + 2.1, b2 = Math.cos(time * 0.42) * 0.9;
      const f2x = Math.cos(b2) * Math.cos(a2), f2y = Math.sin(b2), f2z = Math.cos(b2) * Math.sin(a2);
      const lat = Math.sin(time * 2.2);
      const swirlK = P.vortex * 1.5;

      for (let n = 0; n < N; n++) {
        const dx = DX[n], dy = DY[n], dz = DZ[n], u = DU[n];
        let pulse = 0;
        if (pw[0] > 0.001) {
          let dd = Math.abs(n - h0); if (dd > N - dd) dd = N - dd;
          const v = Math.max(0, 1 - dd / 16);
          pulse = Math.max(pulse, v * v * pw[0]);
        }
        if (pw[1] > 0.001) {
          const v1 = Math.max(0, (dx * f1x + dy * f1y + dz * f1z - 0.72) / 0.28);
          const v2 = Math.max(0, (dx * f2x + dy * f2y + dz * f2z - 0.72) / 0.28);
          const v = Math.max(v1, v2);
          pulse = Math.max(pulse, v * v * pw[1]);
        }
        if (pw[2] > 0.001) {
          const e = dy - lat;
          const v = Math.max(0, 1 - (e * e) / 0.02);
          pulse = Math.max(pulse, v * v * pw[2]);
        }
        if (pw[3] > 0.001) {
          let dd = Math.abs(n - h3); if (dd > N - dd) dd = N - dd;
          const v = Math.max(0, 1 - dd / 22);
          pulse = Math.max(pulse, v * v * pw[3]);
        }
        const l = Math.max(lit[n] * decay, pulse * P.gain);
        lit[n] = l;

        const ki = clamp01(P.k * (1 + S) - S * u);
        if (ki <= 0.001) { SC[n] = -1; continue; }
        const eo = E.out(ki), kk = eo * P.pop;

        const x1 = dx * cyw + dz * syw, z1 = -dx * syw + dz * cyw;
        const y2 = dy * CP - z1 * SP, z2 = dy * SP + z1 * CP;
        const f = 2.8 / (2.8 - z2), depth = (z2 + 1) / 2;
        let ox = x1 * ORB_R * kk * f, oy = -y2 * ORB_R * kk * f;
        if (swirlK > 0.001) {
          const sw = (1 - ki) * swirlK, cc = Math.cos(sw), ss = Math.sin(sw);
          const tx = ox * cc - oy * ss;
          oy = ox * ss + oy * cc;
          ox = tx;
        }

        const g = clamp01((P.sweep * 1.4 - u) / 0.4);
        let a = 0.1 + 0.035 * Math.sin(DS[n] + time * 1.6) * (1 - g) + 0.32 * depth * depth + 0.75 * l * (1 - g) + g * (0.55 + 0.4 * depth) + 2 * g * (1 - g);
        a = Math.max(a, P.floor * (0.7 + 0.3 * depth));
        if (a > 1) a = 1;
        a *= eo * P.alpha;

        SX[n] = C0 + ox;
        SY[n] = C0 + oy;
        SD[n] = depth;
        SR[n] = (1.15 * (0.45 + 0.75 * depth) * f + 0.9 * l + g * 0.25) * (1 + P.rad) * (0.4 + 0.6 * eo);
        const ai = Math.round(a * A_STEPS), gi = Math.round(g * G_STEPS);
        SC[n] = ai <= 0 ? -1 : gi * (A_STEPS + 1) + ai;
      }

      for (let pass = 0; pass < 2; pass++) {
        for (let n = 0; n < N; n++) {
          const c = SC[n];
          if (c < 0) continue;
          if ((SD[n] >= 0.5) !== (pass === 1)) continue;
          ctx.fillStyle = COLORS[c];
          ctx.beginPath();
          ctx.arc(SX[n], SY[n], SR[n], 0, TAU);
          ctx.fill();
        }
      }
    };

    const frame = (now) => {
      raf = 0;
      if (dead) return;
      const dt = isReduced() ? 0 : Math.max(0, Math.min(0.05, (now - last) / 1000)) * getSpeed();
      last = now;
      draw(dt);
      if (P.alpha > 0.002) raf = requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, CANVAS, CANVAS);
    };

    const ensure = () => {
      if (raf || dead || P.alpha <= 0.002) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };

    return {
      P, ensure, reset,
      destroy() { dead = true; if (raf) cancelAnimationFrame(raf); raf = 0; },
    };
  }

  /* ── CSS ── */
  const CSS = `
  .mo-root {
    position: fixed; inset: 0; z-index: 110; overflow: hidden;
    background: #0b0b0b; color: #f4f4f4;
    font-family: Inter, system-ui, -apple-system, sans-serif;
    display: none;
  }
  .mo-root.open { display: block; animation: mo-fade-in .25s ease both; }
  .mo-bg { position: absolute; inset: 0; background: radial-gradient(120% 80% at 50% 118%, rgba(244,244,244,.07), transparent 62%); }
  .mo-halo {
    position: absolute; left: 50%; top: 46%; width: 560px; height: 560px; transform: translate(-50%,-50%);
    background: radial-gradient(circle, rgba(244,244,244,.12), transparent 62%);
    opacity: var(--oCenter, 0); pointer-events: none;
  }
  .mo-mover { position: absolute; left: 50%; top: 46%; will-change: transform; }
  .mo-actor {
    position: absolute; left: 0; top: 0; transform: translate(-50%,-50%);
    width: var(--w, 560px); height: var(--h, 60px); border-radius: var(--r, 999px);
    transition: none;
  }
  .mo-actor[data-shake] { animation: mo-shake .24s ease; }
  .mo-surface, .mo-ball, .mo-green, .mo-card, .mo-ring, .mo-underglow, .mo-input, .mo-answer {
    position: absolute; inset: 0; border-radius: inherit;
  }
  .mo-underglow {
    opacity: var(--oGlow, 1); pointer-events: none;
    box-shadow: 0 24px 60px -18px rgba(0,0,0,.8), 0 0 0 1px rgba(244,244,244,.06);
  }
  .mo-surface {
    opacity: var(--oPill, 1);
    background: color-mix(in oklab, #f4f4f4 8%, #141414);
    border: 1px solid rgba(244,244,244,.1);
    box-shadow: inset 0 1px 0 rgba(244,244,244,.08), 0 18px 40px -22px rgba(0,0,0,.9);
    overflow: hidden;
  }
  .mo-aurora { position: absolute; inset: -60%; opacity: var(--oAur, 1); filter: blur(46px); }
  .mo-aurora i {
    position: absolute; display: block; width: 58%; height: 104%; border-radius: 50%;
    background: radial-gradient(circle, rgba(217,119,87,.42), transparent 68%);
    animation: mo-drift 7s ease-in-out infinite alternate;
  }
  .mo-aurora i:nth-child(1) { left: -6%; top: 12%; }
  .mo-aurora i:nth-child(2) { left: 34%; top: -18%; background: radial-gradient(circle, rgba(120,170,255,.3), transparent 68%); animation-duration: 9s; }
  .mo-aurora i:nth-child(3) { left: 62%; top: 26%; background: radial-gradient(circle, rgba(52,211,153,.26), transparent 68%); animation-duration: 11s; }
  .mo-aurora i:nth-child(4) { left: 18%; top: 58%; background: radial-gradient(circle, rgba(244,244,244,.2), transparent 68%); animation-duration: 8s; }
  .mo-ball {
    opacity: var(--oBall, 0); border-radius: 50%;
    background: radial-gradient(circle at 34% 28%, #ffffff, #d8d8d8 62%, #b9b9b9);
    box-shadow: 0 10px 30px -10px rgba(0,0,0,.8);
  }
  .mo-ring {
    opacity: var(--oRing, 1); border-radius: 999px;
    border: 1px solid rgba(244,244,244,.12); pointer-events: none;
  }
  .mo-green {
    opacity: var(--oGreen, 0); border-radius: 50%; transform: scale(var(--gs, .55));
    background: radial-gradient(circle at 40% 34%, #6ee7b7, #34d399 55%, #059669);
    box-shadow: 0 0 60px -6px rgba(52,211,153,.6);
  }
  .mo-card {
    opacity: var(--oCard, 0);
    background: color-mix(in oklab, #f4f4f4 6%, #101010);
    border: 1px solid rgba(244,244,244,.1);
    box-shadow: 0 26px 60px -30px rgba(0,0,0,.95);
  }
  .mo-input {
    display: flex; align-items: center; gap: 10px; padding: 0 12px 0 16px;
    opacity: var(--oInput, 1); transform: scale(var(--inScale, 1));
    pointer-events: none;
  }
  .mo-root[data-phase="idle"] .mo-input, .mo-root[data-phase="reset"] .mo-input { pointer-events: auto; }
  .mo-spark { width: 17px; height: 17px; color: #9e9b93; flex: none; }
  .mo-root .mo-field {
    flex: 1; min-width: 0; height: 100%; border: 0; outline: none; background: transparent;
    color: #f4f4f4; font-size: 15px; font-family: inherit; border-radius: 0;
  }
  .mo-root .mo-field:focus { box-shadow: none; border: 0; outline: none; }
  .mo-field::placeholder { color: #7c7a74; }
  .mo-root .mo-send:focus-visible, .mo-root .mo-reset:focus-visible, .mo-root .mo-close:focus-visible {
    outline: none; box-shadow: 0 0 0 2px rgba(244,244,244,.35);
  }
  .mo-send {
    width: 36px; height: 36px; flex: none; border-radius: 50%; border: 0; cursor: pointer;
    display: grid; place-items: center; background: rgba(244,244,244,.1); color: #6f6d68;
    transition: background .18s ease, color .18s ease, transform .12s ease;
  }
  .mo-send svg { width: 16px; height: 16px; }
  .mo-send[data-ready] { background: #d97757; color: #fff; }
  .mo-send[data-ready]:hover { background: #e08a6d; }
  .mo-send:active { transform: scale(.94); }
  .mo-orb { position: absolute; left: 50%; top: 50%; width: 220px; height: 220px; margin: -110px 0 0 -110px; pointer-events: none; }
  .mo-pulse {
    position: absolute; inset: 0; border-radius: 50%; pointer-events: none; opacity: 0;
    box-shadow: 0 0 0 2px rgba(52,211,153,.5), 0 0 40px 8px rgba(52,211,153,.25);
  }
  .mo-answer {
    padding: 14px 16px; opacity: var(--hOp, 0); overflow: hidden; pointer-events: none;
  }
  .mo-root[data-phase="answered"] .mo-answer { pointer-events: auto; }
  .mo-a-head {
    display: flex; align-items: center; gap: 7px; font-size: 11px; letter-spacing: .04em;
    text-transform: uppercase; color: #9e9b93; margin-bottom: 6px;
  }
  .mo-a-dot { width: 6px; height: 6px; border-radius: 50%; background: #34d399; display: block; }
  .mo-a-body { margin: 0; font-size: 13.5px; line-height: 1.5; color: #eceae5; max-height: 60px; overflow: auto; }
  .mo-w { display: inline-block; opacity: 0; }
  .mo-status {
    position: absolute; left: 50%; top: calc(46% + 108px); transform: translateX(-50%) translateY(var(--sTy, 6px));
    opacity: var(--sOp, 0); height: 22px; display: flex; align-items: center; justify-content: center;
    font-size: 13px; color: #9e9b93; white-space: nowrap; pointer-events: none;
  }
  .mo-lab { position: absolute; display: flex; align-items: center; gap: 8px; }
  .mo-lab.mo-in { animation: mo-in .3s ease both; }
  .mo-lab.mo-out { animation: mo-out .3s ease both; }
  .mo-lab-done { color: #34d399; }
  .mo-dots { display: inline-flex; gap: 3px; }
  .mo-dots i { width: 4px; height: 4px; border-radius: 50%; background: currentColor; display: block; animation: mo-dot 1.2s ease-in-out infinite; }
  .mo-dots i:nth-child(2) { animation-delay: .15s; }
  .mo-dots i:nth-child(3) { animation-delay: .3s; }
  .mo-reset {
    position: absolute; left: 50%; bottom: 32px; transform: translateX(-50%);
    padding: 9px 18px; border-radius: 999px; cursor: pointer;
    border: 1px solid rgba(244,244,244,.14); background: rgba(244,244,244,.05); color: #eceae5;
    font-size: 13px; font-family: inherit; opacity: 0; pointer-events: none;
    transition: opacity .25s ease, background .18s ease;
  }
  .mo-root[data-phase="answered"] .mo-reset { opacity: 1; pointer-events: auto; }
  .mo-reset:hover { background: rgba(244,244,244,.1); }
  .mo-trail {
    position: absolute; left: 0; top: 0; width: 100px; height: 100px; border-radius: 50%;
    background: radial-gradient(circle, rgba(244,244,244,.9), transparent 70%);
    opacity: 0; pointer-events: none; transform: translate(-50%,-50%);
  }
  .mo-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  .mo-close {
    position: absolute; right: 16px; top: 16px; width: 36px; height: 36px; border-radius: 10px;
    border: 1px solid rgba(244,244,244,.12); background: rgba(244,244,244,.04); color: #9e9b93;
    cursor: pointer; font-size: 14px; line-height: 1;
  }
  .mo-close:hover { color: #f4f4f4; background: rgba(244,244,244,.1); }
  @keyframes mo-spin { to { --angle: 360deg; } }
  @keyframes mo-drift { from { transform: translateX(-14%); } to { transform: translateX(14%); } }
  @keyframes mo-dot { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }
  @keyframes mo-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
  @keyframes mo-out { from { opacity: 1; transform: none; } to { opacity: 0; transform: translateY(-6px); } }
  @keyframes mo-fade-in { from { opacity: 0; } to { opacity: 1; } }
  @keyframes mo-shake {
    0%, 100% { transform: translate(-50%, -50%); }
    25% { transform: translate(calc(-50% - 4px), -50%); }
    75% { transform: translate(calc(-50% + 4px), -50%); }
  }
  @media (prefers-reduced-motion: reduce) {
    .mo-root.open, .mo-lab.mo-in, .mo-lab.mo-out, .mo-actor[data-shake] { animation: none; }
    .mo-aurora i, .mo-dots i { animation: none; }
  }`;

  function injectCss() {
    if (document.getElementById('mo-css')) return;
    const s = document.createElement('style');
    s.id = 'mo-css';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  /* ── componente ── */
  class ThinkingOrb {
    constructor(opts) {
      injectCss();
      this.opts = opts || {};
      this.host = this.opts.host;
      this.onSubmit = this.opts.onSubmit || function () { return Promise.resolve('Pronto.'); };
      this.minThink = this.opts.minThinkMs != null ? this.opts.minThinkMs : 2600;
      this.speed = this.opts.speed || 1;
      this.labels = this.opts.labels || ['Pensando', 'Buscando', 'Analisando', 'Redigindo'];
      this.doneLabel = this.opts.doneLabel || 'Pronto';
      this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      this.vals = {};
      this.dirty = new Set();
      this.CH = {};
      this.busy = false;
      this.idling = false;
      this.epoch = 0;
      this.hist = [];
      this.trailVis = 0;
      this.wStagger = 45;
      this.wDur = 320;

      this.build();
      this.geo = { pw: pillW(), cw: cardW(), H: this.homeDy(), dir: -1 };
      this.orb = createOrb(this.canvas, () => this.speed, () => this.reduced);
      this.channels();
      this.resetChannels();
      this.bind();
    }

    homeDy() {
      const h = this.root ? this.root.clientHeight || window.innerHeight : window.innerHeight;
      return h * 0.54 - 96;
    }

    build() {
      const host = this.host;
      host.innerHTML =
        '<div class="mo-root" data-phase="idle">' +
        '  <div class="mo-bg" aria-hidden="true"></div>' +
        '  <div class="mo-halo" aria-hidden="true"></div>' +
        '  <div class="mo-mover">' +
        '    <span class="mo-trail" aria-hidden="true"></span>'.repeat(1) +
        '    <div class="mo-actor">' +
        '      <div class="mo-underglow" aria-hidden="true"></div>' +
        '      <div class="mo-surface" aria-hidden="true"><div class="mo-aurora"><i></i><i></i><i></i><i></i></div></div>' +
        '      <div class="mo-ball" aria-hidden="true"></div>' +
        '      <div class="mo-green" aria-hidden="true"></div>' +
        '      <div class="mo-card" aria-hidden="true"></div>' +
        '      <div class="mo-ring" aria-hidden="true"></div>' +
        '      <form class="mo-input" autocomplete="off">' +
        '        <svg class="mo-spark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3.5l1.7 4.8 4.8 1.7-4.8 1.7L10 16.5l-1.7-4.8L3.5 10l4.8-1.7L10 3.5z"/><path d="M18 14.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z"/></svg>' +
        '        <input class="mo-field" type="text" maxlength="200" placeholder="Pergunte qualquer coisa…" aria-label="Pergunte qualquer coisa" spellcheck="false">' +
        '        <button type="submit" class="mo-send" aria-label="Enviar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="M5.5 11.5L12 5l6.5 6.5"/></svg></button>' +
        '      </form>' +
        '      <canvas class="mo-orb" aria-hidden="true"></canvas>' +
        '      <div class="mo-pulse" aria-hidden="true"></div>' +
        '      <div class="mo-answer" tabindex="-1" role="group" aria-label="Resposta">' +
        '        <div class="mo-a-head"><i class="mo-a-dot" aria-hidden="true"></i><span>Resposta</span></div>' +
        '        <p class="mo-a-body"></p>' +
        '      </div>' +
        '    </div>' +
        '  </div>' +
        '  <div class="mo-status" aria-hidden="true"></div>' +
        '  <button type="button" class="mo-reset">Nova pergunta</button>' +
        '  <div class="mo-live" role="status" aria-live="polite"></div>' +
        '  <button type="button" class="mo-close" aria-label="Fechar">✕</button>' +
        '</div>';

      this.root = host.querySelector('.mo-root');
      this.mover = host.querySelector('.mo-mover');
      this.actor = host.querySelector('.mo-actor');
      this.form = host.querySelector('.mo-input');
      this.field = host.querySelector('.mo-field');
      this.send = host.querySelector('.mo-send');
      this.canvas = host.querySelector('.mo-orb');
      this.pulse = host.querySelector('.mo-pulse');
      this.status = host.querySelector('.mo-status');
      this.answer = host.querySelector('.mo-answer');
      this.body = host.querySelector('.mo-a-body');
      this.resetBtn = host.querySelector('.mo-reset');
      this.live = host.querySelector('.mo-live');
      this.ghosts = Array.prototype.slice.call(host.querySelectorAll('.mo-trail'));

      // 6 fantasmas da cauda
      for (let i = 1; i < 6; i++) {
        const g = this.ghosts[0].cloneNode();
        this.ghosts[0].parentNode.insertBefore(g, this.ghosts[0]);
        this.ghosts.push(g);
      }
    }

    channels() {
      const setVar = (n) => (v) => this.actor.style.setProperty('--' + n, fmt(v));
      ['oGlow', 'oHalo', 'oPill', 'oBall', 'oGreen', 'oCard', 'oRing', 'oInput', 'oAur', 'gs', 'cs', 'hOp', 'dotS', 'bloom']
        .forEach((n) => { this.CH[n] = setVar(n); });
      ['w', 'h', 'r'].forEach((n) => {
        this.CH[n] = (v) => {
          this.actor.style.setProperty('--' + n, fmt(v) + 'px');
          if (n === 'w') this.curD = v;
        };
      });
      this.CH.inScale = (v) => {
        this.actor.style.setProperty('--inScale', fmt(v));
        this.form.style.filter = v >= 0.999 ? 'none' : 'blur(' + fmt((1 - v) * 15) + 'px)';
      };
      this.CH.sOp = (v) => this.status.style.setProperty('--sOp', fmt(v));
      this.CH.sTy = (v) => this.status.style.setProperty('--sTy', fmt(v));
      this.CH.cHalo = (v) => this.root.style.setProperty('--oCenter', fmt(v));
      this.CH.u = () => this.applyPath();
      this.CH.yOff = () => this.applyPath();
      this.CH.trail = (v) => { this.trailVis = v; this.renderTrail(); };
      this.CH.pulse = (v) => {
        if (v < 0) { this.pulse.style.opacity = '0'; return; }
        this.pulse.style.opacity = fmt(0.5 * (1 - v));
        this.pulse.style.transform = 'scale(' + fmt(1 + v) + ')';
      };
      this.CH.wp = (v) => this.applyWords(v);
      ORB_KEYS.forEach((name) => {
        this.CH['orb.' + name] = (v) => {
          this.orb.P[name] = v;
          if (name === 'alpha') this.orb.ensure();
        };
      });
    }

    set(ch, v) { this.vals[ch] = v; this.dirty.add(ch); }
    flush() { this.dirty.forEach((ch) => this.CH[ch] && this.CH[ch](this.vals[ch])); this.dirty.clear(); }
    setNow(ch, v) { this.vals[ch] = v; if (this.CH[ch]) this.CH[ch](v); }

    resetChannels() {
      this.setNow('w', this.geo.pw);
      Object.keys(INIT).forEach((ch) => this.setNow(ch, INIT[ch]));
    }

    /* ── caminho + cauda ── */
    applyPath() {
      const u = this.vals.u || 0, H = this.geo.H;
      this.curX = bez(u, 0, this.geo.dir * 0.3 * H, 0);
      this.curY = bez(u, H, 0.6 * H, 0) + (this.vals.yOff || 0);
      this.mover.style.transform = 'translate3d(' + this.curX.toFixed(2) + 'px,' + this.curY.toFixed(2) + 'px,0)';
      const now = performance.now();
      this.hist.push({ t: now, x: this.curX, y: this.curY, d: this.curD || BALL_SMALL });
      while (this.hist.length > 2 && this.hist[0].t < now - 500) this.hist.shift();
      this.renderTrail();
    }

    sampleAt(t) {
      const h = this.hist, n = h.length;
      if (!n) return { x: 0, y: 0, d: 0 };
      if (t <= h[0].t) return h[0];
      for (let i = n - 1; i > 0; i--) {
        const a = h[i - 1], b = h[i];
        if (t >= a.t) {
          if (t >= b.t) return b;
          const k = (t - a.t) / (b.t - a.t || 1);
          return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), d: lerp(a.d, b.d, k) };
        }
      }
      return h[n - 1];
    }

    renderTrail() {
      if (this.trailVis <= 0.001) {
        this.ghosts.forEach((g) => { g.style.opacity = '0'; });
        return;
      }
      const now = performance.now();
      for (let i = 0; i < this.ghosts.length; i++) {
        const s = this.sampleAt(now - (i + 1) * 45);
        const k = (s.d * (1 - 0.08 * (i + 1))) / 100;
        const g = this.ghosts[i];
        g.style.transform = 'translate3d(' + (s.x - this.curX).toFixed(2) + 'px,' + (s.y - this.curY).toFixed(2) + 'px,0) translate(-50%,-50%) scale(' + k.toFixed(3) + ')';
        g.style.opacity = (0.28 * Math.pow(1 - i / 6, 1.5) * this.trailVis).toFixed(3);
      }
    }

    applyWords(v) {
      const nodes = this.body.querySelectorAll('.mo-w');
      const total = (nodes.length - 1) * this.wStagger + this.wDur;
      const time = v * total;
      nodes.forEach((el, i) => {
        const p = E.out(clamp01((time - i * this.wStagger) / this.wDur));
        el.style.opacity = fmt(p);
        el.style.transform = p >= 0.999 || this.reduced ? 'none' : 'translateY(' + fmt((1 - p) * 4) + 'px)';
        el.style.filter = p >= 0.999 || this.reduced ? 'none' : 'blur(' + fmt((1 - p) * 4) + 'px)';
      });
    }

    /* ── UI ── */
    setPhase(p) {
      this.phase = p;
      this.root.dataset.phase = p;
    }

    swapLabel(name) {
      const cur = this.status.querySelector('.mo-lab.mo-in');
      if (cur && cur.dataset.name === name) return;
      if (cur) {
        cur.classList.remove('mo-in');
        cur.classList.add('mo-out');
        setTimeout(() => cur.remove(), 320);
      }
      const el = document.createElement('span');
      el.className = 'mo-lab mo-in';
      el.dataset.name = name;
      el.innerHTML = name === this.doneLabel
        ? '<span class="mo-lab-done">' + name + '</span>'
        : '<span>' + name + '</span><span class="mo-dots" aria-hidden="true"><i></i><i></i><i></i></span>';
      this.status.appendChild(el);
    }

    resetLabel() {
      const cur = this.status.querySelector('.mo-lab.mo-in');
      if (cur) { cur.classList.remove('mo-in'); cur.classList.add('mo-out'); setTimeout(() => cur.remove(), 320); }
    }

    setAnswer(text) {
      this.body.innerHTML = '';
      const words = String(text || '').split(/\s+/).filter(Boolean);
      words.forEach((w, i) => {
        const s = document.createElement('span');
        s.className = 'mo-w';
        s.textContent = w;
        this.body.appendChild(s);
        if (i < words.length - 1) this.body.appendChild(document.createTextNode(' '));
      });
    }

    announce(s) { this.live.textContent = s; }
    lock(on) { this.form.toggleAttribute('inert', on); }

    /* ── motor de timeline ── */
    play(tracks, sig) {
      return new Promise((res) => {
        if (sig.aborted) return res();
        const end = tracks.reduce((m, k) => Math.max(m, k.t1), 0);
        const done = new Set();
        let raf = 0, t = 0, last = performance.now();
        const onAbort = () => { cancelAnimationFrame(raf); res(); };
        const finish = () => { sig.removeEventListener('abort', onAbort); res(); };
        const step = (now) => {
          const dt = Math.max(0, Math.min(100, now - last));
          last = now;
          t += dt * this.speed;
          for (const k of tracks) {
            if (done.has(k) || t < k.t0) continue;
            const p = Math.min(1, (t - k.t0) / Math.max(1, k.t1 - k.t0));
            this.set(k.ch, k.from + (k.to - k.from) * (k.ease || E.io)(p));
            if (p === 1) done.add(k);
          }
          this.flush();
          if (t >= end) finish(); else raf = requestAnimationFrame(step);
        };
        sig.addEventListener('abort', onAbort, { once: true });
        raf = requestAnimationFrame(step);
      });
    }

    sleep(ms, sig) {
      return new Promise((res) => {
        if (sig.aborted) return res();
        let id = 0;
        const onAbort = () => { clearTimeout(id); res(); };
        id = setTimeout(() => { sig.removeEventListener('abort', onAbort); res(); }, Math.max(0, ms));
        sig.addEventListener('abort', onAbort, { once: true });
      });
    }

    async labelLoop(sig, ctl) {
      let i = 0;
      for (;;) {
        await this.sleep(1150 / this.speed, sig);
        if (sig.aborted || ctl.stop) return;
        i = (i + 1) % this.labels.length;
        this.orb.P.prog = i % 4;
        this.swapLabel(this.labels[i]);
      }
    }

    async run(text, sig) {
      const reduced = this.reduced;
      const go = async (tracks) => {
        await this.play(tracks, sig);
        if (sig.aborted) throw 'abort';
      };
      try {
        this.setPhase('launch');
        this.hist.length = 0;
        if (!reduced) {
          await go(launchTracks(this.geo));
          this.setNow('r', ORB_D / 2);
          this.setPhase('assemble');
          await go(ASSEMBLE);
        } else {
          await go(R_OUT);
          this.setNow('u', 1); this.setNow('w', ORB_D); this.setNow('h', ORB_D); this.setNow('r', ORB_D / 2);
          this.setNow('sTy', 0); this.setNow('orb.k', 1); this.setNow('orb.spin', 0);
          this.setPhase('assemble');
          await go(R_IN);
        }

        this.setPhase('think');
        this.announce(this.labels[0]);
        const ctl = { stop: false };
        this.labelLoop(sig, ctl);
        const t0 = performance.now();
        let body = '';
        try {
          body = await Promise.resolve(this.onSubmit(text));
        } catch (e) {
          body = 'Não consegui responder agora. Tente novamente.';
        }
        if (sig.aborted) throw 'abort';
        if (!body || !String(body).trim()) body = 'Sem resposta.';
        const rest = this.minThink / this.speed - (performance.now() - t0);
        if (rest > 0) await this.sleep(rest, sig);
        ctl.stop = true;
        if (sig.aborted) throw 'abort';

        const words = String(body).split(/\s+/).filter(Boolean);
        const n = Math.max(1, words.length);

        if (!reduced) {
          this.setPhase('resolve');
          this.swapLabel(this.doneLabel);
          await go(RESOLVE);
          this.setPhase('condense');
          await go(CONDENSE);
          this.setPhase('unfold');
          this.wDur = 320;
          this.wStagger = n > 1 ? Math.min(45, 280 / (n - 1)) : 0;
          this.setAnswer(body);
          await go(unfoldTracks(this.geo, (n - 1) * this.wStagger + this.wDur));
        } else {
          this.setPhase('resolve');
          this.swapLabel(this.doneLabel);
          await go(R_RESOLVE);
          await this.sleep(350 / this.speed, sig);
          if (sig.aborted) throw 'abort';
          this.setPhase('condense');
          this.setNow('gs', 1);
          await go(R_CONDENSE);
          this.setPhase('unfold');
          this.wDur = 250;
          this.wStagger = 0;
          this.setAnswer(body);
          await go(R_GREEN_OUT);
          this.setNow('w', this.geo.cw); this.setNow('h', CARD_H); this.setNow('r', 20); this.setNow('dotS', 1);
          await go(rCardIn(this.wDur));
        }

        this.setPhase('answered');
        this.announce('Resposta pronta: ' + body);
        this.answer.focus({ preventScroll: true });
        this.busy = false;
      } catch (e) {
        if (e === 'abort') return;
        this.hard();
      }
    }

    async toIdle(kind) {
      if (this.idling) return;
      this.idling = true;
      const my = ++this.epoch;
      const ac = new AbortController();
      this.current = ac;
      const sig = ac.signal;
      const outMs = kind === 'reset' ? 240 : 200;
      const inMs = kind === 'reset' ? 420 : 200;
      this.setPhase('reset');

      const out = [T('cHalo', this.vals.cHalo || 0, 0, 0, outMs, E.out)];
      FADE.forEach((ch) => {
        const v = this.vals[ch] || 0;
        if (v > 0.001) out.push(T(ch, v, 0, 0, outMs, E.out));
      });
      if (kind === 'reset') out.push(T('cs', 1, 0.98, 0, outMs, E.out));
      await this.play(out, sig);
      if (sig.aborted || my !== this.epoch) return;

      this.setNow('pulse', -1);
      this.setAnswer('');
      this.resetLabel();
      this.field.value = '';
      this.orb.reset();
      this.hist.length = 0;
      this.geo.pw = pillW(); this.geo.cw = cardW(); this.geo.H = this.homeDy();
      this.resetChannels();
      const pillCh = ['oPill', 'oInput', 'oGlow', 'oAur', 'oRing'];
      pillCh.forEach((ch) => this.setNow(ch, 0));
      this.setNow('yOff', kind === 'reset' ? 8 : 0);
      const inn = pillCh.map((ch) => T(ch, 0, 1, 0, inMs, E.out));
      if (kind === 'reset') inn.push(T('yOff', 8, 0, 0, inMs, E.out));
      await this.play(inn, sig);
      if (sig.aborted || my !== this.epoch) return;

      this.resetChannels();
      this.current = null;
      this.busy = false;
      this.idling = false;
      this.lock(false);
      this.setPhase('idle');
      this.field.focus({ preventScroll: true });
    }

    hard() {
      this.epoch++;
      if (this.current) { try { this.current.abort(); } catch (e) {} this.current = null; }
      this.orb.reset();
      this.hist.length = 0;
      this.setAnswer('');
      this.resetLabel();
      this.geo.pw = pillW(); this.geo.cw = cardW(); this.geo.H = this.homeDy();
      this.resetChannels();
      this.setNow('pulse', -1);
      this.busy = false;
      this.idling = false;
      this.lock(false);
      this.setPhase('idle');
    }

    home() {
      if (this.busy) return;
      this.geo.pw = pillW(); this.geo.cw = cardW(); this.geo.H = this.homeDy();
      this.setNow('w', this.geo.pw);
      this.setNow('u', 0);
    }

    start(text) {
      if (this.busy) return false;
      this.busy = true;
      this.geo.pw = pillW(); this.geo.cw = cardW(); this.geo.H = this.homeDy();
      this.geo.dir = -this.geo.dir;
      this.orb.reset();
      this.setNow('u', 0);
      const ac = new AbortController();
      this.current = ac;
      this.lock(true);
      this.run(text, ac.signal);
      return true;
    }

    /* ── eventos ── */
    bind() {
      this.form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (this.busy || this.phase !== 'idle') return;
        const text = this.field.value.trim();
        if (!text) {
          this.actor.removeAttribute('data-shake');
          void this.actor.offsetWidth;
          this.actor.setAttribute('data-shake', '');
          setTimeout(() => this.actor.removeAttribute('data-shake'), 260);
          return;
        }
        this.start(text);
      });
      this.field.addEventListener('input', () => {
        this.send.toggleAttribute('data-ready', this.field.value.trim().length > 0);
      });
      this.resetBtn.addEventListener('click', () => {
        if (this.phase === 'answered') this.toIdle('reset');
      });
      this.root.querySelector('.mo-close').addEventListener('click', () => this.close());
      this.onKey = (e) => {
        if (e.key === 'Escape' && this.isOpen()) {
          if (this.phase === 'answered' || this.phase === 'idle') this.close();
          else if (this.busy && !this.idling) { if (this.current) this.current.abort(); this.toIdle('esc'); }
        }
      };
      window.addEventListener('keydown', this.onKey);
      this.onResize = () => { if (this.phase === 'idle' && !this.busy) this.home(); };
      window.addEventListener('resize', this.onResize);
    }

    isOpen() { return this.root.classList.contains('open'); }

    open() {
      this.root.classList.add('open');
      this.home();
      setTimeout(() => { if (this.field) this.field.focus({ preventScroll: true }); }, 60);
    }

    close() {
      this.hard();
      this.root.classList.remove('open');
      if (this.opts.onClose) this.opts.onClose();
    }

    toggle() { if (this.isOpen()) this.close(); else this.open(); }
  }

  window.ThinkingOrb = ThinkingOrb;
})();
