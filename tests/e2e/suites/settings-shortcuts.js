'use strict';

const { expect } = require('@playwright/test');

/**
 * Aba 6 — Definições, Tema Global (Escuro/Claro com contraste real computado),
 * Modo Privado, Modal Magnet & Atalhos.
 * Valida cores computadas e contraste WCAG reais em Light e Dark Mode (não apenas data-theme),
 * garante que o Player permanece sempre em #000000 em Modo Claro,
 * testa persistência em Definições, Modo Privado, Modal Magnet e Overlay de Atalhos.
 */
async function runSettingsShortcutsSuite({ page, assertNoRuntimeErrors }) {
  const htmlEl = page.locator('html');
  const themeBtn = page.locator('#toggleThemeBtn');
  await expect(themeBtn).toBeVisible();

  const readThemeMetrics = async () => page.evaluate(() => {
    const parseRgb = (str) => {
      const m = String(str || '').match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/i);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
    };
    const relLum = ([r, g, b]) => {
      const ch = [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const contrast = (c1, c2) => {
      const l1 = relLum(c1);
      const l2 = relLum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const bodyCs = getComputedStyle(document.body);
    const heroEl = document.getElementById('heroBannerSection');
    const heroCs = heroEl ? getComputedStyle(heroEl) : bodyCs;
    const cacheEl = document.getElementById('episodeCacheSection');
    const cacheCs = cacheEl ? getComputedStyle(cacheEl) : bodyCs;
    const playerEl = document.getElementById('playerModal');
    const playerCs = playerEl ? getComputedStyle(playerEl) : bodyCs;

    const bodyBg = parseRgb(bodyCs.backgroundColor);
    const bodyInk = parseRgb(bodyCs.color);
    const heroBg = parseRgb(heroCs.backgroundColor);
    const cacheBg = parseRgb(cacheCs.backgroundColor);
    const playerBg = parseRgb(playerCs.backgroundColor);

    return {
      theme: document.documentElement.getAttribute('data-theme') || '',
      bodyBgLum: relLum(bodyBg),
      bodyInkLum: relLum(bodyInk),
      bodyContrast: contrast(bodyBg, bodyInk),
      heroBgLum: relLum(heroBg),
      cacheBgLum: relLum(cacheBg),
      playerBgRgb: playerBg.join(',')
    };
  });

  // 1. Alternância de Tema Global (Escuro <-> Claro) com validação real de cores computadas
  const initialTheme = (await htmlEl.getAttribute('data-theme')) || 'dark';
  const toggledTheme = initialTheme === 'light' ? 'dark' : 'light';

  const assertThemeVisuals = (m, expectedTheme) => {
    expect(m.theme).toBe(expectedTheme);
    expect(m.bodyContrast).toBeGreaterThanOrEqual(10);
    expect(m.playerBgRgb).toBe('0,0,0');
    if (expectedTheme === 'light') {
      expect(m.bodyBgLum).toBeGreaterThan(0.75);
      expect(m.bodyInkLum).toBeLessThan(0.08);
      expect(m.heroBgLum).toBeGreaterThan(0.80);
      expect(m.cacheBgLum).toBeGreaterThan(0.80);
    } else {
      expect(m.bodyBgLum).toBeLessThan(0.05);
      expect(m.bodyInkLum).toBeGreaterThan(0.75);
      expect(m.heroBgLum).toBeLessThan(0.08);
      expect(m.cacheBgLum).toBeLessThan(0.08);
    }
  };

  assertThemeVisuals(await readThemeMetrics(), initialTheme);

  await themeBtn.click();
  await expect(htmlEl).toHaveAttribute('data-theme', toggledTheme);
  assertThemeVisuals(await readThemeMetrics(), toggledTheme);

  // Validar contraste real em <select> e painel de Definições no tema alternado (especialmente Modo Claro)
  await page.locator('#openSettingsModalBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
  await page.locator('#settingsTabsBar button[data-settings-tab="system"]').click();
  const settingsContrast = await page.evaluate(() => {
    const parseRgb = (str) => {
      const m = String(str || '').match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/i);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
    };
    const relLum = ([r, g, b]) => {
      const ch = [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const sel = document.getElementById('settingsCacheExitPolicySelect');
    const cs = getComputedStyle(sel);
    const bg = parseRgb(cs.backgroundColor);
    const fg = parseRgb(cs.color);
    const l1 = relLum(bg);
    const l2 = relLum(fg);
    return { contrast: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05), bgLum: l1, fgLum: l2 };
  });
  expect(settingsContrast.contrast).toBeGreaterThanOrEqual(4.5);
  await page.locator('#closeSettingsModalBtn').click();
  await expect(page.locator('#settingsModal')).toBeHidden();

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
  assertThemeVisuals(await readThemeMetrics(), initialTheme);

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
