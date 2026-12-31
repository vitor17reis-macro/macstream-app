#!/usr/bin/env node
'use strict';

/**
 * MacStream — Harness de QA com Dados Reais (100% READ-ONLY)
 * Inspeciona ~/Library/Application Support/MacStream/episode-cache/ sem NUNCA escrever,
 * mover, renomear, truncar ou apagar qualquer ficheiro da cache real.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const { selectPreferredRemuxAudio, parseTracksFromStderr, parseSilencedetectToSpeech } = require(path.join(ROOT, 'engine.js'));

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
    if (p.stderr) p.stderr.on('data', (d) => { if (err.length < 131072) err += String(d); });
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

async function main() {
  const results = [];
  const push = (status, check, detail) => results.push({ status, check, detail });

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
    console.log(`[qa:real] skip: cache real não encontrada em ${redactPath(CACHE_DIR)}`);
    printSummary(results);
    process.exit(results.some(r => r.status === 'FAIL') ? 1 : 0);
  }

  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    push('FAIL', 'Manifesto cache-state.json', `JSON inválido: ${e.message}`);
    printSummary(results);
    process.exit(1);
  }

  const allItems = Object.values((manifest && manifest.items) || {});
  const completedItems = allItems.filter(it => it && it.completed && it.localPath);
  push('INFO', 'Cache Real', `${allItems.length} itens no manifesto (${completedItems.length} completos) em ${redactPath(CACHE_DIR)}`);

  if (!completedItems.length) {
    push('INFO', 'Episódios Completos', 'Nenhum episódio 100% em disco para sondar');
    printSummary(results);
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
      push('PASS', `Remux MP4 [${label}]`, `Pronto (${(rStat.size / 1048576).toFixed(1)} MB, remuxAudioIdx=${Number.isInteger(item.remuxAudioIdx) ? item.remuxAudioIdx : 'não gravado'})`);
    } else {
      push('INFO', `Remux MP4 [${label}]`, 'Sem .remux.mp4 em disco');
    }

    // Probe real com ffmpeg-static
    const probe = await runFfmpegCollect(['-hide_banner', '-i', item.localPath], { timeoutMs: 12000 });
    const tracks = parseTracksFromStderr(probe.stderr || '');
    const pixMatch = (probe.stderr || '').match(/Video:[^\n]*,\s*(yuv[0-9a-zA-Z]+p(?:10le|12le)?)/i);
    const pixFmt = pixMatch ? pixMatch[1] : 'desconhecido';
    const audioDesc = (tracks.audio || []).map(a => `#${a.n}:${a.lang || 'und'}/${a.codec || '?'}/${a.ch || '?'}`).join(', ') || 'nenhuma';
    const pref = selectPreferredRemuxAudio(tracks);
    push('INFO', `Probe [${label}]`, `video=${tracks.video || '?'} (${pixFmt}) | dur=${Math.round(tracks.duration || 0)}s | audio=[${audioDesc}] | pref=#${pref.audioIdx}(${pref.lang || 'und'})`);

    if (/10le/i.test(pixFmt) && /hevc|h265/i.test(tracks.video || '')) {
      push('WARN', `HEVC 10-bit [${label}]`, `Pixel format ${pixFmt} (atenção a descodificação HW no Intel UHD 617)`);
    }

    // Verificar dual-audio rus/eng com remuxAudioIdx errado ou ausente
    if ((tracks.audio || []).length > 1 && hasRemux) {
      const hasRus0 = tracks.audio[0] && /^(rus|ru)$/i.test(tracks.audio[0].lang || '');
      const hasEngAlt = tracks.audio.some((a, i) => i > 0 && /^(eng|en)$/i.test(a.lang || ''));
      if (hasRus0 && hasEngAlt && (!Number.isInteger(item.remuxAudioIdx) || item.remuxAudioIdx !== pref.audioIdx)) {
        push('WARN', `Dual-Audio Remux [${label}]`, `remuxAudioIdx=${item.remuxAudioIdx ?? 'ausente'} mas faixa eng preferida é #${pref.audioIdx} (será re-remuxado na v6.4)`);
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

    // silencedetect real na faixa preferida
    const sdStart = (tracks.duration || 0) > 140 ? 90 : 0;
    const sdDur = (tracks.duration || 0) > 140 ? 45 : Math.min(20, Math.max(5, Math.floor(tracks.duration || 10)));
    const sdRes = await runFfmpegCollect([
      '-hide_banner', '-nostats', '-loglevel', 'info', '-threads', '1', '-filter_threads', '1',
      '-ss', String(sdStart), '-i', item.localPath, '-t', String(sdDur),
      '-vn', '-map', `0:a:${pref.audioIdx}?`, '-af', 'highpass=f=300,lowpass=f=3400,silencedetect=n=-30dB:d=0.30', '-f', 'null', '-'
    ], { timeoutMs: 25000 });
    const speech = parseSilencedetectToSpeech(sdRes.stderr || '', sdStart, sdDur);
    if (speech.length >= 2) {
      push('PASS', `Silencedetect [${label}]`, `${speech.length} intervalos de fala na faixa #${pref.audioIdx} em ${sdRes.ms} ms`);
    } else {
      push('INFO', `Silencedetect [${label}]`, `${speech.length} intervalos em ${sdDur}s (faixa #${pref.audioIdx}, ${sdRes.ms} ms)`);
    }
  }

  printSummary(results);
  const fails = results.filter(r => r.status === 'FAIL').length;
  process.exit(fails > 0 ? 1 : 0);
}

function printSummary(results) {
  console.log('\n=== MacStream QA Real (Read-Only) ===');
  for (const r of results) {
    console.log(`  [${r.status.padEnd(4)}] ${r.check}: ${r.detail}`);
  }
  const c = (s) => results.filter(r => r.status === s).length;
  console.log(`\nResumo qa:real: ${c('PASS')} PASS | ${c('WARN')} WARN | ${c('FAIL')} FAIL | ${c('INFO')} INFO\n`);
}

main().catch((e) => {
  console.error('[qa:real] erro fatal:', e && e.message ? e.message : e);
  process.exit(1);
});
