      // =======================================================================
      // 8. STREMIO DETAIL DRAWER & LIVE TORRENTIO STREAM SCRAPER
      // =======================================================================
      async function openDetailDrawer(item) {
        state.selectedItem = item;
        state.selectedSeason = 1;
        state.selectedEpisode = 1;
        state.continueSel = null;
        state.scrapedStreams = [];
        state.scrapedStreamsKey = '';
        state.activeResFilter = 'ALL';

        document.querySelectorAll('.res-filter-btn').forEach(btn => {
          const isAll = btn.getAttribute('data-resfilter') === 'ALL';
          btn.className = 'res-filter-btn px-2.5 py-1 rounded-lg text-[11px] mac-transition ' +
            (isAll ? 'active' : '');
        });

        el.detailBackdrop.src = item.backdrop || item.poster || '';
        el.detailPoster.src = item.poster || '';
        let detailTypeTxt = item.type === 'series' ? 'SÉRIE TV' : 'FILME';
        if (item.type === 'series') {
          const finished = isSeriesFinished(item);
          if (finished === true) detailTypeTxt = 'SÉRIE • TERMINADA';
          else if (finished === false) detailTypeTxt = 'SÉRIE • EM EXIBIÇÃO';
        }
        el.detailTypeBadge.textContent = detailTypeTxt;
        el.detailImdbBadge.textContent = `★ ${item.rating || '—'} IMDb`;
        const yr = item.releaseInfo || item.year;
        el.detailYearRuntime.textContent = [yr, item.runtime].filter(Boolean).join(' • ');
        el.detailImdbIdTag.textContent = item.imdbId;
        el.detailTitle.textContent = item.title;
        el.detailGenres.textContent = Array.isArray(item.genres) ? item.genres.join(' • ') : '';
        el.detailPlot.textContent = item.plot || 'Sem sinopse disponível.';
        el.detailCast.textContent = item.cast || '—';

        updateDetailButtonsState();
        el.detailModal.classList.remove('hidden');

        const trailerBtn = document.getElementById('detailTrailerBtn');
        if (trailerBtn) {
          trailerBtn.classList.add('hidden');
          trailerBtn.dataset.ytId = '';
        }

        await ensureImdbId(item);
        if (state.selectedItem !== item) return;

        if (trailerBtn && window.MacStreamTrailer) {
          window.MacStreamTrailer.resolveTrailerId(item, state.tmdbApiKey).then((ytId) => {
            if (state.selectedItem !== item || !ytId) return;
            trailerBtn.dataset.ytId = ytId;
            trailerBtn.classList.remove('hidden');
          }).catch(() => {});
        }

        if (item.type === 'series') {
          el.seriesEpisodesContainer.classList.remove('hidden');
          await loadSeriesEpisodesMetadata(item);
          if (state.selectedItem !== item) return;
          const cp = await continuePoint(item);
          if (state.selectedItem !== item) return;
          if (cp) {
            state.continueSel = cp;
            state.selectedSeason = cp.season;
            state.selectedEpisode = cp.episode;
            renderSeasonTabsAndEpisodes();
            updateDetailButtonsState();
          }
        } else {
          el.seriesEpisodesContainer.classList.add('hidden');
        }

        scrapeStreamsForCurrentSelection();
      }

      function updateDetailButtonsState() {
        const item = state.selectedItem;
        if (!item) return;

        // Library button state
        const inLib = Boolean(state.libraryMap[item.imdbId]);
        el.detailLibIcon.textContent = inLib ? '♥' : '＋';
        el.detailLibText.textContent = inLib ? 'Na Minha Biblioteca' : 'Guardar na Biblioteca';

        // Progress & Watched state
        const key = getProgressKey(item.imdbId, item.type, state.selectedSeason, state.selectedEpisode);
        const prog = state.watchProgressMap[key];

        if (prog && prog.currentTime > 5 && !prog.completed) {
          el.detailResumeBtn.classList.remove('hidden');
          el.detailResumeBtn.classList.add('flex');
          el.detailResumeBtn.innerHTML = `<span>▶ Retomar ${item.type === 'series' ? `S${String(state.selectedSeason).padStart(2,'0')}E${String(state.selectedEpisode).padStart(2,'0')} ` : ''}aos ${formatTime(prog.currentTime)}</span>`;
        } else {
          el.detailResumeBtn.classList.add('hidden');
          el.detailResumeBtn.classList.remove('flex');
        }

        if (item.type === 'series') {
          const map = state.episodesCache[item.imdbId] || (state.cwMaps && state.cwMaps[item.imdbId]);
          const seriesWatched = typeof isSeriesFullyWatched === 'function' && isSeriesFullyWatched(item.imdbId, map);
          el.detailWatchedText.textContent = seriesWatched ? 'Série Toda Vista ✓' : 'Marcar Série Toda como Vista';
          el.detailWatchedIcon.textContent = seriesWatched ? '✓' : '✓';
        } else {
          const isWatched = prog && prog.completed;
          el.detailWatchedText.textContent = isWatched ? 'Marcado como Visto ✓' : 'Marcar como Visto';
        }

        const qt = document.getElementById('detailQuickPlayText');
        if (qt) {
          const lab = item.type === 'series' ? ` S${pad2(state.selectedSeason)}E${pad2(state.selectedEpisode)}` : '';
          const cs = state.continueSel;
          const isCont = item.type === 'series' && cs && cs.season === state.selectedSeason && cs.episode === state.selectedEpisode;
          qt.textContent = (prog && prog.currentTime > 5 && !prog.completed) ? `⚡ Retomar${lab} aos ${formatTime(prog.currentTime)}` : (isCont ? `⚡ Continuar${lab}` : `⚡ Ver${lab || ' já'}`);
        }
      }

      const _epMapInFlight = new Map();
      async function getSeriesEpisodesMap(item) {
        if (!item) return {};
        if (state.episodesCache[item.imdbId]) return state.episodesCache[item.imdbId];
        if (item.imdbId && _epMapInFlight.has(item.imdbId)) return _epMapInFlight.get(item.imdbId);
        const task = (async () => {

        const map = {};
        if (item.imdbId && item.imdbId.startsWith('tt')) {
          try {
            const res = await fetch(`https://v3-cinemeta.strem.io/meta/series/${item.imdbId}.json`);
            if (res.ok) {
              const data = await res.json();
              if (data && data.meta && Array.isArray(data.meta.videos)) {
                data.meta.videos.forEach(v => {
                  const sNum = Number(v.season);
                  const eNum = Number(v.episode || v.number);
                  if (!sNum || sNum < 1 || !eNum) return;
                  if (!map[sNum]) map[sNum] = [];
                  map[sNum].push({
                    season: sNum,
                    episode: eNum,
                    title: v.name || v.title || `Episódio ${eNum}`,
                    overview: v.overview || v.description || '',
                    thumbnail: v.thumbnail || item.backdrop,
                    released: v.released ? String(v.released).slice(0, 10) : ''
                  });
                });
                Object.keys(map).forEach(s => map[s].sort((a, b) => a.episode - b.episode));
              }
            }
          } catch (e) {}
        }

        if (Object.keys(map).length > 0) {
          state.episodesCache[item.imdbId] = map;
          return map;
        }

        // Sem dados online: gera uma grelha genérica para continuar a poder escolher episódios
        const totalSeasons = item.seasonsCount || 3;
        for (let s = 1; s <= totalSeasons; s++) {
          map[s] = [];
          for (let e = 1; e <= 10; e++) {
            map[s].push({ season: s, episode: e, title: `Episódio ${e}`, overview: '', thumbnail: item.backdrop || item.poster, released: '' });
          }
        }
        return map;
        })();
        if (item.imdbId) {
          _epMapInFlight.set(item.imdbId, task);
          task.finally(() => _epMapInFlight.delete(item.imdbId));
        }
        return task;
      }

      async function loadSeriesEpisodesMetadata(item) {
        state.seriesEpisodesBySeason = {};
        el.seasonTabsList.innerHTML = '<span class="text-xs ms-text-muted">A carregar temporadas...</span>';
        el.episodesListContainer.innerHTML = '';
        const map = await getSeriesEpisodesMap(item);
        if (state.selectedItem !== item) return;
        state.seriesEpisodesBySeason = map;
        renderSeasonTabsAndEpisodes();
      }

      function bindButtonKeyboard(el) {
        if (!el) return;
        if (!el.getAttribute || el.getAttribute('tabindex') == null) {
          if (typeof el.setAttribute === 'function') el.setAttribute('tabindex', '0');
        }
        el.addEventListener('keydown', (ev) => {
          if (!ev || (ev.key !== 'Enter' && ev.key !== ' ')) return;
          const t = ev.target;
          if (t && t !== el && /^(BUTTON|INPUT|SELECT|TEXTAREA|A)$/i.test(String(t.tagName || ''))) return;
          if (ev.key === ' ' && typeof ev.preventDefault === 'function') ev.preventDefault();
          if (typeof el.click === 'function') el.click();
        });
      }

      function renderSeasonTabsAndEpisodes() {
        const seasons = Object.keys(state.seriesEpisodesBySeason).map(Number).sort((a, b) => a - b);
        if (!seasons.includes(state.selectedSeason)) {
          state.selectedSeason = seasons[0] || 1;
        }

        el.seasonTabsList.innerHTML = '';
        seasons.forEach(sNum => {
          const active = sNum === state.selectedSeason;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'px-3 py-1 rounded-xl text-xs font-semibold shrink-0 mac-transition ' +
            (active ? 'ms-btn-primary' : 'ms-btn-ghost');
          btn.textContent = `Temporada ${sNum}`;
          btn.title = 'Clique direito: marcar a temporada toda como vista';
          btn.addEventListener('contextmenu', (ev) => {
            ev.preventDefault();
            const eps = state.seriesEpisodesBySeason[sNum] || [];
            const allSeen = eps.length && eps.every(e2 => isEpisodeWatched(state.selectedItem.imdbId, e2.season, e2.episode));
            eps.forEach(e2 => setEpisodeWatched(state.selectedItem, e2, !allSeen, true));
            renderSeasonTabsAndEpisodes(); renderContinueWatchingRow(); renderHomeRows();
            showToast(allSeen ? `Temporada ${sNum} marcada como por ver` : `Temporada ${sNum} marcada como vista ✓`);
          });
          btn.addEventListener('click', () => {
            state.selectedSeason = sNum;
            state.selectedEpisode = 1;
            renderSeasonTabsAndEpisodes();
            updateDetailButtonsState();
            scrapeStreamsForCurrentSelection();
          });
          el.seasonTabsList.appendChild(btn);
        });

        const episodes = state.seriesEpisodesBySeason[state.selectedSeason] || [];
        el.seriesActiveEpisodeLabel.textContent = `S${String(state.selectedSeason).padStart(2, '0')}E${String(state.selectedEpisode).padStart(2, '0')}`;
        el.episodesListContainer.innerHTML = '';

        episodes.forEach(ep => {
          const isSelected = ep.episode === state.selectedEpisode;
          const progKey = getProgressKey(state.selectedItem.imdbId, 'series', ep.season, ep.episode);
          const prog = state.watchProgressMap[progKey];
          const isWatched = isEpisodeWatched(state.selectedItem.imdbId, ep.season, ep.episode);
          const pct = (prog && prog.duration > 0) ? Math.min(100, Math.round((prog.currentTime / prog.duration) * 100)) : 0;

          const row = document.createElement('div');
          row.className = 'ms-ep-row' + (isSelected ? ' is-active' : '') + (isWatched ? ' is-watched' : '');

          row.innerHTML = `
            <div class="relative w-28 h-16 rounded-lg overflow-hidden ms-skeleton-block shrink-0">
              <img src="${esc(ep.thumbnail)}" alt="" loading="lazy" decoding="async" class="w-full h-full object-cover" data-fb="${esc(state.selectedItem.backdrop || '')}" />
              <span class="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 font-mono text-[10px] text-white">E${String(ep.episode).padStart(2, '0')}</span>
              ${pct > 0 ? `<div class="absolute bottom-0 inset-x-0 h-1 bg-black/50"><div class="h-full ms-dot-warn" style="width:${pct}%"></div></div>` : ''}
            </div>
            <div class="flex-1 min-w-0">
              <div class="flex items-center justify-between gap-2">
                <p class="text-xs font-bold ms-text-ink truncate">${ep.episode}. ${esc(ep.title)}</p>
                <div class="flex items-center gap-1 shrink-0">
                  ${(() => {
                    const m = ssResolveEpisodeMapping(episodes, ep.season, ep.episode, ep.title, '');
                    if (!m || !m.isMergedPair) return '';
                    return m.isSecondHalf
                      ? `<span class="px-1.5 py-0.5 rounded ms-badge ms-badge-warn text-[9px] font-mono" title="Este episódio faz parte do ficheiro duplo de 42 min do E${pad2(m.pairEps[0])}">🔗 Unido ao E${pad2(m.pairEps[0])}</span>`
                      : `<span class="px-1.5 py-0.5 rounded ms-badge ms-badge-accent text-[9px] font-mono" title="Episódio duplo de 42 min (inclui E${pad2(m.pairEps[0])}+E${pad2(m.pairEps[1])})">⏱ Duplo E${pad2(m.pairEps[0])}+E${pad2(m.pairEps[1])}</span>`;
                  })()}
                  ${isWatched ? `<span class="px-2 py-0.5 rounded ms-badge ms-badge-ok text-[10px] font-bold shrink-0">✓ Visto</span>` : (ep.released && (Date.now() - new Date(ep.released).getTime()) < 14 * 864e5 && new Date(ep.released).getTime() <= Date.now() ? `<span class="px-2 py-0.5 rounded ms-badge ms-badge-accent text-[10px] font-bold shrink-0">🆕 Novo</span>` : '')}
                </div>
              </div>
              <p class="text-[11px] ms-text-muted line-clamp-1 mt-0.5">${esc(ep.overview)}</p>
            </div>
          `;

          row.title = 'Clique direito: marcar como visto / por ver';
          row.setAttribute('role', 'button');
          row.setAttribute('aria-label', `Episódio ${ep.episode}: ${ep.title}${isWatched ? ' (visto)' : ''}`);
          bindButtonKeyboard(row);
          row.addEventListener('contextmenu', (ev) => {
            ev.preventDefault();
            setEpisodeWatched(state.selectedItem, ep, !isEpisodeWatched(state.selectedItem.imdbId, ep.season, ep.episode));
          });
          row.addEventListener('click', () => {
            state.selectedEpisode = ep.episode;
            renderSeasonTabsAndEpisodes();
            updateDetailButtonsState();
            scrapeStreamsForCurrentSelection();
          });

          el.episodesListContainer.appendChild(row);
        });
      }

      // =======================================================================
      // 9. TORRENTIO P2P SCRAPER + RESOLUTION & SEEDERS AUTOMATIC SORTING
      // =======================================================================
      function detectResolution(txt) {
        const m = String(txt || '').match(/\b(2160p|4k|uhd|1080p|720p|480p|360p)\b/i);
        if (!m) return 'SD';
        const r = m[1].toLowerCase();
        if (r === '2160p' || r === '4k' || r === 'uhd') return '4K';
        return r;
      }

      function buildMagnet(infoHash, title, sources) {
        let magnet = `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(title || 'video')}`;
        const trackers = new Set(window.macstreamApp ? [] : WSS_TRACKERS);
        (Array.isArray(sources) ? sources : []).forEach(s => {
          if (typeof s === 'string' && s.startsWith('tracker:')) trackers.add(s.slice(8));
        });
        [
          'udp://tracker.opentrackr.org:1337/announce',
          'udp://open.stealth.si:80/announce',
          'udp://exodus.desync.com:6969/announce',
          'udp://open.demonii.com:1337/announce',
          'udp://open.tracker.cl:1337/announce',
          'udp://tracker.qu.ax:6969/announce',
          'udp://tracker.bittor.pw:1337/announce',
          'udp://opentracker.io:6969/announce',
          'udp://tracker.torrent.eu.org:451/announce',
          'udp://explodie.org:6969/announce',
          'udp://tracker.openbittorrent.com:6969/announce',
          'http://tracker.opentrackr.org:1337/announce'
        ].forEach(t => trackers.add(t));
        trackers.forEach(t => { magnet += '&tr=' + encodeURIComponent(t); });
        return magnet;
      }

      function normalizeAddonStream(st, ad, item) {
        const name = String(st.name || '').replace(/\n/g, ' ');
        const rawLines = String(st.title || st.description || '').split('\n').map(s => s.trim()).filter(Boolean);
        const torrentTitle = rawLines[0] || '';
        const rawTitle = String(st.title || st.description || '').replace(/\n/g, ' • ');
        const bhFile = (st.behaviorHints && st.behaviorHints.filename) || '';
        const bhHash = (st.behaviorHints && st.behaviorHints.videoHash) ? String(st.behaviorHints.videoHash).toLowerCase().trim() : '';
        const bhSize = (st.behaviorHints && Number(st.behaviorHints.videoSize) > 0) ? Number(st.behaviorHints.videoSize) : 0;
        const blob = name + ' ' + rawTitle + ' ' + bhFile;
        const seedMatch = rawTitle.match(/(?:👤|🌱|👥|Seeds?:?)\s*(\d+)/i);
        const sizeMatch = rawTitle.match(/(?:💾|📦|Size:?)\s*([\d.,]+\s*(?:GB|MB|TB))/i);
        const sizeStr = sizeMatch ? sizeMatch[1] : '—';
        const sMB = sizeToMB(sizeStr);
        const directUrl = st.url && /^https?:\/\//i.test(st.url) ? st.url : '';
        const seeders = seedMatch ? parseInt(seedMatch[1], 10) : null;
        const codec = /x265|hevc|h\.?265/i.test(blob) ? 'HEVC x265' : (/x264|h\.?264|avc/i.test(blob) ? 'H.264' : '');
        const isSeries = item && item.type === 'series';
        const isPack = Boolean(isSeries && (
          /\b(complete|season\s*\d+|s\d+\s*complete|pack|temporada\s*\d+|completa)\b/i.test(rawTitle) ||
          /\bs\d+[._\s-]*e\d+\s*-\s*e?\d+\b/i.test(rawTitle) ||
          /\be\d+\s*-\s*e?\d+\b/i.test(torrentTitle) ||
          (rawLines.length >= 3 && !/s\d+[._\s-]*e\d+|\b\d+x\d+\b/i.test(torrentTitle)) ||
          (Number.isInteger(st.fileIdx) && st.fileIdx >= 2 && !/s\d+[._\s-]*e\d+/i.test(torrentTitle))
        ));
        const isMultiSeasonPack = Boolean(isPack && /\b(s0?\d+\s*-\s*s?\d+|seasons?\s*\d+\s*-\s*\d+|complete\s+series|integrale)\b/i.test(rawTitle));
        // Versões Superfan / Extended têm cenas extra intercaladas e não batem certo com as legendas padrão do OpenSubtitles!
        const isExtendedCut = /\b(superfan|extended\s*cut|extended\s*edition|uncut|director'?s\s*cut)\b/i.test(blob);
        const hasExplicitIdx = Number.isInteger(st.fileIdx);
        // Mega-packs multi-temporada (ex: S01-S11, 200+ GB, peças de 16 MB) têm seeders diluídos por >100 episódios
        const packFactor = !isPack ? 1.75 : (hasExplicitIdx ? (isMultiSeasonPack ? 0.42 : 1.2) : 0.25);
        const cutFactor = isExtendedCut ? 0.12 : 1.0;
        const detectedRes = detectResolution(blob);
        const resFactor = detectedRes === '360p' ? 0.12 : (detectedRes === '480p' ? 0.25 : (detectedRes === 'SD' ? 0.35 : 1.0));
        const sizeBonus = isFinite(sMB) ? (sMB <= 1800 ? 1.35 : (sMB > 6000 ? 0.6 : 1.0)) : 1.0;
        const speedScore = (directUrl ? 1000000 : 0) + ((seeders || 0) * packFactor * cutFactor * sizeBonus * resFactor * (codec === 'H.264' ? 1.1 : 1.0));
        return {
          addon: ad.name,
          title: rawTitle || name || item.title,
          filename: bhFile,
          videoHash: /^[a-f0-9]{16}$/i.test(bhHash) ? bhHash : '',
          videoSize: bhSize,
          resolution: detectedRes,
          seeders,
          size: sizeStr,
          codec,
          isPack,
          isExtendedCut,
          speedScore,
          audioTag: /ddp|eac3|dd\+|atmos|truehd|dts|ac3|dd\s*5\.1|5\.1/i.test(blob) ? '5.1' : (/aac|stereo|2\.0/i.test(blob) ? 'AAC' : ''),
          hdr: /hdr|dolby\s?vision|\bdv\b/i.test(blob) ? 'HDR' : '',
          cached: /\[[A-Z]{2}\+\]/.test(name),
          infoHash: st.infoHash ? String(st.infoHash).toLowerCase() : '',
          fileIdx: hasExplicitIdx ? st.fileIdx : undefined,
          sources: Array.isArray(st.sources) ? st.sources : [],
          magnetUri: st.infoHash ? buildMagnet(String(st.infoHash).toLowerCase(), item.title, st.sources) : '',
          directUrl
        };
      }

      async function fetchStreamsFor(item, season, episode) {
        const out = [];
        if (!item || !item.imdbId || !item.imdbId.startsWith('tt')) return out;
        if (state && state.isOffline) {
          const cacheItems = Array.isArray(state.episodeCacheItems) ? state.episodeCacheItems : [];
          for (const ci of cacheItems) {
            if (!ci || !ci.infoHash || !ci.imdbId || ci.imdbId !== item.imdbId) continue;
            if (item.type === 'series') {
              if (Number(ci.season) !== Number(season) || Number(ci.episode) !== Number(episode)) continue;
            }
            const h = String(ci.infoHash).toLowerCase();
            const label = ci.name || ci.title || item.title || 'Cache Local';
            out.push({
              addon: 'Cache Local',
              title: label,
              filename: ci.name || '',
              videoHash: '',
              videoSize: ci.size || 0,
              resolution: typeof detectResolution === 'function' ? detectResolution(label) : '1080p',
              seeders: 999,
              size: '',
              codec: '',
              isPack: false,
              isExtendedCut: false,
              speedScore: 1000,
              audioTag: '',
              hdr: '',
              cached: true,
              infoHash: h,
              fileIdx: Number.isInteger(ci.fileIdx) ? ci.fileIdx : undefined,
              sources: [],
              magnetUri: typeof buildMagnet === 'function' ? buildMagnet(h, item.title, []) : `magnet:?xt=urn:btih:${h}`,
              directUrl: ''
            });
          }
          return out;
        }
        const vid = item.type === 'series' ? `${item.imdbId}:${season}:${episode}` : item.imdbId;
        const addons = state.addons.filter(a => a.enabled !== false);
        await Promise.all(addons.map(async ad => {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 12000);
          try {
            const res = await fetch(`${ad.base}/stream/${item.type}/${vid}.json`, { signal: ctrl.signal });
            if (!res.ok) return;
            const data = await res.json();
            (data.streams || []).forEach(st => {
              if (st && (st.infoHash || st.url)) out.push(normalizeAddonStream(st, ad, item));
            });
          } catch (e) {
          } finally {
            clearTimeout(timer);
          }
        }));
        const rank = { '4K': 4, '1080p': 3, '720p': 2, '480p': 1, 'SD': 0 };
        // Dedup por infoHash+fileIdx mantendo o de maior speedScore e preserva sempre o top de cada resolução
        // para que >60 fontes 4K/1080p mortas nunca eliminem fontes 720p ultra-rápidas!
        const dedup = new Map();
        for (const s of out) {
          const k = s.infoHash ? `${s.infoHash}:${s.fileIdx ?? ''}` : (s.directUrl || `${s.addon}:${s.title}`);
          const prev = dedup.get(k);
          if (!prev || (s.speedScore || 0) > (prev.speedScore || 0)) dedup.set(k, s);
        }
        const unique = Array.from(dedup.values());
        unique.sort((a, b) => (b.speedScore || 0) - (a.speedScore || 0));
        const kept = [];
        const perResCount = {};
        const overflow = [];
        for (const s of unique) {
          const resKey = s.resolution || 'SD';
          perResCount[resKey] = (perResCount[resKey] || 0) + 1;
          if (perResCount[resKey] <= 30) kept.push(s);
          else overflow.push(s);
        }
        for (const s of overflow) {
          if (kept.length >= 90) break;
          kept.push(s);
        }
        kept.sort((a, b) => {
          const sDiff = (b.speedScore || 0) - (a.speedScore || 0);
          const rDiff = (rank[b.resolution] || 0) - (rank[a.resolution] || 0);
          // Fontes mortas (<3 seeders) nunca ficam acima de fontes vivas na lista!
          const aAlive = Boolean(a.directUrl || (a.seeders || 0) >= 3);
          const bAlive = Boolean(b.directUrl || (b.seeders || 0) >= 3);
          if (aAlive !== bAlive) return bAlive ? 1 : -1;
          if (rDiff !== 0) return rDiff;
          return sDiff;
        });
        return kept.slice(0, 90);
      }

      // pickBestStream e fetchAndInjectBrowserTorrent em catalog-streams.js

      async function fetchPtSubtitleHintsForSelection(item, season, episode) {
        const empty = { hasPtPt: false, hasPtBr: false, ptCount: 0, releaseTags: new Set(), groupTokens: new Set() };
        if (!item || !item.imdbId || !item.imdbId.startsWith('tt')) return empty;
        if (state && state.isOffline) return empty;
        const vid = item.type === 'series' ? `${item.imdbId}:${season || 1}:${episode || 1}` : item.imdbId;
        const E = window.macstreamApp && window.macstreamApp.engineUrl;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 4500);
        try {
          const stremioReq = fetch(`${OPENSUBS_URL}/subtitles/${item.type}/${vid}.json`, { signal: ctrl.signal })
            .then(r => (r.ok ? r.json() : null)).catch(() => null);
          const restReq = E
            ? (() => {
                const q = new URLSearchParams({ imdbId: item.imdbId });
                if (item.type === 'series') { q.set('season', String(season || 1)); q.set('episode', String(episode || 1)); }
                return fetch(`${E}/opensubs?${q.toString()}`, { signal: ctrl.signal }).then(r => (r.ok ? r.json() : null)).catch(() => null);
              })()
            : Promise.resolve(null);
          const [d1, d2] = await Promise.all([stremioReq, restReq]);
          const allSubs = [
            ...((d1 && Array.isArray(d1.subtitles)) ? d1.subtitles : []),
            ...((d2 && d2.ok && Array.isArray(d2.subtitles)) ? d2.subtitles : [])
          ];
          const ptSubs = allSubs.filter(s => {
            const lang = String((s && (s.lang || s.SubLanguageID || s.LanguageName)) || '').toLowerCase();
            return /^(por|pt|pt-pt|portuguese|pob|pb|pt-br|brazilian)$/.test(lang) || /portugu/i.test(lang);
          });
          if (!ptSubs.length) return empty;
          let hasPtPt = false;
          let hasPtBr = false;
          const releaseTags = new Set();
          const groupTokens = new Set();
          ptSubs.forEach(s => {
            const lang = String((s && (s.lang || s.SubLanguageID || s.LanguageName)) || '').toLowerCase();
            if (/^(pob|pb|pt-br|brazilian)$/.test(lang) || /brazil/i.test(lang)) hasPtBr = true;
            else hasPtPt = true;
            const meta = String((s && (s.SubFileName || s.MovieReleaseName || s.title || s.name)) || '');
            if (meta) {
              const rTag = typeof ssExtractReleaseTag === 'function' ? ssExtractReleaseTag(meta) : '';
              if (rTag) releaseTags.add(rTag.toLowerCase());
              const grpM = /-([a-z0-9]{2,12})(?:\.(?:srt|vtt|sub|gz))?$/i.exec(meta.trim());
              if (grpM && grpM[1]) groupTokens.add(grpM[1].toLowerCase());
              const platM = /\b(AMZN|NF|ATVP|HMAX|DSNP|PMTP|WEB[-_.]?DL|WEBRIP|BLURAY)\b/ig;
              let pm;
              while ((pm = platM.exec(meta))) groupTokens.add(pm[1].toLowerCase().replace(/[-_.]/g, ''));
            }
          });
          return { hasPtPt, hasPtBr, ptCount: ptSubs.length, releaseTags, groupTokens };
        } catch (e) {
          return empty;
        } finally {
          clearTimeout(timer);
        }
      }

      function annotateStreamsWithPtSubs(streams, ptHints) {
        const hints = ptHints || { hasPtPt: false, hasPtBr: false, ptCount: 0, releaseTags: new Set(), groupTokens: new Set() };
        const hasAnyPt = Boolean(hints.hasPtPt || hints.hasPtBr);
        return (streams || []).map(st => {
          if (!st || st.isTest) return st;
          const titleRaw = `${st.title || ''} ${st.filename || ''}`;
          const explicitPt = /\b(pt[-_ ]?pt|pt[-_ ]?br|portuguese|portugu[eê]s|multi[-_ ]?subs?)\b|🇵🇹|🇧🇷/i.test(titleRaw);
          let relMatch = false;
          if (!explicitPt && (hints.releaseTags.size || hints.groupTokens.size)) {
            const rTag = (typeof ssExtractReleaseTag === 'function' ? ssExtractReleaseTag(titleRaw) : '').toLowerCase();
            if (rTag && hints.releaseTags.has(rTag)) relMatch = true;
            if (!relMatch) {
              const norm = titleRaw.toLowerCase();
              for (const tok of hints.groupTokens) {
                if (tok.length >= 3 && new RegExp(`(?:^|[^a-z0-9])${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`, 'i').test(norm)) {
                  relMatch = true;
                  break;
                }
              }
            }
          }
          if (explicitPt || relMatch) {
            st.subPtMatch = 'exact';
            st.subPtLabel = hints.hasPtPt || /\bpt[-_ ]?pt\b|🇵🇹/i.test(titleRaw) ? '💬 PT Match' : '💬 PT-BR Match';
          } else if (hasAnyPt) {
            st.subPtMatch = 'avail';
            st.subPtLabel = hints.hasPtPt ? '💬 PT-PT' : '💬 PT-BR';
          } else {
            st.subPtMatch = 'none';
            st.subPtLabel = '';
          }
          return st;
        });
      }

      async function scrapeStreamsForCurrentSelection() {
        const item = state.selectedItem;
        if (!item) return;
        const myToken = ++state.scrapeToken;
        const reqSeason = state.selectedSeason;
        const reqEpisode = state.selectedEpisode;

        const targetLabel = item.type === 'series'
          ? `${item.title} • S${pad2(reqSeason)}E${pad2(reqEpisode)}`
          : `${item.title}${item.year ? ' (' + item.year + ')' : ''}`;

        el.streamsSubtitleTarget.textContent = `A procurar fontes para: ${targetLabel}`;
        el.streamsListContainer.innerHTML = `
          <div class="p-8 text-center space-y-2">
            <div class="w-7 h-7 rounded-full border-2 animate-spin mx-auto" style="border-color: var(--ms-accent); border-top-color: transparent;"></div>
            <p class="text-xs ms-text-ink-2 font-medium">A consultar os teus add-ons Stremio e legendas PT...</p>
          </div>
        `;

        const [collected, ptHints] = await Promise.all([
          fetchStreamsFor(item, reqSeason, reqEpisode),
          fetchPtSubtitleHintsForSelection(item, reqSeason, reqEpisode)
        ]);
        if (myToken !== state.scrapeToken) return;

        annotateStreamsWithPtSubs(collected, ptHints);
        state.scrapedStreams = [...collected];
        state.scrapedStreamsKey = getContextStreamsKey(item, reqSeason, reqEpisode);
        const subSuffix = ptHints.hasPtPt ? ' • 💬 PT-PT disponível' : (ptHints.hasPtBr ? ' • 💬 PT-BR disponível' : '');
        el.streamsSubtitleTarget.textContent = collected.length
          ? `${targetLabel} — ordenadas por velocidade e seeders${subSuffix}`
          : `${targetLabel} — nenhuma fonte devolvida pelos add-ons ativos`;
        renderScrapedStreamsList();

      }

      function playScrapedStream(st) {
        const epList = state.seriesEpisodesBySeason[state.selectedSeason] || [];
        const epObj = epList.find(e => e.episode === state.selectedEpisode);
        const progKey = getProgressKey(state.selectedItem.imdbId, state.selectedItem.type, state.selectedSeason, state.selectedEpisode);
        const savedProg = state.watchProgressMap[progKey];
        launchVideoPlayer({
          item: state.selectedItem,
          season: state.selectedSeason,
          episode: state.selectedEpisode,
          episodeTitle: epObj ? epObj.title : '',
          stream: st,
          manualPick: true,
          resumeSeconds: (savedProg && !savedProg.completed) ? savedProg.currentTime : 0
        });
      }

      async function quickPlaySelected() {
        const item = state.selectedItem;
        if (!item) return;
        if (!state.scrapedStreams.length) { showToast('A procurar fontes...'); await scrapeStreamsForCurrentSelection(); }
        const st = pickBestStream(state.scrapedStreams, '1080p', false) || pickTopStreams(state.scrapedStreams)[0];
        if (!st) { showToast('Nenhuma fonte disponível para este título.'); return; }
        playScrapedStream(st);
      }

      async function continuePoint(item) {
        const recs = Object.values(state.watchProgressMap).filter(r => r.imdbId === item.imdbId && r.type === 'series' && (r.updatedAt || 0) > 0);
        if (!recs.length) return null;
        const last = recs.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
        if (!last.completed && last.currentTime > 3) return { season: last.season || 1, episode: last.episode || 1 };
        const map = await getSeriesEpisodesMap(item);
        const f = furthestWatched(item.imdbId) || last;
        const next = computeAdjacentEpisode({ item, season: f.season || 1, episode: f.episode || 1 }, 1, map);
        return next ? { season: next.season, episode: next.episode } : { season: f.season || 1, episode: f.episode || 1 };
      }

      function sizeToMB(str) {
        const m = /([\d.,]+)\s*(TB|GB|MB)/i.exec(String(str || ''));
        if (!m) return Infinity;
        const n = parseFloat(m[1].replace(',', '.'));
        return n * ({ TB: 1048576, GB: 1024, MB: 1 }[m[2].toUpperCase()]);
      }

      // Por qualidade: a fonte mais rápida (mais seeders / episódio único) e a alternativa leve MAS com seeders ativos!
      function pickTopStreams(all) {
        const rankOrder = ['4K', '1080p', '720p', '480p', 'SD'];
        const groups = {};
        (all || []).filter(s => !s.isTest).forEach(s => { (groups[s.resolution] = groups[s.resolution] || []).push(s); });
        const out = [];
        Object.keys(groups).sort((a, b) => rankOrder.indexOf(a) - rankOrder.indexOf(b)).forEach(res => {
          const g = groups[res];
          const bySpeed = [...g].sort((a, b) => (b.speedScore || 0) - (a.speedScore || 0));
          const best = bySpeed[0];
          best._tag = best.directUrl ? '⚡ Mais rápida' : '🚀 Mais seeders';
          out.push(best);
          // Só considera como "🪶 Mais leve" fontes que tenham pelo menos 12 seeders (ou >= 30% dos seeders da melhor), nunca torrents mortos!
          const minSeeds = Math.max(8, Math.min(20, Math.floor((best.seeders || 0) * 0.3)));
          const healthy = g.filter(s => s !== best && (s.directUrl || (s.seeders || 0) >= minSeeds) && !s.isPack && sizeToMB(s.size) !== Infinity);
          const light = healthy.filter(s => !/HEVC/i.test(s.codec || ''));
          const pool = light.length ? light : healthy;
          let lite = pool.sort((a, b) => sizeToMB(a.size) - sizeToMB(b.size))[0] || bySpeed[1];
          if (lite && lite !== best) { lite._tag = '🪶 Mais leve'; out.push(lite); }
        });
        return out;
      }

      function renderScrapedStreamsList() {
        const top = pickTopStreams(state.scrapedStreams);
        const topSet = new Set(top);
        const rest = (state.scrapedStreams || []).filter(s => !s.isTest && !topSet.has(s));
        const combined = [...top, ...rest];
        let filtered = state.activeResFilter === 'ALL'
          ? combined
          : combined.filter(s => s.resolution.toUpperCase() === state.activeResFilter.toUpperCase());
        if (state.streamsPtOnly) {
          filtered = filtered
            .filter(s => s.subPtMatch === 'exact' || s.subPtMatch === 'avail')
            .sort((a, b) => (a.subPtMatch === 'exact' ? 0 : 1) - (b.subPtMatch === 'exact' ? 0 : 1));
        }

        el.streamsTotalBadge.textContent = `${filtered.filter(s => !s.isTest).length} streams`;
        el.streamsListContainer.innerHTML = '';

        if (!state.addons.some(a => a.enabled !== false)) {
          const warn = document.createElement('div');
          warn.className = 'p-3 rounded-xl ms-badge-warn border text-[11px]';
          warn.textContent = 'Não tens nenhum add-on de streams ativo. Abre ⚙️ TMDB & Add-ons para instalar um.';
          el.streamsListContainer.appendChild(warn);
        }

        const cachedKeys = new Set((state.episodeCacheItems || []).map(c => `${c.infoHash || ''}:${c.fileIdx != null ? c.fileIdx : ''}`));
        const isStreamCached = (st) => !!(st.fromCache || st.cached || (st.infoHash && (cachedKeys.has(`${st.infoHash}:${st.fileIdx != null ? st.fileIdx : ''}`) || cachedKeys.has(`${st.infoHash}:`))));

        filtered.sort((a, b) => (isStreamCached(b) ? 1 : 0) - (isStreamCached(a) ? 1 : 0));

        filtered.forEach(st => {
          const inCache = isStreamCached(st);
          const resColor = st.resolution === '4K'
            ? 'ms-badge-warn'
            : (st.resolution === '1080p' ? 'ms-badge-accent' : 'ms-badge-ok');

          let hint;
          if (inCache) hint = '⚡ Já guardado em disco • arranque imediato';
          else if (st.directUrl) hint = `☁️ Link direto${st.cached ? ' (em cache)' : ''} • reproduz já no browser`;
          else if (st.isWebRtcNative) hint = '🌐 WebRTC direto no browser';
          else hint = window.macstreamApp ? '🧲 Torrent • motor interno da app (TCP/UDP/DHT)' : '🧲 Torrent • Stremio local ou WebTorrent (só peers WebRTC)';

          const packBadge = st.isPack
            ? '<span class="px-1.5 py-0.5 rounded ms-badge ms-badge-accent text-[10px] font-semibold" title="Season Pack: descarrega apenas este episódio">📦 Pack (só 1 ep)</span>'
            : (st.infoHash ? '<span class="px-1.5 py-0.5 rounded ms-badge text-[10px] font-semibold">🎬 Episódio único</span>' : '');

          const card = document.createElement('div');
          card.className = 'ms-stream-card space-y-2 group';
          if (inCache) card.style.borderColor = 'var(--ms-ok-border)';
          card.setAttribute('role', 'button');
          card.setAttribute('aria-label', `Reproduzir ${st.resolution || ''} via ${st.addon || 'fonte'}${inCache ? ' (em cache)' : ''}`);
          bindButtonKeyboard(card);

          card.innerHTML = `
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="px-2 py-0.5 rounded-md border font-mono text-[11px] font-bold ${resColor}">${esc(st.resolution)}</span>
                <span class="text-[11px] font-bold ms-text-ink">${esc(st.addon)}</span>
                ${inCache ? '<span class="px-1.5 py-0.5 rounded ms-badge ms-badge-ok text-[10px] font-bold">⚡ Em Cache</span>' : ''}
                ${st._tag ? `<span class="px-1.5 py-0.5 rounded ms-badge ms-badge-accent text-[10px] font-semibold">${esc(st._tag)}</span>` : ''}
                ${packBadge}
                ${st.hdr ? `<span class="px-1.5 py-0.5 rounded ms-badge ms-badge-ok text-[10px] font-mono font-semibold">${esc(st.hdr)}</span>` : ''}
                ${st.codec ? `<span class="px-1.5 py-0.5 rounded ms-badge text-[10px] font-mono">${esc(st.codec)}</span>` : ''}
                ${st.subPtLabel ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold border ${st.subPtMatch === 'exact' ? 'ms-badge-ok' : 'ms-badge-accent'}">${esc(st.subPtLabel)}</span>` : ''}
                ${/HEVC|x265/i.test(st.codec || '') || st.resolution === '4K' ? '<span class="px-1.5 py-0.5 rounded ms-badge ms-badge-warn text-[10px] font-semibold" title="Ficheiro pesado de descodificar: o Mac pode aquecer">⚠ Aquece o Mac</span>' : ''}
              </div>
              <div class="flex items-center gap-2 font-mono text-[11px] shrink-0">
                ${st.seeders != null ? `<span class="${st.seeders < 3 ? 'ms-text-danger' : 'ms-text-ok'} font-semibold" title="Segundo o índice de fontes — o número real ligado costuma ser menor">${st.seeders >= 50 ? '🔥' : (st.seeders < 3 ? '💀' : '👤')} ${st.seeders}</span>` : ''}
                <span class="ms-text-muted">💾 ${esc(st.size)}</span>
              </div>
            </div>
            <p class="text-[11px] ms-text-ink-2 line-clamp-2 leading-relaxed">${esc(st.title)}</p>
            <div class="flex items-center justify-between pt-1 gap-2">
              <span class="text-[10px] font-mono ms-text-muted">${esc(hint)}</span>
              <span class="text-xs font-bold ms-text-accent group-hover:translate-x-0.5 mac-transition">▶ Ver</span>
            </div>
          `;

          card.addEventListener('click', () => {
            lsSet('ms_pref', { res: st.resolution, tag: st._tag || '' });
            playScrapedStream(st);
          });

          el.streamsListContainer.appendChild(card);
        });
      }

