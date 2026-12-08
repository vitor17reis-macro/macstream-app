/* Módulo de UI Editorial & Gestão de Tema (Dark / Light) */
(function () {
  function applyEditorialTheme(theme) {
    const t = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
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

  window.applyEditorialTheme = applyEditorialTheme;
  window.toggleEditorialTheme = toggleEditorialTheme;

  // Aplica imediatamente o tema guardado no arranque (padrão: dark editorial)
  try {
    const saved = localStorage.getItem('ms_editorial_theme_v3');
    applyEditorialTheme(saved === 'light' ? 'light' : 'dark');
  } catch (e) {
    applyEditorialTheme('dark');
  }
})();
