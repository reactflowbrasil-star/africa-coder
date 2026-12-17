/* Composer no estilo do componente AI prompt composer (port vanilla).
   Mantém os IDs originais do app (#inp, #sendBtn, #btnAttach, #btnPlan,
   #modelSelect, #profileSelect) e adiciona modo, modelo e esforço. */
(function () {
  'use strict';

  const LS_KEY = 'africa_claw_composer';
  const EFFORTS = ['Low', 'Medium', 'High', 'Max'];
  const TEMP = { Low: 0.5, Medium: 0.35, High: 0.2, Max: 0.1 };
  const MODES = ['Plan', 'Ask', 'Build'];

  const $ = (id) => document.getElementById(id);
  const state = { mode: 'Build', effort: 'High', model: '', favs: [], tab: 'all' };
  try { Object.assign(state, JSON.parse(localStorage.getItem(LS_KEY) || '{}')); } catch { /* estado padrão */ }
  if (!MODES.includes(state.mode)) state.mode = 'Build';
  if (!EFFORTS.includes(state.effort)) state.effort = 'High';

  const save = () => {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch { /* modo privado */ }
  };

  function models() {
    const sel = $('modelSelect');
    if (!sel) return [];
    return Array.from(sel.options).map(o => ({ id: o.value, name: o.textContent.trim().replace(/\s*\((free|gr[áa]tis)\)\s*$/i, '') }));
  }

  function profiles() {
    const sel = $('profileSelect');
    if (!sel) return [];
    return Array.from(sel.options).map(o => ({ id: o.value, name: o.textContent.trim() }));
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  const CHEVRON = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<path d="M4 6L8 10L12 6" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const CHECK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  // ── modo ────────────────────────────────────────────────────────────────
  function applyMode(mode, silent) {
    state.mode = mode;
    const label = $('aicModeLabel');
    if (label) label.textContent = mode;
    const btn = $('aicModeBtn');
    if (btn) btn.classList.toggle('menu-open', false);
    const planBtn = $('btnPlan');
    if (planBtn) {
      const wantPlan = mode === 'Plan';
      const isOn = planBtn.getAttribute('aria-pressed') === 'true';
      if (!silent && wantPlan !== isOn) planBtn.click();
    }
    document.querySelectorAll('#aicModePop .aic-mode-menu-item').forEach(el => {
      el.classList.toggle('selected', el.dataset.mode === mode);
      const chk = el.querySelector('.aic-check');
      if (chk) chk.style.visibility = el.dataset.mode === mode ? 'visible' : 'hidden';
    });
    save();
  }

  function buildModePop() {
    const pop = $('aicModePop');
    if (!pop) return;
    pop.innerHTML = MODES.map(m =>
      '<div class="aic-mode-menu-item" role="menuitem" data-mode="' + m + '">' +
        '<span>' + m + '</span><span class="aic-check">' + CHECK + '</span></div>'
    ).join('');
    pop.addEventListener('click', (ev) => {
      const item = ev.target.closest('[data-mode]');
      if (!item) return;
      applyMode(item.dataset.mode);
      closePopover(pop, $('aicModeBtn'));
    });
  }

  // ── modelo / perfil / esforço ───────────────────────────────────────────
  function currentModelName() {
    const list = models();
    const found = list.find(m => m.id === state.model);
    if (found) return found.name;
    const sel = $('modelSelect');
    const opt = sel && sel.selectedOptions && sel.selectedOptions[0];
    return opt ? opt.textContent.trim().replace(/\s*\((free|gr[áa]tis)\)\s*$/i, '') : (list[0] ? list[0].name : 'Modelo');
  }

  function syncPill() {
    const name = $('aicModelName');
    if (name) name.textContent = currentModelName();
    const eff = $('aicModelEffort');
    if (eff) eff.textContent = state.effort;
  }

  function renderModelList() {
    const box = $('aicModelList');
    if (!box) return;
    const q = (($('aicModelSearch') && $('aicModelSearch').value) || '').trim().toLowerCase();
    const list = models().filter(m => (state.tab === 'fav' ? state.favs.includes(m.id) : true))
      .filter(m => !q || m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q));
    const allCount = $('aicAllCount');
    if (allCount) allCount.textContent = String(models().length);
    const favCount = $('aicFavCount');
    if (favCount) favCount.textContent = String(state.favs.length);

    if (!list.length) {
      box.innerHTML = '<div class="aic-empty">' + (state.tab === 'fav'
        ? 'Nenhum favorito ainda. Vá em <b>all</b> e toque na ★.'
        : 'Nenhum modelo encontrado') + '</div>';
      return;
    }
    const sel = $('modelSelect');
    box.innerHTML = list.map(m => {
      const active = sel && sel.value === m.id;
      const fav = state.favs.includes(m.id);
      return '<div class="aic-model-row' + (active ? ' active' : '') + '" data-model="' + esc(m.id) + '">' +
        '<span class="aic-model-dot" aria-hidden="true">◆</span>' +
        '<span class="aic-model-row-name">' + esc(m.name) + '</span>' +
        '<button type="button" class="aic-fav-star-btn" data-fav="' + esc(m.id) + '" aria-label="Favoritar">' + (fav ? '★' : '☆') + '</button>' +
        '</div>';
    }).join('');

    const plist = profiles();
    const pbox = $('aicProfileList');
    if (pbox) {
      const psel = $('profileSelect');
      pbox.innerHTML = plist.map(p =>
        '<div class="aic-model-row' + (psel && psel.value === p.id ? ' active' : '') + '" data-profile="' + esc(p.id) + '">' +
          '<span class="aic-model-row-name">' + esc(p.name) + '</span></div>'
      ).join('');
    }
  }

  function buildModelPop() {
    const pop = $('aicModelPop');
    if (!pop) return;
    pop.innerHTML =
      '<div class="aic-search-row-wrap revealed"><div class="aic-search-row">' +
        '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="7.2" cy="7.2" r="4.8" stroke="currentColor" stroke-width="1.5"/><path d="M10.8 10.8L13.8 13.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>' +
        '<input id="aicModelSearch" type="text" placeholder="Buscar modelos" autocomplete="off" />' +
      '</div></div>' +
      '<div class="aic-auto-row"><span>Auto</span>' +
        '<button type="button" class="aic-ios-switch" id="aicAutoSwitch" role="switch" aria-checked="false"><span class="aic-ios-switch-thumb"></span></button>' +
      '</div>' +
      '<div class="aic-model-filter-bar" role="tablist">' +
        '<button type="button" class="aic-model-filter-pill" data-tab="fav">★ fav <span id="aicFavCount">0</span></button>' +
        '<button type="button" class="aic-model-filter-pill active" data-tab="all">all <span id="aicAllCount">0</span></button>' +
      '</div>' +
      '<div class="aic-model-list" id="aicModelList"></div>' +
      '<div class="aic-section-label">Perfil do agente</div>' +
      '<div class="aic-model-list" id="aicProfileList"></div>' +
      '<div class="aic-section-label">Esforço</div>' +
      '<div class="aic-effort-row" id="aicEffortRow">' +
        EFFORTS.map(e => '<button type="button" class="aic-effort-pill" data-effort="' + e + '">' + e + '</button>').join('') +
      '</div>';

    pop.addEventListener('input', (ev) => {
      if (ev.target.id === 'aicModelSearch') renderModelList();
    });
    pop.addEventListener('click', (ev) => {
      const fav = ev.target.closest('[data-fav]');
      if (fav) {
        ev.stopPropagation();
        const id = fav.dataset.fav;
        state.favs = state.favs.includes(id) ? state.favs.filter(x => x !== id) : state.favs.concat(id);
        save();
        renderModelList();
        return;
      }
      const tab = ev.target.closest('[data-tab]');
      if (tab) {
        state.tab = tab.dataset.tab;
        save();
        pop.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b === tab));
        renderModelList();
        return;
      }
      const eff = ev.target.closest('[data-effort]');
      if (eff) {
        state.effort = eff.dataset.effort;
        save();
        syncEffortRow();
        syncPill();
        return;
      }
      if (ev.target.closest('#aicAutoSwitch')) {
        const sw = $('aicAutoSwitch');
        const on = sw.getAttribute('aria-checked') !== 'true';
        sw.setAttribute('aria-checked', on ? 'true' : 'false');
        sw.classList.toggle('on', on);
        if (on) {
          const preferred = models().find(m => /flash/i.test(m.id)) || models()[0];
          if (preferred) selectModel(preferred.id, true);
        }
        return;
      }
      const row = ev.target.closest('[data-model]');
      if (row) { selectModel(row.dataset.model); return; }
      const prof = ev.target.closest('[data-profile]');
      if (prof) {
        const sel = $('profileSelect');
        if (sel) { sel.value = prof.dataset.profile; sel.dispatchEvent(new Event('change', { bubbles: true })); }
        renderModelList();
        closePopover(pop, $('aicModelBtn'));
      }
    });
    syncEffortRow();
  }

  function syncEffortRow() {
    document.querySelectorAll('#aicEffortRow [data-effort]').forEach(b =>
      b.classList.toggle('active', b.dataset.effort === state.effort));
  }

  function selectModel(id, keepOpen) {
    const sel = $('modelSelect');
    if (sel) {
      sel.value = id;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    state.model = id;
    save();
    syncPill();
    renderModelList();
    if (!keepOpen) closePopover($('aicModelPop'), $('aicModelBtn'));
  }

  // ── popovers ────────────────────────────────────────────────────────────
  function openPopover(pop, trigger) {
    if (!pop) return;
    pop.classList.remove('aic-popover-hidden');
    pop.classList.add('aic-popover-visible');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
  }

  function closePopover(pop, trigger) {
    if (!pop) return;
    pop.classList.add('aic-popover-hidden');
    pop.classList.remove('aic-popover-visible');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
  }

  function togglePopover(pop, trigger) {
    if (!pop) return;
    const isOpen = pop.classList.contains('aic-popover-visible');
    document.querySelectorAll('.aic-glass-popover').forEach(p => closePopover(p));
    document.querySelectorAll('[aria-haspopup]').forEach(b => b.setAttribute('aria-expanded', 'false'));
    if (!isOpen) openPopover(pop, trigger);
  }

  function wire() {
    const form = $('composerForm');
    if (!form || form.dataset.aicReady) return;
    form.dataset.aicReady = '1';

    buildModePop();
    buildModelPop();
    applyMode(state.mode, true);
    syncPill();

    const modeBtn = $('aicModeBtn'), modePop = $('aicModePop');
    const modelBtn = $('aicModelBtn'), modelPop = $('aicModelPop');
    const moreBtn = $('aicMoreBtn'), morePop = $('aicMorePop');
    if (modeBtn) modeBtn.addEventListener('click', (ev) => { ev.stopPropagation(); togglePopover(modePop, modeBtn); });
    if (modelBtn) modelBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      renderModelList();
      togglePopover(modelPop, modelBtn);
    });
    if (moreBtn) moreBtn.addEventListener('click', (ev) => { ev.stopPropagation(); togglePopover(morePop, moreBtn); });
    if (morePop) morePop.addEventListener('click', (ev) => { if (ev.target.closest('.aic-more-item')) closePopover(morePop, moreBtn); });

    document.addEventListener('click', (ev) => {
      if (!ev.target.closest('.aic-glass-popover') && !ev.target.closest('[aria-haspopup]')) {
        document.querySelectorAll('.aic-glass-popover').forEach(p => closePopover(p));
        document.querySelectorAll('[aria-haspopup]').forEach(b => b.setAttribute('aria-expanded', 'false'));
      }
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        document.querySelectorAll('.aic-glass-popover').forEach(p => closePopover(p));
      }
    });

    // mantém o pill sincronizado quando o app troca modelo/perfil por fora
    const sel = $('modelSelect');
    if (sel) sel.addEventListener('change', () => { if (sel.value) state.model = sel.value; syncPill(); });
    const psel = $('profileSelect');
    if (psel) psel.addEventListener('change', () => syncPill());
    setInterval(syncPill, 4000);
  }

  window.AIC = {
    get mode() { return state.mode; },
    get effort() { return state.effort; },
    get model() { return state.model; },
    temperature() { return TEMP[state.effort] ?? 0.2; },
    modeInstruction() {
      if (state.mode === 'Ask') return '[MODO ASK] Responda direto e curto, sem escrever código, a menos que o Operador peça.';
      if (state.mode === 'Build') return '[MODO BUILD] Entregue a implementação completa e funcional, com todos os arquivos inteiros e como testar.';
      return '';
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire, { once: true });
  else wire();
})();
