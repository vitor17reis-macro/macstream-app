'use strict';
const fs = require("fs");
const http = require("http");
const https = require("https");
const zlib = require("zlib");

const TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://open.tracker.cl:1337/announce',
  'udp://tracker.qu.ax:6969/announce',
  'udp://tracker.bittor.pw:1337/announce',
  'udp://opentracker.io:6969/announce',
  'udp://explodie.org:6969/announce',
  'udp://tracker.dler.org:6969/announce',
  'udp://udp.tracker.projectk.org:23333/announce',
  'udp://tracker.openbittorrent.com:6969/announce',
  'udp://bt1.archive.org:6969/announce',
  'https://tracker.tamersunion.org:443/announce',
  'https://tracker.loligirl.cn:443/announce'
];

function extractInfoHash(input) {
  if (typeof input !== 'string') return null;
  const m40 = input.match(/(?:btih:|^)([a-fA-F0-9]{40})(?:&|$)/i);
  if (m40) return m40[1].toLowerCase();
  return null;
}

function parseEpisodeCodesFromText(str) {
  const s = String(str || '');
  const out = [];
  // Suporta códigos simples e episódios duplos/múltiplos: S04E01, S04E01E02, S04E01-E02, S04E01-02, S04E03.E04
  const reSE = /\bs0*(\d{1,2})[._\s-]*e0*(\d{1,3})(?:(?:[._\s-]*(?:e|ep)0*(\d{1,3})|\s*-\s*0*(\d{1,3}))(?:[._\s-]*(?:e|ep)0*(\d{1,3}))?)?\b/gi;
  let m;
  while ((m = reSE.exec(s))) {
    const sea = parseInt(m[1], 10);
    const ep1 = parseInt(m[2], 10);
    const ep2Str = m[3] || m[4];
    const isMulti = Boolean(ep2Str);
    out.push({ season: sea, episode: ep1, explicitSeason: true, isMulti });
    if (ep2Str) {
      const ep2 = parseInt(ep2Str, 10);
      if (ep2 >= ep1 && ep2 - ep1 <= 4) {
        for (let e = ep1 + 1; e <= ep2; e++) {
          out.push({ season: sea, episode: e, explicitSeason: true, isMulti: true });
        }
      } else if (ep2 > 0) {
        out.push({ season: sea, episode: ep2, explicitSeason: true, isMulti: true });
      }
    }
    if (m[5]) {
      out.push({ season: sea, episode: parseInt(m[5], 10), explicitSeason: true, isMulti: true });
    }
  }
  const reX = /\b0*(\d{1,2})x0*(\d{2,3})(?:[._\s-]*(?:x)?0*(\d{2,3}))?\b/gi;
  while ((m = reX.exec(s))) {
    const sea = parseInt(m[1], 10);
    const ep1 = parseInt(m[2], 10);
    const isMulti = Boolean(m[3]);
    out.push({ season: sea, episode: ep1, explicitSeason: true, isMulti });
    if (m[3]) {
      const ep2 = parseInt(m[3], 10);
      if (ep2 > 0) out.push({ season: sea, episode: ep2, explicitSeason: true, isMulti: true });
    }
  }
  if (!out.length) {
    const reEpOnly = /\b(?:ep(?:isode|isodio)?[._\s-]*|e)0*(\d{1,3})\b/gi;
    while ((m = reEpOnly.exec(s))) {
      const ep = parseInt(m[1], 10);
      if (ep > 0 && ep < 200 && !/^(264|265|720|480)$/.test(m[1])) {
        out.push({ season: null, episode: ep, explicitSeason: false, isMulti: false });
      }
    }
  }
  return out;
}

function fileHasConflictingEpisode(fileName, season, episode) {
  if (!Number.isInteger(season) || !Number.isInteger(episode)) return false;
  const codes = parseEpisodeCodesFromText(fileName);
  if (!codes.length) return false;
  // Se algum código explícito coincidir com o episódio pedido, não há conflito (ex: ficheiro multi-ep S01E01-E02)
  if (codes.some(c => (c.season === null || c.season === season) && c.episode === episode)) return false;
  return codes.some(c => (c.explicitSeason && (c.season !== season || c.episode !== episode)) || (!c.explicitSeason && c.episode !== episode));
}

