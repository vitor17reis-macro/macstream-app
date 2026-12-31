'use strict';

const { getBoundedRecord, setBoundedRecord } = require('./bounded-cache');
const KEYFRAME_CACHE_MAX = 120;

/**
 * Sondagem de keyframes via FFmpeg para alinhamento de fast-seek em compat.
 */
function createKeyframeProber({ ffmpegPath, SELF, findFile, tracksCache, makeCacheKey, isFileRangeOnDisk, runFF, probeProcs }) {
  const keyframeCache = {};
  const keyframeInFlight = {};

  function probeKeyframe(hash, idx, startSec) {
    if (!ffmpegPath || !(startSec > 0)) return Promise.resolve(startSec > 0 ? startSec : 0);
    const h = String(hash || '').toLowerCase();
    const ck = `${h}:${idx}:${Math.round(startSec * 20)}`;
    const hit = getBoundedRecord(keyframeCache, ck);
    if (hit !== undefined) return Promise.resolve(hit);
    if (keyframeInFlight[ck]) return keyframeInFlight[ck];

    const prom = new Promise((resolve) => {
      const found = findFile(h, idx);
      const cached = getBoundedRecord(tracksCache, makeCacheKey(h, idx));
      let approxByte = 0;
      if (found && found.file && startSec > 0 && cached && cached.duration > 0) {
        approxByte = Math.floor(Math.min(0.995, startSec / cached.duration) * found.file.length);
      }
      const directDiskPath = isFileRangeOnDisk(found && found.torrent, found && found.file, h, idx, approxByte, 2560 * 1024);
      const ff = runFF([
        '-hide_banner', '-loglevel', 'debug', '-debug_ts',
        '-probesize', directDiskPath ? '512K' : '1M',
        '-analyzeduration', directDiskPath ? '500000' : '1000000',
        '-ss', String(startSec), '-noaccurate_seek',
        '-i', directDiskPath || `${SELF}/stream/${h}/${idx}`,
        '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy',
        '-frames:v', '2', '-f', 'null', '-'
      ], { stdio: ['ignore', 'ignore', 'pipe'] }, probeProcs);
      let buf = '', done = false;
      const calc = () => {
        const first = (type, key) => {
          const m = new RegExp('demuxer\\s*->\\s*ist_index:\\d+[^\\n]*?type:' + type + '[^\\n]*?' + key + ':(-?[\\d.]+)').exec(buf);
          return m ? parseFloat(m[1]) : null;
        };
        const vals = [
          first('video', 'pkt_pts_time'),
          first('video', 'pkt_dts_time'),
          first('audio', 'pkt_pts_time'),
          first('audio', 'pkt_dts_time')
        ].filter(v => v !== null && isFinite(v) && v >= 0);
        const k = vals.length ? Math.min(...vals) : startSec;
        const res = (k >= 0 && k <= startSec + 2.5 && startSec - k <= 25) ? +k.toFixed(3) : startSec;
        if (vals.length) setBoundedRecord(keyframeCache, ck, res, KEYFRAME_CACHE_MAX);
        return res;
      };
      const fin = () => {
        if (done) return;
        done = true;
        clearTimeout(to);
        try { ff.kill('SIGKILL'); } catch (e) { console.warn('[keyframe] kill ff falhou:', e && e.message ? e.message : e); }
        resolve(calc());
      };
      const to = setTimeout(fin, 6000);
      let vidAt = 0;
      ff.stderr.on('data', d => {
        buf += String(d);
        if (buf.length > 600000) buf = buf.slice(0, 200000) + '\n' + buf.slice(-200000);
        const has = (type) => new RegExp('demuxer\\s*->\\s*ist_index:\\d+[^\\n]*?type:' + type + '[^\\n]*?pkt_(?:pts|dts)_time:-?[\\d.]+').test(buf);
        const v = has('video'), a = has('audio');
        if (v && !vidAt) vidAt = buf.length;
        if (v && (a || buf.length - vidAt > 180000)) fin();
      });
      ff.on('close', fin);
      ff.on('error', fin);
    }).finally(() => { delete keyframeInFlight[ck]; });

    keyframeInFlight[ck] = prom;
    return prom;
  }

  function clearKeyframeCache(hashPrefix = '') {
    const raw = String(hashPrefix || '').trim().toLowerCase();
    const rawNoColon = raw.endsWith(':') ? raw.slice(0, -1) : raw;
    const prefix = raw ? `${rawNoColon}:` : '';
    for (const k of Object.keys(keyframeCache)) {
      const kl = k.toLowerCase();
      if (!prefix || kl === rawNoColon || kl.startsWith(prefix)) delete keyframeCache[k];
    }
  }
  function getKeyframeCacheSize() {
    return Object.keys(keyframeCache).length;
  }

  return { probeKeyframe, keyframeCache, clearKeyframeCache, getKeyframeCacheSize };
}

module.exports = { createKeyframeProber };
