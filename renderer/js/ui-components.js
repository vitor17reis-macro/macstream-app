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
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
        const tabs = Array.from(tabsBar.querySelectorAll('.ms-settings-tab[data-settings-tab]'));
        const idx = tabs.indexOf(document.activeElement);
        if (idx < 0 || !tabs.length) return;
        ev.preventDefault();
        const next = tabs[(idx + (ev.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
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
  }

  window.applyEditorialTheme = applyEditorialTheme;
  window.toggleEditorialTheme = toggleEditorialTheme;
  window.switchSettingsTab = switchSettingsTab;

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