// Calcula o hash oficial de 64 bits do OpenSubtitles (OSDB MovieHash usado pelo Stremio):
// soma uint64 little-endian do tamanho total do ficheiro + primeiros 64 KB + últimos 64 KB.
// Converte o output do filtro nativo silencedetect do FFmpeg em intervalos de fala [início, fim]
// Método comprovado: yama6a/subtitle-toolbox-php (SpeechReference::fromFfmpegSilencedetect) & edde746/plezy#2780
function parseSilencedetectToSpeech(stderrText, winStart = 0, winDur = 90) {
  const silences = [];
  let curStart = null;
  const lines = String(stderrText || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const ms = /silence_start:\s*(-?[\d.]+)/.exec(lines[i]);
    if (ms) {
      curStart = Math.max(0, parseFloat(ms[1]));
      continue;
    }
    const me = /silence_end:\s*(-?[\d.]+)/.exec(lines[i]);
    if (me && curStart !== null) {
      const endVal = Math.min(winDur, Math.max(curStart, parseFloat(me[1])));
      silences.push([curStart, endVal]);
      curStart = null;
    }
  }
  if (curStart !== null && curStart < winDur) {
    silences.push([curStart, winDur]);
  }
  const speech = [];
  let prev = 0;
  for (let i = 0; i < silences.length; i++) {
    const [s, e] = silences[i];
    const segLen = s - prev;
    // Ignora blocos contínuos > 8.5s sem nenhuma pausa de respiração (ex: genérico musical de 32s de The Office)
    if (segLen >= 0.22 && segLen <= 8.5) {
      speech.push([+(winStart + prev).toFixed(2), +(winStart + s).toFixed(2)]);
    }
    if (e > prev) prev = e;
  }
  const tailLen = winDur - prev;
  if (tailLen >= 0.22 && tailLen <= 8.5) {
    speech.push([+(winStart + prev).toFixed(2), +(winStart + winDur).toFixed(2)]);
  }
  return speech;
}

// Deteta automaticamente o bloco musical contínuo do genérico (Intro / Theme Song, ex: 15s a 90s sem pausas de fala nos primeiros 3.5 min)
function detectIntroFromSilenceLog(stderrText, winStart = 0, winDur = 210) {
  const silences = [];
  let curStart = null;
  const lines = String(stderrText || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const ms = /silence_start:\s*(-?[\d.]+)/.exec(lines[i]);
    if (ms) {
      curStart = Math.max(0, parseFloat(ms[1]));
      continue;
    }
    const me = /silence_end:\s*(-?[\d.]+)/.exec(lines[i]);
    if (me && curStart !== null) {
      const endVal = Math.min(winDur, Math.max(curStart, parseFloat(me[1])));
      silences.push([curStart, endVal]);
      curStart = null;
    }
  }
  if (curStart !== null && curStart < winDur) {
    silences.push([curStart, winDur]);
  }
  const candidates = [];
  let prev = 0;
  for (let i = 0; i < silences.length; i++) {
    const [st, en] = silences[i];
    const segLen = st - prev;
    if (segLen >= 14.0 && segLen <= 92.0 && (winStart + prev) <= 210) {
      candidates.push({
        startSec: +(winStart + prev).toFixed(1),
        endSec: +(winStart + st).toFixed(1),
        duration: +segLen.toFixed(1)
      });
    }
    if (en > prev) prev = en;
  }
  const tailLen = winDur - prev;
  if (tailLen >= 14.0 && tailLen <= 92.0 && (winStart + prev) <= 210) {
    candidates.push({
      startSec: +(winStart + prev).toFixed(1),
      endSec: +(winStart + winDur).toFixed(1),
      duration: +tailLen.toFixed(1)
    });
  }
  if (!candidates.length) return { ok: false };
  // Escolhe o bloco musical contínuo mais representativo (preferindo 20s..50s típico de sitcoms/séries)
  candidates.sort((a, b) => {
    const aIdeal = (a.duration >= 18 && a.duration <= 55) ? 1 : 0;
    const bIdeal = (b.duration >= 18 && b.duration <= 55) ? 1 : 0;
    if (aIdeal !== bIdeal) return bIdeal - aIdeal;
    return b.duration - a.duration;
  });
  return { ok: true, ...candidates[0], source: 'acoustic-theme' };
}

