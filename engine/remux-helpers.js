'use strict';

const SURROUND_CH_RE = /5\.1|7\.1|6\.1|quad|5\.0|side|back/i;
const SURROUND_DOWNMIX_FILTER = 'pan=stereo|c0=FL+0.707*FC+0.707*BL+0.707*SL|c1=FR+0.707*FC+0.707*BR+0.707*SR,alimiter=limit=0.95';
const AUDIO_MIX_TAG = 'stereo-pan-v1';

function isSurroundAudioChannel(ch) {
  return SURROUND_CH_RE.test(String(ch || ''));
}

function getAacAtDownmixFilter({ aacEnc, isSurround = false } = {}) {
  if (aacEnc !== 'aac_at' || !isSurround) return null;
  return SURROUND_DOWNMIX_FILTER;
}

function shouldFallbackFromAacAt(code, aacEnc, errTail) {
  if (aacEnc !== 'aac_at') return false;
  if (code === 0 || code === null || code === undefined) return false;
  const txt = String(errTail || '');
  return /\b(aac_at|audiotoolbox|encoder|unknown encoder|error initializing output stream|cannot open|failed to open|audio encoder|avcodec_open2)\b/i.test(txt);
}

function selectPreferredRemuxAudio(tracks) {
  const list = Array.isArray(tracks) ? tracks : (tracks && Array.isArray(tracks.audio) ? tracks.audio : []);
  if (!list.length) return { audioIdx: 0, lang: '', codec: '', ch: '', title: '', count: 0 };
  const isCommentaryOrAd = (a) => /\b(commentary|coment[aá]rio|audio\s*description|descriptive|narration|director|cast|sdh|blind)\b/i.test(String((a && a.title) || ''));
  const isDubLang = (lang, title) => /^(rus|ru|ukr|uk|spa|es|fre|fra|fr|ger|deu|de|ita|it|hin|hi|ara|ar|kor|ko|jpn|ja|pol|pl|tur|tr|por|pt|pob|pb|dub)$/i.test(lang)
    || /\b(dub|dubbed|rus|russian|mvo|avo|dvo|lostfilm|kubik|hdrezka|newstudio)\b/i.test(title);
  const scored = list.map((a, pos) => {
    const audioIdx = Number.isInteger(a && a.n) ? a.n : pos;
    const lang = String((a && a.lang) || '').toLowerCase().trim();
    const title = String((a && a.title) || '');
    const codec = String((a && a.codec) || '').toLowerCase().trim();
    const ch = String((a && a.ch) || '').trim();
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
    return { audioIdx, lang, codec, ch, title, score };
  });
  scored.sort((a, b) => (b.score - a.score) || (a.audioIdx - b.audioIdx));
  const best = scored[0];
  return { audioIdx: best.audioIdx, lang: best.lang, codec: best.codec, ch: best.ch, title: best.title, count: list.length };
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
  forceReRemux = false,
  aacEnc = null
} = {}) {
  const target = String(fileName || localPath || '');
  const preferredAudio = selectPreferredRemuxAudio(cachedTracks);
  const audioIdx = Number.isInteger(preferredAudio.audioIdx) && preferredAudio.audioIdx >= 0 ? preferredAudio.audioIdx : 0;
  const audioLang = preferredAudio.lang || '';
  const audioCount = preferredAudio.count || 0;
  const isSurround = isSurroundAudioChannel(preferredAudio.ch);
  const isMp4Container = /\.(mp4|m4v)$/i.test(target);
  const isHevc = Boolean((cachedTracks && /hevc|h265/i.test(String(cachedTracks.video || ''))) || /x265|hevc|h\.?265/i.test(target));
  const hasIncompatAudio = Boolean(preferredAudio.codec && /^(eac3|ac3|dts|truehd|mlp|pcm_s24le)$/i.test(preferredAudio.codec));
  const canCopyAudio = Boolean(preferredAudio.codec && /^(aac|mp3|mp4a)$/i.test(preferredAudio.codec) && !(preferredAudio.count <= 1 && nameHasIncompatAudio));
  const sizeBytes = Number.isFinite(Number(fileSizeBytes)) && Number(fileSizeBytes) > 0 ? Number(fileSizeBytes) : 0;
  const hasExistingRemux = Boolean(mp4ExistsValid || (entry && entry.remuxReady));

  if (hasExistingRemux && !forceReRemux) {
    if (entry && entry.remuxOnly) {
      return {
        action: 'skip-native',
        forceReRemux: false,
        audioIdx,
        audioLang,
        audioCount,
        canCopyAudio: true,
        isSurround,
        isHevc,
        reason: 'remux-only',
        neededBytes: 0
      };
    }
    if (shouldForceDualAudioReRemux({ cachedTracks, entry })) {
      const neededBytes = Math.round(sizeBytes * 1.5);
      if (typeof diskFreeBytes === 'number' && neededBytes > 0 && diskFreeBytes < neededBytes) {
        return { action: 'skip-low-disk', forceReRemux: true, audioIdx, audioLang, audioCount, canCopyAudio, isSurround, isHevc, reason: 'low-disk', neededBytes };
      }
      return { action: 'remux', forceReRemux: true, audioIdx, audioLang, audioCount, canCopyAudio, isSurround, isHevc, reason: 'dual-audio-mismatch', neededBytes };
    }
    if (aacEnc === 'aac_at' && !canCopyAudio && isSurround && !(entry && entry.remuxing) && (!entry || entry.remuxAudioMix !== AUDIO_MIX_TAG)) {
      const neededBytes = Math.round(sizeBytes * 1.5);
      if (typeof diskFreeBytes === 'number' && neededBytes > 0 && diskFreeBytes < neededBytes) {
        return { action: 'skip-low-disk', forceReRemux: true, audioIdx, audioLang, audioCount, canCopyAudio, isSurround, isHevc, reason: 'low-disk', neededBytes };
      }
      return { action: 'remux', forceReRemux: true, audioIdx, audioLang, audioCount, canCopyAudio, isSurround, isHevc, reason: 'surround-downmix-fix', neededBytes };
    }
    if (!(entry && entry.remuxing) && !(entry && entry.remuxVideoTag === 'hvc1') && needsHevcHvc1Retag({ fileName, localPath, cachedTracks })) {
      const neededBytes = Math.round(sizeBytes * 1.25);
      if (typeof diskFreeBytes === 'number' && neededBytes > 0 && diskFreeBytes < neededBytes) {
        return { action: 'skip-low-disk', forceReRemux: true, audioIdx, audioLang, audioCount, canCopyAudio: true, isSurround, isHevc: true, reason: 'low-disk', neededBytes };
      }
      return { action: 'retag-hvc1', forceReRemux: true, audioIdx, audioLang, audioCount, canCopyAudio: true, isSurround, isHevc: true, reason: 'hevc-hev1-retag', neededBytes };
    }
    return {
      action: 'skip-native',
      forceReRemux: false,
      audioIdx,
      audioLang,
      audioCount,
      canCopyAudio,
      isSurround,
      isHevc,
      reason: entry && entry.remuxing ? 'already-remuxing' : 'already-remuxed',
      neededBytes: 0
    };
  }

  if (isMp4Container && !hasIncompatAudio && !nameHasIncompatAudio && preferredAudio.count <= 1) {
    if (needsHevcHvc1Retag({ fileName, localPath, cachedTracks })) {
      const neededBytes = Math.round(sizeBytes * 1.25);
      if (typeof diskFreeBytes === 'number' && neededBytes > 0 && diskFreeBytes < neededBytes) {
        return { action: 'skip-low-disk', forceReRemux: false, audioIdx, audioLang, audioCount, canCopyAudio: true, isSurround, isHevc: true, reason: 'low-disk', neededBytes };
      }
      return { action: 'retag-hvc1', forceReRemux: false, audioIdx, audioLang, audioCount, canCopyAudio: true, isSurround, isHevc: true, reason: 'hevc-hev1-retag', neededBytes };
    }
    return { action: 'skip-native', forceReRemux: false, audioIdx, audioLang, audioCount, canCopyAudio: true, isSurround, isHevc, reason: 'native-mp4', neededBytes: 0 };
  }

  const neededBytes = Math.round(sizeBytes * 1.5);
  if (typeof diskFreeBytes === 'number' && neededBytes > 0 && diskFreeBytes < neededBytes) {
    return { action: 'skip-low-disk', forceReRemux: Boolean(forceReRemux), audioIdx, audioLang, audioCount, canCopyAudio, isSurround, isHevc, reason: 'low-disk', neededBytes };
  }

  return {
    action: 'remux',
    forceReRemux: Boolean(forceReRemux),
    audioIdx,
    audioLang,
    audioCount,
    canCopyAudio,
    isSurround,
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
    const effEnc = aacEnc || 'aac';
    const downmixAf = getAacAtDownmixFilter({ aacEnc: effEnc, isSurround: Boolean(plan && plan.isSurround) });
    if (downmixAf) {
      args.push('-af', downmixAf, '-c:a', effEnc, '-b:a', '192k');
    } else {
      args.push('-c:a', effEnc, '-b:a', '192k', '-ac', '2');
    }
  }
  args.push('-moov_size', '6291456', '-movflags', '+faststart', '-f', 'mp4', tmpPath);
  return args;
}

