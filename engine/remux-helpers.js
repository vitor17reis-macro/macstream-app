'use strict';

function shouldFallbackFromAacAt(code, aacEnc, errTail) {
  if (aacEnc !== 'aac_at') return false;
  if (code === 0 || code === null || code === undefined) return false;
  const txt = String(errTail || '');
  return /\b(aac_at|audiotoolbox|encoder|unknown encoder|error initializing output stream|cannot open|failed to open|audio encoder|avcodec_open2)\b/i.test(txt);
}

function selectPreferredRemuxAudio(tracks) {
  const list = Array.isArray(tracks) ? tracks : (tracks && Array.isArray(tracks.audio) ? tracks.audio : []);
  if (!list.length) return { audioIdx: 0, lang: '', codec: '', title: '', count: 0 };
  const isCommentaryOrAd = (a) => /\b(commentary|coment[aá]rio|audio\s*description|descriptive|narration|director|cast|sdh|blind)\b/i.test(String((a && a.title) || ''));
  const isDubLang = (lang, title) => /^(rus|ru|ukr|uk|spa|es|fre|fra|fr|ger|deu|de|ita|it|hin|hi|ara|ar|kor|ko|jpn|ja|pol|pl|tur|tr|por|pt|pob|pb|dub)$/i.test(lang)
    || /\b(dub|dubbed|rus|russian|mvo|avo|dvo|lostfilm|kubik|hdrezka|newstudio)\b/i.test(title);
  const scored = list.map((a, pos) => {
    const audioIdx = Number.isInteger(a && a.n) ? a.n : pos;
    const lang = String((a && a.lang) || '').toLowerCase().trim();
    const title = String((a && a.title) || '');
    const codec = String((a && a.codec) || '').toLowerCase().trim();
    const commentary = isCommentaryOrAd(a);
    const dub = isDubLang(lang, title);
    const isEng = (/^(eng|en|english)$/i.test(lang) || (!lang && /\b(english|ingl[eê]s|original)\b/i.test(title))) && !dub;
    let score = 0;
    if (isEng && !commentary) score += 1000;
    else if (isEng) score += 100;
    else if (!dub && !commentary) score += 200;
    if (commentary) score -= 500;
    if (a && a.def === true) score += 50;
    if (/^(aac|mp3|mp4a)$/i.test(codec)) score += 10;
    return { audioIdx, lang, codec, title, score };
  });
  scored.sort((a, b) => (b.score - a.score) || (a.audioIdx - b.audioIdx));
  const best = scored[0];
  return { audioIdx: best.audioIdx, lang: best.lang, codec: best.codec, title: best.title, count: list.length };
}

function needsHevcHvc1Retag({ fileName = '', localPath = '', cachedTracks = null } = {}) {
  const target = String(fileName || localPath || '');
  if (!/\.(mp4|m4v)$/i.test(target)) return false;
  if (!cachedTracks || !/hevc|h265/i.test(String(cachedTracks.video || ''))) return false;
  return String(cachedTracks.videoTag || '').toLowerCase() === 'hev1';
}

function shouldForceDualAudioReRemux({ cachedTracks = null, entry = null } = {}) {
  if (!cachedTracks || !Array.isArray(cachedTracks.audio) || cachedTracks.audio.length <= 1) return false;
  if (entry && entry.remuxing) return false;
  const pref = selectPreferredRemuxAudio(cachedTracks);
  if (pref.count <= 1) return false;
  return !Number.isInteger(entry && entry.remuxAudioIdx) || entry.remuxAudioIdx !== pref.audioIdx;
}

