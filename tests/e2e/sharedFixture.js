'use strict';

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { _electron: electron, expect } = require('@playwright/test');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

const TEST_IPTV_CHANNELS = [
  {
    id: 'test-rtp1-fhd',
    name: 'PT | RTP 1 FHD',
    category: 'PORTUGAL',
    section: 'live',
    url: 'http://127.0.0.1:19999/mock-live/rtp1-fhd.m3u8',
    logo: '',
    epgNow: 'Telejornal',
    epgNext: 'Joker'
  },
  {
    id: 'test-rtp1-hd',
    name: 'PT | RTP 1 HD',
    category: 'PORTUGAL',
    section: 'live',
    url: 'http://127.0.0.1:19999/mock-live/rtp1-hd.m3u8',
    logo: '',
    epgNow: 'Telejornal',
    epgNext: 'Joker'
  },
  {
    id: 'test-sic-fhd',
    name: 'PT | SIC FHD',
    category: 'PORTUGAL',
    section: 'live',
    url: 'http://127.0.0.1:19999/mock-live/sic-fhd.m3u8',
    logo: '',
    epgNow: 'Jornal da Noite',
    epgNext: 'Isto é Gozar com Quem Trabalha'
  },
  {
    id: 'test-sporttv1-fhd',
    name: 'PT | Sport TV 1 FHD',
    category: 'DESPORTO PT',
    section: 'live',
    url: 'http://127.0.0.1:19999/mock-live/sporttv1.m3u8',
    logo: '',
    epgNow: 'Liga Portugal — Jogo Teste',
    epgNext: 'Resumo da Jornada'
  },
  {
    id: 'test-espn-hd',
    name: 'US | ESPN HD',
    category: 'SPORTS USA',
    section: 'live',
    url: 'http://127.0.0.1:19999/mock-live/espn.m3u8',
    logo: '',
    epgNow: 'SportsCenter',
    epgNext: 'NBA Tonight'
  },
  {
    id: 'test-bbc-news',
    name: 'UK | BBC News HD',
    category: 'NOTICIAS',
    section: 'live',
    url: 'http://127.0.0.1:19999/mock-live/bbc.m3u8',
    logo: '',
    epgNow: 'World News',
    epgNext: 'Hardtalk'
  }
];

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 11489;
      srv.close(() => resolve(port));
    });
  });
}

function createSampleMp4(targetPath) {
  try {
    const ffmpegPath = require('ffmpeg-static');
    if (ffmpegPath && fs.existsSync(ffmpegPath)) {
      execFileSync(
        ffmpegPath,
        [
          '-y',
          '-f', 'lavfi',
          '-i', 'color=c=0x131825:s=320x180:d=2:r=24',
          '-f', 'lavfi',
          '-i', 'anullsrc=r=44100:cl=stereo',
          '-t', '2',
          '-c:v', 'libx264',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-movflags', '+faststart',
          targetPath
        ],
        { stdio: 'ignore', timeout: 15000 }
      );
      if (fs.existsSync(targetPath) && fs.statSync(targetPath).size > 512) {
        return true;
      }
    }
  } catch (_) {}
  return false;
}

/**
 * Cria uma pasta temporária isolada de userData / episode-cache
 * e popula dados sintéticos mínimos e realistas (zero dados reais do utilizador).
 */
