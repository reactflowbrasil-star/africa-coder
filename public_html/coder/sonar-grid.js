/* SonarGrid — port vanilla (canvas, zero deps) do componente de n1m4mz.
   Grade de pontos que responde a toques com anéis de sonar; pings ambientes
   mantêm o campo vivo e o primeiro paint já mostra um anel em expansão.
   Fica parado quando nada está vivo, pausa fora da tela/aba oculta e desenha
   grade estática com prefers-reduced-motion.

   Uso declarativo:
     <div data-sonar='{"spacing":26,"baseOpacity":0.14}' data-sonar-color="var(--accent)">
       ...conteúdo por cima...
     </div>

   Uso programático:
     const grid = SonarGrid.create(host, { spacing: 26, interactive: true }); */
(function () {
  'use strict';

  const MAX_DPR = 2;
  const TAU = Math.PI * 2;

  const DEFAULTS = {
    spacing: 26,        // distância entre pontos (px CSS)
    dotRadius: 1.4,     // raio do ponto em repouso
    baseOpacity: 0.28,  // opacidade do repouso (0–1)
    color: '',          // CSS color; vazio = cor computada do canvas (herda o tema)
    pingEvery: 2.4,     // segundos entre pings ambientes (0 desliga)
    speed: 260,         // velocidade da frente de onda (px/s)
    ringWidth: 90,      // espessura da frente de onda (px)
    amplitude: 2.2,     // crescimento do ponto no pico da onda (0 = nenhum)
    interactive: true,  // ping onde o usuário toca/clica
    maxRings: 6,        // anéis simultâneos (os mais antigos saem primeiro)
    seedPing: true,     // começa com um anel já em expansão
    pingArea: [0.15, 0.2, 0.85, 0.8] // área dos pings: [x0, y0, x1, y1] em frações
  };

  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function resolveColor(input) {
    const raw = String(input || '').trim();
    if (!raw) return '';
    if (raw[0] === '#') return raw;
    // Aceita var(--x) e afins resolvendo no documento.
    const probe = document.createElement('span');
    probe.style.color = raw;
    probe.style.display = 'none';
    (document.body || document.documentElement).appendChild(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    return resolved && resolved !== 'rgba(0, 0, 0, 0)' ? resolved : raw;
  }

  function create(target, options) {
    if (!target) return null;
    const opt = Object.assign({}, DEFAULTS, options || {});

    // Aceita um <canvas> já no markup (posicionado por CSS) ou um container.
    const isCanvas = target.tagName === 'CANVAS';
    const canvas = isCanvas ? target : document.createElement('canvas');
    const host = isCanvas ? (target.parentElement || target) : target;

    if (isCanvas) {
      canvas.setAttribute('aria-hidden', 'true');
      if (!canvas.classList.contains('sonar-canvas')) canvas.classList.add('sonar-canvas');
    } else {
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.className = 'sonar-canvas';
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0';
      host.insertBefore(canvas, host.firstChild);
    }
    host.classList.add('sonar-host');

    const fixed = resolveColor(opt.color);
    if (fixed) canvas.style.color = fixed;

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    let width = 0, height = 0;
    let raf = 0, timer = 0;
    let visible = true, seeded = false, destroyed = false;
    let stroke = '';
    let nextPing = performance.now() + opt.pingEvery * 1000;
    let rings = [];

    const readColor = () => { stroke = getComputedStyle(canvas).color; };

    const addRing = (x, y, born) => {
      rings.push({ x, y, born });
      while (rings.length > opt.maxRings) rings.shift();
    };

    const draw = (now) => {
      const lifetime = (Math.hypot(width, height) + opt.ringWidth) / opt.speed;
      rings = rings.filter((r) => (now - r.born) / 1000 < lifetime);
      const live = rings.map((r) => {
        const age = (now - r.born) / 1000;
        const radius = age * opt.speed;
        return { x: r.x, y: r.y, radius, reach: radius + opt.ringWidth, fade: 1 - age / lifetime };
      });

      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = stroke;

      const cols = Math.ceil(width / opt.spacing) + 1;
      const rows = Math.ceil(height / opt.spacing) + 1;
      const offsetX = (width - (cols - 1) * opt.spacing) / 2;
      const offsetY = (height - (rows - 1) * opt.spacing) / 2;

      // Passo 1: todo ponto em repouso num único path e um único fill.
      const hot = [];
      ctx.globalAlpha = opt.baseOpacity;
      ctx.beginPath();
      for (let i = 0; i < cols; i++) {
        const cx = offsetX + i * opt.spacing;
        for (let j = 0; j < rows; j++) {
          const cy = offsetY + j * opt.spacing;
          let energy = 0;
          for (let k = 0; k < live.length; k++) {
            const r = live[k];
            if (Math.abs(cx - r.x) > r.reach || Math.abs(cy - r.y) > r.reach) continue;
            const dist = Math.abs(Math.hypot(cx - r.x, cy - r.y) - r.radius);
            if (dist >= opt.ringWidth) continue;
            const t = 1 - dist / opt.ringWidth;
            const e = t * t * (3 - 2 * t) * r.fade; // smoothstep, esmaece com a idade
            if (e > energy) energy = e;
          }
          if (energy < 0.01) {
            ctx.moveTo(cx + opt.dotRadius, cy);
            ctx.arc(cx, cy, opt.dotRadius, 0, TAU);
          } else {
            hot.push(cx, cy, energy);
          }
        }
      }
      ctx.fill();

      // Passo 2: só os pontos na frente de onda recebem alpha e raio próprios.
      for (let i = 0; i < hot.length; i += 3) {
        const energy = hot[i + 2];
        ctx.globalAlpha = opt.baseOpacity + (1 - opt.baseOpacity) * energy;
        ctx.beginPath();
        ctx.arc(hot[i], hot[i + 1], opt.dotRadius * (1 + opt.amplitude * energy), 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const resize = () => {
      if (destroyed) return;
      const rect = host.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!seeded) {
        seeded = true;
        const a = opt.pingArea;
        if (opt.seedPing && !reduceMotion()) {
          addRing(width * (a[0] + (a[2] - a[0]) * 0.68), height * (a[1] + (a[3] - a[1]) * 0.34), performance.now() - 500);
        }
      }
      draw(performance.now());
    };

    const scheduleIdle = (delay) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => tick(performance.now()), Math.max(16, delay));
    };

    const isActive = () => !opt.activeWhen || opt.activeWhen();

    const tick = (now) => {
      raf = 0;
      if (destroyed || !visible || document.hidden) return;
      if (!isActive()) return;
      if (reduceMotion()) {
        rings = [];
        draw(now);
        return;
      }
      if (opt.pingEvery > 0 && now >= nextPing) {
        const a = opt.pingArea;
        addRing(width * (a[0] + Math.random() * (a[2] - a[0])), height * (a[1] + Math.random() * (a[3] - a[1])), now);
        nextPing = now + opt.pingEvery * 1000;
      }
      draw(now);
      if (rings.length > 0) raf = requestAnimationFrame(tick);
      else if (opt.pingEvery > 0) scheduleIdle(nextPing - now);
    };

    const wake = () => {
      if (destroyed) return;
      if (!raf) {
        window.clearTimeout(timer);
        raf = requestAnimationFrame(tick);
      }
    };

    const onPointerDown = (ev) => {
      if (!opt.interactive || reduceMotion()) return;
      if (ev.target && ev.target.closest && ev.target.closest('button,a,input,textarea,select,label,.messages,.composer-wrap')) return;
      const rect = host.getBoundingClientRect();
      addRing(ev.clientX - rect.left, ev.clientY - rect.top, performance.now());
      wake();
    };
    const onVisibility = () => { if (!document.hidden) wake(); };

    readColor();
    resize();

    const ro = 'ResizeObserver' in window ? new ResizeObserver(resize) : null;
    if (ro) ro.observe(host); else window.addEventListener('resize', resize);

    const io = 'IntersectionObserver' in window
      ? new IntersectionObserver((entries) => {
        visible = entries.some((e) => e.isIntersecting);
        if (visible) wake();
      }, { threshold: 0 })
      : null;
    if (io) io.observe(host);

    const mo = new MutationObserver(() => { readColor(); wake(); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });

    const moHost = new MutationObserver(() => {
      if (isActive()) wake();
      else { cancelAnimationFrame(raf); raf = 0; }
    });
    moHost.observe(host, { attributes: true, attributeFilter: ['class'] });

    host.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('visibilitychange', onVisibility);
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (mq.addEventListener) mq.addEventListener('change', wake);
    wake();

    return {
      el: host,
      canvas,
      ping(x, y) { addRing(x, y, performance.now()); wake(); },
      refresh() { readColor(); resize(); wake(); },
      setOptions(next) {
        Object.assign(opt, next || {});
        if (next && next.color) canvas.style.color = resolveColor(next.color);
        readColor();
        resize();
        wake();
      },
      destroy() {
        destroyed = true;
        cancelAnimationFrame(raf);
        window.clearTimeout(timer);
        if (ro) ro.disconnect(); else window.removeEventListener('resize', resize);
        if (io) io.disconnect();
        mo.disconnect();
        moHost.disconnect();
        host.removeEventListener('pointerdown', onPointerDown);
        document.removeEventListener('visibilitychange', onVisibility);
        if (mq.removeEventListener) mq.removeEventListener('change', wake);
        canvas.remove();
      }
    };
  }

  function boot() {
    document.querySelectorAll('[data-sonar]').forEach((el) => {
      if (el.dataset.sonarReady) return;
      el.dataset.sonarReady = '1';
      let cfg = {};
      try { cfg = JSON.parse(el.getAttribute('data-sonar') || '{}'); } catch (e) { cfg = {}; }
      const colorAttr = el.getAttribute('data-sonar-color');
      if (colorAttr && !cfg.color) cfg.color = colorAttr;
      const activeSel = el.getAttribute('data-sonar-active');
      if (activeSel) cfg.activeWhen = () => !!el.closest(activeSel);
      const grid = create(el, cfg);
      if (grid) el.sonarGrid = grid;
    });
  }

  window.SonarGrid = { create, boot, defaults: DEFAULTS };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
