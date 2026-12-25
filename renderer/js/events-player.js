function bindCineAndPlayerEvents() {
        // Collapsible Sidebar Toggle (A3)
        const colBtn = document.getElementById('collapseSidebarBtn');
        if (colBtn) {
          if (localStorage.getItem('ms_sidebar_collapsed') === '1') {
            el.cineWorkspaceView.classList.add('sidebar-collapsed');
          }
          colBtn.addEventListener('click', () => {
            el.cineWorkspaceView.classList.toggle('sidebar-collapsed');
            const isCol = el.cineWorkspaceView.classList.contains('sidebar-collapsed');
            localStorage.setItem('ms_sidebar_collapsed', isCol ? '1' : '0');
          });
        }

        // Hubs & Time Filter Pills (S2 & S3)
        document.querySelectorAll('[data-hub]').forEach(btn => {
          btn.addEventListener('click', () => {
            document.querySelectorAll('[data-hub]').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.activeHub = btn.getAttribute('data-hub');
            renderHubSpotlightRow();
          });
        });
        document.querySelectorAll('[data-timepill]').forEach(btn => {
          btn.addEventListener('click', () => {
            document.querySelectorAll('[data-timepill]').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.activeTimePill = btn.getAttribute('data-timepill');
            renderHubSpotlightRow();
          });
        });

        const sBtn = document.getElementById('surpriseBtn');
        if (sBtn) sBtn.addEventListener('click', surpriseMe);

        const homeIptvBtn = document.getElementById('homeOpenIptvBtn');
        if (homeIptvBtn) homeIptvBtn.addEventListener('click', () => setAppMode('iptv'));

        const showFullCatBtn = document.getElementById('showFullCatalogBtn');
        if (showFullCatBtn) {
          showFullCatBtn.addEventListener('click', () => {
            state.forceShowExplorer = true;
            syncHomeVsExplorerVisibility();
            renderCatalogGrid();
            document.getElementById('mainCatalogViewport').scrollTo({ top: 0, behavior: 'smooth' });
          });
        }
        const backHomeBtn = document.getElementById('backToHomeFromCatalogBtn');
        if (backHomeBtn) {
          backHomeBtn.addEventListener('click', () => {
            state.forceShowExplorer = false;
            state.activeGenre = 'ALL';
            state.catFilters = {};
            saveCatFilters();
            syncCatalogFilterUi();
            renderAllSections();
            document.getElementById('mainCatalogViewport').scrollTo({ top: 0, behavior: 'smooth' });
          });
        }

        // Navigation Dock (Cine Mode)
        document.querySelectorAll('.nav-dock-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            document.querySelectorAll('.nav-dock-btn').forEach(b => {
              b.className = 'nav-dock-btn w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium text-slate-300 hover:bg-white/5 hover:text-white mac-transition';
            });
            btn.className = 'nav-dock-btn w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold bg-indigo-600 text-white shadow-md shadow-indigo-600/20 mac-transition';

            state.activeNav = btn.getAttribute('data-nav');
            state.forceShowExplorer = false;
            const headings = {
              discover: 'Explorar todo o catálogo',
              movies: 'Filmes para Streaming P2P (4K / 1080p)',
              series: 'Séries de TV e Temporadas Completas',
              continue: 'Continuar a ver',
              library: 'A Minha Biblioteca & Favoritos',
              profile: 'O Meu Perfil — Vistos & Em visualização'
            };
            el.catalogSectionHeading.textContent = headings[state.activeNav] || 'Catálogo';
            renderAllSections();
            document.getElementById('mainCatalogViewport').scrollTo({ top: 0, behavior: 'smooth' });
          });
        });

        document.querySelectorAll('.profile-tab-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            state.profileTab = btn.getAttribute('data-profile-tab') || 'all';
            renderCatalogGrid();
          });
        });

        const toggleThemeBtn = document.getElementById('toggleThemeBtn');
        if (toggleThemeBtn && typeof window.toggleEditorialTheme === 'function') {
          toggleThemeBtn.addEventListener('click', () => window.toggleEditorialTheme());
        }

        el.brandHomeBtn.addEventListener('click', () => {
          state.forceShowExplorer = false;
          const firstDock = document.querySelector('[data-nav="discover"]');
          if (firstDock) firstDock.click();
        });

        // Genre Filter Pills
        document.querySelectorAll('.genre-pill').forEach(btn => {
          btn.addEventListener('click', () => {
            state.activeGenre = btn.getAttribute('data-genre');
            delete catFilters().theme;
            catRefresh();
          });
        });

        // Global Spotlight Search + Direct Magnet detection (Filters BOTH Cine & IPTV)
        el.globalSearchInput.addEventListener('input', () => {
          const val = el.globalSearchInput.value;
          el.clearSearchBtn.classList.toggle('hidden', val === '');

          // If user pasted a magnet:? link directly into the search bar, open it!
          if (val.trim().startsWith('magnet:?')) {
            el.directMagnetTextarea.value = val.trim();
            el.magnetModal.classList.remove('hidden');
            return;
          }

          state.searchQuery = val;
          if (val.trim().length < 3 && state.searchCommitted) { state.searchCommitted = ''; CAT.fallbacks = []; }
          if (state.appMode === 'iptv') {
            // Debounce curto + só 60 cartões enquanto se escreve: elimina o lag no teclado
            state.iptvRenderLimit = val.trim() ? 60 : 300;
            clearTimeout(window.__msIptvSearchTimer);
            window.__msIptvSearchTimer = setTimeout(() => {
              requestAnimationFrame(() => renderIptvChannelList());
            }, 90);
          } else {
            clearTimeout(window.__msCineRenderTimer);
            window.__msCineRenderTimer = setTimeout(() => {
              const exp = document.getElementById('catalogExplorerSection');
              const expVisible = exp && !exp.classList.contains('hidden');
              if (!val.trim()) {
                if (expVisible) renderCatalogGrid();
                else renderHomeRows();
              } else if (val.trim().length >= 2) {
                renderCatalogGrid();
              }
            }, 300);
            clearTimeout(searchDebounceTimer);
            if (val.trim().length >= 2) {
              searchDebounceTimer = setTimeout(() => performLiveMetaSearch(val.trim()), 320);
            }
          }
        });

        // Ao focar a pesquisa garante canais carregados (lazy-load) e EPG de Desporto/Portugal pré-carregado
        el.globalSearchInput.addEventListener('focus', () => {
          if (typeof ensureIptvChannelsLoaded === 'function') {
            ensureIptvChannelsLoaded().then(() => {
              if (typeof prefetchSportsAndPtEpg === 'function') prefetchSportsAndPtEpg();
            });
          }
        });

        el.clearSearchBtn.addEventListener('click', () => {
          el.globalSearchInput.value = '';
          state.searchQuery = '';
          state.searchCommitted = ''; CAT.fallbacks = [];
          el.clearSearchBtn.classList.add('hidden');
          if (state.appMode === 'iptv') renderIptvChannelList();
          else { renderCatalogGrid(); renderHomeRows(); }
        });

        // Hero Banner Buttons (Quick Play, Details, Cache Preload, Library, Prev/Next)
        const hQuickBtn = document.getElementById('heroQuickPlayBtn');
        if (hQuickBtn) hQuickBtn.addEventListener('click', () => quickPlayItemDirect(state.heroItem || state.catalog[0]));

        el.heroWatchBtn.addEventListener('click', () => {
          openDetailDrawer(state.heroItem || state.catalog[0]);
        });

        const hPreloadBtn = document.getElementById('heroPreloadBtn');
        if (hPreloadBtn) hPreloadBtn.addEventListener('click', () => preloadItemToCache(state.heroItem || state.catalog[0]));

        const hPrevBtn = document.getElementById('heroPrevBtn');
        const hNextBtn = document.getElementById('heroNextBtn');
        if (hPrevBtn) {
          hPrevBtn.addEventListener('click', () => {
            const l = state.home.heroList || [];
            if (l.length < 2) return;
            state.home.heroIdx = (state.home.heroIdx - 1 + l.length) % l.length;
            setHero(l[state.home.heroIdx]);
            restartHeroTimer();
          });
        }
        if (hNextBtn) {
          hNextBtn.addEventListener('click', () => {
            const l = state.home.heroList || [];
            if (l.length < 2) return;
            state.home.heroIdx = (state.home.heroIdx + 1) % l.length;
            setHero(l[state.home.heroIdx]);
            restartHeroTimer();
          });
        }

        el.heroLibraryBtn.addEventListener('click', () => {
          const heroItem = state.heroItem || state.catalog[0];
          if (!heroItem) return;
          toggleLibraryItem(heroItem);
          const inLib = Boolean(state.libraryMap[heroItem.imdbId]);
          el.heroLibraryIcon.textContent = inLib ? '♥' : '＋';
          el.heroLibraryLabel.textContent = inLib ? 'Na Biblioteca' : 'Biblioteca';
        });

        const pruneZeroBtn = document.getElementById('pruneZeroCacheBtn');
        if (pruneZeroBtn) {
          pruneZeroBtn.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            pruneZeroBtn.disabled = true;
            const prevTxt = pruneZeroBtn.textContent;
            pruneZeroBtn.textContent = 'A limpar…';
            try {
              const app = window.macstreamApp;
              let removed = 0;
              if (app && app.engineUrl) {
                const r = await fetch(`${app.engineUrl}/cache-prune`, { method: 'POST' }).catch(() => null);
                if (r && r.ok) { const j = await r.json().catch(() => ({})); removed = j.removed || 0; }
              }
              showToast(removed > 0 ? `🧹 ${removed} entrada(s) 0% / órfã(s) limpa(s)!` : '✨ Cache já está limpa (sem 0% ou órfãos).');
              pollEpisodeCache();
              refreshCacheLabel();
            } finally {
              pruneZeroBtn.textContent = prevTxt;
              pruneZeroBtn.disabled = false;
            }
          });
        }

        const clrEpCacheBtn = document.getElementById('clearAllEpisodeCacheBtn');
        if (clrEpCacheBtn) {
          clrEpCacheBtn.addEventListener('click', async () => {
            const app = window.macstreamApp;
            if (app && app.engineUrl) await fetch(`${app.engineUrl}/clear`).catch(() => {});
            state.localCacheSim = [];
            storage.set('ms_local_cache_sim', []);
            state.engineInfo = null;
            showToast('🧹 Pasta de Cache limpa!');
            pollEpisodeCache();
            refreshCacheLabel();
            renderContinueWatchingRow();
          });
        }

        const exitPolSel = document.getElementById('cacheExitPolicySelect');
        if (exitPolSel) {
          exitPolSel.value = state.cacheExitPolicy || 'continue';
          exitPolSel.addEventListener('change', () => {
            state.cacheExitPolicy = exitPolSel.value;
            localStorage.setItem('ms_cache_exit_policy', state.cacheExitPolicy);
            showToast(state.cacheExitPolicy === 'pause' ? 'Ao sair do player: Pausa download (60 FPS no menu)' : 'Ao sair do player: Continua download até 100%');
          });
        }

        // Clear History
        el.clearHistoryBtn.addEventListener('click', async () => {
          state.watchProgressMap = {};
          await CineDB.clearStore('watch_progress');
          renderAllSections();
          showToast('Histórico de visualização limpo.');
        });

        // Sync Catalog Button
        el.syncCatalogBtn.addEventListener('click', () => {
          syncCatalogFromApis(true);
        });

        // Detail Drawer Actions
        el.closeDetailModalBtn.addEventListener('click', () => {
          el.detailModal.classList.add('hidden');
        });


        document.getElementById('detailQuickPlayBtn').addEventListener('click', quickPlaySelected);
        const dpCacheBtn = document.getElementById('detailPreloadCacheBtn');
        if (dpCacheBtn) {
          dpCacheBtn.addEventListener('click', () => {
            if (state.selectedItem) preloadItemToCache(state.selectedItem, state.selectedSeason, state.selectedEpisode);
          });
        }
        el.detailResumeBtn.addEventListener('click', () => {
          if (!state.selectedItem) return;
          const key = getProgressKey(state.selectedItem.imdbId, state.selectedItem.type, state.selectedSeason, state.selectedEpisode);
          const prog = state.watchProgressMap[key];
          if (prog) resumeSavedProgressItem(prog);
        });

        el.detailToggleLibraryBtn.addEventListener('click', () => {
          if (state.selectedItem) {
            toggleLibraryItem(state.selectedItem);
            updateDetailButtonsState();
            renderCatalogGrid();
          }
        });

        el.detailMarkWatchedBtn.addEventListener('click', async () => {
          const item = state.selectedItem;
          if (!item) return;

          if (item.type === 'series') {
            const map = state.episodesCache[item.imdbId] || (typeof getSeriesEpisodesMap === 'function' ? await getSeriesEpisodesMap(item) : null);
            const isFull = typeof isSeriesFullyWatched === 'function' && isSeriesFullyWatched(item.imdbId, map);
            const targetVal = !isFull;

            if (map) {
              const seasons = Object.keys(map).map(Number).filter(s => s > 0);
              for (const s of seasons) {
                const eps = map[s] || [];
                for (const ep of eps) {
                  setEpisodeWatched(item, ep, targetVal, true);
                }
              }
            } else {
              const key = getProgressKey(item.imdbId, 'series', state.selectedSeason, state.selectedEpisode);
              setEpisodeWatched(item, { season: state.selectedSeason, episode: state.selectedEpisode }, targetVal, true);
            }

            if (targetVal) {
              Object.values(state.watchProgressMap).forEach(r => {
                if (r && r.imdbId === item.imdbId) r.dismissed = true;
              });
            }

            syncUserStateToDisk();
            updateDetailButtonsState();
            renderSeasonTabsAndEpisodes();
            renderAllSections();
            showToast(targetVal ? `Série "${item.title}" marcada como toda vista ✓` : `Série "${item.title}" desmarcada como vista`);
            return;
          }

          const key = getProgressKey(item.imdbId, item.type, state.selectedSeason, state.selectedEpisode);
          const current = state.watchProgressMap[key];
          const newCompleted = !(current && current.completed);

          const rec = {
            key,
            imdbId: item.imdbId,
            title: item.title,
            type: item.type,
            poster: item.poster,
            backdrop: item.backdrop,
            season: state.selectedSeason,
            episode: state.selectedEpisode,
            currentTime: newCompleted ? 3600 : 0,
            duration: 3600,
            completed: newCompleted,
            updatedAt: Date.now()
          };
          state.watchProgressMap[key] = rec;
          await CineDB.put('watch_progress', rec);
          syncUserStateToDisk();
          updateDetailButtonsState();
          renderAllSections();
          showToast(newCompleted ? 'Marcado como Visto ✓' : 'Desmarcado como Visto');
        });

        // Resolution Filter Pills inside Detail Drawer
        document.querySelectorAll('.res-filter-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            document.querySelectorAll('.res-filter-btn').forEach(b => {
              b.className = 'res-filter-btn px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[#0b0f19] text-slate-300 hover:text-white border mac-border mac-transition';
            });
            btn.className = 'res-filter-btn px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-indigo-600 text-white mac-transition';
            state.activeResFilter = btn.getAttribute('data-resfilter');
            renderScrapedStreamsList();
          });
        });
        if (el.streamsPtSubFilterBtn) {
          el.streamsPtSubFilterBtn.addEventListener('click', () => {
            state.streamsPtOnly = !state.streamsPtOnly;
            el.streamsPtSubFilterBtn.className = state.streamsPtOnly
              ? 'px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-600/90 text-white border border-emerald-400/50 mac-transition'
              : 'px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[#0b0f19] text-slate-300 hover:text-white border mac-border mac-transition';
            el.streamsPtSubFilterBtn.setAttribute('aria-pressed', state.streamsPtOnly ? 'true' : 'false');
            renderScrapedStreamsList();
          });
        }

        // Inline Magnet Link Play inside Detail Drawer
        el.inlineMagnetPlayBtn.addEventListener('click', () => {
          const mag = el.inlineMagnetInput.value.trim();
          if (!mag) {
            showToast('Cola primeiro um link magnet:?xt=urn:btih:...');
            return;
          }
          launchVideoPlayer({
            item: state.selectedItem || state.catalog[0],
            season: state.selectedSeason,
            episode: state.selectedEpisode,
            episodeTitle: 'Custom Magnet Stream',
            stream: {
              addon: 'Magnet Link P2P Sequencial',
              title: mag,
              resolution: '1080p',
              seeders: 100,
              magnetUri: mag
            },
            resumeSeconds: 0
          });
        });

        // Video Player Controls — Ao voltar ao menu principal, pausa o swarm por defeito (60 FPS na Home!) e mantém o episódio na pasta de Cache!
        el.closePlayerBtn.addEventListener('click', () => {
          if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
          saveCurrentPlaybackProgress();
          if (typeof syncUserStateToDisk === 'function') syncUserStateToDisk(true);
          const fBadge = document.getElementById('playerFastSeekBadge');
          if (fBadge) fBadge.classList.add('hidden');
          document.getElementById('playerEpisodesPanel').classList.add('hidden');
          cleanupActivePlayerSession();
          const pauseSwarm = state.cacheExitPolicy === 'continue' ? '0' : '1';
          if (window.macstreamApp) {
            try { fetch(`${window.macstreamApp.engineUrl}/pause?pauseSwarm=${pauseSwarm}`).catch(() => {}); } catch (e) {}
            if (pauseSwarm === '1') el.ecoHudLabel.textContent = 'Em pausa (Cache)';
          }
          el.playerModal.classList.add('hidden');
          restartHeroTimer();
          if (typeof updateDockCounters === 'function') updateDockCounters();
          renderAllSections();
          refreshCacheLabel();
          if (typeof pollEpisodeCache === 'function') {
            pollEpisodeCache();
            setTimeout(() => pollEpisodeCache(), 350);
          }
          if (!el.detailModal.classList.contains('hidden')) {
            updateDetailButtonsState();
            if (state.selectedItem && state.selectedItem.type === 'series') {
              renderSeasonTabsAndEpisodes();
            }
          }
        });

        el.playerPlayPauseBtn.addEventListener('click', togglePlayPause);
        el.cineVideoPlayer.addEventListener('click', togglePlayPause);

        el.cineVideoPlayer.addEventListener('play', () => {
          el.playerPlayPauseIcon.textContent = '⏸ Pausa';
        });
        el.cineVideoPlayer.addEventListener('pause', () => {
          el.playerPlayPauseIcon.textContent = '▶ Reproduzir';
          saveCurrentPlaybackProgress();
          if (typeof syncUserStateToDisk === 'function') syncUserStateToDisk(true);
        });

        el.cineVideoPlayer.addEventListener('timeupdate', onPlayerTimeUpdate);
        el.cineVideoPlayer.addEventListener('progress', updateBufferBar);

        el.playerSeekInput.addEventListener('input', () => {
          const d = pbDur();
          if (!(d > 0)) return;
          const frac = Math.max(0, Math.min(1, parseFloat(el.playerSeekInput.value) / 1000));
          const t = frac * d;
          state.seeking = true;
          state.seekPreviewTime = t;
          el.playerCurrentTime.textContent = formatTime(t);
          document.getElementById('playerPlayedBar').style.width = (frac * 100) + '%';
        });
        el.playerSeekInput.addEventListener('change', () => {
          const d = pbDur();
          const frac = Math.max(0, Math.min(1, parseFloat(el.playerSeekInput.value) / 1000));
          state.seeking = false;
          state.seekPreviewTime = null;
          if (d > 0) pbSeek(frac * d);
        });

        el.playerRewindBtn.addEventListener('click', () => seekRelative(-10));
        el.playerForwardBtn.addEventListener('click', () => seekRelative(10));

        el.playerMuteBtn.addEventListener('click', () => {
          el.cineVideoPlayer.muted = !el.cineVideoPlayer.muted;
          el.playerMuteBtn.textContent = el.cineVideoPlayer.muted ? '🔇' : '🔊';
        });

        el.playerVolumeSlider.addEventListener('input', () => {
          el.cineVideoPlayer.volume = parseFloat(el.playerVolumeSlider.value);
          el.cineVideoPlayer.muted = el.cineVideoPlayer.volume === 0;
          el.playerMuteBtn.textContent = el.cineVideoPlayer.muted ? '🔇' : '🔊';
        });

        // Bind Pure P2P Mode Switcher Pills (Local P2P :8888 vs Browser WebRTC)
        document.querySelectorAll('.play-mode-pill').forEach(btn => {
          btn.addEventListener('click', () => {
            const mode = btn.getAttribute('data-playmode');
            const curSec = pbCur() || 0;
            switchPlayerEngineMode(mode, curSec);
          });
        });

        // Ajuda quando uma fonte não arranca
        el.helpTryWebtorrentBtn.addEventListener('click', () => {
          switchPlayerEngineMode('webtorrent', el.cineVideoPlayer.currentTime || (state.playingContext && state.playingContext.resumeSeconds) || 0);
        });
        el.helpRetryStremioBtn.addEventListener('click', () => {
          switchPlayerEngineMode('stremio', el.cineVideoPlayer.currentTime || 0);
        });
        el.helpOpenSettingsBtn.addEventListener('click', () => {
          el.tmdbApiKeyInput.value = state.tmdbApiKey;
          if (el.subdlApiKeyInput) el.subdlApiKeyInput.value = state.subdlApiKey || '';
          renderAddonsList();
          if (typeof refreshAutoBackupsList === 'function') refreshAutoBackupsList();
          el.settingsModal.classList.remove('hidden');
        });

        // Episódio anterior / seguinte
        el.playerPrevEpBtn.addEventListener('click', () => jumpToEpisode(-1));
        el.playerNextEpBtn.addEventListener('click', () => jumpToEpisode(1));

        el.playNextEpisodeNowBtn.addEventListener('click', () => jumpToEpisode(1));
        el.dismissUpNextBtn.addEventListener('click', () => {
          clearInterval(state.upNextTimer);
          el.upNextEpisodeCard.classList.add('hidden');
        });

        // Subtitles Selector & Drag-and-Drop .SRT/.VTT
        el.subtitleTrackSelect.addEventListener('change', () => {
          applySelectedSubtitleTrack(el.subtitleTrackSelect.value);
          showPlayerOsd(`Legendas: ${el.subtitleTrackSelect.options[el.subtitleTrackSelect.selectedIndex].text}`);
          const selEntry = (state.subtitleTracks || []).find(t => t.code === el.subtitleTrackSelect.value);
          if (selEntry && !selEntry.fromHashMatch && !selEntry._autoSynced && state.engineInfo && state.engineInfo.infoHash && typeof calibrateActiveSubtitleNow === 'function') {
            selEntry._autoSynced = true;
            setTimeout(() => calibrateActiveSubtitleNow({ allowSwitch: false }), 400);
          }
        });

        const autoCalBtn = document.getElementById('subAutoCalibrateBtn');
        if (autoCalBtn) autoCalBtn.addEventListener('click', () => calibrateActiveSubtitleNow({ allowSwitch: true }));
        const autoOpenBtn = document.getElementById('subAutoSyncOnOpenBtn');
        if (autoOpenBtn) {
          const refreshAutoOpenBtn = () => {
            const on = lsGet('macstream_sub_autosync', false) === true;
            autoOpenBtn.textContent = on ? 'Ao abrir: ON' : 'Ao abrir: OFF';
            autoOpenBtn.classList.toggle('bg-emerald-500/20', on);
            autoOpenBtn.classList.toggle('text-emerald-200', on);
            autoOpenBtn.classList.toggle('border-emerald-500/35', on);
          };
          refreshAutoOpenBtn();
          autoOpenBtn.addEventListener('click', () => {
            const next = !(lsGet('macstream_sub_autosync', false) === true);
            lsSet('macstream_sub_autosync', next);
            refreshAutoOpenBtn();
            showPlayerOsd(next ? '⚡ Auto-Sync ao abrir ativado' : 'Auto-Sync ao abrir desativado');
          });
        }
        document.getElementById('subDelayMinusBtn').addEventListener('click', () => adjustSubtitleOffset(-0.5));
        document.getElementById('subDelayPlusBtn').addEventListener('click', () => adjustSubtitleOffset(0.5));
        const speedBtn = document.getElementById('playerSpeedBtn');
        if (speedBtn) {
          const speeds = [1, 1.25, 1.5, 2];
          speedBtn.addEventListener('click', () => {
            const v = el.cineVideoPlayer;
            if (!v) return;
            const cur = v.playbackRate || 1;
            const next = speeds[(speeds.indexOf(cur) + 1) % speeds.length] || 1;
            v.playbackRate = next;
            speedBtn.textContent = `${next.toFixed(next % 1 === 0 ? 1 : 2)}x`;
            if (typeof updateVideoProgressUI === 'function') updateVideoProgressUI();
            showPlayerOsd(`Velocidade: ${speedBtn.textContent}`);
          });
        }
        el.customSrtFileInput.addEventListener('change', (ev) => {
          const f = ev.target.files && ev.target.files[0];
          if (f) loadCustomSubtitleFile(f);
        });

        el.videoDropZone.addEventListener('dragover', (ev) => {
          ev.preventDefault();
        });
        el.videoDropZone.addEventListener('drop', (ev) => {
          ev.preventDefault();
          const f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
          if (f && /\.(srt|vtt)$/i.test(f.name)) {
            loadCustomSubtitleFile(f);
          } else if (f && /\.torrent$/i.test(f.name)) {
            if (window.macstreamApp) launchTorrentFile(f); else startPureBrowserWebTorrent(f, 0);
          }
        });

        el.playerPipBtn.addEventListener('click', async () => {
          try {
            if (document.pictureInPictureElement) await document.exitPictureInPicture();
            else if (el.cineVideoPlayer.requestPictureInPicture) await el.cineVideoPlayer.requestPictureInPicture();
          } catch (e) {}
        });

        el.playerFullscreenBtn.addEventListener('click', togglePlayerFullscreen);

        // Header More Actions Dropdown (···)
        const moreActionsBtn = document.getElementById('headerMoreActionsBtn');
        const moreActionsDropdown = document.getElementById('headerMoreActionsDropdown');
        if (moreActionsBtn && moreActionsDropdown) {
          moreActionsBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            moreActionsDropdown.classList.toggle('hidden');
          });
          moreActionsDropdown.addEventListener('click', (e) => {
            if (e.target.closest('button')) {
              moreActionsDropdown.classList.add('hidden');
            }
          });
          document.addEventListener('click', (e) => {
            if (!moreActionsBtn.contains(e.target) && !moreActionsDropdown.contains(e.target)) {
              moreActionsDropdown.classList.add('hidden');
            }
          });
        }

        // Direct Magnet Modal
        el.openMagnetModalBtn.addEventListener('click', () => {
          if (moreActionsDropdown) moreActionsDropdown.classList.add('hidden');
          el.magnetModal.classList.remove('hidden');
        });
        el.closeMagnetModalBtn.addEventListener('click', () => {
          el.magnetModal.classList.add('hidden');
        });
        el.fillSampleMagnetBtn.addEventListener('click', () => {
          el.directMagnetTextarea.value = VERIFIED_TEST_MAGNET;
          showToast('Magnet Link WebTorrent oficial carregado!');
        });
        el.startDirectMagnetBtn.addEventListener('click', () => {
          const raw = el.directMagnetTextarea.value.trim();
          if (!raw) {
            showToast('Cola um Magnet Link ou escolhe o teste P2P.');
            return;
          }
          el.magnetModal.classList.add('hidden');
          launchVideoPlayer({
            item: {
              imdbId: 'custom-magnet-' + hashStr(raw),
              type: 'movie',
              title: 'Stream Magnet P2P Sequencial',
              poster: localPosterSvg('Magnet P2P', 400, 600),
              backdrop: localPosterSvg('WebTorrent P2P', 1280, 720)
            },
            season: 1,
            episode: 1,
            stream: {
              addon: 'WebTorrent Magnet',
              title: raw,
              resolution: '1080p',
              seeders: 215,
              magnetUri: raw,
              isWebRtcNative: raw === VERIFIED_TEST_MAGNET,
              directUrl: (/^https?:\/\//i.test(raw) && !/\.torrent(\?|$)/i.test(raw)) ? raw : '',
              infoHash: ((raw.match(/btih:([a-fA-F0-9]{40})/) || [])[1] || '')
            },
            resumeSeconds: 0
          });
        });

        // .torrent local: com a app usa o motor interno (envia o ficheiro em base64); no browser usa o WebTorrent
        async function launchTorrentFile(f) {
          el.magnetModal.classList.add('hidden');
          let torrentB64 = '';
          if (window.macstreamApp) {
            try {
              const u8 = new Uint8Array(await f.arrayBuffer());
              let bin = ''; for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
              torrentB64 = btoa(bin);
            } catch (e) { showToast('Não consegui ler o ficheiro .torrent.'); return; }
          }
          launchVideoPlayer({
            item: {
              imdbId: 'torrent-file-' + hashStr(f.name + f.size),
              type: 'movie',
              title: f.name.replace(/\.torrent$/i, ''),
              poster: localPosterSvg('Torrent', 400, 600)
            },
            season: 1,
            episode: 1,
            stream: {
              addon: 'Ficheiro .Torrent Local',
              title: f.name,
              resolution: '1080p',
              seeders: 120,
              magnetUri: torrentB64 ? '' : f,
              torrentB64,
              isWebRtcNative: !torrentB64
            },
            resumeSeconds: 0
          });
        }
        el.torrentFileInput.addEventListener('change', (ev) => {
          const f = ev.target.files && ev.target.files[0];
          if (f) launchTorrentFile(f);
        });

        // Settings & TMDB Modal
        async function refreshICloudBackupStatus() {
          if (!el.icloudBackupStatusLabel) return;
          if (!window.macstreamApp || typeof window.macstreamApp.icloudBackupInfo !== 'function') {
            el.icloudBackupStatusLabel.textContent = 'Disponível apenas na app Desktop';
            return;
          }
          try {
            const info = await window.macstreamApp.icloudBackupInfo();
            if (!info || !info.dir) {
              el.icloudBackupStatusLabel.textContent = 'Pasta iCloud Drive não detetada — escolhe uma pasta manualmente.';
              return;
            }
            const tag = info.isICloud ? '☁️ iCloud Drive ativo' : '📁 Pasta personalizada';
            if (info.latestFile && info.latestMtime) {
              const dt = new Date(info.latestMtime).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' });
              el.icloudBackupStatusLabel.textContent = `${tag} • Último backup: ${dt}`;
            } else {
              el.icloudBackupStatusLabel.textContent = `${tag} • Ainda sem backups nesta pasta`;
            }
            el.icloudBackupStatusLabel.title = info.dir;
          } catch (_) {
            el.icloudBackupStatusLabel.textContent = 'Não foi possível verificar o backup na cloud.';
          }
        }

  return { refreshICloudBackupStatus };
}
