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
  if (preferDirect) {
    const dir = list.find(s => s.directUrl && (!prefRes || s.resolution === prefRes)) || list.find(s => s.directUrl);
    if (dir) return dir;
  }
  const isHevc = (s) => /\b(x265|h\.?265|hevc)\b/i.test(`${s.title || ''} ${s.filename || ''}`);
  const hdHealthy = list.filter(s => (!s.isPack || Number.isInteger(s.fileIdx)) && (s.resolution === '1080p' || s.resolution === '720p') && (s.directUrl || (s.seeders || 0) >= 5));
  if (hdHealthy.length) {
    const nonHevc = hdHealthy.filter(s => !isHevc(s));
    const pool = nonHevc.length ? nonHevc : hdHealthy;
    return [...pool].sort((a, b) => ((b.speedScore || 0) * titleFactor(b) * (b.resolution === (prefRes || '1080p') ? 1.2 : 1.0)) - ((a.speedScore || 0) * titleFactor(a) * (a.resolution === (prefRes || '1080p') ? 1.2 : 1.0)))[0];
  }
  const targetRes = prefRes || '1080p';
  const sameRes = list.filter(s => s.resolution === targetRes);
  const cand = sameRes.length ? sameRes : list;
  const candNonHevc = cand.filter(s => !isHevc(s));
  const finalPool = candNonHevc.length ? candNonHevc : cand;
  return [...finalPool].sort((a, b) => ((b.speedScore || 0) * titleFactor(b)) - ((a.speedScore || 0) * titleFactor(a)))[0];
}

const _injectedHashes = new Set();
async function fetchAndInjectBrowserTorrent(E, infoHash) {
  if (!E || !infoHash || !/^[a-f0-9]{40}$/i.test(infoHash)) return false;
  const h = infoHash.toLowerCase();
  if (_injectedHashes.has(h)) return true;
  const H = h.toUpperCase();
  const urls = [
    `https://itorrents.org/torrent/${H}.torrent`,
    `https://watercache.nanobytes.org/get/${h}`,
    `https://torrage.info/torrent.php?h=${H}`,
    `https://btcache.me/torrent/${H}`
  ];
  return new Promise((resolve) => {
    let settled = false;
    let pending = urls.length;
    const timer = setTimeout(() => { if (!settled) { settled = true; resolve(false); } }, 4500);
    urls.forEach(async (u) => {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 4000);
        const r = await fetch(u, { signal: ctrl.signal });
        clearTimeout(t);
        if (r.ok) {
          const ab = await r.arrayBuffer();
          const bytes = new Uint8Array(ab);
          if (bytes.length > 40 && bytes[0] === 0x64) {
            let bin = '';
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
              bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
            }
            const b64 = btoa(bin);
            _injectedHashes.add(h);
            await fetch(`${E}/inject`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ infoHash: h, torrentB64: b64 })
            }).catch(() => {});
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              return resolve(true);
            }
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
  });
}
