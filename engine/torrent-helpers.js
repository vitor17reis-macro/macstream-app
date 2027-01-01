'use strict';

// ============================================================================
// MacStream Engine — Helpers de Torrents (seleção, legendas, peças, read-ahead & metadados)
// Extraído de engine.js na v6.3 para modularidade e testabilidade direta
// ============================================================================

function createTorrentHelpers(deps = {}) {
  const path = deps.path || require('path');
  const VIDEO_RE = deps.VIDEO_RE || /\.(mp4|m4v|webm|mov|mkv|avi|ogv|ts|m2ts)$/i;
  const SUB_FILE_RE = deps.SUB_FILE_RE || /\.(srt|vtt|ass|ssa)$/i;
  const TRACKERS = Array.isArray(deps.TRACKERS) ? deps.TRACKERS : [];
  const fileHasConflictingEpisode = deps.fileHasConflictingEpisode || (() => false);
  const fileMatchesEpisode = deps.fileMatchesEpisode || (() => false);
  const extractInfoHash = deps.extractInfoHash || (() => null);
  const isValidTorrentBuffer = deps.isValidTorrentBuffer || (() => false);
  const notifyTorrentBufWaiters = deps.notifyTorrentBufWaiters || (() => {});
  const fetchCachedTorrentBuffer = deps.fetchCachedTorrentBuffer || (async () => null);
  const getTorrentDir = deps.getTorrentDir || ((h) => h);
  const getCacheManifest = typeof deps.getCacheManifest === 'function'
    ? deps.getCacheManifest
    : () => (deps.cacheManifest || { items: {}, primaryHash: null });
  const onRequestTorrentBuf = deps.onRequestTorrentBuf || null;
  const activePumps = deps.activePumps instanceof Map ? deps.activePumps : new Map();

  function pickFile(torrent, idx, season, episode) {
    if (!torrent || !Array.isArray(torrent.files) || torrent.files.length === 0) return null;
    const vids = torrent.files.filter(f => VIDEO_RE.test(f.name) && !/\bsample\b/i.test(f.name));
    const allVids = vids.length ? vids : torrent.files.filter(f => VIDEO_RE.test(f.name));
    const pool = allVids.length ? allVids : torrent.files;

    // Se temos temporada e episódio pedidos num torrent com vários ficheiros, valida se idx corresponde ao episódio certo!
    if (Number.isInteger(season) && Number.isInteger(episode) && pool.length > 1) {
      if (Number.isInteger(idx) && torrent.files[idx] && VIDEO_RE.test(torrent.files[idx].name)) {
        const cand = torrent.files[idx];
        if (!fileHasConflictingEpisode(cand.path || cand.name, season, episode)) {
          return cand;
        }
      }
      const matchEp = pool.find(f => fileMatchesEpisode(f.path || f.name, season, episode));
      if (matchEp) return matchEp;
    }

    if (Number.isInteger(idx) && torrent.files[idx] && VIDEO_RE.test(torrent.files[idx].name)) {
      return torrent.files[idx];
    }
    return pool.reduce((a, b) => (a.length > b.length ? a : b), pool[0]);
  }

  function collectMatchingExternalSubs(torrent, videoFile, season, episode) {
    if (!torrent || !Array.isArray(torrent.files)) return [];
    const vidStem = videoFile ? path.basename(videoFile.name, path.extname(videoFile.name)).toLowerCase() : '';
    const candidates = [];
    torrent.files.forEach((f, i) => {
      if (!SUB_FILE_RE.test(f.name) || f.length <= 50 || f.length >= 2 * 1024 * 1024) return;
      const fullRef = f.path || f.name;
      // NUNCA carrega legendas de outros episódios (ex: S01E01.srt quando se vê S01E02)
      if (Number.isInteger(season) && Number.isInteger(episode) && fileHasConflictingEpisode(fullRef, season, episode)) {
        return;
      }
      let score = 0;
      if (Number.isInteger(season) && Number.isInteger(episode) && fileMatchesEpisode(fullRef, season, episode)) score += 10;
      if (vidStem && f.name.toLowerCase().includes(vidStem)) score += 8;
      if (/por|portug|pt[-_.]?(?:pt|br)|pob/i.test(fullRef)) score += 5;
      candidates.push({ fileIdx: i, name: f.name, length: f.length, score });
    });
    candidates.sort((a, b) => b.score - a.score);
    return candidates.map(({ fileIdx, name, length }) => ({ fileIdx, name, length }));
  }

  function clearTorrentSelections(torrent) {
    if (!torrent) return;
    if (Array.isArray(torrent._selections)) torrent._selections.length = 0;
    if (Array.isArray(torrent._critical)) torrent._critical.fill(false);
    try {
      if (typeof torrent.deselect === 'function' && torrent.pieces && torrent.pieces.length > 0) {
        torrent.deselect(0, torrent.pieces.length - 1, false);
      }
    } catch (e) {
      console.warn('[torrent-helpers] falha em clearTorrentSelections:', e && e.message ? e.message : e);
    }
  }

  function prioritizeFilePieces(torrent, file, byteOffset = 0, windowBytes = 16 * 1024 * 1024) {
    if (!torrent || !file || !torrent.pieces) return;
    try {
      const per = torrent.pieceLength || 262144;
      const fStart = Number.isInteger(file._startPiece) ? file._startPiece : Math.floor((file.offset || 0) / per);
      const fEnd = Number.isInteger(file._endPiece) ? file._endPiece : Math.floor(((file.offset || 0) + file.length - 1) / per);
      const pCur = Math.max(fStart, Math.min(fEnd, Math.floor(((file.offset || 0) + Math.max(0, byteOffset)) / per)));
      torrent._activeReadOffset = Math.max(0, byteOffset);

      let firstMissing = pCur;
      while (firstMissing <= fEnd && torrent.bitfield && torrent.bitfield.get(firstMissing)) {
        firstMissing++;
      }
      if (firstMissing > fEnd) return;

      // Regra única: o episódio inteiro fica selecionado (todos os peers trabalham em paralelo)
      // e as peças junto ao cursor de leitura são marcadas como críticas (pedidas primeiro).
      const manifest = getCacheManifest();
      const isPrimary = !manifest.primaryHash || (torrent.infoHash && torrent.infoHash.toLowerCase() === manifest.primaryHash);
      const rangeKey = `${fStart}:${fEnd}`;
      if (torrent._fullFileSelectedKey !== rangeKey) {
        torrent._fullFileSelectedKey = rangeKey;
        try {
          torrent.select(fStart, fEnd, isPrimary ? 1 : 0, false);
        } catch (e) {
          console.warn('[torrent-helpers] falha em torrent.select:', e && e.message ? e.message : e);
        }
      }

      if (Array.isArray(torrent._critical)) torrent._critical.fill(false);
      const effectiveWindow = Math.max(512 * 1024, Number(windowBytes) || 16 * 1024 * 1024);
      const critCount = Math.max(2, Math.min(24, Math.ceil(effectiveWindow / per)));
      try {
        torrent.critical(firstMissing, Math.min(fEnd, firstMissing + critCount - 1));
      } catch (e) {
        console.warn('[torrent-helpers] falha em torrent.critical:', e && e.message ? e.message : e);
      }
      if (/\.(mp4|m4v|mov|mkv)$/i.test(file.name || '')) {
        const tailPieces = Math.max(1, Math.min(4, Math.ceil((1024 * 1024) / per)));
        const tailStart = Math.max(fStart, fEnd - tailPieces + 1);
        let tailMissing = byteOffset === 0;
        if (!tailMissing) {
          if (!torrent.bitfield) {
            tailMissing = true;
          } else {
            for (let tp = tailStart; tp <= fEnd; tp++) {
              if (!torrent.bitfield.get(tp)) { tailMissing = true; break; }
            }
          }
        }
        if (tailMissing) {
          try {
            torrent.critical(tailStart, fEnd);
          } catch (e) {
            console.warn('[torrent-helpers] falha em torrent.critical(moov/cues):', e && e.message ? e.message : e);
          }
        }
      }

      // Avança automaticamente a cabeça prioritária (sem desselecionar o resto do episódio!)
      if (isPrimary && !torrent._msSlidingHooked && typeof torrent.on === 'function') {
        torrent._msSlidingHooked = true;
        let lastSlideAt = 0;
        torrent.on('download', () => {
          const now = Date.now();
          if (now - lastSlideAt < 400) return;
          lastSlideAt = now;
          const activeFile = torrent.files && torrent.files[torrent._selectedFileIdx || 0];
          if (activeFile) prioritizeFilePieces(torrent, activeFile, torrent._activeReadOffset || 0, 16 * 1024 * 1024);
        });
      }
    } catch (e) {
      console.warn('[torrent-helpers] falha em prioritizeFilePieces:', e && e.message ? e.message : e);
    }
  }

  function startReadAheadPump(infoHash, file, startByte = 0, spanBytes = 16 * 1024 * 1024) {
    if (!file) return;
    const pumpKey = `${infoHash}:${startByte > 0 ? 'seek' : 'head'}`;
    if (activePumps.has(pumpKey)) {
      const prev = activePumps.get(pumpKey);
      try {
        if (prev && typeof prev._msCleanup === 'function') prev._msCleanup();
        else if (prev) prev.destroy();
      } catch (e) { console.warn('[torrent-helpers] limpar read-ahead pump anterior falhou:', e && e.message ? e.message : e); }
      activePumps.delete(pumpKey);
    }
    try {
      const sByte = Math.max(0, Math.min(file.length - 1, startByte));
      const endByte = Math.min(file.length - 1, sByte + spanBytes);
      if (endByte <= sByte) return;
      const sHead = file.createReadStream({ start: sByte, end: endByte });
      let cleaned = false;
      let to = null;
      const clean = () => {
        if (cleaned) return;
        cleaned = true;
        if (to) { clearTimeout(to); to = null; }
        if (activePumps.get(pumpKey) === sHead) activePumps.delete(pumpKey);
        try { sHead.destroy(); } catch (e) { console.warn('[torrent-helpers] destroy sHead falhou:', e && e.message ? e.message : e); }
      };
      sHead._msCleanup = clean;
      activePumps.set(pumpKey, sHead);
      sHead.on('data', () => {});
      sHead.on('end', clean);
      sHead.on('error', clean);
      to = setTimeout(clean, 30000);
      if (typeof to.unref === 'function') to.unref();
    } catch (e) {
      console.warn('[engine] falha em startReadAheadPump:', e && e.message ? e.message : e);
    }
  }

  function findExistingTorrent(c, magnetOrBuf) {
    if (!c) return null;
    const hash = extractInfoHash(magnetOrBuf);
    if (hash && Array.isArray(c.torrents)) {
      const byHash = c.torrents.find(t => t && t.infoHash && t.infoHash.toLowerCase() === hash);
      if (byHash) return byHash;
    }
    try {
      const got = typeof c.get === 'function' ? c.get(magnetOrBuf) : null;
      if (got && typeof got.then !== 'function') return got;
    } catch (e) {
      console.warn('[torrent-helpers] falha em client.get:', e && e.message ? e.message : e);
    }
    return null;
  }

  function kickTorrentWires(t) {
    if (!t) return;
    try {
      if (t.paused && typeof t.resume === 'function') t.resume();
      (t.wires || []).forEach(w => {
        try { w.interested(); } catch (e) { console.warn('[torrent-helpers] wire.interested falhou:', e && e.message ? e.message : e); }
      });
      if (typeof t._update === 'function') t._update();
    } catch (e) {
      console.warn('[torrent-helpers] falha em kickTorrentWires:', e && e.message ? e.message : e);
    }
  }

  function injectMetadataIntoTorrent(c, hash, buf) {
    if (!hash || !isValidTorrentBuffer(buf)) return false;
    notifyTorrentBufWaiters(hash, buf);
    if (!c) return true;
    const t = findExistingTorrent(c, hash);
    if (!t || t.ready || t._msCreatedFromBuf || t._msMetaInjected || (Array.isArray(t.files) && t.files.length > 0)) {
      return Boolean(t && (t.ready || (Array.isArray(t.files) && t.files.length > 0)));
    }
    t._msMetaInjected = true;
    const savedPeers = [];
    try {
      (t.wires || []).forEach(w => {
        if (w && w.remoteAddress && w.remotePort) savedPeers.push(`${w.remoteAddress}:${w.remotePort}`);
      });
    } catch (e) {
      console.warn('[torrent-helpers] falha ao recolher peers:', e && e.message ? e.message : e);
    }
    const savedAnnounce = Array.from(new Set([...(Array.isArray(t.announce) ? t.announce : []), ...TRACKERS]));
    const tPath = t.path || getTorrentDir(hash);
    let calledOnMeta = false;
    try {
      if (typeof t._onMetadata === 'function') {
        calledOnMeta = true;
        t._onMetadata(buf);
        t.once('ready', () => kickTorrentWires(t));
        if (t.ready) {
          kickTorrentWires(t);
          return true;
        }
      }
    } catch (e) {
      calledOnMeta = false;
      console.warn('[torrent-helpers] falha em _onMetadata:', e && e.message ? e.message : e);
    }
    const fallbackDelay = calledOnMeta ? 2500 : 180;
    const fbTimer = setTimeout(() => {
      try {
        const cur = findExistingTorrent(c, hash);
        // Nunca destrói um torrent que já está pronto ou já carregou ficheiros (ex.: pack grande a inicializar _verifyPieces)
        if (!cur || cur.destroyed || cur.ready || cur._msCreatedFromBuf || (Array.isArray(cur.files) && cur.files.length > 0)) {
          return;
        }
        try { cur.destroy({ destroyStore: false }); } catch (e) { console.warn('[torrent-helpers] destroy torrent pré-injeção falhou:', e && e.message ? e.message : e); }
        const nt = c.add(buf, { path: tPath, announce: savedAnnounce, deselect: true, strategy: 'sequential', uploads: 8, storeCacheSlots: 2 });
        nt._msCreatedFromBuf = true;
        attachWireMetadataHelper(nt, c, hash);
        savedPeers.forEach(addr => { try { nt.addPeer(addr); } catch (e) { console.warn('[torrent-helpers] restaurar peer após injeção falhou:', e && e.message ? e.message : e); } });
        nt.once('ready', () => kickTorrentWires(nt));
      } catch (e) {
        console.warn('[torrent-helpers] falha no fallback de injeção de metadados:', e && e.message ? e.message : e);
      }
    }, fallbackDelay);
    if (typeof fbTimer.unref === 'function') fbTimer.unref();
    return true;
  }

  function attachWireMetadataHelper(t, c, hash) {
    if (!t || t._msHooked) return;
    t._msHooked = true;
    const alreadyHasMeta = Boolean(t.ready || t._msCreatedFromBuf || (Array.isArray(t.files) && t.files.length > 0));
    if (hash && !alreadyHasMeta) {
      fetchCachedTorrentBuffer(hash, 5000, onRequestTorrentBuf).then((buf) => {
        if (buf && !t.ready && !t.destroyed && !t._msCreatedFromBuf && !(Array.isArray(t.files) && t.files.length > 0)) {
          injectMetadataIntoTorrent(c, hash, buf);
        }
      }).catch(() => {});
    }
    t.on('wire', (wire) => {
      try {
        if (typeof wire.setTimeout === 'function') wire.setTimeout(10000);
        if (t.ready) {
          wire.interested();
          if (typeof t._updateWire === 'function') t._updateWire(wire);
        } else if (wire.ut_metadata && typeof wire.ut_metadata.fetch === 'function') {
          wire.ut_metadata.fetch();
        }
      } catch (e) {
        console.warn('[torrent-helpers] falha no hook de wire:', e && e.message ? e.message : e);
      }
    });
  }

  return {
    activePumps,
    pickFile,
    collectMatchingExternalSubs,
    clearTorrentSelections,
    prioritizeFilePieces,
    startReadAheadPump,
    findExistingTorrent,
    kickTorrentWires,
    injectMetadataIntoTorrent,
    attachWireMetadataHelper
  };
}

module.exports = { createTorrentHelpers };
