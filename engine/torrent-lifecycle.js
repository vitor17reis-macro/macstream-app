"use strict";

function createTorrentLifecycle({ fs, path, ffmpegPath, videoHashCache, MAX_CACHED_EPISODES, MAX_VIDEO_FILE_BYTES, activeAltMap, torrentBufCache, fetchCachedTorrentBuffer, computeFileVideoHash, computeOsdbHashFromDiskFile, extractInfoHash, hasAnyCacheForHash, getTorrentDir, buildCleanInput, fileHasConflictingEpisode, getClient, getExistingClient, findExistingTorrent, kickTorrentWires, attachWireMetadataHelper, onRequestTorrentBuf, cacheManifest, makeCacheKey, getCacheEntry, saveCacheManifest, isDiskFileTrulyComplete, pickFile, prioritizeFilePieces, registerCacheWatchers, enforceCachePolicy, collectMatchingExternalSubs, triggerAutoRemuxIfNeeded, hasActiveNativeStream = () => false, getBatteryMode = () => false, pushLog = () => {}, altDelayMs = 4500 }) {
  function selectOnlyFile(torrent, file, priority = 0, keepSubIdxs = null) {
    if (!torrent || !file) return;
    const isMulti = Boolean(torrent.files && torrent.files.length > 1);
    if (isMulti) {
      if (Array.isArray(torrent._selections)) {
        const lastPiece = torrent.pieces && torrent.pieces.length ? torrent.pieces.length - 1 : -1;
        for (let i = torrent._selections.length - 1; i >= 0; i--) {
          const s = torrent._selections[i];
          if (s && s.from === 0 && s.to === lastPiece) torrent._selections.splice(i, 1);
        }
      }
      try { torrent.deselect(0, torrent.pieces.length - 1, false); } catch (e) { console.warn('[torrent] deselect global falhou:', e && e.message ? e.message : e); }
    }
    if (keepSubIdxs && keepSubIdxs.size > 0 && torrent.files) {
      torrent.files.forEach((f, i) => {
        if (keepSubIdxs.has(i)) {
          try { f.select(); } catch (e) { console.warn('[torrent] select legenda externa falhou:', e && e.message ? e.message : e); }
        }
      });
    }
    if (isMulti && typeof file._startPiece === 'number' && typeof file._endPiece === 'number') {
      try { torrent.select(file._startPiece, file._endPiece, priority, false); } catch (e) { console.warn('[torrent] select peças falhou:', e && e.message ? e.message : e); }
      torrent._fullFileSelectedKey = `${file._startPiece}:${file._endPiece}`;
    } else if (typeof file.select === 'function') {
      try { file.select(priority); } catch (e) { console.warn('[torrent] file.select falhou:', e && e.message ? e.message : e); }
      if (typeof file._startPiece === 'number' && typeof file._endPiece === 'number') {
        torrent._fullFileSelectedKey = `${file._startPiece}:${file._endPiece}`;
      }
    }
  }
  async function startTorrent(magnet, fileIdx, altMagnets = [], season, episode, meta = {}) {
    const reqHash = extractInfoHash(magnet);

    // 1. CURTO-CIRCUITO DE CACHE EM DISCO: Se o episódio pedido já está 100% descarregado em disco,
    // serve-o IMEDIATAMENTE do disco sem esperar por peers e SEM NUNCA lançar altMagnets que o possam substituir!
    if (reqHash) {
      const cachedEntry = getCacheEntry(reqHash, fileIdx, season, episode, meta.imdbId);
      if (cachedEntry && cachedEntry.completed && cachedEntry.localPath && fs.existsSync(cachedEntry.localPath)) {
        const sameImdb = !cachedEntry.imdbId || !meta.imdbId || cachedEntry.imdbId === meta.imdbId;
        const noEpConflict = !(Number.isInteger(season) && Number.isInteger(episode) && fileHasConflictingEpisode(cachedEntry.name || cachedEntry.localPath, season, episode));
        const sizeOk = isDiskFileTrulyComplete(cachedEntry.localPath, cachedEntry.length, null, cachedEntry.completed);
        if (!sizeOk && cachedEntry.completed) {
          cachedEntry.completed = false;
          cachedEntry.progress = 0;
          saveCacheManifest();
        }

        if (sameImdb && noEpConflict && sizeOk) {
          // Pausa outros torrents apenas se o cliente WebTorrent já estiver ativo (0ms / 0MB RAM em cache-hit puro)
          const activeClient = typeof getExistingClient === 'function' ? getExistingClient() : null;
          if (activeClient && Array.isArray(activeClient.torrents)) {
            for (const t of [...activeClient.torrents]) {
              const th = t.infoHash ? t.infoHash.toLowerCase() : '';
              if (th !== reqHash && th !== cacheManifest.preloadHash) {
                try {
                  if (hasAnyCacheForHash(th)) t.destroy({ destroyStore: false });
                  else t.destroy({ destroyStore: true });
                } catch (e) { console.warn('[torrent-lifecycle] erro ao pausar torrent:', e && e.message ? e.message : e); }
              }
            }
            const reqTorrent = findExistingTorrent(activeClient, reqHash);
            if (!hasActiveNativeStream()) releaseDownloadThrottle(reqTorrent);
            else if (reqTorrent && typeof reqTorrent.throttleDownload === 'function') {
              try { reqTorrent.throttleDownload(getBatteryMode() ? 2000 * 1024 : 4500 * 1024); } catch (e) { console.warn('[torrent-lifecycle] throttle térmico primário falhou:', e && e.message ? e.message : e); }
            }
            releasePreloadThrottleIfPrimaryDone(reqHash, cachedEntry.fileIdx || 0);
          }
          cachedEntry.updatedAt = Date.now();
          cachedEntry.progress = 1;
          cacheManifest.primaryHash = reqHash.toLowerCase();
          cacheManifest.primaryKey = makeCacheKey(reqHash, cachedEntry.fileIdx || 0);
          enforceCachePolicy(reqHash, cacheManifest.preloadHash);
          triggerAutoRemuxIfNeeded(reqHash, cachedEntry.fileIdx || 0, cachedEntry.localPath, cachedEntry.name);
          const remuxReady = Boolean(cachedEntry.remuxReady && cachedEntry.remuxMp4Path && fs.existsSync(cachedEntry.remuxMp4Path));
          return {
            ok: true,
            infoHash: reqHash,
            fileIdx: cachedEntry.fileIdx || 0,
            name: cachedEntry.name || path.basename(cachedEntry.localPath),
            length: cachedEntry.length || fs.statSync(cachedEntry.localPath).size,
            progress: 1,
            diskComplete: true,
            remuxReady,
            remuxAudioIdx: Number.isInteger(cachedEntry.remuxAudioIdx) ? cachedEntry.remuxAudioIdx : null,
            remuxAudioLang: cachedEntry.remuxAudioLang || null,
            remuxAudioCount: Number.isInteger(cachedEntry.remuxAudioCount) ? cachedEntry.remuxAudioCount : null,
            videoHash: cachedEntry.videoHash || computeOsdbHashFromDiskFile(cachedEntry.localPath) || null,
            externalSubs: Array.isArray(cachedEntry.externalSubs) ? cachedEntry.externalSubs : [],
            ffmpeg: !!ffmpegPath
          };
        }
      }
    }

    const c = getClient();

    let torrent = findExistingTorrent(c, magnet);

    // Pausa ou liberta outros torrents ativos sem NUNCA destruir os ficheiros em disco dos episódios em cache!
    for (const t of [...c.torrents]) {
      const th = t.infoHash ? t.infoHash.toLowerCase() : '';
      if (t !== torrent && th !== cacheManifest.preloadHash) {
        try {
          if (hasAnyCacheForHash(th)) t.destroy({ destroyStore: false });
          else t.destroy({ destroyStore: true });
        } catch (e) {}
      }
    }

    const { target, announce } = buildCleanInput(magnet);
    const hash = extractInfoHash(magnet);
    const torrentStorageDir = getTorrentDir(hash);

    if (!torrent) {
      let fastBuf = hash ? torrentBufCache.get(hash) : null;
      if (!fastBuf && hash) {
        const cacheProm = fetchCachedTorrentBuffer(hash, 5000, onRequestTorrentBuf);
        fastBuf = await Promise.race([
          cacheProm,
          new Promise(r => setTimeout(() => r(null), 1100))
        ]);
      }
      torrent = c.add(fastBuf || target, { path: torrentStorageDir, announce, deselect: true, strategy: 'sequential', uploads: 8, storeCacheSlots: 2 });
      if (fastBuf && torrent) torrent._msCreatedFromBuf = true;
    } else if (torrent.paused && typeof torrent.resume === 'function') {
      try { torrent.resume(); } catch (e) { console.warn('[torrent] resume falhou:', e && e.message ? e.message : e); }
    }

    attachWireMetadataHelper(torrent, c, hash);

    let winMagnet = typeof magnet === 'string' ? magnet : '';
    const altMagByHash = new Map();
    const startTs = Date.now();
    let switchedToAlt = false;
    const hasAlts = Array.isArray(altMagnets) && altMagnets.length > 0;
    const cachedAlready = Boolean(hash && getCacheEntry(hash, fileIdx, season, episode, meta.imdbId)?.completed);
    const waitDelayMs = Math.max(50, Number(meta && meta._altDelayMs) || Number(altDelayMs) || 4500);
    const needsPeerRace = !torrent.ready || (!cachedAlready && hasAlts && (torrent.numPeers || 0) === 0);
    if (needsPeerRace) {
      const startedAt = Date.now();
      let altsLaunched = false;
      const altHashes = [];

      await new Promise((resolve, reject) => {
        const primaryTorrent = torrent;
        let settled = false;
        const cleanupLosers = (winner) => {
          if (hash) activeAltMap.delete(hash);
          for (const t of [...c.torrents]) {
            const th = t.infoHash ? t.infoHash.toLowerCase() : '';
            if (t !== winner && th !== cacheManifest.preloadHash) {
              try {
                if (hasAnyCacheForHash(th)) t.destroy({ destroyStore: false });
                else t.destroy({ destroyStore: true });
              } catch (e) {}
            }
          }
        };
        const onReady = () => {
          if ((primaryTorrent.numPeers || 0) > 0 || !hasAlts || cachedAlready) {
            finish(null, primaryTorrent);
          }
        };
        const onError = (e) => {
          finish(e || new Error('Erro no torrent.'));
        };
        const finish = (err, winner) => {
          if (settled) return;
          settled = true;
          clearInterval(check);
          clearTimeout(to);
          try { if (typeof primaryTorrent.removeListener === 'function') primaryTorrent.removeListener('ready', onReady); } catch (e) { console.warn('[torrent] removeListener ready falhou:', e && e.message ? e.message : e); }
          try { if (typeof primaryTorrent.removeListener === 'function') primaryTorrent.removeListener('error', onError); } catch (e) { console.warn('[torrent] removeListener error falhou:', e && e.message ? e.message : e); }
          if (err) {
            if (hash) activeAltMap.delete(hash);
            return reject(err);
          }
          if (winner) torrent = winner;
          cleanupLosers(torrent);
          resolve();
        };
        const check = setInterval(() => {
          const curPrimary = hash ? findExistingTorrent(c, hash) : primaryTorrent;
          const cachedOk = hash && getCacheEntry(hash, fileIdx, season, episode, meta.imdbId)?.completed;
          const primPeers = curPrimary ? (curPrimary.numPeers || 0) : 0;
          const primSpeed = curPrimary ? (curPrimary.downloadSpeed || 0) : 0;
          if (curPrimary && curPrimary.ready && (primPeers > 0 || cachedOk || !hasAlts)) {
            return finish(null, curPrimary);
          }
          if (!cachedOk && !altsLaunched && hasAlts && Date.now() - startedAt >= waitDelayMs && (!curPrimary || primPeers === 0)) {
            altsLaunched = true;
            (altMagnets || []).slice(0, 2).forEach(altMag => {
              const ah = extractInfoHash(altMag);
              if (!ah || ah === hash || findExistingTorrent(c, ah)) return;
              // NUNCA lança como alt um torrent que pertença a outra série guardada na cache!
              const existingAltEntry = getCacheEntry(ah);
              if (existingAltEntry && existingAltEntry.imdbId && meta.imdbId && existingAltEntry.imdbId !== meta.imdbId) {
                return;
              }
              altHashes.push(ah);
              altMagByHash.set(ah, altMag);
              if (hash) activeAltMap.set(hash, altHashes);
              const { target: aTarget, announce: aAnn } = buildCleanInput(altMag);
              const cachedAlt = torrentBufCache.get(ah);
              const at = c.add(cachedAlt || aTarget, { path: getTorrentDir(ah), announce: aAnn, deselect: true, strategy: 'sequential', uploads: 8, storeCacheSlots: 2 });
              attachWireMetadataHelper(at, c, ah);
            });
          }
          for (const ah of altHashes) {
            const at = findExistingTorrent(c, ah);
            if (at && at.ready && (at.numPeers || 0) > 0) {
              const primaryHealthy = Boolean(curPrimary && curPrimary.ready && primPeers > 0);
              if (primPeers > 0 && (primaryHealthy || (at.numPeers || 0) <= primPeers)) continue;
              const candFile = pickFile(at, undefined, season, episode);
              if (!candFile) continue;
              if (Number.isInteger(season) && Number.isInteger(episode) && fileHasConflictingEpisode(candFile.path || candFile.name, season, episode)) {
                continue;
              }
              fileIdx = undefined;
              switchedToAlt = true;
              if (altMagByHash.has(ah)) winMagnet = altMagByHash.get(ah);
              else winMagnet = `magnet:?xt=urn:btih:${ah}`;
              return finish(null, at);
            }
          }
          if (curPrimary && curPrimary.ready && (primPeers > 0 || (Date.now() - startedAt) >= Math.max(waitDelayMs + 7500, 12000))) {
            return finish(null, curPrimary);
          }
        }, 120);
        const rawMetaTo = Number(meta && meta.metaTimeoutMs);
        const metaTimeoutMs = Number.isFinite(rawMetaTo) && rawMetaTo > 0
          ? Math.min(60000, Math.max(5000, Math.round(rawMetaTo)))
          : 20000;
        const to = setTimeout(() => {
          finish(new Error('Esta fonte não enviou metadados a tempo — a tentar outra fonte.'));
        }, metaTimeoutMs);
        if (typeof primaryTorrent.once === 'function') {
          primaryTorrent.once('ready', onReady);
          primaryTorrent.once('error', onError);
        }
      });
    }

    const file = pickFile(torrent, fileIdx, season, episode);
    if (!file) throw new Error('O torrent não tem ficheiros de vídeo.');
    if (file.length > MAX_VIDEO_FILE_BYTES) throw new Error('Ficheiro excede o limite de segurança de 35 GB.');
    const idx = torrent.files.indexOf(file);
    const externalSubs = collectMatchingExternalSubs(torrent, file, season, episode);
    const allowedSubIdxs = new Set(externalSubs.map(s => s.fileIdx));

    torrent._selectedFileIdx = idx;
    torrent._fullFileSelectedKey = null;
    if (Array.isArray(torrent._selections)) torrent._selections.length = 0;
    if (Array.isArray(torrent._critical)) torrent._critical.fill(false);
    selectOnlyFile(torrent, file, 1, allowedSubIdxs);

    const winHash = torrent.infoHash.toLowerCase();
    const resolvedWinMagnet = (winMagnet && typeof winMagnet === 'string' && winMagnet.trim())
      ? winMagnet.trim()
      : `magnet:?xt=urn:btih:${winHash}`;
    cacheManifest.primaryHash = winHash;
    cacheManifest.primaryKey = makeCacheKey(winHash, idx);
    registerCacheWatchers(torrent, file, idx, { ...meta, season, episode, magnet: resolvedWinMagnet });
    enforceCachePolicy(winHash, cacheManifest.preloadHash === winHash ? null : cacheManifest.preloadHash, { imdbId: meta && meta.imdbId ? meta.imdbId : '' });
    releaseDownloadThrottle(torrent);

    prioritizeFilePieces(torrent, file, 0, 16 * 1024 * 1024);
    kickTorrentWires(torrent);

    const elapsedStartMs = Date.now() - startTs;
    if (switchedToAlt || elapsedStartMs > 2500) {
      try { pushLog(`[start] hash8=${winHash.slice(0, 8)} ms=${elapsedStartMs} peers=${torrent.numPeers || 0} via=${switchedToAlt ? 'alt' : 'primary'}`); } catch (_) {}
    }
    const entry = getCacheEntry(winHash, idx, season, episode, meta.imdbId) || {};
    if ((file.progress || 0) >= 0.9) {
      computeFileVideoHash(winHash, idx, 6000).catch(() => {});
    } else {
      setTimeout(() => { computeFileVideoHash(winHash, idx, 6000).catch(() => {}); }, 15000).unref?.();
    }
    return {
      ok: true,
      infoHash: torrent.infoHash,
      fileIdx: idx,
      name: file.name,
      length: file.length,
      progress: +(file.progress || entry.progress || 0).toFixed(4),
      remuxReady: Boolean(entry.remuxReady && entry.remuxMp4Path && fs.existsSync(entry.remuxMp4Path)),
      remuxAudioIdx: Number.isInteger(entry.remuxAudioIdx) ? entry.remuxAudioIdx : null,
      remuxAudioLang: entry.remuxAudioLang || null,
      remuxAudioCount: Number.isInteger(entry.remuxAudioCount) ? entry.remuxAudioCount : null,
      videoHash: videoHashCache[makeCacheKey(winHash, idx)] || entry.videoHash || null,
      externalSubs,
      ffmpeg: !!ffmpegPath
    };
  }

  function releaseDownloadThrottle(t) {
    if (!t) return;
    t._msPaused = false;
    try { if (typeof t.throttleDownload === 'function') t.throttleDownload(-1); } catch (e) { console.warn('[preload] releaseDownloadThrottle falhou:', e && e.message ? e.message : e); }
  }

  function getPrimaryFileProgress(prim) {
    const pKey = cacheManifest && cacheManifest.primaryKey;
    if (pKey && cacheManifest.items && cacheManifest.items[pKey] && cacheManifest.items[pKey].completed) {
      return 1;
    }
    if (!prim) return 1;
    let pIdx = Number.isInteger(prim._selectedFileIdx) && prim._selectedFileIdx >= 0 ? prim._selectedFileIdx : -1;
    if (pIdx < 0 && typeof pKey === 'string' && pKey.includes(':')) {
      const parsed = parseInt(pKey.split(':')[1], 10);
      if (Number.isInteger(parsed) && parsed >= 0) pIdx = parsed;
    }
    if (pIdx >= 0 && Array.isArray(prim.files) && prim.files[pIdx]) {
      return Number(prim.files[pIdx].progress) || 0;
    }
    return Number(prim.progress) || 0;
  }

  function releasePreloadThrottleIfPrimaryDone(completedHash, completedFileIdx) {
    const pHash = cacheManifest && cacheManifest.preloadHash;
    if (!pHash) return false;
    if (completedHash && cacheManifest.primaryHash && String(completedHash).toLowerCase() !== cacheManifest.primaryHash) {
      return false;
    }
    if (Number.isInteger(completedFileIdx) && cacheManifest.primaryKey) {
      const expectedKey = makeCacheKey(cacheManifest.primaryHash || completedHash, completedFileIdx);
      if (expectedKey !== cacheManifest.primaryKey) return false;
    }
    const preloadEntry = getCacheEntry(pHash);
    if (preloadEntry && preloadEntry.completed && !preloadEntry.remuxReady && preloadEntry.localPath) {
      try { triggerAutoRemuxIfNeeded(pHash, preloadEntry.fileIdx || 0, preloadEntry.localPath, preloadEntry.name); } catch (e) { console.warn('[preload] triggerAutoRemuxIfNeeded falhou:', e && e.message ? e.message : e); }
    }
    const activeClient = typeof getExistingClient === 'function' ? getExistingClient() : null;
    if (!activeClient || !Array.isArray(activeClient.torrents)) return false;
    const preloadT = activeClient.torrents.find(t => t && t.infoHash && t.infoHash.toLowerCase() === pHash);
    if (!preloadT) return false;
    if (hasActiveNativeStream() && typeof preloadT.throttleDownload === 'function') {
      try { preloadT.throttleDownload(getBatteryMode() ? 2000 * 1024 : 4500 * 1024); } catch (e) { console.warn('[preload] manter throttle térmico falhou:', e && e.message ? e.message : e); }
    } else {
      releaseDownloadThrottle(preloadT);
    }
    return true;
  }

  async function preloadTorrent(magnet, fileIdx, season, episode, meta = {}) {
    const hash = extractInfoHash(magnet);
    if (!hash) return { ok: false };
    const h = hash.toLowerCase();
    cacheManifest.preloadHash = h;
    saveCacheManifest();

    // Se o episódio já estiver 100% em cache no disco, não precisa de reiniciar o download
    const existingCache = getCacheEntry(h, fileIdx, season, episode, meta.imdbId);
    if (existingCache && existingCache.completed && isDiskFileTrulyComplete(existingCache.localPath, existingCache.length, null, existingCache.completed)) {
      if (meta.fullPreload) existingCache.explicitCache = true;
      existingCache.updatedAt = Date.now();
      saveCacheManifest();
      return {
        ok: true,
        infoHash: h,
        fileIdx: existingCache.fileIdx || 0,
        name: existingCache.name,
        length: existingCache.length,
        cached: true
      };
    }


    const c = getClient();
    let torrent = findExistingTorrent(c, magnet);
    const alreadyActive = Boolean(torrent);
    if (!torrent) {
      if (c.torrents.length >= MAX_CACHED_EPISODES) {
        for (const t of [...c.torrents]) {
          const th = t.infoHash ? t.infoHash.toLowerCase() : '';
          if (th !== cacheManifest.primaryHash && th !== h) {
            try {
              if (hasAnyCacheForHash(th)) t.destroy({ destroyStore: false });
              else t.destroy({ destroyStore: true });
            } catch (e) {}
          }
        }
      }
      const { target, announce } = buildCleanInput(magnet);
      let fastBuf = torrentBufCache.get(h);
      if (!fastBuf) {
        fastBuf = await Promise.race([
          fetchCachedTorrentBuffer(h, 4000, onRequestTorrentBuf),
          new Promise(r => setTimeout(() => r(null), 900))
        ]);
      }
      torrent = c.add(fastBuf || target, { path: getTorrentDir(h), announce, deselect: true, strategy: 'sequential', uploads: 2, storeCacheSlots: 2 });
    }
    attachWireMetadataHelper(torrent, c, h);
    if (!torrent.ready) {
      await new Promise((resolve, reject) => {
        const primaryPreload = torrent;
        let settled = false;
        const onReady = () => finish(null, primaryPreload);
        const onError = (e) => finish(e || new Error('Erro no preload.'));
        const finish = (err, winner) => {
          if (settled) return;
          settled = true;
          clearInterval(check);
          clearTimeout(to);
          try { if (typeof primaryPreload.removeListener === 'function') primaryPreload.removeListener('ready', onReady); } catch (e) { console.warn('[preload] removeListener ready falhou:', e && e.message ? e.message : e); }
          try { if (typeof primaryPreload.removeListener === 'function') primaryPreload.removeListener('error', onError); } catch (e) { console.warn('[preload] removeListener error falhou:', e && e.message ? e.message : e); }
          if (err) return reject(err);
          if (winner) torrent = winner;
          resolve();
        };
        const check = setInterval(() => {
          const cur = findExistingTorrent(c, h) || primaryPreload;
          if (cur && cur.ready) finish(null, cur);
        }, 150);
        const to = setTimeout(() => finish(new Error('timeout')), 35000);
        primaryPreload.once('ready', onReady);
        primaryPreload.once('error', onError);
      });
    }
    const file = pickFile(torrent, fileIdx, season, episode);
    if (!file || file.length > MAX_VIDEO_FILE_BYTES) return { ok: false };
    const idx = torrent.files.indexOf(file);
    const allowFull = true;
    try {
      // Sem limites de velocidade: limpa a seleção global [0..fim] do pack e descarrega apenas este episódio.
      if (!alreadyActive) {
        if (Array.isArray(torrent._selections)) torrent._selections.length = 0;
        if (Array.isArray(torrent._critical)) torrent._critical.fill(false);
      }
      const isSamePrimaryPack = Boolean(cacheManifest.primaryHash && cacheManifest.primaryHash === h);
      const nativeActive = Boolean(hasActiveNativeStream());
      const onBattery = Boolean(getBatteryMode());
      const prim = cacheManifest.primaryHash
        ? c.torrents.find(t => t.infoHash && t.infoHash.toLowerCase() === cacheManifest.primaryHash)
        : null;
      const primaryIncomplete = Boolean(prim && getPrimaryFileProgress(prim) < 0.99);
      if (primaryIncomplete && !isSamePrimaryPack && typeof torrent.throttleDownload === 'function') {
        try { torrent.throttleDownload(1500 * 1024); } catch (e) { console.warn('[preload] throttle 1.5MB/s falhou:', e && e.message ? e.message : e); }
      } else if (primaryIncomplete && isSamePrimaryPack) {
        // Mesmo Season Pack que o primário (<99%): não estrangula a velocidade do episódio atual
      } else if (!primaryIncomplete && nativeActive && typeof torrent.throttleDownload === 'function') {
        try { torrent.throttleDownload(onBattery ? 2000 * 1024 : 4500 * 1024); } catch (e) { console.warn('[preload] throttle térmico falhou:', e && e.message ? e.message : e); }
      } else {
        releaseDownloadThrottle(torrent);
      }
      if (alreadyActive && cacheManifest.primaryHash === h && getPrimaryFileProgress(torrent) < 0.99) {
        if (typeof file._startPiece === 'number' && typeof file._endPiece === 'number') {
          try { torrent.select(file._startPiece, file._endPiece, 0, false); } catch (e) { console.warn('[preload] select de peças falhou:', e && e.message ? e.message : e); }
        } else if (typeof file.select === 'function') {
          try { file.select(0); } catch (e) { console.warn('[preload] file.select(0) falhou:', e && e.message ? e.message : e); }
        }
      } else {
        selectOnlyFile(torrent, file, 0);
      }
      registerCacheWatchers(torrent, file, idx, { ...meta, explicitCache: true, season, episode, magnet });
      enforceCachePolicy(cacheManifest.primaryHash || h, h, { asyncDisk: true });
      kickTorrentWires(torrent);
    } catch (e) {
      console.warn('[preload] erro:', e && e.message ? e.message : e);
    }
    return { ok: true, infoHash: torrent.infoHash, fileIdx: idx, name: file.name, length: file.length, headOnly: !allowFull };
  }

  return { startTorrent, releaseDownloadThrottle, releasePreloadThrottleIfPrimaryDone, getPrimaryFileProgress, preloadTorrent };
}

module.exports = { createTorrentLifecycle };
