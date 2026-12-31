'use strict';

// Helpers de privacidade, cifragem (safeStorage), storage e add-ons (extraído de core.js)
      function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      }
      function encQ(s) {
        return encodeURIComponent(String(s == null ? '' : s)).replace(/'/g, '%27');
      }
      function localPosterSvg(text, w = 300, h = 450) {
        const label = esc(String(text || 'MacStream').slice(0, 26));
        const fs = w > 500 ? 28 : 18;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#131825"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#6366f1" font-family="-apple-system,sans-serif" font-size="${fs}" font-weight="700">${label}</text></svg>`;
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      }
      const SECRET_PREFIX = 'enc:v1:';
      const DEBRID_CRED_RE = /(\|(?:realdebrid|alldebrid|premiumize|debridlink|torbox)=|\/(?:realdebrid|alldebrid|premiumize|debridlink|torbox)\b|[?&](?:api_?key|token)=)/i;
      function encSecret(val) {
        const s = typeof val === 'string' ? val : '';
        if (!s || s.startsWith(SECRET_PREFIX)) return s;
        try {
          if (window.macstreamApp && typeof window.macstreamApp.encryptSecret === 'function') {
            return window.macstreamApp.encryptSecret(s);
          }
        } catch (e) { console.warn('[storage] encryptSecret falhou:', e && e.message ? e.message : e); }
        return s;
      }
      function decSecret(val) {
        const s = typeof val === 'string' ? val : '';
        if (!s || !s.startsWith(SECRET_PREFIX)) return s;
        try {
          if (window.macstreamApp && typeof window.macstreamApp.decryptSecret === 'function') {
            return window.macstreamApp.decryptSecret(s);
          }
        } catch (e) { console.warn('[storage] decryptSecret falhou:', e && e.message ? e.message : e); }
        return '';
      }
      function readSecret(key) {
        try {
          const raw = localStorage.getItem(key) || '';
          if (!raw) return '';
          if (!raw.startsWith(SECRET_PREFIX)) {
            const encrypted = encSecret(raw);
            if (encrypted && encrypted !== raw) localStorage.setItem(key, encrypted);
            return raw;
          }
          return decSecret(raw);
        } catch (e) {
          return '';
        }
      }
      function writeSecret(key, val) {
        try {
          const clean = typeof val === 'string' ? val : '';
          if (!clean) { localStorage.removeItem(key); return; }
          localStorage.setItem(key, encSecret(clean));
        } catch (e) { console.warn('[storage] writeSecret falhou:', e && e.message ? e.message : e); }
      }
      function hashStr(s) {
        let h = 5381;
        const str = String(s);
        for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
        return (h >>> 0).toString(36);
      }
      function pad2(n) { return String(n).padStart(2, '0'); }
      function mergeEssentialAddons(list) {
        const out = Array.isArray(list) ? list.map(a => ({ ...a })) : [];
        try {
          if (localStorage.getItem('macstream_addons_v2_seeded') === '1' && out.length > 1) {
            return out;
          }
          let changed = false;
          DEFAULT_ADDONS.forEach((def) => {
            const exists = out.some(a =>
              a && (a.id === def.id || a.manifestId === def.manifestId || (a.base && a.base.replace(/\/+$/, '') === def.base))
            );
            if (!exists) {
              out.push({ ...def });
              changed = true;
            }
          });
          localStorage.setItem('macstream_addons_v2_seeded', '1');
          if (changed) saveAddons(out);
        } catch (e) { console.warn('[storage] mergeEssentialAddons falhou:', e && e.message ? e.message : e); }
        return out;
      }

      function loadAddons() {
        try {
          const raw = JSON.parse(localStorage.getItem('macstream_addons') || 'null');
          if (Array.isArray(raw) && raw.length) {
            let migrated = false;
            const out = raw.map((a) => {
              if (!a || typeof a !== 'object') return a;
              const baseStr = typeof a.base === 'string' ? a.base : '';
              if (baseStr.startsWith(SECRET_PREFIX)) {
                return { ...a, base: decSecret(baseStr) };
              }
              if (DEBRID_CRED_RE.test(baseStr) && window.macstreamApp && typeof window.macstreamApp.encryptSecret === 'function') {
                migrated = true;
              }
              return a;
            });
            if (migrated) saveAddons(out);
            return mergeEssentialAddons(out);
          }
        } catch (e) {}
        const initial = DEFAULT_ADDONS.map(a => ({ ...a }));
        try { localStorage.setItem('macstream_addons_v2_seeded', '1'); } catch (e) { console.warn('[storage] gravar addons_v2_seeded falhou:', e && e.message ? e.message : e); }
        return initial;
      }
      function saveAddons(list) {
        try {
          const prepared = (Array.isArray(list) ? list : []).map((a) => {
            if (a && typeof a.base === 'string' && DEBRID_CRED_RE.test(a.base)) {
              return { ...a, base: encSecret(a.base) };
            }
            return a;
          });
          localStorage.setItem('macstream_addons', JSON.stringify(prepared));
        } catch (e) {}
      }

      // LocalStorage Helper compatible with existing MacStream Pro keys
      const storage = {
        get(key, fallback) {
          try {
            const raw = localStorage.getItem(key);
            if (!raw) return fallback;
            const parsed = JSON.parse(raw);
            if (key === 'macstream_xtream' && parsed && typeof parsed === 'object' && parsed.password) {
              const pw = String(parsed.password);
              if (pw.startsWith(SECRET_PREFIX)) {
                return { ...parsed, password: decSecret(pw) };
              }
              const encPw = encSecret(pw);
              if (encPw && encPw !== pw) {
                try { localStorage.setItem(key, JSON.stringify({ ...parsed, password: encPw })); } catch (e) { console.warn('[storage] migração xtream password falhou:', e && e.message ? e.message : e); }
              }
            }
            return parsed;
          } catch (e) {
            return fallback;
          }
        },
        set(key, val) {
          if (typeof state !== 'undefined' && state.privateMode && key === 'macstream_history') return;
          try {
            let toStore = val;
            if (key === 'macstream_xtream' && val && typeof val === 'object' && val.password) {
              toStore = { ...val, password: encSecret(String(val.password)) };
            }
            localStorage.setItem(key, JSON.stringify(toStore));
          } catch (e) { console.warn('[storage] storage.set falhou:', e && e.message ? e.message : e); }
        }
      };

// @end-core-storage
