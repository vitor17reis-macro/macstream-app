      function launchVideoPlayer(ctx) {
        try {
          if ('mediaSession' in navigator && ctx.item) {
            navigator.mediaSession.metadata = new MediaMetadata({
              title: ctx.item.type === 'series' ? `S${pad2(ctx.season)}E${pad2(ctx.episode)} ${ctx.episodeTitle || ''}`.trim() : ctx.item.title,
              artist: ctx.item.title,
              artwork: ctx.item.poster ? [{ src: ctx.item.poster, sizes: '300x450', type: 'image/jpeg' }] : []
            });
          }
        } catch (e) { console.warn('[player-engine] limpar faixas de texto falhou:', e && e.message ? e.message : e); }
        document.getElementById('skipIntroBtn').classList.add('hidden');
        const hadCompat = Boolean(state.compat);
        cleanupActivePlayerSession();
        state._playerAbortCtrl = new AbortController();
        if (hadCompat && window.macstreamApp && window.macstreamApp.engineUrl) {
          fetch(`${window.macstreamApp.engineUrl}/stop`).catch(() => {});
        }
        clearInterval(state.home.heroTimer);
        if (document.pictureInPictureElement === el.iptvPrimaryVideo) {
          document.exitPictureInPicture().catch(() => {});
        }
        destroyPrimaryIptvEngines();
        destroySecondaryIptvEngines();
        state.playingContext = ctx;
        el.iptvPrimaryVideo.pause();
        el.iptvSecondaryVideo.pause();

        const { item, season, episode, episodeTitle, stream, resumeSeconds } = ctx;
        const epBadge = item.type === 'series'
          ? ` • S${pad2(season || 1)}E${pad2(episode || 1)}${episodeTitle ? ' — ' + episodeTitle : ''}`
          : '';
        el.playerTitle.textContent = `${item.title}${epBadge}`;

        if (item.type === 'series') {
          el.playerEpisodeNavGroup.classList.remove('hidden');
          el.playerEpisodeNavGroup.classList.add('flex');
          getSeriesEpisodesMap(item); // pré-carrega a lista para o botão "próximo episódio"
        } else {
          el.playerEpisodeNavGroup.classList.add('hidden');
          el.playerEpisodeNavGroup.classList.remove('flex');
        }

        const progKey = getProgressKey(item.imdbId, item.type, season, episode);
        const existingProg = state.watchProgressMap[progKey];
        el.playerWatchedPill.classList.toggle('hidden', !(existingProg && existingProg.completed));

        el.playerModal.classList.remove('hidden');
        if (typeof updateHudSubtitleOffset === 'function') updateHudSubtitleOffset(el.playerModal);
        state._explicitAudioReq = false;
        loadOnlineSubtitles(ctx);

        const initialMode = stream && stream.directUrl ? 'direct' : (stream && stream.isWebRtcNative && !window.macstreamApp ? 'webtorrent' : 'auto');
        let effectiveResume = Number(resumeSeconds || 0);
        if (effectiveResume <= 2 && item && item.imdbId && typeof getProgressKey === 'function') {
          try {
            const pKey = getProgressKey(item.imdbId, item.type, season, episode);
            const saved = state.watchProgressMap && state.watchProgressMap[pKey];
            if (saved && !saved.completed && Number(saved.currentTime) > 5) {
              effectiveResume = Number(saved.currentTime);
            }
          } catch (e) { console.warn('[player-engine] ler progresso guardado falhou:', e && e.message ? e.message : e); }
        }
        state._mp4SwitchDone = false;
        ctx._targetResume = effectiveResume > 10 ? effectiveResume : 0;
        ctx._resumeApplied = !(ctx._targetResume > 10);
        switchPlayerEngineMode(initialMode, effectiveResume);
        startProgressAndAutomationLoop();
      }

      function attachMediaSource(url, resumeSeconds, token) {
        const v = el.cineVideoPlayer;
        const isHls = /\.m3u8(\?|$)/i.test(url);
        const engineBase = window.macstreamApp && window.macstreamApp.engineUrl ? String(window.macstreamApp.engineUrl) : '';
        if (engineBase && typeof url === 'string' && url.startsWith(engineBase)) {
          v.crossOrigin = 'anonymous';
        } else if (typeof v.removeAttribute === 'function') {
          v.removeAttribute('crossorigin');
        }

        v.onloadedmetadata = () => {
          if (token !== state.playToken) return;
          clearTimeout(state.startTimer);
          clearTimeout(state.slowTimer);
          el.playerLoadingOverlay.classList.add('hidden');
          el.localEngineMissingCard.classList.add('hidden');
          if (v.readyState < 3) {
            const b = document.getElementById('playerFastSeekBadge');
            const bt = document.getElementById('playerFastSeekText');
            if (b && bt) { bt.textContent = describePlayerWaitStatus(); b.classList.remove('hidden'); }
          }
          try { const sr = parseFloat(localStorage.getItem('macstream_rate')); if (sr > 0) { v.defaultPlaybackRate = sr; v.playbackRate = sr; } } catch (e) { console.warn('[player-engine] restaurar macstream_rate falhou:', e && e.message ? e.message : e); }
          if (resumeSeconds && resumeSeconds > 5) {
            const exact = Boolean(state.seekingExact);
            state.seekingExact = false;
            const back = exact ? Math.max(0, resumeSeconds) : Math.max(0, resumeSeconds - 5);
            const tryApplySeek = () => {
              if (token !== state.playToken) return;
              if (Math.abs(v.currentTime - back) <= 3) {
                if (state.playingContext) state.playingContext._resumeApplied = true;
                return;
              }
              try {
                if (typeof v.fastSeek === 'function' && v.readyState >= 1) v.currentTime = back;
                else v.currentTime = back;
              } catch (e) { console.warn('[player-engine] seek de retoma falhou:', e && e.message ? e.message : e); }
            };
            tryApplySeek();
            if (Math.abs(v.currentTime - back) > 3) {
              const sig = typeof getMediaAbortSignal === 'function' ? getMediaAbortSignal() : undefined;
              const opts = sig ? { once: true, signal: sig } : { once: true };
              v.addEventListener('loadeddata', tryApplySeek, opts);
              v.addEventListener('canplay', tryApplySeek, opts);
              v.addEventListener('playing', () => {
                if (token !== state.playToken) return;
                schedulePlaybackTimer(() => { if (token === state.playToken) tryApplySeek(); }, 80);
              }, opts);
            }
            if (!exact) showPlayerOsd(`▶ Retomado aos ${formatTime(back)}`);
          }
          v.play().catch(() => {});
        };
        v.onwaiting = () => {
          if (token !== state.playToken || v.paused) return;
          clearTimeout(state.bufferStatusTimer);
          clearTimeout(state.stallRecoverTimer);
          const isMp4Cache = Boolean(url && url.includes('/stream-mp4/'));
          const isRawEngineStream = Boolean(url && url.includes('/stream/') && state.engineInfo && state.engineInfo.ffmpeg);
          state.bufferStatusTimer = setTimeout(() => {
            if (token !== state.playToken || v.paused || v.readyState >= 3) return;
            const ctx = state.playingContext;
            if (ctx) {
              ctx._stallCount = (ctx._stallCount || 0) + 1;
              const h = ((state.engineInfo && state.engineInfo.infoHash) || (ctx.stream && ctx.stream.infoHash) || '').toLowerCase();
              if (h) {
                state.streamStallStats = state.streamStallStats || {};
                state.streamStallStats[h] = (state.streamStallStats[h] || 0) + 1;
              }
            }
            const b = document.getElementById('playerFastSeekBadge');
            const bt = document.getElementById('playerFastSeekText');
            if (b && bt) { bt.textContent = describePlayerWaitStatus(); b.classList.remove('hidden'); }
          }, isMp4Cache ? 1500 : 650);
          // Auto-recuperação: um MP4 100% em disco não deve cair para compat por um micro-stall transitório (ex.: I/O de preload).
          if (!state.compat && (isMp4Cache || isRawEngineStream)) {
            const waitMs = isMp4Cache ? 10000 : 6500;
            state.stallRecoverTimer = setTimeout(() => {
              if (token !== state.playToken || v.paused || v.readyState >= 3 || state.compat) return;
              const ctx = state.playingContext;
              const tel = state.lastTel || {};
              const stalls = ctx ? (ctx._stallCount || 0) : 0;
              const hasData = isMp4Cache ? (stalls >= 2) : ((tel.downloaded || 0) >= 2 * 1024 * 1024 && stalls >= 2);
              if (ctx && hasData && !ctx._mp4FallbackTried) {
                ctx._mp4FallbackTried = true;
                showPlayerOsd('⚡ A recuperar reprodução (Modo Compatibilidade)…');
                switchPlayerEngineMode('compat', pbCur() || 0);
              }
            }, waitMs);
          }
        };
        const hideWaitStatus = () => {
          clearTimeout(state.bufferStatusTimer);
          clearTimeout(state.stallRecoverTimer);
          const b = document.getElementById('playerFastSeekBadge');
          if (b) b.classList.add('hidden');
          el.playerLoadingOverlay.classList.add('hidden');
        };
        v.oncanplay = hideWaitStatus;
        v.onplaying = hideWaitStatus;
        clearTimeout(state.startTimer);
        clearTimeout(state.slowTimer);
        state.slowTimer = setTimeout(async () => {
          // só passa à fonte seguinte se estiver mesmo morta (0 peers e sem dados) e não for escolha manual explícita
          if (token !== state.playToken || v.readyState >= 1) return;
          if (state.playingContext && state.playingContext.manualPick) return;
          const t = state.lastTel || {};
          if (t.peers === 0 && (t.downloaded || 0) < 64 * 1024 && (await tryNextSource('lenta'))) return;
        }, 12000);
        state.startTimer = setTimeout(async () => {
          if (token !== state.playToken || v.readyState >= 1) return;
          const t = state.lastTel || {};
          // Se já está a descarregar ativamente, não deitar fora o progresso
          if ((t.downloaded || 0) >= 256 * 1024 || (t.mbps != null && t.mbps >= 0.05)) {
            showToast('A carregar ficheiro… (a manter fonte atual)');
            return;
          }
          if (await tryNextSource('arranque')) return;
          showEngineHelp('Esta fonte não arrancou a tempo. Tenta outra vez ou escolhe outra fonte da lista.');
        }, 35000);
        v.onerror = async () => {
          if (token !== state.playToken) return;
          const ctx = state.playingContext || {};
          if (window.macstreamApp && state.activePlayMode === 'engine' && !ctx.triedCompat) {
            ctx.triedCompat = true;
            state.pendingAudio = 0;
            showToast('A converter o ficheiro para o teu Mac…');
            switchPlayerEngineMode('compat', pbCur());
            return;
          }
          if (window.macstreamApp && state.compat && !ctx._forceHwVideo) {
            ctx._forceHwVideo = true;
            showToast('⚡ A ativar aceleração GPU VideoToolbox para este vídeo…');
            switchPlayerEngineMode('compat', pbCur());
            return;
          }
          if (await tryNextSource('erro')) return;
          showEngineHelp(window.macstreamApp ? 'Este ficheiro não abre neste Mac. Tenta outra fonte da lista (de preferência H.264).' : 'O browser não conseguiu reproduzir este ficheiro (formato/codec não suportado, ou o link expirou). Experimenta uma fonte MP4/H.264 ou outra resolução.');
        };

        if (isHls && !v.canPlayType('application/vnd.apple.mpegurl') && window.Hls && window.Hls.isSupported()) {
          const hls = new window.Hls({ enableWorker: true, maxBufferLength: 30, maxMaxBufferLength: 60, backBufferLength: 30 });
          state.activeHls = hls;
          hls.loadSource(url);
          hls.attachMedia(v);
          hls.on(window.Hls.Events.ERROR, (ev, data) => {
            if (data && data.fatal && token === state.playToken) showEngineHelp('Falha ao carregar o stream HLS.');
          });
        } else {
          v.src = url;
          v.load();
        }
      }

      function audioMatchesRemux(info, reqAudio) {
        if (!info || !info.remuxReady || !info.mp4Url) return false;
        const req = Number.isInteger(reqAudio) ? reqAudio : null;
        if (req === null) return true;
        const remuxIdx = Number.isInteger(info.remuxAudioIdx) ? info.remuxAudioIdx : null;
        return remuxIdx !== null ? req === remuxIdx : req === 0;
      }

      async function switchPlayerEngineMode(mode, resumeSeconds = 0) {
        const ctx = state.playingContext;
        if (!ctx) return;
        const stream = ctx.stream || {};
        let token = ++state.playToken;
        const requestedAudio = Number.isInteger(state.pendingAudio) ? state.pendingAudio : null;
        const explicitAudioReq = Boolean(state._explicitAudioReq);

        teardownMedia();
        // Durante o reinício da conversão a origem já é a do novo ponto (senão pbCur() = origem antiga + 0 e o progresso guardado "volta atrás")
        if (mode === 'compat') { const prev = state.compat; state.compat = { offset: Math.floor(resumeSeconds || 0), duration: prev ? prev.duration : 0, audio: state.pendingAudio || 0 }; }
        el.localEngineMissingCard.classList.add('hidden');
        el.p2pDownSpeed.textContent = '↓ 0.00 MB/s';
        el.p2pPeersCount.textContent = '👤 0 Peers';
        el.p2pBufferPct.textContent = '0%';
        el.p2pStatusDot.className = 'w-2 h-2 rounded-full ms-dot-warn';
        el.playerLoadingOverlay.classList.remove('hidden');
        el.playerLoadingText.textContent = 'A preparar a fonte...';
        el.playerLoadingSub.textContent = 'A escolher o melhor motor disponível';

        if (mode === 'auto') {
          if (stream.directUrl) mode = 'direct';
          else if (window.macstreamApp && ((typeof stream.magnetUri === 'string' && stream.magnetUri) || stream.infoHash || stream.torrentB64)) mode = 'engine';
          else if (stream.infoHash && await probeStremioServer()) mode = 'stremio';
          else mode = 'webtorrent';
          if (token !== state.playToken) return;
        }
        updatePlayModePillsUI(mode);
        if (mode !== 'compat') { state.compat = null; if (!explicitAudioReq && !(requestedAudio > 0)) state.pendingAudio = 0; }

        // ---------- MODO 1: LINK DIRETO (Debrid / HTTP) ----------
        if (mode === 'direct') {
          el.p2pEngineModeBadge.textContent = 'Link Direto';
          el.playerStreamSubtitle.textContent = `☁️ Link direto • ${(stream.title || '').slice(0, 70)}`;
          if (!stream.directUrl) {
            showEngineHelp('Esta fonte é um torrent e não tem link direto. Usa "Stremio Local" ou "WebTorrent", ou instala um add-on com Debrid (⚙️ TMDB & Add-ons) para obteres links diretos.');
            return;
          }
          el.playerLoadingText.textContent = 'A abrir o link direto...';
          el.p2pStatusDot.className = 'w-2 h-2 rounded-full ms-dot-ok';
          attachMediaSource(stream.directUrl, resumeSeconds, token);
          try {
            const fname = decodeURIComponent(stream.directUrl.split('?')[0].split('/').pop() || '');
            if (/\.(mkv|mp4|avi|m4v)$/i.test(fname)) { if (ctx.subsKey !== stream.directUrl) { ctx.subsKey = stream.directUrl; loadOnlineSubtitles(ctx, { filename: fname }); } else reapplyActiveSubtitle(); }
          } catch (e) { console.warn('[player-engine] preparar legendas directUrl falhou:', e && e.message ? e.message : e); }
          return;
        }

        // ---------- MOTOR INTERNO DA APP (TCP/UDP/DHT) + MODO COMPATIBILIDADE ----------
        if (mode === 'engine' || mode === 'compat') {
          const E = window.macstreamApp && window.macstreamApp.engineUrl;
          el.p2pEngineModeBadge.textContent = mode === 'compat' ? 'Áudio convertido' : 'A transmitir';
          el.playerStreamSubtitle.textContent = `⚡ ${mode === 'compat' ? 'Áudio convertido' : 'A transmitir'} • ${(stream.title || '').slice(0, 70)}`;
          const magnet = (typeof stream.magnetUri === 'string' && stream.magnetUri) || (stream.infoHash ? buildMagnet(stream.infoHash, ctx.item.title, []) : '');
          if (!E || (!magnet && !stream.torrentB64)) {
            showEngineHelp(!E ? 'O motor interno só existe dentro da app MacStream.' : 'Esta fonte não tem magnet — usa uma fonte com torrent ou link direto.');
            return;
          }
          el.playerLoadingText.textContent = 'A ligar aos peers e caches de metadados...';
          el.playerLoadingSub.textContent = 'A procurar a fonte mais rápida em paralelo (TCP/UDP/DHT + HTTPS Cache)';

          // Telemetria em tempo real desde o instante 0
          clearInterval(state.telemetryTimer);
          const pollTelemetry = async () => {
            if (document.hidden) return;
            try {
              const inf = state.engineInfo;
              const qStr = inf && inf.infoHash ? `?hash=${inf.infoHash}&fileIdx=${inf.fileIdx}` : (stream.infoHash ? `?hash=${stream.infoHash}` : '');
              if (token !== state.playToken) return;
              const r = await fetch(`${E}/status${qStr}`);
              const d = await r.json();
              if (token !== state.playToken) return;
              const mbps = ((d.downloadSpeed || 0) / (1024 * 1024)).toFixed(2);
              const dlMB = ((d.downloaded || 0) / (1024 * 1024)).toFixed(1);
              state.lastTel = { mbps: parseFloat(mbps), peers: d.numPeers || 0, downloaded: d.downloaded || 0, ready: !!d.ready, remuxReady: !!d.remuxReady, remuxAudioIdx: Number.isInteger(d.remuxAudioIdx) ? d.remuxAudioIdx : null, remuxAudioLang: d.remuxAudioLang || null, remuxing: !!d.remuxing, mp4Url: d.mp4Url || null, pieceMap: d.pieceMap || [], progress: d.progress || 0, muxStartSec: d.muxStartSec, muxStartResolved: !!d.muxStartResolved };
              // Episódio já tem MP4 pronto em disco mas estamos a converter ao vivo (FFmpeg)? Muda já para o MP4:
              // acaba a conversão em tempo real e os engasgos de "a converter áudio".
              {
                const vNow = el.cineVideoPlayer;
                if (token === state.playToken && state.compat && audioMatchesRemux(d, state.compat.audio) && vNow && !vNow.seeking && vNow.readyState >= 2 && !state._mp4SwitchDone) {
                  state._mp4SwitchDone = true;
                  const switchTok = ++state.playToken;
                  token = switchTok;
                  const at = typeof pbCur === 'function' ? pbCur() : ((state.compat.offset || 0) + (vNow.currentTime || 0));
                  const wasPaused = vNow.paused;
                  const prevSubCode = state.activeSubCode;
                  const prevSubOffset = state.activeSubOffset;
                  if (typeof saveCurrentPlaybackProgress === 'function') saveCurrentPlaybackProgress();
                  if (state.engineInfo) {
                    state.engineInfo.remuxReady = true;
                    state.engineInfo.mp4Url = d.mp4Url;
                    if (Number.isInteger(d.remuxAudioIdx)) state.engineInfo.remuxAudioIdx = d.remuxAudioIdx;
                    if (d.remuxAudioLang) state.engineInfo.remuxAudioLang = d.remuxAudioLang;
                  }
                  state.compat = null;
                  state._explicitAudioReq = false;
                  updatePlayModePillsUI('engine');
                  el.p2pEngineModeBadge.textContent = 'MP4 0ms';
                  if (prevSubCode) { state.activeSubCode = prevSubCode; state.activeSubOffset = prevSubOffset; }
                  remountAllSubtitles();
                  state.seekingExact = true;
                  attachMediaSource(d.mp4Url, at, switchTok);
                  if (wasPaused) schedulePlaybackTimer(() => { if (switchTok === state.playToken) { try { el.cineVideoPlayer.pause(); } catch (e) { console.warn('[player-engine] pausa pós-troca mp4 falhou:', e && e.message ? e.message : e); } } }, 300);
                }
              }
              if (state.compat && d.muxStartResolved && typeof d.muxStartSec === 'number' && isFinite(d.muxStartSec)) {
                const reqRef = state.compat.requestedOffset != null ? state.compat.requestedOffset : state.compat.offset;
                if (Math.abs(d.muxStartSec - reqRef) < 18 && Math.abs(state.compat.offset - d.muxStartSec) >= 0.04) {
                  state.compat.offset = +(Math.max(0, d.muxStartSec).toFixed(3));
                  state.compat.keyframeAligned = true;
                  remountAllSubtitles();
                }
              }
              const hudVisible = !el.playerModal || !el.playerModal.classList.contains('hud-hidden');
              if (hudVisible) {
                el.p2pDownSpeed.textContent = `↓ ${mbps} MB/s`;
                el.p2pPeersCount.textContent = `👤 ${d.numPeers || 0} ${(d.numPeers || 0) === 1 ? 'fonte' : 'fontes'}`;
                const pctVal = Math.round((d.progress || 0) * 100);
                el.p2pBufferPct.textContent = d.remuxReady ? `⚡ Cache 100%` : `💾 Cache ${pctVal}%`;
                el.ecoHudLabel.textContent = `↓ ${mbps} MB/s`;
                renderPlayerCacheMapBar(d.pieceMap);
              }
              if (!el.playerLoadingOverlay.classList.contains('hidden')) {
                if (state.compat) el.playerLoadingText.textContent = describePlayerWaitStatus();
                if (d.numPeers > 0) {
                  el.p2pStatusDot.className = 'w-2 h-2 rounded-full ms-dot-ok';
                  el.playerLoadingSub.textContent = d.ready
                    ? `Ligado a ${d.numPeers} ${d.numPeers === 1 ? 'fonte' : 'fontes'} • ↓ ${mbps} MB/s (${dlMB} MB recebidos)`
                    : `Ligado a ${d.numPeers} ${d.numPeers === 1 ? 'fonte' : 'fontes'} • a obter metadados via TCP/HTTPS...`;
                }
              }
            } catch (e) {}
          };
          state.telemetryTimer = setInterval(pollTelemetry, 1500);

          // Dispara em paralelo no browser a recolha e injeção do .torrent da fonte principal e apenas de alternativas válidas do MESMO episódio!
          const isCachedTarget = Boolean(stream.fromCache || findCacheEntryForItem(ctx.item && ctx.item.imdbId, ctx.season, ctx.episode, stream.infoHash)?.completed);
          if (stream.infoHash && !isCachedTarget) fetchAndInjectBrowserTorrent(E, stream.infoHash).catch(() => {});
          const altPool = (isCachedTarget || ctx.manualPick) ? [] : getValidAltStreams(ctx, stream).slice(0, 3);
          altPool.forEach(a => fetchAndInjectBrowserTorrent(E, a.infoHash).catch(() => {}));

          let info;
          const reuseInfo = Boolean(
            state.engineInfo &&
            state.engineInfo.infoHash &&
            stream.infoHash &&
            state.engineInfo.infoHash.toLowerCase() === stream.infoHash.toLowerCase() &&
            !stream.torrentB64 &&
            (!Number.isInteger(stream.fileIdx) || state.engineInfo.fileIdx === stream.fileIdx) &&
            state.engineInfo.imdbId === (ctx.item && ctx.item.imdbId) &&
            (!ctx.item || ctx.item.type !== 'series' || (Number(state.engineInfo.season) === Number(ctx.season || 1) && Number(state.engineInfo.episode) === Number(ctx.episode || 1)))
          );
          if (reuseInfo) {
            info = state.engineInfo;
          } else {
            try {
              const q = new URLSearchParams({ magnet });
              if (Number.isInteger(stream.fileIdx)) q.set('fileIdx', String(stream.fileIdx));
              if (ctx.item) {
                q.set('title', ctx.item.title || '');
                q.set('imdbId', ctx.item.imdbId || '');
                q.set('poster', ctx.item.poster || '');
                q.set('backdrop', ctx.item.backdrop || '');
              }
              if (ctx.item && ctx.item.type === 'series') {
                q.set('season', String(ctx.season || 1));
                q.set('episode', String(ctx.episode || 1));
              }
              altPool.forEach(a => q.append('alt', a.magnetUri));
              const r = stream.torrentB64
                ? await fetch(`${E}/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ torrentB64: stream.torrentB64, fileIdx: Number.isInteger(stream.fileIdx) ? stream.fileIdx : undefined }) })
                : await fetch(`${E}/start?${q.toString()}`);
              const rawTxt = await r.text();
              try { info = JSON.parse(rawTxt); } catch (je) { throw new Error('Resposta inválida do motor (' + r.status + ')'); }
              if (!r.ok || !info.ok) throw new Error(info.error || ('HTTP ' + r.status));
            } catch (e) {
              if (token !== state.playToken) return;
              if (await tryNextSource('start')) return;
              showEngineHelp(friendlyError(e && e.message ? e.message : e));
              return;
            }
          }
          if (token !== state.playToken) return;
          if (info) {
            info.imdbId = ctx.item && ctx.item.imdbId;
            info.season = ctx.season || 1;
            info.episode = ctx.episode || 1;
            if (!info.remuxReady && state.lastTel && state.lastTel.remuxReady && state.lastTel.mp4Url && E && state.lastTel.mp4Url.includes(`/${info.infoHash}/`)) {
              info.remuxReady = true;
              info.mp4Url = state.lastTel.mp4Url;
              if (Number.isInteger(state.lastTel.remuxAudioIdx)) info.remuxAudioIdx = state.lastTel.remuxAudioIdx;
              if (state.lastTel.remuxAudioLang) info.remuxAudioLang = state.lastTel.remuxAudioLang;
            }
          }
          state.engineInfo = info;
          if (info && info.infoHash) {
            stream.infoHash = info.infoHash;
            if (Number.isInteger(info.fileIdx)) stream.fileIdx = info.fileIdx;
            delete stream.torrentB64;
          }
          // Se já existir MP4 otimizado em cache (remuxReady), reproduz direto com seek 0ms; caso contrário usa remux contínuo para MKV/EAC3
          const audioHint = `${info.name || ''} ${(stream && stream.title) || ''} ${(stream && stream.audioTag) || ''}`;
          const reqAudioForMp4 = explicitAudioReq ? requestedAudio : (requestedAudio > 0 ? requestedAudio : null);
          const hasReadyMp4 = audioMatchesRemux(info, reqAudioForMp4);
          if (mode === 'engine' && !hasReadyMp4 && info && info.ffmpeg && (/\.(mkv|avi|ts|m2ts)$/i.test(info.name || '') || /\b(eac3|ddp5?\.?1?|dd\+|ac-?3|dts|truehd|atmos)\b/i.test(audioHint))) {
            mode = 'compat';
            updatePlayModePillsUI('compat');
          }
          // Carrega as legendas imediatamente via HTTPS (com chave única por episódio!)
          const preBadge = document.getElementById('playerPreloadStatusBadge');
          if (preBadge) preBadge.classList.add('hidden');
          if (ctx.item && ctx.item.type === 'series') {
            const runIntroWhenPlaying = () => {
              if (token !== state.playToken || ctx !== state.playingContext) return;
              const v = el.cineVideoPlayer;
              const sig = typeof getMediaAbortSignal === 'function' ? getMediaAbortSignal() : undefined;
              const lOpts = sig ? { once: true, signal: sig } : { once: true };
              if (v && !v.paused && v.readyState >= 3) {
                schedulePlaybackTimer(() => { if (token === state.playToken) probeAutoSkipIntro(ctx, info); }, 3500);
              } else if (v) {
                v.addEventListener('playing', () => {
                  schedulePlaybackTimer(() => { if (token === state.playToken) probeAutoSkipIntro(ctx, info); }, 3500);
                }, lOpts);
              }
            };
            runIntroWhenPlaying();
          }
          const sk = `${info.infoHash}:${info.fileIdx}:${ctx.item ? ctx.item.imdbId : ''}:${ctx.season || 1}:${ctx.episode || 1}`;
          if (ctx.subsKey !== sk) { ctx.subsKey = sk; loadOnlineSubtitles(ctx, { filename: info.name, size: info.length, videoHash: info.videoHash || null, externalSubs: info.externalSubs }); } else reapplyActiveSubtitle();
          el.p2pStatusDot.className = 'w-2 h-2 rounded-full ms-dot-ok';
          el.playerLoadingText.textContent = 'A carregar os primeiros segundos do vídeo...';
          if (mode === 'compat') {
            el.playerLoadingText.textContent = reuseInfo && resumeSeconds > 0 ? `A avançar para ${formatTime(resumeSeconds)}…` : 'A carregar os primeiros segundos do vídeo...';
            const rawResume = Number(resumeSeconds || 0);
            const reqAt = (!state.seeking && rawResume < 4.5) ? 0 : Math.max(0, +(rawResume.toFixed(2)));
            const seekEp = (state.seekEpoch = (state.seekEpoch || 0) + 1);
            const isHevc10Bit = Boolean(/x265|hevc|h\.?265/i.test(audioHint) && /10[-_.\s]?bit|hi10p/i.test(audioHint));
            const useHw = Boolean(ctx._forceHwVideo || isHevc10Bit);
            state.compat = { offset: reqAt, requestedOffset: reqAt, keyframeAligned: (reqAt === 0), duration: (state.compat && state.compat.duration) || state.engineTrackDuration || 0, audio: state.pendingAudio || 0, hw: useHw };
            remountAllSubtitles();
            if (reqAt > 0) syncCompatKeyframeOffset(info, reqAt, token, seekEp);
            attachMediaSource(`${E}/transcode/${info.infoHash}/${info.fileIdx}?start=${reqAt}&audio=${state.compat.audio}${useHw ? '&hw=1' : ''}`, 0, token);
            // Lê a duração e faixas de áudio (já guardadas em cache pelo próprio serveTranscode a partir do cabeçalho da Peça #0)
            const syncTracks = () => {
              if (token !== state.playToken || !state.compat) return;
              getTracks(info).then((tr) => {
                if (token !== state.playToken || !state.compat || !tr) return;
                if (tr.duration > 0) {
                  state.compat.duration = tr.duration;
                  state.engineTrackDuration = tr.duration;
                  el.playerDurationTime.textContent = formatTime(pbDur());
                }
                populateAudioSelect(tr, state.compat.audio);
                if (Array.isArray(tr.subs) && tr.subs.length) loadEmbeddedSubtitlesFromTracks(info, tr.subs).catch(() => {});
              });
            };
            schedulePlaybackTimer(syncTracks, 1200);
            schedulePlaybackTimer(syncTracks, 3500);
          } else {
            if (hasReadyMp4) {
              el.p2pEngineModeBadge.textContent = 'MP4 0ms';
              el.playerStreamSubtitle.textContent = `⚡ Cache MP4 Pronto • ${(stream.title || '').slice(0, 70)}`;
            }
            attachMediaSource(hasReadyMp4 ? info.mp4Url : `${E}/stream/${info.infoHash}/${info.fileIdx}`, resumeSeconds, token);
            // Se o ficheiro MKV já descarregou > 4 MB mas o demuxer nativo do Chromium ficar à espera do fim do ficheiro, muda para o remuxer -seekable 0!
            schedulePlaybackTimer(() => {
              const v = el.cineVideoPlayer;
              if (token !== state.playToken || state.compat || v.readyState >= 1) return;
              if (state.lastTel && state.lastTel.downloaded > 4 * 1024 * 1024 && !ctx.triedCompat) {
                ctx.triedCompat = true;
                state.pendingAudio = 0;
                switchPlayerEngineMode('compat', resumeSeconds || 0);
              }
            }, 5000);
            // Só lê as faixas com o ffmpeg quando o vídeo já está a reproduzir para nunca competir no arranque!
            const sigTr = typeof getMediaAbortSignal === 'function' ? getMediaAbortSignal() : undefined;
            el.cineVideoPlayer.addEventListener('playing', () => {
              schedulePlaybackTimer(() => {
                if (token === state.playToken) getTracks(info).then(tr => { if (token === state.playToken) populateAudioSelect(tr, (hasReadyMp4 && Number.isInteger(info.remuxAudioIdx)) ? info.remuxAudioIdx : 0); });
              }, 3000);
            }, sigTr ? { once: true, signal: sigTr } : { once: true });
          }
          return;
        }

        // ---------- MODO 2: SERVIDOR LOCAL DO STREMIO DESKTOP (127.0.0.1:11470) ----------
        if (mode === 'stremio') {
          el.p2pEngineModeBadge.textContent = 'Stremio Local';
          el.playerStreamSubtitle.textContent = `🖥️ Stremio Desktop • ${(stream.title || '').slice(0, 70)}`;
          if (!stream.infoHash) {
            showEngineHelp('Esta fonte não tem infoHash, por isso não pode ser aberta pelo Stremio local.');
            return;
          }
          el.playerLoadingText.textContent = 'A contactar o Stremio Desktop (127.0.0.1:11470)...';
          if (!(await probeStremioServer())) {
            if (token !== state.playToken) return;
            showEngineHelp('Não encontrei o servidor do Stremio Desktop. Abre a aplicação Stremio no teu Mac (ela inicia o servidor sozinha) e tenta de novo — ou usa "Link Direto"/"WebTorrent".');
            return;
          }
          if (token !== state.playToken) return;

          const fileIdx = Number.isInteger(stream.fileIdx) ? stream.fileIdx : 0;
          try {
            await fetch(`${STREMIO_SERVER_URL}/${stream.infoHash}/create`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ torrent: { infoHash: stream.infoHash }, peerSearch: { sources: ['dht:' + stream.infoHash], min: 40, max: 150 } })
            });
          } catch (e) {}
          if (token !== state.playToken) return;

          el.p2pStatusDot.className = 'w-2 h-2 rounded-full ms-dot-ok';
          attachMediaSource(`${STREMIO_SERVER_URL}/${stream.infoHash}/${fileIdx}`, resumeSeconds, token);

          clearInterval(state.telemetryTimer);
          state.telemetryTimer = setInterval(async () => {
            if (document.hidden) return;
            try {
              const res = await fetch(`${STREMIO_SERVER_URL}/${stream.infoHash}/stats.json`);
              if (!res.ok) return;
              const d = await res.json();
              const mbps = ((d.downloadSpeed || 0) / (1024 * 1024)).toFixed(2);
              el.p2pDownSpeed.textContent = `↓ ${mbps} MB/s`;
              el.p2pPeersCount.textContent = `👤 ${d.swarmConnections || d.peers || 0} Peers`;
              el.ecoHudLabel.textContent = `↓ ${mbps} MB/s`;
            } catch (e) {}
          }, 1500);
          return;
        }

        // ---------- MODO 3: WEBTORRENT NO BROWSER (apenas peers WebRTC) ----------
        startPureBrowserWebTorrent(stream.magnetUri || stream.infoHash && buildMagnet(stream.infoHash, ctx.item.title, []) || '', resumeSeconds, token);
      }

      function startPureBrowserWebTorrent(source, resumeSeconds, token) {
        token = token || state.playToken;
        const ctx = state.playingContext || {};
        const stream = ctx.stream || {};

        updatePlayModePillsUI('webtorrent');
        el.p2pEngineModeBadge.textContent = 'WebTorrent WebRTC';
        el.playerStreamSubtitle.textContent = '🌐 WebTorrent (WebRTC) • download sequencial em RAM';
        el.playerLoadingOverlay.classList.remove('hidden');
        el.localEngineMissingCard.classList.add('hidden');
        el.playerLoadingText.textContent = 'A ligar ao enxame WebTorrent (WebRTC)...';
        el.playerLoadingSub.textContent = 'Os browsers só falam com peers WebRTC — torrents normais (TCP/UDP) costumam não ter nenhum';

        if (!window.WebTorrent) {
          showEngineHelp('A biblioteca WebTorrent não carregou (sem internet ou CDN bloqueada).');
          return;
        }
        if (!source) {
          showEngineHelp('Esta fonte não tem magnet nem ficheiro .torrent.');
          return;
        }

        try {
          if (!state.webTorrentClient) {
            state.webTorrentClient = new window.WebTorrent({ maxConns: state.ecoMode ? 25 : 55 });
            state.webTorrentClient.on('error', (err) => {
              showEngineHelp('Erro WebTorrent: ' + (err && err.message ? err.message : err));
            });
          }

          const torrent = state.webTorrentClient.add(source, { announce: WSS_TRACKERS }, (t) => {
            if (token !== state.playToken) { try { t.destroy(); } catch (e) { console.warn('[player-engine] destroy torrent obsoleto falhou:', e && e.message ? e.message : e); } return; }
            clearTimeout(state.p2pWatchdogTimer);

            const vidRe = /\.(mp4|m4v|webm|mov|mkv|avi|ogv)$/i;
            let file = null;
            if (Number.isInteger(stream.fileIdx) && t.files[stream.fileIdx] && vidRe.test(t.files[stream.fileIdx].name)) {
              file = t.files[stream.fileIdx];
            }
            if (!file) {
              const vids = t.files.filter(f => vidRe.test(f.name));
              const playable = vids.filter(f => /\.(mp4|m4v|webm|mov)$/i.test(f.name));
              const pool = playable.length ? playable : (vids.length ? vids : t.files);
              file = pool.reduce((a, b) => (a.length > b.length ? a : b), pool[0]);
            }
            if (!file) { showEngineHelp('O torrent não contém ficheiros de vídeo.'); return; }

            t.files.forEach(f => { if (f !== file) { try { f.deselect(); } catch (e) { console.warn('[player-engine] deselect ficheiro secundário falhou:', e && e.message ? e.message : e); } } });
            if (/\.(mkv|avi)$/i.test(file.name)) showToast('Ficheiro MKV/AVI: o browser pode não o conseguir reproduzir.');

            el.p2pStatusDot.className = 'w-2 h-2 rounded-full ms-dot-ok';
            file.renderTo(el.cineVideoPlayer, { autoplay: true }, (err) => {
              if (token !== state.playToken) return;
              if (err) {
                showEngineHelp('O browser não conseguiu reproduzir este ficheiro (' + (err.message || err) + '). Prefere uma fonte MP4/H.264 com link direto.');
                return;
              }
              el.playerLoadingOverlay.classList.add('hidden');
              if (resumeSeconds && resumeSeconds > 5) {
                const v = el.cineVideoPlayer;
                const seek = () => { try { v.currentTime = resumeSeconds; } catch (e) { console.warn('[player-engine] seek de retoma falhou:', e && e.message ? e.message : e); } };
                if (v.readyState >= 1) seek(); else v.addEventListener('loadedmetadata', seek, { once: true });
                showPlayerOsd(`▶ Retomado aos ${formatTime(resumeSeconds)}`);
              }
            });
          });
          state.activeTorrent = torrent;
          torrent.on('error', (err) => {
            if (token === state.playToken) showEngineHelp('Erro no torrent: ' + (err && err.message ? err.message : err));
          });

          // Se passados 30s ainda não há metadados/peers, explica o que se passa
          state.p2pWatchdogTimer = setTimeout(() => {
            if (token !== state.playToken) return;
            const t = state.activeTorrent;
            if (!t || !t.ready || t.numPeers === 0) {
              showEngineHelp('Sem peers WebRTC ao fim de 30s. Os torrents "normais" (TCP/UDP) não são acessíveis a partir de um browser. Usa uma fonte com Link Direto (Debrid), o Stremio Desktop, ou testa o torrent Sintel.');
            }
          }, 30000);

          clearInterval(state.telemetryTimer);
          state.telemetryTimer = setInterval(() => {
            if (document.hidden) return;
            const t = state.activeTorrent;
            if (!t) return;
            const mbps = (t.downloadSpeed / (1024 * 1024)).toFixed(2);
            el.p2pDownSpeed.textContent = `↓ ${mbps} MB/s`;
            el.p2pPeersCount.textContent = `👤 ${t.numPeers} Peers`;
            el.p2pBufferPct.textContent = `${Math.round((t.progress || 0) * 100)}%`;
            el.ecoHudLabel.textContent = `WebRTC ↓ ${mbps} MB/s`;
          }, 1000);
        } catch (err) {
          showEngineHelp('Erro ao adicionar o torrent no browser: ' + (err && err.message ? err.message : err));
        }
      }

