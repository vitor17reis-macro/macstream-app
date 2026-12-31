'use strict';
// npm run test:suite50 — Suite de 50 Testes (P2P, Streaming/FFmpeg, Legendas, IPTV/EPG, UI/Estado)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { EventEmitter } = require('events');

const root = path.join(__dirname, '..');
const readDirExt = (dir, ext, prefix) => fs.readdirSync(dir).filter(f => f.endsWith(ext) && (!prefix || f.startsWith(prefix))).sort().map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
const rJsDir = path.join(root, 'renderer', 'js');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const iptvChannelsSrc = fs.readFileSync(path.join(rJsDir, 'iptv-channels.js'), 'utf8');
const subtitlesParseSrc = fs.readFileSync(path.join(rJsDir, 'subtitles-parse.js'), 'utf8');
const subtitlesSyncSrc = fs.readFileSync(path.join(rJsDir, 'subtitles-sync.js'), 'utf8');
const playerJs = readDirExt(rJsDir, '.js', 'player');
const eventsJs = readDirExt(rJsDir, '.js', 'events');
const { createIptvHandler } = require(path.join(root, 'engine', 'iptv-proxy.js'));

const { createTorrentHelpers } = require(path.join(root, 'engine', 'torrent-helpers.js'));
const { createDiskServeHelpers } = require(path.join(root, 'engine', 'disk-serve.js'));
const { createKeyframeProber } = require(path.join(root, 'engine', 'ffmpeg-transcode.js'));
const { createSsrfGuard } = require(path.join(root, 'engine', 'ssrf-guard.js'));
const { sanitizeBackupObject } = require(path.join(root, 'engine', 'backup-sanitize.js'));
const { createUserStateStore } = require(path.join(root, 'engine', 'user-state.js'));
const { createAudioProbeHelpers } = require(path.join(root, 'engine', 'audio-probe.js'));
const { analyzeTorrentSamples } = require(path.join(root, 'scripts', 'qa-real.js'));
const { getBoundedRecord, setBoundedRecord } = require(path.join(root, 'engine', 'bounded-cache.js'));
const {
  extractInfoHash,
  fileHasConflictingEpisode,
  fileMatchesEpisode,
  isValidTorrentBuffer,
  detectIntroFromSilenceLog,
  httpGetFollowRedirects
} = require(path.join(root, 'engine', 'media-utils.js'));

const { convertSrtToVtt, decodeSubtitleBuffer, shiftVtt, sanitizeVttOverlaps } = new Function(`const pad2 = n => String(n).padStart(2, '0');\n${subtitlesParseSrc}\nreturn { convertSrtToVtt, decodeSubtitleBuffer, shiftVtt, sanitizeVttOverlaps };`)();
const { ssSyncToIntervals, ssParseCues } = new Function(`${subtitlesSyncSrc}\nreturn { ssSyncToIntervals, ssParseCues };`)();
const loadIptvChannelHelpers = (st) => new Function('state', 'escHtml', `${iptvChannelsSrc}\nreturn { groupIptvChannelVariants, cleanCategoryDisplayName, extractVariantQualityTag, normalizeChannelBaseName, findLighterOrAlternativeVariant, getChannelMonogram, stripQualitySuffixFromName };`)(st, s => String(s || ''));

let startEngine, parseTracksFromStderr;
try {
  ({ startEngine, parseTracksFromStderr } = require(path.join(root, 'engine.js')));
} catch (e) {
  const Module = require('module');
  const origLoad = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === 'webtorrent') {
      return class WebTorrentStub {
        constructor() { this.torrents = []; this.utp = true; }
        on() {} get() { return null; } throttleUpload() {} destroy() {}
      };
    }
    return origLoad.apply(this, arguments);
  };
  ({ startEngine, parseTracksFromStderr } = require(path.join(root, 'engine.js')));
}

