'use strict';

const fs = require('fs');

/**
 * Helpers de manifesto de cache em disco, deteção de ficheiros completos e espaço livre.
 */
function createCacheHelpers({ dlDir, cacheStatePath, cacheManifest, fileHasConflictingEpisode }) {
  function getDiskFreeBytes(targetDir = dlDir) {
    if (process.env.MS_TEST_FREE_BYTES && /^\d+$/.test(process.env.MS_TEST_FREE_BYTES)) {
      return Number(process.env.MS_TEST_FREE_BYTES);
    }
    try {
      if (typeof fs.statfsSync === 'function') {
        const st = fs.statfsSync(targetDir);
        if (st && Number.isFinite(st.bavail) && Number.isFinite(st.bsize)) {
          return Number(st.bavail) * Number(st.bsize);
        }
      }
    } catch (e) {
      if (e && e.code !== 'ENOENT') console.warn('[cache] falha ao ler espaço em disco:', e.message || e);
    }
    return null;
  }

  function makeCacheKey(hash, idx) {
    const h = String(hash || '').toLowerCase();
    const i = Number.isInteger(idx) && idx >= 0 ? idx : 0;
    return `${h}:${i}`;
  }

  function isDiskFileTrulyComplete(localPath, expectedLength, torrentFile, prevCompleted) {
    if (!localPath || !fs.existsSync(localPath)) return false;
    try {
      const st = fs.statSync(localPath);
      const minSize = Math.max(1024, (expectedLength || 1024) * 0.98);
      if (st.size < minSize) return false;
      const confirmedComplete = Boolean(prevCompleted === true || (torrentFile && typeof torrentFile.progress === 'number' && torrentFile.progress >= 0.995));
      if (!confirmedComplete && typeof st.blocks === 'number' && st.blocks > 0 && st.size > 2 * 1024 * 1024) {
        const allocatedBytes = st.blocks * 512;
        if (allocatedBytes < st.size * 0.90) return false;
      }
      if (torrentFile && typeof torrentFile.progress === 'number' && torrentFile.progress < 0.995 && !prevCompleted) {
        return false;
      }
      if (!torrentFile && prevCompleted === false) {
        return false;
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function getCacheEntry(hash, idx, season, episode, imdbId) {
    if (!hash) return null;
    const h = String(hash).toLowerCase();
    const hasIdx = Number.isInteger(idx) && idx >= 0;
    const hasEp = Number.isInteger(season) && Number.isInteger(episode);
    const epMatches = (e) => {
      if (!e) return false;
      if (imdbId && e.imdbId && e.imdbId !== imdbId) return false;
      if (hasEp && e.season != null && e.episode != null) {
        if (Number(e.season) !== Number(season) || Number(e.episode) !== Number(episode)) return false;
      }
      if (hasEp && (e.name || e.localPath) && fileHasConflictingEpisode(e.name || e.localPath, season, episode)) {
        return false;
      }
      return true;
    };

    if (hasIdx) {
      const exact = cacheManifest.items[`${h}:${idx}`];
      if (exact && epMatches(exact)) return exact;
      if (cacheManifest.items[h] && cacheManifest.items[h].fileIdx === idx && epMatches(cacheManifest.items[h])) {
        return cacheManifest.items[h];
      }
      const allForHash = Object.values(cacheManifest.items).filter(e => e && e.infoHash === h);
      const byIdx = allForHash.find(e => e.fileIdx === idx && epMatches(e));
      return byIdx || null;
    }

    const allForHash = Object.values(cacheManifest.items).filter(e => e && e.infoHash === h);
    if (!allForHash.length) return null;

    if (hasEp) {
      const byEp = allForHash.find(e => Number(e.season) === Number(season) && Number(e.episode) === Number(episode) && epMatches(e));
      return byEp || null;
    }

    if (imdbId) {
      const byImdb = allForHash.find(e => e.imdbId === imdbId);
      if (byImdb) return byImdb;
    }
    return allForHash[0];
  }

  function hasAnyCacheForHash(hash) {
    if (!hash) return false;
    const h = String(hash).toLowerCase();
    return Boolean(cacheManifest.items[h] || Object.values(cacheManifest.items).some(e => e && e.infoHash === h));
  }

  function loadCacheManifest() {
    const tryParseFile = (filePath) => {
      if (!fs.existsSync(filePath)) return null;
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!raw || typeof raw.items !== 'object') return null;
      cacheManifest.items = {};
      for (const [k, v] of Object.entries(raw.items)) {
        if (!v || !v.infoHash) continue;
        const hasDiskFile = Boolean(v.localPath && fs.existsSync(v.localPath));
        if (!v.completed && !(Number(v.progress) > 0.005) && !hasDiskFile) continue;
        const ck = makeCacheKey(v.infoHash, v.fileIdx || 0);
        cacheManifest.items[ck] = { ...v, remuxing: false, cacheKey: ck, infoHash: v.infoHash.toLowerCase(), fileIdx: v.fileIdx || 0 };
      }
      cacheManifest.primaryHash = raw.primaryHash || null;
      cacheManifest.primaryKey = raw.primaryKey || null;
      cacheManifest.preloadHash = raw.preloadHash || null;
      return true;
    };
    try {
      if (tryParseFile(cacheStatePath)) return { ok: true, corrupted: false };
      return { ok: true, corrupted: false };
    } catch (e) {
      console.warn('[cache] falha ao ler cache-state.json:', e && e.message ? e.message : e);
      try {
        if (tryParseFile(cacheStatePath + '.bak')) {
          console.warn('[cache] recuperado a partir de cache-state.json.bak');
          return { ok: true, corrupted: false, recoveredFromBak: true };
        }
      } catch (bakErr) {
        console.warn('[cache] falha ao ler cache-state.json.bak:', bakErr && bakErr.message ? bakErr.message : bakErr);
      }
      return { ok: false, corrupted: true };
    }
  }

  return {
    getDiskFreeBytes,
    makeCacheKey,
    isDiskFileTrulyComplete,
    getCacheEntry,
    hasAnyCacheForHash,
    loadCacheManifest
  };
}

module.exports = { createCacheHelpers };
