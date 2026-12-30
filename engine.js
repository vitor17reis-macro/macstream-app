'use strict';
const { createMediaProbeHelpers } = require("./engine/media-probe");
const { createTorrentLifecycle } = require("./engine/torrent-lifecycle");
const { createHttpRouter } = require("./engine/http-router");
const { createAudioProbeHelpers } = require("./engine/audio-probe");
const { createVadProbeHelpers } = require("./engine/vad-probe");
const { createWhisperAnchorHelpers } = require("./engine/whisper-anchor");
const { createDiskServeHelpers } = require('./engine/disk-serve');
const { getBoundedMap, setBoundedMap, getBoundedRecord, setBoundedRecord } = require('./engine/bounded-cache');
// Motor de streaming P2P MacStream v4.0 (TCP + uTP + DHT + Cache Persistente Isolada + Fast Seek Direto em Disco + Auto-Remux MP4 + Calibração de Áudio)
const http = require('http');
const https = require('https');
const dns = require('dns');
const crypto = require('crypto');
const zlib = require('zlib');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
let WebTorrent = null;

const VIDEO_RE = /\.(mp4|m4v|webm|mov|mkv|avi|ogv|ts|m2ts)$/i;
const SUB_FILE_RE = /\.(srt|vtt|ass|ssa)$/i;
const MIME = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  mkv: 'video/x-matroska', avi: 'video/x-msvideo', ogv: 'video/ogg', ts: 'video/mp2t', m2ts: 'video/mp2t'
};

const {
  TRACKERS,
  extractInfoHash,
  parseEpisodeCodesFromText,
  fileHasConflictingEpisode,
  parseSilencedetectToSpeech,
  detectIntroFromSilenceLog,
  httpsJsonGet,
  computeOsdbHashFromBuffers,
  computeOsdbHashFromDiskFile,
  fileMatchesEpisode,
  buildCleanInput,
  isValidTorrentBuffer,
  httpGetFollowRedirects,
  torrentBufCache,
  pendingBufWaiters,
  notifyTorrentBufWaiters,
  fetchCachedTorrentBuffer,
  parseTracksFromStderr
} = require("./engine/media-utils");
const { createUserStateStore } = require("./engine/user-state");
const { createSsrfGuard } = require("./engine/ssrf-guard");
const { createIptvHandler } = require("./engine/iptv-proxy");
const { createCacheHelpers } = require("./engine/cache-manager");
const { createKeyframeProber } = require("./engine/ffmpeg-transcode");

