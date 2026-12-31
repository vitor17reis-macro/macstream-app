"use strict";

const crypto = require('crypto');
const { getBoundedRecord, setBoundedRecord } = require('./bounded-cache');
const SILERO_VAD_URL = 'https://raw.githubusercontent.com/snakers4/silero-vad/v5.1.2/src/silero_vad/data/silero_vad.onnx';
const SILERO_VAD_SHA256 = '2623a2953f6ff3d2c1e61740c6cdb7168133479b267dfef114a4a3cc5bdd788f';
const ALLOWED_MODEL_HOSTS = new Set(['raw.githubusercontent.com', 'github.com', 'objects.githubusercontent.com']);

function createVadProbeHelpers({ fs, path, https, ffmpegPath, SELF, DL_DIR, envelopeProcs, runFF, killGroup, tracksCache, makeCacheKey, probeTracks, json, findFile, isFileRangeOnDisk }) {
  let ort = null;
  let ortChecked = false;
  let lastOrtError = '';
  let vadSession = null;
  let vadSessionPromise = null;
  const vadCache = {};

  function getOrt() {
    if (ortChecked) return ort;
    ortChecked = true;
    const candidates = [];
    try {
      const resolved = require.resolve('onnxruntime-node');
      if (resolved && resolved.includes('app.asar') && !resolved.includes('app.asar.unpacked')) {
        candidates.push(resolved.replace('app.asar', 'app.asar.unpacked'));
      }
    } catch (e) {}
    candidates.push('onnxruntime-node');
    for (const modPath of candidates) {
      try {
        ort = require(modPath);
        if (ort) { lastOrtError = ''; return ort; }
      } catch (e) {
        lastOrtError = String((e && e.message) || e);
        ort = null;
      }
    }
    return ort;
  }

  function downloadFileWithRedirects(urlStr, destTmp, maxRedirects = 4) {
    return new Promise((resolve, reject) => {
      if (maxRedirects < 0) return reject(new Error('Too many redirects'));
      let parsed;
      try { parsed = new URL(urlStr); } catch (e) { return reject(e); }
      if (parsed.protocol !== 'https:' || (parsed.port && parsed.port !== '443') || parsed.username || parsed.password || !ALLOWED_MODEL_HOSTS.has(parsed.hostname.toLowerCase())) return reject(new Error('Host não permitido'));
      let settled = false;
      let out = null;
      let req = null;
      const cleanupTmp = () => {
        try { fs.unlinkSync(destTmp); } catch (e) {
          if (e && e.code !== 'ENOENT') console.warn('[vad] falha ao limpar ficheiro temporário:', e.message || e);
        }
      };
      const fail = (err) => {
        if (settled) return;
        settled = true;
        try { if (req) req.destroy(); } catch (e) { console.warn('[vad] destroy req falhou:', e && e.message ? e.message : e); }
        try { if (out) out.destroy(); } catch (e) { console.warn('[vad] destroy out stream falhou:', e && e.message ? e.message : e); }
        cleanupTmp();
        reject(err);
      };
      const ok = (val) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      req = https.get(urlStr, { headers: { 'User-Agent': 'MacStream/4.0' }, timeout: 15000 }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          return downloadFileWithRedirects(new URL(res.headers.location, urlStr).toString(), destTmp, maxRedirects - 1).then(ok, fail);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return fail(new Error(`HTTP ${res.statusCode}`));
        }
        out = fs.createWriteStream(destTmp);
        let bytes = 0;
        res.on('error', fail);
        res.on('data', (d) => {
          bytes += d.length;
          if (bytes > 12 * 1024 * 1024) {
            fail(new Error('Model too large'));
          }
        });
        out.on('finish', () => {
          if (settled) return;
          out.close(() => ok(bytes));
        });
        out.on('error', fail);
        res.pipe(out);
      });
      req.on('error', fail);
      req.on('timeout', () => fail(new Error('Download timeout')));
    });
  }

  async function ensureVadSession() {
    const runtime = getOrt();
    if (!runtime) return null;
    if (vadSession) return vadSession;
    if (vadSessionPromise) return vadSessionPromise;

    vadSessionPromise = (async () => {
      const modelsDir = path.join(DL_DIR, '_models');
      const modelPath = path.join(modelsDir, 'silero_vad.onnx');
      const verifyModelHash = (fp) => {
        try {
          if (!fs.existsSync(fp)) return false;
          const st = fs.statSync(fp);
          if (st.size < 200000 || st.size > 12 * 1024 * 1024) return false;
          const digest = crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex');
          return digest === SILERO_VAD_SHA256;
        } catch (e) {
          return false;
        }
      };
      if (!verifyModelHash(modelPath)) {
        fs.mkdirSync(modelsDir, { recursive: true });
        const tmpPath = modelPath + '.tmp';
        await downloadFileWithRedirects(SILERO_VAD_URL, tmpPath);
        if (!verifyModelHash(tmpPath)) {
          try { fs.unlinkSync(tmpPath); } catch (e) {}
          throw new Error('Invalid Silero VAD model SHA-256 or size');
        }
        fs.renameSync(tmpPath, modelPath);
      }
      vadSession = await runtime.InferenceSession.create(modelPath, {
        executionProviders: ['cpu'],
        intraOpNumThreads: 1,
        interOpNumThreads: 1
      });
      return vadSession;
    })().catch((e) => {
      lastOrtError = String((e && e.message) || e);
      vadSessionPromise = null;
      return null;
    });
    return vadSessionPromise;
  }

  function probabilitiesToIntervals(probs, startSec, frameDurSec = 0.032, opts = null) {
    const cfg = opts || {};
    const thrOn = cfg.threshold || 0.45;
    const thrOff = cfg.offThreshold || 0.30;
    const minSpeech = cfg.minSpeechSec || 0.22;
    const minSilence = cfg.minSilenceSec || 0.20;
    const maxBlock = cfg.maxSpeechBlockSec || 12.0;
    const raw = [];
    let inSpeech = false;
    let segStart = 0;
    let silStart = -1;

    for (let i = 0; i < probs.length; i++) {
      const t = startSec + i * frameDurSec;
      const p = probs[i];
      if (!inSpeech) {
        if (p >= thrOn) {
          inSpeech = true;
          segStart = t;
          silStart = -1;
        }
      } else {
        if (p < thrOff) {
          if (silStart < 0) silStart = t;
          if ((t - silStart) >= minSilence) {
            const segEnd = silStart;
            if ((segEnd - segStart) >= minSpeech && (segEnd - segStart) <= maxBlock) {
              raw.push([+segStart.toFixed(2), +segEnd.toFixed(2)]);
            }
            inSpeech = false;
            silStart = -1;
          }
        } else {
          silStart = -1;
        }
      }
    }
    if (inSpeech) {
      const segEnd = startSec + probs.length * frameDurSec;
      if ((segEnd - segStart) >= minSpeech && (segEnd - segStart) <= maxBlock) {
        raw.push([+segStart.toFixed(2), +segEnd.toFixed(2)]);
      }
    }
    return raw;
  }

  async function runSileroOnPcm(session, pcmBuf, startSec) {
    const runtime = getOrt();
    const alignedBuf = (pcmBuf.byteOffset % 2 === 0) ? pcmBuf : Buffer.from(pcmBuf);
    const int16 = new Int16Array(alignedBuf.buffer, alignedBuf.byteOffset, Math.floor(alignedBuf.length / 2));
    const totalSamples = int16.length;
    const chunk = 512; // 32ms at 16kHz
    if (totalSamples < chunk * 10) return [];

    const inputNames = Array.isArray(session.inputNames) ? session.inputNames : [];
    const isV5 = inputNames.includes('state');
    const srTensor = new runtime.Tensor('int64', BigInt64Array.from([16000n]), [1]);
    let stateTensor = isV5 ? new runtime.Tensor('float32', new Float32Array(2 * 1 * 128), [2, 1, 128]) : null;
    let hTensor = !isV5 ? new runtime.Tensor('float32', new Float32Array(2 * 1 * 64), [2, 1, 64]) : null;
    let cTensor = !isV5 ? new runtime.Tensor('float32', new Float32Array(2 * 1 * 64), [2, 1, 64]) : null;
    const ctxSize = isV5 ? 64 : 0;
    const prevCtx = new Float32Array(ctxSize);
    const frameBuf = new Float32Array(ctxSize + chunk);
    const inputTensor = new runtime.Tensor('float32', frameBuf, [1, ctxSize + chunk]);
    const probs = [];

    for (let offset = 0; offset + chunk <= totalSamples; offset += chunk) {
      if (ctxSize > 0) frameBuf.set(prevCtx, 0);
      for (let i = 0; i < chunk; i++) {
        frameBuf[ctxSize + i] = int16[offset + i] / 32768;
      }
      if (ctxSize > 0) prevCtx.set(frameBuf.subarray(chunk, chunk + ctxSize), 0);

      const feeds = isV5
        ? { input: inputTensor, state: stateTensor, sr: srTensor }
        : { input: inputTensor, h: hTensor, c: cTensor, sr: srTensor };
      const out = await session.run(feeds);
      const prob = out.output && out.output.data ? out.output.data[0] : 0;
      probs.push(prob);
      if (isV5 && out.stateN) stateTensor = out.stateN;
      else if (!isV5 && out.hn && out.cn) { hTensor = out.hn; cTensor = out.cn; }
    }
    return probabilitiesToIntervals(probs, startSec, chunk / 16000);
  }

  function hasPcmEnergy(buf) {
    if (!buf || buf.length < 32000 * 5) return false;
    const ab = (buf.byteOffset % 2 === 0) ? buf : Buffer.from(buf);
    const s = new Int16Array(ab.buffer, ab.byteOffset, Math.floor(ab.length / 2));
    let active = 0;
    const step = Math.max(1, Math.floor(s.length / 4000));
    for (let i = 0; i < s.length; i += step) {
      if (Math.abs(s[i]) > 24) { active++; if (active > 30) return true; }
    }
    return false;
  }

  function serveVad(req, res, hash, idx, startSec, durSec, audioN = 0) {
    if (!ffmpegPath) return json(res, 501, { ok: false, error: 'ffmpeg não disponível.' });
    const dur = Math.min(180, Math.max(20, durSec || 45));
    const aIdx = Math.max(0, parseInt(audioN, 10) || 0);
    const vKey = `${hash.toLowerCase()}:${idx}:${aIdx}:${Math.round(startSec)}:${Math.round(dur)}`;
    const cachedVad = getBoundedRecord(vadCache, vKey);
    if (cachedVad) {
      return json(res, 200, { ok: true, engine: 'silero-vad', start: startSec, dur, intervals: cachedVad, cached: true });
    }
    if (!getOrt()) {
      return json(res, 200, { ok: false, engine: 'unavailable', fallback: 'silencedetect', error: lastOrtError || undefined, intervals: [] });
    }
    killGroup(envelopeProcs);
    const found = findFile(hash, idx);
    const cacheKey = makeCacheKey(hash, idx);

    (async () => {
      const session = await ensureVadSession();
      if (res.destroyed) return;
      if (!session) {
        return json(res, 200, { ok: false, engine: 'unavailable', fallback: 'silencedetect', intervals: [] });
      }
      let cached = getBoundedRecord(tracksCache, cacheKey);
      if (!cached || !(cached.duration > 0)) {
        try { cached = await probeTracks(hash, idx); } catch (e) { console.warn('[vad] probeTracks falhou:', e && e.message ? e.message : e); }
      }
      if (res.destroyed) return;
      let approxByte = 0;
      if (found && found.file && startSec > 0 && cached && cached.duration > 0) {
        approxByte = Math.floor(Math.min(0.99, startSec / cached.duration) * found.file.length);
      }
      const directDiskPath = isFileRangeOnDisk(found && found.torrent, found && found.file, hash, idx, approxByte, 3 * 1024 * 1024);
      const audioTrack = (cached && cached.audio && (cached.audio[aIdx] || cached.audio[0])) || null;
      const isSurround = /5\.1|7\.1|6\.1|quad|5\.0|side/i.test(audioTrack ? (audioTrack.ch || '') : '');
      const baseAf = 'highpass=f=200,lowpass=f=3800';

      const extractPcm = (af) => new Promise((resolve) => {
        const args = ['-hide_banner', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1', '-probesize', directDiskPath ? '1M' : '2M', '-analyzeduration', directDiskPath ? '1000000' : '1500000'];
        if (startSec > 0) args.push('-ss', String(startSec), '-accurate_seek');
        else if (!directDiskPath) args.push('-seekable', '0');
        args.push('-i', directDiskPath || `${SELF}/stream/${hash}/${idx}?bg=1`, '-t', String(dur), '-vn', '-map', `0:a:${aIdx}?`, '-af', af, '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1');
        const ff = runFF(args, { stdio: ['ignore', 'pipe', 'ignore'] }, envelopeProcs);
        const chunks = [];
        const to = setTimeout(() => { try { ff.kill('SIGKILL'); } catch (e) { console.warn('[vad] timeout kill ff falhou:', e && e.message ? e.message : e); } }, 25000);
        const onClose = () => { try { ff.kill('SIGKILL'); } catch (e) { console.warn('[vad] close kill ff falhou:', e && e.message ? e.message : e); } };
        ff.stdout.on('data', d => chunks.push(d));
        ff.on('error', () => { clearTimeout(to); res.removeListener('close', onClose); resolve(Buffer.alloc(0)); });
        ff.on('close', () => { clearTimeout(to); res.removeListener('close', onClose); resolve(Buffer.concat(chunks)); });
        res.on('close', onClose);
      });

      let pcm = await extractPcm((isSurround ? 'pan=mono|c0=FC,' : '') + baseAf);
      if (isSurround && !hasPcmEnergy(pcm) && !res.destroyed) {
        pcm = await extractPcm(baseAf);
      }
      if (res.destroyed) return;
      if (!hasPcmEnergy(pcm)) {
        return json(res, 200, { ok: false, engine: 'silero-vad', fallback: 'silencedetect', intervals: [] });
      }
      const intervals = await runSileroOnPcm(session, pcm, startSec);
      if (res.destroyed) return;
      if (intervals.length >= 3) {
        setVadCacheEntry(vKey, intervals);
      }
      json(res, 200, { ok: intervals.length >= 2, engine: 'silero-vad', start: startSec, dur, intervals });
    })().catch((e) => { if (!res.destroyed) { try { json(res, 200, { ok: false, engine: 'error', fallback: 'silencedetect', error: String(e && e.message || e), intervals: [] }); } catch (x) { console.warn('[vad] resposta erro falhou:', x && x.message ? x.message : x); } } });
  }

  function setVadCacheEntry(vKey, intervals) {
    return setBoundedRecord(vadCache, vKey, intervals, 30);
  }
  function clearVadCache(hashPrefix = '') {
    const raw = String(hashPrefix || '').trim().toLowerCase();
    const prefix = raw ? (raw.endsWith(':') ? raw : `${raw}:`) : '';
    for (const k of Object.keys(vadCache)) {
      if (!prefix || k.toLowerCase().startsWith(prefix)) delete vadCache[k];
    }
  }
  function getVadCacheSize() {
    return Object.keys(vadCache).length;
  }

  return { serveVad, probabilitiesToIntervals, getOrt, downloadFileWithRedirects, vadCache, setVadCacheEntry, clearVadCache, getVadCacheSize };
}

module.exports = { createVadProbeHelpers };
