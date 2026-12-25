'use strict';

const { expect } = require('@playwright/test');

/**
 * Aba 4 — Painel de Cache de Episódios (#episodeCacheSection) & Política de Saída
 * Valida entradas hidratadas da cache em disco (Breaking Bad, The Office x2, Inception 0%,
 * e E2E Real Video Test pré-semeado para a Suíte 8), política de saída (#cacheExitPolicySelect),
 * "Limpar 0%", apagar série ("🧹 Série") e apagar item individual ("✕"), confirmando persistência.
 */
async function runCachePanelSuite({ page, fixture, assertNoRuntimeErrors }) {
  const hasSimVideo = Boolean(fixture && fixture.realVideo && fixture.realVideo.ready);
  const expectedAfterOffice = hasSimVideo ? '2 ep' : '1 ep';
  const expectedAfterBb = hasSimVideo ? '1 ep' : '0 ep';
  const expectedBtnsAfterBb = hasSimVideo ? 1 : 0;

  await page.locator('#switchModeCineBtn').click();
  await page.locator('button[data-cine-pill="discover"]').click();

  const cacheSection = page.locator('#episodeCacheSection');
  const cacheGrid = page.locator('#episodeCacheGrid');
  await expect(cacheSection).toBeVisible();
  await expect(page.locator('#episodeCacheMeterFill')).toBeAttached();
  await expect(page.locator('#episodeCacheSummaryText')).toBeAttached();
  await cacheSection.locator('summary').click();
  await expect(cacheGrid).toBeVisible();

  await expect(cacheGrid).toContainText('Breaking Bad');
  await expect(cacheGrid).toContainText('The Office');
  await expect(cacheGrid).toContainText('Inception');
  if (hasSimVideo) {
    await expect(cacheGrid).toContainText('E2E Real Video Test');
  }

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

  await exitPol.selectOption('continue');
  await expect(exitPol).toHaveValue('continue');

  const pruneBtn = page.locator('#pruneZeroCacheBtn');
  await expect(pruneBtn).toBeVisible();
  await pruneBtn.click();

  await expect(cacheGrid).not.toContainText('Inception');
  await expect(cacheGrid).toContainText('Breaking Bad');
  await expect(cacheGrid).toContainText('The Office');

  const officeEvictSeriesBtn = cacheGrid.locator('> div').filter({ hasText: 'The Office' }).locator('button', { hasText: 'Série' }).first();
  await expect(officeEvictSeriesBtn).toBeVisible();
  await officeEvictSeriesBtn.click();

  await expect(cacheGrid).not.toContainText('2/2 prontos em disco');
  await expect(page.locator('#sidebarCacheCountBadge')).toHaveText(expectedAfterOffice);
  await expect(cacheGrid).toContainText('Breaking Bad');

  await page.locator('button[data-cine-pill="library"]').click();
  await page.locator('button[data-cine-pill="discover"]').click();
  await expect(cacheGrid).not.toContainText('Inception');
  await expect(cacheGrid).not.toContainText('2/2 prontos em disco');
  await expect(page.locator('#sidebarCacheCountBadge')).toHaveText(expectedAfterOffice);
  await expect(cacheGrid).toContainText('Breaking Bad');

  const bbEvictBtn = cacheGrid.locator('> div').filter({ hasText: 'Breaking Bad' }).locator('.cache-evict-btn').first();
  await expect(bbEvictBtn).toBeVisible();
  await bbEvictBtn.click();

  await expect(cacheGrid).not.toContainText('Breaking Bad • S01E01');
  await expect(cacheGrid.locator('.cache-evict-btn')).toHaveCount(expectedBtnsAfterBb);
  await expect(page.locator('#sidebarCacheCountBadge')).toHaveText(expectedAfterBb);
  await page.locator('#toggleCineSidebarQuickBtn').click();
  await expect(page.locator('#cineSidebar')).toBeHidden();

  assertNoRuntimeErrors('cache-panel');
}

module.exports = { runCachePanelSuite };
