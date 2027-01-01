      // =======================================================================
      // 11. LEGENDAS REAIS (OpenSubtitles via Stremio) + .SRT/.VTT LOCAL
      // 12. PROGRESSO (INDEXEDDB), AUTO-"VISTO" AOS -2 MIN E PRÓXIMO EPISÓDIO
      // =======================================================================
      function startProgressAndAutomationLoop() {
        clearInterval(state.progressSaveTimer);
        state.progressSaveTimer = setInterval(() => {
          saveCurrentPlaybackProgress();
        }, 10000);
      }

      async function saveCurrentPlaybackProgress() {
        const video = el.cineVideoPlayer;
        const ctx = state.playingContext;
        if (!ctx || !ctx.item || !video) return;

        if (!video.currentSrc || video.readyState < 1) return; // a recarregar (seek/reinício): não guardar posição provisória
        const cur = pbCur();
        const rawDur = pbDur();
        if (cur < 1) return;
        // Proteção contra sobrepor progresso real (ex: 9:30) com 0:02 durante arranque/seek inicial
        if (ctx._targetResume > 10 && !ctx._resumeApplied) {
          if (Math.abs(cur - ctx._targetResume) <= 15) {
            ctx._resumeApplied = true;
          } else {
            return;
          }
        }
        const knownDur = (isFinite(rawDur) && rawDur > 0)
          ? rawDur
          : ((state.compat && state.compat.duration > 0) ? state.compat.duration : 0);
        const hasRealDur = knownDur > 0;
        const dur = hasRealDur ? knownDur : Math.max(cur, 1);

        const { item, season, episode, episodeTitle, stream } = ctx;
        if (item.type === 'series' && cur >= 10 && !ctx._prevCacheCleaned) {
          const app = window.macstreamApp;
          if (app && app.engineUrl && state._cacheInfoLoaded) {
            ctx._prevCacheCleaned = true;
            const engInf = state.engineInfo || {};
            const curHash = String(engInf.infoHash || (stream && stream.infoHash) || '').toLowerCase();
            const curIdx = Number.isInteger(engInf.fileIdx)
              ? engInf.fileIdx
              : (stream && Number.isInteger(stream.fileIdx) ? stream.fileIdx : 0);
            const cachedItems = Array.isArray(state.episodeCacheItems) ? state.episodeCacheItems : null;
            const cachedPairs = cachedItems
              ? new Set(cachedItems.map(c => c && c.infoHash ? `${String(c.infoHash).toLowerCase()}:${Number.isInteger(c.fileIdx) && c.fileIdx >= 0 ? c.fileIdx : 0}` : '').filter(Boolean))
              : null;
            const seen = new Set();
            const targets = [];
            Object.values(state.watchProgressMap || {}).forEach((r) => {
              if (!r || r.imdbId !== item.imdbId || !r.completed) return;
              if (r.season === season && r.episode === episode) return;
              const rh = r.infoHash ? String(r.infoHash).toLowerCase() : '';
              const rIdx = Number.isInteger(r.fileIdx) && r.fileIdx >= 0 ? r.fileIdx : 0;
              if (!/^[a-f0-9]{40}$/.test(rh)) return;
              if (curHash && rh === curHash && rIdx === curIdx) return;
              const pairKey = `${rh}:${rIdx}`;
              if (cachedPairs && !cachedPairs.has(pairKey)) return;
              if (seen.has(pairKey)) return;
              seen.add(pairKey);
              targets.push({ rh, rIdx });
            });
            if (targets.length) {
              (async () => {
                for (const { rh, rIdx } of targets) {
                  try {
                    const r = await fetch(`${app.engineUrl}/cache-remove/${encodeURIComponent(rh)}/${rIdx}`, { method: 'POST' });
                    if (r && !r.ok && r.status !== 409) {
                      console.warn('[cache] falha ao remover episódio anterior:', rh, rIdx, r.status);
                    }
                  } catch (e) {
                    console.warn('[cache] erro de rede em /cache-remove:', e && e.message ? e.message : e);
                  }
                }
                if (typeof refreshEpisodeCacheList === 'function') refreshEpisodeCacheList();
              })();
            }
          }
        }
        const key = getProgressKey(item.imdbId, item.type, season, episode);
        const remaining = dur - cur;

        // Quando faltam <= 2 minutos (ou >= 90% em vídeos curtos) marca como "Visto" — apenas com duração real conhecida!
        const isNearEnd = hasRealDur && ((dur > 180 && remaining <= 120) || (dur <= 180 && (cur / dur) >= 0.90));

        const prevRecord = state.watchProgressMap[key];
        const newlyCompleted = isNearEnd && !(prevRecord && prevRecord.completed);

        const record = {
          key,
          imdbId: item.imdbId,
          title: item.title,
          type: item.type,
          poster: item.poster,
          backdrop: item.backdrop,
          season: season || 1,
          episode: episode || 1,
          episodeTitle: episodeTitle || '',
          currentTime: cur,
          duration: dur,
          completed: Boolean(isNearEnd || (prevRecord && prevRecord.completed)),
          updatedAt: Date.now(),
          streamTitle: stream ? stream.title : '',
          streamResolution: stream ? stream.resolution : '',
          streamDirect: Boolean(stream && stream.directUrl),
          magnetUri: stream && typeof stream.magnetUri === 'string' ? stream.magnetUri : '',
          infoHash: stream ? (stream.infoHash || '') : '',
          fileIdx: stream ? stream.fileIdx : undefined
        };

        state.watchProgressMap[key] = record;
        await CineDB.put('watch_progress', record);
        syncUserStateToDisk();
        if (item.type === 'series' && record.completed) {
          const epMapCur = state.episodesCache[item.imdbId];
          const sList = epMapCur && epMapCur[season || 1];
          if (Array.isArray(sList) && sList.length) {
            const mInfo = ssResolveEpisodeMapping(sList, season || 1, episode || 1, episodeTitle || '', (stream && (stream.filename || stream.title)) || '');
            if (mInfo && mInfo.isMergedPair) {
              for (const pEp of mInfo.pairEps) {
                if (pEp !== (episode || 1)) {
                  const pk2 = getProgressKey(item.imdbId, item.type, season || 1, pEp);
                  const rec2 = { ...record, key: pk2, episode: pEp, completed: true };
                  state.watchProgressMap[pk2] = rec2;
                  CineDB.put('watch_progress', rec2).catch(() => {});
                }
              }
            }
          }
        }
        if (item.type === 'series' && cur > 60) markEarlierEpisodesWatched(record);

        if (record.completed) el.playerWatchedPill.classList.remove('hidden');

        if (newlyCompleted) {
          showToast(`✓ "${item.title}" marcado automaticamente como Visto (faltam ≤ 2 min)!`);
          renderContinueWatchingRow();
          renderCatalogGrid();
          updateDetailButtonsState();
        }
      }

      function computeAdjacentEpisode(ctx, delta, mapArg) {
        const map = mapArg || state.episodesCache[ctx.item.imdbId];
        if (!map) return null;
        const seasons = Object.keys(map).map(Number).sort((a, b) => a - b);
        const sCur = Number(ctx.season) || 1;
        const eCur = Number(ctx.episode) || 1;
        const eps = map[sCur] || [];
        const idx = eps.findIndex(e => Number(e.episode) === eCur);
        if (idx >= 0) {
          // Se o episódio atual faz parte de um episódio duplo fundido de 40m (ex: S04E01 "Fun Run (1)" + S04E02 "Fun Run (2)"),
          // o botão "Próx. Ep" avança diretamente para o S04E03 sem repetir o mesmo ficheiro de 40m!
          const curMap = ssResolveEpisodeMapping(eps, sCur, eCur, (eps[idx] && eps[idx].title) || ctx.episodeTitle || '', (ctx.stream && (ctx.stream.filename || ctx.stream.title)) || '');
          let targetIdx = idx + delta;
          if (delta > 0 && curMap && curMap.isMergedPair && eps[targetIdx] && curMap.pairEps.includes(Number(eps[targetIdx].episode))) {
            targetIdx++;
          } else if (delta < 0 && eps[targetIdx]) {
            const prevMap = ssResolveEpisodeMapping(eps, sCur, Number(eps[targetIdx].episode), eps[targetIdx].title || '', '');
            if (prevMap && prevMap.isMergedPair && prevMap.isSecondHalf && targetIdx - 1 >= 0) {
              targetIdx--;
            }
          }
          if (eps[targetIdx]) return eps[targetIdx];
        }
        const si = seasons.indexOf(ctx.season || 1);
        if (delta > 0 && si >= 0 && si < seasons.length - 1) {
          const next = map[seasons[si + 1]];
          if (next && next.length) return next[0];
        }
        if (delta < 0 && si > 0) {
          const prev = map[seasons[si - 1]];
          if (prev && prev.length) return prev[prev.length - 1];
        }
        return null;
      }

      function triggerUpNextEpisodePrompt() {
        const ctx = state.playingContext;
        if (!ctx || ctx.item.type !== 'series') return;
        const next = computeAdjacentEpisode(ctx, 1);
        if (!next) return; // último episódio conhecido

        const hasPre = Boolean(ctx.nextPick && ctx.nextPick.target && ctx.nextPick.target.episode === next.episode);
        el.upNextEpisodeTitle.textContent = `S${pad2(next.season)}E${pad2(next.episode)} — ${next.title}${hasPre ? ' ⚡ [Pronto em Cache]' : ''}`;
        el.upNextEpisodeCard.classList.remove('hidden');

        state.upNextCountdown = 10;
        el.upNextCountdownBadge.textContent = `Auto em ${state.upNextCountdown}s`;

        clearInterval(state.upNextTimer);
        state.upNextTimer = setInterval(() => {
          state.upNextCountdown--;
          if (state.upNextCountdown <= 0) {
            clearInterval(state.upNextTimer);
            jumpToEpisode(1);
          } else {
            el.upNextCountdownBadge.textContent = `Auto em ${state.upNextCountdown}s`;
          }
        }, 1000);
      }

      async function jumpToEpisode(delta) {
        const myJump = (state._jumpToken = (state._jumpToken || 0) + 1);
        clearInterval(state.upNextTimer);
        el.upNextEpisodeCard.classList.add('hidden');
        const ctx = state.playingContext;
        if (!ctx || ctx.item.type !== 'series') return;
        saveCurrentPlaybackProgress();

        // Feedback visual imediato ao clicar (antes de qualquer pedido de rede)
        el.playerLoadingOverlay.classList.remove('hidden');
        el.playerLoadingText.textContent = delta > 0 ? 'A preparar próximo episódio...' : 'A preparar episódio anterior...';
        el.playerLoadingSub.textContent = 'A consultar a lista de episódios';

        const map = await getSeriesEpisodesMap(ctx.item);
        if (myJump !== state._jumpToken) return;
        const target = computeAdjacentEpisode(ctx, delta, map);
        if (!target) {
          el.playerLoadingOverlay.classList.add('hidden');
          showToast(delta > 0 ? 'Chegaste ao último episódio disponível 🎉' : 'Este é o primeiro episódio');
          return;
        }

        const evictPrev = (delta > 0 && state.engineInfo && state.engineInfo.infoHash && Number.isInteger(state.engineInfo.fileIdx))
          ? { hash: state.engineInfo.infoHash, idx: state.engineInfo.fileIdx }
          : null;

        return playEpisodeTarget(ctx, target, { evictPrev });
      }

      async function playEpisodeTarget(ctx, target, opts = {}) {
        const myTargetTok = (state._jumpToken = (state._jumpToken || 0) + 1);
        clearInterval(state.upNextTimer);
        el.upNextEpisodeCard.classList.add('hidden');
        const epPanel = document.getElementById('playerEpisodesPanel');
        if (epPanel) epPanel.classList.add('hidden');
        saveCurrentPlaybackProgress();
        const label = `S${pad2(target.season)}E${pad2(target.episode)}`;
        showToast(`A procurar fonte para ${label}...`);
        el.playerLoadingOverlay.classList.remove('hidden');
        el.playerLoadingText.textContent = `A procurar fonte para ${label}...`;
        el.playerLoadingSub.textContent = 'A consultar os add-ons com a mesma qualidade do episódio anterior';

        let pick;
        if (ctx.nextPick && ctx.nextPick.target.season === target.season && ctx.nextPick.target.episode === target.episode) pick = ctx.nextPick.stream;
        else {
          const streams = await fetchStreamsFor(ctx.item, target.season, target.episode);
          const sMap = await getSeriesEpisodesMap(ctx.item);
          const otherTitles = ((sMap && sMap[target.season]) || []).filter(e => e.episode !== target.episode).map(e => e.title);
          pick = pickBestStream(streams, ctx.stream && ctx.stream.resolution, Boolean(ctx.stream && ctx.stream.directUrl), target.title, otherTitles);
        }
        if (myTargetTok !== state._jumpToken) return;
        if (!pick) {
          el.playerLoadingOverlay.classList.add('hidden');
          showToast(`Nenhuma fonte encontrada para ${label}.`);
          return;
        }

        if (state.selectedItem && state.selectedItem.imdbId === ctx.item.imdbId) {
          state.selectedSeason = target.season;
          state.selectedEpisode = target.episode;
        }
        const saved = state.watchProgressMap[getProgressKey(ctx.item.imdbId, 'series', target.season, target.episode)];
        launchVideoPlayer({
          item: ctx.item,
          season: target.season,
          episode: target.episode,
          episodeTitle: target.title,
          stream: pick,
          resumeSeconds: saved && !saved.completed ? saved.currentTime : 0
        });

        if (opts && opts.evictPrev && opts.evictPrev.hash && Number.isInteger(opts.evictPrev.idx)) {
          const E = window.macstreamApp && window.macstreamApp.engineUrl;
          const prevHash = String(opts.evictPrev.hash).toLowerCase();
          const prevIdx = opts.evictPrev.idx;
          const pickHash = pick && pick.infoHash ? String(pick.infoHash).toLowerCase() : '';
          const pickIdx = pick && Number.isInteger(pick.fileIdx) ? pick.fileIdx : null;
          const hasExplicitTorrent = Boolean(pickHash && pickIdx !== null);
          const resolvedDistinct = Boolean(
            (pick && pick.directUrl) ||
            (hasExplicitTorrent && (pickHash !== prevHash || pickIdx !== prevIdx))
          );
          if (E && resolvedDistinct) {
            fetch(`${E}/cache-remove/${prevHash}/${prevIdx}`, { method: 'POST' })
              .then(r => {
                if (r && !r.ok && r.status !== 409) {
                  console.warn('[cache] falha ao remover episódio anterior em playEpisodeTarget:', prevHash, prevIdx, r.status);
                }
              })
              .catch(e => {
                console.warn('[cache] erro de rede ao remover episódio anterior:', e && e.message ? e.message : e);
              });
          }
        }
      }

      function jumpToNextEpisodeNow() { return jumpToEpisode(1); }

      // ----- Vistos por episódio: tudo o que vem antes do ponto mais avançado conta como visto -----
      function epCmp(s1, e1, s2, e2) { return s1 !== s2 ? s1 - s2 : e1 - e2; }
      function furthestWatched(imdbId) {
        let best = null;
        Object.values(state.watchProgressMap).forEach(r => {
          if (r.imdbId !== imdbId || r.type !== 'series') return;
          if (!(r.completed || r.currentTime > 60)) return;
          if (!best || epCmp(r.season || 1, r.episode || 1, best.season || 1, best.episode || 1) > 0) best = r;
        });
        return best;
      }
      function setEpisodeWatched(item, ep, val, quiet) {
        const key = getProgressKey(item.imdbId, 'series', ep.season, ep.episode);
        const old = state.watchProgressMap[key] || {};
        const rec = {
          key, imdbId: item.imdbId, type: 'series', title: item.title, poster: item.poster, backdrop: item.backdrop,
          season: ep.season, episode: ep.episode, episodeTitle: ep.title || '',
          currentTime: val ? (old.currentTime || 0) : 0, duration: old.duration || 0,
          completed: val, manual: val ? 'watched' : 'unwatched',
          updatedAt: val ? Date.now() : 0
        };
        state.watchProgressMap[key] = rec;
        CineDB.put('watch_progress', rec);
        if (!quiet) { renderSeasonTabsAndEpisodes(); renderContinueWatchingRow(); renderHomeRows(); showToast(val ? `S${pad2(ep.season)}E${pad2(ep.episode)} marcado como visto ✓` : `S${pad2(ep.season)}E${pad2(ep.episode)} marcado como por ver`); }
      }
      function isEpisodeWatched(imdbId, s, e) {
        const r = state.watchProgressMap[getProgressKey(imdbId, 'series', s, e)];
        if (r && r.manual === 'unwatched') return false;
        if (r && (r.completed || r.manual === 'watched')) return true;
        const f = furthestWatched(imdbId);
        return !!f && epCmp(s, e, f.season || 1, f.episode || 1) < 0;
      }
      function isSeriesFullyWatched(imdbId, mapArg) {
        const map = mapArg || state.episodesCache[imdbId] || (state.cwMaps && state.cwMaps[imdbId]);
        if (!map) return false;
        const seasons = Object.keys(map).map(Number).filter(s => s > 0);
        if (!seasons.length) return false;
        return seasons.every(s => {
          const eps = map[s] || [];
          return eps.length > 0 && eps.every(e => isEpisodeWatched(imdbId, e.season || s, e.episode));
        });
      }
      function markEarlierEpisodesWatched(rec) {
        Object.values(state.watchProgressMap).forEach(r => {
          if (r.imdbId !== rec.imdbId || r.type !== 'series' || r.completed || r.manual === 'unwatched') return;
          if (epCmp(r.season || 1, r.episode || 1, rec.season || 1, rec.episode || 1) < 0) {
            r.completed = true;
            CineDB.put('watch_progress', r);
          }
        });
      }

      // ----- Painel de episódios dentro do player -----
      function renderPlayerCacheMapBar(pieceMap) {
        const host = document.getElementById('playerCacheMapBar');
        if (!host) return;
        if (!Array.isArray(pieceMap) || !pieceMap.length) { host.innerHTML = ''; return; }
        host.innerHTML = pieceMap.map(v => `<span style="flex:1;height:100%;background:${v >= 0.85 ? '#10b981' : (v > 0.08 ? '#f59e0b' : 'transparent')}"></span>`).join('');
      }

      async function renderPlayerEpisodes(season) {
        const ctx = state.playingContext;
        if (!ctx || !ctx.item) return;
        const map = await getSeriesEpisodesMap(ctx.item);
        const sel = document.getElementById('playerEpSeasonSelect');
        const list = document.getElementById('playerEpList');
        const seasons = Object.keys(map).map(Number).sort((a, b) => a - b);
        const targetSeason = seasons.includes(Number(season)) ? Number(season) : (seasons[0] || 1);
        sel.innerHTML = seasons.map(n => `<option value="${n}" ${n === targetSeason ? 'selected' : ''}>Temporada ${n} (${(map[n] || []).length} ep)</option>`).join('');
        sel.value = String(targetSeason);
        list.innerHTML = '';
        season = targetSeason;
        (map[season] || []).forEach(ep => {
          const isCur = ep.season === ctx.season && ep.episode === ctx.episode;
          const rec = state.watchProgressMap[getProgressKey(ctx.item.imdbId, 'series', ep.season, ep.episode)];
          const pct = rec && rec.duration > 0 && !rec.completed ? Math.min(100, Math.round(rec.currentTime / rec.duration * 100)) : 0;
          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'w-full text-left p-2.5 rounded-xl border flex items-center gap-2 ' + (isCur ? 'ms-badge-accent' : 'bg-white/5 hover:bg-white/10 border-white/10');
          row.setAttribute('aria-label', `Episódio ${ep.episode}: ${ep.title}${isCur ? ' (a reproduzir)' : ''}`);
          row.innerHTML = `
            <span class="font-mono text-[11px] ms-text-muted w-7 shrink-0">E${pad2(ep.episode)}</span>
            <span class="flex-1 min-w-0">
              <span class="block text-xs font-semibold text-white truncate">${esc(ep.title)}</span>
              ${pct ? `<span class="block mt-1 ms-progress-track"><span class="block h-full ms-dot-warn rounded" style="width:${pct}%"></span></span>` : ''}
            </span>
            ${isCur ? '<span class="text-[10px] ms-text-accent font-bold">▶ A ver</span>' : (isEpisodeWatched(ctx.item.imdbId, ep.season, ep.episode) ? '<span class="text-[10px] ms-text-ok font-bold">✓</span>' : '')}`;
          row.addEventListener('click', () => { if (!isCur) playEpisodeTarget(ctx, ep); });
          list.appendChild(row);
        });
      }
      function togglePlayerEpisodesPanel() {
        const ctx = state.playingContext;
        const panel = document.getElementById('playerEpisodesPanel');
        if (!ctx || ctx.item.type !== 'series') return;
        if (!panel.classList.contains('hidden')) { panel.classList.add('hidden'); return; }
        panel.classList.remove('hidden');
        renderPlayerEpisodes(ctx.season || 1);
      }

      function initSearchSuggest() {
        const input = el.globalSearchInput, box = document.getElementById('searchSuggest');
        const render = () => {
          const q = input.value.trim().toLowerCase();
          const recent = lsGet('ms_recent', []) || [];
          if (!q) {
            if (!recent.length) { box.classList.add('hidden'); return; }
            box.innerHTML = recent.map((r, i) => `<button type="button" data-i="${i}" class="w-full text-left px-3 py-2 hover:bg-white/10 ms-text-ink">🕘 ${esc(r)}</button>`).join('');
            box.querySelectorAll('button').forEach(b => b.addEventListener('mousedown', (ev) => {
              ev.preventDefault();
              input.value = recent[parseInt(b.getAttribute('data-i'), 10)];
              input.dispatchEvent(new Event('input'));
              box.classList.add('hidden');
            }));
            box.classList.remove('hidden');
            return;
          }
          const cineMatches = state.catalog.filter(c => String(c.title).toLowerCase().includes(q) || String(c.cast || '').toLowerCase().includes(q)).slice(0, 5);
          const iptvMatches = (typeof searchIptvIndex === 'function' ? searchIptvIndex(q) : []).slice(0, 5);
          const cachedMatches = (state.episodeCacheItems || []).filter(ci =>
            String(ci.title || '').toLowerCase().includes(q) ||
            String(ci.name || '').toLowerCase().includes(q)
          ).slice(0, 3);
          const quickCmds = [
            { id: 'cmd-ws', label: 'Abrir Vista Workspace IPTV (Portais + Grelha)', keywords: 'workspace iptv portais grelha zeus', run: () => { setAppMode('iptv'); setIptvViewMode('workspace'); } },
            { id: 'cmd-cards', label: 'Abrir Vista Cartões IPTV (EPG Visual)', keywords: 'cartoes cards iptv epg', run: () => { setAppMode('iptv'); setIptvViewMode('cards'); } },
            { id: 'cmd-multi', label: 'Ativar/Desativar Duplo Ecrã Multiview', keywords: 'duplo ecra multiview pip desporto', run: () => { el.headerMultiViewBtn.click(); } },
            { id: 'cmd-addons', label: 'Abrir Loja Curada de Add-ons & Configurador Debrid', keywords: 'addons loja torrentio debrid stremio configuracoes', run: () => { el.openSettingsModalBtn.click(); } }
          ].filter(cmd => cmd.keywords.includes(q.replace(/^>\s*/, '')) || cmd.label.toLowerCase().includes(q.replace(/^>\s*/, ''))).slice(0, 3);

          if (!cineMatches.length && !iptvMatches.length && !cachedMatches.length && !quickCmds.length) { box.classList.add('hidden'); return; }
          let out = '';
          if (quickCmds.length) {
            out += `<div class="px-3 py-1 ms-bg text-[10px] font-bold uppercase ms-text-ok">Comandos Rápidos (Command-K)</div>`;
            quickCmds.forEach((cmd, idx) => {
              out += `<div role="option" tabindex="0" data-qcmd="${idx}" class="px-3 py-2 hover:bg-white/10 flex items-center justify-between gap-2 cursor-pointer border-b border-white/5"><span class="truncate ms-text-ink font-medium">${esc(cmd.label)}</span><span class="text-[10px] ms-text-ok font-mono">⏎ Executar</span></div>`;
            });
          }
          if (cachedMatches.length) {
            out += `<div class="px-3 py-1 ms-bg text-[10px] font-bold uppercase ms-text-warn">Episódios em Cache no Disco (0ms)</div>`;
            cachedMatches.forEach((ci, idx) => {
              const epTag = (ci.season && ci.episode) ? ` S${pad2(ci.season)}E${pad2(ci.episode)}` : '';
              out += `<div role="option" tabindex="0" data-cacheidx="${idx}" class="px-3 py-2 hover:bg-white/10 flex items-center justify-between gap-2 cursor-pointer border-b border-white/5"><span class="truncate ms-text-ink font-semibold">${esc((ci.title || ci.name) + epTag)}</span><span class="text-[10px] ms-text-warn font-bold">▶ Disco ${Math.round((ci.progress || 0) * 100)}%</span></div>`;
            });
          }
          if (cineMatches.length) {
            out += `<div class="px-3 py-1 ms-bg text-[10px] font-bold uppercase ms-text-accent">Filmes e Séries</div>`;
            cineMatches.forEach((c, idx) => {
              out += `<div role="option" tabindex="0" data-cidx="${idx}" class="px-3 py-2 hover:bg-white/10 flex items-center justify-between gap-2 cursor-pointer border-b border-white/5"><span class="truncate ms-text-ink font-semibold">${c.type === 'series' ? 'SÉRIE' : 'FILME'} · ${esc(c.title)} <span class="ms-text-muted font-normal">(${esc(c.year || '')}) ★ ${esc(c.rating || '')}</span></span><button type="button" data-splay="${idx}" class="px-2 py-0.5 rounded ms-btn-primary text-[10px] font-bold" aria-label="Reproduzir ${esc(c.title)}">▶ Ver</button></div>`;
            });
          }
          if (iptvMatches.length) {
            out += `<div class="px-3 py-1 ms-bg text-[10px] font-bold uppercase ms-text-accent">Canais IPTV &amp; EPG em Direto</div>`;
            iptvMatches.forEach((ch, idx) => {
              const epgSub = (ch.epgNow && ch.epgNow.title && ch.epgNow.title !== ch.name) ? ` • <span class="ms-text-ok">${esc(ch.epgNow.title)}</span>` : '';
              out += `<div role="option" tabindex="0" data-iidx="${idx}" class="px-3 py-2 hover:bg-white/10 flex items-center justify-between gap-2 cursor-pointer border-b border-white/5"><span class="truncate ms-text-ink">${esc(ch.name)}${epgSub}</span><span class="text-[10px] ms-text-accent font-bold">▶ Direto</span></div>`;
            });
          }
          box.innerHTML = out;
          const bindOptionKeyboard = (row) => {
            if (!row) return;
            row.addEventListener('keydown', (ev) => {
              if (!ev) return;
              if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
                if (typeof ev.preventDefault === 'function') ev.preventDefault();
                const opts = Array.from(box.querySelectorAll('[role="option"]') || []);
                if (!opts.length) return;
                const curIdx = opts.indexOf(row);
                const nextIdx = ev.key === 'ArrowDown'
                  ? (curIdx + 1) % opts.length
                  : (curIdx <= 0 ? opts.length - 1 : curIdx - 1);
                if (opts[nextIdx] && typeof opts[nextIdx].focus === 'function') opts[nextIdx].focus();
                return;
              }
              if (ev.key === 'Escape') {
                box.classList.add('hidden');
                if (typeof input.focus === 'function') input.focus();
                return;
              }
              if (ev.key !== 'Enter' && ev.key !== ' ') return;
              const target = ev.target;
              if (target && target !== row) {
                const isChildCtrl = (typeof target.closest === 'function' && target.closest('[data-splay],button,input,select,textarea,a'))
                  || /^(BUTTON|INPUT|SELECT|TEXTAREA|A)$/i.test(String(target.tagName || ''));
                if (isChildCtrl) return;
              }
              if (ev.key === ' ' && typeof ev.preventDefault === 'function') ev.preventDefault();
              if (typeof row.click === 'function') row.click();
            });
          };
          const wireOptionRow = (row, runAction) => {
            let lastMouseMs = 0;
            row.addEventListener('mousedown', (ev) => {
              lastMouseMs = Date.now();
              ev.preventDefault();
              runAction(ev);
            });
            row.addEventListener('click', (ev) => {
              if (Date.now() - lastMouseMs < 300) return;
              runAction(ev);
            });
            bindOptionKeyboard(row);
          };
          box.querySelectorAll('[data-qcmd]').forEach(row => {
            const cmd = quickCmds[parseInt(row.getAttribute('data-qcmd'), 10)];
            wireOptionRow(row, () => {
              box.classList.add('hidden');
              if (cmd && cmd.run) cmd.run();
            });
          });
          box.querySelectorAll('[data-cacheidx]').forEach(row => {
            const ci = cachedMatches[parseInt(row.getAttribute('data-cacheidx'), 10)];
            wireOptionRow(row, () => {
              box.classList.add('hidden');
              if (ci) quickPlayItemDirect({ imdbId: ci.imdbId, title: ci.title || ci.name, type: ci.season ? "series" : "movie" }, ci.season || 1, ci.episode || 1, 0, ci.name);
            });
          });
          box.querySelectorAll('[data-cidx]').forEach(row => {
            const it = cineMatches[parseInt(row.getAttribute('data-cidx'), 10)];
            wireOptionRow(row, (ev) => {
              box.classList.add('hidden');
              if (state.appMode !== 'cine') setAppMode('cine');
              if (ev && ev.target && typeof ev.target.closest === 'function' && ev.target.closest('[data-splay]')) quickPlayItemDirect(it);
              else openDetailDrawer(it);
            });
          });
          box.querySelectorAll('[data-iidx]').forEach(row => {
            const ch = iptvMatches[parseInt(row.getAttribute('data-iidx'), 10)];
            wireOptionRow(row, () => {
              box.classList.add('hidden');
              if (state.appMode !== 'iptv') setAppMode('iptv');
              playIptvChannelById(ch.id);
            });
          });
          box.classList.remove('hidden');
          return;
        };
        const _unused_old = () => {
          const q = input.value.trim().toLowerCase();
          const recent = lsGet('ms_recent', []) || [];
          const rows = [];
          if (!q) recent.forEach(r => rows.push({ t: r, label: '🕘 ' + r }));
          else {
            recent.filter(r => r.toLowerCase().includes(q) && r.toLowerCase() !== q).slice(0, 2).forEach(r => rows.push({ t: r, label: '🕘 ' + r }));
            state.catalog.filter(c => String(c.title).toLowerCase().includes(q)).slice(0, 6).forEach(c => rows.push({ t: c.title, label: `${c.type === 'series' ? '📺' : '🎬'} ${esc(c.title)} <span class="ms-text-muted">${esc(c.year || '')}</span>`, raw: true }));
          }
          if (!rows.length) { box.classList.add('hidden'); return; }
          box.innerHTML = rows.map((r, i) => `<button type="button" data-i="${i}" class="w-full text-left px-3 py-2 hover:bg-white/10 ms-text-ink">${r.raw ? r.label : esc(r.label)}</button>`).join('');
          box.querySelectorAll('button').forEach(b => b.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            input.value = rows[parseInt(b.getAttribute('data-i'), 10)].t;
            input.dispatchEvent(new Event('input'));
            box.classList.add('hidden');
          }));
          box.classList.remove('hidden');
        };
        let _suggestTimer = null;
        const renderDebounced = () => {
          clearTimeout(_suggestTimer);
          _suggestTimer = setTimeout(render, 110);
        };
        input.addEventListener('focus', render);
        input.addEventListener('input', renderDebounced);
        input.addEventListener('blur', () => setTimeout(() => {
          if (typeof box.contains === 'function' && document.activeElement && box.contains(document.activeElement)) return;
          box.classList.add('hidden');
        }, 120));
        input.addEventListener('keydown', (ev) => {
          if (ev.key === 'ArrowDown' && !box.classList.contains('hidden')) {
            const firstOpt = (typeof box.querySelector === 'function' && box.querySelector('[role="option"]'))
              || (Array.from(box.querySelectorAll('[role="option"]') || [])[0]);
            if (firstOpt) {
              if (typeof ev.preventDefault === 'function') ev.preventDefault();
              if (typeof firstOpt.focus === 'function') firstOpt.focus();
              return;
            }
          }
          if (ev.key === 'Escape') box.classList.add('hidden');
          if (ev.key === 'Enter' && input.value.trim().length >= 2 && !input.value.startsWith('magnet:')) {
            if (!state.privateMode) {
              const list = [input.value.trim(), ...(lsGet('ms_recent', []) || []).filter(x => x.toLowerCase() !== input.value.trim().toLowerCase())].slice(0, 6);
              lsSet('ms_recent', list);
            }
            box.classList.add('hidden');
          }
        });
      }

      async function copyDiagnosticReport() {
        const app = window.macstreamApp;
        const L = [];
        L.push(`MacStream ${(app && app.version) || '(browser)'} — ${new Date().toISOString()}`);
        L.push(navigator.userAgent);
        if (app && app.engineUrl) {
          try {
            const rep = await fetch(`${app.engineUrl}/report`).then(r => r.json());
            if (rep && typeof rep === 'object') {
              const rssMb = rep.memory && Number.isFinite(rep.memory.rssBytes) ? (rep.memory.rssBytes / (1024 * 1024)).toFixed(1) : '?';
              const heapMb = rep.memory && Number.isFinite(rep.memory.heapUsedBytes) ? (rep.memory.heapUsedBytes / (1024 * 1024)).toFixed(1) : '?';
              const bat = rep.battery ? 'ON' : 'AC';
              const st = rep.streams || {};
              const fp = rep.ffmpegProcs || {};
              const ffTotal = Object.values(fp).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
              const isNetOffline = (typeof navigator !== 'undefined' && navigator.onLine === false) || Boolean(typeof state !== 'undefined' && state && state.isOffline);
              const netState = isNetOffline ? 'Offline' : 'Online';
              const cInf = rep.cache || {};
              const diskFreeGb = Number.isFinite(cInf.diskFreeBytes) ? (cInf.diskFreeBytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB' : '?';
              const lowDiskCnt = Number.isFinite(cInf.remuxSkippedLowDisk) ? cInf.remuxSkippedLowDisk : 0;
              const apc = rep.audioProbeCache && typeof rep.audioProbeCache === 'object' ? rep.audioProbeCache : null;
              const apcStr = apc ? ` | AudioCache: env=${apc.envelope ?? 0} sil=${apc.silence ?? 0} win=${apc.goodWindowStart ?? 0}${apc.vad !== undefined ? ` vad=${apc.vad}` : ''}` : '';
              const mc = rep.metaCache && typeof rep.metaCache === 'object' ? rep.metaCache : null;
              const mcStr = mc ? ` | MetaCache: tr=${mc.tracks ?? 0} vh=${mc.videoHash ?? 0} sub=${mc.extractedSub ?? 0} kf=${mc.keyframe ?? 0} tb=${mc.torrentBuf ?? 0}` : '';
              L.push(`--- telemetria: RAM ${rssMb}/${heapMb} MB (RSS/Heap) | Bateria ${bat} | Streams refs=${st.activeStreamRefs ?? 0} pumps=${st.activePumps ?? 0} deferred=${st.deferredRemux ?? 0} | FFmpeg ativos=${ffTotal} | Rede: ${netState} | Disco livre: ${diskFreeGb}${lowDiskCnt ? ` (remux adiado: ${lowDiskCnt})` : ''}${apcStr}${mcStr}`);
              if (typeof rep.cacheDir === 'string') {
                rep.cacheDir = rep.cacheDir.replace(/\/Users\/[^/\s"'`]+\//g, '~/');
              }
            }
            L.push('--- motor', JSON.stringify(rep, null, 1));
          } catch (e) {
            console.warn('[diag] falha ao recolher /report:', e && e.message ? e.message : e);
            L.push('--- motor: sem resposta (' + (e && e.message) + ')');
          }
        }
        try {
          const ctx = state.playingContext;
          if (ctx && ctx.item) {
            const v = el.cineVideoPlayer;
            L.push('--- reprodução', JSON.stringify({
              titulo: ctx.item.title, temporada: ctx.season, episodio: ctx.episode,
              fonte: ctx.stream && ctx.stream.title, modoCompat: !!state.compat,
              compat: state.compat ? { offset: state.compat.offset, audio: state.compat.audio } : null,
              tempo: Math.round(pbCur()), duracao: Math.round(pbDur()),
              video: v ? { w: v.videoWidth, h: v.videoHeight, readyState: v.readyState, erro: v.error && v.error.code } : null,
              legendas: (state.subtitleTracks || []).map(t => ({ cod: t.code, off: t.offset, esc: t.scale }))
            }));
          }
        } catch (e) { console.warn('[player-progress] recolher contexto de reprodução falhou:', e && e.message ? e.message : e); }
        L.push('--- consola', (window.__msLog || []).slice(-150).join('\n'));
        let text = L.join('\n');
        try { const tk = String((app && app.engineUrl) || '').split('/').filter(Boolean).pop(); if (tk && tk.length >= 16) text = text.split(tk).join('<TOKEN>'); } catch (e) { console.warn('[diag] redação token falhou:', e && e.message ? e.message : e); }
        try {
          const secrets = [
            state.xtreamConfig && state.xtreamConfig.password,
            state.xtreamConfig && state.xtreamConfig.password ? encodeURIComponent(state.xtreamConfig.password) : '',
            state.debridApiKey,
            state.debridApiKey ? encodeURIComponent(state.debridApiKey) : '',
            state.tmdbApiKey,
            state.tmdbApiKey ? encodeURIComponent(state.tmdbApiKey) : '',
            state.subdlApiKey,
            state.subdlApiKey ? encodeURIComponent(state.subdlApiKey) : ''
          ];
          for (const sec of secrets) {
            if (sec && String(sec).length >= 3) text = text.split(String(sec)).join('<REDACTED>');
          }
          text = text.replace(/([?&](?:password|api_key|token)=)[^&\s"'`]+/gi, '$1<REDACTED>');
          text = text.replace(/(\/(?:live|movie|series)\/[^/\s]+\/)([^/\s]+)(\/)/gi, '$1<REDACTED>$3');
          text = text.replace(/(\|(?:realdebrid|alldebrid|premiumize|debridlink|torbox)=)[^|\s/"'`]+/gi, '$1<REDACTED>');
          text = text.replace(/\/Users\/[^/\s"'`]+\//g, '~/');
        } catch (e) {
          console.warn('[diag] falha na redação de segredos:', e && e.message ? e.message : e);
        }
        try { await navigator.clipboard.writeText(text); showToast('📋 Relatório copiado — cola-o na conversa.'); }
        catch (e) { showToast('Não consegui copiar o relatório.'); }
      }

      async function refreshCacheLabel() {
        const btn = document.getElementById('clearCacheBtn');
        const app = window.macstreamApp;
        if (!btn || !app || !app.cacheSize) return;
        btn.classList.remove('hidden');
        try {
          const r = await fetch(`${app.engineUrl}/cache`).then(x => x.json()).catch(() => ({ bytes: 0 }));
          const chromium = await app.cacheSize();
          const total = (r.bytes || 0) + (chromium || 0);
          btn.textContent = `🧹 Libertar espaço (${total > 1073741824 ? (total / 1073741824).toFixed(1) + ' GB' : Math.round(total / 1048576) + ' MB'})`;
        } catch (e) { console.warn('[player-progress] atualizar label de cache falhou:', e && e.message ? e.message : e); }
      }
      async function clearAppCache() {
        const app = window.macstreamApp;
        if (!app) return;
        try { await fetch(`${app.engineUrl}/clear`).catch(() => {}); await app.clearCache(); showToast('Espaço libertado.'); } catch (e) { console.warn('[player] clearCache falhou:', e && e.message ? e.message : e); }
        refreshCacheLabel();
      }

      function onPlayerTimeUpdate() {
        const c = onPlayerTimeUpdate._cache || (onPlayerTimeUpdate._cache = {
          playedBar: null, fastSeekBadge: null, curText: '', durText: '', permille: -1, bufAt: 0
        });
        const v = el.cineVideoPlayer;
        if (v && !v.paused && !v.seeking && v.readyState >= 3) {
          clearTimeout(state.bufferStatusTimer);
          if (!c.fastSeekBadge || c.fastSeekBadge.isConnected === false) {
            c.fastSeekBadge = document.getElementById('playerFastSeekBadge');
          }
          if (c.fastSeekBadge && !c.fastSeekBadge.classList.contains('hidden')) {
            c.fastSeekBadge.classList.add('hidden');
          }
        }
        const now = Date.now();
        const rawCur = (state.compat ? state.compat.offset : 0) + (v.currentTime || 0);
        if (state.seekLockUntil && state.seekTarget != null) {
          if (Math.abs(rawCur - state.seekTarget) < 2.2 || now >= state.seekLockUntil) {
            state.seekLockUntil = 0;
          }
        }
        const cur = pbCur(), dur = pbDur();
        const curText = formatTime(cur);
        if (curText !== c.curText) {
          c.curText = curText;
          el.playerCurrentTime.textContent = curText;
        }
        let durText;
        if (state.showFinishTime && dur > 0) {
          const rate = (el.cineVideoPlayer && el.cineVideoPlayer.playbackRate) || 1;
          const remMs = Math.max(0, ((dur - cur) * 1000) / rate);
          const endDt = new Date(now + remMs);
          durText = `Termina ${String(endDt.getHours()).padStart(2, '0')}:${String(endDt.getMinutes()).padStart(2, '0')}`;
        } else {
          durText = formatTime(dur);
        }
        if (durText !== c.durText) {
          c.durText = durText;
          el.playerDurationTime.textContent = durText;
        }
        if (dur > 0) {
          const frac = Math.max(0, Math.min(1, cur / dur));
          const permille = Math.round(frac * 1000);
          if (permille !== c.permille) {
            c.permille = permille;
            if (!state.seeking) el.playerSeekInput.value = String(permille);
            if (!c.playedBar || c.playedBar.isConnected === false) {
              c.playedBar = document.getElementById('playerPlayedBar');
            }
            if (c.playedBar) c.playedBar.style.width = (permille / 10) + '%';
          }
        }
        if ((v && v.paused) || (now - c.bufAt) >= 500) {
          c.bufAt = now;
          updateBufferBar();
        }
        if (now - (state.lastTick || 0) < 3000) return;
        state.lastTick = now;
        const ctx = state.playingContext;
        if (!ctx || !ctx.item) return;
        // ponto guardado de forma síncrona (sobrevive a fechar a app de repente)
        try { localStorage.setItem('ms_lastpos', JSON.stringify({ key: getProgressKey(ctx.item.imdbId, ctx.item.type, ctx.season, ctx.episode), currentTime: cur, duration: dur, updatedAt: now })); } catch (e) { console.warn('[player] gravar ms_lastpos falhou:', e && e.message ? e.message : e); }
        // Saltar Intro Inteligente (usa deteção acústica/capítulos de /detect-intro ou preferência guardada por série)
        const btn = document.getElementById('skipIntroBtn');
        if (ctx.item.type === 'series') {
          const det = ctx.detectedIntro;
          const pref = lsGet('ms_intro_' + ctx.item.imdbId, null);
          let vis = false;
          let ariaLabel = 'Saltar introdução';
          if (det && det.ok && det.endSec > det.startSec) {
            vis = (cur >= Math.max(0, det.startSec - 2) && cur <= det.endSec - 2);
            if (vis) {
              const targetTxt = formatTime(det.endSec);
              btn.textContent = `⏭ Saltar Intro (${targetTxt})`;
              ariaLabel = `Saltar introdução para ${targetTxt}`;
            }
          } else if (pref) {
            vis = (cur >= pref.at - 12 && cur <= pref.at + 35);
            if (vis) {
              const lenSec = pref.len || 32;
              btn.textContent = `⏭ Saltar Intro (+${lenSec}s)`;
              ariaLabel = `Saltar introdução, avançar ${lenSec} segundos`;
            }
          } else {
            vis = (cur >= 3 && cur <= 210);
            if (vis) btn.textContent = '⏭ Saltar Intro';
          }
          if (vis && btn && typeof btn.setAttribute === 'function') btn.setAttribute('aria-label', ariaLabel);
          btn.classList.toggle('hidden', !vis);
        } else btn.classList.add('hidden');
        // Cartão "A seguir": nos últimos 25 s
        if (ctx.item.type === 'series' && dur > 600 && dur - cur <= 25 && !ctx.upNextShown) { ctx.upNextShown = true; triggerUpNextEpisodePrompt(); }
        // Preload do próximo episódio: regra única e simples.
        // Arranca (episódio completo, sem limites) quando o atual está 100% em disco OU faltam <= 30 min (com duração real conhecida!).
        if (ctx.item.type === 'series' && cur >= 10) {
          const tel = state.lastTel || {};
          const rawVideoDur = (el.cineVideoPlayer && isFinite(el.cineVideoPlayer.duration) && el.cineVideoPlayer.duration > 0) ? el.cineVideoPlayer.duration : 0;
          const realDur = (state.compat && state.compat.duration > 0) ? state.compat.duration : (rawVideoDur || state.engineTrackDuration || 0);
          const hasRealDurForPreload = realDur >= 300;
          const primaryDiskComplete = Boolean(
            (state.engineInfo && state.engineInfo.diskComplete) ||
            tel.remuxReady ||
            (typeof tel.progress === 'number' && tel.progress >= 0.99)
          );
          if (!ctx.preloadStarted && !tel.remuxing && (!ctx.preloadRetryAfter || Date.now() >= ctx.preloadRetryAfter) && (primaryDiskComplete || (hasRealDurForPreload && (realDur - cur) <= 1800))) {
            ctx.preloadStarted = true;
            ctx.preloadFull = true;
            preloadNextEpisode(ctx, { full: true });
          } else if (ctx.preloadStarted && !ctx.preloadVerified && !ctx._preloadCheckInFlight && ctx.nextPick && ctx.nextPick.target && ctx.preloadStartedAt && (now - ctx.preloadStartedAt) >= 45000) {
            const E = window.macstreamApp && window.macstreamApp.engineUrl;
            if (E) {
              ctx._preloadCheckInFlight = true;
              const nt = ctx.nextPick.target;
              const ns = ctx.nextPick.stream || {};
              const nh = ns.infoHash ? String(ns.infoHash).toLowerCase() : '';
              fetch(`${E}/cache-info`).then(r => r.ok ? r.json() : null).then((d) => {
                ctx._preloadCheckInFlight = false;
                if (!d || !d.ok || !Array.isArray(d.items) || ctx !== state.playingContext) return;
                const found = d.items.some(it => it && (
                  (it.imdbId === ctx.item.imdbId && Number(it.season) === Number(nt.season) && Number(it.episode) === Number(nt.episode)) ||
                  (nh && it.infoHash && it.infoHash.toLowerCase() === nh && (!Number.isInteger(ns.fileIdx) || Number(it.fileIdx) === Number(ns.fileIdx)))
                ) && (it.completed || it.activeInSwarm || Number(it.progress || 0) > 0.005));
                if (found) {
                  ctx.preloadVerified = true;
                } else if ((ctx.preloadRetryCount || 0) < 3) {
                  ctx.preloadRetryCount = (ctx.preloadRetryCount || 0) + 1;
                  ctx.preloadStarted = false;
                  ctx.preloadStartedAt = 0;
                  ctx.preloadRetryAfter = Date.now() + 10000;
                } else {
                  ctx.preloadVerified = true;
                }
              }).catch(() => { ctx._preloadCheckInFlight = false; });
            }
          }
        }
      }

      function updateBufferBar() {
        const v = el.cineVideoPlayer;
        const dur = pbDur();
        let bar = updateBufferBar._bar;
        if (!bar || bar.isConnected === false) {
          bar = document.getElementById('playerBufferBar');
          updateBufferBar._bar = bar;
        }
        if (!bar || !(dur > 0)) return;
        const off = state.compat ? state.compat.offset : 0;
        let end = 0;
        for (let i = 0; i < v.buffered.length; i++) { if (v.buffered.start(i) <= v.currentTime + 0.5 && v.buffered.end(i) >= v.currentTime) end = v.buffered.end(i); }
        const w = Math.min(100, Math.round(((off + end) / dur) * 1000) / 10) + '%';
        if (w !== updateBufferBar._lastW) {
          updateBufferBar._lastW = w;
          bar.style.width = w;
        }
      }

      function skipIntro() {
        const ctx = state.playingContext;
        if (!ctx || !ctx.item) return;
        const pos = pbCur();
        const det = ctx.detectedIntro;
        if (det && det.ok && det.endSec > pos + 2) {
          pbSeek(det.endSec);
          lsSet('ms_intro_' + ctx.item.imdbId, { at: det.startSec, len: Math.round(det.endSec - det.startSec) });
          syncUserStateToDisk();
          showPlayerOsd(`⏭ Intro saltada para ${formatTime(det.endSec)}`);
          document.getElementById('skipIntroBtn').classList.add('hidden');
          return;
        }
        const pref = lsGet('ms_intro_' + ctx.item.imdbId, null);
        const isSitcom = /office|bear|parks|friends|seinfeld|brooklyn|lasso/i.test(ctx.item.title || '');
        const len = pref ? pref.len : (isSitcom ? 32 : 75);
        pbSeek(pos + len);
        lsSet('ms_intro_' + ctx.item.imdbId, { at: pos, len });
        syncUserStateToDisk();
        showPlayerOsd(`⏭ Intro saltada (+${len}s)`);
        document.getElementById('skipIntroBtn').classList.add('hidden');
      }

      // Tamanho da imagem: 0 Ajustar (barras pretas), 1 Ampliar (cresce p/ cima e baixo, corta pouco), 2 Preencher (sem barras)
      const FIT_NAMES = ['Ajustar', 'Ampliar', 'Preencher'];
      function getFitMode() { const n = parseInt(lsGet('ms_fit', 1), 10); return n >= 0 && n <= 2 ? n : 1; }
      function applyVideoFit() {
        // Recorta os lados (object-view-box) para a imagem crescer para cima e para baixo; as legendas ficam fixas no fundo
        const v = el.cineVideoPlayer, mode = getFitMode();
        const W = v.clientWidth, H = v.clientHeight, vw = v.videoWidth, vh = v.videoHeight;
        let inset = 0;
        if (W && H && vw && vh && mode > 0 && W / vw <= H / vh) {
          const c = W / vw;
          const Hd = mode === 1 ? Math.min(H, vh * c * 1.15) : H;
          const wCrop = vh * (W / Hd); // largura de origem visível
          inset = Math.max(0, (1 - wCrop / vw) / 2 * 100);
        }
        v.style.objectViewBox = inset > 0.2 ? `inset(0 ${inset.toFixed(2)}% 0 ${inset.toFixed(2)}%)` : '';
        const b = document.getElementById('playerFitBtn');
        if (b) b.textContent = '⤢ ' + FIT_NAMES[mode];
      }
      function cycleVideoFit() {
        const m = (getFitMode() + 1) % 3;
        lsSet('ms_fit', m);
        applyVideoFit();
        showPlayerOsd('⤢ Imagem: ' + FIT_NAMES[m]);
      }

      function updateHudSubtitleOffset(modalEl, hudEl) {
        const modal = modalEl || (el && el.playerModal) || document.getElementById('playerModal');
        const hud = hudEl || document.getElementById('playerBottomHud');
        if (!modal || !modal.style) return 140;
        const h = hud && typeof hud.offsetHeight === 'number' ? hud.offsetHeight : 0;
        const offsetPx = h > 0 ? Math.max(120, Math.ceil(h + 18)) : 140;
        const val = `${offsetPx}px`;
        if (modal._lastHudOffset !== val) {
          modal._lastHudOffset = val;
          modal.style.setProperty('--ms-hud-offset', val);
        }
        return offsetPx;
      }

      function initPlayerExtras() {
        document.body.classList.toggle('is-app', Boolean(window.macstreamApp));
        el.cineVideoPlayer.addEventListener('loadedmetadata', applyVideoFit);
        el.cineVideoPlayer.addEventListener('play', () => {
          document.querySelectorAll('.ms-player-popover[open]').forEach(d => d.removeAttribute('open'));
        });
        el.cineVideoPlayer.addEventListener('seeked', () => {
          try {
            const list = el.cineVideoPlayer.textTracks;
            for (let i = 0; i < list.length; i++) list[i].mode = 'disabled';
            requestAnimationFrame(() => { if (typeof enforceSubtitleSelection === 'function') enforceSubtitleSelection(); });
          } catch (e) { console.warn('[player-progress] reaplicar legendas falhou:', e && e.message ? e.message : e); }
        });
        el.cineVideoPlayer.addEventListener('resize', applyVideoFit);
        window.addEventListener('resize', applyVideoFit);
        if (el.playerDurationTime) {
          el.playerDurationTime.style.cursor = 'pointer';
          el.playerDurationTime.title = 'Clica para alternar Duração / Hora de fim';
          el.playerDurationTime.addEventListener('click', () => {
            state.showFinishTime = !state.showFinishTime;
            updateProgressUI();
          });
        }
        if (typeof applySubtitleScale === 'function' && typeof getSubtitleScale === 'function') {
          applySubtitleScale(getSubtitleScale());
        }
        const subSzMinus = document.getElementById('subSizeMinusBtn');
        const subSzPlus = document.getElementById('subSizePlusBtn');
        if (subSzMinus) subSzMinus.addEventListener('click', () => { if (typeof adjustSubtitleScale === 'function') adjustSubtitleScale(-0.1); });
        if (subSzPlus) subSzPlus.addEventListener('click', () => { if (typeof adjustSubtitleScale === 'function') adjustSubtitleScale(0.1); });
        document.addEventListener('fullscreenchange', () => setTimeout(applyVideoFit, 100));
        document.getElementById('playerFitBtn').addEventListener('click', cycleVideoFit);
        applyVideoFit();
        // --- Áudio ---
        document.getElementById('playerAudioSelect').addEventListener('change', (ev) => {
          const selIdx = parseInt(ev.target.value, 10) || 0;
          state.pendingAudio = selIdx;
          try { const tr = state.tracks && state.engineInfo && state.tracks[state.engineInfo.infoHash + ':' + state.engineInfo.fileIdx]; const a = tr && tr.audio && tr.audio[selIdx]; if (a && a.lang) saveSubPref({ audioLang: a.lang }); } catch (e) { console.warn('[player-progress] guardar idioma de áudio falhou:', e && e.message ? e.message : e); }
          const matchesMp4 = typeof audioMatchesRemux === 'function' && audioMatchesRemux(state.engineInfo, selIdx);
          state._explicitAudioReq = !matchesMp4;
          showToast(matchesMp4 ? '⚡ A voltar ao MP4 em cache (0ms)…' : '🔊 A alternar faixa de áudio...');
          switchPlayerEngineMode(matchesMp4 ? 'engine' : 'compat', pbCur());
        });
        el.cineVideoPlayer.addEventListener('playing', () => {
          const v = el.cineVideoPlayer, ctx = state.playingContext;
          if (!ctx || ctx.autoCompat || state.compat || state.activePlayMode !== 'engine') return;
          setTimeout(() => {
            if (ctx !== state.playingContext || ctx.autoCompat || state.compat || v.paused) return;
            if (!v.muted && v.volume > 0 && typeof v.webkitAudioDecodedByteCount === 'number' && v.webkitAudioDecodedByteCount === 0 && v.currentTime > 2) {
              ctx.autoCompat = true;
              state.pendingAudio = 0;
              showToast('O áudio deste ficheiro não é suportado — a converter…');
              const resumePos = pbCur();
              switchPlayerEngineMode('compat', resumePos < 4.5 ? 0 : resumePos);
            }
          }, 2000);
        });
        // --- Saltar intro / velocidade / dica da barra ---
        document.getElementById('skipIntroBtn').addEventListener('click', skipIntro);
        const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
        window.addEventListener('keydown', (ev) => {
          if (el.playerModal.classList.contains('hidden')) return;
          const tag = (ev.target && ev.target.tagName || '').toLowerCase();
          if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
          const v = el.cineVideoPlayer;
          if (ev.key === ']' || ev.key === '[' || ev.key === '\\') {
            let i = RATES.indexOf(v.playbackRate); if (i < 0) i = 2;
            i = ev.key === ']' ? Math.min(RATES.length - 1, i + 1) : (ev.key === '[' ? Math.max(0, i - 1) : 2);
            v.playbackRate = v.defaultPlaybackRate = RATES[i];
            try { localStorage.setItem('macstream_rate', String(RATES[i])); } catch (e) { console.warn('[player] gravar macstream_rate falhou:', e && e.message ? e.message : e); }
            showPlayerOsd(`⏱ Velocidade ${RATES[i]}x`);
          } else if (ev.key.toLowerCase() === 'i' && !ev.metaKey && !ev.ctrlKey) {
            if (!document.getElementById('skipIntroBtn').classList.contains('hidden')) skipIntro();
          }
        });
        const wrap = document.getElementById('playerSeekWrap'), tip = document.getElementById('playerSeekTip');
        let seekTipRaf = 0;
        wrap.addEventListener('mousemove', (ev) => {
          if (seekTipRaf) return;
          const clientX = ev.clientX;
          seekTipRaf = requestAnimationFrame(() => {
            seekTipRaf = 0;
            const r = wrap.getBoundingClientRect(), d = pbDur();
            if (!(d > 0)) return;
            const x = Math.max(0, Math.min(r.width, clientX - r.left));
            const tipX = Math.max(95, Math.min(r.width - 95, x));
            const hoverSec = (x / r.width) * d;
            const cState = getCachePieceStateAt(hoverSec);
            const cTag = cState === 'disk' ? ' • 🟢 Em Cache no Disco' : (cState === 'part' ? ' • 🟠 A transferir' : ' • ⚪ Na rede');
            tip.textContent = `${formatTime(hoverSec)}${cTag}`;
            tip.style.left = tipX + 'px';
            tip.classList.remove('hidden');
          });
        });
        wrap.addEventListener('mouseleave', () => tip.classList.add('hidden'));
        // --- A carregar devagar? Diz porquê ---
        const v0 = el.cineVideoPlayer, box = document.getElementById('playerStallBox');
        let stallT = null, stallHard = null;
        const clearStall = () => { clearTimeout(stallT); clearTimeout(stallHard); box.classList.add('hidden'); };
        v0.addEventListener('waiting', () => {
          if (!v0.currentTime) return;
          if (state.lastTel && (state.lastTel.progress >= 0.995 || state.lastTel.completed)) return;
          clearTimeout(stallT); clearTimeout(stallHard);
          stallT = setTimeout(() => {
            if (v0.readyState >= 3) return;
            const t = state.lastTel || {};
            document.getElementById('playerStallText').textContent = t.peers === 0 ? 'Ninguém está a partilhar esta fonte agora.' : `A carregar… ${t.mbps != null ? t.mbps + ' MB/s' : ''}${t.peers != null ? ' • ' + t.peers + ' fontes' : ''}. Pode ser uma fonte lenta.`;
            box.classList.remove('hidden');
          }, 2500);
          stallHard = setTimeout(() => { if (v0.readyState < 3 && !v0.paused && (!state.lastTel || state.lastTel.mbps < 0.15)) tryNextSource('travou'); }, 45000);
        });
        ['playing', 'canplay', 'seeked', 'pause'].forEach(e => v0.addEventListener(e, clearStall));
        ['seeked', 'loadedmetadata'].forEach(e => v0.addEventListener(e, () => { try { if (state.activeSubCode) enforceSubtitleSelection(state.activeSubCode); } catch (x) { console.warn('[player] enforceSubtitleSelection falhou:', x && x.message ? x.message : x); } }));
        document.getElementById('playerStallNextBtn').addEventListener('click', () => { clearStall(); tryNextSource('manual', true).then(ok => { if (!ok) showToast('Não há outra fonte disponível.'); }); });
        document.getElementById('helpRetryBtn').addEventListener('click', () => { state.pendingAudio = 0; switchPlayerEngineMode(state.activePlayMode === 'compat' ? 'compat' : 'auto', pbCur()); });
        document.getElementById('helpNextSourceBtn').addEventListener('click', () => { tryNextSource('manual', true).then(ok => { if (!ok) showToast('Não há outra fonte disponível.'); }); });
        const lns = document.getElementById('loadingNextSourceBtn');
        if (lns) lns.addEventListener('click', () => { tryNextSource('manual', true).then(ok => { if (!ok) showToast('Não há outra fonte disponível.'); }); });
        // --- Teclas de media do Mac / Centro de Controlo ---
        try {
          if ('mediaSession' in navigator) {
            const ms = navigator.mediaSession;
            ms.setActionHandler('play', () => v0.play());
            ms.setActionHandler('pause', () => v0.pause());
            ms.setActionHandler('seekbackward', () => seekRelative(-10));
            ms.setActionHandler('seekforward', () => seekRelative(10));
            ms.setActionHandler('previoustrack', () => jumpToEpisode(-1));
            ms.setActionHandler('nexttrack', () => jumpToEpisode(1));
          }
        } catch (e) { console.warn('[player-progress] configurar MediaSession falhou:', e && e.message ? e.message : e); }
        // --- Não deixar o Mac adormecer a ver ---
        const keep = (on) => { try { window.macstreamApp && window.macstreamApp.keepAwake && window.macstreamApp.keepAwake(on); } catch (e) { console.warn('[player] keepAwake falhou:', e && e.message ? e.message : e); } };
        v0.addEventListener('play', () => keep(true));
        v0.addEventListener('pause', () => keep(false));
        v0.addEventListener('ended', () => keep(false));
        // --- Guardar o ponto ao fechar ---
        const flush = () => {
          const ctx = state.playingContext;
          if (!ctx || !ctx.item || el.playerModal.classList.contains('hidden')) return;
          try {
            saveCurrentPlaybackProgress();
            if (typeof syncUserStateToDisk === 'function') syncUserStateToDisk(true);
          } catch (e) {}
          try {
            localStorage.setItem('ms_lastpos', JSON.stringify({
              key: getProgressKey(ctx.item.imdbId, ctx.item.type, ctx.season, ctx.episode),
              currentTime: pbCur(),
              duration: pbDur(),
              updatedAt: Date.now(),
              item: ctx.item,
              season: ctx.season,
              episode: ctx.episode,
              stream: ctx.stream ? {
                title: ctx.stream.title,
                resolution: ctx.stream.resolution,
                directUrl: ctx.stream.directUrl,
                magnetUri: ctx.stream.magnetUri,
                infoHash: ctx.stream.infoHash,
                fileIdx: ctx.stream.fileIdx
              } : null
            }));
          } catch (e) {}
        };
        window.addEventListener('beforeunload', flush);
        window.addEventListener('pagehide', flush);
        initSearchSuggest();
        const crb = document.getElementById('copyReportBtn'); if (crb) crb.addEventListener('click', copyDiagnosticReport);
        const ccb = document.getElementById('clearCacheBtn'); if (ccb) ccb.addEventListener('click', clearAppCache);
        const boostBtn = document.getElementById('playerAudioBoostBtn');
        if (boostBtn) boostBtn.addEventListener('click', () => {
          if (window.MacStreamPlayerAudio) {
            const pct = window.MacStreamPlayerAudio.cycleBoost(el.cineVideoPlayer);
            showPlayerOsd(`Som: ${pct}%`);
          }
        });
        const nightBtn = document.getElementById('playerNightModeBtn');
        if (nightBtn) nightBtn.addEventListener('click', () => {
          if (window.MacStreamPlayerAudio) {
            const on = window.MacStreamPlayerAudio.toggleNightMode(el.cineVideoPlayer);
            showPlayerOsd(on ? 'Modo Noite: ON' : 'Modo Noite: OFF');
          }
        });
        if (window.MacStreamPlayerAudio) window.MacStreamPlayerAudio.applyUI();
        if (el.cineVideoPlayer) {
          el.cineVideoPlayer.addEventListener('play', () => {
            if (window.MacStreamPlayerAudio) {
              const st = window.MacStreamPlayerAudio.getState();
              if (st && (st.boostPct > 100 || st.nightMode)) {
                window.MacStreamPlayerAudio.init(el.cineVideoPlayer);
              }
            }
          }, { once: true });
        }
        const pmb = document.getElementById('privateModeBtn');
        if (pmb) pmb.addEventListener('click', () => {
          state.privateMode = !state.privateMode;
          pmb.textContent = state.privateMode ? '🕵️ Modo Privado: ON' : '🕵️ Modo Privado: OFF';
          pmb.classList.toggle('ms-badge-ok', state.privateMode);
          pmb.classList.toggle('ms-text-ok', state.privateMode);
          showToast(state.privateMode ? '🕵️ Modo Privado ativo: histórico e pesquisas não serão gravados.' : 'Modo Privado desativado.');
        });
        const chb = document.getElementById('clearHistoryBtn');
        if (chb) chb.addEventListener('click', async () => {
          state.watchProgressMap = {};
          state.iptvHistory = [];
          try { await CineDB.clearStore('watch_progress'); } catch (e) { console.warn('[player] limpar watch_progress falhou:', e && e.message ? e.message : e); }
          try { localStorage.removeItem('macstream_history'); localStorage.removeItem('ms_recent'); } catch (e) { console.warn('[player] limpar histórico localStorage falhou:', e && e.message ? e.message : e); }
          if (!state.privateMode) syncUserStateToDisk(true);
          renderAllSections();
          if (state.appMode === 'iptv') renderIptvChannelList();
          showToast('🗑️ Histórico de visualização, IPTV e pesquisas limpo!');
        });
        refreshCacheLabel();

        const v = el.cineVideoPlayer;
        const modal = el.playerModal;
        const epPanelEl = document.getElementById('playerEpisodesPanel');
        if (epPanelEl) {
          epPanelEl.addEventListener('click', (ev) => ev.stopPropagation());
          epPanelEl.addEventListener('mousedown', (ev) => ev.stopPropagation());
        }
        document.getElementById('playerEpisodesBtn').addEventListener('click', (ev) => {
          ev.stopPropagation();
          togglePlayerEpisodesPanel();
        });
        document.getElementById('playerEpCloseBtn').addEventListener('click', (ev) => {
          ev.stopPropagation();
          document.getElementById('playerEpisodesPanel').classList.add('hidden');
        });
        document.getElementById('playerEpSeasonSelect').addEventListener('change', (ev) => {
          ev.stopPropagation();
          renderPlayerEpisodes(parseInt(ev.target.value, 10));
        });
        window.addEventListener('keydown', (ev) => {
          if (modal.classList.contains('hidden')) return;
          const tag = (ev.target && ev.target.tagName || '').toLowerCase();
          if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
          if (ev.key.toLowerCase() === 'e' && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); togglePlayerEpisodesPanel(); }
        });

        // Legendas: nunca mais do que uma visível
        v.textTracks.addEventListener('addtrack', () => enforceSubtitleSelection());
        v.textTracks.addEventListener('change', () => enforceSubtitleSelection());
        v.addEventListener('loadedmetadata', () => enforceSubtitleSelection());

        // Barras escondem-se sozinhas durante a reprodução + offset dinâmico para as legendas nunca colidirem com #playerBottomHud
        const bottomHud = document.getElementById('playerBottomHud');
        const syncHudOffset = () => updateHudSubtitleOffset(modal, bottomHud);
        syncHudOffset();
        let hudResizeObs = null;
        if (bottomHud && typeof ResizeObserver === 'function') {
          try {
            hudResizeObs = new ResizeObserver(syncHudOffset);
            hudResizeObs.observe(bottomHud);
          } catch (e) { console.warn('[player-progress] iniciar ResizeObserver do HUD falhou:', e && e.message ? e.message : e); }
        }
        window.addEventListener('resize', syncHudOffset);
        window.addEventListener('beforeunload', () => {
          if (hudResizeObs) { try { hudResizeObs.disconnect(); } catch (e) { console.warn('[player] hudResizeObs.disconnect falhou:', e && e.message ? e.message : e); } hudResizeObs = null; }
          window.removeEventListener('resize', syncHudOffset);
        });
        let hudT;
        const showHud = () => {
          modal.classList.remove('hud-hidden');
          syncHudOffset();
          clearTimeout(hudT);
          hudT = setTimeout(() => {
            const panelOpen = !document.getElementById('playerEpisodesPanel').classList.contains('hidden');
            if (!v.paused && !panelOpen && el.playerLoadingOverlay.classList.contains('hidden') && !modal.classList.contains('hidden')) modal.classList.add('hud-hidden');
          }, 3000);
        };
        ['mousemove', 'mousedown', 'keydown'].forEach(evt => (evt === 'keydown' ? window : modal).addEventListener(evt, showHud));
        v.addEventListener('pause', showHud);
        v.addEventListener('play', showHud);

        // Duplo clique = ecrã inteiro; volume lembrado
        v.addEventListener('dblclick', () => togglePlayerFullscreen());
        try {
          const sv = parseFloat(localStorage.getItem('macstream_volume'));
          if (isFinite(sv)) { v.volume = Math.min(1, Math.max(0, sv)); el.playerVolumeSlider.value = String(v.volume); }
        } catch (e) {}
        v.addEventListener('volumechange', () => { try { localStorage.setItem('macstream_volume', String(v.volume)); } catch (e) { console.warn('[player] gravar macstream_volume falhou:', e && e.message ? e.message : e); } });
      }
      setTimeout(initPlayerExtras, 0);
      setTimeout(initCatalogFilters, 0);

      // =======================================================================
      // 13. PLAYER UI CONTROLS & KEYBOARD SHORTCUTS (Space, F, Arrows, M, C)
