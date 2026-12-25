'use strict';

// Exportação e restauro seguro de backups do estado do utilizador (extraído de core.js)
      function buildSafeExportPayload() {
        const payload = buildLocalUserStatePayload(true);
        delete payload.tmdbApiKey;
        delete payload.subdlApiKey;
        delete payload.debridProvider;
        if (Array.isArray(payload.addons)) {
          payload.addons = payload.addons.map((a) => {
            if (!a || typeof a !== 'object') return a;
            let base = typeof a.base === 'string' ? a.base : '';
            if (base.startsWith(SECRET_PREFIX)) base = decSecret(base);
            if (DEBRID_CRED_RE.test(base)) {
              try {
                const u = new URL(base);
                base = `${u.protocol}//${u.host}`;
              } catch (e) {
                base = 'https://torrentio.strem.fun';
              }
              return { ...a, base, name: (a.name || 'Torrentio').replace(/\s*\([^)]*⚡\)/, '') };
            }
            return { ...a, base };
          });
        }
        return payload;
      }

      function exportUserBackupJson() {
        const payload = buildSafeExportPayload();
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `MacStream_Backup_${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast('💾 Backup Local (.json) exportado com sucesso!');
      }

      function importUserBackupJson(file) {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const st = JSON.parse(String(reader.result || '{}'));
            await applyImportedUserState(st);
            showToast('📂 Backup Local restaurado com sucesso!');
          } catch (e) {
            showToast('Ficheiro de backup inválido.');
          }
        };
        reader.readAsText(file);
      }

      async function applyImportedUserState(st) {
        if (!st || typeof st !== 'object' || Array.isArray(st)) throw new Error('Formato inválido');
        if (st.watchProgressMap && typeof st.watchProgressMap === 'object') {
          for (const [k, rec] of Object.entries(st.watchProgressMap)) {
            if (rec && rec.key) {
              state.watchProgressMap[k] = rec;
              await CineDB.put('watch_progress', rec);
            }
          }
        }
        if (st.libraryMap && typeof st.libraryMap === 'object') {
          for (const [id, it] of Object.entries(st.libraryMap)) {
            if (it && it.imdbId) {
              state.libraryMap[id] = it;
              await CineDB.put('library', it);
            }
          }
        }
        if (Array.isArray(st.iptvFavorites)) {
          state.iptvFavorites = st.iptvFavorites;
          storage.set('macstream_favs', state.iptvFavorites);
        }
        if (Array.isArray(st.iptvPinnedCategories)) {
          state.iptvPinnedCategories = st.iptvPinnedCategories;
          storage.set('ms_iptv_pinned_cats', state.iptvPinnedCategories);
        }
        if (Array.isArray(st.iptvHistory)) {
          state.iptvHistory = st.iptvHistory;
          storage.set('ms_iptv_history', state.iptvHistory);
        }
        if (Array.isArray(st.addons) && st.addons.length && typeof mergeEssentialAddons === 'function') {
          state.addons = mergeEssentialAddons(st.addons);
          if (typeof saveAddons === 'function') saveAddons(state.addons);
        }
        if (st.introMap && typeof st.introMap === 'object') {
          for (const [ik, iv] of Object.entries(st.introMap)) {
            if (ik && iv) {
              try { localStorage.setItem(ik, JSON.stringify(iv)); } catch (e) {}
            }
          }
        }
        syncUserStateToDisk(true, true);
        renderAllSections();
        if (state.appMode === 'iptv') renderIptvChannelList();
      }

