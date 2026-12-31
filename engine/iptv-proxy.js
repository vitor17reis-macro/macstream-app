'use strict';

const http = require('http');
const https = require('https');

/**
 * Handlers das rotas IPTV (/iptv-close, /iptv-proxy, /iptv-remux):
 * - Reescrita HLS (.m3u8 -> &seg=1)
 * - Fallback automático Xtream (.m3u8 -> .ts)
 * - Proteção max_connections=1 por ecrã
 */
function createIptvHandler({
  SELF,
  ffmpegPath,
  runFF,
  iptvProcs,
  iptvProxyReqs,
  closeIptvScreen,
  isSafeIptvUrl,
  createSafeDnsLookup,
  isTestEnv,
  cors,
  json,
  log
}) {
  function handleIptvClose(u, res) {
    const screenId = String(u.searchParams.get('screen') || 'all');
    if (screenId === 'all') {
      closeIptvScreen('1');
      closeIptvScreen('2');
    } else {
      closeIptvScreen(screenId);
    }
    return json(res, 200, { ok: true });
  }

  function handleIptvProxy(req, res, u) {
    const rawTarget = String(u.searchParams.get('url') || '').trim();
    const screenId = String(u.searchParams.get('screen') || '1');
    const isSeg = u.searchParams.get('seg') === '1';
    const hlsOnly = u.searchParams.get('mode') === 'hls';
    if (!isSafeIptvUrl(rawTarget, false)) {
      return json(res, 400, { ok: false, error: 'URL IPTV inválido.' });
    }
    if (!isSeg) closeIptvScreen(screenId);
    let clientClosed = false;
    let currentUpReq = null;
    let currentUpRes = null;
    const cleanupClient = () => {
      clientClosed = true;
      if (currentUpReq && iptvProxyReqs.get(screenId) === currentUpReq) iptvProxyReqs.delete(screenId);
      try { if (currentUpReq) currentUpReq.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy currentUpReq falhou:', err && err.message ? err.message : err); }
      try { if (currentUpRes) currentUpRes.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy currentUpRes falhou:', err && err.message ? err.message : err); }
    };
    res.on('close', cleanupClient);
    res.on('error', cleanupClient);
    const proxyFetch = (urlStr, redirectsLeft = 6, triedTsFallback = false, isRedirect = false) => {
      if (clientClosed || res.writableEnded) return;
      if (redirectsLeft < 0) { if (!res.headersSent) json(res, 502, { ok: false }); return; }
      let uObj;
      try { uObj = new URL(urlStr); } catch (err) { if (!res.headersSent) json(res, 400, { ok: false }); return; }
      const mod = uObj.protocol === 'https:' ? https : http;
      const headers = {
        'User-Agent': 'VLC/3.0.20 LibVLC/3.0.20',
        'Accept': '*/*',
        'Connection': 'keep-alive'
      };
      if (req.headers.range) headers['Range'] = req.headers.range;
      const upReq = mod.get(urlStr, { headers, timeout: 12000, lookup: createSafeDnsLookup(isTestEnv && !isRedirect) }, (upRes) => {
        if (clientClosed || res.writableEnded) {
          try { upReq.destroy(); upRes.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy upReq/upRes falhou:', err && err.message ? err.message : err); }
          return;
        }
        currentUpRes = upRes;
        if ([301, 302, 303, 307, 308].includes(upRes.statusCode) && upRes.headers.location) {
          upRes.resume();
          if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
          let nextUrl = upRes.headers.location;
          try { nextUrl = new URL(nextUrl, urlStr).toString(); } catch (err) { if (!res.headersSent) json(res, 502, { ok: false }); return; }
          if (!isSafeIptvUrl(nextUrl, true)) { if (!res.headersSent) json(res, 400, { ok: false }); return; }
          return proxyFetch(nextUrl, redirectsLeft - 1, triedTsFallback, true);
        }
        if (upRes.statusCode !== 200 && upRes.statusCode !== 206) {
          upRes.resume();
          if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
          if (!hlsOnly && !triedTsFallback && /\/live\/[^/]+\/[^/]+\/\d+\.m3u8/i.test(urlStr)) {
            const tsUrl = urlStr.replace(/\.m3u8(\?|$)/i, '.ts$1');
            return proxyFetch(tsUrl, 5, true);
          }
          if (!res.headersSent) json(res, upRes.statusCode || 502, { ok: false });
          return;
        }
        const ct = String(upRes.headers['content-type'] || '').toLowerCase();
        const isM3u8 = (/mpegurl|m3u8/i.test(ct) || /\.m3u8(\?|$)/i.test(uObj.pathname)) && !triedTsFallback;
        if (isM3u8) {
          const chunks = [];
          let len = 0;
          upRes.on('error', () => {
            if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
            try { upReq.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy upReq falhou:', err && err.message ? err.message : err); }
            if (!res.headersSent && !res.writableEnded) json(res, 502, { ok: false });
            else if (!res.destroyed && !res.writableEnded) { try { res.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy res falhou:', err && err.message ? err.message : err); } }
          });
          upRes.on('data', d => {
            len += d.length;
            if (len > 4 * 1024 * 1024) {
              try { upReq.destroy(); upRes.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy upReq/upRes falhou:', err && err.message ? err.message : err); }
              if (!res.headersSent) json(res, 502, { ok: false });
              return;
            }
            chunks.push(d);
          });
          upRes.on('end', () => {
            if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
            if (clientClosed || res.writableEnded) return;
            try {
              const rawBuf = Buffer.concat(chunks);
              if (rawBuf.length > 188 && rawBuf[0] === 0x47 && rawBuf[188] === 0x47) {
                if (hlsOnly) return json(res, 502, { ok: false, error: 'not-hls' });
                cors(res);
                res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-store' });
                res.end(rawBuf);
                return;
              }
              const rawM3u = rawBuf.toString('utf8');
              if (!rawM3u.includes('#EXTM3U')) {
                if (hlsOnly) return json(res, 502, { ok: false, error: 'not-hls' });
                if (!triedTsFallback && /\/live\/[^/]+\/[^/]+\/\d+\.m3u8/i.test(urlStr)) {
                  const tsUrl = urlStr.replace(/\.m3u8(\?|$)/i, '.ts$1');
                  return proxyFetch(tsUrl, 5, true);
                }
              }
              const rewritten = rawM3u.split(/\r?\n/).map(line => {
                const trimmed = line.trim();
                if (!trimmed) return line;
                if (trimmed.startsWith('#')) {
                  return line.replace(/URI="([^"]+)"/gi, (_, uriVal) => {
                    try {
                      const abs = new URL(uriVal, urlStr).toString();
                      if (!isSafeIptvUrl(abs, false)) return _;
                      return `URI="${SELF}/iptv-proxy?url=${encodeURIComponent(abs)}&screen=${screenId}&seg=1"`;
                    } catch (err) { return _; }
                  });
                }
                try {
                  const abs = new URL(trimmed, urlStr).toString();
                  if (!isSafeIptvUrl(abs, false)) return line;
                  return `${SELF}/iptv-proxy?url=${encodeURIComponent(abs)}&screen=${screenId}&seg=1`;
                } catch (err) {
                  return line;
                }
              }).join('\n');
              cors(res);
              res.writeHead(200, {
                'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
                'Cache-Control': 'no-store'
              });
              res.end(rewritten);
            } catch (err) {
              if (typeof log === 'function') log('iptv-proxy', `erro ao reescrever m3u8: ${err && err.message ? err.message : err}`);
              if (!res.headersSent) json(res, 502, { ok: false });
            }
          });
          return;
        }
        upRes.on('error', (err) => {
          if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
          if (typeof log === 'function' && err && err.code !== 'ECONNRESET') {
            log('iptv-proxy', `erro upstream passthrough: ${err.message || err}`);
          }
          try { upReq.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy upReq falhou:', err && err.message ? err.message : err); }
          if (!res.headersSent) {
            try { json(res, 502, { ok: false }); } catch (err) { console.warn('[iptv-proxy] resposta 502 proxy falhou:', err && err.message ? err.message : err); }
          } else if (!res.destroyed) {
            try { res.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy res falhou:', err && err.message ? err.message : err); }
          }
        });
        upRes.on('end', () => {
          if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
        });
        cors(res);
        const outHeaders = {
          'Content-Type': upRes.headers['content-type'] || 'video/mp2t',
          'Cache-Control': 'no-store'
        };
        if (upRes.headers['content-length']) outHeaders['Content-Length'] = upRes.headers['content-length'];
        if (upRes.headers['content-range']) outHeaders['Content-Range'] = upRes.headers['content-range'];
        res.writeHead(upRes.statusCode, outHeaders);
        upRes.pipe(res);
      });
      currentUpReq = upReq;
      if (!isSeg) iptvProxyReqs.set(screenId, upReq);
      upReq.on('error', () => {
        if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
        if (!res.headersSent && !res.writableEnded) json(res, 502, { ok: false });
        else if (!res.destroyed && !res.writableEnded) { try { res.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy res falhou:', err && err.message ? err.message : err); } }
      });
      upReq.on('timeout', () => {
        if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
        try { upReq.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy upReq falhou:', err && err.message ? err.message : err); }
        if (!res.headersSent && !res.writableEnded) json(res, 504, { ok: false });
        else if (!res.destroyed && !res.writableEnded) { try { res.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy res falhou:', err && err.message ? err.message : err); } }
      });
    };
    proxyFetch(rawTarget);
  }

  function handleIptvRemux(req, res, u) {
    const rawTarget = String(u.searchParams.get('url') || '').trim();
    const screenId = String(u.searchParams.get('screen') || '1');
    if (!isSafeIptvUrl(rawTarget, false)) {
      return json(res, 400, { ok: false, error: 'URL IPTV inválido.' });
    }
    if (!ffmpegPath) return json(res, 501, { ok: false, error: 'ffmpeg não disponível.' });
    closeIptvScreen(screenId);
    if (req.method === 'HEAD') {
      cors(res);
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
      return res.end();
    }
    const inputUrl = /\/live\/[^/]+\/[^/]+\/\d+\.m3u8/i.test(rawTarget)
      ? rawTarget.replace(/\.m3u8(\?|$)/i, '.ts$1')
      : rawTarget;

    let clientClosed = false;
    let currentRemuxReq = null;
    let currentRemuxRes = null;
    const cleanupRemuxClient = () => {
      clientClosed = true;
      if (currentRemuxReq) {
        if (iptvProxyReqs.get(screenId) === currentRemuxReq) iptvProxyReqs.delete(screenId);
        try { currentRemuxReq.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy currentRemuxReq falhou:', err && err.message ? err.message : err); }
      }
      if (currentRemuxRes) {
        try { currentRemuxRes.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy currentRemuxRes falhou:', err && err.message ? err.message : err); }
      }
    };
    res.on('close', cleanupRemuxClient);
    res.on('error', cleanupRemuxClient);

    const startFfmpegRemux = (sourceArg, pipeFromStream, activeUpReq, activeUpRes) => {
      if (clientClosed || res.writableEnded) {
        try { if (activeUpReq) activeUpReq.destroy(); if (activeUpRes) activeUpRes.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy activeUp falhou:', err && err.message ? err.message : err); }
        return;
      }
      const safeSourceArg = pipeFromStream
        ? sourceArg
        : `${SELF}/iptv-proxy?url=${encodeURIComponent(sourceArg)}&screen=${encodeURIComponent(screenId)}&mode=hls&seg=1`;
      const commonArgs = [
        '-hide_banner', '-nostats', '-loglevel', 'error',
        ...(pipeFromStream ? [] : [
          '-protocol_whitelist', 'http,https,tcp,tls,crypto',
          '-user_agent', 'VLC/3.0.20 LibVLC/3.0.20',
          '-rw_timeout', '12000000',
          '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '4'
        ]),
        '-err_detect', 'ignore_err',
        '-fflags', '+genpts+discardcorrupt+nobuffer',
        '-flags', 'low_delay',
        '-probesize', '1M', '-analyzeduration', '1500000',
        ...(pipeFromStream ? ['-f', 'mpegts'] : []),
        '-i', safeSourceArg,
        '-map', '0:v:0', '-map', '0:a:0?',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
        '-max_muxing_queue_size', '1024',
        '-avoid_negative_ts', 'make_zero',
        '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
        '-f', 'mp4', 'pipe:1'
      ];
      const ff = runFF(commonArgs, { stdio: [pipeFromStream ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
      iptvProcs.set(screenId, ff);
      let started = false;
      let cleaned = false;
      let stderrTail = '';
      ff.stderr.on('data', d => {
        stderrTail = (stderrTail + d.toString()).slice(-2048);
      });
      const cleanIptv = () => {
        if (cleaned) return;
        cleaned = true;
        if (iptvProcs.get(screenId) === ff) iptvProcs.delete(screenId);
        if (activeUpReq && iptvProxyReqs.get(screenId) === activeUpReq) iptvProxyReqs.delete(screenId);
        try { ff.kill('SIGKILL'); } catch (err) { console.warn('[iptv-proxy] kill ff remux falhou:', err && err.message ? err.message : err); }
        try { if (activeUpReq) activeUpReq.destroy(); if (activeUpRes) activeUpRes.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy activeUp cleanup falhou:', err && err.message ? err.message : err); }
      };
      if (pipeFromStream) {
        ff.stdin.on('error', () => {});
        pipeFromStream.on('error', (err) => {
          if (typeof log === 'function' && err && err.code !== 'ECONNRESET') {
            log('iptv-remux', `erro upstream stream: ${err.message || err}`);
          }
          cleanIptv();
          if (!started && !res.headersSent && !res.writableEnded && !clientClosed) {
            try { json(res, 502, { ok: false, error: 'Falha no remux IPTV.' }); } catch (err) { console.warn('[iptv-proxy] resposta 502 remux falhou:', err && err.message ? err.message : err); }
          } else if (!res.destroyed && !res.writableEnded) {
            try { res.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy res remux falhou:', err && err.message ? err.message : err); }
          }
        });
        pipeFromStream.pipe(ff.stdin);
      }
      ff.stdout.once('data', (firstChunk) => {
        if (cleaned || clientClosed || res.writableEnded) return;
        started = true;
        cors(res);
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
        res.write(firstChunk);
        ff.stdout.pipe(res);
      });
      ff.on('close', () => {
        if (!started && !res.headersSent && !res.writableEnded && !clientClosed) {
          if (stderrTail.trim()) log('iptv-remux', stderrTail.replace(/https?:\/\/\S+/gi, '[url]').trim().slice(0, 300));
          json(res, 502, { ok: false, error: 'Falha no remux IPTV.' });
        } else if (!res.writableEnded && !res.destroyed) {
          try { res.end(); } catch (err) { console.warn('[iptv-proxy] res.end remux falhou:', err && err.message ? err.message : err); }
        }
        cleanIptv();
      });
      ff.on('error', () => {
        if (!started && !res.headersSent && !res.writableEnded && !clientClosed) {
          json(res, 502, { ok: false, error: 'Falha no remux IPTV.' });
        } else if (!res.destroyed && !res.writableEnded) {
          try { res.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy res erro remux falhou:', err && err.message ? err.message : err); }
        }
        cleanIptv();
      });
      res.on('close', cleanIptv);
      res.on('error', cleanIptv);
    };

    if (/\.m3u8(\?|$)/i.test(inputUrl)) {
      startFfmpegRemux(inputUrl, null, null, null);
      return;
    }

    const remuxFetch = (urlStr, redirectsLeft = 6, isRedirect = false) => {
      if (clientClosed || res.writableEnded) return;
      if (redirectsLeft < 0) { if (!res.headersSent) json(res, 502, { ok: false }); return; }
      let uObj;
      try { uObj = new URL(urlStr); } catch (err) { if (!res.headersSent) json(res, 400, { ok: false }); return; }
      const mod = uObj.protocol === 'https:' ? https : http;
      const headers = {
        'User-Agent': 'VLC/3.0.20 LibVLC/3.0.20',
        'Accept': '*/*',
        'Connection': 'keep-alive'
      };
      const upReq = mod.get(urlStr, { headers, timeout: 12000, lookup: createSafeDnsLookup(isTestEnv && !isRedirect) }, (upRes) => {
        currentRemuxRes = upRes;
        let handedOff = false;
        upRes.on('error', () => {
          if (handedOff) return;
          if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
          try { upReq.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy upReq falhou:', err && err.message ? err.message : err); }
          if (!res.headersSent && !res.writableEnded && !clientClosed) {
            try { json(res, 502, { ok: false }); } catch (err) { console.warn('[iptv-proxy] resposta 502 proxy falhou:', err && err.message ? err.message : err); }
          } else if (!res.destroyed && !res.writableEnded) {
            try { res.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy res proxy falhou:', err && err.message ? err.message : err); }
          }
        });
        if (clientClosed || res.writableEnded) {
          if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
          try { upReq.destroy(); upRes.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy upReq/upRes falhou:', err && err.message ? err.message : err); }
          return;
        }
        if ([301, 302, 303, 307, 308].includes(upRes.statusCode) && upRes.headers.location) {
          upRes.resume();
          if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
          let nextUrl = upRes.headers.location;
          try { nextUrl = new URL(nextUrl, urlStr).toString(); } catch (err) { if (!res.headersSent && !res.writableEnded) json(res, 502, { ok: false }); return; }
          if (!isSafeIptvUrl(nextUrl, true)) { if (!res.headersSent && !res.writableEnded) json(res, 400, { ok: false }); return; }
          return remuxFetch(nextUrl, redirectsLeft - 1, true);
        }
        if (upRes.statusCode !== 200 && upRes.statusCode !== 206) {
          upRes.resume();
          if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
          log('iptv-remux', `upstream HTTP ${upRes.statusCode}`);
          if (!res.headersSent && !res.writableEnded) json(res, upRes.statusCode || 502, { ok: false, status: upRes.statusCode });
          return;
        }
        const ct = String(upRes.headers['content-type'] || '').toLowerCase();
        if (/mpegurl|m3u8/i.test(ct)) {
          if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
          try { upReq.destroy(); upRes.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy upReq/upRes falhou:', err && err.message ? err.message : err); }
          return startFfmpegRemux(urlStr, null, null, null);
        }
        handedOff = true;
        return startFfmpegRemux('pipe:0', upRes, upReq, upRes);
      });
      currentRemuxReq = upReq;
      iptvProxyReqs.set(screenId, upReq);
      upReq.on('error', () => {
        if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
        if (!res.headersSent && !res.writableEnded && !clientClosed) json(res, 502, { ok: false });
        else if (!res.destroyed && !res.writableEnded) { try { res.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy res falhou:', err && err.message ? err.message : err); } }
      });
      upReq.on('timeout', () => {
        if (iptvProxyReqs.get(screenId) === upReq) iptvProxyReqs.delete(screenId);
        try { upReq.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy upReq falhou:', err && err.message ? err.message : err); }
        if (!res.headersSent && !res.writableEnded && !clientClosed) json(res, 504, { ok: false });
        else if (!res.destroyed && !res.writableEnded) { try { res.destroy(); } catch (err) { console.warn('[iptv-proxy] destroy res falhou:', err && err.message ? err.message : err); } }
      });
    };
    remuxFetch(inputUrl);
  }

  return { handleIptvClose, handleIptvProxy, handleIptvRemux };
}

module.exports = { createIptvHandler };