function startEngine({ port = 11471, ffmpegPath = null, cacheDir, token = '', onRequestTorrentBuf = null } = {}) {
  const SELF = `http://127.0.0.1:${port}${token ? '/' + token : ''}`;
  const LOG = [];
  const activeProcs = new Set();
  const transcodeProcs = new Set();
  const envelopeProcs = new Set();
  const introProcs = new Set();
  const probeProcs = new Set();
  const remuxProcs = new Map();
  const iptvProcs = new Map();
  const iptvProxyReqs = new Map();
  const closeIptvScreen = (screenId) => {
    const sid = String(screenId || '1');
    if (iptvProcs.has(sid)) {
      const oldP = iptvProcs.get(sid);
      try { oldP.kill('SIGKILL'); } catch (x) {}
      activeProcs.delete(oldP);
      iptvProcs.delete(sid);
    }
    if (iptvProxyReqs.has(sid)) {
      const oldReq = iptvProxyReqs.get(sid);
      try { oldReq.destroy(); } catch (x) {}
      iptvProxyReqs.delete(sid);
    }
  };

  const runFF = (args, opts, group) => {
    if (group === probeProcs && probeProcs.size >= 4) {
      const oldest = probeProcs.values().next().value;
      if (oldest) {
        try { oldest.kill('SIGKILL'); } catch (e) {}
        probeProcs.delete(oldest);
        activeProcs.delete(oldest);
      }
    }
    const p = spawn(ffmpegPath, args, opts);
    activeProcs.add(p);
    if (group) group.add(p);
    const clean = () => { activeProcs.delete(p); if (group) group.delete(p); };
    p.on('close', clean);
    p.on('error', clean);
    return p;
  };
  const killGroup = (group) => {
    for (const p of group) { try { p.kill('SIGKILL'); } catch (e) {} activeProcs.delete(p); }
    group.clear();
  };
  const killPlaybackProcs = () => {
    killGroup(transcodeProcs);
    killGroup(envelopeProcs);
    killGroup(introProcs);
    for (const [, p] of iptvProcs) { try { p.kill("SIGKILL"); } catch (e) {} activeProcs.delete(p); }
    iptvProcs.clear();
    for (const [, r] of iptvProxyReqs) { try { r.destroy(); } catch (e) {} }
    iptvProxyReqs.clear();
  };
  const killAllProcs = () => {
    for (const p of activeProcs) { try { p.kill('SIGKILL'); } catch (e) {} }
    for (const [, p] of remuxProcs) { try { p.kill('SIGKILL'); } catch (e) {} }
    for (const [, p] of iptvProcs) { try { p.kill('SIGKILL'); } catch (e) {} }
    for (const [, r] of iptvProxyReqs) { try { r.destroy(); } catch (e) {} }
    activeProcs.clear();
    transcodeProcs.clear();
    envelopeProcs.clear();
    introProcs.clear();
    probeProcs.clear();
    remuxProcs.clear();
    iptvProcs.clear();
    iptvProxyReqs.clear();
  };

  const origErr = console.error.bind(console);
  console.error = (...a) => {
    try {
      LOG.push(new Date().toISOString().slice(11, 19) + ' ' + a.map(x => (typeof x === 'string' ? x : (x && x.message) || String(x))).join(' ').slice(0, 300));
      if (LOG.length > 150) LOG.shift();
    } catch (e) {}
    origErr(...a);
  };

  const DL_DIR = cacheDir || process.env.MS_CACHE_DIR || path.join(os.tmpdir(), 'macstream-episode-cache');
  const isTempTestDir = path.basename(DL_DIR).startsWith('ms-test-');
  const isAnyTestDir = path.basename(DL_DIR).startsWith('ms-');
  const BACKUP_DIR = isAnyTestDir ? path.join(DL_DIR, '_backups') : path.join(path.dirname(DL_DIR), 'backups');
  const MAX_AUTO_BACKUPS = 14;
  fs.mkdirSync(DL_DIR, { recursive: true });

  // Cada torrent é guardado na sua própria subpasta isolada DL_DIR/<infoHash> para nunca sobrepor ficheiros de séries diferentes!
  function getTorrentDir(hash) {
    if (!hash || !/^[a-f0-9]{40}$/i.test(hash)) return DL_DIR;
    const d = path.join(DL_DIR, hash.toLowerCase());
    try { fs.mkdirSync(d, { recursive: true }); } catch (e) {}
    return d;
  }

  // =========================================================================
  // GESTOR DE CACHE PERSISTENTE E ISOLADA DE EPISÓDIOS (cache-state.json)
  // Mantém até 8 episódios em cache com isolamento por (infoHash, fileIdx) e
  // proteção estrita contra substituição acidental entre títulos diferentes!
  // =========================================================================
  const CACHE_STATE_PATH = path.join(DL_DIR, 'cache-state.json');
  const {
    USER_STATE_PATH,
    BACKUP_NAME_RE,
    listAutoBackups,
    hasMeaningfulUserState,
    sanitizeUserStateObject,
    writeUserStateAtomically,
    maybeWriteAutoBackup,
    loadUserStateFromDisk,
    sanitizeStateMap,
    saveUserStateToDisk
  } = createUserStateStore({ dlDir: DL_DIR, backupDir: BACKUP_DIR, maxAutoBackups: MAX_AUTO_BACKUPS });
  const MAX_CACHED_EPISODES = 6;
  const MAX_VIDEO_FILE_BYTES = 35 * 1024 * 1024 * 1024;
  const MAX_TOTAL_CACHE_BYTES = 16 * 1024 * 1024 * 1024;
  const MIN_FREE_DISK_BYTES = 10 * 1024 * 1024 * 1024;
  const LOW_DISK_CACHE_LIMIT_BYTES = 4 * 1024 * 1024 * 1024;
  const cacheManifest = { items: {}, primaryHash: null, preloadHash: null };
  const {
    getDiskFreeBytes,
    makeCacheKey,
    isDiskFileTrulyComplete,
    getCacheEntry,
    hasAnyCacheForHash,
    loadCacheManifest
  } = createCacheHelpers({
    dlDir: DL_DIR,
    cacheStatePath: CACHE_STATE_PATH,
    cacheManifest,
    fileHasConflictingEpisode
  });
  let cachedDirBytes = -1;
  let cachedDirBytesAt = 0;
  function invalidateDirSizeCache() {
    cachedDirBytes = -1;
    cachedDirBytesAt = 0;
  }
  const activeStreamRefs = new Map();
  function acquireStreamRef(key) {
    if (!key) return;
    const k = String(key).toLowerCase();
    activeStreamRefs.set(k, (activeStreamRefs.get(k) || 0) + 1);
  }
  function releaseStreamRef(key) {
    if (!key) return;
    const k = String(key).toLowerCase();
    const cur = (activeStreamRefs.get(k) || 0) - 1;
    if (cur <= 0) activeStreamRefs.delete(k);
    else activeStreamRefs.set(k, cur);
  }
  function hasActiveStreamRef(key) {
    if (!key) return false;
    return (activeStreamRefs.get(String(key).toLowerCase()) || 0) > 0;
  }
  function hasActiveStreamRefForHash(hash) {
    if (!hash) return false;
    const prefix = String(hash).toLowerCase() + ':';
    for (const [k, cnt] of activeStreamRefs) {
      if (cnt > 0 && k.startsWith(prefix)) return true;
    }
    return false;
  }

  let _cachedAacEncoder = null;
  const deferredRemuxQueue = new Map();
  let deferredRemuxTimer = null;
  function hasActiveLiveFfmpeg() {
    return transcodeProcs.size > 0 || iptvProcs.size > 0;
  }
  function drainDeferredRemuxOnce() {
    if (hasActiveLiveFfmpeg()) return { skipped: 'live' };
    while (deferredRemuxQueue.size > 0) {
      const next = deferredRemuxQueue.entries().next();
      if (next.done) break;
      const [k, item] = next.value;
      deferredRemuxQueue.delete(k);
      const entry = cacheManifest.items[k];
      const valid = Boolean(entry && entry.completed === true && !entry.remuxReady && item && item.localPath && fs.existsSync(item.localPath));
      if (!valid) continue;
      if (deferredRemuxQueue.size === 0 && deferredRemuxTimer) {
        clearInterval(deferredRemuxTimer);
        deferredRemuxTimer = null;
      }
      try { triggerAutoRemuxIfNeeded(item.h, item.fIdx, item.localPath, item.fileName); } catch (e) {
        console.warn('[remux] erro ao retomar remux diferido:', e && e.message ? e.message : e);
      }
      return { triggered: k };
    }
    if (deferredRemuxQueue.size === 0 && deferredRemuxTimer) {
      clearInterval(deferredRemuxTimer);
      deferredRemuxTimer = null;
    }
    return { triggered: null };
  }
  function clearDeferredRemuxQueue() {
    if (deferredRemuxTimer) {
      clearInterval(deferredRemuxTimer);
      deferredRemuxTimer = null;
    }
    deferredRemuxQueue.clear();
  }
  function scheduleDeferredRemux(key, h, fIdx, localPath, fileName) {
    deferredRemuxQueue.set(key, { h, fIdx, localPath, fileName });
    if (deferredRemuxTimer) return;
    deferredRemuxTimer = setInterval(() => { drainDeferredRemuxOnce(); }, 15000);
    if (typeof deferredRemuxTimer.unref === 'function') deferredRemuxTimer.unref();
  }
  function resolveAacEncoder(forceFallback = false) {
    if (forceFallback || process.platform !== 'darwin') return 'aac';
    if (_cachedAacEncoder) return _cachedAacEncoder;
    if (!ffmpegPath) return 'aac';
    try {
      const { execFileSync } = require('child_process');
      const out = execFileSync(ffmpegPath, ['-hide_banner', '-encoders'], { encoding: 'utf8', timeout: 2500, stdio: ['ignore', 'pipe', 'pipe'] });
      _cachedAacEncoder = /\baac_at\b/.test(out) ? 'aac_at' : 'aac';
    } catch (e) {
      _cachedAacEncoder = 'aac';
    }
    return _cachedAacEncoder;
  }

  let _manifestTimer = null;
  let _manifestWriting = false;
  let _manifestDirty = false;
  const LOCAL_PATH_CACHE_MAX = 120;
  const LOCAL_PATH_CACHE_TTL_MS = 2000;
  const localPathCache = new Map();

  function invalidateLocalPathCache(hash) {
    if (!hash) { localPathCache.clear(); return; }
    const prefix = String(hash).toLowerCase() + ':';
    for (const k of Array.from(localPathCache.keys())) {
      if (k.startsWith(prefix)) localPathCache.delete(k);
    }
  }

  async function _drainCacheManifestAsync() {
    if (_manifestWriting || !_manifestDirty || isTempTestDir) return;
    _manifestWriting = true;
    try {
      while (_manifestDirty && !isTempTestDir) {
        _manifestDirty = false;
        const data = JSON.stringify(cacheManifest, null, 2);
        const tmpPath = CACHE_STATE_PATH + '.tmp';
        await fs.promises.writeFile(tmpPath, data, { mode: 0o600 });
        await fs.promises.rename(tmpPath, CACHE_STATE_PATH);
        if (Object.keys(cacheManifest.items).length > 0) {
          try {
            const bakTmp = CACHE_STATE_PATH + '.bak.tmp';
            await fs.promises.writeFile(bakTmp, data, { mode: 0o600 });
            await fs.promises.rename(bakTmp, CACHE_STATE_PATH + '.bak');
          } catch (bakErr) {
            if (bakErr && bakErr.code !== 'ENOENT') {
              console.warn('[cache] falha ao gravar cache-state.json.bak:', bakErr.message || bakErr);
            }
          }
        }
      }
    } catch (e) {
      if (e && e.code !== 'ENOENT') {
        console.warn('[cache] falha ao gravar cache-state.json:', e && e.message ? e.message : e);
      }
    } finally {
      _manifestWriting = false;
      if (_manifestDirty && !isTempTestDir) {
        _drainCacheManifestAsync();
      }
    }
  }

  function flushCacheManifestSync() {
    invalidateDirSizeCache();
    invalidateLocalPathCache();
    if (_manifestTimer) { clearTimeout(_manifestTimer); _manifestTimer = null; }
    _manifestDirty = false;
    if (isTempTestDir) return;
    try {
      const data = JSON.stringify(cacheManifest, null, 2);
      const tmpPath = CACHE_STATE_PATH + '.tmp';
      fs.writeFileSync(tmpPath, data, { mode: 0o600 });
      fs.renameSync(tmpPath, CACHE_STATE_PATH);
      if (Object.keys(cacheManifest.items).length > 0) {
        try {
          const bakTmp = CACHE_STATE_PATH + '.bak.tmp';
          fs.writeFileSync(bakTmp, data, { mode: 0o600 });
          fs.renameSync(bakTmp, CACHE_STATE_PATH + '.bak');
        } catch (bakErr) {
          if (bakErr && bakErr.code !== 'ENOENT') {
            console.warn('[cache] falha ao gravar cache-state.json.bak:', bakErr.message || bakErr);
          }
        }
      }
    } catch (e) {
      console.warn('[cache] falha ao gravar cache-state.json:', e && e.message ? e.message : e);
    }
  }

  function saveCacheManifest() {
    invalidateDirSizeCache();
    invalidateLocalPathCache();
    if (isTempTestDir) return;
    _manifestDirty = true;
    if (!_manifestTimer) {
      _manifestTimer = setTimeout(() => {
        _manifestTimer = null;
        _drainCacheManifestAsync();
      }, 250);
      if (typeof _manifestTimer.unref === 'function') _manifestTimer.unref();
    }
  }
  const manifestLoadStatus = loadCacheManifest() || { ok: true, corrupted: false };

  function pruneOrphanCacheFiles() {
    if (isAnyTestDir || manifestLoadStatus.corrupted) return;
    try {
      const activeHashes = new Set(Object.values(cacheManifest.items).map(x => String(x.infoHash || '').toLowerCase()).filter(Boolean));
      const now = Date.now();
      for (const ent of fs.readdirSync(DL_DIR)) {
        if (ent === 'cache-state.json' || ent === 'cache-state.json.bak' || ent === 'cache-state.json.tmp' || ent === 'cache-state.json.bak.tmp' || ent === 'user-state.json' || ent === 'user-state.json.bak' || ent === 'user-state.json.tmp' || ent === 'user-state.json.bak.tmp' || ent === '_backups' || ent === '_models') continue;
        if (ent.endsWith('.tmp')) {
          const hm = ent.match(/^([a-f0-9]{40})_(\d+)\.remux\.mp4\.tmp$/i);
          const rk = hm ? `${hm[1].toLowerCase()}:${hm[2]}` : null;
          if (rk && remuxProcs.has(rk)) continue;
          try {
            const st = fs.statSync(path.join(DL_DIR, ent));
            if (now - st.mtimeMs > 5 * 60 * 1000) fs.rmSync(path.join(DL_DIR, ent), { force: true });
          } catch (e) {}
          continue;
        }
        const hashMatch = ent.match(/^([a-f0-9]{40})/i);
        if (hashMatch && activeHashes.has(hashMatch[1].toLowerCase())) continue;
        try { fs.rmSync(path.join(DL_DIR, ent), { recursive: true, force: true }); } catch (e) {
          console.warn('[cache] falha ao remover órfão:', ent, e && e.message ? e.message : e);
        }
      }
      invalidateDirSizeCache();
    } catch (e) {
      console.warn('[cache] erro em pruneOrphanCacheFiles:', e && e.message ? e.message : e);
    }
  }
  setTimeout(() => { try { pruneOrphanCacheFiles(); } catch (e) {} }, 3500).unref();

  let startupRemuxTimer = null;
  if (!isAnyTestDir && ffmpegPath) {
    startupRemuxTimer = setTimeout(() => {
      try {
        const pending = Object.values(cacheManifest.items).find(it =>
          it && it.completed && !it.remuxReady && it.localPath && fs.existsSync(it.localPath)
        );
        if (pending) triggerAutoRemuxIfNeeded(pending.infoHash, pending.fileIdx || 0, pending.localPath, pending.name);
      } catch (e) {
        console.warn('[remux] falha no arranque diferido:', e && e.message ? e.message : e);
      }
    }, 4000);
    if (typeof startupRemuxTimer.unref === 'function') startupRemuxTimer.unref();
  }

  function getRemuxMp4Path(hash, idx) {
    return path.join(DL_DIR, `${String(hash).toLowerCase()}_${idx || 0}.remux.mp4`);
  }

  function resolveLocalFilePath(torrent, file, hash, idx) {
    const cKey = `${String(hash || '').toLowerCase()}:${idx !== undefined ? idx : ''}:${file && file.path ? file.path : ''}`;
    const cached = getBoundedMap(localPathCache, cKey);
    if (cached && (Date.now() - cached.ts) < LOCAL_PATH_CACHE_TTL_MS) {
      return cached.val;
    }
    let resolved = null;
    if (torrent && file && file.path) {
      const p1 = path.join(torrent.path || getTorrentDir(hash), file.path);
      if (fs.existsSync(p1)) resolved = p1;
      else {
        const p2 = path.join(DL_DIR, file.path);
        if (fs.existsSync(p2)) resolved = p2;
      }
    }
    if (!resolved) {
      const entry = getCacheEntry(hash, idx);
      if (entry && entry.localPath && fs.existsSync(entry.localPath)) {
        if (idx === undefined || entry.fileIdx === idx) resolved = entry.localPath;
      }
    }
    setBoundedMap(localPathCache, cKey, { val: resolved, ts: Date.now() }, LOCAL_PATH_CACHE_MAX);
    return resolved;
  }

  function computePieceMap(torrent, file, buckets = 64) {
    const h = torrent && torrent.infoHash ? torrent.infoHash.toLowerCase() : '';
    const idx = torrent && file && Array.isArray(torrent.files) ? torrent.files.indexOf(file) : undefined;
    const entry = getCacheEntry(h, idx >= 0 ? idx : undefined);
    if (entry && (entry.completed || entry.remuxReady) && entry.localPath && fs.existsSync(entry.localPath)) {
      return new Array(buckets).fill(1);
    }
    if (!torrent || !file || !torrent.bitfield || !torrent.pieceLength) {
      return new Array(buckets).fill(0);
    }
    const pl = torrent.pieceLength;
    const out = new Array(buckets).fill(0);
    for (let b = 0; b < buckets; b++) {
      const byteA = Math.floor((b / buckets) * file.length);
      const byteB = Math.max(byteA + 1, Math.floor(((b + 1) / buckets) * file.length));
      const p0 = Math.floor(((file.offset || 0) + byteA) / pl);
      const p1 = Math.floor(((file.offset || 0) + byteB - 1) / pl);
      let have = 0, tot = 0;
      for (let p = p0; p <= p1; p++) {
        tot++;
        try { if (torrent.bitfield.get(p)) have++; } catch (e) {}
      }
      out[b] = tot > 0 ? +(have / tot).toFixed(2) : 0;
    }
    return out;
  }

  function isFileRangeOnDisk(torrent, file, hash, idx, byteStart, byteWindow = 2 * 1024 * 1024) {
    const localPath = resolveLocalFilePath(torrent, file, hash, idx);
    if (!localPath) return null;
    const entry = getCacheEntry(hash, idx);
    if (entry && entry.completed && isDiskFileTrulyComplete(localPath, entry.length || (file && file.length), file, entry.completed)) {
      return localPath;
    }
    if (!torrent || !file || !torrent.bitfield || !torrent.pieceLength) return null;
    if (file.progress >= 0.998) return localPath;
    const pl = torrent.pieceLength;
    const fStart = Math.floor((file.offset || 0) / pl);
    try {
      if (!torrent.bitfield.get(fStart)) return null;
      const targetStart = Math.max(0, Math.min(file.length - 1, byteStart));
      const targetEnd = Math.min(file.length - 1, targetStart + byteWindow);
      const p0 = Math.floor(((file.offset || 0) + targetStart) / pl);
      const p1 = Math.floor(((file.offset || 0) + targetEnd) / pl);
      for (let p = p0; p <= p1; p++) {
        if (!torrent.bitfield.get(p)) return null;
      }
      return localPath;
    } catch (e) {
      return null;
    }
  }

  // Quando o ficheiro atinge 100% em disco, faz remux rápido (-c:v copy -c:a aac -movflags +faststart)
  // para um ficheiro .mp4 nativo na pasta de cache, permitindo seek 0ms instantâneo!
  function triggerAutoRemuxIfNeeded(hash, idx, localPath, fileName) {
    if (!ffmpegPath || !hash || !localPath || !fs.existsSync(localPath)) return;
    const h = hash.toLowerCase();
    const fIdx = Number.isInteger(idx) ? idx : 0;
    const key = makeCacheKey(h, fIdx);
    const mp4Path = getRemuxMp4Path(h, fIdx);
    const entry = getCacheEntry(h, fIdx) || {};
    if (fs.existsSync(mp4Path)) {
      try {
        if (fs.statSync(mp4Path).size > 64 * 1024) {
          entry.remuxMp4Path = mp4Path;
          entry.remuxReady = true;
          entry.remuxing = false;
          saveCacheManifest();
          return;
        }
      } catch (e) {}
    }
    // Não compete por CPU/I/O com o episódio que está a ser reproduzido agora (só remuxa preload quando o primário já terminou)
    const primEntryForRemux = cacheManifest.primaryKey ? cacheManifest.items[cacheManifest.primaryKey] : null;
    const primaryStillDownloading = Boolean(primEntryForRemux && !primEntryForRemux.completed);
    if (cacheManifest.primaryKey && key !== cacheManifest.primaryKey && primaryStillDownloading) return;
    if (!cacheManifest.primaryKey && cacheManifest.primaryHash && h !== cacheManifest.primaryHash) return;
    if (remuxProcs.has(key)) return;
    const cachedTracks = getBoundedRecord(tracksCache, key);
    const nameHasIncompatAudio = /\b(eac3|ddp|dd\+|ac-?3|dts|truehd|atmos)\b/i.test(fileName || localPath || '');
    const defAudio = cachedTracks && cachedTracks.audio && (cachedTracks.audio.find(a => a.def) || cachedTracks.audio[0]);
    const hasIncompatAudio = defAudio && /^(eac3|ac3|dts|truehd|mlp|pcm_s24le)$/i.test(defAudio.codec || '');
    if (/\.(mp4|m4v|mkv)$/i.test(fileName || localPath) && !cachedTracks && !nameHasIncompatAudio) {
      probeTracks(h, fIdx).then((tr) => {
        if (!tracksCache[key]) setBoundedRecord(tracksCache, key, tr || { ok: false, audio: [] }, 60);
        triggerAutoRemuxIfNeeded(h, fIdx, localPath, fileName);
      }).catch(() => {});
      return;
    }
    if (/\.(mp4|m4v)$/i.test(fileName || localPath) && !hasIncompatAudio && !nameHasIncompatAudio) {
      entry.remuxMp4Path = localPath;
      entry.remuxReady = true;
      entry.remuxing = false;
      saveCacheManifest();
      return;
    }

    entry.remuxing = true;
    saveCacheManifest();
    const tmpPath = mp4Path + '.tmp';
    try { fs.rmSync(tmpPath, { force: true }); } catch (e) {}

    const remuxOpts = arguments[4] || {};
    const liveFfmpegActive = hasActiveLiveFfmpeg();
    if (liveFfmpegActive && !remuxOpts.ignoreLiveDefer) {
      entry.remuxing = false;
      saveCacheManifest();
      scheduleDeferredRemux(key, h, fIdx, localPath, fileName);
      return;
    }
    const playbackActive = liveFfmpegActive || introProcs.size > 0 || envelopeProcs.size > 0;
    const isHevc = (cachedTracks && /hevc|h265/i.test(cachedTracks.video || '')) || /x265|hevc|h\.?265/i.test(fileName || '');
    const args = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-threads', batteryMode ? (playbackActive ? '1' : '2') : (playbackActive ? '2' : '0'),
      '-fflags', '+genpts+discardcorrupt',
      '-i', localPath,
      '-map', '0:v:0', '-map', '0:a:0?',
      '-c:v', 'copy'
    ];
    if (isHevc) args.push('-tag:v', 'hvc1');
    const canCopyAudio = Boolean(defAudio && /^(aac|mp3|mp4a)$/i.test(defAudio.codec || '') && !nameHasIncompatAudio);
    args.push('-avoid_negative_ts', 'make_zero', '-max_muxing_queue_size', '1024');
    const aacEnc = canCopyAudio ? 'copy' : resolveAacEncoder(Boolean(arguments[4] && arguments[4].forceSoftwareAac));
    if (canCopyAudio) {
      args.push('-c:a', 'copy');
    } else {
      args.push('-c:a', aacEnc, '-b:a', '192k', '-ac', '2');
    }
    args.push('-moov_size', '6291456', '-movflags', '+faststart', '-f', 'mp4', tmpPath);

    const p = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    try { if (playbackActive && p && p.pid && typeof os.setPriority === 'function') os.setPriority(p.pid, 10); } catch (e) {}
    remuxProcs.set(key, p);
    let remuxErrTail = '';
    if (p.stderr) {
      p.stderr.on('data', d => {
        remuxErrTail = (remuxErrTail + String(d)).slice(-400);
      });
    }
    p.on('close', (code) => {
      remuxProcs.delete(key);
      const curEntry = getCacheEntry(h, fIdx);
      if (code === 0 && fs.existsSync(tmpPath)) {
        try {
          fs.renameSync(tmpPath, mp4Path);
          if (curEntry) {
            curEntry.remuxMp4Path = mp4Path;
            curEntry.remuxReady = true;
            curEntry.remuxing = false;
            saveCacheManifest();
          }
        } catch (e) {
          console.warn('[remux] erro ao mover ficheiro:', e && e.message ? e.message : e);
          try { fs.rmSync(tmpPath, { force: true }); } catch (_) {}
          if (curEntry) { curEntry.remuxing = false; saveCacheManifest(); }
        }
      } else {
        if (code !== 0) console.error('[remux] falhou:', code, remuxErrTail.trim());
        try { fs.rmSync(tmpPath, { force: true }); } catch (e) {}
        if (curEntry) { curEntry.remuxing = false; saveCacheManifest(); }
        if (shouldFallbackFromAacAt(code, aacEnc, remuxErrTail) && curEntry && fs.existsSync(localPath)) {
          _cachedAacEncoder = 'aac';
          console.warn('[remux] aac_at falhou, a tentar novamente com encoder aac');
          triggerAutoRemuxIfNeeded(h, fIdx, localPath, fileName, { forceSoftwareAac: true });
        }
      }
    });
    p.on('error', (err) => {
      console.warn('[remux] erro ao lançar ffmpeg:', err && err.message ? err.message : err);
      remuxProcs.delete(key);
      try { fs.rmSync(tmpPath, { force: true }); } catch (e) {}
      const curEntry = getCacheEntry(h, fIdx);
      if (curEntry) { curEntry.remuxing = false; saveCacheManifest(); }
    });
  }

  let client = null;
  let batteryMode = false;
  function getClient() {
    if (!WebTorrent) WebTorrent = require('webtorrent');
    if (!client) {
      client = new WebTorrent({ maxConns: 120 });
      client.on('error', (e) => console.error('[engine] erro WebTorrent:', e && e.message));
      const stallTimer = setInterval(() => {
        if (!client || !Array.isArray(client.torrents)) return;
        const now = Date.now();
        for (const t of client.torrents) {
          if (!t || t.destroyed || t.paused || t._msPaused || !t.ready || t.progress >= 0.999) {
            if (t) t._msStallSince = 0;
            continue;
          }
          if ((t.numPeers || 0) > 0 && (t.downloadSpeed || 0) < 1024) {
            if (!t._msStallSince) t._msStallSince = now;
            if (now - t._msStallSince >= 12000 && (!t._msLastStallKick || now - t._msLastStallKick >= 20000)) {
              t._msLastStallKick = now;
              try { if (t.discovery && t.discovery.tracker && typeof t.discovery.tracker.update === 'function') t.discovery.tracker.update(); } catch (_) {}
              try { if (t.discovery && t.discovery.dht && typeof t.discovery.dht.announce === 'function') t.discovery.dht.announce(t.infoHash); } catch (_) {}
              kickTorrentWires(t);
            }
          } else {
            t._msStallSince = 0;
          }
        }
      }, 6000);
      if (stallTimer && typeof stallTimer.unref === 'function') stallTimer.unref();
      client._msStallTimer = stallTimer;
    }
    return client;
  }

  function evictCacheEntry(hashOrKey, specificFileIdx, opts = {}) {
    if (!hashOrKey) return { ok: false, removedCount: 0, skipped: 'invalid' };
    const force = Boolean(opts && opts.force);
    const asyncDisk = Boolean(opts && opts.asyncDisk);
    const removePath = (p, recursive = false) => {
      if (!p) return;
      if (asyncDisk && fs.promises && typeof fs.promises.rm === 'function') {
        fs.promises.rm(p, { recursive, force: true }).catch((e) => console.warn('[cache] rm async falhou:', p, e && e.message ? e.message : e));
      } else {
        try { fs.rmSync(p, { recursive, force: true }); } catch (e) { console.warn('[cache] rmSync falhou:', p, e && e.message ? e.message : e); }
      }
    };
    const raw = String(hashOrKey).toLowerCase();
    const h = raw.includes(':') ? raw.split(':')[0] : raw;
    const targetIdx = specificFileIdx !== undefined ? specificFileIdx : (raw.includes(':') ? parseInt(raw.split(':')[1], 10) : undefined);
    const explicitKey = Number.isInteger(targetIdx) ? makeCacheKey(h, targetIdx) : null;
    const isProtectedKey = (k) => !force && (k === cacheManifest.primaryKey || hasActiveStreamRef(k));

    if (explicitKey && isProtectedKey(explicitKey)) {
      return { ok: false, skipped: 'active', activeKey: explicitKey, removedCount: 0 };
    }
    if (!Number.isInteger(targetIdx) && !force && (cacheManifest.primaryHash === h || hasActiveStreamRefForHash(h))) {
      return { ok: false, skipped: 'active', activeKey: cacheManifest.primaryKey || h, removedCount: 0 };
    }

    const matchingKeys = Object.keys(cacheManifest.items).filter(k => {
      const item = cacheManifest.items[k];
      if (!item || item.infoHash !== h) return false;
      if (Number.isInteger(targetIdx) && item.fileIdx !== targetIdx) return false;
      return true;
    });
    const skippedKeys = [];
    const keysToDelete = matchingKeys.filter(k => {
      if (isProtectedKey(k)) { skippedKeys.push(k); return false; }
      return true;
    });
    if (matchingKeys.length > 0 && keysToDelete.length === 0) {
      return { ok: false, skipped: 'active', skippedKeys, removedCount: 0 };
    }

    for (const k of keysToDelete) {
      deferredRemuxQueue.delete(k);
      if (remuxProcs.has(k)) {
        try { remuxProcs.get(k).kill('SIGKILL'); } catch (e) {}
        remuxProcs.delete(k);
      }
      const entry = cacheManifest.items[k];
      if (entry) {
        if (client && Number.isInteger(entry.fileIdx)) {
          const t = client.torrents.find(x => x.infoHash && x.infoHash.toLowerCase() === h);
          if (t && t.files && t.files[entry.fileIdx] && typeof t.files[entry.fileIdx].deselect === 'function') {
            try { t.files[entry.fileIdx].deselect(); } catch (e) {}
          }
        }
        if (entry.remuxMp4Path && entry.remuxMp4Path !== entry.localPath) {
          removePath(entry.remuxMp4Path, false);
        }
        const localToRemove = entry.localPath;
        delete cacheManifest.items[k];
        if (cacheManifest.primaryKey === k) cacheManifest.primaryKey = null;
        if (localToRemove) {
          const sharedElsewhere = Object.values(cacheManifest.items).some(other => other && other.localPath === localToRemove);
          if (!sharedElsewhere) {
            removePath(localToRemove, false);
          }
        }
      }
    }

    const stillHasOtherFiles = hasAnyCacheForHash(h) || (!force && (cacheManifest.primaryHash === h || hasActiveStreamRefForHash(h)));
    if (!stillHasOtherFiles) {
      for (const [k, p] of remuxProcs) {
        if (k.startsWith(h + ':')) {
          try { p.kill('SIGKILL'); } catch (e) {}
          remuxProcs.delete(k);
        }
      }
      if (client) {
        const t = client.torrents.find(x => x.infoHash && x.infoHash.toLowerCase() === h);
        if (t) {
          try { t.destroy({ destroyStore: true }); } catch (e) {}
        }
      }
      try {
        const tDir = path.join(DL_DIR, h);
        if (fs.existsSync(tDir)) removePath(tDir, true);
      } catch (e) {}
      try {
        for (const f of fs.readdirSync(DL_DIR)) {
          if (f.toLowerCase().startsWith(h + '_')) {
            removePath(path.join(DL_DIR, f), false);
          }
        }
      } catch (e) {}
      if (cacheManifest.primaryHash === h) {
        cacheManifest.primaryHash = null;
        cacheManifest.primaryKey = null;
      }
      if (cacheManifest.preloadHash === h) cacheManifest.preloadHash = null;
    } else {
      // Limpa também o .remux.mp4 específico deste fileIdx e remove pasta DL_DIR/<hash> se ficou vazia
      try {
        if (Number.isInteger(targetIdx)) {
          const rPath = getRemuxMp4Path(h, targetIdx);
          if (fs.existsSync(rPath)) removePath(rPath, false);
        }
        const tDir = path.join(DL_DIR, h);
        if (fs.existsSync(tDir) && fs.readdirSync(tDir).length === 0) {
          fs.rmdirSync(tDir);
        }
      } catch (_) {}
    }
    invalidateDirSizeCache();
    invalidateLocalPathCache(h);
    saveCacheManifest();
    return { ok: true, removedCount: keysToDelete.length, skippedKeys };
  }

  function evictCacheBySeries(imdbId) {
    const cleanId = String(imdbId || '').trim();
    if (!/^(tt\d+|cache-[a-f0-9]{40}|[a-zA-Z0-9_-]{3,64})$/.test(cleanId)) {
      return { ok: false, error: 'Identificador de série inválido.' };
    }
    const targets = Object.values(cacheManifest.items).filter(it => it && it.imdbId === cleanId);
    let removedCount = 0;
    let skippedActiveCount = 0;
    for (const it of targets) {
      const r = evictCacheEntry(it.infoHash, it.fileIdx);
      if (r && r.skipped === 'active') skippedActiveCount++;
      else removedCount++;
    }
    return { ok: true, imdbId: cleanId, removedCount, skippedActiveCount };
  }

  function pruneOrphanPackFiles() {
    const forceZero = Boolean(arguments[0]);
    let removed = 0;
    try {
      // Remove entradas do manifesto presas a 0% há mais de 2 horas (ou imediatamente se pedido pelo utilizador via /cache-prune)
      const staleCutoff = Date.now() - 2 * 60 * 60 * 1000;
      const activeSwarmHashes = new Set(
        (typeof client !== 'undefined' && client) ? client.torrents.map(t => t.infoHash && t.infoHash.toLowerCase()).filter(Boolean) : []
      );
      let manifestChanged = false;
      for (const [k, it] of Object.entries(cacheManifest.items)) {
        if (!it || it.completed || k === cacheManifest.primaryKey) continue;
        const pct = typeof it.progress === 'number' ? it.progress : 0;
        const updated = it.updatedAt || 0;
        const isInactive = !activeSwarmHashes.has(String(it.infoHash || '').toLowerCase());
        const shouldPrune = pct <= 0.005 && ((forceZero && isInactive) || (updated > 0 && updated < staleCutoff));
        if (shouldPrune) {
          delete cacheManifest.items[k];
          manifestChanged = true;
          removed++;
        }
      }
      if (manifestChanged) saveCacheManifest();

      if (!fs.existsSync(DL_DIR)) return removed;
      const keepPathsByHash = new Map();
      for (const it of Object.values(cacheManifest.items)) {
        if (!it || !it.infoHash) continue;
        const h = it.infoHash.toLowerCase();
        if (!keepPathsByHash.has(h)) keepPathsByHash.set(h, new Set());
        if (it.localPath) keepPathsByHash.get(h).add(path.resolve(it.localPath));
        if (it.remuxMp4Path) keepPathsByHash.get(h).add(path.resolve(it.remuxMp4Path));
      }
      const activeHashes = new Set(
        (typeof client !== 'undefined' && client) ? client.torrents.map(t => t.infoHash && t.infoHash.toLowerCase()).filter(Boolean) : []
      );

      const allKeepRemux = new Set();
      for (const set of keepPathsByHash.values()) {
        for (const fp of set) allKeepRemux.add(fp);
      }
      for (const dirEnt of fs.readdirSync(DL_DIR, { withFileTypes: true })) {
        if (dirEnt.isFile() && /^([a-f0-9]{40})_(\d+)\.remux\.mp4(\.tmp)?$/i.test(dirEnt.name)) {
          const m = dirEnt.name.match(/^([a-f0-9]{40})_(\d+)\.remux\.mp4(\.tmp)?$/i);
          const fh = m ? m[1].toLowerCase() : '';
          const fIdx = m ? parseInt(m[2], 10) : 0;
          const mKey = makeCacheKey(fh, fIdx);
          const isTmp = Boolean(m && m[3]);
          const full = path.resolve(path.join(DL_DIR, dirEnt.name));
          if (remuxProcs.has(mKey) || cacheManifest.items[mKey] || allKeepRemux.has(full) || activeHashes.has(fh)) {
            continue;
          }
          if (isTmp) {
            try {
              if ((Date.now() - fs.statSync(full).mtimeMs) < 30 * 60 * 1000) continue;
            } catch (_) {}
          }
          try { fs.rmSync(full, { force: true }); removed++; } catch (e) { if (e && e.code !== 'ENOENT') console.warn('[cache] falha ao remover órfão:', dirEnt.name, e.message || e); }
          continue;
        }
        if (!dirEnt.isDirectory() || !/^[a-f0-9]{40}$/i.test(dirEnt.name)) continue;
        const h = dirEnt.name.toLowerCase();
        const hashDir = path.join(DL_DIR, dirEnt.name);
        if (!keepPathsByHash.has(h) && !activeHashes.has(h)) {
          try { fs.rmSync(hashDir, { recursive: true, force: true }); removed++; } catch (e) { if (e && e.code !== 'ENOENT') console.warn('[cache] falha ao remover pasta órfã:', dirEnt.name, e.message || e); }
          continue;
        }
        const keepSet = keepPathsByHash.get(h) || new Set();
        const walkAndPrune = (curDir) => {
          let entries = [];
          try { entries = fs.readdirSync(curDir, { withFileTypes: true }); } catch (e) { return; }
          for (const ent of entries) {
            const full = path.resolve(path.join(curDir, ent.name));
            if (ent.isDirectory()) {
              walkAndPrune(full);
              try {
                if (fs.readdirSync(full).length === 0) fs.rmdirSync(full);
              } catch (e) {}
            } else if (/\.(mp4|mkv|avi|mov|webm|m4v|ts)$/i.test(ent.name) && !keepSet.has(full)) {
              try { fs.rmSync(full, { force: true }); removed++; } catch (e) { if (e && e.code !== 'ENOENT') console.warn('[cache] falha ao remover ficheiro órfão:', ent.name, e.message || e); }
            }
          }
        };
        if (!activeHashes.has(h)) walkAndPrune(hashDir);
      }
      if (removed > 0) invalidateDirSizeCache();
    } catch (e) {
      console.warn('[cache] erro em pruneOrphanPackFiles:', e && e.message ? e.message : e);
    }
    return removed;
  }
  async function pruneOrphanPackFilesAsync() {
    let removed = 0;
    try {
      const keepPathsByHash = new Map();
      for (const it of Object.values(cacheManifest.items)) {
        if (!it || !it.infoHash) continue;
        const h = it.infoHash.toLowerCase();
        if (!keepPathsByHash.has(h)) keepPathsByHash.set(h, new Set());
        if (it.localPath) keepPathsByHash.get(h).add(path.resolve(it.localPath));
        if (it.remuxMp4Path) keepPathsByHash.get(h).add(path.resolve(it.remuxMp4Path));
      }
      const activeHashes = new Set(
        (typeof client !== 'undefined' && client) ? client.torrents.map(t => t.infoHash && t.infoHash.toLowerCase()).filter(Boolean) : []
      );
      const allKeepRemux = new Set();
      for (const set of keepPathsByHash.values()) {
        for (const fp of set) allKeepRemux.add(fp);
      }
      let dirEntries = [];
      try { dirEntries = await fs.promises.readdir(DL_DIR, { withFileTypes: true }); } catch (e) { return 0; }
      for (const dirEnt of dirEntries) {
        if (dirEnt.isFile() && /^([a-f0-9]{40})_(\d+)\.remux\.mp4(\.tmp)?$/i.test(dirEnt.name)) {
          const m = dirEnt.name.match(/^([a-f0-9]{40})_(\d+)\.remux\.mp4(\.tmp)?$/i);
          const fh = m ? m[1].toLowerCase() : '';
          const fIdx = m ? parseInt(m[2], 10) : 0;
          const mKey = makeCacheKey(fh, fIdx);
          const isTmp = Boolean(m && m[3]);
          const full = path.resolve(path.join(DL_DIR, dirEnt.name));
          if (remuxProcs.has(mKey) || cacheManifest.items[mKey] || allKeepRemux.has(full) || activeHashes.has(fh)) continue;
          if (isTmp) {
            try {
              const st = await fs.promises.stat(full);
              if ((Date.now() - st.mtimeMs) < 30 * 60 * 1000) continue;
            } catch (_) {}
          }
          try { await fs.promises.rm(full, { force: true }); removed++; } catch (e) { if (e && e.code !== 'ENOENT') console.warn('[cache] falha ao remover órfão:', dirEnt.name, e.message || e); }
          continue;
        }
        if (!dirEnt.isDirectory() || !/^[a-f0-9]{40}$/i.test(dirEnt.name)) continue;
        const h = dirEnt.name.toLowerCase();
        const hashDir = path.join(DL_DIR, dirEnt.name);
        if (!keepPathsByHash.has(h) && !activeHashes.has(h)) {
          try { await fs.promises.rm(hashDir, { recursive: true, force: true }); removed++; } catch (e) { if (e && e.code !== 'ENOENT') console.warn('[cache] falha ao remover pasta órfã:', dirEnt.name, e.message || e); }
          continue;
        }
        const keepSet = keepPathsByHash.get(h) || new Set();
        const walkAsync = async (curDir) => {
          let entries = [];
          try { entries = await fs.promises.readdir(curDir, { withFileTypes: true }); } catch (e) { return; }
          for (const ent of entries) {
            const full = path.resolve(path.join(curDir, ent.name));
            if (ent.isDirectory()) {
              await walkAsync(full);
              try {
                const rest = await fs.promises.readdir(full);
                if (rest.length === 0) await fs.promises.rmdir(full);
              } catch (e) {}
            } else if (/\.(mp4|mkv|avi|mov|webm|m4v|ts)$/i.test(ent.name) && !keepSet.has(full)) {
              try { await fs.promises.rm(full, { force: true }); removed++; } catch (e) { if (e && e.code !== 'ENOENT') console.warn('[cache] falha ao remover ficheiro órfão:', ent.name, e.message || e); }
            }
          }
        };
        if (!activeHashes.has(h)) await walkAsync(hashDir);
      }
      if (removed > 0) invalidateDirSizeCache();
    } catch (e) {
      console.warn('[cache] erro em pruneOrphanPackFilesAsync:', e && e.message ? e.message : e);
    }
    return removed;
  }
  try { pruneOrphanPackFiles(); } catch (e) {
    console.warn('[cache] erro inicial em pruneOrphanPackFiles:', e && e.message ? e.message : e);
  }

  // Mantém até MAX_CACHED_EPISODES episódios na cache (ou reduz se o SSD tiver < 10 GB livres)
  function enforceCachePolicy(activeHash, keepPreloadHash = null, opts = {}) {
    const freeBytes = getDiskFreeBytes(DL_DIR);
    const lowDisk = typeof freeBytes === 'number' && freeBytes < MIN_FREE_DISK_BYTES;
    const effectiveMaxEpisodes = lowDisk ? 2 : MAX_CACHED_EPISODES;
    const effectiveMaxCacheBytes = lowDisk ? Math.min(MAX_TOTAL_CACHE_BYTES, LOW_DISK_CACHE_LIMIT_BYTES) : MAX_TOTAL_CACHE_BYTES;

    const act = activeHash ? activeHash.toLowerCase() : null;
    if (act && cacheManifest.preloadHash === act) {
      cacheManifest.preloadHash = null;
    }
    const pre = keepPreloadHash ? keepPreloadHash.toLowerCase() : (cacheManifest.preloadHash !== act ? cacheManifest.preloadHash : null);

    const allKeys = Object.keys(cacheManifest.items);
    const keepKeys = new Set();

    // Protege sempre o episódio ativo atual; o preload só é protegido se não for uma troca para outra série
    const activeEntry = act ? getCacheEntry(act) : null;
    const preloadEntry = pre ? getCacheEntry(pre) : null;
    const activeImdbId = (activeEntry && activeEntry.imdbId) || (opts && opts.imdbId) || '';
    const preloadMatchesActiveSeries = Boolean(
      activeImdbId && preloadEntry &&
      preloadEntry.imdbId &&
      activeImdbId === preloadEntry.imdbId
    );
    allKeys.forEach(k => {
      const it = cacheManifest.items[k];
      if (!it) return;
      if (it.infoHash === act || (it.infoHash === pre && (!act || preloadMatchesActiveSeries))) {
        keepKeys.add(k);
      }
    });

    const entryDiskBytes = (it) => {
      if (!it) return 0;
      let b = 0;
      if (it.localPath) {
        try {
          if (fs.existsSync(it.localPath)) {
            const st = fs.statSync(it.localPath);
            b = st.blocks ? Math.min(st.size, st.blocks * 512) : st.size;
          }
        } catch (_) {}
      }
      if (!b) b = it.length || 0;
      if (it.remuxMp4Path && it.remuxMp4Path !== it.localPath) {
        try {
          if (fs.existsSync(it.remuxMp4Path)) {
            const rst = fs.statSync(it.remuxMp4Path);
            b += rst.blocks ? Math.min(rst.size, rst.blocks * 512) : rst.size;
          }
        } catch (_) {}
      }
      return b;
    };
    let totalKeepBytes = 0;
    keepKeys.forEach(k => { totalKeepBytes += entryDiskBytes(cacheManifest.items[k]); });

    if (keepKeys.size < effectiveMaxEpisodes) {
      const remaining = allKeys
        .filter(k => {
          if (keepKeys.has(k)) return false;
          const it = cacheManifest.items[k];
          if (!it) return false;
          const hasDisk = Boolean(it.localPath && fs.existsSync(it.localPath));
          if (!it.completed && !(Number(it.progress) > 0.005) && !hasDisk) return false;
          return true;
        })
        .sort((a, b) => {
          const ia = cacheManifest.items[a] || {};
          const ib = cacheManifest.items[b] || {};
          // Prioriza sempre episódios 100% completos ou marcados como cache explícita
          if (Boolean(ib.completed) !== Boolean(ia.completed)) return ib.completed ? 1 : -1;
          if (Boolean(ib.explicitCache) !== Boolean(ia.explicitCache)) return ib.explicitCache ? 1 : -1;
          return (ib.updatedAt || 0) - (ia.updatedAt || 0);
        });
      for (const k of remaining) {
        if (keepKeys.size >= effectiveMaxEpisodes) break;
        const itemLen = entryDiskBytes(cacheManifest.items[k]);
        if (totalKeepBytes + itemLen > effectiveMaxCacheBytes) continue;
        keepKeys.add(k);
        totalKeepBytes += itemLen;
      }
    }

    for (const k of allKeys) {
      if (!keepKeys.has(k)) {
        evictCacheEntry(k, undefined, opts);
      }
    }

    const keepHashes = new Set(Array.from(keepKeys).map(k => (cacheManifest.items[k] && cacheManifest.items[k].infoHash) || k.split(':')[0]));
    if (act) keepHashes.add(act);
    if (pre) keepHashes.add(pre);

    if (client) {
      for (const t of [...client.torrents]) {
        const th = t.infoHash ? t.infoHash.toLowerCase() : '';
        if (!th) continue;
        if (!keepHashes.has(th)) {
          try { t.destroy({ destroyStore: true }); } catch (e) {}
        } else if (th !== act && th !== pre) {
          // Mantém os ficheiros em disco intactos (destroyStore: false), libertando apenas as ligações de rede P2P!
          const entry = getCacheEntry(th);
          if (entry && entry.completed) {
            try { t.destroy({ destroyStore: false }); } catch (e) {}
          } else {
            try { if (typeof t.pause === 'function') t.pause(); } catch (e) {}
          }
        }
      }
    }
    if (act) cacheManifest.primaryHash = act;
    clearTimeout(enforceCachePolicy._pruneTimer);
    enforceCachePolicy._pruneTimer = setTimeout(() => {
      pruneOrphanPackFilesAsync().catch(e => console.warn('[cache] erro em prune diferido:', e && e.message ? e.message : e));
    }, 3500);
    if (enforceCachePolicy._pruneTimer.unref) enforceCachePolicy._pruneTimer.unref();
    saveCacheManifest();
  }

  function cors(res) {
    const reqOrigin = res && typeof res._msOrigin === 'string' ? res._msOrigin : '';
    const allowOrigin = (reqOrigin === 'null' || /^file:/i.test(reqOrigin) || /^http:\/\/127\.0\.0\.1(?::\d+)?$/i.test(reqOrigin))
      ? reqOrigin
      : 'null';
    res.setHeader('Access-Control-Allow-Origin', allowOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, X-MacStream, X-SubDL-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, X-MacStream-Source, X-MacStream-Fallback');
    res.setHeader('X-Content-Type-Options', 'nosniff');
  }
  function json(res, code, obj) {
    cors(res);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(obj));
  }

  function pickFile(torrent, idx, season, episode) {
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
    try { torrent.deselect(0, torrent.pieces.length - 1, false); } catch (e) {}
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
      const isPrimary = !cacheManifest.primaryHash || (torrent.infoHash && torrent.infoHash.toLowerCase() === cacheManifest.primaryHash);
      const rangeKey = `${fStart}:${fEnd}`;
      if (torrent._fullFileSelectedKey !== rangeKey) {
        torrent._fullFileSelectedKey = rangeKey;
        try { torrent.select(fStart, fEnd, isPrimary ? 1 : 0, false); } catch (e) {}
      }

      if (Array.isArray(torrent._critical)) torrent._critical.fill(false);
      const effectiveWindow = Math.max(512 * 1024, Number(windowBytes) || 16 * 1024 * 1024);
      const critCount = Math.max(2, Math.min(24, Math.ceil(effectiveWindow / per)));
      try { torrent.critical(firstMissing, Math.min(fEnd, firstMissing + critCount - 1)); } catch (e) {}
      if (byteOffset === 0 && /\.(mp4|m4v|mov)$/i.test(file.name || '')) {
        try { torrent.critical(Math.max(fStart, fEnd - 1), fEnd); } catch (e) {}
      }

      // Avança automaticamente a cabeça prioritária (sem desselecionar o resto do episódio!)
      if (isPrimary && !torrent._msSlidingHooked) {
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
    } catch (e) {}
  }

  const activePumps = new Map();
  function startReadAheadPump(infoHash, file, startByte = 0, spanBytes = 16 * 1024 * 1024) {
    if (!file) return;
    const pumpKey = `${infoHash}:${startByte > 0 ? 'seek' : 'head'}`;
    if (activePumps.has(pumpKey)) {
      const prev = activePumps.get(pumpKey);
      try {
        if (prev && typeof prev._msCleanup === 'function') prev._msCleanup();
        else if (prev) prev.destroy();
      } catch (e) {}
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
        try { sHead.destroy(); } catch (e) {}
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
    const hash = extractInfoHash(magnetOrBuf);
    if (hash) {
      const byHash = c.torrents.find(t => t.infoHash && t.infoHash.toLowerCase() === hash);
      if (byHash) return byHash;
    }
    try {
      const got = c.get(magnetOrBuf);
      if (got && typeof got.then !== 'function') return got;
    } catch (e) {}
    return null;
  }

  function kickTorrentWires(t) {
    if (!t) return;
    try {
      if (t.paused && typeof t.resume === 'function') t.resume();
      (t.wires || []).forEach(w => {
        try { w.interested(); } catch (e) {}
      });
      if (typeof t._update === 'function') t._update();
    } catch (e) {}
  }

  function injectMetadataIntoTorrent(c, hash, buf) {
    if (!hash || !isValidTorrentBuffer(buf)) return false;
    notifyTorrentBufWaiters(hash, buf);
    if (!c) return true;
    const t = findExistingTorrent(c, hash);
    if (!t || t.ready) return Boolean(t && t.ready);
    const savedPeers = [];
    try {
      (t.wires || []).forEach(w => {
        if (w && w.remoteAddress && w.remotePort) savedPeers.push(`${w.remoteAddress}:${w.remotePort}`);
      });
    } catch (e) {}
    const savedAnnounce = Array.from(new Set([...(Array.isArray(t.announce) ? t.announce : []), ...TRACKERS]));
    const tPath = t.path || getTorrentDir(hash);
    try {
      if (typeof t._onMetadata === 'function') {
        t._onMetadata(buf);
        t.once('ready', () => kickTorrentWires(t));
        if (t.ready) {
          kickTorrentWires(t);
          return true;
        }
      }
    } catch (e) {}
    setTimeout(() => {
      try {
        const cur = findExistingTorrent(c, hash);
        if (cur && !cur.ready) {
          try { cur.destroy({ destroyStore: false }); } catch (e) {}
          const nt = c.add(buf, { path: tPath, announce: savedAnnounce, deselect: true, strategy: 'sequential', uploads: 8, storeCacheSlots: 2 });
          attachWireMetadataHelper(nt, c, hash);
          savedPeers.forEach(addr => { try { nt.addPeer(addr); } catch (e) {} });
          nt.once('ready', () => kickTorrentWires(nt));
        }
      } catch (e) {}
    }, 180);
    return true;
  }

  function attachWireMetadataHelper(t, c, hash) {
    if (!t || t._msHooked) return;
    t._msHooked = true;
    if (hash) {
      fetchCachedTorrentBuffer(hash, 5000, onRequestTorrentBuf).then((buf) => {
        if (buf && !t.ready && !t.destroyed) {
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
      } catch (e) {}
    });
  }

  function registerCacheWatchers(torrent, file, idx, meta = {}) {
    if (!torrent || !file || !torrent.infoHash) return;
    const h = torrent.infoHash.toLowerCase();
    const fIdx = Number.isInteger(idx) && idx >= 0 ? idx : 0;
    const cKey = makeCacheKey(h, fIdx);
    const localPath = path.join(torrent.path || getTorrentDir(h), file.path);
    const prev = cacheManifest.items[cKey] || cacheManifest.items[h] || {};
    if (cacheManifest.items[h] && cKey !== h) delete cacheManifest.items[h];

    // PROTEÇÃO CRÍTICA: Nunca permite que metadados de outra série/filme (ex: Tulsa King vs The Office)
    // sobrescrevam um ficheiro que já pertence a outro imdbId na cache!
    const hasConflictImdb = Boolean(prev.imdbId && meta.imdbId && prev.imdbId !== meta.imdbId);
    const safeTitle = hasConflictImdb ? prev.title : (meta.title || prev.title || file.name);
    const safeImdbId = hasConflictImdb ? prev.imdbId : (meta.imdbId || prev.imdbId || '');
    const hasMetaSeason = meta.season !== undefined && meta.season !== null;
    const hasMetaEpisode = meta.episode !== undefined && meta.episode !== null;
    const safeType = hasConflictImdb ? prev.type : (meta.type || prev.type || (hasMetaSeason ? 'series' : 'movie'));
    const safeSeason = hasConflictImdb ? prev.season : (hasMetaSeason ? meta.season : (prev.season !== undefined ? prev.season : null));
    const safeEpisode = hasConflictImdb ? prev.episode : (hasMetaEpisode ? meta.episode : (prev.episode !== undefined ? prev.episode : null));
    const safePoster = hasConflictImdb ? prev.poster : (meta.poster || prev.poster || '');
    const safeBackdrop = hasConflictImdb ? prev.backdrop : (meta.backdrop || prev.backdrop || '');

    const prevTrulyComplete = Boolean(prev.completed && isDiskFileTrulyComplete(localPath, file.length, file, true));
    const diskComplete = isDiskFileTrulyComplete(localPath, file.length, file, prevTrulyComplete);

    const externalSubs = collectMatchingExternalSubs(torrent, file, safeSeason, safeEpisode);

    const entry = {
      ...prev,
      cacheKey: cKey,
      infoHash: h,
      fileIdx: fIdx,
      name: file.name,
      length: file.length,
      localPath,
      title: safeTitle,
      imdbId: safeImdbId,
      type: safeType,
      season: safeSeason,
      episode: safeEpisode,
      poster: safePoster,
      backdrop: safeBackdrop,
      magnet: meta.magnet || prev.magnet || '',
      explicitCache: Boolean(meta.explicitCache || prev.explicitCache),
      externalSubs,
      progress: diskComplete ? 1 : +(Math.max(file.progress || 0, prevTrulyComplete ? 1 : 0)).toFixed(4),
      completed: Boolean(diskComplete || file.progress >= 0.999),
      updatedAt: Date.now()
    };
    const mp4Path = getRemuxMp4Path(h, fIdx);
    if (fs.existsSync(mp4Path)) {
      entry.remuxMp4Path = mp4Path;
      entry.remuxReady = true;
    }
    cacheManifest.items[cKey] = entry;
    saveCacheManifest();

    if (entry.completed) {
      if (typeof releasePreloadThrottleRef === 'function') releasePreloadThrottleRef(h, fIdx);
      triggerAutoRemuxIfNeeded(h, fIdx, localPath, file.name);
    }

    const hookProp = `_msCacheHooked_${fIdx}`;
    if (!torrent[hookProp]) {
      torrent[hookProp] = true;
      let lastSave = 0;
      torrent.on('download', () => {
        const now = Date.now();
        const cur = cacheManifest.items[cKey];
        if (!cur) return;
        cur.progress = cur.completed ? 1 : +(file.progress || torrent.progress || 0).toFixed(4);
        cur.downloaded = torrent.downloaded || 0;
        cur.updatedAt = now;
        if (file.progress >= 0.999 && !cur.completed) {
          cur.completed = true;
          cur.progress = 1;
          saveCacheManifest();
          if (typeof releasePreloadThrottleRef === 'function') releasePreloadThrottleRef(h, fIdx);
          triggerAutoRemuxIfNeeded(h, fIdx, localPath, file.name);
        } else if (now - lastSave > 4000) {
          lastSave = now;
          saveCacheManifest();
        }
      });
      torrent.on('done', () => {
        const cur = cacheManifest.items[cKey];
        if (cur) {
          cur.completed = true;
          cur.progress = 1;
          cur.updatedAt = Date.now();
          saveCacheManifest();
        }
        if (typeof releasePreloadThrottleRef === 'function') releasePreloadThrottleRef(h, fIdx);
        triggerAutoRemuxIfNeeded(h, fIdx, localPath, file.name);
      });
    }
  }

  const activeAltMap = new Map();

  const videoHashCache = {};
  let releasePreloadThrottleRef = null;
  const { startTorrent, releaseDownloadThrottle, releasePreloadThrottleIfPrimaryDone, preloadTorrent } = createTorrentLifecycle({ fs, path, ffmpegPath, videoHashCache, MAX_CACHED_EPISODES, MAX_VIDEO_FILE_BYTES, activeAltMap, torrentBufCache, fetchCachedTorrentBuffer, computeFileVideoHash: (...a) => computeFileVideoHash(...a), computeOsdbHashFromDiskFile, extractInfoHash, hasAnyCacheForHash, getTorrentDir, buildCleanInput, fileHasConflictingEpisode, getClient, getExistingClient: () => client, findExistingTorrent, kickTorrentWires, attachWireMetadataHelper, onRequestTorrentBuf, cacheManifest, makeCacheKey, getCacheEntry, saveCacheManifest, isDiskFileTrulyComplete, pickFile, prioritizeFilePieces, registerCacheWatchers, enforceCachePolicy, collectMatchingExternalSubs, triggerAutoRemuxIfNeeded });
  releasePreloadThrottleRef = releasePreloadThrottleIfPrimaryDone;
  function findFile(hash, idx) {
    const h = String(hash || '').toLowerCase();
    if (client) {
      const t = client.torrents.find(x => x.infoHash && x.infoHash.toLowerCase() === h);
      if (t && t.files && t.files[idx]) return { torrent: t, file: t.files[idx] };
    }
    // Fallback se o ficheiro já estiver 100% em cache no disco mesmo sem torrent ativo
    const entry = getCacheEntry(h, idx);
    if (entry && entry.localPath && fs.existsSync(entry.localPath) && (idx === undefined || entry.fileIdx === idx)) {
      try {
        const dlBase = fs.realpathSync(DL_DIR);
        const resolved = fs.realpathSync(entry.localPath);
        if (resolved !== dlBase && !resolved.startsWith(dlBase + path.sep)) return null;
        const st = fs.statSync(resolved);
        if (!st.isFile() || st.size <= 0) return null;
        if (entry.completed && !isDiskFileTrulyComplete(resolved, entry.length || st.size, null, true)) return null;
        return {
          torrent: null,
          file: {
            name: entry.name || path.basename(resolved),
            length: st.size,
            path: path.relative(dlBase, resolved),
            progress: 1,
            createReadStream: (opts) => fs.createReadStream(resolved, opts)
          }
        };
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  function dirSize(dir, isRoot = true) {
    if (isRoot && cachedDirBytes >= 0 && (Date.now() - cachedDirBytesAt) < 4000) {
      return cachedDirBytes;
    }
    let total = 0;
    try {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'cache-state.json' || e.name === 'user-state.json' || e.name === '_models') continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) total += dirSize(p, false);
        else try { const st = fs.statSync(p); total += st.blocks ? Math.min(st.size, st.blocks * 512) : st.size; } catch (x) {}
      }
    } catch (e) {}
    if (isRoot) {
      cachedDirBytes = total;
      cachedDirBytesAt = Date.now();
    }
    return total;
  }

  const { serveDiskFileRange, serveFile } = createDiskServeHelpers({ fs, cors, json, MIME, getCacheEntry, isDiskFileTrulyComplete, prioritizeFilePieces, kickTorrentWires, makeCacheKey, acquireStreamRef, releaseStreamRef });

  const activeMuxStart = {};

  const tracksCache = {};
  const tracksInFlight = {};
  const { probeTracks, serveEmbeddedSub, computeFileVideoHash } = createMediaProbeHelpers({ fs, spawn, ffmpegPath, SELF, videoHashCache, probeProcs, runFF, findFile, resolveLocalFilePath, isFileRangeOnDisk, tracksCache, tracksInFlight, makeCacheKey, parseTracksFromStderr, cors, json, getCacheEntry, isDiskFileTrulyComplete, computeOsdbHashFromDiskFile, computeOsdbHashFromBuffers, prioritizeFilePieces, kickTorrentWires });
  const { probeKeyframe } = createKeyframeProber({
    ffmpegPath,
    SELF,
    findFile,
    tracksCache,
    makeCacheKey,
    isFileRangeOnDisk,
    runFF,
    probeProcs
  });

  const { hasAudioSignal, serveEnvelope, serveSilencedetect, serveTranscode } = createAudioProbeHelpers({ spawn, ffmpegPath, SELF, transcodeProcs, envelopeProcs, runFF, killGroup, tracksCache, parseSilencedetectToSpeech, parseTracksFromStderr, makeCacheKey, probeTracks, probeKeyframe, cors, json, findFile, getCacheEntry, isDiskFileTrulyComplete, isFileRangeOnDisk, prioritizeFilePieces, startReadAheadPump, kickTorrentWires, activeMuxStart, port, token, acquireStreamRef, releaseStreamRef, resolveAacEncoder, shouldFallbackFromAacAt });
  const { serveVad } = createVadProbeHelpers({ fs, path, https, ffmpegPath, SELF, DL_DIR, envelopeProcs, runFF, killGroup, tracksCache, makeCacheKey, probeTracks, json, findFile, isFileRangeOnDisk });
  const { serveWhisperAnchor } = createWhisperAnchorHelpers({ fs, path, spawn, ffmpegPath, SELF, DL_DIR, envelopeProcs, runFF, killGroup, tracksCache, makeCacheKey, probeTracks, json, findFile, isFileRangeOnDisk });

  const isTestEnv = path.basename(DL_DIR).startsWith('ms-');
  const {
    isPrivateOrLoopbackIp,
    createSafeDnsLookup,
    isSafeIptvUrl
  } = createSsrfGuard({ port, isTestEnv });
  const iptvHandler = createIptvHandler({
    SELF,
    ffmpegPath,
    runFF,
    iptvProcs,
    iptvProxyReqs,
    closeIptvScreen,
    isSafeIptvUrl,
    createSafeDnsLookup,
    isTestEnv,
    cors,
    json,
    log: (tag, msg) => console.error(`[${tag}]`, msg)
  });

  function readBodyWithLimit(req, maxBytes) {
    return new Promise((resolve, reject) => {
      const hardCap = maxBytes + 8 * 1024 * 1024;
      const cl = parseInt(req.headers['content-length'] || '0', 10);
      if (cl > hardCap) return resolve({ tooBig: true, body: '' });
      const chunks = [];
      let total = 0;
      let over = cl > maxBytes;
      let settled = false;
      const done = (val) => { if (!settled) { settled = true; resolve(val); } };
      req.on('data', (ch) => {
        total += ch.length;
        if (total > maxBytes) {
          over = true;
          chunks.length = 0;
          if (total > hardCap) {
            try { req.destroy(); } catch (e) {}
            done({ tooBig: true, body: '' });
          }
          return;
        }
        if (!over) chunks.push(ch);
      });
      req.on('end', () => done(over ? { tooBig: true, body: '' } : { tooBig: false, body: Buffer.concat(chunks).toString('utf8') }));
      req.on('error', (err) => {
        if (over) return done({ tooBig: true, body: '' });
        if (!settled) { settled = true; reject(err); }
      });
    });
  }

  const server = http.createServer(createHttpRouter({ fs, path, http, https, zlib, LOG, introProcs, killGroup, killPlaybackProcs, BACKUP_DIR, MIN_FREE_DISK_BYTES, activeAltMap, extractInfoHash, fileHasConflictingEpisode, httpsJsonGet, isValidTorrentBuffer, BACKUP_NAME_RE, listAutoBackups, sanitizeUserStateObject, writeUserStateAtomically, getDiskFreeBytes, prioritizeFilePieces, startReadAheadPump, kickTorrentWires, token, DL_DIR, SELF, port, ffmpegPath, cors, json, readBodyWithLimit, iptvHandler, loadUserStateFromDisk, saveUserStateToDisk, startTorrent, preloadTorrent, findFile, getClient, getClientIfAny: () => client, getBatteryMode: () => batteryMode, getReportTelemetry: () => { const mem = process.memoryUsage(); return { memory: { rssBytes: mem.rss, heapUsedBytes: mem.heapUsed }, streams: { activeStreamRefs: activeStreamRefs.size, activePumps: activePumps.size, deferredRemux: deferredRemuxQueue.size }, ffmpegProcs: { remux: remuxProcs.size, transcode: transcodeProcs.size, iptv: iptvProcs.size, intro: introProcs.size, envelope: envelopeProcs.size, probe: probeProcs.size } }; }, getCacheEntry, makeCacheKey, cacheManifest, saveCacheManifest, flushCacheManifestSync, evictCacheEntry, evictCacheBySeries, pruneOrphanPackFiles, dirSize, invalidateDirSizeCache, getRemuxMp4Path, serveDiskFileRange, serveFile, serveTranscode, serveEmbeddedSub, serveEnvelope, serveSilencedetect, serveVad, serveWhisperAnchor, probeTracks, probeKeyframe, computeFileVideoHash, computePieceMap, isFileRangeOnDisk, isDiskFileTrulyComplete, triggerAutoRemuxIfNeeded, clearDeferredRemuxQueue, releaseDownloadThrottle, injectMetadataIntoTorrent, collectMatchingExternalSubs, detectIntroFromSilenceLog, runFF, activeMuxStart, isSafeIptvUrl, createSafeDnsLookup, isPrivateOrLoopbackIp, killAllProcs, activePumps }));

  server.on('error', (e) => console.error('[engine] servidor:', e.message));
  server.listen(port, '127.0.0.1');

  const engineApi = {
    port,
    server,
    injectTorrent(hash, buf) {
      return injectMetadataIntoTorrent(getClient(), hash, buf);
    },
    setBattery(on) { batteryMode = !!on; if (client) { try { client.maxConns = batteryMode ? 60 : 120; } catch (_) {} } },
    stop() {
      console.error = origErr;
      if (startupRemuxTimer) { clearTimeout(startupRemuxTimer); startupRemuxTimer = null; }
      if (enforceCachePolicy._pruneTimer) { clearTimeout(enforceCachePolicy._pruneTimer); enforceCachePolicy._pruneTimer = null; }
      clearDeferredRemuxQueue();
      killAllProcs();
      for (const [, s] of activePumps) { try { if (s && typeof s._msCleanup === 'function') s._msCleanup(); else if (s) s.destroy(); } catch (e) {} }
      activePumps.clear();
      flushCacheManifestSync();
      try { server.close(); } catch (e) {}
      if (client) {
        if (client._msStallTimer) {
          clearInterval(client._msStallTimer);
          client._msStallTimer = null;
        }
        try { client.destroy(); } catch (e) {}
        client = null;
      }
      if (isTempTestDir) {
        try { fs.rmSync(DL_DIR, { recursive: true, force: true }); } catch (e) {}
      }
    }
  };
  if (isTestEnv || process.env.MACSTREAM_TEST_HOOKS === '1') {
    engineApi._testHooks = {
      cacheManifest,
      deferredRemuxQueue,
      evictCacheEntry,
      scheduleDeferredRemux,
      drainDeferredRemuxOnce,
      getClient,
      getClientIfAny: () => client,
      startReadAheadPump,
      activePumps,
      saveCacheManifest,
      flushCacheManifestSync,
      resolveLocalFilePath,
      isFileRangeOnDisk,
      pruneOrphanPackFiles,
      invalidateLocalPathCache
    };
  }
  return engineApi;
}

function shouldFallbackFromAacAt(code, aacEnc, errTail) {
  if (aacEnc !== 'aac_at') return false;
  if (code === 0 || code === null || code === undefined) return false;
  const txt = String(errTail || '');
  return /\b(aac_at|audiotoolbox|encoder|unknown encoder|error initializing output stream|cannot open|failed to open|audio encoder|avcodec_open2)\b/i.test(txt);
}

module.exports = { startEngine, shouldFallbackFromAacAt, parseEpisodeCodesFromText, fileHasConflictingEpisode, fileMatchesEpisode, computeOsdbHashFromBuffers, computeOsdbHashFromDiskFile, parseSilencedetectToSpeech, detectIntroFromSilenceLog, parseTracksFromStderr };
