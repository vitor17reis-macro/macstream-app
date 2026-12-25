function bindSettingsAndBackupEvents({ refreshICloudBackupStatus } = {}) {
        el.openSettingsModalBtn.addEventListener('click', () => {
          el.tmdbApiKeyInput.value = state.tmdbApiKey;
          if (el.subdlApiKeyInput) el.subdlApiKeyInput.value = state.subdlApiKey || '';
          renderAddonsList();
          if (el.settingsAppVersionLabel) {
            const v = (window.macstreamApp && window.macstreamApp.version) || '3.0.0';
            el.settingsAppVersionLabel.textContent = `v${String(v).replace(/^v/i, '')}`;
          }
          if (typeof refreshAutoBackupsList === 'function') refreshAutoBackupsList();
          refreshICloudBackupStatus();
          el.settingsModal.classList.remove('hidden');
        });
        if (el.restoreAutoBackupBtn) {
          el.restoreAutoBackupBtn.addEventListener('click', async () => {
            const name = el.autoBackupSelect && el.autoBackupSelect.value;
            const E = window.macstreamApp && window.macstreamApp.engineUrl;
            if (!E || !name) { showToast('Seleciona um backup automático primeiro.'); return; }
            try {
              const r = await fetch(`${E}/backups/restore`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name })
              });
              const d = await r.json().catch(() => null);
              if (!r.ok || !d || !d.ok || !d.state) { showToast('Não foi possível restaurar o backup.'); return; }
              const st = d.state;
              state.watchProgressMap = st.watchProgressMap || {};
              state.libraryMap = st.libraryMap || {};
              if (Array.isArray(st.iptvFavorites)) {
                state.iptvFavorites = st.iptvFavorites;
                storage.set('macstream_favs', state.iptvFavorites);
              }
              if (Array.isArray(st.iptvPinnedCategories)) {
                state.iptvPinnedCategories = st.iptvPinnedCategories;
                storage.set('ms_iptv_pinned_cats', state.iptvPinnedCategories);
              }
              for (const rec of Object.values(state.watchProgressMap)) {
                if (rec && rec.key) await CineDB.put('watch_progress', rec).catch(() => {});
              }
              for (const it of Object.values(state.libraryMap)) {
                if (it && it.imdbId) await CineDB.put('library', it).catch(() => {});
              }
              renderAllSections();
              showToast(`✓ Backup ${name} restaurado!`);
            } catch (e) { showToast('Erro ao restaurar backup automático.'); }
          });
        }
        if (el.openBackupsFolderBtn) {
          el.openBackupsFolderBtn.addEventListener('click', () => {
            if (window.macstreamApp && typeof window.macstreamApp.openBackupsFolder === 'function') {
              window.macstreamApp.openBackupsFolder();
            }
          });
        }
        if (el.icloudExportBtn) {
          el.icloudExportBtn.addEventListener('click', async () => {
            if (!window.macstreamApp || typeof window.macstreamApp.icloudExportBackup !== 'function') return;
            el.icloudExportBtn.disabled = true;
            try {
              const payload = buildSafeExportPayload();
              const res = await window.macstreamApp.icloudExportBackup(payload);
              if (res && res.ok) {
                await refreshICloudBackupStatus();
                showToast(`☁️ Backup guardado em ${res.fileName || 'iCloud Drive'} ✓`);
              } else {
                showToast((res && res.error) || 'Não foi possível exportar para iCloud Drive.');
              }
            } catch (_) {
              showToast('Erro ao exportar backup para iCloud Drive.');
            } finally {
              el.icloudExportBtn.disabled = false;
            }
          });
        }
        if (el.icloudRestoreBtn) {
          el.icloudRestoreBtn.addEventListener('click', async () => {
            if (!window.macstreamApp || typeof window.macstreamApp.icloudRestoreBackup !== 'function') return;
            el.icloudRestoreBtn.disabled = true;
            try {
              const res = await window.macstreamApp.icloudRestoreBackup();
              if (res && res.ok && res.data) {
                await applyImportedUserState(res.data);
                await refreshICloudBackupStatus();
                showToast(`☁️ Backup ${res.fileName || 'iCloud'} restaurado ✓`);
              } else {
                showToast((res && res.error) || 'Nenhum backup encontrado na pasta iCloud/Cloud.');
              }
            } catch (_) {
              showToast('Erro ao restaurar backup da iCloud.');
            } finally {
              el.icloudRestoreBtn.disabled = false;
            }
          });
        }
        if (el.icloudChooseDirBtn) {
          el.icloudChooseDirBtn.addEventListener('click', async () => {
            if (!window.macstreamApp || typeof window.macstreamApp.icloudChooseFolder !== 'function') return;
            try {
              const res = await window.macstreamApp.icloudChooseFolder();
              if (res && res.ok && !res.canceled) {
                await refreshICloudBackupStatus();
                showToast('📁 Pasta de backups na Cloud selecionada ✓');
              }
            } catch (_) {
              showToast('Erro ao selecionar pasta de backups.');
            }
          });
        }
        if (el.checkUpdatesBtn) {
          el.checkUpdatesBtn.addEventListener('click', () => checkForAppUpdates(true));
        }
        const openReleasePage = () => {
          if (state.latestReleaseUrl && /^https:\/\/github\.com\/vitor17reis-macro\/macstream-app\/releases\//i.test(state.latestReleaseUrl)) {
            window.open(state.latestReleaseUrl, '_blank');
          }
        };
        if (el.updateAvailableBtn) el.updateAvailableBtn.addEventListener('click', openReleasePage);
        if (el.openUpdateReleaseBtn) el.openUpdateReleaseBtn.addEventListener('click', openReleasePage);
        el.closeSettingsModalBtn.addEventListener('click', () => {
          el.settingsModal.classList.add('hidden');
        });
        function toggleShortcutsModal(forceClose = false) {
          if (!el.shortcutsModal) return;
          if (forceClose) {
            el.shortcutsModal.classList.add('hidden');
            return;
          }
          el.shortcutsModal.classList.toggle('hidden');
        }
        if (el.openShortcutsModalBtn) {
          el.openShortcutsModalBtn.addEventListener('click', () => toggleShortcutsModal(false));
        }
        if (el.closeShortcutsModalBtn) {
          el.closeShortcutsModalBtn.addEventListener('click', () => toggleShortcutsModal(true));
        }
        if (el.shortcutsModal) {
          el.shortcutsModal.addEventListener('click', (ev) => {
            if (ev.target === el.shortcutsModal) toggleShortcutsModal(true);
          });
        }
        el.saveTmdbKeyBtn.addEventListener('click', () => {
          state.tmdbApiKey = el.tmdbApiKeyInput.value.trim();
          writeSecret('macstream_tmdb_key', state.tmdbApiKey);
          showToast(state.tmdbApiKey ? 'Chave API TMDB guardada! A atualizar catálogo...' : 'Modo Cinemeta Padrão ativo.');
          syncCatalogFromApis(true);
          el.settingsModal.classList.add('hidden');
        });
        if (el.subdlApiKeyInput) el.subdlApiKeyInput.value = state.subdlApiKey || '';
        if (el.saveSubdlKeyBtn && el.subdlApiKeyInput) {
          el.saveSubdlKeyBtn.addEventListener('click', () => {
            state.subdlApiKey = el.subdlApiKeyInput.value.trim();
            writeSecret('macstream_subdl_key', state.subdlApiKey);
            showToast(state.subdlApiKey ? 'Chave SubDL guardada (2.ª fonte de legendas ativa).' : 'Chave SubDL removida.');
          });
        }

        const pingBtn = document.getElementById('pingAllAddonsBtn');
        if (pingBtn) pingBtn.addEventListener('click', pingAllAddons);

        const debridBtn = document.getElementById('applyTorrentioConfigBtn');
        if (debridBtn) debridBtn.addEventListener('click', applyTorrentioDebridConfig);

        el.installAddonBtn.addEventListener('click', async () => {
          const url = el.customAddonUrlInput.value.trim();
          if (!url) return;
          el.installAddonBtn.disabled = true;
          try {
            await installAddonFromUrl(url);
            el.customAddonUrlInput.value = '';
          } catch (e) {
            showToast('Add-on inválido: ' + (e && e.message ? e.message : e));
          } finally {
            el.installAddonBtn.disabled = false;
          }
        });

        el.ecoModeToggle.addEventListener('change', () => {
          state.ecoMode = el.ecoModeToggle.checked;
          showToast(state.ecoMode ? 'Modo Eco MacBook Air 2019 Ativado' : 'Modo Performance Máxima Ativado');
        });

        // Global Keyboard Shortcuts (macOS + Full Video Player Controls)
        window.addEventListener('keydown', (ev) => {
          const tag = (ev.target && ev.target.tagName) ? ev.target.tagName.toLowerCase() : '';
          const isInput = tag === 'input' || tag === 'textarea' || tag === 'select';

          // Cmd+K or Ctrl+K for Spotlight Search
          if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
            ev.preventDefault();
            el.globalSearchInput.focus();
            el.globalSearchInput.select();
            return;
          }

          // Cmd+/ or Ctrl+/ (or ?) for Keyboard Shortcuts Overlay
          if ((ev.metaKey || ev.ctrlKey) && (ev.key === '/' || ev.key === '?')) {
            ev.preventDefault();
            toggleShortcutsModal();
            return;
          }

          if (ev.key === 'Escape') {
            if (el.shortcutsModal && !el.shortcutsModal.classList.contains('hidden')) {
              toggleShortcutsModal(true);
              return;
            }
            if (!el.playerModal.classList.contains('hidden')) {
              const epPanel = document.getElementById('playerEpisodesPanel');
              if (epPanel && !epPanel.classList.contains('hidden')) {
                epPanel.classList.add('hidden');
                return;
              }
              el.closePlayerBtn.click();
              return;
            }
            if (!el.detailModal.classList.contains('hidden')) {
              el.detailModal.classList.add('hidden');
              return;
            }
            el.magnetModal.classList.add('hidden');
            el.xtreamModal.classList.add('hidden');
            el.settingsModal.classList.add('hidden');
            return;
          }

          if (isInput) return;

          // IPTV Mode Shortcuts when Cine Player Modal is closed (Estilo Comando TV Android / Mac)
          if (state.appMode === 'iptv' && el.playerModal.classList.contains('hidden')) {
            const k = ev.key.toLowerCase();
            if (ev.key === 'Backspace' || k === 'z') {
              ev.preventDefault();
              if (typeof window.__msRecallIptv === 'function') window.__msRecallIptv();
            } else if (k === 's') {
              ev.preventDefault();
              el.toggleIptvSidebarBtn.click();
            } else if (k === 'r') {
              ev.preventDefault();
              el.iptvReloadChannelBtn.click();
            } else if (k === 'b') {
              ev.preventDefault();
              el.iptvSwitchBackupSignalBtn.click();
            } else if (k === 'l') {
              ev.preventDefault();
              el.iptvFavCurrentBtn.click();
            } else if (k === 'f') {
              ev.preventDefault();
              el.iptvFullscreenBtn.click();
            } else if (k === 'p') {
              ev.preventDefault();
              el.iptvPipBtn.click();
            } else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
              ev.preventDefault();
              const items = Array.from(document.querySelectorAll('.iptv-channel-item'));
              if (items.length > 0) {
                const activeIdx = items.findIndex(it => it.classList.contains('channel-active') || it === document.activeElement);
                let nextIdx = 0;
                if (ev.key === 'ArrowUp') {
                  nextIdx = activeIdx > 0 ? activeIdx - 1 : items.length - 1;
                } else {
                  nextIdx = activeIdx >= 0 && activeIdx < items.length - 1 ? activeIdx + 1 : 0;
                }
                const target = items[nextIdx];
                if (target) {
                  target.focus();
                  target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                  const chId = target.getAttribute('data-ch-id');
                  if (chId) playIptvChannelById(chId);
                }
              } else {
                if (ev.key === 'ArrowUp') el.iptvPrevChannelBtn.click();
                else el.iptvNextChannelBtn.click();
              }
            } else if (ev.key === 'Enter') {
              if (document.activeElement && document.activeElement.classList.contains('iptv-channel-item')) {
                ev.preventDefault();
                document.activeElement.click();
              }
            }
            return;
          }

          // Video Player Active Shortcuts
          if (!el.playerModal.classList.contains('hidden')) {
            const k = ev.key.toLowerCase();
            if (ev.code === 'Space' || k === ' ') {
              ev.preventDefault();
              if (tag === 'button' && document.activeElement) document.activeElement.blur();
              togglePlayPause();
            } else if (k === 'f') {
              ev.preventDefault();
              togglePlayerFullscreen();
            } else if (ev.key === 'ArrowRight') {
              ev.preventDefault();
              seekRelative(10);
            } else if (ev.key === 'ArrowLeft') {
              ev.preventDefault();
              seekRelative(-10);
            } else if (ev.key === 'ArrowUp') {
              ev.preventDefault();
              el.cineVideoPlayer.volume = Math.min(1, (el.cineVideoPlayer.volume || 0) + 0.1);
              el.playerVolumeSlider.value = String(el.cineVideoPlayer.volume);
              showPlayerOsd(`🔊 Volume ${Math.round(el.cineVideoPlayer.volume * 100)}%`);
            } else if (ev.key === 'ArrowDown') {
              ev.preventDefault();
              el.cineVideoPlayer.volume = Math.max(0, (el.cineVideoPlayer.volume || 0) - 0.1);
              el.playerVolumeSlider.value = String(el.cineVideoPlayer.volume);
              showPlayerOsd(`🔉 Volume ${Math.round(el.cineVideoPlayer.volume * 100)}%`);
            } else if (k === 'm') {
              ev.preventDefault();
              el.playerMuteBtn.click();
            } else if (k === 'a') {
              ev.preventDefault();
              calibrateActiveSubtitleNow();
            } else if (k === 'g') {
              ev.preventDefault();
              adjustSubtitleOffset(-0.5);
            } else if (k === 'h') {
              ev.preventDefault();
              adjustSubtitleOffset(0.5);
            } else if (k === 'c') {
              ev.preventDefault();
              const wasOff = el.subtitleTrackSelect.value === 'off';
              const target = wasOff ? (state.lastSubCode || (state.subtitleTracks[0] && state.subtitleTracks[0].code) || 'off') : 'off';
              el.subtitleTrackSelect.value = target;
              applySelectedSubtitleTrack(target);
              showPlayerOsd(target === 'off' ? '💬 Legendas Desativadas' : '💬 Legendas Ativas');
            } else if (k === 'z') {
              ev.preventDefault();
              cycleVideoFit();
            } else if (k === 'p') {
              ev.preventDefault();
              el.playerPipBtn.click();
            }
          }
        });
      }

      function renderCuratedAddonsStore() {
        const grid = document.getElementById('curatedAddonsStoreGrid');
        if (!grid) return;
        grid.innerHTML = '';
        CURATED_ADDON_CATALOG.forEach(item => {
          const installed = state.addons.some(a => a.manifestId === item.manifestId || a.base === item.base);
          const card = document.createElement('div');
          card.className = 'p-2.5 rounded-xl bg-[#131825] border mac-border flex flex-col justify-between gap-1.5';
          card.innerHTML = `
            <div>
              <div class="flex items-center justify-between gap-1">
                <span class="font-bold text-slate-100 text-[11px] truncate">${esc(item.name)}</span>
                <span class="text-[9px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 shrink-0">${esc(item.category)}</span>
              </div>
              <p class="text-[10px] text-slate-400 mt-0.5 line-clamp-2">${esc(item.desc)}</p>
            </div>
            <div class="flex items-center justify-end pt-1">
              <button type="button" data-store-install="${esc(item.id)}" class="px-2.5 py-1 rounded-lg text-[10px] font-bold mac-transition ${installed ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' : 'bg-indigo-600 hover:bg-indigo-500 text-white'}">
                ${installed ? '✓ Instalado' : '+ Instalar 1-Clique'}
              </button>
            </div>
          `;
          const btn = card.querySelector('[data-store-install]');
          btn.addEventListener('click', async () => {
            if (installed) {
              showToast(`"${item.name}" já está instalado.`);
              return;
            }
            btn.disabled = true;
            btn.textContent = 'A instalar...';
            try {
              await installAddonFromUrl(item.base + '/manifest.json');
            } catch (e) {
              // Fallback direto caso o servidor do add-on bloqueie CORS no manifesto mas suporte streams
              const entry = { id: item.id, manifestId: item.manifestId, name: item.name, base: item.base, enabled: true, builtin: false };
              state.addons.push(entry);
              saveAddons(state.addons);
              renderAddonsList();
              showToast(`Add-on "${item.name}" adicionado!`);
            }
          });
          grid.appendChild(card);
        });
      }

      async function pingAllAddons() {
        const btn = document.getElementById('pingAllAddonsBtn');
        if (btn) { btn.disabled = true; btn.textContent = '⏳ A medir latência...'; }
        await Promise.all(state.addons.map(async (ad) => {
          const t0 = performance.now();
          try {
            const c = new AbortController();
            const timer = setTimeout(() => c.abort(), 4500);
            const res = await fetch(ad.base.replace(/\/+$/, '') + '/manifest.json', { signal: c.signal });
            clearTimeout(timer);
            const ms = Math.round(performance.now() - t0);
            state.addonPingMap[ad.id] = res.ok ? { ok: true, ms } : { ok: false, ms };
          } catch (e) {
            state.addonPingMap[ad.id] = { ok: false, ms: 0 };
          }
        }));
        if (btn) { btn.disabled = false; btn.textContent = '⚡ Testar Ligação (Ping ms)'; }
        renderAddonsList();
        showToast('Latência dos add-ons verificada!');
      }

      function applyTorrentioDebridConfig() {
        const provSel = document.getElementById('debridProviderSelect');
        const keyInp = document.getElementById('debridApiKeyInput');
        if (!provSel || !keyInp) return;
        const prov = provSel.value;
        const apiKey = keyInp.value.trim();
        state.debridProvider = prov;
        state.debridApiKey = apiKey;
        try {
          localStorage.setItem('ms_debrid_provider', prov);
          writeSecret('ms_debrid_key', apiKey);
        } catch (e) {}

        let base = 'https://torrentio.strem.fun';
        let name = 'Torrentio';
        if (prov !== 'none' && apiKey) {
          base = `https://torrentio.strem.fun/sort=qualitysize|${prov}=${encodeURIComponent(apiKey)}`;
          name = `Torrentio (${prov.toUpperCase()} ⚡)`;
        }
        const idx = state.addons.findIndex(a => a.manifestId === 'com.stremio.torrentio.addon' || a.id === 'builtin-torrentio');
        const entry = { id: 'builtin-torrentio', manifestId: 'com.stremio.torrentio.addon', name, base, enabled: true, builtin: true };
        if (idx >= 0) state.addons[idx] = entry;
        else state.addons.unshift(entry);
        saveAddons(state.addons);
        renderAddonsList();
        showToast(prov !== 'none' && apiKey ? `Torrentio configurado com ${prov.toUpperCase()}!` : 'Torrentio configurado em modo P2P Direto.');
      }

      function renderAddonsList() {
        const box = el.addonsListContainer;
        box.innerHTML = '';
        if (state.addons.length === 0) {
          box.innerHTML = '<p class="text-[11px] text-slate-400">Nenhum add-on instalado.</p>';
        }
        state.addons.forEach((ad, idx) => {
          let host = ad.base;
          try { host = new URL(ad.base).host + (new URL(ad.base).pathname.length > 1 ? '/•••' : ''); } catch (e) {}
          const ping = state.addonPingMap[ad.id];
          const pingBadge = ping
            ? (ping.ok
                ? `<span class="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">🟢 ${ping.ms}ms</span>`
                : `<span class="text-[9px] font-mono px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">🔴 Offline</span>`)
            : '';

          const row = document.createElement('div');
          row.className = 'p-2.5 rounded-xl bg-[#131825] border mac-border flex items-center justify-between gap-2';

          const info = document.createElement('div');
          info.className = 'min-w-0 flex-1';
          info.innerHTML = `
            <div class="flex items-center gap-1.5">
              <span class="text-[10px] font-mono text-indigo-400">#${idx + 1}</span>
              <p class="font-semibold text-slate-100 truncate">${esc(ad.name)}</p>
              ${pingBadge}
            </div>
            <p class="text-[10px] font-mono text-slate-400 truncate">${esc(host)}</p>
          `;

          const actions = document.createElement('div');
          actions.className = 'flex items-center gap-1.5 shrink-0';

          const upBtn = document.createElement('button');
          upBtn.type = 'button';
          upBtn.className = 'px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px]';
          upBtn.textContent = '↑';
          upBtn.title = 'Subir prioridade';
          upBtn.disabled = idx === 0;
          upBtn.addEventListener('click', () => {
            if (idx <= 0) return;
            const tmp = state.addons[idx - 1];
            state.addons[idx - 1] = state.addons[idx];
            state.addons[idx] = tmp;
            saveAddons(state.addons);
            renderAddonsList();
          });

          const downBtn = document.createElement('button');
          downBtn.type = 'button';
          downBtn.className = 'px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px]';
          downBtn.textContent = '↓';
          downBtn.title = 'Descer prioridade';
          downBtn.disabled = idx === state.addons.length - 1;
          downBtn.addEventListener('click', () => {
            if (idx >= state.addons.length - 1) return;
            const tmp = state.addons[idx + 1];
            state.addons[idx + 1] = state.addons[idx];
            state.addons[idx] = tmp;
            saveAddons(state.addons);
            renderAddonsList();
          });

          const toggle = document.createElement('input');
          toggle.type = 'checkbox';
          toggle.checked = ad.enabled !== false;
          toggle.className = 'w-4 h-4 accent-indigo-500 cursor-pointer';
          toggle.title = 'Ativar / desativar';
          toggle.addEventListener('change', () => {
            ad.enabled = toggle.checked;
            saveAddons(state.addons);
          });

          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-rose-600 text-slate-300 hover:text-white text-[11px]';
          del.textContent = '✕';
          del.title = 'Remover add-on';
          del.addEventListener('click', () => {
            state.addons = state.addons.filter(a => a.id !== ad.id);
            saveAddons(state.addons);
            renderAddonsList();
          });

          actions.appendChild(upBtn);
          actions.appendChild(downBtn);
          actions.appendChild(toggle);
          actions.appendChild(del);

          row.appendChild(info);
          row.appendChild(actions);
          box.appendChild(row);
        });

        const provSel = document.getElementById('debridProviderSelect');
        const keyInp = document.getElementById('debridApiKeyInput');
        if (provSel) provSel.value = state.debridProvider || 'none';
        if (keyInp) keyInp.value = state.debridApiKey || '';
        renderCuratedAddonsStore();
      }

      async function installAddonFromUrl(raw) {
        let url = String(raw || '').trim().replace(/^stremio:\/\//i, 'https://');
        if (!/^https?:\/\//i.test(url)) throw new Error('o URL tem de começar por https://');
        if (!/manifest\.json(\?.*)?$/i.test(url)) url = url.replace(/\/+$/, '') + '/manifest.json';

        const res = await fetch(url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const manifest = await res.json();
        if (!manifest || !manifest.id) throw new Error('manifesto sem id');
        const resources = (manifest.resources || []).map(r => (typeof r === 'string' ? r : r && r.name));
        if (!resources.includes('stream')) throw new Error('este add-on não fornece streams');

        const base = url.replace(/\/manifest\.json.*$/i, '');
        const entry = { id: 'addon-' + hashStr(base), manifestId: manifest.id, name: manifest.name || manifest.id, base, enabled: true, builtin: false };
        const existing = state.addons.findIndex(a => a.manifestId === manifest.id || a.base === base);
        if (existing >= 0) state.addons[existing] = entry; else state.addons.push(entry);
        saveAddons(state.addons);
        renderAddonsList();
        showToast(`Add-on "${entry.name}" instalado!`);
        if (state.selectedItem && !el.detailModal.classList.contains('hidden')) scrapeStreamsForCurrentSelection();
      }

      function compareSemver(a, b) {
        const pa = String(a || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
        const pb = String(b || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
        for (let i = 0; i < 3; i++) {
          if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
        }
        return 0;
      }

      async function refreshAutoBackupsList() {
        const E = window.macstreamApp && window.macstreamApp.engineUrl;
        if (!E || !el.autoBackupSelect) return;
        try {
          const r = await fetch(`${E}/backups`);
          if (!r.ok) return;
          const d = await r.json();
          const files = Array.isArray(d && d.files) ? d.files : [];
          el.autoBackupSelect.innerHTML = '';
          if (!files.length) {
            el.autoBackupSelect.innerHTML = '<option value="">Sem backups automáticos ainda</option>';
            return;
          }
          files.forEach(f => {
            const opt = document.createElement('option');
            opt.value = f.name;
            const kb = Math.max(1, Math.round((f.size || 0) / 1024));
            const day = f.name.replace(/^user-state-/, '').replace(/\.json$/, '');
            opt.textContent = `${day} (${kb} KB)`;
            el.autoBackupSelect.appendChild(opt);
          });
          const b1 = document.getElementById('diskMirrorStatusBadge');
          if (b1 && files[0]) {
            const lastDay = files[0].name.replace(/^user-state-/, '').replace(/\.json$/, '');
            b1.textContent = `✓ Backup ${lastDay}`;
          }
        } catch (e) {}
      }

      async function checkForAppUpdates(manual = false) {
        if (!manual && state.privateMode) return;
        const curVer = String((window.macstreamApp && window.macstreamApp.version) || '3.0.0').replace(/^v/i, '');
        if (el.settingsAppVersionLabel) el.settingsAppVersionLabel.textContent = `v${curVer}`;
        if (manual && el.updateCheckStatusLabel) el.updateCheckStatusLabel.textContent = 'A verificar no GitHub Releases...';
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 6000);
          const r = await fetch('https://api.github.com/repos/vitor17reis-macro/macstream-app/releases/latest', {
            signal: ctrl.signal,
            headers: { Accept: 'application/vnd.github+json' }
          });
          clearTimeout(timer);
          if (!r.ok) throw new Error('HTTP ' + r.status);
          const rel = await r.json();
          const tag = String((rel && rel.tag_name) || '').trim();
          const relUrl = String((rel && rel.html_url) || '');
          const safeUrl = /^https:\/\/github\.com\/vitor17reis-macro\/macstream-app\/releases\//i.test(relUrl) ? relUrl : '';
          if (tag && safeUrl && compareSemver(tag, curVer) > 0) {
            state.latestReleaseUrl = safeUrl;
            if (el.updateAvailableBtn) {
              el.updateAvailableBtn.textContent = `⬆ ${tag}`;
              el.updateAvailableBtn.classList.remove('hidden');
              el.updateAvailableBtn.classList.add('flex');
            }
            if (el.openUpdateReleaseBtn) el.openUpdateReleaseBtn.classList.remove('hidden');
            if (el.updateCheckStatusLabel) el.updateCheckStatusLabel.textContent = `Nova versão disponível: ${tag}`;
            if (manual) showToast(`🚀 Nova versão ${tag} disponível no GitHub!`);
          } else {
            if (el.updateAvailableBtn) {
              el.updateAvailableBtn.classList.add('hidden');
              el.updateAvailableBtn.classList.remove('flex');
            }
            if (el.openUpdateReleaseBtn) el.openUpdateReleaseBtn.classList.add('hidden');
            if (el.updateCheckStatusLabel) el.updateCheckStatusLabel.textContent = `✓ Tens a versão mais recente (v${curVer}).`;
            if (manual) showToast(`✓ Já tens a versão mais recente (v${curVer}).`);
          }
        } catch (e) {
          if (manual && el.updateCheckStatusLabel) {
            el.updateCheckStatusLabel.textContent = 'Não foi possível verificar atualizações agora.';
          }
        }
      }
