/* Alertas sonoros do agente — WebAudio puro, sem arquivos de áudio.
   Preferência persistida em localStorage; contexto destravado no 1º gesto. */
(function () {
  'use strict';

  const KEY = 'africa_agent_sound';
  const MASTER = 0.14;
  let ctx = null;
  let enabled = localStorage.getItem(KEY) !== '0';

  function audio() {
    if (!enabled) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { ctx = new AC(); } catch (_) { return null; }
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  /* uma nota curta; `at` em segundos a partir de agora */
  function note(ac, freq, at, dur, opt) {
    const o = Object.assign({ type: 'sine', vol: 0.5, glide: null, attack: 0.008 }, opt);
    const t0 = ac.currentTime + at;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = o.type;
    osc.frequency.setValueAtTime(freq, t0);
    if (o.glide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, o.glide), t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.vol * MASTER), t0 + o.attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(ac.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  const API = {
    get enabled() { return enabled; },

    set(v) {
      enabled = !!v;
      localStorage.setItem(KEY, enabled ? '1' : '0');
      document.dispatchEvent(new CustomEvent('agent-sound-change', { detail: { enabled } }));
      syncToggles();
      if (enabled) API.ping();
      return enabled;
    },

    toggle() { return API.set(!enabled); },

    unlock() { audio(); },

    /* agente começou a pensar/responder */
    start() {
      const ac = audio(); if (!ac) return;
      note(ac, 620, 0, 0.09, { type: 'sine', vol: 0.45, glide: 880 });
      note(ac, 1180, 0.075, 0.1, { type: 'sine', vol: 0.3 });
    },

    /* resposta concluída */
    done() {
      const ac = audio(); if (!ac) return;
      note(ac, 784, 0, 0.12, { type: 'triangle', vol: 0.5 });
      note(ac, 1046, 0.085, 0.12, { type: 'triangle', vol: 0.42 });
      note(ac, 1568, 0.17, 0.16, { type: 'triangle', vol: 0.3 });
    },

    /* falha */
    error() {
      const ac = audio(); if (!ac) return;
      note(ac, 300, 0, 0.18, { type: 'square', vol: 0.28, glide: 150 });
      note(ac, 190, 0.11, 0.22, { type: 'square', vol: 0.2, glide: 110 });
    },

    /* aviso curto (prompt melhorado, plano pronto, QR lido) */
    ping() {
      const ac = audio(); if (!ac) return;
      note(ac, 1320, 0, 0.07, { type: 'sine', vol: 0.4 });
    },

    ok() {
      const ac = audio(); if (!ac) return;
      note(ac, 660, 0, 0.09, { type: 'sine', vol: 0.4 });
      note(ac, 990, 0.07, 0.12, { type: 'sine', vol: 0.32 });
    },

    /* troca de modo (planejamento on/off) */
    tick() {
      const ac = audio(); if (!ac) return;
      note(ac, 520, 0, 0.045, { type: 'square', vol: 0.22 });
    }
  };

  /* botões com [data-sound-toggle] refletem o estado atual */
  function syncToggles() {
    document.querySelectorAll('[data-sound-toggle]').forEach((b) => {
      b.textContent = enabled ? '🔔' : '🔇';
      b.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      b.title = enabled ? 'Alertas sonoros ligados' : 'Alertas sonoros desligados';
      b.setAttribute('aria-label', b.title);
    });
  }

  function bind() {
    document.querySelectorAll('[data-sound-toggle]').forEach((b) => {
      if (b.dataset.bound) return;
      b.dataset.bound = '1';
      b.addEventListener('click', () => API.toggle());
    });
    syncToggles();
  }

  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) =>
    window.addEventListener(ev, () => audio(), { once: true, passive: true })
  );

  window.AgentAudio = API;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