// Consulta direta à API REST do OpenSubtitles.org (devolve SubFileName, MovieReleaseName e MatchedBy='moviehash')
function httpsJsonGet(urlStr, headers = {}, timeoutMs = 4500, redirectsLeft = 4) {
  return new Promise((resolve) => {
    if (redirectsLeft < 0) return resolve(null);
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      const req = https.get(urlStr, {
        headers: {
          'User-Agent': 'TemporaryUserAgent',
          'X-User-Agent': 'TemporaryUserAgent',
          'Accept': 'application/json',
          ...headers
        },
        timeout: timeoutMs
      }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          clearTimeout(timer);
          let nextUrl = res.headers.location;
          try { nextUrl = new URL(nextUrl, urlStr).toString(); } catch (e) { return finish(null); }
          return httpsJsonGet(nextUrl, headers, timeoutMs, redirectsLeft - 1).then(finish);
        }
        if (res.statusCode !== 200) {
          res.resume();
          clearTimeout(timer);
          return finish(null);
        }
        const chunks = [];
        res.on('data', d => chunks.push(d));
        res.on('end', () => {
          clearTimeout(timer);
          try {
            const raw = Buffer.concat(chunks);
            const txt = (raw.length > 2 && raw[0] === 0x1f && raw[1] === 0x8b)
              ? zlib.gunzipSync(raw, { maxOutputLength: 10 * 1024 * 1024 }).toString('utf8')
              : raw.toString('utf8');
            finish(JSON.parse(txt));
          } catch (e) { finish(null); }
        });
      });
      req.on('error', () => { clearTimeout(timer); finish(null); });
      req.on('timeout', () => { req.destroy(); clearTimeout(timer); finish(null); });
    } catch (e) {
      clearTimeout(timer);
      finish(null);
    }
  });
}

function computeOsdbHashFromBuffers(fileSize, headBuf, tailBuf) {
  const CHUNK = 65536;
  if (!headBuf || !tailBuf || headBuf.length < CHUNK || tailBuf.length < CHUNK || !(fileSize >= CHUNK * 2)) {
    return null;
  }
  const MASK64 = 0xFFFFFFFFFFFFFFFFn;
  let hash = BigInt(fileSize) & MASK64;
  const addChunk = (buf) => {
    const dv = new DataView(buf.buffer, buf.byteOffset, CHUNK);
    for (let i = 0; i < CHUNK; i += 8) {
      hash = (hash + dv.getBigUint64(i, true)) & MASK64;
    }
  };
  addChunk(headBuf);
  addChunk(tailBuf);
  return hash.toString(16).padStart(16, '0');
}

function computeOsdbHashFromDiskFile(diskPath) {
  const CHUNK = 65536;
  let fd = null;
  try {
    const st = fs.statSync(diskPath);
    if (!st || st.size < CHUNK * 2) return null;
    fd = fs.openSync(diskPath, 'r');
    const head = Buffer.allocUnsafe(CHUNK);
    const tail = Buffer.allocUnsafe(CHUNK);
    const r1 = fs.readSync(fd, head, 0, CHUNK, 0);
    const r2 = fs.readSync(fd, tail, 0, CHUNK, st.size - CHUNK);
    fs.closeSync(fd);
    fd = null;
    if (r1 < CHUNK || r2 < CHUNK) return null;
    return computeOsdbHashFromBuffers(st.size, head, tail);
  } catch (e) {
    if (fd !== null) { try { fs.closeSync(fd); } catch (x) { console.warn('[media-utils] closeSync fd falhou:', x && x.message ? x.message : x); } }
    return null;
  }
}

