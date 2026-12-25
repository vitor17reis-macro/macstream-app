'use strict';

const { expect } = require('@playwright/test');

/**
 * Aba 4 — Painel de Cache de Episódios (#episodeCacheSection) & Política de Saída
 * Valida entradas hidratadas da cache em disco (Breaking Bad, The Office x2, Inception 0%),
 * política de saída (#cacheExitPolicySelect), "Limpar 0%", apagar série ("🧹 Série")
 * e apagar item individual ("✕"), confirmando persistência ao mudar de aba e voltar.
 */
async function runCachePanelSuite({ page, assertNoRuntimeErrors }) {
  await page.locator('#switchModeCineBtn').click();
  await page.locator('button[data-cine-pill="discover"]').click();

  const cacheSection = page.locator('#episodeCacheSection');
  const cacheGrid = page.locator('#episodeCacheGrid');
  await expect(cacheSection).toBeVisible();
  await expect(page.locator('#episodeCacheMeterFill')).toBeAttached();
  await expect(page.locator('#episodeCacheSummaryText')).toBeAttached();
  await cacheSection.locator('summary').click();
  await expect(cacheGrid).toBeVisible();

  // 1. Confirmar que todas as entradas semeadas da fixture estão presentes
  await expect(cacheGrid).toContainText('Breaking Bad');
  await expect(cacheGrid).toContainText('The Office');
  await expect(cacheGrid).toContainText('Inception');

  // 2. Abrir barra lateral ☰ Sistema -> Alterar política de saída da cache e validar persistência
  await page.locator('#toggleCineSidebarQuickBtn').click();
  await expect(page.locator('#cineSidebar')).toBeVisible();
  await page.locator('#cineSidebar details summary').click();
  const exitPol = page.locator('#cacheExitPolicySelect');
  await expect(exitPol).toBeVisible();
  await exitPol.selectOption('pause');
  await expect(exitPol).toHaveValue('pause');

  await page.locator('button[data-cine-pill="movies"]').click();
  await page.locator('button[data-cine-pill="discover"]').click();
  await expect(exitPol).toHaveValue('pause');

  // Repor valor padrão 'continue'
  await exitPol.selectOption('continue');
  await expect(exitPol).toHaveValue('continue');

  // 3. Ação real "Limpar 0%" (#pruneZeroCacheBtn): deve remover apenas Inception (0%)
  const pruneBtn = page.locator('#pruneZeroCacheBtn');
  await expect(pruneBtn).toBeVisible();
  await pruneBtn.click();

  await expect(cacheGrid).not.toContainText('Inception');
  await expect(cacheGrid).toContainText('Breaking Bad');
  await expect(cacheGrid).toContainText('The Office');

  // 4. Apagar série agrupada ("The Office" tem 2 episódios -> botão 🧹 Série)
  const officeEvictSeriesBtn = cacheGrid.locator('> div').filter({ hasText: 'The Office' }).locator('button', { hasText: 'Série' }).first();
  await expect(officeEvictSeriesBtn).toBeVisible();
  await officeEvictSeriesBtn.click();

  await expect(cacheGrid).not.toContainText('2/2 prontos em disco');
  await expect(page.locator('#sidebarCacheCountBadge')).toHaveText('1 ep');
  await expect(cacheGrid).toContainText('Breaking Bad');

  // 5. Mudar de aba e voltar para confirmar que as remoções persistiram no motor em disco
  await page.locator('button[data-cine-pill="library"]').click();
  await page.locator('button[data-cine-pill="discover"]').click();
  await expect(cacheGrid).not.toContainText('Inception');
  await expect(cacheGrid).not.toContainText('2/2 prontos em disco');
  await expect(page.locator('#sidebarCacheCountBadge')).toHaveText('1 ep');
  await expect(cacheGrid).toContainText('Breaking Bad');

  // 6. Apagar entrada individual restante (Breaking Bad) pelo botão ✕
  const bbEvictBtn = cacheGrid.locator('.cache-evict-btn').first();
  await expect(bbEvictBtn).toBeVisible();
  await bbEvictBtn.click();

  await expect(cacheGrid).not.toContainText('100% em Disco');
  await expect(cacheGrid.locator('.cache-evict-btn')).toHaveCount(0);
  await expect(page.locator('#sidebarCacheCountBadge')).toHaveText('0 ep');
  await page.locator('#toggleCineSidebarQuickBtn').click();
  await expect(page.locator('#cineSidebar')).toBeHidden();

  assertNoRuntimeErrors('cache-panel');
}

module.exports = { runCachePanelSuite };