async function createIsolatedFixture() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'macstream-pw-e2e-'));
  const episodeCacheDir = path.join(userDataDir, 'episode-cache');
  fs.mkdirSync(episodeCacheDir, { recursive: true });

  const enginePort = await getFreePort();
  const now = Date.now();

  // Ficheiros fictícios em disco para entradas de cache (séries completas + 1 entrada a 0%)
  const hashBb = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
  const hashOffice = 'b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3';
  const hashZero = 'c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4';

  const dirBb = path.join(episodeCacheDir, hashBb);
  const dirOffice = path.join(episodeCacheDir, hashOffice);
  const dirZero = path.join(episodeCacheDir, hashZero);
  fs.mkdirSync(dirBb, { recursive: true });
  fs.mkdirSync(dirOffice, { recursive: true });
  fs.mkdirSync(dirZero, { recursive: true });

  const bbFile = path.join(dirBb, 'Breaking.Bad.S01E01.1080p.WEB-DL.mp4');
  const officeFile1 = path.join(dirOffice, 'The.Office.S01E01.1080p.WEB-DL.mkv');
  const officeFile2 = path.join(dirOffice, 'The.Office.S01E02.1080p.WEB-DL.mkv');
  const zeroFile = path.join(dirZero, 'Inception.2010.1080p.Stalled.mkv');

  const sampleVideoPath = path.join(userDataDir, 'sample-e2e.mp4');
  const hasRealMp4 = createSampleMp4(sampleVideoPath);
  const dummyPayload = hasRealMp4 ? fs.readFileSync(sampleVideoPath) : Buffer.alloc(64 * 1024, 0x42);

  fs.writeFileSync(bbFile, dummyPayload);
  fs.writeFileSync(officeFile1, Buffer.alloc(48 * 1024, 0x43));
  fs.writeFileSync(officeFile2, Buffer.alloc(48 * 1024, 0x44));
  fs.writeFileSync(zeroFile, Buffer.alloc(2048, 0x00));

  const cacheState = {
    primaryHash: hashBb,
    preloadHash: null,
    items: {
      [`${hashBb}:0`]: {
        cacheKey: `${hashBb}:0`,
        infoHash: hashBb,
        fileIdx: 0,
        imdbId: 'tt0903747',
        title: 'Breaking Bad',
        name: 'Breaking.Bad.S01E01.1080p.WEB-DL.mp4',
        season: 1,
        episode: 1,
        length: dummyPayload.length,
        progress: 1,
        completed: true,
        remuxReady: true,
        localPath: bbFile,
        mp4Path: bbFile,
        existsOnDisk: true,
        updatedAt: now - 120_000
      },
      [`${hashOffice}:0`]: {
        cacheKey: `${hashOffice}:0`,
        infoHash: hashOffice,
        fileIdx: 0,
        imdbId: 'tt0386676',
        title: 'The Office',
        name: 'The.Office.S01E01.1080p.WEB-DL.mkv',
        season: 1,
        episode: 1,
        length: 48 * 1024,
        progress: 1,
        completed: true,
        remuxReady: false,
        localPath: officeFile1,
        existsOnDisk: true,
        updatedAt: now - 240_000
      },
      [`${hashOffice}:1`]: {
        cacheKey: `${hashOffice}:1`,
        infoHash: hashOffice,
        fileIdx: 1,
        imdbId: 'tt0386676',
        title: 'The Office',
        name: 'The.Office.S01E02.1080p.WEB-DL.mkv',
        season: 1,
        episode: 2,
        length: 48 * 1024,
        progress: 1,
        completed: true,
        remuxReady: false,
        localPath: officeFile2,
        existsOnDisk: true,
        updatedAt: now - 230_000
      },
      [`${hashZero}:0`]: {
        cacheKey: `${hashZero}:0`,
        infoHash: hashZero,
        fileIdx: 0,
        imdbId: 'tt1375666',
        title: 'Inception',
        name: 'Inception.2010.1080p.Stalled.mkv',
        season: null,
        episode: null,
        length: 500 * 1024 * 1024,
        progress: 0,
        completed: false,
        remuxReady: false,
        localPath: zeroFile,
        existsOnDisk: true,
        updatedAt: now - 3600_000
      }
    }
  };

  // Semear vídeo real determinístico (4s H.264/AAC MKV + faststart remux MP4) ANTES do arranque do motor
  // para que o motor carregue o hash em cacheManifest.items em memória (exercendo /cache-info, /stream-mp4 e /evict reais)
  const simHash = 'dddd444444444444444444444444444444444444';
  const simDir = path.join(episodeCacheDir, simHash);
  fs.mkdirSync(simDir, { recursive: true });
  const simMkvPath = path.join(simDir, 'E2E.RealVideo.S01E01.1080p.mkv');
  const simMp4Path = path.join(episodeCacheDir, `${simHash}_0.remux.mp4`);
  let simReady = false;
  try {
    let ff = null;
    try { ff = require('ffmpeg-static'); } catch (_) {}
    if (!ff || !fs.existsSync(ff)) {
      ff = fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg';
    }
    execFileSync(ff, [
      '-y',
      '-f', 'lavfi', '-i', 'testsrc=duration=4:size=640x360:rate=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '96k', '-shortest',
      simMkvPath
    ], { stdio: 'ignore', timeout: 25_000 });
    execFileSync(ff, [
      '-y', '-i', simMkvPath,
      '-c', 'copy', '-movflags', '+faststart',
      simMp4Path
    ], { stdio: 'ignore', timeout: 20_000 });
    simReady = fs.existsSync(simMkvPath) && fs.existsSync(simMp4Path) && fs.statSync(simMp4Path).size > 2000;
  } catch (e) {
    simReady = false;
  }
  if (simReady) {
    const simStat = fs.statSync(simMp4Path);
    cacheState.items[`${simHash}:0`] = {
      cacheKey: `${simHash}:0`,
      infoHash: simHash,
      fileIdx: 0,
      imdbId: 'tt9999901',
      title: 'E2E Real Video Test',
      name: 'E2E.RealVideo.S01E01.1080p.mkv',
      season: 1,
      episode: 1,
      length: simStat.size,
      progress: 1,
      completed: true,
      remuxReady: true,
      localPath: simMkvPath,
      remuxMp4Path: simMp4Path,
      mp4Path: simMp4Path,
      existsOnDisk: true,
      updatedAt: now - 30_000
    };
  }
  const realVideo = {
    hash: simHash,
    mkvPath: simMkvPath,
    mp4Path: simMp4Path,
    ready: simReady
  };

  fs.writeFileSync(
    path.join(episodeCacheDir, 'cache-state.json'),
    JSON.stringify(cacheState, null, 2),
    'utf8'
  );

  // Estado inicial de utilizador fictício (hidratado automaticamente no arranque via /user-state)
  const userState = {
    watchProgressMap: {
      'tt0903747:s1e1': {
        key: 'tt0903747:s1e1',
        imdbId: 'tt0903747',
        title: 'Breaking Bad',
        type: 'series',
        poster: '',
        backdrop: '',
        season: 1,
        episode: 1,
        episodeTitle: 'Pilot',
        currentTime: 1200,
        duration: 3480,
        completed: false,
        updatedAt: now - 60_000
      },
      'tt1375666:movie': {
        key: 'tt1375666:movie',
        imdbId: 'tt1375666',
        title: 'Inception',
        type: 'movie',
        poster: '',
        backdrop: '',
        season: 1,
        episode: 1,
        episodeTitle: '',
        currentTime: 2400,
        duration: 8880,
        completed: false,
        updatedAt: now - 180_000
      },
      'tt0816692:movie': {
        key: 'tt0816692:movie',
        imdbId: 'tt0816692',
        title: 'Interstellar',
        type: 'movie',
        poster: '',
        backdrop: '',
        season: 1,
        episode: 1,
        episodeTitle: '',
        currentTime: 10140,
        duration: 10140,
        completed: true,
        updatedAt: now - 3600_000
      }
    },
    libraryMap: {
      tt0468569: {
        imdbId: 'tt0468569',
        type: 'movie',
        title: 'The Dark Knight',
        year: 2008,
        rating: '9.0',
        genres: ['Action', 'Crime', 'Drama'],
        addedAt: now - 500_000
      },
      tt0386676: {
        imdbId: 'tt0386676',
        type: 'series',
        title: 'The Office',
        year: 2005,
        rating: '9.0',
        genres: ['Comedy'],
        seasonsCount: 9,
        addedAt: now - 400_000
      }
    },
    iptvFavorites: ['test-rtp1-fhd'],
    iptvHistory: [],
    iptvPinnedCategories: [],
    introMap: {},
    updatedAt: now
  };

  fs.writeFileSync(
    path.join(episodeCacheDir, 'user-state.json'),
    JSON.stringify(userState, null, 2),
    'utf8'
  );

  return {
    userDataDir,
    episodeCacheDir,
    enginePort,
    sampleVideoPath: hasRealMp4 ? sampleVideoPath : null,
    hashes: { hashBb, hashOffice, hashZero },
    realVideo,
    testIptvChannels: TEST_IPTV_CHANNELS,
    cleanup() {
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true });
      } catch (_) {}
    }
  };
}