function fileMatchesEpisode(fileName, season, episode) {
  if (!Number.isInteger(season) || !Number.isInteger(episode)) return false;
  if (fileHasConflictingEpisode(fileName, season, episode)) return false;
  const codes = parseEpisodeCodesFromText(fileName);
  return codes.some(c => (c.season === season && c.episode === episode) || (c.season === null && c.episode === episode));
}

function buildCleanInput(magnetOrBuf) {
  if (typeof magnetOrBuf !== 'string') return { target: magnetOrBuf, announce: TRACKERS };
  const extra = [];
  const re = /[?&]tr=([^&]+)/gi;
  let m;
  while ((m = re.exec(magnetOrBuf))) {
    try {
      const tr = decodeURIComponent(m[1]).trim();
      if (/^(udp|https?):\/\//i.test(tr)) extra.push(tr);
    } catch (e) {}
  }
  const announce = Array.from(new Set([...extra, ...TRACKERS]));
  const hash = extractInfoHash(magnetOrBuf);
  const dnMatch = /[?&]dn=([^&]+)/i.exec(magnetOrBuf);
  const dn = dnMatch ? dnMatch[1] : 'video';
  let cleanMagnet = hash ? `magnet:?xt=urn:btih:${hash}&dn=${dn}` : magnetOrBuf.replace(/&tr=wss?%3A[^&]*/gi, '').replace(/&tr=wss?:[^&]*/gi, '');
  if (hash) {
    announce.forEach(tr => { cleanMagnet += '&tr=' + encodeURIComponent(tr); });
  }
  return { target: cleanMagnet, announce };
}

function isValidTorrentBuffer(buf) {
  return Boolean(buf && buf.length > 40 && buf[0] === 0x64 && buf.includes(Buffer.from('4:infod')));
}

function httpGetFollowRedirects(urlStr, timeoutMs = 3500, redirectsLeft = 5) {
  return new Promise((resolve) => {
    if (redirectsLeft < 0) return resolve(null);
    let settled = false;
    let activeReq = null;
    let activeRes = null;
    let timer = null;
    const done = (val) => {
      if (settled) return;
      settled = true;
      if (timer) { clearTimeout(timer); timer = null; }
      resolve(val);
    };
    const abortAndFinish = () => {
      try { if (activeRes) activeRes.destroy(); } catch (e) { console.warn('[media-utils] destroy activeRes falhou:', e && e.message ? e.message : e); }
      try { if (activeReq) activeReq.destroy(); } catch (e) { console.warn('[media-utils] destroy activeReq falhou:', e && e.message ? e.message : e); }
      done(null);
    };
    timer = setTimeout(abortAndFinish, timeoutMs);
    try {
      const mod = urlStr.startsWith('https:') ? https : http;
      const req = mod.get(urlStr, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
          'Accept': '*/*'
        },
        timeout: timeoutMs
      }, (res) => {
        activeRes = res;
        res.on('error', abortAndFinish);
        if (settled) {
          try { res.destroy(); req.destroy(); } catch (e) { console.warn('[media-utils] destroy settled req/res falhou:', e && e.message ? e.message : e); }
          return;
        }
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          if (timer) { clearTimeout(timer); timer = null; }
          if (redirectsLeft <= 0) return abortAndFinish();
          let nextUrl = res.headers.location;
          try { nextUrl = new URL(nextUrl, urlStr).toString(); } catch (e) { return done(null); }
          return httpGetFollowRedirects(nextUrl, timeoutMs, redirectsLeft - 1).then(done);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return done(null);
        }
        const chunks = [];
        let len = 0;
        res.on('data', (d) => {
          if (settled) return;
          len += d.length;
          if (len > 6 * 1024 * 1024) return abortAndFinish();
          chunks.push(d);
        });
        res.on('end', () => {
          if (settled) return;
          try {
            let buf = Buffer.concat(chunks);
            if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
              buf = zlib.gunzipSync(buf, { maxOutputLength: 10 * 1024 * 1024 });
            }
            done(isValidTorrentBuffer(buf) ? buf : null);
          } catch (e) {
            console.warn('[media-utils] falha ao descodificar .torrent:', e && e.message ? e.message : e);
            done(null);
          }
        });
      });
      activeReq = req;
      req.on('error', () => done(null));
      req.on('timeout', abortAndFinish);
    } catch (e) {
      console.warn('[media-utils] erro em httpGetFollowRedirects:', e && e.message ? e.message : e);
      abortAndFinish();
    }
  });
}

