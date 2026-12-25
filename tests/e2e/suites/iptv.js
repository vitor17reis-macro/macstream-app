'use strict';

const { expect } = require('@playwright/test');

/**
 * Aba 5 — TV Direto / IPTV (#iptvWorkspaceView)
 * Testa alternância Cine <-> IPTV, separadores (Portugal, Desporto, Favoritos, Grupos),
 * pesquisa local com estado vazio, vista Cartões vs Workspace, CRUD de favoritos com
 * persistência ao mudar de aba e voltar, agrupamento de variantes, popover de sinal,
 * Multi-View e modal Xtream/M3U com importação sintética e Escape.
 */
async function runIptvSuite({ page, assertNoRuntimeErrors }) {
  // 1. Entrar no Modo TV Direto (IPTV)
  await page.locator('#switchModeIptvBtn').click();
  await expect(page.locator('#iptvWorkspaceView')).toBeVisible();
  await expect(page.locator('#cineWorkspaceView')).toBeHidden();

  const chList = page.locator('#iptvChannelListContainer');
  const cardsGrid = page.locator('#iptvCardsGridContainer');
  await expect(chList).toBeVisible();

  // 2. Separadores Portugal / Desporto / Favoritos / Grupos
  await page.locator('#iptvTabPortugalBtn').click();
  await expect(chList).toContainText('RTP 1');
  await expect(chList).toContainText('SIC');

  await page.locator('#iptvTabSportsBtn').click();
  await expect(chList).toContainText('Sport TV 1');

  await page.locator('#iptvTabFavsBtn').click();
  await expect(chList).toContainText('RTP 1');

  await page.locator('#iptvTabGroupsBtn').click();
  await expect(chList).toContainText('PORTUGAL');

  // 3. Pesquisa local IPTV + estado vazio
  await page.locator('#iptvTabPortugalBtn').click();
  const localFilter = page.locator('#iptvLocalFilterInput');
  await expect(localFilter).toBeVisible();

  await localFilter.fill('SIC');
  await expect(chList).toContainText('SIC');
  await expect(chList).not.toContainText('Sport TV 1');

  await localFilter.fill('zzzz_canal_inexistente_e2e_9999');
  await expect(chList).toContainText('Nenhum canal encontrado');

  await localFilter.fill('');
  await expect(chList).toContainText('RTP 1');

  // 4. Alternar para Vista Cartões + CRUD Favoritos IPTV com persistência após mudar para Cine e voltar
  const cardsViewBtn = page.locator('.iptv-view-mode-btn[data-iptv-view="cards"]');
  await expect(cardsViewBtn).toBeVisible();
  await cardsViewBtn.click();
  await expect(cardsGrid).toBeVisible();
  await expect(cardsGrid).toContainText('SIC');

  const sicFavBtn = cardsGrid.locator('button[data-fav-card="test-sic-fhd"]');
  await expect(sicFavBtn).toBeVisible();
  await expect(sicFavBtn).toHaveText('☆');
  await sicFavBtn.click();
  await expect(sicFavBtn).toHaveText('★');

  // Confirmar no separador Favoritos
  await page.locator('#iptvTabFavsBtn').click();
  await expect(cardsGrid).toContainText('SIC');
  await expect(cardsGrid).toContainText('RTP 1');

  // Mudar para Cine e voltar a IPTV -> SIC tem de continuar nos Favoritos
  await page.locator('#switchModeCineBtn').click();
  await expect(page.locator('#cineWorkspaceView')).toBeVisible();
  await page.locator('#switchModeIptvBtn').click();
  await expect(page.locator('#iptvWorkspaceView')).toBeVisible();
  await page.locator('#iptvTabFavsBtn').click();
  await expect(cardsGrid).toContainText('SIC');

  // Remover SIC dos favoritos para manter estado limpo
  const sicFavRemoveBtn = cardsGrid.locator('button[data-fav-card="test-sic-fhd"]');
  await expect(sicFavRemoveBtn).toBeVisible();
  await sicFavRemoveBtn.click();
  await expect(cardsGrid).not.toContainText('SIC');

  // Voltar à vista Workspace
  const workspaceViewBtn = page.locator('.iptv-view-mode-btn[data-iptv-view="workspace"]');
  await expect(workspaceViewBtn).toBeVisible();
  await workspaceViewBtn.click();
  await expect(chList).toBeVisible();

  // 5. Vista Guia EPG e retorno a Estúdio (agrupamento ativo por omissão no tema Editorial)
  await page.locator('#iptvTabPortugalBtn').click();
  await expect(page.locator('#iptvGroupVariantsBtn')).toBeAttached();
  const epgViewBtn = page.locator('.iptv-view-mode-btn[data-iptv-view="epg"]');
  await expect(epgViewBtn).toBeVisible();
  await epgViewBtn.click();
  await expect(page.locator('#iptvEpgTimelineContainer')).toBeVisible();
  await workspaceViewBtn.click();
  await expect(chList).toBeVisible();

  // 6. Popover de Sinal IPTV: abrir, alterar toggle e fechar
  const sigBtn = page.locator('#toggleIptvSignalPopoverBtn');
  const sigPop = page.locator('#iptvSignalPopover');
  await expect(sigBtn).toBeVisible();
  await sigBtn.click();
  await expect(sigPop).toBeVisible();

  const autoPip = page.locator('#iptvAutoPipToggle');
  await expect(autoPip).toBeVisible();
  const prevAutoPip = await autoPip.isChecked();
  await autoPip.click();
  await expect(autoPip).toBeChecked({ checked: !prevAutoPip });
  await autoPip.click();
  await expect(autoPip).toBeChecked({ checked: prevAutoPip });

  await sigBtn.click();
  await expect(sigPop).toBeHidden();

  // 7. Multi-View IPTV: ativar e desativar segundo ecrã via menu •••
  await page.locator('#headerMoreActionsBtn').click();
  const mvBtn = page.locator('#headerMultiViewBtn');
  await expect(mvBtn).toBeVisible();
  await mvBtn.click();
  await expect(page.locator('#iptvSecondaryPlayerCard')).toBeVisible();
  await page.locator('#headerMoreActionsBtn').click();
  await expect(mvBtn).toBeVisible();
  await mvBtn.click();
  await expect(page.locator('#iptvSecondaryPlayerCard')).toBeHidden();

  // 8. Modal Xtream / Importação M3U: abrir, alternar para aba M3U, importar canal sintético e validar Escape
  await page.locator('#openXtreamModalBtn').click();
  const xtreamModal = page.locator('#xtreamModal');
  await expect(xtreamModal).toBeVisible();

  await page.locator('#tabM3uImportBtn').click();
  await expect(page.locator('#m3uImportPanel')).toBeVisible();

  const m3uPayload = [
    '#EXTM3U',
    '#EXTINF:-1 group-title="PORTUGAL",PT | RTP 1 FHD',
    'http://127.0.0.1:19999/mock-live/rtp1-fhd.m3u8',
    '#EXTINF:-1 group-title="PORTUGAL",PT | SIC FHD',
    'http://127.0.0.1:19999/mock-live/sic-fhd.m3u8',
    '#EXTINF:-1 group-title="PORTUGAL",PT | Canal Teste M3U HD',
    'http://127.0.0.1:19999/mock-live/canal-teste-m3u.m3u8'
  ].join('\n');
  await page.locator('#m3uRawTextarea').fill(m3uPayload);
  await page.locator('#parseM3uBtn').click();
  await expect(xtreamModal).toBeHidden();

  await page.locator('#iptvTabPortugalBtn').click();
  await expect(chList).toContainText('Canal Teste M3U');

  // Reabrir modal Xtream e validar fecho com Escape
  await page.locator('#openXtreamModalBtn').click();
  await expect(xtreamModal).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(xtreamModal).toBeHidden();

  // 9. Regressar ao Modo Cine
  await page.locator('#switchModeCineBtn').click();
  await expect(page.locator('#cineWorkspaceView')).toBeVisible();
  await expect(page.locator('#iptvWorkspaceView')).toBeHidden();

  assertNoRuntimeErrors('iptv');
}

module.exports = { runIptvSuite };
