'use strict';
const crypto = require('crypto');
const zlib = require('zlib');
const { app, BrowserWindow, session, shell, utilityProcess, screen, ipcMain, powerSaveBlocker, powerMonitor, nativeImage, net, safeStorage, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { getBoundedMap, setBoundedMap } = require('./engine/bounded-cache');
const { sanitizeBackupObject } = require('./engine/backup-sanitize');

app.setName('MacStream');
if (process.env.MACSTREAM_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.MACSTREAM_USER_DATA));
}
const ENGINE_PORT = /^\d+$/.test(process.env.MACSTREAM_ENGINE_PORT || '') ? process.env.MACSTREAM_ENGINE_PORT : '11471';

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('log-level', '3');
app.commandLine.appendSwitch('disk-cache-size', String(512 * 1024 * 1024));
app.commandLine.appendSwitch('enable-accelerated-video-decode');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport,PlatformHEVCEncoderSupport');
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');
app.commandLine.appendSwitch('enforce-webrtc-ip-permission-check');

const STATE_FILE = () => path.join(app.getPath('userData'), 'window-state.json');
function loadWinState() { try { return JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8')); } catch (e) { return null; } }
function saveWinState(win) {
  try {
    const st = { bounds: win.getNormalBounds(), max: win.isMaximized(), zoom: win.webContents.getZoomFactor() };
    fs.writeFileSync(STATE_FILE(), JSON.stringify(st));
  } catch (e) { console.warn('[main] falha ao guardar estado da janela:', e && e.message ? e.message : e); }
}
function boundsVisible(b) {
  return screen.getAllDisplays().some(d => { const a = d.workArea; return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y < a.y + a.height - 80 && b.y + b.height > a.y + 40; });
}

const TRUSTED_APP_PATH = (() => {
  const p = path.join(__dirname, 'renderer', 'index.html');
  try { return fs.realpathSync(p); } catch (e) { return p; }
})();
const TRUSTED_APP_URL = pathToFileURL(TRUSTED_APP_PATH).href;
function isTrustedAppUrl(rawUrl) {
  try {
    const raw = typeof rawUrl === 'string' ? rawUrl : '';
    if (!raw) return false;
    const clean = raw.split('#')[0].split('?')[0];
    if (clean === TRUSTED_APP_URL) return true;
    if (!clean.startsWith('file://')) return false;
    const senderPath = decodeURIComponent(new URL(clean).pathname);
    return senderPath.normalize('NFC').toLowerCase() === TRUSTED_APP_PATH.normalize('NFC').toLowerCase();
  } catch (e) {
    return false;
  }
}
function isTrustedIpcSender(event) {
  try {
    if (!event || !event.senderFrame || !event.sender) return false;
    if (event.senderFrame !== event.sender.mainFrame) return false;
    return isTrustedAppUrl(event.senderFrame.url);
  } catch (e) {
    return false;
  }
}

let awakeId = null;
ipcMain.on('keep-awake', (e, on) => {
  if (!isTrustedIpcSender(e)) return;
  if (on && awakeId === null) awakeId = powerSaveBlocker.start('prevent-display-sleep');
  else if (!on && awakeId !== null) { try { powerSaveBlocker.stop(awakeId); } catch (x) { console.warn('[main] powerSaveBlocker.stop falhou:', x && x.message ? x.message : x); } awakeId = null; }
});
ipcMain.handle('cache-size', (e) => isTrustedIpcSender(e) ? session.defaultSession.getCacheSize().catch(() => 0) : 0);
ipcMain.handle('cache-clear', (e) => isTrustedIpcSender(e) ? session.defaultSession.clearCache().then(() => true).catch(() => false) : false);

const SECRET_PREFIX = 'enc:v1:';
let _warnedSafeStorageUnavailable = false;
function warnSafeStorageUnavailable() {
  if (_warnedSafeStorageUnavailable) return;
  _warnedSafeStorageUnavailable = true;
  console.warn('[security] safeStorage indisponível — credenciais sem encriptação de keychain.');
}
ipcMain.on('secret-encrypt', (e, plain) => {
  if (!isTrustedIpcSender(e)) { e.returnValue = ''; return; }
  try {
    const str = typeof plain === 'string' ? plain : '';
    if (!str || str.startsWith(SECRET_PREFIX)) { e.returnValue = str; return; }
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      e.returnValue = SECRET_PREFIX + safeStorage.encryptString(str).toString('base64');
      return;
    }
    warnSafeStorageUnavailable();
  } catch (err) {
    console.warn('[security] falha em secret-encrypt:', err && err.message ? err.message : err);
  }
  e.returnValue = typeof plain === 'string' ? plain : '';
});
ipcMain.on('secret-decrypt', (e, payload) => {
  if (!isTrustedIpcSender(e)) { e.returnValue = ''; return; }
  try {
    const str = typeof payload === 'string' ? payload : '';
    if (!str) { e.returnValue = ''; return; }
    if (!str.startsWith(SECRET_PREFIX)) { e.returnValue = str; return; }
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      const buf = Buffer.from(str.slice(SECRET_PREFIX.length), 'base64');
      e.returnValue = safeStorage.decryptString(buf);
      return;
    }
    warnSafeStorageUnavailable();
    e.returnValue = '';
    return;
  } catch (err) {
    e.returnValue = '';
  }
});