const { getBoundedMap, setBoundedMap } = require('./bounded-cache');
const TORRENT_BUF_CACHE_MAX = 16;
const torrentBufCache = new Map();
const pendingBufWaiters = new Map();

function clearTorrentBufCache(hash = '') {
  const raw = String(hash || '').trim().toLowerCase();
  if (!raw) {
    torrentBufCache.clear();
    return;
  }
  torrentBufCache.delete(raw);
}

function getTorrentBufCacheSize() {
  return torrentBufCache.size;
}

function notifyTorrentBufWaiters(hash, buf) {
  if (!hash || !isValidTorrentBuffer(buf)) return;
  const key = hash.toLowerCase();
  setBoundedMap(torrentBufCache, key, buf, TORRENT_BUF_CACHE_MAX);
  const waiters = pendingBufWaiters.get(key);
  if (waiters) {
    pendingBufWaiters.delete(key);
    waiters.forEach(fn => { try { fn(buf); } catch (e) { console.warn('[media-utils] waiter torrentBuf falhou:', e && e.message ? e.message : e); } });
  }
}

function fetchCachedTorrentBuffer(infoHash, timeoutMs = 4000, onRequestTorrentBuf = null) {
  if (!infoHash || !/^[a-f0-9]{40}$/i.test(infoHash)) return Promise.resolve(null);
  const key = infoHash.toLowerCase();
  const cachedBuf = getBoundedMap(torrentBufCache, key);
  if (cachedBuf) return Promise.resolve(cachedBuf);
  if (typeof onRequestTorrentBuf === 'function') {
    try { onRequestTorrentBuf(key); } catch (e) { console.warn('[media-utils] onRequestTorrentBuf falhou:', e && e.message ? e.message : e); }
  }
  const H = infoHash.toUpperCase();
  const urls = [
    `https://itorrents.org/torrent/${H}.torrent`,
    `https://watercache.nanobytes.org/get/${key}`,
    `https://torrage.info/torrent.php?h=${H}`,
    `https://btcache.me/torrent/${H}`
  ];
  return new Promise((resolve) => {
    let settled = false;
    let pending = urls.length;
    const finish = (buf) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const list = pendingBufWaiters.get(key);
      if (list) list.delete(onInjected);
      if (isValidTorrentBuffer(buf)) setBoundedMap(torrentBufCache, key, buf, TORRENT_BUF_CACHE_MAX);
      resolve(isValidTorrentBuffer(buf) ? buf : null);
    };
    const onInjected = (buf) => {
      if (isValidTorrentBuffer(buf)) finish(buf);
    };
    if (!pendingBufWaiters.has(key)) pendingBufWaiters.set(key, new Set());
    pendingBufWaiters.get(key).add(onInjected);

    const timer = setTimeout(() => finish(null), timeoutMs);
    const onResult = (buf) => {
      if (settled) return;
      if (isValidTorrentBuffer(buf)) return finish(buf);
      pending--;
      if (pending <= 0) finish(null);
    };
    urls.forEach(u => httpGetFollowRedirects(u, timeoutMs).then(onResult));
  });
}

