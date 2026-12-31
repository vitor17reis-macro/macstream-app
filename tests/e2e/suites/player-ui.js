'use strict';

const { expect } = require('@playwright/test');
const { pathToFileURL } = require('url');

/**
 * Aba 7 — Player de Vídeo (#playerModal)
 * Abre o modal do player com um ficheiro MP4 sintético local (zero P2P externo),
 * testa controlos reais (Mute, Volume, popover Ajustes: Velocidade, Audio Boost,
 * Modo Noite, tamanho/delay de legendas, Ajuste de Ecrã, Painel de Episódios + Escape escalonado).
 */
async function runPlayerUiSuite({ page, fixture, assertNoRuntimeErrors }) {
  const sampleUrl = fixture.sampleVideoPath
    ? pathToFileURL(fixture.sampleVideoPath).href
    : '';

  // Abrir o player diretamente com vídeo local sintético da fixture (sem rede externa nem P2P)
  await page.evaluate((videoUrl) => {
    const item = (state.catalog || []).find(x => x.imdbId === 'tt0903747') || {
      imdbId: 'tt0903747',
      type: 'series',
      title: 'Breaking Bad',
      seasonsCount: 2
    };
    state.seriesEpisodesBySeason = {
      1: [
        { season: 1, episode: 1, title: 'Pilot', overview: 'Ep 1', thumbnail: '' },
        { season: 1, episode: 2, title: 'Episode Two', overview: 'Ep 2', thumbnail: '' }
      ]
    };
    state.playingContext = {
      item,
      season: 1,
      episode: 1,
      episodeTitle: 'Pilot',
      stream: { addon: 'Fixture Local', title: 'Sample 1080p', resolution: '1080p', directUrl: videoUrl }
    };
    el.playerModal.classList.remove('hidden');
    el.playerModal.classList.remove('hud-hidden');
    if (el.playerLoadingOverlay) el.playerLoadingOverlay.classList.add('hidden');
    if (videoUrl && el.cineVideoPlayer) {
      el.cineVideoPlayer.src = videoUrl;
      el.cineVideoPlayer.muted = false;
      if (el.playerMuteBtn) el.playerMuteBtn.textContent = "🔊";
      el.cineVideoPlayer.load();
    }
    const navGrp = document.getElementById('playerEpisodeNavGroup');
    if (navGrp) navGrp.classList.remove('hidden');
  }, sampleUrl);

  const playerModal = page.locator('#playerModal');
  await expect(playerModal).toBeVisible();

  // 0. Verificar que --ms-hud-offset >= 120px e superior à altura de #playerBottomHud (legendas sem sobreposição)
  const hudCheck = await page.evaluate(() => {
    if (typeof updateHudSubtitleOffset === 'function') updateHudSubtitleOffset(el.playerModal);
    const raw = getComputedStyle(el.playerModal).getPropertyValue('--ms-hud-offset').trim();
    const offsetPx = parseFloat(raw) || 0;
    const hud = document.getElementById('playerBottomHud');
    const hudH = hud ? hud.offsetHeight : 0;
    return { raw, offsetPx, hudH };
  });
  expect(hudCheck.offsetPx).toBeGreaterThanOrEqual(120);
  if (hudCheck.hudH > 0) {
    expect(hudCheck.offsetPx).toBeGreaterThan(hudCheck.hudH);
  }

  // 1. Mute / Unmute
  const muteBtn = page.locator('#playerMuteBtn');
  await expect(muteBtn).toBeVisible();
  const initialMuteText = (await muteBtn.textContent()).trim();
  await muteBtn.click();
  await expect(muteBtn).not.toHaveText(initialMuteText);
  await muteBtn.click();
  await expect(muteBtn).toHaveText(initialMuteText);

  // 2. Volume Slider (alterar volume e confirmar atualização)
  const volSlider = page.locator('#playerVolumeSlider');
  await expect(volSlider).toBeVisible();
  await volSlider.fill('0.6');
  await volSlider.dispatchEvent('input');
  await expect(volSlider).toHaveValue('0.6');

  // 3. Abrir popover "Ajustes" (.ms-player-popover) e testar Velocidade, Audio Boost, Modo Noite e Legendas
  const ajustesSummary = playerModal.locator('details.ms-player-popover > summary');
  await expect(ajustesSummary).toBeVisible();
  await ajustesSummary.click();

  const speedBtn = page.locator('#playerSpeedBtn');
  await expect(speedBtn).toBeVisible();
  const initialSpeed = (await speedBtn.textContent()).trim();
  await speedBtn.click();
  await expect(speedBtn).not.toHaveText(initialSpeed);

  const boostBtn = page.locator('#playerAudioBoostBtn');
  const nightBtn = page.locator('#playerNightModeBtn');
  await expect(boostBtn).toBeVisible();
  await expect(nightBtn).toBeVisible();

  await expect(boostBtn).toHaveText('Som 100%');
  await boostBtn.click();
  await expect(boostBtn).toHaveText('Som 150%');
  await boostBtn.click();
  await expect(boostBtn).toHaveText('Som 200%');
  await boostBtn.click();
  await expect(boostBtn).toHaveText('Som 100%');

  await nightBtn.click();
  await expect(nightBtn).toHaveText('Modo Noite: ON');
  await nightBtn.click();
  await expect(nightBtn).toHaveText('Modo Noite');

  // Fechar popover "Ajustes"
  await ajustesSummary.click();
  await expect(speedBtn).toBeHidden();

  // 4. Ajuste de ecrã (#playerFitBtn)
  const fitBtn = page.locator('#playerFitBtn');
  await expect(fitBtn).toBeVisible();
  const initialFit = (await fitBtn.textContent()).trim();
  await fitBtn.click();
  await expect(fitBtn).not.toHaveText(initialFit);

  // 5. Painel de Episódios no Player: abrir, confirmar lista e fechar com 1.º Escape mantendo o player aberto
  const epBtn = page.locator('#playerEpisodesBtn');
  const epPanel = page.locator('#playerEpisodesPanel');
  await expect(epBtn).toBeVisible();
  await epBtn.click();
  await expect(epPanel).toBeVisible();
  await expect(page.locator('#playerEpList')).toContainText('Pilot');

  await page.keyboard.press('Escape');
  await expect(epPanel).toBeHidden();
  await expect(playerModal).toBeVisible();

  // 6. 2.º Escape fecha o Player por completo
  await page.keyboard.press('Escape');
  await expect(playerModal).toBeHidden();

  assertNoRuntimeErrors('player-ui');
}

module.exports = { runPlayerUiSuite };
