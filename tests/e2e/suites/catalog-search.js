'use strict';

const { expect } = require('@playwright/test');

/**
 * Aba 2 — Catálogo (Filmes, Séries, A Ver, Biblioteca, Perfil), Filtros & Pesquisa Global (⌘K)
 * Testa navegação entre abas Cine, filtros avançados, ordenação, ocultar vistos,
 * debounce de pesquisa global, estado vazio e botão de limpar pesquisa.
 */
async function runCatalogSearchSuite({ page, assertNoRuntimeErrors }) {
  const catalogSection = page.locator('#catalogExplorerSection');
  const catalogGrid = page.locator('#catalogGrid');

  // 1. Aba Filmes + Filtros Avançados
  await page.locator('button[data-cine-pill="movies"]').click();
  await expect(catalogSection).toBeVisible();
  await expect(catalogGrid).toContainText('Inception');
  await expect(catalogGrid).toContainText('Interstellar');

  // Abrir painel de filtros avançados
  await page.locator('#toggleAdvancedFiltersBtn').click();
  await expect(page.locator('#advancedFiltersDrawer')).toBeVisible();

  // Filtrar por género Sci-Fi
  await page.locator('#fltGenre').selectOption('Sci-Fi');
  await expect(page.locator('#catalogActiveFiltersBar')).toBeVisible();
  await expect(page.locator('#catalogActiveFiltersBar')).toContainText('Ficção Científica');
  await expect(catalogGrid).toContainText('Interstellar');
  await expect(catalogGrid).not.toContainText('The Dark Knight');

  // Testar "Ocultar vistos" (Interstellar está marcado como completed: true na fixture)
  const hideSeen = page.locator('#fltHideSeen');
  await hideSeen.check();
  await expect(catalogGrid).not.toContainText('Interstellar');
  await expect(catalogGrid).toContainText('Inception');

  // Mudar para Séries (o filtro Sci-Fi ativo mantém-se e mostra apenas séries Sci-Fi) e voltar a Filmes
  await page.locator('button[data-cine-pill="series"]').click();
  await expect(catalogGrid).toContainText('Stranger Things');
  await expect(catalogGrid).toContainText('Severance');

  await page.locator('button[data-cine-pill="movies"]').click();
  await expect(hideSeen).toBeChecked();
  await expect(catalogGrid).not.toContainText('Interstellar');

  // Reset de filtros
  await page.locator('#fltReset').click();
  await expect(hideSeen).not.toBeChecked();
  await expect(catalogGrid).toContainText('Interstellar');
  await expect(catalogGrid).toContainText('The Dark Knight');

  // Fechar filtros avançados
  await page.locator('#toggleAdvancedFiltersBtn').click();
  await expect(page.locator('#advancedFiltersDrawer')).toBeHidden();

  // 2. Aba "A Ver" (Continue)
  await page.locator('button[data-cine-pill="continue"]').click();
  await expect(catalogGrid).toContainText('Breaking Bad');
  await expect(catalogGrid).toContainText('Inception');

  // 3. Aba "Biblioteca"
  await page.locator('button[data-cine-pill="library"]').click();
  await expect(catalogGrid).toContainText('The Dark Knight');
  await expect(catalogGrid).toContainText('The Office');

  // 4. Aba "Perfil" e sub-separadores de perfil
  await page.locator('button[data-cine-pill="profile"]').click();
  await expect(page.locator('#profilePanel')).toBeVisible();
  const profileTabs = page.locator('.profile-tab-btn');
  await expect(profileTabs.first()).toBeVisible();
  await profileTabs.nth(1).click();
  await profileTabs.first().click();

  // 5. Pesquisa Global com atalho Ctrl+K / Meta+K + Debounce + Estado Vazio
  const searchInput = page.locator('#globalSearchInput');
  const clearSearchBtn = page.locator('#clearSearchBtn');
  await page.locator('button[data-cine-pill="movies"]').click();

  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  await expect(searchInput).toBeFocused();

  // Pesquisar título existente (aguarda debounce de 300ms)
  await searchInput.fill('Oppenheimer');
  await expect(clearSearchBtn).toBeVisible();
  await expect(catalogGrid).toContainText('Oppenheimer');
  await expect(catalogGrid).not.toContainText('The Dark Knight');

  // Pesquisar termo inexistente -> valida estado vazio
  await searchInput.fill('zzzz_filme_inexistente_e2e_9999');
  await expect(catalogGrid).not.toContainText('Oppenheimer');
  await expect(catalogGrid).toContainText(/Nenhum|sem resultados|Não encontr/i);

  // Limpar pesquisa pelo botão X
  await clearSearchBtn.click();
  await expect(searchInput).toHaveValue('');
  await expect(clearSearchBtn).toBeHidden();
  await expect(catalogGrid).toContainText('The Dark Knight');

  // Voltar à Home pelo logótipo da marca (#brandHomeBtn)
  await page.locator('#brandHomeBtn').click();
  await expect(page.locator('#homeTopDashboard')).toBeVisible();

  assertNoRuntimeErrors('catalog-search');
}

module.exports = { runCatalogSearchSuite };
