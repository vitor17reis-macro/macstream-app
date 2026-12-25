'use strict';

const { expect } = require('@playwright/test');

/**
 * Aba 5 — TV Direto / IPTV (#iptvWorkspaceView — Estúdio Minimalista 2 Colunas estilo UHF / Apple TV+)
 * Valida eliminação da antiga barra de topo e da barra lateral duplicada (#iptvSidebarPanel / #toggleIptvSidebarBtn),
 * predefinição em Portugal, separador Desporto + Favoritos + Países (sem filtro residual de portal ao escolher categoria),
 * botão Atualizar Lista, HUD personalizado Swiss Cinema sem barra nativa Chromium, favoritos persistentes,
 * menu discreto ⋯ (Motor & Auto-Cura + Configurar Lista), Multi-View e importação M3U.
 */
async function runIptvSuite({ page, assertNoRuntimeErrors }) {
  // 1. Entrar no Modo TV Direto (IPTV)
  await page.locator('#switchModeIptvBtn').click();
  await expect(page.locator('#iptvWorkspaceView')).toBeVisible();
  await expect(page.locator('#cineWorkspaceView')).toBeHidden();

  const chList = page.locator('#iptvChannelListContainer');
  await expect(chList).toBeVisible();

  // Confirmar eliminação total de barras duplicadas e botões redundantes
  await expect(page.locator('#iptvTopNavHeader')).toBeHidden();
  await expect(page.locator('#iptvSidebarPanel')).toBeHidden();
  await expect(page.locator('#toggleIptvSidebarBtn')).toBeHidden();
  await expect(page.locator('#iptvRichExplorerCountBadge')).toBeHidden();
  await expect(page.locator('#iptvPortalPillsBar')).toBeHidden();
  await expect(page.locator('#iptvExpandTheaterBtn')).toBeHidden();
  await expect(page.locator('#copyStreamUrlBtn')).toBeHidden();

  // Confirmar HUD personalizado Swiss Cinema (sem atributo nativo controls no <video>)
  const hasNativeControls = await page.locator('#iptvPrimaryVideo').evaluate((v) => v.hasAttribute('controls'));
  expect(hasNativeControls).toBe(false);
  await expect(page.locator('#iptvCustomHud')).toBeAttached();
  await expect(page.locator('#iptvHudPlayPauseBtn')).toBeAttached();
  await expect(page.locator('#iptvHudVolumeSlider')).toBeAttached();

  // Confirmar pesquisa + botão Atualizar + 4 separadores limpos (Portugal predefinido, Desporto, Favoritos, Países)
  await expect(page.locator('#iptvLocalFilterInput')).toBeVisible();
  await expect(page.locator('#refreshIptvPlaylistBtn')).toBeVisible();
  await expect(page.locator('#iptvTabPortugalBtn')).toBeVisible();
  await expect(page.locator('#iptvTabSportsBtn')).toBeVisible();
  await expect(page.locator('#iptvTabFavsBtn')).toBeVisible();
  await expect(page.locator('#iptvTabGroupsBtn')).toBeVisible();

  // 2. Filtros Portugal (predefinido) / Desporto / Favoritos / Países
  await page.locator('#iptvTabPortugalBtn').click();
  await expect(chList).toContainText('RTP 1');
  await expect(chList).toContainText('SIC');

  await page.locator('#iptvTabSportsBtn').click();
  await expect(page.locator('#iptvSportsCountryBar')).toBeVisible();
  await expect(chList).toContainText('Sport TV 1');

  await page.locator('#iptvTabFavsBtn').click();
  await expect(chList).toContainText('RTP 1');

  await page.locator('#iptvTabGroupsBtn').click();
  await expect(chList).toContainText('PORTUGAL');
  // Clicar numa categoria deve limpar iptvActivePortal para 'ALL' (nunca filtrar canais de outros países por PT)
  const ptCatCard = chList.locator('.tv-category-card').filter({ hasText: 'PORTUGAL' }).first();
  await expect(ptCatCard).toBeVisible();
  await ptCatCard.click();
  const activePortalAfterCat = await page.evaluate(() => (typeof state !== 'undefined' ? state.iptvActivePortal : ''));
  expect(activePortalAfterCat).toBe('ALL');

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

  await page.locator('#switchModeCineBtn').click();
  await expect(page.locator('#cineWorkspaceView')).toBeVisible();
  await page.locator('#switchModeIptvBtn').click();
  await expect(page.locator('#iptvWorkspaceView')).toBeVisible();
  await page.locator('#iptvTabFavsBtn').click();
  await expect(chList).toContainText('SIC');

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

  // 7. Configurar Lista (Xtream / M3U) via menu ⋯ + importação M3U + Escape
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

  await page.locator('#openXtreamModalBtn').click();
  await expect(xtreamModal).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(xtreamModal).toBeHidden();

  // 8. Zapping por teclado (ArrowDown / PageUp), memória do último canal e overlay de erro/recuperação
  await page.locator('#iptvTabPortugalBtn').click();
  await page.locator('#iptvPrimaryStageBox').click();
  const titleBeforeZap = (await page.locator('#iptvInfoChannelTitle').textContent() || '').trim();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#iptvInfoChannelTitle')).not.toHaveText(titleBeforeZap);
  const titleAfterDown = (await page.locator('#iptvInfoChannelTitle').textContent() || '').trim();
  await page.keyboard.press('PageUp');
  await expect(page.locator('#iptvInfoChannelTitle')).toHaveText(titleBeforeZap);

  // Último canal visto guardado em ms_iptv_last_ch e restaurado ao voltar à aba TV Direto
  const savedLastCh = await page.evaluate(() => localStorage.getItem('ms_iptv_last_ch'));
  expect(savedLastCh).toBeTruthy();
  await page.locator('#switchModeCineBtn').click();
  await expect(page.locator('#cineWorkspaceView')).toBeVisible();
  await page.locator('#switchModeIptvBtn').click();
  await expect(page.locator('#iptvWorkspaceView')).toBeVisible();
  await expect(page.locator('#iptvInfoChannelTitle')).toHaveText(titleBeforeZap);

  // Estado offline no overlay mostra ações diretas (Recarregar + Outro Sinal) e botão Recarregar reativa ligação
  await page.evaluate(() => {
    if (typeof window.__msSetIptvPrimaryStatus === 'function') {
      window.__msSetIptvPrimaryStatus('offline', 'Canal Teste — Sem sinal', 'Sem sinal disponível.');
    }
  });
  await expect(page.locator('#iptvPrimaryStatusOverlay')).toBeVisible();
  await expect(page.locator('#iptvOverlayRetryBtn')).toBeVisible();
  await expect(page.locator('#iptvOverlayAltBtn')).toBeVisible();
  await page.locator('#iptvOverlayRetryBtn').click();
  await expect(page.locator('#iptvStatusSubtitle')).toContainText('A ligar');
  expect(titleAfterDown.length).toBeGreaterThan(0);

  await page.locator('#switchModeCineBtn').click();
  await expect(page.locator('#cineWorkspaceView')).toBeVisible();

  assertNoRuntimeErrors('iptv');
}

module.exports = { runIptvSuite };
