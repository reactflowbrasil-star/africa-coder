/* DotOrb — esfera de pontos (canvas) usada como indicador de "pensando".
   Substitui o antigo anel com letras dentro: agora as letras viram rótulo
   abaixo da esfera, como no componente de referência. */
(function () {
  'use strict';

  const TAU = Math.PI * 2;
  const GOLDEN = Math.PI * (3 - Math.sqrt(5));
  const ACCENT = [52, 211, 153];
  const ACCENT_HI = [167, 243, 208];

  const POINTS = (function () {
    // esfera em latitudes/longitudes com jitter leve: lê como globo de pontos,
    // não como espiral densa (as linhas do referencial ficam visíveis).
    const RINGS = 20;
    const out = [];
    let seed = 7;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let k = 0; k < RINGS; k++) {
      const y = 1 - ((k + 0.5) / RINGS) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const m = Math.max(4, Math.round(26 * r));
      for (let j = 0; j < m; j++) {
        const a = (j / m) * TAU + (k % 2 ? Math.PI / m : 0) + (rnd() - 0.5) * 0.12;
        out.push({
          x: Math.cos(a) * r,
          y: y + (rnd() - 0.5) * 0.02,
          z: Math.sin(a) * r,
          seed: rnd()
        });
      }
    }
    return out;
  })();

  const CSS = `
  .dot-orb-box { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 10px 8px 6px; }
  .dot-orb { width: var(--dot-size, 112px); height: var(--dot-size, 112px); display: block; }
  .dot-orb-label {
    font-size: 13px; font-weight: 500; letter-spacing: .02em; line-height: 1;
    color: #34d399; text-align: center; min-height: 13px;
  }`;

  function injectCss() {
    if (document.getElementById('dot-orb-css')) return;
    const style = document.createElement('style');
    style.id = 'dot-orb-css';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function paint(canvas, state) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const cssSize = canvas.clientWidth || 112;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(cssSize * dpr)) {
      canvas.width = Math.round(cssSize * dpr);
      canvas.height = Math.round(cssSize * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssSize, cssSize);

    const c = cssSize / 2;
    const R = cssSize * 0.4;
    const base = (cssSize / 112) * 1.25;
    const yaw = state.yaw, pitch = state.pitch;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const persp = 2.6;

    for (let i = 0; i < POINTS.length; i++) {
      const p = POINTS[i];
      const x1 = p.x * cy + p.z * sy;
      const z1 = -p.x * sy + p.z * cy;
      const y2 = p.y * cp - z1 * sp;
      const z2 = p.y * sp + z1 * cp;
      const depth = (z2 + 1) / 2;
      const f = persp / (persp - z2 * 0.55);
      const twinkle = state.twinkle ? 0.5 + 0.5 * Math.sin(state.t * 2.2 + p.seed * TAU) : 1;
      const alpha = Math.min(1, (0.14 + 0.86 * Math.pow(depth, 1.5)) * (0.86 + 0.14 * twinkle));
      const mix = Math.max(0, (depth - 0.72) / 0.28);
      const col = [
        Math.round(ACCENT[0] + (ACCENT_HI[0] - ACCENT[0]) * mix),
        Math.round(ACCENT[1] + (ACCENT_HI[1] - ACCENT[1]) * mix),
        Math.round(ACCENT[2] + (ACCENT_HI[2] - ACCENT[2]) * mix)
      ];
      const rad = base * (0.86 + 0.3 * depth) * f;
      ctx.fillStyle = 'rgba(' + col[0] + ',' + col[1] + ',' + col[2] + ',' + alpha.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(c + x1 * R * f, c - y2 * R * f, rad, 0, TAU);
      ctx.fill();
    }
  }

  function start(canvas) {
    if (canvas._dotOrb) return;
    const state = { yaw: 0.6, pitch: 0.34, t: 0, raf: 0, last: 0, still: reduced() };
    canvas._dotOrb = state;
    if (state.still) { paint(canvas, state); return; }

    const frame = (now) => {
      if (!canvas.isConnected) { state.raf = 0; canvas._dotOrb = null; return; }
      const dt = state.last ? Math.min(0.05, (now - state.last) / 1000) : 0.016;
      state.last = now;
      state.t += dt;
      state.yaw += dt * 0.55;
      state.pitch = 0.34 + Math.sin(state.t * 0.5) * 0.16;
      paint(canvas, state);
      state.raf = requestAnimationFrame(frame);
    };
    state.raf = requestAnimationFrame(frame);
  }

  function mount(root) {
    injectCss();
    (root || document).querySelectorAll('canvas.dot-orb').forEach(start);
  }

  function html(label, size) {
    const px = size || 112;
    return '<div class="dot-orb-box" style="--dot-size:' + px + 'px">' +
      '<canvas class="dot-orb" aria-hidden="true"></canvas>' +
      '<span class="dot-orb-label">' + escapeHtml(label || 'Pensando') + '</span>' +
      '</div>';
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
  }

  if (typeof MutationObserver !== 'undefined') {
    const mo = new MutationObserver((records) => {
      for (const rec of records) {
        for (const node of rec.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.matches && node.matches('canvas.dot-orb')) start(node);
          else if (node.querySelectorAll) mount(node);
        }
      }
    });
    const boot = () => mo.observe(document.body, { childList: true, subtree: true });
    if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);
  }

  const boot = () => mount(document);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();

  window.DotOrb = { html, mount, start, paint };
})();
