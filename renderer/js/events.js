'use strict';
      // =======================================================================
      function showPlayerOsd(text) {
        el.playerCenterOsd.textContent = text;
        el.playerCenterOsd.classList.remove('hidden');
        clearTimeout(showPlayerOsd._t);
        showPlayerOsd._t = setTimeout(() => {
          el.playerCenterOsd.classList.add('hidden');
        }, 1100);
      }

      function togglePlayPause() {
        const epPanel = document.getElementById('playerEpisodesPanel');
        if (epPanel && !epPanel.classList.contains('hidden')) {
          epPanel.classList.add('hidden');
          return;
        }
        const v = el.cineVideoPlayer;
        if (v.paused) {
          v.play().catch(() => {});
          showPlayerOsd('▶ Reproduzir');
        } else {
          v.pause();
          showPlayerOsd('⏸ Pausa');
        }
      }

      function seekRelative(deltaSeconds) {
        const d = pbDur();
        const base = (state.seekAcc != null) ? state.seekAcc : pbCur();
        const t = Math.max(0, d > 0 ? Math.min(d - 0.5, base + deltaSeconds) : (base + deltaSeconds));
        state.seekAcc = t;
        state.seekTarget = t;
        state.seekLockUntil = Date.now() + 2800;
        el.playerCurrentTime.textContent = formatTime(t);
        if (d > 0) {
          const frac = Math.max(0, Math.min(1, t / d));
          el.playerSeekInput.value = String(Math.round(frac * 1000));
          document.getElementById('playerPlayedBar').style.width = (frac * 100) + '%';
        }
        clearTimeout(state.seekTimer);
        const v = el.cineVideoPlayer;
        let inBuffer = false;
        if (!state.compat) {
          try {
            for (let i = 0; i < v.buffered.length; i++) {
              if (t >= v.buffered.start(i) - 0.15 && t <= v.buffered.end(i) - 0.15) { inBuffer = true; break; }
            }
          } catch (e) { console.warn('[events] verificar intervalo buffered falhou:', e && e.message ? e.message : e); }
        }
        if (inBuffer) {
          state.seekAcc = null;
          pbSeek(t);
        } else {
          // vários toques seguidos acumulam o alvo e só o último dispara o salto / conversão
          state.seekTimer = setTimeout(() => {
            const x = state.seekAcc;
            state.seekAcc = null;
            if (x != null) {
              if (state.compat && typeof fastCompatSeek === 'function') fastCompatSeek(x);
              else pbSeek(x);
            }
          }, state.compat ? 260 : 140);
        }
        showPlayerOsd(deltaSeconds > 0 ? `⏩ +${deltaSeconds}s (${formatTime(t)})` : `⏪ ${deltaSeconds}s (${formatTime(t)})`);
      }

      function togglePlayerFullscreen() {
        if (!document.fullscreenElement && !document.webkitFullscreenElement) {
          if (el.playerModal.requestFullscreen) el.playerModal.requestFullscreen().catch(() => {});
          else if (el.playerModal.webkitRequestFullscreen) el.playerModal.webkitRequestFullscreen();
          showPlayerOsd('⛶ Ecrã Inteiro');
        } else {
          if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
          else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
          showPlayerOsd('⛶ Sair de Ecrã Inteiro');
        }
      }

      // =======================================================================
      // 14. EVENT LISTENERS & INTERACTION BINDINGS
      // =======================================================================
      function bindEvents() {
        // Hybrid Mode Switcher (Cine Stremio <-> TV Direto IPTV)
        el.switchModeCineBtn.addEventListener('click', () => setAppMode('cine'));
        el.switchModeIptvBtn.addEventListener('click', () => setAppMode('iptv'));
        el.dockJumpToLiveTvBtn.addEventListener('click', () => setAppMode('iptv'));

        if (el.toggleIptvSidebarBtn) {
          el.toggleIptvSidebarBtn.addEventListener('click', () => {
            const gBtn = document.getElementById('iptvTabGroupsBtn');
            if (gBtn) gBtn.click();
          });
        }
        // Pílulas rápidas estilo Android TV no Cine (ligadas diretamente aos botões da sidebar)
        const syncCinePills = (activeNav) => {
          document.querySelectorAll('[data-cine-pill]').forEach(p => {
            const isAct = p.getAttribute('data-cine-pill') === activeNav;
            p.classList.toggle('active', isAct);
            p.classList.toggle('active', isAct);
          });
        };
        document.querySelectorAll('[data-cine-pill]').forEach(pill => {
          pill.addEventListener('click', () => {
            const targetNav = pill.getAttribute('data-cine-pill');
            const dockBtn = document.querySelector(`.nav-dock-btn[data-nav="${targetNav}"]`);
            if (dockBtn) dockBtn.click();
            syncCinePills(targetNav);
          });
        });
        syncCinePills('discover');
        const iptvOpenConfigBtn = document.getElementById('iptvOpenConfigBtn');
        if (iptvOpenConfigBtn && el.openXtreamModalBtn) {
          iptvOpenConfigBtn.addEventListener('click', () => {
            const pop = iptvOpenConfigBtn.closest('details');
            if (pop) pop.removeAttribute('open');
            el.openXtreamModalBtn.click();
          });
        }
        const toggleAdvFiltersBtn = document.getElementById('toggleAdvancedFiltersBtn');
        const advFiltersDrawer = document.getElementById('advancedFiltersDrawer');
        if (toggleAdvFiltersBtn && advFiltersDrawer) {
          toggleAdvFiltersBtn.addEventListener('click', () => {
            advFiltersDrawer.classList.toggle('hidden');
            toggleAdvFiltersBtn.classList.toggle('active', !advFiltersDrawer.classList.contains('hidden'));
          });
        }

        const iptvHeaderFoldersBtn = document.getElementById('iptvHeaderFoldersTrigger');
        if (iptvHeaderFoldersBtn) {
          iptvHeaderFoldersBtn.addEventListener('click', () => el.toggleIptvSidebarBtn.click());
        }

        // Pílulas rápidas estilo Android TV (🇵🇹 Portugal | ⚽ Desporto | ★ Favoritos | 📂 Países)
        const tabPtBtn = document.getElementById('iptvTabPortugalBtn');
        const tabSportsBtn = document.getElementById('iptvTabSportsBtn');
        const tabFavsBtn = document.getElementById('iptvTabFavsBtn');
        const tabGroupsBtn = document.getElementById('iptvTabGroupsBtn');
        const sportsCountryBar = document.getElementById('iptvSportsCountryBar');
        window.__msSyncIptvTabPills = () => {
          const t = state.iptvNavTab || 'pt';
          if (tabPtBtn) tabPtBtn.classList.toggle('active', t === 'pt');
          if (tabSportsBtn) tabSportsBtn.classList.toggle('active', t === 'sports');
          if (tabFavsBtn) tabFavsBtn.classList.toggle('active', t === 'favs');
          if (tabGroupsBtn) tabGroupsBtn.classList.toggle('active', t === 'groups');
          if (sportsCountryBar) sportsCountryBar.classList.toggle('hidden', t !== 'sports');
        };
        if (tabSportsBtn) {
          tabSportsBtn.addEventListener('click', () => {
            state.iptvNavTab = 'sports';
            state.iptvActivePortal = 'ALL';
            state.iptvSelectedCategory = 'ALL';
            state.iptvSportsCountry = state.iptvSportsCountry || 'ALL';
            window.__msSyncIptvTabPills();
            renderIptvChannelList();
            if (typeof prefetchSportsAndPtEpg === 'function') prefetchSportsAndPtEpg();
          });
        }
        document.querySelectorAll('[data-sports-country]').forEach(btn => {
          btn.addEventListener('click', () => {
            state.iptvSportsCountry = btn.getAttribute('data-sports-country') || 'ALL';
            document.querySelectorAll('[data-sports-country]').forEach(b => {
              const act = b.getAttribute('data-sports-country') === state.iptvSportsCountry;
              b.classList.toggle('active', act);
            });
            renderIptvChannelList();
          });
        });
        if (tabPtBtn) {
          tabPtBtn.addEventListener('click', () => {
            state.iptvNavTab = 'pt';
            state.iptvActivePortal = 'PT';
            state._iptvUserPickedCat = false;
            state.iptvSelectedCategory = 'ALL';
            populateIptvCategories();
            window.__msSyncIptvTabPills();
            renderIptvChannelList();
          });
        }
        if (tabFavsBtn) {
          tabFavsBtn.addEventListener('click', () => {
            state.iptvNavTab = 'favs';
            state.iptvActivePortal = 'ALL';
            state.iptvSelectedCategory = 'FAVS';
            el.iptvCategorySelect.value = 'FAVS';
            window.__msSyncIptvTabPills();
            renderIptvChannelList();
          });
        }
        if (tabGroupsBtn) {
          tabGroupsBtn.addEventListener('click', () => {
            state.iptvNavTab = 'groups';
            state.iptvActivePortal = 'ALL';
            state.iptvSelectedCategory = 'ALL';
            window.__msSyncIptvTabPills();
            renderIptvChannelList();
          });
        }

        // HUD Personalizado Swiss Cinema para IPTV (substitui barra nativa do Chromium)
        (() => {
          const v = el.iptvPrimaryVideo;
          const stage = document.getElementById('iptvPrimaryStageBox');
          const hud = document.getElementById('iptvCustomHud');
          const ppBtn = document.getElementById('iptvHudPlayPauseBtn');
          const muteBtn = document.getElementById('iptvHudMuteBtn');
          const volSlider = document.getElementById('iptvHudVolumeSlider');
          const fsBtn = document.getElementById('iptvHudFullscreenBtn');
          if (!v || !hud) return;

          try {
            const savedVol = parseFloat(localStorage.getItem('ms_iptv_vol'));
            if (isFinite(savedVol) && savedVol >= 0 && savedVol <= 1) {
              v.volume = savedVol;
              if (volSlider) volSlider.value = String(savedVol);
            }
          } catch (e) { console.warn('[events] restaurar volume IPTV falhou:', e && e.message ? e.message : e); }

          const syncHud = () => {
            if (ppBtn) ppBtn.textContent = v.paused ? '▶' : '⏸';
            const muted = v.muted || v.volume === 0;
            if (muteBtn) muteBtn.textContent = muted ? '🔇' : (v.volume < 0.5 ? '🔉' : '🔊');
            if (volSlider) volSlider.value = String(v.muted ? 0 : v.volume);
          };

          let hideTimer = null;
          const showHud = () => {
            hud.classList.add('is-visible');
            clearTimeout(hideTimer);
            if (!v.paused) {
              hideTimer = setTimeout(() => hud.classList.remove('is-visible'), 2500);
            }
          };

          if (stage) {
            stage.addEventListener('mousemove', showHud);
            stage.addEventListener('mouseenter', showHud);
            stage.addEventListener('mouseleave', () => {
              clearTimeout(hideTimer);
              if (!v.paused) hud.classList.remove('is-visible');
            });
          }
          v.addEventListener('click', () => {
            if (v.paused) v.play().catch(() => {});
            else v.pause();
            showHud();
          });
          v.addEventListener('dblclick', () => {
            if (el.iptvFullscreenBtn) el.iptvFullscreenBtn.click();
          });
          v.addEventListener('play', () => { syncHud(); showHud(); });
          v.addEventListener('pause', () => { syncHud(); hud.classList.add('is-visible'); });
          v.addEventListener('volumechange', syncHud);

          if (ppBtn) ppBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (v.paused) v.play().catch(() => {});
            else v.pause();
          });
          if (muteBtn) muteBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            v.muted = !v.muted;
            syncHud();
          });
          if (volSlider) volSlider.addEventListener('input', (e) => {
            e.stopPropagation();
            const val = parseFloat(volSlider.value);
            if (isFinite(val)) {
              v.muted = val === 0;
              v.volume = val;
              try { localStorage.setItem('ms_iptv_vol', String(val)); } catch (e) { console.warn('[events] gravar ms_iptv_vol falhou:', e && e.message ? e.message : e); }
            }
          });
          if (fsBtn) fsBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (el.iptvFullscreenBtn) el.iptvFullscreenBtn.click();
          });
          syncHud();
        })();

        // Header Multi-View Duplo Ecrã Toggle
        el.headerMultiViewBtn.addEventListener('click', () => {
          if (state.appMode !== 'iptv') {
            setAppMode('iptv');
          }
          state.multiViewActive = !state.multiViewActive;
          if (state.multiViewActive) {
            el.iptvPlayersGrid.classList.remove('grid-cols-1');
            el.iptvPlayersGrid.classList.add('grid-cols-1', 'lg:grid-cols-2');
            el.iptvSecondaryPlayerCard.classList.remove('hidden');
            el.iptvSecondaryPlayerCard.classList.add('flex');
            el.headerMultiViewLabel.textContent = 'Fechar Duplo';

            const list = getFilteredIptvChannels();
            let secondCh = list.find(c => String(c.id) !== String(state.iptvCurrentChannelId)) || list[0];
            if (secondCh && state.macAirMultiViewOpt && getVariantWeight(secondCh.name) >= 3) {
              const lighter = findLighterOrAlternativeVariant(secondCh);
              if (lighter) secondCh = lighter;
            }
            if (secondCh) playSecondaryIptvChannelById(secondCh.id);
            renderIptvChannelList();
            showToast('Duplo Ecrã Ativado!');
          } else {
            el.iptvPlayersGrid.classList.remove('lg:grid-cols-2');
            el.iptvSecondaryPlayerCard.classList.add('hidden');
            el.iptvSecondaryPlayerCard.classList.remove('flex');
            el.headerMultiViewLabel.textContent = 'Duplo Ecrã';
            destroySecondaryIptvEngines();
            el.iptvSecondaryVideo.pause();
            el.iptvSecondaryVideo.removeAttribute('src');
            renderIptvChannelList();
          }
        });

        // IPTV Section Tabs
        document.querySelectorAll('.iptv-tab-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            document.querySelectorAll('.iptv-tab-btn').forEach(b => {
              b.className = 'iptv-tab-btn px-1.5 py-1.5 rounded-lg text-[11px] font-medium ms-text-ink-2 hover:bg-white/10 mac-transition flex flex-col items-center gap-0.5';
            });
            btn.className = 'iptv-tab-btn px-1.5 py-1.5 rounded-lg text-[11px] font-semibold ms-btn-primary mac-transition flex flex-col items-center gap-0.5';
            state.iptvActiveSection = btn.getAttribute('data-iptv-section');
            state.iptvSeriesDrill = null;
            state.iptvSelectedCategory = 'ALL';
            state.iptvRenderLimit = 300;
            populateIptvCategories();
            renderIptvChannelList();
          });
        });

        el.iptvCategorySelect.addEventListener('change', () => {
          state.iptvSelectedCategory = el.iptvCategorySelect.value;
          state.iptvRenderLimit = 300;
          populateIptvCategories();
          renderIptvChannelList();
        });

        // Zeus v1.2.9 Style: Portais por País / Desporto / Pastas Fixadas
        document.querySelectorAll('.iptv-portal-pill').forEach(btn => {
          btn.addEventListener('click', () => {
            document.querySelectorAll('.iptv-portal-pill').forEach(b => {
              b.className = 'iptv-portal-pill px-2 py-1 rounded-lg text-[10px] font-medium ms-btn-ghost shrink-0';
            });
            btn.className = 'iptv-portal-pill px-2 py-1 rounded-lg text-[10px] font-semibold ms-btn-primary shrink-0';
            state.iptvActivePortal = btn.getAttribute('data-portal') || 'ALL';
            try { localStorage.setItem('ms_iptv_portal', state.iptvActivePortal); } catch (e) { console.warn('[events] gravar ms_iptv_portal falhou:', e && e.message ? e.message : e); }
            state.iptvSelectedCategory = 'ALL';
            state.iptvRenderLimit = 300;
            populateIptvCategories();
            renderIptvChannelList();
          });
        });

        const pinCatBtn = document.getElementById('pinCurrentIptvCategoryBtn');
        if (pinCatBtn) {
          pinCatBtn.addEventListener('click', () => togglePinIptvCategory(state.iptvSelectedCategory));
        }

        const localFilterInp = document.getElementById('iptvLocalFilterInput');
        if (localFilterInp) {
          localFilterInp.addEventListener('input', () => {
            state.iptvLocalFilter = localFilterInp.value;
            state.iptvRenderLimit = 300;
            renderIptvChannelList();
          });
        }

        // Selector de 4 Vistas IPTV (Workspace · Cartões · Guia EPG · Teatro)
        document.querySelectorAll('.iptv-view-mode-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            setIptvViewMode(btn.getAttribute('data-iptv-view') || 'workspace');
          });
        });

        const grpVarBtn = document.getElementById('iptvGroupVariantsBtn');
        if (grpVarBtn) {
          const updateGrpBtnUi = () => {
            grpVarBtn.className = 'px-2.5 py-1 rounded-lg text-[11px] font-medium border mac-transition ' +
              (state.iptvGroupVariants
                ? 'bg-white/10 ms-text-ink border-white/15'
                : 'bg-transparent ms-text-muted border-white/5');
            grpVarBtn.textContent = state.iptvGroupVariants ? '🔗 Agrupados' : '☰ Separados';
          };
          updateGrpBtnUi();
          grpVarBtn.addEventListener('click', () => {
            state.iptvGroupVariants = !state.iptvGroupVariants;
            try { localStorage.setItem('ms_iptv_group_variants', state.iptvGroupVariants ? '1' : '0'); } catch (e) { console.warn('[events] gravar ms_iptv_group_variants falhou:', e && e.message ? e.message : e); }
            updateGrpBtnUi();
            renderIptvChannelList();
            showToast(state.iptvGroupVariants ? 'Variantes (FHD/HD/LOW) agrupadas num único canal!' : 'Todos os sinais listados individualmente.');
          });
        }

        const portalSearchInp = document.getElementById('iptvPortalSearchInput');
        if (portalSearchInp) {
          portalSearchInp.addEventListener('input', () => {
            state.iptvPortalFilter = portalSearchInp.value;
            renderIptvPortalsSidebar();
          });
        }

        const expTheaterBtn = document.getElementById('iptvExpandTheaterBtn');
        if (expTheaterBtn) {
          expTheaterBtn.addEventListener('click', () => {
            setIptvViewMode(state.iptvViewMode === 'theater' ? 'workspace' : 'theater');
          });
        }

        const sigPopBtn = document.getElementById('toggleIptvSignalPopoverBtn');
        const sigPop = document.getElementById('iptvSignalPopover');
        if (sigPopBtn && sigPop) {
          sigPopBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            sigPop.classList.toggle('hidden');
          });
          document.addEventListener('click', (ev) => {
            if (!sigPop.classList.contains('hidden') && !sigPop.contains(ev.target) && ev.target !== sigPopBtn) {
              sigPop.classList.add('hidden');
            }
          });
        }

        const hdrBkpBtn = document.getElementById('headerBackupStatusBtn');
        if (hdrBkpBtn) {
          hdrBkpBtn.addEventListener('click', () => el.openSettingsModalBtn.click());
        }
        const dashStoreBtn = document.getElementById('dashOpenAddonStoreBtn');
        if (dashStoreBtn) {
          dashStoreBtn.addEventListener('click', () => el.openSettingsModalBtn.click());
        }
        const dashBkpBtn = document.getElementById('dashQuickBackupBtn');
        if (dashBkpBtn) {
          dashBkpBtn.addEventListener('click', exportUserBackupJson);
        }
        const expBkpBtn = document.getElementById('exportUserBackupBtn');
        if (expBkpBtn) {
          expBkpBtn.addEventListener('click', exportUserBackupJson);
        }
        const impBkpInp = document.getElementById('importUserBackupInput');
        if (impBkpInp) {
          impBkpInp.addEventListener('change', (ev) => {
            const f = ev.target.files && ev.target.files[0];
            if (f) importUserBackupJson(f);
          });
        }

        el.iptvLoadMoreBtn.addEventListener('click', () => {
          state.iptvRenderLimit += 400;
          renderIptvChannelList();
        });

        el.refreshIptvPlaylistBtn.addEventListener('click', () => {
          if (state.xtreamConfig && state.xtreamConfig.server && state.xtreamConfig.username && state.xtreamConfig.password) {
            el.xtreamProfileName.value = state.xtreamConfig.profileName || 'Servidor Principal Mac';
            el.xtreamServerInput.value = state.xtreamConfig.server;
            el.xtreamUserInput.value = state.xtreamConfig.username;
            el.xtreamPassInput.value = state.xtreamConfig.password;
            syncXtreamServer();
          } else {
            el.xtreamModal.classList.remove('hidden');
            showToast('Configura o servidor Xtream ou importa uma lista .M3U para atualizar.', 'warn');
          }
        });

        // IPTV Secondary Screen & Toolbar Controls
        el.secondaryChannelSelect.addEventListener('change', () => {
          if (el.secondaryChannelSelect.value) {
            playSecondaryIptvChannelById(el.secondaryChannelSelect.value);
          }
        });

        el.reloadSecondaryBtn.addEventListener('click', () => {
          const ch2 = getSecondaryIptvChannel();
          if (ch2) {
            showScreenHealStatus(false, '↻ A destravar 2.º Ecrã...', 2500);
            loadIptvStreamOnVideo(el.iptvSecondaryVideo, ch2, false);
          }
        });

        el.optimizeSecondaryVariantBtn.addEventListener('click', () => {
          const ch2 = getSecondaryIptvChannel();
          if (!ch2) return;
          const lighter = findLighterOrAlternativeVariant(ch2);
          if (lighter) {
            playSecondaryIptvChannelById(lighter.id);
            showToast(`2.º Ecrã mudado para sinal leve: ${lighter.name}`);
          } else {
            loadIptvStreamOnVideo(el.iptvSecondaryVideo, ch2, false);
            showToast('Sinal do 2.º Ecrã recarregado!');
          }
        });

        el.swapAudioSecondaryBtn.addEventListener('click', () => {
          el.iptvSecondaryVideo.muted = !el.iptvSecondaryVideo.muted;
          if (!el.iptvSecondaryVideo.muted) {
            el.iptvPrimaryVideo.muted = true;
            el.swapAudioSecondaryBtn.textContent = '🔊 Som 2 Ativo';
            showToast('Áudio focado no 2.º Ecrã (Direita)');
          } else {
            el.iptvPrimaryVideo.muted = false;
            el.swapAudioSecondaryBtn.textContent = '🔇 Ouvir Ecrã 2';
            showToast('Áudio focado no 1.º Ecrã (Esquerda)');
          }
        });

        el.iptvPrevChannelBtn.addEventListener('click', () => {
          const list = getFilteredIptvChannels();
          const idx = list.findIndex(c => String(c.id) === String(state.iptvCurrentChannelId));
          if (idx > 0) playIptvChannelById(list[idx - 1].id);
          else if (list.length > 0) playIptvChannelById(list[list.length - 1].id);
        });

        el.iptvNextChannelBtn.addEventListener('click', () => {
          const list = getFilteredIptvChannels();
          const idx = list.findIndex(c => String(c.id) === String(state.iptvCurrentChannelId));
          if (idx >= 0 && idx < list.length - 1) playIptvChannelById(list[idx + 1].id);
          else if (list.length > 0) playIptvChannelById(list[0].id);
        });

        const recallPreviousIptvChannel = () => {
          const prev = state.iptvHistory && state.iptvHistory[1];
          if (prev && typeof playIptvChannelById === 'function') {
            playIptvChannelById(prev);
            showToast('↩ Canal anterior');
          } else {
            showToast('Sem canal anterior no histórico');
          }
        };
        if (el.iptvRecallChannelBtn) {
          el.iptvRecallChannelBtn.addEventListener('click', recallPreviousIptvChannel);
        }
        window.__msRecallIptv = recallPreviousIptvChannel;

        if (el.iptvAutoPipToggle) {
          el.iptvAutoPipToggle.checked = state.iptvAutoPip !== false;
          el.iptvAutoPipToggle.addEventListener('change', () => {
            state.iptvAutoPip = Boolean(el.iptvAutoPipToggle.checked);
            try { localStorage.setItem('ms_iptv_auto_pip', state.iptvAutoPip ? '1' : '0'); } catch (e) { console.warn('[events] gravar ms_iptv_auto_pip falhou:', e && e.message ? e.message : e); }
            showToast(state.iptvAutoPip ? 'Mini-Player PiP automático ativado' : 'Mini-Player PiP desativado');
          });
        }

        el.iptvFavCurrentBtn.addEventListener('click', () => {
          if (state.iptvCurrentChannelId) toggleIptvFavorite(state.iptvCurrentChannelId);
        });

        el.iptvReloadChannelBtn.addEventListener('click', () => {
          const cur = getCurrentIptvChannel();
          if (cur) {
            showScreenHealStatus(true, '↻ A recarregar emissão...', 2500);
            loadIptvStreamOnVideo(el.iptvPrimaryVideo, cur, true);
          }
          if (state.multiViewActive) {
            const ch2 = getSecondaryIptvChannel();
            if (ch2) loadIptvStreamOnVideo(el.iptvSecondaryVideo, ch2, false);
          }
        });

        const switchPrimaryBackupVariant = () => {
          const cur = getCurrentIptvChannel();
          if (!cur) return;
          const siblings = findSiblingVariants(cur);
          if (siblings.length <= 1) {
            showToast('A recarregar sinal atual...');
            loadIptvStreamOnVideo(el.iptvPrimaryVideo, cur, true);
            return;
          }
          const idx = siblings.findIndex(c => String(c.id) === String(cur.id));
          const nextVariant = siblings[(idx + 1) % siblings.length];
          playIptvChannelById(nextVariant.id);
          showToast(`Sinal alterado para: ${nextVariant.name}`);
        };

        el.iptvSwitchBackupSignalBtn.addEventListener('click', switchPrimaryBackupVariant);
        el.switchScreen1LighterVariantBtn.addEventListener('click', switchPrimaryBackupVariant);

        el.iptvEngineModeSelect.addEventListener('change', () => {
          state.iptvEngineMode = el.iptvEngineModeSelect.value;
          const cur = getCurrentIptvChannel();
          if (cur) loadIptvStreamOnVideo(el.iptvPrimaryVideo, cur, true);
          if (state.multiViewActive) {
            const ch2 = getSecondaryIptvChannel();
            if (ch2) loadIptvStreamOnVideo(el.iptvSecondaryVideo, ch2, false);
          }
          showToast('Motor IPTV alterado.');
        });

        el.iptvAspectRatioBtn.addEventListener('click', () => {
          const modes = ['contain', 'cover', 'fill'];
          const labels = { contain: '📐 Ajustar', cover: '📐 Preencher', fill: '📐 16:9 Cheio' };
          state.objectFitMode = modes[(modes.indexOf(state.objectFitMode) + 1) % modes.length];
          el.iptvPrimaryVideo.style.objectFit = state.objectFitMode;
          el.iptvSecondaryVideo.style.objectFit = state.objectFitMode;
          el.iptvAspectRatioBtn.textContent = labels[state.objectFitMode];
        });

        el.iptvImageBoostBtn.addEventListener('click', () => {
          state.imageBoost = !state.imageBoost;
          const filterVal = state.imageBoost ? 'contrast(1.08) saturate(1.12) brightness(1.03)' : 'none';
          el.iptvPrimaryVideo.style.filter = filterVal;
          el.iptvSecondaryVideo.style.filter = filterVal;
          showToast(state.imageBoost ? 'Nitidez MacBook Ativada ✨' : 'Imagem Original');
        });

        el.iptvPipBtn.addEventListener('click', async () => {
          try {
            if (document.pictureInPictureElement) await document.exitPictureInPicture();
            else if (el.iptvPrimaryVideo.requestPictureInPicture) await el.iptvPrimaryVideo.requestPictureInPicture();
          } catch (e) { console.warn('[events] alternar Picture-in-Picture IPTV falhou:', e && e.message ? e.message : e); }
        });

        el.iptvFullscreenBtn.addEventListener('click', () => {
          if (!document.fullscreenElement && !document.webkitFullscreenElement) {
            if (el.iptvVideoStageWrapper.requestFullscreen) el.iptvVideoStageWrapper.requestFullscreen().catch(() => {});
            else if (el.iptvVideoStageWrapper.webkitRequestFullscreen) el.iptvVideoStageWrapper.webkitRequestFullscreen();
          } else {
            if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
          }
        });

        el.tryTsEngineBtn.addEventListener('click', () => {
          state.iptvEngineMode = 'remux';
          if (el.iptvEngineModeSelect) el.iptvEngineModeSelect.value = 'remux';
          const cur = getCurrentIptvChannel();
          if (cur) loadIptvStreamOnVideo(el.iptvPrimaryVideo, cur, true, 'remux');
        });

        const ovRetryBtn = document.getElementById('iptvOverlayRetryBtn');
        if (ovRetryBtn) {
          ovRetryBtn.addEventListener('click', () => {
            const cur = getCurrentIptvChannel();
            if (cur) loadIptvStreamOnVideo(el.iptvPrimaryVideo, cur, true);
          });
        }
        const ovAltBtn = document.getElementById('iptvOverlayAltBtn');
        if (ovAltBtn) {
          ovAltBtn.addEventListener('click', () => {
            if (el.iptvSwitchBackupSignalBtn) el.iptvSwitchBackupSignalBtn.click();
          });
        }

        el.dismissSafariBannerBtn.addEventListener('click', () => {
          el.safariBlockBanner.classList.add('hidden');
        });

        el.copyStreamUrlBtn.addEventListener('click', () => {
          const cur = getCurrentIptvChannel();
          if (cur) copyTextSafe(buildIptvStreamUrl(cur), 'URL direto do canal copiado!');
        });

        el.copyM3uPlaylistUrlBtn.addEventListener('click', () => {
          if (!state.xtreamConfig.server || !state.xtreamConfig.username) {
            showToast('Configura primeiro o Servidor Xtream.');
            return;
          }
          let srv = state.xtreamConfig.server.trim().replace(/\/+$/, '');
          if (!/^https?:\/\//i.test(srv)) srv = 'http://' + srv;
          const url = `${srv}/get.php?username=${encodeURIComponent(state.xtreamConfig.username)}&password=${encodeURIComponent(state.xtreamConfig.password)}&type=m3u_plus&output=m3u8`;
          copyTextSafe(url, 'URL da Lista M3U copiado!');
        });

        el.exportM3uBtn.addEventListener('click', () => {
          let m3u = '#EXTM3U\n';
          state.iptvChannels.slice(0, 3000).forEach(ch => {
            m3u += `#EXTINF:-1 group-title="${String(ch.category || 'Geral').replace(/"/g, "'")}",${ch.name}\n${buildIptvStreamUrl(ch)}\n`;
          });
          const blob = new Blob([m3u], { type: 'audio/x-mpegurl' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'MacStream_Lista.m3u';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          showToast('Ficheiro .M3U exportado!');
        });

        el.autoReconnectToggle.addEventListener('change', () => {
          state.autoReconnect = el.autoReconnectToggle.checked;
        });
        el.autoFailoverVariantToggle.addEventListener('change', () => {
          state.autoFailoverVariant = el.autoFailoverVariantToggle.checked;
        });
        el.macAirMultiViewOptToggle.addEventListener('change', () => {
          state.macAirMultiViewOpt = el.macAirMultiViewOptToggle.checked;
        });
        el.sleepTimerSelect.addEventListener('change', () => {
          clearTimeout(sleepTimerTimeout);
          const mins = parseInt(el.sleepTimerSelect.value, 10) || 0;
          if (mins > 0) {
            sleepTimerTimeout = setTimeout(() => {
              el.iptvPrimaryVideo.pause();
              el.iptvSecondaryVideo.pause();
              el.cineVideoPlayer.pause();
              showToast('Sleep Timer concluído — Reprodução em pausa.');
            }, mins * 60 * 1000);
            showToast(`Sleep Timer ativado: ${mins} min.`);
          }
        });

        // Xtream & M3U Modal Bindings
        el.openXtreamModalBtn.addEventListener('click', () => {
          el.xtreamProfileName.value = state.xtreamConfig.profileName || 'Servidor Principal Mac';
          el.xtreamServerInput.value = state.xtreamConfig.server || '';
          el.xtreamUserInput.value = state.xtreamConfig.username || '';
          el.xtreamPassInput.value = state.xtreamConfig.password || '';
          el.xtreamModal.classList.remove('hidden');
        });
        el.closeXtreamModalBtn.addEventListener('click', () => el.xtreamModal.classList.add('hidden'));

        el.tabXtreamLoginBtn.addEventListener('click', () => {
          el.xtreamForm.classList.remove('hidden');
          el.m3uImportPanel.classList.add('hidden');
          el.tabXtreamLoginBtn.className = 'ms-modal-tab active';
          el.tabM3uImportBtn.className = 'ms-modal-tab';
        });

        el.tabM3uImportBtn.addEventListener('click', () => {
          el.xtreamForm.classList.add('hidden');
          el.m3uImportPanel.classList.remove('hidden');
          el.tabM3uImportBtn.className = 'ms-modal-tab active';
          el.tabXtreamLoginBtn.className = 'ms-modal-tab';
        });

        el.xtreamForm.addEventListener('submit', syncXtreamServer);

        const parseM3uText = (rawText, label) => {
          const lines = rawText.split(/\r?\n/);
          const parsed = [];
          let meta = null;
          for (let i = 0; i < lines.length; i++) {
            const l = lines[i].trim();
            if (!l) continue;
            if (l.startsWith('#EXTINF:')) {
              const ci = l.indexOf(',', Math.max(l.lastIndexOf('"'), 0));
              const name = ((ci >= 0 ? l.slice(ci + 1) : '') || 'Canal').trim();
              const grp = l.match(/group-title="([^"]+)"/i);
              const lg = l.match(/tvg-logo="([^"]+)"/i);
              meta = { name, category: grp ? grp[1] : 'Geral', logo: lg ? lg[1] : '' };
            } else if (!l.startsWith('#')) {
              parsed.push({
                id: 'm3u-' + (parsed.length + 1),
                name: meta ? meta.name : ('Canal ' + (parsed.length + 1)),
                category: meta ? meta.category : 'Geral',
                logo: meta ? (meta.logo || '') : '',
                section: /\.(mp4|mkv|avi)($|\?)/i.test(l) ? 'vod' : 'live',
                format: /\.ts($|\?)/i.test(l) ? 'ts' : 'm3u8',
                url: l
              });
              meta = null;
            }
          }
          if (parsed.length > 0) {
            state.iptvChannels = parsed;
            saveChannels(parsed);
            state.iptvCurrentChannelId = parsed[0].id;
            el.headerSubStatus.textContent = `${label} • ${parsed.length} canais IPTV + Cine P2P`;
            updateIptvCounts();
            setAppMode('iptv');
            playIptvChannelById(parsed[0].id);
            el.xtreamModal.classList.add('hidden');
            showToast(`${parsed.length} canais importados!`);
          }
        };

        el.m3uFileInput.addEventListener('change', (ev) => {
          const f = ev.target.files && ev.target.files[0];
          if (!f) return;
          const r = new FileReader();
          r.onload = () => parseM3uText(String(r.result || ''), f.name);
          r.readAsText(f);
        });

        el.parseM3uBtn.addEventListener('click', () => {
          const txt = el.m3uRawTextarea.value.trim();
          if (txt) parseM3uText(txt, 'Lista M3U');
        });

        const { refreshICloudBackupStatus } = bindCineAndPlayerEvents();
        bindSettingsAndBackupEvents({ refreshICloudBackupStatus });
      }

      async function toggleLibraryItem(item) {
        if (state.libraryMap[item.imdbId]) {
          delete state.libraryMap[item.imdbId];
          updateDockCounters();
          await CineDB.delete('library', item.imdbId);
          showToast(`"${item.title}" removido da Biblioteca`);
        } else {
          state.libraryMap[item.imdbId] = item;
          updateDockCounters();
          await CineDB.put('library', item);
          showToast(`"${item.title}" guardado na Biblioteca ♥`);
        }
        syncUserStateToDisk(false, true);
      }