let engine = null;
let isQuitting = false;

function resolveFfmpeg() {
  try {
    let p = require('ffmpeg-static');
    if (p && p.includes('app.asar')) p = p.replace('app.asar', 'app.asar.unpacked');
    return p;
  } catch (e) {
    return null;
  }
}

// Usa a pilha de rede Chromium nativa do Electron (net.fetch) para obter o .torrent sem bloqueios TLS/Cloudflare nem CORS
const netFetchedHashes = new Map();
const NET_FETCHED_MAX = 16;
async function fetchTorrentViaChromiumNet(infoHash) {
  if (!infoHash || !/^[a-f0-9]{40}$/i.test(infoHash) || !net || typeof net.fetch !== 'function') return null;
  const h = infoHash.toLowerCase();
  const cachedProm = getBoundedMap(netFetchedHashes, h);
  if (cachedProm) return cachedProm;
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
    const timer = setTimeout(() => { if (!settled) { settled = true; resolve(null); } }, 4500);
    urls.forEach(async (u) => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4000);
      try {
        const r = await net.fetch(u, {
          signal: ctrl.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
            'Accept': '*/*'
          }
        });
        if (r && r.ok) {
          let buf = Buffer.from(await r.arrayBuffer());
          if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
            try { buf = zlib.gunzipSync(buf, { maxOutputLength: 10 * 1024 * 1024 }); } catch (e) { console.warn('[main] gunzipSync falhou (a manter buffer bruto):', e && e.message ? e.message : e); }
          }
          if (buf.length > 40 && buf[0] === 0x64 && buf.includes(Buffer.from('4:infod'))) {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              return resolve(buf);
            }
          }
        }
      } catch (e) {
        if (e && e.name !== 'AbortError') {
          console.warn('[main] fetchTorrentViaChromiumNet falhou:', u, e.message || e);
        }
      } finally {
        clearTimeout(t);
      }
      pending--;
      if (pending <= 0 && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(null);
      }
    });
  }).then((buf) => {
    if (!buf) netFetchedHashes.delete(h);
    return buf;
  });
  setBoundedMap(netFetchedHashes, h, prom, NET_FETCHED_MAX);
  return prom;
}

function triggerNetTorrentInject(hash) {
  if (!hash || !/^[a-f0-9]{40}$/i.test(hash)) return;
  fetchTorrentViaChromiumNet(hash).then((buf) => {
    if (buf && engine) {
      try { engine.postMessage({ type: 'torrent-buf', hash: hash.toLowerCase(), b64: buf.toString('base64') }); } catch (e) { console.warn('[main] engine.postMessage torrent-buf falhou:', e && e.message ? e.message : e); }
    }
  }).catch(() => {});
}

