      // =======================================================================
      // 15. INITIALIZATION
      // =======================================================================
      async function init() {
        await CineDB.init();

        // Hydrate Saved Watch Progress & Library from IndexedDB in parallel
        const [savedProgress, savedLibrary] = await Promise.all([
          CineDB.getAll('watch_progress'),
          CineDB.getAll('library')
        ]);
        savedProgress.forEach(p => {
          if (p && p.key) state.watchProgressMap[p.key] = p;
        });

        try {
          const lp = JSON.parse(localStorage.getItem('ms_lastpos') || 'null');
          if (lp && lp.key && typeof lp.currentTime === 'number') {
            let r = state.watchProgressMap[lp.key];
            if (r) {
              if (lp.updatedAt > (r.updatedAt || 0) && !r.completed) {
                r.currentTime = lp.currentTime;
                if (lp.duration) r.duration = lp.duration;
                r.updatedAt = lp.updatedAt;
                CineDB.put('watch_progress', r);
              }
            } else if (lp.item && !lp.completed) {
              r = {
                key: lp.key,
                imdbId: lp.item.imdbId,
                title: lp.item.title,
                type: lp.item.type,
                poster: lp.item.poster,
                backdrop: lp.item.backdrop,
                season: lp.season || 1,
                episode: lp.episode || 1,
                episodeTitle: '',
                currentTime: lp.currentTime,
                duration: lp.duration || 0,
                completed: false,
                updatedAt: lp.updatedAt || Date.now(),
                streamTitle: lp.stream ? lp.stream.title : '',
                streamResolution: lp.stream ? lp.stream.resolution : '',
                streamDirect: Boolean(lp.stream && lp.stream.directUrl),
                magnetUri: lp.stream ? lp.stream.magnetUri : '',
                infoHash: lp.stream ? lp.stream.infoHash : '',
                fileIdx: lp.stream ? lp.stream.fileIdx : undefined
              };
              state.watchProgressMap[lp.key] = r;
              CineDB.put('watch_progress', r);
            }
          }
          localStorage.removeItem('ms_lastpos');
        } catch (e) { console.warn('[events-init] migração ms_lastpos falhou:', e && e.message ? e.message : e); }

        savedLibrary.forEach(item => {
          if (item && item.imdbId) state.libraryMap[item.imdbId] = item;
        });

        // Lazy-load dos canais IPTV: só carrega do IndexedDB ao entrar no modo TV Direto (poupa RAM no modo Cine)
        state.iptvChannelsLoaded = false;
        if (state.appMode === 'iptv' && typeof ensureIptvChannelsLoaded === 'function') {
          await ensureIptvChannelsLoaded();
        } else {
          if (state.xtreamConfig.server && el.headerSubStatus) {
            el.headerSubStatus.textContent = `${state.xtreamConfig.profileName || 'Xtream'} • Cine & IPTV`;
          }
          updateIptvCounts();
        }

        if (window.macstreamApp) {
          const pills = document.querySelector('.play-mode-pill').parentElement;
          const wtPill = pills && pills.querySelector('[data-playmode="webtorrent"]');
          if (wtPill) wtPill.classList.add('hidden');
          const helpWtBtn = document.getElementById('helpTryWebtorrentBtn');
          if (helpWtBtn) helpWtBtn.classList.add('hidden');
          const enginePill = document.createElement('button');
          enginePill.type = 'button';
          enginePill.setAttribute('data-playmode', 'engine');
          enginePill.className = 'play-mode-pill px-3 py-1 rounded-lg text-[11px] font-medium ms-text-ink-2 hover:text-white mac-transition shrink-0';
          enginePill.title = 'Motor P2P interno da app (TCP/UDP/DHT) — não precisa do Stremio';
          enginePill.textContent = '⚡ Motor da App';
          pills.insertBefore(enginePill, pills.firstChild);
          document.getElementById('helpCompatBtn').classList.remove('hidden');
          document.getElementById('helpCompatBtn').addEventListener('click', () => {
            switchPlayerEngineMode('compat', pbCur() || 0);
          });
        }
        bindEvents();
        renderAllSections();
        hydrateUserStateFromDisk().then((hydrated) => {
          if (hydrated) {
            renderAllSections();
            if (typeof pollEpisodeCache === 'function') pollEpisodeCache();
            syncUserStateToDisk(true);
          }
        }).catch(() => {});
        // Garantir que a cache em disco é sincronizada imediatamente no arranque (com retry rápido de 1s se o motor ainda estiver a abrir)
        if (typeof pollEpisodeCache === 'function') {
          let bootRetries = 0;
          const guardedPoll = (force = false) => {
            if (document.hidden) return;
            if (el.playerModal && !el.playerModal.classList.contains('hidden')) return;
            const hasActiveDl = Array.isArray(state.episodeCacheItems) && state.episodeCacheItems.some(x => x && (x.downloadSpeed || 0) > 1024 && (x.progress || 0) < 1);
            if (!force && state.appMode === 'iptv' && !hasActiveDl) return;
            pollEpisodeCache().then(() => {
              if (window.__msBootAutoResumed || state.cacheExitPolicy !== 'continue') return;
              const E = window.macstreamApp && window.macstreamApp.engineUrl;
              const items = Array.isArray(state.episodeCacheItems) ? state.episodeCacheItems : [];
              if (!E || !items.length) return;
              window.__msBootAutoResumed = true;
              const cutoff = Date.now() - 24 * 60 * 60 * 1000;
              const recentPartial = items
                .filter(it => it && !it.completed && !it.activeInSwarm && it.magnet && Number(it.progress || 0) > 0.01 && (it.updatedAt || 0) >= cutoff)
                .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
              if (recentPartial && recentPartial.infoHash) {
                fetch(`${E}/resume-download?hash=${encodeURIComponent(recentPartial.infoHash)}&fileIdx=${recentPartial.fileIdx || 0}`).catch(() => {});
              }
            }).catch(() => {});
          };
          guardedPoll(true);
          const bootTimer = setInterval(() => {
            bootRetries++;
            if (bootRetries >= 12 || (Array.isArray(state.episodeCacheItems) && state.episodeCacheItems.length > 0)) {
              clearInterval(bootTimer);
              return;
            }
            guardedPoll(true);
          }, 300);
          clearInterval(window.__msEpisodeCacheInterval);
          window.__msEpisodeCacheInterval = setInterval(() => {
            if (document.hidden || (state.appMode === 'iptv' && !state.playingContext)) return;
            guardedPoll();
          }, 8000);
          document.addEventListener('visibilitychange', () => {
            if (!document.hidden && (state.appMode !== 'iptv' || state.playingContext)) {
              guardedPoll();
            }
          });
          state.isOffline = (typeof navigator !== 'undefined' && navigator.onLine === false);
          window.addEventListener('offline', () => {
            state.isOffline = true;
            if (typeof showToast === 'function') showToast('📡 Sem ligação à Internet — conteúdo em cache continua disponível');
          });
          window.addEventListener('online', () => {
            if (!state.isOffline) return;
            state.isOffline = false;
            if (typeof showToast === 'function') showToast('🟢 Ligação à Internet restaurada');
            if (state.appMode !== 'iptv' || state.playingContext) {
              guardedPoll();
            }
          });
          window.addEventListener('beforeunload', () => {
            clearInterval(bootTimer);
            clearInterval(window.__msEpisodeCacheInterval);
            clearInterval(window.__msEpgPrefetchInterval);
            clearInterval(state.telemetryTimer);
            clearInterval(state.progressSaveTimer);
            clearInterval(state.upNextTimer);
            if (window.__msIptvResumeTimer) { clearTimeout(window.__msIptvResumeTimer); window.__msIptvResumeTimer = null; }
            if (state.home && state.home.heroTimer) clearInterval(state.home.heroTimer);
            if (typeof stopIptvWatchdogLoop === 'function') { try { stopIptvWatchdogLoop(); } catch (e) { console.warn('[events-init] stopIptvWatchdogLoop em beforeunload falhou:', e && e.message ? e.message : e); } }
            try {
              if (state.playingContext && typeof saveCurrentPlaybackProgress === 'function') saveCurrentPlaybackProgress();
              const E = window.macstreamApp && window.macstreamApp.engineUrl;
              if (!state.privateMode && window.macstreamApp && typeof window.macstreamApp.saveUserStateSync === 'function' && typeof buildLocalUserStatePayload === 'function') {
                try { window.macstreamApp.saveUserStateSync(JSON.stringify(buildLocalUserStatePayload(false))); } catch (e) { console.warn('[events-init] saveUserStateSync em beforeunload falhou:', e && e.message ? e.message : e); }
              }
              if (E && navigator.sendBeacon) {
                if (!state.privateMode && state.watchProgressMap) {
                  navigator.sendBeacon(`${E}/user-state`, new Blob([JSON.stringify({ watchProgressMap: state.watchProgressMap })], { type: 'application/json' }));
                }
                navigator.sendBeacon(`${E}/iptv-close?screen=1`);
                navigator.sendBeacon(`${E}/iptv-close?screen=2`);
              }
            } catch (e) { console.warn('[events-init] cleanup beforeunload falhou:', e && e.message ? e.message : e); }
          });
        }
        syncCatalogFromApis(false);
        if (state.appMode === 'iptv') startIptvWatchdogLoop();
        if (window.macstreamApp && window.macstreamApp.isApp && !state.privateMode) {
          setTimeout(() => checkForAppUpdates(false), 6000);
        }
      }

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
      } else {
        init();
      }

      if (window.macstreamApp && typeof window.macstreamApp.onEngineStatus === 'function') {
        window.macstreamApp.onEngineStatus((st) => {
          if (!st) return;
          if (st.status === 'restarting') showToast(`Motor P2P reiniciado automaticamente (tentativa ${st.attempt})...`);
          else if (st.status === 'restarted') {
            showToast('Motor P2P recuperado — a sincronizar cache…');
            if (typeof pollEpisodeCache === 'function') pollEpisodeCache();
            if (typeof refreshCacheLabel === 'function') refreshCacheLabel();
          }
          else if (st.status === 'failed') showToast('Motor P2P parou após várias falhas — reinicia o MacStream.');
        });
      }
      if (window.macstreamApp && typeof window.macstreamApp.onPowerState === 'function') {
        window.macstreamApp.onPowerState((ev) => {
          if (!ev || ev.event !== 'resume') return;
          const offlineNow = (typeof navigator !== 'undefined' && navigator.onLine === false);
          state.isOffline = offlineNow;
          if (!offlineNow && !document.hidden && (state.appMode !== 'iptv' || state.playingContext) && typeof pollEpisodeCache === 'function') {
            try { pollEpisodeCache(); } catch (e) { console.warn('[power] erro ao sincronizar cache após resume:', e && e.message ? e.message : e); }
          }
          if (!offlineNow && !document.hidden && state.appMode === 'iptv' && state.iptvCurrentChannelId && typeof playIptvChannelById === 'function') {
            const iptvVid = el && (el.iptvPrimaryVideo || el.iptvVideoPlayer);
            if (iptvVid && iptvVid.paused === false && iptvVid.readyState < 3) {
              const resumeChId = state.iptvCurrentChannelId;
              if (window.__msIptvResumeTimer) {
                clearTimeout(window.__msIptvResumeTimer);
                window.__msIptvResumeTimer = null;
              }
              window.__msIptvResumeTimer = setTimeout(() => {
                window.__msIptvResumeTimer = null;
                try {
                  if (!state.isOffline && state.appMode === 'iptv' && state.iptvCurrentChannelId === resumeChId && iptvVid.paused === false && iptvVid.readyState < 3) {
                    playIptvChannelById(resumeChId, { isFailover: true });
                  }
                } catch (e) { console.warn('[power] erro ao revalidar IPTV após resume:', e && e.message ? e.message : e); }
              }, 800);
            }
          }
        });
      }
      if (el && el.cineVideoPlayer && !el.cineVideoPlayer.dataset.progFlushBound) {
        el.cineVideoPlayer.dataset.progFlushBound = '1';
        el.cineVideoPlayer.addEventListener('pause', () => { if (typeof saveCurrentPlaybackProgress === 'function') saveCurrentPlaybackProgress(); });
        el.cineVideoPlayer.addEventListener('seeked', () => { if (typeof saveCurrentPlaybackProgress === 'function') saveCurrentPlaybackProgress(); });
      }