function cleanupOriginalAfterRemux({
  fs,
  path = require('path'),
  dlDir = '',
  entry,
  key,
  mp4Path,
  cacheManifest,
  computeOsdbHashFromDiskFile = null,
  getExistingClient = () => null,
  isKeyActiveInStream = () => false,
  invalidateDirSizeCache = () => {},
  invalidateLocalPathCache = () => {},
  saveCacheManifest = () => {}
} = {}) {
  if (!fs || !entry || !mp4Path) return { cleaned: false, reason: 'invalid' };
  const origPath = entry.localPath;
  if (!origPath || origPath === mp4Path) return { cleaned: false, reason: 'same-path' };
  let mp4Stat;
  try {
    if (!fs.existsSync(mp4Path)) return { cleaned: false, reason: 'missing-mp4' };
    mp4Stat = fs.statSync(mp4Path);
  } catch (e) {
    return { cleaned: false, reason: 'stat-mp4-failed' };
  }
  if (!mp4Stat || !mp4Stat.isFile() || mp4Stat.size <= 64 * 1024) {
    return { cleaned: false, reason: 'mp4-too-small' };
  }
  let origStat;
  try {
    if (!fs.existsSync(origPath)) return { cleaned: false, reason: 'missing-orig' };
    origStat = fs.statSync(origPath);
  } catch (e) {
    return { cleaned: false, reason: 'stat-orig-failed' };
  }
  if (!origStat || !origStat.isFile() || origStat.size <= 0) {
    return { cleaned: false, reason: 'invalid-orig' };
  }
  if (mp4Stat.size < Math.floor(origStat.size * 0.4)) {
    return { cleaned: false, reason: 'mp4-truncated' };
  }
  const resolvedOrig = path.resolve(origPath);
  const items = (cacheManifest && cacheManifest.items) ? cacheManifest.items : {};
  const sharedElsewhere = Object.entries(items).some(([otherKey, other]) => {
    if (!other || other === entry || (key && otherKey === key)) return false;
    return other.localPath && path.resolve(other.localPath) === resolvedOrig;
  });
  if (sharedElsewhere) return { cleaned: false, reason: 'shared-path' };

  if (key && isKeyActiveInStream(key)) {
    entry.pendingOrigCleanup = true;
    saveCacheManifest();
    return { cleaned: false, reason: 'stream-active', deferred: true };
  }

  // Preserva videoHash (OpenSubtitles) e nome original antes de apagar o .mkv/.mp4 original
  if (!entry.videoHash && typeof computeOsdbHashFromDiskFile === 'function') {
    try {
      const vh = computeOsdbHashFromDiskFile(origPath);
      if (vh) entry.videoHash = vh;
    } catch (e) {
      console.warn('[remux] computeOsdbHashFromDiskFile antes de limpar original falhou:', e && e.message ? e.message : e);
    }
  }
  if (!entry.originalName) {
    entry.originalName = entry.name || path.basename(origPath);
  }

  // Desseleciona ou liberta o torrent antes de apagar o original para o WebTorrent não voltar a descarregar
  const h = String(entry.infoHash || '').toLowerCase();
  const c = typeof getExistingClient === 'function' ? getExistingClient() : null;
  if (h && c && Array.isArray(c.torrents)) {
    const t = c.torrents.find(x => x && x.infoHash && x.infoHash.toLowerCase() === h);
    if (t) {
      const hasOtherIncomplete = Object.entries(items).some(([otherKey, other]) => (
        other && other !== entry && (!key || otherKey !== key) &&
        String(other.infoHash || '').toLowerCase() === h && !other.completed
      ));
      if (!hasOtherIncomplete) {
        try { t.destroy({ destroyStore: false }); } catch (e) { console.warn('[remux] destroy torrent pós-remux falhou:', e && e.message ? e.message : e); }
      } else if (Number.isInteger(entry.fileIdx) && t.files && t.files[entry.fileIdx]) {
        const tf = t.files[entry.fileIdx];
        try { if (typeof tf.deselect === 'function') tf.deselect(); } catch (e) { console.warn('[remux] deselect pós-remux falhou:', e && e.message ? e.message : e); }
        if (Array.isArray(t._selections) && typeof tf._startPiece === 'number' && typeof tf._endPiece === 'number') {
          for (let i = t._selections.length - 1; i >= 0; i--) {
            const s = t._selections[i];
            if (s && s.from >= tf._startPiece && s.to <= tf._endPiece) t._selections.splice(i, 1);
          }
        }
        if (Array.isArray(t._critical) && typeof tf._startPiece === 'number' && typeof tf._endPiece === 'number') {
          for (let p = tf._startPiece; p <= tf._endPiece; p++) t._critical[p] = false;
        }
      }
    }
  }

  try {
    fs.rmSync(origPath, { force: true });
    if (dlDir) {
      const dlRoot = path.resolve(dlDir);
      let curDir = path.dirname(resolvedOrig);
      while (curDir && curDir !== dlRoot && curDir.startsWith(dlRoot + path.sep)) {
        try {
          if (fs.readdirSync(curDir).length === 0) fs.rmdirSync(curDir);
          else break;
        } catch (e) { break; }
        curDir = path.dirname(curDir);
      }
    }
  } catch (e) {
    console.warn('[remux] falha ao apagar original pós-remux:', e && e.message ? e.message : e);
    return { cleaned: false, reason: 'rm-failed' };
  }

  entry.localPath = mp4Path;
  entry.length = mp4Stat.size;
  entry.remuxOnly = true;
  delete entry.pendingOrigCleanup;
  invalidateLocalPathCache(h);
  invalidateDirSizeCache();
  saveCacheManifest();
  return { cleaned: true, freedBytes: origStat.size, mp4Bytes: mp4Stat.size };
}

