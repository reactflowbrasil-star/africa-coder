/* Ferramentas do composer: melhorar prompt (✨) e modo planejamento (▤).
   A ponte com o app é injetada por init() para o módulo ficar testável sozinho. */
(function () {
  'use strict';

  const PLAN_KEY = 'africa_plan_mode';
  const PLAN_INSTRUCTION = '[MODO PLANEJAMENTO] Antes de escrever qualquer código, entregue um plano em etapas numeradas com: objetivo, passos, arquivos afetados e riscos. Não implemente nada ainda. Termine perguntando "Executar?".';

  const IMPROVE_SYSTEM = [
    'Você reescreve pedidos de usuários como prompts de engenharia de software precisos.',
    'Regras: responda SOMENTE com o prompt reescrito, em PT-BR; preserve a intenção original;',
    'explicite objetivo, contexto, requisitos, restrições e formato de saída esperado;',
    'sem preâmbulo, sem aspas, sem comentários, no máximo 140 palavras.'
  ].join(' ');

  let bridge = { getText: () => '', setText: () => {}, chat: async () => '', toast: () => {}, submit: () => {} };
  let planMode = localStorage.getItem(PLAN_KEY) === '1';
  let oneShot = false;
  let busy = false;
  let undoText = null;
  let undoTimer = 0;

  /* ── estilos mínimos ── */
  const CSS = `
  .pt-spin { animation: pt-spin 1s linear infinite; display: inline-block; }
  @keyframes pt-spin { to { transform: rotate(360deg); } }
  .attach-btn.pt-on { background: rgba(217,119,87,.16); color: #e5a184; box-shadow: inset 0 0 0 1px rgba(217,119,87,.45); }
  .plan-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
  .plan-actions .card-act-btn { font-size: 12.5px; padding: 7px 12px; border-radius: 9px; }
  .pt-toast {
    position: fixed; left: 50%; bottom: 96px; transform: translateX(-50%) translateY(8px);
    z-index: 400; padding: 9px 16px; border-radius: 999px; font-size: 13px;
    background: rgba(24,24,24,.95); color: #f2efe9; border: 1px solid rgba(255,255,255,.12);
    box-shadow: 0 16px 40px -18px rgba(0,0,0,.9); opacity: 0; pointer-events: none;
    transition: opacity .22s ease, transform .22s ease; max-width: min(90vw, 420px); text-align: center;
  }
  .pt-toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
  `;

  function injectCss() {
    if (document.getElementById('pt-css')) return;
    const st = document.createElement('style');
    st.id = 'pt-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function toast(msg) {
    injectCss();
    let el = document.querySelector('.pt-toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'pt-toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  const sound = (name) => { if (window.AgentAudio && AgentAudio[name]) AgentAudio[name](); };

  /* ── botões ── */
  function paintPlanButtons() {
    document.querySelectorAll('[data-plan-toggle]').forEach((b) => {
      b.classList.toggle('pt-on', planMode);
      b.setAttribute('aria-pressed', planMode ? 'true' : 'false');
      b.title = planMode
        ? 'Modo planejamento ligado — o agente planeja antes de executar (clique para desligar)'
        : 'Planejar antes de executar';
      const lbl = b.querySelector('.pt-lbl');
      if (lbl) lbl.textContent = planMode ? 'Planejando' : 'Planejar';
    });
  }

  function paintImproveButton() {
    const b = document.querySelector('[data-prompt-improve]');
    if (!b) return;
    const icon = b.querySelector('.pt-ico');
    if (busy) {
      if (icon) { icon.textContent = '◌'; icon.classList.add('pt-spin'); }
      b.disabled = true;
      b.setAttribute('aria-busy', 'true');
      b.title = 'Melhorando o prompt…';
      return;
    }
    b.disabled = false;
    b.removeAttribute('aria-busy');
    if (icon) icon.classList.remove('pt-spin');
    if (undoText !== null) {
      if (icon) icon.textContent = '↺';
      b.title = 'Desfazer melhoria do prompt';
      b.setAttribute('aria-label', 'Desfazer melhoria do prompt');
    } else {
      if (icon) icon.textContent = '✨';
      b.title = 'Melhorar prompt';
      b.setAttribute('aria-label', 'Melhorar prompt');
    }
  }

  /* ── melhorar prompt ── */
  async function improve() {
    if (busy) return;
    const original = String(bridge.getText() || '');
    if (!original.trim()) {
      toast('Escreva algo no campo para melhorar');
      sound('tick');
      return;
    }
    busy = true;
    paintImproveButton();
    try {
      const out = await bridge.chat(
        [
          { role: 'system', content: IMPROVE_SYSTEM },
          { role: 'user', content: original }
        ],
        { maxTokens: 400, temperature: 0.4 }
      );
      const clean = String(out || '').trim().replace(/^["'`]+|["'`]+$/g, '').trim();
      if (!clean) throw new Error('resposta vazia');
      undoText = original;
      bridge.setText(clean);
      sound('ok');
      toast('Prompt melhorado — ↺ desfaz');
      clearTimeout(undoTimer);
      undoTimer = setTimeout(() => { undoText = null; paintImproveButton(); }, 12000);
    } catch (err) {
      sound('error');
      toast('Não consegui melhorar agora: ' + (err && err.message ? err.message : 'falha'));
    } finally {
      busy = false;
      paintImproveButton();
    }
  }

  function undo() {
    if (undoText === null) return;
    bridge.setText(undoText);
    undoText = null;
    clearTimeout(undoTimer);
    paintImproveButton();
    sound('tick');
    toast('Prompt original restaurado');
  }

  /* ── planejamento ── */
  function setPlanMode(v) {
    planMode = !!v;
    localStorage.setItem(PLAN_KEY, planMode ? '1' : '0');
    paintPlanButtons();
  }

  function onPlanClick() {
    const hasText = String(bridge.getText() || '').trim().length > 0;
    if (hasText) {
      oneShot = true;
      sound('ok');
      bridge.submit();
      return;
    }
    setPlanMode(!planMode);
    sound('tick');
    toast(planMode ? 'Modo planejamento ligado: o agente planeja antes de codar' : 'Modo planejamento desligado');
  }

  function consumePlan() {
    if (oneShot) { oneShot = false; return true; }
    return planMode;
  }

  /* cartão de ações logo abaixo de uma resposta de plano */
  function addPlanActions(bubble, originalText) {
    if (!bubble || !bubble.parentElement) return;
    if (bubble.parentElement.querySelector('.plan-actions')) return;
    injectCss();
    const bar = document.createElement('div');
    bar.className = 'plan-actions';
    const run = document.createElement('button');
    run.type = 'button';
    run.className = 'card-act-btn';
    run.textContent = '▶ Executar plano';
    run.onclick = () => {
      const prompt = String(originalText || '').trim();
      bridge.setText(prompt ? prompt + '\n\nExecute o plano acima passo a passo.' : 'Execute o plano acima passo a passo.');
      bar.remove();
      bridge.submit();
    };
    const tune = document.createElement('button');
    tune.type = 'button';
    tune.className = 'card-act-btn';
    tune.textContent = '✎ Ajustar plano';
    tune.onclick = () => {
      bridge.setText(String(originalText || ''));
      bar.remove();
      bridge.focus();
    };
    bar.append(run, tune);
    bubble.parentElement.appendChild(bar);
  }

  /* ── bind ── */
  function bind() {
    injectCss();
    document.querySelectorAll('[data-prompt-improve]').forEach((b) => {
      if (b.dataset.bound) return;
      b.dataset.bound = '1';
      b.addEventListener('click', (e) => {
        e.preventDefault();
        if (undoText !== null && !busy) undo();
        else improve();
      });
    });
    document.querySelectorAll('[data-plan-toggle]').forEach((b) => {
      if (b.dataset.bound) return;
      b.dataset.bound = '1';
      b.addEventListener('click', (e) => { e.preventDefault(); onPlanClick(); });
    });
    paintPlanButtons();
    paintImproveButton();
  }

  window.PromptTools = {
    init(b) {
      bridge = Object.assign(bridge, b || {});
      bind();
    },
    improve,
    undo,
    isPlanMode: () => planMode,
    setPlanMode,
    consumePlan,
    addPlanActions,
    PLAN_INSTRUCTION,
    toast
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