function parseTracksFromStderr(err) {
  const dm = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
  const duration = dm ? (+dm[1]) * 3600 + (+dm[2]) * 60 + parseFloat(dm[3]) : 0;
  const audio = [];
  const subs = [];
  let video = '';
  let videoTag = undefined;
  err.split(/\n(?=\s+Stream #)/).forEach(block => {
    const head = block.split('\n')[0];
    const vm = /Stream #\d+:\d+[^:]*: Video: (\w+)/.exec(head);
    if (vm && !video) {
      video = vm[1].toLowerCase();
      const vt = /Video:[^,]*\(([a-z0-9]{4})\s*\/\s*0x[0-9a-f]+\)/i.exec(head);
      if (vt) videoTag = vt[1].toLowerCase();
    }
    const am = /Stream #\d+:\d+(?:\((\w+)\))?[^:]*: Audio: (\w+)[^,]*, (\d+) Hz, ([^,]+)/.exec(head);
    if (am) {
      const tm = /title\s*:\s*(.+)/.exec(block);
      audio.push({
        n: audio.length,
        lang: (am[1] || 'und').toLowerCase(),
        codec: (am[2] || '').toLowerCase(),
        ch: am[4].replace(/\(.*\)/, '').trim(),
        title: tm ? tm[1].trim() : '',
        def: /\(default\)/.test(head)
      });
    }
    const sm = /Stream #\d+:\d+(?:\(([\w-]+)\))?[^:]*: Subtitle: (\w+)/.exec(head);
    if (sm) {
      const sCodec = (sm[2] || '').toLowerCase();
      if (['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text'].includes(sCodec)) {
        const tm = /title\s*:\s*(.+)/.exec(block);
        subs.push({
          n: subs.length,
          lang: (sm[1] || 'und').toLowerCase(),
          codec: sCodec,
          title: tm ? tm[1].trim() : '',
          def: /\(default\)/i.test(head),
          forced: /\(forced\)/i.test(head) || (tm ? /forced/i.test(tm[1]) : false)
        });
      }
    }
  });
  const chapters = [];
  const chRe = /Chapter #\d+:\d+:\s*start\s*([\d.]+),\s*end\s*([\d.]+)[\s\S]*?(?:title\s*:\s*([^\r\n]+))?(?=\r?\n\s*(?:Chapter #|Stream #|$))/gi;
  let cm;
  while ((cm = chRe.exec(err))) {
    const cStart = parseFloat(cm[1]);
    const cEnd = parseFloat(cm[2]);
    const cTitle = (cm[3] || '').trim();
    if (isFinite(cStart) && isFinite(cEnd) && cEnd > cStart) {
      chapters.push({ startSec: +cStart.toFixed(1), endSec: +cEnd.toFixed(1), duration: +(cEnd - cStart).toFixed(1), title: cTitle });
    }
  }
  let intro = null;
  const namedIntro = chapters.find(c => c.startSec <= 240 && c.duration >= 10 && c.duration <= 110 && /\b(intro|opening|op|theme|abertura|gen[eé]rico|credits)\b/i.test(c.title || ''));
  if (namedIntro) {
    intro = { ok: true, startSec: namedIntro.startSec, endSec: namedIntro.endSec, duration: namedIntro.duration, source: 'chapter-title' };
  } else {
    const durIntro = chapters.find(c => c.startSec <= 210 && c.duration >= 18 && c.duration <= 50);
    if (durIntro && chapters.length >= 3) {
      intro = { ok: true, startSec: durIntro.startSec, endSec: durIntro.endSec, duration: durIntro.duration, source: 'chapter-length' };
    }
  }
  return { ok: duration > 0 || audio.length > 0, duration, audio, subs, video, videoTag, chapters, intro };
}

module.exports = {
  TRACKERS,
  extractInfoHash,
  parseEpisodeCodesFromText,
  fileHasConflictingEpisode,
  parseSilencedetectToSpeech,
  detectIntroFromSilenceLog,
  httpsJsonGet,
  computeOsdbHashFromBuffers,
  computeOsdbHashFromDiskFile,
  fileMatchesEpisode,
  buildCleanInput,
  isValidTorrentBuffer,
  httpGetFollowRedirects,
  torrentBufCache,
  clearTorrentBufCache,
  getTorrentBufCacheSize,
  pendingBufWaiters,
  notifyTorrentBufWaiters,
  fetchCachedTorrentBuffer,
  parseTracksFromStderr
};
