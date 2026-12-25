'use strict';

const { expect } = require('@playwright/test');

/**
 * Aba 5 — TV Direto / IPTV (#iptvWorkspaceView — Estúdio Minimalista 2 Colunas estilo UHF / Apple TV+)
 * Valida a eliminação da antiga barra com ~20 botões, o layout limpo de 2 colunas
 * (pesquisa rápida + Todos/Favoritos/Categorias + lista de canais à esquerda; player limpo +
 * controlos essenciais + menu discreto ⋯ + EPG compacto à direita), favoritos persistentes,
 * popover de Motor & Auto-Cura, Multi-View e importação M3U via "Configurar Lista".
 */
async function runIptvSuite({ page, assertNoRuntimeErrors }) {
  // 1. Entrar no Modo TV Direto (IPTV)
  await page.locator('#switchModeIptvBtn').click();
  await expect(page.locator('#iptvWorkspaceView')).toBeVisible();
  await expect(page.locator('#cineWorkspaceView')).toBeHidden();

  const chList = page.locator('#iptvChannelListContainer');
  await expect(chList).toBeVisible();

  // Confirmar reconstrução minimalista: antiga barra de topo com ~20 botões totalmente oculta
  await expect(page.locator('#iptvTopNavHeader')).toBeHidden();
  await expect(page.locator('#iptvRichExplorerCountBadge')).toBeHidden();
  await expect(page.locator('#iptvPortalPillsBar')).toBeHidden();
  await expect(page.locator('#iptvExpandTheaterBtn')).toBeHidden();
  await expect(page.locator('#copyStreamUrlBtn')).toBeHidden();

  // Confirmar apenas os 3 filtros limpos + pesquisa visíveis na coluna esquerda
  await expect(page.locator('#iptvLocalFilterInput')).toBeVisible();
  await expect(page.locator('#iptvTabPortugalBtn')).toBeVisible();
  await expect(page.locator('#iptvTabFavsBtn')).toBeVisible();
  await expect(page.locator('#iptvTabGroupsBtn')).toBeVisible();

  // 2. Filtros Todos / Favoritos / Categorias
  await page.locator('#iptvTabPortugalBtn').click();
  await expect(chList).toContainText('RTP 1');
  await expect(chList).toContainText('SIC');

  await page.locator('#iptvTabFavsBtn').click();
  await expect(chList).toContainText('RTP 1');

  await page.locator('#iptvTabGroupsBtn').click();
  await expect(chList).toContainText('PORTUGAL');

  // 3. Pesquisa rápida IPTV + estado vazio
  await page.locator('#iptvTabPortugalBtn').click();
  const localFilter = page.locator('#iptvLocalFilterInput');
  await localFilter.fill('SIC');
  await expect(chList).toContainText('SIC');
  await expect(chList).not.toContainText('Sport TV 1');

  await localFilter.fill('zzzz_canal_inexistente_e2e_9999');
  await expect(chList).toContainText('Nenhum canal encontrado');

  await localFilter.fill('');
  await expect(chList).toContainText('RTP 1');

  // 4. Selecionar canal SIC e alternar Favorito na barra minimalista com persistência Cine <-> IPTV
  const sicRow = chList.locator('> div, > button').filter({ hasText: 'SIC' }).first();
  await expect(sicRow).toBeVisible();
  await sicRow.click();
  await expect(page.locator('#iptvInfoChannelTitle')).toContainText('SIC');

  const favCurrentBtn = page.locator('#iptvFavCurrentBtn');
  await expect(favCurrentBtn).toBeVisible();
  await expect(page.locator('#iptvFavCurrentStar')).toHaveText('☆');
  await favCurrentBtn.click();
  await expect(page.locator('#iptvFavCurrentStar')).toHaveText('★');

  await page.locator('#iptvTabFavsBtn').click();
  await expect(chList).toContainText('SIC');
  await expect(chList).toContainText('RTP 1');

  // Mudar para Cine e voltar a IPTV -> SIC continua nos Favoritos
  await page.locator('#switchModeCineBtn').click();
  await expect(page.locator('#cineWorkspaceView')).toBeVisible();
  await page.locator('#switchModeIptvBtn').click();
  await expect(page.locator('#iptvWorkspaceView')).toBeVisible();
  await page.locator('#iptvTabFavsBtn').click();
  await expect(chList).toContainText('SIC');

  // Remover SIC dos favoritos
  await favCurrentBtn.click();
  await expect(page.locator('#iptvFavCurrentStar')).toHaveText('☆');

  // 5. Menu discreto ⋯ -> Motor & Auto-Cura: abrir, alterar toggle e fechar
  const moreMenu = page.locator('.ms-iptv-more-menu');
  const moreSummary = moreMenu.locator('summary');
  await expect(moreSummary).toBeVisible();
  await moreSummary.click();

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

  // 6. Multi-View IPTV: ativar e desativar segundo ecrã via menu ••• do cabeçalho
  await page.locator('#headerMoreActionsBtn').click();
  const mvBtn = page.locator('#headerMultiViewBtn');
  await expect(mvBtn).toBeVisible();
  await mvBtn.click();
  await expect(page.locator('#iptvSecondaryPlayerCard')).toBeVisible();
  await page.locator('#headerMoreActionsBtn').click();
  await expect(mvBtn).toBeVisible();
  await mvBtn.click();
  await expect(page.locator('#iptvSecondaryPlayerCard')).toBeHidden();

  // 7. Configurar Lista (Xtream / M3U) via botão discreto no menu ⋯ + importação M3U + Escape
  const isOpen = await moreMenu.evaluate((el) => el.hasAttribute('open'));
  if (!isOpen) await moreSummary.click();
  const configBtn = page.locator('#iptvOpenConfigBtn');
  await expect(configBtn).toBeVisible();
  await configBtn.click();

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

  // Voltar ao modo Cine
  await page.locator('#switchModeCineBtn').click();
  await expect(page.locator('#cineWorkspaceView')).toBeVisible();

  assertNoRuntimeErrors('iptv');
}

module.exports = { runIptvSuite };
