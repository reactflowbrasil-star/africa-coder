/* Sonar Grid — port vanilla (canvas, zero deps) do componente de n1m4mz:
   grade de pontos com anéis de sonar que expandem onde você toca, pings
   ambientes mantêm o fundo vivo e um anel já está no ar no primeiro paint.
   Estático com prefers-reduced-motion. */
(function () {
  'use strict';

  const DEFAULTS = {
    color: '#6366f1',
    useThemeColor: true,
    speed: 260,
    spacing: 26,
    amplitude: 2.2,
    pingEvery: 2.4,
    ringWidth: 90,
    baseOpacity: 0.28,
    interactive: true
  };

  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function parseColor(input) {
    const s = String(input || '').trim();
    let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
    if (m) {
      let hex = m[1];
      if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
      return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
    }
    m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s);
    if (m) return [+m[1], +m[2], +m[3]];
    return [99, 102, 241];
  }

  function themeColor() {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    return raw || DEFAULTS.color;
  }

  function create(canvas, options) {
    if (!canvas) return null;
    const opt = Object.assign({}, DEFAULTS, options || {});
    const ctx = canvas.getContext('2d');
    const rgb = parseColor(opt.useThemeColor ? themeColor() : opt.color);
    const still = reduceMotion();
    const ALPHA_STEPS = 14;

    let width = 0, height = 0, dpr = 1, basePath = null;
    const TAU = Math.PI * 2;
    let pings = [];
    let raf = 0;
    let last = 0;
    let nextAmbient = 0;
    let running = false;
    let visible = true;

    function resize() {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      basePath = new Path2D();
      const step = opt.spacing, r = 1.15;
      for (let gy = step / 2; gy < height; gy += step) {
        for (let gx = step / 2; gx < width; gx += step) {
          basePath.moveTo(gx + r, gy);
          basePath.arc(gx, gy, r, 0, TAU);
        }
      }
      if (still) paint(0);
    }

    function ping(x, y, bornOffset) {
      pings.push({ x: x, y: y, born: performance.now() - (bornOffset || 0) });
      if (pings.length > 14) pings.shift();
    }

    function maxRadius() {
      return Math.hypot(width, height) * 1.15;
    }

    function paint(now) {
      ctx.clearRect(0, 0, width, height);

      const limit = maxRadius();
      const rings = [];
      const alive = [];
      for (const p of pings) {
        const radius = ((now - p.born) / 1000) * opt.speed;
        if (radius < limit) { rings.push({ x: p.x, y: p.y, radius: radius }); alive.push(p); }
      }
      pings = alive;

      ctx.fillStyle = 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + opt.baseOpacity + ')';
      if (basePath) ctx.fill(basePath);

      if (!rings.length) return;

      const half = opt.ringWidth / 2;
      const step = opt.spacing;
      const buckets = Array.from({ length: ALPHA_STEPS }, () => null);

      for (const ring of rings) {
        const reach = ring.radius + half;
        const fade = Math.max(0, 1 - ring.radius / limit);
        if (fade <= 0.01) continue;
        const x0 = Math.max(step / 2, ring.x - reach), x1 = Math.min(width, ring.x + reach);
        const y0 = Math.max(step / 2, ring.y - reach), y1 = Math.min(height, ring.y + reach);
        const gx0 = Math.ceil((x0 - step / 2) / step) * step + step / 2;
        const gy0 = Math.ceil((y0 - step / 2) / step) * step + step / 2;

        for (let gy = gy0; gy < y1; gy += step) {
          for (let gx = gx0; gx < x1; gx += step) {
            const dx = gx - ring.x, dy = gy - ring.y;
            const d = Math.hypot(dx, dy) || 1;
            const band = 1 - Math.abs(d - ring.radius) / half;
            if (band <= 0) continue;
            const intensity = Math.pow(band, 1.6) * fade;
            if (intensity <= 0.02) continue;
            const b = Math.min(ALPHA_STEPS - 1, Math.round(intensity * (ALPHA_STEPS - 1)));
            const px = gx + (dx / d) * opt.amplitude * 4 * intensity;
            const py = gy + (dy / d) * opt.amplitude * 4 * intensity;
            const r = 1.15 + intensity * 1.5;
            if (!buckets[b]) buckets[b] = new Path2D();
            buckets[b].moveTo(px + r, py);
            buckets[b].arc(px, py, r, 0, TAU);
          }
        }
      }

      for (let b = 0; b < ALPHA_STEPS; b++) {
        const path = buckets[b];
        if (!path) continue;
        const t = b / (ALPHA_STEPS - 1);
        const alpha = Math.min(1, opt.baseOpacity + t * 0.8);
        ctx.fillStyle = 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + alpha.toFixed(3) + ')';
        ctx.save();
        ctx.translate(0, 0);
        ctx.fill(path);
        ctx.restore();
      }
    }

    function isActive() {
      return !opt.activeWhen || opt.activeWhen();
    }

    function frame(now) {
      if (!running) return;
      if (!isActive()) { last = now; raf = requestAnimationFrame(frame); return; }
      if (now - last > 22) {
        last = now;
        if (now > nextAmbient) {
          nextAmbient = now + opt.pingEvery * 1000;
          ping(width * (0.18 + Math.random() * 0.64), height * (0.22 + Math.random() * 0.56), 0);
        }
        paint(now);
      }
      raf = requestAnimationFrame(frame);
    }

    function start() {
      if (running || still || !visible) return;
      running = true;
      last = 0;
      nextAmbient = performance.now() + opt.pingEvery * 1000;
      raf = requestAnimationFrame(frame);
    }

    function stop() {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    }

    const onPointerDown = (ev) => {
      if (!opt.interactive || still) return;
      if (ev.target.closest('button,a,input,textarea,select,label,.messages,.composer-wrap')) return;
      const rect = canvas.getBoundingClientRect();
      ping(ev.clientX - rect.left, ev.clientY - rect.top, 0);
      start();
    };

    const onVisibility = () => {
      if (document.hidden) stop(); else start();
    };

    resize();
    ping(width * 0.5, height * 0.42, 700);

    if (!still) {
      if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas);
      else window.addEventListener('resize', resize);
      if ('IntersectionObserver' in window) {
        new IntersectionObserver((entries) => {
          visible = entries.some(e => e.isIntersecting);
          if (visible) start(); else stop();
        }, { threshold: 0.05 }).observe(canvas);
      }
      document.addEventListener('visibilitychange', onVisibility);
      if (opt.interactive) (canvas.parentElement || document).addEventListener('pointerdown', onPointerDown);
      start();
    } else {
      paint(performance.now());
    }

    return {
      ping: ping,
      refresh: resize,
      stop: stop,
      start: start,
      destroy() {
        stop();
        document.removeEventListener('visibilitychange', onVisibility);
        (canvas.parentElement || document).removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('resize', resize);
      }
    };
  }

  function boot() {
    document.querySelectorAll('[data-sonar]').forEach((el) => {
      if (el.dataset.sonarReady) return;
      el.dataset.sonarReady = '1';
      let cfg = {};
      try { cfg = JSON.parse(el.getAttribute('data-sonar') || '{}'); } catch { cfg = {}; }
      const activeSel = el.getAttribute('data-sonar-active');
      if (activeSel) cfg.activeWhen = () => !!el.closest(activeSel);
      create(el, cfg);
    });
  }

  window.SonarGrid = { create: create, boot: boot };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
