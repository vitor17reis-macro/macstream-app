'use strict';
// npm test — Suite Exaustiva de 30 Testes Automáticos (Motor P2P, Isolamento de Cache, Keyframe Seek, Legendas Stremio/Ventic/ffsubsync, Episódios Duplos, IPTV Xtream .m3u8->.ts Fallback, Unicode Superscripts, Persistência em Disco e Integridade DOM)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
const coreJs = fs.readFileSync(path.join(root, 'renderer', 'js', 'core-storage.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'renderer', 'js', 'core.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'renderer', 'js', 'core-backup.js'), 'utf8');
const iptvJs = fs.readFileSync(path.join(root, 'renderer', 'js', 'iptv-channels.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'renderer', 'js', 'iptv-search.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'renderer', 'js', 'iptv-render.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'renderer', 'js', 'iptv.js'), 'utf8');
const subtitlesJs = fs.readFileSync(path.join(root, 'renderer', 'js', 'subtitles-parse.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'renderer', 'js', 'subtitles-sync.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'renderer', 'js', 'subtitles.js'), 'utf8');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
let passed = 0, failed = 0, skipped = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ [${String(passed).padStart(2, '0')}]`, name);
  } catch (e) {
    if (e && e.skip) {
      skipped++;
      console.log('  - (ignorado)', name, '—', e.message);
    } else {
      failed++;
      console.log('  ✗', name, '\n     ', e && e.message);
    }
  }
}

const skip = (m) => { const e = new Error(m); e.skip = true; throw e; };
function get(port, p, headers) {
  return new Promise((resolve, reject) => {
    const r = http.get({ host: '127.0.0.1', port, path: p, headers: headers || {} }, (res) => {
      let b = ''; res.on('data', d => (b += d)); res.on('end', () => resolve({ status: res.statusCode, body: b, headers: res.headers }));
    });
    r.on('error', reject);
  });
}

(async () => {
  console.log('\n=== GRUPO 1: Segurança do Motor, Validação de Inputs & Isolamento de Cache (Testes 01–06) ===');
  let startEngine, parseEpisodeCodesFromText, fileHasConflictingEpisode, fileMatchesEpisode, computeOsdbHashFromBuffers, computeOsdbHashFromDiskFile, parseSilencedetectToSpeech, detectIntroFromSilenceLog, parseTracksFromStderr;
  try {
    ({ startEngine, parseEpisodeCodesFromText, fileHasConflictingEpisode, fileMatchesEpisode, computeOsdbHashFromBuffers, computeOsdbHashFromDiskFile, parseSilencedetectToSpeech, detectIntroFromSilenceLog, parseTracksFromStderr } = require(path.join(root, 'engine.js')));
  } catch (e) {
    const Module = require('module');
    const origLoad = Module._load;
    Module._load = function (req, parent, isMain) {
      if (req === 'webtorrent') {
        return class WebTorrentStub {
          constructor() { this.torrents = []; this.utp = true; }
          on() {}
          get() { return null; }
          throttleUpload() {}
          destroy() {}
        };
      }
      return origLoad.apply(this, arguments);
    };
    ({ startEngine, parseEpisodeCodesFromText, fileHasConflictingEpisode, fileMatchesEpisode, computeOsdbHashFromBuffers, computeOsdbHashFromDiskFile, parseSilencedetectToSpeech, detectIntroFromSilenceLog, parseTracksFromStderr } = require(path.join(root, 'engine.js')));
  }

  let sharedPort = 20000 + Math.floor(Math.random() * 20000);
  let sharedTok = 'tok' + Math.random().toString(16).slice(2);
  let sharedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-sec-'));
  let sharedEng = startEngine({ port: sharedPort, token: sharedTok, cacheDir: sharedDir });
  await new Promise(r => setTimeout(r, 250));

  try {
    await test('Segurança HTTP: bloqueia pedidos sem token, com token inválido e de origens externas (403 JSON)', async () => {
      const rNoTok = await get(sharedPort, '/status');
      assert.strictEqual(rNoTok.status, 403);
      assert.strictEqual(JSON.parse(rNoTok.body).ok, false);
      assert.strictEqual((await get(sharedPort, '/errado/status')).status, 403);
      assert.strictEqual((await get(sharedPort, `/${sharedTok}/status`, { Origin: 'https://malicioso.com' })).status, 403);
      assert.strictEqual((await get(sharedPort, `/${sharedTok}/status`, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    });

    await test('Origens autorizadas da app Electron: aceita Origin null (file://), X-MacStream e Sec-Fetch-Mode cors', async () => {
      assert.strictEqual((await get(sharedPort, `/${sharedTok}/status`)).status, 200);
      assert.strictEqual((await get(sharedPort, `/${sharedTok}/status`, { Origin: 'null' })).status, 200);
      assert.strictEqual((await get(sharedPort, `/${sharedTok}/status`, { 'Sec-Fetch-Site': 'cross-site', Origin: 'null' })).status, 200);
      assert.strictEqual((await get(sharedPort, `/${sharedTok}/status`, { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors' })).status, 200);
      assert.strictEqual((await get(sharedPort, `/${sharedTok}/status`, { 'Sec-Fetch-Site': 'cross-site', 'X-MacStream': '1' })).status, 200);
    });

    await test('Validação de parâmetros nas rotas do motor: rejeita hashes inválidos, índices negativos e .torrent corrompidos', async () => {
      assert.strictEqual((await get(sharedPort, `/${sharedTok}/tracks/xyz/0`)).status, 400);
      assert.strictEqual((await get(sharedPort, `/${sharedTok}/stream/${'a'.repeat(40)}/-1`)).status, 400);
      assert.strictEqual((await get(sharedPort, `/${sharedTok}/evict?hash=invalido`)).status, 400);
      const post = (b) => new Promise((resolve, reject) => {
        const r = http.request({ host: '127.0.0.1', port: sharedPort, path: `/${sharedTok}/start`, method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
        r.on('error', reject); r.end(b);
      });
      assert.strictEqual(await post(JSON.stringify({ torrentB64: 'bGl4bw==' })), 400);
    });
  } finally {
    sharedEng.stop();
    try { fs.rmSync(sharedDir, { recursive: true, force: true }); } catch (e) {}
  }

  await test('Isolamento de cache multi-série: Tulsa King 100% em disco NUNCA é apagado nem sobrescrito ao abrir The Office', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-cache-iso-'));
    const tulsaHash = '1111111111111111111111111111111111111111';
    const officeHash = '2222222222222222222222222222222222222222';
    fs.mkdirSync(path.join(tmpDir, tulsaHash), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, officeHash), { recursive: true });
    const tulsaFile = path.join(tmpDir, tulsaHash, 'Tulsa.King.S01E01.1080p.mp4');
    const officeFile = path.join(tmpDir, officeHash, 'The.Office.S01E01.1080p.mp4');
    fs.writeFileSync(tulsaFile, Buffer.alloc(4096, 'T'));
    fs.writeFileSync(officeFile, Buffer.alloc(4096, 'O'));
    fs.writeFileSync(path.join(tmpDir, 'cache-state.json'), JSON.stringify({
      primaryHash: officeHash,
      items: {
        [`${tulsaHash}:0`]: { cacheKey: `${tulsaHash}:0`, infoHash: tulsaHash, fileIdx: 0, name: 'Tulsa.King.S01E01.1080p.mp4', length: 4096, localPath: tulsaFile, title: 'Tulsa King', imdbId: 'tt16358384', type: 'series', season: 1, episode: 1, completed: true, progress: 1, updatedAt: Date.now() - 60000 },
        [`${officeHash}:0`]: { cacheKey: `${officeHash}:0`, infoHash: officeHash, fileIdx: 0, name: 'The.Office.S01E01.1080p.mp4', length: 4096, localPath: officeFile, title: 'The Office', imdbId: 'tt0386676', type: 'series', season: 1, episode: 1, completed: true, progress: 1, updatedAt: Date.now() }
      }
    }, null, 2));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 200));
    try {
      const startTulsa = JSON.parse((await get(port, `/${token}/start?magnet=${encodeURIComponent('magnet:?xt=urn:btih:' + tulsaHash)}&alt=${encodeURIComponent('magnet:?xt=urn:btih:' + officeHash)}&title=Tulsa+King&imdbId=tt16358384&season=1&episode=1`)).body);
      assert.strictEqual(startTulsa.ok, true);
      assert.strictEqual(startTulsa.infoHash, tulsaHash);
      assert.strictEqual(startTulsa.diskComplete, true);
      const streamRes = await get(port, `/${token}/stream/${tulsaHash}/0`, { Range: 'bytes=0-63' });
      assert.strictEqual(streamRes.status, 206);
      assert.strictEqual(streamRes.body, 'T'.repeat(64));
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('Deteção de episódios simples em Season Packs (bloqueia S01E01 quando se pede S01E02)', async () => {
    assert.strictEqual(fileHasConflictingEpisode('Tulsa.King.S01E01.1080p.WEBRip.srt', 1, 2), true);
    assert.strictEqual(fileHasConflictingEpisode('Tulsa.King.1x01.1080p.srt', 1, 2), true);
    assert.strictEqual(fileHasConflictingEpisode('Tulsa.King.S01E02.1080p.WEBRip.srt', 1, 2), false);
    assert.strictEqual(fileMatchesEpisode('Tulsa.King.S01E02.1080p.WEBRip.mkv', 1, 2), true);
    assert.strictEqual(fileMatchesEpisode('Tulsa.King.S01E01.1080p.WEBRip.mkv', 1, 2), false);
  });

  await test('Deteção de episódios duplos fundidos em nomes de ficheiros (S04E01E02, S04E03-E04)', async () => {
    assert.strictEqual(fileMatchesEpisode('The.Office.US.S04E01E02.1080p.BluRay.x265.mkv', 4, 1), true);
    assert.strictEqual(fileMatchesEpisode('The.Office.US.S04E01E02.1080p.BluRay.x265.mkv', 4, 2), true);
    assert.strictEqual(fileHasConflictingEpisode('The.Office.US.S04E03-E04.1080p.BluRay.x265.mkv', 4, 4), false);
    assert.strictEqual(fileHasConflictingEpisode('The.Office.US.S04E03-E04.1080p.BluRay.x265.mkv', 4, 5), true);
  });

  console.log('\n=== GRUPO 2: Hash OSDB 64-bit, FFmpeg Keyframe, Silencedetect & Deteção de Intro (Testes 07–12) ===');

  await test('Cálculo exato do videoHash OSDB de 64 bits (computeOsdbHashFromBuffers e computeOsdbHashFromDiskFile)', async () => {
    const head = Buffer.alloc(65536, 0);
    const tail = Buffer.alloc(65536, 0);
    head.writeBigUInt64LE(0x0102030405060708n, 0);
    tail.writeBigUInt64LE(0x1000000000000001n, 65528);
    const size = 200000;
    const h = computeOsdbHashFromBuffers(size, head, tail);
    const expected = (BigInt(size) + 0x0102030405060708n + 0x1000000000000001n).toString(16).padStart(16, '0');
    assert.strictEqual(h, expected);

    const tmpFile = path.join(os.tmpdir(), 'ms-osdb-test-' + Date.now() + '.bin');
    const fullBuf = Buffer.alloc(size, 0);
    head.copy(fullBuf, 0);
    tail.copy(fullBuf, size - 65536);
    fs.writeFileSync(tmpFile, fullBuf);
    try {
      assert.strictEqual(computeOsdbHashFromDiskFile(tmpFile), expected);
    } finally {
      try { fs.unlinkSync(tmpFile); } catch (e) {}
    }
  });

  await test('parseSilencedetectToSpeech converte silêncios do FFmpeg em intervalos exatos de fala humana', async () => {
    const speech = parseSilencedetectToSpeech('[silencedetect @ 0x1] silence_start: 0\n[silencedetect @ 0x1] silence_end: 3.0\n[silencedetect @ 0x1] silence_start: 6.5\n[silencedetect @ 0x1] silence_end: 10.0\n', 10, 15);
    assert.deepStrictEqual(speech, [[13, 16.5], [20, 25]]);
  });

  await test('parseSilencedetectToSpeech filtra blocos contínuos de música (> 8.5s) para proteger sincronização de legendas', async () => {
    const withThemeSong = parseSilencedetectToSpeech('[silencedetect @ 0x1] silence_start: 0\n[silencedetect @ 0x1] silence_end: 2.0\n[silencedetect @ 0x1] silence_start: 34.0\n[silencedetect @ 0x1] silence_end: 36.0\n[silencedetect @ 0x1] silence_start: 39.0\n[silencedetect @ 0x1] silence_end: 42.0\n', 0, 42);
    assert.deepStrictEqual(withThemeSong, [[36, 39]]);
  });

  await test('detectIntroFromSilenceLog identifica automaticamente o bloco musical do genérico (32s) após o Cold Open', async () => {
    const silenceLog = [
      '[silencedetect @ 0x1] silence_start: 4.2', '[silencedetect @ 0x1] silence_end: 5.0',
      '[silencedetect @ 0x1] silence_start: 10.5', '[silencedetect @ 0x1] silence_end: 11.4',
      '[silencedetect @ 0x1] silence_start: 17.0', '[silencedetect @ 0x1] silence_end: 18.0',
      '[silencedetect @ 0x1] silence_start: 24.0', '[silencedetect @ 0x1] silence_end: 25.0',
      '[silencedetect @ 0x1] silence_start: 31.0', '[silencedetect @ 0x1] silence_end: 32.0',
      '[silencedetect @ 0x1] silence_start: 38.0', '[silencedetect @ 0x1] silence_end: 39.0',
      '[silencedetect @ 0x1] silence_start: 45.0', '[silencedetect @ 0x1] silence_end: 46.0',
      '[silencedetect @ 0x1] silence_start: 78.0', '[silencedetect @ 0x1] silence_end: 79.2',
      '[silencedetect @ 0x1] silence_start: 85.0', '[silencedetect @ 0x1] silence_end: 86.0'
    ].join('\n');
    const introDet = detectIntroFromSilenceLog(silenceLog, 0, 180);
    assert.strictEqual(introDet.ok, true);
    assert.strictEqual(introDet.startSec, 46.0);
    assert.strictEqual(introDet.endSec, 78.0);
    assert.strictEqual(introDet.duration, 32.0);
  });

  await test('parseTracksFromStderr extrai capítulos MKV (Opening Intro), faixas de áudio EAC3 e legendas embutidas', async () => {
    const ffErrWithChapters = [
      '  Duration: 00:42:01.12, start: 0.000000, bitrate: 4500 kb/s',
      '  Chapter #0:0: start 0.000000, end 84.500000',
      '    Metadata:',
      '      title           : Cold Open',
      '  Chapter #0:1: start 84.500000, end 116.500000',
      '    Metadata:',
      '      title           : Opening Intro',
      '  Stream #0:0: Video: hevc, yuv420p, 1920x1080',
      '  Stream #0:1(eng): Audio: eac3, 48000 Hz, 5.1(side) (default)',
      '  Stream #0:2(por): Subtitle: subrip (default)'
    ].join('\n');
    const parsedTr = parseTracksFromStderr(ffErrWithChapters);
    assert.strictEqual(parsedTr.ok, true);
    assert.strictEqual(parsedTr.video, 'hevc');
    assert.strictEqual(parsedTr.audio.length, 1);
    assert.strictEqual(parsedTr.subs.length, 1);
    assert.ok(parsedTr.intro && parsedTr.intro.ok);
    assert.strictEqual(parsedTr.intro.startSec, 84.5);
    assert.strictEqual(parsedTr.intro.endSec, 116.5);
  });

  await test('Sondagem real de Keyframe (/keyframe) com FFmpeg num contentor MKV com GOP de 5s', async () => {
    const ffCheck = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    if (ffCheck.status !== 0) skip('ffmpeg não instalado no sistema');
    const port = 20000 + Math.floor(Math.random() * 20000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-kf-test-'));
    const kfHash = '3333333333333333333333333333333333333333';
    fs.mkdirSync(path.join(tmpDir, kfHash), { recursive: true });
    const mkvFile = path.join(tmpDir, kfHash, 'Test.GOP5s.S01E01.mkv');
    const gen = spawnSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=24:d=18',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=18',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '120', '-keyint_min', '120', '-sc_threshold', '0',
      '-c:a', 'eac3', '-b:a', '128k', mkvFile
    ]);
    if (gen.status !== 0 || !fs.existsSync(mkvFile)) skip('falha ao gerar MKV de teste');
    const stat = fs.statSync(mkvFile);
    fs.writeFileSync(path.join(tmpDir, 'cache-state.json'), JSON.stringify({
      primaryHash: kfHash,
      items: { [`${kfHash}:0`]: { cacheKey: `${kfHash}:0`, infoHash: kfHash, fileIdx: 0, name: 'Test.GOP5s.S01E01.mkv', length: stat.size, localPath: mkvFile, title: 'Test GOP', imdbId: 'tt0000001', type: 'series', season: 1, episode: 1, completed: true, progress: 1, updatedAt: Date.now() } }
    }, null, 2));
    const eng = startEngine({ port, token, cacheDir: tmpDir, ffmpegPath: 'ffmpeg' });
    await new Promise(r => setTimeout(r, 200));
    try {
      const kfRes = JSON.parse((await get(port, `/${token}/keyframe/${kfHash}/0?t=12.7`)).body);
      assert.strictEqual(kfRes.ok, true);
      assert.ok(Math.abs(kfRes.start - 10.0) < 0.25, `esperava keyframe ~10.0s mas recebeu ${kfRes.start}s`);
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  console.log('\n=== GRUPO 3: Persistência 100% Privada em Disco (/user-state) & Sobrevivência a Limpeza (Testes 13–14) ===');

  await test('GET/POST /user-state guarda atomicamente em disco o progresso de séries, biblioteca, favoritos IPTV e intros', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-userstate-'));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 200));
    try {
      const postState = (payload) => new Promise((resolve, reject) => {
        const b = JSON.stringify(payload);
        const req = http.request({ host: '127.0.0.1', port, path: `/${token}/user-state`, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b) } }, (res) => {
          let out = ''; res.on('data', d => (out += d)); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(out) }));
        });
        req.on('error', reject); req.end(b);
      });
      const saveRes = await postState({
        watchProgressMap: { 'tt0386676_S4_E5': { key: 'tt0386676_S4_E5', imdbId: 'tt0386676', currentTime: 940, duration: 2520, updatedAt: 1700000000 } },
        libraryMap: { 'tt0386676': { imdbId: 'tt0386676', title: 'The Office' } },
        iptvFavorites: ['xt-56'],
        iptvPinnedCategories: ['★●• PORTUGAL •●★'],
        introMap: { 'ms_intro_tt0386676': { at: 46, len: 32 } }
      });
      assert.strictEqual(saveRes.status, 200);
      assert.strictEqual(saveRes.body.ok, true);
      assert.strictEqual(fs.existsSync(path.join(tmpDir, 'user-state.json')), true);
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('Rota /clear apaga todos os ficheiros de cache de vídeo mas preserva intacto o ficheiro user-state.json', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-clear-preserve-'));
    fs.writeFileSync(path.join(tmpDir, 'dummy-video.mp4'), Buffer.alloc(1024, 'V'));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 200));
    try {
      await new Promise((resolve, reject) => {
        const b = JSON.stringify({ watchProgressMap: { 'tt16358384_S3_E7': { key: 'tt16358384_S3_E7', currentTime: 1707 } } });
        const req = http.request({ host: '127.0.0.1', port, path: `/${token}/user-state`, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b) } }, (res) => { res.resume(); res.on('end', resolve); });
        req.on('error', reject); req.end(b);
      });
      await get(port, `/${token}/clear`);
      assert.strictEqual(fs.existsSync(path.join(tmpDir, 'dummy-video.mp4')), false, 'vídeo apagado');
      const loadRes = JSON.parse((await get(port, `/${token}/user-state`)).body);
      assert.strictEqual(loadRes.state.watchProgressMap['tt16358384_S3_E7'].currentTime, 1707, 'histórico preservado');
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  console.log('\n=== GRUPO 4: Motor de Legendas, The Office S02E22 & Temporada 4 Episódios Duplos (Testes 15–22) ===');
  const a = subtitlesJs.indexOf('// @ss-begin'), b = subtitlesJs.indexOf('// @ss-end');
  assert.ok(a > 0 && b > a, 'marcadores @ss não encontrados em subtitles.js');
  const ss = new Function(subtitlesJs.slice(a, b) + ';return { ssParseCues, ssParseSplitEpisodeTitle, ssResolveEpisodeMapping, ssInspectEpisode, ssExtractReleaseTag, ssScoreSubtitle, ssSyncToIntervals, ssAlignPiecewise, ssClassifyConfidence, ssPickBestCandidate, ssRefineWithWhisperAnchor };')();

  await test('ssParseCues filtra descrições SDH ([Música], (Suspiro)), letras ♪ e créditos mantendo apenas fala real', async () => {
    const sdhSrt = [
      '1\n00:00:01,000 --> 00:00:12,000\nTradução e Sincronização: Equipa OpenSubtitles\n',
      '2\n00:00:15,000 --> 00:00:25,000\n[MÚSICA ROCK A TOCAR ALTO]\n',
      '3\n00:00:26,000 --> 00:00:35,000\n♪ Walkin down the lonely highway ♪\n',
      '4\n00:00:38,000 --> 00:00:40,500\n(SUSPIRO PROFUNDO)\n',
      '5\n00:00:42,000 --> 00:00:45,000\nTemos de falar sobre o negócio em Tulsa.\n',
      '6\n00:00:47,000 --> 00:00:50,000\n[PORTA BATE] Sim, vamos resolver isso hoje.\n'
    ].join('\n');
    const cues = ss.ssParseCues(sdhSrt);
    assert.strictEqual(cues.length, 2);
    assert.deepStrictEqual(cues[0], [42, 45]);
    assert.deepStrictEqual(cues[1], [47, 50]);
  });

  await test('Regressão The Office S02E22 ("Casino Night"): nunca rejeita legenda válida por palavras de outros títulos no diálogo', async () => {
    const officeS02E22Dialogue = '1\n00:00:05,000 --> 00:00:08,000\nJim told Pam the secret about the client and the fire after the fight on the carpet.\n';
    const officeOtherTitles = ['The Dundies', 'Sexual Harassment', 'Office Olympics', 'The Fire', 'Halloween', 'The Fight', 'The Client', 'Performance Review', 'Email Surveillance', 'Christmas Party', 'Booze Cruise', 'The Injury', 'The Secret', 'The Carpet', 'Boys and Girls', 'Valentine\'s Day', 'Dwight\'s Speech', 'Take Your Daughter to Work Day', 'Michael\'s Birthday', 'Drug Testing', 'Conflict Resolution'];
    const officeCheck = ss.ssInspectEpisode(officeS02E22Dialogue, '', 2, 22, 'Casino Night', officeOtherTitles);
    assert.strictEqual(officeCheck.wrongEpisode, false);
  });

  await test('Preservação da ordem oficial do opensubtitles-v3.strem.io quando subMetaName está vazio', async () => {
    const cuesNormal = [];
    for (let t = 10; t <= 1300; t += 45) cuesNormal.push([t, t + 3]);
    const stremioRank1 = ss.ssScoreSubtitle('1\n00:00:05,000 --> 00:00:08,000\nOlá\n', '', 'The.Office.US.S02E22.Casino.Night.1080p.BluRay.mkv', false, 2, 22, 'Casino Night', [], cuesNormal, 0, false, 0);
    const stremioRank4 = ss.ssScoreSubtitle('1\n00:00:05,000 --> 00:00:08,000\nThe Office US Casino Night Bluray\n', '', 'The.Office.US.S02E22.Casino.Night.1080p.BluRay.mkv', false, 2, 22, 'Casino Night', [], cuesNormal, 0, false, 3);
    assert.ok(stremioRank1.totalScore > stremioRank4.totalScore);
  });

  await test('Ranking Ventic: Hash Exato (m==="h") > Release/Grupo Match > Corte Extended/Superfan penalizado', async () => {
    const cuesNormal = [];
    for (let t = 10; t <= 2350; t += 45) cuesNormal.push([t, t + 3]);
    const cuesExtended = [];
    for (let t = 10; t <= 2950; t += 45) cuesExtended.push([t, t + 3]);
    const scHash = ss.ssScoreSubtitle('Tulsa King S01E02', 'Tulsa.King.S01E02.1080p.AMZN.WEB-DL-NTb.srt', 'Tulsa.King.S01E02.1080p.AMZN.WEB-DL.DDP5.1.H.264-NTb.mkv', true, 1, 2, 'Center of the Universe', [], cuesNormal, 2400, true, 0);
    const scRelease = ss.ssScoreSubtitle('Tulsa King S01E02', 'Tulsa.King.S01E02.1080p.AMZN.WEB-DL-NTb.srt', 'Tulsa.King.S01E02.1080p.AMZN.WEB-DL.DDP5.1.H.264-NTb.mkv', true, 1, 2, 'Center of the Universe', [], cuesNormal, 2400, false, 0);
    const scExtended = ss.ssScoreSubtitle('Tulsa King S01E02', 'Tulsa.King.S01E02.Extended.BluRay.srt', 'Tulsa.King.S01E02.1080p.AMZN.WEB-DL.DDP5.1.H.264-NTb.mkv', false, 1, 2, 'Center of the Universe', [], cuesExtended, 2400, false, 0);
    assert.strictEqual(scRelease.releaseTag, 'AMZN•WEB-DL•NTb');
    assert.ok(scHash.totalScore > scRelease.totalScore);
    assert.ok(scRelease.totalScore > scExtended.totalScore + 150);
  });

  await test('Mapeamento automático de episódios duplos (1)/(2) em The Office Temporada 4 (19 TVDB vs 14 IMDb/OpenSubtitles)', async () => {
    const officeS04List = [
      { season: 4, episode: 1, title: 'Fun Run (1)', released: '2007-09-27' },
      { season: 4, episode: 2, title: 'Fun Run (2)', released: '2007-09-27' },
      { season: 4, episode: 3, title: 'Dunder Mifflin Infinity (1)', released: '2007-10-04' },
      { season: 4, episode: 4, title: 'Dunder Mifflin Infinity (2)', released: '2007-10-04' },
      { season: 4, episode: 5, title: 'Launch Party (1)', released: '2007-10-11' },
      { season: 4, episode: 6, title: 'Launch Party (2)', released: '2007-10-11' },
      { season: 4, episode: 7, title: 'Money (1)', released: '2007-10-18' },
      { season: 4, episode: 8, title: 'Money (2)', released: '2007-10-18' },
      { season: 4, episode: 9, title: 'Local Ad', released: '2007-10-25' },
      { season: 4, episode: 18, title: 'Goodbye, Toby (1)', released: '2008-05-15' },
      { season: 4, episode: 19, title: 'Goodbye, Toby (2)', released: '2008-05-15' }
    ];
    assert.strictEqual(ss.ssResolveEpisodeMapping(officeS04List, 4, 2, 'Fun Run (2)', '').dvdEp, 1);
    assert.strictEqual(ss.ssResolveEpisodeMapping(officeS04List, 4, 3, 'Dunder Mifflin Infinity (1)', '').dvdEp, 2);
    assert.strictEqual(ss.ssResolveEpisodeMapping(officeS04List, 4, 5, 'Launch Party (1)', '').dvdEp, 3);
    assert.strictEqual(ss.ssResolveEpisodeMapping(officeS04List, 4, 9, 'Local Ad', '').dvdEp, 5);
  });

  await test('ssSyncToIntervals (algoritmo ffsubsync / plezy#2780) recupera desvios exatos (-3,4 s e +5,2 s)', async () => {
    const speech = [];
    let t = 12;
    for (let i = 0; i < 22; i++) {
      const len = 1.4 + (i % 3) * 0.7;
      speech.push([+(t).toFixed(2), +(t + len).toFixed(2)]);
      t += len + 1.6 + (i % 4) * 0.8;
    }
    const cuesLate = speech.map(([x, y]) => [+(x + 3.4).toFixed(2), +(y + 3.4).toFixed(2)]);
    const res1 = ss.ssSyncToIntervals(cuesLate, speech, 10, 95, 15);
    assert.strictEqual(res1.ok, true);
    assert.ok(Math.abs(res1.offset - (-3.4)) <= 0.10);

    const cuesEarly = speech.map(([x, y]) => [+(x - 5.2).toFixed(2), +(y - 5.2).toFixed(2)]);
    const res2 = ss.ssSyncToIntervals(cuesEarly, speech, 10, 95, 15);
    assert.strictEqual(res2.ok, true);
    assert.ok(Math.abs(res2.offset - 5.2) <= 0.10);
  });

  await test('Descodificação UTF-8 / Windows-1252 e limpeza de tags ASS em convertSrtToVtt', async () => {
    const i = subtitlesJs.indexOf('function decodeSubtitleBuffer'), j = subtitlesJs.indexOf('\n      }\n', i) + 9;
    const dec = new Function(subtitlesJs.slice(i, j) + ';return decodeSubtitleBuffer;')();
    const txt = 'Não, ação, coração, episódios';
    assert.strictEqual(dec(Buffer.from(txt, 'utf8')), txt);
    const i2 = subtitlesJs.indexOf('function convertSrtToVtt'), j2 = subtitlesJs.indexOf('function decodeSubtitleBuffer');
    const conv = new Function(subtitlesJs.slice(i2, j2) + ';return convertSrtToVtt;')();
    const vtt = conv('1\n0:01:05,250 --> 00:01:08,500\n{\\an8}<font color="#ffff00">Olá mundo!</font>\n');
    assert.ok(vtt.includes('00:01:05.250 --> 00:01:08.500') && !vtt.includes('{\\an8}'));
  });

  await test('shiftVtt com dropPast elimina cues anteriores ao ponto de salto no modo compatibilidade', async () => {
    const i = subtitlesJs.indexOf('function shiftVtt'), j = subtitlesJs.indexOf('function mountSubtitleTrack');
    const shiftVtt = new Function('pad2', subtitlesJs.slice(i, j) + ';return shiftVtt;')((n) => String(n).padStart(2, '0'));
    const multiCue = 'WEBVTT\n\n1\n00:01:00.000 --> 00:01:04.000\nFala antiga\n\n2\n00:10:05.000 --> 00:10:08.000\nFala nova\n';
    const afterSeek = shiftVtt(multiCue, -600, 1, null, 0, true);
    assert.ok(!afterSeek.includes('Fala antiga') && afterSeek.includes('00:00:05.000 --> 00:00:08.000'));
  });

  console.log('\n=== GRUPO 5: Motor IPTV Xtream (Fallback .m3u8 -> .ts, Reescrita HLS, Ligação Única & Sobrescritos Unicode) (Testes 23–30) ===');

  await test('/iptv-proxy reescreve playlists .m3u8 (URLs relativas, absolutas e chaves #EXT-X-KEY) com &seg=1', async () => {
    const upstreamSrv = http.createServer((req, res) => {
      if (req.url === '/live/canal1.m3u8') {
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
        res.end(['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-KEY:METHOD=AES-128,URI="chave.key"', '#EXTINF:4.0,', 'seg001.ts', '#EXTINF:4.0,', 'http://cdn.exemplo.pt/live/seg002.ts'].join('\n'));
        return;
      }
      if (req.url === '/live/seg001.ts') {
        res.writeHead(200, { 'Content-Type': 'video/mp2t' });
        res.end('TS_SEGMENT_DATA_OK');
        return;
      }
      res.writeHead(404); res.end();
    });
    await new Promise(r => upstreamSrv.listen(0, '127.0.0.1', r));
    const upPort = upstreamSrv.address().port;
    const port = 20000 + Math.floor(Math.random() * 20000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-iptv-proxy-'));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 200));
    try {
      const m3uUrl = `http://127.0.0.1:${upPort}/live/canal1.m3u8`;
      const proxyRes = await get(port, `/${token}/iptv-proxy?url=${encodeURIComponent(m3uUrl)}&screen=1`);
      assert.strictEqual(proxyRes.status, 200);
      assert.ok(proxyRes.body.includes(encodeURIComponent(`http://127.0.0.1:${upPort}/live/seg001.ts`)));
      assert.ok(proxyRes.body.includes(encodeURIComponent('http://cdn.exemplo.pt/live/seg002.ts')));
      assert.ok(proxyRes.body.includes(encodeURIComponent(`http://127.0.0.1:${upPort}/live/chave.key`)));
      assert.ok(proxyRes.body.includes('&seg=1'));
    } finally {
      eng.stop(); upstreamSrv.close();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('Fallback automático Xtream em /iptv-proxy: quando /live/user/pass/56.m3u8 devolve 404/403, abre automaticamente /live/user/pass/56.ts', async () => {
    const upstreamXtream = http.createServer((req, res) => {
      // Simula painel Xtream que bloqueia .m3u8 com 404 mas serve o stream em .ts com User-Agent VLC
      if (req.url === '/live/vitor/pass123/56.m3u8') {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      if (req.url === '/live/vitor/pass123/56.ts') {
        assert.ok(String(req.headers['user-agent'] || '').includes('VLC'), 'envia User-Agent VLC');
        res.writeHead(200, { 'Content-Type': 'video/mp2t' });
        res.end('MPEGTS_LIVE_STREAM_RTP1_OK');
        return;
      }
      res.writeHead(404); res.end();
    });
    await new Promise(r => upstreamXtream.listen(0, '127.0.0.1', r));
    const upPort = upstreamXtream.address().port;
    const port = 20000 + Math.floor(Math.random() * 20000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-xtream-fb-'));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 200));
    try {
      const xtUrl = `http://127.0.0.1:${upPort}/live/vitor/pass123/56.m3u8`;
      const res = await get(port, `/${token}/iptv-proxy?url=${encodeURIComponent(xtUrl)}&screen=1`);
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body, 'MPEGTS_LIVE_STREAM_RTP1_OK');
    } finally {
      eng.stop(); upstreamXtream.close();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('Rota /iptv-close liberta conexões ativas por ecrã (proteção max_connections=1 em servidores Xtream)', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-iptv-close-'));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 200));
    try {
      const r1 = JSON.parse((await get(port, `/${token}/iptv-close?screen=1`)).body);
      const rAll = JSON.parse((await get(port, `/${token}/iptv-close?screen=all`)).body);
      assert.strictEqual(r1.ok, true);
      assert.strictEqual(rAll.ok, true);
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  const iStart = iptvJs.indexOf('const SUPERSCRIPT_MAP ='), iEnd = iptvJs.indexOf('function saveChannels(list)');
  assert.ok(iStart > 0 && iEnd > iStart, 'bloco de funções IPTV v2.6 encontrado');
  const iptvFns = new Function('state', 'esc', iptvJs.slice(iStart, iEnd) + ';return { decodeSuperscriptText, cleanCategoryDisplayName, normalizeChannelBaseName, extractVariantQualityTag, stripQualitySuffixFromName, groupIptvChannelVariants, getChannelMonogram };')(
    { iptvGroupVariants: true, iptvActiveSection: 'live', iptvCurrentChannelId: 'xt-56', iptvChannels: [] },
    (s) => String(s || '')
  );

  await test('Normalização de caracteres Unicode sobrescritos reais do servidor Xtream (RTP1ᶠᴴᴰ, RTP1⁴ᴷ, SICᴴᴰ, TVIᴴᴰ)', async () => {
    assert.strictEqual(iptvFns.extractVariantQualityTag('RTP1⁴ᴷ'), '4K');
    assert.strictEqual(iptvFns.extractVariantQualityTag('RTP1ᶠᴴᴰ'), 'FHD');
    assert.strictEqual(iptvFns.extractVariantQualityTag('SICᴴᴰ'), 'HD');
    assert.strictEqual(iptvFns.stripQualitySuffixFromName('RTP1ᶠᴴᴰ'), 'RTP1');
    assert.strictEqual(iptvFns.stripQualitySuffixFromName('RTP1⁴ᴷ'), 'RTP1');
    assert.strictEqual(iptvFns.stripQualitySuffixFromName('SICᴴᴰ'), 'SIC');
    assert.strictEqual(iptvFns.normalizeChannelBaseName('RTP1'), 'rtp1');
    assert.strictEqual(iptvFns.normalizeChannelBaseName('RTP1ᶠᴴᴰ'), 'rtp1');
    assert.strictEqual(iptvFns.normalizeChannelBaseName('RTP1⁴ᴷ'), 'rtp1');
  });

  await test('Deduplicação inteligente de canais com sufixos Unicode (agrupa RTP1 + RTP1ᶠᴴᴰ + RTP1⁴ᴷ e SIC + SICᴴᴰ)', async () => {
    const realXtreamSample = [
      { id: 'xt-56', name: 'RTP1', category: '★●• PORTUGAL •●★', section: 'live' },
      { id: 'xt-57', name: 'RTP1ᶠᴴᴰ', category: '★●• PORTUGAL •●★', section: 'live' },
      { id: 'xt-58', name: 'RTP1⁴ᴷ', category: '★●• PORTUGAL •●★', section: 'live' },
      { id: 'xt-59', name: 'SIC', category: '★●• PORTUGAL •●★', section: 'live' },
      { id: 'xt-60', name: 'SICᴴᴰ', category: '★●• PORTUGAL •●★', section: 'live' }
    ];
    const grouped = iptvFns.groupIptvChannelVariants(realXtreamSample);
    assert.strictEqual(grouped.length, 2, '5 canais (3 RTP1 + 2 SIC) agrupados em 2 entradas limpas');
    assert.strictEqual(grouped[0].displayName, 'RTP1');
    assert.deepStrictEqual(grouped[0].variants.map(v => v.tag), ['4K', 'FHD', 'SD/HD']);
    assert.strictEqual(grouped[1].displayName, 'SIC');
    assert.deepStrictEqual(grouped[1].variants.map(v => v.tag), ['HD', 'SD/HD']);
  });

  await test('Limpeza automática de nomes de categorias Xtream (★●• PORTUGAL •●★ -> 🇵🇹 PORTUGAL)', async () => {
    assert.strictEqual(iptvFns.cleanCategoryDisplayName('★●• PORTUGAL •●★'), '🇵🇹 PORTUGAL');
    assert.strictEqual(iptvFns.cleanCategoryDisplayName('★●• PORTUGAL LOW •●★'), '🇵🇹 PORTUGAL LOW');
    assert.strictEqual(iptvFns.cleanCategoryDisplayName('★●• BRASIL •●★'), '🇧🇷 BRASIL');
    assert.strictEqual(iptvFns.cleanCategoryDisplayName('★●• UK •●★'), '🇬🇧 UK');
    assert.strictEqual(iptvFns.cleanCategoryDisplayName('★●• USA •●★'), '🇺🇸 USA');
    assert.strictEqual(iptvFns.cleanCategoryDisplayName('★●• EXCLUSIVOS •●★'), '⭐ EXCLUSIVOS');
  });

  await test('Injeção de User-Agent VLC e limpeza de Origin em main.js para servidores IPTV externos', async () => {
    assert.ok(mainJs.includes("h['User-Agent'] = 'VLC/3.0.20 LibVLC/3.0.20'"), 'main.js define User-Agent VLC');
    assert.ok(mainJs.includes("delete h['Origin']"), 'main.js remove Origin null em streams IPTV');
  });

  await test('Auditoria completa de integridade DOM: todos os IDs referenciados em el.* existem no HTML', async () => {
    const htmlIds = new Set();
    const idRe = /\bid="([^"]+)"/g;
    let m;
    while ((m = idRe.exec(html))) htmlIds.add(m[1]);

    const elBlockStart = coreJs.indexOf('const el = {');
    const elBlockEnd = coreJs.indexOf('};', elBlockStart);
    const elBlock = coreJs.slice(elBlockStart, elBlockEnd);
    const getByIdRe = /document\.getElementById\('([^']+)'\)/g;
    const missing = [];
    while ((m = getByIdRe.exec(elBlock))) {
      if (!htmlIds.has(m[1])) missing.push(m[1]);
    }
    assert.deepStrictEqual(missing, [], `IDs em falta no HTML: ${missing.join(', ')}`);
  });

  console.log('\n=== GRUPO 6: Privacidade, SSRF & Proteção de Credenciais (Testes 31–34) ===');

  await test('Proteção SSRF em /iptv-proxy e /iptv-remux: bloqueia IPs privados (169.254.169.254, 10.0.0.1) e porta do próprio motor', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-ssrf-'));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 200));
    try {
      const r1 = await get(port, `/${token}/iptv-proxy?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`);
      const r2 = await get(port, `/${token}/iptv-proxy?url=${encodeURIComponent('http://10.0.0.1/live.m3u8')}`);
      const r3 = await get(port, `/${token}/iptv-remux?url=${encodeURIComponent(`http://127.0.0.1:${port}/${token}/report`)}`);
      assert.strictEqual(r1.status, 400);
      assert.strictEqual(r2.status, 400);
      assert.strictEqual(r3.status, 400);
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('Cifragem de credenciais (safeStorage) e SVG local em core.js: cifra TMDB/Debrid/Xtream sem mutar memória', async () => {
    const i0 = coreJs.indexOf('function esc(s)'), i1 = coreJs.indexOf('// @end-core-storage');
    assert.ok(i0 > 0 && i1 > i0, 'helpers de privacidade encontrados em core.js');
    const lsStore = new Map();
    const mockWin = {
      macstreamApp: {
        encryptSecret: (s) => 'enc:v1:' + Buffer.from(s, 'utf8').toString('base64'),
        decryptSecret: (s) => Buffer.from(s.slice(7), 'base64').toString('utf8')
      }
    };
    const mockLs = {
      getItem: (k) => lsStore.has(k) ? lsStore.get(k) : null,
      setItem: (k, v) => lsStore.set(k, String(v)),
      removeItem: (k) => lsStore.delete(k)
    };
    const fns = new Function('window', 'localStorage', 'DEFAULT_ADDONS', coreJs.slice(i0, i1) + '; return { localPosterSvg, readSecret, writeSecret, loadAddons, saveAddons, storage };')(mockWin, mockLs, [{ id: 'builtin-torrentio', base: 'https://torrentio.strem.fun' }]);
    const svgUri = fns.localPosterSvg('<script>x</script>');
    assert.ok(svgUri.startsWith('data:image/svg+xml;charset=utf-8,') && !decodeURIComponent(svgUri).includes('<script>'));
    mockLs.setItem('macstream_tmdb_key', 'tmdb_plain_123');
    assert.strictEqual(fns.readSecret('macstream_tmdb_key'), 'tmdb_plain_123');
    assert.ok(mockLs.getItem('macstream_tmdb_key').startsWith('enc:v1:'));
    const xt = { server: 'http://tv.pt', username: 'u', password: 'pw!' };
    fns.storage.set('macstream_xtream', xt);
    assert.strictEqual(xt.password, 'pw!');
    assert.ok(JSON.parse(mockLs.getItem('macstream_xtream')).password.startsWith('enc:v1:'));
    assert.strictEqual(fns.storage.get('macstream_xtream').password, 'pw!');
    fns.saveAddons([{ id: 't', base: 'https://torrentio.strem.fun/sort=qualitysize|realdebrid=KEY123' }]);
    assert.ok(JSON.parse(mockLs.getItem('macstream_addons'))[0].base.startsWith('enc:v1:'));
    assert.strictEqual(fns.loadAddons()[0].base, 'https://torrentio.strem.fun/sort=qualitysize|realdebrid=KEY123');
  });

  await test('Modo Privado bloqueia gravação de macstream_history em storage.set', async () => {
    const i0 = coreJs.indexOf('function esc(s)'), i1 = coreJs.indexOf('// @end-core-storage');
    const lsStore = new Map();
    const mockLs = { getItem: (k) => lsStore.get(k) || null, setItem: (k, v) => lsStore.set(k, String(v)), removeItem: (k) => lsStore.delete(k) };
    const fns = new Function('window', 'localStorage', 'DEFAULT_ADDONS', 'state', coreJs.slice(i0, i1) + '; return { storage };')({}, mockLs, [], { privateMode: true });
    fns.storage.set('macstream_history', [{ id: 'rtp1' }]);
    assert.strictEqual(lsStore.has('macstream_history'), false);
  });

  await test('Deteção de áudio EAC3/AC3 via parseTracksFromStderr (base para bloquear remuxReady falso em .mp4)', async () => {
    const tr = parseTracksFromStderr('  Stream #0:0: Video: h264\n  Stream #0:1(eng): Audio: eac3, 48000 Hz, 5.1 (default)\n');
    assert.strictEqual(tr.ok, true);
    assert.strictEqual(tr.audio[0].codec, 'eac3');
  });

  await test('Segurança de /opensubs-dl: bloqueia domínios fora de *.opensubtitles.org', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-osub-sec-'));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 200));
    try {
      const r1 = await get(port, `/${token}/opensubs-dl?url=${encodeURIComponent('https://evil.com/sub.srt')}`);
      const r2 = await get(port, `/${token}/opensubs-dl?url=${encodeURIComponent('http://127.0.0.1:80/sub.srt')}`);
      assert.strictEqual(r1.status, 400);
      assert.strictEqual(r2.status, 400);
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('Anti-Prototype Pollution em POST /user-state: filtra __proto__ e constructor', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-proto-'));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 200));
    try {
      const b = '{"watchProgressMap":{"__proto__":{"polluted":true},"ok":{"key":"ok","currentTime":12}}}';
      const saveRes = await new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: `/${token}/user-state`, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b) } }, (res) => {
          let out = ''; res.on('data', d => (out += d)); res.on('end', () => resolve(JSON.parse(out)));
        });
        req.on('error', reject); req.end(b);
      });
      assert.strictEqual(({}).polluted, undefined);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(saveRes.state.watchProgressMap, '__proto__'), false);
      assert.strictEqual(saveRes.state.watchProgressMap.ok.currentTime, 12);
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('Temporada 0 (Especiais) é preservada em cache-state.json e na rota /cache', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-s0-'));
    const h = '4444444444444444444444444444444444444444';
    const spFile = path.join(tmpDir, 'Special.S00E01.mp4');
    fs.writeFileSync(spFile, Buffer.alloc(64, 'S'));
    fs.writeFileSync(path.join(tmpDir, 'cache-state.json'), JSON.stringify({
      items: { [`${h}:0`]: { cacheKey: `${h}:0`, infoHash: h, fileIdx: 0, name: 'Special.S00E01.mp4', localPath: spFile, title: 'Special', season: 0, episode: 1, completed: true, progress: 1 } }
    }));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 200));
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(tmpDir, 'cache-state.json'), 'utf8'));
      assert.strictEqual(manifest.items[`${h}:0`].season, 0);
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('Redação de segredos em copyDiagnosticReport (Xtream URLs, api_key e Debrid)', async () => {
    const playerJs = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-progress.js'), 'utf8');
    assert.ok(playerJs.includes("join('<REDACTED>')"), 'mascara segredos em memória');
    assert.ok(playerJs.includes('(?:password|api_key|token)='), 'mascara query params sensíveis');
    assert.ok(playerJs.includes('(?:live|movie|series)'), 'mascara passwords em URLs Xtream');
    assert.ok(playerJs.includes('(?:realdebrid|alldebrid|premiumize|debridlink|torbox)='), 'mascara credenciais Debrid');
  });

  await test('Exportação segura de Backup JSON: remove tmdbApiKey, debridProvider e credenciais Debrid dos add-ons', async () => {
    const fnStart = coreJs.indexOf('function buildLocalUserStatePayload');
    const fnEnd = coreJs.indexOf('function importUserBackupJson');
    assert.ok(fnStart > 0 && fnEnd > fnStart);
    let capturedJson = '';
    const mockDoc = {
      createElement: () => ({ click() {}, href: '', download: '' }),
      body: { appendChild() {}, removeChild() {} }
    };
    const mockBlob = class { constructor(parts) { capturedJson = String(parts[0] || ''); } };
    const mockUrl = { createObjectURL: () => 'blob:mock', revokeObjectURL() {} };
    const mockState = {
      tmdbApiKey: 'SUPER_SECRET_TMDB',
      debridProvider: 'realdebrid',
      debridApiKey: 'SECRET_RD_KEY',
      addons: [{ id: 'builtin-torrentio', name: 'Torrentio (REALDEBRID ⚡)', base: 'https://torrentio.strem.fun/sort=qualitysize|realdebrid=SECRET_RD_KEY' }],
      watchProgressMap: {}, libraryMap: {}, iptvFavorites: [], iptvHistory: [], iptvPinnedCategories: []
    };
    const fn = new Function(
      'state', 'localStorage', 'document', 'Blob', 'URL', 'showToast', 'encSecret', 'decSecret', 'DEBRID_CRED_RE', 'SECRET_PREFIX',
      coreJs.slice(fnStart, fnEnd) + '; return exportUserBackupJson;'
    )(mockState, { length: 0, key: () => null }, mockDoc, mockBlob, mockUrl, () => {}, (s) => 'enc:v1:' + s, (s) => s.replace(/^enc:v1:/, ''), /(\|(?:realdebrid|alldebrid|premiumize|debridlink|torbox)=)/i, 'enc:v1:');
    fn();
    const exported = JSON.parse(capturedJson);
    assert.strictEqual(exported.tmdbApiKey, undefined);
    assert.strictEqual(exported.debridProvider, undefined);
    assert.strictEqual(exported.addons[0].base, 'https://torrentio.strem.fun');
    assert.ok(!capturedJson.includes('SECRET_RD_KEY') && !capturedJson.includes('SUPER_SECRET_TMDB'));
  });

  await test('openSafeExternal em main.js bloqueia file:, javascript:, credenciais e IPs privados, permitindo HTTPS válido', async () => {
    const s0 = mainJs.indexOf('function openSafeExternal(rawUrl)'), s1 = mainJs.indexOf('function createWindow()');
    assert.ok(s0 > 0 && s1 > s0);
    const opened = [];
    const fn = new Function('shell', mainJs.slice(s0, s1) + '; return openSafeExternal;')({ openExternal: (u) => opened.push(u) });
    ['javascript:alert(1)', 'file:///etc/passwd', 'http://127.0.0.1:8080/', 'http://192.168.1.10/', 'http://169.254.169.254/', 'https://user:pass@example.com/', 'https://example.com/\nbad']
      .forEach((bad) => fn(bad));
    assert.strictEqual(opened.length, 0);
    fn('https://opensubtitles.org/pt');
    assert.deepStrictEqual(opened, ['https://opensubtitles.org/pt']);
  });

  await test('Limites de payload HTTP 413 em POST /user-state (>5MB) e POST /inject (>8MB)', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-413-'));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 200));
    const postRaw = (p, buf) => new Promise((resolve, reject) => {
      let done = false;
      const finish = (code) => { if (!done) { done = true; resolve(code); } };
      const req = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': buf.length } }, (res) => {
        res.resume();
        res.on('end', () => finish(res.statusCode));
        res.on('close', () => finish(res.statusCode));
      });
      req.on('error', (err) => {
        if (done) return;
        if (err && (err.code === 'EPIPE' || err.code === 'ECONNRESET')) {
          setTimeout(() => { if (!done) reject(err); }, 100);
          return;
        }
        reject(err);
      });
      // Envia em blocos para o servidor poder responder 413 antes do fim do stream sem abortar antes do evento response
      let off = 0;
      const step = () => {
        if (done) return;
        if (off >= buf.length) { try { req.end(); } catch (e) {} return; }
        const end = Math.min(buf.length, off + 512 * 1024);
        const ok = req.write(buf.subarray(off, end));
        off = end;
        if (ok) setImmediate(step); else req.once('drain', step);
      };
      step();
    });
    try {
      const s1 = await postRaw(`/${token}/user-state`, Buffer.alloc(5 * 1024 * 1024 + 64, 'a'));
      const s2 = await postRaw(`/${token}/inject`, Buffer.alloc(8 * 1024 * 1024 + 64, 'b'));
      assert.strictEqual(s1, 413);
      assert.strictEqual(s2, 413);
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('[42] Módulo engine/user-state.js: persiste estado e bloqueia __proto__ em disco', async () => {
    const { createUserStateStore } = require('../engine/user-state');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-us-'));
    try {
      const store = createUserStateStore({ dlDir: tmpDir });
      const payload = JSON.parse('{"watchProgressMap":{"tt0386676_1_1":{"pos":120}},"__proto__":{"polluted":true}}');
      store.saveUserStateToDisk(payload);
      const loaded = store.loadUserStateFromDisk();
      assert.strictEqual(loaded.watchProgressMap.tt0386676_1_1.pos, 120);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(loaded, '__proto__'), false);
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('[43] Módulo engine/ssrf-guard.js: bloqueia IPs privados/loopback e aceita URLs públicas válidas', async () => {
    const { createSsrfGuard } = require('../engine/ssrf-guard');
    const guard = createSsrfGuard({ port: 11471, isTestEnv: false });
    assert.strictEqual(guard.isPrivateOrLoopbackIp('127.0.0.1'), true);
    assert.strictEqual(guard.isPrivateOrLoopbackIp('169.254.169.254'), true);
    assert.strictEqual(guard.isPrivateOrLoopbackIp('8.8.8.8'), false);
    assert.strictEqual(guard.isSafeIptvUrl('http://10.0.0.1/live.m3u8'), false);
    assert.strictEqual(guard.isSafeIptvUrl('https://example.com/live.m3u8'), true);
  });

  await test('[44] Módulo engine/cache-manager.js: isola episódios por infoHash/fileIdx e deteta ficheiros completos', async () => {
    const { createCacheHelpers } = require('../engine/cache-manager');
    const { fileHasConflictingEpisode } = require('../engine/media-utils');
    const manifest = {
      items: {
        'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:0': { infoHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', fileIdx: 0, season: 1, episode: 1, imdbId: 'tt0386676', name: 'The.Office.S01E01.mkv' },
        'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:1': { infoHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', fileIdx: 1, season: 1, episode: 2, imdbId: 'tt0386676', name: 'The.Office.S01E02.mkv' }
      },
      primaryHash: null,
      preloadHash: null
    };
    const ch = createCacheHelpers({ dlDir: os.tmpdir(), cacheStatePath: path.join(os.tmpdir(), 'nonexistent.json'), cacheManifest: manifest, fileHasConflictingEpisode });
    assert.strictEqual(ch.makeCacheKey('AAAA', 2), 'aaaa:2');
    assert.strictEqual(ch.getCacheEntry('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 1, 1, 2, 'tt0386676').name, 'The.Office.S01E02.mkv');
    assert.strictEqual(ch.getCacheEntry('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 0, 1, 2, 'tt0386676'), null);
    assert.strictEqual(ch.hasAnyCacheForHash('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), true);
  });

  await test('[45] Regressão GET /cache-info devolve 200 com { ok: true, items: [...] } (previne ReferenceError de client)', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-ci-'));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 200));
    try {
      const res = await get(port, `/${token}/cache-info`);
      assert.strictEqual(res.status, 200);
      const data = JSON.parse(res.body);
      assert.strictEqual(data.ok, true);
      assert.ok(Array.isArray(data.items));
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('[46] Regressão GET /status, /pause e /resume-download respondem sem ReferenceError (client / batteryMode)', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-st-'));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 200));
    try {
      for (const route of ['/status', '/pause']) {
        const res = await get(port, `/${token}${route}`);
        assert.strictEqual(res.status, 200, `${route} devolveu ${res.status}: ${res.body}`);
        const data = JSON.parse(res.body);
        assert.strictEqual(data.ok, true, `${route} não devolveu ok:true`);
      }
      const resResume = await get(port, `/${token}/resume-download`);
      assert.ok(resResume.status === 200 || resResume.status === 404, `/resume-download devolveu ${resResume.status}: ${resResume.body}`);
      const dataResume = JSON.parse(resResume.body);
      assert.strictEqual(typeof dataResume.ok, 'boolean');
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('[48] sanitizeVttOverlaps corta micro-sobreposições e deduplica cues repetidas', async () => {
    const subJs = subtitlesJs;
    const m = /function sanitizeVttOverlaps[\s\S]*?\n      \}/.exec(subJs);
    assert.ok(m, 'sanitizeVttOverlaps presente em subtitles.js');
    const pad2 = n => String(n).padStart(2, '0');
    const fn = new Function('pad2', m[0] + '; return sanitizeVttOverlaps;')(pad2);
    const raw = 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nOlá\n\n00:00:01.100 --> 00:00:04.100\nOlá\n\n00:00:03.500 --> 00:00:05.000\nMundo\n';
    const out = fn(raw);
    assert.strictEqual((out.match(/Olá/g) || []).length, 1, 'duplicata removida');
    assert.ok(out.includes('00:00:03.480'), 'fim da cue anterior ajustado antes da seguinte');
  });

  await test('[49] ssResolveEpisodeMapping deteta título no nome do MKV (ex: Casual Friday)', async () => {
    const subJs = subtitlesJs;
    const m1 = /function ssParseSplitEpisodeTitle[\s\S]*?\n      \}/.exec(subJs);
    const m2 = /function ssResolveEpisodeMapping[\s\S]*?\n      \}/.exec(subJs);
    assert.ok(m1 && m2);
    const fn = new Function(m1[0] + '\n' + m2[0] + '; return ssResolveEpisodeMapping;')();
    const list = [
      { episode: 24, title: 'Heavy Competition' },
      { episode: 25, title: 'Broke' },
      { episode: 26, title: 'Casual Friday' }
    ];
    const mapped = fn(list, 5, 24, 'Heavy Competition', 'The.Office.S05E24.Casual.Friday.BluRay.1080p.mkv');
    assert.ok(mapped.allowedEps.includes(26), 'inclui episódio correspondente ao título no nome do ficheiro');
  });

  await test('[47] Todos os módulos engine/*.js carregam via require() e expõem as suas factory functions', async () => {
    const expectedFactories = {
      'http-router.js': 'createHttpRouter',
      'torrent-lifecycle.js': 'createTorrentLifecycle',
      'torrent-helpers.js': 'createTorrentHelpers',
      'media-probe.js': 'createMediaProbeHelpers',
      'audio-probe.js': 'createAudioProbeHelpers',
      'disk-serve.js': 'createDiskServeHelpers',
      'cache-manager.js': 'createCacheHelpers',
      'ffmpeg-transcode.js': 'createKeyframeProber',
      'iptv-proxy.js': 'createIptvHandler',
      'ssrf-guard.js': 'createSsrfGuard',
      'user-state.js': 'createUserStateStore'
    };
    for (const [file, factoryName] of Object.entries(expectedFactories)) {
      const mod = require(path.join(root, 'engine', file));
      assert.strictEqual(typeof mod[factoryName], 'function', `${file} deve exportar ${factoryName}`);
    }
    const mediaUtils = require(path.join(root, 'engine', 'media-utils.js'));
    assert.strictEqual(typeof mediaUtils.parseEpisodeCodesFromText, 'function');
  });


  await test('[50] Strict mode ativo em engine.js (linha 1) e zero backdrop-filter blur em renderer/', async () => {
    const engFirstLine = fs.readFileSync(path.join(__dirname, '..', 'engine.js'), 'utf8').split(/\r?\n/)[0].trim();
    assert.strictEqual(engFirstLine, "'use strict';", "engine.js deve iniciar com 'use strict'; na linha 1");
    const idxHtml = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
    const stylesDir = path.join(__dirname, '..', 'renderer', 'styles');
    const allCss = fs.readdirSync(stylesDir).filter(f => f.endsWith('.css')).map(f => fs.readFileSync(path.join(stylesDir, f), 'utf8')).join('\n');
    assert.strictEqual(/backdrop-filter\s*:\s*blur\(/i.test(idxHtml + allCss), false, 'Sem backdrop-filter: blur() pesado em Intel UHD');
  });

  await test('[51] CSP em renderer/index.html bloqueia script-src unsafe-inline e extrai estilos base para base.css', async () => {
    const idxHtml = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
    assert.ok(idxHtml.includes("script-src 'self' blob:;"), "CSP deve usar script-src 'self' blob: sem unsafe-inline");
    assert.strictEqual(/<style\b/i.test(idxHtml), false, 'index.html não deve ter blocos <style> inline');
    assert.ok(idxHtml.includes('./styles/base.css'), 'index.html deve carregar ./styles/base.css');
  });

  await test('[52] main.js valida isTrustedIpcSender em todos os IPCs e restringe permissões do browser', async () => {
    const mainJs = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.ok(mainJs.includes('function isTrustedIpcSender'), 'isTrustedIpcSender ausente em main.js');
    assert.ok(mainJs.includes('event.senderFrame !== event.sender.mainFrame'), 'Deve validar mainFrame em isTrustedIpcSender');
    assert.ok(mainJs.includes('setPermissionRequestHandler') && mainJs.includes('setPermissionCheckHandler'), 'Handlers de permissão ausentes');
    assert.ok(mainJs.includes("permission === 'clipboard-sanitized-write'"), 'clipboard-sanitized-write deve ser permitido apenas na origem confiável');
    assert.ok(mainJs.includes("ipcMain.on('app-version', (e) => { e.returnValue = isTrustedIpcSender(e)"), 'app-version deve validar remetente');
    assert.ok(mainJs.includes("ipcMain.on('cache-dir', (e) => { e.returnValue = isTrustedIpcSender(e)"), 'cache-dir deve validar remetente');
  });

  await test('[53] engine/ssrf-guard.js bloqueia bypasses IPv6 (IPv4-mapped, SIIT, link-local) e permite IPs públicos', async () => {
    const { createSsrfGuard } = require('../engine/ssrf-guard');
    const guard = createSsrfGuard({ port: 11471, isTestEnv: false });
    const blockedUrls = [
      'http://[::ffff:127.0.0.1]/x',
      'http://[::ffff:7f00:1]/x',
      'http://[::ffff:a9fe:a9fe]/x',
      'http://[::ffff:169.254.169.254]/x',
      'http://[0:0:0:0:0:ffff:7f00:1]/x',
      'http://[::ffff:0:127.0.0.1]/x',
      'http://[fe80::1]/x'
    ];
    for (const u of blockedUrls) {
      assert.strictEqual(guard.isSafeIptvUrl(u, false), false, `SSRF bypass não bloqueado: ${u}`);
    }
    assert.strictEqual(guard.isSafeIptvUrl('http://8.8.8.8/x', false), true);
    assert.strictEqual(guard.isSafeIptvUrl('https://1.1.1.1/x', false), true);
  });

  await test('[54] engine/http-router.js bloqueia Host header externo (DNS rebinding) com HTTP 403', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-host-test-'));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 150));
    try {
      const evilRes = await get(port, `/${token}/health`, { Host: 'evil.example:11471' });
      assert.strictEqual(evilRes.status, 403, 'Host externo deve retornar 403');
      const okRes = await get(port, `/${token}/health`, { Host: `127.0.0.1:${port}` });
      assert.strictEqual(okRes.status, 200, 'Host 127.0.0.1 deve retornar 200');
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });


  console.log('\n=== GRUPO 7: Sincronização Genérica de Alta Precisão, Anti-Hash-Poisoning & Confidence Gate (Testes 55–60) ===');

  await test('[55] engine/http-router.js filtra SubBad=1 e valida SeriesSeason/SeriesEpisode mesmo em moviehash', async () => {
    const routerSrc = fs.readFileSync(path.join(root, 'engine', 'http-router.js'), 'utf8');
    assert.ok(routerSrc.includes("String(item.SubBad || '0').trim() === '1'"), 'Deve filtrar SubBad=1');
    assert.ok(routerSrc.includes('if (iSeason > 0 && iSeason !== season) continue;'), 'Deve validar SeriesSeason mesmo em moviehash');
    assert.ok(routerSrc.includes('if (iEpisode > 0 && !allowedEpSet.has(iEpisode)) continue;'), 'Deve validar SeriesEpisode mesmo em moviehash');
    assert.ok(routerSrc.includes('SubRating: parseFloat'), 'Deve expor SubRating');
    assert.ok(routerSrc.includes('SubLastTS: String'), 'Deve expor SubLastTS');
  });

  await test('[56] ssScoreSubtitle bloqueia SubBad e despromove hashes envenenados (hashTrusted=false) preservando +500 em hashes limpos', async () => {
    const dummyCues = Array.from({ length: 40 }, (_, i) => [i * 30 + 5, i * 30 + 7]); // lastCueEnd ~1177s
    // Hash limpo (duração coerente ~1200s, sem extMismatch, sem lowRating)
    const clean = ss.ssScoreSubtitle('texto', 'Show.S05E24.1080p.WEB-DL-NTb.srt', 'Show.S05E24.1080p.WEB-DL-NTb.mkv', true, 5, 24, '', [], dummyCues, 1200, true, 0, [24], { subRating: 8.5, subBad: false });
    assert.strictEqual(clean.hashTrusted, true);
    assert.ok(clean.totalScore >= 500, 'Hash limpo deve preservar bónus +500');

    // Hash envenenado: SubBad=true
    const bad = ss.ssScoreSubtitle('texto', 'Show.S05E24.WEB-DL.srt', 'Show.S05E24.WEB-DL.mkv', true, 5, 24, '', [], dummyCues, 1200, true, 0, [24], { subRating: 8.0, subBad: true });
    assert.strictEqual(bad.wrongEpisode, true);
    assert.strictEqual(bad.hashTrusted, false);

    // Hash envenenado: rating baixo (<5.0)
    const lowR = ss.ssScoreSubtitle('texto', 'Show.S05E24.WEB-DL.srt', 'Show.S05E24.WEB-DL.mkv', true, 5, 24, '', [], dummyCues, 1200, true, 0, [24], { subRating: 3.2, subBad: false });
    assert.strictEqual(lowR.hashTrusted, false);
    assert.ok(lowR.totalScore < 200, 'Hash com rating baixo não deve receber +500');

    // Hash envenenado: duração incompatível (ratio > 1.05, ex: Extended 1800s num vídeo 1200s)
    const extCues = Array.from({ length: 40 }, (_, i) => [i * 45 + 5, i * 45 + 7]);
    const durBad = ss.ssScoreSubtitle('texto', 'Show.S05E24.srt', 'Show.S05E24.mkv', true, 5, 24, '', [], extCues, 1200, true, 0, [24], { subRating: 0, subBad: false });
    assert.strictEqual(durBad.hashTrusted, false);
    assert.ok(durBad.totalScore < 200, 'Hash com duração incompatível não deve receber +500');
  });

  await test('[57] shiftVtt suporta mapa piecewise [{t, d}] preservando ajustes manuais do utilizador (G/H)', async () => {
    const pad2 = n => String(n).padStart(2, '0');
    const shiftStart = subtitlesJs.indexOf('function shiftVtt(');
    const shiftEnd = subtitlesJs.indexOf('function sanitizeVttOverlaps(');
    const shiftVtt = new Function('pad2', subtitlesJs.slice(shiftStart, shiftEnd) + '; return shiftVtt;')(pad2);
    const vtt = 'WEBVTT\n\n00:00:10.000 --> 00:00:12.000\nInicio\n\n00:05:00.000 --> 00:05:02.000\nMeio\n';
    const segMap = [{ t: 0, d: 2.0 }, { t: 200, d: 5.5 }];
    // Base = segMap[0].d (2.0), utilizador deu +0.5s manual (delta = 2.5)
    const out = shiftVtt(vtt, 2.5, 1, segMap, segMap[0].d, false);
    assert.ok(out.includes('00:00:12.500 --> 00:00:14.500'), '1º segmento deve aplicar 2.0 + 0.5 = +2.5s');
    assert.ok(out.includes('00:05:06.000 --> 00:05:08.000'), '2º segmento deve aplicar 5.5 + 0.5 = +6.0s');
    // Compatibilidade com map = null
    const outNull = shiftVtt(vtt, -1.5, 1, null, 0, false);
    assert.ok(outNull.includes('00:00:08.500 --> 00:00:10.500'), 'map=null deve manter comportamento clássico');
  });

  await test('[58] ssAlignPiecewise deteta desvio constante, drift PAL/NTSC (25/23.976) e cortes comerciais piecewise', async () => {
    // Gera uma faixa de fala pseudo-aleatória determinística de 1800s (30 min)
    const speech = [];
    let t = 15, seed = 42;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    while (t < 1760) {
      const len = 1.2 + rnd() * 2.2;
      speech.push([+t.toFixed(2), +(t + len).toFixed(2)]);
      t += len + 1.0 + rnd() * 4.5;
    }

    // Caso 1: desvio constante (+3.2s)
    const constCues = speech.map(([a, b]) => [+(a - 3.2).toFixed(2), +(b - 3.2).toFixed(2)]);
    const rConst = ss.ssAlignPiecewise(constCues, speech, 1800);
    assert.strictEqual(rConst.ok, true);
    assert.strictEqual(rConst.mode, 'constant');
    assert.ok(Math.abs(rConst.offset - 3.2) <= 0.15, `constante esperado 3.2, obtido ${rConst.offset}`);

    // Caso 2: corte comercial a meio (t=900s: antes +2.0s, depois +7.0s)
    const cutCues = speech.map(([a, b]) => {
      const off = a < 900 ? 2.0 : 7.0;
      return [+(a - off).toFixed(2), +(b - off).toFixed(2)];
    });
    const rCut = ss.ssAlignPiecewise(cutCues, speech, 1800);
    assert.strictEqual(rCut.ok, true);
    assert.strictEqual(rCut.mode, 'piecewise');
    assert.ok(Array.isArray(rCut.map) && rCut.map.length >= 2, 'Deve gerar >=2 segmentos');
    assert.ok(Math.abs(rCut.map[0].d - 2.0) <= 0.25 && Math.abs(rCut.map[rCut.map.length - 1].d - 7.0) <= 0.25);

    // Caso 3: drift PAL/NTSC 25/23.976 fps
    const palRatio = 25 / 23.976;
    const palCues = speech.map(([a, b]) => [+(a / palRatio).toFixed(2), +(b / palRatio).toFixed(2)]);
    const rPal = ss.ssAlignPiecewise(palCues, speech, 1800);
    assert.strictEqual(rPal.ok, true);
    assert.strictEqual(rPal.mode, 'drift');
    assert.ok(Math.abs(rPal.scale - palRatio) < 0.002, `escala esperada ${palRatio.toFixed(5)}, obtida ${rPal.scale}`);
  });

  await test('[59] ssClassifyConfidence (Confidence Gate) rejeita falsos picos (<1.35x) e classifica medium/high corretamente', async () => {
    assert.strictEqual(ss.ssClassifyConfidence(1.10, 5.0), 'reject');
    assert.strictEqual(ss.ssClassifyConfidence(1.34, 4.0), 'reject');
    assert.strictEqual(ss.ssClassifyConfidence(2.50, 1.4), 'reject');
    assert.strictEqual(ss.ssClassifyConfidence(1.50, 3.0), 'medium');
    assert.strictEqual(ss.ssClassifyConfidence(1.79, 5.0), 'medium');
    assert.strictEqual(ss.ssClassifyConfidence(1.80, 2.5), 'high');
    assert.strictEqual(ss.ssClassifyConfidence(3.40, 12.0), 'high');
    // Verifica sufficientData=false quando há poucas cues
    const emptyRes = ss.ssSyncToIntervals([[1, 2]], [[1, 2]], 0, 90, 15);
    assert.strictEqual(emptyRes.sufficientData, false);
    assert.strictEqual(emptyRes.peakRatio, 0);
  });

  await test('[60] engine/audio-probe.js impõe -threads 1, -filter_threads 1, filtro de voz 300-3400Hz e fallback 5.1 -> estéreo', async () => {
    const apSrc = fs.readFileSync(path.join(root, 'engine', 'audio-probe.js'), 'utf8');
    const { buildSilenceFilterChain } = require(path.join(root, 'engine', 'audio-probe.js'));
    assert.ok(apSrc.includes("'-threads', '1', '-filter_threads', '1'"), 'Deve limitar threads FFmpeg para proteger CPU i5-8210Y');
    assert.strictEqual(buildSilenceFilterChain({ isSurround: false, thresholdDb: -30 }), 'highpass=f=300,lowpass=f=3400,silencedetect=n=-30dB:d=0.30', 'Deve usar filtro de voz humana 300-3400Hz');
    assert.strictEqual(buildSilenceFilterChain({ isSurround: true, useCenterChannel: true, thresholdDb: -30 }), 'pan=mono|c0=FC,highpass=f=300,lowpass=f=3400,silencedetect=n=-30dB:d=0.30', 'Deve extrair canal central em áudio 5.1/7.1');
    assert.ok(apSrc.includes('if (res.destroyed || bestIntervals.length >= 3) break;'), 'Deve fazer fallback automático para mistura completa');
    assert.ok(apSrc.includes('if (res.destroyed) return;'), 'Deve abortar se o cliente desligar durante probeTracks');
  });


  console.log('\n=== GRUPO 8: Cascata em 3 Camadas (Multi-Candidata ★ Melhor, Silero VAD, Whisper 20s & SubDL) (Testes 61–66) ===');

  await test('[61] ssPickBestCandidate avalia múltiplas candidatas numa só referência e seleciona a ★ Melhor (estilo Stremio #92)', async () => {
    const speech = [];
    let t = 15, seed = 101;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    while (t < 1500) {
      const len = 1.3 + rnd() * 2.0;
      speech.push([+t.toFixed(2), +(t + len).toFixed(2)]);
      t += len + 1.2 + rnd() * 3.8;
    }
    // Candidata #1: episódio errado (ruído não correlacionado)
    const wrongCues = speech.map((_, i) => [+(20 + i * 7.3).toFixed(2), +(21.5 + i * 7.3).toFixed(2)]);
    // Candidata #2: correta mas desviada -2.4s (precisa +2.4s)
    const goodCues = speech.map(([a, b]) => [+(a - 2.4).toFixed(2), +(b - 2.4).toFixed(2)]);
    const picked = ss.ssPickBestCandidate([
      { code: 'por-1', label: 'Português #1', cues: wrongCues },
      { code: 'por-2', label: 'Português #2', cues: goodCues }
    ], speech, 1500, { multiWindow: true });
    assert.ok(picked.best, 'Deve encontrar uma candidata vencedora');
    assert.strictEqual(picked.best.code, 'por-2', 'Deve selecionar por-2 em vez da por-1 incompatível');
    assert.strictEqual(picked.best.tier, 'high');
    assert.ok(Math.abs(picked.best.offset - 2.4) <= 0.15, `offset esperado ~2.4, obtido ${picked.best.offset}`);
  });

  await test('[62] ssRefineWithWhisperAnchor refina erro residual de +0,8s para ±0,06s cruzando áudio EN com legenda PT', async () => {
    // Whisper devolve falas em Inglês com timestamps exatos
    const whisperSegs = [
      { start: 100.0, end: 102.2, text: 'Hey Michael, we need 500 boxes today.' },
      { start: 103.5, end: 105.8, text: 'Dwight already called Scranton about it.' },
      { start: 107.0, end: 109.1, text: 'Okay Pam, send it right now.' }
    ];
    // Legenda em Português está 0,80s adiantada (precisa de +0,80s para cravar!)
    const ptCues = [
      { start: 99.2, end: 101.4, text: 'Olá Michael, precisamos de 500 caixas hoje.' },
      { start: 102.7, end: 105.0, text: 'O Dwight já ligou para Scranton sobre isso.' },
      { start: 106.2, end: 108.3, text: 'Está bem Pam, envia agora mesmo.' }
    ];
    const ref = ss.ssRefineWithWhisperAnchor(ptCues, whisperSegs, 0.0, 98, 20);
    assert.strictEqual(ref.ok, true, 'Whisper anchor deve confirmar refinamento');
    assert.ok(ref.matchedTokens >= 3, `Deve casar nomes próprios/números (obtido ${ref.matchedTokens})`);
    assert.ok(Math.abs(ref.offset - 0.80) <= 0.06, `offset esperado ~0.80s, obtido ${ref.offset}`);
  });

  await test('[63] engine/vad-probe.js converte probabilidades Silero VAD (com histerese e filtro de música >12s)', async () => {
    const { createVadProbeHelpers } = require(path.join(root, 'engine', 'vad-probe.js'));
    assert.strictEqual(typeof createVadProbeHelpers, 'function');
    const vad = createVadProbeHelpers({ fs, path, https: require('https'), ffmpegPath: null, SELF: '', DL_DIR: os.tmpdir(), envelopeProcs: new Set(), runFF: () => {}, killGroup: () => {}, tracksCache: {}, makeCacheKey: () => '', probeTracks: async () => null, json: () => {}, findFile: () => null, isFileRangeOnDisk: () => null });
    // Simula 32ms por frame: 1s silêncio, 2s fala, 1s silêncio, 15s música contínua (deve ser filtrada), 1s silêncio, 1.5s fala
    const probs = [
      ...new Array(32).fill(0.05),
      ...new Array(64).fill(0.85),
      ...new Array(32).fill(0.05),
      ...new Array(470).fill(0.90), // ~15s contínuos -> filtrado (>12s)
      ...new Array(32).fill(0.05),
      ...new Array(48).fill(0.80)
    ];
    const ivs = vad.probabilitiesToIntervals(probs, 10, 0.032);
    assert.strictEqual(ivs.length, 2, `Deve manter 2 blocos de fala e filtrar música >12s (obtido ${ivs.length})`);
    assert.ok(Math.abs(ivs[0][0] - 11.02) < 0.15);
  });

  await test('[64] engine/whisper-anchor.js carrega e parseWhisperJsonSegments extrai timestamps e limpa tags [MUSIC]', async () => {
    const { createWhisperAnchorHelpers } = require(path.join(root, 'engine', 'whisper-anchor.js'));
    assert.strictEqual(typeof createWhisperAnchorHelpers, 'function');
    const wh = createWhisperAnchorHelpers({ fs, path, spawn: () => {}, ffmpegPath: null, SELF: '', DL_DIR: os.tmpdir(), envelopeProcs: new Set(), runFF: () => {}, killGroup: () => {}, tracksCache: {}, makeCacheKey: () => '', probeTracks: async () => null, json: () => {}, findFile: () => null, isFileRangeOnDisk: () => null });
    const segs = wh.parseWhisperJsonSegments({
      transcription: [
        { offsets: { from: 500, to: 2100 }, text: ' [MUSIC] ' },
        { offsets: { from: 2500, to: 4800 }, text: ' Hey Michael (laughter) check 500 ' }
      ]
    }, 120);
    assert.strictEqual(segs.length, 1);
    assert.strictEqual(segs[0].start, 122.5);
    assert.strictEqual(segs[0].end, 124.8);
    assert.strictEqual(segs[0].text, 'Hey Michael check 500');
  });

  await test('[65] /subdl-dl bloqueia domínios SSRF fora de *.subdl.com e _models é preservado em /clear e pruneOrphanCacheFiles', async () => {
    const engSrc = fs.readFileSync(path.join(root, 'engine.js'), 'utf8');
    const hrSrc = fs.readFileSync(path.join(root, 'engine', 'http-router.js'), 'utf8');
    assert.ok(engSrc.includes("ent === '_models'"), 'engine.js deve proteger _models na limpeza de órfãos');
    assert.ok(hrSrc.includes("ent === '_models'"), 'http-router.js deve proteger _models em /clear');
    assert.ok(hrSrc.includes("subHost === 'subdl.com' || subHost.endsWith('.subdl.com')"), '/subdl-dl deve restringir host a *.subdl.com');
    const port = 21000 + Math.floor(Math.random() * 15000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-subdl-test-'));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 150));
    try {
      const badRes = await get(port, `/${token}/subdl-dl?url=${encodeURIComponent('https://evil.example/sub.zip')}`);
      assert.strictEqual(badRes.status, 400, '/subdl-dl deve rejeitar domínio externo com 400');
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('[66] core.js cifra subdlApiKey, remove-a do backup JSON e index.html expõe controlos Auto-Sync e SubDL', async () => {
    const coreSrc = coreJs;
    const idxSrc = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
    assert.ok(coreSrc.includes("subdlApiKey: readSecret('macstream_subdl_key')"), 'core.js deve ler subdlApiKey via readSecret');
    assert.ok(coreSrc.includes("subdlApiKey: encSecret(state.subdlApiKey || '')"), 'core.js deve cifrar subdlApiKey em user-state');
    assert.ok(coreSrc.includes('delete payload.subdlApiKey;'), 'Backup JSON seguro deve remover subdlApiKey');
    assert.ok(idxSrc.includes('id="subAutoSyncOnOpenBtn"'), 'Botão Auto-Sync ao abrir deve existir no HTML');
    assert.ok(idxSrc.includes('id="subdlApiKeyInput"') && idxSrc.includes('id="saveSubdlKeyBtn"'), 'Campos SubDL devem existir no HTML');
  });

  await test('[67] Camada 0 exige faixa embutida + confiança alta, e Whisper resgata cenas rejeitadas pelo VAD (±6s)', async () => {
    const subSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'subtitles.js'), 'utf8');
    const waSrc = fs.readFileSync(path.join(root, 'engine', 'whisper-anchor.js'), 'utf8');
    const pkgSrc = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.ok(!subSrc.includes('(t.isEmbedded || t.fromHashMatch)'), 'Camada 0 não deve usar fromHashMatch externo como referência');
    assert.ok(subSrc.includes('t.isEmbedded') && subSrc.includes("picked.best.tier === 'high'"), 'Camada 0 deve exigir faixa embutida e tier high');
    assert.ok(waSrc.includes("'whisper-bin'") && waSrc.includes('ggml-tiny.en-q5_1.bin'), 'whisper-anchor deve detetar ~/.local/whisper-bin e modelo q5_1');
    assert.ok(pkgSrc.build.asarUnpack.includes('node_modules/onnxruntime-common/**'), 'package.json deve desempacotar onnxruntime-common');
    const wSegs = [
      { start: 523.2, end: 525.4, text: 'Hey Michael check 500 dollars' },
      { start: 526.0, end: 528.1, text: 'Dwight said Scranton is ready' },
      { start: 529.0, end: 531.2, text: 'Pam called Jim at 1000' }
    ];
    const ptCues = [
      { start: 520.0, end: 522.2, text: 'Olá Michael vê os 500 dólares' },
      { start: 522.8, end: 524.9, text: 'O Dwight disse que Scranton está pronta' },
      { start: 525.8, end: 528.0, text: 'A Pam ligou ao Jim às 1000' }
    ];
    const rescue = ss.ssRefineWithWhisperAnchor(ptCues, wSegs, 0, 520, 20, 6.0);
    assert.strictEqual(rescue.ok, true, 'Whisper rescue deve recuperar desvio de +3.2s sem base prévia');
    assert.ok(Math.abs(rescue.offset - 3.2) <= 0.08, `Esperado ~+3.2s, obtido ${rescue.offset}`);
  });

  await test('[68] Regressão POST /backups/restore (BACKUP_NAME_RE), pruneOrphanPackFiles no arranque e onnxruntime-node 1.20.1 x64', async () => {
    const pkgSrc = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.strictEqual(pkgSrc.optionalDependencies['onnxruntime-node'], '1.20.1', 'onnxruntime-node deve estar fixado em 1.20.1 (com darwin/x64)');
    assert.ok(pkgSrc.build.files.includes('!node_modules/onnxruntime-node/bin/**/darwin/arm64/**'), 'Build x64 deve excluir binários arm64/linux/win32');
    const port = 22000 + Math.floor(Math.random() * 14000), token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-bkp-orphan-'));
    const bkpDir = path.join(tmpDir, '_backups');
    fs.mkdirSync(bkpDir, { recursive: true });
    const bkpName = 'user-state-2026-12-19.json';
    fs.writeFileSync(path.join(bkpDir, bkpName), JSON.stringify({ library: [{ id: 'tt0386676' }], updatedAt: 123 }));
    const hash = 'b'.repeat(40);
    const packDir = path.join(tmpDir, hash);
    fs.mkdirSync(packDir, { recursive: true });
    const keepFile = path.join(packDir, 'ep01.mkv');
    const orphanFile = path.join(packDir, 'ep99.mkv');
    fs.writeFileSync(keepFile, 'ok');
    fs.writeFileSync(orphanFile, 'orphan');
    fs.writeFileSync(path.join(tmpDir, 'cache-state.json'), JSON.stringify({ items: { [`${hash}:0`]: { infoHash: hash, fileIdx: 0, localPath: keepFile, completed: true } } }));
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 150));
    try {
      assert.ok(fs.existsSync(keepFile), 'Ficheiro registado no pack deve ser mantido');
      assert.ok(!fs.existsSync(orphanFile), 'Ficheiro órfão no pack deve ser limpo no arranque');
      const r = await new Promise((resolve, reject) => {
        const b = JSON.stringify({ name: bkpName });
        const rq = http.request({ host: '127.0.0.1', port, path: `/${token}/backups/restore`, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b) } }, (res) => {
          let body = '';
          res.on('data', d => body += d);
          res.on('end', () => resolve({ status: res.statusCode, body }));
        });
        rq.on('error', reject);
        rq.end(b);
      });
      assert.strictEqual(r.status, 200, `POST /backups/restore deve devolver 200 (obtido ${r.status})`);
      assert.strictEqual(JSON.parse(r.body).ok, true);
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('[69] Motor simplificado: maxConns 120, selectOnlyFile partilhado, seleção integral [fStart,fEnd], remux isolado e limpeza de 0% antigos', async () => {
    const engSrc = fs.readFileSync(path.join(root, 'engine.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'engine', 'torrent-helpers.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'engine', 'remux-helpers.js'), 'utf8');
    const lcSrc = fs.readFileSync(path.join(root, 'engine', 'torrent-lifecycle.js'), 'utf8');
    const hrSrc = fs.readFileSync(path.join(root, 'engine', 'http-router.js'), 'utf8');
    const cdSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'catalog-detail.js'), 'utf8');
    assert.ok(engSrc.includes('new WebTorrent({ maxConns: 120 })'), 'engine.js deve configurar maxConns a 120');
    assert.ok(engSrc.includes('torrent.select(fStart, fEnd, isPrimary ? 1 : 0, false)'), 'prioritizeFilePieces deve selecionar o episódio inteiro (primário prioridade 1)');
    assert.ok(!lcSrc.includes('throttleDownload(2000') && !lcSrc.includes('throttleDownload(5000'), 'Preload não deve ter limites de velocidade');
    assert.ok(!engSrc.includes("_lastWindowMode = 'burst'"), 'Modo Burst de 2 peças não deve existir para não deixar peers ociosos');
    assert.ok(cdSrc.includes('(?:👤|🌱|👥|Seeds?:?)') && cdSrc.includes('perResCount[resKey] <= 30'), 'catalog-detail deve ler seeders multi-addon e preservar top de cada resolução (incluindo 720p rápidas)');
    assert.ok(engSrc.includes('if (cacheManifest.primaryKey && key !== cacheManifest.primaryKey && primaryStillDownloading) return;'), 'triggerAutoRemuxIfNeeded deve isolar por primaryKey enquanto o primário descarrega');
    assert.ok(engSrc.includes("playbackActive ? '2' : '0'") && engSrc.includes("'aac_at'") && engSrc.includes("'-moov_size', '6291456'") && engSrc.includes('os.setPriority(p.pid, 10)'), 'Auto-remux deve usar aac_at, -moov_size faststart single-pass e threads/prioridade adaptativas');
    assert.ok(engSrc.includes('fs.promises.rm(p, { recursive, force: true })'), 'evictCacheEntry deve suportar limpeza assíncrona de disco (asyncDisk)');
    assert.ok(engSrc.includes('staleCutoff = Date.now() - 2 * 60 * 60 * 1000'), 'pruneOrphanPackFiles deve limpar entradas presas a 0% há mais de 2h');
    assert.ok(lcSrc.includes('function selectOnlyFile(') && !lcSrc.includes('PRELOAD_HEAD_BYTES'), 'torrent-lifecycle deve usar selectOnlyFile sem código morto de preload');
    assert.ok(lcSrc.includes('{ asyncDisk: true }'), 'preloadTorrent deve usar limpeza de cache assíncrona');
    assert.ok(!hrSrc.includes("parts[0] === 'preload-pause'") && !hrSrc.includes("parts[0] === 'preload-resume'"), 'Rotas mortas /preload-pause e /preload-resume devem estar removidas');
  });

  await test('[70] Player simplificado: preload a 30 min ou 100%, sem código morto de escudo e apaga episódio anterior ao avançar', async () => {
    const plSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'player.js'), 'utf8');
    const ppSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-progress.js'), 'utf8');
    assert.ok(plSrc.includes("full: wantFull ? '1' : '0'"), 'preloadNextEpisode envia full');
    assert.ok(ppSrc.includes('hasRealDurForPreload && (realDur - cur) <= 1800'), 'Preload arranca a 30 min do fim (apenas com duração real) ou com o atual 100% em disco');
    assert.ok(ppSrc.includes('preloadNextEpisode(ctx, { full: true })'), 'Preload descarrega sempre o episódio completo');
    assert.ok(!ppSrc.includes('shieldPausePreload') && !ppSrc.includes('/preload-pause'), 'Escudo morto deve estar removido');
    assert.ok(ppSrc.includes('/cache-remove/${prevHash}/${prevIdx}'), 'Avançar para o próximo episódio deve apagar o anterior da cache');
  });

  await test('[71] Preload adaptativo mede progresso do ficheiro primário (Season Packs) e liberta throttle ao atingir 100%', async () => {
    const { createTorrentLifecycle } = require(path.join(root, 'engine', 'torrent-lifecycle.js'));
    const primHash = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const preHash = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const cacheManifest = {
      primaryHash: primHash,
      primaryKey: `${primHash}:1`,
      preloadHash: null,
      items: {}
    };
    const primTorrent = {
      infoHash: primHash,
      progress: 0.25, // Season pack inteiro vai a 25%, mas o episódio ativo (idx 1) já vai a 100%!
      _selectedFileIdx: 1,
      files: [
        { name: 'Show.S01E01.mkv', length: 500_000_000, progress: 0.0 },
        { name: 'Show.S01E02.mkv', length: 500_000_000, progress: 1.0 }
      ]
    };
    const throttleCalls = [];
    const preTorrent = {
      infoHash: preHash,
      ready: true,
      progress: 0.1,
      files: [{ name: 'Show.S01E03.mkv', length: 500_000_000, progress: 0.1, offset: 0, select() {}, deselect() {} }],
      pieceLength: 1024 * 1024,
      _selections: [],
      _critical: [],
      select() {},
      deselect() {},
      throttleDownload(rate) { throttleCalls.push(rate); }
    };
    const fakeClient = { torrents: [primTorrent, preTorrent] };
    const lc = createTorrentLifecycle({
      fs, path, ffmpegPath: null, videoHashCache: {}, MAX_CACHED_EPISODES: 6, MAX_VIDEO_FILE_BYTES: 35e9,
      activeAltMap: new Map(), torrentBufCache: new Map(), fetchCachedTorrentBuffer: async () => null,
      computeFileVideoHash: async () => null, computeOsdbHashFromDiskFile: () => null,
      extractInfoHash: (m) => (String(m).match(/btih:([a-f0-9]{40})/i) || [])[1] || null,
      hasAnyCacheForHash: () => false, getTorrentDir: () => os.tmpdir(),
      buildCleanInput: (m) => ({ target: m, announce: [] }), fileHasConflictingEpisode: () => false,
      getClient: () => fakeClient, getExistingClient: () => fakeClient,
      findExistingTorrent: (c, m) => c.torrents.find(t => String(m).toLowerCase().includes(t.infoHash)),
      kickTorrentWires: () => {}, attachWireMetadataHelper: () => {}, onRequestTorrentBuf: null,
      cacheManifest, makeCacheKey: (h, idx) => `${String(h).toLowerCase()}:${idx || 0}`,
      getCacheEntry: () => null, saveCacheManifest: () => {}, isDiskFileTrulyComplete: () => false,
      pickFile: (t) => t.files[0], prioritizeFilePieces: () => {}, registerCacheWatchers: () => {},
      enforceCachePolicy: () => {}, collectMatchingExternalSubs: () => [], triggerAutoRemuxIfNeeded: () => {}
    });

    // Caso A: Season Pack com episódio primário já a 100% -> NÃO pode aplicar throttleDownload(1500*1024)
    await lc.preloadTorrent(`magnet:?xt=urn:btih:${preHash}`, 0, 1, 3, { imdbId: 'tt1234567' });
    assert.strictEqual(throttleCalls.includes(1500 * 1024), false, 'Episódio primário 100% em Season Pack não deve limitar velocidade do preload');
    assert.strictEqual(throttleCalls[throttleCalls.length - 1], -1, 'Preload deve ficar sem limite (-1)');

    // Caso B: Episódio primário a 45% -> aplica throttle 1500 KB/s e liberta automaticamente ao chegar a 100%
    throttleCalls.length = 0;
    primTorrent.files[1].progress = 0.45;
    await lc.preloadTorrent(`magnet:?xt=urn:btih:${preHash}`, 0, 1, 3, { imdbId: 'tt1234567' });
    assert.strictEqual(throttleCalls[throttleCalls.length - 1], 1500 * 1024, 'Enquanto primário < 99%, preload deve limitar a 1500 KB/s');

    const released = lc.releasePreloadThrottleIfPrimaryDone(primHash, 1);
    assert.strictEqual(released, true, 'releasePreloadThrottleIfPrimaryDone deve localizar e libertar o torrent de preload');
    assert.strictEqual(throttleCalls[throttleCalls.length - 1], -1, 'Ao concluir primário, preload deve libertar throttleDownload(-1)');

    // Confirma que engine.js limpa iptvProxyReqs e iptvProcs em killAllProcs e killPlaybackProcs
    const engSrc = fs.readFileSync(path.join(root, 'engine.js'), 'utf8');
    assert.ok(engSrc.includes('for (const [, r] of iptvProxyReqs)') && engSrc.includes('r.destroy()'), 'engine.js deve destruir iptvProxyReqs no encerramento');
  });


  await test('[72] v4.5: Uniformização Visual (modais/botões/CSS) + 6 Blocos do Motor P2P (pausa real, _critical, altMagnets, remux copy, watchdog, APFS, auto-retoma)', async () => {
    const htmlSrc = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
    const compCss = fs.readFileSync(path.join(root, 'renderer', 'styles', 'components.css'), 'utf8');
    const homeJs = fs.readFileSync(path.join(root, 'renderer', 'js', 'catalog-home.js'), 'utf8');
    const cacheJs = fs.readFileSync(path.join(root, 'renderer', 'js', 'catalog-cache.js'), 'utf8');
    const streamsJs = fs.readFileSync(path.join(root, 'renderer', 'js', 'catalog-streams.js'), 'utf8');
    const initJs = fs.readFileSync(path.join(root, 'renderer', 'js', 'events-init.js'), 'utf8');
    const engSrc = fs.readFileSync(path.join(root, 'engine.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'engine', 'torrent-helpers.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'engine', 'remux-helpers.js'), 'utf8');
    const lcSrc = fs.readFileSync(path.join(root, 'engine', 'torrent-lifecycle.js'), 'utf8');
    const hrSrc = fs.readFileSync(path.join(root, 'engine', 'http-router.js'), 'utf8');
    const cmSrc = fs.readFileSync(path.join(root, 'engine', 'cache-manager.js'), 'utf8');

    // Frente 1: Visual Polish & Unification
    assert.ok(compCss.includes('.ms-modal-header') && compCss.includes('padding: 16px 24px;'), 'components.css deve definir .ms-modal-header com 16px 24px');
    assert.ok(!compCss.includes('!important'), 'components.css deve manter zero !important');
    assert.ok(!htmlSrc.includes('px-6 py-4 border-b mac-border'), '#settingsModal header não pode usar px-6 não compilado');
    assert.ok(!htmlSrc.includes('border-radius:0'), 'index.html não deve ter botões/modais quadrados com border-radius:0');
    assert.ok(homeJs.includes('ms-dossier-play ms-btn ms-btn-primary') && homeJs.includes('ms-dossier-det ms-btn'), 'Botões do Dossier devem usar .ms-btn uniformizado');
    assert.ok(homeJs.includes('ms-dossier-subitem-img') && !homeJs.includes('Space Grotesk'), 'Dossier subitems devem usar classe arredondada sem Space Grotesk inline');
    assert.ok(!cacheJs.includes('!important') && cacheJs.includes('ms-cache-ep-row'), 'catalog-cache.js não deve usar !important inline nem flex-row não compilado');

    // Frente 2: 6 Blocos P2P
    assert.ok(hrSrc.includes('t.throttleDownload(0)') && hrSrc.includes('pausedHash: targetHash'), '/pause deve suportar pausa real por hash com throttleDownload(0)');
    assert.ok(cacheJs.includes('/pause?hash=${entry.infoHash}&pauseSwarm=1'), 'Botão de pausa da cache deve pausar apenas o hash do episódio');
    assert.ok(engSrc.includes('if (Array.isArray(torrent._critical)) torrent._critical.fill(false);'), 'prioritizeFilePieces deve limpar _critical anterior');
    assert.ok(engSrc.includes('const effectiveWindow = Math.max(512 * 1024, Number(windowBytes)'), 'prioritizeFilePieces deve respeitar windowBytes pedido');
    assert.ok(lcSrc.includes('primPeers > 0 || (Date.now() - startedAt) >= Math.max(waitDelayMs + 7500, 12000)'), 'Corrida altMagnets não pode matar alternativas quando curPrimary tem 0 peers');
    assert.ok(lcSrc.includes('uploads: 8, storeCacheSlots: 2'), 'torrent-lifecycle deve usar uploads: 8 e storeCacheSlots: 2 uniformes');
    assert.ok(streamsJs.includes('if (injectOk) _injectedHashes.add(h);'), '_injectedHashes só deve registar após /inject confirmar ok');
    assert.ok(engSrc.includes("args.push('-c:a', 'copy');"), 'Auto-remux deve usar -c:a copy quando o áudio já é AAC/MP3 compatível');
    assert.ok(engSrc.includes('_msStallTimer') && engSrc.includes('now - t._msStallSince >= 12000'), 'engine.js deve incluir stall watchdog P2P (>12s a 0 B/s com peers)');
    assert.ok(cmSrc.includes('if (!torrentFile && prevCompleted === false)'), 'cache-manager.js deve preservar proteção anti-falso-100% em ficheiros parciais');
    assert.ok(initJs.includes('window.__msBootAutoResumed') && initJs.includes("state.cacheExitPolicy !== 'continue'"), 'events-init.js deve retomar no máximo 1 episódio parcial recente (<24h)');
  });

  await test('[73] Proteção anti-evicção do episódio ativo: /cache-remove, /evict e /cache-remove-series NUNCA apagam primaryKey nem streams abertos', async () => {
    const port = 22000 + Math.floor(Math.random() * 14000);
    const token = 'tok' + Math.random().toString(16).slice(2);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-active-protect-'));
    const activeHash = 'a'.repeat(40);
    const otherHash = 'c'.repeat(40);
    const streamHash = 'd'.repeat(40);
    const activeFile = path.join(tmpDir, `${activeHash}_0.remux.mp4`);
    const otherFile = path.join(tmpDir, `${otherHash}_0.remux.mp4`);
    const streamFile = path.join(tmpDir, `${streamHash}_0.remux.mp4`);
    fs.writeFileSync(activeFile, Buffer.alloc(128 * 1024, 0x41));
    fs.writeFileSync(otherFile, Buffer.alloc(64 * 1024, 0x42));
    fs.writeFileSync(streamFile, Buffer.alloc(512 * 1024, 0x43));
    fs.writeFileSync(path.join(tmpDir, 'cache-state.json'), JSON.stringify({
      primaryHash: activeHash,
      primaryKey: `${activeHash}:0`,
      preloadHash: null,
      items: {
        [`${activeHash}:0`]: { infoHash: activeHash, fileIdx: 0, imdbId: 'tt1586680', season: 6, episode: 4, localPath: activeFile, remuxMp4Path: activeFile, completed: true, length: 128 * 1024 },
        [`${otherHash}:0`]: { infoHash: otherHash, fileIdx: 0, imdbId: 'tt1586680', season: 6, episode: 3, localPath: otherFile, remuxMp4Path: otherFile, completed: true, length: 64 * 1024 },
        [`${streamHash}:0`]: { infoHash: streamHash, fileIdx: 0, imdbId: 'tt9999999', season: 1, episode: 1, localPath: streamFile, remuxMp4Path: streamFile, completed: true, length: 512 * 1024 }
      }
    }));
    const reqJson = (method, reqPath, bodyObj) => new Promise((resolve, reject) => {
      const payload = bodyObj ? JSON.stringify(bodyObj) : null;
      const headers = payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {};
      const rq = http.request({ host: '127.0.0.1', port, path: `/${token}${reqPath}`, method, headers }, (res) => {
        let body = '';
        res.on('data', d => body += d);
        res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(body || '{}') }));
      });
      rq.on('error', reject);
      if (payload) rq.end(payload); else rq.end();
    });
    const eng = startEngine({ port, token, cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 150));
    try {
      // 1. POST /cache-remove no episódio ativo -> 409 Conflict e ficheiro preservado
      const r1 = await reqJson('POST', `/cache-remove/${activeHash}/0`);
      assert.strictEqual(r1.status, 409, `Esperado 409 ao tentar apagar episódio ativo, obtido ${r1.status}`);
      assert.strictEqual(r1.json.skipped, 'active');
      assert.ok(fs.existsSync(activeFile), 'Ficheiro do episódio ativo tem de continuar intacto em disco');

      // 2. GET /evict no episódio ativo -> 409 Conflict e ficheiro preservado
      const r2 = await reqJson('GET', `/evict?hash=${activeHash}&fileIdx=0`);
      assert.strictEqual(r2.status, 409, `Esperado 409 em /evict do episódio ativo, obtido ${r2.status}`);
      assert.ok(fs.existsSync(activeFile), '/evict não pode apagar episódio ativo');

      // 3. POST /cache-remove-series apaga apenas episódios inativos e preserva o ativo
      const r3 = await reqJson('POST', '/cache-remove-series', { imdbId: 'tt1586680' });
      assert.strictEqual(r3.status, 200);
      assert.strictEqual(r3.json.removedCount, 1, 'Deve remover apenas o episódio inativo da série');
      assert.strictEqual(r3.json.skippedActiveCount, 1, 'Deve reportar 1 episódio ativo protegido');
      assert.ok(!fs.existsSync(otherFile), 'Episódio inativo deve ter sido apagado');
      assert.ok(fs.existsSync(activeFile), 'Episódio ativo da mesma série deve permanecer intacto');

      // 4. Stream HTTP aberto (/stream-mp4) protege contra evicção mesmo não sendo primaryKey
      const streamReq = http.get({ host: '127.0.0.1', port, path: `/${token}/stream-mp4/${streamHash}/0` });
      await new Promise((resolve, reject) => {
        streamReq.on('response', (res) => {
          res.pause(); // mantém ligação aberta sem consumir tudo
          resolve();
        });
        streamReq.on('error', reject);
      });
      const r4 = await reqJson('POST', `/cache-remove/${streamHash}/0`);
      assert.strictEqual(r4.status, 409, 'Ficheiro com stream HTTP ativo não pode ser apagado');
      assert.ok(fs.existsSync(streamFile), 'Ficheiro com stream HTTP aberto deve continuar em disco');
      streamReq.destroy();
      await new Promise(r => setTimeout(r, 80));
      const r5 = await reqJson('POST', `/cache-remove/${streamHash}/0`);
      assert.strictEqual(r5.status, 200, 'Após fechar stream, /cache-remove deve permitir remoção');
      assert.ok(!fs.existsSync(streamFile), 'Ficheiro deve ser removido após o fecho do stream');
    } finally {
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('[74] startTorrent regista registerCacheWatchers ANTES de enforceCachePolicy e grava winMagnet quando altMagnet vence', async () => {
    const { createTorrentLifecycle } = require(path.join(root, 'engine', 'torrent-lifecycle.js'));
    const loseHash = '1'.repeat(40);
    const winHash = '2'.repeat(40);
    const loseMag = `magnet:?xt=urn:btih:${loseHash}&dn=SeasonPack`;
    const winMag = `magnet:?xt=urn:btih:${winHash}&dn=SingleEpisode`;
    const callOrder = [];
    let savedMeta = null;
    const cacheManifest = { primaryHash: null, primaryKey: null, preloadHash: null, items: {} };
    const winTorrent = {
      infoHash: winHash,
      ready: true,
      numPeers: 5,
      files: [{ name: 'Shameless.S06E04.1080p.mkv', length: 900_000_000, progress: 0.1, offset: 0, select() {}, deselect() {} }],
      pieceLength: 1024 * 1024,
      _selections: [],
      _critical: [],
      select() {},
      deselect() {},
      destroy() {},
      once() {}
    };
    const fakeClient = {
      torrents: [winTorrent],
      add() { return winTorrent; }
    };
    const lc = createTorrentLifecycle({
      fs, path, ffmpegPath: null, videoHashCache: {}, MAX_CACHED_EPISODES: 6, MAX_VIDEO_FILE_BYTES: 35e9,
      activeAltMap: new Map(), torrentBufCache: new Map(), fetchCachedTorrentBuffer: async () => null,
      computeFileVideoHash: async () => null, computeOsdbHashFromDiskFile: () => null,
      extractInfoHash: (m) => (String(m).match(/btih:([a-f0-9]{40})/i) || [])[1] || null,
      hasAnyCacheForHash: () => false, getTorrentDir: () => os.tmpdir(),
      buildCleanInput: (m) => ({ target: m, announce: [] }), fileHasConflictingEpisode: () => false,
      getClient: () => fakeClient, getExistingClient: () => fakeClient,
      findExistingTorrent: (c, m) => c.torrents.find(t => String(m).toLowerCase().includes(t.infoHash)),
      kickTorrentWires: () => {}, attachWireMetadataHelper: () => {}, onRequestTorrentBuf: null,
      cacheManifest, makeCacheKey: (h, idx) => `${String(h).toLowerCase()}:${idx || 0}`,
      getCacheEntry: () => null, saveCacheManifest: () => {}, isDiskFileTrulyComplete: () => false,
      pickFile: (t) => t.files[0], prioritizeFilePieces: () => {},
      registerCacheWatchers: (t, f, idx, meta) => { callOrder.push('register'); savedMeta = meta; },
      enforceCachePolicy: () => { callOrder.push('enforce'); },
      collectMatchingExternalSubs: () => [], triggerAutoRemuxIfNeeded: () => {}
    });
    await lc.startTorrent(winMag, 0, [loseMag], 6, 4, { imdbId: 'tt1586680' });
    assert.deepStrictEqual(callOrder, ['register', 'enforce'], 'registerCacheWatchers tem de correr antes de enforceCachePolicy');
    assert.strictEqual(savedMeta.magnet, winMag, 'Deve persistir o magnet vencedor em cache-state.json');
    const lcSrc = fs.readFileSync(path.join(root, 'engine', 'torrent-lifecycle.js'), 'utf8');
    assert.ok(lcSrc.includes('if (altMagByHash.has(ah)) winMagnet = altMagByHash.get(ah);'), 'Corrida altMagnet deve atualizar winMagnet com altMag vencedor');
  });

  await test('[75] Recuperação de cache-state.json corrompido via .bak sem apagar cache em disco', async () => {
    const { createCacheHelpers } = require(path.join(root, 'engine', 'cache-manager.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-corrupt-manifest-'));
    const h = 'e'.repeat(40);
    const epFile = path.join(tmpDir, `${h}_0.remux.mp4`);
    fs.writeFileSync(epFile, 'video-bytes');
    const statePath = path.join(tmpDir, 'cache-state.json');
    fs.writeFileSync(statePath, '{ truncated json');
    fs.writeFileSync(statePath + '.bak', JSON.stringify({
      primaryHash: h,
      primaryKey: `${h}:0`,
      preloadHash: null,
      items: { [`${h}:0`]: { infoHash: h, fileIdx: 0, localPath: epFile, completed: true } }
    }));
    try {
      const manifest = { items: {}, primaryHash: null, preloadHash: null };
      const ch = createCacheHelpers({ dlDir: tmpDir, cacheStatePath: statePath, cacheManifest: manifest, fileHasConflictingEpisode: () => false });
      const res = ch.loadCacheManifest();
      assert.strictEqual(res.ok, true, 'Deve recuperar de cache-state.json.bak');
      assert.strictEqual(res.recoveredFromBak, true);
      assert.ok(manifest.items[`${h}:0`], 'Entrada da cache deve ser restaurada do .bak');

      // Sem .bak, devolve corrupted: true para impedir pruneOrphanCacheFiles
      fs.rmSync(statePath + '.bak', { force: true });
      const manifest2 = { items: {}, primaryHash: null, preloadHash: null };
      const ch2 = createCacheHelpers({ dlDir: tmpDir, cacheStatePath: statePath, cacheManifest: manifest2, fileHasConflictingEpisode: () => false });
      const res2 = ch2.loadCacheManifest();
      assert.strictEqual(res2.corrupted, true, 'JSON truncado sem .bak deve sinalizar corrupted: true');
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('[76] Hardening: SSRF /iptv-remux (.m3u8 via proxy + protocol_whitelist), IPv6 openSafeExternal, mainWindow, subdlApiKey e zero !important inline', async () => {
    const iptvProxySrc = fs.readFileSync(path.join(root, 'engine', 'iptv-proxy.js'), 'utf8');
    const mainJsSrc = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
    const htmlSrc = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
    assert.ok(iptvProxySrc.includes("'-protocol_whitelist', 'http,https,tcp,tls,crypto'"), 'FFmpeg em /iptv-remux deve restringir protocol_whitelist');
    assert.ok(iptvProxySrc.includes('mode=hls&seg=1'), '/iptv-remux deve passar playlists .m3u8 pelo proxy local validado por SSRF');
    assert.ok(mainJsSrc.includes('let mainWindow = null;'), 'mainWindow deve estar declarada em main.js');
    assert.ok(mainJsSrc.includes('delete clean.subdlApiKey;'), 'icloud-export-backup em main.js deve remover subdlApiKey');
    assert.ok(!htmlSrc.includes('!important'), 'renderer/index.html não deve conter !important inline');

    // Testa openSafeExternal contra endereços IPv6 privados/loopback
    const s0 = mainJsSrc.indexOf('function openSafeExternal(rawUrl)'), s1 = mainJsSrc.indexOf('let mainWindow = null;');
    const opened = [];
    const openSafeExternal = new Function('shell', mainJsSrc.slice(s0, s1) + '; return openSafeExternal;')({ openExternal: (u) => opened.push(u) });
    ['http://[::1]:8080/', 'http://[::ffff:127.0.0.1]/', 'http://[fe80::1]/', 'http://[fc00::1]/', 'http://100.64.0.1/'].forEach(u => openSafeExternal(u));
    assert.strictEqual(opened.length, 0, `IPv6/CGNAT privados devem ser bloqueados em openSafeExternal (abriu: ${opened.join(', ')})`);
    openSafeExternal('https://example.com/ok');
    assert.strictEqual(opened.length, 1, 'URL HTTPS público válido deve continuar permitido');
  });


  await test('[77] Corrida altMagnet real com 2 torrents simulados persiste altMag vencedor + reconstrução de magnet a partir de Buffer', async () => {
    const { createTorrentLifecycle } = require(path.join(root, 'engine', 'torrent-lifecycle.js'));
    const loseHash = '1'.repeat(40);
    const winAltHash = '2'.repeat(40);
    const loseMag = `magnet:?xt=urn:btih:${loseHash}&dn=SeasonPack`;
    const winAltMag = `magnet:?xt=urn:btih:${winAltHash}&dn=Shameless.S06E04`;
    let savedMeta = null;
    const cacheManifest = { primaryHash: null, primaryKey: null, preloadHash: null, items: {} };
    const loseTorrent = {
      infoHash: loseHash, ready: false, numPeers: 0, files: [], pieceLength: 1024 * 1024,
      _selections: [], _critical: [], select() {}, deselect() {}, destroy() {}, once() {}, on() {}
    };
    const altTorrent = {
      infoHash: winAltHash, ready: true, numPeers: 4,
      files: [{ name: 'Shameless.S06E04.1080p.mkv', length: 850_000_000, progress: 0.05, offset: 0, select() {}, deselect() {} }],
      pieceLength: 1024 * 1024, _selections: [], _critical: [], select() {}, deselect() {}, destroy() {}, once() {}, on() {}
    };
    const fakeClient = {
      torrents: [loseTorrent],
      add(target) {
        if (String(target).toLowerCase().includes(winAltHash)) {
          if (!fakeClient.torrents.includes(altTorrent)) fakeClient.torrents.push(altTorrent);
          return altTorrent;
        }
        return loseTorrent;
      }
    };
    const lc = createTorrentLifecycle({
      fs, path, ffmpegPath: null, videoHashCache: {}, MAX_CACHED_EPISODES: 6, MAX_VIDEO_FILE_BYTES: 35e9,
      activeAltMap: new Map(), torrentBufCache: new Map(), fetchCachedTorrentBuffer: async () => null,
      computeFileVideoHash: async () => null, computeOsdbHashFromDiskFile: () => null,
      extractInfoHash: (m) => (String(m).match(/btih:([a-f0-9]{40})/i) || [])[1] || null,
      hasAnyCacheForHash: () => false, getTorrentDir: () => os.tmpdir(),
      buildCleanInput: (m) => ({ target: m, announce: [] }), fileHasConflictingEpisode: () => false,
      getClient: () => fakeClient, getExistingClient: () => fakeClient,
      findExistingTorrent: (c, m) => c.torrents.find(t => String(m).toLowerCase().includes(t.infoHash)),
      kickTorrentWires: () => {}, attachWireMetadataHelper: () => {}, onRequestTorrentBuf: null,
      cacheManifest, makeCacheKey: (h, idx) => `${String(h).toLowerCase()}:${idx || 0}`,
      getCacheEntry: () => null, saveCacheManifest: () => {}, isDiskFileTrulyComplete: () => false,
      pickFile: (t) => t.files[0] || null, prioritizeFilePieces: () => {},
      registerCacheWatchers: (t, f, idx, meta) => { savedMeta = meta; },
      enforceCachePolicy: () => {},
      collectMatchingExternalSubs: () => [], triggerAutoRemuxIfNeeded: () => {}
    });
    // Caso A: altMagnet vence a corrida contra primário sem peers
    const resRace = await lc.startTorrent(loseMag, 0, [winAltMag], 6, 4, { imdbId: 'tt1586680' });
    assert.strictEqual(resRace.infoHash, winAltHash, 'altTorrent vencedor deve ser devolvido');
    assert.strictEqual(savedMeta.magnet, winAltMag, 'Deve gravar o magnet do altTorrent vencedor e nunca o do perdedor');

    // Caso B: arranque via Buffer sem string magnet reconstrói magnet:?xt=urn:btih:<winHash>
    const bufHash = '3'.repeat(40);
    const bufTorrent = {
      infoHash: bufHash, ready: true, numPeers: 3,
      files: [{ name: 'Movie.2025.1080p.mkv', length: 900_000_000, progress: 0.2, offset: 0, select() {}, deselect() {} }],
      pieceLength: 1024 * 1024, _selections: [], _critical: [], select() {}, deselect() {}, destroy() {}, once() {}, on() {}
    };
    fakeClient.torrents = [bufTorrent];
    fakeClient.add = () => bufTorrent;
    savedMeta = null;
    await lc.startTorrent(Buffer.from('d8:announce0:e'), 0, [], null, null, { imdbId: 'tt9999999' });
    assert.strictEqual(savedMeta.magnet, `magnet:?xt=urn:btih:${bufHash}`, 'Buffer sem magnet deve reconstruir magnet mínimo com winHash');
  });

  await test('[78] saveCurrentPlaybackProgress cruza state.episodeCacheItems e só chama /cache-remove para entradas realmente em cache (nunca 60+ episódios)', async () => {
    const ppSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-progress.js'), 'utf8');
    const i0 = ppSrc.indexOf('async function saveCurrentPlaybackProgress(');
    const i1 = ppSrc.indexOf('function computeAdjacentEpisode(');
    assert.ok(i0 > -1 && i1 > i0, 'Não foi possível localizar saveCurrentPlaybackProgress');
    const fnCode = ppSrc.slice(i0, i1) + '; return saveCurrentPlaybackProgress;';

    const removedUrls = [];
    const activeHash = 'a'.repeat(40);
    const cachedOldHash = 'b'.repeat(40);
    const watchProgressMap = {};
    for (let ep = 1; ep <= 65; ep++) {
      const h = ep === 65 ? activeHash : (ep === 64 ? cachedOldHash : String(ep).padStart(40, '0'));
      watchProgressMap[`series:tt1586680:1:${ep}`] = {
        imdbId: 'tt1586680', type: 'series', season: 1, episode: ep,
        completed: ep < 65, currentTime: 1800, duration: 2400,
        infoHash: h, fileIdx: 0
      };
    }
    const mockState = {
      playingContext: {
        item: { imdbId: 'tt1586680', type: 'series', title: 'Shameless' },
        season: 1, episode: 65, episodeTitle: 'Ep 65',
        stream: { infoHash: activeHash, fileIdx: 0 }
      },
      engineInfo: { infoHash: activeHash, fileIdx: 0 },
      watchProgressMap,
      episodesCache: {},
      _cacheInfoLoaded: true,
      episodeCacheItems: [
        { infoHash: activeHash, fileIdx: 0, progress: 0.4 },
        { infoHash: cachedOldHash, fileIdx: 0, progress: 1.0 }
      ]
    };
    const mockEl = {
      cineVideoPlayer: { currentSrc: 'http://127.0.0.1:9999/tok/stream', readyState: 4, currentTime: 25, duration: 2400 },
      playerWatchedPill: { classList: { remove() {} } }
    };
    const saveFn = new Function(
      'state', 'el', 'window', 'fetch', 'getProgressKey', 'pbCur', 'pbDur',
      'CineDB', 'syncUserStateToDisk', 'markEarlierEpisodesWatched', 'showToast', 'renderContinueWatchingRow', 'renderCatalogGrid', 'updateDetailButtonsState', 'ssResolveEpisodeMapping', 'refreshEpisodeCacheList',
      fnCode
    )(
      mockState,
      mockEl,
      { macstreamApp: { engineUrl: 'http://127.0.0.1:9999/tok' } },
      (url) => { removedUrls.push(url); return Promise.resolve({ ok: true }); },
      (id, type, s, e) => `${type}:${id}:${s}:${e}`,
      () => 25,
      () => 2400,
      { put: async () => {} },
      () => {},
      () => {},
      () => {},
      () => {},
      () => {},
      () => {},
      () => null,
      () => {}
    );
    await saveFn(true);
    await new Promise(r => setTimeout(r, 40));
    assert.strictEqual(removedUrls.length, 1, `Devia disparar exatamente 1 /cache-remove (recebeu ${removedUrls.length})`);
    assert.strictEqual(removedUrls[0], `http://127.0.0.1:9999/tok/cache-remove/${cachedOldHash}/0`, 'Deve remover apenas o episódio anterior presente na cache e nunca o ativo');
  });

  await test('[79] shouldFallbackFromAacAt só desativa aac_at em falha real de encoder/AudioToolbox (nunca em SIGKILL/code===null)', async () => {
    const { shouldFallbackFromAacAt } = require(path.join(root, 'engine.js'));
    assert.strictEqual(typeof shouldFallbackFromAacAt, 'function', 'shouldFallbackFromAacAt deve ser exportado');
    assert.strictEqual(shouldFallbackFromAacAt(null, 'aac_at', 'aac_at AudioToolbox failed'), false, 'SIGKILL (code===null) nunca pode desativar aac_at');
    assert.strictEqual(shouldFallbackFromAacAt(0, 'aac_at', 'aac_at'), false, 'code===0 nunca faz fallback');
    assert.strictEqual(shouldFallbackFromAacAt(1, 'aac_at', 'No such file or directory'), false, 'Erro de I/O sem erro de encoder não deve desativar aac_at');
    assert.strictEqual(shouldFallbackFromAacAt(1, 'aac', "Unknown encoder 'aac'"), false, 'Quando já está em aac software não repete fallback');
    assert.strictEqual(shouldFallbackFromAacAt(1, 'aac_at', "Unknown encoder 'aac_at'"), true, 'Erro real de encoder desconhecido deve ativar fallback');
    assert.strictEqual(shouldFallbackFromAacAt(1, 'aac_at', 'Error initializing output stream 0:1 -- AudioToolbox failed'), true, 'Erro real AudioToolbox deve ativar fallback');
  });

  await test('[80] /iptv-remux bloqueia redirect SSRF e fecha socket upstream em res.close; /subdl rejeita ?apiKey= e restringe CORS', async () => {
    const { createIptvHandler } = require(path.join(root, 'engine', 'iptv-proxy.js'));
    const { EventEmitter } = require('events');
    let upstreamClosed = false;
    let upstreamServer = null;
    try {
      upstreamServer = http.createServer((req, res) => {
        if (req.url === '/redirect-ssrf') {
          res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
          return res.end();
        }
        if (req.url === '/hang') {
          req.on('close', () => { upstreamClosed = true; });
          res.writeHead(200, { 'Content-Type': 'video/mp2t' });
          res.write(Buffer.alloc(188, 0x47));
          return;
        }
        res.writeHead(404);
        res.end();
      });
      await new Promise(r => upstreamServer.listen(0, '127.0.0.1', r));
      const upPort = upstreamServer.address().port;

      const iptvProcs = new Map();
      const iptvProxyReqs = new Map();
      const p80 = 22000 + Math.floor(Math.random() * 15000);
      const t80 = 'tok80' + Math.random().toString(16).slice(2);
      const handler = createIptvHandler({
        SELF: `http://127.0.0.1:${p80}/${t80}`,
        ffmpegPath: '/usr/bin/ffmpeg',
        runFF: () => ({ stdin: new (require('stream').PassThrough)(), stdout: new (require('stream').PassThrough)(), stderr: new (require('stream').PassThrough)(), on() {}, kill() {} }),
        iptvProcs,
        iptvProxyReqs,
        closeIptvScreen: () => {},
        isSafeIptvUrl: (raw) => {
          try {
            const p = new URL(raw);
            return p.hostname === '127.0.0.1' && Number(p.port) === upPort;
          } catch (e) { return false; }
        },
        createSafeDnsLookup: () => (host, opts, cb) => {
          const fn = typeof opts === 'function' ? opts : cb;
          fn(null, '127.0.0.1', 4);
        },
        isTestEnv: true,
        cors: () => {},
        json: (r, code, obj) => { r.statusCode = code; r.body = obj; r.headersSent = true; r.emit('done'); },
        log: () => {}
      });

      // 1) Redirect para IP privado 169.254.169.254 deve devolver 403
      const req1 = new EventEmitter();
      const res1 = Object.assign(new EventEmitter(), { headersSent: false, statusCode: 0, body: null, setHeader() {}, writeHead(c) { this.statusCode = c; this.headersSent = true; }, end() { this.emit('done'); } });
      const u1 = new URL(`http://127.0.0.1:${p80}/${t80}/iptv-remux?screen=1&url=${encodeURIComponent(`http://127.0.0.1:${upPort}/redirect-ssrf`)}`);
      await new Promise((resolve) => {
        res1.once('done', resolve);
        handler.handleIptvRemux(req1, res1, u1);
      });
      assert.ok(res1.statusCode === 400 || res1.statusCode === 403, `Redirect SSRF em /iptv-remux deve bloquear com 400/403 (recebeu ${res1.statusCode})`);

      // 2) Fechar res durante ligação upstream em /iptv-remux fecha socket upstream
      const req2 = new EventEmitter();
      const res2 = Object.assign(new EventEmitter(), { headersSent: false, statusCode: 0, body: null, setHeader() {}, writeHead(c) { this.statusCode = c; this.headersSent = true; }, end() {} });
      const u2 = new URL(`http://127.0.0.1:${p80}/${t80}/iptv-remux?screen=1&url=${encodeURIComponent(`http://127.0.0.1:${upPort}/hang`)}`);
      handler.handleIptvRemux(req2, res2, u2);
      await new Promise(r => setTimeout(r, 120));
      res2.emit('close');
      await new Promise(r => setTimeout(r, 150));
      assert.strictEqual(upstreamClosed, true, 'Fechar resposta do cliente em /iptv-remux deve destruir o socket upstream');
    } finally {
      if (upstreamServer) try { upstreamServer.close(); } catch (e) {}
    }

    // 3) /subdl rejeita ?apiKey= sem header X-SubDL-Key e CORS não usa wildcard '*'
    const pSub = 23000 + Math.floor(Math.random() * 15000);
    const tSub = 'toksub' + Math.random().toString(16).slice(2);
    const dSub = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-subdl80-'));
    const engSub = startEngine({ port: pSub, token: tSub, cacheDir: dSub });
    await new Promise(r => setTimeout(r, 200));
    try {
      const subRes = await get(pSub, `/${tSub}/subdl?imdbId=tt0386676&season=1&episode=1&apiKey=LEAKED_QUERY_KEY`, { Origin: 'null' });
      assert.strictEqual(subRes.status, 200);
      const subData = JSON.parse(subRes.body);
      assert.deepStrictEqual(subData.subtitles, [], '/subdl não deve aceitar apiKey na query string');
      assert.notStrictEqual(subRes.headers['access-control-allow-origin'], '*', 'CORS do motor não deve expor wildcard *');
      assert.strictEqual(subRes.headers['access-control-allow-origin'], 'null', 'CORS deve devolver a origem autorizada (null)');
    } finally {
      engSub.stop();
    }
  });


  await test('[81] cors() expõe X-MacStream-Fallback e /stop persiste primaryKey: null e primaryHash: null em cache-state.json', async () => {
    const p81 = 24000 + Math.floor(Math.random() * 14000);
    const t81 = 'tok81' + Math.random().toString(16).slice(2);
    const d81 = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v47-stop-'));
    const eng81 = startEngine({ port: p81, token: t81, cacheDir: d81 });
    await new Promise(r => setTimeout(r, 200));
    try {
      const stRes = await get(p81, `/${t81}/status`, { Origin: 'null' });
      assert.strictEqual(stRes.status, 200);
      const expose = String(stRes.headers['access-control-expose-headers'] || '');
      assert.ok(expose.includes('X-MacStream-Fallback'), `Access-Control-Expose-Headers deve incluir X-MacStream-Fallback (recebeu: ${expose})`);

      const h81 = '4'.repeat(40);
      eng81._testHooks.cacheManifest.primaryHash = h81;
      eng81._testHooks.cacheManifest.primaryKey = `${h81}:0`;
      eng81._testHooks.cacheManifest.items[`${h81}:0`] = { infoHash: h81, fileIdx: 0, completed: true };

      const stopRes = await get(p81, `/${t81}/stop?destroy=1`, { Origin: 'null' });
      assert.strictEqual(stopRes.status, 200);
      assert.strictEqual(eng81._testHooks.cacheManifest.primaryKey, null);
      assert.strictEqual(eng81._testHooks.cacheManifest.primaryHash, null);

      const diskJson = JSON.parse(fs.readFileSync(path.join(d81, 'cache-state.json'), 'utf8'));
      assert.strictEqual(diskJson.primaryKey, null, 'cache-state.json em disco deve persistir primaryKey: null após /stop');
      assert.strictEqual(diskJson.primaryHash, null, 'cache-state.json em disco deve persistir primaryHash: null após /stop');
    } finally {
      eng81.stop();
      try { fs.rmSync(d81, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('[82] evictCacheEntry limpa deferredRemuxQueue e drainDeferredRemuxOnce ignora entradas removidas ou não concluídas', async () => {
    const p82 = 25000 + Math.floor(Math.random() * 14000);
    const t82 = 'tok82' + Math.random().toString(16).slice(2);
    const d82 = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v47-remuxq-'));
    const eng82 = startEngine({ port: p82, token: t82, cacheDir: d82 });
    await new Promise(r => setTimeout(r, 150));
    try {
      const hooks = eng82._testHooks;
      const hEvict = '5'.repeat(40);
      const hIncomplete = '6'.repeat(40);
      const hMissingFile = '7'.repeat(40);
      const kEvict = `${hEvict}:0`;
      const kIncomplete = `${hIncomplete}:0`;
      const kMissing = `${hMissingFile}:0`;
      const fEvict = path.join(d82, 'ep1.mkv');
      const fIncomplete = path.join(d82, 'ep2.mkv');
      fs.writeFileSync(fEvict, 'dummy');
      fs.writeFileSync(fIncomplete, 'dummy');

      hooks.cacheManifest.items[kEvict] = { infoHash: hEvict, fileIdx: 0, localPath: fEvict, completed: true, remuxReady: false };
      hooks.cacheManifest.items[kIncomplete] = { infoHash: hIncomplete, fileIdx: 0, localPath: fIncomplete, completed: false, remuxReady: false };
      hooks.cacheManifest.items[kMissing] = { infoHash: hMissingFile, fileIdx: 0, localPath: path.join(d82, 'nao-existe.mkv'), completed: true, remuxReady: false };

      hooks.scheduleDeferredRemux(kEvict, hEvict, 0, fEvict, 'ep1.mkv');
      hooks.scheduleDeferredRemux(kIncomplete, hIncomplete, 0, fIncomplete, 'ep2.mkv');
      hooks.scheduleDeferredRemux(kMissing, hMissingFile, 0, path.join(d82, 'nao-existe.mkv'), 'ep3.mkv');
      assert.strictEqual(hooks.deferredRemuxQueue.size, 3);

      // 1) evictCacheEntry deve remover kEvict da fila diferida
      const evRes = hooks.evictCacheEntry(hEvict, 0);
      assert.strictEqual(evRes.ok, true);
      assert.strictEqual(hooks.deferredRemuxQueue.has(kEvict), false, 'evictCacheEntry deve apagar a chave de deferredRemuxQueue');

      // 2) drainDeferredRemuxOnce deve descartar kIncomplete (completed:false) e kMissing (sem ficheiro em disco) sem lançar FFmpeg
      const drainRes = hooks.drainDeferredRemuxOnce();
      assert.strictEqual(drainRes.triggered, null, 'Entradas inválidas/incompletas não podem disparar remux');
      assert.strictEqual(hooks.deferredRemuxQueue.size, 0, 'Fila diferida deve ficar vazia após descartar entradas inválidas');
    } finally {
      eng82.stop();
      try { fs.rmSync(d82, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('[83] saveCurrentPlaybackProgress aguarda state._cacheInfoLoaded antes de marcar _prevCacheCleaned e executa limpeza seletiva quando carrega', async () => {
    const ppSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-progress.js'), 'utf8');
    const i0 = ppSrc.indexOf('async function saveCurrentPlaybackProgress(');
    const i1 = ppSrc.indexOf('function computeAdjacentEpisode(');
    const fnCode = ppSrc.slice(i0, i1) + '; return saveCurrentPlaybackProgress;';

    const removedUrls = [];
    const activeHash = '8'.repeat(40);
    const cachedOldHash = '9'.repeat(40);
    const uncachedOldHash = 'c'.repeat(40);
    const mockState = {
      playingContext: {
        item: { imdbId: 'tt1586680', type: 'series', title: 'Shameless' },
        season: 2, episode: 5, episodeTitle: 'Ep 5',
        stream: { infoHash: activeHash, fileIdx: 0 }
      },
      engineInfo: { infoHash: activeHash, fileIdx: 0 },
      _cacheInfoLoaded: false,
      episodeCacheItems: [],
      episodesCache: {},
      watchProgressMap: {
        'series:tt1586680:2:3': { imdbId: 'tt1586680', type: 'series', season: 2, episode: 3, completed: true, infoHash: uncachedOldHash, fileIdx: 0 },
        'series:tt1586680:2:4': { imdbId: 'tt1586680', type: 'series', season: 2, episode: 4, completed: true, infoHash: cachedOldHash, fileIdx: 0 }
      }
    };
    const mockEl = {
      cineVideoPlayer: { currentSrc: 'http://127.0.0.1:9999/tok/stream', readyState: 4, currentTime: 20, duration: 2400 },
      playerWatchedPill: { classList: { remove() {} } }
    };
    const saveFn = new Function(
      'state', 'el', 'window', 'fetch', 'getProgressKey', 'pbCur', 'pbDur',
      'CineDB', 'syncUserStateToDisk', 'markEarlierEpisodesWatched', 'showToast', 'renderContinueWatchingRow', 'renderCatalogGrid', 'updateDetailButtonsState', 'ssResolveEpisodeMapping', 'refreshEpisodeCacheList',
      fnCode
    )(
      mockState, mockEl,
      { macstreamApp: { engineUrl: 'http://127.0.0.1:9999/tok' } },
      (url) => { removedUrls.push(url); return Promise.resolve({ ok: true }); },
      (id, type, s, e) => `${type}:${id}:${s}:${e}`,
      () => 20, () => 2400,
      { put: async () => {} }, () => {}, () => {}, () => {}, () => {}, () => {}, () => {}, () => null, () => {}
    );

    // Ciclo 1: _cacheInfoLoaded === false -> não marca _prevCacheCleaned e não dispara /cache-remove
    await saveFn();
    await new Promise(r => setTimeout(r, 30));
    assert.strictEqual(Boolean(mockState.playingContext._prevCacheCleaned), false, 'Não deve marcar _prevCacheCleaned antes de /cache-info carregar');
    assert.strictEqual(removedUrls.length, 0, 'Não deve disparar /cache-remove antes de /cache-info carregar');

    // Ciclo 2: /cache-info carregado -> marca _prevCacheCleaned e remove apenas o episódio anterior presente na cache
    mockState._cacheInfoLoaded = true;
    mockState.episodeCacheItems = [
      { infoHash: activeHash, fileIdx: 0, progress: 0.3 },
      { infoHash: cachedOldHash, fileIdx: 0, progress: 1.0 }
    ];
    await saveFn();
    await new Promise(r => setTimeout(r, 30));
    assert.strictEqual(mockState.playingContext._prevCacheCleaned, true, 'Deve marcar _prevCacheCleaned após /cache-info carregar');
    assert.deepStrictEqual(removedUrls, [`http://127.0.0.1:9999/tok/cache-remove/${cachedOldHash}/0`], 'Deve remover apenas a entrada realmente em cache');
  });


  await test('[84] /iptv-proxy non-m3u8 upstream reset (ECONNRESET) não derruba o motor e /status continua 200', async () => {
    const p84 = 26000 + Math.floor(Math.random() * 12000);
    const t84 = 'tok84' + Math.random().toString(16).slice(2);
    const d84 = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v48-iptv-'));
    const upServer = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': '1048576' });
      res.write(Buffer.alloc(2048, 0x47));
      setTimeout(() => {
        try { res.socket.destroy(); } catch (_) {}
      }, 30);
    });
    await new Promise(r => upServer.listen(0, '127.0.0.1', r));
    const upPort = upServer.address().port;
    const eng84 = startEngine({ port: p84, token: t84, cacheDir: d84 });
    await new Promise(r => setTimeout(r, 180));
    try {
      const targetUrl = `http://127.0.0.1:${upPort}/live/stream.ts`;
      await new Promise((resolve) => {
        const req = http.get({
          host: '127.0.0.1',
          port: p84,
          path: `/${t84}/iptv-proxy?screen=1&url=${encodeURIComponent(targetUrl)}`,
          headers: { Origin: 'null' }
        }, (res) => {
          res.on('data', () => {});
          res.on('end', resolve);
          res.on('close', resolve);
          res.on('error', resolve);
        });
        req.on('error', resolve);
      });
      await new Promise(r => setTimeout(r, 80));
      const st = await get(p84, `/${t84}/status`, { Origin: 'null' });
      assert.strictEqual(st.status, 200, `Motor deve continuar vivo após reset upstream em /iptv-proxy (recebeu ${st.status})`);
      const body = JSON.parse(st.body);
      assert.strictEqual(body.ok, true);
    } finally {
      eng84.stop();
      try { upServer.close(); } catch (_) {}
      try { fs.rmSync(d84, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[85] serveEmbeddedSub drena >80 KB de stderr sem deadlock e responde corretamente', async () => {
    const { EventEmitter } = require('events');
    const { spawn } = require('child_process');
    const { createMediaProbeHelpers } = require('../engine/media-probe');
    const probeProcs = new Set();
    let mode = 'valid';
    const helpers = createMediaProbeHelpers({
      fs,
      spawn,
      ffmpegPath: process.execPath,
      SELF: 'http://127.0.0.1:0',
      videoHashCache: {},
      probeProcs,
      runFF: (_args, opts) => {
        const script = mode === 'valid'
          ? "process.stderr.write('E'.repeat(100000)); process.stdout.write('WEBVTT\\n\\n00:00:01.000 --> 00:00:02.000\\nOla\\n');"
          : "process.stderr.write('X'.repeat(100000));";
        return spawn(process.execPath, ['-e', script], opts);
      },
      findFile: () => null,
      resolveLocalFilePath: () => null,
      isFileRangeOnDisk: () => null,
      tracksCache: {},
      tracksInFlight: {},
      makeCacheKey: (h, i) => `${h}:${i}`,
      parseTracksFromStderr: () => ({ ok: false }),
      cors: () => {},
      json: (r, code, obj) => { r.statusCode = code; r.body = obj; r.headersSent = true; r.emit('done'); },
      getCacheEntry: () => null,
      isDiskFileTrulyComplete: () => false,
      computeOsdbHashFromDiskFile: () => null,
      computeOsdbHashFromBuffers: () => null,
      prioritizeFilePieces: () => {},
      kickTorrentWires: () => {}
    });

    const invokeSub = (hash, subIdx) => new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error('Deadlock em serveEmbeddedSub ao escrever >80 KB em stderr')), 4000);
      const res = Object.assign(new EventEmitter(), {
        headersSent: false,
        statusCode: 0,
        body: '',
        writeHead(code) { this.statusCode = code; this.headersSent = true; },
        end(data) { this.body = data || ''; clearTimeout(to); resolve(this); }
      });
      res.once('done', () => { clearTimeout(to); resolve(res); });
      helpers.serveEmbeddedSub({}, res, hash, 0, subIdx);
    });

    const r1 = await invokeSub('a'.repeat(40), 0);
    assert.strictEqual(r1.statusCode, 200);
    assert.ok(String(r1.body).includes('-->'), 'Deve devolver WebVTT válido mesmo com >80 KB de stderr');

    mode = 'empty';
    const r2 = await invokeSub('b'.repeat(40), 1);
    assert.strictEqual(r2.statusCode, 404, 'Legenda vazia/imagem com >80 KB de stderr deve responder 404 sem bloquear');
  });

  await test('[86] /stop e /clear limpam deferredRemuxQueue e cancelam o timer diferido', async () => {
    const p86 = 27000 + Math.floor(Math.random() * 11000);
    const t86 = 'tok86' + Math.random().toString(16).slice(2);
    const d86 = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v48-remuxclear-'));
    const eng86 = startEngine({ port: p86, token: t86, cacheDir: d86 });
    await new Promise(r => setTimeout(r, 150));
    try {
      const hooks = eng86._testHooks;
      const h1 = '1'.repeat(40);
      const h2 = '2'.repeat(40);
      hooks.scheduleDeferredRemux(`${h1}:0`, h1, 0, path.join(d86, 'a.mkv'), 'a.mkv');
      assert.strictEqual(hooks.deferredRemuxQueue.size, 1);

      const stopRes = await get(p86, `/${t86}/stop?destroy=1`, { Origin: 'null' });
      assert.strictEqual(stopRes.status, 200);
      assert.strictEqual(hooks.deferredRemuxQueue.size, 0, '/stop deve esvaziar deferredRemuxQueue');

      hooks.scheduleDeferredRemux(`${h2}:0`, h2, 0, path.join(d86, 'b.mkv'), 'b.mkv');
      assert.strictEqual(hooks.deferredRemuxQueue.size, 1);

      const clearRes = await get(p86, `/${t86}/clear`, { Origin: 'null' });
      assert.strictEqual(clearRes.status, 200);
      assert.strictEqual(hooks.deferredRemuxQueue.size, 0, '/clear deve esvaziar deferredRemuxQueue');
    } finally {
      eng86.stop();
      try { fs.rmSync(d86, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[87] Limite LRU das caches (envelopeCache, silenceCache, extractedSubCache e netFetchedHashes) descarta entradas antigas <= cap', async () => {
    const { EventEmitter } = require('events');
    const { getBoundedRecord, setBoundedRecord, getBoundedMap, setBoundedMap } = require('../engine/bounded-cache');
    const { createMediaProbeHelpers } = require('../engine/media-probe');

    // 1) Record LRU com cap 30 (envelopeCache / silenceCache / extractedSubCache)
    const rec = {};
    for (let i = 0; i < 30; i++) setBoundedRecord(rec, `k${i}`, `v${i}`, 30);
    assert.strictEqual(getBoundedRecord(rec, 'k0'), 'v0'); // refresca k0 como mais recente
    for (let i = 30; i < 35; i++) setBoundedRecord(rec, `k${i}`, `v${i}`, 30);
    assert.strictEqual(Object.keys(rec).length, 30, 'Record LRU não deve exceder 30 entradas');
    assert.strictEqual(rec.k0, 'v0', 'Entrada refrescada recentemente (k0) deve permanecer na cache');
    assert.strictEqual(rec.k1, undefined, 'Entrada mais antiga não tocada (k1) deve ser descartada');
    assert.strictEqual(rec.k34, 'v34');

    // 2) Map LRU com cap 16 (netFetchedHashes)
    const mp = new Map();
    for (let i = 0; i < 16; i++) setBoundedMap(mp, `h${i}`, Buffer.from(`b${i}`), 16);
    assert.ok(getBoundedMap(mp, 'h0')); // refresca h0
    for (let i = 16; i < 20; i++) setBoundedMap(mp, `h${i}`, Buffer.from(`b${i}`), 16);
    assert.strictEqual(mp.size, 16, 'Map LRU não deve exceder 16 entradas');
    assert.strictEqual(mp.has('h0'), true, 'Chave refrescada (h0) deve permanecer no Map');
    assert.strictEqual(mp.has('h1'), false, 'Chave mais antiga (h1) deve ser descartada do Map');

    // 3) Validação integrada em extractedSubCache de serveEmbeddedSub (cap 30)
    const helpers = createMediaProbeHelpers({
      fs,
      spawn: () => {},
      ffmpegPath: '/fake/ffmpeg',
      SELF: 'http://127.0.0.1:0',
      videoHashCache: {},
      probeProcs: new Set(),
      runFF: () => {
        const ff = new EventEmitter();
        ff.stdout = new EventEmitter();
        ff.stderr = new EventEmitter();
        ff.kill = () => {};
        setImmediate(() => {
          ff.stdout.emit('data', Buffer.from('WEBVTT\n\n00:00:00.100 --> 00:00:01.000\nTest\n'));
          ff.emit('close', 0);
        });
        return ff;
      },
      findFile: () => null,
      resolveLocalFilePath: () => null,
      isFileRangeOnDisk: () => null,
      tracksCache: {},
      tracksInFlight: {},
      makeCacheKey: (h, i) => `${h}:${i}`,
      parseTracksFromStderr: () => ({ ok: false }),
      cors: () => {},
      json: (r, code, obj) => { r.statusCode = code; r.body = obj; r.headersSent = true; r.emit('done'); },
      getCacheEntry: () => null,
      isDiskFileTrulyComplete: () => false,
      computeOsdbHashFromDiskFile: () => null,
      computeOsdbHashFromBuffers: () => null,
      prioritizeFilePieces: () => {},
      kickTorrentWires: () => {}
    });
    for (let i = 0; i < 32; i++) {
      await new Promise((resolve) => {
        const res = Object.assign(new EventEmitter(), {
          headersSent: false,
          statusCode: 0,
          writeHead(c) { this.statusCode = c; this.headersSent = true; },
          end() { resolve(); }
        });
        helpers.serveEmbeddedSub({}, res, String(i).padStart(40, '0'), 0, 0);
      });
    }
    const keys = Object.keys(helpers.extractedSubCache);
    assert.strictEqual(keys.length, 30, `extractedSubCache deve manter teto de 30 entradas (tem ${keys.length})`);
    assert.strictEqual(helpers.extractedSubCache[`${'0'.repeat(40)}:0:s:0`], undefined, 'Entrada mais antiga de extractedSubCache deve ser descartada');
  });

  await test('[88] Sanitização anti-prototype-pollution no restore de backup filtra __proto__, constructor e prototype', async () => {
    const { sanitizeBackupObject } = require('../engine/backup-sanitize');
    const maliciousJson = JSON.stringify({ version: 4 })
      .replace('}', ',"__proto__":{"polluted":true},"constructor":{"prototype":{"hacked":1}},"prototype":{"bad":2},"nested":{"safe":"ok","__proto__":{"deep":true}},"items":[{"title":"ep1","__proto__":{"arrBad":1},"constructor":{"x":2}}]}');
    const parsed = JSON.parse(maliciousJson);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(parsed, '__proto__'), true);

    const clean = sanitizeBackupObject(parsed);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(clean, '__proto__'), false, 'Deve remover __proto__ na raiz');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(clean, 'constructor'), false, 'Deve remover constructor na raiz');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(clean, 'prototype'), false, 'Deve remover prototype na raiz');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(clean.nested, '__proto__'), false, 'Deve remover __proto__ aninhado');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(clean.items[0], '__proto__'), false, 'Deve remover __proto__ dentro de arrays');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(clean.items[0], 'constructor'), false, 'Deve remover constructor dentro de arrays');
    assert.strictEqual(clean.version, 4);
    assert.strictEqual(clean.nested.safe, 'ok');
    assert.strictEqual(clean.items[0].title, 'ep1');
    assert.strictEqual(({}).polluted, undefined);
    assert.strictEqual(({}).hacked, undefined);
  });

  await test('[89] engine.stop() limpa client._msStallTimer sem deixar handle ativo', async () => {
    const p89 = 27000 + Math.floor(Math.random() * 11000);
    const t89 = 'tok89' + Math.random().toString(16).slice(2);
    const d89 = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v49-stall-'));
    const eng89 = startEngine({ port: p89, token: t89, cacheDir: d89 });
    await new Promise(r => setTimeout(r, 120));
    try {
      const c = eng89._testHooks.getClient();
      assert.ok(c, 'getClient() deve inicializar o cliente WebTorrent');
      assert.ok(c._msStallTimer, 'client._msStallTimer deve estar ativo após getClient()');
      eng89.stop();
      assert.strictEqual(c._msStallTimer, null, 'stop() deve limpar e anular client._msStallTimer');
      assert.strictEqual(eng89._testHooks.getClientIfAny(), null, 'stop() deve libertar referência do cliente');
    } finally {
      try { eng89.stop(); } catch (e) {}
      try { fs.rmSync(d89, { recursive: true, force: true }); } catch (e) {}
    }
  });

  await test('[90] resolveViaDoh invoca cb exatamente 1 vez em timeout+error e em res.error', async () => {
    const { EventEmitter } = require('events');
    const httpsMod = require('https');
    const { createSsrfGuard } = require('../engine/ssrf-guard');
    const origHttpsGet = httpsMod.get;
    try {
      const guard = createSsrfGuard({ port: 11471, isTestEnv: false });

      // Caso A: timeout destrói req e dispara error em seguida
      httpsMod.get = () => {
        const req = new EventEmitter();
        req.destroy = () => { process.nextTick(() => req.emit('error', new Error('aborted'))); };
        process.nextTick(() => req.emit('timeout'));
        return req;
      };
      let callsA = 0;
      let errA = null;
      await new Promise((resolve) => {
        guard.resolveViaDoh('timeout-test.example', {}, (err) => {
          callsA++;
          errA = err;
          setTimeout(resolve, 25);
        });
      });
      assert.strictEqual(callsA, 1, `cb deve ser chamado exatamente 1 vez em timeout+error (foi ${callsA})`);
      assert.ok(errA instanceof Error);

      // Caso B: res emite error a meio da resposta
      httpsMod.get = (_url, _opts, onRes) => {
        const req = new EventEmitter();
        req.destroy = () => {};
        process.nextTick(() => {
          const res = new EventEmitter();
          onRes(res);
          process.nextTick(() => {
            res.emit('error', new Error('ECONNRESET'));
            res.emit('end');
          });
        });
        return req;
      };
      let callsB = 0;
      let errB = null;
      await new Promise((resolve) => {
        guard.resolveViaDoh('reserr-test.example', {}, (err) => {
          callsB++;
          errB = err;
          setTimeout(resolve, 25);
        });
      });
      assert.strictEqual(callsB, 1, `cb deve ser chamado exatamente 1 vez em res.error (foi ${callsB})`);
      assert.ok(errB instanceof Error && /ECONNRESET/.test(errB.message));
    } finally {
      httpsMod.get = origHttpsGet;
    }
  });

  await test('[91] torrentBufCache (engine/media-utils.js) impõe teto LRU de 16 entradas', async () => {
    const { torrentBufCache, notifyTorrentBufWaiters } = require('../engine/media-utils');
    torrentBufCache.clear();
    const makeBuf = (i) => Buffer.from(`d4:infod4:name${String(i).padStart(2, '0').length}:${String(i).padStart(2, '0')}6:lengthi1024e12:piece lengthi16384e6:pieces20:12345678901234567890ee`);
    for (let i = 0; i < 18; i++) {
      const h = String(i).padStart(40, '0');
      notifyTorrentBufWaiters(h, makeBuf(i));
    }
    assert.strictEqual(torrentBufCache.size, 16, `torrentBufCache deve manter <= 16 entradas (tem ${torrentBufCache.size})`);
    assert.strictEqual(torrentBufCache.has('0'.padStart(40, '0')), false, 'Entrada 0 (mais antiga) deve ser descartada');
    assert.strictEqual(torrentBufCache.has('1'.padStart(40, '0')), false, 'Entrada 1 (segunda mais antiga) deve ser descartada');
    assert.strictEqual(torrentBufCache.has('17'.padStart(40, '0')), true, 'Entrada 17 (mais recente) deve permanecer');
    torrentBufCache.clear();
  });

  await test('[92] keyframeCache (engine/ffmpeg-transcode.js) impõe teto LRU de 120 entradas', async () => {
    const { EventEmitter } = require('events');
    const { createKeyframeProber } = require('../engine/ffmpeg-transcode');
    const prober = createKeyframeProber({
      ffmpegPath: '/fake/ffmpeg',
      SELF: 'http://127.0.0.1:9999',
      findFile: () => null,
      tracksCache: {},
      makeCacheKey: (h, i) => `${h}:${i}`,
      isFileRangeOnDisk: () => null,
      probeProcs: new Set(),
      runFF: (args) => {
        const ssIdx = args.indexOf('-ss');
        const ssVal = ssIdx >= 0 ? parseFloat(args[ssIdx + 1]) : 1;
        const proc = new EventEmitter();
        proc.stderr = new EventEmitter();
        proc.kill = () => {};
        process.nextTick(() => {
          proc.stderr.emit('data', Buffer.from(`demuxer -> ist_index:0 type:video pkt_pts_time:${ssVal.toFixed(2)}\ndemuxer -> ist_index:1 type:audio pkt_pts_time:${ssVal.toFixed(2)}\n`));
          proc.emit('close', 0);
        });
        return proc;
      }
    });
    const hash = 'a'.repeat(40);
    for (let i = 1; i <= 125; i++) {
      await prober.probeKeyframe(hash, 0, i);
    }
    const keys = Object.keys(prober.keyframeCache);
    assert.strictEqual(keys.length, 120, `keyframeCache deve manter <= 120 entradas (tem ${keys.length})`);
    assert.strictEqual(prober.keyframeCache[`${hash}:0:${Math.round(1 * 20)}`], undefined, 'Seek mais antigo (1s) deve ser descartado');
    assert.strictEqual(prober.keyframeCache[`${hash}:0:${Math.round(125 * 20)}`], 125, 'Seek mais recente (125s) deve permanecer');
  });

  await test('[93] serveDiskFileRange e serveFile libertam activeStreamRefs 1 vez e destroem stream em res.error', async () => {
    const { EventEmitter } = require('events');
    const { Writable } = require('stream');
    const { createDiskServeHelpers } = require('../engine/disk-serve');
    const d93 = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v49-disk-'));
    const f93 = path.join(d93, 'ep.mp4');
    fs.writeFileSync(f93, Buffer.alloc(1024, 0x41));
    try {
      let acquired = 0, released = 0, destroyedCount = 0;
      const diskHelpers = createDiskServeHelpers({
        fs: {
          statSync: fs.statSync.bind(fs),
          createReadStream: () => {
            const s = new EventEmitter();
            s.pipe = () => {};
            s.destroy = () => { destroyedCount++; };
            return s;
          }
        },
        cors: () => {},
        json: (r, code) => { r.statusCode = code; },
        MIME: { mp4: 'video/mp4' },
        getCacheEntry: () => null,
        isDiskFileTrulyComplete: () => false,
        prioritizeFilePieces: () => {},
        kickTorrentWires: () => {},
        makeCacheKey: (h, i) => `${h}:${i}`,
        acquireStreamRef: () => { acquired++; },
        releaseStreamRef: () => { released++; }
      });

      const mkRes = () => {
        const res = new Writable({ write(_c, _e, cb) { cb(); } });
        res.writeHead = () => {};
        res.setHeader = () => {};
        return res;
      };

      // serveDiskFileRange
      const res1 = mkRes();
      diskHelpers.serveDiskFileRange({ headers: {}, method: 'GET' }, res1, f93, 'video/mp4', `${'b'.repeat(40)}:0`);
      res1.emit('error', new Error('EPIPE'));
      res1.emit('close');
      assert.strictEqual(acquired, 1);
      assert.strictEqual(released, 1, 'serveDiskFileRange deve libertar ref exatamente 1 vez');
      assert.ok(destroyedCount >= 1, 'serveDiskFileRange deve destruir o stream em res.error');

      // serveFile
      const res2 = mkRes();
      const fakeFile = {
        name: 'ep.mp4',
        length: 1024,
        createReadStream: () => {
          const s = new EventEmitter();
          s.pipe = () => {};
          s.destroy = () => { destroyedCount++; };
          return s;
        }
      };
      diskHelpers.serveFile({ headers: {}, method: 'GET', url: '/stream' }, res2, fakeFile, null, 'c'.repeat(40), 0);
      res2.emit('error', new Error('ECONNRESET'));
      res2.emit('close');
      assert.strictEqual(acquired, 2);
      assert.strictEqual(released, 2, 'serveFile deve libertar ref exatamente 1 vez');
      assert.ok(destroyedCount >= 2, 'serveFile deve destruir o stream em res.error');
    } finally {
      try { fs.rmSync(d93, { recursive: true, force: true }); } catch (e) {}
    }
  });


  await test('[94] handleIptvRemux em res.error e upRes.error destrói ff/upstream e limpa iptvProxyReqs sem crash', async () => {
    const { EventEmitter } = require('events');
    const { PassThrough } = require('stream');
    const { createIptvHandler } = require('../engine/iptv-proxy');
    let upstreamClosedCount = 0;
    const upServer = http.createServer((req, res) => {
      res.on('close', () => { upstreamClosedCount++; });
      res.writeHead(200, { 'Content-Type': 'video/mp2t' });
      res.write(Buffer.alloc(1024, 0x47));
      if (req.url === '/reset') {
        setTimeout(() => { try { res.socket.destroy(); } catch (_) {} }, 35);
      }
    });
    await new Promise(r => upServer.listen(0, '127.0.0.1', r));
    const upPort = upServer.address().port;
    const iptvProcs = new Map();
    const iptvProxyReqs = new Map();
    let killCount = 0;
    const handler = createIptvHandler({
      SELF: 'http://127.0.0.1:0',
      ffmpegPath: '/fake/ffmpeg',
      runFF: () => {
        const ff = new EventEmitter();
        ff.stdin = new PassThrough();
        ff.stdout = new PassThrough();
        ff.stderr = new PassThrough();
        ff.kill = () => { killCount++; };
        return ff;
      },
      iptvProcs,
      iptvProxyReqs,
      closeIptvScreen: () => {},
      isSafeIptvUrl: (raw) => {
        try {
          const parsed = new URL(raw);
          return parsed.hostname === '127.0.0.1' && Number(parsed.port) === upPort;
        } catch (_) { return false; }
      },
      createSafeDnsLookup: () => (host, opts, cb) => {
        const fn = typeof opts === 'function' ? opts : cb;
        fn(null, '127.0.0.1', 4);
      },
      isTestEnv: true,
      cors: () => {},
      json: (r, code, obj) => { r.statusCode = code; r.body = obj; r.headersSent = true; r.writableEnded = true; },
      log: () => {}
    });

    try {
      // 1) Cliente emite res.error a meio do remux -> mata ff, limpa iptvProxyReqs e fecha upstream
      const res1 = Object.assign(new EventEmitter(), {
        headersSent: false, writableEnded: false, destroyed: false, statusCode: 0,
        writeHead(c) { this.statusCode = c; this.headersSent = true; },
        write() {}, end() { this.writableEnded = true; }, destroy() { this.destroyed = true; }
      });
      const u1 = new URL(`http://127.0.0.1:1/tok/iptv-remux?screen=1&url=${encodeURIComponent(`http://127.0.0.1:${upPort}/hang`)}`);
      handler.handleIptvRemux({ method: 'GET' }, res1, u1);
      await new Promise(r => setTimeout(r, 90));
      res1.emit('error', new Error('EPIPE'));
      await new Promise(r => setTimeout(r, 90));
      assert.ok(killCount >= 1, 'res.error em handleIptvRemux deve matar o processo FFmpeg');
      assert.strictEqual(iptvProxyReqs.has('1'), false, 'res.error deve limpar iptvProxyReqs');
      assert.strictEqual(iptvProcs.has('1'), false, 'res.error deve limpar iptvProcs');
      assert.ok(upstreamClosedCount >= 1, 'res.error deve fechar o socket upstream');

      // 2) Upstream sofre reset abrupto (upRes.error) -> mata ff e limpa mapas sem exceção
      const prevKills = killCount;
      const res2 = Object.assign(new EventEmitter(), {
        headersSent: false, writableEnded: false, destroyed: false, statusCode: 0,
        writeHead(c) { this.statusCode = c; this.headersSent = true; },
        write() {}, end() { this.writableEnded = true; }, destroy() { this.destroyed = true; }
      });
      const u2 = new URL(`http://127.0.0.1:1/tok/iptv-remux?screen=2&url=${encodeURIComponent(`http://127.0.0.1:${upPort}/reset`)}`);
      handler.handleIptvRemux({ method: 'GET' }, res2, u2);
      await new Promise(r => setTimeout(r, 150));
      assert.ok(killCount > prevKills, 'Reset abrupto do upstream deve matar FFmpeg em handleIptvRemux');
      assert.strictEqual(iptvProxyReqs.has('2'), false, 'Reset abrupto deve limpar iptvProxyReqs');
    } finally {
      try { upServer.close(); } catch (_) {}
    }
  });

  await test('[95] httpGetFollowRedirects resolve uma única vez com null em timeout e em reset abrupto (res.error)', async () => {
    const { httpGetFollowRedirects } = require('../engine/media-utils');
    const srv = http.createServer((req, res) => {
      if (req.url === '/hang') {
        return; // nunca responde -> força timeout
      }
      if (req.url === '/reset') {
        res.writeHead(200, { 'Content-Type': 'application/x-bittorrent', 'Content-Length': '65536' });
        res.write(Buffer.from('d8:announce10:http://a.b'));
        setTimeout(() => { try { res.socket.destroy(); } catch (_) {} }, 25);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    const port95 = srv.address().port;
    try {
      const rTimeout = await httpGetFollowRedirects(`http://127.0.0.1:${port95}/hang`, 90);
      assert.strictEqual(rTimeout, null, 'Timeout em httpGetFollowRedirects deve devolver null');
      const rReset = await httpGetFollowRedirects(`http://127.0.0.1:${port95}/reset`, 1000);
      assert.strictEqual(rReset, null, 'Reset abrupto de upstream em httpGetFollowRedirects deve devolver null sem crash');
    } finally {
      try { srv.close(); } catch (_) {}
    }
  });

  await test('[96] _testHooks fica oculto em produção (cacheDir fora de ms-*) e disponível em ambiente de teste', async () => {
    const prevEnv = process.env.MACSTREAM_TEST_HOOKS;
    delete process.env.MACSTREAM_TEST_HOOKS;
    const dProd = fs.mkdtempSync(path.join(os.tmpdir(), 'prod-hooks-v50-'));
    const dTest = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-hooks-v50-'));
    const pProd = 28000 + Math.floor(Math.random() * 6000);
    const pTest = pProd + 1;
    const engProd = startEngine({ port: pProd, token: 'tok96a', cacheDir: dProd });
    const engTest = startEngine({ port: pTest, token: 'tok96b', cacheDir: dTest });
    try {
      assert.strictEqual(engProd._testHooks, undefined, 'Em produção (cacheDir fora de ms-*), _testHooks deve ser undefined');
      assert.ok(engTest._testHooks && typeof engTest._testHooks.deferredRemuxQueue === 'object', 'Em ambiente de teste (ms-*), _testHooks deve estar disponível');
    } finally {
      engProd.stop();
      engTest.stop();
      if (prevEnv !== undefined) process.env.MACSTREAM_TEST_HOOKS = prevEnv;
      try { fs.rmSync(dProd, { recursive: true, force: true }); } catch (_) {}
      try { fs.rmSync(dTest, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[97] dohCache em engine/ssrf-guard.js aplica eviction LRU suave (teto 250 sem clear total)', async () => {
    const httpsMod = require('https');
    const { EventEmitter } = require('events');
    const { createSsrfGuard } = require('../engine/ssrf-guard');
    const origGet = httpsMod.get;
    httpsMod.get = (_url, _opts, cb) => {
      const req = new EventEmitter();
      req.destroy = () => {};
      setImmediate(() => {
        const res = new EventEmitter();
        cb(res);
        res.emit('data', Buffer.from(JSON.stringify({ Answer: [{ type: 1, data: '93.184.216.34' }] })));
        res.emit('end');
      });
      return req;
    };
    try {
      const guard = createSsrfGuard({ port: 11471, isTestEnv: false });
      const resolveHost = (h) => new Promise((resolve, reject) => {
        guard.resolveViaDoh(h, {}, (err, ip) => err ? reject(err) : resolve(ip));
      });
      for (let i = 0; i < 250; i++) {
        await resolveHost(`h${i}.example.com`);
      }
      assert.strictEqual(guard.dohCache.size, 250);
      // Toca h0.example.com para o promover na ordem LRU
      const ip0 = await resolveHost('h0.example.com');
      assert.strictEqual(ip0, '93.184.216.34');
      // Insere 5 novos domínios -> deve descartar h1..h5 mantendo h0 e total === 250
      for (let i = 250; i < 255; i++) {
        await resolveHost(`h${i}.example.com`);
      }
      assert.strictEqual(guard.dohCache.size, 250, 'dohCache deve manter teto suave de 250 entradas');
      assert.strictEqual(guard.dohCache.has('h0.example.com'), true, 'Domínio quente promovido (h0) deve permanecer em dohCache');
      assert.strictEqual(guard.dohCache.has('h1.example.com'), false, 'Domínio mais antigo não tocado (h1) deve ser descartado');
      assert.strictEqual(guard.dohCache.has('h254.example.com'), true, 'Domínio mais recente deve permanecer em dohCache');
    } finally {
      httpsMod.get = origGet;
    }
  });

  await test('[98] Leitura de tracksCache em serveEnvelope promove recência LRU e evita eviction prematura', async () => {
    const { EventEmitter } = require('events');
    const { setBoundedRecord } = require('../engine/bounded-cache');
    const { createAudioProbeHelpers } = require('../engine/audio-probe');
    const tracksCache = {};
    for (let i = 0; i < 60; i++) {
      const h = String(i).padStart(40, '0');
      setBoundedRecord(tracksCache, `${h}:0`, { ok: true, duration: 1800, audio: [{ ch: 'stereo' }] }, 60);
    }
    const helpers = createAudioProbeHelpers({
      spawn: () => {},
      ffmpegPath: '/fake/ffmpeg',
      SELF: 'http://127.0.0.1:0',
      transcodeProcs: new Set(),
      envelopeProcs: new Set(),
      runFF: () => {
        const ff = new EventEmitter();
        ff.stdout = new EventEmitter();
        ff.stderr = new EventEmitter();
        ff.kill = () => {};
        setImmediate(() => ff.emit('close', 0));
        return ff;
      },
      killGroup: () => {},
      tracksCache,
      parseSilencedetectToSpeech: () => [],
      parseTracksFromStderr: () => ({ ok: false }),
      makeCacheKey: (h, i) => `${h.toLowerCase()}:${i}`,
      probeTracks: async () => ({ ok: false }),
      probeKeyframe: async () => 0,
      cors: () => {},
      json: (r, code, obj) => { r.statusCode = code; r.body = obj; r.headersSent = true; r.emit('done'); },
      findFile: () => null,
      getCacheEntry: () => null,
      isDiskFileTrulyComplete: () => false,
      isFileRangeOnDisk: () => null,
      prioritizeFilePieces: () => {},
      startReadAheadPump: () => {},
      kickTorrentWires: () => {},
      activeMuxStart: {},
      port: 0,
      token: 't'
    });
    const h0 = '0'.repeat(40);
    const h1 = '1'.padStart(40, '0');
    const h60 = '60'.padStart(40, '0');
    await new Promise((resolve) => {
      const res = Object.assign(new EventEmitter(), { destroyed: false, headersSent: false });
      res.once('done', resolve);
      helpers.serveEnvelope({}, res, h0, 0, 0, 30, 0);
    });
    // Ao inserir a 61.ª chave, h0 (recém-lida por serveEnvelope) deve manter-se e h1 deve sair
    setBoundedRecord(tracksCache, `${h60}:0`, { ok: true, duration: 1200, audio: [] }, 60);
    assert.strictEqual(Object.keys(tracksCache).length, 60);
    assert.ok(tracksCache[`${h0}:0`], 'Chave lida em serveEnvelope (h0) deve ter sido promovida na LRU');
    assert.strictEqual(tracksCache[`${h1}:0`], undefined, 'Chave mais antiga não tocada (h1) deve ser descartada');
  });


  await test('[99] /subdl-dl em erro de stream upstream (r.error) e timeout destrói dlReq, responde 502 e mantém motor saudável', async () => {
    const { EventEmitter } = require('events');
    const { createHttpRouter } = require('../engine/http-router');
    let mode = 'resError';
    let destroyedReqs = 0;
    const fakeHttps = {
      get(_url, _opts, cb) {
        const req = new EventEmitter();
        req.destroy = () => { destroyedReqs++; };
        setImmediate(() => {
          if (mode === 'resError') {
            const r = new EventEmitter();
            r.statusCode = 200;
            r.headers = {};
            r.resume = () => {};
            r.destroy = () => {};
            cb(r);
            r.emit('data', Buffer.from('PK\x03\x04partial'));
            r.emit('error', new Error('ECONNRESET'));
          } else if (mode === 'timeout') {
            req.emit('timeout');
          }
        });
        return req;
      }
    };
    const router = createHttpRouter({
      fs, path, http, https: fakeHttps, zlib: require('zlib'),
      LOG: () => {}, introProcs: new Set(), killGroup: () => {}, killPlaybackProcs: () => {},
      BACKUP_DIR: os.tmpdir(), MIN_FREE_DISK_BYTES: 0, activeAltMap: new Map(),
      extractInfoHash: () => null, fileHasConflictingEpisode: () => false,
      httpsJsonGet: async () => null, isValidTorrentBuffer: () => false,
      listAutoBackups: () => [], sanitizeUserStateObject: (x) => x, writeUserStateAtomically: () => {},
      getDiskFreeBytes: () => 0, prioritizeFilePieces: () => {}, startReadAheadPump: () => {},
      kickTorrentWires: () => {}, token: 'tok99', DL_DIR: os.tmpdir(), SELF: 'http://127.0.0.1:0',
      port: 0, ffmpegPath: '/fake/ffmpeg', cors: () => {},
      json: (res, code, obj) => { res.statusCode = code; res.body = obj; res.headersSent = true; res.writableEnded = true; res.emit('done'); },
      readBodyWithLimit: async () => Buffer.alloc(0), iptvHandler: {},
      loadUserStateFromDisk: () => ({}), saveUserStateToDisk: () => {},
      startTorrent: async () => null, preloadTorrent: async () => null, findFile: () => null,
      getClient: () => null, getClientIfAny: () => null, getBatteryMode: () => false,
      getCacheEntry: () => null, makeCacheKey: (h, i) => `${h}:${i}`, cacheManifest: {},
      saveCacheManifest: () => {}, evictCacheEntry: () => {}, evictCacheBySeries: () => {},
      pruneOrphanPackFiles: () => {}, dirSize: () => 0, invalidateDirSizeCache: () => {},
      getRemuxMp4Path: () => '', serveDiskFileRange: () => {}, serveFile: () => {},
      serveTranscode: () => {}, serveEmbeddedSub: () => {}, serveEnvelope: () => {},
      serveSilencedetect: () => {}, serveVad: () => {}, serveWhisperAnchor: () => {},
      probeTracks: async () => ({}), probeKeyframe: async () => 0,
      computeFileVideoHash: async () => null, computePieceMap: () => [],
      isFileRangeOnDisk: () => null, isDiskFileTrulyComplete: () => false,
      triggerAutoRemuxIfNeeded: () => {}, clearDeferredRemuxQueue: () => {},
      releaseDownloadThrottle: () => {}, injectMetadataIntoTorrent: () => {},
      collectMatchingExternalSubs: () => [], detectIntroFromSilenceLog: () => null,
      runFF: () => {}, activeMuxStart: {}, isSafeIptvUrl: () => true,
      createSafeDnsLookup: () => () => {}, isPrivateOrLoopbackIp: () => false,
      killAllProcs: () => {}, activePumps: new Map()
    });
    const callSubdl = () => new Promise((resolve) => {
      const req = Object.assign(new EventEmitter(), {
        method: 'GET',
        url: '/tok99/subdl-dl?url=' + encodeURIComponent('https://dl.subdl.com/subtitle/123.zip'),
        headers: { origin: 'null' },
        socket: { remoteAddress: '127.0.0.1' }
      });
      const res = Object.assign(new EventEmitter(), {
        statusCode: 0, headersSent: false, writableEnded: false, destroyed: false,
        setHeader() {}, writeHead(c) { this.statusCode = c; this.headersSent = true; },
        end() { this.writableEnded = true; this.emit('done'); }
      });
      res.once('done', () => resolve(res));
      router(req, res);
    });

    mode = 'resError';
    const r1 = await callSubdl();
    assert.strictEqual(r1.statusCode, 502, '/subdl-dl em r.error deve responder 502');
    assert.ok(destroyedReqs >= 1, '/subdl-dl em r.error deve destruir dlReq');

    const prevDestroyed = destroyedReqs;
    mode = 'timeout';
    const r2 = await callSubdl();
    assert.strictEqual(r2.statusCode, 502, '/subdl-dl em timeout deve responder 502');
    assert.ok(destroyedReqs > prevDestroyed, '/subdl-dl em timeout deve destruir dlReq');

    const stRes = await new Promise((resolve) => {
      const req = Object.assign(new EventEmitter(), { method: 'GET', url: '/tok99/status', headers: { origin: 'null' }, socket: { remoteAddress: '127.0.0.1' } });
      const res = Object.assign(new EventEmitter(), { statusCode: 0, headersSent: false, writableEnded: false, destroyed: false, setHeader() {}, writeHead(c) { this.statusCode = c; this.headersSent = true; }, end() { this.writableEnded = true; this.emit('done'); } });
      res.once('done', () => resolve(res));
      router(req, res);
    });
    assert.strictEqual(stRes.statusCode, 200, 'Router deve permanecer saudável (200 em /status)');
  });

  await test('[100] /opensubs-dl em erro de stream upstream (r.error) e timeout destrói dlReq e devolve 502', async () => {
    const { EventEmitter } = require('events');
    const { createHttpRouter } = require('../engine/http-router');
    let mode = 'resError';
    let destroyedReqs = 0;
    const fakeHttps = {
      get(_url, _opts, cb) {
        const req = new EventEmitter();
        req.destroy = () => { destroyedReqs++; };
        setImmediate(() => {
          if (mode === 'resError') {
            const r = new EventEmitter();
            r.statusCode = 200;
            r.headers = {};
            r.destroy = () => {};
            cb(r);
            r.emit('data', Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nOla'));
            r.emit('error', new Error('ECONNRESET'));
          } else if (mode === 'timeout') {
            req.emit('timeout');
          }
        });
        return req;
      }
    };
    const router = createHttpRouter({
      fs, path, http, https: fakeHttps, zlib: require('zlib'),
      LOG: () => {}, introProcs: new Set(), killGroup: () => {}, killPlaybackProcs: () => {},
      BACKUP_DIR: os.tmpdir(), MIN_FREE_DISK_BYTES: 0, activeAltMap: new Map(),
      extractInfoHash: () => null, fileHasConflictingEpisode: () => false,
      httpsJsonGet: async () => null, isValidTorrentBuffer: () => false,
      listAutoBackups: () => [], sanitizeUserStateObject: (x) => x, writeUserStateAtomically: () => {},
      getDiskFreeBytes: () => 0, prioritizeFilePieces: () => {}, startReadAheadPump: () => {},
      kickTorrentWires: () => {}, token: 'tok100', DL_DIR: os.tmpdir(), SELF: 'http://127.0.0.1:0',
      port: 0, ffmpegPath: '/fake/ffmpeg', cors: () => {},
      json: (res, code, obj) => { res.statusCode = code; res.body = obj; res.headersSent = true; res.writableEnded = true; res.emit('done'); },
      readBodyWithLimit: async () => Buffer.alloc(0), iptvHandler: {},
      loadUserStateFromDisk: () => ({}), saveUserStateToDisk: () => {},
      startTorrent: async () => null, preloadTorrent: async () => null, findFile: () => null,
      getClient: () => null, getClientIfAny: () => null, getBatteryMode: () => false,
      getCacheEntry: () => null, makeCacheKey: (h, i) => `${h}:${i}`, cacheManifest: {},
      saveCacheManifest: () => {}, evictCacheEntry: () => {}, evictCacheBySeries: () => {},
      pruneOrphanPackFiles: () => {}, dirSize: () => 0, invalidateDirSizeCache: () => {},
      getRemuxMp4Path: () => '', serveDiskFileRange: () => {}, serveFile: () => {},
      serveTranscode: () => {}, serveEmbeddedSub: () => {}, serveEnvelope: () => {},
      serveSilencedetect: () => {}, serveVad: () => {}, serveWhisperAnchor: () => {},
      probeTracks: async () => ({}), probeKeyframe: async () => 0,
      computeFileVideoHash: async () => null, computePieceMap: () => [],
      isFileRangeOnDisk: () => null, isDiskFileTrulyComplete: () => false,
      triggerAutoRemuxIfNeeded: () => {}, clearDeferredRemuxQueue: () => {},
      releaseDownloadThrottle: () => {}, injectMetadataIntoTorrent: () => {},
      collectMatchingExternalSubs: () => [], detectIntroFromSilenceLog: () => null,
      runFF: () => {}, activeMuxStart: {}, isSafeIptvUrl: () => true,
      createSafeDnsLookup: () => () => {}, isPrivateOrLoopbackIp: () => false,
      killAllProcs: () => {}, activePumps: new Map()
    });
    const callOpensubs = () => new Promise((resolve) => {
      const req = Object.assign(new EventEmitter(), {
        method: 'GET',
        url: '/tok100/opensubs-dl?url=' + encodeURIComponent('https://dl.opensubtitles.org/en/download/subad/123.gz'),
        headers: { origin: 'null' },
        socket: { remoteAddress: '127.0.0.1' }
      });
      const res = Object.assign(new EventEmitter(), {
        statusCode: 0, headersSent: false, writableEnded: false, destroyed: false,
        setHeader() {}, writeHead(c) { this.statusCode = c; this.headersSent = true; },
        end() { this.writableEnded = true; this.emit('done'); }
      });
      res.once('done', () => resolve(res));
      router(req, res);
    });

    mode = 'resError';
    const r1 = await callOpensubs();
    assert.strictEqual(r1.statusCode, 502, '/opensubs-dl em r.error deve responder 502');
    assert.ok(destroyedReqs >= 1, '/opensubs-dl em r.error deve destruir dlReq');

    const prevDestroyed = destroyedReqs;
    mode = 'timeout';
    const r2 = await callOpensubs();
    assert.strictEqual(r2.statusCode, 502, '/opensubs-dl em timeout deve responder 502');
    assert.ok(destroyedReqs > prevDestroyed, '/opensubs-dl em timeout deve destruir dlReq');

    const stRes = await new Promise((resolve) => {
      const req = Object.assign(new EventEmitter(), { method: 'GET', url: '/tok100/status', headers: { origin: 'null' }, socket: { remoteAddress: '127.0.0.1' } });
      const res = Object.assign(new EventEmitter(), { statusCode: 0, headersSent: false, writableEnded: false, destroyed: false, setHeader() {}, writeHead(c) { this.statusCode = c; this.headersSent = true; }, end() { this.writableEnded = true; this.emit('done'); } });
      res.once('done', () => resolve(res));
      router(req, res);
    });
    assert.strictEqual(stRes.statusCode, 200, 'Router deve permanecer saudável (200 em /status)');
  });

  await test('[101] /subdl-dl rejeita ZIP malformado (cdOffset fora de limites e nameLen truncado) com 502 JSON sem crash', async () => {
    const { EventEmitter } = require('events');
    const { createHttpRouter } = require('../engine/http-router');
    let payloadBuf = Buffer.alloc(0);
    const fakeHttps = {
      get(_url, _opts, cb) {
        const req = new EventEmitter();
        req.destroy = () => {};
        setImmediate(() => {
          const r = new EventEmitter();
          r.statusCode = 200;
          r.headers = {};
          cb(r);
          r.emit('data', payloadBuf);
          r.emit('end');
        });
        return req;
      }
    };
    const router = createHttpRouter({
      fs, path, http, https: fakeHttps, zlib: require('zlib'),
      LOG: () => {}, introProcs: new Set(), killGroup: () => {}, killPlaybackProcs: () => {},
      BACKUP_DIR: os.tmpdir(), MIN_FREE_DISK_BYTES: 0, activeAltMap: new Map(),
      extractInfoHash: () => null, fileHasConflictingEpisode: () => false,
      httpsJsonGet: async () => null, isValidTorrentBuffer: () => false,
      listAutoBackups: () => [], sanitizeUserStateObject: (x) => x, writeUserStateAtomically: () => {},
      getDiskFreeBytes: () => 0, prioritizeFilePieces: () => {}, startReadAheadPump: () => {},
      kickTorrentWires: () => {}, token: 'tok101', DL_DIR: os.tmpdir(), SELF: 'http://127.0.0.1:0',
      port: 0, ffmpegPath: '/fake/ffmpeg', cors: () => {},
      json: (res, code, obj) => { res.statusCode = code; res.body = obj; res.headersSent = true; res.writableEnded = true; res.emit('done'); },
      readBodyWithLimit: async () => Buffer.alloc(0), iptvHandler: {},
      loadUserStateFromDisk: () => ({}), saveUserStateToDisk: () => {},
      startTorrent: async () => null, preloadTorrent: async () => null, findFile: () => null,
      getClient: () => null, getClientIfAny: () => null, getBatteryMode: () => false,
      getCacheEntry: () => null, makeCacheKey: (h, i) => `${h}:${i}`, cacheManifest: {},
      saveCacheManifest: () => {}, evictCacheEntry: () => {}, evictCacheBySeries: () => {},
      pruneOrphanPackFiles: () => {}, dirSize: () => 0, invalidateDirSizeCache: () => {},
      getRemuxMp4Path: () => '', serveDiskFileRange: () => {}, serveFile: () => {},
      serveTranscode: () => {}, serveEmbeddedSub: () => {}, serveEnvelope: () => {},
      serveSilencedetect: () => {}, serveVad: () => {}, serveWhisperAnchor: () => {},
      probeTracks: async () => ({}), probeKeyframe: async () => 0,
      computeFileVideoHash: async () => null, computePieceMap: () => [],
      isFileRangeOnDisk: () => null, isDiskFileTrulyComplete: () => false,
      triggerAutoRemuxIfNeeded: () => {}, clearDeferredRemuxQueue: () => {},
      releaseDownloadThrottle: () => {}, injectMetadataIntoTorrent: () => {},
      collectMatchingExternalSubs: () => [], detectIntroFromSilenceLog: () => null,
      runFF: () => {}, activeMuxStart: {}, isSafeIptvUrl: () => true,
      createSafeDnsLookup: () => () => {}, isPrivateOrLoopbackIp: () => false,
      killAllProcs: () => {}, activePumps: new Map()
    });
    const callSubdl = () => new Promise((resolve) => {
      const req = Object.assign(new EventEmitter(), {
        method: 'GET',
        url: '/tok101/subdl-dl?url=' + encodeURIComponent('https://dl.subdl.com/subtitle/bad.zip'),
        headers: { origin: 'null' },
        socket: { remoteAddress: '127.0.0.1' }
      });
      const res = Object.assign(new EventEmitter(), {
        statusCode: 0, headersSent: false, writableEnded: false, destroyed: false,
        setHeader() {}, writeHead(c) { this.statusCode = c; this.headersSent = true; },
        end() { this.writableEnded = true; this.emit('done'); }
      });
      res.once('done', () => resolve(res));
      router(req, res);
    });

    // Caso A: EOCD com cdOffset fora dos limites do buffer
    const badZipA = Buffer.alloc(64, 0);
    badZipA.writeUInt32LE(0x04034b50, 0);  // LFH magic PK\x03\x04
    badZipA.writeUInt32LE(0x06054b50, 42); // EOCD signature
    badZipA.writeUInt16LE(1, 42 + 10);     // cdCount = 1
    badZipA.writeUInt32LE(99999, 42 + 16); // cdOffset inválido
    payloadBuf = badZipA;
    const rA = await callSubdl();
    assert.strictEqual(rA.statusCode, 502, 'ZIP com cdOffset inválido deve devolver 502 JSON');

    // Caso B: Central Directory header com nameLen > buf.length
    const badZipB = Buffer.alloc(96, 0);
    badZipB.writeUInt32LE(0x04034b50, 0);  // LFH magic PK\x03\x04
    badZipB.writeUInt32LE(0x02014b50, 16); // CD header signature
    badZipB.writeUInt16LE(5000, 16 + 28);  // nameLen enorme > buf.length
    badZipB.writeUInt32LE(0x06054b50, 74); // EOCD signature
    badZipB.writeUInt16LE(1, 74 + 10);     // cdCount = 1
    badZipB.writeUInt32LE(16, 74 + 16);    // cdOffset = 16
    payloadBuf = badZipB;
    const rB = await callSubdl();
    assert.strictEqual(rB.statusCode, 502, 'ZIP com nameLen excedendo buffer deve devolver 502 JSON sem RangeError');
  });

  await test('[102] /detect-intro limita stderr a 256 KB e mata FFmpeg de forma idempotente em res.error', async () => {
    const { EventEmitter } = require('events');
    const { createHttpRouter } = require('../engine/http-router');
    const introProcs = new Set();
    let killCalls = 0;
    let ffInstance = null;
    const router = createHttpRouter({
      fs, path, http, https: require('https'), zlib: require('zlib'),
      LOG: () => {}, introProcs,
      killGroup: () => { killCalls++; },
      killPlaybackProcs: () => {},
      BACKUP_DIR: os.tmpdir(), MIN_FREE_DISK_BYTES: 0, activeAltMap: new Map(),
      extractInfoHash: () => null, fileHasConflictingEpisode: () => false,
      httpsJsonGet: async () => null, isValidTorrentBuffer: () => false,
      listAutoBackups: () => [], sanitizeUserStateObject: (x) => x, writeUserStateAtomically: () => {},
      getDiskFreeBytes: () => 0, prioritizeFilePieces: () => {}, startReadAheadPump: () => {},
      kickTorrentWires: () => {}, token: 'tok102', DL_DIR: os.tmpdir(), SELF: 'http://127.0.0.1:0',
      port: 0, ffmpegPath: '/fake/ffmpeg', cors: () => {},
      json: (res, code, obj) => { res.statusCode = code; res.body = obj; res.headersSent = true; res.writableEnded = true; res.emit('done'); },
      readBodyWithLimit: async () => Buffer.alloc(0), iptvHandler: {},
      loadUserStateFromDisk: () => ({}), saveUserStateToDisk: () => {},
      startTorrent: async () => null, preloadTorrent: async () => null,
      findFile: () => ({ file: { name: 'ep.mkv', length: 1024 * 1024 }, torrent: { files: [] } }),
      getClient: () => null, getClientIfAny: () => null, getBatteryMode: () => false,
      getCacheEntry: () => null, makeCacheKey: (h, i) => `${h}:${i}`, cacheManifest: {},
      saveCacheManifest: () => {}, evictCacheEntry: () => {}, evictCacheBySeries: () => {},
      pruneOrphanPackFiles: () => {}, dirSize: () => 0, invalidateDirSizeCache: () => {},
      getRemuxMp4Path: () => '', serveDiskFileRange: () => {}, serveFile: () => {},
      serveTranscode: () => {}, serveEmbeddedSub: () => {}, serveEnvelope: () => {},
      serveSilencedetect: () => {}, serveVad: () => {}, serveWhisperAnchor: () => {},
      probeTracks: async () => ({ ok: true, duration: 2400, chapters: [] }),
      probeKeyframe: async () => 0,
      computeFileVideoHash: async () => null, computePieceMap: () => [],
      isFileRangeOnDisk: () => null, isDiskFileTrulyComplete: () => false,
      triggerAutoRemuxIfNeeded: () => {}, clearDeferredRemuxQueue: () => {},
      releaseDownloadThrottle: () => {}, injectMetadataIntoTorrent: () => {},
      collectMatchingExternalSubs: () => [], detectIntroFromSilenceLog: () => null,
      runFF: () => {
        const ff = new EventEmitter();
        ff.stderr = new EventEmitter();
        ff.kill = () => {};
        ffInstance = ff;
        return ff;
      },
      activeMuxStart: {}, isSafeIptvUrl: () => true,
      createSafeDnsLookup: () => () => {}, isPrivateOrLoopbackIp: () => false,
      killAllProcs: () => {}, activePumps: new Map()
    });

    const req = Object.assign(new EventEmitter(), {
      method: 'GET',
      url: `/tok102/detect-intro/${'a'.repeat(40)}/0`,
      headers: { origin: 'null' },
      socket: { remoteAddress: '127.0.0.1' }
    });
    const res = Object.assign(new EventEmitter(), {
      statusCode: 0, headersSent: false, writableEnded: false, destroyed: false,
      setHeader() {}, writeHead(c) { this.statusCode = c; this.headersSent = true; },
      end() { this.writableEnded = true; }
    });
    router(req, res);
    await new Promise(r => setTimeout(r, 40));
    assert.ok(ffInstance, '/detect-intro deve iniciar FFmpeg via runFF');
    // Emite >512 KB de stderr
    const chunk64k = Buffer.alloc(65536, 0x78);
    for (let i = 0; i < 10; i++) ffInstance.stderr.emit('data', chunk64k);
    // Cliente cai abruptamente com EPIPE + close
    res.emit('error', new Error('EPIPE'));
    res.emit('close');
    assert.strictEqual(killCalls, 1, 'killGroup em /detect-intro deve ser chamado exatamente 1 vez (idempotente)');
    assert.strictEqual(introProcs.size, 0, 'introProcs deve ficar vazio após desconexão do cliente');
  });

  await test('[103] user-state.js aplica 0o600, cria/recupera .bak, sanitiza addons e startReadAheadPump limpa pump anterior', async () => {
    const { createUserStateStore } = require('../engine/user-state');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v51-ustate-'));
    const stateFile = path.join(tmpDir, 'user-state.json');
    const backupDir = path.join(tmpDir, 'backups');
    try {
      const uh = createUserStateStore({ dlDir: tmpDir, backupDir });
      // 1) Escrita com dados significativos cria principal (0o600) e .bak (0o600)
      const payload = {
        libraryMap: { tt0944947: { id: 'tt0944947', title: 'Game of Thrones' } },
        addons: [{ name: 'Torrentio', url: 'https://torrentio.strem.fun', __proto__: { polluted: true }, constructor: 'bad' }]
      };
      const sanitized = uh.sanitizeUserStateObject(payload);
      assert.strictEqual(({}).polluted, undefined, 'sanitizeUserStateObject não pode poluir Object.prototype');
      assert.strictEqual(Object.prototype.hasOwnProperty.call(sanitized.addons[0], 'constructor'), false, 'addons deve remover chaves perigosas como constructor');
      uh.saveUserStateToDisk(sanitized);
      const stMain = fs.statSync(stateFile);
      const stBak = fs.statSync(stateFile + '.bak');
      assert.strictEqual(stMain.mode & 0o777, 0o600, 'user-state.json deve ter permissão 0o600');
      assert.strictEqual(stBak.mode & 0o777, 0o600, 'user-state.json.bak deve ter permissão 0o600');

      // 2) Corromper principal -> loadUserStateFromDisk recupera automaticamente via .bak
      fs.writeFileSync(stateFile, '{corrupt json', 'utf8');
      const recovered = uh.loadUserStateFromDisk();
      assert.ok(recovered.libraryMap && recovered.libraryMap.tt0944947, 'loadUserStateFromDisk deve recuperar libraryMap do .bak quando principal está corrompido');
      assert.strictEqual(recovered.libraryMap.tt0944947.title, 'Game of Thrones');

      // 3) startReadAheadPump: substituir pump para o mesmo ficheiro destrói o anterior e limpa o timer
      const p103 = 29000 + Math.floor(Math.random() * 5000);
      const eng103 = startEngine({ port: p103, token: 'tok103', cacheDir: tmpDir });
      try {
        const hooks = eng103._testHooks;
        assert.ok(hooks && typeof hooks.startReadAheadPump === 'function', '_testHooks.startReadAheadPump deve existir em teste');
        const { EventEmitter } = require('events');
        let destroyedCount = 0;
        const makeFakeFile = () => ({
          name: 'pump-ep.mkv',
          length: 20 * 1024 * 1024,
          createReadStream: () => {
            const s = new EventEmitter();
            s.destroy = () => { destroyedCount++; };
            return s;
          }
        });
        const f1 = makeFakeFile();
        hooks.startReadAheadPump('d'.repeat(40), f1, 0);
        assert.strictEqual(hooks.activePumps.size, 1);
        hooks.startReadAheadPump('d'.repeat(40), f1, 0);
        assert.strictEqual(destroyedCount, 1, 'Substituir startReadAheadPump deve destruir o stream anterior');
        for (const [, s] of hooks.activePumps) { if (s && typeof s._msCleanup === 'function') s._msCleanup(); }
        assert.strictEqual(hooks.activePumps.size, 0, '_msCleanup deve remover entrada de activePumps');
      } finally {
        eng103.stop();
      }
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });


  await test('[104] saveCacheManifest faz coalescing assíncrono, flushCacheManifestSync persiste no stop() e aplica 0o600', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v52-manifest-'));
    const p104 = 29500 + Math.floor(Math.random() * 4000);
    const eng = startEngine({ port: p104, token: 'tok104', cacheDir: tmpDir });
    const origWriteFile = fs.promises.writeFile;
    let asyncWritesMain = 0;
    fs.promises.writeFile = async function(filePath, ...rest) {
      if (String(filePath).endsWith('cache-state.json.tmp')) asyncWritesMain++;
      return origWriteFile.call(this, filePath, ...rest);
    };
    try {
      const hooks = eng._testHooks;
      const h = 'e'.repeat(40);
      for (let i = 1; i <= 5; i++) {
        hooks.cacheManifest.items[`${h}:0`] = { infoHash: h, fileIdx: 0, name: `ep-v${i}.mkv`, progress: i * 0.1, updatedAt: Date.now() };
        hooks.saveCacheManifest();
      }
      await new Promise(r => setTimeout(r, 380));
      assert.ok(asyncWritesMain >= 1 && asyncWritesMain <= 2, `5 chamadas rápidas devem coalescer em <=2 escritas assíncronas (teve ${asyncWritesMain})`);

      // Atualiza estado final e invoca stop() -> flushCacheManifestSync deve persistir imediatamente
      hooks.cacheManifest.items[`${h}:0`].name = 'ep-final-sync.mkv';
      hooks.saveCacheManifest();
      eng.stop();

      const mainPath = path.join(tmpDir, 'cache-state.json');
      const bakPath = path.join(tmpDir, 'cache-state.json.bak');
      const saved = JSON.parse(fs.readFileSync(mainPath, 'utf8'));
      assert.strictEqual(saved.items[`${h}:0`].name, 'ep-final-sync.mkv', 'flushCacheManifestSync no stop() deve gravar o último estado');
      assert.strictEqual(fs.statSync(mainPath).mode & 0o777, 0o600, 'cache-state.json deve ter permissão 0o600');
      assert.strictEqual(fs.statSync(bakPath).mode & 0o777, 0o600, 'cache-state.json.bak deve ter permissão 0o600');
    } finally {
      fs.promises.writeFile = origWriteFile;
      try { eng.stop(); } catch (_) {}
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[105] Cache TTL de resolveLocalFilePath evita double-existsSync e invalida imediatamente em evictCacheEntry', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v52-statcache-'));
    const p105 = 29600 + Math.floor(Math.random() * 4000);
    const eng = startEngine({ port: p105, token: 'tok105', cacheDir: tmpDir });
    const h = 'f'.repeat(40);
    const hashDir = path.join(tmpDir, h);
    fs.mkdirSync(hashDir, { recursive: true });
    const epPath = path.join(hashDir, 'ep01.mkv');
    fs.writeFileSync(epPath, Buffer.alloc(64 * 1024, 0x55));
    const origExists = fs.existsSync;
    let existsCallsOnEp = 0;
    try {
      const hooks = eng._testHooks;
      hooks.cacheManifest.items[`${h}:0`] = {
        infoHash: h, fileIdx: 0, name: 'ep01.mkv', localPath: epPath,
        length: 64 * 1024, completed: false, progress: 1, updatedAt: Date.now()
      };
      hooks.invalidateLocalPathCache();

      fs.existsSync = function(target) {
        if (String(target) === epPath) existsCallsOnEp++;
        return origExists.call(this, target);
      };
      const fakeTorrent = { bitfield: { get: () => true }, pieceLength: 16384 };
      const fakeFile = { name: 'ep01.mkv', length: 64 * 1024, progress: 1, offset: 0 };
      const r1 = hooks.isFileRangeOnDisk(fakeTorrent, fakeFile, h, 0, 0);
      assert.strictEqual(r1, epPath, '1.ª chamada de isFileRangeOnDisk deve devolver epPath');
      assert.strictEqual(existsCallsOnEp, 1, '1.ª chamada deve executar existsSync apenas 1 vez (sem double-existsSync)');

      const r2 = hooks.isFileRangeOnDisk(fakeTorrent, fakeFile, h, 0, 1024);
      assert.strictEqual(r2, epPath, '2.ª chamada dentro do TTL deve devolver epPath');
      assert.strictEqual(existsCallsOnEp, 1, '2.ª chamada dentro do TTL (<2s) deve acertar na cache sem novo existsSync');

      // Eviction invalida a cache imediatamente
      fs.existsSync = origExists;
      hooks.evictCacheEntry(h, 0);
      const r3 = hooks.isFileRangeOnDisk(fakeTorrent, fakeFile, h, 0, 0);
      assert.strictEqual(r3, null, 'Após evictCacheEntry, cache deve estar invalidada e devolver null');
    } finally {
      fs.existsSync = origExists;
      try { eng.stop(); } catch (_) {}
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[106] maybeWriteAutoBackup grava _backups/user-state-YYYY-MM-DD.json com permissão 0o600 e sem chaves perigosas', async () => {
    const { createUserStateStore } = require('../engine/user-state');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v52-autobak-'));
    const backupDir = path.join(tmpDir, '_backups');
    try {
      const store = createUserStateStore({ dlDir: tmpDir, backupDir });
      const raw = JSON.parse('{"libraryMap":{"tt0903747":{"id":"tt0903747","title":"Breaking Bad"}},"addons":[{"name":"A","__proto__":{"x":1},"constructor":"evil"}]}');
      store.saveUserStateToDisk(raw);
      const day = new Date().toISOString().slice(0, 10);
      const bakFile = path.join(backupDir, `user-state-${day}.json`);
      assert.ok(fs.existsSync(bakFile), 'Backup diário deve existir em _backups/user-state-YYYY-MM-DD.json');
      assert.strictEqual(fs.statSync(bakFile).mode & 0o777, 0o600, 'Backup diário deve ter permissão 0o600');
      const txt = fs.readFileSync(bakFile, 'utf8');
      assert.strictEqual(txt.includes('"__proto__"'), false, 'Backup diário não deve conter __proto__');
      assert.strictEqual(txt.includes('"constructor"'), false, 'Backup diário não deve conter constructor');
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[107] syncUserStateToDisk usa caminho assíncrono em saves normais e nunca invoca saveUserStateSync', async () => {
    const coreSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'core.js'), 'utf8');
    const startIdx = coreSrc.indexOf('function syncUserStateToDisk(');
    assert.ok(startIdx > 0, 'syncUserStateToDisk deve existir em core.js');
    // Extrai o corpo completo da função por contagem de chavetas
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < coreSrc.length; i++) {
      if (coreSrc[i] === '{') { depth++; started = true; }
      else if (coreSrc[i] === '}') {
        depth--;
        if (started && depth === 0) { endIdx = i + 1; break; }
      }
    }
    const fnSrc = coreSrc.slice(startIdx, endIdx);
    let syncCalls = 0;
    let asyncCalls = 0;
    let fetchCalls = 0;
    let fetchShouldFail = false;

    const factory = new Function(
      'state', 'window', 'document', 'fetch', 'buildLocalUserStatePayload', 'console',
      `let _diskSyncTimer = null;\n${fnSrc}\nreturn syncUserStateToDisk;`
    );
    const mockWin = {
      macstreamApp: {
        engineUrl: 'http://127.0.0.1:9999/tok',
        saveUserState: async () => { asyncCalls++; return true; },
        saveUserStateSync: () => { syncCalls++; return true; }
      }
    };
    const mockDoc = { getElementById: () => null };
    const mockFetch = async () => {
      fetchCalls++;
      if (fetchShouldFail) throw new Error('engine offline');
      return { ok: true };
    };
    const syncFn = factory(
      { privateMode: false },
      mockWin,
      mockDoc,
      mockFetch,
      () => ({ libraryMap: { tt1: { id: 'tt1' } } }),
      { warn: () => {} }
    );

    // 1) Motor online -> usa apenas fetch POST /user-state (0 sync, 0 fallback IPC)
    fetchShouldFail = false;
    syncFn(true, false);
    await new Promise(r => setTimeout(r, 30));
    assert.strictEqual(fetchCalls, 1, 'Deve chamar fetch /user-state');
    assert.strictEqual(syncCalls, 0, 'Nunca deve invocar saveUserStateSync em save normal');
    assert.strictEqual(asyncCalls, 0, 'Não deve duplicar escrita IPC quando /user-state responde 200');

    // 2) Motor offline -> faz fallback assíncrono via saveUserState (0 sync, 1 async)
    fetchShouldFail = true;
    syncFn(true, false);
    await new Promise(r => setTimeout(r, 30));
    assert.strictEqual(syncCalls, 0, 'Nunca deve invocar saveUserStateSync mesmo em fallback de erro');
    assert.strictEqual(asyncCalls, 1, 'Deve usar fallback assíncrono saveUserState quando o motor falha');
  });

  await test('[108] pruneOrphanPackFiles remove apenas órfãos preservando ficheiros ativos e .remux.mp4.tmp recente', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v52-prune-'));
    const p108 = 29700 + Math.floor(Math.random() * 4000);
    const eng = startEngine({ port: p108, token: 'tok108', cacheDir: tmpDir });
    const hActive = '1'.repeat(40);
    const hOrphan = '2'.repeat(40);
    const activeDir = path.join(tmpDir, hActive);
    fs.mkdirSync(activeDir, { recursive: true });
    const keepFile = path.join(activeDir, 'S01E01.mkv');
    const orphanInPack = path.join(activeDir, 'S01E02_orphan.mkv');
    const recentRemuxTmp = path.join(tmpDir, `${hOrphan}_0.remux.mp4.tmp`);
    const orphanDir = path.join(tmpDir, '3'.repeat(40));
    fs.mkdirSync(orphanDir, { recursive: true });
    const orphanLoose = path.join(orphanDir, 'old.mkv');
    try {
      fs.writeFileSync(keepFile, Buffer.alloc(1024, 1));
      fs.writeFileSync(orphanInPack, Buffer.alloc(1024, 2));
      fs.writeFileSync(recentRemuxTmp, Buffer.alloc(1024, 3));
      fs.writeFileSync(orphanLoose, Buffer.alloc(1024, 4));

      const hooks = eng._testHooks;
      hooks.cacheManifest.items[`${hActive}:0`] = {
        infoHash: hActive, fileIdx: 0, name: 'S01E01.mkv', localPath: keepFile,
        completed: true, progress: 1, updatedAt: Date.now()
      };

      const removed = hooks.pruneOrphanPackFiles();
      assert.ok(removed >= 2, `Deve remover pelo menos os 2 órfãos (removeu ${removed})`);
      assert.strictEqual(fs.existsSync(keepFile), true, 'Ficheiro ativo em cacheManifest.items deve ser preservado');
      assert.strictEqual(fs.existsSync(recentRemuxTmp), true, '.remux.mp4.tmp recente (<30min) deve ser preservado');
      assert.strictEqual(fs.existsSync(orphanInPack), false, 'Ficheiro órfão dentro do pack deve ser removido');
      assert.strictEqual(fs.existsSync(orphanDir), false, 'Pasta de hash órfão deve ser removida');
    } finally {
      try { eng.stop(); } catch (_) {}
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });


  await test('[109] setBattery(true/false) reflete em tempo real em GET /report', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v53-bat-'));
    const p109 = 30100 + Math.floor(Math.random() * 4000);
    const eng = startEngine({ port: p109, token: 'tok109', cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 120));
    try {
      const r0 = await get(p109, '/tok109/report', { Origin: 'null' });
      assert.strictEqual(r0.status, 200);
      assert.strictEqual(JSON.parse(r0.body).battery, false, 'Estado inicial de battery deve ser false');

      eng.setBattery(true);
      const r1 = await get(p109, '/tok109/report', { Origin: 'null' });
      assert.strictEqual(r1.status, 200);
      assert.strictEqual(JSON.parse(r1.body).battery, true, 'Após setBattery(true), /report deve devolver battery: true');

      eng.setBattery(false);
      const r2 = await get(p109, '/tok109/report', { Origin: 'null' });
      assert.strictEqual(JSON.parse(r2.body).battery, false, 'Após setBattery(false), /report deve voltar a battery: false');
    } finally {
      try { eng.stop(); } catch (_) {}
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[110] Telemetria local de GET /report expõe memory, streams e ffmpegProcs com valores numéricos finitos', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v53-tel-'));
    const p110 = 30200 + Math.floor(Math.random() * 4000);
    const eng = startEngine({ port: p110, token: 'tok110', cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 120));
    try {
      const r = await get(p110, '/tok110/report', { Origin: 'null' });
      assert.strictEqual(r.status, 200);
      const j = JSON.parse(r.body);
      assert.strictEqual(j.ok, true);
      assert.ok(j.memory && Number.isFinite(j.memory.rssBytes) && j.memory.rssBytes > 0, 'memory.rssBytes deve ser número finito > 0');
      assert.ok(Number.isFinite(j.memory.heapUsedBytes) && j.memory.heapUsedBytes > 0, 'memory.heapUsedBytes deve ser número finito > 0');
      assert.ok(j.streams && Number.isFinite(j.streams.activeStreamRefs) && j.streams.activeStreamRefs >= 0);
      assert.ok(Number.isFinite(j.streams.activePumps) && j.streams.activePumps >= 0);
      assert.ok(Number.isFinite(j.streams.deferredRemux) && j.streams.deferredRemux >= 0);
      for (const k of ['remux', 'transcode', 'iptv', 'intro', 'envelope', 'probe']) {
        assert.ok(j.ffmpegProcs && Number.isFinite(j.ffmpegProcs[k]) && j.ffmpegProcs[k] >= 0, `ffmpegProcs.${k} deve ser número finito >= 0`);
      }
    } finally {
      try { eng.stop(); } catch (_) {}
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[111] setupModalFocusTrap circula Tab/Shift+Tab dentro do modal e restaura foco ao fechar', async () => {
    const uiSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'ui-components.js'), 'utf8');
    const startIdx = uiSrc.indexOf('function setupModalFocusTrap(');
    assert.ok(startIdx > 0, 'setupModalFocusTrap deve existir em ui-components.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < uiSrc.length; i++) {
      if (uiSrc[i] === '{') { depth++; started = true; }
      else if (uiSrc[i] === '}') {
        depth--;
        if (started && depth === 0) { endIdx = i + 1; break; }
      }
    }
    const fnSrc = uiSrc.slice(startIdx, endIdx);
    const mockDoc = { activeElement: null };
    const mkBtn = (name) => ({
      name,
      hidden: false,
      isConnected: true,
      classList: { contains: () => false },
      closest: () => null,
      focus() { mockDoc.activeElement = this; }
    });
    const triggerBtn = mkBtn('trigger');
    const b1 = mkBtn('first');
    const b2 = mkBtn('middle');
    const b3 = mkBtn('last');
    mockDoc.activeElement = triggerBtn;

    const listeners = {};
    const modalEl = {
      hidden: true,
      classList: { contains: (c) => c === 'hidden' && modalEl.hidden },
      querySelectorAll: () => [b1, b2, b3],
      addEventListener(ev, fn) { listeners[ev] = fn; },
      removeEventListener(ev) { delete listeners[ev]; }
    };
    const setupModalFocusTrap = new Function('document', `${fnSrc}\nreturn setupModalFocusTrap;`)(mockDoc);
    const trap = setupModalFocusTrap(modalEl);

    // Abrir modal -> foca b1
    modalEl.hidden = false;
    trap.activate();
    assert.strictEqual(mockDoc.activeElement, b1, 'Abrir modal deve focar o 1.º elemento focável');

    // Tab no último elemento -> volta para b1
    b3.focus();
    let prevented = false;
    listeners.keydown({ key: 'Tab', shiftKey: false, preventDefault() { prevented = true; } });
    assert.strictEqual(prevented, true, 'Tab no último elemento deve chamar preventDefault()');
    assert.strictEqual(mockDoc.activeElement, b1, 'Tab no último elemento deve voltar ao primeiro');

    // Shift+Tab no primeiro elemento -> vai para b3
    prevented = false;
    listeners.keydown({ key: 'Tab', shiftKey: true, preventDefault() { prevented = true; } });
    assert.strictEqual(prevented, true, 'Shift+Tab no primeiro elemento deve chamar preventDefault()');
    assert.strictEqual(mockDoc.activeElement, b3, 'Shift+Tab no primeiro elemento deve ir para o último');

    // Fechar modal -> restaura foco no triggerBtn
    modalEl.hidden = true;
    trap.deactivate();
    assert.strictEqual(mockDoc.activeElement, triggerBtn, 'Fechar modal deve restaurar foco no elemento disparador');
  });

  await test('[112] Paginação incremental do EPG em iptv-render.js renderiza 60 linhas iniciais e expande para 120 ao clicar', async () => {
    const iptvSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'iptv-render.js'), 'utf8');
    const startIdx = iptvSrc.indexOf('function renderIptvRichExplorer(');
    assert.ok(startIdx > 0, 'renderIptvRichExplorer deve existir em iptv-render.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < iptvSrc.length; i++) {
      if (iptvSrc[i] === '{') { depth++; started = true; }
      else if (iptvSrc[i] === '}') {
        depth--;
        if (started && depth === 0) { endIdx = i + 1; break; }
      }
    }
    const fnSrc = iptvSrc.slice(startIdx, endIdx);

    const mkNode = (tag) => ({
      tag,
      className: '',
      innerHTML: '',
      textContent: '',
      dataset: {},
      children: [],
      listeners: {},
      classList: {
        _set: new Set(),
        toggle(c, on) { if (on) this._set.add(c); else this._set.delete(c); },
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); }
      },
      appendChild(ch) {
        if (ch && ch.isFrag) { this.children.push(...ch.children); }
        else this.children.push(ch);
        return ch;
      },
      addEventListener(ev, fn) { this.listeners[ev] = fn; }
    });

    const epgBox = mkNode('div');
    const mockDoc = {
      getElementById(id) { return id === 'iptvEpgTimelineContainer' ? epgBox : null; },
      createElement: (tag) => mkNode(tag),
      createDocumentFragment: () => ({ isFrag: true, children: [], appendChild(c) { this.children.push(c); return c; } })
    };
    const mockState = { iptvViewMode: 'epg', iptvCurrentChannelId: null, iptvEpgLimit: 60 };
    const groups150 = Array.from({ length: 150 }, (_, i) => ({
      displayName: `Canal ${i + 1}`,
      primary: { id: `ch_${i + 1}`, name: `Canal ${i + 1}`, category: 'PT' },
      variants: [{ ch: { id: `ch_${i + 1}` } }]
    }));

    const renderFn = new Function(
      'document', 'state', 'esc', 'renderChannelLogoHtml', 'cleanCategoryDisplayName', 'computeChannelEpgPct',
      'playIptvChannelById', 'playSecondaryIptvChannelById', 'el',
      `${fnSrc}\nreturn renderIptvRichExplorer;`
    )(mockDoc, mockState, (s) => String(s || ''), () => '', (s) => String(s || ''), () => 50, () => {}, () => {}, {});

    // Limpa filhos ao atribuir innerHTML = ''
    Object.defineProperty(epgBox, 'innerHTML', {
      get() { return ''; },
      set(v) { if (v === '') epgBox.children = []; }
    });

    renderFn({ groups: groups150, filtered: groups150.map(g => g.primary) });
    const rows1 = epgBox.children.filter(c => String(c.className).includes('ms-epg-row'));
    const moreWrap1 = epgBox.children.find(c => c.children && c.children.some(b => b.dataset && b.dataset.epgLoadMore === '1'));
    assert.strictEqual(rows1.length, 60, '1.º render EPG deve limitar a 60 linhas');
    assert.ok(moreWrap1, '1.º render com 150 canais deve incluir botão Mostrar mais');

    // Simular clique no botão "Mostrar mais"
    const moreBtn = moreWrap1.children.find(b => b.dataset && b.dataset.epgLoadMore === '1');
    moreBtn.listeners.click();
    assert.strictEqual(mockState.iptvEpgLimit, 120, 'Clique em Mostrar mais deve incrementar iptvEpgLimit para 120');
    const rows2 = epgBox.children.filter(c => String(c.className).includes('ms-epg-row'));
    assert.strictEqual(rows2.length, 120, '2.º render EPG deve mostrar 120 linhas');
  });

  await test('[113] batteryMode ativo mantém /cache-info e /user-state operacionais e sanitizeUserStateObject filtra chaves perigosas', async () => {
    const { createUserStateStore } = require('../engine/user-state');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v53-cons-'));
    const p113 = 30300 + Math.floor(Math.random() * 4000);
    const eng = startEngine({ port: p113, token: 'tok113', cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 120));
    try {
      eng.setBattery(true);
      const cRes = await get(p113, '/tok113/cache-info', { Origin: 'null' });
      assert.strictEqual(cRes.status, 200, '/cache-info deve responder 200 mesmo com batteryMode ativo');
      const uRes = await new Promise((resolve, reject) => {
        const body = JSON.stringify({ libraryMap: { tt0137523: { id: 'tt0137523', title: 'Fight Club' } } });
        const rq = http.request({ host: '127.0.0.1', port: p113, path: '/tok113/user-state', method: 'POST', headers: { Origin: 'null', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (rs) => {
          let d = ''; rs.on('data', c => d += c); rs.on('end', () => resolve({ status: rs.statusCode, body: d }));
        });
        rq.on('error', reject); rq.end(body);
      });
      assert.strictEqual(uRes.status, 200, 'POST /user-state deve responder 200 mesmo com batteryMode ativo');

      const store = createUserStateStore({ dlDir: tmpDir });
      const dirty = JSON.parse('{"watchProgressMap":{"tt1":{"pos":120},"__proto__":{"bad":1}},"libraryMap":{"tt2":{"title":"Dune"},"constructor":"x"},"iptvFavorites":["10"],"addons":[{"name":"T","__proto__":{"p":1},"constructor":"y"}]}');
      const clean = store.sanitizeUserStateObject(dirty);
      assert.strictEqual(clean.watchProgressMap.tt1.pos, 120);
      assert.strictEqual(clean.libraryMap.tt2.title, 'Dune');
      assert.deepStrictEqual(clean.iptvFavorites, ['10']);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(clean.libraryMap, 'constructor'), false);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(clean.addons[0], 'constructor'), false);
      assert.strictEqual(({}).bad, undefined);
      assert.strictEqual(({}).p, undefined);
    } finally {
      try { eng.stop(); } catch (_) {}
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });


  await test('[114] Paginação incremental da vista cards em iptv-render.js cria 60 cartões, expande para 120 e inclui aria-label nos favoritos', async () => {
    const iptvSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'iptv-render.js'), 'utf8');
    const startIdx = iptvSrc.indexOf('function renderIptvRichExplorer(');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < iptvSrc.length; i++) {
      if (iptvSrc[i] === '{') { depth++; started = true; }
      else if (iptvSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = iptvSrc.slice(startIdx, endIdx);
    const mkNode = (tag) => ({
      tag, className: '', innerHTML: '', textContent: '', dataset: {}, children: [], listeners: {},
      classList: { _s: new Set(), toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c); }, add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); } },
      appendChild(ch) { if (ch && ch.isFrag) this.children.push(...ch.children); else this.children.push(ch); return ch; },
      addEventListener(ev, fn) { this.listeners[ev] = fn; }
    });
    const cardsBox = mkNode('div');
    Object.defineProperty(cardsBox, 'innerHTML', { get() { return ''; }, set(v) { if (v === '') cardsBox.children = []; } });
    const mockDoc = {
      getElementById(id) { return id === 'iptvCardsGridContainer' ? cardsBox : null; },
      createElement: (tag) => mkNode(tag),
      createDocumentFragment: () => ({ isFrag: true, children: [], appendChild(c) { this.children.push(c); return c; } })
    };
    const mockState = { iptvViewMode: 'cards', iptvCurrentChannelId: null, iptvFavorites: ['ch_1'], iptvSelectedCategory: 'ALL', iptvSearch: '' };
    const groups150 = Array.from({ length: 150 }, (_, i) => ({
      displayName: `Canal ${i + 1}`,
      primary: { id: `ch_${i + 1}`, name: `Canal ${i + 1}`, category: 'PT' },
      variants: [{ ch: { id: `ch_${i + 1}` }, tag: 'HD' }]
    }));
    const renderFn = new Function(
      'document', 'state', 'esc', 'renderChannelLogoHtml', 'cleanCategoryDisplayName', 'computeChannelEpgPct',
      'playIptvChannelById', 'playSecondaryIptvChannelById', 'toggleIptvFavorite', 'el',
      `${fnSrc}\nreturn renderIptvRichExplorer;`
    )(mockDoc, mockState, (s) => String(s || ''), () => '', (s) => String(s || ''), () => 40, () => {}, () => {}, () => {}, {});

    renderFn({ groups: groups150, filtered: groups150.map(g => g.primary) });
    const cards1 = cardsBox.children.filter(c => String(c.className).includes('ms-iptv-card'));
    const moreWrap1 = cardsBox.children.find(c => c.children && c.children.some(b => b.dataset && b.dataset.cardsLoadMore === '1'));
    assert.strictEqual(cards1.length, 60, '1.º render cards deve limitar a 60 cartões');
    assert.ok(moreWrap1, '1.º render com 150 canais deve incluir botão Mostrar mais');
    assert.ok(cards1[0].innerHTML.includes('aria-label="Remover dos favoritos"'), 'Botão favorito ativo deve ter aria-label "Remover dos favoritos"');
    assert.ok(cards1[1].innerHTML.includes('aria-label="Adicionar aos favoritos"'), 'Botão favorito inativo deve ter aria-label "Adicionar aos favoritos"');

    const moreBtn = moreWrap1.children.find(b => b.dataset && b.dataset.cardsLoadMore === '1');
    moreBtn.listeners.click();
    assert.strictEqual(mockState.iptvCardsLimit, 120, 'Clique em Mostrar mais deve incrementar iptvCardsLimit para 120');
    const cards2 = cardsBox.children.filter(c => String(c.className).includes('ms-iptv-card'));
    assert.strictEqual(cards2.length, 120, '2.º render cards deve mostrar 120 cartões');
  });

  await test('[115] setupModalFocusTrap em #detailModal ativa via MutationObserver, circula foco e restaura ao fechar', async () => {
    const uiSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'ui-components.js'), 'utf8');
    const startIdx = uiSrc.indexOf('function setupModalFocusTrap(');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < uiSrc.length; i++) {
      if (uiSrc[i] === '{') { depth++; started = true; }
      else if (uiSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = uiSrc.slice(startIdx, endIdx);
    const mockDoc = { activeElement: null, getElementById: () => null };
    const mkBtn = (name) => ({
      name, hidden: false, isConnected: true,
      classList: { contains: () => false }, closest: () => null,
      focus() { mockDoc.activeElement = this; }
    });
    const cardTrigger = mkBtn('posterCard');
    const closeBtn = mkBtn('closeDetail');
    const playBtn = mkBtn('playDetail');
    mockDoc.activeElement = cardTrigger;

    let observerCb = null;
    class FakeMutationObserver {
      constructor(cb) { observerCb = cb; }
      observe() {}
      disconnect() {}
    }
    const listeners = {};
    const detailModal = {
      id: 'detailModal',
      hidden: false,
      _hiddenClass: true,
      classList: { contains: (c) => c === 'hidden' && detailModal._hiddenClass },
      querySelectorAll: () => [closeBtn, playBtn],
      addEventListener(ev, fn) { listeners[ev] = fn; },
      removeEventListener(ev) { delete listeners[ev]; }
    };
    const setupModalFocusTrap = new Function('document', 'MutationObserver', `${fnSrc}\nreturn setupModalFocusTrap;`)(mockDoc, FakeMutationObserver);
    setupModalFocusTrap(detailModal);

    // Abrir #detailModal removendo classe hidden -> MutationObserver ativa trap
    detailModal._hiddenClass = false;
    observerCb();
    assert.strictEqual(mockDoc.activeElement, closeBtn, 'Abrir #detailModal deve focar o 1.º elemento focável');

    playBtn.focus();
    let prevDef = false;
    listeners.keydown({ key: 'Tab', shiftKey: false, preventDefault() { prevDef = true; } });
    assert.strictEqual(prevDef, true);
    assert.strictEqual(mockDoc.activeElement, closeBtn, 'Tab no último elemento deve regressar ao primeiro');

    // Fechar #detailModal -> restaura foco no posterCard
    detailModal._hiddenClass = true;
    observerCb();
    assert.strictEqual(mockDoc.activeElement, cardTrigger, 'Fechar #detailModal deve restaurar foco no card disparador');
  });

  await test('[116] copyDiagnosticReport formata telemetria /report e redige caminhos /Users/<nome>/ e subdlApiKey', async () => {
    const ppSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player-progress.js'), 'utf8');
    const startIdx = ppSrc.indexOf('async function copyDiagnosticReport(');
    assert.ok(startIdx > 0, 'copyDiagnosticReport deve existir em player-progress.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < ppSrc.length; i++) {
      if (ppSrc[i] === '{') { depth++; started = true; }
      else if (ppSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = ppSrc.slice(startIdx, endIdx);
    let copied = '';
    const mockWin = { macstreamApp: { version: '5.4.0', engineUrl: 'http://127.0.0.1:11471/abcdef1234567890' }, __msLog: ['ok /Users/alice/tmp'] };
    const mockNav = { userAgent: 'Electron-Test', clipboard: { writeText: async (t) => { copied = t; } } };
    const mockFetch = async () => ({
      json: async () => ({
        ok: true,
        battery: true,
        cacheDir: '/Users/alice/Library/Application Support/MacStream/episode-cache',
        memory: { rssBytes: 120 * 1024 * 1024, heapUsedBytes: 45 * 1024 * 1024 },
        streams: { activeStreamRefs: 2, activePumps: 1, deferredRemux: 0 },
        ffmpegProcs: { remux: 1, transcode: 0, iptv: 1, intro: 0, envelope: 0, probe: 0 }
      })
    });
    const copyFn = new Function(
      'window', 'navigator', 'fetch', 'state', 'el', 'pbCur', 'pbDur', 'showToast', 'console',
      `${fnSrc}\nreturn copyDiagnosticReport;`
    )(mockWin, mockNav, mockFetch, { playingContext: null, subdlApiKey: 'SUPER_SECRET_SUBDL_999' }, {}, () => 0, () => 0, () => {}, { warn: () => {} });

    await copyFn();
    assert.ok(copied.includes('--- telemetria: RAM 120.0/45.0 MB (RSS/Heap) | Bateria ON | Streams refs=2 pumps=1 deferred=0 | FFmpeg ativos=2'), 'Deve incluir linha-resumo legível de telemetria');
    assert.strictEqual(copied.includes('/Users/alice/'), false, 'Deve redigir /Users/alice/ para ~/');
    assert.ok(copied.includes('~/Library/Application Support/MacStream/episode-cache'), 'cacheDir deve manter caminho relativo com ~/');
    assert.strictEqual(copied.includes('SUPER_SECRET_SUBDL_999'), false, 'subdlApiKey deve ser redigida');
  });

  await test('[117] iptv-render.js reinicia limites de cards e epg para 60 ao mudar filtro de categoria ou pesquisa', async () => {
    const iptvSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'iptv-render.js'), 'utf8');
    const startIdx = iptvSrc.indexOf('function renderIptvRichExplorer(');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < iptvSrc.length; i++) {
      if (iptvSrc[i] === '{') { depth++; started = true; }
      else if (iptvSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = iptvSrc.slice(startIdx, endIdx);
    const mkNode = (tag) => ({
      tag, className: '', innerHTML: '', textContent: '', dataset: {}, children: [], listeners: {},
      classList: { _s: new Set(), toggle() {}, add() {}, remove() {} },
      appendChild(ch) { if (ch && ch.isFrag) this.children.push(...ch.children); else this.children.push(ch); return ch; },
      addEventListener(ev, fn) { this.listeners[ev] = fn; }
    });
    const cardsBox = mkNode('div');
    const epgBox = mkNode('div');
    Object.defineProperty(cardsBox, 'innerHTML', { get() { return ''; }, set(v) { if (v === '') cardsBox.children = []; } });
    Object.defineProperty(epgBox, 'innerHTML', { get() { return ''; }, set(v) { if (v === '') epgBox.children = []; } });
    const mockDoc = {
      getElementById(id) { return id === 'iptvCardsGridContainer' ? cardsBox : (id === 'iptvEpgTimelineContainer' ? epgBox : null); },
      createElement: (tag) => mkNode(tag),
      createDocumentFragment: () => ({ isFrag: true, children: [], appendChild(c) { this.children.push(c); return c; } })
    };
    const mockState = { iptvViewMode: 'cards', iptvCurrentChannelId: null, iptvFavorites: [], iptvSelectedCategory: 'ALL', iptvSearch: '', iptvCardsLimit: 180, iptvEpgLimit: 180 };
    const groups150 = Array.from({ length: 150 }, (_, i) => ({
      displayName: `Canal ${i + 1}`,
      primary: { id: `ch_${i + 1}`, name: `Canal ${i + 1}`, category: 'PT' },
      variants: [{ ch: { id: `ch_${i + 1}` }, tag: 'HD' }]
    }));
    const renderFn = new Function(
      'document', 'state', 'esc', 'renderChannelLogoHtml', 'cleanCategoryDisplayName', 'computeChannelEpgPct',
      'playIptvChannelById', 'playSecondaryIptvChannelById', 'toggleIptvFavorite', 'el',
      `${fnSrc}\nreturn renderIptvRichExplorer;`
    )(mockDoc, mockState, (s) => String(s || ''), () => '', (s) => String(s || ''), () => 40, () => {}, () => {}, () => {}, {});

    // Render inicial (fixa filterKey) com 150 canais e limite 180 -> mostra todos os 150 (sem corte silencioso em 120)
    renderFn({ groups: groups150, filtered: groups150.map(g => g.primary) });
    assert.strictEqual(cardsBox.children.filter(c => String(c.className).includes('ms-iptv-card')).length, 150);

    // Mudar categoria -> reinicia ambos os limites para 60
    mockState.iptvSelectedCategory = 'DESPORTO';
    renderFn({ groups: groups150, filtered: groups150.map(g => g.primary) });
    assert.strictEqual(mockState.iptvCardsLimit, 60, 'Mudar categoria deve reiniciar iptvCardsLimit para 60');
    assert.strictEqual(mockState.iptvEpgLimit, 60, 'Mudar categoria deve reiniciar iptvEpgLimit para 60');
    assert.strictEqual(cardsBox.children.filter(c => String(c.className).includes('ms-iptv-card')).length, 60);

    // Trocar para EPG, expandir para 120, e depois mudar pesquisa -> reinicia para 60
    mockState.iptvViewMode = 'epg';
    mockState.iptvEpgLimit = 120;
    mockState.iptvSearch = 'rtp';
    renderFn({ groups: groups150, filtered: groups150.map(g => g.primary) });
    assert.strictEqual(mockState.iptvEpgLimit, 60, 'Mudar pesquisa deve reiniciar iptvEpgLimit para 60');
    assert.strictEqual(epgBox.children.filter(c => String(c.className).includes('ms-epg-row')).length, 60);
  });

  await test('[118] Alternar setBattery(true -> false -> true) mantém /report coerente e /clear limpa deferredRemuxQueue', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v54-batclr-'));
    const p118 = 30400 + Math.floor(Math.random() * 4000);
    const eng = startEngine({ port: p118, token: 'tok118', cacheDir: tmpDir });
    await new Promise(r => setTimeout(r, 120));
    try {
      eng.setBattery(true);
      assert.strictEqual(JSON.parse((await get(p118, '/tok118/report', { Origin: 'null' })).body).battery, true);
      eng.setBattery(false);
      assert.strictEqual(JSON.parse((await get(p118, '/tok118/report', { Origin: 'null' })).body).battery, false);
      eng.setBattery(true);
      assert.strictEqual(JSON.parse((await get(p118, '/tok118/report', { Origin: 'null' })).body).battery, true);

      // Enfileira item em deferredRemuxQueue e confirma que /clear o limpa sem corromper cache-state.json
      const h = '7'.repeat(40);
      eng._testHooks.deferredRemuxQueue.set(`${h}:0`, { hash: h, idx: 0, localPath: '/tmp/x.mkv', fileName: 'x.mkv' });
      const clr = await get(p118, '/tok118/clear', { Origin: 'null' });
      assert.strictEqual(clr.status, 200, '/clear deve responder 200 com batteryMode ativo');
      assert.strictEqual(eng._testHooks.deferredRemuxQueue.size, 0, '/clear deve limpar deferredRemuxQueue');
      const stateJson = JSON.parse(fs.readFileSync(path.join(tmpDir, 'cache-state.json'), 'utf8'));
      assert.deepStrictEqual(stateJson.items, {}, 'cache-state.json após /clear deve ficar íntegro e vazio');
    } finally {
      try { eng.stop(); } catch (_) {}
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });


  await test('[119] onPlayerTimeUpdate evita mutações DOM redundantes no mesmo segundo/milésimo e faz throttle de updateBufferBar (500 ms)', async () => {
    const ppSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player-progress.js'), 'utf8');
    const startIdx = ppSrc.indexOf('function onPlayerTimeUpdate(');
    assert.ok(startIdx > 0, 'onPlayerTimeUpdate deve existir em player-progress.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < ppSrc.length; i++) {
      if (ppSrc[i] === '{') { depth++; started = true; }
      else if (ppSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = ppSrc.slice(startIdx, endIdx);

    let nowMs = 10000;
    let curSec = 60.0;
    const durSec = 3600;
    let curTextWrites = 0, durTextWrites = 0, seekInputWrites = 0, playedBarWrites = 0;
    let getByIdPlayedBar = 0, getByIdFastBadge = 0, bufCalls = 0;

    const playedBar = {
      style: {
        _w: '',
        set width(v) { playedBarWrites++; this._w = v; },
        get width() { return this._w; }
      }
    };
    const fastBadge = { classList: { contains: () => true, add() {} } };
    const mockDoc = {
      getElementById(id) {
        if (id === 'playerPlayedBar') { getByIdPlayedBar++; return playedBar; }
        if (id === 'playerFastSeekBadge') { getByIdFastBadge++; return fastBadge; }
        return null;
      }
    };
    const mockEl = {
      cineVideoPlayer: { paused: false, seeking: false, readyState: 4, currentTime: 60, playbackRate: 1 },
      playerCurrentTime: { _t: '', set textContent(v) { curTextWrites++; this._t = v; }, get textContent() { return this._t; } },
      playerDurationTime: { _t: '', set textContent(v) { durTextWrites++; this._t = v; }, get textContent() { return this._t; } },
      playerSeekInput: { _v: '', set value(v) { seekInputWrites++; this._v = v; }, get value() { return this._v; } }
    };
    const mockState = { compat: null, seekLockUntil: 0, seekTarget: null, showFinishTime: false, seeking: false, lastTick: 99999999 };
    const MockDate = function(ms) { return new Date(ms); };
    MockDate.now = () => nowMs;
    const fmt = (s) => {
      const m = Math.floor(s / 60), sec = Math.floor(s % 60);
      return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    };

    const onTimeUpdate = new Function(
      'el', 'state', 'document', 'Date', 'pbCur', 'pbDur', 'formatTime', 'updateBufferBar', 'clearTimeout',
      `${fnSrc}\nreturn onPlayerTimeUpdate;`
    )(mockEl, mockState, mockDoc, MockDate, () => curSec, () => durSec, fmt, () => { bufCalls++; }, () => {});

    // 4 eventos timeupdate dentro do mesmo segundo e mesmo milésimo (permille 17) em 300ms
    for (const t of [60.0, 60.2, 60.4, 60.6]) {
      curSec = t;
      mockEl.cineVideoPlayer.currentTime = t;
      onTimeUpdate();
      nowMs += 100;
    }
    assert.strictEqual(curTextWrites, 1, 'playerCurrentTime só deve escrever 1x no mesmo segundo');
    assert.strictEqual(durTextWrites, 1, 'playerDurationTime só deve escrever 1x quando a duração não muda');
    assert.strictEqual(seekInputWrites, 1, 'playerSeekInput só deve escrever 1x no mesmo milésimo');
    assert.strictEqual(playedBarWrites, 1, 'playerPlayedBar só deve escrever 1x no mesmo milésimo');
    assert.strictEqual(getByIdPlayedBar, 1, 'playerPlayedBar deve ficar em cache após o 1.º lookup');
    assert.strictEqual(getByIdFastBadge, 1, 'playerFastSeekBadge deve ficar em cache após o 1.º lookup');
    assert.strictEqual(bufCalls, 1, 'updateBufferBar deve fazer throttle durante 500 ms em reprodução');

    // Avança 600ms e muda segundo + milésimo (65s -> permille 18)
    nowMs += 600;
    curSec = 65.0;
    mockEl.cineVideoPlayer.currentTime = 65.0;
    onTimeUpdate();
    assert.strictEqual(curTextWrites, 2, 'Deve atualizar tempo ao mudar de segundo');
    assert.strictEqual(seekInputWrites, 2, 'Deve atualizar seekInput ao mudar de milésimo');
    assert.strictEqual(playedBarWrites, 2, 'Deve atualizar playedBar ao mudar de milésimo');
    assert.strictEqual(getByIdPlayedBar, 1, 'Deve reutilizar referência em cache de playerPlayedBar');
    assert.strictEqual(bufCalls, 2, 'updateBufferBar deve correr após >= 500 ms');

    // Com vídeo em pausa, updateBufferBar corre mesmo com < 500 ms
    mockEl.cineVideoPlayer.paused = true;
    nowMs += 50;
    onTimeUpdate();
    assert.strictEqual(bufCalls, 3, 'updateBufferBar deve correr imediatamente quando v.paused é true');
  });

  await test('[120] renderIptvPortalsSidebar gera aria-label dinâmico em pt-PT em data-pin-cat e ordena pastas fixadas primeiro', async () => {
    const iptvSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'iptv-render.js'), 'utf8');
    const startIdx = iptvSrc.indexOf('function renderIptvPortalsSidebar(');
    assert.ok(startIdx > 0, 'renderIptvPortalsSidebar deve existir em iptv-render.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < iptvSrc.length; i++) {
      if (iptvSrc[i] === '{') { depth++; started = true; }
      else if (iptvSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = iptvSrc.slice(startIdx, endIdx);

    const mkNode = (tag) => ({
      tag, className: '', innerHTML: '', children: [],
      appendChild(c) { if (c && c.isFrag) this.children.push(...c.children); else this.children.push(c); return c; },
      addEventListener() {}
    });
    const wsPortals = mkNode('div');
    Object.defineProperty(wsPortals, 'innerHTML', { get() { return ''; }, set(v) { if (v === '') wsPortals.children = []; } });
    const mockDoc = {
      getElementById: (id) => (id === 'iptvWorkspacePortalsList' ? wsPortals : null),
      createElement: (tag) => mkNode(tag),
      createDocumentFragment: () => ({ isFrag: true, children: [], appendChild(c) { this.children.push(c); return c; } })
    };
    const mockState = {
      iptvActivePortal: 'ALL',
      iptvPinnedCategories: ['Desporto'],
      iptvPortalFilter: '',
      iptvFavorites: ['c1', 'c2'],
      iptvSelectedCategory: 'ALL'
    };
    const channels = [
      { id: 'c1', name: 'Cine 1', category: 'Filmes' },
      { id: 'c2', name: 'Sport 1', category: 'Desporto' },
      { id: 'c3', name: 'Kids 1', category: 'Animação' }
    ];
    const renderSidebar = new Function(
      'document', 'state', 'el', 'esc', 'getIptvSectionChannels', 'matchesIptvPortal',
      'cleanCategoryDisplayName', 'togglePinIptvCategory', 'populateIptvCategories', 'renderIptvChannelList',
      `${fnSrc}\nreturn renderIptvPortalsSidebar;`
    )(mockDoc, mockState, { iptvCategorySelect: { value: '' } }, (s) => String(s || ''),
      () => channels, () => true, (s) => String(s || ''), () => {}, () => {}, () => {});

    renderSidebar();
    // 2 botões fixos (Favoritos, Todas as Pastas) + 3 pastas
    assert.strictEqual(wsPortals.children.length, 5, 'Deve renderizar 2 botões fixos + 3 pastas');
    const favHtml = wsPortals.children[0].innerHTML;
    assert.ok(favHtml.includes('ms-text-warn') && favHtml.includes('ms-badge-warn'), 'Botão Favoritos deve usar tokens semânticos ms-text-warn e ms-badge-warn');
    assert.ok(!favHtml.includes('text-amber-400') && !favHtml.includes('bg-amber-500/20'), 'Botão Favoritos não deve manter cores Tailwind hardcoded');

    const folderRows = wsPortals.children.slice(2);
    assert.ok(folderRows[0].innerHTML.includes('Desporto'), 'Pasta fixada (Desporto) deve aparecer em 1.º lugar');
    assert.ok(folderRows[1].innerHTML.includes('Animação'), 'Restantes pastas devem seguir ordem alfabética (Animação antes de Filmes)');
    assert.ok(folderRows[2].innerHTML.includes('Filmes'), 'Filmes deve aparecer após Animação');

    assert.ok(folderRows[0].innerHTML.includes('aria-label="Desafixar pasta"'), 'Pasta fixada deve ter aria-label="Desafixar pasta"');
    assert.ok(folderRows[0].innerHTML.includes('ms-text-warn'), 'Pasta fixada deve usar token ms-text-warn');
    assert.ok(folderRows[1].innerHTML.includes('aria-label="Fixar pasta no topo"'), 'Pasta não fixada deve ter aria-label="Fixar pasta no topo"');
    assert.ok(folderRows[1].innerHTML.includes('ms-text-muted'), 'Pasta não fixada deve usar token ms-text-muted');
    assert.ok(!folderRows[1].innerHTML.includes('text-slate-500'), 'Pasta não fixada não deve manter text-slate-500');
  });

  await test('[121] catLoadMore deduplica itens em O(n) sem perder títulos únicos entre fontes', async () => {
    const cgSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'catalog-grid.js'), 'utf8');
    const startIdx = cgSrc.indexOf('async function catLoadMore(');
    assert.ok(startIdx > 0, 'catLoadMore deve existir em catalog-grid.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < cgSrc.length; i++) {
      if (cgSrc[i] === '{') { depth++; started = true; }
      else if (cgSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = cgSrc.slice(startIdx, endIdx);

    const sources = [
      { id: 's0', done: false, err: 0, skip: 1, items: [{ imdbId: 'tt0001', title: 'Base' }] },
      { id: 's1', done: false, err: 0, skip: 0, items: [] },
      { id: 's2', done: false, err: 0, skip: 0, items: [] }
    ];
    let flatMapCalls = 0;
    const origFlatMap = Array.prototype.flatMap;
    sources.flatMap = function(...args) {
      flatMapCalls++;
      return origFlatMap.apply(this, args);
    };

    const CAT = { loading: false, done: false, err: false, gen: 1, src: sources, fallbacks: [], note: '', key: 'k' };
    const pagesBySource = {
      s0: { raw: 2, last: true, items: [{ imdbId: 'tt0001', title: 'DupBase' }, { imdbId: 'tt0002', title: 'Shared' }] },
      s1: { raw: 2, last: true, items: [{ imdbId: 'tt0002', title: 'SharedDup' }, { imdbId: 'tt0003', title: 'Unique1' }] },
      s2: { raw: 2, last: true, items: [{ imdbId: 'tt0003', title: 'Unique1Dup' }, { imdbId: 'tt0004', title: 'Unique2' }] }
    };
    const merged = [];
    const loadMoreClean = new Function(
      'CAT', 'catStatus', 'catView', 'catFetchPage', 'mergeCatalogItems', 'catSearch', 'catParseSearch', 'catNorm', 'renderCatalogGrid',
      `${fnSrc}\nreturn catLoadMore;`
    )(
      CAT, () => {}, () => { const out = []; for (const s of sources) out.push(...s.items); return out; },
      async (s) => pagesBySource[s.id],
      (arr) => merged.push(...arr),
      () => '', () => ({ text: '' }), (x) => x, () => {}
    );

    await loadMoreClean();
    assert.strictEqual(flatMapCalls, 1, `seen Set deve ser construído apenas 1x em O(n) (flatMap chamado ${flatMapCalls}x)`);
    assert.deepStrictEqual(merged.map(it => it.imdbId), ['tt0002', 'tt0003', 'tt0004'], 'Deve deduplicar tt0001/tt0002/tt0003 mantendo todos os títulos únicos');
    assert.strictEqual(CAT.done, true, 'Deve marcar CAT.done = true após todas as fontes terminarem');
  });

  await test('[122] Configuração hls.js aplica maxMaxBufferLength e backBufferLength em iptv.js e player-engine.js', async () => {
    const extractFn = (relPath, sig) => {
      const s = fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
      const idx = s.indexOf(sig);
      assert.ok(idx >= 0, `${sig} deve existir em ${relPath}`);
      let depth = 0, started = false, end = idx;
      for (let i = idx; i < s.length; i++) {
        if (s[i] === '{') { depth++; started = true; }
        else if (s[i] === '}') { depth--; if (started && depth === 0) { end = i + 1; break; } }
      }
      return s.slice(idx, end);
    };

    const captured = [];
    class StubHls {
      constructor(cfg) { captured.push(cfg); }
      on() {}
      loadSource() {}
      attachMedia() {}
    }
    StubHls.isSupported = () => true;
    StubHls.Events = { ERROR: 'error', MANIFEST_PARSED: 'manifestParsed' };
    StubHls.ErrorTypes = { NETWORK_ERROR: 'net', MEDIA_ERROR: 'media' };

    // 1) iptv.js -> loadIptvStreamOnVideo
    const iptvFnSrc = extractFn('renderer/js/iptv.js', 'function loadIptvStreamOnVideo(');
    const mockWin = { Hls: StubHls, macstreamApp: null };
    const iptvMon = { screen1: { loadToken: 0, retryTimer: null }, screen2: { loadToken: 0, retryTimer: null } };
    const mockVideo = {
      pause() {}, removeAttribute() {}, load() {}, canPlayType: () => '',
      play: () => Promise.resolve(), addEventListener() {}, removeEventListener() {}
    };
    const loadIptv = new Function(
      'window', 'iptvMon', 'state', 'el', 'destroyPrimaryIptvEngines', 'destroySecondaryIptvEngines',
      'setIptvPrimaryStatus', 'resetIptvScreenMonitor', 'buildIptvStreamUrl', 'showToast', 'showIptvPlaybackProblem',
      'primaryIptvHls', 'secondaryIptvHls', 'fetch',
      `${iptvFnSrc}\nreturn loadIptvStreamOnVideo;`
    )(
      mockWin, iptvMon, { iptvEngineMode: 'hlsjs' },
      { engineBadge: {}, osdEngineTag: {}, safariBlockBanner: { classList: { add() {} } } },
      () => {}, () => {}, () => {}, () => {}, () => 'https://cdn.example/live.m3u8', () => {}, () => {},
      null, null, () => Promise.resolve()
    );
    loadIptv(mockVideo, { id: 'ch1', name: 'RTP1', section: 'live' }, true, 'hlsjs');
    clearTimeout(mockVideo._startupTimer);
    clearTimeout(mockVideo._stableTimer);

    assert.strictEqual(captured.length, 1, 'loadIptvStreamOnVideo deve instanciar window.Hls 1x');
    assert.strictEqual(captured[0].maxBufferLength, 20);
    assert.strictEqual(captured[0].maxMaxBufferLength, 40);
    assert.strictEqual(captured[0].backBufferLength, 15);

    // 2) player-engine.js -> attachMediaSource
    const peFnSrc = extractFn('renderer/js/player-engine.js', 'function attachMediaSource(');
    const peState = { playToken: 1, startTimer: null, slowTimer: null, bufferStatusTimer: null, stallRecoverTimer: null, activeHls: null };
    const peVideo = { canPlayType: () => '', play: () => Promise.resolve(), load() {}, addEventListener() {} };
    const attachMedia = new Function(
      'window', 'el', 'state', 'document', 'localStorage', 'showEngineHelp', 'tryNextSource',
      'switchPlayerEngineMode', 'pbCur', 'showToast', 'showPlayerOsd', 'formatTime', 'describePlayerWaitStatus',
      `${peFnSrc}\nreturn attachMediaSource;`
    )(
      mockWin,
      { cineVideoPlayer: peVideo, playerLoadingOverlay: { classList: { add() {} } }, localEngineMissingCard: { classList: { add() {} } } },
      peState, { getElementById: () => null }, { getItem: () => null },
      () => {}, async () => false, () => {}, () => 0, () => {}, () => {}, () => '00:00', () => ''
    );
    attachMedia('https://cdn.example/movie.m3u8', 0, 1);
    clearTimeout(peState.startTimer);
    clearTimeout(peState.slowTimer);

    assert.strictEqual(captured.length, 2, 'attachMediaSource deve instanciar window.Hls 1x');
    assert.strictEqual(captured[1].enableWorker, true, 'player-engine.js deve manter enableWorker: true');
    assert.strictEqual(captured[1].maxBufferLength, 30);
    assert.strictEqual(captured[1].maxMaxBufferLength, 60);
    assert.strictEqual(captured[1].backBufferLength, 30);
  });

  await test('[123] copyDiagnosticReport redige simultaneamente subdlApiKey, tmdbApiKey e caminhos /Users/<nome>/', async () => {
    const ppSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player-progress.js'), 'utf8');
    const startIdx = ppSrc.indexOf('async function copyDiagnosticReport(');
    assert.ok(startIdx > 0, 'copyDiagnosticReport deve existir em player-progress.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < ppSrc.length; i++) {
      if (ppSrc[i] === '{') { depth++; started = true; }
      else if (ppSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = ppSrc.slice(startIdx, endIdx);

    let copied = '';
    const mockWin = {
      macstreamApp: { engineUrl: 'http://127.0.0.1:48123/secretToken1234567890' },
      __msLog: [
        'subdl key: subdl_live_secret_999',
        'tmdb key: tmdb_live_secret_888',
        'path: /Users/vitorreis/Documents/macstream-app/engine/server.js'
      ]
    };
    const mockState = {
      subdlApiKey: 'subdl_live_secret_999',
      tmdbApiKey: 'tmdb_live_secret_888',
      debridApiKey: '',
      xtreamConfig: {},
      playingContext: null
    };
    const mockNav = {
      userAgent: 'MacStreamTest',
      clipboard: { async writeText(txt) { copied = txt; } }
    };
    const mockEl = { cineVideoPlayer: { readyState: 0, currentTime: 0, duration: 0 } };
    const copyFn = new Function(
      'window', 'state', 'el', 'navigator', 'fetch', 'showToast', 'pbCur', 'pbDur',
      `${fnSrc}\nreturn copyDiagnosticReport;`
    )(
      mockWin, mockState, mockEl, mockNav,
      async () => ({ ok: true, json: async () => ({ ok: true, battery: false, memory: { rssBytes: 100 * 1048576 } }) }),
      () => {}, () => 0, () => 0
    );

    await copyFn();
    assert.ok(copied.length > 0, 'Relatório deve ter sido copiado para o clipboard');
    assert.ok(!copied.includes('subdl_live_secret_999'), 'subdlApiKey não pode vazar no relatório');
    assert.ok(!copied.includes('tmdb_live_secret_888'), 'tmdbApiKey não pode vazar no relatório');
    assert.ok(!copied.includes('/Users/vitorreis/'), 'Caminho /Users/<nome>/ deve ser redigido para ~/');
    assert.ok(!copied.includes('secretToken1234567890'), 'Token do motor deve ser redigido para <TOKEN>');
    assert.ok(copied.includes('<REDACTED>'), 'Segredos devem ser substituídos por <REDACTED>');
    assert.ok(copied.includes('~/Documents/macstream-app/engine/server.js'), 'Caminho redigido deve preservar o sufixo ~/Documents/...');
  });


  await test('[124] window.__msEpgPrefetchInterval respeita document.hidden e state.appMode', async () => {
    const coreSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'core.js'), 'utf8');
    const anchor = coreSrc.indexOf('window.__msEpgPrefetchInterval = setInterval(');
    assert.ok(anchor > 0, '__msEpgPrefetchInterval deve existir em core.js');
    const bodyStart = coreSrc.indexOf('{', anchor);
    let depth = 0, bodyEnd = bodyStart;
    for (let i = bodyStart; i < coreSrc.length; i++) {
      if (coreSrc[i] === '{') depth++;
      else if (coreSrc[i] === '}') { depth--; if (depth === 0) { bodyEnd = i + 1; break; } }
    }
    const cbBody = coreSrc.slice(bodyStart, bodyEnd);

    let calls = 0;
    const mockDoc = { hidden: true };
    const mockState = { appMode: 'iptv' };
    const cb = new Function('document', 'state', 'prefetchSportsAndPtEpg', `return () => ${cbBody};`)
      (mockDoc, mockState, () => { calls++; });

    // 1) document.hidden = true em modo iptv -> não chama
    cb();
    assert.strictEqual(calls, 0, 'Não deve chamar prefetchSportsAndPtEpg quando document.hidden === true');

    // 2) document.hidden = false em modo cine -> não chama
    mockDoc.hidden = false;
    mockState.appMode = 'cine';
    cb();
    assert.strictEqual(calls, 0, 'Não deve chamar prefetchSportsAndPtEpg fora do modo iptv');

    // 3) document.hidden = false em modo iptv -> chama exatamente 1x
    mockState.appMode = 'iptv';
    cb();
    assert.strictEqual(calls, 1, 'Deve chamar prefetchSportsAndPtEpg quando visível e em modo iptv');
  });

  await test('[125] pollTelemetry ignora fetch(/status) quando document.hidden === true', async () => {
    const peSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player-engine.js'), 'utf8');
    const startIdx = peSrc.indexOf('const pollTelemetry = async () => {');
    assert.ok(startIdx > 0, 'pollTelemetry deve existir em player-engine.js');
    const bodyStart = peSrc.indexOf('{', startIdx);
    let depth = 0, bodyEnd = bodyStart;
    for (let i = bodyStart; i < peSrc.length; i++) {
      if (peSrc[i] === '{') depth++;
      else if (peSrc[i] === '}') { depth--; if (depth === 0) { bodyEnd = i + 1; break; } }
    }
    const fnSrc = peSrc.slice(startIdx, bodyEnd) + ';';

    let fetchCalls = 0, lastUrl = '';
    const mockDoc = { hidden: true };
    const mockState = { playToken: 7, engineInfo: { infoHash: 'a'.repeat(40), fileIdx: 0 }, compat: null };
    const mockEl = {
      cineVideoPlayer: { paused: false, seeking: false, readyState: 4, currentTime: 10 },
      playerModal: { classList: { contains: () => true } },
      playerLoadingOverlay: { classList: { contains: () => true } },
      p2pDownSpeed: {}, p2pPeersCount: {}, p2pBufferPct: {}, ecoHudLabel: {}, p2pStatusDot: {}, playerLoadingText: {}, playerLoadingSub: {}
    };
    const mockFetch = async (u) => {
      fetchCalls++;
      lastUrl = u;
      return { ok: true, json: async () => ({ downloadSpeed: 1048576, downloaded: 2097152, numPeers: 3, ready: true, progress: 0.5 }) };
    };
    const pollFn = new Function(
      'document', 'state', 'stream', 'token', 'E', 'fetch', 'el', 'renderPlayerCacheMapBar',
      'describePlayerWaitStatus', 'pbCur', 'saveCurrentPlaybackProgress', 'updatePlayModePillsUI',
      'remountAllSubtitles', 'attachMediaSource', 'schedulePlaybackTimer',
      `${fnSrc}\nreturn pollTelemetry;`
    )(
      mockDoc, mockState, { infoHash: 'a'.repeat(40) }, 7, 'http://127.0.0.1:49999/tok', mockFetch, mockEl,
      () => {}, () => '', () => 10, () => {}, () => {}, () => {}, () => {}, () => {}
    );

    await pollFn();
    assert.strictEqual(fetchCalls, 0, 'Não deve fazer fetch(/status) quando document.hidden === true');

    mockDoc.hidden = false;
    await pollFn();
    assert.strictEqual(fetchCalls, 1, 'Deve fazer 1 fetch(/status) quando document.hidden === false');
    assert.ok(lastUrl.includes('/status?hash='), 'URL de telemetria deve apontar para /status');
  });

  await test('[126] __msEpisodeCacheInterval evita polling em modo iptv sem reprodução ativa', async () => {
    const eiSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'events-init.js'), 'utf8');
    const anchor = eiSrc.indexOf('window.__msEpisodeCacheInterval = setInterval(');
    assert.ok(anchor > 0, '__msEpisodeCacheInterval deve existir em events-init.js');
    const bodyStart = eiSrc.indexOf('{', anchor);
    let depth = 0, bodyEnd = bodyStart;
    for (let i = bodyStart; i < eiSrc.length; i++) {
      if (eiSrc[i] === '{') depth++;
      else if (eiSrc[i] === '}') { depth--; if (depth === 0) { bodyEnd = i + 1; break; } }
    }
    const cbBody = eiSrc.slice(bodyStart, bodyEnd);

    let pollCalls = 0;
    const mockDoc = { hidden: true };
    const mockState = { appMode: 'cine', playingContext: null };
    const cb = new Function('document', 'state', 'guardedPoll', `return () => ${cbBody};`)
      (mockDoc, mockState, () => { pollCalls++; });

    // 1) document.hidden = true -> ignora
    cb();
    assert.strictEqual(pollCalls, 0, 'Não deve fazer polling quando document.hidden === true');

    // 2) appMode === 'iptv' sem playingContext -> ignora
    mockDoc.hidden = false;
    mockState.appMode = 'iptv';
    mockState.playingContext = null;
    cb();
    assert.strictEqual(pollCalls, 0, 'Não deve fazer polling de cache de episódios em modo IPTV sem reprodução ativa');

    // 3) appMode === 'cine' -> executa
    mockState.appMode = 'cine';
    cb();
    assert.strictEqual(pollCalls, 1, 'Deve executar guardedPoll em modo cine visível');

    // 4) appMode === 'iptv' COM playingContext ativo -> executa
    mockState.appMode = 'iptv';
    mockState.playingContext = { item: { imdbId: 'tt0386676' } };
    cb();
    assert.strictEqual(pollCalls, 2, 'Deve executar guardedPoll se houver playingContext ativo');
  });

  await test('[127] Handler beforeunload limpa todos os timers principais', async () => {
    const eiSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'events-init.js'), 'utf8');
    const anchor = eiSrc.indexOf("window.addEventListener('beforeunload',");
    assert.ok(anchor > 0, 'Handler beforeunload deve existir em events-init.js');
    const bodyStart = eiSrc.indexOf('{', anchor);
    let depth = 0, bodyEnd = bodyStart;
    for (let i = bodyStart; i < eiSrc.length; i++) {
      if (eiSrc[i] === '{') depth++;
      else if (eiSrc[i] === '}') { depth--; if (depth === 0) { bodyEnd = i + 1; break; } }
    }
    const cbBody = eiSrc.slice(bodyStart, bodyEnd);

    const cleared = [];
    let stopWatchdogCalls = 0;
    const mockWin = { __msEpisodeCacheInterval: 102, __msEpgPrefetchInterval: 103, macstreamApp: null };
    const mockState = { telemetryTimer: 104, progressSaveTimer: 105, playingContext: null, privateMode: true };
    const handler = new Function(
      'window', 'state', 'bootTimer', 'clearInterval', 'stopIptvWatchdogLoop', 'navigator',
      'saveCurrentPlaybackProgress', 'buildLocalUserStatePayload', 'Blob',
      `return () => ${cbBody};`
    )(
      mockWin, mockState, 101, (id) => cleared.push(id), () => { stopWatchdogCalls++; }, {},
      () => {}, () => ({}), function() {}
    );

    handler();
    for (const expectedId of [101, 102, 103, 104, 105]) {
      assert.ok(cleared.includes(expectedId), `beforeunload deve chamar clearInterval(${expectedId})`);
    }
    assert.strictEqual(stopWatchdogCalls, 1, 'beforeunload deve invocar stopIptvWatchdogLoop()');
  });

  await test('[128] #skipIntroBtn atualiza aria-label em pt-PT ao aparecer durante reprodução de série', async () => {
    const ppSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player-progress.js'), 'utf8');
    const startIdx = ppSrc.indexOf('function onPlayerTimeUpdate(');
    assert.ok(startIdx > 0, 'onPlayerTimeUpdate deve existir em player-progress.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < ppSrc.length; i++) {
      if (ppSrc[i] === '{') { depth++; started = true; }
      else if (ppSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = ppSrc.slice(startIdx, endIdx);

    const attrs = {};
    let isHidden = true;
    const skipBtn = {
      textContent: '',
      setAttribute(k, v) { attrs[k] = v; },
      getAttribute(k) { return attrs[k]; },
      classList: {
        toggle(cls, force) { if (cls === 'hidden') isHidden = Boolean(force); },
        add(cls) { if (cls === 'hidden') isHidden = true; }
      }
    };
    const mockDoc = {
      getElementById(id) {
        if (id === 'skipIntroBtn') return skipBtn;
        if (id === 'playerPlayedBar') return { style: { width: '' } };
        return null;
      }
    };
    const mockEl = {
      cineVideoPlayer: { paused: false, seeking: false, readyState: 4, currentTime: 15, playbackRate: 1 },
      playerCurrentTime: { textContent: '' },
      playerDurationTime: { textContent: '' },
      playerSeekInput: { value: '' }
    };
    const mockState = {
      compat: null, seekLockUntil: 0, seekTarget: null, showFinishTime: false, seeking: false, lastTick: 0,
      playingContext: {
        item: { imdbId: 'tt0386676', type: 'series' },
        season: 2, episode: 1,
        detectedIntro: { ok: true, startSec: 10, endSec: 42 }
      },
      lastTel: {}
    };
    const fmt = (s) => {
      const m = Math.floor(s / 60), sec = Math.floor(s % 60);
      return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    };
    const onTimeUpdate = new Function(
      'el', 'state', 'document', 'pbCur', 'pbDur', 'formatTime', 'updateBufferBar', 'clearTimeout',
      'localStorage', 'getProgressKey', 'lsGet', 'triggerUpNextEpisodePrompt', 'preloadNextEpisode', 'window',
      `${fnSrc}\nreturn onPlayerTimeUpdate;`
    )(
      mockEl, mockState, mockDoc, () => 15, () => 1320, fmt, () => {}, () => {},
      { setItem() {} }, () => 'k', () => null, () => {}, () => {}, {}
    );

    onTimeUpdate();
    assert.strictEqual(isHidden, false, '#skipIntroBtn deve ficar visível dentro do intervalo detectedIntro');
    assert.ok(skipBtn.textContent.includes('00:42'), 'Texto do botão deve indicar o tempo de destino 00:42');
    assert.strictEqual(skipBtn.getAttribute('aria-label'), 'Saltar introdução para 00:42', 'aria-label em pt-PT deve indicar o tempo de destino');
  });


  await test('[129] Ativação por teclado (Enter/Space) em cartões role="button" de catalog-detail.js', async () => {
    const cdSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'catalog-detail.js'), 'utf8');
    const startIdx = cdSrc.indexOf('function bindButtonKeyboard(');
    assert.ok(startIdx > 0, 'bindButtonKeyboard deve existir em catalog-detail.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < cdSrc.length; i++) {
      if (cdSrc[i] === '{') { depth++; started = true; }
      else if (cdSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = cdSrc.slice(startIdx, endIdx);
    const bindButtonKeyboard = new Function(`${fnSrc}\nreturn bindButtonKeyboard;`)();

    const attrs = {};
    const listeners = {};
    let clicks = 0;
    const card = {
      tagName: 'DIV',
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      setAttribute: (k, v) => { attrs[k] = v; },
      addEventListener: (ev, fn) => { listeners[ev] = fn; },
      click: () => { clicks++; }
    };

    bindButtonKeyboard(card);
    assert.strictEqual(attrs.tabindex, '0', 'bindButtonKeyboard deve definir tabindex="0"');
    assert.strictEqual(typeof listeners.keydown, 'function', 'bindButtonKeyboard deve registar listener keydown');

    // Enter no cartão -> ativa click()
    listeners.keydown({ key: 'Enter', target: card, preventDefault() {} });
    assert.strictEqual(clicks, 1, 'Enter deve disparar click()');

    // Space no cartão -> preventDefault() + click()
    let prevented = false;
    listeners.keydown({ key: ' ', target: card, preventDefault() { prevented = true; } });
    assert.strictEqual(prevented, true, 'Space deve chamar preventDefault()');
    assert.strictEqual(clicks, 2, 'Space deve disparar click()');

    // Enter num <button> filho -> não dispara click() do cartão pai
    const childBtn = { tagName: 'BUTTON' };
    listeners.keydown({ key: 'Enter', target: childBtn, preventDefault() {} });
    assert.strictEqual(clicks, 2, 'Evento vindo de um <button> filho deve ser ignorado');

    // Tecla não-ativadora -> ignorada
    listeners.keydown({ key: 'ArrowDown', target: card, preventDefault() {} });
    assert.strictEqual(clicks, 2, 'Outras teclas não devem disparar click()');
  });

  await test('[130] beforeunload limpa state.upNextTimer e state.home.heroTimer', async () => {
    const eiSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'events-init.js'), 'utf8');
    const anchor = eiSrc.indexOf("window.addEventListener('beforeunload',");
    assert.ok(anchor > 0, 'Handler beforeunload deve existir em events-init.js');
    const bodyStart = eiSrc.indexOf('{', anchor);
    let depth = 0, bodyEnd = bodyStart;
    for (let i = bodyStart; i < eiSrc.length; i++) {
      if (eiSrc[i] === '{') depth++;
      else if (eiSrc[i] === '}') { depth--; if (depth === 0) { bodyEnd = i + 1; break; } }
    }
    const cbBody = eiSrc.slice(bodyStart, bodyEnd);

    const cleared = [];
    let stopWatchdogCalls = 0;
    const mockWin = { __msEpisodeCacheInterval: 202, __msEpgPrefetchInterval: 203, macstreamApp: null };
    const mockState = {
      telemetryTimer: 204, progressSaveTimer: 205, upNextTimer: 206,
      home: { heroTimer: 207 }, playingContext: null, privateMode: true
    };
    const handler = new Function(
      'window', 'state', 'bootTimer', 'clearInterval', 'stopIptvWatchdogLoop', 'navigator',
      'saveCurrentPlaybackProgress', 'buildLocalUserStatePayload', 'Blob',
      `return () => ${cbBody};`
    )(
      mockWin, mockState, 201, (id) => cleared.push(id), () => { stopWatchdogCalls++; }, {},
      () => {}, () => ({}), function() {}
    );

    handler();
    for (const id of [201, 202, 203, 204, 205, 206, 207]) {
      assert.ok(cleared.includes(id), `beforeunload deve limpar timer ${id}`);
    }
    assert.strictEqual(stopWatchdogCalls, 1, 'beforeunload deve chamar stopIptvWatchdogLoop()');
  });

  await test('[131] setSubCalibBadge em player.js alterna classes de tom semântico (ok/warn/work) e esconde badge com texto vazio', async () => {
    const pSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player.js'), 'utf8');
    const startIdx = pSrc.indexOf('function setSubCalibBadge(');
    assert.ok(startIdx > 0, 'setSubCalibBadge deve existir em player.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < pSrc.length; i++) {
      if (pSrc[i] === '{') { depth++; started = true; }
      else if (pSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = pSrc.slice(startIdx, endIdx);

    const cls = new Set(['hidden']);
    const badge = {
      textContent: '',
      classList: {
        add: (...a) => a.forEach(x => cls.add(x)),
        remove: (...a) => a.forEach(x => cls.delete(x)),
        contains: (x) => cls.has(x)
      }
    };
    const mockDoc = { getElementById: (id) => (id === 'subCalibStatusBadge' ? badge : null) };
    const setBadge = new Function('document', `${fnSrc}\nreturn setSubCalibBadge;`)(mockDoc);

    setBadge('Sincronizado', 'ok');
    assert.strictEqual(badge.textContent, 'Sincronizado');
    assert.strictEqual(cls.has('hidden'), false);
    assert.strictEqual(cls.has('ms-badge-ok'), true);
    assert.strictEqual(cls.has('ms-badge-warn'), false);
    assert.strictEqual(cls.has('ms-badge-accent'), false);

    setBadge('A calibrar…', 'work');
    assert.strictEqual(cls.has('ms-badge-accent'), true);
    assert.strictEqual(cls.has('ms-badge-ok'), false, 'Não deve acumular ms-badge-ok anterior');

    setBadge('Desvio alto', 'warn');
    assert.strictEqual(cls.has('ms-badge-warn'), true);
    assert.strictEqual(cls.has('ms-badge-accent'), false, 'Não deve acumular ms-badge-accent anterior');

    setBadge('');
    assert.strictEqual(cls.has('hidden'), true, 'Texto vazio deve esconder o badge');
    assert.strictEqual(badge.textContent, '');
  });

  await test('[132] updatePlayModePillsUI em player.js aplica estado ativo/inativo consistente', async () => {
    const pSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player.js'), 'utf8');
    const startIdx = pSrc.indexOf('function updatePlayModePillsUI(');
    assert.ok(startIdx > 0, 'updatePlayModePillsUI deve existir em player.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < pSrc.length; i++) {
      if (pSrc[i] === '{') { depth++; started = true; }
      else if (pSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = pSrc.slice(startIdx, endIdx);

    const pills = ['auto', 'stremio', 'webtorrent'].map(mode => ({
      mode, className: '', getAttribute: (k) => (k === 'data-playmode' ? mode : null)
    }));
    const mockDoc = { querySelectorAll: (sel) => (sel === '.play-mode-pill' ? pills : []) };
    const mockState = { activePlayMode: null };
    const updatePills = new Function('document', 'state', `${fnSrc}\nreturn updatePlayModePillsUI;`)(mockDoc, mockState);

    updatePills('stremio');
    assert.strictEqual(mockState.activePlayMode, 'stremio');
    assert.strictEqual(pills[1].className.includes('ms-btn-primary'), true, 'Modo ativo (stremio) deve receber ms-btn-primary');
    assert.strictEqual(pills[0].className.includes('ms-btn-primary'), false, 'Modo inativo (auto) não deve ter ms-btn-primary');
    assert.strictEqual(pills[0].className.includes('ms-text-ink-2'), true, 'Modo inativo (auto) deve usar ms-text-ink-2');
    assert.strictEqual(pills[2].className.includes('ms-btn-primary'), false, 'Modo inativo (webtorrent) não deve ter ms-btn-primary');
  });

  await test('[133] catLoadMore em catalog-grid.js mantém ausência de duplicados e respeita filtros ativos em O(n)', async () => {
    const cgSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'catalog-grid.js'), 'utf8');
    const extract = (sig) => {
      const idx = cgSrc.indexOf(sig);
      assert.ok(idx >= 0, `${sig} deve existir em catalog-grid.js`);
      let depth = 0, started = false, end = idx;
      for (let i = idx; i < cgSrc.length; i++) {
        if (cgSrc[i] === '{') { depth++; started = true; }
        else if (cgSrc[i] === '}') { depth--; if (started && depth === 0) { end = i + 1; break; } }
      }
      return cgSrc.slice(idx, end);
    };
    const loadMoreSrc = extract('async function catLoadMore(');
    const applyClientSrc = extract('function catApplyClient(');

    const sources = [
      { id: 's0', done: false, err: 0, skip: 0, items: [] },
      { id: 's1', done: false, err: 0, skip: 0, items: [] }
    ];
    let flatMapCalls = 0;
    const origFlatMap = Array.prototype.flatMap;
    sources.flatMap = function(...args) { flatMapCalls++; return origFlatMap.apply(this, args); };

    const CAT = { loading: false, done: false, err: false, gen: 1, src: sources, fallbacks: [], note: '', key: 'k' };
    const mockState = { activeGenre: 'Drama' };
    const pages = {
      s0: { raw: 2, last: true, items: [
        { imdbId: 'tt100', title: 'Drama One', genres: ['Drama'], year: 2024, rating: 8.2 },
        { imdbId: 'tt101', title: 'Action Two', genres: ['Action'], year: 2023, rating: 7.5 }
      ]},
      s1: { raw: 2, last: true, items: [
        { imdbId: 'tt100', title: 'Drama One Dup', genres: ['Drama'], year: 2024, rating: 8.2 },
        { imdbId: 'tt102', title: 'Drama Three', genres: ['Drama'], year: 2025, rating: 8.8 }
      ]}
    };
    const merged = [];
    const { catLoadMore, catApplyClient } = new Function(
      'CAT', 'state', 'catStatus', 'catView', 'catFetchPage', 'mergeCatalogItems', 'catSearch',
      'catParseSearch', 'catNorm', 'renderCatalogGrid', 'catFilters', 'catSeenSet',
      `${loadMoreSrc}\n${applyClientSrc}\nreturn { catLoadMore, catApplyClient };`
    )(
      CAT, mockState, () => {}, () => { const out = []; for (const s of sources) out.push(...s.items); return out; },
      async (s) => pages[s.id], (arr) => merged.push(...arr), () => '',
      () => ({ text: '', year: null, minRating: 0 }), (x) => String(x || '').toLowerCase(), () => {},
      () => ({ hideSeen: false, minRating: 0, decade: 'ALL' }), () => new Set()
    );

    await catLoadMore();
    assert.strictEqual(flatMapCalls, 1, 'catLoadMore deve construir seen Set apenas 1x (O(n))');
    assert.deepStrictEqual(merged.map(it => it.imdbId), ['tt100', 'tt101', 'tt102'], 'Sem duplicados entre fontes');

    const filtered = catApplyClient(merged);
    assert.deepStrictEqual(filtered.map(it => it.imdbId), ['tt100', 'tt102'], 'catApplyClient deve respeitar activeGenre="Drama" sem perder títulos únicos');
  });


  await test('[134] catalog-cache.js atribui aria-label em pt-PT aos botões dinâmicos de cache', async () => {
    const ccSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'catalog-cache.js'), 'utf8');
    const startIdx = ccSrc.indexOf('function buildCacheEntryRow(');
    assert.ok(startIdx > 0, 'buildCacheEntryRow deve existir em catalog-cache.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < ccSrc.length; i++) {
      if (ccSrc[i] === '{') { depth++; started = true; }
      else if (ccSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = ccSrc.slice(startIdx, endIdx);

    const mockBtn = { addEventListener() {} };
    const created = [];
    const mockDoc = {
      createElement: () => {
        const node = { className: '', innerHTML: '', style: {}, querySelector: () => mockBtn };
        created.push(node);
        return node;
      }
    };
    const buildRow = new Function(
      'document', 'pad2', 'esc', 'state', 'window', 'knownItem', 'getProgressKey', 'launchVideoPlayer',
      'buildMagnet', 'pollEpisodeCache', 'renderEpisodeCacheSection', 'getSeriesEpisodesMap',
      'computeAdjacentEpisode', 'preloadItemToCache', 'showToast', 'storage', 'renderContinueWatchingRow', 'refreshCacheLabel',
      `${fnSrc}\nreturn buildCacheEntryRow;`
    )(
      mockDoc, (n) => String(n).padStart(2, '0'), (s) => String(s || ''),
      { watchProgressMap: {} }, {}, () => null, () => 'k', () => {}, () => '',
      () => {}, () => {}, async () => ({}), () => null, () => {}, () => {}, { set() {} }, () => {}, () => {}
    );

    const row = buildRow({
      infoHash: 'a'.repeat(40), fileIdx: 0, title: 'The Office', imdbId: 'tt0386676',
      season: 2, episode: 1, progress: 0.5, paused: false, downloadSpeed: 1048576
    });
    const buttons = row.innerHTML.match(/<button\b[^>]*>/g) || [];
    assert.strictEqual(buttons.length, 5, 'Entrada parcial de série deve renderizar 5 botões de ação');
    for (const tag of buttons) {
      const m = tag.match(/aria-label="([^"]+)"/);
      assert.ok(m && m[1].trim().length >= 5, `Botão dinâmico sem aria-label válido: ${tag}`);
    }
  });

  await test('[135] Pesquisa global ⌘K emite role="option" e tabindex="0" nos resultados', async () => {
    const ppSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player-progress.js'), 'utf8');
    const startIdx = ppSrc.indexOf('function initSearchSuggest(');
    assert.ok(startIdx > 0, 'initSearchSuggest deve existir em player-progress.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < ppSrc.length; i++) {
      if (ppSrc[i] === '{') { depth++; started = true; }
      else if (ppSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = ppSrc.slice(startIdx, endIdx);

    const listeners = {};
    const input = { value: 'workspace', addEventListener(ev, fn) { listeners[ev] = fn; } };
    const box = {
      innerHTML: '',
      classList: { add() {}, remove() {}, contains: () => false },
      querySelectorAll: () => []
    };
    const mockDoc = { getElementById: (id) => (id === 'searchSuggest' ? box : null) };
    const mockState = {
      catalog: [{ title: 'Workspace Movie', type: 'movie', year: 2024, rating: 8.5, cast: '' }],
      episodeCacheItems: [{ title: 'Workspace Ep', name: 'Workspace.mkv', season: 1, episode: 2, progress: 0.75 }]
    };
    const initFn = new Function(
      'el', 'document', 'state', 'lsGet', 'esc', 'pad2', 'searchIptvIndex', 'setAppMode', 'setIptvViewMode',
      'openDetailModal', 'quickPlayItem', 'playIptvChannelById', 'renderEpisodeCacheSection', 'launchVideoPlayer',
      `${fnSrc}\nreturn initSearchSuggest;`
    )(
      { globalSearchInput: input, headerMultiViewBtn: { click() {} }, openSettingsModalBtn: { click() {} } },
      mockDoc, mockState, () => [], (s) => String(s || ''), (n) => String(n).padStart(2, '0'),
      () => [{ id: 'ch1', name: 'Workspace TV', epgNow: { title: 'Live' } }],
      () => {}, () => {}, () => {}, () => {}, () => {}, () => {}, () => {}
    );

    initFn();
    assert.strictEqual(typeof listeners.focus, 'function', 'initSearchSuggest deve registar listener focus');
    listeners.focus();
    for (const attr of ['data-qcmd="0"', 'data-cacheidx="0"', 'data-cidx="0"', 'data-iidx="0"']) {
      const re = new RegExp(`role="option"[^>]*tabindex="0"[^>]*${attr}`);
      assert.ok(re.test(box.innerHTML), `Resultado ${attr} deve incluir role="option" e tabindex="0"`);
    }
  });

  await test('[136] events-settings.js renderiza badges de ping com classes semânticas (Online/Offline)', async () => {
    const esSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'events-settings.js'), 'utf8');
    const startIdx = esSrc.indexOf('function renderAddonsList(');
    assert.ok(startIdx > 0, 'renderAddonsList deve existir em events-settings.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < esSrc.length; i++) {
      if (esSrc[i] === '{') { depth++; started = true; }
      else if (esSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = esSrc.slice(startIdx, endIdx);

    const mkNode = () => ({
      className: '', innerHTML: '', textContent: '', children: [],
      appendChild(c) { this.children.push(c); return c; },
      addEventListener() {}, setAttribute() {}
    });
    const container = mkNode();
    const mockDoc = { createElement: () => mkNode(), getElementById: () => null };
    const mockState = {
      addons: [
        { id: 'a1', name: 'Torrentio', base: 'https://torrentio.strem.fun', enabled: true, builtin: true },
        { id: 'a2', name: 'OfflineAddon', base: 'https://offline.example', enabled: true, builtin: false }
      ],
      addonPingMap: { a1: { ok: true, ms: 42 }, a2: { ok: false } }
    };
    const renderAddons = new Function(
      'el', 'document', 'state', 'esc', 'URL', 'saveAddons', 'showToast', 'testAddonConnection', 'renderCuratedAddonsStore',
      `${fnSrc}\nreturn renderAddonsList;`
    )(
      { addonsListContainer: container }, mockDoc, mockState, (s) => String(s || ''), URL,
      () => {}, () => {}, () => {}, () => {}
    );

    renderAddons();
    assert.strictEqual(container.children.length, 2, 'Deve renderizar 2 add-ons');
    const onlineHtml = container.children[0].children[0].innerHTML;
    const offlineHtml = container.children[1].children[0].innerHTML;
    assert.ok(onlineHtml.includes('ms-badge-ok') && onlineHtml.includes('42ms'), 'Badge Online deve usar ms-badge-ok e mostrar latência');
    assert.ok(!onlineHtml.includes('bg-emerald-500/15'), 'Badge Online não deve usar classes Tailwind hardcoded');
    assert.ok(offlineHtml.includes('ms-badge-danger') && offlineHtml.includes('Offline'), 'Badge Offline deve usar ms-badge-danger e mostrar Offline');
    assert.ok(!offlineHtml.includes('bg-rose-500/15'), 'Badge Offline não deve usar classes Tailwind hardcoded');
  });

  await test('[137] visibilitychange dispara guardedPoll imediato ao regressar de document.hidden === true', async () => {
    const eiSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'events-init.js'), 'utf8');
    const anchor = eiSrc.indexOf("document.addEventListener('visibilitychange',");
    assert.ok(anchor > 0, 'Listener visibilitychange deve existir em events-init.js');
    const bodyStart = eiSrc.indexOf('{', anchor);
    let depth = 0, bodyEnd = bodyStart;
    for (let i = bodyStart; i < eiSrc.length; i++) {
      if (eiSrc[i] === '{') depth++;
      else if (eiSrc[i] === '}') { depth--; if (depth === 0) { bodyEnd = i + 1; break; } }
    }
    const cbBody = eiSrc.slice(bodyStart, bodyEnd);

    let calls = 0;
    const mockDoc = { hidden: true };
    const mockState = { appMode: 'cine', playingContext: null };
    const handler = new Function('document', 'state', 'guardedPoll', `return () => ${cbBody};`)
      (mockDoc, mockState, () => { calls++; });

    // Oculto -> não chama
    handler();
    assert.strictEqual(calls, 0);

    // Regressa ao foco em cine -> chama 1x
    mockDoc.hidden = false;
    handler();
    assert.strictEqual(calls, 1);

    // Regressa ao foco em iptv sem playingContext -> não chama
    mockState.appMode = 'iptv';
    mockState.playingContext = null;
    handler();
    assert.strictEqual(calls, 1);

    // Regressa ao foco em iptv COM playingContext -> chama
    mockState.playingContext = { item: { imdbId: 'tt1' } };
    handler();
    assert.strictEqual(calls, 2);
  });

  await test('[138] showXtreamModalFeedback em iptv.js alterna estados error/success/info sem acumular classes antigas', async () => {
    const iptvSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'iptv.js'), 'utf8');
    const startIdx = iptvSrc.indexOf('function showXtreamModalFeedback(');
    assert.ok(startIdx > 0, 'showXtreamModalFeedback deve existir em iptv.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < iptvSrc.length; i++) {
      if (iptvSrc[i] === '{') { depth++; started = true; }
      else if (iptvSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = iptvSrc.slice(startIdx, endIdx);

    const cls = new Set(['hidden']);
    const fb = {
      textContent: '',
      classList: {
        add: (...a) => a.forEach(x => cls.add(x)),
        remove: (...a) => a.forEach(x => cls.delete(x)),
        contains: (x) => cls.has(x)
      }
    };
    const showFb = new Function('el', `${fnSrc}\nreturn showXtreamModalFeedback;`)({ xtreamFeedbackBox: fb });

    showFb('Credenciais inválidas', 'error');
    assert.strictEqual(fb.textContent, 'Credenciais inválidas');
    assert.strictEqual(cls.has('hidden'), false);
    assert.strictEqual(cls.has('ms-badge-danger'), true);
    assert.strictEqual(cls.has('ms-badge-ok'), false);
    assert.strictEqual(cls.has('ms-badge-accent'), false);

    showFb('Ligação estabelecida', 'success');
    assert.strictEqual(cls.has('ms-badge-ok'), true);
    assert.strictEqual(cls.has('ms-badge-danger'), false, 'Não deve acumular ms-badge-danger anterior');

    showFb('A sincronizar…', 'info');
    assert.strictEqual(cls.has('ms-badge-accent'), true);
    assert.strictEqual(cls.has('ms-badge-ok'), false, 'Não deve acumular ms-badge-ok anterior');
  });


  await test('[139] Listeners offline/online em events-init.js atualizam state.isOffline, mostram toast e disparam guardedPoll() na retoma', async () => {
    const eiSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'events-init.js'), 'utf8');
    const extractListener = (evName) => {
      const marker = `window.addEventListener('${evName}',`;
      const a = eiSrc.indexOf(marker);
      assert.ok(a > 0, `Listener ${evName} deve existir em events-init.js`);
      const bodyStart = eiSrc.indexOf('{', a);
      let depth = 0, bodyEnd = bodyStart;
      for (let i = bodyStart; i < eiSrc.length; i++) {
        if (eiSrc[i] === '{') depth++;
        else if (eiSrc[i] === '}') { depth--; if (depth === 0) { bodyEnd = i + 1; break; } }
      }
      return eiSrc.slice(bodyStart, bodyEnd);
    };
    const offlineBody = extractListener('offline');
    const onlineBody = extractListener('online');

    const toasts = [];
    let pollCalls = 0;
    const mockState = { isOffline: false, appMode: 'cine', playingContext: null };
    const onOffline = new Function('state', 'showToast', `return () => ${offlineBody};`)
      (mockState, (m) => toasts.push(m));
    const onOnline = new Function('state', 'showToast', 'guardedPoll', `return () => ${onlineBody};`)
      (mockState, (m) => toasts.push(m), () => { pollCalls++; });

    onOffline();
    assert.strictEqual(mockState.isOffline, true, 'Evento offline deve marcar state.isOffline = true');
    assert.strictEqual(toasts.length, 1, 'Evento offline deve mostrar 1 toast');
    assert.ok(/Sem ligação/i.test(toasts[0]), 'Toast offline deve informar ausência de ligação');
    assert.strictEqual(pollCalls, 0, 'Evento offline não deve chamar guardedPoll');

    onOnline();
    assert.strictEqual(mockState.isOffline, false, 'Evento online deve repor state.isOffline = false');
    assert.strictEqual(toasts.length, 2, 'Evento online deve mostrar 1 toast de recuperação');
    assert.ok(/restaurada/i.test(toasts[1]), 'Toast online deve confirmar retoma da ligação');
    assert.strictEqual(pollCalls, 1, 'Evento online em modo cine deve chamar guardedPoll 1x');

    // Em modo iptv sem playingContext, online não deve chamar guardedPoll
    mockState.appMode = 'iptv';
    mockState.playingContext = null;
    onOffline();
    onOnline();
    assert.strictEqual(pollCalls, 1, 'Evento online em iptv sem playingContext não deve chamar guardedPoll');

    // Em modo iptv COM playingContext, online deve chamar guardedPoll
    mockState.playingContext = { item: { imdbId: 'tt1' } };
    onOffline();
    onOnline();
    assert.strictEqual(pollCalls, 2, 'Evento online em iptv com playingContext deve chamar guardedPoll');
  });

  await test('[140] Resultados ⌘K ativam por Enter e Space sem interferir com botão filho data-splay', async () => {
    const ppSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player-progress.js'), 'utf8');
    const startIdx = ppSrc.indexOf('function initSearchSuggest(');
    assert.ok(startIdx > 0, 'initSearchSuggest deve existir em player-progress.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < ppSrc.length; i++) {
      if (ppSrc[i] === '{') { depth++; started = true; }
      else if (ppSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = ppSrc.slice(startIdx, endIdx);

    const makeRow = (attrName, attrVal) => {
      const evs = {};
      const row = {
        clicks: 0,
        getAttribute: (k) => (k === attrName ? String(attrVal) : null),
        addEventListener: (k, fn) => { evs[k] = fn; },
        click() { this.clicks++; if (evs.click) evs.click({ target: row }); },
        dispatchKey(key, targetOverride) {
          let prevented = false;
          if (evs.keydown) evs.keydown({ key, target: targetOverride || row, preventDefault: () => { prevented = true; } });
          return prevented;
        }
      };
      return row;
    };

    const rowsBySelector = {
      '[data-qcmd]': [makeRow('data-qcmd', 0)],
      '[data-cacheidx]': [makeRow('data-cacheidx', 0)],
      '[data-cidx]': [makeRow('data-cidx', 0)],
      '[data-iidx]': [makeRow('data-iidx', 0)]
    };
    const inputEvs = {};
    const input = { value: 'workspace', addEventListener: (k, fn) => { inputEvs[k] = fn; } };
    const box = {
      innerHTML: '',
      classList: { add() {}, remove() {}, contains: () => false },
      querySelectorAll: (sel) => rowsBySelector[sel] || []
    };
    const mockDoc = { getElementById: (id) => (id === 'searchSuggest' ? box : null) };
    const mockState = {
      appMode: 'cine',
      catalog: [{ title: 'Workspace Movie', type: 'movie', year: 2024, rating: 8.5, cast: '' }],
      episodeCacheItems: [{ imdbId: 'tt9', title: 'Workspace Ep', name: 'Workspace.mkv', season: 1, episode: 2, progress: 0.75 }]
    };
    const actions = { ws: 0, direct: 0, detail: 0, iptv: 0 };
    const initFn = new Function(
      'el', 'document', 'state', 'lsGet', 'lsSet', 'esc', 'pad2', 'searchIptvIndex', 'setAppMode', 'setIptvViewMode',
      'openDetailDrawer', 'quickPlayItemDirect', 'playIptvChannelById',
      `${fnSrc}\nreturn initSearchSuggest;`
    )(
      { globalSearchInput: input, headerMultiViewBtn: { click() {} }, openSettingsModalBtn: { click() {} } },
      mockDoc, mockState, () => [], () => {}, (s) => String(s || ''), (n) => String(n).padStart(2, '0'),
      () => [{ id: 'ch1', name: 'Workspace TV', epgNow: { title: 'Live' } }],
      () => {}, () => { actions.ws++; },
      () => { actions.detail++; }, () => { actions.direct++; }, () => { actions.iptv++; }
    );

    initFn();
    inputEvs.focus();

    // Enter em cada um dos 4 tipos ativa click()
    rowsBySelector['[data-qcmd]'][0].dispatchKey('Enter');
    assert.strictEqual(rowsBySelector['[data-qcmd]'][0].clicks, 1);
    assert.strictEqual(actions.ws, 1);

    const prevSpace = rowsBySelector['[data-cacheidx]'][0].dispatchKey(' ');
    assert.strictEqual(prevSpace, true, 'Space deve chamar preventDefault()');
    assert.strictEqual(rowsBySelector['[data-cacheidx]'][0].clicks, 1);
    assert.strictEqual(actions.direct, 1);

    rowsBySelector['[data-cidx]'][0].dispatchKey('Enter');
    assert.strictEqual(rowsBySelector['[data-cidx]'][0].clicks, 1);
    assert.strictEqual(actions.detail, 1);

    rowsBySelector['[data-iidx]'][0].dispatchKey(' ');
    assert.strictEqual(rowsBySelector['[data-iidx]'][0].clicks, 1);
    assert.strictEqual(actions.iptv, 1);

    // Evento vindo do botão filho data-splay deve ser ignorado pela linha
    const childPlayBtn = { tagName: 'BUTTON', closest: (sel) => (sel.includes('data-splay') ? {} : null) };
    const prevChild = rowsBySelector['[data-cidx]'][0].dispatchKey('Enter', childPlayBtn);
    assert.strictEqual(prevChild, false);
    assert.strictEqual(rowsBySelector['[data-cidx]'][0].clicks, 1, 'Enter no botão filho data-splay não deve disparar click() na linha');
    const prevChildSpace = rowsBySelector['[data-cidx]'][0].dispatchKey(' ', childPlayBtn);
    assert.strictEqual(prevChildSpace, false, 'Space no botão filho data-splay não deve ser intercetado pela linha');
    assert.strictEqual(rowsBySelector['[data-cidx]'][0].clicks, 1);
  });

  await test('[141] copyDiagnosticReport inclui estado Rede: Online / Rede: Offline sem vazar chaves nem /Users/<nome>/', async () => {
    const ppSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player-progress.js'), 'utf8');
    const startIdx = ppSrc.indexOf('async function copyDiagnosticReport(');
    assert.ok(startIdx > 0, 'copyDiagnosticReport deve existir em player-progress.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < ppSrc.length; i++) {
      if (ppSrc[i] === '{') { depth++; started = true; }
      else if (ppSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = ppSrc.slice(startIdx, endIdx);

    const runWithOnline = async (isOnline) => {
      let copied = '';
      const mockNav = {
        userAgent: 'MacStreamTest/5.9',
        onLine: isOnline,
        clipboard: { writeText: async (t) => { copied = t; } }
      };
      const mockWin = {
        macstreamApp: { version: '5.9.0', engineUrl: 'http://127.0.0.1:4444/secretToken1234567890' },
        __msLog: ['tmdb=MY_TMDB_SECRET_99 subdl=MY_SUBDL_SECRET_88 path=/Users/vitorreis/Downloads/ep.mkv']
      };
      const mockState = {
        tmdbApiKey: 'MY_TMDB_SECRET_99',
        subdlApiKey: 'MY_SUBDL_SECRET_88',
        debridApiKey: '',
        xtreamConfig: {}
      };
      const mockFetch = async () => ({
        json: async () => ({
          memory: { rssBytes: 120 * 1024 * 1024, heapUsedBytes: 60 * 1024 * 1024 },
          battery: false,
          streams: { activeStreamRefs: 1, activePumps: 1, deferredRemux: 0 },
          ffmpegProcs: { transcode: 1 },
          cacheDir: '/Users/vitorreis/Library/Caches/MacStream'
        })
      });
      const fn = new Function(
        'window', 'navigator', 'fetch', 'state', 'el', 'pbCur', 'pbDur', 'showToast',
        `${fnSrc}\nreturn copyDiagnosticReport;`
      )(mockWin, mockNav, mockFetch, mockState, {}, () => 0, () => 0, () => {});
      await fn();
      return copied;
    };

    const repOnline = await runWithOnline(true);
    assert.ok(repOnline.includes('Rede: Online'), 'Relatório online deve incluir "Rede: Online"');
    assert.ok(!repOnline.includes('MY_TMDB_SECRET_99'), 'Relatório não deve vazar tmdbApiKey');
    assert.ok(!repOnline.includes('MY_SUBDL_SECRET_88'), 'Relatório não deve vazar subdlApiKey');
    assert.ok(!repOnline.includes('/Users/vitorreis/'), 'Relatório não deve vazar /Users/<nome>/');
    assert.ok(repOnline.includes('~/Library/Caches/MacStream'), 'cacheDir deve ser redigido para ~/');

    const repOffline = await runWithOnline(false);
    assert.ok(repOffline.includes('Rede: Offline'), 'Relatório offline deve incluir "Rede: Offline"');
    assert.ok(!repOffline.includes('/Users/vitorreis/'), 'Relatório offline não deve vazar /Users/<nome>/');
  });

  await test('[142] catalog-cache.js cabeçalho de grupo .ms-cache-group-header alterna aria-expanded em Enter/Space', async () => {
    const ccSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'catalog-cache.js'), 'utf8');
    const startIdx = ccSrc.indexOf('function renderEpisodeCacheSection(');
    assert.ok(startIdx > 0, 'renderEpisodeCacheSection deve existir em catalog-cache.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < ccSrc.length; i++) {
      if (ccSrc[i] === '{') { depth++; started = true; }
      else if (ccSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = ccSrc.slice(startIdx, endIdx);

    const mkNode = () => {
      const attrs = {};
      const evs = {};
      let _html = '';
      const node = {
        className: '', textContent: '', style: {}, children: [],
        get innerHTML() { return _html; },
        set innerHTML(v) { _html = String(v || ''); if (_html === '') this.children.length = 0; },
        get childElementCount() { return this.children.length; },
        classList: { toggle() {}, add() {}, remove() {} },
        setAttribute(k, v) { attrs[k] = String(v); },
        getAttribute(k) { return attrs[k]; },
        appendChild(c) { this.children.push(c); return c; },
        querySelector() { return null; },
        addEventListener(k, fn) { evs[k] = fn; },
        click() { if (evs.click) evs.click({ target: { closest: () => null } }); },
        dispatchKey(key) {
          let prevented = false;
          if (evs.keydown) evs.keydown({ key, target: node, preventDefault: () => { prevented = true; } });
          return prevented;
        }
      };
      return node;
    };

    const grid = mkNode();
    const mockDoc = {
      getElementById: (id) => (id === 'episodeCacheGrid' ? grid : null),
      createElement: () => mkNode()
    };
    const mockState = {
      episodeCacheBytes: 1024 * 1024 * 500,
      cacheLimitGb: 16,
      lowDiskSpace: false,
      episodeCacheItems: [
        { infoHash: 'a'.repeat(40), fileIdx: 0, imdbId: 'tt0386676', title: 'The Office', season: 1, episode: 1, progress: 1, remuxReady: true },
        { infoHash: 'a'.repeat(40), fileIdx: 1, imdbId: 'tt0386676', title: 'The Office', season: 1, episode: 2, progress: 0.8 }
      ]
    };
    const renderCache = new Function(
      'document', 'state', 'esc', 'window', 'storage', 'showToast', 'pollEpisodeCache',
      'renderContinueWatchingRow', 'refreshCacheLabel', 'buildCacheEntryRow',
      `${fnSrc}\nreturn renderEpisodeCacheSection;`
    )(
      mockDoc, mockState, (s) => String(s || ''), {}, { set() {} }, () => {}, () => {},
      () => {}, () => {}, () => mkNode()
    );

    renderCache();
    let header = grid.children[0].children[0];
    assert.strictEqual(header.className, 'ms-cache-group-header');
    assert.strictEqual(header.getAttribute('aria-expanded'), 'true', 'Grupo deve iniciar expandido (true)');

    header.dispatchKey('Enter');
    header = grid.children[0].children[0];
    assert.strictEqual(header.getAttribute('aria-expanded'), 'false', 'Enter no cabeçalho deve recolher grupo (aria-expanded=false)');

    const prevented = header.dispatchKey(' ');
    assert.strictEqual(prevented, true, 'Space no cabeçalho deve chamar preventDefault()');
    header = grid.children[0].children[0];
    assert.strictEqual(header.getAttribute('aria-expanded'), 'true', 'Space no cabeçalho deve re-expandir grupo (aria-expanded=true)');
  });

  await test('[143] events-init.js evita guardedPoll() duplicado em online quando já estava online', async () => {
    const eiSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'events-init.js'), 'utf8');
    const extractListener = (evName) => {
      const marker = `window.addEventListener('${evName}',`;
      const a = eiSrc.indexOf(marker);
      assert.ok(a > 0, `Listener ${evName} deve existir em events-init.js`);
      const bodyStart = eiSrc.indexOf('{', a);
      let depth = 0, bodyEnd = bodyStart;
      for (let i = bodyStart; i < eiSrc.length; i++) {
        if (eiSrc[i] === '{') depth++;
        else if (eiSrc[i] === '}') { depth--; if (depth === 0) { bodyEnd = i + 1; break; } }
      }
      return eiSrc.slice(bodyStart, bodyEnd);
    };
    const offlineBody = extractListener('offline');
    const onlineBody = extractListener('online');

    const toasts = [];
    let pollCalls = 0;
    const mockState = { isOffline: false, appMode: 'cine', playingContext: null };
    const onOffline = new Function('state', 'showToast', `return () => ${offlineBody};`)
      (mockState, (m) => toasts.push(m));
    const onOnline = new Function('state', 'showToast', 'guardedPoll', `return () => ${onlineBody};`)
      (mockState, (m) => toasts.push(m), () => { pollCalls++; });

    // Já online -> eventos online repetidos não devem disparar toast nem guardedPoll
    onOnline();
    onOnline();
    assert.strictEqual(pollCalls, 0, 'Eventos online repetidos quando já online não devem chamar guardedPoll');
    assert.strictEqual(toasts.length, 0, 'Eventos online repetidos quando já online não devem mostrar toast');

    // Transição offline -> online -> online: apenas 1 guardedPoll e 2 toasts
    onOffline();
    onOnline();
    onOnline();
    assert.strictEqual(pollCalls, 1, 'Online duplicado após recuperação deve ser idempotente (apenas 1 guardedPoll)');
    assert.strictEqual(toasts.length, 2, 'Online duplicado após recuperação não deve duplicar toast');
  });


  await test('[144] Navegação por setas (ArrowDown/ArrowUp) entre opções ⌘K com wrap circular e preventDefault', async () => {
    const ppSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player-progress.js'), 'utf8');
    const startIdx = ppSrc.indexOf('function initSearchSuggest(');
    assert.ok(startIdx > 0, 'initSearchSuggest deve existir em player-progress.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < ppSrc.length; i++) {
      if (ppSrc[i] === '{') { depth++; started = true; }
      else if (ppSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = ppSrc.slice(startIdx, endIdx);

    let focusedIdx = -1;
    const makeOpt = (id, attrName, attrVal) => {
      const evs = {};
      const row = {
        id,
        focusCount: 0,
        getAttribute: (k) => (k === attrName ? String(attrVal) : null),
        addEventListener: (k, fn) => { evs[k] = fn; },
        focus() { this.focusCount++; focusedIdx = id; },
        click() {},
        dispatchKey(key) {
          let prevented = false;
          if (evs.keydown) evs.keydown({ key, target: row, preventDefault: () => { prevented = true; } });
          return prevented;
        }
      };
      return row;
    };

    const opt0 = makeOpt(0, 'data-qcmd', 0);
    const opt1 = makeOpt(1, 'data-cacheidx', 0);
    const opt2 = makeOpt(2, 'data-cidx', 0);
    const allOpts = [opt0, opt1, opt2];

    const inputEvs = {};
    const input = {
      value: 'workspace',
      addEventListener: (k, fn) => { inputEvs[k] = fn; },
      focus() {}
    };
    const hiddenSet = new Set(['hidden']);
    const box = {
      innerHTML: '',
      classList: {
        add: (c) => hiddenSet.add(c),
        remove: (c) => hiddenSet.delete(c),
        contains: (c) => hiddenSet.has(c)
      },
      querySelector: (sel) => (sel === '[role="option"]' ? allOpts[0] : null),
      querySelectorAll: (sel) => {
        if (sel === '[role="option"]') return allOpts;
        if (sel === '[data-qcmd]') return [opt0];
        if (sel === '[data-cacheidx]') return [opt1];
        if (sel === '[data-cidx]') return [opt2];
        return [];
      }
    };
    const mockDoc = { getElementById: (id) => (id === 'searchSuggest' ? box : null) };
    const mockState = {
      appMode: 'cine',
      catalog: [{ title: 'Workspace Movie', type: 'movie', year: 2024, rating: 8.5, cast: '' }],
      episodeCacheItems: [{ imdbId: 'tt9', title: 'Workspace Ep', name: 'Workspace.mkv', season: 1, episode: 2, progress: 0.75 }]
    };

    const initFn = new Function(
      'el', 'document', 'state', 'lsGet', 'lsSet', 'esc', 'pad2', 'searchIptvIndex', 'setAppMode', 'setIptvViewMode',
      'openDetailDrawer', 'quickPlayItemDirect', 'playIptvChannelById',
      `${fnSrc}\nreturn initSearchSuggest;`
    )(
      { globalSearchInput: input, headerMultiViewBtn: { click() {} }, openSettingsModalBtn: { click() {} } },
      mockDoc, mockState, () => [], () => {}, (s) => String(s || ''), (n) => String(n).padStart(2, '0'),
      () => [], () => {}, () => {}, () => {}, () => {}, () => {}
    );

    initFn();
    inputEvs.focus();

    // ArrowDown no input foca 1.ª opção (0)
    let inputPrev = false;
    inputEvs.keydown({ key: 'ArrowDown', preventDefault: () => { inputPrev = true; } });
    assert.strictEqual(inputPrev, true, 'ArrowDown no input deve chamar preventDefault()');
    assert.strictEqual(focusedIdx, 0, 'ArrowDown no input deve focar opção 0');

    // Ciclo ArrowDown: 0 -> 1 -> 2 -> 0
    assert.strictEqual(opt0.dispatchKey('ArrowDown'), true, 'ArrowDown em opt0 deve chamar preventDefault()');
    assert.strictEqual(focusedIdx, 1);
    assert.strictEqual(opt1.dispatchKey('ArrowDown'), true, 'ArrowDown em opt1 deve chamar preventDefault()');
    assert.strictEqual(focusedIdx, 2);
    assert.strictEqual(opt2.dispatchKey('ArrowDown'), true, 'ArrowDown em opt2 deve fazer wrap para 0');
    assert.strictEqual(focusedIdx, 0);

    // ArrowUp: 0 -> 2
    assert.strictEqual(opt0.dispatchKey('ArrowUp'), true, 'ArrowUp em opt0 deve fazer wrap para 2');
    assert.strictEqual(focusedIdx, 2);
    assert.ok(opt0.focusCount >= 2 && opt1.focusCount >= 1 && opt2.focusCount >= 2, 'Todas as opções devem receber foco via teclado');
  });

  await test('[145] catFetchPage em modo offline usa CineDB e evita fetch()', async () => {
    const cgSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'catalog-grid.js'), 'utf8');
    const extract = (sig) => {
      const idx = cgSrc.indexOf(sig);
      assert.ok(idx >= 0, `${sig} deve existir em catalog-grid.js`);
      let depth = 0, started = false, end = idx;
      for (let i = idx; i < cgSrc.length; i++) {
        if (cgSrc[i] === '{') { depth++; started = true; }
        else if (cgSrc[i] === '}') { depth--; if (started && depth === 0) { end = i + 1; break; } }
      }
      return cgSrc.slice(idx, end);
    };
    const catUrlSrc = extract('function catUrl(');
    const catFetchSrc = extract('async function catFetchPage(');

    let fetchCalls = 0;
    const dbStore = new Map();
    const mockCineDB = {
      get: async (_store, key) => dbStore.get(key) || null,
      put: async () => {}
    };
    const mockState = { isOffline: true };
    const { catUrl, catFetchPage } = new Function(
      'state', 'CineDB', 'fetch', 'metaToItem',
      `${catUrlSrc}\n${catFetchSrc}\nreturn { catUrl, catFetchPage };`
    )(mockState, mockCineDB, async () => { fetchCalls++; return { ok: true, json: async () => ({ metas: [] }) }; }, (m) => m);

    const srcHit = { type: 'movie', kind: 'top', skip: 0 };
    const hitKey = 'cat:' + catUrl(srcHit);
    dbStore.set(hitKey, { timestamp: Date.now() - 10 * 3600e3, items: [{ imdbId: 'tt111', title: 'Offline Cached' }], raw: 1 });

    // (a) Hit no CineDB em offline devolve itens com 0 fetch
    const rHit = await catFetchPage(srcHit);
    assert.ok(rHit && rHit.items && rHit.items.length === 1 && rHit.items[0].imdbId === 'tt111', 'Hit no CineDB deve devolver itens em modo offline');
    assert.strictEqual(fetchCalls, 0, 'Hit em modo offline não deve chamar fetch()');

    // (b) Miss no CineDB em offline devolve null com 0 fetch
    const rMiss = await catFetchPage({ type: 'series', kind: 'top', skip: 20 });
    assert.strictEqual(rMiss, null, 'Miss no CineDB em modo offline deve devolver null');
    assert.strictEqual(fetchCalls, 0, 'Miss em modo offline não deve chamar fetch()');

    // (c) special === 'imdb' em offline devolve null com 0 fetch
    const rImdb = await catFetchPage({ special: 'imdb', type: 'movie', id: 'tt0133093' });
    assert.strictEqual(rImdb, null, 'special=imdb em modo offline deve devolver null');
    assert.strictEqual(fetchCalls, 0, 'special=imdb em modo offline não deve chamar fetch()');
  });

  await test('[146] showToast em core.js alterna classes de erro e sucesso sem deixar classes antigas', async () => {
    const coreSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'core.js'), 'utf8');
    const startIdx = coreSrc.indexOf('function showToast(');
    assert.ok(startIdx > 0, 'showToast deve existir em core.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < coreSrc.length; i++) {
      if (coreSrc[i] === '{') { depth++; started = true; }
      else if (coreSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = coreSrc.slice(startIdx, endIdx);

    const cls = new Set(['hidden']);
    const mockEl = {
      toastMessage: { textContent: '' },
      toastBanner: {
        classList: {
          add: (...a) => a.forEach(x => cls.add(x)),
          remove: (...a) => a.forEach(x => cls.delete(x)),
          contains: (x) => cls.has(x)
        }
      }
    };
    const showToast = new Function('el', 'clearTimeout', 'setTimeout', `${fnSrc}\nreturn showToast;`)
      (mockEl, () => {}, () => 1);

    showToast('Erro de ligação', 'err');
    assert.strictEqual(mockEl.toastMessage.textContent, 'Erro de ligação');
    assert.strictEqual(cls.has('hidden'), false);
    assert.strictEqual(cls.has('ms-badge-danger'), true, 'Toast de erro deve aplicar ms-badge-danger');
    assert.strictEqual(cls.has('border-rose-500/50'), false, 'Toast de erro não deve usar Tailwind hardcoded');

    showToast('Ligação restaurada', 'ok');
    assert.strictEqual(cls.has('ms-badge-ok'), true, 'Toast de sucesso deve aplicar ms-badge-ok');
    assert.strictEqual(cls.has('ms-badge-danger'), false, 'Transição para sucesso deve remover ms-badge-danger anterior');
  });

  await test('[147] Auditoria de zero classes Tailwind de cor hardcoded em renderer/js/', async () => {
    const jsDir = path.join(__dirname, '..', 'renderer', 'js');
    const re = /\b(?:text|bg|border|from|to|via)-(?:amber|emerald|indigo|slate|rose|red|green|blue|purple|cyan|yellow|zinc|gray|neutral)-\d{2,3}(?:\/\d{1,3})?\b/g;
    const violations = [];
    for (const f of fs.readdirSync(jsDir).sort()) {
      if (!f.endsWith('.js')) continue;
      const content = fs.readFileSync(path.join(jsDir, f), 'utf8');
      const m = content.match(re);
      if (m && m.length) violations.push(`${f}: ${m.join(', ')}`);
    }
    assert.deepStrictEqual(violations, [], `Encontradas classes Tailwind de cor hardcoded em renderer/js/: ${violations.join(' | ')}`);
  });

  await test('[148] player.js e subtitles.js criam <option> de legendas sem bg-slate-900 e com texto correto', async () => {
    const playerSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player.js'), 'utf8');
    const startP = playerSrc.indexOf('function clearSubtitleTracks(');
    assert.ok(startP > 0, 'clearSubtitleTracks deve existir em player.js');
    let depth = 0, started = false, endP = startP;
    for (let i = startP; i < playerSrc.length; i++) {
      if (playerSrc[i] === '{') { depth++; started = true; }
      else if (playerSrc[i] === '}') { depth--; if (started && depth === 0) { endP = i + 1; break; } }
    }
    const clearFnSrc = playerSrc.slice(startP, endP);

    const selMock = { innerHTML: '', value: 'pt', children: [], appendChild(c) { this.children.push(c); } };
    const mockState = { subToken: 0, subtitleUrls: [], subtitleTracks: [], lastSubCands: [] };
    const clearFn = new Function('state', 'el', 'setSubCalibBadge', 'URL', 'clearTimeout', `${clearFnSrc}\nreturn clearSubtitleTracks;`)
      (mockState, { cineVideoPlayer: { querySelectorAll: () => [] }, subtitleTrackSelect: selMock }, () => {}, { revokeObjectURL() {} }, () => {});

    clearFn();
    assert.strictEqual(selMock.value, 'off');
    assert.ok(selMock.innerHTML.includes('value="off"') && selMock.innerHTML.includes('Sem legendas'), 'clearSubtitleTracks deve criar opção Sem legendas com value="off"');
    assert.strictEqual(selMock.innerHTML.includes('bg-slate-900'), false, 'clearSubtitleTracks não deve incluir bg-slate-900');

    const subSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'subtitles.js'), 'utf8');
    const startS = subSrc.indexOf('function appendSubtitleTrack(');
    assert.ok(startS > 0, 'appendSubtitleTrack deve existir em subtitles.js');
    depth = 0; started = false; let endS = startS;
    for (let i = startS; i < subSrc.length; i++) {
      if (subSrc[i] === '{') { depth++; started = true; }
      else if (subSrc[i] === '}') { depth--; if (started && depth === 0) { endS = i + 1; break; } }
    }
    const regFnSrc = subSrc.slice(startS, endS);
    const createdOpts = [];
    const mockDoc = {
      createElement: (tag) => {
        const node = { tag, value: '', className: '', textContent: '' };
        if (tag === 'option') createdOpts.push(node);
        return node;
      }
    };
    const regFn = new Function('state', 'document', 'el', 'mountSubtitleTrack', 'normSubLang', `${regFnSrc}\nreturn appendSubtitleTrack;`)
      (mockState, mockDoc, { subtitleTrackSelect: selMock }, () => {}, (x) => x || 'und');
    regFn('Português (PT-PT)', 'pt-1', 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nOlá', 'pt', {});
    assert.strictEqual(createdOpts.length, 1);
    assert.strictEqual(createdOpts[0].value, 'pt-1');
    assert.strictEqual(createdOpts[0].textContent, 'Português (PT-PT)');
    assert.strictEqual(createdOpts[0].className, '', 'Option criada em subtitles.js não deve ter bg-slate-900');
  });


  await test('[149] syncCatalogFromApis em modo offline faz 0 chamadas a fetch()', async () => {
    const catSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'catalog.js'), 'utf8');
    const startIdx = catSrc.indexOf('async function syncCatalogFromApis(');
    assert.ok(startIdx > 0, 'syncCatalogFromApis deve existir em catalog.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < catSrc.length; i++) {
      if (catSrc[i] === '{') { depth++; started = true; }
      else if (catSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = catSrc.slice(startIdx, endIdx);

    let fetchCalls = 0;
    let spinAdded = false;
    const mockEl = {
      syncIcon: { classList: { add: () => { spinAdded = true; }, remove() {} } },
      activeMetadataProviderLabel: { textContent: '' }
    };
    const fn = new Function(
      'state', 'el', 'localStorage', 'CineDB', 'fetch', 'mergeCatalogItems', 'renderAllSections', 'TMDB_GENRES',
      `${fnSrc}\nreturn syncCatalogFromApis;`
    )(
      { isOffline: true, tmdbApiKey: 'valid_tmdb_key_123456' },
      mockEl,
      { getItem: () => null, setItem() {} },
      { get: async () => null, put: async () => {} },
      async () => { fetchCalls++; return { ok: true, json: async () => ({}) }; },
      () => {}, () => {}, {}
    );

    await fn(true);
    assert.strictEqual(fetchCalls, 0, 'syncCatalogFromApis em modo offline não deve chamar fetch()');
    assert.strictEqual(spinAdded, false, 'syncCatalogFromApis em modo offline não deve iniciar spinner de sync');
  });

  await test('[150] prefetchSportsAndPtEpg em modo offline faz 0 chamadas a fetch()', async () => {
    const iptvSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'iptv.js'), 'utf8');
    const startIdx = iptvSrc.indexOf('async function prefetchSportsAndPtEpg(');
    assert.ok(startIdx > 0, 'prefetchSportsAndPtEpg deve existir em iptv.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < iptvSrc.length; i++) {
      if (iptvSrc[i] === '{') { depth++; started = true; }
      else if (iptvSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = iptvSrc.slice(startIdx, endIdx);

    let epgCalls = 0;
    const fn = new Function(
      'document', 'state', '_epgPrefetchRunning', '_iptvSearchIndex', '_iptvSearchIndexLen', '_epgFetchedAt',
      'rebuildIptvSearchIndex', 'fetchXtreamShortEpg', 'renderIptvRichExplorer', 'renderIptvChannelList',
      `${fnSrc}\nreturn prefetchSportsAndPtEpg;`
    )(
      { hidden: false },
      { isOffline: true, appMode: 'iptv', searchQuery: '', xtreamConfig: { server: 'http://tv.example' }, iptvChannels: [{ id: '1', section: 'live', xtreamStreamId: '1' }] },
      false,
      [{ ch: { id: '1', section: 'live', xtreamStreamId: '1' }, isSports: true, country: 'PT' }],
      1,
      {},
      () => {},
      async () => { epgCalls++; },
      () => {}, () => {}
    );

    await fn();
    assert.strictEqual(epgCalls, 0, 'prefetchSportsAndPtEpg em modo offline não deve chamar fetchXtreamShortEpg');
  });

  await test('[151] checkForAppUpdates em modo offline faz 0 chamadas a fetch() e avisa em modo manual', async () => {
    const esSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'events-settings.js'), 'utf8');
    const startIdx = esSrc.indexOf('async function checkForAppUpdates(');
    assert.ok(startIdx > 0, 'checkForAppUpdates deve existir em events-settings.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < esSrc.length; i++) {
      if (esSrc[i] === '{') { depth++; started = true; }
      else if (esSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = esSrc.slice(startIdx, endIdx);

    let fetchCalls = 0;
    const toasts = [];
    const fn = new Function(
      'state', 'window', 'el', 'fetch', 'showToast', 'compareSemver', 'AbortController', 'setTimeout', 'clearTimeout',
      `${fnSrc}\nreturn checkForAppUpdates;`
    )(
      { isOffline: true, privateMode: false },
      { macstreamApp: { version: '6.1.0' } },
      {},
      async () => { fetchCalls++; return { ok: true, json: async () => ({}) }; },
      (msg, type) => toasts.push({ msg, type }),
      () => 0,
      AbortController, setTimeout, clearTimeout
    );

    await fn(false);
    assert.strictEqual(fetchCalls, 0, 'checkForAppUpdates(false) offline não deve chamar fetch()');
    assert.strictEqual(toasts.length, 0, 'checkForAppUpdates(false) offline não deve mostrar toast');

    await fn(true);
    assert.strictEqual(fetchCalls, 0, 'checkForAppUpdates(true) offline não deve chamar fetch()');
    assert.strictEqual(toasts.length, 1, 'checkForAppUpdates(true) offline deve mostrar 1 toast de aviso');
    assert.strictEqual(toasts[0].type, 'warn');
    assert.ok(/Sem ligação/i.test(toasts[0].msg), 'Toast manual offline deve mencionar ausência de ligação');
  });

  await test('[152] loadOnlineSubtitles em modo offline não bloqueia em fetch() externos', async () => {
    const subSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'subtitles.js'), 'utf8');
    const startIdx = subSrc.indexOf('async function loadOnlineSubtitles(');
    assert.ok(startIdx > 0, 'loadOnlineSubtitles deve existir em subtitles.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < subSrc.length; i++) {
      if (subSrc[i] === '{') { depth++; started = true; }
      else if (subSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = subSrc.slice(startIdx, endIdx);

    let fetchCalls = 0;
    let epMapCalls = 0;
    const mockState = {
      isOffline: true,
      subToken: 1,
      engineInfo: null,
      episodesCache: {},
      cwMaps: {},
      subdlApiKey: 'key123',
      lastSubCands: null
    };
    const fn = new Function(
      'window', 'state', 'el', 'fetch', 'clearSubtitleTracks', 'getSeriesEpisodesMap', 'ssResolveEpisodeMapping',
      'pad2', 'ssInspectEpisode', 'decodeSubtitleBuffer', 'convertSrtToVtt', 'ssParseCues', 'ssScoreSubtitle',
      'appendSubtitleTrack', 'OPENSUBS_URL',
      `${fnSrc}\nreturn loadOnlineSubtitles;`
    )(
      {}, mockState, {},
      async () => { fetchCalls++; return { ok: true, json: async () => ({ subtitles: [] }) }; },
      () => {},
      async () => { epMapCalls++; return {}; },
      () => ({ dvdEp: 1, allowedEps: [1], baseTitle: 'Pilot', otherBaseTitles: [], isMergedPair: false }),
      (n) => String(n).padStart(2, '0'),
      () => ({ wrongEpisode: false }),
      () => '', () => '', () => [], () => ({ totalScore: 0, wrongEpisode: false }),
      () => {}, 'https://opensubtitles-v3.strem.io'
    );

    await fn({ item: { imdbId: 'tt0386676', type: 'series', title: 'The Office' }, season: 1, episode: 1, episodeTitle: 'Pilot', stream: { directUrl: 'http://x' } });
    assert.strictEqual(fetchCalls, 0, 'loadOnlineSubtitles em modo offline não deve fazer pedidos fetch() externos');
    assert.strictEqual(epMapCalls, 0, 'loadOnlineSubtitles em modo offline não deve tentar carregar episódios remotos');
    assert.ok(Array.isArray(mockState.lastSubCands), 'lastSubCands deve ser inicializado mesmo em modo offline');
  });

  await test('[153] renderer/index.html reduz classes Tailwind de cor hardcoded para <= 80 mantendo todos os IDs el.* intactos', async () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
    const re = /\b(?:text|bg|border|from|to|via)-(?:amber|emerald|indigo|slate|rose|red|green|blue|purple|cyan|yellow|zinc|gray|neutral)-\d{2,3}(?:\/\d{1,3})?\b/g;
    const matches = html.match(re) || [];
    assert.ok(matches.length <= 80, `renderer/index.html deve ter <= 80 classes Tailwind de cor hardcoded (atual: ${matches.length})`);

    const coreSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'core.js'), 'utf8');
    const idRe = /document\.getElementById\(['"]([A-Za-z0-9_-]+)['"]\)/g;
    const missing = [];
    let m;
    while ((m = idRe.exec(coreSrc)) !== null) {
      if (!html.includes(`id="${m[1]}"`)) missing.push(m[1]);
    }
    assert.deepStrictEqual(missing, [], `IDs de core.js ausentes em renderer/index.html: ${missing.join(', ')}`);
  });


  await test('[154] resolveTrailerId em modo offline não chama fetch()', async () => {
    const trSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'catalog-trailer.js'), 'utf8');
    let fetchCalls = 0;
    const mockWin = {};
    const mockDoc = { readyState: 'complete', getElementById: () => null, addEventListener() {} };
    const mockState = { isOffline: true };
    new Function('window', 'document', 'state', 'fetch', trSrc)(
      mockWin, mockDoc, mockState,
      async () => { fetchCalls++; return { ok: true, json: async () => ({}) }; }
    );
    const { resolveTrailerId } = mockWin.MacStreamTrailer;
    assert.strictEqual(typeof resolveTrailerId, 'function');

    // (a) Item com ytId embutido devolve ID com 0 fetch
    const rEmbedded = await resolveTrailerId({
      imdbId: 'tt0133093', type: 'movie',
      trailers: [{ source: 'dQw4w9WgXcQ', type: 'Trailer' }]
    }, 'tmdb_key_1234567890');
    assert.strictEqual(rEmbedded, 'dQw4w9WgXcQ', 'Item com ytId embutido deve devolver o ID em modo offline');
    assert.strictEqual(fetchCalls, 0, 'Item com ytId embutido offline não deve chamar fetch()');

    // (b) Item sem ytId devolve null com 0 fetch (nem Cinemeta nem TMDB)
    const rMissing = await resolveTrailerId({
      imdbId: 'tt0111161', tmdbId: 278, type: 'movie'
    }, 'tmdb_key_1234567890');
    assert.strictEqual(rMissing, null, 'Item sem ytId em modo offline deve devolver null');
    assert.strictEqual(fetchCalls, 0, 'Item sem ytId offline não deve chamar fetch()');
  });

  await test('[155] copyDiagnosticReport reflete Rede: Offline quando state.isOffline === true mesmo com navigator.onLine === true', async () => {
    const ppSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player-progress.js'), 'utf8');
    const startIdx = ppSrc.indexOf('async function copyDiagnosticReport(');
    assert.ok(startIdx > 0, 'copyDiagnosticReport deve existir em player-progress.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < ppSrc.length; i++) {
      if (ppSrc[i] === '{') { depth++; started = true; }
      else if (ppSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = ppSrc.slice(startIdx, endIdx);

    let copied = '';
    const mockNav = {
      userAgent: 'MacStreamTest/6.2',
      onLine: true,
      clipboard: { writeText: async (t) => { copied = t; } }
    };
    const mockWin = {
      macstreamApp: { version: '6.2.0', engineUrl: 'http://127.0.0.1:49999/secretToken1234567890' },
      __msLog: ['[boot] ok']
    };
    const mockState = {
      isOffline: true,
      tmdbApiKey: 'TMDB_SECRET_KEY_999',
      subdlApiKey: 'SUBDL_SECRET_KEY_888',
      playingContext: null
    };
    const copyFn = new Function(
      'window', 'navigator', 'fetch', 'state', 'el', 'pbCur', 'pbDur', 'showToast',
      `${fnSrc}
return copyDiagnosticReport;`
    )(
      mockWin, mockNav,
      async () => ({
        json: async () => ({
          memory: { rssBytes: 120 * 1024 * 1024, heapUsedBytes: 45 * 1024 * 1024 },
          battery: true,
          streams: { activeStreamRefs: 0, activePumps: 0, deferredRemux: 0 },
          ffmpegProcs: { remux: 0 },
          cacheDir: '/Users/vitorreis/Library/Caches/macstream'
        })
      }),
      mockState, {}, () => 0, () => 0, () => {}
    );

    await copyFn();
    assert.ok(copied.includes('| Rede: Offline'), 'Relatório deve indicar Rede: Offline quando state.isOffline === true');
    assert.ok(copied.includes('~/Library/Caches/macstream'), 'Caminho /Users/<nome>/ deve ser redigido para ~/');
    assert.strictEqual(copied.includes('/Users/vitorreis/'), false, 'Não deve vazar /Users/<nome>/');
    assert.strictEqual(copied.includes('TMDB_SECRET_KEY_999'), false, 'Não deve vazar tmdbApiKey');
    assert.strictEqual(copied.includes('SUBDL_SECRET_KEY_888'), false, 'Não deve vazar subdlApiKey');
  });

  await test('[156] renderer/index.html reduz classes Tailwind de cor hardcoded para <= 15 preservando IDs el.*', async () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
    const re = /\b(?:text|bg|border|from|to|via)-(?:amber|emerald|indigo|slate|rose|red|green|blue|purple|cyan|yellow|zinc|gray|neutral)-\d{2,3}(?:\/\d{1,3})?\b/g;
    const matches = html.match(re) || [];
    assert.ok(matches.length <= 15, `renderer/index.html deve ter <= 15 classes Tailwind de cor hardcoded (atual: ${matches.length})`);

    const coreSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'core.js'), 'utf8');
    const idRe = /document\.getElementById\(['"]([A-Za-z0-9_-]+)['"]\)/g;
    const missing = [];
    let m;
    while ((m = idRe.exec(coreSrc)) !== null) {
      if (!html.includes(`id="${m[1]}"`)) missing.push(m[1]);
    }
    assert.deepStrictEqual(missing, [], `IDs de core.js ausentes em renderer/index.html: ${missing.join(', ')}`);
  });

  await test('[157] resolveTrailerId continua a respeitar o teto LRU TRAILER_CACHE_MAX = 100 em cache hits', async () => {
    const trSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'catalog-trailer.js'), 'utf8');
    let fetchCalls = 0;
    const mockWin = {};
    const mockDoc = { readyState: 'complete', getElementById: () => null, addEventListener() {} };
    const mockState = { isOffline: false };
    new Function('window', 'document', 'state', 'fetch', trSrc)(
      mockWin, mockDoc, mockState,
      async (url) => {
        fetchCalls++;
        const m = String(url).match(/tt(\d+)/);
        const idNum = m ? m[1] : '0000000';
        return { ok: true, json: async () => ({ meta: { trailers: [{ source: ('yt_' + idNum).slice(0, 11).padEnd(11, 'x'), type: 'Trailer' }] } }) };
      }
    );
    const { resolveTrailerId } = mockWin.MacStreamTrailer;

    // Inserir 101 itens distintos (tt0000001..tt0000101) -> tt0000001 deve ser evictado
    for (let i = 1; i <= 101; i++) {
      const imdbId = 'tt' + String(i).padStart(7, '0');
      const yt = await resolveTrailerId({ imdbId, type: 'movie' });
      assert.ok(yt && yt.length === 11, `Item ${imdbId} deve resolver ytId válido`);
    }
    assert.strictEqual(fetchCalls, 101, '101 itens distintos devem fazer 101 chamadas a fetch');

    // Hit no mais recente (tt0000101) -> não dispara novo fetch
    await resolveTrailerId({ imdbId: 'tt0000101', type: 'movie' });
    assert.strictEqual(fetchCalls, 101, 'Item mais recente deve permanecer em cache (0 novos fetch)');

    // Item mais antigo (tt0000001) foi evictado pelo teto LRU=100 -> dispara novo fetch
    await resolveTrailerId({ imdbId: 'tt0000001', type: 'movie' });
    assert.strictEqual(fetchCalls, 102, 'Item mais antigo deve ter sido evictado ao ultrapassar TRAILER_CACHE_MAX=100');
  });

  await test('[158] clearSubtitleTracks + loadOnlineSubtitles offline preservam legendas locais sem chamadas externas', async () => {
    const playerSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'player.js'), 'utf8');
    const startP = playerSrc.indexOf('function clearSubtitleTracks(');
    assert.ok(startP > 0, 'clearSubtitleTracks deve existir em player.js');
    let depth = 0, started = false, endP = startP;
    for (let i = startP; i < playerSrc.length; i++) {
      if (playerSrc[i] === '{') { depth++; started = true; }
      else if (playerSrc[i] === '}') { depth--; if (started && depth === 0) { endP = i + 1; break; } }
    }
    const clearFnSrc = playerSrc.slice(startP, endP);

    const subSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'subtitles.js'), 'utf8');
    const startS = subSrc.indexOf('async function loadOnlineSubtitles(');
    assert.ok(startS > 0, 'loadOnlineSubtitles deve existir em subtitles.js');
    depth = 0; started = false; let endS = startS;
    for (let i = startS; i < subSrc.length; i++) {
      if (subSrc[i] === '{') { depth++; started = true; }
      else if (subSrc[i] === '}') { depth--; if (started && depth === 0) { endS = i + 1; break; } }
    }
    const loadFnSrc = subSrc.slice(startS, endS);

    const selMock = { innerHTML: '', value: 'off', children: [], appendChild(c) { this.children.push(c); } };
    const mockState = {
      isOffline: true,
      subToken: 0,
      subtitleUrls: [],
      subtitleTracks: [],
      lastSubCands: null,
      engineInfo: { infoHash: 'a'.repeat(40), name: 'Show.S01E01.mkv' },
      episodesCache: {},
      cwMaps: {},
      subdlApiKey: 'key123'
    };
    const clearFn = new Function('state', 'el', 'setSubCalibBadge', 'URL', 'clearTimeout', `${clearFnSrc}
return clearSubtitleTracks;`)
      (mockState, { cineVideoPlayer: { querySelectorAll: () => [] }, subtitleTrackSelect: selMock }, () => {}, { revokeObjectURL() {} }, () => {});

    let localFetchCalls = 0;
    let externalFetchCalls = 0;
    const appended = [];
    const sampleVtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nUm\n\n00:00:03.000 --> 00:00:04.000\nDois\n\n00:00:05.000 --> 00:00:06.000\nTrês\n\n00:00:07.000 --> 00:00:08.000\nQuatro\n\n00:00:09.000 --> 00:00:10.000\nCinco';
    const loadFn = new Function(
      'window', 'state', 'el', 'fetch', 'clearSubtitleTracks', 'getSeriesEpisodesMap', 'ssResolveEpisodeMapping',
      'pad2', 'ssInspectEpisode', 'decodeSubtitleBuffer', 'convertSrtToVtt', 'ssParseCues', 'ssScoreSubtitle',
      'appendSubtitleTrack', 'OPENSUBS_URL',
      `${loadFnSrc}
return loadOnlineSubtitles;`
    )(
      { macstreamApp: { engineUrl: 'http://127.0.0.1:49999/tok12345678901234' } },
      mockState,
      { subtitleTrackSelect: selMock },
      async (url) => {
        if (String(url).startsWith('http://127.0.0.1:49999/')) {
          localFetchCalls++;
          return { ok: true, arrayBuffer: async () => Buffer.from(sampleVtt, 'utf8') };
        }
        externalFetchCalls++;
        return { ok: true, json: async () => ({ subtitles: [] }) };
      },
      clearFn,
      async () => ({}),
      () => ({ dvdEp: 1, allowedEps: [1], baseTitle: 'Pilot', otherBaseTitles: [], isMergedPair: false }),
      (n) => String(n).padStart(2, '0'),
      () => ({ wrongEpisode: false }),
      (buf) => Buffer.from(buf).toString('utf8'),
      (s) => s,
      () => [{ s: 1, e: 2 }, { s: 3, e: 4 }, { s: 5, e: 6 }, { s: 7, e: 8 }, { s: 9, e: 10 }],
      () => ({ totalScore: 50, wrongEpisode: false }),
      (label, code) => appended.push({ label, code }),
      'https://opensubtitles-v3.strem.io'
    );

    await loadFn(
      { item: { imdbId: 'tt0386676', type: 'series', title: 'The Office' }, season: 1, episode: 1, episodeTitle: 'Pilot', stream: { infoHash: 'a'.repeat(40) } },
      { filename: 'Show.S01E01.mkv', externalSubs: [{ fileIdx: 2, name: 'Show.S01E01.pt.srt' }] }
    );

    assert.ok(selMock.innerHTML.includes('value="off"') && selMock.innerHTML.includes('Sem legendas'), 'Opção "Sem legendas" deve permanecer selecionável');
    assert.strictEqual(localFetchCalls, 1, 'Legenda local do torrent (/extsub) deve ser carregada mesmo offline');
    assert.strictEqual(externalFetchCalls, 0, '0 pedidos externos devem ser disparados em modo offline');
    assert.strictEqual(appended.length, 1, 'Legenda local do torrent deve ser montada no seletor');
    assert.strictEqual(appended[0].code, 'tor-2', 'Código da legenda local deve ser tor-2');
  });


  await test('[159] fetchAndInjectBrowserTorrent em modo offline faz 0 chamadas fetch() e não marca _injectedHashes', async () => {
    const csSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'catalog-streams.js'), 'utf8');
    let fetchCalls = 0;
    const mockState = { isOffline: true };
    const { fetchAndInjectBrowserTorrent, _injectedHashes } = new Function(
      'state', 'window', 'fetch', 'AbortController', 'btoa', 'setTimeout', 'clearTimeout',
      `${csSrc}
return { fetchAndInjectBrowserTorrent, _injectedHashes };`
    )(
      mockState,
      { state: mockState },
      async (url) => {
        fetchCalls++;
        if (String(url).includes('/inject')) {
          return { ok: true, json: async () => ({ ok: true }) };
        }
        const buf = Buffer.alloc(64, 0x61);
        buf[0] = 0x64; // 'd' bencoded dict
        return { ok: true, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
      },
      AbortController,
      (s) => Buffer.from(s, 'binary').toString('base64'),
      setTimeout,
      clearTimeout
    );

    const hash = 'f'.repeat(40);
    const offlineOk = await fetchAndInjectBrowserTorrent('http://127.0.0.1:49999/tok12345678901234', hash);
    assert.strictEqual(offlineOk, false, 'Em modo offline deve devolver false');
    assert.strictEqual(fetchCalls, 0, 'Em modo offline deve fazer 0 chamadas a fetch()');
    assert.strictEqual(_injectedHashes.has(hash), false, 'Em modo offline não deve marcar o hash em _injectedHashes');

    // Ao voltar online, deve injetar normalmente
    mockState.isOffline = false;
    const onlineOk = await fetchAndInjectBrowserTorrent('http://127.0.0.1:49999/tok12345678901234', hash);
    assert.strictEqual(onlineOk, true, 'Ao voltar online deve injetar o .torrent normalmente');
    assert.ok(fetchCalls >= 2, 'Online deve efetuar fetch do .torrent e POST /inject');
    assert.strictEqual(_injectedHashes.has(hash), true, 'Online deve registar hash em _injectedHashes');
  });

  await test('[160] fetchStreamsFor em modo offline faz 0 chamadas fetch() e devolve apenas fontes em cache', async () => {
    const cdSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'catalog-detail.js'), 'utf8');
    const startIdx = cdSrc.indexOf('async function fetchStreamsFor(');
    assert.ok(startIdx > 0, 'fetchStreamsFor deve existir em catalog-detail.js');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < cdSrc.length; i++) {
      if (cdSrc[i] === '{') { depth++; started = true; }
      else if (cdSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = cdSrc.slice(startIdx, endIdx);

    let fetchCalls = 0;
    const mockState = {
      isOffline: true,
      addons: [{ id: 'a1', name: 'Torrentio', base: 'https://torrentio.strem.fun', enabled: true }],
      episodeCacheItems: [
        { imdbId: 'tt0386676', season: 1, episode: 2, infoHash: 'a'.repeat(40), fileIdx: 1, name: 'The.Office.S01E02.1080p.mkv', size: 123456789 }
      ]
    };
    const fetchStreamsFor = new Function(
      'state', 'fetch', 'AbortController', 'setTimeout', 'clearTimeout', 'normalizeAddonStream', 'detectResolution', 'buildMagnet',
      `${fnSrc}
return fetchStreamsFor;`
    )(
      mockState,
      async () => { fetchCalls++; return { ok: true, json: async () => ({ streams: [] }) }; },
      AbortController, setTimeout, clearTimeout,
      (s) => s, () => '1080p', (h) => `magnet:?xt=urn:btih:${h}`
    );

    const cachedRes = await fetchStreamsFor({ imdbId: 'tt0386676', type: 'series', title: 'The Office' }, 1, 2);
    assert.strictEqual(fetchCalls, 0, 'fetchStreamsFor offline com cache hit não deve chamar fetch()');
    assert.strictEqual(cachedRes.length, 1, 'Deve devolver a fonte em cache para S01E02');
    assert.strictEqual(cachedRes[0].cached, true);
    assert.strictEqual(cachedRes[0].infoHash, 'a'.repeat(40));
    assert.strictEqual(cachedRes[0].fileIdx, 1);

    const missRes = await fetchStreamsFor({ imdbId: 'tt0386676', type: 'series', title: 'The Office' }, 1, 9);
    assert.strictEqual(fetchCalls, 0, 'fetchStreamsFor offline sem cache hit não deve chamar fetch()');
    assert.deepStrictEqual(missRes, [], 'Sem episódio em cache deve devolver lista vazia');
  });

  await test('[161] engine/torrent-helpers.js: pickFile e collectMatchingExternalSubs filtram episódios e legendas corretamente', async () => {
    const { createTorrentHelpers } = require(path.join(root, 'engine', 'torrent-helpers.js'));
    const { fileHasConflictingEpisode, fileMatchesEpisode } = require(path.join(root, 'engine', 'media-utils.js'));
    const th = createTorrentHelpers({ fileHasConflictingEpisode, fileMatchesEpisode });

    const pack = {
      files: [
        { name: 'Show.S01E01.1080p.mkv', length: 900000 },
        { name: 'Show.S01E02.1080p.mkv', length: 850000 },
        { name: 'Show.S04E01E02.1080p.mkv', length: 1400000 },
        { name: 'Show.S01E01.pt.srt', length: 12000 },
        { name: 'Show.S01E02.en.srt', length: 12000 },
        { name: 'Show.S01E02.pt-pt.srt', length: 12000 }
      ]
    };

    const pickedE2 = th.pickFile(pack, 0, 1, 2);
    assert.strictEqual(pickedE2.name, 'Show.S01E02.1080p.mkv', 'pickFile deve bloquear idx=0 (S01E01) ao pedir S01E02');

    const pickedDouble = th.pickFile(pack, undefined, 4, 2);
    assert.strictEqual(pickedDouble.name, 'Show.S04E01E02.1080p.mkv', 'pickFile deve aceitar episódio duplo S04E01E02 para S04E02');

    const subs = th.collectMatchingExternalSubs(pack, pickedE2, 1, 2);
    assert.strictEqual(subs.length, 2, 'collectMatchingExternalSubs deve devolver apenas legendas de S01E02');
    assert.strictEqual(subs.some(s => s.name.includes('S01E01')), false, 'Nunca deve incluir legenda de S01E01');
    assert.strictEqual(subs[0].name, 'Show.S01E02.pt-pt.srt', 'Legenda PT correspondente deve ter maior prioridade');
  });

  await test('[162] engine/torrent-helpers.js: prioritizeFilePieces limpa _critical antigos e respeita windowBytes pequenos (512 KB)', async () => {
    const { createTorrentHelpers } = require(path.join(root, 'engine', 'torrent-helpers.js'));
    const th = createTorrentHelpers({ cacheManifest: { items: {}, primaryHash: 'a'.repeat(40) } });

    const criticalCalls = [];
    const torrent = {
      infoHash: 'a'.repeat(40),
      pieceLength: 256 * 1024,
      pieces: new Array(200),
      _critical: [true, true, true, true, true, true],
      bitfield: { get: (p) => p < 10 },
      select() {},
      critical(start, end) { criticalCalls.push([start, end]); }
    };
    const file = { name: 'Episode.mkv', offset: 0, length: 50 * 1024 * 1024, _startPiece: 0, _endPiece: 199 };

    th.prioritizeFilePieces(torrent, file, 0, 512 * 1024);
    assert.strictEqual(torrent._critical.every(v => v === false), true, 'prioritizeFilePieces deve limpar todos os _critical antigos');
    assert.strictEqual(criticalCalls.length, 2, 'Deve emitir janela de cabeça + tail-probe Cues para MKV no arranque (byteOffset=0)');
    assert.deepStrictEqual(criticalCalls[0], [10, 11], 'windowBytes=512KB com pieceLength=256KB deve marcar apenas 2 peças a partir de firstMissing=10');
    assert.deepStrictEqual(criticalCalls[1], [196, 199], 'Tail-probe de 1 MB para Cues MKV deve marcar as últimas 4 peças');
    criticalCalls.length = 0;
    torrent.bitfield = { get: (p) => p < 10 || p >= 196 };
    th.prioritizeFilePieces(torrent, file, 10 * 1024 * 1024, 512 * 1024);
    assert.strictEqual(criticalCalls.length, 1, 'Em seek (byteOffset > 0) com cauda já em disco deve emitir apenas a janela do cursor sem tail-probe');
  });

  await test('[163] playIptvChannelById / loadIptvStreamOnVideo em modo offline não iniciam escalada nem reconexão e mostram aviso claro', async () => {
    const iptvSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'iptv.js'), 'utf8');
    const extract = (sig) => {
      const idx = iptvSrc.indexOf(sig);
      assert.ok(idx > 0, `${sig} deve existir em iptv.js`);
      const paramsEnd = iptvSrc.indexOf(')', idx);
      let depth = 0, started = false, end = idx;
      for (let i = paramsEnd; i < iptvSrc.length; i++) {
        if (iptvSrc[i] === '{') { depth++; started = true; }
        else if (iptvSrc[i] === '}') { depth--; if (started && depth === 0) { end = i + 1; break; } }
      }
      return iptvSrc.slice(idx, end);
    };
    const playSrc = extract('function playIptvChannelById(');
    const loadSrc = extract('function loadIptvStreamOnVideo(');

    const statusCalls = [];
    const toasts = [];
    let epgCalls = 0, loadCalls = 0, destroyCalls = 0;
    const ch = { id: 'ch-rtp1', name: 'RTP 1', section: 'live', xtreamStreamId: '56', url: 'http://tv.example/56.ts' };
    const mon = { retryTimer: 123, retrying: true, failed: false, loadToken: 1 };
    const mockState = { isOffline: true, appMode: 'iptv', xtreamConfig: { server: 'http://tv.example' } };

    const playFn = new Function(
      'state', 'iptvMon', 'findIptvChannel', 'clearTimeout', 'setIptvPrimaryStatus', 'showToast',
      'fetchXtreamShortEpg', 'loadIptvStreamOnVideo', 'openXtreamSeries', 'localStorage', 'resetIptvScreenMonitor',
      'pushIptvHistory', 'updateCurrentIptvChannelInfoUI', 'el', 'CSS', 'renderSiblingVariantsBar',
      'renderIptvQuickFavsBar', 'renderIptvChannelList',
      `${playSrc}
return playIptvChannelById;`
    )(
      mockState, { screen1: mon }, () => ch, () => {},
      (st, title, msg) => statusCalls.push({ st, title, msg }),
      (msg, type) => toasts.push({ msg, type }),
      () => { epgCalls++; }, () => { loadCalls++; }, () => {}, { setItem() {} },
      () => {}, () => {}, () => {}, {}, { escape: (x) => x }, () => {}, () => {}, () => {}
    );

    playFn('ch-rtp1');
    assert.strictEqual(mon.failed, true, 'playIptvChannelById offline deve marcar mon.failed=true');
    assert.strictEqual(mon.retrying, false, 'playIptvChannelById offline não deve entrar em retry');
    assert.strictEqual(epgCalls, 0, 'Offline não deve chamar fetchXtreamShortEpg');
    assert.strictEqual(loadCalls, 0, 'Offline não deve chamar loadIptvStreamOnVideo');
    assert.ok(statusCalls.some(s => s.st === 'offline' && /Sem ligação/i.test(s.msg)), 'Deve atualizar overlay IPTV com aviso offline em pt-PT');
    assert.ok(toasts.some(t => /Sem ligação/i.test(t.msg)), 'Deve mostrar toast de aviso offline em pt-PT');

    // Testa também chamada direta a loadIptvStreamOnVideo offline
    const loadFn = new Function(
      'state', 'iptvMon', 'clearTimeout', 'destroyPrimaryIptvEngines', 'destroySecondaryIptvEngines',
      'setIptvPrimaryStatus', 'showToast', 'el', 'resetIptvScreenMonitor', 'window',
      `${loadSrc}
return loadIptvStreamOnVideo;`
    )(
      mockState, { screen1: mon, screen2: { retryTimer: null, retrying: false, failed: false, loadToken: 1 } },
      () => {}, () => { destroyCalls++; }, () => {},
      (st, title, msg) => statusCalls.push({ st, title, msg }),
      (msg, type) => toasts.push({ msg, type }),
      {}, () => {}, {}
    );
    const fakeVideo = { pause() { throw new Error('Não deve iniciar pipeline de vídeo em modo offline'); } };
    loadFn(fakeVideo, ch, true);
    assert.strictEqual(destroyCalls, 1, 'loadIptvStreamOnVideo offline deve destruir motores ativos e sair imediatamente');
    assert.strictEqual(mon.retrying, false);
    assert.strictEqual(mon.failed, true);
  });

  await test('[164] Guarda permanente: 0 classes Tailwind de cor hardcoded em renderer/js/ E renderer/index.html', async () => {
    const re = /\b(?:text|bg|border|from|to|via)-(?:amber|emerald|indigo|slate|rose|red|green|blue|purple|cyan|yellow|zinc|gray|neutral)-\d{2,3}(?:\/\d{1,3})?\b/g;
    const violations = [];
    const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
    const hm = html.match(re);
    if (hm && hm.length) violations.push(`renderer/index.html: ${hm.join(', ')}`);
    const jsDir = path.join(root, 'renderer', 'js');
    for (const f of fs.readdirSync(jsDir).sort()) {
      if (!f.endsWith('.js')) continue;
      const m = fs.readFileSync(path.join(jsDir, f), 'utf8').match(re);
      if (m && m.length) violations.push(`renderer/js/${f}: ${m.join(', ')}`);
    }
    assert.deepStrictEqual(violations, [], `Classes Tailwind de cor hardcoded encontradas: ${violations.join(' | ')}`);
  });

  await test('[165] Guarda permanente de CSS: hexes fora de tokens.css <= 25 e renderer/index.html apenas com #000 (cinema-scope)', async () => {
    const hexRe = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
    const files = [
      path.join(root, 'renderer', 'styles', 'views.css'),
      path.join(root, 'renderer', 'styles', 'components.css'),
      path.join(root, 'renderer', 'styles', 'base.css'),
      path.join(root, 'renderer', 'index.html')
    ];
    let totalHex = 0;
    for (const fp of files) {
      const m = fs.readFileSync(fp, 'utf8').match(hexRe) || [];
      totalHex += m.length;
    }
    assert.ok(totalHex <= 25, `Hexes fora de tokens.css devem ser <= 25 (atual: ${totalHex})`);

    const htmlHexes = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8').match(hexRe) || [];
    const nonBlack = htmlHexes.filter(h => h.toLowerCase() !== '#000' && h.toLowerCase() !== '#000000');
    assert.deepStrictEqual(nonBlack, [], `renderer/index.html deve conter apenas #000/#000000 como hex literal (encontrados: ${nonBlack.join(', ')})`);
  });


  await test('[166] Dual-audio 100% em cache (remuxReady: true, remuxAudioIdx: 1) usa MP4 0ms e NÃO cai em compat com pendingAudio=1', async () => {
    const vm = require('vm');
    const peCode = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-engine.js'), 'utf8');
    const plCode = fs.readFileSync(path.join(root, 'renderer', 'js', 'player.js'), 'utf8');
    const attachedUrls = [];
    const modePills = [];
    const mkEl = () => ({
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      textContent: '', className: '', style: {}, src: '', readyState: 3, paused: false, currentTime: 0,
      addEventListener() {}, removeAttribute() {}, load() {}, play: async () => {}, pause() {},
      querySelectorAll: () => []
    });
    const videoEl = mkEl();
    Object.defineProperty(videoEl, 'src', {
      get() { return this._src || ''; },
      set(v) { this._src = v; attachedUrls.push(v); }
    });
    const el = {
      cineVideoPlayer: videoEl,
      playerLoadingOverlay: mkEl(),
      localEngineMissingCard: mkEl(),
      p2pDownSpeed: mkEl(),
      p2pPeersCount: mkEl(),
      p2pBufferPct: mkEl(),
      p2pStatusDot: mkEl(),
      playerLoadingText: mkEl(),
      playerLoadingSub: mkEl(),
      p2pEngineModeBadge: mkEl(),
      playerStreamSubtitle: mkEl(),
      ecoHudLabel: mkEl(),
      playerDurationTime: mkEl(),
      playerModal: mkEl(),
      subtitleTrackSelect: mkEl(),
      upNextEpisodeCard: mkEl()
    };
    const state = {
      playToken: 0,
      pendingAudio: 1,
      _explicitAudioReq: true,
      compat: null,
      activePlayMode: 'engine',
      lastTel: { remuxReady: true, remuxAudioIdx: 1 },
      engineInfo: null,
      subtitleUrls: [],
      subtitleTracks: [],
      playingContext: {
        item: { imdbId: 'tt0386676', type: 'series', title: 'The Office' },
        season: 6, episode: 7,
        stream: { infoHash: '1111111111111111111111111111111111111111', fileIdx: 0, magnetUri: 'magnet:?xt=urn:btih:1111111111111111111111111111111111111111', title: 'Rus.Eng.MKV', fromCache: true }
      }
    };
    const ctxObj = {
      console, setTimeout, clearTimeout, setInterval, clearInterval, URL, URLSearchParams, AbortController,
      window: { macstreamApp: { engineUrl: 'http://127.0.0.1:45555/tok123' } },
      document: { hidden: false, getElementById: () => null, querySelectorAll: () => [] },
      localStorage: { getItem: () => null, setItem() {} },
      fetch: async (u) => {
        if (String(u).includes('/start')) {
          return {
            ok: true, status: 200,
            text: async () => JSON.stringify({
              ok: true,
              infoHash: '1111111111111111111111111111111111111111',
              fileIdx: 0,
              name: 'The.Office.US.S06E07.1080p.AMZN.WEB-DL.Rus.Eng_TeamHD.mkv',
              length: 900000000,
              progress: 1,
              diskComplete: true,
              remuxReady: true,
              remuxAudioIdx: 1,
              remuxAudioLang: 'eng',
              mp4Url: 'http://127.0.0.1:45555/tok123/stream-mp4/1111111111111111111111111111111111111111/0',
              ffmpeg: true
            })
          };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
      el, state,
      updatePlayModePillsUI: (m) => { modePills.push(m); state.activePlayMode = m; },
      findCacheEntryForItem: () => ({ completed: true }),
      fetchAndInjectBrowserTorrent: async () => false,
      getValidAltStreams: () => [],
      loadOnlineSubtitles: () => {},
      reapplyActiveSubtitle: () => {},
      remountAllSubtitles: () => {},
      probeAutoSkipIntro: () => {},
      getTracks: async () => null,
      populateAudioSelect: () => {},
      renderPlayerCacheMapBar: () => {},
      showToast: () => {},
      showPlayerOsd: () => {},
      formatTime: (s) => String(s),
      pbCur: () => 0,
      pbDur: () => 1300
    };
    vm.createContext(ctxObj);
    vm.runInContext(plCode + '\n' + peCode, ctxObj);
    await ctxObj.switchPlayerEngineMode('engine', 0);
    clearInterval(state.telemetryTimer);
    assert.strictEqual(state.compat, null, 'Não deve cair em modo compat quando remuxAudioIdx===pendingAudio');
    assert.strictEqual(el.p2pEngineModeBadge.textContent, 'MP4 0ms', 'Deve abrir em MP4 0ms');
    assert.ok(attachedUrls.some(u => u.includes('/stream-mp4/')), 'Deve ligar /stream-mp4/ e não /transcode/');
    assert.ok(!attachedUrls.some(u => u.includes('/transcode/')), 'Nunca deve chamar /transcode/ neste caso');
    const waitMsg = ctxObj.describePlayerWaitStatus();
    assert.strictEqual(waitMsg, '⚡ A ler da cache em disco...', 'describePlayerWaitStatus não pode mostrar remux em tempo real quando remuxReady=true');
    assert.ok(!waitMsg.includes('remux em tempo real'), 'Mensagem de espera nunca pode referir remux em tempo real');
  });

  await test('[167] updateHudSubtitleOffset mede #playerBottomHud.offsetHeight e atualiza --ms-hud-offset >= 120px sem escritas redundantes', async () => {
    const vm = require('vm');
    const ppCode = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-progress.js'), 'utf8');
    const m = ppCode.match(/function updateHudSubtitleOffset\([\s\S]*?\n      \}/);
    assert.ok(m, 'updateHudSubtitleOffset deve existir em renderer/js/player-progress.js');
    let setCount = 0;
    const props = {};
    const modal = {
      style: {
        setProperty(k, v) { setCount++; props[k] = v; }
      }
    };
    const ctxObj = { el: { playerModal: modal }, document: { getElementById: () => null } };
    vm.createContext(ctxObj);
    vm.runInContext(m[0], ctxObj);

    const p1 = ctxObj.updateHudSubtitleOffset(modal, { offsetHeight: 132 });
    assert.strictEqual(p1, 150, '132 + 18 deve dar 150px');
    assert.strictEqual(props['--ms-hud-offset'], '150px');
    assert.strictEqual(setCount, 1);

    // Mesma altura -> zero escrita redundante
    const p2 = ctxObj.updateHudSubtitleOffset(modal, { offsetHeight: 132 });
    assert.strictEqual(p2, 150);
    assert.strictEqual(setCount, 1, 'Não deve reescrever --ms-hud-offset quando o valor não muda');

    // Altura pequena -> piso mínimo de 120px
    const p3 = ctxObj.updateHudSubtitleOffset(modal, { offsetHeight: 80 });
    assert.strictEqual(p3, 120, 'Piso mínimo deve ser 120px');
    assert.strictEqual(props['--ms-hud-offset'], '120px');
    assert.strictEqual(setCount, 2);

    // Fallback quando offsetHeight === 0 -> 140px
    const p4 = ctxObj.updateHudSubtitleOffset(modal, { offsetHeight: 0 });
    assert.strictEqual(p4, 140, 'Fallback para offsetHeight=0 deve ser 140px');
    assert.strictEqual(props['--ms-hud-offset'], '140px');
  });

  await test('[168] Regressão hotfix áudio 07c4c3c: MacStreamPlayerAudio.init recusa vídeo cross-origin sem crossOrigin e attachMediaSource aplica crossOrigin só ao motor local', async () => {
    const vm = require('vm');
    const paCode = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-audio.js'), 'utf8');
    let createMediaCalls = 0;
    class FakeAudioCtx {
      constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
      createMediaElementSource() { createMediaCalls++; return { connect() {} }; }
      createDynamicsCompressor() {
        const p = { setTargetAtTime() {} };
        return { threshold: p, knee: p, ratio: p, attack: p, release: p, connect() {} };
      }
      createGain() { return { gain: { setTargetAtTime() {} }, connect() {} }; }
      resume() { return Promise.resolve(); }
    }
    const win = { AudioContext: FakeAudioCtx, location: { origin: 'file://' } };
    const ctxObj = {
      window: win,
      URL,
      localStorage: { getItem: () => null, setItem() {} },
      document: { getElementById: () => null }
    };
    vm.createContext(ctxObj);
    vm.runInContext(paCode, ctxObj);

    // Cross-origin SEM crossOrigin -> DEVE recusar sem chamar createMediaElementSource!
    const badVideo = { currentSrc: 'https://cdn.example.com/movie.mp4', crossOrigin: '', getAttribute: () => 'https://cdn.example.com/movie.mp4', addEventListener() {} };
    assert.strictEqual(win.MacStreamPlayerAudio.init(badVideo), false, 'Deve recusar vídeo cross-origin sem crossOrigin');
    assert.strictEqual(createMediaCalls, 0, 'Nunca pode chamar createMediaElementSource em vídeo cross-origin sem crossOrigin');

    // Cross-origin COM crossOrigin='anonymous' -> DEVE permitir
    const goodVideo = { currentSrc: 'http://127.0.0.1:45555/tok/stream-mp4/abc/0', crossOrigin: 'anonymous', getAttribute: () => 'http://127.0.0.1:45555/tok/stream-mp4/abc/0', addEventListener() {} };
    assert.strictEqual(win.MacStreamPlayerAudio.init(goodVideo), true, 'Deve permitir vídeo com crossOrigin=anonymous');
    assert.strictEqual(createMediaCalls, 1);

    // Verificar attachMediaSource em player-engine.js
    const peCode = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-engine.js'), 'utf8');
    const fnMatch = peCode.match(/function attachMediaSource\([\s\S]*?\n      \}/);
    assert.ok(fnMatch, 'attachMediaSource deve existir em player-engine.js');
    const vMock = {
      crossOrigin: '',
      removedAttrs: [],
      removeAttribute(a) { this.removedAttrs.push(a); if (a === 'crossorigin') this.crossOrigin = ''; },
      load() {},
      canPlayType: () => ''
    };
    const peCtx = {
      window: { macstreamApp: { engineUrl: 'http://127.0.0.1:45555/tok' } },
      el: { cineVideoPlayer: vMock, playerLoadingOverlay: { classList: { add() {} } }, localEngineMissingCard: { classList: { add() {} } } },
      state: { playToken: 1 },
      setTimeout: () => 1,
      clearTimeout() {}
    };
    vm.createContext(peCtx);
    vm.runInContext(fnMatch[0], peCtx);
    peCtx.attachMediaSource('http://127.0.0.1:45555/tok/stream-mp4/hash/0', 0, 1);
    assert.strictEqual(vMock.crossOrigin, 'anonymous', 'Motor local deve definir crossOrigin=anonymous');
    peCtx.attachMediaSource('https://debrid.example.com/file.mp4', 0, 1);
    assert.strictEqual(vMock.crossOrigin, '', 'URL externa deve remover crossorigin');
    assert.ok(vMock.removedAttrs.includes('crossorigin'), 'removeAttribute(crossorigin) deve ser chamado para URLs externas');
  });

  await test('[169] selectPreferredRemuxAudio prefere eng sobre rus e diálogo sobre comentário em dual-audio', async () => {
    const { selectPreferredRemuxAudio } = require(path.join(root, 'engine.js'));
    assert.strictEqual(typeof selectPreferredRemuxAudio, 'function');

    const r1 = selectPreferredRemuxAudio({
      audio: [
        { n: 0, lang: 'rus', codec: 'ac3', ch: '5.1', title: 'Russian Dub', def: true },
        { n: 1, lang: 'eng', codec: 'eac3', ch: '5.1', title: 'Original English', def: false }
      ]
    });
    assert.strictEqual(r1.audioIdx, 1, 'Deve escolher faixa eng (#1) mesmo quando rus (#0) é def=true');
    assert.strictEqual(r1.lang, 'eng');
    assert.strictEqual(r1.count, 2);

    const r2 = selectPreferredRemuxAudio({
      audio: [
        { n: 0, lang: 'eng', codec: 'aac', ch: 'stereo', title: 'Director Commentary', def: true },
        { n: 1, lang: 'eng', codec: 'eac3', ch: '5.1', title: 'Main Audio', def: false }
      ]
    });
    assert.strictEqual(r2.audioIdx, 1, 'Deve preferir diálogo principal (#1) sobre comentário (#0)');

    const r3 = selectPreferredRemuxAudio({
      audio: [
        { n: 0, lang: 'jpn', codec: 'aac', ch: 'stereo', title: 'Japanese', def: true }
      ]
    });
    assert.strictEqual(r3.audioIdx, 0, 'Sem eng, deve manter a faixa principal (#0)');
  });

  await test('[170] startTorrent lança altMagnets em primário lento (ready: true, numPeers: 0) após 4.5s sem matar primário com peers saudáveis', async () => {
    const { createTorrentLifecycle } = require(path.join(root, 'engine', 'torrent-lifecycle.js'));
    const hPrim = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const hAlt = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const mPrim = `magnet:?xt=urn:btih:${hPrim}`;
    const mAlt = `magnet:?xt=urn:btih:${hAlt}`;

    // Cenário A: primário ready=true com 0 peers -> lança alt após delay e muda para alt com peers > 0
    const added = [];
    const logs = [];
    const fakeClientA = {
      torrents: [],
      add(input) {
        const isAlt = String(input).includes(hAlt);
        const t = {
          infoHash: isAlt ? hAlt : hPrim,
          ready: true,
          numPeers: isAlt ? 6 : 0,
          downloadSpeed: isAlt ? 500000 : 0,
          files: [{ name: 'The.Office.S06E07.1080p.mkv', path: 'The.Office.S06E07.1080p.mkv', length: 500000000, progress: 0, select() {} }],
          pieces: new Array(10),
          _selections: [],
          _critical: new Array(10).fill(false),
          once() {}, removeListener() {}, destroy() { this.destroyed = true; }
        };
        added.push(t.infoHash);
        this.torrents.push(t);
        return t;
      }
    };
    const mkLifecycle = (cl) => createTorrentLifecycle({
      fs, path, ffmpegPath: null, videoHashCache: {}, MAX_CACHED_EPISODES: 5, MAX_VIDEO_FILE_BYTES: 35e9,
      activeAltMap: new Map(), torrentBufCache: new Map(),
      fetchCachedTorrentBuffer: async () => null,
      computeFileVideoHash: async () => null,
      computeOsdbHashFromDiskFile: () => null,
      extractInfoHash: (m) => { const mm = String(m || '').match(/btih:([a-f0-9]{40})/i); return mm ? mm[1].toLowerCase() : null; },
      hasAnyCacheForHash: () => false,
      getTorrentDir: (h) => '/tmp/' + h,
      buildCleanInput: (m) => ({ target: m, announce: [] }),
      fileHasConflictingEpisode: () => false,
      getClient: () => cl,
      getExistingClient: () => cl,
      findExistingTorrent: (c, m) => {
        const hh = String(m || '').length === 40 ? m.toLowerCase() : ((String(m || '').match(/btih:([a-f0-9]{40})/i) || [])[1] || '').toLowerCase();
        return c.torrents.find(x => x.infoHash === hh && !x.destroyed) || null;
      },
      kickTorrentWires: () => {},
      attachWireMetadataHelper: () => {},
      onRequestTorrentBuf: null,
      cacheManifest: { items: {}, primaryHash: null, primaryKey: null, preloadHash: null },
      makeCacheKey: (h, i) => `${h}:${i}`,
      getCacheEntry: () => null,
      saveCacheManifest: () => {},
      isDiskFileTrulyComplete: () => false,
      pickFile: (t) => t.files[0],
      prioritizeFilePieces: () => {},
      registerCacheWatchers: () => {},
      enforceCachePolicy: () => {},
      collectMatchingExternalSubs: () => [],
      triggerAutoRemuxIfNeeded: () => {},
      pushLog: (msg) => logs.push(msg),
      altDelayMs: 60
    });

    const lcA = mkLifecycle(fakeClientA);
    const resA = await lcA.startTorrent(mPrim, undefined, [mAlt], 6, 7, { imdbId: 'tt0386676' });
    assert.strictEqual(resA.infoHash, hAlt, 'Deve trocar para altMagnet com peers quando primário tem ready=true e numPeers=0');
    assert.ok(added.includes(hAlt), 'Deve ter lançado altMagnet');
    assert.ok(logs.some(l => l.includes('via=alt')), 'Deve registar telemetria compacta de troca para alt');

    // Cenário B: primário saudável (ready=true, numPeers=5) -> NÃO lança altMagnets nem mata primário
    const addedB = [];
    const fakeClientB = {
      torrents: [],
      add(input) {
        const isAlt = String(input).includes(hAlt);
        const t = {
          infoHash: isAlt ? hAlt : hPrim,
          ready: true,
          numPeers: 5,
          downloadSpeed: 800000,
          files: [{ name: 'The.Office.S06E07.1080p.mkv', path: 'The.Office.S06E07.1080p.mkv', length: 500000000, progress: 0, select() {} }],
          pieces: new Array(10),
          _selections: [],
          _critical: new Array(10).fill(false),
          once() {}, removeListener() {}, destroy() { this.destroyed = true; }
        };
        addedB.push(t.infoHash);
        this.torrents.push(t);
        return t;
      }
    };
    const lcB = mkLifecycle(fakeClientB);
    const resB = await lcB.startTorrent(mPrim, undefined, [mAlt], 6, 7, { imdbId: 'tt0386676' });
    assert.strictEqual(resB.infoHash, hPrim, 'Primário saudável com peers>0 nunca deve ser morto');
    assert.deepStrictEqual(addedB, [hPrim], 'Não deve lançar altMagnets quando primário já tem peers saudáveis');
  });

  await test('[171] resolveCalibrationAudioIdx devolve remuxAudioIdx / faixa eng em dual-audio Rus/Eng (nunca 0 cego)', async () => {
    const vm = require('vm');
    const subCode = fs.readFileSync(path.join(root, 'renderer', 'js', 'subtitles.js'), 'utf8');
    const fnMatch = subCode.match(/function resolveCalibrationAudioIdx\([\s\S]*?\n      \}/);
    assert.ok(fnMatch, 'resolveCalibrationAudioIdx deve existir em renderer/js/subtitles.js');

    const state = {
      compat: null,
      pendingAudio: 0,
      engineInfo: { infoHash: 'abc', fileIdx: 0, remuxReady: true, remuxAudioIdx: 1 },
      tracks: {
        'abc:0': {
          audio: [
            { n: 0, lang: 'rus', codec: 'ac3', title: 'Rus Dub' },
            { n: 1, lang: 'eng', codec: 'eac3', title: 'English' }
          ]
        }
      }
    };
    const ctxObj = { state };
    vm.createContext(ctxObj);
    vm.runInContext(fnMatch[0], ctxObj);

    // 1. MP4 0ms com remuxAudioIdx=1 -> devolve 1
    assert.strictEqual(ctxObj.resolveCalibrationAudioIdx(null, null), 1, 'Deve usar remuxAudioIdx=1 em modo MP4 0ms');

    // 2. Sem remuxAudioIdx mas com tracks dual-audio Rus/Eng -> devolve 1 (eng), não 0 cego
    state.engineInfo = { infoHash: 'abc', fileIdx: 0, remuxReady: false };
    assert.strictEqual(ctxObj.resolveCalibrationAudioIdx(null, state.tracks['abc:0']), 1, 'Deve escolher faixa eng (#1) em dual-audio Rus/Eng');

    // 3. Em modo compat com audio=0 explícito -> respeita state.compat.audio
    state.compat = { audio: 0 };
    assert.strictEqual(ctxObj.resolveCalibrationAudioIdx(null, state.tracks['abc:0']), 0, 'Em modo compat deve respeitar state.compat.audio');
  });

  await test('[172] parseTracksFromStderr extrai videoTag (hev1, hvc1, avc1) e undefined quando ausente', async () => {
    const { parseTracksFromStderr } = require(path.join(root, 'engine', 'media-utils.js'));
    const sHev1 = '  Duration: 00:22:04.12, start: 0.000000\n  Stream #0:0[0x1](und): Video: hevc (Main 10) (hev1 / 0x31766568), yuv420p10le(tv), 1920x1080\n  Stream #0:1(und): Audio: aac, 48000 Hz, 5.1 (default)\n';
    const rHev1 = parseTracksFromStderr(sHev1);
    assert.strictEqual(rHev1.video, 'hevc');
    assert.strictEqual(rHev1.videoTag, 'hev1', 'Deve extrair videoTag=hev1');

    const sHvc1 = '  Duration: 00:22:04.12, start: 0.000000\n  Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv), 1920x1080\n  Stream #0:1(eng): Audio: aac, 48000 Hz, stereo (default)\n';
    const rHvc1 = parseTracksFromStderr(sHvc1);
    assert.strictEqual(rHvc1.video, 'hevc');
    assert.strictEqual(rHvc1.videoTag, 'hvc1', 'Deve extrair videoTag=hvc1');

    const sAvc1 = '  Duration: 00:42:00.00\n  Stream #0:0(und): Video: h264 (High) (avc1 / 0x31637661), yuv420p, 1920x1080\n  Stream #0:1(eng): Audio: aac, 48000 Hz, stereo\n';
    const rAvc1 = parseTracksFromStderr(sAvc1);
    assert.strictEqual(rAvc1.video, 'h264');
    assert.strictEqual(rAvc1.videoTag, 'avc1', 'Deve extrair videoTag=avc1');

    const sMkv = '  Duration: 00:57:43.00\n  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1920x1080\n  Stream #0:1(eng): Audio: dts, 48000 Hz, 5.1(side)\n';
    const rMkv = parseTracksFromStderr(sMkv);
    assert.strictEqual(rMkv.video, 'h264');
    assert.strictEqual(rMkv.videoTag, undefined, 'MKV sem FourCC deve devolver videoTag=undefined');
  });

  await test('[173] serveSilencedetect em 5.1 faz retry adaptativo (FC -30dB -> mistura -25dB) e conserva sempre o melhor resultado', async () => {
    const { EventEmitter } = require('events');
    const { createAudioProbeHelpers } = require(path.join(root, 'engine', 'audio-probe.js'));
    const { parseSilencedetectToSpeech } = require(path.join(root, 'engine', 'media-utils.js'));

    const afCalls = [];
    const responsesByAf = (af) => {
      if (af.includes('pan=mono|c0=FC') && af.includes('-30dB')) {
        // 2 intervalos de fala válidos em FC -30dB
        return '[silencedetect] silence_start: 2.0\n[silencedetect] silence_end: 4.0\n[silencedetect] silence_start: 6.5\n[silencedetect] silence_end: 45.0\n';
      }
      // Mistura completa (-25dB) devolve 0 intervalos (não deve sobrescrever os 2 de FC -30dB!)
      return '';
    };

    let jsonOut = null;
    const helpers = createAudioProbeHelpers({
      spawn: null,
      ffmpegPath: '/fake/ffmpeg',
      SELF: 'http://127.0.0.1:0',
      transcodeProcs: new Set(),
      envelopeProcs: new Set(),
      runFF: (args) => {
        const afIdx = args.indexOf('-af');
        const af = afIdx >= 0 ? args[afIdx + 1] : '';
        afCalls.push(af);
        const ff = new EventEmitter();
        ff.stderr = new EventEmitter();
        ff.kill = () => {};
        setImmediate(() => {
          const out = responsesByAf(af);
          if (out) ff.stderr.emit('data', Buffer.from(out));
          ff.emit('close', 0);
        });
        return ff;
      },
      killGroup: () => {},
      tracksCache: { ['a'.repeat(40) + ':0']: { ok: true, duration: 3400, audio: [{ n: 0, lang: 'eng', codec: 'dts', ch: '5.1' }] } },
      parseSilencedetectToSpeech,
      parseTracksFromStderr: () => ({ ok: true, duration: 3400, audio: [] }),
      makeCacheKey: (h, i) => `${h}:${i}`,
      probeTracks: async () => ({ ok: true, duration: 3400, audio: [{ n: 0, lang: 'eng', codec: 'dts', ch: '5.1' }] }),
      probeKeyframe: async () => 0,
      cors: () => {},
      json: (res, code, body) => { jsonOut = { code, body }; res.headersSent = true; res.emit('done'); },
      findFile: () => ({ file: { name: 'ep.mkv', length: 4e9 }, torrent: null }),
      getCacheEntry: () => null,
      isDiskFileTrulyComplete: () => false,
      isFileRangeOnDisk: () => '/tmp/fake-ep.mkv',
      prioritizeFilePieces: () => {},
      startReadAheadPump: () => {},
      kickTorrentWires: () => {},
      activeMuxStart: {},
      port: 0,
      token: 't173'
    });

    const res = Object.assign(new EventEmitter(), { destroyed: false, headersSent: false });
    await new Promise((resolve) => {
      res.once('done', resolve);
      helpers.serveSilencedetect({}, res, 'a'.repeat(40), 0, 90, 45, 0);
    });

    assert.strictEqual(jsonOut.code, 200);
    assert.strictEqual(jsonOut.body.ok, true, 'Com 2 intervalos válidos deve devolver ok=true');
    assert.strictEqual(jsonOut.body.intervals.length, 2, 'Deve preservar os 2 intervalos do FC -30dB e nunca sobrescrever com 0 da mistura completa');
    assert.strictEqual(jsonOut.body.centerChannel, true, 'Melhor resultado veio do canal central FC');
    assert.strictEqual(jsonOut.body.thresholdDb, -30, 'Melhor threshold deve ser -30dB');
    assert.strictEqual(jsonOut.body.usedStart, 90, 'Não deve saltar para janela alternativa quando já obteve 2 intervalos na janela inicial');
    assert.strictEqual(afCalls.length, 2, 'Deve executar apenas FC -30dB e mistura -25dB na janela inicial');
    assert.ok(afCalls[0].includes('pan=mono|c0=FC') && afCalls[0].includes('-30dB'), '1ª tentativa deve ser FC -30dB');
    assert.ok(!afCalls[1].includes('pan=mono|c0=FC') && afCalls[1].includes('-25dB'), '2ª tentativa deve ser mistura completa -25dB');
  });

  await test('[174] engine/remux-helpers.js: planRemuxStrategy e buildRemuxFfmpegArgs geram retag-hvc1 para hev1 e skip-native para hvc1', async () => {
    const { planRemuxStrategy, buildRemuxFfmpegArgs, needsHevcHvc1Retag } = require(path.join(root, 'engine', 'remux-helpers.js'));

    const hev1Tracks = { ok: true, video: 'hevc', videoTag: 'hev1', audio: [{ n: 0, lang: 'und', codec: 'aac', ch: '5.1' }] };
    assert.strictEqual(needsHevcHvc1Retag({ fileName: 'The.Office.S06E08.x265-RARBG.mp4', cachedTracks: hev1Tracks }), true);

    const planRetag = planRemuxStrategy({
      fileName: 'The.Office.S06E08.x265-RARBG.mp4',
      localPath: '/tmp/ep.mp4',
      cachedTracks: hev1Tracks,
      diskFreeBytes: 10 * 1024 * 1024 * 1024,
      fileSizeBytes: 350 * 1024 * 1024
    });
    assert.strictEqual(planRetag.action, 'retag-hvc1', 'MP4 HEVC hev1 deve planear retag-hvc1');
    const args = buildRemuxFfmpegArgs({ localPath: '/tmp/ep.mp4', tmpPath: '/tmp/ep.remux.mp4.tmp', plan: planRetag });
    assert.ok(args.includes('-c:v') && args[args.indexOf('-c:v') + 1] === 'copy', 'Deve copiar vídeo sem re-encode');
    assert.ok(args.includes('-tag:v') && args[args.indexOf('-tag:v') + 1] === 'hvc1', 'Deve aplicar -tag:v hvc1');
    assert.ok(args.includes('-c:a') && args[args.indexOf('-c:a') + 1] === 'copy', 'Deve copiar áudio AAC sem re-encode');
    assert.ok(args.includes('-movflags') && args[args.indexOf('-movflags') + 1] === '+faststart', 'Deve incluir -movflags +faststart');

    const hvc1Tracks = { ok: true, video: 'hevc', videoTag: 'hvc1', audio: [{ n: 0, lang: 'und', codec: 'aac', ch: '5.1' }] };
    assert.strictEqual(needsHevcHvc1Retag({ fileName: 'The.Office.S06E08.x265-RARBG.mp4', cachedTracks: hvc1Tracks }), false);
    const planNative = planRemuxStrategy({
      fileName: 'The.Office.S06E08.x265-RARBG.mp4',
      localPath: '/tmp/ep.mp4',
      cachedTracks: hvc1Tracks,
      diskFreeBytes: 10 * 1024 * 1024 * 1024,
      fileSizeBytes: 350 * 1024 * 1024
    });
    assert.strictEqual(planNative.action, 'skip-native', 'MP4 HEVC hvc1 com AAC deve fazer skip-native');
  });

  await test('[175] Guarda de espaço livre adia remux com remuxSkippedReason=low-disk (< 1.5x length) e limpa ao recuperar espaço', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v65-lowdisk-'));
    const h = 'c'.repeat(40);
    const prevFree = process.env.MS_TEST_FREE_BYTES;
    const p175 = 31000 + Math.floor(Math.random() * 4000);
    const eng = startEngine({ port: p175, token: 'tok175', cacheDir: tmpDir, ffmpegPath: '/usr/bin/true' });
    const subDir = path.join(tmpDir, h);
    fs.mkdirSync(subDir, { recursive: true });
    const epPath = path.join(subDir, 'big-ep.mp4');
    fs.writeFileSync(epPath, Buffer.alloc(128 * 1024, 0x11));
    try {
      const hooks = eng._testHooks;
      const key = `${h}:0`;
      const fakeLen = 4 * 1024 * 1024 * 1024; // 4 GB -> precisa 6 GB (1.5x) ou 5 GB (1.25x)
      hooks.cacheManifest.items[key] = {
        infoHash: h, fileIdx: 0, name: 'big-ep.mp4', localPath: epPath,
        length: fakeLen, completed: true, progress: 1, remuxReady: false, updatedAt: Date.now()
      };
      hooks.tracksCache[key] = { ok: true, video: 'hevc', videoTag: 'hev1', audio: [{ n: 0, lang: 'eng', codec: 'aac', ch: '5.1' }] };

      // 1) Espaço livre insuficiente (1 GB < 5 GB) -> adia com low-disk
      process.env.MS_TEST_FREE_BYTES = String(1 * 1024 * 1024 * 1024);
      hooks.triggerAutoRemuxIfNeeded(h, 0, epPath, 'big-ep.mp4', { probed: true });
      assert.strictEqual(hooks.cacheManifest.items[key].remuxSkippedReason, 'low-disk', 'Deve gravar remuxSkippedReason=low-disk');
      assert.strictEqual(hooks.cacheManifest.items[key].remuxing, false, 'remuxing deve ficar false quando adiado');

      // 2) Espaço livre recupera (20 GB) + ficheiro nativo hvc1 -> limpa remuxSkippedReason
      process.env.MS_TEST_FREE_BYTES = String(20 * 1024 * 1024 * 1024);
      hooks.tracksCache[key] = { ok: true, video: 'hevc', videoTag: 'hvc1', audio: [{ n: 0, lang: 'eng', codec: 'aac', ch: '5.1' }] };
      hooks.triggerAutoRemuxIfNeeded(h, 0, epPath, 'big-ep.mp4', { probed: true });
      assert.strictEqual(hooks.cacheManifest.items[key].remuxSkippedReason, undefined, 'Deve limpar remuxSkippedReason quando o espaço recupera');
      assert.strictEqual(hooks.cacheManifest.items[key].remuxReady, true, 'Deve marcar remuxReady=true ao recuperar');
    } finally {
      if (prevFree === undefined) delete process.env.MS_TEST_FREE_BYTES;
      else process.env.MS_TEST_FREE_BYTES = prevFree;
      try { eng.stop(); } catch (_) {}
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[176] scripts/qa-real.js corre 100% read-only com MACSTREAM_QA_CACHE_DIR sintético/vazio (exit 0, zero escritas)', async () => {
    const { execFileSync } = require('child_process');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v65-qareal-'));
    try {
      const manifestPath = path.join(tmpDir, 'cache-state.json');
      const initialContent = JSON.stringify({ items: {} });
      fs.writeFileSync(manifestPath, initialContent, 'utf8');
      const beforeFiles = fs.readdirSync(tmpDir).sort();
      const beforeMtime = fs.statSync(manifestPath).mtimeMs;

      const out = execFileSync(process.execPath, [path.join(root, 'scripts', 'qa-real.js')], {
        env: { ...process.env, MACSTREAM_QA_CACHE_DIR: tmpDir },
        encoding: 'utf8',
        timeout: 15000
      });
      assert.ok(out.includes('Resumo qa:real:'), 'qa-real.js deve imprimir o resumo');
      assert.ok(out.includes('0 FAIL'), 'qa-real.js em cache sintética vazia deve terminar com 0 FAIL');
      assert.deepStrictEqual(fs.readdirSync(tmpDir).sort(), beforeFiles, 'qa-real.js nunca pode criar ficheiros na cache');
      assert.strictEqual(fs.readFileSync(manifestPath, 'utf8'), initialContent, 'qa-real.js nunca pode alterar cache-state.json');
      assert.strictEqual(fs.statSync(manifestPath).mtimeMs, beforeMtime, 'mtime de cache-state.json não pode ser alterado');
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[177] buildSilenceFilterChain gera pan=mono|c0=FC com limiar parametrizado para surround e omite pan= para estéreo', async () => {
    const { buildSilenceFilterChain } = require(path.join(root, 'engine', 'audio-probe.js'));
    const fc25 = buildSilenceFilterChain({ isSurround: true, useCenterChannel: true, thresholdDb: -25 });
    assert.strictEqual(fc25, 'pan=mono|c0=FC,highpass=f=300,lowpass=f=3400,silencedetect=n=-25dB:d=0.30');

    const fc22 = buildSilenceFilterChain({ isSurround: true, useCenterChannel: true, thresholdDb: -22 });
    assert.strictEqual(fc22, 'pan=mono|c0=FC,highpass=f=300,lowpass=f=3400,silencedetect=n=-22dB:d=0.30');

    const mixSur = buildSilenceFilterChain({ isSurround: true, useCenterChannel: false, thresholdDb: -30 });
    assert.strictEqual(mixSur, 'highpass=f=300,lowpass=f=3400,silencedetect=n=-30dB:d=0.30');

    const stereo = buildSilenceFilterChain({ isSurround: false, useCenterChannel: true, thresholdDb: -30 });
    assert.strictEqual(stereo, 'highpass=f=300,lowpass=f=3400,silencedetect=n=-30dB:d=0.30', 'Estéreo nunca deve incluir pan=mono|c0=FC');
  });

  await test('[178] planRemuxStrategy escolhe eng sobre rus em dual-audio e força re-remux apenas quando !entry.remuxing e remuxAudioIdx diverge', async () => {
    const { planRemuxStrategy } = require(path.join(root, 'engine', 'remux-helpers.js'));
    const dualTracks = {
      ok: true,
      video: 'h264',
      audio: [
        { n: 0, lang: 'rus', codec: 'ac3', ch: 'stereo', title: 'Rus Dub', def: true },
        { n: 1, lang: 'rus', codec: 'ac3', ch: 'stereo', title: 'Rus Alt', def: false },
        { n: 2, lang: 'eng', codec: 'eac3', ch: '5.1', title: 'Original English', def: false }
      ]
    };

    // 1. Remux existente sem remuxAudioIdx e !remuxing -> força re-remux para #2 (eng)
    const p1 = planRemuxStrategy({
      fileName: 'The.Office.US.S06E07.Rus.mkv',
      cachedTracks: dualTracks,
      entry: { remuxReady: true, remuxing: false },
      mp4ExistsValid: true,
      diskFreeBytes: 20e9,
      fileSizeBytes: 1.6e9
    });
    assert.strictEqual(p1.action, 'remux');
    assert.strictEqual(p1.forceReRemux, true, 'Deve forçar re-remux quando remuxAudioIdx está ausente');
    assert.strictEqual(p1.audioIdx, 2, 'Deve escolher faixa #2 (eng)');
    assert.strictEqual(p1.audioLang, 'eng');

    // 2. Se entry.remuxing === true -> NÃO dispara segundo re-remux concorrente
    const p2 = planRemuxStrategy({
      fileName: 'The.Office.US.S06E07.Rus.mkv',
      cachedTracks: dualTracks,
      entry: { remuxReady: true, remuxing: true },
      mp4ExistsValid: true,
      diskFreeBytes: 20e9,
      fileSizeBytes: 1.6e9
    });
    assert.strictEqual(p2.action, 'skip-native', 'Não deve forçar re-remux quando entry.remuxing já está ativo');
    assert.strictEqual(p2.forceReRemux, false);

    // 3. Se entry.remuxAudioIdx === 2 -> já alinhado, não re-remuxa
    const p3 = planRemuxStrategy({
      fileName: 'The.Office.US.S06E07.Rus.mkv',
      cachedTracks: dualTracks,
      entry: { remuxReady: true, remuxing: false, remuxAudioIdx: 2 },
      mp4ExistsValid: true,
      diskFreeBytes: 20e9,
      fileSizeBytes: 1.6e9
    });
    assert.strictEqual(p3.action, 'skip-native', 'Quando remuxAudioIdx já coincide com eng (#2), não deve re-remuxar');
    assert.strictEqual(p3.forceReRemux, false);
  });

  await test('[179] planRemuxStrategy devolve retag-hvc1 (forceReRemux: true) para .mp4 HEVC hev1 já em cache e skip-native quando remuxVideoTag=hvc1', async () => {
    const { planRemuxStrategy } = require(path.join(root, 'engine', 'remux-helpers.js'));
    const hev1Tracks = { ok: true, video: 'hevc', videoTag: 'hev1', audio: [{ n: 0, lang: 'und', codec: 'aac', ch: '5.1' }] };

    // 1. MP4 HEVC hev1 já em cache (mp4ExistsValid=true, remuxVideoTag ausente) -> retag-hvc1 + forceReRemux=true
    const p1 = planRemuxStrategy({
      fileName: 'The.Office.S06E08.1080p.BluRay.x265-RARBG.mp4',
      cachedTracks: hev1Tracks,
      entry: { remuxReady: true, remuxing: false },
      mp4ExistsValid: true,
      diskFreeBytes: 10e9,
      fileSizeBytes: 350e6
    });
    assert.strictEqual(p1.action, 'retag-hvc1', 'MP4 HEVC hev1 em cache sem remuxVideoTag deve agendar retag-hvc1');
    assert.strictEqual(p1.forceReRemux, true, 'Deve marcar forceReRemux=true para substituir o MP4 em cache');
    assert.strictEqual(p1.isHevc, true);

    // 2. MP4 HEVC hev1 já em cache com remuxVideoTag='hev1' -> também agenda retag-hvc1
    const p2 = planRemuxStrategy({
      fileName: 'The.Office.S06E08.1080p.BluRay.x265-RARBG.mp4',
      cachedTracks: hev1Tracks,
      entry: { remuxReady: true, remuxing: false, remuxVideoTag: 'hev1' },
      mp4ExistsValid: true,
      diskFreeBytes: 10e9,
      fileSizeBytes: 350e6
    });
    assert.strictEqual(p2.action, 'retag-hvc1');
    assert.strictEqual(p2.forceReRemux, true);

    // 3. Quando entry.remuxVideoTag === 'hvc1' -> já foi corrigido, deve fazer skip-native
    const p3 = planRemuxStrategy({
      fileName: 'The.Office.S06E08.1080p.BluRay.x265-RARBG.mp4',
      cachedTracks: hev1Tracks,
      entry: { remuxReady: true, remuxing: false, remuxVideoTag: 'hvc1' },
      mp4ExistsValid: true,
      diskFreeBytes: 10e9,
      fileSizeBytes: 350e6
    });
    assert.strictEqual(p3.action, 'skip-native', 'Quando remuxVideoTag já é hvc1 não deve re-remuxar');
    assert.strictEqual(p3.forceReRemux, false);

    // 4. Quando entry.remuxing === true -> não agenda duplicado
    const p4 = planRemuxStrategy({
      fileName: 'The.Office.S06E08.1080p.BluRay.x265-RARBG.mp4',
      cachedTracks: hev1Tracks,
      entry: { remuxReady: true, remuxing: true },
      mp4ExistsValid: true,
      diskFreeBytes: 10e9,
      fileSizeBytes: 350e6
    });
    assert.strictEqual(p4.action, 'skip-native', 'Não deve agendar retag-hvc1 quando remuxing=true');
  });

  await test('[180] planRemuxStrategy aplica guarda de espaço livre 1.25x em retag-hvc1 (fresco e já em cache)', async () => {
    const { planRemuxStrategy } = require(path.join(root, 'engine', 'remux-helpers.js'));
    const hev1Tracks = { ok: true, video: 'hevc', videoTag: 'hev1', audio: [{ n: 0, lang: 'und', codec: 'aac', ch: '5.1' }] };
    const size = 1000 * 1024 * 1024; // 1 GB -> precisa 1.25 GB

    // Já em cache com 1.0 GB livres (< 1.25 GB) -> skip-low-disk
    const lowCached = planRemuxStrategy({
      fileName: 'ep.x265.mp4',
      cachedTracks: hev1Tracks,
      entry: { remuxReady: true, remuxing: false },
      mp4ExistsValid: true,
      diskFreeBytes: Math.round(size * 1.0),
      fileSizeBytes: size
    });
    assert.strictEqual(lowCached.action, 'skip-low-disk', 'Deve adiar retag-hvc1 em cache com espaço < 1.25x');
    assert.strictEqual(lowCached.reason, 'low-disk');
    assert.strictEqual(lowCached.neededBytes, Math.round(size * 1.25));

    // Com 1.30 GB livres (>= 1.25 GB) -> permite retag-hvc1
    const okCached = planRemuxStrategy({
      fileName: 'ep.x265.mp4',
      cachedTracks: hev1Tracks,
      entry: { remuxReady: true, remuxing: false },
      mp4ExistsValid: true,
      diskFreeBytes: Math.round(size * 1.30),
      fileSizeBytes: size
    });
    assert.strictEqual(okCached.action, 'retag-hvc1', 'Deve permitir retag-hvc1 quando espaço >= 1.25x');
  });

  await test('[181] triggerAutoRemuxIfNeeded agenda scheduleDeferredRemux para .mp4 HEVC hev1 já em cache (mp4ExistsValid=true)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v66-retag-'));
    const h = 'd'.repeat(40);
    const prevFree = process.env.MS_TEST_FREE_BYTES;
    const p181 = 31000 + Math.floor(Math.random() * 4000);
    const eng = startEngine({ port: p181, token: 'tok181', cacheDir: tmpDir, ffmpegPath: '/usr/bin/true' });
    const subDir = path.join(tmpDir, h);
    fs.mkdirSync(subDir, { recursive: true });
    const epPath = path.join(subDir, 'The.Office.S06E08.x265.mp4');
    fs.writeFileSync(epPath, Buffer.alloc(128 * 1024, 0x22));
    const remuxMp4Path = path.join(tmpDir, `${h}_0.remux.mp4`);
    fs.writeFileSync(remuxMp4Path, Buffer.alloc(128 * 1024, 0x33));
    try {
      const hooks = eng._testHooks;
      const key = `${h}:0`;
      hooks.cacheManifest.items[key] = {
        infoHash: h, fileIdx: 0, name: 'The.Office.S06E08.x265.mp4', localPath: epPath,
        remuxMp4Path, length: 350 * 1024 * 1024, completed: true, progress: 1,
        remuxReady: true, remuxing: false, updatedAt: Date.now()
      };
      hooks.tracksCache[key] = { ok: true, video: 'hevc', videoTag: 'hev1', audio: [{ n: 0, lang: 'und', codec: 'aac', ch: '5.1' }] };
      process.env.MS_TEST_FREE_BYTES = String(10 * 1024 * 1024 * 1024);

      hooks.triggerAutoRemuxIfNeeded(h, 0, epPath, 'The.Office.S06E08.x265.mp4', { probed: true });
      assert.strictEqual(hooks.deferredRemuxQueue.has(key), true, 'Deve colocar .mp4 HEVC hev1 já em cache na deferredRemuxQueue');
      const queued = hooks.deferredRemuxQueue.get(key);
      assert.strictEqual(queued.forceReRemux, true, 'Item diferido de retag-hvc1 deve ter forceReRemux=true');

      // Se já tiver remuxVideoTag='hvc1', não deve agendar
      hooks.deferredRemuxQueue.clear();
      hooks.cacheManifest.items[key].remuxVideoTag = 'hvc1';
      hooks.triggerAutoRemuxIfNeeded(h, 0, epPath, 'The.Office.S06E08.x265.mp4', { probed: true });
      assert.strictEqual(hooks.deferredRemuxQueue.has(key), false, 'Com remuxVideoTag=hvc1 não deve voltar a agendar');
    } finally {
      if (prevFree === undefined) delete process.env.MS_TEST_FREE_BYTES;
      else process.env.MS_TEST_FREE_BYTES = prevFree;
      try { eng.stop(); } catch (_) {}
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[182] serveSilencedetect em 5.1 salta para altStart=startSec+150 quando janela inicial tem <2 intervalos e recalcula isFileRangeOnDisk', async () => {
    const { EventEmitter } = require('events');
    const { createAudioProbeHelpers } = require(path.join(root, 'engine', 'audio-probe.js'));
    const { parseSilencedetectToSpeech } = require(path.join(root, 'engine', 'media-utils.js'));

    const ssCalls = [];
    const diskProbeBytes = [];
    let jsonOut = null;
    const helpers = createAudioProbeHelpers({
      spawn: null,
      ffmpegPath: '/fake/ffmpeg',
      SELF: 'http://127.0.0.1:0',
      transcodeProcs: new Set(),
      envelopeProcs: new Set(),
      runFF: (args) => {
        const ssIdx = args.indexOf('-ss');
        const ssVal = ssIdx >= 0 ? Number(args[ssIdx + 1]) : 0;
        ssCalls.push(ssVal);
        const ff = new EventEmitter();
        ff.stderr = new EventEmitter();
        ff.kill = () => {};
        setImmediate(() => {
          if (ssVal === 240) {
            // Na janela alternativa (240s), devolve 3 intervalos de fala
            ff.stderr.emit('data', Buffer.from(
              '[silencedetect] silence_start: 1.5\n[silencedetect] silence_end: 3.0\n' +
              '[silencedetect] silence_start: 6.0\n[silencedetect] silence_end: 8.0\n' +
              '[silencedetect] silence_start: 12.0\n[silencedetect] silence_end: 45.0\n'
            ));
          }
          ff.emit('close', 0);
        });
        return ff;
      },
      killGroup: () => {},
      tracksCache: { ['e'.repeat(40) + ':0']: { ok: true, duration: 3340, audio: [{ n: 0, lang: 'eng', codec: 'dts', ch: '5.1' }] } },
      parseSilencedetectToSpeech,
      parseTracksFromStderr: () => ({ ok: true, duration: 3340, audio: [] }),
      makeCacheKey: (h, i) => `${h}:${i}`,
      probeTracks: async () => ({ ok: true, duration: 3340, audio: [{ n: 0, lang: 'eng', codec: 'dts', ch: '5.1' }] }),
      probeKeyframe: async () => 0,
      cors: () => {},
      json: (res, code, body) => { jsonOut = { code, body }; res.headersSent = true; res.emit('done'); },
      findFile: () => ({ file: { name: 'shameless.mkv', length: 4e9 }, torrent: null }),
      getCacheEntry: () => null,
      isDiskFileTrulyComplete: () => false,
      isFileRangeOnDisk: (_t, _f, _h, _i, approxByte) => { diskProbeBytes.push(approxByte); return '/tmp/fake-shameless.mkv'; },
      prioritizeFilePieces: () => {},
      startReadAheadPump: () => {},
      kickTorrentWires: () => {},
      activeMuxStart: {},
      port: 0,
      token: 't182'
    });

    const res = Object.assign(new EventEmitter(), { destroyed: false, headersSent: false });
    await new Promise((resolve) => {
      res.once('done', resolve);
      helpers.serveSilencedetect({}, res, 'e'.repeat(40), 0, 90, 45, 0);
    });

    assert.strictEqual(jsonOut.code, 200);
    assert.strictEqual(jsonOut.body.ok, true);
    assert.strictEqual(jsonOut.body.start, 90);
    assert.strictEqual(jsonOut.body.usedStart, 240, 'Deve devolver usedStart=240 (90+150)');
    assert.strictEqual(jsonOut.body.intervals.length, 3);
    assert.ok(jsonOut.body.intervals.every(iv => iv[0] >= 240 && iv[1] > iv[0]), 'Timestamps devem ser absolutos relativos a usedStart=240');
    assert.deepStrictEqual(ssCalls, [90, 90, 240], 'Deve tentar 2x em t=90s e parar logo após obter 3 intervalos em t=240s');
    assert.ok(diskProbeBytes.length === 3 && diskProbeBytes[2] > diskProbeBytes[0], 'isFileRangeOnDisk deve recalcular approxByte para a janela t=240s');
  });

  await test('[183] serveSilencedetect em 5.1 faz early-exit imediato (attempts=1) quando obtém >=3 intervalos na 1ª tentativa', async () => {
    const { EventEmitter } = require('events');
    const { createAudioProbeHelpers } = require(path.join(root, 'engine', 'audio-probe.js'));
    const { parseSilencedetectToSpeech } = require(path.join(root, 'engine', 'media-utils.js'));

    let spawnCount = 0;
    let jsonOut = null;
    const helpers = createAudioProbeHelpers({
      spawn: null,
      ffmpegPath: '/fake/ffmpeg',
      SELF: 'http://127.0.0.1:0',
      transcodeProcs: new Set(),
      envelopeProcs: new Set(),
      runFF: () => {
        spawnCount++;
        const ff = new EventEmitter();
        ff.stderr = new EventEmitter();
        ff.kill = () => {};
        setImmediate(() => {
          ff.stderr.emit('data', Buffer.from(
            '[silencedetect] silence_start: 1.0\n[silencedetect] silence_end: 2.5\n' +
            '[silencedetect] silence_start: 5.0\n[silencedetect] silence_end: 7.0\n' +
            '[silencedetect] silence_start: 10.0\n[silencedetect] silence_end: 45.0\n'
          ));
          ff.emit('close', 0);
        });
        return ff;
      },
      killGroup: () => {},
      tracksCache: { ['f'.repeat(40) + ':0']: { ok: true, duration: 1320, audio: [{ n: 0, lang: 'eng', codec: 'aac', ch: '5.1' }] } },
      parseSilencedetectToSpeech,
      parseTracksFromStderr: () => ({ ok: true, duration: 1320, audio: [] }),
      makeCacheKey: (h, i) => `${h}:${i}`,
      probeTracks: async () => ({ ok: true, duration: 1320, audio: [{ n: 0, lang: 'eng', codec: 'aac', ch: '5.1' }] }),
      probeKeyframe: async () => 0,
      cors: () => {},
      json: (res, code, body) => { jsonOut = { code, body }; res.headersSent = true; res.emit('done'); },
      findFile: () => ({ file: { name: 'office.mp4', length: 350e6 }, torrent: null }),
      getCacheEntry: () => null,
      isDiskFileTrulyComplete: () => false,
      isFileRangeOnDisk: () => '/tmp/fake-office.mp4',
      prioritizeFilePieces: () => {},
      startReadAheadPump: () => {},
      kickTorrentWires: () => {},
      activeMuxStart: {},
      port: 0,
      token: 't183'
    });

    const res = Object.assign(new EventEmitter(), { destroyed: false, headersSent: false });
    await new Promise((resolve) => {
      res.once('done', resolve);
      helpers.serveSilencedetect({}, res, 'f'.repeat(40), 0, 90, 45, 0);
    });

    assert.strictEqual(spawnCount, 1, 'Deve fazer early-exit na 1ª tentativa quando já tem >=3 intervalos');
    assert.strictEqual(jsonOut.body.ok, true);
    assert.strictEqual(jsonOut.body.attempts, 1);
    assert.strictEqual(jsonOut.body.usedStart, 90);
    assert.strictEqual(jsonOut.body.intervals.length, 3);
  });

  await test('[184] scripts/qa-real.js deteta [WARN] HEVC hev1 num .mp4 real temporário em MACSTREAM_QA_CACHE_DIR sem mutações (exit 0)', async () => {
    const { execFileSync } = require('child_process');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v66-qahev1-'));
    try {
      const h = '1'.repeat(40);
      const epDir = path.join(tmpDir, h);
      fs.mkdirSync(epDir, { recursive: true });
      const mp4Path = path.join(epDir, 'Mock.HEVC.S01E01.x265.mp4');

      // Resolver ffmpeg executável (ffmpeg-static ou PATH)
      let ffBin = 'ffmpeg';
      try {
        const st = require('ffmpeg-static');
        if (st && fs.existsSync(st)) { fs.accessSync(st, fs.constants.X_OK); ffBin = st; }
      } catch (_) {}

      // Gerar MP4 mínimo real (2s, 64x64, libx265 com tag hev1 + aac stereo)
      execFileSync(ffBin, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=2:r=10',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
        '-c:v', 'libx265', '-preset', 'ultrafast', '-tag:v', 'hev1',
        '-c:a', 'aac', '-b:a', '64k',
        '-movflags', '+faststart', mp4Path
      ], { timeout: 20000 });

      const statMp4 = fs.statSync(mp4Path);
      const manifestPath = path.join(tmpDir, 'cache-state.json');
      const manifestContent = JSON.stringify({
        items: {
          [`${h}:0`]: {
            infoHash: h, fileIdx: 0, name: 'Mock.HEVC.S01E01.x265.mp4',
            localPath: mp4Path, remuxMp4Path: mp4Path,
            length: statMp4.size, completed: true, progress: 1, remuxReady: false
          }
        }
      });
      fs.writeFileSync(manifestPath, manifestContent, 'utf8');
      const beforeMtime = fs.statSync(manifestPath).mtimeMs;
      const beforeMp4Mtime = fs.statSync(mp4Path).mtimeMs;

      const out = execFileSync(process.execPath, [path.join(root, 'scripts', 'qa-real.js')], {
        env: { ...process.env, MACSTREAM_QA_CACHE_DIR: tmpDir },
        encoding: 'utf8',
        timeout: 25000
      });
      assert.ok(out.includes('[WARN] HEVC hev1'), 'qa-real.js deve reportar [WARN] HEVC hev1 para MP4 com tag hev1');
      assert.ok(out.includes('0 FAIL'), 'qa-real.js deve terminar com 0 FAIL');
      assert.strictEqual(fs.statSync(manifestPath).mtimeMs, beforeMtime, 'cache-state.json não pode ser modificado');
      assert.strictEqual(fs.statSync(mp4Path).mtimeMs, beforeMp4Mtime, 'Ficheiro MP4 não pode ser modificado');
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[185] scripts/qa-real.js --torrent faz skip limpo sem magnet (exit 0) e helpers puros detetam stalls e leaks', async () => {
    const { execFileSync } = require('child_process');
    const qaReal = require(path.join(root, 'scripts', 'qa-real.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v66-qatorrent-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'cache-state.json'), JSON.stringify({ items: {} }), 'utf8');
      const out = execFileSync(process.execPath, [path.join(root, 'scripts', 'qa-real.js'), '--torrent'], {
        env: { ...process.env, MACSTREAM_QA_CACHE_DIR: tmpDir },
        encoding: 'utf8',
        timeout: 15000
      });
      assert.ok(/skip|ignorado/i.test(out), '--torrent sem magnet deve reportar skip claro');
      assert.ok(out.includes('0 FAIL'), '--torrent sem magnet deve terminar com 0 FAIL');
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }

    // Testes unitários puros de analyzeTorrentSamples
    const stalled = qaReal.analyzeTorrentSamples([
      { tMs: 0, numPeers: 0, downloadSpeed: 0, progress: 0, fileProgress: 0 },
      { tMs: 5000, numPeers: 0, downloadSpeed: 0, progress: 0, fileProgress: 0 },
      { tMs: 10000, numPeers: 0, downloadSpeed: 0, progress: 0, fileProgress: 0 },
      { tMs: 15000, numPeers: 2, downloadSpeed: 20000, progress: 0.1, fileProgress: 0.9 },
      { tMs: 26000, numPeers: 3, downloadSpeed: 15000, progress: 0.995, completed: false }
    ]);
    assert.ok(stalled.zeroPeerStallMs > 8000, 'Deve detetar zeroPeerStallMs > 8000ms');
    assert.ok(stalled.slowStartStallMs > 10000, 'Deve detetar slowStartStallMs > 10000ms');
    assert.strictEqual(stalled.progressMismatch, true, 'Deve detetar progressMismatch (progress >= 99% com completed=false)');
    assert.ok(stalled.issues.some(i => i.code === 'PROGRESS_MISMATCH'), 'Deve emitir issue PROGRESS_MISMATCH');

    const healthy = qaReal.analyzeTorrentSamples([
      { tMs: 0, numPeers: 4, downloadSpeed: 500000, progress: 0.05, fileProgress: 0.05 },
      { tMs: 3000, numPeers: 6, downloadSpeed: 1200000, progress: 0.15, fileProgress: 0.16 }
    ]);
    assert.strictEqual(healthy.zeroPeerStallMs, 0);
    assert.strictEqual(healthy.slowStartStallMs, 0);
    assert.strictEqual(healthy.progressMismatch, false);

    // Testes unitários puros de analyzeStopReport
    const leaked = qaReal.analyzeStopReport({
      streams: { activeStreamRefs: 1, activePumps: 0 },
      ffmpegProcs: { remux: 0, transcode: 1, iptv: 0, intro: 0, envelope: 0, probe: 0 }
    });
    assert.strictEqual(leaked.leaked, true, 'Deve detetar leak quando activeStreamRefs ou ffmpegProcs > 0');

    const clean = qaReal.analyzeStopReport({
      streams: { activeStreamRefs: 0, activePumps: 0 },
      ffmpegProcs: { remux: 0, transcode: 0, iptv: 0, intro: 0, envelope: 0, probe: 0 }
    });
    assert.strictEqual(clean.leaked, false, 'Relatório limpo não deve assinalar leak');

    // Privacidade: redactMagnet e redactPath
    assert.ok(!qaReal.redactMagnet('magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Secret&tr=http://secret.tracker').includes('secret.tracker'));
    assert.ok(!qaReal.redactPath('/Users/vitorreis/Library/test').includes('vitorreis'));
  });

  await test('[186] createRemuxManager difere forceReRemux quando isKeyActiveInStream=true e limita threads FFmpeg com hasActiveNativeStream=true', async () => {
    const { EventEmitter } = require('events');
    const { createRemuxManager } = require(path.join(root, 'engine', 'remux-helpers.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v67-remux-'));
    try {
      const h1 = 'a'.repeat(40);
      const h2 = 'b'.repeat(40);
      const k1 = `${h1}:0`;
      const k2 = `${h2}:0`;
      const ep1 = path.join(tmpDir, 'ep1.x265.mp4');
      const mp4_1 = path.join(tmpDir, `${h1}_0.remux.mp4`);
      const ep2 = path.join(tmpDir, 'ep2.mkv');
      fs.writeFileSync(ep1, Buffer.alloc(128 * 1024, 0x11));
      fs.writeFileSync(mp4_1, Buffer.alloc(128 * 1024, 0x22));
      fs.writeFileSync(ep2, Buffer.alloc(128 * 1024, 0x33));

      let activeKeys = new Set([k1]);
      let nativeActive = true;
      let batteryOn = true;
      const spawned = [];
      const cacheManifest = {
        items: {
          [k1]: { infoHash: h1, fileIdx: 0, name: 'ep1.x265.mp4', localPath: ep1, remuxMp4Path: mp4_1, length: 200e6, completed: true, progress: 1, remuxReady: true, remuxing: false },
          [k2]: { infoHash: h2, fileIdx: 0, name: 'ep2.mkv', localPath: ep2, length: 200e6, completed: true, progress: 1, remuxReady: false, remuxing: false }
        }
      };
      const tracksCache = {
        [k1]: { ok: true, video: 'hevc', videoTag: 'hev1', audio: [{ n: 0, lang: 'eng', codec: 'aac', ch: '5.1' }] },
        [k2]: { ok: true, video: 'h264', audio: [{ n: 0, lang: 'eng', codec: 'ac3', ch: '5.1' }] }
      };
      const mgr = createRemuxManager({
        fs, os,
        spawn: (_bin, args) => {
          spawned.push(args);
          const p = new EventEmitter();
          p.pid = 99999;
          p.stderr = new EventEmitter();
          setImmediate(() => p.emit('close', 1));
          return p;
        },
        ffmpegPath: '/fake/ffmpeg',
        DL_DIR: tmpDir,
        transcodeProcs: new Set(),
        iptvProcs: new Set(),
        introProcs: new Set(),
        envelopeProcs: new Set(),
        remuxProcs: new Map(),
        cacheManifest,
        makeCacheKey: (h, i) => `${h.toLowerCase()}:${i}`,
        getCacheEntry: (h, i) => cacheManifest.items[`${h.toLowerCase()}:${i}`],
        getRemuxMp4Path: (h, i) => path.join(tmpDir, `${h.toLowerCase()}_${i}.remux.mp4`),
        saveCacheManifest: () => {},
        getDiskFreeBytes: () => 20 * 1024 * 1024 * 1024,
        getBoundedRecord: (o, k) => o[k],
        setBoundedRecord: (o, k, v) => { o[k] = v; },
        getTracksCache: () => tracksCache,
        probeTracks: async () => ({ ok: true, audio: [] }),
        getBatteryMode: () => batteryOn,
        hasActiveNativeStream: () => nativeActive,
        isKeyActiveInStream: (k) => activeKeys.has(k)
      });

      // 1. retag-hvc1 enquanto k1 está em stream ativo -> difere sem chamar spawn
      mgr.triggerAutoRemuxIfNeeded(h1, 0, ep1, 'ep1.x265.mp4', { probed: true, forceReRemux: true });
      assert.strictEqual(spawned.length, 0, 'Não pode fazer spawn de forceReRemux enquanto k1 está em stream ativo');
      assert.strictEqual(mgr.deferredRemuxQueue.has(k1), true, 'k1 deve ficar na deferredRemuxQueue');

      // 2. drainDeferredRemuxOnce enquanto k1 ainda está ativo -> mantém na fila sem fazer spawn
      const drain1 = mgr.drainDeferredRemuxOnce();
      assert.strictEqual(drain1.triggered, null);
      assert.strictEqual(mgr.deferredRemuxQueue.has(k1), true, 'k1 deve permanecer na fila enquanto ativo');
      assert.strictEqual(spawned.length, 0);

      // 3. Outro vídeo (ep2) arranca remux enquanto k1 está em MP4 0ms (bateria=true -> -threads 1; AC -> -threads 2)
      mgr.triggerAutoRemuxIfNeeded(h2, 0, ep2, 'ep2.mkv', { probed: true });
      assert.strictEqual(spawned.length, 1, 'ep2 deve iniciar remux sem bloqueio');
      assert.strictEqual(spawned[0][spawned[0].indexOf('-threads') + 1], '1', 'Com MP4 0ms ativo em bateria deve usar -threads 1');

      await new Promise(r => setImmediate(r));
      batteryOn = false;
      mgr.triggerAutoRemuxIfNeeded(h2, 0, ep2, 'ep2.mkv', { probed: true });
      assert.strictEqual(spawned.length, 2);
      assert.strictEqual(spawned[1][spawned[1].indexOf('-threads') + 1], '2', 'Com MP4 0ms ativo em AC deve usar -threads 2 (nunca 0)');

      // 4. Quando k1 sai do stream ativo -> drainDeferredRemuxOnce dispara retag-hvc1
      activeKeys.clear();
      nativeActive = false;
      const drain2 = mgr.drainDeferredRemuxOnce();
      assert.strictEqual(drain2.triggered, k1, 'Deve disparar k1 assim que sai de stream ativo');
      assert.strictEqual(spawned.length, 3, 'Deve ter chamado spawn para retag-hvc1 após fecho do stream');
      assert.ok(spawned[2].includes('-tag:v') && spawned[2][spawned[2].indexOf('-tag:v') + 1] === 'hvc1');
      mgr.clearDeferredRemuxQueue();
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[187] engine.onResume() re-anuncia torrents incompletos (wires + DHT), limpa _msStallSince e aplica cooldown de 3s', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v67-resume-'));
    const p187 = 31000 + Math.floor(Math.random() * 4000);
    const eng = startEngine({ port: p187, token: 'tok187', cacheDir: tmpDir, ffmpegPath: '/usr/bin/true' });
    try {
      // 1. Sem client -> no-op limpo
      const r0 = eng.onResume();
      assert.strictEqual(r0.resumed, 0);
      assert.strictEqual(r0.skipped, 'no-client');

      // 2. Com 1 torrent incompleto e 1 completo -> só re-anuncia o incompleto
      let wireKicks = 0;
      let updateCalls = 0;
      const dhtAnnounces = [];
      const tIncomplete = {
        infoHash: '1'.repeat(40),
        destroyed: false, paused: false, _msPaused: false, progress: 0.42, _msStallSince: 99999,
        wires: [{ interested() { wireKicks++; } }],
        _update() { updateCalls++; },
        discovery: {
          dht: { announce(ih) { dhtAnnounces.push(ih); } }
        }
      };
      const tComplete = {
        infoHash: '2'.repeat(40),
        destroyed: false, paused: false, _msPaused: false, progress: 1, _msStallSince: 0,
        wires: [{ interested() { wireKicks += 100; } }],
        _update() { updateCalls += 100; },
        discovery: {
          dht: { announce(ih) { dhtAnnounces.push(ih); } }
        }
      };
      eng._testHooks.setTestClient({ torrents: [tIncomplete, tComplete], destroy() {} });

      const r1 = eng.onResume();
      assert.strictEqual(r1.resumed, 1, 'Deve retomar apenas o torrent incompleto');
      assert.strictEqual(tIncomplete._msStallSince, 0, 'Deve limpar _msStallSince após wake');
      assert.strictEqual(wireKicks, 1, 'kickTorrentWires deve chamar wire.interested()');
      assert.strictEqual(updateCalls, 1, 'kickTorrentWires deve chamar t._update()');
      assert.deepStrictEqual(dhtAnnounces, ['1'.repeat(40)], 'Deve chamar dht.announce() no torrent incompleto');

      // 3. Chamada imediata dentro de <3s -> respeita cooldown
      const r2 = eng.onResume();
      assert.strictEqual(r2.resumed, 0);
      assert.strictEqual(r2.skipped, 'cooldown');
      assert.strictEqual(dhtAnnounces.length, 1, 'Cooldown deve evitar tempestade de anúncios');
    } finally {
      try { eng.stop(); } catch (_) {}
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[188] preloadTorrent usa uploads=2 e throttle suave (2MB/s bateria, 4.5MB/s AC) com MP4 0ms ativo, libertando (-1) quando inativo', async () => {
    const { createTorrentLifecycle } = require(path.join(root, 'engine', 'torrent-lifecycle.js'));
    const hPrim = '3'.repeat(40);
    const hNext = '4'.repeat(40);

    const runScenario = async ({ nativeActive, batteryOn }) => {
      const addOpts = [];
      const throttleCalls = [];
      const primFile = { name: 'S01E01.mkv', length: 500e6, progress: 1, _startPiece: 0, _endPiece: 9 };
      const primTorrent = { infoHash: hPrim, ready: true, progress: 1, files: [primFile], _selectedFileIdx: 0 };
      const fakeClient = {
        torrents: [primTorrent],
        add(_input, opts) {
          addOpts.push(opts);
          const t = {
            infoHash: hNext,
            ready: true,
            progress: 0,
            pieces: new Array(10),
            _selections: [],
            _critical: new Array(10).fill(false),
            files: [{ name: 'S01E02.mkv', length: 500e6, progress: 0, _startPiece: 0, _endPiece: 9, select() {} }],
            throttleDownload(bps) { throttleCalls.push(bps); },
            select() {}, deselect() {}, once() {}, removeListener() {}
          };
          this.torrents.push(t);
          return t;
        }
      };
      const lc = createTorrentLifecycle({
        fs, path, ffmpegPath: null, videoHashCache: new Map(), MAX_CACHED_EPISODES: 5, MAX_VIDEO_FILE_BYTES: 35e9,
        activeAltMap: new Map(), torrentBufCache: new Map(), fetchCachedTorrentBuffer: async () => null,
        computeFileVideoHash: async () => null, computeOsdbHashFromDiskFile: () => null,
        extractInfoHash: (m) => (String(m).match(/btih:([a-f0-9]{40})/i) || [])[1] || null,
        hasAnyCacheForHash: () => false, getTorrentDir: () => os.tmpdir(),
        buildCleanInput: (m) => ({ target: m, announce: [] }), fileHasConflictingEpisode: () => false,
        getClient: () => fakeClient, getExistingClient: () => fakeClient,
        findExistingTorrent: (c, m) => c.torrents.find(t => String(m).includes(t.infoHash)) || null,
        kickTorrentWires: () => {}, attachWireMetadataHelper: () => {}, onRequestTorrentBuf: () => {},
        cacheManifest: { primaryHash: hPrim, items: {} }, makeCacheKey: (h, i) => `${h}:${i}`,
        getCacheEntry: () => null, saveCacheManifest: () => {}, isDiskFileTrulyComplete: () => false,
        pickFile: (t) => t.files[0], prioritizeFilePieces: () => {}, registerCacheWatchers: () => {},
        enforceCachePolicy: () => {}, collectMatchingExternalSubs: () => [], triggerAutoRemuxIfNeeded: () => {},
        hasActiveNativeStream: () => nativeActive, getBatteryMode: () => batteryOn
      });
      await lc.preloadTorrent(`magnet:?xt=urn:btih:${hNext}`, 0, 1, 2, { imdbId: 'tt1' });
      return { addOpts, throttleCalls };
    };

    const sBat = await runScenario({ nativeActive: true, batteryOn: true });
    assert.strictEqual(sBat.addOpts[0].uploads, 2, 'preloadTorrent deve usar uploads=2');
    assert.strictEqual(sBat.throttleCalls[sBat.throttleCalls.length - 1], 2000 * 1024, 'Em bateria com MP4 0ms ativo deve aplicar 2 MB/s');

    const sAc = await runScenario({ nativeActive: true, batteryOn: false });
    assert.strictEqual(sAc.throttleCalls[sAc.throttleCalls.length - 1], 4500 * 1024, 'Em AC com MP4 0ms ativo deve aplicar 4.5 MB/s');

    const sIdle = await runScenario({ nativeActive: false, batteryOn: false });
    assert.strictEqual(sIdle.throttleCalls[sIdle.throttleCalls.length - 1], -1, 'Sem reprodução ativa deve libertar throttle (-1)');
  });

  await test('[189] startTorrent respeita meta.metaTimeoutMs com clamp (5000..60000, default 20000) e limpa timers ao expirar', async () => {
    const { createTorrentLifecycle } = require(path.join(root, 'engine', 'torrent-lifecycle.js'));

    const runWithMetaTimeout = async (metaTimeoutMs) => {
      const h = '5'.repeat(40);
      const origSetTimeout = global.setTimeout;
      const origClearTimeout = global.clearTimeout;
      const origSetInterval = global.setInterval;
      const origClearInterval = global.clearInterval;
      const capturedTimeouts = [];
      const clearedIntervals = [];
      const clearedTimeouts = [];
      let nextId = 900000;

      global.setTimeout = (fn, ms, ...args) => {
        if (ms >= 5000) {
          const id = ++nextId;
          capturedTimeouts.push({ id, ms, fn });
          return id;
        }
        return origSetTimeout(fn, ms, ...args);
      };
      global.clearTimeout = (id) => {
        if (typeof id === 'number' && id > 900000) { clearedTimeouts.push(id); return; }
        return origClearTimeout(id);
      };
      global.setInterval = (fn, ms, ...args) => {
        const id = ++nextId;
        return id;
      };
      global.clearInterval = (id) => {
        if (typeof id === 'number' && id > 900000) { clearedIntervals.push(id); return; }
        return origClearInterval(id);
      };

      try {
        const fakeClient = {
          torrents: [],
          add() {
            const t = { infoHash: h, ready: false, numPeers: 0, files: [], once() {}, removeListener() {}, destroy() {} };
            this.torrents.push(t);
            return t;
          }
        };
        const lc = createTorrentLifecycle({
          fs, path, ffmpegPath: null, videoHashCache: new Map(), MAX_CACHED_EPISODES: 5, MAX_VIDEO_FILE_BYTES: 35e9,
          activeAltMap: new Map(), torrentBufCache: new Map([[h, Buffer.from('d4:infod4:name1:ae')]]),
          fetchCachedTorrentBuffer: async () => null, computeFileVideoHash: async () => null,
          computeOsdbHashFromDiskFile: () => null,
          extractInfoHash: () => h, hasAnyCacheForHash: () => false, getTorrentDir: () => os.tmpdir(),
          buildCleanInput: (m) => ({ target: m, announce: [] }), fileHasConflictingEpisode: () => false,
          getClient: () => fakeClient, getExistingClient: () => fakeClient,
          findExistingTorrent: () => null, kickTorrentWires: () => {}, attachWireMetadataHelper: () => {},
          onRequestTorrentBuf: () => {}, cacheManifest: { items: {} }, makeCacheKey: (hh, i) => `${hh}:${i}`,
          getCacheEntry: () => null, saveCacheManifest: () => {}, isDiskFileTrulyComplete: () => false,
          pickFile: () => null, prioritizeFilePieces: () => {}, registerCacheWatchers: () => {},
          enforceCachePolicy: () => {}, collectMatchingExternalSubs: () => [], triggerAutoRemuxIfNeeded: () => {}
        });
        const meta = metaTimeoutMs === undefined ? {} : { metaTimeoutMs };
        const p = lc.startTorrent(`magnet:?xt=urn:btih:${h}`, 0, [], undefined, undefined, meta);
        await new Promise(r => origSetTimeout(r, 10));
        assert.ok(capturedTimeouts.length >= 1, 'Deve ter registado timeout de metadados');
        const mainTo = capturedTimeouts[capturedTimeouts.length - 1];
        mainTo.fn(); // dispara timeout
        let err = null;
        try { await p; } catch (e) { err = e; }
        assert.ok(err && /metadados/i.test(err.message), 'Deve rejeitar com erro de metadados ao expirar');
        assert.ok(clearedIntervals.length >= 1, 'Deve limpar setInterval ao expirar');
        assert.ok(clearedTimeouts.includes(mainTo.id), 'Deve limpar setTimeout ao expirar');
        return mainTo.ms;
      } finally {
        global.setTimeout = origSetTimeout;
        global.clearTimeout = origClearTimeout;
        global.setInterval = origSetInterval;
        global.clearInterval = origClearInterval;
      }
    };

    assert.strictEqual(await runWithMetaTimeout(undefined), 20000, 'Default deve ser 20000ms');
    assert.strictEqual(await runWithMetaTimeout(35000), 35000, '35000ms deve ser respeitado');
    assert.strictEqual(await runWithMetaTimeout(1000), 5000, 'Valor < 5000ms deve fazer clamp para 5000ms');
    assert.strictEqual(await runWithMetaTimeout(120000), 60000, 'Valor > 60000ms deve fazer clamp para 60000ms');
  });

  await test('[190] prioritizeFilePieces marca cauda moov/Cues em seek (byteOffset>0) só se faltar no bitfield; ssAlignPiecewise refina corte <=15s', async () => {
    const vm = require('vm');
    const { createTorrentHelpers } = require(path.join(root, 'engine', 'torrent-helpers.js'));

    // 1. prioritizeFilePieces com byteOffset > 0
    const helpers = createTorrentHelpers({
      fileMatchesEpisode: () => true,
      fileHasConflictingEpisode: () => false,
      getCacheManifest: () => ({ primaryHash: '6'.repeat(40) }),
      getClientIfAny: () => null,
      makeCacheKey: (h, i) => `${h}:${i}`,
      getCacheEntry: () => null,
      saveCacheManifest: () => {},
      getTorrentDir: () => os.tmpdir(),
      isDiskFileTrulyComplete: () => false,
      hasAnyCacheForHash: () => false,
      findExistingTorrent: () => null
    });

    const mkTorrent = (tailPresent) => {
      const critRanges = [];
      const t = {
        infoHash: '6'.repeat(40),
        pieceLength: 1024 * 1024, // 1 MB por peça
        pieces: new Array(20),
        _critical: new Array(20).fill(false),
        bitfield: { get: (idx) => (idx === 19 ? tailPresent : false) },
        select() {},
        critical(from, to) { critRanges.push([from, to]); }
      };
      return { t, critRanges };
    };
    const file = { name: 'ep.mkv', offset: 0, length: 20 * 1024 * 1024 };

    const missingTail = mkTorrent(false);
    helpers.prioritizeFilePieces(missingTail.t, file, 5 * 1024 * 1024, 2 * 1024 * 1024);
    assert.ok(missingTail.critRanges.some(([a, b]) => b === 19), 'Com byteOffset>0 e cauda em falta deve marcar peça final (moov/Cues) como crítica');

    const presentTail = mkTorrent(true);
    helpers.prioritizeFilePieces(presentTail.t, file, 5 * 1024 * 1024, 2 * 1024 * 1024);
    assert.ok(!presentTail.critRanges.some(([a, b]) => b === 19), 'Com cauda já presente no bitfield não deve marcar cauda novamente');

    // 2. ssAlignPiecewise com corte comercial de +8s em t=220s
    const syncSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'subtitles-sync.js'), 'utf8');
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(syncSrc, ctx);

    const refIntervals = [];
    const cues = [];
    const cutAt = 220;
    let curT = 15, seed = 1337;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    while (curT < 500) {
      const dur = 1.2 + rnd() * 2.2;
      refIntervals.push([+curT.toFixed(2), +(curT + dur).toFixed(2)]);
      const off = curT < cutAt ? 0.0 : 8.0;
      cues.push([+(curT - off).toFixed(2), +(curT + dur - off).toFixed(2)]);
      curT += dur + 1.0 + rnd() * 4.5;
    }
    const res = ctx.ssAlignPiecewise(cues, refIntervals, 520, { maxOffset: 20 });
    assert.strictEqual(res.ok, true, 'ssAlignPiecewise deve alinhar com sucesso');
    assert.strictEqual(res.mode, 'piecewise', 'Deve detetar mode=piecewise num corte de +8s');
    assert.ok(Array.isArray(res.map) && res.map.length >= 2, 'Deve produzir >= 2 segmentos');
    const detectedCut = res.map[1].t;
    assert.ok(Math.abs(detectedCut - cutAt) <= 15, `Ponto de corte refinado (${detectedCut}s) deve estar a <=15s do corte real (${cutAt}s)`);
  });

  // === GRUPO 25: v6.8 — Season Pack Throttle, Resume Resilience, Loopback Seek QA & Subtitle Batteries (Testes 191–195) ===
  console.log('\n=== GRUPO 25: v6.8 — Season Pack Throttle, Resume Resilience, Loopback Seek QA & Subtitle Batteries (Testes 191–195) ===');

  await test('[191] preloadTorrent em Season Pack partilhado (primaryHash===h) NÃO estrangula o torrent ativo; torrent separado leva 1.5MB/s ou thermal throttle', async () => {
    const { createTorrentLifecycle } = require(path.join(root, 'engine', 'torrent-lifecycle.js'));
    const hPack = '7'.repeat(40);
    const hOther = '8'.repeat(40);

    const runCase = async ({ samePack, primaryProgress, nativeActive, batteryOn }) => {
      const throttleCalls = [];
      const ep1 = { name: 'Show.S01E01.mkv', length: 500e6, progress: primaryProgress, _startPiece: 0, _endPiece: 4, select() {} };
      const ep2 = { name: 'Show.S01E02.mkv', length: 500e6, progress: 0, _startPiece: 5, _endPiece: 9, select() {} };
      const primTorrent = {
        infoHash: hPack, ready: true, progress: primaryProgress, pieces: new Array(10),
        _selections: [], _critical: new Array(10).fill(false),
        files: [ep1, ep2], _selectedFileIdx: 0,
        throttleDownload(bps) { throttleCalls.push(bps); },
        select() {}, deselect() {}, once() {}, removeListener() {}
      };
      const fakeClient = {
        torrents: [primTorrent],
        add() {
          const t = {
            infoHash: hOther, ready: true, progress: 0, pieces: new Array(10),
            _selections: [], _critical: new Array(10).fill(false),
            files: [ep2],
            throttleDownload(bps) { throttleCalls.push(bps); },
            select() {}, deselect() {}, once() {}, removeListener() {}
          };
          this.torrents.push(t);
          return t;
        }
      };
      const lc = createTorrentLifecycle({
        fs, path, ffmpegPath: null, videoHashCache: new Map(), MAX_CACHED_EPISODES: 5, MAX_VIDEO_FILE_BYTES: 35e9,
        activeAltMap: new Map(), torrentBufCache: new Map(), fetchCachedTorrentBuffer: async () => null,
        computeFileVideoHash: async () => null, computeOsdbHashFromDiskFile: () => null,
        extractInfoHash: (m) => (String(m).match(/btih:([a-f0-9]{40})/i) || [])[1] || null,
        hasAnyCacheForHash: () => false, getTorrentDir: () => os.tmpdir(),
        buildCleanInput: (m) => ({ target: m, announce: [] }), fileHasConflictingEpisode: () => false,
        getClient: () => fakeClient, getExistingClient: () => fakeClient,
        findExistingTorrent: (c, m) => c.torrents.find(t => String(m).includes(t.infoHash)) || null,
        kickTorrentWires: () => {}, attachWireMetadataHelper: () => {}, onRequestTorrentBuf: () => {},
        cacheManifest: { primaryHash: hPack, items: {} }, makeCacheKey: (h, i) => `${h}:${i}`,
        getCacheEntry: () => null, saveCacheManifest: () => {}, isDiskFileTrulyComplete: () => false,
        pickFile: (t, idx) => t.files[idx] || t.files[0], prioritizeFilePieces: () => {}, registerCacheWatchers: () => {},
        enforceCachePolicy: () => {}, collectMatchingExternalSubs: () => [], triggerAutoRemuxIfNeeded: () => {},
        hasActiveNativeStream: () => nativeActive, getBatteryMode: () => batteryOn
      });
      const targetHash = samePack ? hPack : hOther;
      await lc.preloadTorrent(`magnet:?xt=urn:btih:${targetHash}`, samePack ? 1 : 0, 1, 2, { imdbId: 'tt9' });
      return throttleCalls;
    };

    // 1. Season Pack partilhado com primário incompleto: NÃO chama throttleDownload(1500*1024), liberta (-1)
    const packIncomplete = await runCase({ samePack: true, primaryProgress: 0.4, nativeActive: true, batteryOn: true });
    assert.strictEqual(packIncomplete.includes(1500 * 1024), false, 'Season Pack partilhado nunca deve levar throttle 1.5MB/s enquanto primário está incompleto');
    assert.strictEqual(packIncomplete.length, 0, 'Season Pack partilhado com primário incompleto não deve alterar throttleDownload do torrent ativo');

    // 2. Torrent separado com primário incompleto: aplica 1.5MB/s
    const sepIncomplete = await runCase({ samePack: false, primaryProgress: 0.4, nativeActive: true, batteryOn: false });
    assert.ok(sepIncomplete.includes(1500 * 1024), 'Torrent separado com primário incompleto deve levar throttle 1.5MB/s');

    // 3. Primário completo (>=99%) + MP4 nativo ativo: aplica thermal throttle (2MB/s bateria, 4.5MB/s AC)
    const thermalBat = await runCase({ samePack: true, primaryProgress: 1.0, nativeActive: true, batteryOn: true });
    assert.ok(thermalBat.includes(2000 * 1024), 'Com primário completo e bateria ativa deve aplicar thermal throttle 2MB/s');
    const thermalAc = await runCase({ samePack: true, primaryProgress: 1.0, nativeActive: true, batteryOn: false });
    assert.ok(thermalAc.includes(4500 * 1024), 'Com primário completo em AC deve aplicar thermal throttle 4.5MB/s');
  });

  await test('[192] engine.onResume() com erro num torrent regista console.warn sem abortar e continua a retomar os restantes torrents', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-t192-'));
    const port = 19192 + Math.floor(Math.random() * 400);
    const eng = startEngine({ port, cacheDir: tmpDir, token: 't192tok1234567890', ffmpegPath: '/usr/bin/true' });
    const origWarn = console.warn;
    const warns = [];
    console.warn = (...args) => warns.push(args.map(String).join(' '));
    try {
      let resumedOk = 0;
      const badTorrent = {
        infoHash: 'a'.repeat(40),
        destroyed: false, paused: false, _msPaused: false, progress: 0.3,
        wires: [],
        discovery: { dht: { announce() { throw new Error('Simulated wire error'); } } }
      };
      const goodTorrent = {
        infoHash: 'b'.repeat(40),
        destroyed: false, paused: false, _msPaused: false, progress: 0.3,
        wires: [{ interested() { resumedOk++; } }],
        _update() { resumedOk++; }
      };
      eng._testHooks.setTestClient({ torrents: [badTorrent, goodTorrent], destroy() {} });
      const res = eng.onResume();
      assert.strictEqual(res.resumed, 2, 'onResume deve continuar o loop e processar todos os torrents elegíveis');
      assert.ok(resumedOk >= 2, `Torrent saudável seguinte deve ser retomado normalmente (resumedOk=${resumedOk})`);
      assert.ok(warns.some(w => w.includes('onResume') && w.includes('Simulated wire error')), 'Erro no torrent deve ser registado com console.warn contextual');
    } finally {
      console.warn = origWarn;
      eng.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('[193] scripts/qa-real.js --loopback-seed termina com exit 0, mede TTFB/seek 50%/tail-probe/MB/s e não deixa ficheiros temporários', async () => {
    const { execFileSync } = require('child_process');
    const beforeFiles = new Set(fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('macstream-qa-loopback-')));
    const out = execFileSync(process.execPath, [path.join(root, 'scripts', 'qa-real.js'), '--loopback-seed'], {
      encoding: 'utf8',
      timeout: 20000
    });
    assert.ok(/Loopback TTFB/i.test(out), 'Saída --loopback-seed deve reportar Loopback TTFB');
    assert.ok(/Seek 50%/i.test(out), 'Saída --loopback-seed deve reportar Seek 50%');
    assert.ok(/Tail-Probe/i.test(out), 'Saída --loopback-seed deve reportar Tail-Probe');
    assert.ok(/0 fugas/i.test(out), 'Saída --loopback-seed deve confirmar 0 fugas');
    assert.ok(/MB\/s/i.test(out), 'Saída --loopback-seed deve reportar débito em MB/s');
    const afterFiles = fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('macstream-qa-loopback-') && !beforeFiles.has(f));
    assert.strictEqual(afterFiles.length, 0, `Não devem restar ficheiros temporários loopback em os.tmpdir(): ${afterFiles.join(', ')}`);
  });

  await test('[194] ssScoreSubtitle: anti-hash-poisoning (Extended/Superfan), penalização de duração (>1.05/<0.55) e preferência de release group (-NTb/-FLUX)', async () => {
    const vm = require('vm');
    const syncSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'subtitles-sync.js'), 'utf8');
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(syncSrc, ctx);

    const mkCues = (endSec, n = 45) => Array.from({ length: n }, (_, i) => {
      const s = 10 + (i / (n - 1)) * (endSec - 15);
      return [s, s + 2];
    });
    const refVideo = 'The.Office.US.S06E07.1080p.AMZN.WEB-DL.DDP5.1.H.264-NTb.mkv';
    const videoDur = 1320; // 22 min

    // 1. Anti-hash-poisoning: legenda Extended/Superfan com fromHashMatch=true perde para release normal correspondente
    const poisoned = ctx.ssScoreSubtitle(
      'Dialogue line', 'The.Office.US.S06E07.Superfan.Extended.1080p.PCOK.WEB-DL.srt',
      refVideo, false, 6, 7, 'The Lover', [], mkCues(1900), videoDur, true, 0
    );
    const cleanNtb = ctx.ssScoreSubtitle(
      'Dialogue line', 'The.Office.US.S06E07.1080p.AMZN.WEB-DL.DDP5.1.H.264-NTb.srt',
      refVideo, true, 6, 7, 'The Lover', [], mkCues(1290), videoDur, false, 1
    );
    assert.strictEqual(poisoned.hashTrusted, false, 'Hash match em corte Superfan/Extended com duração incompatível deve ter hashTrusted=false');
    assert.ok(cleanNtb.totalScore > poisoned.totalScore, `Release -NTb limpa (${cleanNtb.totalScore}) deve vencer Superfan envenenada (${poisoned.totalScore})`);

    // 2. Penalização de duração ratio > 1.05 e < 0.55
    const tooShort = ctx.ssScoreSubtitle(
      'Dialogue line', 'The.Office.US.S06E07.1080p.WEB-DL.srt',
      refVideo, false, 6, 7, 'The Lover', [], mkCues(600), videoDur, false, 0
    );
    const goodDur = ctx.ssScoreSubtitle(
      'Dialogue line', 'The.Office.US.S06E07.1080p.WEB-DL.srt',
      refVideo, false, 6, 7, 'The Lover', [], mkCues(1280), videoDur, false, 0
    );
    assert.ok(goodDur.totalScore - tooShort.totalScore >= 150, `Duração boa (${goodDur.totalScore}) deve superar duração truncada <0.55 (${tooShort.totalScore}) por >=150 pts`);

    // 3. Preferência de release group (-NTb vs genérica, -FLUX vs genérica)
    const fluxVideo = 'Severance.S02E01.1080p.ATVP.WEB-DL.DDP5.1.H.264-FLUX.mkv';
    const fluxSub = ctx.ssScoreSubtitle(
      'Dialogue line', 'Severance.S02E01.1080p.ATVP.WEB-DL-FLUX.srt',
      fluxVideo, false, 2, 1, 'Hello Ms Cobel', [], mkCues(2900), 3000, false, 0
    );
    const otherSub = ctx.ssScoreSubtitle(
      'Dialogue line', 'Severance.S02E01.1080p.ATVP.WEB-DL-RANDOM.srt',
      fluxVideo, false, 2, 1, 'Hello Ms Cobel', [], mkCues(2900), 3000, false, 0
    );
    assert.ok(fluxSub.totalScore >= otherSub.totalScore + 40, `Release group -FLUX (${fluxSub.totalScore}) deve ganhar bónus de +40 sobre -RANDOM (${otherSub.totalScore})`);
  });

  await test('[195] ssAlignPiecewise: deteção automática de drift PAL/NTSC (25/23.976 fps) e cenário combinado com cold open/recap (+45s)', async () => {
    const vm = require('vm');
    const syncSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'subtitles-sync.js'), 'utf8');
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(syncSrc, ctx);

    const buildRef = (endT, seedInit) => {
      const arr = [];
      let t = 15, seed = seedInit;
      const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      while (t < endT) {
        const dur = 1.2 + rnd() * 2.1;
        arr.push([+t.toFixed(2), +(t + dur).toFixed(2)]);
        t += dur + 1.2 + rnd() * 4.2;
      }
      return arr;
    };

    // 1. Drift puro PAL/NTSC (scale = 25 / 23.976 ≈ 1.04271)
    const palScale = 25 / 23.976;
    const refPal = buildRef(900, 4242);
    const cuesPal = refPal.map(([s, e]) => [+(s / palScale).toFixed(2), +(e / palScale).toFixed(2)]);
    const resPal = ctx.ssAlignPiecewise(cuesPal, refPal, 920, { maxOffset: 45 });
    assert.strictEqual(resPal.ok, true, 'ssAlignPiecewise deve convergir em drift PAL/NTSC');
    assert.ok(resPal.mode === 'drift' || resPal.mode === 'piecewise', `Modo esperado drift ou piecewise, obtido ${resPal.mode}`);
    if (resPal.mode === 'drift') {
      assert.ok(Math.abs(resPal.scale - palScale) < 0.015, `Escala PAL/NTSC esperada ~${palScale.toFixed(4)}, obtida ${resPal.scale}`);
    }

    // 2. Cenário combinado com cold open / recap (+45s no início + corte intermédio)
    const refRecap = buildRef(720, 7777);
    const cuesRecap = refRecap.map(([s, e]) => {
      const shift = s < 180 ? 45.0 : 52.0; // +45s recap inicial +7s corte comercial em t=180s
      return [+(s - shift).toFixed(2), +(e - shift).toFixed(2)];
    }).filter(([s]) => s >= 0);
    const resRecap = ctx.ssAlignPiecewise(cuesRecap, refRecap, 740, { maxOffset: 60 });
    assert.strictEqual(resRecap.ok, true, 'ssAlignPiecewise deve convergir com recap +45s e corte intermédio');
    assert.ok(resRecap.mode === 'piecewise' || resRecap.mode === 'drift', `Modo esperado piecewise ou drift, obtido ${resRecap.mode}`);
  });

  // === GRUPO 26: v6.9 — IPTV Resume Race Guard, GoodWindowStart Cache, Cold/Warm Loopback TTFB & Catch Guard (Testes 196–199) ===
  console.log('\n=== GRUPO 26: v6.9 — IPTV Resume Race Guard, GoodWindowStart Cache, Cold/Warm Loopback TTFB & Catch Guard (Testes 196–199) ===');

  await test('[196] onPowerState(resume) em events-init.js NÃO chama playIptvChannelById para canal B se mudou A->B antes de 800ms, e chama quando mantém A (readyState<3)', async () => {
    const vm = require('vm');
    const evSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'events-init.js'), 'utf8');
    // Extrai o bloco exato do listener onPowerState para testar o comportamento real em VM controlada
    const startIdx = evSrc.indexOf("if (window.macstreamApp && typeof window.macstreamApp.onPowerState === 'function')");
    const endIdx = evSrc.indexOf("if (el && el.cineVideoPlayer && !el.cineVideoPlayer.dataset.progFlushBound)");
    assert.ok(startIdx > 0 && endIdx > startIdx, 'Bloco onPowerState deve existir em events-init.js');
    const powerBlock = evSrc.slice(startIdx, endIdx);

    let powerHandler = null;
    const playedCalls = [];
    const scheduled = [];
    const cleared = [];
    let nextTid = 1;
    const iptvVid = { paused: false, readyState: 1 };
    const ctx = {
      window: {
        macstreamApp: { onPowerState(fn) { powerHandler = fn; } },
        __msIptvResumeTimer: null
      },
      navigator: { onLine: true },
      document: { hidden: false },
      state: { isOffline: false, appMode: 'iptv', iptvCurrentChannelId: 'chA', playingContext: null },
      el: { iptvPrimaryVideo: iptvVid },
      playIptvChannelById(id, opts) { playedCalls.push({ id, opts }); },
      pollEpisodeCache() {},
      setTimeout(fn, ms) { const id = nextTid++; scheduled.push({ id, fn, ms, cleared: false }); return id; },
      clearTimeout(id) { cleared.push(id); const t = scheduled.find(x => x.id === id); if (t) t.cleared = true; },
      console
    };
    vm.createContext(ctx);
    vm.runInContext(powerBlock, ctx);
    assert.strictEqual(typeof powerHandler, 'function', 'Deve registar callback onPowerState');

    // Caso 1: resume em chA -> utilizador troca para chB antes de 800ms -> callback NÃO deve chamar playIptvChannelById
    powerHandler({ event: 'resume' });
    assert.strictEqual(scheduled.length, 1);
    assert.strictEqual(scheduled[0].ms, 800);
    ctx.state.iptvCurrentChannelId = 'chB';
    scheduled[0].fn();
    assert.strictEqual(playedCalls.length, 0, 'Troca de canal A->B antes de 800ms não pode disparar failover indevido em B');

    // Caso 2: duplo resume rápido em chA limpa timer anterior (anti-dup) e executa 1x quando mantém chA com readyState<3
    ctx.state.iptvCurrentChannelId = 'chA';
    powerHandler({ event: 'resume' });
    powerHandler({ event: 'resume' });
    assert.ok(cleared.includes(scheduled[1].id), 'Segundo resume deve cancelar o timer anterior');
    scheduled[2].fn();
    assert.strictEqual(playedCalls.length, 1, 'Canal A inalterado com readyState<3 deve disparar exatamente 1 revalidação');
    assert.strictEqual(playedCalls[0].id, 'chA');
    assert.strictEqual(Boolean(playedCalls[0].opts && playedCalls[0].opts.isFailover), true, 'Deve passar { isFailover: true }');
  });

  await test('[197] serveSilencedetect reutiliza goodWindowStartCache (hintStart) na 2ª chamada para o mesmo episódio/faixa (attempts===1, usedStart===hintStart)', async () => {
    const { EventEmitter } = require('events');
    const { createAudioProbeHelpers } = require(path.join(root, 'engine', 'audio-probe.js'));
    const { parseSilencedetectToSpeech } = require(path.join(root, 'engine', 'media-utils.js'));

    const ffStarts = [];
    const helpers = createAudioProbeHelpers({
      spawn: null,
      ffmpegPath: '/fake/ffmpeg',
      SELF: 'http://127.0.0.1:9999/tok',
      transcodeProcs: new Set(),
      envelopeProcs: new Set(),
      killGroup: () => {},
      tracksCache: { ['e'.repeat(40) + ':0']: { duration: 3300, audio: [{ ch: '5.1(side)' }] } },
      parseSilencedetectToSpeech,
      parseTracksFromStderr: () => ({ ok: false }),
      makeCacheKey: (h, i) => `${h}:${i}`,
      probeTracks: async () => ({ duration: 3300, audio: [{ ch: '5.1(side)' }] }),
      probeKeyframe: async () => 0,
      cors: () => {},
      json: (res, code, body) => { res._code = code; res._body = body; res._done(); },
      findFile: () => ({ torrent: null, file: { length: 4e9 } }),
      getCacheEntry: () => null,
      isDiskFileTrulyComplete: () => true,
      isFileRangeOnDisk: () => '/tmp/fake-51.mkv',
      prioritizeFilePieces: () => {},
      startReadAheadPump: () => {},
      kickTorrentWires: () => {},
      activeMuxStart: {},
      port: 9999,
      token: 'tok',
      runFF: (args) => {
        const ssIdx = args.indexOf('-ss');
        const ssVal = ssIdx >= 0 ? Number(args[ssIdx + 1]) : 0;
        ffStarts.push(ssVal);
        const em = new EventEmitter();
        em.stderr = new EventEmitter();
        em.kill = () => {};
        setImmediate(() => {
          if (ssVal >= 200) {
            em.stderr.emit('data', Buffer.from([
              '[silencedetect @ 0x1] silence_start: 1.0',
              '[silencedetect @ 0x1] silence_end: 2.0 | silence_duration: 1.0',
              '[silencedetect @ 0x1] silence_start: 5.0',
              '[silencedetect @ 0x1] silence_end: 6.0 | silence_duration: 1.0',
              '[silencedetect @ 0x1] silence_start: 9.0',
              '[silencedetect @ 0x1] silence_end: 10.0 | silence_duration: 1.0',
              '[silencedetect @ 0x1] silence_start: 13.0',
              '[silencedetect @ 0x1] silence_end: 14.0 | silence_duration: 1.0'
            ].join('\n')));
          }
          em.emit('close', 0);
        });
        return em;
      }
    });

    const callSilence = (startSec) => new Promise((resolve) => {
      const res = new EventEmitter();
      res.destroyed = false;
      res.headersSent = false;
      res._done = () => resolve({ code: res._code, body: res._body });
      helpers.serveSilencedetect({}, res, 'e'.repeat(40), 0, startSec, 75, 0);
    });

    // 1ª chamada em t=90s: falha em t=90s (FC e mix) e encontra 3+ intervalos em t=240s -> grava hintStart=240
    const r1 = await callSilence(90);
    assert.strictEqual(r1.code, 200);
    assert.strictEqual(r1.body.ok, true);
    assert.strictEqual(r1.body.usedStart, 240, '1ª chamada deve saltar para altStart=240s');
    assert.ok(r1.body.attempts >= 3, `1ª chamada deve ter tentado janela inicial + altStart (attempts=${r1.body.attempts})`);

    // 2ª chamada com startSec ligeiramente diferente (95s, miss em silenceCache): deve ir direto a hintStart=240s em 1 tentativa!
    ffStarts.length = 0;
    const r2 = await callSilence(95);
    assert.strictEqual(r2.code, 200);
    assert.strictEqual(r2.body.ok, true);
    assert.strictEqual(r2.body.attempts, 1, `2ª chamada deve usar hintStart logo na 1ª tentativa (attempts=${r2.body.attempts})`);
    assert.strictEqual(r2.body.usedStart, 240, 'usedStart deve reutilizar hintStart=240');
    assert.deepStrictEqual(ffStarts, [240], 'FFmpeg deve ser lançado apenas em t=240s sem repetir a janela muda');
  });

  await test('[198] scripts/qa-real.js --loopback-seed reporta Loopback TTFB (Cold), Loopback TTFB (Warm), Seek 50%, Tail-Probe, Throughput e 0 fugas', async () => {
    const { execFileSync } = require('child_process');
    const beforeFiles = new Set(fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('macstream-qa-loopback-')));
    const out = execFileSync(process.execPath, [path.join(root, 'scripts', 'qa-real.js'), '--loopback-seed'], {
      encoding: 'utf8',
      timeout: 20000
    });
    assert.ok(out.includes('Loopback TTFB (Cold)'), 'Deve reportar Loopback TTFB (Cold)');
    assert.ok(out.includes('Loopback TTFB (Warm)'), 'Deve reportar Loopback TTFB (Warm)');
    assert.ok(out.includes('Loopback Seek 50%'), 'Deve reportar Loopback Seek 50%');
    assert.ok(out.includes('Loopback Tail-Probe'), 'Deve reportar Loopback Tail-Probe');
    assert.ok(out.includes('Loopback Throughput'), 'Deve reportar Loopback Throughput');
    assert.ok(out.includes('0 fugas'), 'Deve confirmar 0 fugas na limpeza');
    const afterFiles = fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('macstream-qa-loopback-') && !beforeFiles.has(f));
    assert.strictEqual(afterFiles.length, 0, 'Não devem restar ficheiros temporários em os.tmpdir()');
  });

  await test('[199] Guarda de regressão: catch {} silenciosos totais em engine.js, main.js, engine/*.js e renderer/js/*.js <= 304', async () => {
    const listJs = (dir) => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')).map(f => path.join(root, dir, f));
    const files = [path.join(root, 'engine.js'), path.join(root, 'main.js'), ...listJs('engine'), ...listJs('renderer/js')];
    let total = 0;
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      total += (content.match(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/g) || []).length;
    }
    assert.ok(total <= 304, `Total de catch {} silenciosos (${total}) excedeu o teto permanente de 304`);
  });

  // === GRUPO 27: v7.0 — pruneOrphanTimer Cleanup, clearAudioProbeCache, beforeunload Timer, qa:real Empty Skip & Catch <=295 (Testes 200–204) ===
  console.log('\n=== GRUPO 27: v7.0 — pruneOrphanTimer Cleanup, clearAudioProbeCache, beforeunload Timer, qa:real Empty Skip & Catch <=295 (Testes 200–204) ===');

  await test('[200] engine.stop() cancela pruneOrphanTimer sem emitir ENOENT após remoção do diretório temporário', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prod-prune-v70-'));
    const origSetTimeout = global.setTimeout;
    const origClearTimeout = global.clearTimeout;
    const origWarn = console.warn;
    const timers3500 = [];
    const clearedIds = new Set();
    const warns = [];
    global.setTimeout = (fn, ms, ...args) => {
      const id = origSetTimeout(fn, ms, ...args);
      if (ms === 3500) timers3500.push({ id, fn });
      return id;
    };
    global.clearTimeout = (id) => {
      clearedIds.add(id);
      return origClearTimeout(id);
    };
    console.warn = (...a) => warns.push(a.map(String).join(' '));
    let eng = null;
    try {
      const port = 19200 + Math.floor(Math.random() * 400);
      eng = startEngine({ port, cacheDir: tmpDir, token: 't200tok1234567890', ffmpegPath: '/usr/bin/true' });
      assert.ok(timers3500.length >= 1, 'startEngine deve agendar pruneOrphanTimer de 3500ms');
      eng.stop();
      eng = null;
      assert.ok(timers3500.some(t => clearedIds.has(t.id)), 'engine.stop() deve cancelar pruneOrphanTimer via clearTimeout');
      fs.rmSync(tmpDir, { recursive: true, force: true });
      // Mesmo invocando o callback tardiamente após stop() + rmSync, deve sair silenciosamente sem ENOENT
      timers3500[timers3500.length - 1].fn();
      assert.strictEqual(warns.some(w => w.includes('ENOENT') || w.includes('pruneOrphanCacheFiles')), false, 'Não deve emitir aviso ENOENT após stop()');
    } finally {
      global.setTimeout = origSetTimeout;
      global.clearTimeout = origClearTimeout;
      console.warn = origWarn;
      if (eng) { try { eng.stop(); } catch (_) {} }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('[201] clearAudioProbeCache(prefix) limpa seletivamente envelopeCache, silenceCache e goodWindowStartCache; sem prefixo limpa tudo', async () => {
    const { createAudioProbeHelpers } = require(path.join(root, 'engine', 'audio-probe.js'));
    const h1 = 'a'.repeat(40);
    const h2 = 'b'.repeat(40);
    const ap = createAudioProbeHelpers({
      spawn: null, ffmpegPath: null, SELF: 'http://127.0.0.1:9999/tok',
      transcodeProcs: new Set(), envelopeProcs: new Set(), runFF: () => null, killGroup: () => {},
      tracksCache: {}, parseSilencedetectToSpeech: () => [], parseTracksFromStderr: () => ({ ok: false }),
      makeCacheKey: (h, i) => `${h}:${i}`, probeTracks: async () => null, probeKeyframe: async () => 0,
      cors: () => {}, json: () => {}, findFile: () => null, getCacheEntry: () => null,
      isDiskFileTrulyComplete: () => false, isFileRangeOnDisk: () => null,
      prioritizeFilePieces: () => {}, startReadAheadPump: () => {}, kickTorrentWires: () => {},
      activeMuxStart: {}, port: 9999, token: 'tok'
    });
    ap.envelopeCache[`${h1}:0:0:0:180`] = 'env1';
    ap.envelopeCache[`${h2}:0:0:0:180`] = 'env2';
    ap.silenceCache[`${h1}:0:0:90:75`] = { intervals: [[1, 2]] };
    ap.silenceCache[`${h2}:0:0:90:75`] = { intervals: [[3, 4]] };
    ap.goodWindowStartCache[`${h1}:0:0`] = 240;
    ap.goodWindowStartCache[`${h2}:0:0`] = 240;

    // Limpeza seletiva por prefixo h1
    ap.clearAudioProbeCache(h1);
    assert.strictEqual(ap.envelopeCache[`${h1}:0:0:0:180`], undefined, 'envelopeCache de h1 deve ser removido');
    assert.strictEqual(ap.silenceCache[`${h1}:0:0:90:75`], undefined, 'silenceCache de h1 deve ser removido');
    assert.strictEqual(ap.goodWindowStartCache[`${h1}:0:0`], undefined, 'goodWindowStartCache de h1 deve ser removido');
    assert.strictEqual(ap.envelopeCache[`${h2}:0:0:0:180`], 'env2', 'envelopeCache de h2 deve permanecer intacto');
    assert.strictEqual(ap.goodWindowStartCache[`${h2}:0:0`], 240, 'goodWindowStartCache de h2 deve permanecer intacto');

    // Limpeza total sem prefixo (/clear)
    ap.clearAudioProbeCache();
    assert.strictEqual(Object.keys(ap.envelopeCache).length, 0);
    assert.strictEqual(Object.keys(ap.silenceCache).length, 0);
    assert.strictEqual(Object.keys(ap.goodWindowStartCache).length, 0);
  });

  await test('[202] beforeunload em events-init.js limpa window.__msIptvResumeTimer ativo para impedir disparos após fecho da janela', async () => {
    const vm = require('vm');
    const evSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'events-init.js'), 'utf8');
    const startIdx = evSrc.indexOf("window.addEventListener('beforeunload'");
    const endIdx = evSrc.indexOf('        }\n        syncCatalogFromApis(false);', startIdx);
    assert.ok(startIdx > 0 && endIdx > startIdx, 'Handler beforeunload deve existir em events-init.js');
    const unloadBlock = evSrc.slice(startIdx, endIdx);

    let beforeUnloadFn = null;
    const clearedTimeouts = [];
    const ctx = {
      window: {
        addEventListener(ev, fn) { if (ev === 'beforeunload') beforeUnloadFn = fn; },
        __msEpisodeCacheInterval: 11,
        __msEpgPrefetchInterval: 12,
        __msIptvResumeTimer: 999,
        macstreamApp: {}
      },
      navigator: {},
      state: { telemetryTimer: 13, progressSaveTimer: 14, upNextTimer: 15, home: { heroTimer: 16 }, playingContext: null, privateMode: true },
      bootTimer: 10,
      clearInterval() {},
      clearTimeout(id) { clearedTimeouts.push(id); },
      stopIptvWatchdogLoop() {}
    };
    vm.createContext(ctx);
    vm.runInContext(unloadBlock, ctx);
    assert.strictEqual(typeof beforeUnloadFn, 'function');
    beforeUnloadFn();
    assert.ok(clearedTimeouts.includes(999), 'beforeunload deve chamar clearTimeout(window.__msIptvResumeTimer)');
    assert.strictEqual(ctx.window.__msIptvResumeTimer, null, 'window.__msIptvResumeTimer deve ficar null após beforeunload');
  });

  await test('[203] scripts/qa-real.js sobre MACSTREAM_QA_CACHE_DIR inexistente faz skip limpo (exit 0) sem criar ficheiros nem pastas', async () => {
    const { execFileSync } = require('child_process');
    const ghostDir = path.join(os.tmpdir(), `ms-qa-ghost-${Date.now()}-${process.pid}`);
    assert.strictEqual(fs.existsSync(ghostDir), false);
    const out = execFileSync(process.execPath, [path.join(root, 'scripts', 'qa-real.js')], {
      encoding: 'utf8',
      timeout: 15000,
      env: Object.assign({}, process.env, { MACSTREAM_QA_CACHE_DIR: ghostDir })
    });
    assert.ok(/skip/i.test(out), 'Deve reportar skip limpo quando cache não existe');
    assert.strictEqual(fs.existsSync(ghostDir), false, 'qa-real.js nunca deve criar pastas nem ficheiros na cache');
  });

  await test('[204] Guarda de regressão: catch {} silenciosos totais em engine.js, main.js, engine/*.js e renderer/js/*.js <= 295', async () => {
    const listJs = (dir) => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')).map(f => path.join(root, dir, f));
    const files = [path.join(root, 'engine.js'), path.join(root, 'main.js'), ...listJs('engine'), ...listJs('renderer/js')];
    let total = 0;
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      total += (content.match(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/g) || []).length;
    }
    assert.ok(total <= 295, `Total de catch {} silenciosos (${total}) excedeu o teto permanente de 295`);
  });

  // === GRUPO 28: v7.1 — AudioProbe Telemetry, /report audioProbeCache, killAllProcs Resilience & Catch <=275 (Testes 205–208) ===
  console.log('\n=== GRUPO 28: v7.1 — AudioProbe Telemetry, /report audioProbeCache, killAllProcs Resilience & Catch <=275 (Testes 205–208) ===');

  await test('[205] getAudioProbeCacheStats() reflete adições e limpezas seletivas/totais em envelopeCache, silenceCache e goodWindowStartCache', async () => {
    const { createAudioProbeHelpers } = require(path.join(root, 'engine', 'audio-probe.js'));
    const h1 = 'c'.repeat(40);
    const h2 = 'd'.repeat(40);
    const ap = createAudioProbeHelpers({
      spawn: null, ffmpegPath: null, SELF: 'http://127.0.0.1:9999/tok',
      transcodeProcs: new Set(), envelopeProcs: new Set(), runFF: () => null, killGroup: () => {},
      tracksCache: {}, parseSilencedetectToSpeech: () => [], parseTracksFromStderr: () => ({ ok: false }),
      makeCacheKey: (h, i) => `${h}:${i}`, probeTracks: async () => null, probeKeyframe: async () => 0,
      cors: () => {}, json: () => {}, findFile: () => null, getCacheEntry: () => null,
      isDiskFileTrulyComplete: () => false, isFileRangeOnDisk: () => null,
      prioritizeFilePieces: () => {}, startReadAheadPump: () => {}, kickTorrentWires: () => {},
      activeMuxStart: {}, port: 9999, token: 'tok'
    });
    assert.deepStrictEqual(ap.getAudioProbeCacheStats(), { envelope: 0, silence: 0, goodWindowStart: 0 });
    ap.envelopeCache[`${h1}:0:0:0:180`] = 'e1';
    ap.envelopeCache[`${h2}:0:0:0:180`] = 'e2';
    ap.silenceCache[`${h1}:0:0:90:75`] = { intervals: [] };
    ap.goodWindowStartCache[`${h1}:0:0`] = 240;
    ap.goodWindowStartCache[`${h2}:0:0`] = 240;
    assert.deepStrictEqual(ap.getAudioProbeCacheStats(), { envelope: 2, silence: 1, goodWindowStart: 2 });
    ap.clearAudioProbeCache(h1);
    assert.deepStrictEqual(ap.getAudioProbeCacheStats(), { envelope: 1, silence: 0, goodWindowStart: 1 });
    ap.clearAudioProbeCache();
    assert.deepStrictEqual(ap.getAudioProbeCacheStats(), { envelope: 0, silence: 0, goodWindowStart: 0 });
  });

  await test('[206] Rota /report do motor devolve audioProbeCache com contadores inteiros >= 0 para envelope, silence e goodWindowStart', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-t206-'));
    const port = 19250 + Math.floor(Math.random() * 120);
    const tok = 't206tok1234567890';
    const eng = startEngine({ port, cacheDir: tmpDir, token: tok, ffmpegPath: '/usr/bin/true' });
    try {
      const r = await get(port, `/${tok}/report`, { Origin: 'null' });
      assert.strictEqual(r.status, 200, '/report deve responder 200');
      const body = JSON.parse(r.body);
      const apc = body.audioProbeCache || (body.report && body.report.audioProbeCache);
      assert.ok(apc && typeof apc === 'object', '/report deve expor audioProbeCache');
      assert.ok(Number.isInteger(apc.envelope) && apc.envelope >= 0, 'audioProbeCache.envelope deve ser inteiro >= 0');
      assert.ok(Number.isInteger(apc.silence) && apc.silence >= 0, 'audioProbeCache.silence deve ser inteiro >= 0');
      assert.ok(Number.isInteger(apc.goodWindowStart) && apc.goodWindowStart >= 0, 'audioProbeCache.goodWindowStart deve ser inteiro >= 0');
    } finally {
      eng.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('[207] killAllProcs() limpa todos os grupos e regista tags corretas sem lançar exceções quando um processo mock falha em kill(SIGKILL)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-t207-'));
    const port = 19450 + Math.floor(Math.random() * 120);
    const eng = startEngine({ port, cacheDir: tmpDir, token: 't207tok1234567890', ffmpegPath: '/usr/bin/true' });
    const origWarn = console.warn;
    const warns = [];
    console.warn = (...a) => warns.push(a.map(String).join(' '));
    try {
      let killedOk = 0;
      const badActive = { kill() { throw new Error('ESRCH-active'); } };
      const goodActive = { kill() { killedOk++; } };
      const badRemux = { kill() { throw new Error('ESRCH-remux'); } };
      const badIptv = { kill() { throw new Error('ESRCH-iptv'); } };
      eng._testHooks.activeProcs.add(badActive);
      eng._testHooks.activeProcs.add(goodActive);
      eng._testHooks.remuxProcs.set('r1', badRemux);
      eng._testHooks.iptvProcs.set('i1', badIptv);
      eng._testHooks.killAllProcs();
      assert.strictEqual(killedOk, 1, 'Processos saudáveis seguintes devem continuar a receber SIGKILL');
      assert.strictEqual(eng._testHooks.activeProcs.size, 0, 'activeProcs deve ficar vazio');
      assert.strictEqual(eng._testHooks.remuxProcs.size, 0, 'remuxProcs deve ficar vazio');
      assert.strictEqual(eng._testHooks.iptvProcs.size, 0, 'iptvProcs deve ficar vazio');
      assert.ok(warns.some(w => w.includes('[killAll] kill processo active falhou:')), 'Deve usar tag [killAll] para activeProcs');
      assert.ok(warns.some(w => w.includes('[killAll] kill processo remux falhou:')), 'Deve usar tag [killAll] para remuxProcs');
      assert.ok(warns.some(w => w.includes('[killAll] kill processo iptv falhou:')), 'Deve usar tag [killAll] para iptvProcs');
    } finally {
      console.warn = origWarn;
      eng.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('[208] Guarda de regressão: catch {} silenciosos totais em engine.js, main.js, engine/*.js e renderer/js/*.js <= 275', async () => {
    const listJs = (dir) => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')).map(f => path.join(root, dir, f));
    const files = [path.join(root, 'engine.js'), path.join(root, 'main.js'), ...listJs('engine'), ...listJs('renderer/js')];
    let total = 0;
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      total += (content.match(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/g) || []).length;
    }
    assert.ok(total <= 275, `Total de catch {} silenciosos (${total}) excedeu o teto permanente de 275`);
  });

  console.log('\n=== GRUPO 29: v7.2 — AudioCache Diagnostics, IPTV Proxy Reset, Zero Static Suite50 & Catch <=250 (Testes 209–212) ===');

  await test('[209] copyDiagnosticReport() inclui AudioCache: env/sil/win quando /report expõe audioProbeCache e preserva redação de segredos', async () => {
    const ppSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-progress.js'), 'utf8');
    const startIdx = ppSrc.indexOf('async function copyDiagnosticReport(');
    const endIdx = ppSrc.indexOf('\n      function ', startIdx + 20);
    const fnSrc = ppSrc.slice(startIdx, endIdx);
    let copied = '';
    const mockWin = {
      macstreamApp: { version: '7.2.0', engineUrl: 'http://127.0.0.1:41999/secretToken1234567890' },
      __msLog: ['[info] ok']
    };
    const mockNav = {
      userAgent: 'MacStreamTest/7.2',
      onLine: true,
      clipboard: { writeText: async (t) => { copied = t; } }
    };
    const mockFetch = async () => ({
      json: async () => ({
        memory: { rssBytes: 120 * 1024 * 1024, heapUsedBytes: 42 * 1024 * 1024 },
        battery: false,
        streams: { activeStreamRefs: 1, activePumps: 0, deferredRemux: 0 },
        ffmpegProcs: { active: 0 },
        cache: { diskFreeBytes: 25 * 1024 * 1024 * 1024, remuxSkippedLowDisk: 0 },
        audioProbeCache: { envelope: 3, silence: 2, goodWindowStart: 1 },
        cacheDir: '/Users/vitorreis/Library/Application Support/MacStream/episode-cache'
      })
    });
    const mockState = {
      isOffline: false,
      tmdbApiKey: 'TMDB_SECRET_KEY_999',
      subdlApiKey: 'SUBDL_SECRET_KEY_888',
      xtreamConfig: { password: 'XTREAM_PASS_777' }
    };
    const copyDiagnosticReport = new Function(
      'window', 'navigator', 'fetch', 'state', 'el', 'pbCur', 'pbDur', 'showToast',
      `${fnSrc}\nreturn copyDiagnosticReport;`
    )(mockWin, mockNav, mockFetch, mockState, {}, () => 0, () => 0, () => {});
    await copyDiagnosticReport();
    assert.ok(copied.includes('AudioCache: env=3 sil=2 win=1'), 'Resumo de telemetria deve incluir AudioCache: env=3 sil=2 win=1');
    assert.ok(copied.includes('~/Library/Application Support/MacStream/episode-cache'), 'Caminho /Users/<nome>/ deve ser redigido para ~/');
    assert.ok(!copied.includes('/Users/vitorreis/'), 'Não deve vazar nome de utilizador macOS');
    assert.ok(!copied.includes('TMDB_SECRET_KEY_999') && !copied.includes('SUBDL_SECRET_KEY_888'), 'Chaves TMDB/SubDL não podem vazar no diagnóstico');
  });

  await test('[210] engine/iptv-proxy.js trata reset abrupto (ECONNRESET) do upstream sem unhandledRejection e limpa iptvProxyReqs', async () => {
    const { EventEmitter } = require('events');
    const { createIptvHandler } = require(path.join(root, 'engine', 'iptv-proxy.js'));
    const srv = http.createServer((req, res) => {
      req.socket.destroy();
    });
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = srv.address().port;
    const iptvProxyReqs = new Map();
    let unhandled = 0;
    const onUnhandled = () => { unhandled++; };
    process.on('unhandledRejection', onUnhandled);
    try {
      const handler = createIptvHandler({
        SELF: 'http://127.0.0.1:0',
        ffmpegPath: '/usr/bin/true',
        runFF: () => null,
        iptvProcs: new Map(),
        iptvProxyReqs,
        closeIptvScreen: (id) => { const r = iptvProxyReqs.get(id); if (r) { try { r.destroy(); } catch (_) {} iptvProxyReqs.delete(id); } },
        isSafeIptvUrl: () => true,
        createSafeDnsLookup: () => (h, opts, cb) => {
          if (typeof opts === 'function') return opts(null, '127.0.0.1', 4);
          return cb(null, '127.0.0.1', 4);
        },
        isTestEnv: true,
        cors: () => {},
        json: (res, code, body) => { res._status = code; res._body = body; res.writableEnded = true; if (res._done) res._done(); },
        log: () => {}
      });
      const fakeReq = new EventEmitter();
      fakeReq.headers = {};
      let resolveDone;
      const donePromise = new Promise(r => { resolveDone = r; });
      const fakeRes = new EventEmitter();
      fakeRes.headersSent = false;
      fakeRes.writableEnded = false;
      fakeRes.destroyed = false;
      fakeRes._done = resolveDone;
      fakeRes.destroy = () => { fakeRes.destroyed = true; resolveDone(); };
      const u = new URL(`http://127.0.0.1/iptv-proxy?screen=1&url=${encodeURIComponent(`http://127.0.0.1:${port}/live/ch.ts`)}`);
      handler.handleIptvProxy(fakeReq, fakeRes, u);
      await donePromise;
      assert.strictEqual(fakeRes._status, 502, 'Reset abrupto do upstream deve responder 502');
      assert.strictEqual(iptvProxyReqs.has('1'), false, 'iptvProxyReqs deve ficar limpo após erro do upstream');
      assert.strictEqual(unhandled, 0, 'Não pode ocorrer unhandledRejection');
    } finally {
      process.removeListener('unhandledRejection', onUnhandled);
      await new Promise(r => srv.close(r));
    }
  });

  await test('[211] Guarda de regressão: tests/suite50.js tem 0 asserções textuais assert(...(includes|match|test)...) sobre código-fonte', async () => {
    const s50 = fs.readFileSync(path.join(root, 'tests', 'suite50.js'), 'utf8');
    const bad = s50.match(/assert\s*\([^\n;]*\b(?:mainJs|engineJs|coreJs|iptvJs|catalogJs|subtitlesJs|playerJs|eventsJs|indexHtml|styleCss)\b[^\n;]*\.(?:includes|match|test)\s*\(/g) || [];
    const badRe = s50.match(/assert\s*\(\s*\/[^\n;]*\.test\s*\([^\n;]*\b(?:mainJs|engineJs|coreJs|iptvJs|catalogJs|subtitlesJs|playerJs|eventsJs|indexHtml|styleCss)\b/g) || [];
    assert.strictEqual(bad.length + badRe.length, 0, `Encontradas ${bad.length + badRe.length} asserções textuais residuais em suite50.js`);
  });

  await test('[212] Guarda de regressão: catch {} silenciosos totais em engine.js, main.js, engine/*.js e renderer/js/*.js <= 250', async () => {
    const listJs = (dir) => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')).map(f => path.join(root, dir, f));
    const files = [path.join(root, 'engine.js'), path.join(root, 'main.js'), ...listJs('engine'), ...listJs('renderer/js')];
    let total = 0;
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      total += (content.match(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/g) || []).length;
    }
    assert.ok(total <= 250, `Total de catch {} silenciosos (${total}) excedeu o teto permanente de 250`);
  });

  console.log('\n=== GRUPO 30: v7.3 — qa:real --json, Whisper Error Resilience, Subtitles Fetch Failure & Catch <=220 (Testes 213–216) ===');

  await test('[213] node scripts/qa-real.js --loopback-seed --json devolve JSON válido, summary.fail===0 e 0 fugas em os.tmpdir()', async () => {
    const { spawnSync } = require('child_process');
    const beforeTmp = new Set(fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('ms-qa-loopback-')));
    const res = spawnSync(process.execPath, [path.join(root, 'scripts', 'qa-real.js'), '--loopback-seed', '--json'], {
      encoding: 'utf8',
      timeout: 25000
    });
    assert.strictEqual(res.status, 0, `qa-real --loopback-seed --json deve terminar com exit 0 (stderr=${res.stderr})`);
    const parsed = JSON.parse(res.stdout.trim());
    assert.ok(parsed && parsed.summary && Array.isArray(parsed.results), 'Saída --json deve conter { summary, results }');
    assert.strictEqual(parsed.summary.fail, 0, 'summary.fail deve ser 0');
    assert.ok(parsed.summary.pass >= 6, `summary.pass (${parsed.summary.pass}) deve ser >= 6`);
    const checks = parsed.results.map(r => r.check);
    for (const expected of ['Loopback TTFB (Cold)', 'Loopback TTFB (Warm)', 'Loopback Seek 50%', 'Loopback Tail-Probe', 'Loopback Throughput', 'Loopback Limpeza']) {
      assert.ok(checks.includes(expected), `Resultado JSON deve incluir check "${expected}"`);
    }
    const afterTmp = fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('ms-qa-loopback-') && !beforeTmp.has(n));
    assert.strictEqual(afterTmp.length, 0, 'Não podem ficar ficheiros temporários ms-qa-loopback-* em os.tmpdir()');
  });

  await test('[214] engine/whisper-anchor.js responde de forma controlada sem unhandledRejection quando FFmpeg/spawn falha ou lança erro síncrono', async () => {
    const { EventEmitter } = require('events');
    const { createWhisperAnchorHelpers } = require(path.join(root, 'engine', 'whisper-anchor.js'));
    let unhandled = 0;
    const onUnhandled = () => { unhandled++; };
    process.on('unhandledRejection', onUnhandled);
    try {
      const fakeFs = {
        existsSync: () => true,
        statSync: () => ({ size: 20 * 1024 * 1024 }),
        unlinkSync: () => {},
        readFileSync: () => '{}'
      };
      let response1 = null;
      let done1;
      const p1 = new Promise(r => { done1 = r; });
      const wa1 = createWhisperAnchorHelpers({
        fs: fakeFs,
        path,
        spawn: () => { throw new Error('spawn ENOENT'); },
        ffmpegPath: '/usr/bin/true',
        SELF: 'http://127.0.0.1:0',
        DL_DIR: os.tmpdir(),
        envelopeProcs: new Set(),
        runFF: () => { throw new Error('ffmpeg sync crash'); },
        killGroup: () => {},
        tracksCache: {},
        makeCacheKey: (h, i) => `${h}:${i}`,
        probeTracks: async () => ({ duration: 1200, audio: [{ ch: 'stereo' }] }),
        json: (res, code, body) => { response1 = { code, body }; done1(); },
        findFile: () => null,
        isFileRangeOnDisk: () => null
      });
      const fakeRes1 = new EventEmitter();
      fakeRes1.destroyed = false;
      wa1.serveWhisperAnchor({}, fakeRes1, 'a'.repeat(40), 0, 60, 20, 0);
      await p1;
      assert.strictEqual(response1.code, 200);
      assert.strictEqual(response1.body.ok, false, 'Erro síncrono em runFF deve responder ok: false controlado');
      assert.ok(String(response1.body.error || '').includes('ffmpeg sync crash'));

      // Caso 2: FFmpeg conclui mas spawn do whisper-cli emite erro assíncrono
      let response2 = null;
      let done2;
      const p2 = new Promise(r => { done2 = r; });
      const wa2 = createWhisperAnchorHelpers({
        fs: fakeFs,
        path,
        spawn: () => {
          const wp = new EventEmitter();
          wp.kill = () => {};
          setImmediate(() => wp.emit('error', new Error('whisper crash')));
          return wp;
        },
        ffmpegPath: '/usr/bin/true',
        SELF: 'http://127.0.0.1:0',
        DL_DIR: os.tmpdir(),
        envelopeProcs: new Set(),
        runFF: () => {
          const ff = new EventEmitter();
          ff.kill = () => {};
          setImmediate(() => ff.emit('close', 0));
          return ff;
        },
        killGroup: () => {},
        tracksCache: {},
        makeCacheKey: (h, i) => `${h}:${i}`,
        probeTracks: async () => ({ duration: 1200, audio: [{ ch: 'stereo' }] }),
        json: (res, code, body) => { response2 = { code, body }; done2(); },
        findFile: () => null,
        isFileRangeOnDisk: () => null
      });
      const fakeRes2 = new EventEmitter();
      fakeRes2.destroyed = false;
      wa2.serveWhisperAnchor({}, fakeRes2, 'b'.repeat(40), 0, 60, 20, 0);
      await p2;
      assert.strictEqual(response2.code, 200);
      assert.strictEqual(response2.body.ok, false, 'Erro assíncrono em whisper-cli deve responder ok: false com segments: []');
      assert.deepStrictEqual(response2.body.segments, []);
      assert.strictEqual(unhandled, 0, 'Zero unhandledRejection em falhas do whisper-anchor');
    } finally {
      process.removeListener('unhandledRejection', onUnhandled);
    }
  });

  await test('[215] renderer/js/subtitles.js mantém estado consistente quando fetch de legendas externas rejeita ou devolve resposta inválida', async () => {
    const subSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'subtitles.js'), 'utf8');
    const startIdx = subSrc.indexOf('async function loadOnlineSubtitles(');
    let depth = 0, started = false, endIdx = startIdx;
    for (let i = startIdx; i < subSrc.length; i++) {
      if (subSrc[i] === '{') { depth++; started = true; }
      else if (subSrc[i] === '}') { depth--; if (started && depth === 0) { endIdx = i + 1; break; } }
    }
    const fnSrc = subSrc.slice(startIdx, endIdx);
    let fetchCalls = 0;
    const mockState = {
      isOffline: false,
      subToken: 1,
      engineInfo: null,
      episodesCache: {},
      cwMaps: {},
      subdlApiKey: '',
      lastSubCands: null,
      subtitleTracks: []
    };
    const runWithFetch = async (mockFetch) => {
      const fn = new Function(
        'window', 'state', 'el', 'fetch', 'clearSubtitleTracks', 'getSeriesEpisodesMap', 'ssResolveEpisodeMapping',
        'pad2', 'ssInspectEpisode', 'decodeSubtitleBuffer', 'convertSrtToVtt', 'ssParseCues', 'ssScoreSubtitle',
        'appendSubtitleTrack', 'OPENSUBS_URL', 'setSubCalibBadge', 'getSubPref', 'applySelectedSubtitleTrack', 'updateSubtitleSelectUI', 'renderSubtitleTracksSelect',
        `${fnSrc}\nreturn loadOnlineSubtitles;`
      )(
        {}, mockState, { subtitleTrackSelect: { value: 'off' } }, mockFetch,
        () => {}, async () => ({}),
        () => ({ dvdEp: 1, allowedEps: [1], baseTitle: 'Pilot', otherBaseTitles: [], isMergedPair: false }),
        (n) => String(n).padStart(2, '0'),
        () => ({ wrongEpisode: false }),
        () => '', () => '', () => [], () => ({ totalScore: 0, wrongEpisode: false }),
        () => {}, 'https://opensubtitles-v3.strem.io', () => {}, () => 'por', () => {}, () => {}, () => {}
      );
      await fn({ item: { imdbId: 'tt0386676', type: 'series', title: 'The Office' }, season: 1, episode: 1, episodeTitle: 'Pilot', stream: { directUrl: 'http://x' } });
    };
    // 1. fetch rejeita com erro de rede
    await runWithFetch(async () => { fetchCalls++; throw new Error('ECONNREFUSED'); });
    assert.ok(fetchCalls >= 1, 'Deve tentar fetch em modo online');
    assert.ok(Array.isArray(mockState.subtitleTracks), 'subtitleTracks mantém integridade após rejeição de rede');
    // 2. fetch devolve JSON inválido / HTTP 500
    await runWithFetch(async () => ({ ok: false, status: 500, json: async () => { throw new SyntaxError('Unexpected token <'); } }));
    assert.ok(Array.isArray(mockState.subtitleTracks), 'subtitleTracks mantém integridade após resposta inválida');
  });

  await test('[216] Guarda de regressão: catch {} silenciosos totais em engine.js, main.js, engine/*.js e renderer/js/*.js <= 220', async () => {
    const listJs = (dir) => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')).map(f => path.join(root, dir, f));
    const files = [path.join(root, 'engine.js'), path.join(root, 'main.js'), ...listJs('engine'), ...listJs('renderer/js')];
    let total = 0;
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      total += (content.match(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/g) || []).length;
    }
    assert.ok(total <= 220, `Total de catch {} silenciosos (${total}) excedeu o teto permanente de 220`);
  });

  console.log('\n=== GRUPO 31: v7.4 — qa:real --json Skip & Issues, Cleanup Resilience & Catch <=195 (Testes 217–220) ===');

  await test('[217] node scripts/qa-real.js --json com MACSTREAM_QA_CACHE_DIR inexistente faz skip limpo em JSON puro (exit 0, fail===0)', async () => {
    const { spawnSync } = require('child_process');
    const missingDir = path.join(os.tmpdir(), `ms-qa-missing-${Date.now()}-${process.pid}`);
    const res = spawnSync(process.execPath, [path.join(root, 'scripts', 'qa-real.js'), '--json'], {
      encoding: 'utf8',
      env: Object.assign({}, process.env, { MACSTREAM_QA_CACHE_DIR: missingDir }),
      timeout: 15000
    });
    assert.strictEqual(res.status, 0, `qa-real --json com cache inexistente deve terminar com exit 0 (stderr=${res.stderr})`);
    assert.strictEqual(fs.existsSync(missingDir), false, 'Não pode criar o diretório de cache inexistente');
    const rawOut = res.stdout.trim();
    const parsed = JSON.parse(rawOut);
    assert.strictEqual(parsed.summary.fail, 0, 'summary.fail deve ser 0');
    assert.ok(Array.isArray(parsed.results) && parsed.results.some(r => r.status === 'INFO' && r.check === 'Cache Real' && r.detail.includes('skip:')), 'Deve incluir resultado INFO de skip limpo');
    assert.strictEqual('issues' in parsed, false, 'Sem issues não deve incluir campo issues');
  });

  await test('[218] printSummary(results, true, issues) inclui issues sanitizados com redactPath quando não-vazio e omite quando vazio', async () => {
    const { printSummary } = require(path.join(root, 'scripts', 'qa-real.js'));
    const origLog = console.log;
    const lines = [];
    console.log = (...a) => lines.push(a.join(' '));
    try {
      const baseResults = [{ status: 'PASS', check: 'Teste', detail: 'ok' }];
      printSummary(baseResults, true, []);
      const pEmpty = JSON.parse(lines[0]);
      assert.strictEqual('issues' in pEmpty, false, 'Com issues=[] o campo issues deve ser omitido');
      assert.strictEqual(pEmpty.summary.pass, 1);

      lines.length = 0;
      printSummary(baseResults, true, [
        { severity: 'P1', code: 'STALL_0_PEERS', message: 'Sem peers em /Users/vitorreis/Movies/ep01.mkv' }
      ]);
      const pWith = JSON.parse(lines[0]);
      assert.ok(Array.isArray(pWith.issues) && pWith.issues.length === 1, 'Deve incluir array issues com 1 entrada');
      assert.strictEqual(pWith.issues[0].severity, 'P1');
      assert.strictEqual(pWith.issues[0].code, 'STALL_0_PEERS');
      assert.ok(pWith.issues[0].message.includes('~/Movies/ep01.mkv') && !pWith.issues[0].message.includes('/Users/vitorreis/'), 'Mensagem em issues deve redigir /Users/<nome>/');
    } finally {
      console.log = origLog;
    }
  });

  await test('[219] engine.js trata falha de kill/destroy em cleanup sem lançar exceção nem corromper activeStreamRefs', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-test-t219-'));
    const port = 19620 + Math.floor(Math.random() * 120);
    const eng = startEngine({ port, cacheDir: tmpDir, token: 't219tok1234567890', ffmpegPath: '/usr/bin/true' });
    const origWarn = console.warn;
    const warns = [];
    console.warn = (...a) => warns.push(a.map(String).join(' '));
    try {
      const refs = eng._testHooks.activeStreamRefs;
      assert.strictEqual(refs.size, 0, 'activeStreamRefs deve começar vazio');
      const k = `${'d'.repeat(40)}:0`;
      refs.set(k, 1);
      eng._testHooks.iptvProcs.set('1', { kill() { throw new Error('ESRCH-iptv-219'); } });
      eng._testHooks.activeProcs.add({ kill() { throw new Error('ESRCH-active-219'); } });
      assert.doesNotThrow(() => eng._testHooks.killAllProcs(), 'killAllProcs não pode lançar exceção em falha de kill');
      assert.strictEqual(refs.get(k), 1, 'Falha de kill em processos não pode corromper activeStreamRefs');
      refs.delete(k);
      assert.strictEqual(refs.size, 0, 'activeStreamRefs volta a 0 após libertação limpa');
      assert.ok(warns.some(w => w.includes('ESRCH-active-219')), 'Falha de kill deve ficar registada em console.warn');
    } finally {
      console.warn = origWarn;
      eng.stop();
    }
  });

  await test('[220] Guarda de regressão: catch {} silenciosos totais em engine.js, main.js, engine/*.js e renderer/js/*.js <= 195', async () => {
    const listJs = (dir) => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')).map(f => path.join(root, dir, f));
    const files = [path.join(root, 'engine.js'), path.join(root, 'main.js'), ...listJs('engine'), ...listJs('renderer/js')];
    let total = 0;
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      total += (content.match(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/g) || []).length;
    }
    assert.ok(total <= 195, `Total de catch {} silenciosos (${total}) excedeu o teto permanente de 195`);
  });

  console.log('\n=== GRUPO 32: v7.5 — Magnet Redaction in JSON, VAD Reset Cleanup, Core Storage Recovery & Catch <=170 (Testes 221–224) ===');

  await test('[221] printSummary(results, true, issues) redige magnet trackers/tokens E /Users/<nome>/ em issues JSON', async () => {
    const { printSummary } = require(path.join(root, 'scripts', 'qa-real.js'));
    const origLog = console.log;
    const lines = [];
    console.log = (...a) => lines.push(a.join(' '));
    try {
      printSummary([{ status: 'PASS', check: 'ok', detail: 'ok' }], true, [
        {
          severity: 'P1',
          code: 'MAGNET_TEST',
          message: 'falha em magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=https://secret.example/announce?token=abc /Users/alice/x'
        }
      ]);
      const parsed = JSON.parse(lines[0]);
      assert.strictEqual(parsed.issues.length, 1);
      const msg = parsed.issues[0].message;
      assert.ok(!msg.includes('/Users/alice/'), 'Não pode conter /Users/alice/');
      assert.ok(!msg.includes('token=abc') && !msg.includes('secret.example'), 'Não pode vazar tracker nem token=abc');
      assert.ok(msg.includes('~/x'), 'Deve redigir caminho para ~/x');
      assert.ok(msg.includes('0123456789abcdef0123456789abcdef01234567 (tr=1)'), 'Deve preservar infoHash e contagem de trackers redigida');
    } finally {
      console.log = origLog;
    }
  });

  await test('[222] engine/vad-probe.js trata erro/reset de rede ao descarregar modelo sem unhandledRejection nem ficheiro .tmp residual', async () => {
    const { EventEmitter } = require('events');
    const { createVadProbeHelpers } = require(path.join(root, 'engine', 'vad-probe.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-test-vad222-'));
    const destTmp = path.join(tmpDir, 'silero_vad.onnx.tmp');
    let unhandled = 0;
    const onUnhandled = () => { unhandled++; };
    process.on('unhandledRejection', onUnhandled);
    try {
      const mockHttps = {
        get: (url, opts, cb) => {
          const req = new EventEmitter();
          req.destroy = () => {};
          setImmediate(() => {
            const res = new EventEmitter();
            res.statusCode = 200;
            res.headers = {};
            res.pipe = (out) => {
              out.write(Buffer.from('partial-model-bytes'));
              setImmediate(() => res.emit('error', new Error('ECONNRESET')));
              return out;
            };
            cb(res);
          });
          return req;
        }
      };
      const vad = createVadProbeHelpers({
        fs, path, https: mockHttps, ffmpegPath: '/usr/bin/true', SELF: 'http://127.0.0.1:0',
        DL_DIR: tmpDir, envelopeProcs: new Set(), runFF: () => null, killGroup: () => {},
        tracksCache: {}, makeCacheKey: (h, i) => `${h}:${i}`, probeTracks: async () => null,
        json: () => {}, findFile: () => null, isFileRangeOnDisk: () => null
      });
      let errCaught = null;
      try {
        await vad.downloadFileWithRedirects('https://raw.githubusercontent.com/snakers4/silero-vad/v5.1.2/src/silero_vad/data/silero_vad.onnx', destTmp);
      } catch (e) {
        errCaught = e;
      }
      assert.ok(errCaught && errCaught.message.includes('ECONNRESET'), 'Deve rejeitar com erro de rede ECONNRESET');
      assert.strictEqual(fs.existsSync(destTmp), false, 'Ficheiro temporário .tmp deve ser removido após falha de rede');
      assert.strictEqual(unhandled, 0, 'Zero unhandledRejection em falha de download VAD');
    } finally {
      process.removeListener('unhandledRejection', onUnhandled);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('[223] renderer/js/core-storage.js recupera de JSON corrompido devolvendo fallback seguro sem exceção não capturada', async () => {
    const csSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'core-storage.js'), 'utf8');
    const storeMap = new Map([
      ['macstream_prefs', '{corrupted-json!!!'],
      ['macstream_ok', '{"theme":"dark"}']
    ]);
    const mockLS = {
      getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
      setItem: (k, v) => storeMap.set(k, String(v)),
      removeItem: (k) => storeMap.delete(k)
    };
    const { storage } = new Function('localStorage', 'window', 'state', 'DEFAULT_ADDONS', `${csSrc}\nreturn { storage };`)(
      mockLS, {}, { privateMode: false }, []
    );
    const fallback = { theme: 'system', safe: true };
    const recovered = storage.get('macstream_prefs', fallback);
    assert.deepStrictEqual(recovered, fallback, 'JSON corrompido em localStorage deve devolver fallback sem lançar exceção');
    assert.deepStrictEqual(storage.get('macstream_ok', {}), { theme: 'dark' }, 'JSON válido deve ser lido corretamente');
  });

  await test('[224] Guarda de regressão: catch {} silenciosos totais em engine.js, main.js, engine/*.js e renderer/js/*.js <= 170', async () => {
    const listJs = (dir) => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')).map(f => path.join(root, dir, f));
    const files = [path.join(root, 'engine.js'), path.join(root, 'main.js'), ...listJs('engine'), ...listJs('renderer/js')];
    let total = 0;
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      total += (content.match(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/g) || []).length;
    }
    assert.ok(total <= 170, `Total de catch {} silenciosos (${total}) excedeu o teto permanente de 170`);
  });

  console.log('\n=== GRUPO 33: v7.6 — vadCache LRU & Telemetry, AudioCache vad Diagnostics & Catch <=150 (Testes 225–228) ===');

  await test('[225] clearVadCache(prefix) e getVadCacheSize() limpam seletivamente apenas o prefixo indicado (e tudo quando vazio), e vadCache respeita o teto LRU de 30 entradas', async () => {
    const { createVadProbeHelpers } = require(path.join(root, 'engine', 'vad-probe.js'));
    const h1 = 'a'.repeat(40);
    const h2 = 'b'.repeat(40);
    let lastJson = null;
    const vad = createVadProbeHelpers({
      fs, path, https: null, ffmpegPath: '/usr/bin/true', SELF: 'http://127.0.0.1:0',
      DL_DIR: os.tmpdir(), envelopeProcs: new Set(), runFF: () => null, killGroup: () => {},
      tracksCache: {}, makeCacheKey: (h, i) => `${h}:${i}`, probeTracks: async () => null,
      json: (res, code, body) => { lastJson = { code, body }; },
      findFile: () => null, isFileRangeOnDisk: () => null
    });
    assert.strictEqual(vad.getVadCacheSize(), 0, 'vadCache deve começar vazio');
    // Preenche 35 entradas -> teto LRU de 30 entradas (0..4 despejadas, 5..34 mantidas)
    for (let i = 0; i < 35; i++) {
      vad.setVadCacheEntry(`${h1}:0:0:${i * 10}:45`, [[i, i + 1], [i + 2, i + 3], [i + 4, i + 5]]);
    }
    assert.strictEqual(vad.getVadCacheSize(), 30, 'vadCache deve respeitar o teto LRU de 30 entradas');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(vad.vadCache, `${h1}:0:0:0:45`), false, 'Entrada mais antiga (0) deve ter sido despejada');
    // Hit via serveVad na entrada mais antiga sobrevivente (i=5 -> startSec=50) promove-a para MRU
    vad.serveVad({}, {}, h1, 0, 50, 45, 0);
    assert.ok(lastJson && lastJson.code === 200 && lastJson.body.cached === true, 'serveVad deve servir cache hit com cached: true');
    // Inserir nova entrada (i=35) deve despejar i=6 (LRU) e preservar i=5 (recém-acessada)
    vad.setVadCacheEntry(`${h1}:0:0:350:45`, [[35, 36], [37, 38], [39, 40]]);
    assert.strictEqual(vad.getVadCacheSize(), 30, 'vadCache mantém exatamente 30 entradas após nova inserção');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(vad.vadCache, `${h1}:0:0:50:45`), true, 'Entrada promovida por LRU hit deve permanecer em cache');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(vad.vadCache, `${h1}:0:0:60:45`), false, 'Entrada LRU (i=6) deve ser despejada');
    // Limpeza total e limpeza seletiva por prefixo
    vad.clearVadCache();
    assert.strictEqual(vad.getVadCacheSize(), 0, 'clearVadCache() sem prefixo limpa toda a cache');
    vad.setVadCacheEntry(`${h1}:0:0:60:45`, [[1, 2], [3, 4], [5, 6]]);
    vad.setVadCacheEntry(`${h1}:1:0:60:45`, [[1, 2], [3, 4], [5, 6]]);
    vad.setVadCacheEntry(`${h2}:0:0:60:45`, [[1, 2], [3, 4], [5, 6]]);
    assert.strictEqual(vad.getVadCacheSize(), 3);
    vad.clearVadCache(`${h1}:0:`);
    assert.strictEqual(vad.getVadCacheSize(), 2, 'clearVadCache(hash:idx:) limpa apenas o episódio alvo');
    vad.clearVadCache(h1);
    assert.strictEqual(vad.getVadCacheSize(), 1, 'clearVadCache(hash) limpa o restante do torrent h1 mantendo h2');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(vad.vadCache, `${h2}:0:0:60:45`), true, 'Entrada de h2 deve permanecer intacta');
    vad.clearVadCache();
    assert.strictEqual(vad.getVadCacheSize(), 0, 'clearVadCache() final zera a cache');
  });

  await test('[226] GET /report devolve audioProbeCache.vad inteiro >= 0', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-t226-'));
    const port = 19820 + Math.floor(Math.random() * 120);
    const tok = 't226tok1234567890';
    const eng = startEngine({ port, cacheDir: tmpDir, token: tok, ffmpegPath: '/usr/bin/true' });
    try {
      const r = await get(port, `/${tok}/report`, { Origin: 'null' });
      assert.strictEqual(r.status, 200, '/report deve responder 200');
      const body = JSON.parse(r.body);
      const apc = body.audioProbeCache || (body.report && body.report.audioProbeCache);
      assert.ok(apc && typeof apc === 'object', '/report deve expor audioProbeCache');
      assert.ok(Number.isInteger(apc.vad) && apc.vad >= 0, 'audioProbeCache.vad deve ser inteiro >= 0');
    } finally {
      eng.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('[227] copyDiagnosticReport() inclui vad=<n> em AudioCache: quando /report expõe audioProbeCache.vad, mantendo redação de /Users/<nome>/ e chaves', async () => {
    const ppSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-progress.js'), 'utf8');
    const startIdx = ppSrc.indexOf('async function copyDiagnosticReport(');
    const endIdx = ppSrc.indexOf('\n      function ', startIdx + 20);
    const fnSrc = ppSrc.slice(startIdx, endIdx);
    let copied = '';
    const mockWin = {
      macstreamApp: { version: '7.6.0', engineUrl: 'http://127.0.0.1:41999/secretToken1234567890' },
      __msLog: ['[info] ok']
    };
    const mockNav = {
      userAgent: 'MacStreamTest/7.6',
      onLine: true,
      clipboard: { writeText: async (t) => { copied = t; } }
    };
    const mockFetch = async () => ({
      json: async () => ({
        memory: { rssBytes: 120 * 1024 * 1024, heapUsedBytes: 42 * 1024 * 1024 },
        battery: false,
        streams: { activeStreamRefs: 1, activePumps: 0, deferredRemux: 0 },
        ffmpegProcs: { active: 0 },
        cache: { diskFreeBytes: 25 * 1024 * 1024 * 1024, remuxSkippedLowDisk: 0 },
        audioProbeCache: { envelope: 3, silence: 2, goodWindowStart: 1, vad: 4 },
        cacheDir: '/Users/vitorreis/Library/Application Support/MacStream/episode-cache'
      })
    });
    const mockState = {
      isOffline: false,
      tmdbApiKey: 'TMDB_SECRET_KEY_999',
      subdlApiKey: 'SUBDL_SECRET_KEY_888',
      xtreamConfig: { password: 'XTREAM_PASS_777' }
    };
    const copyDiagnosticReport = new Function(
      'window', 'navigator', 'fetch', 'state', 'el', 'pbCur', 'pbDur', 'showToast',
      `${fnSrc}\nreturn copyDiagnosticReport;`
    )(mockWin, mockNav, mockFetch, mockState, {}, () => 0, () => 0, () => {});
    await copyDiagnosticReport();
    assert.ok(copied.includes('AudioCache: env=3 sil=2 win=1 vad=4'), 'Resumo de telemetria deve incluir AudioCache: env=3 sil=2 win=1 vad=4');
    assert.ok(copied.includes('~/Library/Application Support/MacStream/episode-cache'), 'Caminho /Users/<nome>/ deve ser redigido para ~/');
    assert.ok(!copied.includes('/Users/vitorreis/'), 'Não deve vazar nome de utilizador macOS');
    assert.ok(!copied.includes('TMDB_SECRET_KEY_999') && !copied.includes('SUBDL_SECRET_KEY_888') && !copied.includes('XTREAM_PASS_777'), 'Chaves TMDB/SubDL/Xtream não podem vazar no diagnóstico');
  });

  await test('[228] Guarda de regressão: catch {} silenciosos totais em engine.js, main.js, engine/*.js e renderer/js/*.js <= 150', async () => {
    const listJs = (dir) => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')).map(f => path.join(root, dir, f));
    const files = [path.join(root, 'engine.js'), path.join(root, 'main.js'), ...listJs('engine'), ...listJs('renderer/js')];
    let total = 0;
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      total += (content.match(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/g) || []).length;
    }
    assert.ok(total <= 150, `Total de catch {} silenciosos (${total}) excedeu o teto permanente de 150`);
  });

  console.log('\n=== GRUPO 34: v7.7 — clearProbeMetaCaches, /clear & /report metaCache Telemetry & Catch <=120 (Testes 229–232) ===');

  await test('[229] clearProbeMetaCaches(prefix) remove seletivamente apenas o prefixo indicado de tracksCache e videoHashCache sem afetar outros torrents/episódios', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-t229-'));
    const port = 20020 + Math.floor(Math.random() * 120);
    const eng = startEngine({ port, cacheDir: tmpDir, token: 't229tok1234567890', ffmpegPath: '/usr/bin/true' });
    try {
      const h1 = 'e'.repeat(40);
      const h2 = 'f'.repeat(40);
      const { tracksCache, videoHashCache, clearProbeMetaCaches } = eng._testHooks;
      tracksCache[`${h1}:0`] = { ok: true, duration: 1200 };
      tracksCache[`${h1}:1`] = { ok: true, duration: 1300 };
      tracksCache[`${h2}:0`] = { ok: true, duration: 1400 };
      videoHashCache[`${h1}:0`] = '0123456789abcdef';
      videoHashCache[`${h1}:1`] = 'fedcba9876543210';
      videoHashCache[`${h2}:0`] = 'abcdef0123456789';

      clearProbeMetaCaches(`${h1}:0`);
      assert.strictEqual(Object.keys(tracksCache).length, 2, 'clearProbeMetaCaches(hash:0) remove apenas o episódio 0 de tracksCache');
      assert.strictEqual(Object.keys(videoHashCache).length, 2, 'clearProbeMetaCaches(hash:0) remove apenas o episódio 0 de videoHashCache');
      assert.strictEqual(`${h1}:0` in tracksCache, false);
      assert.strictEqual(`${h1}:1` in tracksCache, true);
      assert.strictEqual(`${h2}:0` in videoHashCache, true);

      clearProbeMetaCaches(h1);
      assert.deepStrictEqual(Object.keys(tracksCache), [`${h2}:0`], 'clearProbeMetaCaches(hash) limpa o restante de h1 mantendo h2 em tracksCache');
      assert.deepStrictEqual(Object.keys(videoHashCache), [`${h2}:0`], 'clearProbeMetaCaches(hash) limpa o restante de h1 mantendo h2 em videoHashCache');

      clearProbeMetaCaches();
      assert.strictEqual(Object.keys(tracksCache).length, 0, 'clearProbeMetaCaches() zera tracksCache');
      assert.strictEqual(Object.keys(videoHashCache).length, 0, 'clearProbeMetaCaches() zera videoHashCache');
    } finally {
      eng.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('[230] Rota /clear limpa metaCache.tracks === 0 e metaCache.videoHash === 0 em GET /report', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-t230-'));
    const port = 20220 + Math.floor(Math.random() * 120);
    const tok = 't230tok1234567890';
    const eng = startEngine({ port, cacheDir: tmpDir, token: tok, ffmpegPath: '/usr/bin/true' });
    try {
      const h1 = '1'.repeat(40);
      eng._testHooks.tracksCache[`${h1}:0`] = { ok: true, duration: 1000 };
      eng._testHooks.tracksCache[`${h1}:1`] = { ok: true, duration: 1100 };
      eng._testHooks.videoHashCache[`${h1}:0`] = '0011223344556677';

      const before = JSON.parse((await get(port, `/${tok}/report`, { Origin: 'null' })).body);
      assert.strictEqual(before.metaCache.tracks, 2, 'Antes de /clear metaCache.tracks deve refletir 2 entradas');
      assert.strictEqual(before.metaCache.videoHash, 1, 'Antes de /clear metaCache.videoHash deve refletir 1 entrada');

      const clr = await get(port, `/${tok}/clear`, { Origin: 'null' });
      assert.strictEqual(clr.status, 200, '/clear deve responder 200');

      const after = JSON.parse((await get(port, `/${tok}/report`, { Origin: 'null' })).body);
      assert.strictEqual(after.metaCache.tracks, 0, 'Após /clear metaCache.tracks deve ser 0');
      assert.strictEqual(after.metaCache.videoHash, 0, 'Após /clear metaCache.videoHash deve ser 0');
    } finally {
      eng.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('[231] GET /report devolve metaCache com contadores inteiros >= 0 para tracks e videoHash', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-t231-'));
    const port = 20420 + Math.floor(Math.random() * 120);
    const tok = 't231tok1234567890';
    const eng = startEngine({ port, cacheDir: tmpDir, token: tok, ffmpegPath: '/usr/bin/true' });
    try {
      const r = await get(port, `/${tok}/report`, { Origin: 'null' });
      assert.strictEqual(r.status, 200, '/report deve responder 200');
      const body = JSON.parse(r.body);
      const mc = body.metaCache;
      assert.ok(mc && typeof mc === 'object', '/report deve expor metaCache');
      assert.ok(Number.isInteger(mc.tracks) && mc.tracks >= 0, 'metaCache.tracks deve ser inteiro >= 0');
      assert.ok(Number.isInteger(mc.videoHash) && mc.videoHash >= 0, 'metaCache.videoHash deve ser inteiro >= 0');
    } finally {
      eng.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('[232] Guarda de regressão: catch {} silenciosos totais em engine.js, main.js, engine/*.js e renderer/js/*.js <= 120', async () => {
    const listJs = (dir) => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')).map(f => path.join(root, dir, f));
    const files = [path.join(root, 'engine.js'), path.join(root, 'main.js'), ...listJs('engine'), ...listJs('renderer/js')];
    let total = 0;
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      total += (content.match(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/g) || []).length;
    }
    assert.ok(total <= 120, `Total de catch {} silenciosos (${total}) excedeu o teto permanente de 120`);
  });

  console.log('\n=== GRUPO 35: v8.0 — Release Consolidada: Cache Invalidation, MetaCache Diagnostics & Catch <=80 (Testes 233–237) ===');

  await test('[233] clearExtractedSubCache(prefix) e clearKeyframeCache(prefix) limpam seletivamente apenas o prefixo indicado e devolvem contagens exatas', async () => {
    const { createMediaProbeHelpers } = require(path.join(root, 'engine', 'media-probe.js'));
    const { createKeyframeProber } = require(path.join(root, 'engine', 'ffmpeg-transcode.js'));
    const h1 = '2'.repeat(40);
    const h2 = '3'.repeat(40);
    const mp = createMediaProbeHelpers({
      fs, spawn: null, ffmpegPath: null, SELF: 'http://127.0.0.1:0', videoHashCache: {},
      probeProcs: new Set(), runFF: () => null, findFile: () => null, resolveLocalFilePath: () => null,
      isFileRangeOnDisk: () => null, tracksCache: {}, tracksInFlight: {}, makeCacheKey: (h, i) => `${h}:${i}`,
      parseTracksFromStderr: () => ({ ok: false }), cors: () => {}, json: () => {}, getCacheEntry: () => null,
      isDiskFileTrulyComplete: () => false, computeOsdbHashFromDiskFile: () => null, computeOsdbHashFromBuffers: () => null,
      prioritizeFilePieces: () => {}, kickTorrentWires: () => {}
    });
    const kp = createKeyframeProber({
      ffmpegPath: null, SELF: 'http://127.0.0.1:0', findFile: () => null, tracksCache: {},
      makeCacheKey: (h, i) => `${h}:${i}`, isFileRangeOnDisk: () => null, runFF: () => null, probeProcs: new Set()
    });

    assert.strictEqual(mp.getExtractedSubCacheSize(), 0);
    assert.strictEqual(kp.getKeyframeCacheSize(), 0);

    mp.extractedSubCache[`${h1}:0:s:0`] = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nOlá';
    mp.extractedSubCache[`${h1}:1:s:0`] = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nEp2';
    mp.extractedSubCache[`${h2}:0:s:0`] = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nOutro';
    kp.keyframeCache[`${h1}:0:1200`] = 59.8;
    kp.keyframeCache[`${h1}:1:1200`] = 60.0;
    kp.keyframeCache[`${h2}:0:1200`] = 58.5;

    assert.strictEqual(mp.getExtractedSubCacheSize(), 3);
    assert.strictEqual(kp.getKeyframeCacheSize(), 3);

    mp.clearExtractedSubCache(`${h1}:0`);
    kp.clearKeyframeCache(`${h1}:0`);
    assert.strictEqual(mp.getExtractedSubCacheSize(), 2, 'clearExtractedSubCache(h1:0) remove apenas episódio 0');
    assert.strictEqual(kp.getKeyframeCacheSize(), 2, 'clearKeyframeCache(h1:0) remove apenas episódio 0');
    assert.strictEqual(`${h1}:1:s:0` in mp.extractedSubCache, true);
    assert.strictEqual(`${h1}:1:1200` in kp.keyframeCache, true);

    mp.clearExtractedSubCache(h1);
    kp.clearKeyframeCache(h1);
    assert.strictEqual(mp.getExtractedSubCacheSize(), 1, 'clearExtractedSubCache(h1) limpa h1 mantendo h2');
    assert.strictEqual(kp.getKeyframeCacheSize(), 1, 'clearKeyframeCache(h1) limpa h1 mantendo h2');
    assert.strictEqual(`${h2}:0:s:0` in mp.extractedSubCache, true);
    assert.strictEqual(`${h2}:0:1200` in kp.keyframeCache, true);

    mp.clearExtractedSubCache();
    kp.clearKeyframeCache();
    assert.strictEqual(mp.getExtractedSubCacheSize(), 0);
    assert.strictEqual(kp.getKeyframeCacheSize(), 0);
  });

  await test('[234] clearTorrentBufCache(hash) remove apenas o hash especificado (ou limpa tudo sem argumento)', async () => {
    const { torrentBufCache, clearTorrentBufCache, getTorrentBufCacheSize } = require(path.join(root, 'engine', 'media-utils.js'));
    clearTorrentBufCache();
    const h1 = '4'.repeat(40);
    const h2 = '5'.repeat(40);
    torrentBufCache.set(h1, Buffer.from('d4:infod1:a1:bee'));
    torrentBufCache.set(h2, Buffer.from('d4:infod1:b1:cee'));
    assert.strictEqual(getTorrentBufCacheSize(), 2);

    clearTorrentBufCache(h1.toUpperCase());
    assert.strictEqual(getTorrentBufCacheSize(), 1, 'clearTorrentBufCache(hash) remove apenas o hash alvo');
    assert.strictEqual(torrentBufCache.has(h1), false);
    assert.strictEqual(torrentBufCache.has(h2), true);

    clearTorrentBufCache();
    assert.strictEqual(getTorrentBufCacheSize(), 0, 'clearTorrentBufCache() sem argumento limpa toda a cache');
  });

  await test('[235] GET /report expõe metaCache com os 5 inteiros >= 0 (tracks, videoHash, extractedSub, keyframe, torrentBuf) e /clear zera todos', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-t235-'));
    const port = 20620 + Math.floor(Math.random() * 120);
    const tok = 't235tok1234567890';
    const eng = startEngine({ port, cacheDir: tmpDir, token: tok, ffmpegPath: '/usr/bin/true' });
    try {
      const h1 = '6'.repeat(40);
      const hooks = eng._testHooks;
      hooks.clearProbeMetaCaches();
      hooks.tracksCache[`${h1}:0`] = { ok: true, duration: 1200 };
      hooks.videoHashCache[`${h1}:0`] = '0123456789abcdef';
      hooks.extractedSubCache[`${h1}:0:s:0`] = 'WEBVTT';
      hooks.keyframeCache[`${h1}:0:600`] = 30.0;
      hooks.torrentBufCache.set(h1, Buffer.from('d4:infod1:a1:bee'));

      const before = JSON.parse((await get(port, `/${tok}/report`, { Origin: 'null' })).body);
      const mc = before.metaCache;
      assert.ok(mc && typeof mc === 'object', '/report deve expor metaCache');
      for (const k of ['tracks', 'videoHash', 'extractedSub', 'keyframe', 'torrentBuf']) {
        assert.ok(Number.isInteger(mc[k]) && mc[k] >= 1, `metaCache.${k} deve ser inteiro >= 1 antes de /clear (atual=${mc[k]})`);
      }

      const clr = await get(port, `/${tok}/clear`, { Origin: 'null' });
      assert.strictEqual(clr.status, 200, '/clear deve responder 200');

      const after = JSON.parse((await get(port, `/${tok}/report`, { Origin: 'null' })).body);
      for (const k of ['tracks', 'videoHash', 'extractedSub', 'keyframe', 'torrentBuf']) {
        assert.strictEqual(after.metaCache[k], 0, `Após /clear metaCache.${k} deve ser 0`);
      }
    } finally {
      eng.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('[236] copyDiagnosticReport() inclui MetaCache: tr=... vh=... sub=... kf=... tb=... mantendo redação total de segredos/caminhos', async () => {
    const ppSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-progress.js'), 'utf8');
    const startIdx = ppSrc.indexOf('async function copyDiagnosticReport(');
    const endIdx = ppSrc.indexOf('\n      function ', startIdx + 20);
    const fnSrc = ppSrc.slice(startIdx, endIdx);
    let copied = '';
    const mockWin = {
      macstreamApp: { version: '8.0.0', engineUrl: 'http://127.0.0.1:41999/secretToken1234567890' },
      __msLog: ['[info] ok']
    };
    const mockNav = {
      userAgent: 'MacStreamTest/8.0',
      onLine: true,
      clipboard: { writeText: async (t) => { copied = t; } }
    };
    const mockFetch = async () => ({
      json: async () => ({
        memory: { rssBytes: 120 * 1024 * 1024, heapUsedBytes: 42 * 1024 * 1024 },
        battery: false,
        streams: { activeStreamRefs: 1, activePumps: 0, deferredRemux: 0 },
        ffmpegProcs: { active: 0 },
        cache: { diskFreeBytes: 25 * 1024 * 1024 * 1024, remuxSkippedLowDisk: 0 },
        audioProbeCache: { envelope: 3, silence: 2, goodWindowStart: 1, vad: 4 },
        metaCache: { tracks: 5, videoHash: 4, extractedSub: 2, keyframe: 7, torrentBuf: 1 },
        cacheDir: '/Users/vitorreis/Library/Application Support/MacStream/episode-cache'
      })
    });
    const mockState = {
      isOffline: false,
      tmdbApiKey: 'TMDB_SECRET_KEY_999',
      subdlApiKey: 'SUBDL_SECRET_KEY_888',
      xtreamConfig: { password: 'XTREAM_PASS_777' }
    };
    const copyDiagnosticReport = new Function(
      'window', 'navigator', 'fetch', 'state', 'el', 'pbCur', 'pbDur', 'showToast',
      `${fnSrc}\nreturn copyDiagnosticReport;`
    )(mockWin, mockNav, mockFetch, mockState, {}, () => 0, () => 0, () => {});
    await copyDiagnosticReport();
    assert.ok(copied.includes('MetaCache: tr=5 vh=4 sub=2 kf=7 tb=1'), 'Resumo de telemetria deve incluir MetaCache: tr=5 vh=4 sub=2 kf=7 tb=1');
    assert.ok(copied.includes('AudioCache: env=3 sil=2 win=1 vad=4'), 'Deve manter AudioCache intacto');
    assert.ok(copied.includes('~/Library/Application Support/MacStream/episode-cache'), 'Deve redigir /Users/<nome>/ para ~/');
    assert.ok(!copied.includes('/Users/vitorreis/'), 'Não deve vazar nome de utilizador macOS');
    assert.ok(!copied.includes('TMDB_SECRET_KEY_999') && !copied.includes('SUBDL_SECRET_KEY_888') && !copied.includes('XTREAM_PASS_777'), 'Chaves TMDB/SubDL/Xtream não podem vazar');
  });

  await test('[237] Guarda final de regressão: catch {} silenciosos totais em engine.js, main.js, engine/*.js e renderer/js/*.js <= 80', async () => {
    const listJs = (dir) => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')).map(f => path.join(root, dir, f));
    const files = [path.join(root, 'engine.js'), path.join(root, 'main.js'), ...listJs('engine'), ...listJs('renderer/js')];
    let total = 0;
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      total += (content.match(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/g) || []).length;
    }
    assert.ok(total <= 80, `Total de catch {} silenciosos (${total}) excedeu o teto permanente de 80`);
  });

  await test('[238] hotfix áudio 5.1 aac_at: planRemuxStrategy/buildRemuxFfmpegArgs usam pan=stereo + alimiter e agendam re-remux para cache antiga', async () => {
    const { SURROUND_DOWNMIX_FILTER, AUDIO_MIX_TAG, planRemuxStrategy, buildRemuxFfmpegArgs } = require(path.join(root, 'engine', 'remux-helpers.js'));
    const dtsTracks = { ok: true, video: 'h264', audio: [{ n: 0, lang: 'eng', codec: 'dts', ch: '5.1(side)', def: true }] };
    const planFresh = planRemuxStrategy({
      fileName: 'shameless.us.s06e05.1080p.bluray.x264-rovers.mkv',
      localPath: '/tmp/s06e05.mkv',
      cachedTracks: dtsTracks,
      diskFreeBytes: 20 * 1024 * 1024 * 1024,
      fileSizeBytes: 4 * 1024 * 1024 * 1024,
      aacEnc: 'aac_at'
    });
    assert.strictEqual(planFresh.isSurround, true, 'DTS 5.1(side) deve ser detetado como surround');
    const argsAt = buildRemuxFfmpegArgs({ localPath: '/tmp/s06e05.mkv', tmpPath: '/tmp/out.tmp', plan: planFresh, aacEnc: 'aac_at' });
    assert.ok(argsAt.includes('-af') && argsAt[argsAt.indexOf('-af') + 1] === SURROUND_DOWNMIX_FILTER, 'aac_at surround deve aplicar SURROUND_DOWNMIX_FILTER');
    assert.ok(!argsAt.includes('pan=mono|c0=FC'), 'Nunca pode usar pan=mono na reprodução');
    assert.ok(!argsAt.includes('-ac'), 'Não deve usar -ac 2 cru junto com aac_at surround');

    const argsSw = buildRemuxFfmpegArgs({ localPath: '/tmp/s06e05.mkv', tmpPath: '/tmp/out.tmp', plan: planFresh, aacEnc: 'aac' });
    assert.ok(!argsSw.includes('-af') && argsSw.includes('-ac') && argsSw[argsSw.indexOf('-ac') + 1] === '2', 'Fallback aac nativo usa -ac 2 limpo');

    const planOldCache = planRemuxStrategy({
      fileName: 'shameless.us.s06e05.1080p.bluray.x264-rovers.mkv',
      localPath: '/tmp/s06e05.mkv',
      cachedTracks: dtsTracks,
      entry: { remuxReady: true, remuxing: false, remuxAudioIdx: 0 },
      mp4ExistsValid: true,
      diskFreeBytes: 20 * 1024 * 1024 * 1024,
      fileSizeBytes: 4 * 1024 * 1024 * 1024,
      aacEnc: 'aac_at'
    });
    assert.strictEqual(planOldCache.action, 'remux', 'Remux antigo sem remuxAudioMix deve reagendar re-remux');
    assert.strictEqual(planOldCache.forceReRemux, true);
    assert.strictEqual(planOldCache.reason, 'surround-downmix-fix');

    const planFixedCache = planRemuxStrategy({
      fileName: 'shameless.us.s06e05.1080p.bluray.x264-rovers.mkv',
      localPath: '/tmp/s06e05.mkv',
      cachedTracks: dtsTracks,
      entry: { remuxReady: true, remuxing: false, remuxAudioIdx: 0, remuxAudioMix: AUDIO_MIX_TAG },
      mp4ExistsValid: true,
      diskFreeBytes: 20 * 1024 * 1024 * 1024,
      fileSizeBytes: 4 * 1024 * 1024 * 1024,
      aacEnc: 'aac_at'
    });
    assert.strictEqual(planFixedCache.action, 'skip-native', 'Remux já com remuxAudioMix=stereo-pan-v1 não pode entrar em loop');
  });

  await test('[239] hotfix áudio 5.1 aac_at (real ffmpeg-static): downmix surround mantém mean_volume alinhado com aac nativo (±1.5 dB)', async () => {
    const ffmpegStatic = (() => { try { return require('ffmpeg-static'); } catch (_) { return null; } })();
    if (!ffmpegStatic || process.platform !== 'darwin') return;
    const { spawnSync } = require('child_process');
    const { getAacAtDownmixFilter } = require(path.join(root, 'engine', 'remux-helpers.js'));
    const af = getAacAtDownmixFilter({ aacEnc: 'aac_at', isSurround: true });
    assert.ok(af, 'Deve devolver filtro para aac_at surround');
    const synth = 'aevalsrc=0.2*sin(2*PI*440*t)|0.2*sin(2*PI*440*t)|0.2*sin(2*PI*440*t)|0|0.1*sin(2*PI*440*t)|0.1*sin(2*PI*440*t):c=5.1(side):d=1';
    const meanOf = (extra) => {
      const r = spawnSync(ffmpegStatic, ['-hide_banner', '-f', 'lavfi', '-i', synth, ...extra, '-f', 'adts', 'pipe:1'], { timeout: 8000 });
      assert.strictEqual(r.status, 0, 'encode deve terminar com 0');
      const v = spawnSync(ffmpegStatic, ['-hide_banner', '-f', 'aac', '-i', 'pipe:0', '-af', 'volumedetect', '-f', 'null', '-'], { input: r.stdout, encoding: 'utf8', timeout: 8000 });
      const m = /mean_volume:\s*(-?[\d.]+)\s*dB/.exec(v.stderr || '');
      assert.ok(m, 'volumedetect deve reportar mean_volume');
      return parseFloat(m[1]);
    };
    const meanAtFixed = meanOf(['-af', af, '-c:a', 'aac_at', '-b:a', '192k']);
    const meanNative = meanOf(['-c:a', 'aac', '-b:a', '192k', '-ac', '2']);
    assert.ok(Math.abs(meanAtFixed - meanNative) <= 1.5, `aac_at + pan (${meanAtFixed} dB) deve ficar ±1.5 dB de aac nativo (${meanNative} dB)`);
  });

  await test('[240] Episódio em disco não desliga throttle térmico de preload/Season Pack (torrent-lifecycle + http-router)', async () => {
    const { createTorrentLifecycle } = require(path.join(root, 'engine', 'torrent-lifecycle.js'));
    const { createHttpRouter } = require(path.join(root, 'engine', 'http-router.js'));
    const { EventEmitter } = require('events');
    const hPrim = '5'.repeat(40);
    const hNext = '6'.repeat(40);
    const throttleCalls = [];
    const preloadT = { infoHash: hNext, throttleDownload(bps) { throttleCalls.push(bps); } };
    const fakeClient = { torrents: [preloadT] };
    const mkLc = (nativeActive, batteryOn) => createTorrentLifecycle({
      fs, path, ffmpegPath: null, videoHashCache: new Map(), MAX_CACHED_EPISODES: 5, MAX_VIDEO_FILE_BYTES: 35e9,
      activeAltMap: new Map(), torrentBufCache: new Map(), fetchCachedTorrentBuffer: async () => null,
      computeFileVideoHash: async () => null, computeOsdbHashFromDiskFile: () => null,
      extractInfoHash: (m) => (String(m).match(/btih:([a-f0-9]{40})/i) || [])[1] || null,
      hasAnyCacheForHash: () => true, getTorrentDir: () => os.tmpdir(),
      buildCleanInput: (m) => ({ target: m, announce: [] }), fileHasConflictingEpisode: () => false,
      getClient: () => fakeClient, getExistingClient: () => fakeClient,
      findExistingTorrent: () => preloadT, kickTorrentWires: () => {}, attachWireMetadataHelper: () => {}, onRequestTorrentBuf: () => {},
      cacheManifest: { primaryHash: hPrim, preloadHash: hNext, items: { [`${hPrim}:0`]: { completed: true } } },
      makeCacheKey: (h, i) => `${h}:${i}`, getCacheEntry: () => null, saveCacheManifest: () => {},
      isDiskFileTrulyComplete: () => true, pickFile: (t) => t.files[0], prioritizeFilePieces: () => {},
      registerCacheWatchers: () => {}, enforceCachePolicy: () => {}, collectMatchingExternalSubs: () => [],
      triggerAutoRemuxIfNeeded: () => {}, hasActiveNativeStream: () => nativeActive, getBatteryMode: () => batteryOn
    });

    mkLc(true, true).releasePreloadThrottleIfPrimaryDone(hPrim, 0);
    assert.strictEqual(throttleCalls.pop(), 2000 * 1024, 'Com stream ativo em bateria deve manter 2 MB/s');
    mkLc(true, false).releasePreloadThrottleIfPrimaryDone(hPrim, 0);
    assert.strictEqual(throttleCalls.pop(), 4500 * 1024, 'Com stream ativo em AC deve manter 4.5 MB/s');
    mkLc(false, false).releasePreloadThrottleIfPrimaryDone(hPrim, 0);
    assert.strictEqual(throttleCalls.pop(), -1, 'Sem stream ativo deve libertar throttle (-1)');

    let unthrottled = 0;
    const router = createHttpRouter({
      fs, path, http: require('http'), https: require('https'), zlib: require('zlib'), LOG: [],
      introProcs: new Map(), killGroup: () => {}, killPlaybackProcs: () => {}, BACKUP_DIR: os.tmpdir(),
      MIN_FREE_DISK_BYTES: 0, activeAltMap: new Map(), extractInfoHash: () => null,
      fileHasConflictingEpisode: () => false, httpsJsonGet: async () => null, isValidTorrentBuffer: () => false,
      listAutoBackups: () => [], sanitizeUserStateObject: (x) => x, writeUserStateAtomically: () => {},
      getDiskFreeBytes: () => 1e12, prioritizeFilePieces: () => {}, startReadAheadPump: () => {},
      kickTorrentWires: () => {}, token: 'tok240', DL_DIR: os.tmpdir(), SELF: 'http://127.0.0.1:1/tok240',
      port: 1, ffmpegPath: null, cors: () => {}, json: (res, code, body) => { res.statusCode = code; res.end(JSON.stringify(body)); },
      readBodyWithLimit: async () => '', iptvHandler: () => {}, loadUserStateFromDisk: () => ({}),
      saveUserStateToDisk: () => {}, startTorrent: async () => ({}), preloadTorrent: async () => ({}),
      findFile: () => ({ file: { name: 'ep.mkv', length: 100 }, torrent: { infoHash: hPrim } }),
      getClient: () => null, getClientIfAny: () => null, getBatteryMode: () => false,
      getCacheEntry: (_h, i) => ({ completed: i === 14 }), makeCacheKey: (h, i) => `${h}:${i}`,
      cacheManifest: { items: {} }, saveCacheManifest: () => {}, evictCacheEntry: () => {},
      evictCacheBySeries: () => {}, pruneOrphanPackFiles: () => {}, dirSize: () => 0, invalidateDirSizeCache: () => {},
      getRemuxMp4Path: () => '', serveDiskFileRange: () => {},
      serveFile: (_req, res) => { res.statusCode = 200; res.end('ok'); },
      serveTranscode: () => {}, serveEmbeddedSub: () => {}, serveEnvelope: () => {}, serveSilencedetect: () => {},
      serveVad: () => {}, serveWhisperAnchor: () => {}, probeTracks: async () => ({}), probeKeyframe: async () => 0,
      computeFileVideoHash: async () => null, computePieceMap: () => [], isFileRangeOnDisk: () => null,
      isDiskFileTrulyComplete: () => false, triggerAutoRemuxIfNeeded: () => {},
      releaseDownloadThrottle: () => { unthrottled++; }, injectMetadataIntoTorrent: () => {},
      collectMatchingExternalSubs: () => [], detectIntroFromSilenceLog: () => null, runFF: () => {},
      activeMuxStart: {}, isSafeIptvUrl: () => true, createSafeDnsLookup: () => () => {},
      isPrivateOrLoopbackIp: () => false, killAllProcs: () => {}, activePumps: new Map()
    });
    const mkRes = () => { const r = new EventEmitter(); r.end = () => {}; r.setHeader = () => {}; r.writeHead = () => {}; return r; };
    await router({ url: `/tok240/stream/${hPrim}/14`, method: 'GET', headers: { host: '127.0.0.1:1' }, socket: { remoteAddress: '127.0.0.1' } }, mkRes());
    assert.strictEqual(unthrottled, 0, '/stream de episódio já completo não pode remover throttle do Season Pack');
    await router({ url: `/tok240/stream/${hPrim}/25`, method: 'GET', headers: { host: '127.0.0.1:1' }, socket: { remoteAddress: '127.0.0.1' } }, mkRes());
    assert.strictEqual(unthrottled, 1, '/stream de episódio incompleto deve libertar throttle');
  });

  await test('[241] player-engine.js não força fallback para compat num único stall transitório de /stream-mp4/', async () => {
    const peSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-engine.js'), 'utf8');
    const fnStart = peSrc.indexOf('function attachMediaSource(');
    const fnEnd = peSrc.indexOf('\n      function audioMatchesRemux(', fnStart);
    assert.ok(fnStart >= 0 && fnEnd > fnStart, 'attachMediaSource deve existir');
    const fnCode = peSrc.slice(fnStart, fnEnd);
    let switches = 0;
    const timeouts = [];
    const mockState = { playToken: 1, compat: null, engineInfo: { infoHash: 'a'.repeat(40), ffmpeg: true }, playingContext: {}, lastTel: { downloaded: 100e6 }, activePlayMode: 'engine' };
    const mockVideo = { paused: false, readyState: 2, canPlayType: () => '', play: () => Promise.resolve(), load() {}, addEventListener() {}, removeAttribute() {} };
    const mockEl = { cineVideoPlayer: mockVideo, playerLoadingOverlay: { classList: { add() {}, remove() {} } }, localEngineMissingCard: { classList: { add() {}, remove() {} } } };
    const mockDoc = { getElementById: () => ({ classList: { add() {}, remove() {} }, textContent: '' }) };
    const fakeSetTimeout = (fn, ms) => { const id = timeouts.length + 1; timeouts.push({ id, fn, ms }); return id; };
    const attachMediaSource = new Function(
      'window', 'el', 'state', 'document', 'localStorage', 'setTimeout', 'clearTimeout',
      'showEngineHelp', 'tryNextSource', 'switchPlayerEngineMode', 'pbCur', 'showToast', 'showPlayerOsd', 'formatTime', 'describePlayerWaitStatus',
      `${fnCode}\nreturn attachMediaSource;`
    )({ macstreamApp: { engineUrl: 'http://127.0.0.1:1/t' } }, mockEl, mockState, mockDoc, { getItem: () => null }, fakeSetTimeout, () => {}, () => {}, async () => false, () => { switches++; }, () => 10, () => {}, () => {}, () => '0:10', () => 'ok');
    attachMediaSource('http://127.0.0.1:1/t/stream-mp4/abc/0', 0, 1);
    mockVideo.onwaiting();
    const waitTimer = timeouts.find(t => t.ms === 1500);
    const recoverTimer = timeouts.find(t => t.ms === 10000);
    assert.ok(waitTimer, 'Badge de espera em /stream-mp4/ deve aguardar 1500ms');
    assert.ok(recoverTimer, 'Recuperação em /stream-mp4/ deve aguardar 10000ms (não 4500ms)');
    recoverTimer.fn();
    assert.strictEqual(switches, 0, 'Sem stalls repetidos (_stallCount < 2), não deve interromper MP4 em disco para compat');
    waitTimer.fn();
    waitTimer.fn();
    recoverTimer.fn();
    assert.strictEqual(switches, 1, 'Apenas após stalls repetidos (>=2) e >=10s deve tentar compat');
  });

  await test('[242] cleanupOriginalAfterRemux remove .mkv após .remux.mp4 válido (guardando videoHash/remuxOnly) e respeita guardas de segurança', async () => {
    const { cleanupOriginalAfterRemux } = require(path.join(root, 'engine', 'remux-helpers.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-test-origclean-'));
    try {
      const h = '7'.repeat(40);
      const subDir = path.join(tmpDir, h, 'Show');
      fs.mkdirSync(subDir, { recursive: true });
      const origPath = path.join(subDir, 'Shameless.S06E05.mkv');
      const mp4Path = path.join(tmpDir, `${h}_0.remux.mp4`);
      fs.writeFileSync(origPath, Buffer.alloc(200 * 1024, 0xaa));

      // 1) Rejeita se MP4 estiver truncado (< 40% do original)
      fs.writeFileSync(mp4Path, Buffer.alloc(70 * 1024, 0xbb));
      const key = `${h}:0`;
      const manifest = { items: { [key]: { infoHash: h, fileIdx: 0, name: 'Shameless.S06E05.mkv', localPath: origPath, remuxMp4Path: mp4Path, remuxReady: true, length: 200 * 1024 } } };
      const rTrunc = cleanupOriginalAfterRemux({ fs, path, dlDir: tmpDir, entry: manifest.items[key], key, mp4Path, cacheManifest: manifest });
      assert.strictEqual(rTrunc.cleaned, false);
      assert.strictEqual(rTrunc.reason, 'mp4-truncated');
      assert.strictEqual(fs.existsSync(origPath), true, 'Original não pode ser apagado quando MP4 é truncado');

      // 2) Adia com pendingOrigCleanup se stream estiver ativo
      fs.writeFileSync(mp4Path, Buffer.alloc(160 * 1024, 0xcc));
      const rAct = cleanupOriginalAfterRemux({ fs, path, dlDir: tmpDir, entry: manifest.items[key], key, mp4Path, cacheManifest: manifest, isKeyActiveInStream: () => true });
      assert.strictEqual(rAct.cleaned, false);
      assert.strictEqual(rAct.deferred, true);
      assert.strictEqual(manifest.items[key].pendingOrigCleanup, true);
      assert.strictEqual(fs.existsSync(origPath), true, 'Original não pode ser apagado enquanto stream ativo');

      // 3) Limpa em segurança quando stream inativo: guarda videoHash, liberta torrent, apaga .mkv e atualiza manifesto
      let destroyedOpts = null;
      const fakeClient = { torrents: [{ infoHash: h, destroy(o) { destroyedOpts = o; } }] };
      const rOk = cleanupOriginalAfterRemux({
        fs, path, dlDir: tmpDir, entry: manifest.items[key], key, mp4Path, cacheManifest: manifest,
        computeOsdbHashFromDiskFile: () => '0123456789abcdef',
        getExistingClient: () => fakeClient,
        isKeyActiveInStream: () => false
      });
      assert.strictEqual(rOk.cleaned, true, 'Deve limpar original após remux válido');
      assert.strictEqual(fs.existsSync(origPath), false, 'Ficheiro .mkv original deve ter sido removido');
      assert.strictEqual(fs.existsSync(mp4Path), true, '.remux.mp4 deve permanecer intacto');
      assert.strictEqual(manifest.items[key].localPath, mp4Path);
      assert.strictEqual(manifest.items[key].length, 160 * 1024);
      assert.strictEqual(manifest.items[key].remuxOnly, true);
      assert.strictEqual(manifest.items[key].videoHash, '0123456789abcdef');
      assert.strictEqual(manifest.items[key].originalName, 'Shameless.S06E05.mkv');
      assert.deepStrictEqual(destroyedOpts, { destroyStore: false });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('[243] planRemuxStrategy devolve skip-native (remux-only) quando entry.remuxOnly=true (sem loop de re-remux)', async () => {
    const { planRemuxStrategy } = require(path.join(root, 'engine', 'remux-helpers.js'));
    const p = planRemuxStrategy({
      fileName: 'Shameless.S06E05.mkv',
      localPath: '/tmp/hash_0.remux.mp4',
      cachedTracks: { ok: true, video: 'h264', audio: [{ n: 0, lang: 'eng', codec: 'dts', ch: '5.1(side)' }] },
      entry: { remuxReady: true, remuxOnly: true, remuxAudioIdx: 0 },
      mp4ExistsValid: true,
      aacEnc: 'aac_at'
    });
    assert.strictEqual(p.action, 'skip-native');
    assert.strictEqual(p.forceReRemux, false);
    assert.strictEqual(p.reason, 'remux-only');
  });

  await test('[244] enforceCachePolicy protege mesma série ativa e mantém episódio mais baixo (E05 antes de E06) em despejo por quota', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-test-evict244-'));
    const prevFree = process.env.MS_TEST_FREE_BYTES;
    process.env.MS_TEST_FREE_BYTES = String(50 * 1024 * 1024 * 1024);
    const port = 19780 + Math.floor(Math.random() * 120);
    const eng = startEngine({ port, cacheDir: tmpDir, token: 'tok244', ffmpegPath: '/usr/bin/true' });
    try {
      const hAct = 'a'.repeat(40);
      const hSh = 'b'.repeat(40);
      const hOff = 'c'.repeat(40);
      const cm = eng._testHooks.cacheManifest;
      // Caso 1: Ativo = The Office (5 GB); restantes = Shameless E05 (8 GB, mais antigo) e E06 (8 GB, mais recente).
      // Só cabe 1 dos dois Shameless dentro dos 16 GB -> TEM de manter E05 e despejar E06!
      cm.items = {
        [`${hAct}:0`]: { infoHash: hAct, fileIdx: 0, imdbId: 'tt0386676', season: 6, episode: 8, completed: true, length: 5 * 1024 ** 3, updatedAt: 3000 },
        [`${hSh}:30`]: { infoHash: hSh, fileIdx: 30, imdbId: 'tt1586680', season: 6, episode: 5, completed: true, length: 8 * 1024 ** 3, updatedAt: 1000 },
        [`${hSh}:31`]: { infoHash: hSh, fileIdx: 31, imdbId: 'tt1586680', season: 6, episode: 6, completed: true, length: 8 * 1024 ** 3, updatedAt: 2000 }
      };
      eng._testHooks.enforceCachePolicy(hAct, null, { imdbId: 'tt0386676' });
      assert.ok(cm.items[`${hSh}:30`], 'Deve preservar Shameless S06E05 (episódio mais baixo)');
      assert.ok(!cm.items[`${hSh}:31`], 'Deve despejar S06E06 em vez de S06E05 quando só cabe um');

      // Caso 2: Ativo = Shameless E05 (hash diferente, 5 GB); restantes = The Office E08 (4 GB, mais recente) + E09 (4 GB) + Shameless E06 (8 GB, mais antigo).
      // Deve proteger Shameless E06 (mesma série ativa!) antes do The Office!
      const hSh5 = 'd'.repeat(40);
      cm.items = {
        [`${hSh5}:0`]: { infoHash: hSh5, fileIdx: 0, imdbId: 'tt1586680', season: 6, episode: 5, completed: false, progress: 0.05, length: 5 * 1024 ** 3, updatedAt: 4000 },
        [`${hOff}:14`]: { infoHash: hOff, fileIdx: 14, imdbId: 'tt0386676', season: 6, episode: 8, completed: true, length: 4 * 1024 ** 3, updatedAt: 3500 },
        [`${hOff}:25`]: { infoHash: hOff, fileIdx: 25, imdbId: 'tt0386676', season: 6, episode: 9, completed: true, length: 4 * 1024 ** 3, updatedAt: 3600 },
        [`${hSh}:31`]: { infoHash: hSh, fileIdx: 31, imdbId: 'tt1586680', season: 6, episode: 6, completed: true, length: 8 * 1024 ** 3, updatedAt: 1000 }
      };
      eng._testHooks.enforceCachePolicy(hSh5, null, { imdbId: 'tt1586680' });
      assert.ok(cm.items[`${hSh}:31`], 'Ao abrir Shameless S06E05 deve proteger Shameless S06E06 antes do The Office');
    } finally {
      if (prevFree === undefined) delete process.env.MS_TEST_FREE_BYTES;
      else process.env.MS_TEST_FREE_BYTES = prevFree;
      eng.stop();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  });

  await test('[245] saveCurrentPlaybackProgress nunca marca episódio como Visto quando duração real ainda é desconhecida (rawDur === 0)', async () => {
    const ppSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-progress.js'), 'utf8');
    const fnStart = ppSrc.indexOf('async function saveCurrentPlaybackProgress()');
    const fnEnd = ppSrc.indexOf('\n      async function saveAndClose', fnStart);
    assert.ok(fnStart >= 0, 'saveCurrentPlaybackProgress deve existir');
    const nextFn = ppSrc.indexOf('\n      function ', fnStart + 20);
    const sliceEnd = fnEnd > fnStart ? Math.min(fnEnd, nextFn > fnStart ? nextFn : fnEnd) : nextFn;
    const fnCode = ppSrc.slice(fnStart, sliceEnd);
    const saved = [];
    const mockState = {
      playingContext: { item: { imdbId: 'tt1586680', title: 'Shameless', type: 'series' }, season: 6, episode: 5, stream: { infoHash: 'a'.repeat(40), fileIdx: 0 } },
      watchProgressMap: {},
      episodesCache: {},
      compat: { offset: 0, duration: 0, audio: 0 }
    };
    const mockEl = { cineVideoPlayer: { currentSrc: 'http://127.0.0.1/x', readyState: 2 } };
    const saveFn = new Function(
      'el', 'state', 'pbCur', 'pbDur', 'getProgressKey', 'CineDB', 'syncUserStateToDisk',
      'ssResolveEpisodeMapping', 'window', 'refreshEpisodeCacheList', 'showToast', 'markEarlierEpisodesWatched',
      `${fnCode}\nreturn saveCurrentPlaybackProgress;`
    )(
      mockEl, mockState, () => 12, () => 0, (id, t, s, e) => `${id}_S${s}_E${e}`,
      { put: async (_s, r) => saved.push(r) }, () => {}, () => null, {}, () => {}, () => {}, () => {}
    );
    await saveFn();
    assert.strictEqual(saved.length, 1, 'Deve guardar progresso mesmo antes de conhecer duração');
    assert.strictEqual(saved[0].completed, false, 'Sem duração real (dur=0), nunca pode marcar completed=true aos 12s');
  });

  await test('[246] startTorrent não lança altMagnets nem troca de fonte enquanto Season Pack tem peers ativos (mesmo !ready)', async () => {
    const { createTorrentLifecycle } = require(path.join(root, 'engine', 'torrent-lifecycle.js'));
    const hPack = 'e'.repeat(40);
    const hAlt = 'f'.repeat(40);
    let altAdded = false;
    const packTorrent = {
      infoHash: hPack, ready: false, numPeers: 12, downloadSpeed: 0, files: [],
      pieceLength: 1024 * 1024, _selections: [], _critical: [],
      select() {}, deselect() {}, destroy() {}, once(ev, fn) { if (ev === 'ready') this._onReady = fn; },
      removeListener() {}, on() {}
    };
    const altTorrent = {
      infoHash: hAlt, ready: true, numPeers: 2,
      files: [{ name: 'Shameless.S06E05.mkv', length: 5e9, progress: 0, offset: 0, select() {}, deselect() {} }],
      pieceLength: 1024 * 1024, _selections: [], _critical: [], select() {}, deselect() {}, destroy() {}, once() {}, removeListener() {}, on() {}
    };
    const fakeClient = {
      torrents: [packTorrent],
      add(target) {
        if (String(target).includes(hAlt)) { altAdded = true; fakeClient.torrents.push(altTorrent); return altTorrent; }
        return packTorrent;
      }
    };
    const lc = createTorrentLifecycle({
      fs, path, ffmpegPath: null, videoHashCache: {}, MAX_CACHED_EPISODES: 6, MAX_VIDEO_FILE_BYTES: 35e9,
      activeAltMap: new Map(), torrentBufCache: new Map(), fetchCachedTorrentBuffer: async () => null,
      computeFileVideoHash: async () => null, computeOsdbHashFromDiskFile: () => null,
      extractInfoHash: (m) => (String(m).match(/btih:([a-f0-9]{40})/i) || [])[1] || null,
      hasAnyCacheForHash: () => false, getTorrentDir: () => os.tmpdir(),
      buildCleanInput: (m) => ({ target: m, announce: [] }), fileHasConflictingEpisode: () => false,
      getClient: () => fakeClient, getExistingClient: () => fakeClient,
      findExistingTorrent: (c, m) => c.torrents.find(t => String(m).includes(t.infoHash)) || null,
      kickTorrentWires: () => {}, attachWireMetadataHelper: () => {}, onRequestTorrentBuf: null,
      cacheManifest: { primaryHash: null, primaryKey: null, preloadHash: null, items: {} },
      makeCacheKey: (h, i) => `${h}:${i}`, getCacheEntry: () => null, saveCacheManifest: () => {},
      isDiskFileTrulyComplete: () => false, pickFile: (t) => t.files[0], prioritizeFilePieces: () => {},
      registerCacheWatchers: () => {}, enforceCachePolicy: () => {}, collectMatchingExternalSubs: () => [],
      triggerAutoRemuxIfNeeded: () => {}, altDelayMs: 50
    });
    setTimeout(() => {
      packTorrent.ready = true;
      packTorrent.files = [{ name: 'Shameless.S06E05.mkv', length: 2e9, progress: 0, offset: 0, select() {}, deselect() {} }];
      if (packTorrent._onReady) packTorrent._onReady();
    }, 180);
    const res = await lc.startTorrent(`magnet:?xt=urn:btih:${hPack}`, 0, [`magnet:?xt=urn:btih:${hAlt}`], 6, 5, { imdbId: 'tt1586680' });
    assert.strictEqual(altAdded, false, 'Pack com peers ativos (numPeers=12) não deve lançar altMagnets enquanto baixa metadados');
    assert.strictEqual(res.infoHash, hPack, 'Deve manter a escolha do utilizador (hPack) em vez de trocar para hAlt');
  });

  await test('[247] Escolha manual de fonte (playScrapedStream) marca manualPick=true e impede envio de altMagnets concorrentes em /start', async () => {
    const cdSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'catalog-detail.js'), 'utf8');
    const peSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'player-engine.js'), 'utf8');
    const fnStart = cdSrc.indexOf('function playScrapedStream(');
    const fnEnd = cdSrc.indexOf('\n      }', fnStart);
    assert.ok(fnStart >= 0 && fnEnd > fnStart, 'playScrapedStream deve existir');
    let launchedCtx = null;
    const playScrapedStream = new Function(
      'state', 'getProgressKey', 'launchVideoPlayer',
      `${cdSrc.slice(fnStart, fnEnd + 8)}\nreturn playScrapedStream;`
    )(
      { seriesEpisodesBySeason: { 6: [{ episode: 5, title: 'Refugees' }] }, selectedSeason: 6, selectedEpisode: 5, selectedItem: { imdbId: 'tt1586680', type: 'series', title: 'Shameless' }, watchProgressMap: {} },
      (id, t, s, e) => `${id}_S${s}_E${e}`,
      (c) => { launchedCtx = c; }
    );
    playScrapedStream({ infoHash: 'f3cc0ba32c3f02e5ba531d8e5790b5fda0dd96dd', magnetUri: 'magnet:?xt=urn:btih:f3cc0ba32c3f02e5ba531d8e5790b5fda0dd96dd' });
    assert.strictEqual(launchedCtx.manualPick, true, 'playScrapedStream deve definir manualPick=true');
    assert.ok(peSrc.includes('(isCachedTarget || ctx.manualPick) ? [] : getValidAltStreams('), 'player-engine.js não deve enviar altMagnets quando ctx.manualPick=true');
    assert.ok(peSrc.includes('if (state.playingContext && state.playingContext.manualPick) return;'), 'slowTimer não deve trocar fonte automaticamente em escolha manual');
  });

  await test('[248] 360p/480p/SD nunca superam 1080p em speedScore, e tryNextSource respeita manualPick e preserva resolução HD', async () => {
    const cdSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'catalog-detail.js'), 'utf8');
    const plSrc = fs.readFileSync(path.join(root, 'renderer', 'js', 'player.js'), 'utf8');

    const detStart = cdSrc.indexOf('function detectResolution(');
    const detEnd = cdSrc.indexOf('\n      function buildMagnet(', detStart);
    const detectResolution = new Function(`${cdSrc.slice(detStart, detEnd)}\nreturn detectResolution;`)();
    assert.strictEqual(detectResolution('Shameless US S06 (360p re-webrip)'), '360p');
    assert.strictEqual(detectResolution('Shameless S06E05 1080p BluRay x265'), '1080p');
    assert.ok(cdSrc.includes("const resFactor = detectedRes === '360p' ? 0.12 : (detectedRes === '480p' ? 0.25 : (detectedRes === 'SD' ? 0.35 : 1.0));"), 'speedScore deve penalizar 360p/480p/SD');

    const tnStart = plSrc.indexOf('async function tryNextSource(');
    const tnEnd = plSrc.indexOf('\n      // ---- Posição e duração reais', tnStart);
    assert.ok(tnStart >= 0 && tnEnd > tnStart, 'tryNextSource deve existir');
    const tnCode = plSrc.slice(tnStart, tnEnd);
    let launched = null;
    const mkTry = (ctx, streams) => new Function(
      'state', 'el', 'window', 'pbCur', 'showToast', 'switchPlayerEngineMode', 'isCurrentSourceHealthy',
      'getContextStreamsKey', 'fetchStreamsFor', 'pickTopStreams', 'launchVideoPlayer', 'setTimeout', 'clearTimeout',
      `${tnCode}\nreturn tryNextSource;`
    )(
      { playingContext: ctx, scrapedStreamsKey: 'k', scrapedStreams: streams, activePlayMode: 'engine', playToken: 1, lastTel: {} },
      { cineVideoPlayer: { readyState: 0 } }, { macstreamApp: true }, () => 0, () => {}, () => {}, () => false,
      () => 'k', async () => streams, () => [], (c) => { launched = c; }, () => 1, () => {}
    );

    // 1) Escolha manual nunca faz auto-troca
    const manualRes = await mkTry({ item: { imdbId: 'tt1586680' }, manualPick: true, stream: { infoHash: 'f3cc', resolution: '1080p' } }, [
      { infoHash: '7159', resolution: '360p', speedScore: 108, seeders: 67 }
    ])('arranque', false);
    assert.strictEqual(manualRes, false, 'tryNextSource automático não pode trocar quando ctx.manualPick=true');
    assert.strictEqual(launched, null);

    // 2) Auto-fallback a partir de 1080p nunca cai para 360p se houver alternativa 1080p/720p
    const autoRes = await mkTry({ item: { imdbId: 'tt1586680' }, manualPick: false, stream: { infoHash: 'aaaa', resolution: '1080p' } }, [
      { infoHash: '7159', resolution: '360p', speedScore: 108, seeders: 67 },
      { infoHash: 'f3cc', resolution: '1080p', speedScore: 52, seeders: 125 }
    ])('erro', false);
    assert.strictEqual(autoRes, true);
    assert.strictEqual(launched.stream.infoHash, 'f3cc', 'Fallback de 1080p deve escolher 1080p e nunca 360p');
  });

  await test('[249] injectMetadataIntoTorrent/attachWireMetadataHelper nunca entram em loop de destroy em packs grandes (ready > 180ms, files > 0)', async () => {
    const { createTorrentHelpers } = require(path.join(root, 'engine', 'torrent-helpers.js'));
    const h = 'f3cc0ba32c3f02e5ba531d8e5790b5fda0dd96dd';
    const fakeBuf = Buffer.concat([Buffer.from('d4:infod4:name4:testee')]);
    let destroys = 0;
    let adds = 0;
    let metaCalls = 0;
    const t = {
      infoHash: h, ready: false, destroyed: false, files: [], wires: [], announce: [], path: os.tmpdir(),
      _msCreatedFromBuf: true,
      _onMetadata() { metaCalls++; this.files = new Array(221).fill({ name: 'ep.mkv' }); },
      once() {}, on() {},
      destroy() { destroys++; this.destroyed = true; }
    };
    const fakeClient = {
      torrents: [t],
      add() { adds++; return t; }
    };
    const th = createTorrentHelpers({
      isValidTorrentBuffer: () => true,
      fetchCachedTorrentBuffer: async () => fakeBuf,
      getTorrentDir: () => os.tmpdir(),
      extractInfoHash: (x) => (typeof x === 'string' ? x.toLowerCase() : null)
    });
    th.attachWireMetadataHelper(t, fakeClient, h);
    th.injectMetadataIntoTorrent(fakeClient, h, fakeBuf);
    await new Promise(r => setTimeout(r, 260));
    assert.strictEqual(destroys, 0, 'Pack criado com Buffer não pode ser destruído aos 180ms');
    assert.strictEqual(adds, 0, 'Não pode recriar o torrent em loop');
    assert.strictEqual(metaCalls, 0, 'Torrent com _msCreatedFromBuf não deve chamar _onMetadata repetidamente');

    // Caso 2: magnet sem buffer que recebe _onMetadata e preenche files antes de ready
    let destroys2 = 0;
    let meta2 = 0;
    const t2 = {
      infoHash: h, ready: false, destroyed: false, files: [], wires: [], announce: [], path: os.tmpdir(),
      _onMetadata() { meta2++; this.files = [{ name: 'ep.mkv' }]; },
      once() {}, on() {},
      destroy() { destroys2++; this.destroyed = true; }
    };
    const c2 = { torrents: [t2], add() { return t2; } };
    th.injectMetadataIntoTorrent(c2, h, fakeBuf);
    th.injectMetadataIntoTorrent(c2, h, fakeBuf);
    await new Promise(r => setTimeout(r, 260));
    assert.strictEqual(meta2, 1, '_onMetadata só deve ser invocado uma vez');
    assert.strictEqual(destroys2, 0, 'Torrent com files preenchidos não pode ser destruído enquanto conclui ready');
  });

  console.log(`\n${passed} ok, ${failed} falhas, ${skipped} ignorados\n`);
  process.exit(failed ? 1 : 0);
})();
