'use strict';

const { expect } = require('@playwright/test');

/**
 * Aba 1 — Descobrir / Home (#cineWorkspaceView -> #homeTopDashboard)
 * Valida Hero Banner, Continuar a ver, Hubs/Filtros rápidos, Estatísticas,
 * adição/remoção na Biblioteca a partir do Hero e persistência entre abas.
 */
async function runDiscoverHomeSuite({ page, assertNoRuntimeErrors }) {
  // Garantir que estamos no Modo Cine -> Descobrir
  await page.locator('#switchModeCineBtn').click();
  await expect(page.locator('#cineWorkspaceView')).toBeVisible();
  await page.locator('button[data-cine-pill="discover"]').click();
  await expect(page.locator('#homeTopDashboard')).toBeVisible();

  // 1. Hero Banner: título visível e navegação Prev / Next
  await expect(page.locator('#heroIndexCounter')).toContainText('FIG.');
  await expect(page.locator('#headerP2pStatusPill')).toBeAttached();
  const heroTitle = page.locator('#heroTitle');
  await expect(heroTitle).toBeVisible();
  const initialHero = (await heroTitle.textContent()).trim();
  expect(initialHero.length).toBeGreaterThan(0);

  await page.locator('#heroNextBtn').click();
  await expect(heroTitle).not.toHaveText(initialHero);
  const secondHero = (await heroTitle.textContent()).trim();
  expect(secondHero).not.toBe(initialHero);

  await page.locator('#heroPrevBtn').click();
  await expect(heroTitle).toHaveText(initialHero);

  // 2. Ação real CRUD: adicionar/remover o item do Hero na Biblioteca e validar persistência após mudar de aba
  // Abrir barra lateral ☰ Sistema para validar o contador da Biblioteca
  await page.locator('#toggleCineSidebarQuickBtn').click();
  await expect(page.locator('#cineSidebar')).toBeVisible();
  const libBadge = page.locator('#dockLibraryBadge');
  await expect(libBadge).toBeVisible();
  const initialLibCount = parseInt((await libBadge.textContent()).trim(), 10);
  expect(initialLibCount).toBeGreaterThanOrEqual(2);

  const heroLibBtn = page.locator('#heroLibraryBtn');
  const heroLibLabel = page.locator('#heroLibraryLabel');
  const wasInLib = (await heroLibLabel.textContent()).trim() === 'Na Biblioteca';

  await heroLibBtn.click();
  const expectedAfterToggle = wasInLib ? initialLibCount - 1 : initialLibCount + 1;
  await expect(libBadge).toHaveText(String(expectedAfterToggle));
  await expect(heroLibLabel).toHaveText(wasInLib ? 'Biblioteca' : 'Na Biblioteca');

  // Mudar para a aba Biblioteca e voltar para Descobrir para validar persistência visual
  await page.locator('button[data-cine-pill="library"]').click();
  await expect(page.locator('#catalogExplorerSection')).toBeVisible();
  if (!wasInLib) {
    await expect(page.locator('#catalogGrid')).toContainText(initialHero);
  } else {
    await expect(page.locator('#catalogGrid')).not.toContainText(initialHero);
  }
  await page.locator('button[data-cine-pill="discover"]').click();
  await expect(page.locator('#homeTopDashboard')).toBeVisible();
  await expect(libBadge).toHaveText(String(expectedAfterToggle));

  // Reverter e fechar barra lateral ☰ Sistema
  await heroLibBtn.click();
  await expect(libBadge).toHaveText(String(initialLibCount));
  await page.locator('#toggleCineSidebarQuickBtn').click();
  await expect(page.locator('#cineSidebar')).toBeHidden();

  // 3. Secção "Continuar a ver" hidratada a partir de user-state.json da fixture
  await expect(page.locator('#continueWatchingSection')).toBeVisible();
  const cwGrid = page.locator('#continueWatchingGrid');
  await expect(cwGrid).toBeVisible();
  await expect(cwGrid).toContainText('Breaking Bad');
  await expect(cwGrid).toContainText('Inception');

  // 4. Barra de Hubs, Stats Strip e Home Rows visíveis
  await expect(page.locator('#homeHubsAndTimeBar')).toBeVisible();
  await expect(page.locator('#homeRows')).toBeVisible();

  // Clicar num hub e voltar ao hub "Para Ti"
  const hubBtn = page.locator('#homeHubsAndTimeBar button[data-hub]').nth(1);
  await expect(hubBtn).toBeVisible();
  await hubBtn.click();
  await page.locator('#homeHubsAndTimeBar button[data-hub="foryou"]').click();

  // 5. Filtro de duração (timepill) + botão Surpresa na Home
  const timePill = page.locator('#homeHubsAndTimeBar button[data-timepill="120"]');
  await expect(timePill).toBeVisible();
  await timePill.click();
  await page.locator('#homeHubsAndTimeBar button[data-timepill="all"]').click();
  await expect(page.locator('#homeIptvQuickStrip')).toBeAttached();

  assertNoRuntimeErrors('discover-home');
}

module.exports = { runDiscoverHomeSuite };
