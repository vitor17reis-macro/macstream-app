'use strict';
      // =======================================================================
      function getMediaAbortSignal() {
        if (!state._mediaAbortController || state._mediaAbortController.signal.aborted) {
          state._mediaAbortController = new AbortController();
        }
        return state._mediaAbortController.signal;
      }

      function schedulePlaybackTimer(fn, ms) {
        if (!Array.isArray(state._playbackTimers)) state._playbackTimers = [];
        const id = setTimeout(() => {
          if (Array.isArray(state._playbackTimers)) {
            const i = state._playbackTimers.indexOf(id);
            if (i >= 0) state._playbackTimers.splice(i, 1);
          }
          fn();
        }, ms);
        state._playbackTimers.push(id);
        return id;
      }

      function teardownMedia() {
        if (state._mediaAbortController) {
          try { state._mediaAbortController.abort(); } catch (e) { console.warn('[player] abort _mediaAbortController falhou:', e && e.message ? e.message : e); }
          state._mediaAbortController = null;
        }
        if (Array.isArray(state._playbackTimers)) {
          state._playbackTimers.forEach(id => clearTimeout(id));
          state._playbackTimers.length = 0;
        }
        clearTimeout(state.seekTimer); state.seekAcc = null;
        clearTimeout(state.slowTimer);
        clearTimeout(state.startTimer);
        clearTimeout(state.healthyRecheckTimer);
        clearTimeout(state.nativeSeekCheckTimer);
        clearTimeout(state.postSeekCalibTimer);
        clearTimeout(state.actOneCalibTimer);
        clearTimeout(state.bufferStatusTimer);
        clearTimeout(state.stallRecoverTimer);
        clearInterval(state.telemetryTimer);
        clearTimeout(state.p2pWatchdogTimer);
        const fBadge = document.getElementById('playerFastSeekBadge');
        if (fBadge) fBadge.classList.add('hidden');
        if (state.activeHls) {
          try { state.activeHls.destroy(); } catch (e) { console.warn('[player] activeHls.destroy falhou:', e && e.message ? e.message : e); }
          state.activeHls = null;
        }
        if (state.activeTorrent) {
          try { state.activeTorrent.destroy(); } catch (e) { console.warn('[player] activeTorrent.destroy falhou:', e && e.message ? e.message : e); }
          state.activeTorrent = null;
        }
        const v = el.cineVideoPlayer;
        v.onloadedmetadata = null;
        v.onwaiting = null;
        v.oncanplay = null;
        v.onplaying = null;
        v.onerror = null;
        v.pause();
        v.removeAttribute('src');
        v.load();
      }

      function describePlayerWaitStatus() {
        const ctx = state.playingContext || {};
        const info = state.engineInfo || {};
        const tel = state.lastTel || {};
        const titleHint = `${info.name || ''} ${(ctx.stream && (ctx.stream.title || ctx.stream.audioTag)) || ''}`;
        const remuxReadyNow = Boolean(tel.remuxReady || (info && info.remuxReady));
        if (!state.compat) {
          if (remuxReadyNow) return '⚡ A ler da cache em disco...';
          if (tel.remuxing) return '⚡ A otimizar MP4 em cache...';
          if ((tel.downloaded || 0) < 2 * 1024 * 1024 && !tel.ready) {
            return '⏳ A aguardar início do ficheiro P2P...';
          }
          return '⏳ A carregar buffer de vídeo...';
        }
        const remuxIdx = Number.isInteger(tel.remuxAudioIdx) ? tel.remuxAudioIdx : (Number.isInteger(info.remuxAudioIdx) ? info.remuxAudioIdx : null);
        if (state._explicitAudioReq || (remuxReadyNow && remuxIdx !== null && state.compat.audio !== remuxIdx)) {
          return '🔊 A alternar faixa de áudio...';
        }
        if (remuxReadyNow) {
          return '⚡ A ler da cache em disco...';
        }
        if (/\b(eac3|ddp5?\.?1?|dd\+|ac-?3|dts|truehd|atmos)\b/i.test(titleHint)) {
          return '🔊 A converter áudio EAC3/5.1 para AAC...';
        }
        return '🔄 A preparar vídeo (remux em tempo real)...';
      }

      function setSubCalibBadge(text, tone) {
        const b = document.getElementById('subCalibStatusBadge');
        if (!b) return;
        if (!text) {
          b.classList.add('hidden');
          b.textContent = '';
          return;
        }
        b.textContent = text;
        b.classList.remove('hidden', 'ms-badge-ok', 'ms-badge-warn', 'ms-badge-accent');
        if (tone === 'warn') b.classList.add('ms-badge-warn');
        else if (tone === 'work') b.classList.add('ms-badge-accent');
        else b.classList.add('ms-badge-ok');
      }

      function clearSubtitleTracks() {
        if (state.subLateHashTimer) { clearTimeout(state.subLateHashTimer); state.subLateHashTimer = null; }
        if (state._calibAbortCtrl) { try { state._calibAbortCtrl.abort(); } catch (e) { console.warn('[player] abort _calibAbortCtrl falhou:', e && e.message ? e.message : e); } state._calibAbortCtrl = null; }
        state.subToken++; state.calibRunId = (state.calibRunId || 0) + 1;
        state.activeSubCode = null; state.activeSubOffset = null; state.activeSubManual = false; state.actOneFollowUpDone = false;
        state.lastSubCands = [];
        setSubCalibBadge('');
        Array.from(el.cineVideoPlayer.querySelectorAll('track')).forEach(t => t.remove());
        state.subtitleUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) { console.warn('[player] revokeObjectURL legenda falhou:', e && e.message ? e.message : e); } });
        state.subtitleUrls = [];
        state.subtitleTracks = [];
        el.subtitleTrackSelect.innerHTML = '<option value="off">Sem legendas</option>';
        el.subtitleTrackSelect.value = 'off';
      }

      function cleanupActivePlayerSession() {
        clearInterval(state.progressSaveTimer);
        clearInterval(state.upNextTimer);
        clearTimeout(state.slowTimer);
        clearTimeout(state.startTimer);
        clearTimeout(state.postSeekCalibTimer);
        clearTimeout(state.actOneCalibTimer);
        if (state._playerAbortCtrl) { try { state._playerAbortCtrl.abort(); } catch (e) { console.warn('[player] abort _playerAbortCtrl falhou:', e && e.message ? e.message : e); } state._playerAbortCtrl = null; }
        if (state._calibAbortCtrl) { try { state._calibAbortCtrl.abort(); } catch (e) { console.warn('[player] abort _calibAbortCtrl falhou:', e && e.message ? e.message : e); } state._calibAbortCtrl = null; }
        state.playToken++;
        state.seekEpoch = (state.seekEpoch || 0) + 1;
        state.engineTrackDuration = 0;
        state.seekTarget = null;
        state.seekLockUntil = 0;
        state.seekPreviewTime = null;
        el.upNextEpisodeCard.classList.add('hidden');
        el.localEngineMissingCard.classList.add('hidden');
        el.playerLoadingOverlay.classList.add('hidden');
        teardownMedia();
        clearSubtitleTracks();
      }

      function updatePlayModePillsUI(activeMode) {
        state.activePlayMode = activeMode;
        document.querySelectorAll('.play-mode-pill').forEach(btn => {
          const m = btn.getAttribute('data-playmode');
          btn.className = m === activeMode
            ? 'play-mode-pill px-3 py-1 rounded-lg text-[11px] font-bold ms-btn-primary shadow-sm mac-transition shrink-0'
            : 'play-mode-pill px-3 py-1 rounded-lg text-[11px] font-medium ms-text-ink-2 mac-transition shrink-0';
        });
      }

      function friendlyError(msg) {
        const m = String(msg || '');
        if (/metadados|peers|timeout|tempo/i.test(m)) return 'Esta fonte não tem ninguém a partilhar neste momento.';
        if (/ffmpeg/i.test(m)) return 'A conversão de áudio não está disponível nesta instalação.';
        if (/forbidden|Unexpected token/i.test(m)) return 'O motor interno reiniciou a sessão. Clica em "Tentar outra vez".';
        if (/fetch|network|ECONN/i.test(m)) return 'O motor da app não respondeu. Clica em "Tentar outra vez".';
        return m;
      }

      function showEngineHelp(message) {
        const app = Boolean(window.macstreamApp);
        el.engineHelpText.textContent = message;
        el.playerLoadingOverlay.classList.remove('hidden');
        el.localEngineMissingCard.classList.remove('hidden');
        el.playerLoadingText.textContent = app ? 'Não consegui abrir esta fonte' : 'Não foi possível iniciar esta fonte';
        el.playerLoadingSub.textContent = app ? 'Tenta outra vez ou escolhe outra fonte da lista' : 'Escolhe outro motor, outra fonte ou configura um add-on com link direto';
        ['helpTryWebtorrentBtn', 'helpRetryStremioBtn', 'helpOpenSettingsBtn'].forEach(id => { if (el[id]) el[id].classList.toggle('hidden', app); });
        ['helpRetryBtn', 'helpNextSourceBtn'].forEach(id => { const b = document.getElementById(id); if (b) b.classList.toggle('hidden', !app); });
      }

      function getValidAltStreams(ctx, primaryStream) {
        if (!ctx || !ctx.item) return [];
        if (primaryStream && primaryStream.fromCache) return [];
        const wantKey = getContextStreamsKey(ctx.item, ctx.season, ctx.episode);
        if (!wantKey || state.scrapedStreamsKey !== wantKey) return [];
        const primaryHash = ((primaryStream && primaryStream.infoHash) || '').toLowerCase();
        return (state.scrapedStreams || []).filter(s => {
          if (!s || s.isTest || s.directUrl || !s.magnetUri || !s.infoHash || s.isPack) return false;
          if (s.infoHash.toLowerCase() === primaryHash) return false;
          if (ctx.item.type === 'series') {
            const epCheck = ssInspectEpisode('', s.filename || s.title || '', Number(ctx.season) || 1, Number(ctx.episode) || 1, ctx.episodeTitle || '', []);
            if (epCheck.wrongEpisode) return false;
          }
          return true;
        }).sort((a, b) => (b.speedScore || 0) - (a.speedScore || 0));
      }

      // ---- Fonte falhou: tenta a seguinte sozinha (sempre validando o título/episódio atual!) ----
      // Uma fonte que já está a descarregar bem NÃO deve ser abandonada automaticamente
      // (senão perde-se todo o progresso, ex: 40% descarregado e recomeça do zero noutra fonte).
      function isCurrentSourceHealthy() {
        const t = state.lastTel || {};
        if (state.activePlayMode !== 'engine') return false;
        const prog = Number(t.progress) || 0;
        const dl = Number(t.downloaded) || 0;
        const mbps = Number(t.mbps) || 0;
        if (prog >= 0.05 || dl >= 150 * 1024 * 1024) return true;
        if ((t.peers || 0) >= 2 && mbps >= 0.5) return true;
        return false;
      }

      async function tryNextSource(reason, manual) {
        const ctx = state.playingContext;
        if (!ctx || !ctx.item) return false;
        if (!manual && ctx.manualPick) return false;
        if (!manual && reason !== 'start' && !String(reason).endsWith('-stalled') && isCurrentSourceHealthy()) {
          const v = el.cineVideoPlayer;
          const t = state.lastTel || {};
          const pct = Math.round((Number(t.progress) || 0) * 100);
          // Já descarregou bastante mas o vídeo não arranca: é problema de formato, não da fonte → modo compatibilidade
          if (window.macstreamApp && !ctx.triedCompat && (v.readyState < 1 || reason === 'erro')) {
            ctx.triedCompat = true;
            state.pendingAudio = 0;
            showToast(`Fonte a descarregar bem (${pct}%) — a abrir em modo compatibilidade em vez de mudar de fonte…`);
            switchPlayerEngineMode('compat', pbCur());
            return true;
          }
          showToast(`Fonte a descarregar (${pct}%) — mantém-se esta fonte. Usa "Outra fonte" se quiseres mudar.`);
          const tok = state.playToken;
          clearTimeout(state.healthyRecheckTimer);
          state.healthyRecheckTimer = setTimeout(() => {
            if (tok !== state.playToken) return;
            if (el.cineVideoPlayer.readyState >= 3) return;
            const t2 = state.lastTel || {};
            const stalledDl = (Number(t2.downloaded) || 0) <= (Number(t.downloaded) || 0);
            if (stalledDl) tryNextSource(reason + '-stalled');
          }, 60000);
          return true;
        }
        ctx.tried = ctx.tried || new Set();
        const cur = ctx.stream || {};
        ctx.tried.add(cur.infoHash || cur.directUrl || cur.title);
        if (!manual && ctx.tried.size >= 4) return false;
        const wantKey = getContextStreamsKey(ctx.item, ctx.season, ctx.episode);
        let streams = (state.scrapedStreamsKey === wantKey && Array.isArray(state.scrapedStreams)) ? state.scrapedStreams : [];
        if (!streams.length) {
          try {
            streams = await fetchStreamsFor(ctx.item, ctx.season, ctx.episode);
            state.scrapedStreams = streams;
            state.scrapedStreamsKey = wantKey;
          } catch (e) { console.warn('[player] pré-carregar fontes alternativas falhou:', e && e.message ? e.message : e); }
        }
        const tops = pickTopStreams(streams);
        const allPool = [...tops, ...streams.filter(s => !s.isTest && !tops.includes(s))];
        let cands = allPool.filter(x => !ctx.tried.has(x.infoHash || x.directUrl || x.title));
        const curRes = String(cur.resolution || '').toLowerCase();
        if (/^(4k|1080p|720p)$/.test(curRes)) {
          const hdCands = cands.filter(x => /^(4k|1080p|720p)$/i.test(String(x.resolution || '')));
          if (hdCands.length) cands = hdCands;
        }
        cands.sort((a, b) => ((b.speedScore || 0) - (a.speedScore || 0)) || ((b.seeders || 0) - (a.seeders || 0)));
        const next = cands[0];
        if (!next) return false;
        showToast(`Esta fonte falhou — a tentar outra (${ctx.tried.size + 1})…`);
        const pos = pbCur();
        launchVideoPlayer({ ...ctx, stream: next, resumeSeconds: pos > 5 ? pos : (ctx.resumeSeconds || 0), tried: ctx.tried, triedCompat: false });
        return true;
      }

      // ---- Posição e duração reais (suporta MKVs sem duração no <video> e modo compatibilidade) ----
      function pbCur() {
        if (state.seeking && state.seekPreviewTime != null) return state.seekPreviewTime;
        if (state.seekLockUntil && Date.now() < state.seekLockUntil && state.seekTarget != null) return state.seekTarget;
        const v = el.cineVideoPlayer;
        return (state.compat ? state.compat.offset : 0) + (v.currentTime || 0);
      }
      function pbDur() {
        const v = el.cineVideoPlayer;
        if (state.compat && state.compat.duration > 0) return state.compat.duration;
        if (v && isFinite(v.duration) && v.duration > 0) return v.duration;
        if (state.engineTrackDuration > 0) return state.engineTrackDuration;
        const ctx = state.playingContext;
        return (ctx && isFinite(ctx.duration) && ctx.duration > 0) ? ctx.duration : 0;
      }
      function getCachePieceStateAt(sec) {
        const d = pbDur();
        if (!(d > 0)) return 'net';
        const tel = state.lastTel || {};
        if (tel.remuxReady) return 'disk';
        if (Array.isArray(tel.pieceMap) && tel.pieceMap.length) {
          const idx = Math.min(tel.pieceMap.length - 1, Math.max(0, Math.floor((sec / d) * tel.pieceMap.length)));
          const v = tel.pieceMap[idx] || 0;
          if (v >= 0.85) return 'disk';
          if (v > 0.08) return 'part';
        }
        return 'net';
      }

      function remountAllSubtitles() {
        reapplyActiveSubtitle();
        try { (state.subtitleTracks || []).forEach(en => { if (en.trackEl && en.code !== state.activeSubCode) mountSubtitleTrack(en, false); }); } catch (e) { console.warn('[player] remontar legendas inativas falhou:', e && e.message ? e.message : e); }
      }

      async function syncCompatKeyframeOffset(info, reqAt, token, seekEp, seekTok) {
        const E = window.macstreamApp && window.macstreamApp.engineUrl;
        if (!E || !info || !info.infoHash || !(reqAt > 0) || !state.compat) return;
        try {
          const r = await fetch(`${E}/keyframe/${info.infoHash}/${info.fileIdx}?t=${reqAt}`);
          if (!r.ok) return;
          const d = await r.json();
          if (token !== state.playToken || seekEp !== state.seekEpoch || !state.compat || (seekTok != null && seekTok !== state.compat.seekToken)) return;
          const kVal = (d && typeof d.start === 'number') ? d.start : (d && typeof d.t === 'number' ? d.t : null);
          if (d && d.ok && typeof kVal === 'number' && isFinite(kVal) && Math.abs(kVal - reqAt) < 18) {
            const actualK = +(Math.max(0, kVal).toFixed(3));
            if (Math.abs(state.compat.offset - actualK) >= 0.04) {
              state.compat.offset = actualK;
              state.compat.keyframeAligned = true;
              if (seekTok != null && seekTok !== state.compat.seekToken) return;
              remountAllSubtitles();
            }
          }
        } catch (e) { console.warn('[player] sincronizar modo de legendas falhou:', e && e.message ? e.message : e); }
      }

      function fastCompatSeek(targetSec) {
        const E = window.macstreamApp && window.macstreamApp.engineUrl;
        const info = state.engineInfo;
        const v = el.cineVideoPlayer;
        if (!E || !info || !state.compat) {
          state.pendingAudio = (state.compat && state.compat.audio) || 0;
          return switchPlayerEngineMode('compat', targetSec);
        }

        const seekEp = (state.seekEpoch = (state.seekEpoch || 0) + 1);
        clearTimeout(state.postSeekCalibTimer);

        if (state.lastTel && state.lastTel.remuxReady && state.lastTel.mp4Url && !(state.compat.audio > 0)) {
          state.compat = null;
          state.seekingExact = true;
          updatePlayModePillsUI('engine');
          el.p2pEngineModeBadge.textContent = '⚡ Cache MP4 (0ms)';
          remountAllSubtitles();
          attachMediaSource(state.lastTel.mp4Url, targetSec, state.playToken);
          return;
        }

        const reqAt = Math.max(0, +(Number(targetSec || 0).toFixed(2)));
        const audioIdx = state.compat.audio || 0;
        const token = ++state.playToken;
        state.compat.offset = reqAt;
        state.compat.requestedOffset = reqAt;
        state.compat.keyframeAligned = (reqAt === 0);
        state.compat.seekToken = (state.compat.seekToken || 0) + 1;
        const seekTok = state.compat.seekToken;

        const badge = document.getElementById('playerFastSeekBadge');
        const badgeTxt = document.getElementById('playerFastSeekText');
        const cState = getCachePieceStateAt(reqAt);
        if (badge && badgeTxt) {
          badgeTxt.textContent = cState === 'disk'
            ? `🟢 A abrir da Cache no Disco (${formatTime(reqAt)})`
            : `⏳ A saltar para ${formatTime(reqAt)}…`;
          badge.classList.remove('hidden');
        }

        remountAllSubtitles();
        if (reqAt > 0) syncCompatKeyframeOffset(info, reqAt, token, seekEp, seekTok);

        const newUrl = `${E}/transcode/${info.infoHash}/${info.fileIdx}?start=${reqAt}&audio=${audioIdx}&_ts=${Date.now()}`;
        const hideBadge = () => {
          if (badge) badge.classList.add('hidden');
          el.playerLoadingOverlay.classList.add('hidden');
        };
        v.onloadedmetadata = () => {
          if (token !== state.playToken) return;
          el.playerLoadingOverlay.classList.add('hidden');
          if (v.readyState >= 3) {
            if (badge) badge.classList.add('hidden');
          } else if (badge && badgeTxt) {
            badgeTxt.textContent = describePlayerWaitStatus();
            badge.classList.remove('hidden');
          }
          try { const sr = parseFloat(localStorage.getItem('macstream_rate')); if (sr > 0) { v.defaultPlaybackRate = sr; v.playbackRate = sr; } } catch (e) { console.warn('[player] restaurar macstream_rate falhou:', e && e.message ? e.message : e); }
          v.play().catch(() => {});
        };
        clearTimeout(state._fastSeekFallbackTimer);
        const onSeekPlaying = () => {
          if (token !== state.playToken) return;
          clearTimeout(state._fastSeekFallbackTimer);
          clearTimeout(state.bufferStatusTimer);
          hideBadge();
        };
        v.oncanplay = onSeekPlaying;
        v.onplaying = onSeekPlaying;
        v.src = newUrl;
        v.load();
        if (reqAt > 0) {
          state._fastSeekFallbackTimer = setTimeout(() => {
            if (token !== state.playToken || v.readyState >= 2) return;
            v.src = `${E}/transcode/${info.infoHash}/${info.fileIdx}?start=0&audio=${audioIdx}&_ts=${Date.now()}`;
            v.load();
            if (typeof showToast === 'function') showToast('A retomar do início para garantir reprodução estável.');
          }, 6500);
        }
      }

      function pbSeek(t) {
        const v = el.cineVideoPlayer;
        const d = pbDur();
        t = Math.max(0, d > 0 ? Math.min(d - 0.5, t) : t);
        state.seekTarget = t;
        state.seekLockUntil = Date.now() + 2400;
        if (d > 0) {
          const frac = Math.max(0, Math.min(1, t / d));
          el.playerCurrentTime.textContent = formatTime(t);
          el.playerSeekInput.value = String(Math.round(frac * 1000));
          document.getElementById('playerPlayedBar').style.width = (frac * 100) + '%';
        }
        const E = window.macstreamApp && window.macstreamApp.engineUrl;
        if (E && state.engineInfo && d > 0) {
          fetch(`${E}/focus/${state.engineInfo.infoHash}/${state.engineInfo.fileIdx}?frac=${(t / d).toFixed(4)}`).catch(() => {});
        }
        const seekEp = (state.seekEpoch = (state.seekEpoch || 0) + 1);
        clearTimeout(state.postSeekCalibTimer);
        if (state.compat) {
          const rel = t - state.compat.offset;
          try {
            for (let i = 0; i < v.buffered.length; i++) {
              if (rel >= v.buffered.start(i) - 0.25 && rel <= v.buffered.end(i) - 0.15) {
                v.currentTime = Math.max(0, rel);
                state.seekLockUntil = Date.now() + 300;
                reapplyActiveSubtitle();
                return;
              }
            }
          } catch (e) { console.warn('[player] verificar buffered em seek falhou:', e && e.message ? e.message : e); }
          fastCompatSeek(t);
        } else {
          try { v.currentTime = t; } catch (e) { console.warn('[player] seek currentTime falhou:', e && e.message ? e.message : e); }
          if (window.macstreamApp && state.activePlayMode === 'engine' && t > 20) {
            clearTimeout(state.nativeSeekCheckTimer);
            state.nativeSeekCheckTimer = setTimeout(() => {
              if (state.compat || state.activePlayMode !== 'engine') return;
              if (Math.abs((v.currentTime || 0) - t) > 15 && (v.currentTime || 0) < 3 && !v.seeking) {
                showToast('⚡ A ativar procura rápida para este ficheiro…');
                state.pendingAudio = 0;
                switchPlayerEngineMode('compat', t);
              }
            }, 2200);
          }
        }
      }

      // ---- Faixas de áudio e legendas embutidas (ffmpeg faz a leitura do cabeçalho) ----
      // LANG_PT, applyPreferredAudioTrack, getTracks e populateAudioSelect em player-tracks.js

      async function preloadNextEpisode(ctx, opts = {}) {
        try {
          const wantFull = Boolean(opts && opts.full);
          const isUpgrade = Boolean(opts && opts.upgrade && ctx.nextPick && ctx.nextPick.target && ctx.nextPick.stream);
          let map = null;
          let next = isUpgrade ? ctx.nextPick.target : null;
          let pick = isUpgrade ? ctx.nextPick.stream : null;
          const badge = document.getElementById('playerPreloadStatusBadge');
          if (!isUpgrade) {
            map = await getSeriesEpisodesMap(ctx.item);
            if (ctx !== state.playingContext) return;
            next = computeAdjacentEpisode(ctx, 1, map);
            if (!next) {
              if (!map || !Object.keys(map).length) {
                ctx.preloadStarted = false;
                ctx.preloadRetryAfter = Date.now() + 30000;
              }
              return;
            }
            const nextCode = `S${pad2(next.season)}E${pad2(next.episode)}`;
            if (badge) {
              badge.textContent = `⏳ A preparar ${nextCode}…`;
              badge.classList.remove('hidden');
            }
            const streams = await fetchStreamsFor(ctx.item, next.season, next.episode);
            if (ctx !== state.playingContext) return;
            const otherTitles = ((map && map[next.season]) || []).filter(e => e.episode !== next.episode).map(e => e.title);
            pick = pickBestStream(streams, ctx.stream && ctx.stream.resolution, Boolean(ctx.stream && ctx.stream.directUrl), next.title, otherTitles);
            if (!pick) {
              ctx.preloadStarted = false;
              ctx.preloadRetryAfter = Date.now() + 30000;
              if (badge) badge.classList.add('hidden');
              return;
            }
            ctx.nextPick = { target: next, stream: pick, preloadedAt: Date.now() };
          }
          const nextCode = `S${pad2(next.season)}E${pad2(next.episode)}`;
          const E = window.macstreamApp && window.macstreamApp.engineUrl;
          const magnet = (typeof pick.magnetUri === 'string' && pick.magnetUri) || (pick.infoHash ? buildMagnet(pick.infoHash, ctx.item.title, []) : '');
          let preloadResp = null;
          if (E && magnet && !pick.directUrl) {
            if (pick.infoHash && typeof fetchAndInjectBrowserTorrent === 'function') {
              fetchAndInjectBrowserTorrent(E, pick.infoHash).catch(() => {});
            }
            ctx.preloadStartedAt = Date.now();
            ctx.preloadVerified = false;
            const q = new URLSearchParams({
              magnet,
              full: wantFull ? '1' : '0',
              title: ctx.item.title || '',
              imdbId: ctx.item.imdbId || '',
              poster: ctx.item.poster || '',
              backdrop: ctx.item.backdrop || '',
              season: String(next.season || 1),
              episode: String(next.episode || 1)
            });
            if (Number.isInteger(pick.fileIdx)) q.set('fileIdx', String(pick.fileIdx));
            const pr = await fetch(`${E}/preload?${q.toString()}`).catch(() => null);
            if (pr && pr.ok) preloadResp = await pr.json().catch(() => null);
          }
          // Pré-aquece também o manifesto de legendas do próximo episódio em background (apenas na 1.ª chamada)
          if (!isUpgrade && ctx.item && ctx.item.imdbId && ctx.item.imdbId.startsWith('tt')) {
            const sList = (map && map[next.season]) || [];
            const epMapNext = ssResolveEpisodeMapping(sList, next.season, next.episode, next.title || '', pick.filename || pick.title || '');
            const openEp = epMapNext ? epMapNext.dvdEp : next.episode;
            fetch(`${OPENSUBS_URL}/subtitles/series/${ctx.item.imdbId}:${next.season}:${openEp}.json`).catch(() => {});
          }
          if (badge) {
            if (preloadResp && preloadResp.deferred) {
              ctx.preloadFull = false;
              badge.textContent = `⏳ ${nextCode} aguarda fim do atual…`;
            } else {
              badge.textContent = wantFull
                ? `⚡ ${nextCode} em pré-carregamento…`
                : `⚡ ${nextCode} pronto (cabeçalho)…`;
            }
            badge.classList.remove('hidden');
          }
        } catch (e) {
          ctx.preloadStarted = false;
          ctx.preloadRetryAfter = Date.now() + 30000;
        }
      }

      async function probeAutoSkipIntro(ctx, info) {
        const E = window.macstreamApp && window.macstreamApp.engineUrl;
        if (!E || !ctx || !ctx.item || ctx.item.type !== 'series' || !info || !info.infoHash) return;
        try {
          const r = await fetch(`${E}/detect-intro/${info.infoHash}/${info.fileIdx || 0}`);
          if (!r.ok || ctx !== state.playingContext) return;
          const det = await r.json();
          if (det && det.ok && isFinite(det.startSec) && isFinite(det.endSec) && det.endSec > det.startSec) {
            ctx.detectedIntro = det;
          }
        } catch (e) { console.warn('[player] deteção de introdução falhou:', e && e.message ? e.message : e); }
      }

      async function probeStremioServer() {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 1200);
        try {
          const res = await fetch(`${STREMIO_SERVER_URL}/settings`, { signal: ctrl.signal });
          return res.ok;
        } catch (e) {
          return false;
        } finally {
          clearTimeout(timer);
        }
      }

