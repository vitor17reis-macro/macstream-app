'use strict';

const { expect } = require('@playwright/test');

/**
 * Aba 6 — Definições, Tema Global (Escuro/Claro), Modo Privado, Modal Magnet & Atalhos
 * Valida que alternar o tema reflete em todas as abas (Cine, Filmes, IPTV),
 * persiste configurações em Definições (chave SubDL fictícia, Modo Eco),
 * testa Modo Privado, Modal Magnet e Overlay de Atalhos (botão + Ctrl+/ + Escape).
 */
async function runSettingsShortcutsSuite({ page, assertNoRuntimeErrors }) {
  // 1. Alternância de Tema Global (Escuro <-> Claro) e propagação entre abas
  const htmlEl = page.locator('html');
  const themeBtn = page.locator('#toggleThemeBtn');
  await expect(themeBtn).toBeVisible();

  const initialTheme = (await htmlEl.getAttribute('data-theme')) || 'dark';
  const toggledTheme = initialTheme === 'light' ? 'dark' : 'light';

  await themeBtn.click();
  await expect(htmlEl).toHaveAttribute('data-theme', toggledTheme);

  // Mudar para aba Filmes e depois para Modo IPTV e confirmar que o tema se mantém em todas as vistas
  await page.locator('button[data-cine-pill="movies"]').click();
  await expect(htmlEl).toHaveAttribute('data-theme', toggledTheme);

  await page.locator('#switchModeIptvBtn').click();
  await expect(page.locator('#iptvWorkspaceView')).toBeVisible();
  await expect(htmlEl).toHaveAttribute('data-theme', toggledTheme);

  // Voltar para Modo Cine -> Descobrir e restaurar tema inicial
  await page.locator('#switchModeCineBtn').click();
  await page.locator('button[data-cine-pill="discover"]').click();
  await expect(htmlEl).toHaveAttribute('data-theme', toggledTheme);

  await themeBtn.click();
  await expect(htmlEl).toHaveAttribute('data-theme', initialTheme);

  // 2. Confirmar que a barra lateral e o botão ☰ SISTEMA foram removidos e testar Modo Privado em Definições -> Sistema
  await expect(page.locator('#cineSidebar')).toBeHidden();
  await expect(page.locator('#toggleCineSidebarQuickBtn')).toBeHidden();
  await page.locator('#openSettingsModalBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
  await page.locator('#settingsTabsBar button[data-settings-tab="system"]').click();
  const privBtn = page.locator('#settingsPrivateModeBtn');
  await expect(privBtn).toBeVisible();
  await privBtn.click();
  await expect(privBtn).toHaveText('Ativo');
  await privBtn.click();
  await expect(privBtn).toHaveText('Desativado');
  await page.locator('#closeSettingsModalBtn').click();
  await expect(page.locator('#settingsModal')).toBeHidden();

  // 3. Modal de Definições: editar chave SubDL fictícia + alternar Modo Eco + validar persistência após mudar de aba
  const settingsModal = page.locator('#settingsModal');
  await page.locator('#openSettingsModalBtn').click();
  await expect(settingsModal).toBeVisible();

  // Validar navegação editorial por abas em Definições (01 Fontes -> 02 Metadados -> 04 Sistema)
  const metaTabBtn = page.locator('#settingsTabsBar button[data-settings-tab="metadata"]');
  const sysTabBtn = page.locator('#settingsTabsBar button[data-settings-tab="system"]');
  const addonsTabBtn = page.locator('#settingsTabsBar button[data-settings-tab="addons"]');
  await expect(addonsTabBtn).toBeVisible();
  await metaTabBtn.click();

  const subdlInput = page.locator('#subdlApiKeyInput');
  const saveSubdlBtn = page.locator('#saveSubdlKeyBtn');
  await expect(subdlInput).toBeVisible();
  await subdlInput.fill('test-subdl-key-e2e-only');
  await saveSubdlBtn.click();

  await sysTabBtn.click();
  await expect(page.locator('#settingsAppVersionLabel')).toContainText('v4.0.0');
  const ecoToggle = page.locator('#ecoModeToggle');
  await expect(ecoToggle).toBeVisible();
  const initialEco = await ecoToggle.isChecked();
  await ecoToggle.click();
  await expect(ecoToggle).toBeChecked({ checked: !initialEco });

  // Fechar Definições com Escape, mudar de aba e voltar, reabrir Definições e confirmar persistência
  await page.keyboard.press('Escape');
  await expect(settingsModal).toBeHidden();

  await page.locator('button[data-cine-pill="series"]').click();
  await page.locator('button[data-cine-pill="discover"]').click();

  await page.locator('#openSettingsModalBtn').click();
  await expect(settingsModal).toBeVisible();
  await metaTabBtn.click();
  await expect(subdlInput).toHaveValue('test-subdl-key-e2e-only');
  await sysTabBtn.click();
  await expect(ecoToggle).toBeChecked({ checked: !initialEco });

  // Limpar chave SubDL fictícia e restaurar Modo Eco
  await metaTabBtn.click();
  await subdlInput.fill('');
  await saveSubdlBtn.click();
  await sysTabBtn.click();
  await ecoToggle.click();
  await expect(ecoToggle).toBeChecked({ checked: initialEco });
  await addonsTabBtn.click();

  await page.locator('#closeSettingsModalBtn').click();
  await expect(settingsModal).toBeHidden();

  // 4. Modal Magnet Link: abrir, preencher exemplo e fechar com Escape
  const magnetModal = page.locator('#magnetModal');
  await page.locator('#headerMoreActionsBtn').click();
  await expect(page.locator('#openMagnetModalBtn')).toBeVisible();
  await page.locator('#openMagnetModalBtn').click();
  await expect(magnetModal).toBeVisible();

  await page.locator('#fillSampleMagnetBtn').click();
  await expect(page.locator('#directMagnetTextarea')).toHaveValue(/^magnet:\?/);

  await page.keyboard.press('Escape');
  await expect(magnetModal).toBeHidden();

  // 5. Overlay de Atalhos: abrir pelo botão ?, fechar com Escape, abrir com Ctrl+/ e fechar pelo botão X
  const shortcutsModal = page.locator('#shortcutsModal');
  await page.locator('#headerMoreActionsBtn').click();
  await expect(page.locator('#openShortcutsModalBtn')).toBeVisible();
  await page.locator('#openShortcutsModalBtn').click();
  await expect(shortcutsModal).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(shortcutsModal).toBeHidden();

  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+/' : 'Control+/');
  await expect(shortcutsModal).toBeVisible();
  await page.locator('#closeShortcutsModalBtn').click();
  await expect(shortcutsModal).toBeHidden();

  assertNoRuntimeErrors('settings-shortcuts');
}

module.exports = { runSettingsShortcutsSuite };