/**
 * Interceta chamadas HTTP/HTTPS externas (Cinemeta, MetaHub, OpenSubtitles, TMDB, GitHub, YouTube, IPTV mock)
 * para garantir execução 100% offline, determinística e sem erros de rede/serviços pagos.
 * Permite passar livremente chamadas ao motor local http://127.0.0.1:<enginePort>/...
 */
async function installExternalNetworkMocks(electronApp, page, enginePort) {
  const localEnginePrefix = `http://127.0.0.1:${enginePort}/`;

  // Interceta HTTPS diretamente na sessão Electron (garante status 200 ok:true mesmo em origem file://)
  await electronApp.evaluate(({ session }) => {
    const tinySvg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="100%" height="100%" fill="#131825"/></svg>';
    const jsonResp = (obj) => new Response(JSON.stringify(obj), {
      status: 200,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }
    });

    session.defaultSession.protocol.handle('https', (request) => {
      const url = request.url || '';
      if (/\.(?:jpg|jpeg|png|webp|gif)(\?|$)/i.test(url) || url.includes('images.metahub.space') || url.includes('image.tmdb.org')) {
        return new Response(tinySvg, {
          status: 200,
          headers: { 'content-type': 'image/svg+xml', 'access-control-allow-origin': '*' }
        });
      }
      if (url.includes('cinemeta.strem.io/meta/series/')) {
        const m = url.match(/\/meta\/series\/(tt\d+)\.json/);
        const imdbId = m ? m[1] : 'tt0903747';
        return jsonResp({
          meta: {
            id: imdbId,
            type: 'series',
            name: imdbId === 'tt0386676' ? 'The Office' : 'Breaking Bad',
            description: 'Série de teste sintética para validação E2E.',
            trailers: [{ source: 'dQw4w9WgXcQ', type: 'Trailer' }],
            videos: [
              { id: `${imdbId}:1:1`, season: 1, episode: 1, title: 'Pilot', overview: 'Episódio 1 da temporada 1.', released: '2008-01-20T00:00:00.000Z' },
              { id: `${imdbId}:1:2`, season: 1, episode: 2, title: 'Episode Two', overview: 'Episódio 2 da temporada 1.', released: '2008-01-27T00:00:00.000Z' },
              { id: `${imdbId}:2:1`, season: 2, episode: 1, title: 'Season Two Opener', overview: 'Episódio 1 da temporada 2.', released: '2009-03-08T00:00:00.000Z' }
            ]
          }
        });
      }
      if (url.includes('cinemeta.strem.io/meta/movie/')) {
        const m = url.match(/\/meta\/movie\/(tt\d+)\.json/);
        const imdbId = m ? m[1] : 'tt1375666';
        return jsonResp({
          meta: {
            id: imdbId,
            type: 'movie',
            name: 'Inception',
            description: 'Filme de teste sintético para validação E2E.',
            trailers: [{ source: 'dQw4w9WgXcQ', type: 'Trailer' }]
          }
        });
      }
      if (url.includes('cinemeta.strem.io/catalog/')) {
        const isSeries = url.includes('/catalog/series/');
        const metas = isSeries
          ? [
              { id: 'tt0903747', type: 'series', name: 'Breaking Bad', releaseInfo: '2008–2013', imdbRating: '9.5', genres: ['Crime', 'Drama', 'Thriller'], poster: 'https://images.metahub.space/poster/small/tt0903747/img', background: 'https://images.metahub.space/background/medium/tt0903747/img', description: 'Professor de química entra no mundo do crime.' },
              { id: 'tt0386676', type: 'series', name: 'The Office', releaseInfo: '2005–2013', imdbRating: '9.0', genres: ['Comedy'], poster: 'https://images.metahub.space/poster/small/tt0386676/img', background: 'https://images.metahub.space/background/medium/tt0386676/img', description: 'Comédia num escritório da Dunder Mifflin.' },
              { id: 'tt11280740', type: 'series', name: 'Severance', releaseInfo: '2022–', imdbRating: '8.7', genres: ['Sci-Fi', 'Drama', 'Thriller'], poster: 'https://images.metahub.space/poster/small/tt11280740/img', background: 'https://images.metahub.space/background/medium/tt11280740/img', description: 'Separação cirúrgica entre memórias.' },
              { id: 'tt4574334', type: 'series', name: 'Stranger Things', releaseInfo: '2016–', imdbRating: '8.6', genres: ['Sci-Fi', 'Drama', 'Thriller'], poster: 'https://images.metahub.space/poster/small/tt4574334/img', background: 'https://images.metahub.space/background/medium/tt4574334/img', description: 'Mistérios sobrenaturais em Hawkins.' }
            ]
          : [
              { id: 'tt15239678', type: 'movie', name: 'Dune: Parte Dois', releaseInfo: '2024', imdbRating: '8.5', genres: ['Sci-Fi', 'Adventure', 'Action'], poster: 'https://images.metahub.space/poster/small/tt15239678/img', background: 'https://images.metahub.space/background/medium/tt15239678/img', description: 'Paul Atreides une-se aos Fremen em Arrakis.' },
              { id: 'tt15398776', type: 'movie', name: 'Oppenheimer', releaseInfo: '2023', imdbRating: '8.3', genres: ['Drama', 'History', 'Thriller'], poster: 'https://images.metahub.space/poster/small/tt15398776/img', background: 'https://images.metahub.space/background/medium/tt15398776/img', description: 'A história do Projeto Manhattan.' },
              { id: 'tt1375666', type: 'movie', name: 'Inception', releaseInfo: '2010', imdbRating: '8.8', genres: ['Sci-Fi', 'Action', 'Thriller'], poster: 'https://images.metahub.space/poster/small/tt1375666/img', background: 'https://images.metahub.space/background/medium/tt1375666/img', description: 'Infiltração através de sonhos partilhados.' },
              { id: 'tt0816692', type: 'movie', name: 'Interstellar', releaseInfo: '2014', imdbRating: '8.7', genres: ['Sci-Fi', 'Adventure', 'Drama'], poster: 'https://images.metahub.space/poster/small/tt0816692/img', background: 'https://images.metahub.space/background/medium/tt0816692/img', description: 'Viagem interestelar para salvar a humanidade.' },
              { id: 'tt0468569', type: 'movie', name: 'The Dark Knight', releaseInfo: '2008', imdbRating: '9.0', genres: ['Action', 'Crime', 'Drama'], poster: 'https://images.metahub.space/poster/small/tt0468569/img', background: 'https://images.metahub.space/background/medium/tt0468569/img', description: 'Batman enfrenta o Joker em Gotham.' }
            ];
        const sm = url.match(/search=([^/.&?]+)/);
        if (sm) {
          const q = decodeURIComponent(sm[1]).toLowerCase();
          return jsonResp({ metas: metas.filter(m => m.name.toLowerCase().includes(q)) });
        }
        return jsonResp({ metas });
      }
      if (url.includes('/stream/')) return jsonResp({ streams: [] });
      if (url.includes('/subtitles/') || url.includes('opensubtitles')) return jsonResp({ subtitles: [] });
      if (url.includes('manifest.json')) return jsonResp({ id: 'mock.addon', name: 'Mock Addon', version: '1.0.0', resources: ['stream'], types: ['movie', 'series'] });
      if (url.includes('api.github.com')) return jsonResp({ tag_name: 'v4.0.0', html_url: 'https://github.com/vitor17reis-macro/macstream-app/releases/tag/v4.0.0' });
      if (url.includes('youtube') || url.includes('fonts.googleapis.com') || url.includes('fonts.gstatic.com')) {
        return new Response('<!doctype html><html><body></body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
      }
      return jsonResp({});
    });
  });

  // Interceta apenas streams IPTV sintéticos locais (deixando o motor 127.0.0.1:<enginePort> passar livremente)
  await page.route('http://127.0.0.1:19999/mock-live/**', async (route) => {
    const url = route.request().url();
    if (url.startsWith(localEnginePrefix)) return route.continue();
    return route.fulfill({
      status: 200,
      contentType: 'application/vnd.apple.mpegurl',
      body: '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-ENDLIST\n'
    });
  });
}

