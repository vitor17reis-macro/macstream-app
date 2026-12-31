"use strict";

const { getBoundedRecord, setBoundedRecord } = require('./bounded-cache');

const TRACKS_CACHE_MAX = 60;
const VIDEO_HASH_CACHE_MAX = 60;

function createMediaProbeHelpers({ fs, spawn, ffmpegPath, SELF, videoHashCache, probeProcs, runFF, findFile, resolveLocalFilePath, isFileRangeOnDisk, tracksCache, tracksInFlight, makeCacheKey, parseTracksFromStderr, cors, json, getCacheEntry, isDiskFileTrulyComplete, computeOsdbHashFromDiskFile, computeOsdbHashFromBuffers, prioritizeFilePieces, kickTorrentWires }) {
  function probeTracks(hash, idx) {
    const key = makeCacheKey(hash, idx);
    const cachedTrack = getBoundedRecord(tracksCache, key);
    if (cachedTrack) return Promise.resolve(cachedTrack);
    if (tracksInFlight[key]) return tracksInFlight[key];
    const prom = new Promise((resolve) => {
      if (!ffmpegPath) return resolve({ ok: false, error: 'ffmpeg não disponível.' });
      const found = findFile(hash, idx);
      const localPath = isFileRangeOnDisk(found && found.torrent, found && found.file, hash, idx, 0, 2 * 1024 * 1024);
      const inputTarget = localPath || `${SELF}/stream/${hash}/${idx}`;
      let err = '';
      const ffArgs = ['-hide_banner'];
      if (!localPath) ffArgs.push('-seekable', '0');
      ffArgs.push('-probesize', '1M', '-analyzeduration', '1000000', '-i', inputTarget);
      const ff = runFF(ffArgs, { stdio: ['ignore', 'ignore', 'pipe'] }, probeProcs);
      const to = setTimeout(() => { try { ff.kill('SIGKILL'); } catch (e) { console.warn('[media-probe] timeout kill probeTracks falhou:', e && e.message ? e.message : e); } }, 10000);
      ff.stderr.on('data', d => { err += d; if (err.length > 80000) { try { ff.kill('SIGKILL'); } catch (e) { console.warn('[media-probe] stderr-cap kill probeTracks falhou:', e && e.message ? e.message : e); } } });
      ff.on('error', () => { clearTimeout(to); resolve({ ok: false }); });
      ff.on('close', () => {
        clearTimeout(to);
        const out = parseTracksFromStderr(err);
        if (out.ok) setBoundedRecord(tracksCache, key, out, TRACKS_CACHE_MAX);
        resolve(out);
      });
    }).finally(() => { delete tracksInFlight[key]; });
    tracksInFlight[key] = prom;
    return prom;
  }

  const extractedSubCache = {};
  const EXTRACTED_SUB_CACHE_MAX = 30;
  function serveEmbeddedSub(req, res, hash, idx, subIdx) {
    const key = `${hash.toLowerCase()}:${idx}:s:${subIdx}`;
    const cachedVtt = getBoundedRecord(extractedSubCache, key);
    if (cachedVtt) {
      cors(res);
      res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8' });
      return res.end(cachedVtt);
    }
    if (!ffmpegPath) return json(res, 501, { ok: false, error: 'ffmpeg não disponível.' });
    const found = findFile(hash, idx);
    const localPath = isFileRangeOnDisk(found && found.torrent, found && found.file, hash, idx, 0, 4 * 1024 * 1024);
    const ff = runFF([
      '-hide_banner', '-loglevel', 'error', '-probesize', '2M', '-analyzeduration', '2000000',
      '-i', localPath || `${SELF}/stream/${hash}/${idx}`,
      '-map', `0:s:${subIdx}`, '-f', 'webvtt', 'pipe:1'
    ], { stdio: ['ignore', 'pipe', 'pipe'] }, probeProcs);
    const chunks = [];
    let errTail = '';
    const to = setTimeout(() => { try { ff.kill('SIGKILL'); } catch (e) { console.warn('[media-probe] timeout kill embeddedSub falhou:', e && e.message ? e.message : e); } }, 25000);
    ff.stdout.on('data', d => chunks.push(d));
    if (ff.stderr) {
      ff.stderr.on('data', d => { errTail = (errTail + String(d)).slice(-2048); });
    }
    ff.on('error', (err) => {
      clearTimeout(to);
      console.warn('[media-probe] erro ao extrair legenda embutida:', err && err.message ? err.message : err);
      if (!res.headersSent) json(res, 502, { ok: false });
    });
    ff.on('close', () => {
      clearTimeout(to);
      const vtt = Buffer.concat(chunks).toString('utf8');
      if (vtt && vtt.includes('-->')) {
        setBoundedRecord(extractedSubCache, key, vtt, EXTRACTED_SUB_CACHE_MAX);
        if (!res.headersSent) {
          cors(res);
          res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8' });
          res.end(vtt);
        }
      } else if (!res.headersSent) {
        if (errTail.trim()) console.warn('[media-probe] legenda embutida sem pistas:', errTail.trim().slice(0, 180));
        json(res, 404, { ok: false, error: 'Legenda embutida vazia ou baseada em imagem.' });
      }
    });
    res.on('close', () => { try { ff.kill('SIGKILL'); } catch (e) { console.warn('[media-probe] close kill embeddedSub falhou:', e && e.message ? e.message : e); } });
  }


  const videoHashInFlight = {};

  function computeFileVideoHash(hash, idx, timeoutMs = 3000) {
    const h = String(hash || '').toLowerCase();
    const ck = makeCacheKey(h, idx);
    const cachedVh = getBoundedRecord(videoHashCache, ck);
    if (cachedVh) return Promise.resolve(cachedVh);
    if (videoHashInFlight[ck]) return videoHashInFlight[ck];

    const prom = new Promise((resolve) => {
      const CHUNK = 65536;
      const found = findFile(h, idx);
      if (!found || !found.file || !(found.file.length >= CHUNK * 2)) return resolve(null);
      const total = found.file.length;

      // 1. Se o episódio já está 100% consolidado em disco (não sparse), calcula em < 1ms!
      const entDisk = getCacheEntry(h, idx);
      const fullDiskPath = resolveLocalFilePath(found.torrent, found.file, h, idx);
      if (fullDiskPath && isDiskFileTrulyComplete(fullDiskPath, total, found.file, Boolean(entDisk && entDisk.completed))) {
        const vh = computeOsdbHashFromDiskFile(fullDiskPath);
        if (vh) {
          setBoundedRecord(videoHashCache, ck, vh, VIDEO_HASH_CACHE_MAX);
          if (entDisk) entDisk.videoHash = vh;
          return resolve(vh);
        }
      }

      if (!found.torrent || timeoutMs <= 0) return resolve(null);

      // 2. Prioriza a primeira e a última peça do ficheiro no enxame P2P e lê os dois blocos de 64 KB
      const markedCriticalPieces = [];
      try {
        const per = found.torrent.pieceLength || 262144;
        const fStart = Number.isInteger(found.file._startPiece) ? found.file._startPiece : Math.floor((found.file.offset || 0) / per);
        const fEnd = Number.isInteger(found.file._endPiece) ? found.file._endPiece : Math.floor(((found.file.offset || 0) + total - 1) / per);
        const headEnd = Math.min(fEnd, fStart + 1);
        const tailStart = Math.max(fStart, fEnd - 1);
        if (Array.isArray(found.torrent._critical)) {
          for (let p = fStart; p <= headEnd; p++) if (!found.torrent._critical[p]) markedCriticalPieces.push(p);
          for (let p = tailStart; p <= fEnd; p++) if (!found.torrent._critical[p] && !markedCriticalPieces.includes(p)) markedCriticalPieces.push(p);
        }
        found.torrent.critical(fStart, headEnd);
        found.torrent.critical(tailStart, fEnd);
      } catch (e) { console.warn('[media-probe] marcação de peças críticas falhou:', e && e.message ? e.message : e); }
      const releaseCriticalPieces = () => {
        try {
          if (markedCriticalPieces.length && found.torrent && Array.isArray(found.torrent._critical)) {
            for (const p of markedCriticalPieces) found.torrent._critical[p] = false;
          }
        } catch (e) { console.warn('[media-probe] libertação de peças críticas falhou:', e && e.message ? e.message : e); }
      };

      const readSlice = (startByte, endByte) => new Promise((resSlice) => {
        let s = null;
        const chunks = [];
        let len = 0, done = false;
        const finish = (buf) => {
          if (done) return;
          done = true;
          try { if (s) s.destroy(); } catch (e) { console.warn('[media-probe] destroy stream videoHash falhou:', e && e.message ? e.message : e); }
          resSlice(buf);
        };
        const to = setTimeout(() => finish(null), timeoutMs);
        try {
          s = found.file.createReadStream({ start: startByte, end: endByte });
          s.on('data', d => {
            chunks.push(d);
            len += d.length;
            if (len >= CHUNK) {
              clearTimeout(to);
              finish(Buffer.concat(chunks, len).subarray(0, CHUNK));
            }
          });
          s.on('end', () => {
            clearTimeout(to);
            finish(len >= CHUNK ? Buffer.concat(chunks, len).subarray(0, CHUNK) : null);
          });
          s.on('error', () => { clearTimeout(to); finish(null); });
        } catch (e) {
          clearTimeout(to);
          finish(null);
        }
      });

      Promise.all([
        readSlice(0, CHUNK - 1),
        readSlice(total - CHUNK, total - 1)
      ]).then(([headBuf, tailBuf]) => {
        releaseCriticalPieces();
        const vh = computeOsdbHashFromBuffers(total, headBuf, tailBuf);
        if (vh) {
          setBoundedRecord(videoHashCache, ck, vh, VIDEO_HASH_CACHE_MAX);
          const ent = getCacheEntry(h, idx);
          if (ent) ent.videoHash = vh;
        }
        resolve(vh || null);
      }).catch(() => {
        releaseCriticalPieces();
        resolve(null);
      });
    }).finally(() => { delete videoHashInFlight[ck]; });

    videoHashInFlight[ck] = prom;
    return prom;
  }
  function clearExtractedSubCache(hashPrefix = '') {
    const raw = String(hashPrefix || '').trim().toLowerCase();
    const rawNoColon = raw.endsWith(':') ? raw.slice(0, -1) : raw;
    const prefix = raw ? `${rawNoColon}:` : '';
    for (const k of Object.keys(extractedSubCache)) {
      const kl = k.toLowerCase();
      if (!prefix || kl === rawNoColon || kl.startsWith(prefix)) delete extractedSubCache[k];
    }
  }
  function getExtractedSubCacheSize() {
    return Object.keys(extractedSubCache).length;
  }

  return { probeTracks, serveEmbeddedSub, computeFileVideoHash, extractedSubCache, clearExtractedSubCache, getExtractedSubCacheSize };
}

module.exports = { createMediaProbeHelpers };
