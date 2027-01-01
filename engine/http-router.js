"use strict";

const crypto = require('crypto');

function createHttpRouter({ fs, path, http, https, zlib, LOG, introProcs, killGroup, killPlaybackProcs, BACKUP_DIR, MIN_FREE_DISK_BYTES, activeAltMap, extractInfoHash, fileHasConflictingEpisode, httpsJsonGet, isValidTorrentBuffer, BACKUP_NAME_RE = /^user-state-\d{4}-\d{2}-\d{2}\.json$/, listAutoBackups, sanitizeUserStateObject, writeUserStateAtomically, getDiskFreeBytes, prioritizeFilePieces, startReadAheadPump, kickTorrentWires, token, DL_DIR, SELF, port, ffmpegPath, cors, json, readBodyWithLimit, iptvHandler, loadUserStateFromDisk, saveUserStateToDisk, startTorrent, preloadTorrent, findFile, getClient, getClientIfAny, getBatteryMode, getReportTelemetry, getCacheEntry, makeCacheKey, cacheManifest, saveCacheManifest, flushCacheManifestSync = saveCacheManifest, evictCacheEntry, evictCacheBySeries, pruneOrphanPackFiles, dirSize, invalidateDirSizeCache, getRemuxMp4Path, serveDiskFileRange, serveFile, serveTranscode, serveEmbeddedSub, serveEnvelope, serveSilencedetect, serveVad, serveWhisperAnchor, probeTracks, probeKeyframe, computeFileVideoHash, computePieceMap, isFileRangeOnDisk, isDiskFileTrulyComplete, triggerAutoRemuxIfNeeded, clearDeferredRemuxQueue = () => {}, clearAudioProbeCache = () => {}, clearVadCache = () => {}, clearProbeMetaCaches = () => {}, releaseDownloadThrottle, injectMetadataIntoTorrent, collectMatchingExternalSubs, detectIntroFromSilenceLog, runFF, activeMuxStart, isSafeIptvUrl, createSafeDnsLookup, isPrivateOrLoopbackIp, killAllProcs, activePumps }) {
  return async (req, res) => {
    res._msOrigin = req.headers && req.headers.origin ? String(req.headers.origin) : '';
    const remote = req.socket && req.socket.remoteAddress ? String(req.socket.remoteAddress) : '';
    if (!remote || (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1')) {
      return json(res, 403, { ok: false, error: 'forbidden' });
    }
    const hostHdr = String(req.headers.host || '').toLowerCase();
    if (hostHdr && !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/.test(hostHdr)) {
      return json(res, 403, { ok: false, error: 'forbidden' });
    }
    const referer = req.headers.referer;
    if (referer && !/^file:/i.test(referer) && !/^http:\/\/127\.0\.0\.1:/i.test(referer)) {
      return json(res, 403, { ok: false, error: 'forbidden' });
    }
    let u;
    try { u = new URL(req.url, 'http://127.0.0.1'); } catch (e) { return json(res, 400, { ok: false }); }
    const origin = req.headers.origin;
    if (origin && origin !== 'null' && !/^file:/i.test(origin)) { return json(res, 403, { ok: false, error: 'forbidden' }); }
    let parts = u.pathname.split('/').filter(Boolean);
    if (token) {
      const candidate = String(parts[0] || '');
      const a = Buffer.from(candidate);
      const b = Buffer.from(String(token));
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return json(res, 403, { ok: false, error: 'forbidden' });
      }
      parts = parts.slice(1);
    }

    const sfs = req.headers['sec-fetch-site'];
    const sfm = req.headers['sec-fetch-mode'];
    const sfd = req.headers['sec-fetch-dest'];
    const isMedia = parts[0] === 'stream' || parts[0] === 'stream-mp4' || parts[0] === 'transcode' || parts[0] === 'iptv-proxy' || parts[0] === 'iptv-remux' || parts[0] === 'sub' || parts[0] === 'extsub' || sfd === 'video' || sfd === 'track';
    const isAppOrigin = origin === 'null' || /^file:/i.test(origin || '') || req.headers['x-macstream'] === '1' || sfm === 'cors';
    const HASH_RE = /^[a-f0-9]{40}$/i;
    const validRef = (h, i) => HASH_RE.test(h || '') && Number.isInteger(i) && i >= 0 && i < 500;
    if (sfs && sfs !== 'none' && sfs !== 'same-origin' && sfs !== 'same-site' && !isMedia && !isAppOrigin) {
      return json(res, 403, { ok: false, error: 'forbidden' });
    }
    if (['have', 'envelope', 'silencedetect', 'vad', 'whisper-anchor', 'detect-intro', 'keyframe', 'videohash', 'tracks', 'stream', 'stream-mp4', 'transcode', 'sub', 'extsub', 'focus'].includes(parts[0]) && !validRef(parts[1], /^\d+$/.test(parts[2] || '') ? parseInt(parts[2], 10) : -1)) {
      return json(res, 400, { ok: false, error: 'Referência inválida.' });
    }

    if (parts[0] === 'report') {
      const ts = getClientIfAny() ? getClientIfAny().torrents.map(t => ({ name: t.name, peers: t.numPeers, down: Math.round(t.downloadSpeed), up: Math.round(t.uploadSpeed), progress: +t.progress.toFixed(3), ready: t.ready })) : [];
      const telemetry = typeof getReportTelemetry === 'function' ? getReportTelemetry() : {};
      return json(res, 200, { ok: true, node: process.version, platform: process.platform + ' ' + process.arch, ffmpeg: !!ffmpegPath, utp: !!(getClientIfAny() && getClientIfAny().utp), battery: getBatteryMode(), cacheDir: DL_DIR, cachedItems: Object.keys(cacheManifest.items).length, ...telemetry, torrents: ts, log: LOG.slice(-80) });
    }

    if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); return res.end(); }

    if (parts[0] === 'inject' && req.method === 'POST') {
      let parsedBody = '';
      try {
        const rb = await readBodyWithLimit(req, 8e6);
        if (rb.tooBig) return json(res, 413, { ok: false });
        parsedBody = rb.body;
      } catch (e) { return json(res, 413, { ok: false }); }
      try {
        const j = JSON.parse(parsedBody || '{}');
        const hash = String(j.infoHash || '').toLowerCase();
        const buf = Buffer.from(String(j.torrentB64 || ''), 'base64');
        if (!HASH_RE.test(hash) || !isValidTorrentBuffer(buf)) return json(res, 400, { ok: false });
        const ok = injectMetadataIntoTorrent(getClientIfAny(), hash, buf);
        return json(res, 200, { ok });
      } catch (e) { return json(res, 400, { ok: false }); }
    }

    if (parts[0] === 'have' && parts.length >= 3) {
      const h = parts[1].toLowerCase();
      const idx = parseInt(parts[2], 10);
      const found = findFile(h, idx);
      if (!found) return json(res, 404, { ok: false });
      const f = found.file, t = found.torrent;
      const entry = getCacheEntry(h, idx);
      if (!t || (entry && entry.completed)) {
        return json(res, 200, { ok: true, have: 1, diskComplete: true, remuxReady: Boolean(entry && entry.remuxReady) });
      }
      const f0 = Math.max(0, Math.min(1, parseFloat(u.searchParams.get('from') || '0') || 0)), f1 = Math.max(f0, Math.min(1, parseFloat(u.searchParams.get('to') || 1) || 1));
      const a = Math.floor(f.length * f0), b = Math.max(a + 1, Math.ceil(f.length * f1));
      const pl = t.pieceLength, p0 = Math.floor((f.offset + a) / pl), p1 = Math.floor((f.offset + b - 1) / pl);
      let n = 0, tot = 0;
      for (let i = p0; i <= p1; i++) { tot++; try { if (t.bitfield.get(i)) n++; } catch (e) {} }
      return json(res, 200, { ok: true, have: tot ? n / tot : 0, remuxReady: Boolean(entry && entry.remuxReady) });
    }

    if (parts[0] === 'focus' && parts.length >= 3) {
      const h = parts[1].toLowerCase();
      const idx = parseInt(parts[2], 10);
      const found = findFile(h, idx);
      if (!found) return json(res, 404, { ok: false });
      const frac = Math.max(0, Math.min(0.995, parseFloat(u.searchParams.get('frac') || '0') || 0));
      const bytePos = Math.floor(frac * found.file.length);
      if (found.torrent) {
        releaseDownloadThrottle(found.torrent);
        prioritizeFilePieces(found.torrent, found.file, bytePos, 2560 * 1024);
        startReadAheadPump(found.torrent.infoHash, found.file, bytePos, 2560 * 1024);
        kickTorrentWires(found.torrent);
      }
      const onDisk = Boolean(isFileRangeOnDisk(found.torrent, found.file, h, idx, bytePos, 2048 * 1024));
      return json(res, 200, { ok: true, onDisk });
    }

    if (parts[0] === 'envelope' && parts.length >= 3) {
      const found = findFile(parts[1], parseInt(parts[2], 10));
      if (!found) return json(res, 404, { ok: false });
      return serveEnvelope(req, res, parts[1], parseInt(parts[2], 10), parseFloat(u.searchParams.get('start') || '0') || 0, parseFloat(u.searchParams.get('dur') || '180') || 180, parseInt(u.searchParams.get('audio') || '0', 10) || 0);
    }

    if (parts[0] === 'user-state') {
      if (req.method === 'POST') {
        let parsedBody = '';
        try {
          const rb = await readBodyWithLimit(req, 5e6);
          if (rb.tooBig) return json(res, 413, { ok: false });
          parsedBody = rb.body;
        } catch (e) { return json(res, 413, { ok: false }); }
        try {
          const patch = JSON.parse(parsedBody || '{}');
          const saved = saveUserStateToDisk(patch);
          return json(res, 200, { ok: true, state: saved });
        } catch (e) {
          return json(res, 400, { ok: false, error: 'JSON inválido.' });
        }
      }
      return json(res, 200, { ok: true, state: loadUserStateFromDisk() });
    }

    if (parts[0] === 'backups') {
      if (parts[1] === 'restore' && req.method === 'POST') {
        let parsedBody = '';
        try {
          const rb = await readBodyWithLimit(req, 64e3);
          if (rb.tooBig) return json(res, 413, { ok: false });
          parsedBody = rb.body;
        } catch (e) { return json(res, 413, { ok: false }); }
        try {
          const j = JSON.parse(parsedBody || '{}');
          const name = String(j.name || '');
          if (!BACKUP_NAME_RE.test(name)) {
            return json(res, 400, { ok: false, error: 'Nome de backup inválido.' });
          }
          const fp = path.join(BACKUP_DIR, name);
          if (!fs.existsSync(fp)) {
            return json(res, 404, { ok: false, error: 'Backup não encontrado.' });
          }
          const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
          const restored = sanitizeUserStateObject(raw);
          restored.updatedAt = Date.now();
          writeUserStateAtomically(restored);
          return json(res, 200, { ok: true, state: restored });
        } catch (e) {
          return json(res, 400, { ok: false, error: 'Falha ao restaurar backup.' });
        }
      }
      return json(res, 200, { ok: true, dir: BACKUP_DIR, files: listAutoBackups() });
    }

    if (parts[0] === 'detect-intro' && parts.length >= 3) {
      const h = parts[1].toLowerCase();
      const idx = parseInt(parts[2], 10);
      const found = findFile(h, idx);
      if (!found) return json(res, 404, { ok: false });
      const tr = await probeTracks(h, idx).catch(() => null);
      if (tr && tr.intro && tr.intro.ok) {
        return json(res, 200, tr.intro);
      }
      if (!ffmpegPath) return json(res, 200, { ok: false });
      const directDiskPath = isFileRangeOnDisk(found.torrent, found.file, h, idx, 0, 3 * 1024 * 1024);
      const args = ['-hide_banner', '-nostats', '-loglevel', 'info', '-probesize', directDiskPath ? '1M' : '2M', '-analyzeduration', '1000000'];
      if (!directDiskPath) args.push('-seekable', '0');
      args.push('-i', directDiskPath || `${SELF}/stream/${h}/${idx}?bg=1`, '-t', '195', '-vn', '-map', '0:a:0?', '-af', 'silencedetect=n=-30dB:d=0.35', '-f', 'null', '-');
      killGroup(introProcs);
      const INTRO_STDERR_MAX = 256 * 1024;
      const stderrLog = await new Promise((resolve) => {
        const ff = runFF(args, { stdio: ['ignore', 'ignore', 'pipe'] }, introProcs);
        let err = '';
        let settled = false;
        let to = null;
        const finish = (out) => {
          if (settled) return;
          settled = true;
          if (to) { clearTimeout(to); to = null; }
          try { res.removeListener('close', killIntro); } catch (e) { console.warn('[router] removeListener close falhou:', e && e.message ? e.message : e); }
          try { res.removeListener('error', killIntro); } catch (e) { console.warn('[router] removeListener error falhou:', e && e.message ? e.message : e); }
          resolve(out);
        };
        const killIntro = () => {
          if (to) { clearTimeout(to); to = null; }
          try { ff.kill('SIGKILL'); } catch (e) { console.warn('[router] kill intro ffmpeg falhou:', e && e.message ? e.message : e); }
          finish('');
        };
        to = setTimeout(killIntro, 18000);
        if (ff.stderr) {
          ff.stderr.on('data', d => {
            if (err.length < INTRO_STDERR_MAX) {
              err += String(d).slice(0, INTRO_STDERR_MAX - err.length);
            }
          });
        }
        ff.on('error', (e) => {
          console.warn('[detect-intro] erro ao executar FFmpeg:', e && e.message ? e.message : e);
          finish('');
        });
        ff.on('close', () => finish(err));
        res.on('close', killIntro);
        res.on('error', killIntro);
      });
      if (res.destroyed || res.headersSent) return;
      const det = detectIntroFromSilenceLog(stderrLog, 0, 195);
      if (det && det.ok && tr) tr.intro = det;
      return json(res, 200, det);
    }

    if (parts[0] === 'silencedetect' && parts.length >= 3) {
      const found = findFile(parts[1], parseInt(parts[2], 10));
      if (!found) return json(res, 404, { ok: false });
      return serveSilencedetect(req, res, parts[1], parseInt(parts[2], 10), parseFloat(u.searchParams.get('start') || '0') || 0, parseFloat(u.searchParams.get('dur') || '90') || 90, parseInt(u.searchParams.get('audio') || '0', 10) || 0);
    }

    if (parts[0] === 'vad' && parts.length >= 3) {
      const found = findFile(parts[1], parseInt(parts[2], 10));
      if (!found) return json(res, 404, { ok: false });
      if (typeof serveVad !== 'function') return json(res, 200, { ok: false, engine: 'unavailable', fallback: 'silencedetect', intervals: [] });
      return serveVad(req, res, parts[1], parseInt(parts[2], 10), parseFloat(u.searchParams.get('start') || '0') || 0, parseFloat(u.searchParams.get('dur') || '75') || 75, parseInt(u.searchParams.get('audio') || '0', 10) || 0);
    }

    if (parts[0] === 'whisper-anchor' && parts.length >= 3) {
      const found = findFile(parts[1], parseInt(parts[2], 10));
      if (!found) return json(res, 404, { ok: false });
      if (typeof serveWhisperAnchor !== 'function') return json(res, 200, { ok: false, available: false, segments: [] });
      return serveWhisperAnchor(req, res, parts[1], parseInt(parts[2], 10), parseFloat(u.searchParams.get('start') || '0') || 0, parseFloat(u.searchParams.get('dur') || '20') || 20, parseInt(u.searchParams.get('audio') || '0', 10) || 0);
    }

    if (parts[0] === 'subdl') {
      const apiKey = String(req.headers['x-subdl-key'] || '').trim();
      const imdbId = String(u.searchParams.get('imdbId') || '').trim();
      const season = parseInt(u.searchParams.get('season') || '0', 10) || 0;
      const episode = parseInt(u.searchParams.get('episode') || '0', 10) || 0;
      if (!apiKey || !/^tt\d+$/.test(imdbId)) return json(res, 200, { ok: true, subtitles: [] });
      const qp = new URLSearchParams({
        api_key: apiKey,
        imdb_id: imdbId,
        languages: 'PT,BR_PT,EN',
        subs_per_page: '20'
      });
      if (season > 0 && episode > 0) {
        qp.set('type', 'tv');
        qp.set('season_number', String(season));
        qp.set('episode_number', String(episode));
      } else {
        qp.set('type', 'movie');
      }
      try {
        const data = await httpsJsonGet(`https://api.subdl.com/api/v1/subtitles?${qp.toString()}`, {}, 4500);
        const list = (data && data.status && Array.isArray(data.subtitles)) ? data.subtitles : [];
        const out = [];
        for (const it of list) {
          if (!it || !it.url) continue;
          const relName = String(it.release_name || it.name || '');
          if (season > 0 && episode > 0 && fileHasConflictingEpisode(relName, season, episode)) continue;
          const rawLang = String(it.lang || it.language || '').toLowerCase();
          const normLang = rawLang.includes('br') ? 'pob' : (rawLang.startsWith('pt') || rawLang.includes('portug') ? 'por' : 'eng');
          const dlUrl = it.url.startsWith('http') ? it.url : `https://dl.subdl.com${it.url.startsWith('/') ? '' : '/'}${it.url}`;
          out.push({
            id: `subdl-${it.sd_id || out.length}-${String(it.url).slice(-12)}`,
            lang: normLang,
            SubFileName: relName,
            MovieReleaseName: relName,
            MatchedBy: 'subdl',
            MovieHash: '',
            SubHearingImpaired: Boolean(it.hi),
            SubBad: false,
            SubRating: 0,
            SubDownloadsCnt: 0,
            url: `${SELF}/subdl-dl?url=${encodeURIComponent(dlUrl)}&season=${season}&episode=${episode}`
          });
        }
        return json(res, 200, { ok: true, subtitles: out });
      } catch (e) {
        return json(res, 200, { ok: true, subtitles: [] });
      }
    }

    if (parts[0] === 'subdl-dl') {
      const targetUrl = String(u.searchParams.get('url') || '');
      const season = parseInt(u.searchParams.get('season') || '0', 10) || 0;
      const episode = parseInt(u.searchParams.get('episode') || '0', 10) || 0;
      const isAllowedSubdlUrl = (raw) => {
        let p = null;
        try { p = new URL(raw); } catch (e) { return false; }
        const subHost = p.hostname.toLowerCase();
        return Boolean(p.protocol === 'https:' && (!p.port || p.port === '443') && !p.username && !p.password && (subHost === 'subdl.com' || subHost.endsWith('.subdl.com')));
      };
      if (!isAllowedSubdlUrl(targetUrl)) {
        return json(res, 400, { ok: false, error: 'URL SubDL inválido.' });
      }
      try {
        const fetchSubdlBuf = (urlStr, hops = 3) => new Promise((resolve) => {
          if (hops < 0 || !isAllowedSubdlUrl(urlStr)) return resolve(null);
          let done = false;
          let dlReq = null;
          let activeRes = null;
          let to = null;
          const fin = (b) => {
            if (done) return;
            done = true;
            if (to) { clearTimeout(to); to = null; }
            resolve(b);
          };
          const abort = () => {
            try { if (activeRes) activeRes.destroy(); } catch (e) { console.warn('[router] destroy activeRes falhou:', e && e.message ? e.message : e); }
            try { if (dlReq) dlReq.destroy(); } catch (e) { console.warn('[router] destroy dlReq falhou:', e && e.message ? e.message : e); }
            fin(null);
          };
          to = setTimeout(abort, 6500);
          dlReq = https.get(urlStr, { headers: { 'User-Agent': 'MacStream/4.0' }, lookup: createSafeDnsLookup(false), timeout: 6500 }, (r) => {
            activeRes = r;
            r.on('error', abort);
            if (done) return abort();
            if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location) {
              r.resume();
              if (to) { clearTimeout(to); to = null; }
              let nextUrl = '';
              try { nextUrl = new URL(r.headers.location, urlStr).toString(); } catch (e) { return fin(null); }
              return fetchSubdlBuf(nextUrl, hops - 1).then(fin);
            }
            if (r.statusCode !== 200) { r.resume(); return fin(null); }
            const ch = [];
            let len = 0;
            r.on('data', d => {
              if (done) return;
              len += d.length;
              if (len > 4 * 1024 * 1024) return abort();
              ch.push(d);
            });
            r.on('end', () => fin(Buffer.concat(ch)));
          });
          dlReq.on('timeout', abort);
          dlReq.on('error', () => fin(null));
        });
        const buf = await fetchSubdlBuf(targetUrl, 3);
        if (!buf || !buf.length) return json(res, 502, { ok: false });
        let outBuf = buf;
        if (buf.length > 22 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
          let extracted = null;
          let eocd = -1;
          for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
            if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
          }
          if (eocd >= 0) {
            const cdOffset = buf.readUInt32LE(eocd + 16);
            const cdCount = Math.min(buf.readUInt16LE(eocd + 10), 256);
            const entries = [];
            if (cdOffset >= 0 && cdOffset < eocd) {
              let p = cdOffset;
              for (let k = 0; k < cdCount && p + 46 <= buf.length; k++) {
                if (buf.readUInt32LE(p) !== 0x02014b50) break;
                const flags = buf.readUInt16LE(p + 8);
                const method = buf.readUInt16LE(p + 10);
                const compSize = buf.readUInt32LE(p + 20);
                const uncompSize = buf.readUInt32LE(p + 24);
                const nameLen = buf.readUInt16LE(p + 28);
                const extraLen = buf.readUInt16LE(p + 30);
                const commentLen = buf.readUInt16LE(p + 32);
                const lfhOffset = buf.readUInt32LE(p + 42);
                if (p + 46 + nameLen > buf.length) break;
                const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
                p += 46 + nameLen + extraLen + commentLen;
                if ((flags & 0x09) === 0 && /\.(srt|vtt)$/i.test(name) && compSize > 0 && uncompSize > 0 && uncompSize < 5 * 1024 * 1024 && (method === 0 || method === 8)) {
                  entries.push({ name, method, compSize, lfhOffset });
                }
              }
              const pick = (season > 0 && episode > 0 ? entries.find(e => !fileHasConflictingEpisode(e.name, season, episode)) : null) || entries[0];
              if (pick && pick.lfhOffset >= 0 && pick.lfhOffset + 30 <= buf.length) {
                const lNameLen = buf.readUInt16LE(pick.lfhOffset + 26);
                const lExtraLen = buf.readUInt16LE(pick.lfhOffset + 28);
                const dataStart = pick.lfhOffset + 30 + lNameLen + lExtraLen;
                if (dataStart >= 0 && dataStart + pick.compSize <= buf.length) {
                  const slice = buf.subarray(dataStart, dataStart + pick.compSize);
                  extracted = pick.method === 8 ? zlib.inflateRawSync(slice, { maxOutputLength: 5 * 1024 * 1024 }) : slice;
                }
              }
            }
          }
          if (!extracted) return json(res, 502, { ok: false, error: 'ZIP SubDL sem legenda válida.' });
          outBuf = extracted;
        }
        cors(res);
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'max-age=3600' });
        return res.end(outBuf);
      } catch (e) {
        console.warn('[subdl-dl] falha ao processar legenda SubDL:', e && e.message ? e.message : e);
        return json(res, 502, { ok: false });
      }
    }

    if (parts[0] === 'opensubs') {
      const imdbDigits = String(u.searchParams.get('imdbId') || '').replace(/^tt/i, '').replace(/\D/g, '');
      const imdbRaw = imdbDigits ? imdbDigits.padStart(7, '0') : '';
      const season = parseInt(u.searchParams.get('season') || '0', 10) || 0;
      const episode = parseInt(u.searchParams.get('episode') || '0', 10) || 0;
      const altEpsRaw = String(u.searchParams.get('altEpisodes') || '')
        .split(',')
        .map(x => parseInt(x.trim(), 10))
        .filter(n => Number.isInteger(n) && n > 0);
      const allowedEpSet = new Set([episode, ...altEpsRaw].filter(n => n > 0));
      const vHash = String(u.searchParams.get('videoHash') || '').toLowerCase().trim();
      const vSize = parseInt(u.searchParams.get('videoSize') || '0', 10);
      const langs = ['por', 'pob', 'eng'];
      const queries = [];
      if (/^[a-f0-9]{16}$/.test(vHash) && vSize > 0) {
        queries.push(`https://rest.opensubtitles.org/search/moviebytesize-${vSize}/moviehash-${vHash}/sublanguageid-${langs.join(',')}`);
      }
      if (imdbRaw) {
        if (season > 0 && episode > 0) {
          queries.push(`https://rest.opensubtitles.org/search/episode-${episode}/imdbid-${imdbRaw}/season-${season}/sublanguageid-${langs.join(',')}`);
          const altEp = altEpsRaw.find(n => n !== episode);
          if (altEp) {
            queries.push(`https://rest.opensubtitles.org/search/episode-${altEp}/imdbid-${imdbRaw}/season-${season}/sublanguageid-${langs.join(',')}`);
          }
        } else {
          queries.push(`https://rest.opensubtitles.org/search/imdbid-${imdbRaw}/sublanguageid-${langs.join(',')}`);
        }
      }
      const results = await Promise.all(queries.map(q => httpsJsonGet(q, {}, 4000)));
      const merged = [];
      const seen = new Set();
      for (const arr of results) {
        if (!Array.isArray(arr)) continue;
        for (const item of arr) {
          if (!item || !item.IDSubtitleFile) continue;
          if (String(item.SubBad || '0').trim() === '1') continue;
          const fmt = String(item.SubFormat || '').toLowerCase();
          if (fmt && fmt !== 'srt' && fmt !== 'vtt') continue;
          const iSeason = parseInt(item.SeriesSeason || '0', 10) || 0;
          const iEpisode = parseInt(item.SeriesEpisode || '0', 10) || 0;
          if (season > 0 && episode > 0) {
            const metaNames = `${item.SubFileName || ''} ${item.MovieReleaseName || ''}`;
            const matchesAnyAllowed = Array.from(allowedEpSet).some(ep => !fileHasConflictingEpisode(metaNames, season, ep));
            // Mesmo em moviehash, rejeita hash poisoning de outro episódio/temporada
            if (iSeason > 0 && iSeason !== season) continue;
            if (iEpisode > 0 && !allowedEpSet.has(iEpisode)) continue;
            if (!matchesAnyAllowed) continue;
          }
          if (seen.has(item.IDSubtitleFile)) continue;
          seen.add(item.IDSubtitleFile);
          const gzUrl = item.SubDownloadLink || '';
          if (!gzUrl) continue;
          merged.push({
            id: String(item.IDSubtitleFile),
            lang: String(item.ISO639 === 'pb' || item.SubLanguageID === 'pob' ? 'pob' : (item.SubLanguageID || 'por')).toLowerCase(),
            SubFileName: item.SubFileName || '',
            MovieReleaseName: item.MovieReleaseName || '',
            MatchedBy: String(item.MatchedBy || '').toLowerCase(),
            MovieHash: String(item.MovieHash || '').toLowerCase(),
            SubHearingImpaired: item.SubHearingImpaired === '1',
            SubBad: String(item.SubBad || '0') === '1',
            SubRating: parseFloat(item.SubRating || '0') || 0,
            SubLastTS: String(item.SubLastTS || ''),
            SeriesSeason: iSeason,
            SeriesEpisode: iEpisode,
            SubDownloadsCnt: parseInt(item.SubDownloadsCnt || '0', 10) || 0,
            url: `${SELF}/opensubs-dl?url=${encodeURIComponent(gzUrl)}`
          });
        }
      }
      return json(res, 200, { ok: true, subtitles: merged });
    }

    if (parts[0] === 'opensubs-dl') {
      const targetUrl = String(u.searchParams.get('url') || '');
      let parsedSubUrl = null;
      try { parsedSubUrl = new URL(targetUrl); } catch (e) {}
      const subHost = parsedSubUrl ? parsedSubUrl.hostname.toLowerCase() : '';
      if (!parsedSubUrl || parsedSubUrl.protocol !== 'https:' || parsedSubUrl.username || parsedSubUrl.password || (subHost !== 'opensubtitles.org' && !subHost.endsWith('.opensubtitles.org'))) {
        return json(res, 400, { ok: false, error: 'URL inválido.' });
      }
      try {
        const buf = await new Promise((resolve) => {
          let done = false;
          let dlReq = null;
          let activeRes = null;
          let to = null;
          const fin = (b) => {
            if (done) return;
            done = true;
            if (to) { clearTimeout(to); to = null; }
            resolve(b);
          };
          const abort = () => {
            try { if (activeRes) activeRes.destroy(); } catch (e) { console.warn('[router] destroy activeRes falhou:', e && e.message ? e.message : e); }
            try { if (dlReq) dlReq.destroy(); } catch (e) { console.warn('[router] destroy dlReq falhou:', e && e.message ? e.message : e); }
            fin(null);
          };
          to = setTimeout(abort, 6000);
          dlReq = https.get(targetUrl, { headers: { 'User-Agent': 'TemporaryUserAgent' }, lookup: createSafeDnsLookup(false), timeout: 6000 }, (r) => {
            activeRes = r;
            r.on('error', abort);
            if (done) return abort();
            if (r.statusCode !== 200) { r.resume(); return fin(null); }
            const ch = [];
            let len = 0;
            r.on('data', d => {
              if (done) return;
              len += d.length;
              if (len > 2 * 1024 * 1024) return abort();
              ch.push(d);
            });
            r.on('end', () => fin(Buffer.concat(ch)));
          });
          dlReq.on('timeout', abort);
          dlReq.on('error', () => fin(null));
        });
        if (!buf || !buf.length) return json(res, 502, { ok: false });
        const outBuf = (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) ? zlib.gunzipSync(buf, { maxOutputLength: 5 * 1024 * 1024 }) : buf;
        cors(res);
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'max-age=3600' });
        return res.end(outBuf);
      } catch (e) {
        console.warn('[opensubs-dl] falha ao descarregar/descomprimir legenda:', e && e.message ? e.message : e);
        return json(res, 502, { ok: false });
      }
    }

    if (parts[0] === 'iptv-close') return iptvHandler.handleIptvClose(u, res);
    if (parts[0] === 'iptv-proxy') { iptvHandler.handleIptvProxy(req, res, u); return; }
    if (parts[0] === 'iptv-remux') { iptvHandler.handleIptvRemux(req, res, u); return; }

    if (parts[0] === 'keyframe' && parts.length >= 3) {
      const found = findFile(parts[1], parseInt(parts[2], 10));
      if (!found) return json(res, 404, { ok: false });
      const S = parseFloat(u.searchParams.get('t') || '0') || 0;
      const k = await probeKeyframe(parts[1], parseInt(parts[2], 10), S);
      return json(res, 200, { ok: true, t: k, start: k });
    }

    if (parts[0] === 'videohash' && parts.length >= 3) {
      const h = parts[1].toLowerCase();
      const idx = parseInt(parts[2], 10);
      const found = findFile(h, idx);
      if (!found || !found.file) return json(res, 404, { ok: false });
      const toMs = Math.max(0, Math.min(8000, parseInt(u.searchParams.get('timeout') || '2500', 10) || 2500));
      const vh = await computeFileVideoHash(h, idx, toMs);
      return json(res, 200, { ok: Boolean(vh), videoHash: vh || null, videoSize: found.file.length });
    }

    if (parts[0] === 'sub' && parts.length >= 4) {
      const found = findFile(parts[1], parseInt(parts[2], 10));
      if (!found) return json(res, 404, { ok: false });
      const subN = Math.max(0, parseInt(parts[3], 10) || 0);
      return serveEmbeddedSub(req, res, parts[1], parseInt(parts[2], 10), subN);
    }

    if (parts[0] === 'extsub' && parts.length >= 3) {
      const found = findFile(parts[1], parseInt(parts[2], 10));
      if (!found) return json(res, 404, { ok: false });
      cors(res);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
      const s = found.file.createReadStream();
      const onClientAbort = () => { try { s.destroy(); } catch (e) {} };
      s.on('error', () => { try { res.destroy(); } catch (e) {} });
      s.pipe(res);
      res.on('close', onClientAbort);
      res.on('error', onClientAbort);
      return;
    }

    if (parts[0] === 'status') {
      const hash = (u.searchParams.get('hash') || '').toLowerCase();
      const fi = parseInt(u.searchParams.get('fileIdx') || '-1', 10);
      let t = null;
      const _c = getClientIfAny();
      if (_c && _c.torrents.length) {
        if (hash) {
          t = getClientIfAny().torrents.find(x => x.infoHash && x.infoHash.toLowerCase() === hash) || null;
          // Se estiver em curso uma corrida legítima de altMagnets para este hash, pode mostrar o progresso desse alt
          if ((!t || t.numPeers === 0) && activeAltMap.has(hash)) {
            const alts = activeAltMap.get(hash) || [];
            const altT = getClientIfAny().torrents.find(x => x.infoHash && alts.includes(x.infoHash.toLowerCase()) && x.numPeers > 0);
            if (altT) t = altT;
          }
        } else {
          const sorted = [...getClientIfAny().torrents].sort((a, b) => ((b.downloadSpeed || 0) - (a.downloadSpeed || 0)) || ((b.numPeers || 0) - (a.numPeers || 0)));
          t = sorted[0] || null;
        }
      }
      const ff = t && t.files && (fi >= 0 ? t.files[fi] : t.files[t._selectedFileIdx || 0]) ? (fi >= 0 ? t.files[fi] : t.files[t._selectedFileIdx || 0]) : null;
      // NUNCA mistura o hash pedido com outro episódio diferente que esteja em primaryHash!
      const activeHash = hash || (t && t.infoHash ? t.infoHash.toLowerCase() : '') || cacheManifest.primaryHash || '';
      const entry = getCacheEntry(activeHash, fi >= 0 ? fi : undefined);
      const prog = (entry && entry.completed) ? 1 : (ff ? ff.progress : (t ? t.progress : (entry ? entry.progress : 0)));
      const remuxReady = Boolean(entry && entry.remuxReady && entry.remuxMp4Path && fs.existsSync(entry.remuxMp4Path));
      const pieceMap = (entry && entry.completed) ? new Array(64).fill(1) : (ff && t ? computePieceMap(t, ff, 64) : []);

      return json(res, 200, {
        ok: true,
        active: Boolean(t || entry),
        ready: Boolean((t && t.ready) || (entry && entry.completed)),
        paused: Boolean(t && (t.paused || t._msPaused)),
        infoHash: t ? t.infoHash : (entry ? entry.infoHash : (hash || null)),
        fileIdx: ff && t ? t.files.indexOf(ff) : (entry ? entry.fileIdx : (fi >= 0 ? fi : 0)),
        downloadSpeed: t ? t.downloadSpeed : 0,
        uploadSpeed: t ? t.uploadSpeed : 0,
        numPeers: t ? t.numPeers : 0,
        progress: prog,
        torrentProgress: t ? t.progress : (entry ? entry.progress : 0),
        downloaded: t ? t.downloaded : (entry && entry.length ? Math.round(entry.length * (entry.progress || 0)) : 0),
        remuxReady,
        remuxAudioIdx: entry && Number.isInteger(entry.remuxAudioIdx) ? entry.remuxAudioIdx : null,
        remuxAudioLang: (entry && entry.remuxAudioLang) || null,
        remuxing: Boolean(entry && entry.remuxing),
        mp4Url: remuxReady && entry ? `${SELF}/stream-mp4/${entry.infoHash}/${entry.fileIdx || 0}` : null,
        muxStartSec: (activeMuxStart[makeCacheKey(activeHash, ff && t ? t.files.indexOf(ff) : (entry ? entry.fileIdx : (fi >= 0 ? fi : 0)))] || {}).actual ?? null,
        muxStartResolved: Boolean((activeMuxStart[makeCacheKey(activeHash, ff && t ? t.files.indexOf(ff) : (entry ? entry.fileIdx : (fi >= 0 ? fi : 0)))] || {}).resolved),
        pieceMap,
        ffmpeg: !!ffmpegPath,
        utp: !!(getClientIfAny() && getClientIfAny().utp)
      });
    }

    if (parts[0] === 'trailer' && parts[1] && /^[a-zA-Z0-9_-]{11}$/.test(parts[1])) {
      const ytId = parts[1];
      cors(res);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden}</style></head><body><iframe src="https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0&playsinline=1" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen style="width:100%;height:100%;border:0;display:block;"></iframe></body></html>`);
    }

    if (parts[0] === 'cache-info') {
      const items = Object.values(cacheManifest.items).map(entry => {
        const t = getClientIfAny() ? getClientIfAny().torrents.find(x => x.infoHash && x.infoHash.toLowerCase() === entry.infoHash) : null;
        const ff = t && t.files && t.files[entry.fileIdx || 0] ? t.files[entry.fileIdx || 0] : null;
        const exists = Boolean(entry.localPath && fs.existsSync(entry.localPath));
        const diskFull = isDiskFileTrulyComplete(entry.localPath, entry.length, ff, entry.completed);
        const completed = Boolean(diskFull || (ff && ff.progress >= 0.999));
        const prog = completed ? 1 : (ff ? ff.progress : (t ? t.progress : (entry.progress || 0)));
        const remuxReady = Boolean(entry.remuxReady && entry.remuxMp4Path && fs.existsSync(entry.remuxMp4Path));
        return {
          ...entry,
          progress: +prog.toFixed(4),
          completed,
          downloadSpeed: t ? t.downloadSpeed : 0,
          numPeers: t ? t.numPeers : 0,
          paused: Boolean(t && (t.paused || t._msPaused)),
          activeInSwarm: Boolean(t),
          existsOnDisk: exists,
          remuxReady,
          remuxing: Boolean(entry.remuxing),
          remuxSkippedReason: entry.remuxSkippedReason || null,
          remuxVideoTag: entry.remuxVideoTag || null,
          isPrimary: cacheManifest.primaryHash === entry.infoHash,
          isPreload: cacheManifest.preloadHash === entry.infoHash,
          pieceMap: completed ? new Array(48).fill(1) : (ff && t ? computePieceMap(t, ff, 48) : [])
        };
      }).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

      const diskFreeBytes = getDiskFreeBytes(DL_DIR);
      return json(res, 200, {
        ok: true,
        cacheDir: DL_DIR,
        bytes: dirSize(DL_DIR),
        diskFreeBytes,
        lowDiskSpace: Boolean(typeof diskFreeBytes === 'number' && diskFreeBytes < MIN_FREE_DISK_BYTES),
        primaryHash: cacheManifest.primaryHash,
        preloadHash: cacheManifest.preloadHash,
        items
      });
    }

    if (parts[0] === 'pause' || (parts[0] === 'stop' && u.searchParams.get('destroy') !== '1')) {
      const targetHash = (u.searchParams.get('hash') || '').toLowerCase();
      const pauseOneTorrent = (t) => {
        if (!t) return;
        t._msPaused = true;
        try { if (typeof t.throttleDownload === 'function') t.throttleDownload(0); } catch (e) { console.warn('[router] throttleDownload(0) falhou:', e && e.message ? e.message : e); }
        try { if (typeof t.pause === 'function') t.pause(); } catch (e) { console.warn('[router] torrent.pause falhou:', e && e.message ? e.message : e); }
      };
      if (targetHash && HASH_RE.test(targetHash)) {
        const _c = getClientIfAny();
        if (_c) {
          const targetT = _c.torrents.find(x => x.infoHash && x.infoHash.toLowerCase() === targetHash);
          if (targetT) pauseOneTorrent(targetT);
        }
        flushCacheManifestSync();
        return json(res, 200, { ok: true, pausedHash: targetHash, cached: true, items: Object.keys(cacheManifest.items).length });
      }
      killPlaybackProcs();
      cacheManifest.primaryKey = null;
      cacheManifest.primaryHash = null;
      for (const [, s] of activePumps) { try { if (s && typeof s._msCleanup === 'function') s._msCleanup(); else if (s) s.destroy(); } catch (e) { console.warn('[router] falha ao limpar pump:', e && e.message ? e.message : e); } }
      activePumps.clear();
      const pauseSwarm = u.searchParams.get('pauseSwarm') !== '0';
      if (getClientIfAny() && pauseSwarm) {
        for (const t of getClientIfAny().torrents) {
          pauseOneTorrent(t);
        }
      }
      flushCacheManifestSync();
      return json(res, 200, { ok: true, cached: true, items: Object.keys(cacheManifest.items).length });
    }

    if (parts[0] === 'resume-download') {
      const hash = (u.searchParams.get('hash') || cacheManifest.primaryHash || '').toLowerCase();
      const fi = u.searchParams.get('fileIdx');
      const idx = fi !== null && fi !== '' ? parseInt(fi, 10) : undefined;
      if (getClientIfAny()) {
        const t = getClientIfAny().torrents.find(x => x.infoHash && x.infoHash.toLowerCase() === hash);
        if (t) {
          releaseDownloadThrottle(t);
          if (typeof t.resume === 'function') { try { t.resume(); } catch (e) { console.warn('[router] torrent.resume falhou:', e && e.message ? e.message : e); } }
          kickTorrentWires(t);
          return json(res, 200, { ok: true, active: true });
        }
      }
      const entry = getCacheEntry(hash, idx);
      if (entry && entry.magnet) {
        preloadTorrent(entry.magnet, entry.fileIdx, entry.season, entry.episode, { ...entry, fullPreload: true }).catch(() => {});
        return json(res, 200, { ok: true, restarted: true });
      }
      return json(res, 404, { ok: false });
    }

    if (parts[0] === 'evict') {
      const hash = (u.searchParams.get('hash') || '').toLowerCase();
      const fi = u.searchParams.get('fileIdx');
      if (!HASH_RE.test(hash)) return json(res, 400, { ok: false });
      const evRes = evictCacheEntry(hash, fi !== null && fi !== '' ? parseInt(fi, 10) : undefined);
      if (evRes && evRes.skipped === 'active') {
        return json(res, 409, { ok: false, skipped: 'active', error: 'Episódio em reprodução ativa não pode ser apagado.' });
      }
      return json(res, 200, { ok: true, bytes: dirSize(DL_DIR) });
    }

    if (parts[0] === 'stop') {
      clearDeferredRemuxQueue();
      killAllProcs();
      cacheManifest.primaryKey = null;
      cacheManifest.primaryHash = null;
      for (const [, s] of activePumps) { try { if (s && typeof s._msCleanup === 'function') s._msCleanup(); else if (s) s.destroy(); } catch (e) { console.warn('[router] falha ao limpar pump:', e && e.message ? e.message : e); } }
      activePumps.clear();
      const _cClr = getClientIfAny();
      if (_cClr) for (const t of [..._cClr.torrents]) { try { t.destroy({ destroyStore: true }); } catch (e) { console.warn('[router] torrent.destroy falhou:', e && e.message ? e.message : e); } }
      flushCacheManifestSync();
      return json(res, 200, { ok: true });
    }

    if (parts[0] === 'preload') {
      const magnet = u.searchParams.get('magnet');
      if (!magnet || !/^magnet:\?/i.test(magnet)) return json(res, 400, { ok: false });
      const fi = u.searchParams.get('fileIdx');
      const sNum = u.searchParams.get('season');
      const eNum = u.searchParams.get('episode');
      const fullPreload = u.searchParams.get('full') === '1';
      const meta = {
        title: u.searchParams.get('title') || '',
        imdbId: u.searchParams.get('imdbId') || '',
        poster: u.searchParams.get('poster') || '',
        backdrop: u.searchParams.get('backdrop') || '',
        fullPreload
      };
      preloadTorrent(
        magnet,
        fi === null || fi === '' ? undefined : parseInt(fi, 10),
        sNum ? parseInt(sNum, 10) : undefined,
        eNum ? parseInt(eNum, 10) : undefined,
        meta
      ).catch(() => {});
      return json(res, 200, { ok: true, preloadHash: extractInfoHash(magnet) });
    }

    if (parts[0] === 'tracks' && parts.length >= 3) {
      const r = await probeTracks(parts[1], parseInt(parts[2], 10));
      return json(res, 200, r);
    }

    if (parts[0] === 'cache-prune' && req.method === 'POST') {
      const removed = typeof pruneOrphanPackFiles === 'function' ? pruneOrphanPackFiles(true) : 0;
      return json(res, 200, { ok: true, removed });
    }

    if (parts[0] === 'cache-remove-series' && req.method === 'POST') {
      let parsedBody = '';
      try {
        const rb = await readBodyWithLimit(req, 16e3);
        if (rb.tooBig) return json(res, 413, { ok: false });
        parsedBody = rb.body;
      } catch (e) { return json(res, 413, { ok: false }); }
      try {
        const j = JSON.parse(parsedBody || '{}');
        const out = evictCacheBySeries(j.imdbId);
        if (!out.ok) return json(res, 400, out);
        return json(res, 200, out);
      } catch (e) {
        return json(res, 400, { ok: false, error: 'JSON inválido.' });
      }
    }

    if (parts[0] === 'cache-remove' && parts.length >= 2) {
      const h = (parts[1] || '').toLowerCase();
      const idx = parts[2] !== undefined ? parseInt(parts[2], 10) : 0;
      if (!/^[a-f0-9]{40}$/.test(h) || !Number.isInteger(idx) || idx < 0) {
        return json(res, 400, { ok: false, error: 'Parâmetros inválidos.' });
      }
      const key = makeCacheKey(h, idx);
      const evRes = evictCacheEntry(h, idx);
      if (evRes && evRes.skipped === 'active') {
        return json(res, 409, { ok: false, skipped: 'active', activeKey: key, error: 'Episódio em reprodução ativa não pode ser apagado.' });
      }
      return json(res, 200, { ok: true, removed: key });
    }

    if (parts[0] === 'cache') {
      const diskFreeBytes = getDiskFreeBytes(DL_DIR);
      return json(res, 200, {
        ok: true,
        bytes: dirSize(DL_DIR),
        diskFreeBytes,
        lowDiskSpace: Boolean(typeof diskFreeBytes === 'number' && diskFreeBytes < MIN_FREE_DISK_BYTES),
        items: Object.keys(cacheManifest.items).length
      });
    }

    if (parts[0] === 'clear') {
      clearDeferredRemuxQueue();
      clearAudioProbeCache();
      clearVadCache();
      clearProbeMetaCaches();
      killAllProcs();
      for (const [, s] of activePumps) { try { if (s && typeof s._msCleanup === 'function') s._msCleanup(); else if (s) s.destroy(); } catch (e) { console.warn('[router] falha ao limpar pump:', e && e.message ? e.message : e); } }
      activePumps.clear();
      const _cClr = getClientIfAny();
      if (_cClr) for (const t of [..._cClr.torrents]) { try { t.destroy({ destroyStore: true }); } catch (e) { console.warn('[router] torrent.destroy falhou:', e && e.message ? e.message : e); } }
      cacheManifest.items = {};
      cacheManifest.primaryKey = null;
      cacheManifest.primaryHash = null;
      cacheManifest.preloadHash = null;
      invalidateDirSizeCache();
      try {
        for (const ent of fs.readdirSync(DL_DIR)) {
          if (ent === 'user-state.json' || ent === 'user-state.json.bak' || ent === '_backups' || ent === '_models') continue;
          fs.rmSync(path.join(DL_DIR, ent), { recursive: true, force: true });
        }
      } catch (e) {
        console.warn('[cache] falha parcial em /clear:', e && e.message ? e.message : e);
      }
      flushCacheManifestSync();
      return json(res, 200, { ok: true });
    }

    if (parts[0] === 'start' && req.method === 'POST') {
      let body = '';
      try { for await (const ch of req) { body += ch; if (body.length > 8e6) throw new Error('grande'); } } catch (e) { return json(res, 413, { ok: false }); }
      try {
        const j = JSON.parse(body || '{}');
        const buf = Buffer.from(String(j.torrentB64 || ''), 'base64');
        if (buf.length < 20 || buf[0] !== 0x64) return json(res, 400, { ok: false, error: '.torrent inválido.' });
        const fi = Number.isInteger(j.fileIdx) ? j.fileIdx : undefined;
        const info = await startTorrent(buf, fi, [], undefined, undefined, { title: j.title || '' });
        if (info && info.remuxReady && info.infoHash && !info.mp4Url) {
          info.mp4Url = `${SELF}/stream-mp4/${info.infoHash}/${info.fileIdx || 0}`;
        }
        return json(res, 200, info);
      } catch (e) { return json(res, 504, { ok: false, error: e && e.message ? e.message : String(e) }); }
    }

    if (parts[0] === 'start') {
      const magnet = u.searchParams.get('magnet');
      if (!magnet || !/^magnet:\?/i.test(magnet)) return json(res, 400, { ok: false, error: 'Magnet inválido.' });
      const fi = u.searchParams.get('fileIdx');
      const alt = u.searchParams.getAll('alt').filter(m => /^magnet:\?/i.test(m));
      const sNum = u.searchParams.get('season');
      const eNum = u.searchParams.get('episode');
      const rawMetaTimeoutMs = parseInt(u.searchParams.get('metaTimeoutMs') || '', 10);
      const meta = {
        title: u.searchParams.get('title') || '',
        imdbId: u.searchParams.get('imdbId') || '',
        poster: u.searchParams.get('poster') || '',
        backdrop: u.searchParams.get('backdrop') || '',
        ...(Number.isFinite(rawMetaTimeoutMs) && rawMetaTimeoutMs > 0 ? { metaTimeoutMs: rawMetaTimeoutMs } : {})
      };
      try {
        const info = await startTorrent(
          magnet,
          fi === null || fi === '' ? undefined : parseInt(fi, 10),
          alt,
          sNum ? parseInt(sNum, 10) : undefined,
          eNum ? parseInt(eNum, 10) : undefined,
          meta
        );
        if (info && info.remuxReady && info.infoHash && !info.mp4Url) {
          info.mp4Url = `${SELF}/stream-mp4/${info.infoHash}/${info.fileIdx || 0}`;
        }
        return json(res, 200, info);
      } catch (e) {
        return json(res, 504, { ok: false, error: e && e.message ? e.message : String(e) });
      }
    }

    if (parts[0] === 'stream-mp4' && parts.length >= 3) {
      const h = parts[1].toLowerCase();
      const idx = parseInt(parts[2], 10);
      const entry = getCacheEntry(h, idx);
      const candidates = [
        entry && entry.remuxMp4Path,
        entry && entry.mp4Path,
        getRemuxMp4Path(h, idx),
        entry && entry.completed && entry.localPath && /\.mp4$/i.test(entry.localPath) ? entry.localPath : null
      ].filter(Boolean);
      let dlBase = null;
      try { dlBase = fs.realpathSync(DL_DIR); } catch (_) { dlBase = path.resolve(DL_DIR); }
      for (const cand of candidates) {
        try {
          if (!fs.existsSync(cand)) continue;
          const resolved = fs.realpathSync(cand);
          if (resolved !== dlBase && !resolved.startsWith(dlBase + path.sep)) continue;
          const st = fs.statSync(resolved);
          if (st.isFile() && st.size > 0) {
            return serveDiskFileRange(req, res, resolved, 'video/mp4', makeCacheKey(h, idx));
          }
        } catch (e) { if (e && e.code !== 'ENOENT') console.warn('[http-router] statSync remux falhou:', e.message || e); }
      }
      const found = findFile(h, idx);
      if (found) {
        res.setHeader('X-MacStream-Fallback', 'raw-stream');
        return serveFile(req, res, found.file, found.torrent, h, idx);
      }
      return json(res, 404, { ok: false, error: 'MP4 em cache ainda não disponível.' });
    }

    if ((parts[0] === 'stream' || parts[0] === 'transcode') && parts.length >= 3) {
      const h = parts[1].toLowerCase();
      const idx = parseInt(parts[2], 10);
      const found = findFile(h, idx);
      if (!found) return json(res, 404, { ok: false, error: 'Torrent não está ativo.' });
      const streamEntry = getCacheEntry(h, idx);
      if (!(streamEntry && streamEntry.completed)) {
        releaseDownloadThrottle(found.torrent);
      }
      if (parts[0] === 'stream') return serveFile(req, res, found.file, found.torrent, h, idx);
      return serveTranscode(req, res, h, idx, parseFloat(u.searchParams.get('start') || '0') || 0, parseInt(u.searchParams.get('audio') || '0', 10) || 0, found, u.searchParams.get('hw') === '1');
    }

    json(res, 200, { ok: true, engine: 'MacStream interno v4.0' });
  };
}

module.exports = { createHttpRouter };
