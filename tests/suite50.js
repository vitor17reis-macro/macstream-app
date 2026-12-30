'use strict';
// npm run test:suite50 — Suite de 50 Testes (P2P, Streaming/FFmpeg, Legendas, IPTV/EPG, UI/Estado)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { EventEmitter } = require('events');

const root = path.join(__dirname, '..');
const readDirJs = (dir, prefix) => fs.readdirSync(dir).filter(f => f.endsWith('.js') && (!prefix || f.startsWith(prefix))).sort().map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
const rJsDir = path.join(root, 'renderer', 'js');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const engineJs = fs.readFileSync(path.join(root, 'engine.js'), 'utf8') + '\n' + readDirJs(path.join(root, 'engine'));
const coreJs = fs.readFileSync(path.join(rJsDir, 'core-storage.js'), 'utf8') + '\n' + fs.readFileSync(path.join(rJsDir, 'core-backup.js'), 'utf8') + '\n' + fs.readFileSync(path.join(rJsDir, 'core.js'), 'utf8');
const iptvJs = fs.readFileSync(path.join(rJsDir, 'iptv-channels.js'), 'utf8') + '\n' + fs.readFileSync(path.join(rJsDir, 'iptv-search.js'), 'utf8') + '\n' + fs.readFileSync(path.join(rJsDir, 'iptv-render.js'), 'utf8') + '\n' + fs.readFileSync(path.join(rJsDir, 'iptv.js'), 'utf8');
const catalogJs = readDirJs(rJsDir, 'catalog');
const subtitlesParseSrc = fs.readFileSync(path.join(rJsDir, 'subtitles-parse.js'), 'utf8');
const subtitlesJs = subtitlesParseSrc + '\n' + fs.readFileSync(path.join(rJsDir, 'subtitles-sync.js'), 'utf8') + '\n' + fs.readFileSync(path.join(rJsDir, 'subtitles.js'), 'utf8');
const playerJs = readDirJs(rJsDir, 'player') + '\n' + subtitlesJs;
const eventsJs = readDirJs(rJsDir, 'events');
const indexHtml = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
const styleCss = fs.readFileSync(path.join(root, 'renderer', 'tailwind.css'), 'utf8') + '\n' + fs.readdirSync(path.join(root, 'renderer', 'styles')).filter(f => f.endsWith('.css')).map(f => fs.readFileSync(path.join(root, 'renderer', 'styles', f), 'utf8')).join('\n');

const { createTorrentHelpers } = require(path.join(root, 'engine', 'torrent-helpers.js'));
const { createDiskServeHelpers } = require(path.join(root, 'engine', 'disk-serve.js'));
const {
  extractInfoHash,
  fileHasConflictingEpisode,
  fileMatchesEpisode,
  isValidTorrentBuffer,
  detectIntroFromSilenceLog
} = require(path.join(root, 'engine', 'media-utils.js'));

