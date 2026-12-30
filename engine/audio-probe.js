"use strict";

function createAudioProbeHelpers({ spawn, ffmpegPath, SELF, transcodeProcs, envelopeProcs, runFF, killGroup, tracksCache, parseSilencedetectToSpeech, parseTracksFromStderr, makeCacheKey, probeTracks, probeKeyframe, cors, json, findFile, getCacheEntry, isDiskFileTrulyComplete, isFileRangeOnDisk, prioritizeFilePieces, startReadAheadPump, kickTorrentWires, activeMuxStart, port, token, acquireStreamRef = () => {}, releaseStreamRef = () => {}, resolveAacEncoder = () => (process.platform === 'darwin' ? 'aac_at' : 'aac') }) {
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
  function serveEnvelope(req, res, hash, idx, startSec, durSec, audioN = 0) {
    if (!ffmpegPath) return json(res, 501, { ok: false, error: 'ffmpeg não disponível.' });
    const dur = Math.min(360, Math.max(30, durSec || 180));
    const aIdx = Math.max(0, parseInt(audioN, 10) || 0);
    const envKey = `${hash.toLowerCase()}:${idx}:${aIdx}:${Math.round(startSec)}:${Math.round(dur)}`;
    if (envelopeCache[envKey]) {
      return json(res, 200, { ok: true, rate: 100, start: startSec, env: envelopeCache[envKey], cached: true });
    }
    killGroup(envelopeProcs);
    const found = findFile(hash, idx);
    const cacheKey = makeCacheKey(hash, idx);

    (async () => {
      let cached = tracksCache[cacheKey];
      if (!cached || !(cached.duration > 0)) {
        try { cached = await probeTracks(hash, idx); } catch (e) {}
      }
      if (res.destroyed) return;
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
        const to = setTimeout(() => { try { ff.kill('SIGKILL'); } catch (e) {} }, 35000);
        ff.stdout.on('data', d => chunks.push(d));
        ff.stderr.on('data', d => { err += String(d); });
        const onClose = () => { try { ff.kill('SIGKILL'); } catch (e) {} };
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
      envelopeCache[envKey] = b64;
      json(res, 200, { ok: true, rate: 100, start: startSec, env: b64 });
    })().catch((e) => { try { json(res, 500, { ok: false, error: String(e && e.message || e) }); } catch (x) {} });
  }

  const silenceCache = {};
  function serveSilencedetect(req, res, hash, idx, startSec, durSec, audioN = 0) {
    if (!ffmpegPath) return json(res, 501, { ok: false, error: 'ffmpeg não disponível.' });
    const dur = Math.min(240, Math.max(20, durSec || 75));
    const aIdx = Math.max(0, parseInt(audioN, 10) || 0);
    const sKey = `${hash.toLowerCase()}:${idx}:${aIdx}:${Math.round(startSec)}:${Math.round(dur)}`;
    if (silenceCache[sKey]) {
      return json(res, 200, { ok: true, start: startSec, dur, intervals: silenceCache[sKey], cached: true });
    }
    killGroup(envelopeProcs);
    const found = findFile(hash, idx);
    const cacheKey = makeCacheKey(hash, idx);

    (async () => {
      let cached = tracksCache[cacheKey];
      if (!cached || !(cached.duration > 0)) {
        try { cached = await probeTracks(hash, idx); } catch (e) {}
      }
      if (res.destroyed) return;
      let approxByte = 0;
      if (found && found.file && startSec > 0 && cached && cached.duration > 0) {
        approxByte = Math.floor(Math.min(0.99, startSec / cached.duration) * found.file.length);
      }
      const directDiskPath = isFileRangeOnDisk(found && found.torrent, found && found.file, hash, idx, approxByte, 3 * 1024 * 1024);
      const audioTrack = (cached && cached.audio && (cached.audio[aIdx] || cached.audio[0])) || null;
      const isSurround = /5\.1|7\.1|6\.1|quad|5\.0|side/i.test(audioTrack ? (audioTrack.ch || '') : '');
      const baseSpeechAf = 'highpass=f=300,lowpass=f=3400,silencedetect=n=-30dB:d=0.30';

      const runSilence = (afChain) => new Promise((resolve) => {
        const args = ['-hide_banner', '-nostats', '-loglevel', 'info', '-threads', '1', '-filter_threads', '1', '-probesize', directDiskPath ? '1M' : '2M', '-analyzeduration', directDiskPath ? '1000000' : '1500000'];
        if (startSec > 0) args.push('-ss', String(startSec), '-accurate_seek');
        else if (!directDiskPath) args.push('-seekable', '0');
        args.push('-i', directDiskPath || `${SELF}/stream/${hash}/${idx}?bg=1`, '-t', String(dur), '-vn', '-map', `0:a:${aIdx}?`, '-af', afChain, '-f', 'null', '-');
        const ff = runFF(args, { stdio: ['ignore', 'ignore', 'pipe'] }, envelopeProcs);
        let err = '';
        const to = setTimeout(() => { try { ff.kill('SIGKILL'); } catch (e) {} }, 25000);
        ff.stderr.on('data', d => { err += String(d); });
        const onClose = () => { try { ff.kill('SIGKILL'); } catch (e) {} };
        ff.on('error', () => { clearTimeout(to); res.removeListener('close', onClose); resolve(''); });
        ff.on('close', () => { clearTimeout(to); res.removeListener('close', onClose); resolve(err); });
        res.on('close', onClose);
      });

      let usedCenterChannel = Boolean(isSurround);
      let stderrLog = await runSilence((isSurround ? 'pan=mono|c0=FC,' : '') + baseSpeechAf);
      let intervals = parseSilencedetectToSpeech(stderrLog, startSec, dur);
      // Fallback automático para mistura completa se o canal central (FC) do 5.1/7.1 vier silencioso ou sem diálogo
      if (isSurround && intervals.length < 3 && !res.destroyed) {
        stderrLog = await runSilence(baseSpeechAf);
        const fallbackIntervals = parseSilencedetectToSpeech(stderrLog, startSec, dur);
        if (fallbackIntervals.length > intervals.length) {
          intervals = fallbackIntervals;
          usedCenterChannel = false;
        }
      }
      if (intervals.length >= 3) {
        silenceCache[sKey] = intervals;
      }
      json(res, 200, { ok: intervals.length >= 2, start: startSec, dur, intervals, centerChannel: usedCenterChannel });
    })().catch((e) => { try { json(res, 500, { ok: false, error: String(e && e.message || e) }); } catch (x) {} });
  }

  function serveTranscode(req, res, hash, idx, startSec, audioN, found, useHwVideo = false) {
    if (!ffmpegPath) { return json(res, 501, { ok: false, error: 'ffmpeg não disponível nesta instalação.' }); }
    killGroup(transcodeProcs);

    const cacheKey = makeCacheKey(hash, idx);
    const cached = tracksCache[cacheKey];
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

    cors(res);
    res.setHeader('X-MacStream-Source', directDiskPath ? 'disk-cache-direct' : 'p2p-stream');
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
    if (req.method === 'HEAD') return res.end();

    const args = ['-hide_banner', '-nostats', '-loglevel', 'info', '-fflags', '+genpts+discardcorrupt', '-probesize', directDiskPath ? '512K' : '1M', '-analyzeduration', directDiskPath ? '500000' : '1000000'];
    if (startSec > 0) {
      args.push('-ss', String(startSec), '-noaccurate_seek');
    } else if (!directDiskPath) {
      args.push('-seekable', '0');
    }
    const isHevc = (cached && /hevc|h265/i.test(cached.video || '')) || (found && found.file && /x265|hevc|h\.?265/i.test(found.file.name || ''));
    const useVt = Boolean(useHwVideo && process.platform === 'darwin');
    args.push('-i', directDiskPath || `${SELF}/stream/${hash}/${idx}`,
      '-map', '0:v:0', '-map', `0:a:${audioN || 0}?`);
    if (useVt) {
      args.push('-c:v', 'h264_videotoolbox', '-realtime', '1', '-b:v', '5000k', '-pix_fmt', 'yuv420p');
    } else {
      args.push('-c:v', 'copy');
      if (isHevc) args.push('-tag:v', 'hvc1');
    }
    args.push('-avoid_negative_ts', 'make_zero', '-c:a', resolveAacEncoder(), '-b:a', '192k', '-ac', '2',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      releaseStreamRef(cacheKey);
    };
    acquireStreamRef(cacheKey);
    const ff = runFF(args, { stdio: ['ignore', 'pipe', 'pipe'] }, transcodeProcs);
    let hdrStderr = '';
    let hdrParsed = Boolean(tracksCache[cacheKey]);
    ff.stderr.on('data', d => {
      const s = String(d);
      if (!hdrParsed && hdrStderr.length < 65536) {
        hdrStderr += s;
        if (hdrStderr.includes('Output #0') || hdrStderr.includes('Press [q]')) {
          hdrParsed = true;
          const parsed = parseTracksFromStderr(hdrStderr);
          if (parsed.ok) tracksCache[cacheKey] = parsed;
        }
      }
      if (/error|invalid|failed/i.test(s) && !/decode_slice_header|non-existing PPS|Last message repeated/i.test(s)) {
        console.error('[ffmpeg]', s.trim().slice(0, 220));
      }
    });
    ff.on('close', release);
    ff.on('error', (e) => { release(); console.error('[ffmpeg] falhou:', e.message); try { res.destroy(); } catch (x) {} });
    ff.stdout.pipe(res);
    res.on('close', () => { release(); try { ff.kill('SIGKILL'); } catch (e) {} });
  }
  return { hasAudioSignal, serveEnvelope, serveSilencedetect, serveTranscode };
}

module.exports = { createAudioProbeHelpers };