function createRemuxManager({
  fs, os, spawn, ffmpegPath, DL_DIR, path = require('path'),
  transcodeProcs, iptvProcs, introProcs, envelopeProcs, remuxProcs,
  cacheManifest, makeCacheKey, getCacheEntry, getRemuxMp4Path, saveCacheManifest,
  getDiskFreeBytes, getBoundedRecord, setBoundedRecord,
  getTracksCache, probeTracks, getBatteryMode,
  hasActiveNativeStream = () => false,
  isKeyActiveInStream = () => false,
  computeOsdbHashFromDiskFile = null,
  getExistingClient = () => null,
  invalidateDirSizeCache = () => {},
  invalidateLocalPathCache = () => {},
  enableOrigCleanup = true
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
    if (entry && entry.remuxOnly && mp4ExistsValid && !remuxOpts.forceReRemux) {
      entry.remuxMp4Path = mp4Path;
      entry.remuxReady = true;
      entry.remuxing = false;
      return;
    }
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
    const plannedAacEnc = resolveAacEncoder(Boolean(remuxOpts && remuxOpts.forceSoftwareAac));
    const plan = planRemuxStrategy({
      fileName, localPath, cachedTracks, nameHasIncompatAudio, entry,
      diskFreeBytes, fileSizeBytes, mp4ExistsValid, forceReRemux: Boolean(remuxOpts.forceReRemux),
      aacEnc: plannedAacEnc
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
    const aacEnc = plan.canCopyAudio ? 'copy' : plannedAacEnc;
    const usedDownmixAf = !plan.canCopyAudio ? getAacAtDownmixFilter({ aacEnc, isSurround: Boolean(plan && plan.isSurround) }) : null;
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
            curEntry.remuxAudioMix = plan.canCopyAudio ? 'copy' : (usedDownmixAf ? AUDIO_MIX_TAG : 'ac2');
            if (plan.isHevc) curEntry.remuxVideoTag = 'hvc1';
            delete curEntry.remuxSkippedReason;
            curEntry.remuxing = false;
            saveCacheManifest();
            if (enableOrigCleanup) {
              cleanupOriginalAfterRemux({
                fs, path, dlDir: DL_DIR, entry: curEntry, key, mp4Path, cacheManifest,
                computeOsdbHashFromDiskFile, getExistingClient, isKeyActiveInStream,
                invalidateDirSizeCache, invalidateLocalPathCache, saveCacheManifest
              });
            }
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

  function cleanupPendingOriginalForKey(key) {
    if (!enableOrigCleanup || !key) return { cleaned: false, reason: 'disabled' };
    const k = String(key).toLowerCase();
    const entry = cacheManifest && cacheManifest.items ? cacheManifest.items[k] : null;
    if (!entry || !entry.pendingOrigCleanup || !entry.remuxReady || !entry.remuxMp4Path) {
      return { cleaned: false, reason: 'not-pending' };
    }
    return cleanupOriginalAfterRemux({
      fs, path, dlDir: DL_DIR, entry, key: k, mp4Path: entry.remuxMp4Path, cacheManifest,
      computeOsdbHashFromDiskFile, getExistingClient, isKeyActiveInStream,
      invalidateDirSizeCache, invalidateLocalPathCache, saveCacheManifest
    });
  }

  return {
    deferredRemuxQueue,
    hasActiveLiveFfmpeg,
    resolveAacEncoder,
    drainDeferredRemuxOnce,
    clearDeferredRemuxQueue,
    scheduleDeferredRemux,
    triggerAutoRemuxIfNeeded,
    cleanupPendingOriginalForKey
  };
}

module.exports = {
  SURROUND_DOWNMIX_FILTER,
  AUDIO_MIX_TAG,
  isSurroundAudioChannel,
  getAacAtDownmixFilter,
  shouldFallbackFromAacAt,
  selectPreferredRemuxAudio,
  needsHevcHvc1Retag,
  shouldForceDualAudioReRemux,
  planRemuxStrategy,
  buildRemuxFfmpegArgs,
  cleanupOriginalAfterRemux,
  createRemuxManager
};