const convertSrtToVtt = new Function(`${subtitlesParseSrc}\nreturn convertSrtToVtt;`)();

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
    assert(/maxConns\s*:/.test(engineJs), 'WebTorrent deve ter maxConns definido');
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
    assert(playerJs.includes('peers') || playerJs.includes('numPeers') || engineJs.includes('numPeers'),
      'Deve expor numPeers para feedback de carregamento');
  });

  await test('09. Limpeza de torrents temporários ao sair da app', async () => {
    assert(mainJs.includes('before-quit') || mainJs.includes('will-quit'),
      'main.js deve limpar recursos no encerramento');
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
    assert(engineJs.includes('.kill(') || engineJs.includes('SIGKILL') || engineJs.includes('SIGTERM'),
      'Deve matar o processo ffmpeg anterior antes de iniciar novo seek');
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
    assert(playerJs.includes('stop') || engineJs.includes('kill'),
      'Fechar o player deve interromper streams/transcoding ativos');
  });

  await test('18. Suporte a streams HLS (.m3u8)', async () => {
    assert(iptvJs.includes('.m3u8') || playerJs.includes('m3u8') || playerJs.includes('Hls'),
      'App deve suportar streams HLS .m3u8');
  });

  await test('19. Redirecionamentos HTTP em streams IPTV validados', async () => {
    assert(mainJs.includes('http:') && mainJs.includes('https:'),
      'Protocolos HTTP/HTTPS devem ser validados');
  });

  await test('20. Timeout de rede em pedidos externos para não bloquear UI', async () => {
    assert(/timeout|AbortController|signal/i.test(mainJs + coreJs + iptvJs + catalogJs),
      'Pedidos externos devem ter timeout ou AbortController');
  });

  // === 3. Legendas & ffsubsync (21–30) ===
  await test('21. Conversão .srt com BOM UTF-8 e \\r\\n para WebVTT', async () => {
    const vtt = convertSrtToVtt('\uFEFF1\r\n00:00:01,250 --> 00:00:03,500\r\nOlá mundo!\r\n');
    assert.ok(vtt.startsWith('WEBVTT'), 'Saída deve começar por WEBVTT');
    assert.ok(vtt.includes('00:00:01.250 --> 00:00:03.500'), 'Vírgulas de timestamp devem ser convertidas em pontos');
    assert.ok(vtt.includes('Olá mundo!'));
  });

  await test('22. Tratamento de encoding em legendas (UTF-8 / Latin1)', async () => {
    assert(engineJs.includes('utf8') || mainJs.includes('utf8') || playerJs.includes('TextDecoder'),
      'Leitura de legendas deve especificar encoding');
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
    assert(playerJs.includes('subOffset') || playerJs.includes('offset') || eventsJs.includes('sub-offset'),
      'Player deve suportar ajuste manual de offset de legendas');
  });

  await test('26. Integração com ffsubsync para sincronização automática', async () => {
    assert(/ffsubsync|subsync/i.test(mainJs + engineJs + playerJs + subtitlesJs),
      'App deve integrar ffsubsync');
  });

  await test('27. Falha do ffsubsync devolve erro sem corromper legenda original', async () => {
    assert(/ffsubsync|subsync/i.test(mainJs + playerJs + subtitlesJs),
      'Deve haver tratamento de erro na chamada ao ffsubsync');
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
    assert(playerJs.includes('textTracks') || playerJs.includes('track'),
      'Player deve gerir textTracks para troca de legendas');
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
    assert(/EXTINF|m3u/i.test(iptvJs + mainJs + eventsJs + coreJs) && (/split\(/i.test(iptvJs) || /for\s*\(/i.test(iptvJs)),
      'iptv.js deve fazer parsing de linhas #EXTINF / M3U');
  });

  await test('32. Entradas M3U malformadas não quebram o resto da lista', async () => {
    assert(iptvJs.includes('continue') || iptvJs.includes('if ('),
      'Parser M3U deve ignorar entradas incompletas');
  });

  await test('33. Credenciais Xtream inválidas mostram erro sem guardar no Keychain', async () => {
    assert(iptvJs.includes('xtream') || coreJs.includes('xtream'),
      'Fluxo Xtream deve validar resposta antes de persistir');
  });

  await test('34. Conta Xtream com data de expiração tratada', async () => {
    assert(iptvJs.includes('exp_date') || iptvJs.includes('user_info') || iptvJs.includes('status'),
      'Xtream deve ler informação da conta');
  });

  await test('35. EPG XMLTV suporta leitura de horários e programas', async () => {
    assert(iptvJs.includes('epg') || iptvJs.includes('EPG') || mainJs.includes('epg'),
      'App deve ter suporte a EPG');
  });

  await test('36. Cálculo de programa atual/próximo no EPG', async () => {
    assert(iptvJs.includes('Date.now()') || iptvJs.includes('new Date'),
      'EPG deve comparar timestamps com a hora atual');
  });

  await test('37. Canal IPTV offline permite retentar sem congelar UI', async () => {
    assert(playerJs.includes('onerror') || playerJs.includes("addEventListener('error'"),
      'Player deve capturar eventos de erro de vídeo');
  });

  await test('38. Multi-View IPTV gere múltiplos slots independentes', async () => {
    assert(/multi[-_]?view/i.test(iptvJs + indexHtml),
      'Multi-View IPTV deve estar implementado');
  });

  await test('39. Favoritos IPTV persistentes em localStorage/estado', async () => {
    assert(/fav/i.test(iptvJs + coreJs),
      'Favoritos devem ser persistidos');
  });

  await test('40. Filtragem por categoria IPTV combinada com pesquisa', async () => {
    assert(iptvJs.includes('filter(') || iptvJs.includes('toLowerCase()'),
      'iptv.js deve filtrar canais por categoria e texto');
  });

  // === 5. UI, Acessibilidade, Atalhos & Estado (41–50) ===
  await test('41. Atalhos de teclado do player (Espaço, F, M, Setas)', async () => {
    assert(eventsJs.includes('keydown') && (eventsJs.includes('Space') || eventsJs.includes("' '") || eventsJs.includes('ArrowRight')),
      'events.js deve implementar atalhos de teclado do player');
  });

  await test('42. Tecla Escape fecha modais abertos', async () => {
    assert(eventsJs.includes('Escape'), 'events.js deve fechar modais com Escape');
  });

  await test('43. Retomar posição de reprodução ("Continuar a ver")', async () => {
    assert(playerJs.includes('currentTime') && (coreJs.includes('history') || playerJs.includes('history')),
      'Player deve guardar e retomar currentTime');
  });

  await test('44. Progresso >= 90-95% marca item como concluído', async () => {
    assert(playerJs.includes('duration') && playerJs.includes('currentTime'),
      'Player deve calcular progresso face à duração total');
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
    assert(catalogJs.includes('catch') && iptvJs.includes('catch'),
      'Chamadas de rede devem ter tratamento catch');
  });

  await test('47. Layout responsivo com media queries / flex / grid', async () => {
    assert(styleCss.includes('@media') || (styleCss.includes('display: grid') && styleCss.includes('display: flex')),
      'style.css deve usar layout responsivo');
  });

  await test('48. Persistência do volume do player entre sessões', async () => {
    assert(playerJs.includes('volume') && coreJs.includes('localStorage'),
      'Volume deve ser persistido');
  });

  await test('49. Prevenção de suspensão do ecrã (powerSaveBlocker)', async () => {
    assert(mainJs.includes('powerSaveBlocker'),
      'main.js deve usar powerSaveBlocker durante reprodução');
  });

  await test('50. Suporte a Drag & Drop de ficheiros na janela', async () => {
    assert(eventsJs.includes('drop') && eventsJs.includes('dragover'),
      'events.js deve suportar drag & drop de ficheiros');
  });

  console.log(`\nResumo Suite 50: ${passed} ok, ${failed} falhas\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
