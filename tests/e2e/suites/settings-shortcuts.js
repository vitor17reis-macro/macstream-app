'use strict';

const { expect } = require('@playwright/test');

/**
 * Aba 6 — Definições, Tema Global (Escuro/Claro com contraste real computado),
 * Modo Privado, Modal Magnet & Atalhos.
 * Valida cores computadas, contraste WCAG e bordas visíveis reais em Light e Dark Mode
 * (Home/Hero, Cache, Catálogo, IPTV, Gaveta de Detalhes, <select> e Player sempre #000000),
 * sem if(isVisible()) silenciosos e com zero pageerror/console.error.
 */
async function runSettingsShortcutsSuite({ page, assertNoRuntimeErrors }) {
  const htmlEl = page.locator('html');
  const themeBtn = page.locator('#toggleThemeBtn');
  await expect(themeBtn).toBeVisible();

  const inspectElementContrast = async (selector, bgFallbackSelector = 'body') => page.evaluate(({ sel, fbSel }) => {
    const parseRgba = (str) => {
      const m = String(str || '').match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/i);
      return m ? { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] !== undefined ? Number(m[4]) : 1 } : { r: 0, g: 0, b: 0, a: 0 };
    };
    const relLum = ({ r, g, b }) => {
      const ch = [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const el = document.querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    let bg = parseRgba(cs.backgroundColor);
    if (bg.a === 0) {
      const fb = document.querySelector(fbSel) || document.body;
      bg = parseRgba(getComputedStyle(fb).backgroundColor);
    }
    const fg = parseRgba(cs.color);
    const border = parseRgba(cs.borderTopColor || cs.borderColor);
    const l1 = relLum(bg);
    const l2 = relLum(fg);
    return {
      bgLum: l1,
      fgLum: l2,
      contrast: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
      bgRgb: `${bg.r},${bg.g},${bg.b}`,
      borderAlpha: border.a,
      borderWidth: parseFloat(cs.borderTopWidth || cs.borderRightWidth || cs.borderBottomWidth || '0') || 0
    };
  }, { sel: selector, fbSel: bgFallbackSelector });

  const assertCoreTheme = async (expectedTheme) => {
    await expect(htmlEl).toHaveAttribute('data-theme', expectedTheme);
    const body = await inspectElementContrast('body');
    const hero = await inspectElementContrast('#heroBannerSection');
    const cache = await inspectElementContrast('#episodeCacheSection');
    const player = await inspectElementContrast('#playerModal');

    expect(body.contrast).toBeGreaterThanOrEqual(10);
    expect(player.bgRgb).toBe('0,0,0');

    if (expectedTheme === 'light') {
      expect(body.bgLum).toBeGreaterThan(0.75);
      expect(body.fgLum).toBeLessThan(0.08);
      expect(hero.bgLum).toBeGreaterThan(0.85);
      expect(hero.borderAlpha).toBeGreaterThan(0.05);
      expect(cache.bgLum).toBeGreaterThan(0.85);
      expect(cache.borderAlpha).toBeGreaterThan(0.05);
    } else {
      expect(body.bgLum).toBeLessThan(0.05);
      expect(body.fgLum).toBeGreaterThan(0.75);
      expect(hero.bgLum).toBeLessThan(0.08);
      expect(cache.bgLum).toBeLessThan(0.08);
    }
  };

  // 1. Alternância de Tema Global (Escuro <-> Claro) com validação real de cores, contraste e bordas
  const initialTheme = (await htmlEl.getAttribute('data-theme')) || 'dark';
  const toggledTheme = initialTheme === 'light' ? 'dark' : 'light';

  await assertCoreTheme(initialTheme);

  await themeBtn.click();
  await page.waitForTimeout(220);
  await assertCoreTheme(toggledTheme);

  // 1b. Validar contraste real em <select>, padding respirável (>= 16px) e botões arredondados no painel de Definições
  await page.locator('#openSettingsModalBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
  const settingsLayout = await page.evaluate(() => {
    const panel = document.querySelector('#settingsModal .ms-settings-modal-panel');
    const title = document.querySelector('#settingsModal .ms-modal-title');
    const closeBtn = document.querySelector('#closeSettingsModalBtn');
    if (!panel || !title || !closeBtn) return null;
    const pr = panel.getBoundingClientRect();
    const tr = title.getBoundingClientRect();
    const cr = closeBtn.getBoundingClientRect();
    return {
      leftInset: tr.left - pr.left,
      rightInset: pr.right - cr.right,
      closeRadius: parseFloat(getComputedStyle(closeBtn).borderRadius) || 0
    };
  });
  expect(settingsLayout).not.toBeNull();
  expect(settingsLayout.leftInset).toBeGreaterThanOrEqual(16);
  expect(settingsLayout.rightInset).toBeGreaterThanOrEqual(16);
  expect(settingsLayout.closeRadius).toBeGreaterThanOrEqual(6);
  await page.locator('#settingsTabsBar button[data-settings-tab="system"]').click();
  const selMetrics = await inspectElementContrast('#settingsCacheExitPolicySelect');
  expect(selMetrics.contrast).toBeGreaterThanOrEqual(4.5);
  expect(selMetrics.borderAlpha).toBeGreaterThan(0.05);
  await page.locator('#closeSettingsModalBtn').click();
  await expect(page.locator('#settingsModal')).toBeHidden();

  // 1c. Validar contraste e bordas em Catálogo (Filmes) + Gaveta de Detalhes no tema alternado
  await page.locator('button[data-cine-pill="movies"]').click();
  await expect(htmlEl).toHaveAttribute('data-theme', toggledTheme);
  const firstCatalogCard = page.locator('#catalogGrid .ms-catalog-card').first();
  await expect(firstCatalogCard).toBeVisible();
  const cardMetrics = await inspectElementContrast('#catalogGrid .ms-catalog-card');
  expect(cardMetrics.contrast).toBeGreaterThanOrEqual(7);
  expect(cardMetrics.borderAlpha).toBeGreaterThan(0.05);
  if (toggledTheme === 'light') {
    expect(cardMetrics.bgLum).toBeGreaterThan(0.85);
  }

  await firstCatalogCard.click();
  await expect(page.locator('#detailModal')).toBeVisible();
  const detailPane = await inspectElementContrast('#detailModal .ms-detail-main-pane');
  const detailStreams = await inspectElementContrast('#detailModal .ms-detail-streams-pane');
  const detailTitle = await inspectElementContrast('#detailTitle', '#detailModal .ms-detail-main-pane');
  expect(detailTitle.contrast).toBeGreaterThanOrEqual(7);
  if (toggledTheme === 'light') {
    expect(detailPane.bgLum).toBeGreaterThan(0.85);
    expect(detailStreams.bgLum).toBeGreaterThan(0.75);
  }
  await page.locator('#closeDetailModalBtn').click();
  await expect(page.locator('#detailModal')).toBeHidden();

  // 1d. Validar contraste e superfície na vista TV Direto / IPTV no tema alternado
  await page.locator('#switchModeIptvBtn').click();
  await expect(page.locator('#iptvWorkspaceView')).toBeVisible();
  await expect(htmlEl).toHaveAttribute('data-theme', toggledTheme);
  const iptvSidebar = await inspectElementContrast('#iptvCenterExplorerPane');
  expect(iptvSidebar.contrast).toBeGreaterThanOrEqual(7);
  if (toggledTheme === 'light') {
    expect(iptvSidebar.bgLum).toBeGreaterThan(0.85);
  }

  // Voltar para Modo Cine -> Descobrir e restaurar tema inicial
  await page.locator('#switchModeCineBtn').click();
  await page.locator('button[data-cine-pill="discover"]').click();
  await expect(htmlEl).toHaveAttribute('data-theme', toggledTheme);

  await themeBtn.click();
  await page.waitForTimeout(220);
  await assertCoreTheme(initialTheme);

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

  // 3b. Auditoria de Ergonomia Desktop & Zero Overflow Horizontal no #settingsModal (Escuro + Claro)
  await addonsTabBtn.click();
  const auditSettingsLayout = async (themeLabel) => {
    const metrics = await page.evaluate(() => {
      const checkOverflow = (sel) => {
        const el = document.querySelector(sel);
        return el ? { sel, sw: el.scrollWidth, cw: el.clientWidth, overflow: el.scrollWidth > el.clientWidth + 1 } : null;
      };
      const bar = document.querySelector('#settingsTabsBar');
      const barRect = bar ? bar.getBoundingClientRect() : null;
      const tabs = bar ? Array.from(bar.querySelectorAll('[data-settings-tab]')).map((btn) => {
        const r = btn.getBoundingClientRect();
        return {
          key: btn.getAttribute('data-settings-tab'),
          clipped: Boolean(barRect && (r.right > barRect.right + 1 || r.left < barRect.left - 1 || btn.scrollWidth > btn.clientWidth + 1))
        };
      }) : [];
      const sel = document.getElementById('debridProviderSelect');
      const inp = document.getElementById('debridApiKeyInput');
      const btn = document.getElementById('applyTorrentioConfigBtn');
      const panel = document.querySelector('#settingsModal .ms-modal-panel');
      return {
        panelWidth: panel ? panel.getBoundingClientRect().width : 0,
        overflows: [
          checkOverflow('#settingsModal .ms-modal-panel'),
          checkOverflow('#settingsTabsBar'),
          checkOverflow('#settingsModal .ms-settings-body')
        ].filter(Boolean),
        tabs,
        debrid: sel && inp && btn ? {
          selW: sel.getBoundingClientRect().width,
          inpW: inp.getBoundingClientRect().width,
          btnOverflow: btn.scrollWidth > btn.clientWidth + 1
        } : null
      };
    });
    expect(metrics.panelWidth, `settings panel width (${themeLabel})`).toBeGreaterThanOrEqual(760);
    for (const o of metrics.overflows) {
      expect(o.overflow, `${o.sel} horizontal overflow in ${themeLabel} (${o.sw} > ${o.cw})`).toBe(false);
    }
    expect(metrics.tabs, `4 settings tabs (${themeLabel})`).toHaveLength(4);
    for (const t of metrics.tabs) {
      expect(t.clipped, `settings tab ${t.key} clipped in ${themeLabel}`).toBe(false);
    }
    expect(metrics.debrid, `debrid controls (${themeLabel})`).toBeTruthy();
    expect(metrics.debrid.selW, `debrid select width (${themeLabel})`).toBeGreaterThanOrEqual(200);
    expect(metrics.debrid.inpW, `debrid input width (${themeLabel})`).toBeGreaterThanOrEqual(190);
    expect(metrics.debrid.btnOverflow, `debrid button overflow (${themeLabel})`).toBe(false);
  };
  await auditSettingsLayout('dark');
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  await auditSettingsLayout('light');
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));

  await page.locator('#closeSettingsModalBtn').click();
  await expect(settingsModal).toBeHidden();

  // 4. Modal Magnet Link: abrir, preencher exemplo, validar largura/zero overflow e fechar com Escape
  const magnetModal = page.locator('#magnetModal');
  await page.locator('#headerMoreActionsBtn').click();
  await expect(page.locator('#openMagnetModalBtn')).toBeVisible();
  await page.locator('#openMagnetModalBtn').click();
  await expect(magnetModal).toBeVisible();

  await page.locator('#fillSampleMagnetBtn').click();
  await expect(page.locator('#directMagnetTextarea')).toHaveValue(/^magnet:\?/);
  const magMetrics = await page.evaluate(() => {
    const p = document.querySelector('#magnetModal .ms-modal-panel');
    const ta = document.getElementById('directMagnetTextarea');
    return {
      overflow: p ? p.scrollWidth > p.clientWidth + 1 : true,
      taWidth: ta ? ta.getBoundingClientRect().width : 0
    };
  });
  expect(magMetrics.overflow, 'magnetModal horizontal overflow').toBe(false);
  expect(magMetrics.taWidth, 'directMagnetTextarea desktop width').toBeGreaterThanOrEqual(500);

  await page.keyboard.press('Escape');
  await expect(magnetModal).toBeHidden();

  // 5. Overlay de Atalhos: abrir pelo botão ?, fechar com Escape, abrir com Ctrl+/ e fechar pelo botão X
  const shortcutsModal = page.locator('#shortcutsModal');
  await page.locator('#headerMoreActionsBtn').click();
  await expect(page.locator('#openShortcutsModalBtn')).toBeVisible();
  await page.locator('#openShortcutsModalBtn').click();
  await expect(shortcutsModal).toBeVisible();
  const scOverflow = await page.evaluate(() => {
    const p = document.querySelector('#shortcutsModal .ms-modal-panel');
    return p ? p.scrollWidth > p.clientWidth + 1 : true;
  });
  expect(scOverflow, 'shortcutsModal horizontal overflow').toBe(false);

  await page.keyboard.press('Escape');
  await expect(shortcutsModal).toBeHidden();

  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+/' : 'Control+/');
  await expect(shortcutsModal).toBeVisible();
  await page.locator('#closeShortcutsModalBtn').click();
  await expect(shortcutsModal).toBeHidden();

  assertNoRuntimeErrors('settings-shortcuts');
}

module.exports = { runSettingsShortcutsSuite };
