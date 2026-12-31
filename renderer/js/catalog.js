'use strict';
      // =======================================================================
      const TMDB_GENRES = {
        28: 'Action', 12: 'Adventure', 16: 'Animation', 35: 'Comedy', 80: 'Crime', 99: 'Documentary', 18: 'Drama', 10751: 'Family',
        14: 'Fantasy', 36: 'History', 27: 'Horror', 10402: 'Music', 9648: 'Mystery', 10749: 'Romance', 878: 'Sci-Fi', 53: 'Thriller',
        10770: 'TV Movie', 10752: 'War', 37: 'Western', 10759: 'Action & Adventure', 10762: 'Kids', 10763: 'News', 10764: 'Reality',
        10765: 'Sci-Fi & Fantasy', 10766: 'Soap', 10767: 'Talk', 10768: 'War & Politics'
      };

      async function syncCatalogFromApis(forceRefresh = false) {
        if (state.isOffline) return;
        el.syncIcon.classList.add('animate-spin');
        try {
          if (!forceRefresh) {
            try {
              const swrRaw = localStorage.getItem('ms_catalog_swr_v1');
              if (swrRaw) {
                const swrItems = JSON.parse(swrRaw);
                if (Array.isArray(swrItems) && swrItems.length) {
                  mergeCatalogItems(swrItems);
                  renderAllSections();
                }
              }
            } catch (e) { console.warn('[catalog] ler cache SWR do catálogo falhou:', e && e.message ? e.message : e); }
            const cached = await CineDB.get('catalog_cache', 'main_feed');
            if (cached && cached.items && (Date.now() - cached.timestamp < 1000 * 60 * 30)) {
              mergeCatalogItems(cached.items);
              return;
            }
          }

          const fetchedItems = [];

          // 1. Se houver chave TMDB v3, vai buscar tendências em pt-PT
          if (state.tmdbApiKey && state.tmdbApiKey.trim().length > 10) {
            el.activeMetadataProviderLabel.textContent = 'TMDB API v3 (pt-PT)';
            const key = encodeURIComponent(state.tmdbApiKey.trim());
            const [movRes, tvRes] = await Promise.all([
              fetch(`https://api.themoviedb.org/3/trending/movie/week?api_key=${key}&language=pt-PT`).catch(() => null),
              fetch(`https://api.themoviedb.org/3/trending/tv/week?api_key=${key}&language=pt-PT`).catch(() => null)
            ]);

            if (movRes && movRes.ok) {
              const data = await movRes.json();
              (data.results || []).slice(0, 15).forEach(m => {
                fetchedItems.push({
                  imdbId: 'tmdb-m-' + m.id,
                  tmdbId: m.id,
                  type: 'movie',
                  title: m.title || m.original_title,
                  year: (m.release_date || '').slice(0, 4) || '—',
                  rating: m.vote_average ? m.vote_average.toFixed(1) : '—',
                  runtime: '',
                  genres: (m.genre_ids || []).map(g => TMDB_GENRES[g]).filter(Boolean),
                  poster: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : '',
                  backdrop: m.backdrop_path ? `https://image.tmdb.org/t/p/w1280${m.backdrop_path}` : '',
                  plot: m.overview || 'Sem sinopse disponível em português.',
                  cast: 'Catálogo TMDB'
                });
              });
            }

            if (tvRes && tvRes.ok) {
              const data = await tvRes.json();
              (data.results || []).slice(0, 15).forEach(t => {
                fetchedItems.push({
                  imdbId: 'tmdb-s-' + t.id,
                  tmdbId: t.id,
                  type: 'series',
                  title: t.name || t.original_name,
                  year: (t.first_air_date || '').slice(0, 4) || '—',
                  rating: t.vote_average ? t.vote_average.toFixed(1) : '—',
                  runtime: '',
                  genres: (t.genre_ids || []).map(g => TMDB_GENRES[g]).filter(Boolean),
                  poster: t.poster_path ? `https://image.tmdb.org/t/p/w500${t.poster_path}` : '',
                  backdrop: t.backdrop_path ? `https://image.tmdb.org/t/p/w1280${t.backdrop_path}` : '',
                  plot: t.overview || 'Sem sinopse disponível em português.',
                  cast: 'Catálogo TMDB',
                  seasonsCount: 3
                });
              });
            }
          }

          // 2. Catálogo público Stremio Cinemeta (IDs IMDb reais: tt...)
          const [cinemetaMovies, cinemetaSeries] = await Promise.all([
            fetch('https://v3-cinemeta.strem.io/catalog/movie/top.json').then(r => r.ok ? r.json() : null).catch(() => null),
            fetch('https://v3-cinemeta.strem.io/catalog/series/top.json').then(r => r.ok ? r.json() : null).catch(() => null)
          ]);

          if (cinemetaMovies && Array.isArray(cinemetaMovies.metas)) {
            cinemetaMovies.metas.slice(0, 24).forEach(m => {
              if (!m.id) return;
              fetchedItems.push(metaToItem(m, 'movie'));
            });
          }
          if (cinemetaSeries && Array.isArray(cinemetaSeries.metas)) {
            cinemetaSeries.metas.slice(0, 24).forEach(s => {
              if (!s.id) return;
              fetchedItems.push(metaToItem(s, 'series'));
            });
          }

          if (fetchedItems.length > 0) {
            mergeCatalogItems(fetchedItems);
            try { localStorage.setItem('ms_catalog_swr_v1', JSON.stringify(state.catalog.slice(0, 120))); } catch (e) { console.warn('[catalog] gravar cache SWR do catálogo falhou:', e && e.message ? e.message : e); }
            await CineDB.put('catalog_cache', {
              cacheKey: 'main_feed',
              timestamp: Date.now(),
              items: state.catalog.slice(0, 300)
            });
            if (forceRefresh) {
              showToast(`Catálogo atualizado: ${state.catalog.length} títulos!`);
            }
          } else if (forceRefresh) {
            showToast('Sem ligação ao Cinemeta — a usar o catálogo offline.');
          }
        } catch (e) {
          // Fallback silencioso para o catálogo curado
        } finally {
          el.syncIcon.classList.remove('animate-spin');
          renderAllSections();
        }
      }

      function metaToItem(m, type) {
        return {
          imdbId: m.id,
          type,
          title: m.name,
          year: String(m.releaseInfo || m.year || '').slice(0, 4) || '—',
          releaseInfo: m.releaseInfo || m.year || '',
          status: m.status || '',
          rating: m.imdbRating || '—',
          runtime: m.runtime || '',
          genres: Array.isArray(m.genres) && m.genres.length ? m.genres : [type === 'series' ? 'Series' : 'Movie'],
          poster: m.poster || `https://images.metahub.space/poster/medium/${m.id}/img`,
          backdrop: m.background || `https://images.metahub.space/background/medium/${m.id}/img`,
          plot: m.description || 'Sem sinopse disponível.',
          cast: Array.isArray(m.cast) ? m.cast.slice(0, 4).join(', ') : '',
          seasonsCount: type === 'series' ? 3 : undefined
        };
      }

      // Itens novos (mais frescos) substituem os antigos com o mesmo ID, mantendo a ordem
      function mergeCatalogItems(newItems) {
        const map = new Map();
        state.catalog.forEach(item => map.set(item.imdbId, item));
        newItems.forEach(item => {
          if (!item || !item.imdbId) return;
          const old = map.get(item.imdbId);
          map.set(item.imdbId, old ? { ...old, ...item } : item);
        });
        state.catalog = Array.from(map.values());
      }

      // Converte um item TMDB (sem ID IMDb) em ID IMDb real para poder procurar streams
      async function ensureImdbId(item) {
        if (!item || (item.imdbId && item.imdbId.startsWith('tt')) || !item.tmdbId || !state.tmdbApiKey) return;
        try {
          const kind = item.type === 'series' ? 'tv' : 'movie';
          const res = await fetch(`https://api.themoviedb.org/3/${kind}/${item.tmdbId}/external_ids?api_key=${encodeURIComponent(state.tmdbApiKey.trim())}`);
          if (!res.ok) return;
          const data = await res.json();
          if (data && data.imdb_id) {
            item.imdbId = data.imdb_id;
            el.detailImdbIdTag.textContent = item.imdbId;
          }
        } catch (e) { console.warn('[catalog] preencher metadados IMDb falhou:', e && e.message ? e.message : e); }
      }

      // Live Search via Stremio Cinemeta API when user types in Spotlight Search
      let searchDebounceTimer = null;
      async function performLiveMetaSearch(query) {
        const v = String(query || '').trim();
        if (v.length < 3 || v === state.searchCommitted) return;
        CAT.fallbacks = [];
        state.searchCommitted = v;
        renderCatalogGrid();
        renderHomeRows();
      }

      // =======================================================================
      // 7. RENDER CONTINUAR A VER (INDEXEDDB) & MAIN CATALOG GRID
      // =======================================================================
      function updateDockCounters() {
        const progressList = Object.values(state.watchProgressMap).filter(p => !p.completed && p.currentTime > 5);
        el.dockContinueBadge.textContent = String(progressList.length);
        el.dockContinueBadge.classList.toggle('hidden', progressList.length === 0);

        const libCount = Object.keys(state.libraryMap).length;
        el.dockLibraryBadge.textContent = String(libCount);
        el.dockLibraryBadge.classList.toggle('hidden', libCount === 0);
        const pb = document.getElementById('dockProfileBadge');
        if (pb) {
          const n = new Set(Object.values(state.watchProgressMap || {}).filter(r => r && r.imdbId && (r.completed || (r.currentTime || 0) > 3)).map(r => r.imdbId)).size;
          pb.textContent = String(n);
          pb.classList.toggle('hidden', n === 0);
        }
      }

      async function markCardEpisodeWatched(meta) {
        if (!meta || !meta.imdbId) return;
        const type = meta.type || 'movie';
        const season = meta.season || 1;
        const episode = meta.episode || 1;
        const key = getProgressKey(meta.imdbId, type, season, episode);
        const prev = state.watchProgressMap[key];
        const rec = {
          ...(prev || {}),
          key,
          imdbId: meta.imdbId,
          title: meta.title || (prev && prev.title) || 'Título',
          type,
          poster: meta.poster || (prev && prev.poster) || '',
          backdrop: meta.backdrop || (prev && prev.backdrop) || '',
          season,
          episode,
          episodeTitle: meta.episodeTitle || (prev && prev.episodeTitle) || '',
          currentTime: (prev && prev.duration > 0) ? prev.duration : 3600,
          duration: (prev && prev.duration > 0) ? prev.duration : 3600,
          completed: true,
          dismissed: false,
          updatedAt: Date.now()
        };
        state.watchProgressMap[key] = rec;
        await CineDB.put('watch_progress', rec).catch(() => {});
        syncUserStateToDisk();

        const cacheEntry = findCacheEntryForItem(meta.imdbId, season, episode, meta.infoHash);
        const h = ((cacheEntry && cacheEntry.infoHash) || meta.infoHash || '').toLowerCase();
        const fIdx = Number.isInteger(cacheEntry && cacheEntry.fileIdx)
          ? cacheEntry.fileIdx
          : (Number.isInteger(meta.fileIdx) ? meta.fileIdx : 0);
        const playing = state.playingContext && state.playingContext.stream;
        const isPlayingThis = Boolean(playing && playing.infoHash && playing.infoHash.toLowerCase() === h && (playing.fileIdx || 0) === fIdx && !el.playerModal.classList.contains('hidden'));
        const app = window.macstreamApp;
        if (!isPlayingThis && app && app.engineUrl && /^[a-f0-9]{40}$/.test(h)) {
          fetch(`${app.engineUrl}/cache-remove/${encodeURIComponent(h)}/${fIdx}`, { method: 'POST' })
            .then(() => { if (typeof pollEpisodeCache === 'function') pollEpisodeCache(); })
            .catch(() => {});
        }

        renderContinueWatchingRow();
        renderEpisodeCacheSection();
        renderCatalogGrid();
        showToast(`✓ ${rec.title}${type === 'series' ? ` S${pad2(season)}E${pad2(episode)}` : ''} marcado como Visto`);
      }

      function renderContinueWatchingRow() {
        const bySeries = {};
        const cwList = [];
        Object.values(state.watchProgressMap).forEach(r => {
          if (r.type === 'series') {
            const cur = bySeries[r.imdbId];
            if (!cur || (r.updatedAt || 0) > (cur.updatedAt || 0)) bySeries[r.imdbId] = r;
          } else if (r.currentTime > 3 && !r.completed) cwList.push(r);
        });
        state.cwMaps = state.cwMaps || {};
        Object.values(bySeries).forEach(r => {
          if (!r.completed) { if (r.currentTime > 3) cwList.push(r); return; }
          if (r.dismissed) return;
          const map = state.episodesCache[r.imdbId] || state.cwMaps[r.imdbId];
          if (!map) {
            if (state.cwMaps[r.imdbId] === undefined) {
              state.cwMaps[r.imdbId] = null;
              getSeriesEpisodesMap({ imdbId: r.imdbId, backdrop: r.backdrop, poster: r.poster })
                .then(m => { state.cwMaps[r.imdbId] = m; renderContinueWatchingRow(); }).catch(() => {});
            }
            return;
          }
          if (typeof isSeriesFullyWatched === 'function' && isSeriesFullyWatched(r.imdbId, map)) return;
          const next = computeAdjacentEpisode({ item: { imdbId: r.imdbId }, season: r.season, episode: r.episode }, 1, map);
          if (next && !isEpisodeWatched(r.imdbId, next.season, next.episode)) {
            cwList.push({ ...r, isNext: true, nextOf: r, season: next.season, episode: next.episode, episodeTitle: next.title, currentTime: 0, duration: 0 });
          }
        });
        const allProgress = cwList.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

        updateDockCounters();

        if (allProgress.length === 0) {
          el.continueWatchingSection.classList.add('hidden');
          return;
        }

        el.continueWatchingSection.classList.remove('hidden');
        const cwSig = allProgress.slice(0, 10).map(e => `${e.key}:${Math.round(e.currentTime || 0)}:${e.completed ? 1 : 0}:${e.isNext ? 1 : 0}:${e.season || 0}:${e.episode || 0}:${e.updatedAt || 0}`).join('|') + '#' + (state.episodeCacheItems ? state.episodeCacheItems.length : 0);
        if (renderContinueWatchingRow._lastSig === cwSig && el.continueWatchingGrid.childElementCount > 0) return;
        renderContinueWatchingRow._lastSig = cwSig;
        el.continueWatchingGrid.innerHTML = '';

        allProgress.slice(0, 10).forEach(prog => {
          const pct = prog.isNext ? 0 : (prog.duration > 0 ? Math.min(98, Math.round((prog.currentTime / prog.duration) * 100)) : 25);
          const sNum = prog.season || 1, eNum = prog.episode || 1;
          const epCode = `S${pad2(sNum)}E${pad2(eNum)}`;
          const cInfo = findCacheEntryForItem(prog.imdbId, sNum, eNum, prog.infoHash);
          const cachePct = cInfo ? Math.round((cInfo.progress || 0) * 100) : 0;

          // S4: Calcula quantos episódios faltam na temporada atual se o mapa já estiver em memória
          let remEpsLabel = '';
          if (prog.type === 'series') {
            const sMap = state.episodesCache[prog.imdbId] || (state.cwMaps && state.cwMaps[prog.imdbId]);
            if (sMap && Array.isArray(sMap[sNum])) {
              const leftCount = sMap[sNum].filter(x => x.episode >= eNum && !isEpisodeWatched(prog.imdbId, sNum, x.episode)).length;
              if (leftCount > 0) remEpsLabel = `Faltam ${leftCount} ep na T${sNum}`;
            }
          }

          const card = document.createElement('div');
          card.className = 'ms-cw-card group relative flex flex-col justify-between';

          card.innerHTML = `
            <div class="ms-cw-thumb relative overflow-hidden aspect-video ms-skeleton-block">
              <img src="${esc(prog.backdrop || prog.poster)}" alt="${esc(prog.title)}" loading="lazy" decoding="async" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" data-fb="${esc(localPosterSvg('Retomar', 480, 270))}" />
              <div class="absolute inset-0 bg-gradient-to-t from-[#0e1322] via-transparent to-black/40"></div>
              
              <!-- Play Icon Glow on Hover -->
              <div class="ms-cw-play-overlay absolute inset-0 flex items-center justify-center pointer-events-none">
                <div class="w-10 h-10 rounded-full bg-black/75 border border-white/30 flex items-center justify-center text-white text-base shadow-xl transform scale-90 group-hover:scale-100 transition-transform">
                  ▶
                </div>
              </div>

              <div class="absolute top-2 left-2.5 flex items-center gap-1.5">
                ${cInfo ? `<span class="ms-cw-cache-pill">⚡ ${cachePct}%</span>` : ''}
              </div>
              <div class="absolute top-2 right-2 flex items-center gap-1 opacity-85 hover:opacity-100 transition-opacity">
                <button type="button" class="mark-watched-card-btn w-6 h-6 rounded-full ms-btn-ok text-xs flex items-center justify-center border shadow-sm mac-transition" title="Marcar como Visto" aria-label="Marcar como visto">✓</button>
                <button type="button" class="remove-progress-btn w-6 h-6 rounded-full ms-btn-danger text-xs flex items-center justify-center border shadow-sm mac-transition" title="Remover de Continuar a Ver" aria-label="Remover de Continuar a Ver">✕</button>
              </div>

              <!-- Barra de Progresso colada à base do thumbnail -->
              <div class="ms-cw-progress-track">
                <div class="ms-cw-progress-fill" style="width: ${prog.isNext ? 8 : pct}%"></div>
              </div>
            </div>
            <div class="ms-cw-body space-y-1.5">
              <div class="flex items-center justify-between gap-1.5">
                <h4 class="text-xs font-bold ms-text-ink truncate">${esc(prog.title)}</h4>
                ${prog.type === 'series' ? `<button type="button" class="cw-ep-picker-btn ms-badge ms-badge-accent font-mono text-[10px] font-bold shrink-0 cursor-pointer" title="Escolher outro episódio ou temporada">${epCode} ▾</button>` : ''}
              </div>
              <div class="flex items-center justify-between gap-2 text-[11px] ms-text-muted">
                <span class="truncate text-[11px]">${esc(prog.episodeTitle || (prog.isNext ? 'Próximo episódio' : 'Retomar'))}</span>
                <span class="font-mono text-[10px] ms-text-ink-2 shrink-0 font-semibold">${prog.duration > 0 && !prog.isNext ? Math.max(1, Math.round((prog.duration - prog.currentTime) / 60)) + 'm rest.' : (prog.isNext ? 'Novo' : pct + '%')}</span>
              </div>
            </div>
            <!-- S1: Mini-seletor de Episódio Inline -->
            <div class="ms-ep-quick-pop hidden">
              <div class="flex items-center justify-between text-[11px] font-bold ms-text-ink">
                <span class="truncate">Escolher episódio • ${esc(prog.title)}</span>
                <button type="button" class="cw-pop-close ms-text-muted px-1">✕</button>
              </div>
              <div class="space-y-1.5 my-auto">
                <select class="cw-pop-season ms-select w-full px-2 py-1 text-[11px]"></select>
                <select class="cw-pop-ep ms-select w-full px-2 py-1 text-[11px]"></select>
              </div>
              <div class="flex items-center gap-1.5">
                <button type="button" class="cw-pop-play flex-1 ms-btn ms-btn-primary text-[11px] py-1">▶ Reproduzir</button>
                <button type="button" class="cw-pop-cache px-2 py-1 rounded-lg ms-btn ms-btn-ok text-[11px] font-bold" title="Guardar na Cache">⚡ Cache</button>
              </div>
            </div>
          `;

          card.addEventListener('click', async (ev) => {
            if (ev.target.closest('.ms-ep-quick-pop')) {
              ev.stopPropagation();
              return;
            }
            if (ev.target.closest('.mark-watched-card-btn')) {
              ev.stopPropagation();
              await markCardEpisodeWatched({
                imdbId: prog.imdbId,
                type: prog.type,
                title: prog.title,
                poster: prog.poster,
                backdrop: prog.backdrop,
                season: sNum,
                episode: eNum,
                episodeTitle: prog.episodeTitle || '',
                infoHash: prog.infoHash,
                fileIdx: prog.fileIdx
              });
              return;
            }
            if (ev.target.closest('.remove-progress-btn')) {
              ev.stopPropagation();
              if (prog.type === 'series') {
                Object.values(state.watchProgressMap).filter(r => r.imdbId === prog.imdbId && !r.completed).forEach(r => {
                  delete state.watchProgressMap[r.key]; CineDB.delete('watch_progress', r.key);
                });
                if (prog.isNext && prog.nextOf) { prog.nextOf.dismissed = true; CineDB.put('watch_progress', prog.nextOf); }
              } else {
                delete state.watchProgressMap[prog.key];
                CineDB.delete('watch_progress', prog.key);
              }
              renderContinueWatchingRow();
              renderCatalogGrid();
              showToast('Removido de Continuar a Ver');
              return;
            }
            if (ev.target.closest('.cw-ep-picker-btn')) {
              ev.stopPropagation();
              const pop = card.querySelector('.ms-ep-quick-pop');
              const sSel = card.querySelector('.cw-pop-season');
              const eSel = card.querySelector('.cw-pop-ep');
              pop.classList.remove('hidden');
              sSel.innerHTML = '<option>A carregar…</option>';
              const it = knownItem(prog.imdbId) || { imdbId: prog.imdbId, type: 'series', title: prog.title, poster: prog.poster, backdrop: prog.backdrop, seasonsCount: 4 };
              const map = await getSeriesEpisodesMap(it);
              const seasons = Object.keys(map).map(Number).sort((a, b) => a - b);
              sSel.innerHTML = seasons.map(s => `<option value="${s}" ${s === sNum ? 'selected' : ''}>Temporada ${s}</option>`).join('');
              const fillEps = (sn) => {
                const eps = map[sn] || [];
                eSel.innerHTML = eps.map(e => `<option value="${e.episode}" ${sn === sNum && e.episode === eNum ? 'selected' : ''}>E${pad2(e.episode)} — ${esc(e.title || ('Episódio ' + e.episode))}</option>`).join('');
              };
              fillEps(sNum);
              sSel.onchange = () => fillEps(Number(sSel.value));
              card.querySelector('.cw-pop-close').onclick = (e2) => { e2.stopPropagation(); pop.classList.add('hidden'); };
              card.querySelector('.cw-pop-play').onclick = (e2) => {
                e2.stopPropagation();
                const sn = Number(sSel.value) || 1, en = Number(eSel.value) || 1;
                const epObj = (map[sn] || []).find(x => x.episode === en);
                pop.classList.add('hidden');
                quickPlayItemDirect(it, sn, en, 0, epObj ? epObj.title : '');
              };
              card.querySelector('.cw-pop-cache').onclick = (e2) => {
                e2.stopPropagation();
                const sn = Number(sSel.value) || 1, en = Number(eSel.value) || 1;
                const epObj = (map[sn] || []).find(x => x.episode === en);
                pop.classList.add('hidden');
                preloadItemToCache(it, sn, en, epObj ? epObj.title : '');
              };
              return;
            }
            resumeSavedProgressItem(prog);
          });

          el.continueWatchingGrid.appendChild(card);
        });
      }

      async function resumeSavedProgressItem(prog) {
        const item = state.catalog.find(c => c.imdbId === prog.imdbId) || {
          imdbId: prog.imdbId,
          type: prog.type || 'movie',
          title: prog.title,
          year: '',
          rating: '—',
          poster: prog.poster,
          backdrop: prog.backdrop,
          plot: ''
        };

        // 1. Se o episódio já estiver realmente em cache local ou tiver remux MP4 pronto, retoma imediatamente a 0ms!
        const cached = findCacheEntryForItem(item.imdbId, item.type === 'series' ? (prog.season || 1) : null, item.type === 'series' ? (prog.episode || 1) : null, prog.infoHash);
        const usableCache = cached && cached.infoHash && (cached.completed || cached.remuxReady || cached.explicitCache || (cached.existsOnDisk && Number(cached.progress || 0) >= 0.35));
        let stream = null;
        if (usableCache) {
          stream = {
            addon: 'Cache Local MacStream',
            title: cached.name || item.title,
            filename: cached.name || '',
            resolution: '1080p',
            seeders: cached.numPeers || 60,
            infoHash: cached.infoHash,
            fileIdx: cached.fileIdx,
            fromCache: Boolean(cached.completed || cached.remuxReady),
            magnetUri: cached.magnet || buildMagnet(cached.infoHash, item.title, [])
          };
        } else {
          // Os links diretos expiram e os seeders mudam: procura fonte fresca com a mesma qualidade
          try {
            showToast('A procurar fonte para retomar...');
            const sNum = prog.season || 1, eNum = prog.episode || 1;
            const streams = await fetchStreamsFor(item, sNum, eNum);
            state.scrapedStreams = streams;
            state.scrapedStreamsKey = getContextStreamsKey(item, sNum, eNum);
            stream = pickBestStream(streams, prog.streamResolution, Boolean(prog.streamDirect));
          } catch (e) { console.warn('[catalog] selecionar stream de retoma falhou:', e && e.message ? e.message : e); }
        }

        if (!stream && (prog.magnetUri || prog.infoHash)) {
          stream = {
            addon: 'Fonte guardada',
            title: prog.streamTitle || 'Stream guardado',
            resolution: prog.streamResolution || '1080p',
            seeders: null,
            size: '—',
            magnetUri: prog.magnetUri || '',
            infoHash: prog.infoHash || '',
            fileIdx: prog.fileIdx,
            directUrl: ''
          };
        }

        if (!stream) {
          showToast('Sem fontes disponíveis — escolhe uma no ecrã do título.');
          openDetailDrawer(item);
          return;
        }

        launchVideoPlayer({
          item,
          season: prog.season || 1,
          episode: prog.episode || 1,
          episodeTitle: prog.episodeTitle || '',
          stream,
          resumeSeconds: prog.currentTime || 0
        });
      }

      // ===== O Meu Perfil: títulos vistos e em visualização, agregados a partir do histórico =====
      function buildProfileEntries() {
        const byId = {};
        Object.values(state.watchProgressMap || {}).forEach(r => {
          if (!r || !r.imdbId) return;
          if (!(r.completed || (r.currentTime || 0) > 3)) return;
          const e = byId[r.imdbId] || (byId[r.imdbId] = { recs: [], last: r });
          e.recs.push(r);
          if ((r.updatedAt || 0) > (e.last.updatedAt || 0)) e.last = r;
        });
        return Object.entries(byId).map(([imdbId, e]) => {
          const known = (typeof knownItem === 'function' && knownItem(imdbId)) || state.catalog.find(c => c.imdbId === imdbId) || null;
          const type = (known && known.type) || e.last.type || 'movie';
          let status;
          let watchedEps = 0;
          if (type === 'series') {
            watchedEps = e.recs.filter(r => r.completed).length;
            const map = state.episodesCache[imdbId] || (state.cwMaps && state.cwMaps[imdbId]);
            if (!map) {
              state.cwMaps = state.cwMaps || {};
              if (state.cwMaps[imdbId] === undefined) {
                state.cwMaps[imdbId] = null;
                getSeriesEpisodesMap({ imdbId, type: 'series' })
                  .then(m => {
                    state.cwMaps[imdbId] = m;
                    if (state.activeNav === 'profile') {
                      clearTimeout(state._profileDebounce);
                      state._profileDebounce = setTimeout(renderCatalogGrid, 300);
                    }
                  })
                  .catch(() => {});
              }
            }
            if (map && typeof isSeriesFullyWatched === 'function' && isSeriesFullyWatched(imdbId, map)) status = 'watched';
            else if (map && e.last.completed && !computeAdjacentEpisode({ item: { imdbId }, season: e.last.season, episode: e.last.episode }, 1, map)) status = 'watched';
            else status = 'watching';
          } else {
            status = e.recs.some(r => r.completed) ? 'watched' : 'watching';
          }
          return {
            ...(known || {}),
            imdbId,
            type,
            title: (known && known.title) || e.last.title || imdbId,
            poster: (known && known.poster) || e.last.poster || '',
            backdrop: (known && known.backdrop) || e.last.backdrop || '',
            _profileStatus: status,
            _profileWatchedEps: watchedEps,
            _profileUpdatedAt: e.last.updatedAt || 0
          };
        }).sort((a, b) => b._profileUpdatedAt - a._profileUpdatedAt);
      }

      function renderProfilePanel(entries) {
        const panel = document.getElementById('profilePanel');
        if (!panel) return;
        const isProfile = state.activeNav === 'profile';
        panel.classList.toggle('hidden', !isProfile);
        if (!isProfile) return;
        const all = entries || buildProfileEntries();
        const movies = all.filter(x => x.type !== 'series');
        const series = all.filter(x => x.type === 'series');
        const totalEps = series.reduce((n, s) => n + (s._profileWatchedEps || 0), 0);
        const stat = (label, val, color) => `<div class="ms-stat-card"><p class="text-[10px] uppercase tracking-wider ms-text-muted">${label}</p><p class="text-lg font-bold ${color}">${val}</p></div>`;
        document.getElementById('profileStats').innerHTML =
          stat('Filmes vistos', movies.filter(x => x._profileStatus === 'watched').length, 'ms-text-ink') +
          stat('Séries terminadas', series.filter(x => x._profileStatus === 'watched').length, 'ms-text-ok') +
          stat('Em visualização', all.filter(x => x._profileStatus === 'watching').length, 'ms-text-warn') +
          stat('Episódios vistos', totalEps, 'ms-text-accent');
        const tab = state.profileTab || 'all';
        document.querySelectorAll('.profile-tab-btn').forEach(b => {
          const on = b.getAttribute('data-profile-tab') === tab;
          b.className = 'profile-tab-btn' + (on ? ' active' : '');
        });
      }

      function getFilteredCatalog() {
        let list = [...state.catalog];

        if (state.activeNav === 'movies') {
          list = list.filter(i => i.type === 'movie');
        } else if (state.activeNav === 'series') {
          list = list.filter(i => i.type === 'series');
        } else if (state.activeNav === 'continue') {
          const activeIds = new Set(Object.values(state.watchProgressMap).filter(p => p.currentTime > 3).map(p => p.imdbId));
          list = list.filter(i => activeIds.has(i.imdbId));
        } else if (state.activeNav === 'library') {
          list = Object.values(state.libraryMap);
        } else if (state.activeNav === 'profile') {
          const entries = buildProfileEntries();
          renderProfilePanel(entries);
          const tab = state.profileTab || 'all';
          list = tab === 'all' ? entries : entries.filter(x => x._profileStatus === tab);
          if (state.searchQuery.trim() === '' && state.activeGenre === 'ALL') return list;
        }

        if (state.activeGenre !== 'ALL') {
          list = list.filter(i => Array.isArray(i.genres) && i.genres.some(g => g.toLowerCase().includes(state.activeGenre.toLowerCase())));
        }

        if (state.searchQuery.trim() !== '') {
          const q = state.searchQuery.toLowerCase().trim();
          list = list.filter(i =>
            (i.title && i.title.toLowerCase().includes(q)) ||
            (i.imdbId && i.imdbId.toLowerCase().includes(q)) ||
            (i.cast && i.cast.toLowerCase().includes(q))
          );
        }

        list = catApplyClient(list);

        if (state.sortBy === 'rating') {
          list.sort((a, b) => (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0));
        } else if (state.sortBy === 'year') {
          list.sort((a, b) => (parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0));
        }

        return list;
      }

