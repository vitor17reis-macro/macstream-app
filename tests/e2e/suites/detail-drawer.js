'use strict';

const { expect } = require('@playwright/test');

/**
 * Aba 3 — Gaveta de Detalhes (#detailModal) & Trailer (#trailerModal)
 * Testa abertura de série/filme, CRUD na Biblioteca com persistência entre abas,
 * troca de temporadas, marcar/desmarcar episódio como visto (botão + persistência),
 * abertura/fecho do modal de trailer com Escape e fecho da gaveta com Escape.
 */
async function runDetailDrawerSuite({ page, assertNoRuntimeErrors }) {
  // 1. Abrir série "Breaking Bad" a partir da aba Séries
  await page.locator('button[data-cine-pill="series"]').click();
  const bbCard = page.locator('#catalogGrid .poster-card, #catalogGrid .ms-poster-card').filter({ hasText: 'Breaking Bad' }).first();
  await expect(bbCard).toBeVisible();
  await bbCard.click();

  const detailModal = page.locator('#detailModal');
  await expect(detailModal).toBeVisible();
  await expect(page.locator('#detailTitle')).toHaveText('Breaking Bad');

  // 2. CRUD Biblioteca na gaveta: adicionar Breaking Bad -> validar na aba Biblioteca -> remover -> validar
  const libBtn = page.locator('#detailToggleLibraryBtn');
  await expect(libBtn).toBeVisible();
  await expect(libBtn).toContainText(/Guardar|Biblioteca/i);
  await libBtn.click();
  await expect(libBtn).toContainText(/Na Minha Biblioteca/i);

  // Fechar gaveta com Escape, mudar para aba Biblioteca e confirmar persistência
  await page.keyboard.press('Escape');
  await expect(detailModal).toBeHidden();

  await page.locator('button[data-cine-pill="library"]').click();
  await expect(page.locator('#catalogGrid')).toContainText('Breaking Bad');

  // Reabrir Breaking Bad diretamente a partir da Biblioteca e remover da Biblioteca
  const bbInLib = page.locator('#catalogGrid .poster-card, #catalogGrid .ms-poster-card').filter({ hasText: 'Breaking Bad' }).first();
  await bbInLib.click();
  await expect(detailModal).toBeVisible();
  await libBtn.click();
  await expect(libBtn).not.toContainText(/Na Minha Biblioteca/i);

  // 3. Temporadas e Episódios (carregados via Cinemeta mock)
  const seasonTabs = page.locator('#seasonTabsList button');
  await expect(seasonTabs.first()).toBeVisible();
  await expect(page.locator('#episodesListContainer > div').first()).toBeVisible();

  // Selecionar Temporada 2 e confirmar atualização do rótulo S02E01
  const season2Btn = seasonTabs.filter({ hasText: 'Temporada 2' });
  await expect(season2Btn).toBeVisible();
  await season2Btn.click();
  await expect(page.locator('#seriesActiveEpisodeLabel')).toHaveText('S02E01');

  // Voltar à Temporada 1 e selecionar Episódio 2
  const season1Btn = seasonTabs.filter({ hasText: 'Temporada 1' });
  await season1Btn.click();
  await expect(page.locator('#seriesActiveEpisodeLabel')).toHaveText('S01E01');

  const ep2Row = page.locator('#episodesListContainer > div').nth(1);
  await expect(ep2Row).toBeVisible();
  await ep2Row.click();
  await expect(page.locator('#seriesActiveEpisodeLabel')).toHaveText('S01E02');

  // 4. CRUD Marcar episódio S01E02 como visto e validar persistência após fechar, mudar de aba e reabrir
  const markWatchedBtn = page.locator('#detailMarkWatchedBtn');
  await expect(markWatchedBtn).toBeVisible();
  await markWatchedBtn.click();
  await expect(ep2Row).toContainText('Visto');

  // Fechar gaveta, navegar para Descobrir, voltar a Séries e reabrir Breaking Bad
  await page.locator('#closeDetailModalBtn').click();
  await expect(detailModal).toBeHidden();

  await page.locator('button[data-cine-pill="discover"]').click();
  await expect(page.locator('#homeTopDashboard')).toBeVisible();
  await page.locator('button[data-cine-pill="series"]').click();
  await page.locator('#catalogGrid .poster-card, #catalogGrid .ms-poster-card').filter({ hasText: 'Breaking Bad' }).first().click();
  await expect(detailModal).toBeVisible();

  // Selecionar Temporada 1 (pois continuePoint pode avançar para S02) e confirmar que S01E02 manteve o selo "✓ Visto"
  await page.locator('#seasonTabsList button').filter({ hasText: 'Temporada 1' }).click();
  const ep2RowReopened = page.locator('#episodesListContainer > div').nth(1);
  await expect(ep2RowReopened).toContainText('Visto');

  // Desmarcar S01E02 via clique direito (contextmenu) e confirmar que deixa de estar visto
  await ep2RowReopened.click({ button: 'right' });
  await expect(ep2RowReopened).not.toContainText('Visto');

  // 5. Modal de Trailer: abrir pelo botão Trailer e fechar com Escape sem fechar a gaveta subjacente
  const trailerBtn = page.locator('#detailTrailerBtn');
  await expect(trailerBtn).toBeVisible();
  await trailerBtn.click();
  const trailerModal = page.locator('#trailerModal');
  await expect(trailerModal).toBeVisible();
  await expect(page.locator('#trailerModalFrameWrap iframe')).toHaveCount(1);

  await page.keyboard.press('Escape');
  await expect(trailerModal).toBeHidden();
  await expect(page.locator('#trailerModalFrameWrap iframe')).toHaveCount(0);
  await expect(detailModal).toBeVisible();

  // 6. Validar ergonomia desktop da gaveta de detalhes (sem sobreposição do botão Fechar nem overflow horizontal)
  const detailMetrics = await page.evaluate(() => {
    const closeBtn = document.getElementById('closeDetailModalBtn');
    const badge = document.getElementById('streamsTotalBadge');
    const pane = document.querySelector('#detailModal .ms-detail-streams-pane');
    const cr = closeBtn ? closeBtn.getBoundingClientRect() : null;
    const br = badge ? badge.getBoundingClientRect() : null;
    const overlaps = Boolean(cr && br && !(cr.right <= br.left || cr.left >= br.right || cr.bottom <= br.top || cr.top >= br.bottom));
    return {
      overlaps,
      paneOverflow: pane ? pane.scrollWidth > pane.clientWidth + 1 : true
    };
  });
  expect(detailMetrics.overlaps, 'closeDetailModalBtn must not overlap streamsTotalBadge').toBe(false);
  expect(detailMetrics.paneOverflow, 'detail streams pane horizontal overflow').toBe(false);

  // Fechar a gaveta de detalhes com Escape
  await page.keyboard.press('Escape');
  await expect(detailModal).toBeHidden();

  // Regressar à Home
  await page.locator('button[data-cine-pill="discover"]').click();
  await expect(page.locator('#homeTopDashboard')).toBeVisible();

  assertNoRuntimeErrors('detail-drawer');
}

module.exports = { runDetailDrawerSuite };
