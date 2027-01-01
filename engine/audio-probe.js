"use strict";

const { getBoundedRecord, setBoundedRecord } = require('./bounded-cache');
const { getAacAtDownmixFilter, isSurroundAudioChannel } = require('./remux-helpers');

function buildSilenceFilterChain({ isSurround = false, useCenterChannel = true, thresholdDb = -30 } = {}) {
  const thr = Number.isFinite(Number(thresholdDb)) ? Number(thresholdDb) : -30;
  const base = `highpass=f=300,lowpass=f=3400,silencedetect=n=${thr}dB:d=0.30`;
  return (isSurround && useCenterChannel) ? `pan=mono|c0=FC,${base}` : base;
}

function createAudioProbeHelpers({ spawn, ffmpegPath, SELF, transcodeProcs, envelopeProcs, runFF, killGroup, tracksCache, parseSilencedetectToSpeech, parseTracksFromStderr, makeCacheKey, probeTracks, probeKeyframe, cors, json, findFile, getCacheEntry, isDiskFileTrulyComplete, isFileRangeOnDisk, prioritizeFilePieces, startReadAheadPump, kickTorrentWires, activeMuxStart, port, token, acquireStreamRef = () => {}, releaseStreamRef = () => {}, resolveAacEncoder = () => (process.platform === 'darwin' ? 'aac_at' : 'aac'), shouldFallbackFromAacAt = (code, aacEnc, errTail) => aacEnc === 'aac_at' && code !== 0 && code !== null && code !== undefined && /\b(aac_at|audiotoolbox|encoder|unknown encoder|error initializing output stream|cannot open|failed to open|audio encoder|avcodec_open2)\b/i.test(String(errTail || '')) }) {
  function hasAudioSignal(buf) {
    if (!buf || buf.length < 16000 * 15) return false;
    const samples = new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 2));
    let active = 0;
    const step = Math.max(1, Math.floor(samples.length / 4000));
    for (let i = 0; i < samples.length; i += step) {
      if (Math.abs(samples[i]) > 24) {
        active++;
        if (active > 40) return true;
      }
    }
    return false;
  }

  const envelopeCache = {};
  const AUDIO_CACHE_MAX = 30;
  function serveEnvelope(req, res, hash, idx, startSec, durSec, audioN = 0) {
    if (!ffmpegPath) return json(res, 501, { ok: false, error: 'ffmpeg não disponível.' });
    const dur = Math.min(360, Math.max(30, durSec || 180));
    const aIdx = Math.max(0, parseInt(audioN, 10) || 0);
    const envKey = `${hash.toLowerCase()}:${idx}:${aIdx}:${Math.round(startSec)}:${Math.round(dur)}`;
    const cachedEnv = getBoundedRecord(envelopeCache, envKey);
    if (cachedEnv) {
      return json(res, 200, { ok: true, rate: 100, start: startSec, env: cachedEnv, cached: true });
    }
    killGroup(envelopeProcs);
    const found = findFile(hash, idx);
    const cacheKey = makeCacheKey(hash, idx);

    (async () => {
      let cached = getBoundedRecord(tracksCache, cacheKey);
      if (!cached || !(cached.duration > 0)) {
        try { cached = await probeTracks(hash, idx); } catch (e) { console.warn('[audio-probe] probeTracks falhou:', e && e.message ? e.message : e); }
      }
      if (res.destroyed) return;
      if (res.headersSent) return;
      let approxByte = 0;
      if (found && found.file && startSec > 0 && cached && cached.duration > 0) {
        approxByte = Math.floor(Math.min(0.99, startSec / cached.duration) * found.file.length);
      }
      const directDiskPath = isFileRangeOnDisk(found && found.torrent, found && found.file, hash, idx, approxByte, 3 * 1024 * 1024);

      const run = (af) => new Promise((resolve) => {
        const args = ['-hide_banner', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1', '-probesize', directDiskPath ? '1M' : '2M', '-analyzeduration', directDiskPath ? '1000000' : '1500000'];
        if (startSec > 0) args.push('-ss', String(startSec), '-accurate_seek');
        else if (!directDiskPath) args.push('-seekable', '0');
        args.push('-i', directDiskPath || `${SELF}/stream/${hash}/${idx}?bg=1`, '-t', String(dur), '-vn', '-map', `0:a:${aIdx}?`, '-af', af, '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1');
        const ff = runFF(args, { stdio: ['ignore', 'pipe', 'pipe'] }, envelopeProcs);
        const chunks = []; let err = '';
        const to = setTimeout(() => { try { ff.kill('SIGKILL'); } catch (e) { console.warn('[audio-probe] timeout kill envelope falhou:', e && e.message ? e.message : e); } }, 35000);
        ff.stdout.on('data', d => chunks.push(d));
        ff.stderr.on('data', d => { err += String(d); });
        const onClose = () => { try { ff.kill('SIGKILL'); } catch (e) { console.warn('[audio-probe] close kill envelope falhou:', e && e.message ? e.message : e); } };
        ff.on('error', () => { clearTimeout(to); res.removeListener('close', onClose); resolve({ buf: Buffer.alloc(0), err: 'spawn' }); });
        ff.on('close', () => { clearTimeout(to); res.removeListener('close', onClose); resolve({ buf: Buffer.concat(chunks), err }); });
        res.on('close', onClose);
      });

      const band = 'highpass=f=250,lowpass=f=3400';
      const audioTrack = (cached && cached.audio && (cached.audio[aIdx] || cached.audio[0])) || null;
      const chInfo = audioTrack ? (audioTrack.ch || '') : '';
      const isSurround = /5\.1|7\.1|6\.1|quad|5\.0|side/i.test(chInfo);
      let r = null;
      if (isSurround) {
        r = await run('pan=mono|c0=FC,' + band);
      }
      if ((!r || !hasAudioSignal(r.buf)) && !res.destroyed) {
        r = await run(band);
      }
      if (res.destroyed) return;
      if (res.headersSent) return;
      if (!hasAudioSignal(r.buf)) return json(res, 502, { ok: false, error: 'Sem áudio suficiente para analisar.' });
      const x = new Int16Array(r.buf.buffer, r.buf.byteOffset, Math.floor(r.buf.length / 2));
      const fr = 80, n = Math.floor(x.length / fr), out = Buffer.alloc(n);
      for (let k = 0; k < n; k++) {
        let sum = 0;
        for (let i = 0; i < fr; i++) { const v = x[k * fr + i] / 32768; sum += v * v; }
        const lg = Math.log(Math.sqrt(sum / fr) + 1e-4);
        out[k] = Math.max(0, Math.min(255, Math.round((lg + 9.21) / 9.21 * 255)));
      }
      const b64 = out.toString('base64');
      setBoundedRecord(envelopeCache, envKey, b64, AUDIO_CACHE_MAX);
      if (!res.destroyed && !res.headersSent) json(res, 200, { ok: true, rate: 100, start: startSec, env: b64 });
    })().catch((e) => { if (!res.destroyed && !res.headersSent) { try { json(res, 500, { ok: false, error: String(e && e.message || e) }); } catch (x) { console.warn('[audio-probe] falha ao responder 500:', x && x.message ? x.message : x); } } });
  }

  const silenceCache = {};
  const goodWindowStartCache = {};
  const GOOD_WINDOW_CACHE_MAX = 60;
  function serveSilencedetect(req, res, hash, idx, startSec, durSec, audioN = 0) {
    if (!ffmpegPath) return json(res, 501, { ok: false, error: 'ffmpeg não disponível.' });
    const dur = Math.min(240, Math.max(20, durSec || 75));
    const aIdx = Math.max(0, parseInt(audioN, 10) || 0);
    const sKey = `${hash.toLowerCase()}:${idx}:${aIdx}:${Math.round(startSec)}:${Math.round(dur)}`;
    const cachedSilence = getBoundedRecord(silenceCache, sKey);
    if (cachedSilence) {
      const cIntervals = Array.isArray(cachedSilence) ? cachedSilence : (cachedSilence.intervals || []);
      const cCenter = Array.isArray(cachedSilence) ? false : Boolean(cachedSilence.centerChannel);
      const cThr = Array.isArray(cachedSilence) ? -30 : (cachedSilence.thresholdDb ?? -30);
      const cUsedStart = Array.isArray(cachedSilence) ? startSec : (cachedSilence.usedStart ?? startSec);
      return json(res, 200, { ok: true, start: startSec, usedStart: cUsedStart, dur, intervals: cIntervals, centerChannel: cCenter, thresholdDb: cThr, attempts: 0, cached: true });
    }
    killGroup(envelopeProcs);
    const found = findFile(hash, idx);
    const cacheKey = makeCacheKey(hash, idx);

    (async () => {
      let cached = getBoundedRecord(tracksCache, cacheKey);
      if (!cached || !(cached.duration > 0)) {
        try { cached = await probeTracks(hash, idx); } catch (e) { console.warn('[audio-probe] probeTracks falhou:', e && e.message ? e.message : e); }
      }
      if (res.destroyed) return;
      if (res.headersSent) return;
      const resolveDirectPath = (winStart) => {
        let approxByte = 0;
        if (found && found.file && winStart > 0 && cached && cached.duration > 0) {
          approxByte = Math.floor(Math.min(0.99, winStart / cached.duration) * found.file.length);
        }
        return isFileRangeOnDisk(found && found.torrent, found && found.file, hash, idx, approxByte, 3 * 1024 * 1024);
      };
      const audioTrack = (cached && cached.audio && (cached.audio[aIdx] || cached.audio[0])) || null;
      const isSurround = /5\.1|7\.1|6\.1|quad|5\.0|side/i.test(audioTrack ? (audioTrack.ch || '') : '');
      const MAX_STDERR_BYTES = 256 * 1024;

      const runSilence = (afChain, winStart = startSec) => new Promise((resolve) => {
        const winDiskPath = resolveDirectPath(winStart);
        const args = ['-hide_banner', '-nostats', '-loglevel', 'info', '-threads', '1', '-filter_threads', '1', '-probesize', winDiskPath ? '1M' : '2M', '-analyzeduration', winDiskPath ? '1000000' : '1500000'];
        if (winStart > 0) args.push('-ss', String(winStart), '-accurate_seek');
        else if (!winDiskPath) args.push('-seekable', '0');
        args.push('-i', winDiskPath || `${SELF}/stream/${hash}/${idx}?bg=1`, '-t', String(dur), '-vn', '-map', `0:a:${aIdx}?`, '-af', afChain, '-f', 'null', '-');
        const ff = runFF(args, { stdio: ['ignore', 'ignore', 'pipe'] }, envelopeProcs);
        let err = '';
        let done = false;
        const onClose = () => { try { ff.kill('SIGKILL'); } catch (e) { console.warn('[audio-probe] close kill silencedetect falhou:', e && e.message ? e.message : e); } };
        const finish = (val) => {
          if (done) return;
          done = true;
          clearTimeout(to);
          if (typeof res.removeListener === 'function') {
            res.removeListener('close', onClose);
            res.removeListener('error', onClose);
          }
          resolve(val);
        };
        const to = setTimeout(() => { onClose(); finish(err); }, 25000);
        if (ff.stderr) {
          ff.stderr.on('data', d => {
            if (err.length < MAX_STDERR_BYTES) err += String(d).slice(0, MAX_STDERR_BYTES - err.length);
          });
        }
        ff.on('error', () => finish(''));
        ff.on('close', () => finish(err));
        if (typeof res.on === 'function') {
          res.on('close', onClose);
          res.on('error', onClose);
        }
      });

      const wKey = `${hash.toLowerCase()}:${idx}:${aIdx}`;
      const hintStart = startSec <= 120 ? getBoundedRecord(goodWindowStartCache, wKey) : undefined;
      const hasHintStart = typeof hintStart === 'number' && hintStart > startSec && (!(cached && cached.duration > 0) || (hintStart + Math.min(20, dur) < cached.duration));
      const altStart = startSec + 150;
      const canTryAltWindow = !(cached && cached.duration > 0) || (altStart + Math.min(20, dur) < cached.duration);
      const basePlan = isSurround
        ? [
            { winStart: startSec, useCenterChannel: true, thresholdDb: -30, isAlt: false },
            { winStart: startSec, useCenterChannel: false, thresholdDb: -25, isAlt: false },
            ...(canTryAltWindow ? [
              { winStart: altStart, useCenterChannel: true, thresholdDb: -30, isAlt: true },
              { winStart: altStart, useCenterChannel: false, thresholdDb: -25, isAlt: true }
            ] : [])
          ]
        : [
            { winStart: startSec, useCenterChannel: false, thresholdDb: -30, isAlt: false },
            ...(canTryAltWindow ? [{ winStart: altStart, useCenterChannel: false, thresholdDb: -30, isAlt: true }] : [])
          ];
      const plan = hasHintStart
        ? [{ winStart: hintStart, useCenterChannel: isSurround, thresholdDb: -30, isAlt: false }, ...basePlan]
        : basePlan;

      let bestIntervals = [];
      let bestThresholdDb = -30;
      let bestUsedCenter = Boolean(isSurround);
      let bestStartSec = startSec;
      let attempts = 0;

      for (const step of plan) {
        if (res.destroyed || bestIntervals.length >= 3) break;
        if (step.isAlt && bestIntervals.length >= 2) break;
        attempts++;
        const afChain = buildSilenceFilterChain({ isSurround, useCenterChannel: step.useCenterChannel, thresholdDb: step.thresholdDb });
        const stderrLog = await runSilence(afChain, step.winStart);
        const cur = parseSilencedetectToSpeech(stderrLog, step.winStart, dur);
        if (cur.length > bestIntervals.length) {
          bestIntervals = cur;
          bestThresholdDb = step.thresholdDb;
          bestUsedCenter = Boolean(isSurround && step.useCenterChannel);
          bestStartSec = step.winStart;
        }
      }

      if (bestIntervals.length >= 3) {
        setBoundedRecord(silenceCache, sKey, { intervals: bestIntervals, centerChannel: bestUsedCenter, thresholdDb: bestThresholdDb, usedStart: bestStartSec }, AUDIO_CACHE_MAX);
        if (bestStartSec > startSec) {
          setBoundedRecord(goodWindowStartCache, wKey, bestStartSec, GOOD_WINDOW_CACHE_MAX);
        }
      }
      if (!res.destroyed && !res.headersSent) {
        json(res, 200, { ok: bestIntervals.length >= 2, start: startSec, usedStart: bestStartSec, dur, intervals: bestIntervals, centerChannel: bestUsedCenter, thresholdDb: bestThresholdDb, attempts });
      }
    })().catch((e) => { if (!res.destroyed && !res.headersSent) { try { json(res, 500, { ok: false, error: String(e && e.message || e) }); } catch (x) { console.warn('[audio-probe] falha ao responder 500:', x && x.message ? x.message : x); } } });
  }

  function serveTranscode(req, res, hash, idx, startSec, audioN, found, useHwVideo = false) {
    if (!ffmpegPath) { return json(res, 501, { ok: false, error: 'ffmpeg não disponível nesta instalação.' }); }
    killGroup(transcodeProcs);

    const cacheKey = makeCacheKey(hash, idx);
    const cached = getBoundedRecord(tracksCache, cacheKey);
    let approxByte = 0;
    if (found && found.file && startSec > 0 && cached && cached.duration > 0) {
      approxByte = Math.floor(Math.min(0.995, startSec / cached.duration) * found.file.length);
      if (found.torrent) {
        prioritizeFilePieces(found.torrent, found.file, approxByte, 3 * 1024 * 1024);
        startReadAheadPump(found.torrent.infoHash, found.file, approxByte, 3 * 1024 * 1024);
        kickTorrentWires(found.torrent);
      }
    }

    const directDiskPath = isFileRangeOnDisk(found && found.torrent, found && found.file, hash, idx, approxByte, 2560 * 1024);
    activeMuxStart[cacheKey] = { requested: startSec, actual: startSec, resolved: !(startSec > 0) };
    if (startSec > 0) {
      probeKeyframe(hash, idx, startSec).then((k) => {
        const cur = activeMuxStart[cacheKey];
        if (cur && Math.abs(cur.requested - startSec) < 0.05) {
          cur.actual = k;
          cur.resolved = true;
        }
      }).catch(() => {});
    }

    const sourceHdr = directDiskPath ? 'disk-cache-direct' : 'p2p-stream';
    if (req.method === 'HEAD') {
      cors(res);
      res.setHeader('X-MacStream-Source', sourceHdr);
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
      return res.end();
    }

    const isHevc = (cached && /hevc|h265/i.test(cached.video || '')) || (found && found.file && /x265|hevc|h\.?265/i.test(found.file.name || ''));
    const useVt = Boolean(useHwVideo && process.platform === 'darwin');
    const buildArgs = (forceSoftwareAac) => {
      const aacEnc = resolveAacEncoder(Boolean(forceSoftwareAac));
      const args = ['-hide_banner', '-nostats', '-loglevel', 'info', '-fflags', '+genpts+discardcorrupt', '-probesize', directDiskPath ? '512K' : '1M', '-analyzeduration', directDiskPath ? '500000' : '1000000'];
      if (startSec > 0) {
        args.push('-ss', String(startSec), '-noaccurate_seek');
      } else if (!directDiskPath) {
        args.push('-seekable', '0');
      }
      args.push('-i', directDiskPath || `${SELF}/stream/${hash}/${idx}`,
        '-map', '0:v:0', '-map', `0:a:${audioN || 0}?`);
      if (useVt) {
        args.push('-c:v', 'h264_videotoolbox', '-realtime', '1', '-b:v', '5000k', '-pix_fmt', 'yuv420p');
      } else {
        args.push('-c:v', 'copy');
        if (isHevc) args.push('-tag:v', 'hvc1');
      }
      const audioTrack = cached && Array.isArray(cached.audio) ? (cached.audio[audioN || 0] || cached.audio[0]) : null;
      const isSurround = audioTrack ? isSurroundAudioChannel(audioTrack.ch) : true;
      const downmixAf = getAacAtDownmixFilter({ aacEnc, isSurround });
      args.push('-avoid_negative_ts', 'make_zero');
      if (downmixAf) {
        args.push('-af', downmixAf, '-c:a', aacEnc, '-b:a', '192k');
      } else {
        args.push('-c:a', aacEnc, '-b:a', '192k', '-ac', '2');
      }
      args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
      return { args, aacEnc };
    };

    let released = false;
    let clientClosed = false;
    let sentHeaders = false;
    let retriedSoftwareAac = false;
    let activeFf = null;
    const release = () => {
      if (released) return;
      released = true;
      releaseStreamRef(cacheKey);
    };
    acquireStreamRef(cacheKey);

    const launchTranscode = (forceSoftwareAac) => {
      const { args, aacEnc } = buildArgs(forceSoftwareAac);
      const ff = runFF(args, { stdio: ['ignore', 'pipe', 'pipe'] }, transcodeProcs);
      activeFf = ff;
      let hdrStderr = '';
      let errTail = '';
      let hdrParsed = Boolean(getBoundedRecord(tracksCache, cacheKey));
      ff.stderr.on('data', d => {
        const s = String(d);
        errTail = (errTail + s).slice(-2048);
        if (!hdrParsed && hdrStderr.length < 65536) {
          hdrStderr += s;
          if (hdrStderr.includes('Output #0') || hdrStderr.includes('Press [q]')) {
            hdrParsed = true;
            const parsed = parseTracksFromStderr(hdrStderr);
            if (parsed.ok) setBoundedRecord(tracksCache, cacheKey, parsed, 60);
          }
        }
        if (/error|invalid|failed/i.test(s) && !/decode_slice_header|non-existing PPS|Last message repeated/i.test(s)) {
          console.error('[ffmpeg]', s.trim().slice(0, 220));
        }
      });
      ff.stdout.once('data', (firstChunk) => {
        if (clientClosed || res.writableEnded || res.destroyed || activeFf !== ff) return;
        sentHeaders = true;
        cors(res);
        res.setHeader('X-MacStream-Source', sourceHdr);
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
        res.write(firstChunk);
        ff.stdout.pipe(res);
      });
      ff.on('close', (code) => {
        if (activeFf !== ff) return;
        if (!sentHeaders && !clientClosed && !retriedSoftwareAac && shouldFallbackFromAacAt(code, aacEnc, errTail)) {
          retriedSoftwareAac = true;
          console.warn('[ffmpeg] aac_at falhou na inicialização de serveTranscode — fallback para aac:', errTail.trim().slice(0, 180));
          launchTranscode(true);
          return;
        }
        release();
        if (!sentHeaders && !res.headersSent && !clientClosed) {
          json(res, 502, { ok: false, error: 'Falha no transcode.' });
        } else if (!res.writableEnded) {
          try { res.end(); } catch (e) { console.warn('[audio-probe] res.end transcode falhou:', e && e.message ? e.message : e); }
        }
      });
      ff.on('error', (e) => {
        if (activeFf !== ff) return;
        release();
        console.error('[ffmpeg] falhou:', e.message);
        if (!res.headersSent) {
          try { json(res, 502, { ok: false, error: 'Falha no transcode.' }); } catch (x) { console.warn('[audio-probe] falha ao responder 502:', x && x.message ? x.message : x); }
        } else {
          try { res.destroy(); } catch (x) { console.warn('[audio-probe] res.destroy transcode falhou:', x && x.message ? x.message : x); }
        }
      });
    };

    launchTranscode(false);
    res.on('close', () => {
      clientClosed = true;
      release();
      try { if (activeFf) activeFf.kill('SIGKILL'); } catch (e) { console.warn('[audio-probe] close kill transcode falhou:', e && e.message ? e.message : e); }
    });
  }
  function clearAudioProbeCache(hashPrefix = '') {
    const raw = String(hashPrefix || '').trim().toLowerCase();
    const prefix = raw ? (raw.endsWith(':') ? raw : `${raw}:`) : '';
    for (const store of [envelopeCache, silenceCache, goodWindowStartCache]) {
      for (const k of Object.keys(store)) {
        if (!prefix || k.toLowerCase().startsWith(prefix)) delete store[k];
      }
    }
  }
  function getAudioProbeCacheStats() {
    return {
      envelope: Object.keys(envelopeCache).length,
      silence: Object.keys(silenceCache).length,
      goodWindowStart: Object.keys(goodWindowStartCache).length
    };
  }
  return { hasAudioSignal, serveEnvelope, serveSilencedetect, serveTranscode, envelopeCache, silenceCache, goodWindowStartCache, clearAudioProbeCache, getAudioProbeCacheStats };
}

module.exports = { createAudioProbeHelpers, buildSilenceFilterChain };
