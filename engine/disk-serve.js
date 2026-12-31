'use strict';

function createDiskServeHelpers({
  fs,
  cors,
  json,
  MIME,
  getCacheEntry,
  isDiskFileTrulyComplete,
  prioritizeFilePieces,
  kickTorrentWires,
  makeCacheKey,
  acquireStreamRef = () => {},
  releaseStreamRef = () => {}
}) {
  function serveDiskFileRange(req, res, diskPath, mimeType, refKey = null) {
    let stat;
    try { stat = fs.statSync(diskPath); } catch (e) { return json(res, 404, { ok: false }); }
    const total = stat.size;
    const range = req.headers.range;
    let start = 0, end = total - 1, partial = false;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      if (m) {
        partial = true;
        if (m[1] === '' && m[2] !== '') {
          start = Math.max(0, total - parseInt(m[2], 10));
        } else {
          start = m[1] ? parseInt(m[1], 10) : 0;
          end = m[2] ? Math.min(total - 1, parseInt(m[2], 10)) : total - 1;
        }
      }
      if (start > end || start >= total) {
        cors(res);
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        return res.end();
      }
    }
    cors(res);
    const headers = {
      'Content-Type': mimeType || 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Cache-Control': 'no-store',
      'X-MacStream-Source': 'disk-cache'
    };
    if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
    res.writeHead(partial ? 206 : 200, headers);
    if (req.method === 'HEAD') return res.end();
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (refKey) releaseStreamRef(refKey);
    };
    if (refKey) acquireStreamRef(refKey);
    const stream = fs.createReadStream(diskPath, { start, end });
    const onClientAbort = () => { release(); try { stream.destroy(); } catch (e) { console.warn('[disk-serve] stream.destroy falhou:', e && e.message ? e.message : e); } };
    stream.on('error', () => { release(); try { res.destroy(); } catch (e) { console.warn('[disk-serve] res.destroy falhou:', e && e.message ? e.message : e); } });
    stream.on('end', release);
    stream.pipe(res);
    res.on('close', onClientAbort);
    res.on('error', onClientAbort);
  }

  function serveFile(req, res, file, torrent, hash, idx) {
    const total = file.length;
    const range = req.headers.range;
    let start = 0, end = total - 1, partial = false;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      if (m) {
        partial = true;
        if (m[1] === '' && m[2] !== '') {
          start = Math.max(0, total - parseInt(m[2], 10));
        } else {
          start = m[1] ? parseInt(m[1], 10) : 0;
          end = m[2] ? Math.min(total - 1, parseInt(m[2], 10)) : total - 1;
        }
      }
      if (start > end || start >= total) {
        cors(res);
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        return res.end();
      }
    }
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const h = String(hash || (torrent && torrent.infoHash) || '').toLowerCase();
    const refKey = h ? (typeof makeCacheKey === 'function' ? makeCacheKey(h, idx) : `${h}:${idx || 0}`) : null;
    const entry = getCacheEntry(h, idx);
    if (entry && entry.completed && isDiskFileTrulyComplete(entry.localPath, total, file, entry.completed)) {
      return serveDiskFileRange(req, res, entry.localPath, MIME[ext] || 'application/octet-stream', refKey);
    }

    const isBgRead = Boolean(req.url && req.url.includes('bg=1'));
    if (torrent && req.method !== 'HEAD' && !isBgRead) {
      const isTailProbe = start > total - 2 * 1024 * 1024;
      prioritizeFilePieces(torrent, file, start, isTailProbe ? 512 * 1024 : 2048 * 1024);
      kickTorrentWires(torrent);
    }
    cors(res);
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Cache-Control': 'no-store'
    };
    if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
    res.writeHead(partial ? 206 : 200, headers);
    if (req.method === 'HEAD') return res.end();
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (refKey) releaseStreamRef(refKey);
    };
    if (refKey) acquireStreamRef(refKey);
    const stream = file.createReadStream({ start, end });
    const onClientAbort = () => { release(); try { stream.destroy(); } catch (e) { console.warn('[disk-serve] stream.destroy falhou:', e && e.message ? e.message : e); } };
    stream.on('error', () => { release(); try { res.destroy(); } catch (e) { console.warn('[disk-serve] res.destroy falhou:', e && e.message ? e.message : e); } });
    stream.on('end', release);
    stream.pipe(res);
    res.on('close', onClientAbort);
    res.on('error', onClientAbort);
  }

  return { serveDiskFileRange, serveFile };
}

module.exports = { createDiskServeHelpers };
