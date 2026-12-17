/* FlyingOrb — o orbe de pontos do agente sobrevoa a tela enquanto a resposta
   é gerada: entra de baixo, voa em curva contínua com rastro, e sai voando
   quando termina. Camada fixa, sem capturar cliques; estático (centralizado)
   com prefers-reduced-motion. */
(function () {
  'use strict';

  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SIZE = 92;

  const CSS = `
  .flying-orb-layer {
    position: fixed; inset: 0; z-index: 70; pointer-events: none;
    overflow: hidden; contain: strict;
  }
  .flying-orb {
    position: absolute; top: 0; left: 0; width: ${SIZE}px; height: ${SIZE}px;
    margin: ${-SIZE / 2}px 0 0 ${-SIZE / 2}px;
    will-change: transform, opacity;
    opacity: 0; transform: translate3d(50vw, 120vh, 0) scale(.6);
    transition: opacity .45s ease;
  }
  .flying-orb.on { opacity: 1; }
  .flying-orb.leaving { opacity: 0; transition: opacity .4s ease; }
  .flying-orb canvas.dot-orb {
    width: 100%; height: 100%; display: block;
    filter: drop-shadow(0 0 14px rgba(52, 211, 153, .28));
  }
  .flying-orb-glow {
    position: absolute; inset: 6%; border-radius: 50%;
    background: radial-gradient(circle, rgba(52,211,153,.22), rgba(52,211,153,0) 68%);
    filter: blur(6px); opacity: .9;
  }
  .flying-orb-tag {
    position: absolute; left: 50%; top: calc(100% + 2px); transform: translateX(-50%);
    font-family: var(--sans, system-ui, sans-serif); font-size: 11px; letter-spacing: .04em;
    color: rgba(167, 243, 208, .82); white-space: nowrap; text-shadow: 0 2px 10px rgba(0,0,0,.6);
  }
  .flying-orb-echo {
    position: absolute; top: 0; left: 0; border-radius: 50%;
    background: radial-gradient(circle, rgba(52,211,153,.5), rgba(52,211,153,0) 70%);
    pointer-events: none; opacity: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .flying-orb { transition: opacity .3s ease; }
  }`;

  let layer = null, main = null, echoes = [], raf = 0, t0 = 0, running = false;
  let prev = { x: 0, y: 0 }, tail = [], zone = null;

  function injectCss() {
    if (document.getElementById('flying-orb-css')) return;
    const style = document.createElement('style');
    style.id = 'flying-orb-css';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function build() {
    injectCss();
    layer = document.createElement('div');
    layer.className = 'flying-orb-layer';
    layer.id = 'flyingOrbLayer';
    layer.setAttribute('aria-hidden', 'true');

    echoes = [0.42, 0.26, 0.16].map((scale, i) => {
      const e = document.createElement('div');
      e.className = 'flying-orb-echo';
      const size = SIZE * scale;
      e.style.width = size + 'px';
      e.style.height = size + 'px';
      e.style.margin = (-size / 2) + 'px 0 0 ' + (-size / 2) + 'px';
      e.dataset.i = String(i);
      layer.appendChild(e);
      return e;
    });

    main = document.createElement('div');
    main.className = 'flying-orb';
    main.innerHTML =
      '<div class="flying-orb-glow"></div>' +
      '<canvas class="dot-orb" aria-hidden="true"></canvas>' +
      '<span class="flying-orb-tag">Gerando…</span>';
    layer.appendChild(main);
    document.body.appendChild(layer);
    tail = echoes.map(() => ({ x: 0, y: 0 }));
  }

  // zona de voo: coluna do chat (não passa por cima da barra lateral)
  function measure() {
    const el = document.querySelector('.main') || document.body;
    const r = el.getBoundingClientRect();
    const padX = Math.min(72, r.width * 0.12);
    const padY = Math.min(88, r.height * 0.14);
    zone = {
      cx: r.left + r.width / 2,
      cy: r.top + r.height / 2,
      ax: Math.max(20, r.width / 2 - padX) * 0.74,
      ay: Math.max(20, r.height / 2 - padY) * 0.58,
      bottom: r.bottom - padY * 0.4
    };
  }

  function path(t) {
    const z = zone;
    return {
      x: z.cx + Math.sin(t * 0.62) * z.ax + Math.sin(t * 1.19 + 1.7) * z.ax * 0.22,
      y: z.cy + Math.cos(t * 0.47) * z.ay + Math.sin(t * 0.93 + 0.4) * z.ay * 0.2
    };
  }

  function frame(now) {
    if (!running) return;
    const t = (now - t0) / 1000;
    const p = path(t);
    const vx = p.x - prev.x, vy = p.y - prev.y;
    prev = { x: p.x, y: p.y };

    const tilt = Math.max(-12, Math.min(12, vx * 0.55));
    const breathe = 1 + Math.sin(t * 2.1) * 0.035;
    main.style.transform =
      'translate3d(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px,0) rotate(' +
      tilt.toFixed(2) + 'deg) scale(' + breathe.toFixed(3) + ')';

    tail.forEach((pos, i) => {
      const lag = 0.12 - i * 0.03;
      pos.x += (p.x - pos.x) * lag;
      pos.y += (p.y - pos.y) * lag;
      const el = echoes[i];
      el.style.transform = 'translate3d(' + pos.x.toFixed(1) + 'px,' + pos.y.toFixed(1) + 'px,0)';
      el.style.opacity = (0.5 - i * 0.14).toFixed(2);
    });

    raf = requestAnimationFrame(frame);
  }

  function start(label) {
    if (!document.body) return;
    if (!layer) build();
    const tag = main.querySelector('.flying-orb-tag');
    if (tag) tag.textContent = label || 'Gerando…';
    layer.style.display = '';
    running = true;
    measure();
    t0 = performance.now();
    prev = { x: zone.cx, y: zone.bottom };
    tail = echoes.map(() => ({ x: prev.x, y: prev.y }));

    // entrada: sobe de baixo e se acomoda na curva
    main.classList.remove('leaving');
    main.style.transform = 'translate3d(' + zone.cx + 'px,' + (zone.bottom + 140) + 'px,0) scale(.6)';
    requestAnimationFrame(() => {
      main.classList.add('on');
      if (reduced()) {
        running = false;
        main.style.transform = 'translate3d(' + zone.cx + 'px,' + zone.cy + 'px,0)';
        echoes.forEach(e => { e.style.opacity = '0'; });
        return;
      }
      if (!raf) raf = requestAnimationFrame(frame);
    });
  }

  function stop() {
    if (!layer || !main) return;
    running = false;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    main.classList.add('leaving');
    main.classList.remove('on');
    echoes.forEach(e => { e.style.opacity = '0'; });
    setTimeout(() => {
      if (!running && layer) layer.style.display = 'none';
    }, 420);
  }

  window.addEventListener('resize', () => { if (running) measure(); }, { passive: true });

  window.FlyingOrb = { start: start, stop: stop };
})();