/**
 * Arranca a app Electron 1 única vez com fixture isolada, mocks de rede externa e
 * deteção rigorosa de pageerror e console.error.
 */
async function launchMacStreamApp() {
  const fixture = await createIsolatedFixture();

  const launchEnv = {
    ...process.env,
    MACSTREAM_USER_DATA: fixture.userDataDir,
    MACSTREAM_ENGINE_PORT: String(fixture.enginePort)
  };
  if (process.platform === 'linux') {
    launchEnv.ELECTRON_DISABLE_SANDBOX = '1';
  }

  const electronArgs = [REPO_ROOT];
  if (process.platform === 'linux') {
    electronArgs.unshift('--no-sandbox', '--disable-gpu');
  }

  const launchOptions = {
    args: electronArgs,
    env: launchEnv,
    timeout: 30_000
  };
  if (process.env.ELECTRON_EXEC_PATH) {
    launchOptions.executablePath = process.env.ELECTRON_EXEC_PATH;
  }
  const electronApp = await electron.launch(launchOptions);

  const page = await electronApp.firstWindow();
  await page.setViewportSize({ width: 1360, height: 860 });

  const runtimeErrors = [];
  let strictMediaErrors = false;
  const IGNORED_CONSOLE_RE = /Failed to load resource|ERR_CERT|net::ERR_|Hls\.js|MediaError|AbortError|NotSupportedError|Failed to fetch|The play\(\) request was interrupted/i;
  const STRICT_IGNORED_RE = /ERR_CERT|net::ERR_NAME_NOT_RESOLVED|Hls\.js/i;

  page.on('pageerror', (err) => {
    runtimeErrors.push(`[pageerror] ${err && err.stack ? err.stack : String(err)}`);
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      const re = strictMediaErrors ? STRICT_IGNORED_RE : IGNORED_CONSOLE_RE;
      if (!re.test(txt)) {
        runtimeErrors.push(`[console.error] ${txt}`);
      }
    }
  });

  function setStrictMediaErrors(enabled) {
    strictMediaErrors = Boolean(enabled);
  }

  await installExternalNetworkMocks(electronApp, page, fixture.enginePort);
  await page.waitForLoadState('domcontentloaded');

  // Aguarda arranque do motor local e hidratação da cache + user-state (compatível com CSP estrita)
  await expect(page.locator('#episodeCacheGrid > div').first()).toBeAttached({ timeout: 20_000 });
  await expect(page.locator('#continueWatchingGrid')).toContainText('Breaking Bad', { timeout: 15_000 });

  // Semeia canais IPTV de teste no localStorage + IndexedDB (sem tocar em dados reais)
  await page.evaluate(async (channels) => {
    localStorage.setItem('macstream_channels', JSON.stringify(channels));
    if (typeof CineDB !== 'undefined' && typeof CineDB.put === 'function') {
      await CineDB.put('kv', { key: 'channels', value: channels }).catch(() => {});
    }
    if (typeof state !== 'undefined') {
      state.iptvChannels = channels;
      state.iptvChannelsLoaded = true;
      if (typeof updateIptvCounts === 'function') updateIptvCounts();
      if (typeof renderHomeIptvQuickStrip === 'function') renderHomeIptvQuickStrip();
    }
  }, fixture.testIptvChannels);

  function assertNoRuntimeErrors(contextLabel = '') {
    if (runtimeErrors.length > 0) {
      const details = runtimeErrors.join('\n  ');
      runtimeErrors.length = 0;
      throw new Error(`Erros inesperados na consola/página${contextLabel ? ` (${contextLabel})` : ''}:\n  ${details}`);
    }
  }

  async function close() {
    try {
      await electronApp.close();
    } finally {
      fixture.cleanup();
    }
  }

  return {
    electronApp,
    page,
    fixture,
    runtimeErrors,
    setStrictMediaErrors,
    assertNoRuntimeErrors,
    close
  };
}

module.exports = {
  TEST_IPTV_CHANNELS,
  createIsolatedFixture,
  launchMacStreamApp
};