function planRemuxStrategy({
  fileName = '',
  localPath = '',
  cachedTracks = null,
  nameHasIncompatAudio = false,
  entry = null,
  diskFreeBytes = null,
  fileSizeBytes = 0,
  mp4ExistsValid = false,
  forceReRemux = false
} = {}) {
  const target = String(fileName || localPath || '');
  const preferredAudio = selectPreferredRemuxAudio(cachedTracks);
  const audioIdx = Number.isInteger(preferredAudio.audioIdx) && preferredAudio.audioIdx >= 0 ? preferredAudio.audioIdx : 0;
  const audioLang = preferredAudio.lang || '';
  const audioCount = preferredAudio.count || 0;
  const isMp4Container = /\.(mp4|m4v)$/i.test(target);
  const isHevc = Boolean((cachedTracks && /hevc|h265/i.test(String(cachedTracks.video || ''))) || /x265|hevc|h\.?265/i.test(target));
  const hasIncompatAudio = Boolean(preferredAudio.codec && /^(eac3|ac3|dts|truehd|mlp|pcm_s24le)$/i.test(preferredAudio.codec));
  const canCopyAudio = Boolean(preferredAudio.codec && /^(aac|mp3|mp4a)$/i.test(preferredAudio.codec) && !(preferredAudio.count <= 1 && nameHasIncompatAudio));
  const sizeBytes = Number.isFinite(Number(fileSizeBytes)) && Number(fileSizeBytes) > 0 ? Number(fileSizeBytes) : 0;
  const hasExistingRemux = Boolean(mp4ExistsValid || (entry && entry.remuxReady));

  if (hasExistingRemux && !forceReRemux) {
    if (shouldForceDualAudioReRemux({ cachedTracks, entry })) {
      const neededBytes = Math.round(sizeBytes * 1.5);
      if (typeof diskFreeBytes === 'number' && neededBytes > 0 && diskFreeBytes < neededBytes) {
        return { action: 'skip-low-disk', forceReRemux: true, audioIdx, audioLang, audioCount, canCopyAudio, isHevc, reason: 'low-disk', neededBytes };
      }
      return { action: 'remux', forceReRemux: true, audioIdx, audioLang, audioCount, canCopyAudio, isHevc, reason: 'dual-audio-mismatch', neededBytes };
    }
    if (!(entry && entry.remuxing) && !(entry && entry.remuxVideoTag === 'hvc1') && needsHevcHvc1Retag({ fileName, localPath, cachedTracks })) {
      const neededBytes = Math.round(sizeBytes * 1.25);
      if (typeof diskFreeBytes === 'number' && neededBytes > 0 && diskFreeBytes < neededBytes) {
        return { action: 'skip-low-disk', forceReRemux: true, audioIdx, audioLang, audioCount, canCopyAudio: true, isHevc: true, reason: 'low-disk', neededBytes };
      }
      return { action: 'retag-hvc1', forceReRemux: true, audioIdx, audioLang, audioCount, canCopyAudio: true, isHevc: true, reason: 'hevc-hev1-retag', neededBytes };
    }
    return {
      action: 'skip-native',
      forceReRemux: false,
      audioIdx,
      audioLang,
      audioCount,
      canCopyAudio,
      isHevc,
      reason: entry && entry.remuxing ? 'already-remuxing' : 'already-remuxed',
      neededBytes: 0
    };
  }

  if (isMp4Container && !hasIncompatAudio && !nameHasIncompatAudio && preferredAudio.count <= 1) {
    if (needsHevcHvc1Retag({ fileName, localPath, cachedTracks })) {
      const neededBytes = Math.round(sizeBytes * 1.25);
      if (typeof diskFreeBytes === 'number' && neededBytes > 0 && diskFreeBytes < neededBytes) {
        return { action: 'skip-low-disk', forceReRemux: false, audioIdx, audioLang, audioCount, canCopyAudio: true, isHevc: true, reason: 'low-disk', neededBytes };
      }
      return { action: 'retag-hvc1', forceReRemux: false, audioIdx, audioLang, audioCount, canCopyAudio: true, isHevc: true, reason: 'hevc-hev1-retag', neededBytes };
    }
    return { action: 'skip-native', forceReRemux: false, audioIdx, audioLang, audioCount, canCopyAudio: true, isHevc, reason: 'native-mp4', neededBytes: 0 };
  }

  const neededBytes = Math.round(sizeBytes * 1.5);
  if (typeof diskFreeBytes === 'number' && neededBytes > 0 && diskFreeBytes < neededBytes) {
    return { action: 'skip-low-disk', forceReRemux: Boolean(forceReRemux), audioIdx, audioLang, audioCount, canCopyAudio, isHevc, reason: 'low-disk', neededBytes };
  }

  return {
    action: 'remux',
    forceReRemux: Boolean(forceReRemux),
    audioIdx,
    audioLang,
    audioCount,
    canCopyAudio,
    isHevc,
    reason: forceReRemux ? 'force-re-remux' : 'remux',
    neededBytes
  };
}

