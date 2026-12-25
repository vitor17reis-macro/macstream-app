const fs = require('fs');
const { expect } = require('@playwright/test');

/**
 * Suíte 8 — Fluxo Real de Utilizador: Cache -> Clicar ▶ Abrir -> launchVideoPlayer() ->
 * /tracks, /stream-mp4 (206), /stream (206), /transcode (200 com seek) ->
 * Reprodução real em <video> (readyState, currentTime, seek, velocidade, WebVTT + offset, mute) ->
 * Persistência de progresso após fechar e reabrir -> Concorrência jumpToEpisode -> Evicção real (/evict + /cache-prune).
 */
async function runRealVideoFlowSuite(ctx) {
  const { page, fixture, assertNoRuntimeErrors, setStrictMediaErrors } = ctx;

  expect(fixture.realVideo && fixture.realVideo.ready).toBe(true);
  const { hash: simHash, mkvPath, mp4Path } = fixture.realVideo;
  expect(fs.existsSync(mkvPath)).toBe(true);
  expect(fs.existsSync(mp4Path)).toBe(true);

  const engineBase = await page.evaluate(() => {
    return (window.macstreamApp && window.macstreamApp.engineUrl) || '';
  });
  expect(engineBase).toMatch(/^http:\/\/127\.0\.0\.1:\d+/);

  // =========================================================================
  // FASE A: Confirmar /cache-info em memória + /tracks + /stream-mp4 + /stream + /transcode
  // =========================================================================
  const infoBefore = await page.evaluate(async (base) => {
    const r = await fetch(`${base}/cache-info`);
    return r.json();
  }, engineBase);
  expect(infoBefore.ok).toBe(true);
  expect(infoBefore.items.some((x) => x.infoHash === simHash)).toBe(true);

  const tracksRes = await page.evaluate(async ({ base, hash }) => {
    const r = await fetch(`${base}/tracks/${hash}/0`);
    return r.json();
  }, { base: engineBase, hash: simHash });
  expect(tracksRes.ok).toBe(true);
  expect(tracksRes.duration).toBeGreaterThanOrEqual(3.5);

  const streamMp4Check = await page.evaluate(async ({ base, hash }) => {
    const res = await fetch(`${base}/stream-mp4/${hash}/0`, { headers: { Range: 'bytes=0-1023' } });
    const buf = await res.arrayBuffer();
    return {
      status: res.status,
      contentType: res.headers.get('content-type') || '',
      fallback: res.headers.get('x-macstream-fallback') || '',
      byteLength: buf.byteLength
    };
  }, { base: engineBase, hash: simHash });
  expect(streamMp4Check.status).toBe(206);
  expect(streamMp4Check.contentType).toContain('video/mp4');
  expect(streamMp4Check.fallback).toBe('');
  expect(streamMp4Check.byteLength).toBe(1024);

  const rawStreamCheck = await page.evaluate(async ({ base, hash }) => {
    const res = await fetch(`${base}/stream/${hash}/0`, { headers: { Range: 'bytes=0-1023' } });
    const buf = await res.arrayBuffer();
    return { status: res.status, byteLength: buf.byteLength };
  }, { base: engineBase, hash: simHash });
  expect(rawStreamCheck.status).toBe(206);
  expect(rawStreamCheck.byteLength).toBe(1024);

  const transcodeCheck = await page.evaluate(async ({ base, hash }) => {
    const ctrl = new AbortController();
    const res = await fetch(`${base}/transcode/${hash}/0?start=1`, { signal: ctrl.signal });
    const reader = res.body.getReader();
    let total = 0;
    while (total < 4096) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
    }
    ctrl.abort();
    return { status: res.status, bytes: total };
  }, { base: engineBase, hash: simHash });
  expect(transcodeCheck.status).toBe(200);
  expect(transcodeCheck.bytes).toBeGreaterThanOrEqual(4096);

  // =========================================================================
  // FASE B: Fluxo REAL de utilizador — clicar em ▶ Abrir na grelha de Cache
  // =========================================================================
  await page.locator('#switchModeCineBtn').click();
  await page.locator('button[data-cine-pill="discover"]').click();
  const cacheSection = page.locator('#episodeCacheSection');
  const cacheGrid = page.locator('#episodeCacheGrid');
  await expect(cacheSection).toBeVisible();
  const isOpen = await cacheSection.locator('details').evaluate(el => el.hasAttribute('open'));
  if (!isOpen) await cacheSection.locator('summary').click();
  await expect(cacheGrid).toBeVisible();
  await expect(cacheGrid).toContainText('E2E Real Video Test');

  if (typeof setStrictMediaErrors === 'function') setStrictMediaErrors(true);

  try {
    const playBtn = cacheGrid.locator('> div').filter({ hasText: 'E2E Real Video Test' }).locator('.cache-play-btn').first();
    await expect(playBtn).toBeVisible();
    await playBtn.click();

    await expect(page.locator('#playerModal')).toBeVisible({ timeout: 10_000 });
    await page.evaluate(() => {
      const modal = document.getElementById('playerModal');
      if (modal) modal.classList.remove('hud-hidden');
      const v = document.getElementById('cineVideoPlayer');
      if (v) {
        v.muted = false;
        if (v.paused) {
          const p = v.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      }
    });

    await expect.poll(async () => {
      return page.evaluate(() => {
        const v = document.getElementById('cineVideoPlayer');
        if (!v) return false;
        return v.readyState >= 2 && v.videoWidth === 640 && v.duration >= 3.5 && !v.error;
      });
    }, { timeout: 15_000 }).toBe(true);

    await expect.poll(async () => {
      return page.evaluate(() => document.getElementById('cineVideoPlayer')?.currentTime || 0);
    }, { timeout: 10_000 }).toBeGreaterThan(0.35);

    // Seek real para 2.0s via HTTP Range 206
    await page.evaluate(() => {
      const v = document.getElementById('cineVideoPlayer');
      if (v) v.currentTime = 2.0;
    });
    await expect.poll(async () => {
      return page.evaluate(() => document.getElementById('cineVideoPlayer')?.currentTime || 0);
    }, { timeout: 8_000 }).toBeGreaterThanOrEqual(1.7);

    // Controlos no popover Ajustes: velocidade + WebVTT real + offset +0.5s
    const popover = page.locator('#playerModal details.ms-player-popover');
    await expect(popover).toBeVisible();
    await popover.locator('summary').click();

    const speedBtn = page.locator('#playerSpeedBtn');
    await expect(speedBtn).toBeVisible();
    const rateBefore = await page.evaluate(() => document.getElementById('cineVideoPlayer')?.playbackRate || 1);
    await speedBtn.click();
    const rateAfter = await page.evaluate(() => document.getElementById('cineVideoPlayer')?.playbackRate || 1);
    expect(rateAfter).not.toBe(rateBefore);

    const subPlus = page.locator('#subDelayPlusBtn');
    await expect(subPlus).toBeVisible();
    await page.evaluate(() => {
      if (typeof appendSubtitleTrack === 'function') {
        appendSubtitleTrack('Português (E2E)', 'e2e-pt', 'WEBVTT\n\n00:00:00.500 --> 00:00:03.500\nTeste E2E Legenda\n');
        if (typeof el !== 'undefined' && el.subtitleTrackSelect) el.subtitleTrackSelect.value = 'e2e-pt';
      }
    });
    const offsetBefore = await page.evaluate(() => (typeof state !== 'undefined' ? (state.activeSubOffset || 0) : 0));
    await subPlus.click();
    const offsetAfter = await page.evaluate(() => (typeof state !== 'undefined' ? (state.activeSubOffset || 0) : 0));
    expect(offsetAfter).toBeCloseTo(offsetBefore + 0.5, 2);

    await popover.locator('summary').click();

    // Mute toggle
    const muteBtn = page.locator('#playerMuteBtn');
    await expect(muteBtn).toBeVisible();
    await muteBtn.click();
    await expect.poll(async () => page.evaluate(() => Boolean(document.getElementById('cineVideoPlayer')?.muted))).toBe(true);
    await muteBtn.click();
    await expect.poll(async () => page.evaluate(() => Boolean(document.getElementById('cineVideoPlayer')?.muted))).toBe(false);

    // Concorrência: 2 chamadas rápidas a jumpToEpisode não podem gerar pageerror/console.error
    await page.evaluate(() => {
      if (typeof jumpToEpisode === 'function') {
        jumpToEpisode(1).catch(() => {});
        jumpToEpisode(1).catch(() => {});
      }
    });

    // Fechar o Player e validar que o progresso >= 1.5s ficou guardado em watchProgressMap
    await page.locator('#closePlayerBtn').click();
    await expect(page.locator('#playerModal')).toBeHidden();

    const savedProg = await page.evaluate(() => {
      return (typeof state !== 'undefined' && state.watchProgressMap && state.watchProgressMap['tt9999901_S1_E1']) || null;
    });
    expect(savedProg).not.toBeNull();
    expect(savedProg.currentTime).toBeGreaterThanOrEqual(1.5);
  } finally {
    if (typeof setStrictMediaErrors === 'function') setStrictMediaErrors(false);
  }

  // =========================================================================
  // FASE C: Evicção real (/evict + POST /cache-prune) — memória E disco
  // =========================================================================
  const evictRes = await page.evaluate(async ({ base, hash }) => {
    const r1 = await fetch(`${base}/evict?hash=${encodeURIComponent(hash)}`);
    const r2 = await fetch(`${base}/cache-prune`, { method: 'POST' });
    const r3 = await fetch(`${base}/cache-info`);
    const info = await r3.json();
    return {
      evictStatus: r1.status,
      pruneStatus: r2.status,
      stillPresent: (info.items || []).some((x) => x.infoHash === hash)
    };
  }, { base: engineBase, hash: simHash });

  expect(evictRes.evictStatus).toBe(200);
  expect(evictRes.pruneStatus).toBe(200);
  expect(evictRes.stillPresent).toBe(false);
  expect(fs.existsSync(mkvPath)).toBe(false);
  expect(fs.existsSync(mp4Path)).toBe(false);

  assertNoRuntimeErrors('real-video-flow');
}

module.exports = { runRealVideoFlowSuite };
