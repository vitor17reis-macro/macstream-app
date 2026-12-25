'use strict';

const { expect } = require('@playwright/test');

/**
 * Aba 4 — Painel de Cache de Episódios (#episodeCacheSection), Layout Sem Cortes, Barra 60% & Política de Saída
 * Valida que todos os episódios em cache (incluindo grupos multi-episódio como The Office) são visíveis sem cortes,
 * barra de progresso exata a 60% (Print 1), remoção da barra lateral/botão Sistema (Prints 2 e 3),
 * política de saída em Definições -> Sistema, "Limpar 0%", apagar série ("🧹 Série") e apagar item individual ("✕").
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

  // 1. Confirmar que todas as entradas semeadas da fixture estão presentes e sem cortes verticais
  await expect(cacheGrid).toContainText('Breaking Bad');
  await expect(cacheGrid).toContainText('The Office');
  await expect(cacheGrid).toContainText('Inception');
  if (hasSimVideo) {
    await expect(cacheGrid).toContainText('E2E Real Video Test');
  }

  // Verificar layout espaçoso sem corte (max-height: none, overflow: visible e cartões multi-episódio visíveis)
  const layoutCheck = await page.evaluate(() => {
    const grid = document.getElementById('episodeCacheGrid');
    const cs = grid ? getComputedStyle(grid) : null;
    const playBtns = Array.from(document.querySelectorAll('#episodeCacheGrid .cache-play-btn'));
    const rects = playBtns.map((b) => {
      const r = b.getBoundingClientRect();
      return { w: r.width, h: r.height };
    });
    return {
      maxHeight: cs ? cs.maxHeight : '',
      overflowY: cs ? cs.overflowY : '',
      visiblePlayCount: rects.filter((r) => r.w > 20 && r.h >= 18).length,
      totalPlayCount: rects.length
    };
  });
  expect(layoutCheck.maxHeight).toBe('none');
  expect(layoutCheck.overflowY).toBe('visible');
  expect(layoutCheck.totalPlayCount).toBeGreaterThanOrEqual(4);
  expect(layoutCheck.visiblePlayCount).toBe(layoutCheck.totalPlayCount);

  // 1b. Print 1 (Regressão 60% -> 100%): validar que um download a 60% com 64 buckets
  // preenche ~19/32 segmentos (nunca 32/32 = 100%!)
  const filledAt60 = await page.evaluate(() => {
    const orig = (state.episodeCacheItems || []).slice();
    const pm64 = Array.from({ length: 64 }, (_, i) => (i < 38 ? 1 : 0)); // 38/64 = 59.4%
    state.episodeCacheItems = [
      ...orig,
      {
        cacheKey: 'ffff999999999999999999999999999999999999:0',
        infoHash: 'ffff999999999999999999999999999999999999',
        fileIdx: 0,
        imdbId: 'tt9999960',
        title: 'Progress60Check',
        name: 'Progress60Check.S01E01.mkv',
        season: 1,
        episode: 1,
        progress: 0.6,
        completed: false,
        remuxReady: false,
        downloadSpeed: 1024 * 1024,
        pieceMap: pm64
      }
    ];
    if (typeof renderEpisodeCacheSection === 'function') renderEpisodeCacheSection();
    const card = Array.from(document.querySelectorAll('#episodeCacheGrid > div')).find(d => d.textContent.includes('Progress60Check'));
    const total = card ? card.querySelectorAll('.piece-map-mini .piece-seg').length : 0;
    const filled = card ? card.querySelectorAll('.piece-map-mini .piece-seg[data-filled="1"]').length : 0;
    state.episodeCacheItems = orig;
    if (typeof renderEpisodeCacheSection === 'function') renderEpisodeCacheSection();
    return { total, filled };
  });
  expect(filledAt60.total).toBe(32);
  expect(filledAt60.filled).toBeGreaterThanOrEqual(18);
  expect(filledAt60.filled).toBeLessThanOrEqual(20);

  // 2. Confirmar remoção definitiva da barra lateral e do botão ☰ Sistema + alterar política em Definições -> Sistema
  await expect(page.locator('#cineSidebar')).toBeHidden();
  await expect(page.locator('#toggleCineSidebarQuickBtn')).toBeHidden();
  await page.locator('#openSettingsModalBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
  await page.locator('#settingsTabsBar button[data-settings-tab="system"]').click();

  const exitPol = page.locator('#settingsCacheExitPolicySelect');
  await expect(exitPol).toBeVisible();
  await exitPol.selectOption('pause');
  await expect(exitPol).toHaveValue('pause');
  await page.locator('#closeSettingsModalBtn').click();
  await expect(page.locator('#settingsModal')).toBeHidden();

  await page.locator('button[data-cine-pill="movies"]').click();
  await page.locator('button[data-cine-pill="discover"]').click();

  await page.locator('#openSettingsModalBtn').click();
  await page.locator('#settingsTabsBar button[data-settings-tab="system"]').click();
  await expect(exitPol).toHaveValue('pause');
  await exitPol.selectOption('continue');
  await expect(exitPol).toHaveValue('continue');
  await page.locator('#closeSettingsModalBtn').click();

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
  await expect(page.locator('#sidebarCacheCountBadge')).toHaveText(expectedAfterOffice);
  await expect(cacheGrid).toContainText('Breaking Bad');

  // 5. Mudar de aba e voltar para confirmar que as remoções persistiram no motor em disco
  await page.locator('button[data-cine-pill="library"]').click();
  await page.locator('button[data-cine-pill="discover"]').click();
  await expect(cacheGrid).not.toContainText('Inception');
  await expect(cacheGrid).not.toContainText('2/2 prontos em disco');
  await expect(page.locator('#sidebarCacheCountBadge')).toHaveText(expectedAfterOffice);
  await expect(cacheGrid).toContainText('Breaking Bad');

  // 6. Apagar entrada individual de Breaking Bad pelo botão ✕ (preservando E2E Real Video Test para a Suíte 8)
  const bbEvictBtn = cacheGrid.locator('> div').filter({ hasText: 'Breaking Bad' }).locator('.cache-evict-btn').first();
  await expect(bbEvictBtn).toBeVisible();
  await bbEvictBtn.click();

  await expect(cacheGrid).not.toContainText('Breaking Bad • S01E01');
  await expect(cacheGrid.locator('.cache-evict-btn')).toHaveCount(expectedBtnsAfterBb);
  await expect(page.locator('#sidebarCacheCountBadge')).toHaveText(expectedAfterBb);

  assertNoRuntimeErrors('cache-panel');
}

module.exports = { runCachePanelSuite };