function buildRemuxFfmpegArgs({ localPath, tmpPath, plan, playbackActive = false, batteryMode = false, aacEnc = 'aac' } = {}) {
  const mapAudioIdx = Number.isInteger(plan && plan.audioIdx) && plan.audioIdx >= 0 ? plan.audioIdx : 0;
  const threads = batteryMode ? (playbackActive ? '1' : '2') : (playbackActive ? '2' : '0');

  if (plan && plan.action === 'retag-hvc1') {
    return [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-threads', threads,
      '-i', localPath,
      '-map', '0:v:0', '-map', `0:a:${mapAudioIdx}?`,
      '-c:v', 'copy', '-tag:v', 'hvc1',
      '-c:a', 'copy',
      '-movflags', '+faststart',
      '-f', 'mp4', tmpPath
    ];
  }

  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-threads', threads,
    '-fflags', '+genpts+discardcorrupt',
    '-i', localPath,
    '-map', '0:v:0', '-map', `0:a:${mapAudioIdx}?`,
    '-c:v', 'copy'
  ];
  if (plan && plan.isHevc) args.push('-tag:v', 'hvc1');
  args.push('-avoid_negative_ts', 'make_zero', '-max_muxing_queue_size', '1024');
  if (plan && plan.canCopyAudio) {
    args.push('-c:a', 'copy');
  } else {
    args.push('-c:a', aacEnc || 'aac', '-b:a', '192k', '-ac', '2');
  }
  args.push('-moov_size', '6291456', '-movflags', '+faststart', '-f', 'mp4', tmpPath);
  return args;
}