function openSafeExternal(rawUrl) {
  if (typeof rawUrl !== 'string' || /[\x00-\x1f\x7f]/.test(rawUrl)) return;
  try {
    const u = new URL(rawUrl);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return;
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      h === 'localhost' ||
      h === '::1' ||
      h === '::' ||
      /^::ffff:/i.test(h) ||
      /^(?:fc|fd|fe[89ab]|ff)[0-9a-f]{0,2}:/.test(h) ||
      /^127\.|^0\.|^169\.254\.|^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)
    ) return;
    shell.openExternal(u.toString());
  } catch (e) { console.warn('[main] openExternal falhou:', e && e.message ? e.message : e); }
}

let mainWindow = null;

function createWindow() {
  const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const saved = loadWinState();
  const useSaved = saved && saved.bounds && boundsVisible(saved.bounds);
  const b0 = useSaved ? saved.bounds : { x: wa.x, y: wa.y, width: wa.width, height: wa.height };
  const win = new BrowserWindow({
    x: b0.x, y: b0.y, width: b0.width, height: b0.height,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#070a12',
    title: 'MacStream',
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 14, y: 18 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  try { win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'); } catch (e) { console.warn('[main] setWebRTCIPHandlingPolicy falhou:', e && e.message ? e.message : e); }

  win.webContents.on('did-finish-load', () => {
    // Escala 1.0 nativa Retina para MacBook Air 13" (evita cartões e fontes artificialmente ampliados)
    win.webContents.setZoomFactor(1.0);
    win.webContents.insertCSS(`
      [title="Controlos de Janela macOS"] { visibility: hidden; }
      header { -webkit-app-region: drag; }
      header button, header button *, header input, header select, header kbd, header a, #iptvSignalPopover, #iptvSignalPopover *,
      #searchSuggest, #searchSuggest *,
      #playerEpisodesPanel, #playerEpisodesPanel *,
      #playerBottomHud, #playerBottomHud *,
      #upNextEpisodeCard, #upNextEpisodeCard *,
      #detailModal, #detailModal * { -webkit-app-region: no-drag !important; }
    `);
  });

  mainWindow = win;
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  const appIndexPath = path.join(__dirname, 'renderer', 'index.html');

  win.webContents.on('will-navigate', (e, url) => {
    if (!isTrustedAppUrl(url)) {
      e.preventDefault();
      openSafeExternal(url);
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    openSafeExternal(url);
    return { action: 'deny' };
  });

  if (useSaved && saved.max) win.maximize();
  win.on('close', () => saveWinState(win));
  win.loadFile(appIndexPath);
}

app.whenReady().then(() => {
  try {
    const isTrustedPermissionOrigin = (wc, reqUrl) => {
      const candidate = reqUrl || (wc && wc.mainFrame ? wc.mainFrame.url : '');
      return candidate === 'file://' || isTrustedAppUrl(candidate);
    };
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
      if (permission === 'fullscreen') return callback(true);
      if (permission === 'clipboard-sanitized-write') {
        return callback(isTrustedPermissionOrigin(wc, details && details.requestingUrl));
      }
      callback(false);
    });
    session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin) => {
      if (permission === 'fullscreen') return true;
      if (permission === 'clipboard-sanitized-write') {
        return isTrustedPermissionOrigin(wc, requestingOrigin);
      }
      return false;
    });
  } catch (e) { console.warn('[main] configurar permissionCheckHandler falhou:', e && e.message ? e.message : e); }
  try {
    app.configureHostResolver({
      enableBuiltInResolver: true,
      secureDnsMode: 'automatic',
      secureDnsServers: ['https://dns.quad9.net/dns-query', 'https://cloudflare-dns.com/dns-query']
    });
  } catch (e) { console.warn('[main] configurar DoH automático falhou:', e && e.message ? e.message : e); }
  const engineToken = crypto.randomBytes(16).toString('hex');
  const episodeCacheDir = path.join(app.getPath('userData'), 'episode-cache');
  const backupsDir = path.join(app.getPath('userData'), 'backups');
  try { fs.mkdirSync(episodeCacheDir, { recursive: true }); } catch (e) { console.warn('[main] mkdirSync episodeCacheDir falhou:', e && e.message ? e.message : e); }

  ipcMain.on('engine-url', (e) => { e.returnValue = isTrustedIpcSender(e) ? `http://127.0.0.1:${ENGINE_PORT}/${engineToken}` : ''; });
  ipcMain.on('app-version', (e) => { e.returnValue = isTrustedIpcSender(e) ? app.getVersion() : ''; });
  ipcMain.on('cache-dir', (e) => { e.returnValue = isTrustedIpcSender(e) ? episodeCacheDir : ''; });
  ipcMain.on('save-user-state-sync', (e, payloadStr) => {
    if (!isTrustedIpcSender(e)) { e.returnValue = false; return; }
    try {
      if (typeof payloadStr === 'string' && payloadStr.length < 10000000) {
        const parsed = JSON.parse(payloadStr);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { e.returnValue = false; return; }
        const safeParsed = sanitizeBackupObject(parsed);
        const userStatePath = path.join(episodeCacheDir, 'user-state.json');
        const tmp = userStatePath + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(safeParsed), { mode: 0o600 });
        fs.renameSync(tmp, userStatePath);
        e.returnValue = true;
        return;
      }
    } catch (err) {
      console.warn('[main] falha ao gravar user-state.json:', err && err.message ? err.message : err);
    }
    e.returnValue = false;
  });
  ipcMain.handle('save-user-state', async (e, payloadStr) => {
    if (!isTrustedIpcSender(e)) return false;
    try {
      if (typeof payloadStr === 'string' && payloadStr.length < 10000000) {
        const parsed = JSON.parse(payloadStr);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
        const safeParsed = sanitizeBackupObject(parsed);
        const userStatePath = path.join(episodeCacheDir, 'user-state.json');
        const tmp = userStatePath + '.tmp';
        await fs.promises.writeFile(tmp, JSON.stringify(safeParsed), { mode: 0o600 });
        await fs.promises.rename(tmp, userStatePath);
        return true;
      }
    } catch (err) {
      console.warn('[main] falha ao gravar user-state.json (async):', err && err.message ? err.message : err);
    }
    return false;
  });
  ipcMain.handle('open-backups-folder', async (e) => {
    if (!isTrustedIpcSender(e)) return false;
    try {
      fs.mkdirSync(backupsDir, { recursive: true });
      await shell.openPath(backupsDir);
      return true;
    } catch (e) { return false; }
  });

  const cloudCfgPath = path.join(app.getPath('userData'), 'cloud-backup-config.json');
  function resolveCloudBackupDir() {
    try {
      if (fs.existsSync(cloudCfgPath)) {
        const cfg = JSON.parse(fs.readFileSync(cloudCfgPath, 'utf8'));
        if (cfg && typeof cfg.dir === 'string' && cfg.dir.trim()) {
          return { available: true, isICloud: cfg.dir.includes('CloudDocs'), dir: cfg.dir.trim() };
        }
      }
    } catch (e) { console.warn('[main] leitura de configuração cloud-sync falhou:', e && e.message ? e.message : e); }
    try {
      const icloudRoot = path.join(app.getPath('home'), 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
      if (fs.existsSync(icloudRoot)) {
        return { available: true, isICloud: true, dir: path.join(icloudRoot, 'MacStream Backups') };
      }
    } catch (e) {}
    return { available: false, isICloud: false, dir: '' };
  }
  function findLatestCloudBackupFile(dir) {
    if (!dir || !fs.existsSync(dir)) return null;
    const latest = path.join(dir, 'macstream-backup-latest.json');
    if (fs.existsSync(latest)) {
      const st = fs.statSync(latest);
      return { name: 'macstream-backup-latest.json', fullPath: latest, mtime: st.mtimeMs, size: st.size };
    }
    const dated = fs.readdirSync(dir)
      .filter(n => /^macstream-backup-\d{4}-\d{2}-\d{2}\.json$/.test(n))
      .sort()
      .reverse();
    if (dated.length) {
      const fullPath = path.join(dir, dated[0]);
      const st = fs.statSync(fullPath);
      return { name: dated[0], fullPath, mtime: st.mtimeMs, size: st.size };
    }
    return null;
  }
  ipcMain.handle('icloud-backup-info', (e) => {
    if (!isTrustedIpcSender(e)) return { available: false };
    try {
      const info = resolveCloudBackupDir();
      const latest = info.dir ? findLatestCloudBackupFile(info.dir) : null;
      return {
        available: info.available,
        isICloud: info.isICloud,
        dir: info.dir,
        latestFile: latest ? latest.name : null,
        latestMtime: latest ? latest.mtime : 0
      };
    } catch (e) { return { available: false, isICloud: false, dir: '', latestFile: null, latestMtime: 0 }; }
  });
  ipcMain.handle('icloud-choose-folder', async (e) => {
    if (!isTrustedIpcSender(e)) return { ok: false, error: 'forbidden' };
    try {
      const info = resolveCloudBackupDir();
      const defaultPath = info.dir && fs.existsSync(info.dir) ? info.dir : app.getPath('home');
      const res = await dialog.showOpenDialog({
        title: 'Escolher pasta para Backups (iCloud Drive / Cloud)',
        defaultPath,
        properties: ['openDirectory', 'createDirectory']
      });
      if (!res || res.canceled || !res.filePaths || !res.filePaths[0]) return { ok: false, canceled: true };
      const dir = res.filePaths[0];
      fs.writeFileSync(cloudCfgPath, JSON.stringify({ dir, updatedAt: Date.now() }, null, 2));
      return { ok: true, dir };
    } catch (e) { return { ok: false, error: e && e.message ? e.message : 'Erro ao escolher pasta.' }; }
  });
  ipcMain.handle('icloud-export-backup', (ev, payload) => {
    if (!isTrustedIpcSender(ev)) return { ok: false, error: 'forbidden' };
    try {
      const info = resolveCloudBackupDir();
      if (!info.available || !info.dir) {
        return { ok: false, error: 'iCloud Drive indisponível. Escolhe uma pasta primeiro.' };
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return { ok: false, error: 'Dados de backup inválidos.' };
      }
      const clean = sanitizeBackupObject({ ...payload });
      delete clean.tmdbApiKey;
      delete clean.subdlApiKey;
      delete clean.debridProvider;
      if (Array.isArray(clean.addons)) {
        clean.addons = clean.addons.map(a => (a && typeof a === 'object' && typeof a.url === 'string' && /realdebrid=|alldebrid=|premiumize=|torbox=|debridlink=|apikey=|api_key=/i.test(a.url))
          ? { ...a, url: a.url.replace(/(realdebrid|alldebrid|premiumize|torbox|debridlink|apikey|api_key)=[^&|/]+/gi, '$1=REDACTED') }
          : a);
      }
      const serialized = JSON.stringify(clean, null, 2);
      if (Buffer.byteLength(serialized) > 5 * 1024 * 1024) {
        return { ok: false, error: 'Backup excede o limite de 5 MB.' };
      }
      fs.mkdirSync(info.dir, { recursive: true });
      const latestPath = path.join(info.dir, 'macstream-backup-latest.json');
      const dayName = `macstream-backup-${new Date().toISOString().slice(0, 10)}.json`;
      const dayPath = path.join(info.dir, dayName);
      for (const target of [latestPath, dayPath]) {
        const tmp = target + '.tmp';
        fs.writeFileSync(tmp, serialized);
        fs.renameSync(tmp, target);
      }
      const dated = fs.readdirSync(info.dir).filter(n => /^macstream-backup-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().reverse();
      dated.slice(10).forEach(old => { try { fs.rmSync(path.join(info.dir, old), { force: true }); } catch (e) { console.warn('[main] rmSync backup antigo falhou:', e && e.message ? e.message : e); } });
      return { ok: true, dir: info.dir, fileName: dayName };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : 'Falha ao guardar no iCloud.' };
    }
  });
  ipcMain.handle('icloud-restore-backup', (e) => {
    if (!isTrustedIpcSender(e)) return { ok: false, error: 'forbidden' };
    try {
      const info = resolveCloudBackupDir();
      if (!info.dir) return { ok: false, error: 'Nenhuma pasta iCloud/Cloud configurada.' };
      const latest = findLatestCloudBackupFile(info.dir);
      if (!latest) return { ok: false, error: 'Nenhum backup encontrado na pasta iCloud.' };
      if (latest.size > 5 * 1024 * 1024) return { ok: false, error: 'Ficheiro de backup demasiado grande.' };
      const rawData = JSON.parse(fs.readFileSync(latest.fullPath, 'utf8'));
      if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) return { ok: false, error: 'Formato inválido.' };
      const data = sanitizeBackupObject(rawData);
      return { ok: true, data, fileName: latest.name };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : 'Falha ao ler backup do iCloud.' };
    }
  });

  let engineCrashCount = 0;
  let engineStartedAt = 0;
  const ENGINE_BACKOFF_MS = [600, 1500, 3000, 6000];
  const notifyEngineStatus = (payload) => {
    try {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
        mainWindow.webContents.send('engine-status', payload);
      }
    } catch (e) { console.warn('[main] envio engine-status falhou:', e && e.message ? e.message : e); }
  };
  const sendBatteryState = (on) => {
    try {
      if (engine && typeof engine.postMessage === 'function') {
        engine.postMessage({ type: 'battery', on: Boolean(on) });
      }
    } catch (e) { console.warn('[main] envio estado bateria ao motor falhou:', e && e.message ? e.message : e); }
  };
  const spawnEngine = () => {
    if (isQuitting) return;
    engineStartedAt = Date.now();
    engine = utilityProcess.fork(path.join(__dirname, 'engine-process.js'), [], {
      env: {
        ...process.env,
        MS_PORT: ENGINE_PORT,
        MS_TOKEN: engineToken,
        MS_FFMPEG: resolveFfmpeg() || '',
        MS_CACHE_DIR: episodeCacheDir
      },
      serviceName: 'MacStream Engine'
    });
    try {
      if (powerMonitor && typeof powerMonitor.isOnBatteryPower === 'function') {
        sendBatteryState(powerMonitor.isOnBatteryPower());
      }
    } catch (_) {}
    if (engineCrashCount > 0) {
      notifyEngineStatus({ status: 'restarted', attempt: engineCrashCount });
    }
    engine.on('message', (msg) => {
      const d = msg && msg.data ? msg.data : msg;
      if (d && d.type === 'fetch-torrent' && d.hash) {
        triggerNetTorrentInject(d.hash);
      }
    });
    engine.on('exit', (code) => {
      if (isQuitting) return;
      engine = null;
      const uptime = Date.now() - engineStartedAt;
      if (uptime > 30000) engineCrashCount = 0;
      engineCrashCount += 1;
      if (engineCrashCount > 8) {
        notifyEngineStatus({ status: 'failed', code, attempt: engineCrashCount });
        return;
      }
      const delayMs = ENGINE_BACKOFF_MS[Math.min(engineCrashCount - 1, ENGINE_BACKOFF_MS.length - 1)];
      notifyEngineStatus({ status: 'restarting', code, attempt: engineCrashCount, delayMs });
      setTimeout(spawnEngine, delayMs);
    });
  };
  spawnEngine();
  try {
    if (powerMonitor && typeof powerMonitor.on === 'function' && !app._msPowerBound) {
      app._msPowerBound = true;
      powerMonitor.on('on-battery', () => sendBatteryState(true));
      powerMonitor.on('on-ac', () => sendBatteryState(false));
      powerMonitor.on('suspend', () => {
        try { if (engine && typeof engine.postMessage === 'function') engine.postMessage({ type: 'power-suspend' }); } catch (e) { console.warn('[powerMonitor] falha ao notificar motor (suspend):', e && e.message ? e.message : e); }
        try { if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) mainWindow.webContents.send('power-state', { event: 'suspend' }); } catch (e) { console.warn('[powerMonitor] falha ao notificar janela (suspend):', e && e.message ? e.message : e); }
      });
      powerMonitor.on('resume', () => {
        try { if (engine && typeof engine.postMessage === 'function') engine.postMessage({ type: 'power-resume' }); } catch (e) { console.warn('[powerMonitor] falha ao notificar motor (resume):', e && e.message ? e.message : e); }
        try { if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) mainWindow.webContents.send('power-state', { event: 'resume' }); } catch (e) { console.warn('[powerMonitor] falha ao notificar janela (resume):', e && e.message ? e.message : e); }
      });
    }
  } catch (e) { console.warn('[powerMonitor] erro ao registar listeners:', e && e.message ? e.message : e); }

  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const h = details.requestHeaders || {};
    const u = details.url || '';
    if (u.startsWith('https://www.youtube-nocookie.com/') || u.startsWith('https://www.youtube.com/') || u.includes('googlevideo.com/')) {
      if (u.includes('/embed/')) h['Referer'] = 'https://macstream.app/';
      return callback({ requestHeaders: h });
    }
    if (u.startsWith(`http://127.0.0.1:${ENGINE_PORT}/`)) {
      if (!h.Origin && !h.origin) h.Origin = 'null';
      h['X-MacStream'] = '1';
      try {
        if (u.includes('/start') || u.includes('/preload')) {
          const decoded = decodeURIComponent(u);
          const re = /btih:([a-fA-F0-9]{40})/g;
          let match;
          while ((match = re.exec(decoded))) triggerNetTorrentInject(match[1]);
        }
      } catch (e) { console.warn('[main] inspeção de pedido torrent falhou:', e && e.message ? e.message : e); }
      return callback({ requestHeaders: h });
    }
    delete h['Referer'];
    delete h['referer'];
    // Para servidores IPTV Xtream Codes / M3U / HLS (.m3u8 / .ts / player_api.php):
    // Envia User-Agent compatível com VLC/Smarters e remove Origin: null que bloqueia painéis Xtream
    if (/(\/live\/|\/movie\/|\/series\/|player_api\.php|get\.php|\.m3u8|\.ts(\?|$))/i.test(u) && !/strem\.io|strem\.fun|opensubtitles|themoviedb|metahub/i.test(u)) {
      h['User-Agent'] = 'VLC/3.0.20 LibVLC/3.0.20';
      delete h['Origin'];
      delete h['origin'];
    }
    callback({ requestHeaders: h });
  });

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.url.startsWith(`http://127.0.0.1:${ENGINE_PORT}/`)) return callback({});
    const h = details.responseHeaders || {};
    const initiator = details.initiator || '';
    const isAppInitiator = !initiator || initiator === 'null' || initiator.startsWith('file://');
    for (const k of Object.keys(h)) {
      const kl = k.toLowerCase();
      if (kl === 'set-cookie') delete h[k];
      if (isAppInitiator && kl.startsWith('access-control-allow-')) delete h[k];
    }
    if (isAppInitiator) {
      const allowOrigin = (initiator === 'null' || initiator.startsWith('file://') || /^http:\/\/127\.0\.0\.1(?::\d+)?$/i.test(initiator))
        ? initiator
        : 'null';
      h['Access-Control-Allow-Origin'] = [allowOrigin];
      h['Vary'] = ['Origin'];
      h['Access-Control-Allow-Headers'] = ['Content-Type, Range, Accept, X-Requested-With'];
      h['Access-Control-Allow-Methods'] = ['GET, HEAD, POST, OPTIONS'];
    }
    const out = { responseHeaders: h };
    if (isAppInitiator && details.method === 'OPTIONS') out.statusLine = 'HTTP/1.1 200 OK';
    callback(out);
  });

  try {
    const icon = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png'));
    if (!icon.isEmpty() && app.dock) app.dock.setIcon(icon);
  } catch (e) { console.warn('[main] definir ícone da Dock falhou:', e && e.message ? e.message : e); }

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { app.quit(); });
app.on('before-quit', (ev) => {
  if (engine && !isQuitting) {
    ev.preventDefault();
    isQuitting = true;
    const e = engine; engine = null;
    const finish = () => app.quit();
    e.once('exit', finish);
    try { e.postMessage('stop'); } catch (x) { finish(); }
    setTimeout(() => { try { e.kill(); } catch (x) { console.warn('[main] kill do motor no quit falhou:', x && x.message ? x.message : x); } finish(); }, 2500);
  }
});
