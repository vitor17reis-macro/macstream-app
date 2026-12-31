#!/usr/bin/env node
'use strict';

/**
 * MacStream — Harness de QA com Dados Reais
 * - Modo por omissão (npm run qa:real): 100% READ-ONLY sobre a cache local.
 * - Modo opt-in (npm run qa:real:torrent): testa 1 episódio P2P real num diretório
 *   temporário isolado em os.tmpdir() e remove-o no finally (NUNCA escreve na cache real).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const { startEngine, selectPreferredRemuxAudio, parseTracksFromStderr, parseSilencedetectToSpeech } = require(path.join(ROOT, 'engine.js'));
const { buildSilenceFilterChain } = require(path.join(ROOT, 'engine', 'audio-probe.js'));
const { needsHevcHvc1Retag } = require(path.join(ROOT, 'engine', 'remux-helpers.js'));

let ffmpegPath = null;
try {
  const cand = require('ffmpeg-static');
  if (cand) {
    fs.accessSync(cand, fs.constants.X_OK);
    ffmpegPath = cand;
  }
} catch (_) {
  ffmpegPath = 'ffmpeg';
}

const DEFAULT_CACHE_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'MacStream', 'episode-cache');
const CACHE_DIR = process.env.MACSTREAM_QA_CACHE_DIR ? path.resolve(process.env.MACSTREAM_QA_CACHE_DIR) : DEFAULT_CACHE_DIR;

function redactPath(p) {
  return String(p || '').replace(/\/Users\/[^/\s"'`]+\//g, '~/');
}

function redactMagnet(uri) {
  const raw = String(uri || '').trim();
  const hm = raw.match(/xt=urn:btih:([a-f0-9]{40}|[a-z2-7]{32})/i);
  const hash = hm ? hm[1].toLowerCase() : 'desconhecido';
  const trMatches = raw.match(/[?&]tr=/gi);
  const trCount = trMatches ? trMatches.length : 0;
  return `magnet:?xt=urn:btih:${hash} (tr=${trCount})`;
}

function parseCliArgs(argv = process.argv.slice(2), env = process.env) {
  const opts = {
    torrent: false,
    magnet: String(env.MACSTREAM_QA_MAGNET || '').trim(),
    fileIdx: 0,
    durationSec: 40,
    metaTimeoutSec: 35,
    useCacheMagnet: false,
    keepTmp: false,
    loopbackSeed: false,
    json: false
  };
  for (const arg of argv) {
    if (arg === '--torrent') opts.torrent = true;
    else if (arg === '--loopback-seed') opts.loopbackSeed = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--use-cache-magnet') opts.useCacheMagnet = true;
    else if (arg === '--keep-tmp') opts.keepTmp = true;
    else if (arg.startsWith('--magnet=')) opts.magnet = arg.slice('--magnet='.length).trim();
    else if (arg.startsWith('--file-idx=')) {
      const n = parseInt(arg.slice('--file-idx='.length), 10);
      if (Number.isInteger(n) && n >= 0) opts.fileIdx = n;
    } else if (arg.startsWith('--duration-sec=')) {
      const n = parseInt(arg.slice('--duration-sec='.length), 10);
      if (Number.isFinite(n)) opts.durationSec = Math.max(5, Math.min(120, n));
    } else if (arg.startsWith('--meta-timeout-sec=')) {
      const n = parseInt(arg.slice('--meta-timeout-sec='.length), 10);
      if (Number.isFinite(n)) opts.metaTimeoutSec = Math.max(5, Math.min(90, n));
    }
  }
  return opts;
}

function analyzeTorrentSamples(samples) {
  const list = Array.isArray(samples) ? samples.filter(Boolean) : [];
  if (!list.length) {
    return {
      minPeers: 0, avgPeers: 0, maxPeers: 0,
      peakSpeedMBs: 0, avgSpeedMBs: 0,
      finalDownloadedMB: 0, finalProgress: 0,
      zeroPeerStallMs: 0, slowStartStallMs: 0,
      progressMismatch: false, issues: []
    };
  }
  let minPeers = Infinity;
  let maxPeers = 0;
  let sumPeers = 0;
  let peakSpeedB = 0;
  let sumSpeedB = 0;
  let zeroStart = null;
  let maxZeroStall = 0;
  let slowStart = null;
  let maxSlowStall = 0;

  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    const tMs = Number(s.tMs) || 0;
    const peers = Number(s.numPeers) || 0;
    const spd = Number(s.downloadSpeed) || 0;
    const done = Boolean(s.completed);
    if (peers < minPeers) minPeers = peers;
    if (peers > maxPeers) maxPeers = peers;
    sumPeers += peers;
    if (spd > peakSpeedB) peakSpeedB = spd;
    sumSpeedB += spd;

    if (peers === 0 && !done) {
      if (zeroStart === null) zeroStart = tMs;
      maxZeroStall = Math.max(maxZeroStall, tMs - zeroStart);
    } else {
      zeroStart = null;
    }

    if (peers >= 2 && spd < 51200 && !done) {
      if (slowStart === null) slowStart = tMs;
      maxSlowStall = Math.max(maxSlowStall, tMs - slowStart);
    } else {
      slowStart = null;
    }
  }

  const last = list[list.length - 1];
  const finalDownloadedMB = +((Number(last.downloaded) || 0) / 1048576).toFixed(2);
  const finalProgress = +(Number(last.progress) || 0).toFixed(4);
  const progressMismatch = Boolean(finalProgress >= 0.99 && !last.completed);
  const issues = [];
  if (maxZeroStall > 8000) {
    issues.push({ severity: 'P1', code: 'ZERO_PEER_STALL', message: `Stall contínuo com 0 peers durante ${Math.round(maxZeroStall / 1000)}s (> 8s)` });
  }
  if (maxSlowStall > 10000) {
    issues.push({ severity: 'P2', code: 'SLOW_START_STALL', message: `Velocidade < 50 KB/s com >= 2 peers durante ${Math.round(maxSlowStall / 1000)}s (> 10s)` });
  }
  if (progressMismatch) {
    issues.push({ severity: 'P1', code: 'PROGRESS_MISMATCH', message: `Progresso ${(finalProgress * 100).toFixed(1)}% mas completed=false` });
  }

  return {
    minPeers: minPeers === Infinity ? 0 : minPeers,
    avgPeers: +(sumPeers / list.length).toFixed(1),
    maxPeers,
    peakSpeedMBs: +(peakSpeedB / 1048576).toFixed(2),
    avgSpeedMBs: +(sumSpeedB / list.length / 1048576).toFixed(2),
    finalDownloadedMB,
    finalProgress,
    zeroPeerStallMs: maxZeroStall,
    slowStartStallMs: maxSlowStall,
    progressMismatch,
    issues
  };
}

function analyzeStopReport(report) {
  const r = (report && typeof report === 'object') ? report : {};
  const st = (r.streams && typeof r.streams === 'object') ? r.streams : {};
  const fp = (r.ffmpegProcs && typeof r.ffmpegProcs === 'object') ? r.ffmpegProcs : {};
  const activeStreamRefs = Number(st.activeStreamRefs ?? r.activeStreamRefs ?? 0) || 0;
  const activePumps = Number(st.activePumps ?? r.activePumps ?? 0) || 0;
  let ffmpegTotal = 0;
  if (typeof r.ffmpegProcs === 'number') {
    ffmpegTotal = r.ffmpegProcs;
  } else {
    for (const k of Object.keys(fp)) {
      const v = Number(fp[k]);
      if (Number.isFinite(v) && v > 0) ffmpegTotal += v;
    }
  }
  const issues = [];
  if (activeStreamRefs > 0) issues.push({ severity: 'P1', code: 'STREAM_REF_LEAK', message: `activeStreamRefs=${activeStreamRefs} após /stop?destroy=1` });
  if (activePumps > 0) issues.push({ severity: 'P1', code: 'PUMP_LEAK', message: `activePumps=${activePumps} após /stop?destroy=1` });
  if (ffmpegTotal > 0) issues.push({ severity: 'P1', code: 'FFMPEG_PROC_LEAK', message: `ffmpegTotal=${ffmpegTotal} processos FFmpeg ainda ativos após /stop?destroy=1` });
  return {
    activeStreamRefs,
    activePumps,
    ffmpegTotal,
    leaked: issues.length > 0,
    issues
  };
}

function runFfmpegCollect(args, { collectStdout = false, timeoutMs = 25000 } = {}) {
  return new Promise((resolve) => {
    if (!ffmpegPath) return resolve({ code: -1, stdout: Buffer.alloc(0), stderr: 'ffmpeg-static indisponível', ms: 0 });
    const t0 = Date.now();
    const p = spawn(ffmpegPath, args, { stdio: ['ignore', collectStdout ? 'pipe' : 'ignore', 'pipe'] });
    const outChunks = [];
    let err = '';
    let done = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      clearTimeout(to);
      resolve({ code, stdout: collectStdout ? Buffer.concat(outChunks) : Buffer.alloc(0), stderr: err, ms: Date.now() - t0 });
    };
    const to = setTimeout(() => {
      try { p.kill('SIGKILL'); } catch (_) {}
      finish(-2);
    }, timeoutMs);
    if (collectStdout && p.stdout) p.stdout.on('data', (d) => outChunks.push(d));
    if (p.stderr) p.stderr.on('data', (d) => { if (err.length < 262144) err += String(d); });
    p.on('error', (e) => { err += String(e && e.message || e); finish(-1); });
    p.on('close', (code) => finish(code));
  });
}

function computePcm16Rms(buf) {
  if (!buf || buf.length < 2) return 0;
  const n = Math.floor(buf.length / 2);
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const s = buf.readInt16LE(i * 2) / 32768;
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / n);
}

function testLoopbackRangeTtfb(filePath) {
  return new Promise((resolve) => {
    let size = 0;
    try { size = fs.statSync(filePath).size; } catch (e) { return resolve({ ok: false, error: e.message }); }
    const server = http.createServer((req, res) => {
      const range = String(req.headers.range || '');
      const m = range.match(/bytes=(\d+)-(\d*)/);
      if (!m) {
        res.writeHead(416);
        return res.end();
      }
      const start = parseInt(m[1], 10);
      const end = m[2] ? Math.min(size - 1, parseInt(m[2], 10)) : Math.min(size - 1, start + 65535);
      if (start >= size || start > end) {
        res.writeHead(416);
        return res.end();
      }
      res.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': String(end - start + 1)
      });
      const rs = fs.createReadStream(filePath, { start, end });
      rs.on('error', () => { try { res.destroy(); } catch (_) {} });
      rs.pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const t0 = Date.now();
      const req = http.get({
        hostname: '127.0.0.1',
        port,
        path: '/probe',
        headers: { Range: 'bytes=0-65535' }
      }, (res) => {
        let firstByteMs = null;
        let bytes = 0;
        res.on('data', (chunk) => {
          if (firstByteMs === null) firstByteMs = Date.now() - t0;
          bytes += chunk.length;
        });
        res.on('end', () => {
          server.close(() => resolve({ ok: res.statusCode === 206 && bytes > 0, status: res.statusCode, ttfbMs: firstByteMs ?? (Date.now() - t0), bytes }));
        });
      });
      req.on('error', (e) => {
        server.close(() => resolve({ ok: false, error: e.message }));
      });
    });
  });
}

async function runAdaptiveSilencedetect(filePath, audioIdx, isSurround, startSec, durSec) {
  const plan = isSurround
    ? [
        { useCenterChannel: true, thresholdDb: -30 },
        { useCenterChannel: false, thresholdDb: -25 }
      ]
    : [{ useCenterChannel: false, thresholdDb: -30 }];

  let best = [];
  let bestThr = -30;
  let bestCenter = Boolean(isSurround);
  let totalMs = 0;
  let attempts = 0;

  for (const step of plan) {
    if (best.length >= 3) break;
    attempts++;
    const afChain = buildSilenceFilterChain({
      isSurround,
      useCenterChannel: step.useCenterChannel,
      thresholdDb: step.thresholdDb
    });
    const res = await runFfmpegCollect([
      '-hide_banner', '-nostats', '-loglevel', 'info', '-threads', '1', '-filter_threads', '1',
      '-ss', String(startSec), '-i', filePath, '-t', String(durSec),
      '-vn', '-map', `0:a:${audioIdx}?`, '-af', afChain, '-f', 'null', '-'
    ], { timeoutMs: 25000 });
    totalMs += res.ms;
    const cur = parseSilencedetectToSpeech(res.stderr || '', startSec, durSec);
    if (cur.length > best.length) {
      best = cur;
      bestThr = step.thresholdDb;
      bestCenter = Boolean(isSurround && step.useCenterChannel);
    }
  }
  return {
    intervals: best,
    thresholdDb: bestThr,
    mode: bestCenter ? 'FC' : 'mix',
    ms: totalMs,
    attempts
  };
}

function findFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function httpRequestJson(urlStr, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let done = false;
    const finish = (v) => { if (!done) { done = true; clearTimeout(to); resolve(v); } };
    const req = http.get(urlStr, { headers: { Origin: 'null', 'X-MacStream': '1' } }, (res) => {
      let body = '';
      res.on('data', (d) => { if (body.length < 1048576) body += String(d); });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(body); } catch (_) {}
        finish({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json, body, ms: Date.now() - t0 });
      });
      res.on('error', (e) => finish({ ok: false, status: res.statusCode || 0, error: e.message, ms: Date.now() - t0 }));
    });
    const to = setTimeout(() => { try { req.destroy(); } catch (_) {} finish({ ok: false, status: 0, error: 'timeout', ms: Date.now() - t0 }); }, timeoutMs);
    req.on('error', (e) => finish({ ok: false, status: 0, error: e.message, ms: Date.now() - t0 }));
  });
}

function httpRangeProbe(urlStr, rangeHeader, timeoutMs = 15000, stopAfterFirstChunk = false) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let done = false;
    const finish = (v) => { if (!done) { done = true; clearTimeout(to); resolve(v); } };
    const req = http.get(urlStr, { headers: { Origin: 'null', 'X-MacStream': '1', Range: rangeHeader } }, (res) => {
      let firstByteMs = null;
      let bytes = 0;
      const contentRange = res.headers['content-range'] || '';
      res.on('data', (chunk) => {
        if (firstByteMs === null) firstByteMs = Date.now() - t0;
        bytes += chunk.length;
        if (stopAfterFirstChunk && bytes > 0) {
          try { res.destroy(); req.destroy(); } catch (_) {}
          finish({ ok: res.statusCode === 206 && bytes > 0, status: res.statusCode, contentRange, ttfbMs: firstByteMs, bytes });
        }
      });
      res.on('end', () => {
        try { req.destroy(); } catch (_) {}
        finish({ ok: res.statusCode === 206 && bytes > 0, status: res.statusCode, contentRange, ttfbMs: firstByteMs ?? (Date.now() - t0), bytes });
      });
      res.on('error', (e) => {
        if (done) return;
        finish({ ok: false, status: res.statusCode || 0, contentRange, error: e.message, ttfbMs: Date.now() - t0, bytes });
      });
    });
    const to = setTimeout(() => { try { req.destroy(); } catch (_) {} finish({ ok: false, status: 0, error: 'timeout', ttfbMs: Date.now() - t0, bytes: 0 }); }, timeoutMs);
    req.on('error', (e) => finish({ ok: false, status: 0, error: e.message, ttfbMs: Date.now() - t0, bytes: 0 }));
  });
}

function readMostRecentCacheMagnet() {
  const manifestPath = path.join(CACHE_DIR, 'cache-state.json');
  if (!fs.existsSync(manifestPath)) return null;
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const items = Object.values((manifest && manifest.items) || {})
      .filter(it => it && typeof it.magnet === 'string' && /^magnet:\?/i.test(it.magnet.trim()))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!items.length) return null;
    return { magnet: items[0].magnet.trim(), fileIdx: Number.isInteger(items[0].fileIdx) ? items[0].fileIdx : 0, name: items[0].name || '' };
  } catch (_) {
    return null;
  }
}

async function runTorrentRealQa(cliOpts, results, push) {
  let targetMagnet = cliOpts.magnet;
  let targetFileIdx = cliOpts.fileIdx;
  if (!targetMagnet && cliOpts.useCacheMagnet) {
    const found = readMostRecentCacheMagnet();
    if (found) {
      targetMagnet = found.magnet;
      if (!process.argv.some(a => a.startsWith('--file-idx='))) targetFileIdx = found.fileIdx;
    }
  }
  if (!targetMagnet || !/^magnet:\?/i.test(targetMagnet)) {
    push('INFO', 'Torrent Real', 'skip limpo (sem magnet configurado)');
    return;
  }

  push('INFO', 'Torrent Real', `Alvo=${redactMagnet(targetMagnet)} | fileIdx=${targetFileIdx} | dur=${cliOpts.durationSec}s | metaTimeout=${cliOpts.metaTimeoutSec}s`);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'macstream-qa-torrent-'));
  const port = await findFreeLoopbackPort();
  const token = crypto.randomBytes(12).toString('hex');
  const baseUrl = `http://127.0.0.1:${port}/${token}`;
  const engine = startEngine({ port, ffmpegPath, cacheDir: tmpDir, token });
  const detectedIssues = [];

  try {
    // (a) Arranque & Metadados
    const q = new URLSearchParams({
      magnet: targetMagnet,
      fileIdx: String(targetFileIdx),
      metaTimeoutMs: String(cliOpts.metaTimeoutSec * 1000)
    });
    const startRes = await httpRequestJson(`${baseUrl}/start?${q.toString()}`, cliOpts.metaTimeoutSec * 1000 + 3000);
    const timeToStartMs = startRes.ms;
    if (!startRes.ok || !startRes.json || !startRes.json.ok) {
      const errMsg = (startRes.json && startRes.json.error) || startRes.error || `HTTP ${startRes.status}`;
      // Se falhou por timeout com 0 peers, trata como WARN (rede/seeders); erro real do motor é FAIL
      const stCheck = await httpRequestJson(`${baseUrl}/status`, 4000);
      const peersNow = (stCheck.json && stCheck.json.numPeers) || 0;
      if (/timeout|metadados/i.test(errMsg) && peersNow === 0) {
        push('WARN', 'P2P Arranque', `Sem metadados em ${timeToStartMs} ms com 0 peers (${errMsg})`);
        detectedIssues.push({ severity: 'P1', code: 'META_TIMEOUT_ZERO_PEERS', message: `Sem metadados em ${timeToStartMs}ms (0 peers)` });
      } else {
        push('FAIL', 'P2P Arranque', `Falhou em ${timeToStartMs} ms: ${errMsg}`);
        detectedIssues.push({ severity: 'P1', code: 'START_ERROR', message: errMsg });
      }
      return;
    }

    const info = startRes.json;
    const hash = String(info.infoHash || '').toLowerCase();
    const fIdx = Number.isInteger(info.fileIdx) ? info.fileIdx : targetFileIdx;
    let timeToMetaMs = timeToStartMs;
    let metaReady = Boolean(info.length > 0 || info.diskComplete);
    let lastStatus = null;
    const metaT0 = Date.now();
    while (!metaReady && (Date.now() - metaT0) < cliOpts.metaTimeoutSec * 1000) {
      const st = await httpRequestJson(`${baseUrl}/status?hash=${hash}&fileIdx=${fIdx}`, 4000);
      if (st.ok && st.json) {
        lastStatus = st.json;
        if (st.json.ready || (st.json.length || 0) > 0) {
          metaReady = true;
          timeToMetaMs = timeToStartMs + (Date.now() - metaT0);
          break;
        }
      }
      await new Promise(r => setTimeout(r, 1000));
    }

    if (metaReady && timeToMetaMs < 12000) {
      push('PASS', 'P2P Metadados', `start=${timeToStartMs}ms | meta=${timeToMetaMs}ms | ficheiro=${String(info.name || '').slice(0, 48)} (${((info.length || 0) / 1048576).toFixed(1)} MB)`);
    } else if (metaReady) {
      push('WARN', 'P2P Metadados', `start=${timeToStartMs}ms | meta=${timeToMetaMs}ms (>= 12s) | ficheiro=${String(info.name || '').slice(0, 48)}`);
    } else {
      const peersNow = (lastStatus && lastStatus.numPeers) || 0;
      push(peersNow === 0 ? 'WARN' : 'FAIL', 'P2P Metadados', `Timeout (${cliOpts.metaTimeoutSec}s) com ${peersNow} peers`);
      return;
    }

    // (b) Curva de Download, Peers & Stalls
    const samples = [];
    const sampleT0 = Date.now();
    while ((Date.now() - sampleT0) < cliOpts.durationSec * 1000) {
      const st = await httpRequestJson(`${baseUrl}/status?hash=${hash}&fileIdx=${fIdx}`, 4000);
      if (st.ok && st.json) {
        const d = st.json;
        samples.push({
          tMs: Date.now() - sampleT0,
          ready: Boolean(d.ready),
          numPeers: d.numPeers || 0,
          downloadSpeed: d.downloadSpeed || 0,
          downloaded: d.downloaded || 0,
          length: d.length || info.length || 0,
          progress: d.progress || 0,
          completed: Boolean(d.diskComplete || d.progress >= 0.999)
        });
        if ((d.downloaded || 0) >= 8 * 1024 * 1024 || d.diskComplete) break;
      }
      await new Promise(r => setTimeout(r, 2000));
    }

    const stats = analyzeTorrentSamples(samples);
    detectedIssues.push(...stats.issues);
    const curveSummary = `peers=${stats.minPeers}/${stats.avgPeers}/${stats.maxPeers} | vel=${stats.avgSpeedMBs} (pico ${stats.peakSpeedMBs}) MB/s | dl=${stats.finalDownloadedMB} MB (${(stats.finalProgress * 100).toFixed(1)}%)`;
    if (stats.progressMismatch) {
      push('FAIL', 'P2P Curva Download', `${curveSummary} | progressMismatch=true`);
    } else if (stats.zeroPeerStallMs > 8000 || stats.slowStartStallMs > 10000 || stats.finalDownloadedMB < 1) {
      push('WARN', 'P2P Curva Download', `${curveSummary} | zeroPeerStall=${Math.round(stats.zeroPeerStallMs / 1000)}s slowStall=${Math.round(stats.slowStartStallMs / 1000)}s`);
    } else {
      push('PASS', 'P2P Curva Download', curveSummary);
    }

    // (c) Probe HTTP Range 206 & Tail-Probe
    const headProbe = await httpRangeProbe(`${baseUrl}/stream/${hash}/${fIdx}`, 'bytes=0-65535', 15000, false);
    if (headProbe.ok && headProbe.ttfbMs < 5000) {
      push('PASS', 'P2P Range 206 Head', `TTFB=${headProbe.ttfbMs}ms | ${headProbe.bytes} B | ${headProbe.contentRange}`);
    } else if (headProbe.ok) {
      push('WARN', 'P2P Range 206 Head', `TTFB=${headProbe.ttfbMs}ms (>= 5000ms) | ${headProbe.bytes} B`);
    } else {
      push('FAIL', 'P2P Range 206 Head', `Falhou: HTTP ${headProbe.status} (${headProbe.error || 'sem dados'})`);
      detectedIssues.push({ severity: 'P1', code: 'RANGE_HEAD_FAIL', message: `Range 206 head falhou: ${headProbe.error || headProbe.status}` });
    }

    const totalLen = Number(info.length) || (samples.length ? samples[samples.length - 1].length : 0);
    if (totalLen > 524288) {
      const tailRange = `bytes=${totalLen - 524288}-${totalLen - 1}`;
      const tailProbe = await httpRangeProbe(`${baseUrl}/stream/${hash}/${fIdx}`, tailRange, 12000, true);
      if (tailProbe.ok) {
        push('PASS', 'P2P Tail-Probe (moov/Cues)', `TTFB=${tailProbe.ttfbMs}ms | ${tailProbe.bytes} B | HTTP ${tailProbe.status}`);
      } else {
        push('WARN', 'P2P Tail-Probe (moov/Cues)', `Indisponível em 12s (${tailProbe.error || ('HTTP ' + tailProbe.status)})`);
      }
    }

    // (d) Probe de Faixas & Estratégia de Remux
    const trRes = await httpRequestJson(`${baseUrl}/tracks/${hash}/${fIdx}`, 15000);
    if (trRes.ok && trRes.json && trRes.json.ok) {
      const tr = trRes.json;
      const pref = selectPreferredRemuxAudio(tr);
      const audioDesc = (tr.audio || []).map(a => `#${a.n}:${a.lang || 'und'}/${a.codec || '?'}/${a.ch || '?'}`).join(', ') || 'nenhuma';
      push('INFO', 'P2P Tracks', `video=${tr.video || '?'} | tag=${tr.videoTag || '?'} | dur=${Math.round(tr.duration || 0)}s | audio=[${audioDesc}] | pref=#${pref.audioIdx}(${pref.lang || 'und'})`);
      if (needsHevcHvc1Retag({ fileName: info.name, cachedTracks: tr })) {
        push('WARN', 'P2P HEVC hev1', `tag=hev1 detetado — candidato a retag-hvc1 para Intel UHD 617`);
        detectedIssues.push({ severity: 'P2', code: 'HEVC_HEV1', message: 'Torrent MP4 HEVC usa tag hev1 (será re-tagged para hvc1)' });
      }
      if ((tr.audio || []).length > 1 && pref.audioIdx !== 0) {
        push('WARN', 'P2P Dual-Audio', `Faixa preferida é #${pref.audioIdx} (${pref.lang || 'und'}) em vez de #0`);
      }
    } else {
      push('INFO', 'P2P Tracks', `Probe indisponível na janela de teste (${trRes.error || ('HTTP ' + trRes.status)})`);
    }
  } finally {
    // (e) Paragem Limpa, Fugas & Integridade
    try {
      await httpRequestJson(`${baseUrl}/stop?destroy=1`, 5000);
      await new Promise(r => setTimeout(r, 500));
      const repRes = await httpRequestJson(`${baseUrl}/report`, 5000);
      if (repRes.ok && repRes.json) {
        const leakCheck = analyzeStopReport(repRes.json);
        detectedIssues.push(...leakCheck.issues);
        if (!leakCheck.leaked) {
          push('PASS', 'P2P Stop & Fugas', `activeStreamRefs=0 | activePumps=0 | ffmpegTotal=0`);
        } else {
          push('FAIL', 'P2P Stop & Fugas', `Fugas detetadas: refs=${leakCheck.activeStreamRefs} pumps=${leakCheck.activePumps} ffmpeg=${leakCheck.ffmpegTotal}`);
        }
      } else {
        push('WARN', 'P2P Stop & Fugas', `Não foi possível ler /report após /stop (${repRes.error || repRes.status})`);
      }

      const tmpManifest = path.join(tmpDir, 'cache-state.json');
      if (fs.existsSync(tmpManifest)) {
        try {
          JSON.parse(fs.readFileSync(tmpManifest, 'utf8'));
          const mode = fs.statSync(tmpManifest).mode & 0o777;
          if (mode === 0o600) push('PASS', 'P2P Manifesto Isolado', 'cache-state.json válido com permissão 0o600');
          else push('WARN', 'P2P Manifesto Isolado', `cache-state.json válido mas permissão 0o${mode.toString(8)} (!= 0o600)`);
        } catch (e) {
          push('FAIL', 'P2P Manifesto Isolado', `JSON inválido: ${e.message}`);
        }
      }
    } catch (e) {
      push('WARN', 'P2P Stop & Fugas', `Erro no teardown: ${e && e.message ? e.message : e}`);
    }

    try { await engine.stop(); } catch (e) { console.warn('[qa:real:torrent] erro em engine.stop():', e && e.message ? e.message : e); }
    if (!cliOpts.keepTmp) {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { console.warn('[qa:real:torrent] erro ao limpar tmpDir:', e && e.message ? e.message : e); }
    } else {
      push('INFO', 'P2P TmpDir', `Preservado por --keep-tmp em ${redactPath(tmpDir)}`);
    }

    if (detectedIssues.length && !cliOpts.json) {
      console.log('\n--- Problemas P2P Detetados (P1/P2) ---');
      for (const iss of detectedIssues) {
        console.log(`  [${iss.severity}] ${iss.code}: ${redactPath(iss.message)}`);
      }
    }
  }
  return detectedIssues;
}

async function runLoopbackSeekBenchmark(results, push) {
  const sizeBytes = 4 * 1024 * 1024; // 4 MB sintético determinístico
  const tmpFile = path.join(os.tmpdir(), `macstream-qa-loopback-${Date.now()}-${process.pid}.bin`);
  const payload = Buffer.alloc(sizeBytes);
  for (let i = 0; i < sizeBytes; i += 4096) {
    payload[i] = (i >>> 12) & 0xff;
    payload[i + 1] = 0x5a;
  }
  fs.writeFileSync(tmpFile, payload);

  const server = http.createServer((req, res) => {
    const rangeHdr = String(req.headers.range || '');
    const m = rangeHdr.match(/^bytes=(\d+)-(\d*)$/);
    if (m) {
      const start = parseInt(m[1], 10);
      const end = m[2] ? Math.min(sizeBytes - 1, parseInt(m[2], 10)) : sizeBytes - 1;
      if (start >= sizeBytes || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${sizeBytes}` });
        return res.end();
      }
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${sizeBytes}`,
        'Content-Length': String(end - start + 1)
      });
      const rs = fs.createReadStream(tmpFile, { start, end });
      rs.on('error', () => { if (!res.destroyed) res.destroy(); });
      rs.pipe(res);
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(sizeBytes)
    });
    const rsFull = fs.createReadStream(tmpFile);
    rsFull.on('error', () => { if (!res.destroyed) res.destroy(); });
    rsFull.pipe(res);
  });

  const rangeFetch = (url, range) => new Promise((resolve) => {
    const t0 = Date.now();
    let ttfbMs = null;
    let settled = false;
    const done = (val) => { if (settled) return; settled = true; resolve(val); };
    const req = http.get(url, { headers: range ? { Range: range } : {} }, (res) => {
      const chunks = [];
      res.on('data', (c) => { if (ttfbMs === null) ttfbMs = Date.now() - t0; chunks.push(c); });
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        done({ status: res.statusCode, bytes: buf.length, ttfbMs: ttfbMs ?? (Date.now() - t0), totalMs: Math.max(1, Date.now() - t0), buf });
      });
      res.on('error', (e) => done({ status: res.statusCode || 0, bytes: 0, ttfbMs: ttfbMs ?? (Date.now() - t0), totalMs: Math.max(1, Date.now() - t0), error: e.message }));
    });
    req.on('error', (e) => done({ status: 0, bytes: 0, ttfbMs: Date.now() - t0, totalMs: Math.max(1, Date.now() - t0), error: e.message }));
  });

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;
    const url = `http://127.0.0.1:${port}/loopback.bin`;

    // 1. TTFB Cold + Warm (bytes=0-65535)
    const headCold = await rangeFetch(url, 'bytes=0-65535');
    if (headCold.status === 206 && headCold.bytes === 65536 && headCold.buf[1] === 0x5a) {
      push('PASS', 'Loopback TTFB (Cold)', `${headCold.ttfbMs} ms (65536 B, HTTP 206)`);
    } else {
      push('FAIL', 'Loopback TTFB (Cold)', `HTTP ${headCold.status} (${headCold.bytes} B)`);
    }
    const headWarm = await rangeFetch(url, 'bytes=0-65535');
    if (headWarm.status === 206 && headWarm.bytes === 65536 && headWarm.buf[1] === 0x5a) {
      push('PASS', 'Loopback TTFB (Warm)', `${headWarm.ttfbMs} ms (65536 B, HTTP 206)`);
    } else {
      push('FAIL', 'Loopback TTFB (Warm)', `HTTP ${headWarm.status} (${headWarm.bytes} B)`);
    }

    // 2. Seek médio (50%)
    const midStart = Math.floor(sizeBytes * 0.5);
    const midEnd = midStart + 65535;
    const mid = await rangeFetch(url, `bytes=${midStart}-${midEnd}`);
    const expectedMidByte = (midStart >>> 12) & 0xff;
    if (mid.status === 206 && mid.bytes === 65536 && mid.buf[0] === expectedMidByte) {
      push('PASS', 'Loopback Seek 50%', `${mid.ttfbMs} ms (offset=${midStart}, 65536 B, HTTP 206)`);
    } else {
      push('FAIL', 'Loopback Seek 50%', `HTTP ${mid.status} (${mid.bytes} B)`);
    }

    // 3. Tail-probe moov/Cues (últimos 512 KB)
    const tailStart = sizeBytes - 512 * 1024;
    const tail = await rangeFetch(url, `bytes=${tailStart}-${sizeBytes - 1}`);
    if (tail.status === 206 && tail.bytes === 512 * 1024) {
      push('PASS', 'Loopback Tail-Probe', `${tail.ttfbMs} ms (512 KB, HTTP 206)`);
    } else {
      push('FAIL', 'Loopback Tail-Probe', `HTTP ${tail.status} (${tail.bytes} B)`);
    }

    // 4. Throughput sustentado (leitura completa 4 MB)
    const full = await rangeFetch(url, `bytes=0-${sizeBytes - 1}`);
    const mbps = +((full.bytes / 1048576) / (full.totalMs / 1000)).toFixed(1);
    if (full.status === 206 && full.bytes === sizeBytes) {
      push('PASS', 'Loopback Throughput', `${mbps} MB/s (4.0 MB em ${full.totalMs} ms)`);
    } else {
      push('FAIL', 'Loopback Throughput', `HTTP ${full.status} (${full.bytes} B)`);
    }
  } finally {
    try { await new Promise((r) => server.close(r)); } catch (e) { console.warn('[qa:real:loopback] erro ao fechar servidor:', e && e.message ? e.message : e); }
    try { fs.rmSync(tmpFile, { force: true }); } catch (e) { console.warn('[qa:real:loopback] erro ao remover tmpFile:', e && e.message ? e.message : e); }
    const cleaned = !fs.existsSync(tmpFile);
    push(cleaned ? 'PASS' : 'FAIL', 'Loopback Limpeza', cleaned ? 'Ficheiro temporário removido (0 fugas)' : `Ficheiro não removido: ${redactPath(tmpFile)}`);
  }
}

async function main() {
  const cliOpts = parseCliArgs(process.argv.slice(2), process.env);
  const results = [];
  const push = (status, check, detail) => results.push({ status, check, detail });

  if (cliOpts.loopbackSeed) {
    await runLoopbackSeekBenchmark(results, push);
    printSummary(results, cliOpts.json);
    process.exit(results.some(r => r.status === 'FAIL') ? 1 : 0);
  }

  if (cliOpts.torrent) {
    const torrentIssues = await runTorrentRealQa(cliOpts, results, push);
    printSummary(results, cliOpts.json, torrentIssues);
    process.exit(results.some(r => r.status === 'FAIL') ? 1 : 0);
  }

  // 1. Verificar CSS --ms-hud-offset (independente da cache)
  try {
    const baseCssPath = path.join(ROOT, 'renderer', 'styles', 'base.css');
    const baseCss = fs.readFileSync(baseCssPath, 'utf8');
    const hasVar = baseCss.includes('--ms-hud-offset');
    const hasOld72 = /translateY\(-72px\)/.test(baseCss);
    if (hasVar && !hasOld72) {
      push('PASS', 'CSS HUD Offset', 'base.css usa var(--ms-hud-offset) sem translateY(-72px)');
    } else {
      push('FAIL', 'CSS HUD Offset', `hasVar=${hasVar}, hasOld72=${hasOld72}`);
    }
  } catch (e) {
    push('FAIL', 'CSS HUD Offset', `Erro ao ler base.css: ${e.message}`);
  }

  // 2. Verificar existência da cache real (skip limpo se ausente)
  const manifestPath = path.join(CACHE_DIR, 'cache-state.json');
  if (!fs.existsSync(CACHE_DIR) || !fs.existsSync(manifestPath)) {
    if (cliOpts.json) {
      push('INFO', 'Cache Real', `skip: cache real não encontrada em ${redactPath(CACHE_DIR)}`);
    } else {
      console.log(`[qa:real] skip: cache real não encontrada em ${redactPath(CACHE_DIR)}`);
    }
    printSummary(results, cliOpts.json);
    process.exit(results.some(r => r.status === 'FAIL') ? 1 : 0);
  }

  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    push('FAIL', 'Manifesto cache-state.json', `JSON inválido: ${e.message}`);
    printSummary(results, cliOpts.json);
    process.exit(1);
  }

  const allItems = Object.values((manifest && manifest.items) || {});
  const completedItems = allItems.filter(it => it && it.completed && it.localPath);
  push('INFO', 'Cache Real', `${allItems.length} itens no manifesto (${completedItems.length} completos) em ${redactPath(CACHE_DIR)}`);

  if (!completedItems.length) {
    push('INFO', 'Episódios Completos', 'Nenhum episódio 100% em disco para sondar');
    printSummary(results, cliOpts.json);
    process.exit(results.some(r => r.status === 'FAIL') ? 1 : 0);
  }

  // Limitar a 4 episódios mais recentes para manter o QA rápido no Intel 2019
  const sampleItems = [...completedItems]
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, 4);

  for (const item of sampleItems) {
    const label = String(item.name || path.basename(item.localPath || 'item')).slice(0, 52);
    const exists = fs.existsSync(item.localPath);
    if (!exists) {
      push('FAIL', `Ficheiro [${label}]`, `localPath em falta no disco`);
      continue;
    }
    const stat = fs.statSync(item.localPath);
    const ratio = item.length > 0 ? (stat.size / item.length) : 1;
    if (ratio >= 0.98) {
      push('PASS', `Integridade [${label}]`, `${(stat.size / 1048576).toFixed(1)} MB (${(ratio * 100).toFixed(1)}%)`);
    } else {
      push('FAIL', `Integridade [${label}]`, `Tamanho ${(ratio * 100).toFixed(1)}% (< 98%)`);
    }

    const hasRemux = Boolean(item.remuxMp4Path && fs.existsSync(item.remuxMp4Path) && fs.statSync(item.remuxMp4Path).size > 64 * 1024);
    if (item.remuxReady && !hasRemux) {
      push('FAIL', `Remux MP4 [${label}]`, 'remuxReady=true mas remuxMp4Path ausente/vazio');
    } else if (hasRemux) {
      const rStat = fs.statSync(item.remuxMp4Path);
      push('PASS', `Remux MP4 [${label}]`, `Pronto (${(rStat.size / 1048576).toFixed(1)} MB, remuxAudioIdx=${Number.isInteger(item.remuxAudioIdx) ? item.remuxAudioIdx : 'não gravado'}${item.remuxVideoTag ? `, tag=${item.remuxVideoTag}` : ''})`);
    } else {
      push('INFO', `Remux MP4 [${label}]`, item.remuxSkippedReason ? `Sem .remux.mp4 (adiado: ${item.remuxSkippedReason})` : 'Sem .remux.mp4 em disco');
    }

    // Probe real com ffmpeg-static
    const probe = await runFfmpegCollect(['-hide_banner', '-i', item.localPath], { timeoutMs: 12000 });
    const tracks = parseTracksFromStderr(probe.stderr || '');
    const pixMatch = (probe.stderr || '').match(/Video:[^\n]*,\s*(yuv[0-9a-zA-Z]+p(?:10le|12le)?)/i);
    const pixFmt = pixMatch ? pixMatch[1] : 'desconhecido';
    const audioDesc = (tracks.audio || []).map(a => `#${a.n}:${a.lang || 'und'}/${a.codec || '?'}/${a.ch || '?'}`).join(', ') || 'nenhuma';
    const pref = selectPreferredRemuxAudio(tracks);
    push('INFO', `Probe [${label}]`, `video=${tracks.video || '?'} (${pixFmt}) | tag=${tracks.videoTag || '?'} | dur=${Math.round(tracks.duration || 0)}s | audio=[${audioDesc}] | pref=#${pref.audioIdx}(${pref.lang || 'und'})`);

    if (/hevc|h265/i.test(tracks.video || '')) {
      const needsRetag = needsHevcHvc1Retag({ fileName: item.name, localPath: item.localPath, cachedTracks: tracks });
      if (tracks.videoTag === 'hvc1') {
        push('PASS', `HEVC hvc1 [${label}]`, `tag=hvc1 (${pixFmt}) — otimizado para descodificação HW Intel UHD 617`);
      } else if (tracks.videoTag === 'hev1' || needsRetag) {
        push('WARN', `HEVC hev1 [${label}]`, `tag=${tracks.videoTag || 'hev1'} (${pixFmt}) — candidato a re-tag lossless hvc1 para Intel UHD 617`);
      } else if (/10le/i.test(pixFmt)) {
        push('WARN', `HEVC 10-bit [${label}]`, `Pixel format ${pixFmt}, tag=${tracks.videoTag || '?'} (atenção a descodificação HW no Intel UHD 617)`);
      }
    }

    // Verificar dual-audio rus/eng com remuxAudioIdx errado ou ausente
    if ((tracks.audio || []).length > 1 && hasRemux) {
      const hasRus0 = tracks.audio[0] && /^(rus|ru)$/i.test(tracks.audio[0].lang || '');
      const hasEngAlt = tracks.audio.some((a, i) => i > 0 && /^(eng|en)$/i.test(a.lang || ''));
      if (hasRus0 && hasEngAlt && (!Number.isInteger(item.remuxAudioIdx) || item.remuxAudioIdx !== pref.audioIdx)) {
        push('WARN', `Dual-Audio Remux [${label}]`, `remuxAudioIdx=${item.remuxAudioIdx ?? 'ausente'} mas faixa eng preferida é #${pref.audioIdx} (será re-remuxado em segundo plano)`);
      } else if (Number.isInteger(item.remuxAudioIdx) && item.remuxAudioIdx === pref.audioIdx) {
        push('PASS', `Dual-Audio Remux [${label}]`, `remuxAudioIdx=#${item.remuxAudioIdx} alinhado com faixa preferida (${pref.lang || 'und'})`);
      }
    }

    // Energia real de áudio (RMS em memória s16le 8kHz mono, 5s a partir de t=60s ou t=0s)
    const targetForAudio = hasRemux ? item.remuxMp4Path : item.localPath;
    const mapAudio = hasRemux ? '0:a:0?' : `0:a:${pref.audioIdx}?`;
    const rmsStart = (tracks.duration || 0) > 70 ? 60 : 0;
    const rmsRes = await runFfmpegCollect([
      '-hide_banner', '-loglevel', 'error', '-threads', '1',
      '-ss', String(rmsStart), '-i', targetForAudio, '-t', '5',
      '-vn', '-map', mapAudio, '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'
    ], { collectStdout: true, timeoutMs: 15000 });
    const rms = computePcm16Rms(rmsRes.stdout);
    if (rms > 0.001) {
      push('PASS', `Energia Áudio [${label}]`, `RMS=${rms.toFixed(4)} (> 0.001, t=${rmsStart}s, ${rmsRes.ms}ms)`);
    } else {
      push('WARN', `Energia Áudio [${label}]`, `RMS=${rms.toFixed(5)} (silêncio ou áudio muito baixo em t=${rmsStart}s)`);
    }

    // TTFB real HTTP Range 206 em loopback read-only
    const ttfb = await testLoopbackRangeTtfb(hasRemux ? item.remuxMp4Path : item.localPath);
    if (ttfb.ok && ttfb.ttfbMs < 300) {
      push('PASS', `Range 206 TTFB [${label}]`, `${ttfb.ttfbMs} ms (${ttfb.bytes} B, HTTP ${ttfb.status})`);
    } else if (ttfb.ok) {
      push('WARN', `Range 206 TTFB [${label}]`, `${ttfb.ttfbMs} ms (>= 300 ms, HTTP ${ttfb.status})`);
    } else {
      push('FAIL', `Range 206 TTFB [${label}]`, `Falhou: ${ttfb.error || ('HTTP ' + ttfb.status)}`);
    }

    // silencedetect adaptativo rápido (FC -30dB -> mix -25dB + janela alternativa t=240s)
    const sdStart = (tracks.duration || 0) > 140 ? 90 : 0;
    const sdDur = (tracks.duration || 0) > 140 ? 45 : Math.min(20, Math.max(5, Math.floor(tracks.duration || 10)));
    const audioTrack = (tracks.audio && (tracks.audio[pref.audioIdx] || tracks.audio[0])) || null;
    const isSurround = /5\.1|7\.1|6\.1|quad|5\.0|side/i.test(audioTrack ? (audioTrack.ch || '') : '');
    const sdWin1 = await runAdaptiveSilencedetect(item.localPath, pref.audioIdx, isSurround, sdStart, sdDur);
    let sdDetail = `t=${sdStart}s: faixa=#${pref.audioIdx} | modo=${sdWin1.mode} | thr=${sdWin1.thresholdDb}dB | intervalos=${sdWin1.intervals.length} | ms=${sdWin1.ms}`;
    let bestCount = sdWin1.intervals.length;

    if (sdWin1.intervals.length < 2 && (tracks.duration || 0) > 300) {
      const altStart = 240;
      const sdWin2 = await runAdaptiveSilencedetect(item.localPath, pref.audioIdx, isSurround, altStart, 45);
      sdDetail += ` ; t=${altStart}s: modo=${sdWin2.mode} | thr=${sdWin2.thresholdDb}dB | intervalos=${sdWin2.intervals.length} | ms=${sdWin2.ms}`;
      bestCount = Math.max(bestCount, sdWin2.intervals.length);
    }

    if (bestCount >= 2) {
      push('PASS', `Silencedetect [${label}]`, sdDetail);
    } else {
      push('INFO', `Silencedetect [${label}]`, sdDetail);
    }
  }

  printSummary(results, cliOpts.json);
  const fails = results.filter(r => r.status === 'FAIL').length;
  process.exit(fails > 0 ? 1 : 0);
}

function printSummary(results, asJson = false, issues = []) {
  const c = (s) => results.filter(r => r.status === s).length;
  if (asJson) {
    const summary = { pass: c('PASS'), warn: c('WARN'), fail: c('FAIL'), info: c('INFO') };
    const cleanIssues = Array.isArray(issues)
      ? issues.map(iss => ({
          severity: iss && iss.severity ? String(iss.severity) : 'INFO',
          code: iss && iss.code ? String(iss.code) : 'UNKNOWN',
          message: redactPath((iss && iss.message ? String(iss.message) : '').replace(/magnet:\?[^\s"'<>]+/gi, (m) => redactMagnet(m)))
        }))
      : [];
    const payload = { summary, results, ...(cleanIssues.length ? { issues: cleanIssues } : {}) };
    console.log(JSON.stringify(payload));
    return payload;
  }
  console.log('\n=== MacStream QA Real (Read-Only) ===');
  for (const r of results) {
    console.log(`  [${r.status.padEnd(4)}] ${r.check}: ${r.detail}`);
  }
  console.log(`\nResumo qa:real: ${c('PASS')} PASS | ${c('WARN')} WARN | ${c('FAIL')} FAIL | ${c('INFO')} INFO\n`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error('[qa:real] erro fatal:', e && e.message ? e.message : e);
    process.exit(1);
  });
}

module.exports = {
  redactPath,
  redactMagnet,
  parseCliArgs,
  analyzeTorrentSamples,
  analyzeStopReport,
  runLoopbackSeekBenchmark,
  printSummary
};