function createRemuxManager({
  fs, os, spawn, ffmpegPath, DL_DIR,
  transcodeProcs, iptvProcs, introProcs, envelopeProcs, remuxProcs,
  cacheManifest, makeCacheKey, getCacheEntry, getRemuxMp4Path, saveCacheManifest,
  getDiskFreeBytes, getBoundedRecord, setBoundedRecord,
  getTracksCache, probeTracks, getBatteryMode,
  hasActiveNativeStream = () => false,
  isKeyActiveInStream = () => false
}) {
  let _cachedAacEncoder = null;
  const deferredRemuxQueue = new Map();
  let deferredRemuxTimer = null;

  function hasActiveLiveFfmpeg() {
    return transcodeProcs.size > 0 || iptvProcs.size > 0;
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

  function drainDeferredRemuxOnce() {
    if (hasActiveLiveFfmpeg()) return { skipped: 'live' };
    for (const [k, item] of [...deferredRemuxQueue.entries()]) {
      if (item && item.forceReRemux && isKeyActiveInStream(k)) {
        continue;
      }
      deferredRemuxQueue.delete(k);
      const entry = cacheManifest.items[k];
      const valid = Boolean(entry && entry.completed === true && (!entry.remuxReady || item.forceReRemux) && item && item.localPath && fs.existsSync(item.localPath));
      if (!valid) continue;
      if (deferredRemuxQueue.size === 0 && deferredRemuxTimer) {
        clearInterval(deferredRemuxTimer);
        deferredRemuxTimer = null;
      }
      try { triggerAutoRemuxIfNeeded(item.h, item.fIdx, item.localPath, item.fileName, item.forceReRemux ? { forceReRemux: true } : undefined); } catch (e) {
        console.warn('[remux] erro ao retomar remux diferido:', e && e.message ? e.message : e);
      }
      return { triggered: k };
    }
    if (deferredRemuxQueue.size === 0 && deferredRemuxTimer) {
      clearInterval(deferredRemuxTimer);
      deferredRemuxTimer = null;
    }
    return { triggered: null, deferredActive: deferredRemuxQueue.size };
  }

  function clearDeferredRemuxQueue() {
    if (deferredRemuxTimer) {
      clearInterval(deferredRemuxTimer);
      deferredRemuxTimer = null;
    }
    deferredRemuxQueue.clear();
  }

  function scheduleDeferredRemux(key, h, fIdx, localPath, fileName, opts = null) {
    deferredRemuxQueue.set(key, { h, fIdx, localPath, fileName, forceReRemux: Boolean(opts && opts.forceReRemux) });
    if (deferredRemuxTimer) return;
    deferredRemuxTimer = setInterval(() => { drainDeferredRemuxOnce(); }, 15000);
    if (typeof deferredRemuxTimer.unref === 'function') deferredRemuxTimer.unref();
  }

  function triggerAutoRemuxIfNeeded(hash, idx, localPath, fileName, remuxOpts = {}) {
    if (!ffmpegPath || !hash || !localPath || !fs.existsSync(localPath)) return;
    const h = hash.toLowerCase();
    const fIdx = Number.isInteger(idx) ? idx : 0;
    const key = makeCacheKey(h, fIdx);
    const mp4Path = getRemuxMp4Path(h, fIdx);
    const entry = getCacheEntry(h, fIdx) || {};
    const tracksCache = getTracksCache();
    const cachedTracks = getBoundedRecord(tracksCache, key);
    const mp4ExistsValid = (() => {
      if (!fs.existsSync(mp4Path)) return false;
      try { return fs.statSync(mp4Path).size > 64 * 1024; }
      catch (e) { console.warn('[remux] erro ao verificar faixas mp4:', e && e.message ? e.message : e); return false; }
    })();

    const targetName = fileName || localPath || '';
    if (!cachedTracks && !remuxOpts.probed && /\.(mp4|m4v|mkv|avi|ts|m2ts)$/i.test(targetName)) {
      if (!mp4ExistsValid || (!entry.remuxing && (!Number.isInteger(entry.remuxAudioIdx) || (/\.(mp4|m4v)$/i.test(targetName) && !entry.remuxVideoTag)))) {
        if (mp4ExistsValid) { entry.remuxMp4Path = mp4Path; entry.remuxReady = true; entry.remuxing = false; saveCacheManifest(); }
        probeTracks(h, fIdx).then((tr) => {
          if (!tracksCache[key]) setBoundedRecord(tracksCache, key, tr || { ok: false, audio: [] }, 60);
          triggerAutoRemuxIfNeeded(h, fIdx, localPath, fileName, { ...remuxOpts, probed: true });
        }).catch(() => {});
        return;
      }
    }

    let fileSizeBytes = Number(entry.length) || 0;
    if (!(fileSizeBytes > 0)) {
      try { fileSizeBytes = fs.statSync(localPath).size; } catch (e) { fileSizeBytes = 0; }
    }
    const diskFreeBytes = getDiskFreeBytes(DL_DIR);
    const nameHasIncompatAudio = /\b(eac3|ddp|dd\+|ac-?3|dts|truehd|atmos)\b/i.test(targetName);
    const plan = planRemuxStrategy({
      fileName, localPath, cachedTracks, nameHasIncompatAudio, entry,
      diskFreeBytes, fileSizeBytes, mp4ExistsValid, forceReRemux: Boolean(remuxOpts.forceReRemux)
    });

    if (mp4ExistsValid && !remuxOpts.forceReRemux) {
      entry.remuxMp4Path = mp4Path;
      entry.remuxReady = true;
      if ((plan.action === 'remux' || plan.action === 'retag-hvc1') && plan.forceReRemux && !remuxProcs.has(key)) {
        saveCacheManifest();
        scheduleDeferredRemux(key, h, fIdx, localPath, fileName, { forceReRemux: true });
        return;
      }
      if (plan.action === 'skip-low-disk') {
        entry.remuxing = false;
        entry.remuxSkippedReason = 'low-disk';
        saveCacheManifest();
        console.warn(`[remux] adiado por espaço em disco insuficiente: livre=${(diskFreeBytes / 1048576).toFixed(0)}MB necessário=${(plan.neededBytes / 1048576).toFixed(0)}MB`);
        return;
      }
      if (!Number.isInteger(entry.remuxAudioIdx) && cachedTracks && Array.isArray(cachedTracks.audio) && cachedTracks.audio.length > 0) {
        entry.remuxAudioIdx = plan.audioIdx;
        entry.remuxAudioLang = plan.audioLang || '';
        entry.remuxAudioCount = plan.audioCount || 1;
      }
      if (!entry.remuxVideoTag && cachedTracks && cachedTracks.videoTag) {
        entry.remuxVideoTag = cachedTracks.videoTag;
      }
      delete entry.remuxSkippedReason;
      entry.remuxing = false;
      saveCacheManifest();
      return;
    }

    const primEntryForRemux = cacheManifest.primaryKey ? cacheManifest.items[cacheManifest.primaryKey] : null;
    const primaryStillDownloading = Boolean(primEntryForRemux && !primEntryForRemux.completed);
    if (cacheManifest.primaryKey && key !== cacheManifest.primaryKey && primaryStillDownloading) return;
    if (!cacheManifest.primaryKey && cacheManifest.primaryHash && h !== cacheManifest.primaryHash) return;
    if (remuxProcs.has(key)) return;

    if (plan.action === 'skip-low-disk') {
      entry.remuxing = false;
      entry.remuxSkippedReason = 'low-disk';
      saveCacheManifest();
      console.warn(`[remux] adiado por espaço em disco insuficiente: livre=${(diskFreeBytes / 1048576).toFixed(0)}MB necessário=${(plan.neededBytes / 1048576).toFixed(0)}MB`);
      return;
    }
    if (plan.action === 'skip-native') {
      delete entry.remuxSkippedReason;
      entry.remuxMp4Path = localPath;
      entry.remuxReady = true;
      entry.remuxAudioIdx = plan.audioIdx;
      entry.remuxAudioLang = plan.audioLang || '';
      entry.remuxAudioCount = plan.audioCount || 1;
      if (cachedTracks && cachedTracks.videoTag) entry.remuxVideoTag = cachedTracks.videoTag;
      entry.remuxing = false;
      saveCacheManifest();
      return;
    }

    delete entry.remuxSkippedReason;
    entry.remuxing = true;
    saveCacheManifest();
    const tmpPath = mp4Path + '.tmp';
    const cleanTmp = () => { try { fs.rmSync(tmpPath, { force: true }); } catch (e) { if (e && e.code !== 'ENOENT') console.warn('[remux] falha ao limpar tmp:', e.message || e); } };
    cleanTmp();

    const liveFfmpegActive = hasActiveLiveFfmpeg();
    const isForceReRemux = Boolean(remuxOpts.forceReRemux || plan.forceReRemux);
    if ((liveFfmpegActive || (isForceReRemux && isKeyActiveInStream(key))) && !remuxOpts.ignoreLiveDefer) {
      entry.remuxing = false;
      saveCacheManifest();
      scheduleDeferredRemux(key, h, fIdx, localPath, fileName, isForceReRemux ? { forceReRemux: true } : null);
      return;
    }
    const nativePlaybackActive = Boolean(hasActiveNativeStream());
    const playbackActive = liveFfmpegActive || nativePlaybackActive || introProcs.size > 0 || envelopeProcs.size > 0;
    const aacEnc = plan.canCopyAudio ? 'copy' : resolveAacEncoder(Boolean(remuxOpts && remuxOpts.forceSoftwareAac));
    const args = buildRemuxFfmpegArgs({ localPath, tmpPath, plan, playbackActive, batteryMode: getBatteryMode(), aacEnc });

    const p = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    try { if (playbackActive && p && p.pid && typeof os.setPriority === 'function') os.setPriority(p.pid, 10); } catch (e) { console.warn('[remux] setPriority ignorado:', e && e.message ? e.message : e); }
    remuxProcs.set(key, p);
    let remuxErrTail = '';
    if (p.stderr) p.stderr.on('data', d => { remuxErrTail = (remuxErrTail + String(d)).slice(-400); });
    p.on('close', (code) => {
      remuxProcs.delete(key);
      const curEntry = getCacheEntry(h, fIdx);
      if (code === 0 && fs.existsSync(tmpPath)) {
        try {
          fs.renameSync(tmpPath, mp4Path);
          if (curEntry) {
            curEntry.remuxMp4Path = mp4Path;
            curEntry.remuxReady = true;
            curEntry.remuxAudioIdx = plan.audioIdx;
            curEntry.remuxAudioLang = plan.audioLang || '';
            curEntry.remuxAudioCount = plan.audioCount || 1;
            if (plan.isHevc) curEntry.remuxVideoTag = 'hvc1';
            delete curEntry.remuxSkippedReason;
            curEntry.remuxing = false;
            saveCacheManifest();
          }
        } catch (e) {
          console.warn('[remux] erro ao mover ficheiro:', e && e.message ? e.message : e);
          cleanTmp();
          if (curEntry) { curEntry.remuxing = false; saveCacheManifest(); }
        }
      } else {
        if (code !== 0) console.error('[remux] falhou:', code, remuxErrTail.trim());
        cleanTmp();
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
      cleanTmp();
      const curEntry = getCacheEntry(h, fIdx);
      if (curEntry) { curEntry.remuxing = false; saveCacheManifest(); }
    });
  }

  return {
    deferredRemuxQueue,
    hasActiveLiveFfmpeg,
    resolveAacEncoder,
    drainDeferredRemuxOnce,
    clearDeferredRemuxQueue,
    scheduleDeferredRemux,
    triggerAutoRemuxIfNeeded
  };
}

module.exports = {
  shouldFallbackFromAacAt,
  selectPreferredRemuxAudio,
  needsHevcHvc1Retag,
  shouldForceDualAudioReRemux,
  planRemuxStrategy,
  buildRemuxFfmpegArgs,
  createRemuxManager
};
