const fs = require('fs');
const { expect } = require('@playwright/test');

/**
 * Suíte 8 — Simulação Determinística de Download, Cache, Stream HTTP 206,
 * Reprodução Real em <video> (readyState, currentTime, seek, velocidade,
 * legendas, mute) e Evicção real em memória + disco (/evict + /cache-prune).
 *
 * 100% local e determinística (sem trackers externos).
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
  // FASE A: Confirmar que simHash foi carregado em memória (/cache-info)
  // =========================================================================
  const infoBefore = await page.evaluate(async (base) => {
    const r = await fetch(`${base}/cache-info`);
    return r.json();
  }, engineBase);
  expect(infoBefore.ok).toBe(true);
  expect(Array.isArray(infoBefore.items)).toBe(true);
  expect(infoBefore.items.some((x) => x.infoHash === simHash)).toBe(true);

  // =========================================================================
  // FASE B: Telemetria UI de download parcial (35%) -> conclusão a 100%
  // =========================================================================
  await page.evaluate(({ hash, sizeBytes }) => {
    if (typeof state !== 'undefined') {
      state.episodeCacheItems = [
        ...(state.episodeCacheItems || []).filter((x) => x.infoHash !== hash),
        {
          cacheKey: `${hash}:0`,
          infoHash: hash,
          fileIdx: 0,
          imdbId: 'tt9999901',
          title: 'E2E Real Video Test',
          name: 'E2E.RealVideo.S01E01.1080p.mkv',
          season: 1,
          episode: 1,
          progress: 0.35,
          completed: false,
          remuxReady: false,
          downloadSpeed: 2.5 * 1024 * 1024,
          downloadedBytes: Math.round(sizeBytes * 0.35),
          length: sizeBytes
        }
      ];
      state.episodeCacheBytes = Math.max(state.episodeCacheBytes || 0, sizeBytes);
      if (typeof renderEpisodeCacheSection === 'function') renderEpisodeCacheSection();
    }
  }, { hash: simHash, sizeBytes: fs.statSync(mp4Path).size });

  await expect(page.locator('#episodeCacheSummaryText')).toContainText('MB/s');
  await expect(page.locator('#headerP2pStatusText')).toContainText('MB/s');

  // Validar serviço HTTP 206 real via /stream-mp4 (servido a partir de entry.remuxMp4Path em memória)
  const streamMp4Check = await page.evaluate(async ({ base, hash }) => {
    const res = await fetch(`${base}/stream-mp4/${hash}/0`, {
      headers: { Range: 'bytes=0-1023' }
    });
    const buf = await res.arrayBuffer();
    return {
      status: res.status,
      contentType: res.headers.get('content-type') || '',
      contentRange: res.headers.get('content-range') || '',
      fallback: res.headers.get('x-macstream-fallback') || '',
      byteLength: buf.byteLength
    };
  }, { base: engineBase, hash: simHash });

  expect(streamMp4Check.status).toBe(206);
  expect(streamMp4Check.contentType).toContain('video/mp4');
  expect(streamMp4Check.contentRange).toMatch(/^bytes 0-1023\/\d+/);
  expect(streamMp4Check.fallback).toBe('');
  expect(streamMp4Check.byteLength).toBe(1024);

  // Validar também serviço HTTP 206 real via /stream (MKV em cache via findFile)
  const rawStreamCheck = await page.evaluate(async ({ base, hash }) => {
    const res = await fetch(`${base}/stream/${hash}/0`, {
      headers: { Range: 'bytes=0-1023' }
    });
    const buf = await res.arrayBuffer();
    return { status: res.status, byteLength: buf.byteLength };
  }, { base: engineBase, hash: simHash });
  expect(rawStreamCheck.status).toBe(206);
  expect(rawStreamCheck.byteLength).toBe(1024);

  // =========================================================================
  // FASE C: Reprodução real no <video id="cineVideoPlayer"> em modo estrito
  // =========================================================================
  if (typeof setStrictMediaErrors === 'function') setStrictMediaErrors(true);

  try {
    const streamUrl = `${engineBase}/stream-mp4/${simHash}/0`;
    await page.evaluate(({ url, hash }) => {
      if (typeof state !== 'undefined') {
        state.playingContext = {
          item: { imdbId: 'tt9999901', type: 'series', title: 'E2E Real Video Test' },
          season: 1,
          episode: 1,
          episodeTitle: 'Simulação Determinística',
          infoHash: hash,
          fileIdx: 0
        };
      }
      const modal = document.getElementById('playerModal');
      const video = document.getElementById('cineVideoPlayer');
      const titleEl = document.getElementById('playerTitle');
      if (titleEl) titleEl.textContent = 'E2E Real Video Test · S01E01';
      if (modal) modal.classList.remove('hidden');
      if (video) {
        video.muted = false;
        video.playbackRate = 1.0;
        video.src = url;
        video.load();
        const p = video.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    }, { url: streamUrl, hash: simHash });

    await expect(page.locator('#playerModal')).toBeVisible();

    // Aguardar readyState >= 2, dimensões reais (640x360) e duração >= 3.5s
    await expect.poll(async () => {
      return page.evaluate(() => {
        const v = document.getElementById('cineVideoPlayer');
        if (!v) return false;
        return v.readyState >= 2 && v.videoWidth === 640 && v.duration >= 3.5 && !v.error;
      });
    }, { timeout: 15_000 }).toBe(true);

    // Garantir avanço real de currentTime
    await expect.poll(async () => {
      return page.evaluate(() => {
        const v = document.getElementById('cineVideoPlayer');
        return v ? v.currentTime : 0;
      });
    }, { timeout: 10_000 }).toBeGreaterThan(0.35);

    // Testar SEEK real para 2.0s via Range HTTP 206
    await page.evaluate(() => {
      const v = document.getElementById('cineVideoPlayer');
      if (v) v.currentTime = 2.0;
    });
    await expect.poll(async () => {
      return page.evaluate(() => {
        const v = document.getElementById('cineVideoPlayer');
        return v ? v.currentTime : 0;
      });
    }, { timeout: 8_000 }).toBeGreaterThanOrEqual(1.7);

    // Testar controlo de velocidade (1.0x -> 1.25x)
    const speedBtn = page.locator('#playerSpeedBtn');
    await expect(speedBtn).toBeVisible();
    await speedBtn.click();
    const rateAfterClick = await page.evaluate(() => {
      const v = document.getElementById('cineVideoPlayer');
      return v ? v.playbackRate : 0;
    });
    expect(rateAfterClick).toBe(1.25);

    // Testar controlo de atraso de legendas (+0.5s) e verificar alteração real no DOM
    const subPlus = page.locator('#subDelayPlusBtn');
    const subLabel = page.locator('#subDelayLabel');
    await expect(subPlus).toBeVisible();
    const labelBefore = (await subLabel.textContent() || '').trim();
    await subPlus.click();
    await expect(subLabel).not.toHaveText(labelBefore);

    // Testar botão de Mute (false -> true -> false)
    const muteBtn = page.locator('#playerMuteBtn');
    await expect(muteBtn).toBeVisible();
    await muteBtn.click();
    await expect.poll(async () => page.evaluate(() => Boolean(document.getElementById('cineVideoPlayer')?.muted))).toBe(true);
    await muteBtn.click();
    await expect.poll(async () => page.evaluate(() => Boolean(document.getElementById('cineVideoPlayer')?.muted))).toBe(false);

    // Fechar o Player limpo antes da evicção
    await page.locator('#closePlayerBtn').click();
    await expect(page.locator('#playerModal')).toBeHidden();
  } finally {
    if (typeof setStrictMediaErrors === 'function') setStrictMediaErrors(false);
  }

  // =========================================================================
  // FASE D: Evicção real (/evict + POST /cache-prune) — memória E disco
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
