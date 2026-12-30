/* Módulo de UI Editorial, Gestão de Tema (Dark / Light) & Abas de Definições */
(function () {
  function applyEditorialTheme(theme) {
    const t = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.classList.toggle('dark', t === 'dark');
    try { localStorage.setItem('ms_editorial_theme_v3', t); } catch (e) {}
    const btn = document.getElementById('toggleThemeBtn');
    if (btn) {
      btn.textContent = t === 'light' ? '☾ ESCURO' : '☀ CLARO';
      btn.title = t === 'light' ? 'Mudar para Modo Escuro' : 'Mudar para Modo Claro Editorial';
    }
  }

  function toggleEditorialTheme() {
    const cur = document.documentElement.getAttribute('data-theme') || 'dark';
    applyEditorialTheme(cur === 'light' ? 'dark' : 'light');
  }

  function switchSettingsTab(tabKey) {
    const key = tabKey || 'addons';
    const tabs = document.querySelectorAll('#settingsTabsBar .ms-settings-tab[data-settings-tab]');
    const panels = document.querySelectorAll('#settingsModal .ms-settings-panel[data-settings-panel]');
    if (!tabs.length || !panels.length) return;
    tabs.forEach((btn) => {
      const on = btn.getAttribute('data-settings-tab') === key;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    panels.forEach((panel) => {
      const on = panel.getAttribute('data-settings-panel') === key;
      panel.classList.toggle('hidden', !on);
    });
  }

  function bindEditorialControls() {
    const tabsBar = document.getElementById('settingsTabsBar');
    if (tabsBar && !tabsBar.dataset.bound) {
      tabsBar.dataset.bound = '1';
      tabsBar.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-settings-tab]');
        if (!btn) return;
        switchSettingsTab(btn.getAttribute('data-settings-tab'));
      });
      tabsBar.addEventListener('keydown', (ev) => {
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft' && ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
        const tabs = Array.from(tabsBar.querySelectorAll('.ms-settings-tab[data-settings-tab]'));
        const idx = tabs.indexOf(document.activeElement);
        if (idx < 0 || !tabs.length) return;
        ev.preventDefault();
        const step = (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') ? 1 : -1;
        const next = tabs[(idx + step + tabs.length) % tabs.length];
        if (next) {
          switchSettingsTab(next.getAttribute('data-settings-tab'));
          next.focus();
        }
      });
    }

    const sidebarClear = document.getElementById('sidebarClearHistoryBtn');
    if (sidebarClear && !sidebarClear.dataset.bound) {
      sidebarClear.dataset.bound = '1';
      sidebarClear.addEventListener('click', () => {
        const mainClear = document.getElementById('clearHistoryBtn');
        if (mainClear) mainClear.click();
      });
    }

    const sPriv = document.getElementById('settingsPrivateModeBtn');
    const origPriv = document.getElementById('privateModeBtn');
    const syncPrivLabel = () => {
      if (!sPriv) return;
      const isOn = Boolean(typeof state !== 'undefined' && state.privateMode);
      sPriv.textContent = isOn ? 'Ativo' : 'Desativado';
      sPriv.classList.toggle('ms-btn-accent', isOn);
    };
    if (sPriv && origPriv && !sPriv.dataset.bound) {
      sPriv.dataset.bound = '1';
      syncPrivLabel();
      sPriv.addEventListener('click', () => {
        origPriv.click();
        setTimeout(syncPrivLabel, 20);
      });
      origPriv.addEventListener('click', () => setTimeout(syncPrivLabel, 20));
    }

    const sPol = document.getElementById('settingsCacheExitPolicySelect');
    const origPol = document.getElementById('cacheExitPolicySelect');
    if (sPol && origPol && !sPol.dataset.bound) {
      sPol.dataset.bound = '1';
      sPol.value = origPol.value || 'continue';
      sPol.addEventListener('change', () => {
        origPol.value = sPol.value;
        origPol.dispatchEvent(new Event('change', { bubbles: true }));
      });
      origPol.addEventListener('change', () => { sPol.value = origPol.value; });
    }

    ['settingsModal', 'shortcutsModal', 'magnetModal', 'xtreamModal', 'trailerModal', 'detailModal'].forEach((id) => {
      const m = document.getElementById(id);
      if (m) setupModalFocusTrap(m);
    });
  }

  function setupModalFocusTrap(modalEl) {
    if (!modalEl) return null;
    if (modalEl._msFocusTrap) return modalEl._msFocusTrap;
    const FOCUSABLE_SEL = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    let previousActiveEl = null;
    let active = false;

    const getFocusable = () => {
      const list = Array.from(modalEl.querySelectorAll(FOCUSABLE_SEL));
      return list.filter((el) => {
        if (!el || el.hidden) return false;
        if (el.classList && el.classList.contains('hidden')) return false;
        if (typeof el.closest === 'function' && el.closest('.hidden')) return false;
        return true;
      });
    };

    const onKeyDown = (ev) => {
      if (!active || ev.key !== 'Tab') return;
      const items = getFocusable();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const cur = document.activeElement;
      if (ev.shiftKey) {
        if (cur === first || !items.includes(cur)) {
          ev.preventDefault();
          last.focus();
        }
      } else if (cur === last || !items.includes(cur)) {
        ev.preventDefault();
        first.focus();
      }
    };

    const activate = () => {
      if (active) return;
      active = true;
      previousActiveEl = document.activeElement || null;
      modalEl.addEventListener('keydown', onKeyDown);
      const items = getFocusable();
      if (items.length && !items.includes(document.activeElement)) {
        try { items[0].focus(); } catch (_) {}
      }
    };

    const deactivate = () => {
      if (!active) return;
      active = false;
      modalEl.removeEventListener('keydown', onKeyDown);
      const prev = previousActiveEl;
      previousActiveEl = null;
      const playerModal = typeof document.getElementById === 'function' ? document.getElementById('playerModal') : null;
      const playerOpen = Boolean(playerModal && !(playerModal.classList && playerModal.classList.contains('hidden')) && !playerModal.hidden);
      if (!playerOpen && prev && typeof prev.focus === 'function' && (prev.isConnected === undefined || prev.isConnected)) {
        try { prev.focus(); } catch (_) {}
      }
    };

    const isVisible = () => !(modalEl.classList && modalEl.classList.contains('hidden')) && !modalEl.hidden;

    let observer = null;
    if (typeof MutationObserver === 'function') {
      observer = new MutationObserver(() => {
        if (isVisible()) activate();
        else deactivate();
      });
      observer.observe(modalEl, { attributes: true, attributeFilter: ['class', 'hidden'] });
    }
    if (isVisible()) activate();

    const api = { activate, deactivate, getFocusable, disconnect: () => { deactivate(); if (observer) observer.disconnect(); } };
    modalEl._msFocusTrap = api;
    return api;
  }

  window.applyEditorialTheme = applyEditorialTheme;
  window.toggleEditorialTheme = toggleEditorialTheme;
  window.switchSettingsTab = switchSettingsTab;
  window.setupModalFocusTrap = setupModalFocusTrap;

  // Aplica imediatamente o tema guardado no arranque (padrão: dark editorial)
  try {
    const saved = localStorage.getItem('ms_editorial_theme_v3');
    applyEditorialTheme(saved === 'light' ? 'light' : 'dark');
  } catch (e) {
    applyEditorialTheme('dark');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindEditorialControls);
  } else {
    bindEditorialControls();
  }
})();
