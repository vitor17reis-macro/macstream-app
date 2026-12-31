"use strict";

const os = require('os');
const { getBoundedRecord } = require('./bounded-cache');

function createWhisperAnchorHelpers({ fs, path, spawn, ffmpegPath, SELF, DL_DIR, envelopeProcs, runFF, killGroup, tracksCache, makeCacheKey, probeTracks, json, findFile, isFileRangeOnDisk }) {
  const whisperCache = {};

  function findWhisperBinary() {
    const home = os.homedir();
    const candidates = [
      path.join(home, '.local', 'whisper-bin', 'whisper-cli'),
      path.join(home, '.local', 'whisper-bin', 'bin', 'whisper-cli'),
      path.join(home, '.local', 'bin', 'whisper-cli'),
      path.join(DL_DIR, '_models', 'whisper-cli'),
      '/opt/homebrew/bin/whisper-cli',
      '/usr/local/bin/whisper-cli',
      '/opt/homebrew/bin/whisper-cpp',
      '/usr/local/bin/whisper-cpp'
    ];
    for (const p of candidates) {
      try { if (fs.existsSync(p)) return p; } catch (e) {}
    }
    return null;
  }

  function findWhisperModel() {
    const dirs = [
      path.join(DL_DIR, '_models'),
      path.join(os.homedir(), '.cache', 'whisper'),
      '/opt/homebrew/share/whisper-cpp',
      '/usr/local/share/whisper-cpp'
    ];
    const names = ['ggml-tiny.en-q5_1.bin', 'ggml-tiny.en.bin', 'ggml-tiny-q5_1.bin', 'ggml-tiny.bin', 'ggml-base.en.bin', 'ggml-base.bin'];
    for (const d of dirs) {
      for (const n of names) {
        const p = path.join(d, n);
        try { if (fs.existsSync(p) && fs.statSync(p).size > 10 * 1024 * 1024) return p; } catch (e) {}
      }
    }
    return null;
  }

  function parseWhisperJsonSegments(jsonObj, startSec) {
    if (!jsonObj || !Array.isArray(jsonObj.transcription)) return [];
    const out = [];
    for (const item of jsonObj.transcription) {
      if (!item || !item.offsets) continue;
      const fromMs = Number(item.offsets.from);
      const toMs = Number(item.offsets.to);
      if (!isFinite(fromMs) || !isFinite(toMs) || toMs <= fromMs) continue;
      const text = String(item.text || '').replace(/\[[^\]]*\]/g, '').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      out.push({
        start: +(startSec + fromMs / 1000).toFixed(3),
        end: +(startSec + toMs / 1000).toFixed(3),
        text
      });
    }
    return out;
  }

  function serveWhisperAnchor(req, res, hash, idx, startSec, durSec, audioN = 0) {
    if (!ffmpegPath) return json(res, 501, { ok: false, available: false, error: 'ffmpeg não disponível.' });
    const dur = Math.min(25, Math.max(10, durSec || 20));
    const aIdx = Math.max(0, parseInt(audioN, 10) || 0);
    const wKey = `${hash.toLowerCase()}:${idx}:${aIdx}:${Math.round(startSec)}:${Math.round(dur)}`;
    if (whisperCache[wKey]) {
      return json(res, 200, { ok: true, available: true, engine: 'whisper-cli', start: startSec, dur, segments: whisperCache[wKey], cached: true });
    }
    const bin = findWhisperBinary();
    const model = findWhisperModel();
    if (!bin || !model) {
      return json(res, 200, { ok: false, available: false, reason: !bin ? 'whisper-cli não instalado' : 'modelo ggml-tiny não encontrado', segments: [] });
    }

    killGroup(envelopeProcs);
    const found = findFile(hash, idx);
    const cacheKey = makeCacheKey(hash, idx);
    const tmpPrefix = path.join(os.tmpdir(), `ms-whisper-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);
    const wavPath = `${tmpPrefix}.wav`;
    const outJsonPath = `${tmpPrefix}.json`;

    const cleanup = () => {
      try { fs.unlinkSync(wavPath); } catch (e) {}
      try { fs.unlinkSync(outJsonPath); } catch (e) {}
    };

    (async () => {
      let cached = getBoundedRecord(tracksCache, cacheKey);
      if (!cached || !(cached.duration > 0)) {
        try { cached = await probeTracks(hash, idx); } catch (e) { console.warn('[whisper] probeTracks falhou:', e && e.message ? e.message : e); }
      }
      if (res.destroyed) return cleanup();
      let approxByte = 0;
      if (found && found.file && startSec > 0 && cached && cached.duration > 0) {
        approxByte = Math.floor(Math.min(0.99, startSec / cached.duration) * found.file.length);
      }
      const directDiskPath = isFileRangeOnDisk(found && found.torrent, found && found.file, hash, idx, approxByte, 2 * 1024 * 1024);
      const audioTrack = (cached && cached.audio && (cached.audio[aIdx] || cached.audio[0])) || null;
      const isSurround = /5\.1|7\.1|6\.1|quad|5\.0|side/i.test(audioTrack ? (audioTrack.ch || '') : '');
      const af = (isSurround ? 'pan=mono|c0=FC,' : '') + 'highpass=f=200,lowpass=f=3800';

      // 1. Extrai exatamente 20s em WAV 16kHz mono (-threads 1)
      const wavOk = await new Promise((resolve) => {
        const args = ['-hide_banner', '-loglevel', 'error', '-y', '-threads', '1', '-filter_threads', '1', '-probesize', directDiskPath ? '1M' : '2M', '-analyzeduration', directDiskPath ? '1000000' : '1500000'];
        if (startSec > 0) args.push('-ss', String(startSec), '-accurate_seek');
        else if (!directDiskPath) args.push('-seekable', '0');
        args.push('-i', directDiskPath || `${SELF}/stream/${hash}/${idx}?bg=1`, '-t', String(dur), '-vn', '-map', `0:a:${aIdx}?`, '-af', af, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wavPath);
        const ff = runFF(args, { stdio: ['ignore', 'ignore', 'ignore'] }, envelopeProcs);
        const to = setTimeout(() => { try { ff.kill('SIGKILL'); } catch (e) { console.warn('[whisper] timeout kill ff falhou:', e && e.message ? e.message : e); } }, 15000);
        const onClose = () => { try { ff.kill('SIGKILL'); } catch (e) { console.warn('[whisper] close kill ff falhou:', e && e.message ? e.message : e); } };
        ff.on('error', () => { clearTimeout(to); res.removeListener('close', onClose); resolve(false); });
        ff.on('close', (code) => { clearTimeout(to); res.removeListener('close', onClose); let ok = false; try { ok = code === 0 && fs.existsSync(wavPath) && fs.statSync(wavPath).size > 16000; } catch (e) {} resolve(ok); });
        res.on('close', onClose);
      });
      if (!wavOk || res.destroyed) {
        cleanup();
        if (!res.destroyed) json(res, 200, { ok: false, available: true, segments: [] });
        return;
      }

      // 2. Corre whisper-cli apenas nos 20s (-t 2, saída JSON)
      const wOk = await new Promise((resolve) => {
        const wArgs = ['-m', model, '-f', wavPath, '-t', '2', '-oj', '-of', tmpPrefix, '--no-prints'];
        const wp = spawn(bin, wArgs, { cwd: path.dirname(bin), stdio: ['ignore', 'ignore', 'ignore'] });
        envelopeProcs.add(wp);
        const to = setTimeout(() => { try { wp.kill('SIGKILL'); } catch (e) { console.warn('[whisper] timeout kill wp falhou:', e && e.message ? e.message : e); } }, 18000);
        const onClose = () => { try { wp.kill('SIGKILL'); } catch (e) { console.warn('[whisper] close kill wp falhou:', e && e.message ? e.message : e); } };
        wp.on('error', () => { clearTimeout(to); envelopeProcs.delete(wp); res.removeListener('close', onClose); resolve(false); });
        wp.on('close', (code) => { clearTimeout(to); envelopeProcs.delete(wp); res.removeListener('close', onClose); resolve(code === 0 && fs.existsSync(outJsonPath)); });
        res.on('close', onClose);
      });

      let segments = [];
      if (wOk && !res.destroyed) {
        try {
          const parsed = JSON.parse(fs.readFileSync(outJsonPath, 'utf8'));
          segments = parseWhisperJsonSegments(parsed, startSec);
        } catch (e) { console.warn('[whisper] JSON de transcrição inválido:', e && e.message ? e.message : e); }
      }
      cleanup();
      if (res.destroyed) return;
      if (segments.length >= 2) { const ks = Object.keys(whisperCache); if (ks.length >= 30) delete whisperCache[ks[0]]; whisperCache[wKey] = segments; }
      json(res, 200, { ok: segments.length >= 2, available: true, engine: 'whisper-cli', start: startSec, dur, segments });
    })().catch((e) => {
      cleanup();
      if (!res.destroyed) { try { json(res, 200, { ok: false, available: true, error: String(e && e.message || e), segments: [] }); } catch (x) { console.warn('[whisper] envio de resposta de erro falhou:', x && x.message ? x.message : x); } }
    });
  }

  return { serveWhisperAnchor, findWhisperBinary, findWhisperModel, parseWhisperJsonSegments };
}

module.exports = { createWhisperAnchorHelpers };
