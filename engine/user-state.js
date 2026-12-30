'use strict';

const fs = require('fs');
const path = require('path');
const { sanitizeBackupObject } = require('./backup-sanitize');

/**
 * Gestor de persistência local e backups automáticos de user-state.json.
 */
function createUserStateStore({ dlDir, backupDir, maxAutoBackups = 7 }) {
  const USER_STATE_PATH = path.join(dlDir, 'user-state.json');
  const BACKUP_DIR = backupDir || path.join(dlDir, '_backups');
  const BACKUP_NAME_RE = /^user-state-\d{4}-\d{2}-\d{2}\.json$/;

  function listAutoBackups() {
    try {
      if (!fs.existsSync(BACKUP_DIR)) return [];
      return fs.readdirSync(BACKUP_DIR)
        .filter(n => BACKUP_NAME_RE.test(n))
        .map(name => {
          try {
            const st = fs.statSync(path.join(BACKUP_DIR, name));
            return { name, size: st.size, mtime: st.mtimeMs };
          } catch (e) { return null; }
        })
        .filter(Boolean)
        .sort((a, b) => b.name.localeCompare(a.name));
    } catch (e) { return []; }
  }

  function hasMeaningfulUserState(st) {
    if (!st || typeof st !== 'object') return false;
    return Object.keys(st.watchProgressMap || {}).length > 0
      || Object.keys(st.libraryMap || {}).length > 0
      || (Array.isArray(st.iptvFavorites) && st.iptvFavorites.length > 0);
  }

  function sanitizeStateMap(obj, maxKeys = 5000) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    const out = {};
    let count = 0;
    for (const [k, v] of Object.entries(obj)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (++count > maxKeys) break;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const cleanVal = {};
        for (const [vk, vv] of Object.entries(v)) {
          if (vk === '__proto__' || vk === 'constructor' || vk === 'prototype') continue;
          cleanVal[vk] = vv;
        }
        out[k] = cleanVal;
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  function sanitizeUserStateObject(raw) {
    const r = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
    const out = {
      watchProgressMap: sanitizeStateMap(r.watchProgressMap),
      libraryMap: sanitizeStateMap(r.libraryMap),
      iptvFavorites: Array.isArray(r.iptvFavorites) ? r.iptvFavorites.slice(0, 5000) : [],
      iptvHistory: Array.isArray(r.iptvHistory) ? r.iptvHistory.slice(0, 5000) : [],
      iptvPinnedCategories: Array.isArray(r.iptvPinnedCategories) ? r.iptvPinnedCategories.slice(0, 5000) : [],
      introMap: sanitizeStateMap(r.introMap),
      updatedAt: Number(r.updatedAt) || Date.now()
    };
    if (Array.isArray(r.addons)) out.addons = r.addons.slice(0, 500).map(a => sanitizeBackupObject(a));
    if (typeof r.debridProvider === 'string') out.debridProvider = r.debridProvider;
    if (typeof r.tmdbApiKey === 'string') out.tmdbApiKey = r.tmdbApiKey;
    return out;
  }

  function writeUserStateAtomically(stateObj) {
    try {
      const serialized = JSON.stringify(stateObj, null, 2);
      const tmp = USER_STATE_PATH + '.tmp';
      fs.writeFileSync(tmp, serialized, { mode: 0o600 });
      fs.renameSync(tmp, USER_STATE_PATH);
      if (hasMeaningfulUserState(stateObj)) {
        try {
          const bakTmp = USER_STATE_PATH + '.bak.tmp';
          fs.writeFileSync(bakTmp, serialized, { mode: 0o600 });
          fs.renameSync(bakTmp, USER_STATE_PATH + '.bak');
        } catch (bakErr) {
          console.warn('[user-state] falha ao gravar user-state.json.bak:', bakErr && bakErr.message ? bakErr.message : bakErr);
        }
      }
    } catch (e) {
      console.warn('[user-state] falha ao gravar user-state.json:', e && e.message ? e.message : e);
    }
  }

  function maybeWriteAutoBackup(stateObj) {
    if (!hasMeaningfulUserState(stateObj)) return;
    try {
      fs.mkdirSync(BACKUP_DIR, { recursive: true });
      const day = new Date().toISOString().slice(0, 10);
      const target = path.join(BACKUP_DIR, `user-state-${day}.json`);
      const serialized = JSON.stringify(stateObj, null, 2);
      const newBytes = Buffer.byteLength(serialized);
      if (fs.existsSync(target)) {
        const st = fs.statSync(target);
        // Protege snapshot diário existente contra encolhimento acidental ou writes frequentes
        if (st.size > newBytes && st.size > 256) return;
        if ((Date.now() - st.mtimeMs) < 5 * 60 * 1000 && st.size >= newBytes) return;
      }
      const tmp = target + '.tmp';
      fs.writeFileSync(tmp, serialized, { mode: 0o600 });
      fs.renameSync(tmp, target);
      const all = listAutoBackups();
      if (all.length > maxAutoBackups) {
        all.slice(maxAutoBackups).forEach(old => {
          try { fs.rmSync(path.join(BACKUP_DIR, old.name), { force: true }); } catch (e) {
            if (e && e.code !== 'ENOENT') console.warn('[user-state] falha ao remover backup antigo:', old.name, e.message || e);
          }
        });
      }
    } catch (e) {
      console.warn('[user-state] falha ao gravar backup diário:', e && e.message ? e.message : e);
    }
  }

  function loadUserStateFromDisk() {
    let brokenOrMissing = !fs.existsSync(USER_STATE_PATH);
    if (!brokenOrMissing) {
      try {
        const raw = JSON.parse(fs.readFileSync(USER_STATE_PATH, 'utf8'));
        if (raw && typeof raw === 'object') return raw;
        brokenOrMissing = true;
      } catch (e) {
        console.warn('[user-state] user-state.json corrompido ou ilegível, a tentar backup:', e && e.message ? e.message : e);
        brokenOrMissing = true;
      }
    }
    if (brokenOrMissing) {
      const bakPath = USER_STATE_PATH + '.bak';
      if (fs.existsSync(bakPath)) {
        try {
          const rawBak = JSON.parse(fs.readFileSync(bakPath, 'utf8'));
          if (rawBak && typeof rawBak === 'object' && hasMeaningfulUserState(rawBak)) {
            const recovered = sanitizeUserStateObject(rawBak);
            writeUserStateAtomically(recovered);
            return recovered;
          }
        } catch (e) {
          console.warn('[user-state] user-state.json.bak ilegível:', e && e.message ? e.message : e);
        }
      }
      for (const b of listAutoBackups()) {
        try {
          const raw = JSON.parse(fs.readFileSync(path.join(BACKUP_DIR, b.name), 'utf8'));
          if (raw && typeof raw === 'object' && hasMeaningfulUserState(raw)) {
            const recovered = sanitizeUserStateObject(raw);
            writeUserStateAtomically(recovered);
            return recovered;
          }
        } catch (e) {
          console.warn('[user-state] backup ilegível:', b.name, e && e.message ? e.message : e);
        }
      }
    }
    return {
      watchProgressMap: {},
      libraryMap: {},
      iptvFavorites: [],
      iptvHistory: [],
      iptvPinnedCategories: [],
      introMap: {},
      updatedAt: 0
    };
  }

  function saveUserStateToDisk(patch) {
    const current = loadUserStateFromDisk();
    const p = (patch && typeof patch === 'object' && !Array.isArray(patch)) ? patch : {};
    const merged = {
      watchProgressMap: { ...sanitizeStateMap(current.watchProgressMap), ...sanitizeStateMap(p.watchProgressMap) },
      libraryMap: p.replaceLibrary
        ? sanitizeStateMap(p.libraryMap)
        : { ...sanitizeStateMap(current.libraryMap), ...sanitizeStateMap(p.libraryMap) },
      iptvFavorites: Array.isArray(p.iptvFavorites) ? p.iptvFavorites.slice(0, 5000) : (Array.isArray(current.iptvFavorites) ? current.iptvFavorites : []),
      iptvHistory: Array.isArray(p.iptvHistory) ? p.iptvHistory.slice(0, 5000) : (Array.isArray(current.iptvHistory) ? current.iptvHistory : []),
      iptvPinnedCategories: Array.isArray(p.iptvPinnedCategories) ? p.iptvPinnedCategories.slice(0, 5000) : (Array.isArray(current.iptvPinnedCategories) ? current.iptvPinnedCategories : []),
      introMap: { ...sanitizeStateMap(current.introMap), ...sanitizeStateMap(p.introMap) },
      updatedAt: Date.now()
    };
    if (Array.isArray(p.addons)) merged.addons = p.addons.slice(0, 500).map(a => sanitizeBackupObject(a));
    else if (Array.isArray(current.addons)) merged.addons = current.addons.slice(0, 500).map(a => sanitizeBackupObject(a));
    writeUserStateAtomically(merged);
    maybeWriteAutoBackup(merged);
    return merged;
  }

  return {
    USER_STATE_PATH,
    listAutoBackups,
    hasMeaningfulUserState,
    sanitizeUserStateObject,
    writeUserStateAtomically,
    maybeWriteAutoBackup,
    loadUserStateFromDisk,
    sanitizeStateMap,
    saveUserStateToDisk
  };
}

module.exports = { createUserStateStore };
