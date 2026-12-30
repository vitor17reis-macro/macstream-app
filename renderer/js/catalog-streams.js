'use strict';

// Seleção de melhor stream (com triagem por título oficial do episódio) e injeção de .torrent (extraído de catalog.js)
function pickBestStream(streams, prefRes, preferDirect, epTitle, otherEpTitles) {
  const rawList = (streams || []).filter(s => !s.isTest);
  if (rawList.length === 0) return null;
  const stdList = rawList.filter(s => !s.isExtendedCut);
  const list = stdList.length ? stdList : rawList;
  const normT = (str) => String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const wantT = normT(epTitle);
  const badTs = Array.isArray(otherEpTitles) ? otherEpTitles.map(normT).filter(t => t.length >= 5 && t !== wantT) : [];
  const titleFactor = (s) => {
    if (!wantT || wantT.length < 4) return 1.0;
    const hay = normT(`${s.filename || ''} ${s.title || ''}`);
    if (hay.includes(wantT)) return 1.35;
    if (badTs.some(bt => hay.includes(bt))) return 0.15;
    return 1.0;
  };
  const stallMap = (typeof state === 'object' && state && state.streamStallStats) ? state.streamStallStats : null;
  const stallFactor = (s) => {
    if (!stallMap || !s || !s.infoHash) return 1.0;
    const n = stallMap[String(s.infoHash).toLowerCase()] || 0;
    return n >= 3 ? 0.25 : (n >= 2 ? 0.6 : 1.0);
  };
  const isHevc = (s) => /\b(x265|h\.?265|hevc)\b/i.test(`${s.title || ''} ${s.filename || ''}`);
  const isHeavyAudio = (s) => /\b(eac3|e-?ac-?3|ddp\s*5?\.?1?|dd\+|ac-?3|dts(?:-hd)?|truehd|atmos)\b/i.test(`${s.title || ''} ${s.filename || ''} ${s.audioTag || ''}`);
  const isNativeMp4OrAac = (s) => /\b(aac|\.mp4)\b/i.test(`${s.title || ''} ${s.filename || ''} ${s.audioTag || ''}`) && !isHeavyAudio(s);
  const scoreOf = (s, resBoost) => {
    const audioFactor = isNativeMp4OrAac(s) ? 1.10 : (isHeavyAudio(s) ? 0.95 : 1.0);
    const codecFactor = isHevc(s) ? 0.80 : 1.0;
    return (s.speedScore || 0) * titleFactor(s) * stallFactor(s) * audioFactor * codecFactor * (resBoost || 1.0);
  };
  if (preferDirect) {
    const dir = list.find(s => s.directUrl && (!prefRes || s.resolution === prefRes)) || list.find(s => s.directUrl);
    if (dir) return dir;
  }
  const hdHealthy = list.filter(s => (!s.isPack || Number.isInteger(s.fileIdx)) && (s.resolution === '1080p' || s.resolution === '720p') && (s.directUrl || (s.seeders || 0) >= 5));
  if (hdHealthy.length) {
    return [...hdHealthy].sort((a, b) => scoreOf(b, b.resolution === (prefRes || '1080p') ? 1.2 : 1.0) - scoreOf(a, a.resolution === (prefRes || '1080p') ? 1.2 : 1.0))[0];
  }
  const targetRes = prefRes || '1080p';
  const sameRes = list.filter(s => s.resolution === targetRes);
  const finalPool = sameRes.length ? sameRes : list;
  return [...finalPool].sort((a, b) => scoreOf(b, 1.0) - scoreOf(a, 1.0))[0];
}

const _injectedHashes = new Set();
const _inFlightInject = new Map();
async function fetchAndInjectBrowserTorrent(E, infoHash) {
  if (!E || !infoHash || !/^[a-f0-9]{40}$/i.test(infoHash)) return false;
  const isOffline = Boolean((typeof state !== 'undefined' && state && state.isOffline) || (typeof window !== 'undefined' && window.state && window.state.isOffline));
  if (isOffline) return false;
  const h = infoHash.toLowerCase();
  if (_injectedHashes.has(h)) return true;
  if (_inFlightInject.has(h)) return _inFlightInject.get(h);
  const H = h.toUpperCase();
  const urls = [
    `https://itorrents.org/torrent/${H}.torrent`,
    `https://watercache.nanobytes.org/get/${h}`,
    `https://torrage.info/torrent.php?h=${H}`,
    `https://btcache.me/torrent/${H}`
  ];
  const prom = new Promise((resolve) => {
    let settled = false;
    let pending = urls.length;
    const sharedCtrl = new AbortController();
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { sharedCtrl.abort(); } catch (_) {}
        resolve(false);
      }
    }, 4500);
    urls.forEach(async (u) => {
      try {
        const r = await fetch(u, { signal: sharedCtrl.signal });
        if (r.ok) {
          const ab = await r.arrayBuffer();
          const bytes = new Uint8Array(ab);
          if (!settled && bytes.length > 40 && bytes[0] === 0x64) {
            settled = true;
            clearTimeout(timer);
            try { sharedCtrl.abort(); } catch (_) {}
            let bin = '';
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
              bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
            }
            const b64 = btoa(bin);
            let injectOk = false;
            try {
              const injRes = await fetch(`${E}/inject`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ infoHash: h, torrentB64: b64 })
              });
              if (injRes && injRes.ok) {
                const injJson = await injRes.json().catch(() => null);
                injectOk = Boolean(injJson && injJson.ok);
              }
            } catch (_) {}
            if (injectOk) _injectedHashes.add(h);
            return resolve(injectOk);
          }
        }
      } catch (e) {}
      pending--;
      if (pending <= 0 && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(false);
      }
    });
  }).finally(() => _inFlightInject.delete(h));
  _inFlightInject.set(h, prom);
  return prom;
}
