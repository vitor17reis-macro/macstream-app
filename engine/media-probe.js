"use strict";

function createMediaProbeHelpers({ fs, spawn, ffmpegPath, SELF, videoHashCache, probeProcs, runFF, findFile, resolveLocalFilePath, isFileRangeOnDisk, tracksCache, tracksInFlight, makeCacheKey, parseTracksFromStderr, cors, json, getCacheEntry, isDiskFileTrulyComplete, computeOsdbHashFromDiskFile, computeOsdbHashFromBuffers, prioritizeFilePieces, kickTorrentWires }) {
  function probeTracks(hash, idx) {
    const key = makeCacheKey(hash, idx);
    if (tracksCache[key]) return Promise.resolve(tracksCache[key]);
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
      const to = setTimeout(() => { try { ff.kill('SIGKILL'); } catch (e) {} }, 10000);
      ff.stderr.on('data', d => { err += d; if (err.length > 80000) { try { ff.kill('SIGKILL'); } catch (e) {} } });
      ff.on('error', () => { clearTimeout(to); resolve({ ok: false }); });
      ff.on('close', () => {
        clearTimeout(to);
        const out = parseTracksFromStderr(err);
        if (out.ok) tracksCache[key] = out;
        resolve(out);
      });
    }).finally(() => { delete tracksInFlight[key]; });
    tracksInFlight[key] = prom;
    return prom;
  }

  const extractedSubCache = {};
  function serveEmbeddedSub(req, res, hash, idx, subIdx) {
    const key = `${hash.toLowerCase()}:${idx}:s:${subIdx}`;
    if (extractedSubCache[key]) {
      cors(res);
      res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8' });
      return res.end(extractedSubCache[key]);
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
    const to = setTimeout(() => { try { ff.kill('SIGKILL'); } catch (e) {} }, 25000);
    ff.stdout.on('data', d => chunks.push(d));
    ff.on('error', () => { clearTimeout(to); if (!res.headersSent) json(res, 502, { ok: false }); });
    ff.on('close', () => {
      clearTimeout(to);
      const vtt = Buffer.concat(chunks).toString('utf8');
      if (vtt && vtt.includes('-->')) {
        extractedSubCache[key] = vtt;
        if (!res.headersSent) {
          cors(res);
          res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8' });
          res.end(vtt);
        }
      } else if (!res.headersSent) {
        json(res, 404, { ok: false, error: 'Legenda embutida vazia ou baseada em imagem.' });
      }
    });
    res.on('close', () => { try { ff.kill('SIGKILL'); } catch (e) {} });
  }


  const videoHashInFlight = {};

  function computeFileVideoHash(hash, idx, timeoutMs = 3000) {
    const h = String(hash || '').toLowerCase();
    const ck = makeCacheKey(h, idx);
    if (videoHashCache[ck]) return Promise.resolve(videoHashCache[ck]);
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
          videoHashCache[ck] = vh;
          if (entDisk) entDisk.videoHash = vh;
          return resolve(vh);
        }
      }

      if (!found.torrent || timeoutMs <= 0) return resolve(null);

      // 2. Prioriza a primeira e a última peça do ficheiro no enxame P2P e lê os dois blocos de 64 KB
      try {
        const per = found.torrent.pieceLength || 262144;
        const fStart = Number.isInteger(found.file._startPiece) ? found.file._startPiece : Math.floor((found.file.offset || 0) / per);
        const fEnd = Number.isInteger(found.file._endPiece) ? found.file._endPiece : Math.floor(((found.file.offset || 0) + total - 1) / per);
        found.torrent.critical(fStart, Math.min(fEnd, fStart + 1));
        found.torrent.critical(Math.max(fStart, fEnd - 1), fEnd);
      } catch (e) {}

      const readSlice = (startByte, endByte) => new Promise((resSlice) => {
        let s = null;
        const chunks = [];
        let len = 0, done = false;
        const finish = (buf) => {
          if (done) return;
          done = true;
          try { if (s) s.destroy(); } catch (e) {}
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
        const vh = computeOsdbHashFromBuffers(total, headBuf, tailBuf);
        if (vh) {
          videoHashCache[ck] = vh;
          const ent = getCacheEntry(h, idx);
          if (ent) ent.videoHash = vh;
        }
        resolve(vh || null);
      }).catch(() => resolve(null));
    }).finally(() => { delete videoHashInFlight[ck]; });

    videoHashInFlight[ck] = prom;
    return prom;
  }
  return { probeTracks, serveEmbeddedSub, computeFileVideoHash };
}

module.exports = { createMediaProbeHelpers };