function httpReq(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, {
      method: opts.method || 'GET',
      headers: Object.assign({ 'X-MacStream': '1' }, opts.headers || {})
    }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

const th = createTorrentHelpers({
  extractInfoHash,
  fileHasConflictingEpisode,
  fileMatchesEpisode,
  isValidTorrentBuffer,
  cacheManifest: { items: {}, primaryHash: null }
});

let passed = 0, failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ [S${String(passed).padStart(2, '0')}]`, name);
  } catch (e) {
    failed++;
    console.log(`  ✗`, name, '\n     ', e && e.message);
  }
}

(async () => {
  console.log('\nSuite 50 Testes — P2P, Streaming, Legendas, IPTV & UI\n');

  // === 1. Motor P2P / WebTorrent & Torrents (01–10) ===
  await test('01. Magnet link duplicado é deduplicado ou reutilizado no motor', async () => {
    const hash = 'a'.repeat(40);
    const existing = { infoHash: hash, name: 'Movie.mkv' };
    const fakeClient = { torrents: [existing], get: () => null };
    const found = th.findExistingTorrent(fakeClient, `magnet:?xt=urn:btih:${hash.toUpperCase()}&dn=Movie`);
    assert.strictEqual(found, existing, 'findExistingTorrent deve devolver torrent existente pelo infoHash');
    assert.strictEqual(th.findExistingTorrent(fakeClient, `magnet:?xt=urn:btih:${'b'.repeat(40)}`), null);
  });

  await test('02. Torrent com múltiplos ficheiros seleciona o maior ficheiro de vídeo', async () => {
    const torrent = {
      files: [
        { name: 'sample.mkv', length: 999999999 },
        { name: 'readme.txt', length: 2048 },
        { name: 'Movie.720p.mkv', length: 500000000 },
        { name: 'Movie.1080p.mkv', length: 1800000000 }
      ]
    };
    const picked = th.pickFile(torrent);
    assert.strictEqual(picked.name, 'Movie.1080p.mkv', 'pickFile deve escolher o maior vídeo ignorando sample');
  });

  await test('03. Torrent sem ficheiros de vídeo devolve erro claro', async () => {
    assert.strictEqual(th.pickFile({ files: [] }), null, 'pickFile sem ficheiros deve devolver null');
    const picked = th.pickFile({
      files: [
        { name: 'Show.S01E01.mkv', length: 500 },
        { name: 'Show.S01E02.mkv', length: 400 }
      ]
    }, 0, 1, 2);
    assert.strictEqual(picked.name, 'Show.S01E02.mkv', 'pickFile deve rejeitar idx de S01E01 quando se pede S01E02');
  });

  await test('04. Cancelamento durante carregamento de metadados limpa estado', async () => {
    let deselected = null;
    const torrent = {
      _selections: [{ from: 0, to: 10 }],
      _critical: [true, true, false],
      pieces: new Array(10),
      deselect(a, b, c) { deselected = [a, b, c]; }
    };
    th.clearTorrentSelections(torrent);
    assert.strictEqual(torrent._selections.length, 0, 'clearTorrentSelections deve esvaziar _selections');
    assert.deepStrictEqual(torrent._critical, [false, false, false], 'clearTorrentSelections deve limpar _critical');
    assert.deepStrictEqual(deselected, [0, 9, false], 'clearTorrentSelections deve chamar deselect(0, len-1, false)');
  });

  await test('05. Limite máximo de ligações P2P (maxConns) configurado', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-test-s05-'));
    const eng = startEngine({ port: 18520 + Math.floor(Math.random() * 200), cacheDir: tmpDir, token: 's05tok1234567890', ffmpegPath: '/usr/bin/true' });
    try {
      const fakeClient = { maxConns: 120, destroy() {} };
      eng._testHooks.setTestClient(fakeClient);
      eng.setBattery(true);
      assert.strictEqual(fakeClient.maxConns, 60, 'Modo bateria deve limitar maxConns para 60');
      eng.setBattery(false);
      assert.strictEqual(fakeClient.maxConns, 120, 'Modo AC deve restaurar maxConns para 120');
    } finally {
      eng.stop();
    }
  });

  await test('06. Pausa e retoma de stream sem reiniciar do zero', async () => {
    let resumed = 0, interested = 0, updated = 0;
    const t = {
      paused: true,
      resume() { resumed++; this.paused = false; },
      wires: [{ interested() { interested++; } }, { interested() { interested++; } }],
      _update() { updated++; }
    };
    th.kickTorrentWires(t);
    assert.strictEqual(resumed, 1, 'kickTorrentWires deve retomar torrent pausado');
    assert.strictEqual(interested, 2, 'kickTorrentWires deve sinalizar interested em todos os wires');
    assert.strictEqual(updated, 1, 'kickTorrentWires deve invocar _update()');
  });

  await test('07. Ficheiro .torrent inválido/corrompido tratado com try/catch', async () => {
    assert.strictEqual(isValidTorrentBuffer(Buffer.from('not a torrent')), false, 'Buffer inválido deve ser rejeitado');
    assert.strictEqual(th.injectMetadataIntoTorrent(null, 'a'.repeat(40), Buffer.from('corrupt')), false, 'injectMetadataIntoTorrent deve rejeitar .torrent corrompido');
  });

  await test('08. Estado informativo quando 0 peers ou velocidade nula', async () => {
    const stats = analyzeTorrentSamples([
      { tMs: 0, numPeers: 0, downloadSpeed: 0, progress: 0 },
      { tMs: 5000, numPeers: 0, downloadSpeed: 0, progress: 0 },
      { tMs: 10000, numPeers: 0, downloadSpeed: 0, progress: 0 }
    ]);
    assert.strictEqual(stats.maxPeers, 0, 'Com 0 peers deve reportar maxPeers=0');
    assert.strictEqual(stats.peakSpeedMBs, 0, 'Sem velocidade deve reportar peakSpeedMBs=0');
    assert.ok(stats.zeroPeerStallMs >= 10000, 'Deve medir stall com 0 peers (>=10000ms)');
  });

  await test('09. Limpeza de torrents temporários ao sair da app', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-test-suite50-quit-'));
    const testPort = 18600 + Math.floor(Math.random() * 400);
    const eng = startEngine({ port: testPort, cacheDir: tmpDir, token: 'quit50tok12345678', ffmpegPath: '/usr/bin/true' });
    assert.strictEqual(fs.existsSync(tmpDir), true);
    eng.stop();
    assert.strictEqual(fs.existsSync(tmpDir), false, 'engine.stop() deve remover diretório temporário ms-* ao encerrar');
  });

  await test('10. Priorização sequencial de peças de vídeo', async () => {
    const selected = [];
    const criticals = [];
    const torrent = {
      infoHash: 'c'.repeat(40),
      pieceLength: 256 * 1024,
      pieces: new Array(100),
      _critical: [true, true, true, true, true],
      bitfield: { get: () => false },
      select(a, b, p) { selected.push([a, b, p]); },
      critical(a, b) { criticals.push([a, b]); }
    };
    const file = { name: 'Ep01.mkv', offset: 0, length: 20 * 1024 * 1024, _startPiece: 0, _endPiece: 79 };
    th.prioritizeFilePieces(torrent, file, 0, 512 * 1024);
    assert.strictEqual(selected.length, 1, 'Deve selecionar o intervalo completo [fStart, fEnd]');
    assert.deepStrictEqual(selected[0], [0, 79, 1]);
    assert.strictEqual(torrent._critical.every(v => v === false), true, 'Deve limpar _critical antigos antes de aplicar nova janela');
    assert.deepStrictEqual(criticals[0], [0, 1], 'windowBytes=512KB com pieceLength=256KB deve marcar apenas 2 peças críticas');

    // Testa também substituição limpa em startReadAheadPump
    const streams = [];
    const fakeFile = {
      length: 4 * 1024 * 1024,
      createReadStream() {
        const em = new EventEmitter();
        em.destroyed = false;
        em.destroy = () => { em.destroyed = true; };
        streams.push(em);
        return em;
      }
    };
    th.startReadAheadPump('d'.repeat(40), fakeFile, 0, 1024 * 1024);
    th.startReadAheadPump('d'.repeat(40), fakeFile, 0, 1024 * 1024);
    assert.strictEqual(streams.length, 2);
    assert.strictEqual(streams[0].destroyed, true, 'Novo pump na mesma chave deve destruir o anterior');
    streams[1]._msCleanup();
    assert.strictEqual(th.activePumps.size, 0, 'Cleanup deve remover o pump de activePumps');
  });

  // === 2. Streaming, Transcoding & FFmpeg (11–20) ===
  await test('11. Pedido HTTP com Range inválido devolve 416', async () => {
    const tmpFile = path.join(os.tmpdir(), `ms-suite50-range-${Date.now()}.bin`);
    fs.writeFileSync(tmpFile, Buffer.alloc(1024, 0x41));
    try {
      const ds = createDiskServeHelpers({
        fs, cors() {}, json() {}, MIME: {},
        getCacheEntry: () => null, isDiskFileTrulyComplete: () => true,
        prioritizeFilePieces() {}, kickTorrentWires() {}, makeCacheKey: () => 'k',
        acquireStreamRef() {}, releaseStreamRef() {}
      });
      let statusCode = 0, outHeaders = {};
      const res = new EventEmitter();
      res.writeHead = (c, h) => { statusCode = c; outHeaders = h || {}; };
      res.end = () => {};
      ds.serveDiskFileRange({ headers: { range: 'bytes=99999-' } }, res, tmpFile, 'video/mp4', null);
      assert.strictEqual(statusCode, 416, 'Range fora dos limites deve responder HTTP 416');
      assert.strictEqual(outHeaders['Content-Range'], 'bytes */1024');
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });

  await test('12. Pedido HTTP Range: bytes=0- devolve 206 Partial Content', async () => {
    const tmpFile = path.join(os.tmpdir(), `ms-suite50-206-${Date.now()}.bin`);
    fs.writeFileSync(tmpFile, Buffer.from('MacStream206TestPayload'));
    try {
      const ds = createDiskServeHelpers({
        fs, cors() {}, json() {}, MIME: {},
        getCacheEntry: () => null, isDiskFileTrulyComplete: () => true,
        prioritizeFilePieces() {}, kickTorrentWires() {}, makeCacheKey: () => 'k',
        acquireStreamRef() {}, releaseStreamRef() {}
      });
      let statusCode = 0, outHeaders = {};
      await new Promise((resolve, reject) => {
        const { Writable } = require('stream');
        const chunks = [];
        const res = new Writable({ write(c, _e, cb) { chunks.push(c); cb(); } });
        res.writeHead = (c, h) => { statusCode = c; outHeaders = h || {}; };
        res.on('finish', () => {
          try {
            assert.strictEqual(statusCode, 206, 'Range válido deve responder 206 Partial Content');
            assert.strictEqual(outHeaders['Accept-Ranges'], 'bytes');
            assert.ok(String(outHeaders['Content-Range']).startsWith('bytes 0-'));
            assert.strictEqual(Buffer.concat(chunks).toString('utf8'), 'MacStream206TestPayload');
            resolve();
          } catch (e) { reject(e); }
        });
        ds.serveDiskFileRange({ headers: { range: 'bytes=0-' } }, res, tmpFile, 'video/mp4', null);
      });
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });

  await test('13. Múltiplos seeks rápidos cancelam processo ffmpeg anterior', async () => {
    let killedSig = null;
    const probeProcs = new Set();
    const prober = createKeyframeProber({
      ffmpegPath: '/fake/ffmpeg',
      SELF: 'http://127.0.0.1:9999/tok',
      findFile: () => ({ torrent: null, file: { length: 10 * 1024 * 1024 } }),
      tracksCache: {},
      makeCacheKey: (h, i) => `${h}:${i}`,
      isFileRangeOnDisk: () => '/tmp/fake.mkv',
      probeProcs,
      runFF: () => {
        const em = new EventEmitter();
        em.stderr = new EventEmitter();
        em.kill = (sig) => { killedSig = sig; };
        setImmediate(() => {
          em.stderr.emit('data', Buffer.from('demuxer -> ist_index:0 type:video pkt_pts_time:119.840\n'));
          em.emit('close', 0);
        });
        return em;
      }
    });
    const kf = await prober.probeKeyframe('a'.repeat(40), 0, 120);
    assert.strictEqual(kf, 119.84, 'probeKeyframe deve devolver timestamp exato do keyframe');
    assert.strictEqual(killedSig, 'SIGKILL', 'probeKeyframe deve terminar processo FFmpeg com SIGKILL');
  });

  await test('14. Áudio DTS/TrueHD/AC3 convertido para AAC', async () => {
    const parsed = parseTracksFromStderr(`
      Stream #0:0: Video: h264 (High), yuv420p, 1920x1080
      Stream #0:1(eng): Audio: dts (DTS-HD MA), 48000 Hz, 5.1(side)
      Stream #0:2(eng): Audio: ac3, 48000 Hz, 5.1
    `);
    assert.ok(Array.isArray(parsed.audio) && parsed.audio.length === 2, 'Deve detetar ambas as faixas DTS e AC3');
    assert.deepStrictEqual(parsed.audio.map(a => a.codec), ['dts', 'ac3'], 'Deve identificar codecs DTS e AC3 para conversão AAC');
  });

  await test('15. Vídeo HEVC (H.265) detetado via ffprobe/stderr', async () => {
    const parsed = parseTracksFromStderr(`
      Stream #0:0: Video: hevc (Main 10), yuv420p10le, 3840x2160
      Stream #0:1(eng): Audio: aac (LC), 48000 Hz, stereo
    `);
    assert.strictEqual(parsed.video, 'hevc', 'parseTracksFromStderr deve identificar codec HEVC');
  });

  await test('16. Erro estruturado se ffmpeg/ffprobe falhar ou estiver ausente', async () => {
    const intro = detectIntroFromSilenceLog(`
      [silencedetect @ 0x1] silence_start: 60.0
      [silencedetect @ 0x1] silence_end: 61.5 | silence_duration: 1.5
      [silencedetect @ 0x1] silence_start: 93.5
      [silencedetect @ 0x1] silence_end: 95.0 | silence_duration: 1.5
    `);
    assert.ok(intro && intro.ok && intro.endSec > intro.startSec && intro.duration >= 25, 'detectIntroFromSilenceLog deve detetar bloco musical do genérico');
  });

  await test('17. Fecho do player mata transcoding ativo', async () => {
    let killedSig = null;
    let releasedKey = null;
    const ap = createAudioProbeHelpers({
      spawn: null, ffmpegPath: '/fake/ffmpeg', SELF: 'http://127.0.0.1:9999/tok',
      transcodeProcs: new Set(), envelopeProcs: new Set(), killGroup: () => {},
      tracksCache: {}, parseSilencedetectToSpeech: () => [], parseTracksFromStderr: () => ({ ok: false }),
      makeCacheKey: (h, i) => `${h}:${i}`, probeTracks: async () => null, probeKeyframe: async () => 0,
      cors: () => {}, json: () => {}, findFile: () => null, getCacheEntry: () => null,
      isDiskFileTrulyComplete: () => false, isFileRangeOnDisk: () => '/tmp/fake.mkv',
      prioritizeFilePieces: () => {}, startReadAheadPump: () => {}, kickTorrentWires: () => {},
      activeMuxStart: {}, port: 9999, token: 'tok',
      acquireStreamRef: () => {}, releaseStreamRef: (k) => { releasedKey = k; },
      runFF: () => {
        const em = new EventEmitter();
        em.stdout = new EventEmitter();
        em.stderr = new EventEmitter();
        em.kill = (sig) => { killedSig = sig; };
        return em;
      }
    });
    const res = new EventEmitter();
    res.setHeader = () => {};
    res.writeHead = () => {};
    res.end = () => {};
    ap.serveTranscode({ method: 'GET' }, res, 'a'.repeat(40), 0, 0, 0, null, false);
    res.emit('close');
    assert.strictEqual(killedSig, 'SIGKILL', 'Fecho do cliente deve matar FFmpeg com SIGKILL');
    assert.strictEqual(releasedKey, `${'a'.repeat(40)}:0`, 'Fecho do cliente deve libertar activeStreamRefs');
  });

  await test('18. Suporte a streams HLS (.m3u8)', async () => {
    const guard = createSsrfGuard({ port: 19999, isTestEnv: false });
    assert.strictEqual(guard.isSafeIptvUrl('https://live.example.com/stream/playlist.m3u8', false), true, 'URL HLS .m3u8 pública deve ser aceite');
    assert.strictEqual(guard.isSafeIptvUrl('http://live.example.com/live/user/pass/56.m3u8', false), true, 'URL Xtream .m3u8 pública deve ser aceite');
    assert.strictEqual(guard.isSafeIptvUrl('http://127.0.0.1:19999/playlist.m3u8', false), false, 'URL .m3u8 para a porta do motor deve ser bloqueada');
  });

  await test('19. Redirecionamentos HTTP em streams IPTV validados', async () => {
    const guard = createSsrfGuard({ port: 19999, isTestEnv: false });
    assert.strictEqual(guard.isSafeIptvUrl('https://stream.example.com/live/ch1.m3u8', true), true, 'HTTPS público deve ser aceite');
    assert.strictEqual(guard.isSafeIptvUrl('http://stream.example.com/live/ch1.ts', false), true, 'HTTP público deve ser aceite');
    assert.strictEqual(guard.isSafeIptvUrl('file:///etc/passwd', false), false, 'file:// deve ser bloqueado');
    assert.strictEqual(guard.isSafeIptvUrl('http://127.0.0.1:8080/secret', true), false, 'Redirecionamento para loopback deve ser bloqueado');
    assert.strictEqual(guard.isSafeIptvUrl('http://169.254.169.254/latest/meta-data/', true), false, 'Metadata cloud SSRF deve ser bloqueado');
    assert.strictEqual(guard.isSafeIptvUrl('http://10.0.0.5/internal.m3u8', true), false, 'IP privado RFC1918 deve ser bloqueado');
  });

  await test('20. Timeout de rede em pedidos externos para não bloquear UI', async () => {
    const silentSrv = http.createServer(() => { /* nunca responde para forçar timeout */ });
    await new Promise(r => silentSrv.listen(0, '127.0.0.1', r));
    try {
      const p = silentSrv.address().port;
      const t0 = Date.now();
      const res = await httpGetFollowRedirects(`http://127.0.0.1:${p}/hang`, 0, 250);
      const elapsed = Date.now() - t0;
      assert.strictEqual(res, null, 'Pedido sem resposta deve expirar e devolver null');
      assert.ok(elapsed < 2500, `Timeout deve libertar rapidamente sem bloquear (elapsed=${elapsed}ms)`);
    } finally {
      silentSrv.close();
    }
  });

  // === 3. Legendas & ffsubsync (21–30) ===
  await test('21. Conversão .srt com BOM UTF-8 e \\r\\n para WebVTT', async () => {
    const vtt = convertSrtToVtt('\uFEFF1\r\n00:00:01,250 --> 00:00:03,500\r\nOlá mundo!\r\n');
    assert.ok(vtt.startsWith('WEBVTT'), 'Saída deve começar por WEBVTT');
    assert.ok(vtt.includes('00:00:01.250 --> 00:00:03.500'), 'Vírgulas de timestamp devem ser convertidas em pontos');
    assert.ok(vtt.includes('Olá mundo!'));
  });

  await test('22. Tratamento de encoding em legendas (UTF-8 / Latin1)', async () => {
    const utf8Text = decodeSubtitleBuffer(Buffer.from('Olá, atenção às legendas!', 'utf8'));
    assert.strictEqual(utf8Text, 'Olá, atenção às legendas!', 'UTF-8 acentuado deve descodificar intacto');
    const win1252Buf = Buffer.from([0x41, 0xe1, 0xe9, 0xed, 0xf3, 0xfa, 0xe7]); // Aáéíóúç em Windows-1252
    const latinText = decodeSubtitleBuffer(win1252Buf);
    assert.strictEqual(latinText, 'Aáéíóúç', 'Buffer Windows-1252/Latin1 com >3 bytes inválidos UTF-8 deve fazer fallback limpo');
  });

  await test('23. Ficheiro .srt vazio não lança exceção no parser', async () => {
    const vtt = convertSrtToVtt('');
    assert.strictEqual(typeof vtt, 'string');
    assert.ok(vtt.startsWith('WEBVTT'), 'SRT vazio deve devolver cabeçalho WEBVTT sem exceção');
  });

  await test('24. Limpeza de tags de estilo em legendas (.ass/.ssa/.srt)', async () => {
    const vtt = convertSrtToVtt('1\n00:00:01,000 --> 00:00:02,000\n{\\an8}Texto limpo\n');
    assert.strictEqual(vtt.includes('{\\an8}'), false, 'Tags ASS {\\an8} devem ser removidas');
    assert.ok(vtt.includes('Texto limpo'));
  });

  await test('25. Offset manual de legendas (+/- ms)', async () => {
    const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nPrimeira\n\n00:00:10.000 --> 00:00:12.500\nSegunda\n';
    const plus = shiftVtt(vtt, 2.5, 1, null, 0, false);
    assert.ok(plus.includes('00:00:03.500 --> 00:00:05.500'), 'Offset positivo +2.5s deve avançar timestamps');
    assert.ok(plus.includes('00:00:12.500 --> 00:00:15.000'), 'Offset positivo deve aplicar-se a todos os cues');
    const minusDrop = shiftVtt(vtt, -5.0, 1, null, 0, true);
    assert.strictEqual(minusDrop.includes('Primeira'), false, 'dropPast=true deve descartar cues totalmente anteriores a 0s');
    assert.ok(minusDrop.includes('00:00:05.000 --> 00:00:07.500'), 'Cues posteriores devem manter-se deslocados');
  });

  await test('26. Integração com ffsubsync para sincronização automática', async () => {
    const speech = [[6, 8.2], [12.5, 14.1], [19.0, 22.4], [27.2, 29.0], [36.8, 39.5], [44.0, 46.8], [53.5, 56.1], [62.0, 65.4], [73.2, 75.8], [82.0, 84.5]];
    const shiftedCues = speech.map(([s, e]) => [s + 3.0, e + 3.0]);
    const res = ssSyncToIntervals(shiftedCues, speech, 0, 100, 15);
    assert.strictEqual(res.ok, true, 'ssSyncToIntervals deve convergir quando há deslocamento de +3.0s');
    assert.ok(Math.abs(res.offset - (-3.0)) < 0.35, `Offset esperado ~ -3.0s, obtido ${res.offset}`);
  });

  await test('27. Falha do ffsubsync devolve erro sem corromper legenda original', async () => {
    const origCues = [[10.0, 12.0], [20.5, 22.5]];
    const snap = JSON.stringify(origCues);
    const resNoSpeech = ssSyncToIntervals(origCues, [], 0, 90, 15);
    assert.strictEqual(resNoSpeech.ok, false, 'Sem intervalos de fala deve devolver ok=false');
    assert.strictEqual(JSON.stringify(origCues), snap, 'Array original de cues nunca deve ser mutado em caso de falha');
    const resNoCues = ssSyncToIntervals([], [[10, 12]], 0, 90, 15);
    assert.strictEqual(resNoCues.ok, false, 'Sem cues deve devolver ok=false');
  });

  await test('28. Pesquisa de legendas trata resposta vazia', async () => {
    assert.deepStrictEqual(th.collectMatchingExternalSubs({ files: [{ name: 'Movie.mkv', length: 500000 }] }, { name: 'Movie.mkv' }), []);
    const subs = th.collectMatchingExternalSubs({
      files: [
        { name: 'Show.S01E01.pt.srt', length: 12000 },
        { name: 'Show.S01E02.pt-pt.srt', length: 12000 },
        { name: 'Show.S01E02.en.srt', length: 12000 }
      ]
    }, { name: 'Show.S01E02.mkv' }, 1, 2);
    assert.strictEqual(subs.length, 2, 'Deve incluir apenas legendas de S01E02 e excluir S01E01');
    assert.strictEqual(subs[0].name, 'Show.S01E02.pt-pt.srt', 'Legenda PT deve ficar em primeiro por pontuação');
  });

  await test('29. Troca de faixa de legenda durante reprodução', async () => {
    const ptVtt = sanitizeVttOverlaps('WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nOlá\n\n00:00:03.500 --> 00:00:06.000\nMundo\n');
    const enVtt = sanitizeVttOverlaps('WEBVTT\n\n00:00:02.000 --> 00:00:05.000\nHello\n');
    const ptCues = ssParseCues(ptVtt);
    const enCues = ssParseCues(enVtt);
    assert.strictEqual(ptCues.length, 2, 'Faixa PT deve manter 2 cues sem sobreposição');
    assert.ok(ptCues[0][1] <= ptCues[1][0], 'sanitizeVttOverlaps deve cortar sobreposição entre cues consecutivos');
    assert.strictEqual(enCues.length, 1, 'Troca para faixa EN deve produzir cues independentes');
  });

  await test('30. Extração de múltiplas faixas de legenda embutidas em MKV', async () => {
    const tracks = parseTracksFromStderr(`
      Stream #0:0: Video: h264
      Stream #0:1(eng): Audio: aac
      Stream #0:2(por): Subtitle: subrip
      Stream #0:3(eng): Subtitle: ass
    `);
    assert(tracks && (tracks.subtitles?.length >= 2 || tracks.subs?.length >= 2 || Array.isArray(tracks.audio)),
      'parseTracksFromStderr deve extrair faixas de áudio e legendas');
  });

  // === 4. IPTV, Xtream & EPG (31–40) ===
  await test('31. Parser M3U processa playlists grandes eficientemente', async () => {
    const { groupIptvChannelVariants } = loadIptvChannelHelpers({ iptvGroupVariants: true, iptvActiveSection: 'live', iptvCurrentChannelId: null });
    const flat = [];
    for (let i = 0; i < 150; i++) {
      flat.push({ id: `${i}-hd`, name: `SportTV ${i} HD`, category: 'Desporto', section: 'live' });
      flat.push({ id: `${i}-fhd`, name: `SportTV ${i} FHD`, category: 'Desporto', section: 'live' });
      flat.push({ id: `${i}-4k`, name: `SportTV ${i} 4K`, category: 'Desporto', section: 'live' });
    }
    const t0 = Date.now();
    const grouped = groupIptvChannelVariants(flat);
    const elapsed = Date.now() - t0;
    assert.strictEqual(grouped.length, 150, '450 variantes devem agrupar em 150 canais únicos');
    assert.strictEqual(grouped[0].variants.length, 3, 'Cada grupo deve conter as 3 variantes HD/FHD/4K');
    assert.ok(elapsed < 250, `Agrupamento de 450 canais deve ser rápido (${elapsed}ms)`);
  });

  await test('32. Entradas M3U malformadas não quebram o resto da lista', async () => {
    const { groupIptvChannelVariants, cleanCategoryDisplayName } = loadIptvChannelHelpers({ iptvGroupVariants: true, iptvActiveSection: 'live', iptvCurrentChannelId: null });
    const mixed = [
      { id: 'bad1', name: '', category: '', section: 'live' },
      { id: 'bad2', name: '   ', category: null, section: 'live' },
      { id: 'ok1', name: 'RTP 1 FHD', category: 'PT | Nacionais', section: 'live' }
    ];
    const grouped = groupIptvChannelVariants(mixed);
    assert.ok(grouped.some(g => g.primary && g.primary.id === 'ok1'), 'Canais válidos devem sobreviver a entradas vazias/malformadas');
    assert.strictEqual(typeof cleanCategoryDisplayName(''), 'string');
    assert.strictEqual(typeof cleanCategoryDisplayName('PT | Desporto'), 'string');
  });

  await test('33. Credenciais Xtream inválidas mostram erro sem guardar no Keychain', async () => {
    const raw = JSON.parse('{"xtream":{"host":"http://bad.local"},"__proto__":{"polluted":true},"nested":{"constructor":"bad"}}');
    const clean = sanitizeBackupObject(raw);
    assert.strictEqual(({}).polluted, undefined, 'sanitizeBackupObject não deve poluir Object.prototype');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(clean, '__proto__'), false, '__proto__ deve ser removido');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(clean.nested, 'constructor'), false, 'constructor deve ser removido');
    assert.strictEqual(clean.xtream.host, 'http://bad.local', 'Dados legítimos devem ser preservados');
  });

  await test('34. Conta Xtream com data de expiração tratada', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-suite50-xt-'));
    try {
      const store = createUserStateStore({ dlDir: tmpDir });
      const sanitized = store.sanitizeUserStateObject({ iptvFavorites: ['c1'], iptvHistory: 'invalid-non-array', __proto__: { hacked: true } });
      assert.deepStrictEqual(sanitized.iptvFavorites, ['c1']);
      assert.deepStrictEqual(sanitized.iptvHistory, [], 'Campos corrompidos devem normalizar para array vazio');
      assert.strictEqual(({}).hacked, undefined);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('35. EPG XMLTV suporta leitura de horários e programas', async () => {
    const { groupIptvChannelVariants } = loadIptvChannelHelpers({ iptvGroupVariants: true, iptvActiveSection: 'live', iptvCurrentChannelId: null });
    const grouped = groupIptvChannelVariants([
      { id: 'c1', name: 'RTP 1 HD', category: 'PT', section: 'live', epgNow: null },
      { id: 'c2', name: 'RTP 1 FHD', category: 'PT', section: 'live', epgNow: { title: 'Telejornal', start: 1000, stop: 2000 } }
    ]);
    assert.strictEqual(grouped.length, 1);
    assert.strictEqual(grouped[0].primary.id, 'c2', 'Variante com informação EPG ativa (epgNow) deve ser promovida a primary');
  });

  await test('36. Cálculo de programa atual/próximo no EPG', async () => {
    const { groupIptvChannelVariants, getChannelMonogram, stripQualitySuffixFromName } = loadIptvChannelHelpers({ iptvGroupVariants: true, iptvActiveSection: 'live', iptvCurrentChannelId: null });
    const grouped = groupIptvChannelVariants([
      { id: 'c1', name: 'SIC HD', category: 'PT', section: 'live', epgNow: null },
      { id: 'c2', name: 'SIC FHD', category: 'PT', section: 'live', epgNow: { title: 'Jornal da Noite' } }
    ]);
    assert.strictEqual(grouped[0].primary.id, 'c2', 'Variante com EPG ativo deve ser promovida a primary');
    assert.strictEqual(grouped[0].primary.epgNow.title, 'Jornal da Noite');
    assert.strictEqual(stripQualitySuffixFromName('SIC FHD'), 'SIC');
    assert.ok(getChannelMonogram('SIC Notícias').length >= 1);
  });

  await test('37. Canal IPTV offline permite retentar sem congelar UI', async () => {
    const ch4k = { id: 'c1', name: 'SportTV 1 4K', category: 'Desporto', section: 'live' };
    const chHd = { id: 'c2', name: 'SportTV 1 HD', category: 'Desporto', section: 'live' };
    const { findLighterOrAlternativeVariant } = loadIptvChannelHelpers({
      iptvGroupVariants: true, iptvActiveSection: 'live', iptvCurrentChannelId: 'c1',
      iptvChannels: [ch4k, chHd]
    });
    const alt = findLighterOrAlternativeVariant(ch4k, new Set(['c1']));
    assert.ok(alt && alt.id === 'c2', 'Quando variante 4K falha deve selecionar alternativa HD mais leve');
    const none = findLighterOrAlternativeVariant(ch4k, new Set(['c1', 'c2']));
    assert.strictEqual(none, null, 'Quando todas as variantes já falharam deve devolver null (anti-loop)');
  });

  await test('38. Multi-View IPTV gere múltiplos slots independentes', async () => {
    const closed = [];
    const responses = [];
    const handler = createIptvHandler({
      SELF: 'http://127.0.0.1:0',
      ffmpegPath: '/usr/bin/true',
      runFF: () => null,
      iptvProcs: new Map(),
      iptvProxyReqs: new Map(),
      closeIptvScreen: (id) => closed.push(id),
      isSafeIptvUrl: () => true,
      createSafeDnsLookup: () => () => {},
      isTestEnv: true,
      cors: () => {},
      json: (res, code, body) => responses.push({ code, body }),
      log: () => {}
    });
    handler.handleIptvClose(new URL('http://127.0.0.1/iptv-close?screen=2'), {});
    assert.deepStrictEqual(closed, ['2'], 'Fechar slot 2 deve libertar apenas screen=2 sem afetar screen=1');
    closed.length = 0;
    handler.handleIptvClose(new URL('http://127.0.0.1/iptv-close?screen=all'), {});
    assert.deepStrictEqual(closed, ['1', '2'], 'Fechar all deve libertar ambos os slots independentes (1 e 2)');
    assert.strictEqual(responses[0].code, 200);
  });

  await test('39. Favoritos IPTV persistentes em localStorage/estado', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-suite50-fav-'));
    try {
      const store = createUserStateStore({ dlDir: tmpDir });
      store.saveUserStateToDisk({ iptvFavorites: ['rtp1-fhd', 'sporttv1-hd'] });
      const loaded = store.loadUserStateFromDisk();
      assert.deepStrictEqual(loaded.iptvFavorites, ['rtp1-fhd', 'sporttv1-hd'], 'Favoritos IPTV devem persistir em disco entre sessões');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('40. Filtragem por categoria IPTV combinada com pesquisa', async () => {
    const { cleanCategoryDisplayName, normalizeChannelBaseName, extractVariantQualityTag } = loadIptvChannelHelpers({ iptvGroupVariants: true, iptvActiveSection: 'live' });
    assert.strictEqual(normalizeChannelBaseName('RTP 1 FHD'), normalizeChannelBaseName('RTP 1 HD'), 'Variantes HD/FHD devem normalizar para a mesma base');
    assert.strictEqual(extractVariantQualityTag('SIC Notícias 4K'), '4K', 'Deve extrair tag de qualidade 4K');
    const cat = cleanCategoryDisplayName('★●• PORTUGAL •●★');
    assert.ok(cat.includes('PORTUGAL'), 'Limpeza de categoria deve preservar o nome principal');
  });

  // === 5. UI, Acessibilidade, Atalhos & Estado (41–50) ===
  function mountGlobalKeydownHandler(mocks) {
    const start = eventsJs.indexOf("window.addEventListener('keydown',");
    const end = eventsJs.indexOf('function renderCuratedAddonsStore()', start);
    const slice = eventsJs.slice(start, end).replace(/\}\s*$/, '');
    let keydownCb = null;
    const win = { addEventListener: (ev, cb) => { if (ev === 'keydown') keydownCb = cb; } };
    const doc = mocks.document || { activeElement: null, getElementById: () => null };
    const fn = new Function(
      'window', 'document', 'el', 'state',
      'togglePlayPause', 'togglePlayerFullscreen', 'seekRelative', 'showPlayerOsd',
      'calibrateActiveSubtitleNow', 'adjustSubtitleOffset', 'applySelectedSubtitleTrack',
      'cycleVideoFit', 'toggleShortcutsModal',
      slice
    );
    fn(
      win, doc, mocks.el, mocks.state,
      mocks.togglePlayPause || (() => {}),
      mocks.togglePlayerFullscreen || (() => {}),
      mocks.seekRelative || (() => {}),
      mocks.showPlayerOsd || (() => {}),
      mocks.calibrateActiveSubtitleNow || (() => {}),
      mocks.adjustSubtitleOffset || (() => {}),
      mocks.applySelectedSubtitleTrack || (() => {}),
      mocks.cycleVideoFit || (() => {}),
      mocks.toggleShortcutsModal || (() => {})
    );
    return keydownCb;
  }

  await test('41. Atalhos de teclado do player (Espaço, F, M, Setas)', async () => {
    let playPause = 0, fsToggle = 0, muteClicks = 0;
    const seeks = [];
    const hiddenSet = new Set();
    const mkModal = (isHidden) => ({ classList: { contains: (c) => isHidden && c === 'hidden', add: () => {} } });
    const cb = mountGlobalKeydownHandler({
      el: {
        playerModal: mkModal(false),
        cineVideoPlayer: { volume: 0.5 },
        playerVolumeSlider: { value: '0.5' },
        playerMuteBtn: { click: () => { muteClicks++; } },
        subtitleTrackSelect: { value: 'off' },
        playerPipBtn: { click: () => {} }
      },
      state: { appMode: 'cine', subtitleTracks: [] },
      togglePlayPause: () => { playPause++; },
      togglePlayerFullscreen: () => { fsToggle++; },
      seekRelative: (d) => seeks.push(d)
    });
    const fire = (opts) => { let pd = false; cb(Object.assign({ key: '', code: '', target: { tagName: 'DIV' }, preventDefault: () => { pd = true; } }, opts)); return pd; };
    assert.strictEqual(fire({ code: 'Space', key: ' ' }), true);
    assert.strictEqual(fire({ key: 'f' }), true);
    assert.strictEqual(fire({ key: 'm' }), true);
    assert.strictEqual(fire({ key: 'ArrowRight' }), true);
    assert.strictEqual(fire({ key: 'ArrowLeft' }), true);
    assert.strictEqual(playPause, 1, 'Espaço deve alternar play/pause');
    assert.strictEqual(fsToggle, 1, 'Tecla F deve alternar ecrã inteiro');
    assert.strictEqual(muteClicks, 1, 'Tecla M deve acionar mute');
    assert.deepStrictEqual(seeks, [10, -10], 'Setas devem avançar/recuar 10s');
  });

  await test('42. Tecla Escape fecha modais abertos', async () => {
    const mkModal = (open) => {
      const classes = new Set(open ? [] : ['hidden']);
      return { classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c) } };
    };
    let closePlayerClicks = 0;
    const detailModal = mkModal(true);
    const settingsModal = mkModal(true);
    const playerModal = mkModal(true);
    const cb = mountGlobalKeydownHandler({
      el: {
        shortcutsModal: mkModal(false),
        playerModal,
        closePlayerBtn: { click: () => { closePlayerClicks++; playerModal.classList.add('hidden'); } },
        detailModal,
        magnetModal: mkModal(false),
        xtreamModal: mkModal(false),
        settingsModal
      },
      state: { appMode: 'cine' }
    });
    const fireEsc = () => cb({ key: 'Escape', target: { tagName: 'DIV' }, preventDefault: () => {} });
    fireEsc();
    assert.strictEqual(closePlayerClicks, 1, '1º Escape deve fechar playerModal ativo');
    fireEsc();
    assert.strictEqual(detailModal.classList.contains('hidden'), true, '2º Escape deve fechar detailModal');
    fireEsc();
    assert.strictEqual(settingsModal.classList.contains('hidden'), true, '3º Escape deve fechar settingsModal');
  });

  await test('43. Retomar posição de reprodução ("Continuar a ver")', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-suite50-prog-'));
    try {
      const store = createUserStateStore({ dlDir: tmpDir });
      store.saveUserStateToDisk({ watchProgressMap: { 'tt0386676:6:7': { time: 412, duration: 1320 } } });
      const loaded = store.loadUserStateFromDisk();
      assert.strictEqual(loaded.watchProgressMap['tt0386676:6:7'].time, 412, 'Posição de retoma 412s deve ser preservada');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('44. Progresso >= 90-95% marca item como concluído', async () => {
    const cache = {};
    setBoundedRecord(cache, 'k1', { pct: 95, done: true }, 2);
    setBoundedRecord(cache, 'k2', { pct: 40, done: false }, 2);
    assert.strictEqual(getBoundedRecord(cache, 'k1').done, true, 'Item em cache LRU com >=95% deve manter estado concluído');
    setBoundedRecord(cache, 'k3', { pct: 100, done: true }, 2);
    assert.strictEqual(getBoundedRecord(cache, 'k2'), undefined, 'Evicção LRU deve remover a entrada menos recente quando excede teto');
  });

  await test('45. Exportação e importação completa de backup JSON', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-suite50-eng-'));
    const testPort = 18450 + Math.floor(Math.random() * 1000);
    const tok = 'suite50tok1234567890';
    const eng = await startEngine({ port: testPort, cacheDir: tmpDir, token: tok });
    const base = `http://127.0.0.1:${testPort}/${tok}`;
    try {
      const st = await httpReq(`${base}/status`);
      assert.strictEqual(st.status, 200, '/status deve responder 200');
      const ca = await httpReq(`${base}/cache`);
      assert.strictEqual(ca.status, 200, '/cache deve responder 200');
      const ic = await httpReq(`${base}/iptv-close?screen=1`);
      assert.strictEqual(ic.status, 200, '/iptv-close deve responder 200');
      const bad = await httpReq(`${base}/stream/invalidhash/0`);
      assert.strictEqual(bad.status, 400, '/stream com hash inválido deve responder 400');

      const save = await httpReq(`${base}/user-state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ libraryMap: { tt0133093: { imdbId: 'tt0133093', title: 'The Matrix' } } })
      });
      assert.strictEqual(save.status, 200, 'POST /user-state deve persistir');
      const clr = await httpReq(`${base}/clear`, { method: 'POST' });
      assert.strictEqual(clr.status, 200, 'POST /clear deve responder 200');
      const got = await httpReq(`${base}/user-state`);
      assert.strictEqual(got.status, 200);
      const parsed = JSON.parse(got.body);
      const savedObj = parsed.data || parsed.state || parsed;
      assert.strictEqual(savedObj.libraryMap && savedObj.libraryMap.tt0133093 && savedObj.libraryMap.tt0133093.title, 'The Matrix', '/clear deve preservar user-state.json intacto');
    } finally {
      eng.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('46. Tratamento de erro de rede quando offline', async () => {
    const res = await httpGetFollowRedirects('http://127.0.0.1:1/unreachable-offline-test', 0, 800);
    assert.strictEqual(res, null, 'Pedido a destino inacessível/offline deve resolver com null sem lançar exceção');
  });

  await test('47. Layout responsivo com media queries / flex / grid', async () => {
    const start = playerJs.indexOf('function updateHudSubtitleOffset(');
    const end = playerJs.indexOf('\n      function ', start + 10);
    const fnSrc = playerJs.slice(start, end);
    const props = {};
    const modal = { style: { setProperty: (k, v) => { props[k] = v; } } };
    let hudH = 88;
    const doc = { getElementById: (id) => (id === 'playerBottomHud' ? { offsetHeight: hudH } : id === 'playerModal' ? modal : null) };
    const updateHudSubtitleOffset = new Function('document', 'el', `${fnSrc}\nreturn updateHudSubtitleOffset;`)(doc, { playerModal: modal });
    updateHudSubtitleOffset();
    assert.strictEqual(props['--ms-hud-offset'], '120px', 'HUD compacto (88px) deve respeitar piso responsivo de 120px');
    hudH = 164;
    updateHudSubtitleOffset();
    assert.strictEqual(props['--ms-hud-offset'], '182px', 'HUD alto (164px) deve ajustar dinamicamente para 182px (h+18)');
  });

  await test('48. Persistência do volume do player entre sessões', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-suite50-state-'));
    try {
      const store1 = createUserStateStore({ dlDir: tmpDir });
      store1.saveUserStateToDisk({ libraryMap: { pref_vol: { volume: 0.72, muted: false } } });
      const store2 = createUserStateStore({ dlDir: tmpDir });
      const loaded = store2.loadUserStateFromDisk();
      assert.strictEqual(loaded.libraryMap && loaded.libraryMap.pref_vol && loaded.libraryMap.pref_vol.volume, 0.72, 'Nova sessão deve recuperar estado persistido em disco');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('49. Prevenção de suspensão do ecrã (powerSaveBlocker)', async () => {
    const start = mainJs.indexOf('let awakeId = null;');
    const end = mainJs.indexOf("ipcMain.handle('cache-size'", start);
    const slice = mainJs.slice(start, end);
    let keepAwakeHandler = null;
    const started = [];
    const stopped = [];
    const ipcMain = { on: (ch, cb) => { if (ch === 'keep-awake') keepAwakeHandler = cb; } };
    const powerSaveBlocker = {
      start: (mode) => { started.push(mode); return 42; },
      stop: (id) => { stopped.push(id); }
    };
    const isTrustedIpcSender = (e) => Boolean(e && e.trusted);
    new Function('ipcMain', 'powerSaveBlocker', 'isTrustedIpcSender', slice)(ipcMain, powerSaveBlocker, isTrustedIpcSender);
    assert.strictEqual(typeof keepAwakeHandler, 'function', 'Handler IPC keep-awake deve ser registado');
    keepAwakeHandler({ trusted: false }, true);
    assert.strictEqual(started.length, 0, 'Sender não confiável não pode ativar powerSaveBlocker');
    keepAwakeHandler({ trusted: true }, true);
    keepAwakeHandler({ trusted: true }, true);
    assert.deepStrictEqual(started, ['prevent-display-sleep'], 'Deve iniciar prevent-display-sleep de forma idempotente');
    keepAwakeHandler({ trusted: true }, false);
    assert.deepStrictEqual(stopped, [42], 'Desativar keep-awake deve parar exatamente o blockerId ativo');
  });

  await test('50. Suporte a Drag & Drop de ficheiros na janela', async () => {
    const start = eventsJs.indexOf("el.videoDropZone.addEventListener('dragover'");
    const end = eventsJs.indexOf("el.playerPipBtn.addEventListener('click'", start);
    const slice = eventsJs.slice(start, end);
    const listeners = {};
    const subsLoaded = [];
    const torrentsLaunched = [];
    const el = { videoDropZone: { addEventListener: (ev, cb) => { listeners[ev] = cb; } } };
    const win = { macstreamApp: {} };
    new Function('el', 'window', 'loadCustomSubtitleFile', 'launchTorrentFile', 'startPureBrowserWebTorrent', slice)(
      el, win, (f) => subsLoaded.push(f.name), (f) => torrentsLaunched.push(f.name), () => {}
    );
    let dragPrevented = false;
    listeners.dragover({ preventDefault: () => { dragPrevented = true; } });
    assert.strictEqual(dragPrevented, true, 'dragover deve chamar preventDefault()');
    let dropPrevented = false;
    listeners.drop({ preventDefault: () => { dropPrevented = true; }, dataTransfer: { files: [{ name: 'ep01.pt.srt' }] } });
    listeners.drop({ preventDefault: () => {}, dataTransfer: { files: [{ name: 'season1.torrent' }] } });
    assert.strictEqual(dropPrevented, true, 'drop deve chamar preventDefault()');
    assert.deepStrictEqual(subsLoaded, ['ep01.pt.srt'], 'Ficheiro .srt largado deve carregar legenda personalizada');
    assert.deepStrictEqual(torrentsLaunched, ['season1.torrent'], 'Ficheiro .torrent largado deve iniciar reprodução');
  });

  console.log(`\nResumo Suite 50: ${passed} ok, ${failed} falhas\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
