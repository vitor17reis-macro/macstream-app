'use strict';

const { test } = require('@playwright/test');
const { launchMacStreamApp } = require('./sharedFixture');
const { runDiscoverHomeSuite } = require('./suites/discover-home');
const { runCatalogSearchSuite } = require('./suites/catalog-search');
const { runDetailDrawerSuite } = require('./suites/detail-drawer');
const { runCachePanelSuite } = require('./suites/cache-panel');
const { runIptvSuite } = require('./suites/iptv');
const { runSettingsShortcutsSuite } = require('./suites/settings-shortcuts');
const { runPlayerUiSuite } = require('./suites/player-ui');
const { runRealVideoFlowSuite } = require('./suites/real-video-flow');

test.describe.serial('MacStream v4.0.0 — E2E Unificado (1 Janela, Aba por Aba)', () => {
  let ctx = null;

  test.beforeAll(async () => {
    ctx = await launchMacStreamApp();
  });

  test.afterAll(async () => {
    if (ctx) {
      try {
        ctx.assertNoRuntimeErrors('afterAll');
      } finally {
        await ctx.close();
      }
    }
  });

  test('1. Aba Descobrir / Home (Hero, Continuar a ver, Biblioteca e Hubs)', async () => {
    await runDiscoverHomeSuite(ctx);
  });

  test('2. Catálogo (Filmes, Séries, A Ver, Biblioteca, Perfil), Filtros & Pesquisa (⌘K)', async () => {
    await runCatalogSearchSuite(ctx);
  });

  test('3. Gaveta de Detalhes (Biblioteca, Temporadas, Episódio Visto/Não Visto & Trailer)', async () => {
    await runDetailDrawerSuite(ctx);
  });

  test('4. Painel de Cache de Episódios (Política de Saída, Limpar 0%, Apagar Série & Item)', async () => {
    await runCachePanelSuite(ctx);
  });

  test('5. Modo TV Direto / IPTV (Pesquisa, Favoritos, Variantes, Sinal, Multi-View & M3U)', async () => {
    await runIptvSuite(ctx);
  });

  test('6. Definições, Tema Global (Escuro/Claro), Modo Privado, Magnet & Atalhos', async () => {
    await runSettingsShortcutsSuite(ctx);
  });

  test('7. Player de Vídeo UI (Controlos de Áudio, Velocidade, Ajuste, Episódios & Escape)', async () => {
    await runPlayerUiSuite(ctx);
  });

  test('8. Simulação de Download & Reprodução de Vídeo Real (MKV/MP4 → /stream-mp4 → Player → Evict)', async () => {
    await runRealVideoFlowSuite(ctx);
  });
});
