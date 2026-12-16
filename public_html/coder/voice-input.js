/* GlyphMoundVoiceInput — ditação por voz com montinho de glifos.
   Porta fiel do componente React (components/ui/glyph-mound-voice-input.tsx)
   para o app sem build: canvas + Web Speech API (pt-BR). */
(function () {
  'use strict';

  const T = {
    firstWord: 1.4, perWord: 0.3, flight: 0.62, resolve: 0.5,
    thinkAfter: 0.3, think: 2.3, hold: 3.1,
    clearStagger: 0.02, clearDur: 0.4, emptyGap: 0.45,
  };

  const TIER_FAINT = ".,:;~-=+'";
  const TIER_LOW = "()/|1?ijltfrxvnuczj";
  const TIER_MID = "JUYXCLQ0Zmwqpdbkhao";
  const TIER_HIGH = "*#%&8$BMW@";

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const smooth = (v) => { const x = clamp01(v); return x * x * (3 - 2 * x); };
  const hn = (a, b, c) => {
    const s = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
    return s - Math.floor(s);
  };
  const pickChar = (v) => {
    const tier = v < 0.12 ? TIER_FAINT : v < 0.38 ? TIER_LOW : v < 0.62 ? TIER_MID : TIER_HIGH;
    return tier[(Math.random() * tier.length) | 0];
  };
  const clearSpan = (n) => (n - 1) * T.clearStagger + T.clearDur;

  const CSS = `
  .vv-host { display: none; margin: 0 0 10px; }
  .vv-host.open { display: block; animation: vv-in .24s ease both; }
  @keyframes vv-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
  .vv-card {
    position: relative; width: 100%; height: 136px; overflow: hidden;
    border-radius: 22px; color: #f4f4f4;
    background: color-mix(in oklab, #f4f4f4 7%, #0b0b0b);
    box-shadow:
      inset 0 1px 0 color-mix(in oklab, #f4f4f4 6%, transparent),
      0 0 0 1px color-mix(in oklab, #f4f4f4 5%, transparent),
      0 24px 48px -16px color-mix(in oklab, black 45%, transparent);
  }
  .vv-text {
    position: absolute; left: 18px; top: 15px; right: 92px;
    font-size: 14px; line-height: 19.5px; max-height: 78px; overflow: hidden;
    user-select: none;
  }
  .vv-ph {
    position: absolute; left: 0; top: 0; white-space: nowrap; color: #8a8a8a;
    pointer-events: none; transition: opacity .2s ease;
  }
  .vv-words { position: relative; margin: 0; color: color-mix(in oklab, #f4f4f4 92%, transparent); }
  .vv-words > span { display: inline-block; opacity: 0; will-change: opacity, filter, transform; }
  .vv-canvas { position: absolute; left: 0; top: 0; pointer-events: none; }
  .vv-status {
    position: absolute; right: 19px; top: 15px; height: 19.5px; font-size: 11px;
    display: flex; align-items: center; gap: 5px; color: #8a8a8a;
    font-variant-numeric: tabular-nums; opacity: 0; transition: opacity .3s ease;
  }
  .vv-status.live { opacity: 1; }
  .vv-dot { width: 5px; height: 5px; border-radius: 50%; background: #f4f4f4; }
  .vv-dot.thinking { animation: vv-pulse 1.1s ease-in-out infinite; }
  @keyframes vv-pulse { 0%, 100% { opacity: 1 } 50% { opacity: .3 } }
  .vv-btn {
    position: absolute; right: 14px; bottom: 21px; width: 41px; height: 41px;
    border-radius: 50%; border: 0; display: grid; place-items: center; cursor: pointer;
    background: color-mix(in oklab, #f4f4f4 14%, #0b0b0b); color: #f4f4f4;
    transition: background-color .2s ease, transform .12s ease;
  }
  .vv-btn:active { transform: scale(.95); }
  .vv-btn:focus-visible { outline: none; box-shadow: 0 0 0 2px rgba(244,244,244,.4); }
  .vv-btn > span {
    position: absolute; inset: 0; display: grid; place-items: center;
    transition: opacity .18s ease, transform .18s ease;
  }
  .vv-btn > span[data-on="0"] { opacity: 0; transform: scale(.75); }
  .vv-btn > span[data-on="1"] { opacity: 1; transform: none; transition-delay: .12s; }
  .vv-square { width: 11px; height: 11px; border-radius: 2.5px; background: #f4f4f4; }
  .vv-dots { display: flex; gap: 3px; }
  .vv-dots i { display: block; width: 3.5px; height: 3.5px; border-radius: 50%; background: #f4f4f4; }
  .vv-close {
    position: absolute; left: 8px; bottom: 8px; width: 26px; height: 26px;
    border: 0; border-radius: 8px; background: transparent; color: #6f6f6f;
    cursor: pointer; font-size: 12px; line-height: 1;
  }
  .vv-close:hover { color: #f4f4f4; background: rgba(244,244,244,.08); }
  .vv-err {
    position: absolute; left: 18px; bottom: 12px; right: 70px; font-size: 11.5px;
    color: #e06a5a; opacity: 0; transition: opacity .2s ease;
  }
  .vv-err.show { opacity: 1; }
  @media (max-width: 720px) {
    .vv-card { height: 124px; border-radius: 18px; }
    .vv-text { right: 78px; font-size: 13.5px; }
    .vv-btn { width: 44px; height: 44px; right: 10px; bottom: 14px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .vv-host.open { animation: none; }
    .vv-dot.thinking { animation: none; }
  }`;

  function injectCss() {
    if (document.getElementById('vv-css')) return;
    const s = document.createElement('style');
    s.id = 'vv-css';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  class GlyphMoundVoiceInput {
    constructor(opts) {
      injectCss();
      this.opts = opts || {};
      this.host = this.opts.host;
      this.lang = this.opts.lang || 'pt-BR';
      this.variant = this.opts.variant || 'glyph';
      this.onTranscript = this.opts.onTranscript || function () {};

      this.clock = 0;
      this.t0 = 0;
      this.tl = null;
      this.phase = 'idle';
      this.words = [];
      this.spans = [];
      this.spawns = [];
      this.spawned = 0;
      this.particles = [];
      this.chars = [];
      this.reported = false;
      this.autoClose = false;
      this.seconds = 0;
      this.recog = null;
      this.running = false;
      this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      this.build();
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.tick.bind(this));
    }

    build() {
      const host = this.host;
      host.classList.add('vv-host');
      host.innerHTML =
        '<div class="vv-card">' +
        '  <div class="vv-text">' +
        '    <span class="vv-ph" data-idle>Toque no microfone e fale</span>' +
        '    <span class="vv-ph" data-listen style="opacity:0">Ouvindo…</span>' +
        '    <p class="vv-words"></p>' +
        '  </div>' +
        '  <canvas class="vv-canvas" aria-hidden="true"></canvas>' +
        '  <div class="vv-status"><i class="vv-dot"></i><span>0:00</span></div>' +
        '  <button class="vv-btn" type="button" aria-label="Iniciar ditado">' +
        '    <span data-on="1"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3.5"/></svg></span>' +
        '    <span data-on="0"><i class="vv-square"></i></span>' +
        '    <span data-on="0"><span class="vv-dots"><i></i><i></i><i></i></span></span>' +
        '  </button>' +
        '  <button class="vv-close" type="button" aria-label="Fechar ditado">✕</button>' +
        '  <div class="vv-err"></div>' +
        '</div>';

      this.card = host.querySelector('.vv-card');
      this.canvas = host.querySelector('.vv-canvas');
      this.ctx = this.canvas.getContext('2d');
      this.textBox = host.querySelector('.vv-text');
      this.wordsEl = host.querySelector('.vv-words');
      this.phIdle = host.querySelector('[data-idle]');
      this.phListen = host.querySelector('[data-listen]');
      this.statusEl = host.querySelector('.vv-status');
      this.statusText = this.statusEl.querySelector('span');
      this.dot = this.statusEl.querySelector('.vv-dot');
      this.btn = host.querySelector('.vv-btn');
      this.errEl = host.querySelector('.vv-err');
      this.icons = Array.prototype.slice.call(this.btn.querySelectorAll('span[data-on]'));

      this.btn.addEventListener('click', () => this.press());
      host.querySelector('.vv-close').addEventListener('click', () => this.close());

      this.resize();
      new ResizeObserver(() => this.resize()).observe(this.card);
      this.readColor();
    }

    resize() {
      const r = this.card.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      this.w = r.width;
      this.h = r.height;
      this.dpr = dpr;
      this.canvas.width = Math.round(r.width * dpr);
      this.canvas.height = Math.round(r.height * dpr);
      this.canvas.style.width = r.width + 'px';
      this.canvas.style.height = r.height + 'px';
    }

    readColor() { this.color = '244,244,244'; }

    /* ---------- API ---------- */

    open() {
      this.host.classList.add('open');
      this.resize();
      this.readColor();
    }

    close() {
      this.stopRecognition();
      this.host.classList.remove('open');
      this.tl = null;
      this.phase = 'idle';
      this.reported = false;
      this.autoClose = false;
      this.clearWords();
      this.updateUi('idle');
      if (this.opts.onClose) this.opts.onClose();
    }

    toggle() {
      if (this.host.classList.contains('open')) this.close();
      else this.start();
    }

    start() {
      this.open();
      this.clearWords();
      this.err('');
      this.reported = false;
      this.autoClose = false;
      this.spawned = 0;
      this.particles = [];
      this.seconds = 0;
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        this.beginTake();
        this.err('Reconhecimento de voz indisponível. Use o Chrome ou Edge.');
        this.setPhase('listening');
        return;
      }
      this.beginTake();
      this.setPhase('listening');
      const rec = new SR();
      this.recog = rec;
      rec.lang = this.lang;
      rec.continuous = true;
      rec.interimResults = true;
      let finalText = '';
      rec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) finalText += r[0].transcript + ' ';
          else interim += r[0].transcript;
        }
        this.syncWords((finalText + interim).trim());
      };
      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          this.err('Permissão do microfone negada.');
          this.finish();
        } else if (ev.error !== 'aborted' && ev.error !== 'no-speech') {
          this.err('Falha no microfone: ' + ev.error);
          this.finish();
        }
      };
      rec.onend = () => {
        if (this.phase === 'listening') this.finish();
      };
      try { rec.start(); } catch (e) { this.err('Não foi possível abrir o microfone.'); this.finish(); }
    }

    stopRecognition() {
      if (!this.recog) return;
      try { this.recog.onend = null; this.recog.stop(); } catch (e) {}
      this.recog = null;
    }

    press() {
      if (this.phase === 'listening') { this.stopRecognition(); this.finish(); return; }
      if (this.phase === 'thinking') return;
      this.start();
    }

    /* Demonstração: roda o take completo com a frase dada. */
    demo(phrase) {
      const words = String(phrase || 'Teste de ditado por voz no Africa Coder').trim().split(/[ \t\r\n]+/).filter(Boolean);
      this.open();
      this.err('');
      this.clearWords();
      this.words = words;
      this.renderWords();
      const tap = 0.12;
      const spawns = words.map((_, i) => tap + T.firstWord + i * T.perWord);
      const last = spawns[spawns.length - 1] || tap + T.firstWord;
      const think = last + T.thinkAfter;
      const done = think + T.think;
      const clear = done + T.hold;
      this.tl = {
        preClear: false, tap, spawns, fall: think - 0.9, think, done, clear,
        placeholder: clear + clearSpan(words.length) + T.emptyGap, next: Infinity,
      };
      this.t0 = this.clock;
      this.spawned = 0;
      this.particles = [];
      this.reported = false;
      this.autoClose = true;
      this.seconds = 0;
      this.setPhase('listening');
      return this;
    }

    /* ---------- take / timeline ---------- */

    beginTake() {
      this.words = [];
      this.spawns = [];
      this.spans = [];
      this.wordsEl.innerHTML = '';
      this.tl = {
        preClear: false, tap: 0.12, spawns: this.spawns, fall: Infinity,
        think: Infinity, done: Infinity, clear: Infinity, placeholder: Infinity, next: Infinity,
      };
      this.t0 = this.clock;
      this.spawned = 0;
      this.particles = [];
    }

    syncWords(text) {
      const next = text ? text.split(/\s+/).filter(Boolean) : [];
      if (next.join(' ') === this.words.join(' ')) return;
      const grew = next.length > this.words.length;
      this.words = next;
      this.renderWords();
      if (grew && this.tl) {
        const now = this.clock - this.t0;
        for (let i = this.spawns.length; i < next.length; i++) this.spawns[i] = Math.max(this.tl.tap, now + 0.2);
        this.tl.spawns = this.spawns;
      }
    }

    finish() {
      this.stopRecognition();
      if (!this.tl) return;
      const t = this.clock - this.t0;
      const last = this.spawns.length ? Math.max.apply(null, this.spawns) : t;
      const think = Math.max(t + 0.05, last + 0.25);
      this.tl.think = think;
      this.tl.fall = Math.min(think - 0.6, t);
      this.tl.done = think + T.think;
      this.tl.clear = this.tl.done + T.hold;
      this.tl.placeholder = this.tl.clear + clearSpan(this.spawns.length) + T.emptyGap;
      this.setPhase('thinking');
    }

    renderWords() {
      const frag = document.createDocumentFragment();
      this.spans = [];
      this.words.forEach((w, i) => {
        const s = document.createElement('span');
        s.textContent = w;
        frag.appendChild(s);
        this.spans.push(s);
        if (i < this.words.length - 1) frag.appendChild(document.createTextNode(' '));
      });
      this.wordsEl.innerHTML = '';
      this.wordsEl.appendChild(frag);
    }

    clearWords() {
      this.words = [];
      this.spans = [];
      this.spawns = [];
      this.wordsEl.innerHTML = '';
      this.particles = [];
    }

    err(msg) {
      this.errEl.textContent = msg || '';
      this.errEl.classList.toggle('show', !!msg);
    }

    setPhase(p) {
      this.phase = p;
      this.updateUi(p);
    }

    updateUi(p) {
      const live = p === 'listening' || p === 'thinking';
      this.statusEl.classList.toggle('live', live);
      this.dot.classList.toggle('thinking', p === 'thinking');
      this.statusText.textContent = p === 'thinking' ? 'transcrevendo' : '0:' + String(Math.min(59, this.seconds)).padStart(2, '0');
      const mode = p === 'listening' ? 'stop' : p === 'thinking' ? 'wait' : 'mic';
      this.icons.forEach((el, i) => { el.dataset.on = i === (mode === 'stop' ? 1 : mode === 'wait' ? 2 : 0) ? '1' : '0'; });
      this.btn.setAttribute('aria-label', mode === 'stop' ? 'Parar ditado' : mode === 'wait' ? 'Transcrevendo' : 'Iniciar ditado');
      this.phIdle.style.opacity = p === 'idle' ? '1' : '0';
    }

    /* ---------- animation ---------- */

    moundCentre(t) {
      return this.w * (0.52 + 0.035 * Math.sin(t * 0.9) + 0.02 * Math.sin(t * 2.3 + 1));
    }

    shape(x, t, still) {
      const w = this.w;
      const c = still ? w * 0.52 : this.moundCentre(t);
      const dx = Math.abs(x - c) / (w * 0.33);
      const tri = dx < 1 ? Math.pow(1 - dx, 1.15) : 0;
      const gau = Math.exp(-Math.pow((x - c) / (w * 0.15), 2));
      const so = still ? w * 0.08 : w * 0.1 * Math.sin(t * 1.3 + 1);
      const sec = 0.3 * Math.exp(-Math.pow((x - c - so) / (w * 0.06), 2));
      const so2 = still ? -w * 0.12 : -w * 0.14 * Math.sin(t * 0.7 + 2);
      const third = still ? 0 : 0.22 * Math.max(0, Math.sin(t * 1.9)) * Math.exp(-Math.pow((x - c - so2) / (w * 0.05), 2));
      const loud = still
        ? 1
        : 0.7 + 0.22 * (0.5 + 0.5 * Math.sin(t * 8.3)) * (0.5 + 0.5 * Math.sin(t * 2.9 + 1)) + 0.08 * Math.sin(t * 11.3 + x * 0.035);
      return ((0.6 * tri + 0.4 * gau + sec + third) / 1.05) * loud;
    }

    tick(now) {
      this.raf = requestAnimationFrame(this.tick.bind(this));
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      if (document.hidden || !this.host.classList.contains('open')) return;
      if (!this.w) this.resize();
      this.clock += dt;
      const tl = this.tl;
      const t = this.clock - this.t0;
      const ctx = this.ctx;
      const w = this.w, h = this.h, dpr = this.dpr;
      if (!ctx || !w) return;

      const ph = !tl ? 'idle'
        : t < tl.tap ? 'idle'
        : t < tl.think ? 'listening'
        : t < tl.done ? 'thinking'
        : t < tl.clear ? 'done'
        : t < tl.placeholder ? 'clearing' : 'idle';

      if (ph !== this.phase) {
        this.setPhase(ph);
        if (ph === 'done' && !this.reported) {
          this.reported = true;
          if (this.words.length) this.onTranscript(this.words.join(' '));
        }
        if (this.autoClose && tl && t >= tl.placeholder) { this.close(); return; }
      }

      const secs = ph === 'listening' ? Math.floor(Math.max(0, t - tl.tap)) : 0;
      if (secs !== this.seconds) {
        this.seconds = secs;
        if (ph === 'listening') this.statusText.textContent = '0:' + String(Math.min(59, secs)).padStart(2, '0');
      }

      const reduced = this.reduced;

      // placeholders
      const idleOp = !tl ? 1 : t < tl.tap ? 1 - smooth((t - (tl.tap - 0.12)) / 0.12) : smooth((t - tl.placeholder) / 0.4);
      const firstSpawn = tl && tl.spawns.length ? tl.spawns[0] : (tl ? tl.think : 0);
      const listenOp = tl && t >= tl.tap && t < tl.think + 0.3
        ? smooth((t - tl.tap - 0.12) / 0.15) * (1 - smooth((t - firstSpawn - 0.05) / 0.3))
        : 0;
      this.phIdle.style.opacity = String(idleOp);
      this.phListen.style.opacity = String(listenOp);

      // words
      for (let i = 0; i < this.words.length; i++) {
        const el = this.spans[i];
        if (!el) continue;
        let op = 0, blur = 0, lift = 0;
        if (tl) {
          if (t < tl.tap) {
            op = 0;
          } else if (t >= tl.clear) {
            const c = clamp01((t - tl.clear - i * T.clearStagger) / T.clearDur);
            op = 1 - smooth(c); blur = 6 * c; lift = -3 * smooth(c);
          } else {
            const spawn = tl.spawns[i];
            if (spawn != null) {
              const land = spawn + (reduced ? 0 : T.flight);
              const p = clamp01((t - land + 0.1) / T.resolve);
              op = reduced ? smooth(p * 2) : p <= 0 ? 0 : 0.3 + 0.7 * smooth(p);
              blur = reduced ? 0 : 7 * (1 - smooth(p));
            }
          }
        }
        el.style.opacity = op.toFixed(3);
        el.style.filter = blur > 0.05 ? 'blur(' + blur.toFixed(2) + 'px)' : 'none';
        el.style.transform = lift < -0.05 ? 'translateY(' + lift.toFixed(2) + 'px)' : '';
      }

      // canvas
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!tl) return;

      let env = 0;
      if (t >= tl.tap && t < tl.done) env = smooth((t - tl.tap - 0.05) / 1.0) * (1 - 0.76 * smooth((t - tl.fall) / 1.1));
      else if (t >= tl.done) env = 0.24 * (1 - smooth((t - tl.done) / 0.6));

      const col = this.color;
      const still = reduced;
      const base = h - 6;

      if (env > 0.005) {
        if (this.variant === 'glyph') {
          const cw = 5.0, rh = 7.6;
          const cols = Math.floor((w - 8) / cw);
          const x0 = (w - cols * cw) / 2;
          const rows = 12;
          if (this.chars.length !== cols * rows) this.chars = new Array(cols * rows).fill('');
          ctx.font = '500 7.8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const c = still ? w * 0.52 : this.moundCentre(t);
          for (let ci = 0; ci < cols; ci++) {
            const x = x0 + (ci + 0.5) * cw;
            const hp = env * 62 * this.shape(x, t, still);
            const floor = env * Math.exp(-Math.pow((x - c) / (w * 0.33), 8));
            for (let r = 0; r < rows; r++) {
              const yc = r * rh + rh / 2;
              const d = hp - yc;
              let lv = d > 0 ? clamp01(d / (30 * Math.max(0.45, env)) + 0.3) : -1;
              if (r === 0 && floor > 0.2) lv = Math.max(lv, 0.18 + 0.3 * floor);
              let alpha;
              if (lv < 0) {
                if (d < -14 || still || Math.abs(x - c) > w * 0.34) continue;
                const idx = ci * rows + r;
                const seed = Math.sin(idx * 12.9898 + Math.floor(t * 9) * 78.233) * 43758.5453;
                if (seed - Math.floor(seed) > 0.1 * env) continue;
                lv = 0.05;
                alpha = 0.32 * env;
              } else {
                const n = still ? 0.7 : hn(ci, r, Math.floor(t * 12));
                if (r > 0 && n < 0.1 * (1 - lv)) continue;
                lv = clamp01(lv * (0.75 + 0.4 * n));
                alpha = (0.22 + 0.78 * lv) * Math.min(1, env * 3);
              }
              const idx = ci * rows + r;
              if (!this.chars[idx] || (!still && Math.random() < 0.32)) this.chars[idx] = pickChar(lv);
              ctx.fillStyle = 'rgba(' + col + ',' + alpha.toFixed(3) + ')';
              ctx.fillText(this.chars[idx], x, base - yc + 2);
            }
          }
        } else {
          const pitch = 4.8;
          const cols = Math.floor((w - 8) / pitch);
          const x0 = (w - cols * pitch) / 2;
          const rows = 18;
          const c = still ? w * 0.52 : this.moundCentre(t);
          for (let ci = 0; ci < cols; ci++) {
            const x = x0 + (ci + 0.5) * pitch;
            const hp = env * 62 * this.shape(x, t, still);
            const floor = env * Math.exp(-Math.pow((x - c) / (w * 0.33), 8));
            for (let r = 0; r < rows; r++) {
              const yc = r * pitch + pitch / 2;
              const d = hp - yc;
              let lv = d > 0 ? clamp01(d / (30 * Math.max(0.45, env)) + 0.12) : -1;
              if (r === 0 && floor > 0.2) lv = Math.max(lv, 0.1 + 0.35 * floor * (0.6 + 0.4 * Math.sin(ci * 1.7 + t * 6)));
              let rad, alpha;
              if (lv < 0) {
                if (d < -10 || still || Math.abs(x - c) > w * 0.34) continue;
                const seed = Math.sin((ci * rows + r) * 12.9898 + Math.floor(t * 9) * 78.233) * 43758.5453;
                if (seed - Math.floor(seed) > 0.12 * env) continue;
                rad = 0.5;
                alpha = 0.35 * env;
              } else {
                const n = still ? 0.7 : hn(ci, r, Math.floor(t * 12));
                if (r > 0 && n < 0.34 * (1 - lv)) continue;
                const q = clamp01(lv * (0.3 + 0.95 * n));
                rad = 0.45 + 1.75 * Math.pow(q, 1.25);
                alpha = (0.3 + 0.7 * q) * Math.min(1, env * 3);
              }
              ctx.fillStyle = 'rgba(' + col + ',' + alpha.toFixed(3) + ')';
              ctx.beginPath();
              ctx.arc(x, base - yc + 2, rad, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      }

      // particles
      if (!reduced) {
        while (this.spawned < this.words.length && this.spawned < tl.spawns.length && t >= tl.spawns[this.spawned]) {
          const i = this.spawned++;
          const el = this.spans[i];
          if (!el) continue;
          const cr = this.card.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          const tx = r.left - cr.left;
          const ty = r.top - cr.top + r.height / 2;
          const n = Math.min(30, 14 + Math.round(this.words[i].length * 2));
          const c = this.moundCentre(t);
          for (let k = 0; k < n; k++) {
            const sx = c + (Math.random() - 0.5) * w * 0.13;
            const sy = base - env * 62 * this.shape(sx, t, false) + 4;
            this.particles.push({
              born: tl.spawns[i] + Math.random() * 0.3,
              dur: 0.42 + Math.random() * 0.22,
              x0: sx, y0: sy,
              cx: (sx + tx + Math.random() * r.width) / 2 + (Math.random() - 0.3) * 50,
              cy: Math.min(sy, ty) - 6 - Math.random() * 26,
              x1: tx + Math.random() * r.width,
              y1: ty + (Math.random() - 0.5) * r.height * 0.7,
              size: this.variant === 'glyph' ? 1.5 + Math.random() * 1.1 : 0.9 + Math.random() * 0.8,
            });
          }
        }

        const at = (p, u) => {
          const q = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
          const a = 1 - q;
          return [a * a * p.x0 + 2 * a * q * p.cx + q * q * p.x1, a * a * p.y0 + 2 * a * q * p.cy + q * q * p.y1];
        };
        const keep = [];
        for (let k = 0; k < this.particles.length; k++) {
          const p = this.particles[k];
          const age = t - p.born;
          if (age < 0) { keep.push(p); continue; }
          const u = age / p.dur;
          if (u > 1.45) continue;
          keep.push(p);
          const fade = u <= 1 ? 1 : 1 - (u - 1) / 0.45;
          const pos = at(p, Math.min(1, u));
          const x = pos[0], y = pos[1];
          if (u > 0.04 && u < 1) {
            const back = at(p, Math.max(0, u - 0.07));
            const g = ctx.createLinearGradient(back[0], back[1], x, y);
            g.addColorStop(0, 'rgba(' + col + ',0)');
            g.addColorStop(1, 'rgba(' + col + ',' + (0.4 * fade).toFixed(3) + ')');
            ctx.strokeStyle = g;
            ctx.lineWidth = p.size * 0.7;
            ctx.beginPath();
            ctx.moveTo(back[0], back[1]);
            ctx.lineTo(x, y);
            ctx.stroke();
          }
          ctx.fillStyle = 'rgba(' + col + ',' + (0.95 * fade).toFixed(3) + ')';
          if (this.variant === 'glyph') {
            ctx.fillRect(x - p.size / 2, y - p.size / 2, p.size, p.size);
          } else {
            ctx.beginPath();
            ctx.arc(x, y, p.size, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        this.particles = keep;
      }

      // glow
      if ('filter' in ctx) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.7;
        ctx.filter = 'blur(' + (3 * dpr).toFixed(1) + 'px)';
        ctx.drawImage(this.canvas, 0, 0);
        ctx.restore();
      }
    }
  }

  window.GlyphMoundVoiceInput = GlyphMoundVoiceInput;
})();
