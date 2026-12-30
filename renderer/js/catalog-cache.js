      // =======================================================================
      // 7c. SKILLS DA HOME v2.3: PAINEL CACHE/A SEGUIR, HUBS, FILTRO DE TEMPO & IPTV
      // =======================================================================
      state.episodeCacheItems = [];
      state._cacheInfoLoaded = false;
      state.episodeCacheBytes = 0;
      state.localCacheSim = storage.get('ms_local_cache_sim', []);
      state.cacheExitPolicy = localStorage.getItem('ms_cache_exit_policy') || 'continue';
      state.activeHub = 'foryou';
      state.activeTimePill = 'all';
      state.forceShowExplorer = false;

      function getContextStreamsKey(item, season, episode) {
        if (!item || !item.imdbId) return '';
        return item.type === 'series' ? `${item.imdbId}:${Number(season) || 1}:${Number(episode) || 1}` : `${item.imdbId}:movie`;
      }

      function findCacheEntryForItem(imdbId, season, episode, infoHash) {
        const rawList = state.episodeCacheItems || [];
        // Ignora entradas fantasma a 0% sem ficheiro real em disco (fontes mortas tentadas anteriormente)
        const list = rawList.filter(x => x && (x.completed || x.remuxReady || (x.existsOnDisk !== false && Number(x.progress || 0) > 0.005) || (x.activeInSwarm && (x.numPeers || 0) > 0)))
          .sort((a, b) => (Number(Boolean(b.completed)) - Number(Boolean(a.completed))) || ((Number(b.progress) || 0) - (Number(a.progress) || 0)));
        if (infoHash) {
          const byH = list.find(x => {
            if (!x.infoHash || x.infoHash.toLowerCase() !== String(infoHash).toLowerCase()) return false;
            if (imdbId && x.imdbId && x.imdbId !== imdbId) return false;
            if (season != null && Number(x.season || 0) !== Number(season)) return false;
            if (episode != null && Number(x.episode || 0) !== Number(episode)) return false;
            return true;
          });
          if (byH) return byH;
        }
        if (!imdbId) return null;
        return list.find(x => {
          if (x.imdbId !== imdbId) return false;
          if (season != null && Number(x.season || 0) !== Number(season)) return false;
          if (episode != null && Number(x.episode || 0) !== Number(episode)) return false;
          return true;
        }) || null;
      }

      async function pollEpisodeCache() {
        const E = window.macstreamApp && window.macstreamApp.engineUrl;
        if (E) {
          try {
            const r = await fetch(`${E}/cache-info`);
            if (r.ok) {
              const d = await r.json();
              if (d && d.ok) {
                state.episodeCacheItems = Array.isArray(d.items) ? d.items : [];
                state._cacheInfoLoaded = true;
                state.episodeCacheBytes = d.bytes || 0;
                state.diskFreeBytes = d.diskFreeBytes;
                state.lowDiskSpace = Boolean(d.lowDiskSpace);
              }
            }
          } catch (e) {}
        } else {
          state.episodeCacheItems = state.localCacheSim || [];
          state._cacheInfoLoaded = true;
          state.episodeCacheBytes = state.episodeCacheItems.reduce((acc, x) => acc + Math.round((x.length || 550 * 1048576) * (x.progress || 0)), 0);
        }
        renderEpisodeCacheSection();
        const badge = document.getElementById('sidebarCacheCountBadge');
        if (badge) badge.textContent = `${(state.episodeCacheItems || []).length} ep`;
      }

      function buildCacheEntryRow(entry) {
        const pct = Math.min(100, Math.round((entry.progress || 0) * 100));
        const epTag = entry.season ? ` • S${pad2(entry.season)}E${pad2(entry.episode || 1)}` : '';
        const speedMB = ((entry.downloadSpeed || 0) / (1024 * 1024)).toFixed(2);
        const statusLabel = entry.remuxReady ? '⚡ 100% MP4 Pronto (0ms)' : (entry.remuxing ? '🔄 A otimizar MP4 (0ms)...' : (pct >= 100 ? '✓ 100% em Disco' : (entry.paused ? `⏸ Em Pausa (${pct}%)` : `⬇ ${pct}% (${speedMB} MB/s)`)));
        const SEGS = 32;
        let pMap;
        if (Array.isArray(entry.pieceMap) && entry.pieceMap.length > 0) {
          const raw = entry.pieceMap;
          pMap = Array.from({ length: SEGS }, (_, i) => {
            const s = Math.floor((i * raw.length) / SEGS);
            const e = Math.max(s + 1, Math.floor(((i + 1) * raw.length) / SEGS));
            let sum = 0;
            for (let k = s; k < e && k < raw.length; k++) sum += Number(raw[k] || 0);
            return sum / Math.max(1, Math.min(e, raw.length) - s);
          });
        } else {
          const filled = Math.round((Math.max(0, Math.min(100, pct)) / 100) * SEGS);
          pMap = Array.from({ length: SEGS }, (_, i) => (i < filled ? (pct >= 100 ? 1 : 0.9) : 0));
        }
        const barsHtml = pMap.map(v => {
          const fill = v >= 0.85 ? '#10b981' : (v > 0.1 ? '#f59e0b' : 'transparent');
          return `<span class="piece-seg" data-filled="${v > 0.1 ? '1' : '0'}" style="flex:1;height:100%;background:${fill}"></span>`;
        }).join('');

        const row = document.createElement('div');
        row.className = 'ms-cache-ep-card';
        row.innerHTML = `
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0">
              <p class="text-xs font-bold ms-text-ink truncate">${esc(entry.title || entry.name || 'Episódio em Cache')}${esc(epTag)}</p>
              <p class="text-[10px] font-mono ms-text-ok truncate">${esc(statusLabel)}</p>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button type="button" class="cache-play-btn ms-btn ms-btn-primary text-[11px] px-2.5 py-1" aria-label="Abrir ${esc(entry.title || entry.name || 'episódio')}${esc(epTag)}">▶ Abrir</button>
              ${pct < 100 ? `<button type="button" class="cache-toggle-dl-btn ms-btn text-[10px] px-2 py-1" title="Pausar ou Continuar transferência" aria-label="${entry.paused ? 'Retomar transferência' : 'Pausar transferência'}">${entry.paused ? '⬇' : '⏸'}</button>` : ''}
              ${entry.season ? `<button type="button" class="cache-preload-next-btn ms-btn ms-btn-ok text-[10px] px-2 py-1" title="Pré-carregar episódio seguinte" aria-label="Pré-carregar episódio seguinte">⏭</button>` : ''}
              ${entry.imdbId && entry.season ? `<button type="button" class="cache-evict-series-btn ms-btn ms-btn-warn text-[10px] px-2 py-1" title="Apagar todos os episódios em cache de ${esc(entry.title || 'esta série')} (mantém o histórico)" aria-label="Apagar cache da série ${esc(entry.title || 'esta série')}">🧹 Série</button>` : ''}
              <button type="button" class="cache-evict-btn ms-btn ms-btn-danger text-[10px] px-2 py-1" title="Apagar da cache" aria-label="Apagar ${esc(entry.title || entry.name || 'episódio')} da cache">✕</button>
            </div>
          </div>
          <div class="piece-map-mini" title="Blocos guardados no disco (${pct}%)">${barsHtml}</div>
        `;

        row.querySelector('.cache-play-btn').addEventListener('click', () => {
          const rawId = entry.imdbId || ('cache-' + entry.infoHash);
          const it = knownItem(entry.imdbId) || { imdbId: rawId, type: entry.season ? 'series' : 'movie', title: entry.title || entry.name, poster: entry.poster, backdrop: entry.backdrop };
          if (entry.title && it.title !== entry.title) it.title = entry.title;
          const s = entry.season || 1;
          const e = entry.episode || 1;
          const pKey = getProgressKey(entry.imdbId || it.imdbId, it.type, s, e);
          const saved = state.watchProgressMap[pKey] || (entry.imdbId && state.watchProgressMap[getProgressKey(entry.imdbId, 'series', s, e)]);
          launchVideoPlayer({
            item: it,
            season: s,
            episode: e,
            episodeTitle: '',
            stream: { addon: 'Cache em Disco', title: entry.name || entry.title, filename: entry.name || '', resolution: '1080p', seeders: entry.numPeers || 50, infoHash: entry.infoHash, fileIdx: entry.fileIdx, fromCache: true, magnetUri: entry.magnet || buildMagnet(entry.infoHash, it.title, []) },
            resumeSeconds: saved && !saved.completed ? saved.currentTime : 0
          });
        });

        const tBtn = row.querySelector('.cache-toggle-dl-btn');
        if (tBtn) {
          tBtn.addEventListener('click', async () => {
            const E = window.macstreamApp && window.macstreamApp.engineUrl;
            if (E) {
              if (entry.paused) await fetch(`${E}/resume-download?hash=${entry.infoHash}&fileIdx=${entry.fileIdx || 0}`).catch(() => {});
              else await fetch(`${E}/pause?hash=${entry.infoHash}&pauseSwarm=1`).catch(() => {});
              setTimeout(pollEpisodeCache, 200);
            } else {
              entry.paused = !entry.paused;
              renderEpisodeCacheSection();
            }
          });
        }

        const nBtn = row.querySelector('.cache-preload-next-btn');
        if (nBtn) {
          nBtn.addEventListener('click', async () => {
            const it = knownItem(entry.imdbId) || { imdbId: entry.imdbId, type: 'series', title: entry.title, poster: entry.poster, backdrop: entry.backdrop };
            const map = await getSeriesEpisodesMap(it);
            const next = computeAdjacentEpisode({ item: it, season: entry.season || 1, episode: entry.episode || 1 }, 1, map);
            if (next) preloadItemToCache(it, next.season, next.episode, next.title);
            else showToast('Não há episódio seguinte disponível.', 'warn');
          });
        }

        const sBtn = row.querySelector('.cache-evict-series-btn');
        if (sBtn) {
          sBtn.addEventListener('click', async () => {
            const E = window.macstreamApp && window.macstreamApp.engineUrl;
            if (E && entry.imdbId) {
              await fetch(`${E}/cache-remove-series`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ imdbId: entry.imdbId })
              }).catch(() => {});
            } else {
              state.localCacheSim = (state.localCacheSim || []).filter(x => x.imdbId !== entry.imdbId);
              storage.set('ms_local_cache_sim', state.localCacheSim);
            }
            showToast(`🧹 Cache de "${entry.title || 'série'}" limpa (histórico mantido).`, 'success');
            pollEpisodeCache();
            renderContinueWatchingRow();
            if (typeof refreshCacheLabel === 'function') refreshCacheLabel();
          });
        }

        row.querySelector('.cache-evict-btn').addEventListener('click', async (ev) => {
          const btn = ev.currentTarget;
          if (btn) btn.disabled = true;
          // UI otimista: remove a linha imediatamente antes do pedido de rede terminar
          row.style.opacity = '0.35';
          row.style.pointerEvents = 'none';
          const E = window.macstreamApp && window.macstreamApp.engineUrl;
          if (E) await fetch(`${E}/evict?hash=${entry.infoHash}&fileIdx=${entry.fileIdx || 0}`).catch(() => {});
          else {
            state.localCacheSim = (state.localCacheSim || []).filter(x => !(x.infoHash === entry.infoHash && (x.fileIdx || 0) === (entry.fileIdx || 0)));
            storage.set('ms_local_cache_sim', state.localCacheSim);
          }
          showToast('Episódio apagado da cache.', 'info');
          pollEpisodeCache();
          renderContinueWatchingRow();
        });

        return row;
      }

      function renderEpisodeCacheSection() {
        const grid = document.getElementById('episodeCacheGrid');
        const sizeBadge = document.getElementById('episodeCacheSizeBadge');
        if (!grid) return;
        if (!renderEpisodeCacheSection._collapsed) renderEpisodeCacheSection._collapsed = new Set();

        const items = state.episodeCacheItems || [];
        const mb = (state.episodeCacheBytes || 0) / (1024 * 1024);
        const limitGb = state.lowDiskSpace ? 4 : (state.cacheLimitGb || 16);
        const pctUsed = Math.min(100, Math.round((mb / (limitGb * 1024)) * 100));
        const meterFill = document.getElementById('episodeCacheMeterFill');
        if (meterFill) {
          meterFill.style.width = `${mb > 0 ? Math.max(3, pctUsed) : 0}%`;
          meterFill.classList.toggle('is-warn', !state.lowDiskSpace && pctUsed >= 70 && pctUsed < 90);
          meterFill.classList.toggle('is-danger', Boolean(state.lowDiskSpace) || pctUsed >= 90);
        }
        const readyTotal = items.filter(x => x && (x.remuxReady || (x.progress || 0) >= 1)).length;
        const activeDl = items.filter(x => x && (x.downloadSpeed || 0) > 1024 && (x.progress || 0) < 1);
        const aggSpeedMB = activeDl.reduce((acc, x) => acc + (x.downloadSpeed || 0), 0) / (1024 * 1024);
        const sumEl = document.getElementById('episodeCacheSummaryText');
        if (sumEl) {
          if (!items.length) sumEl.textContent = 'Sem episódios em cache · clica para gerir';
          else if (aggSpeedMB > 0.05) sumEl.textContent = `${readyTotal}/${items.length} prontos · ↓ ${aggSpeedMB.toFixed(1)} MB/s`;
          else sumEl.textContent = `${readyTotal}/${items.length} prontos em disco`;
        }
        const p2pPill = document.getElementById('headerP2pStatusPill');
        const p2pTxt = document.getElementById('headerP2pStatusText');
        if (p2pPill && p2pTxt) {
          if (aggSpeedMB > 0.05) {
            p2pTxt.textContent = `↓ ${aggSpeedMB.toFixed(1)} MB/s`;
            p2pPill.classList.add('is-active');
          } else if (readyTotal > 0) {
            p2pTxt.textContent = `${readyTotal} EM CACHE`;
            p2pPill.classList.add('is-active');
          } else {
            p2pTxt.textContent = 'P2P PRONTO';
            p2pPill.classList.remove('is-active');
          }
        }
        if (sizeBadge) {
          const sizeTxt = (items.length || mb >= 1)
            ? (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB / ${limitGb} GB` : `${Math.max(1, Math.round(mb))} MB / ${limitGb} GB`)
            : `0 MB / ${limitGb} GB`;
          if (state.lowDiskSpace) {
            sizeBadge.textContent = `SSD < 10 GB · ${sizeTxt}`;
            sizeBadge.className = 'ms-cache-size-badge text-[10px] font-mono px-2 py-0.5 ms-text-warn';
            sizeBadge.title = 'Espaço livre no disco abaixo de 10 GB: limite automático da cache reduzido para 4 GB / 2 episódios.';
          } else {
            sizeBadge.textContent = sizeTxt;
            sizeBadge.className = 'ms-cache-size-badge text-[10px] font-mono px-2 py-0.5';
            sizeBadge.title = `Espaço ocupado na cache face ao limite de ${limitGb} GB`;
          }
        }

        const collapsedKey = Array.from(renderEpisodeCacheSection._collapsed).sort().join(',');
        const gridSig = items.map(e => [
          e.cacheKey || e.infoHash,
          e.fileIdx,
          Math.round((e.progress || 0) * 1000),
          e.remuxReady ? 1 : 0,
          e.remuxing ? 1 : 0,
          e.paused ? 1 : 0,
          Math.round((e.downloadSpeed || 0) / 10240),
          e.numPeers || 0,
          e.season || 0,
          e.episode || 0
        ].join(':')).join('|') + '##' + collapsedKey + '##' + items.length;
        if (renderEpisodeCacheSection._lastSig === gridSig && grid.childElementCount > 0) {
          return;
        }
        renderEpisodeCacheSection._lastSig = gridSig;

        grid.innerHTML = '';

        // Agrupar por série/título para manter a Home compacta
        const groups = new Map();
        items.forEach(entry => {
          const key = entry.imdbId || entry.title || entry.infoHash;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(entry);
        });

        Array.from(groups.entries()).forEach(([groupKey, groupEntries]) => {
          if (groupEntries.length === 1) {
            grid.appendChild(buildCacheEntryRow(groupEntries[0]));
            return;
          }

          const first = groupEntries[0];
          const isExpanded = !renderEpisodeCacheSection._collapsed.has(groupKey);
          const readyCount = groupEntries.filter(e => e.remuxReady || (e.progress || 0) >= 1).length;
          const wrapper = document.createElement('div');
          wrapper.className = 'ms-cache-group';

          const header = document.createElement('div');
          header.className = 'ms-cache-group-header';
          header.setAttribute('role', 'button');
          header.setAttribute('tabindex', '0');
          header.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
          header.setAttribute('aria-label', `${isExpanded ? 'Recolher' : 'Expandir'} episódios em cache de ${first.title || first.name || 'série'}`);
          header.innerHTML = `
            <div class="flex items-center gap-2 min-w-0">
              <span class="ms-cache-group-chevron ${isExpanded ? 'is-open' : ''}" aria-hidden="true">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
              </span>
              <div class="min-w-0">
                <p class="text-xs font-bold ms-text-ink truncate">${esc(first.title || first.name || 'Série em Cache')} <span class="ms-text-muted font-normal">(${groupEntries.length} eps)</span></p>
                <p class="text-[10px] font-mono ms-text-ok truncate">${readyCount}/${groupEntries.length} prontos em disco</p>
              </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              ${first.imdbId ? `<button type="button" class="cache-group-evict-btn ms-btn ms-btn-warn text-[10px] px-2 py-1" title="Apagar todos os episódios desta série" aria-label="Apagar todos os episódios em cache de ${esc(first.title || 'esta série')}">🧹 Série</button>` : ''}
            </div>
          `;

          if (typeof bindButtonKeyboard === 'function') bindButtonKeyboard(header);
          else header.addEventListener('keydown', (ev) => {
            if (!ev || (ev.key !== 'Enter' && ev.key !== ' ')) return;
            if (ev.target && ev.target !== header && /^(BUTTON|INPUT|SELECT|TEXTAREA|A)$/i.test(String(ev.target.tagName || ''))) return;
            if (ev.key === ' ' && typeof ev.preventDefault === 'function') ev.preventDefault();
            header.click();
          });
          header.addEventListener('click', (e) => {
            if (e.target.closest('.cache-group-evict-btn')) return;
            if (renderEpisodeCacheSection._collapsed.has(groupKey)) renderEpisodeCacheSection._collapsed.delete(groupKey);
            else renderEpisodeCacheSection._collapsed.add(groupKey);
            renderEpisodeCacheSection();
          });

          const grpEvictBtn = header.querySelector('.cache-group-evict-btn');
          if (grpEvictBtn) {
            grpEvictBtn.addEventListener('click', async (e) => {
              e.stopPropagation();
              const E = window.macstreamApp && window.macstreamApp.engineUrl;
              if (E && first.imdbId) {
                await fetch(`${E}/cache-remove-series`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ imdbId: first.imdbId })
                }).catch(() => {});
              } else {
                state.localCacheSim = (state.localCacheSim || []).filter(x => x.imdbId !== first.imdbId);
                storage.set('ms_local_cache_sim', state.localCacheSim);
              }
              showToast(`🧹 Cache de "${first.title || 'série'}" limpa.`, 'success');
              pollEpisodeCache();
              renderContinueWatchingRow();
              if (typeof refreshCacheLabel === 'function') refreshCacheLabel();
            });
          }

          wrapper.appendChild(header);

          if (isExpanded) {
            const list = document.createElement('div');
            list.className = 'ms-cache-group-episodes';
            groupEntries.forEach(entry => {
              list.appendChild(buildCacheEntryRow(entry));
            });
            wrapper.appendChild(list);
          }

          grid.appendChild(wrapper);
        });

        // 2. Preenche a Central de Séries com até 2 séries ativas do teu histórico (excluindo séries terminadas)
        if (items.length < 2) {
          const cachedIds = new Set(items.map(x => x.imdbId).filter(Boolean));
          const bySeries = {};
          Object.values(state.watchProgressMap).forEach(r => {
            if (!r || !r.imdbId || r.dismissed || cachedIds.has(r.imdbId)) return;
            const cur = bySeries[r.imdbId];
            if (!cur || (r.updatedAt || 0) > (cur.updatedAt || 0)) bySeries[r.imdbId] = r;
          });
          state.cwMaps = state.cwMaps || {};
          const candidates = Object.values(bySeries).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
          let activeQueue = [];
          for (const r of candidates) {
            if (activeQueue.length >= 2 - items.length) break;
            const it = knownItem(r.imdbId) || { imdbId: r.imdbId, type: r.type || 'series', title: r.title, poster: r.poster, backdrop: r.backdrop };
            if (r.completed && it.type === 'series') {
              const map = state.episodesCache[r.imdbId] || state.cwMaps[r.imdbId];
              if (!map) {
                if (state.cwMaps[r.imdbId] === undefined) {
                  state.cwMaps[r.imdbId] = null;
                  getSeriesEpisodesMap(it).then(m => { state.cwMaps[r.imdbId] = m; renderEpisodeCacheSection(); }).catch(() => {});
                }
                continue;
              }
              const next = computeAdjacentEpisode({ item: it, season: r.season || 1, episode: r.episode || 1 }, 1, map);
              if (!next) continue; // Série terminada no último episódio — não mostrar como em curso
              activeQueue.push({ ...r, _nextEp: next });
            } else if (!r.completed && it.type === 'series') {
              activeQueue.push(r);
            }
          }
          if (activeQueue.length === 0) {
            const def1 = state.catalog.find(c => c.imdbId === 'tt0386676') || state.catalog[0];
            const def2 = state.catalog.find(c => c.imdbId === 'tt16358384') || state.catalog[1];
            activeQueue = [def1, def2].filter(Boolean).slice(0, 2 - items.length).map(it => ({
              imdbId: it.imdbId, title: it.title, type: it.type || 'series', poster: it.poster, backdrop: it.backdrop, season: 1, episode: 1, currentTime: 0, completed: false, isSuggestion: true
            }));
          }
          activeQueue.forEach(pickProg => {
            const fallbackIt = knownItem(pickProg.imdbId) || { imdbId: pickProg.imdbId, type: pickProg.type || 'series', title: pickProg.title, poster: pickProg.poster, backdrop: pickProg.backdrop };
            let sNum = pickProg.season || 1;
            let eNum = pickProg.episode || 1;
            let epSub = pickProg.episodeTitle || '';
            if (pickProg._nextEp) {
              sNum = pickProg._nextEp.season;
              eNum = pickProg._nextEp.episode;
              epSub = pickProg._nextEp.title || '';
            }
            const tagTxt = pickProg.isSuggestion
              ? `⚡ Pré-carrega S${pad2(sNum)}E${pad2(eNum)} no disco`
              : (pickProg.completed
                  ? `▶ Seguinte: S${pad2(sNum)}E${pad2(eNum)}${epSub ? ' — ' + epSub : ''}`
                  : `▶ Retomar S${pad2(sNum)}E${pad2(eNum)} aos ${formatTime(pickProg.currentTime)}`);

            const upRow = document.createElement('div');
            upRow.className = 'ms-cache-ep-card ms-cache-ep-row';
            upRow.innerHTML = `
              <div class="flex items-center gap-2.5 min-w-0">
                <img src="${esc(fallbackIt.poster)}" alt="" class="ms-dash-thumb ms-dash-thumb-sm" />
                <div class="min-w-0">
                  <span class="text-[9px] font-mono uppercase ms-text-warn block">${pickProg.isSuggestion ? '💡 Sugestão Maratona' : '📺 Série em Curso'}</span>
                  <p class="text-xs font-bold ms-text-ink truncate">${esc(fallbackIt.title)}</p>
                  <p class="text-[10px] ms-text-muted truncate">${esc(tagTxt)}</p>
                </div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" class="dash-up-play ms-btn ms-btn-primary text-[10px] px-2.5 py-1">▶ Ver</button>
                <button type="button" class="dash-up-cache ms-btn ms-btn-ok text-[10px] px-2 py-1" title="Guardar episódio no disco para arranque em 0ms">⚡ Cache</button>
                ${!pickProg.isSuggestion ? `<button type="button" class="dash-up-watched ms-btn text-[10px] px-2 py-1" title="Marcar S${pad2(sNum)}E${pad2(eNum)} como Visto">✓</button>` : ''}
              </div>
            `;
            upRow.querySelector('.dash-up-play').addEventListener('click', () => {
              if (!pickProg.isSuggestion && !pickProg.completed) resumeSavedProgressItem(pickProg);
              else quickPlayItemDirect(fallbackIt, sNum, eNum, 0, epSub);
            });
            upRow.querySelector('.dash-up-cache').addEventListener('click', () => {
              preloadItemToCache(fallbackIt, sNum, eNum, epSub);
            });
            const wBtn = upRow.querySelector('.dash-up-watched');
            if (wBtn) {
              wBtn.addEventListener('click', () => {
                markCardEpisodeWatched({
                  imdbId: fallbackIt.imdbId,
                  type: fallbackIt.type || 'series',
                  title: fallbackIt.title,
                  poster: fallbackIt.poster,
                  backdrop: fallbackIt.backdrop,
                  season: sNum,
                  episode: eNum,
                  episodeTitle: epSub,
                  infoHash: pickProg.infoHash,
                  fileIdx: pickProg.fileIdx
                });
              });
            }
            grid.appendChild(upRow);
          });
        }
      }

      // S2 & S3: Fila dinâmica de Hubs & Tempo Disponível
      function parseRuntimeMinutes(it) {
        const m = /(\d+)/.exec(String(it.runtime || ''));
        if (m) return parseInt(m[1], 10);
        return it.type === 'series' ? 48 : 115;
      }

      function renderHubSpotlightRow() {
        const box = document.getElementById('hubSpotlightContainer');
        if (!box) return;
        const show = state.appMode === 'cine' && state.activeNav === 'discover' && !state.searchQuery.trim() && !state.forceShowExplorer;
        box.classList.toggle('hidden', !show);
        if (!show) return;

        const poolMap = new Map();
        [...(state.home.pool || []), ...state.catalog, ...Object.values(state.home.known || {})].forEach(it => {
          if (it && it.imdbId && !poolMap.has(it.imdbId)) poolMap.set(it.imdbId, it);
        });
        let list = Array.from(poolMap.values());

        const hub = state.activeHub || 'foryou';
        let hubTitle = 'Escolhas em Destaque para Ti';
        let hubSub = 'Filmes e séries adaptados ao teu perfil e tempo disponível';

        if (hub === 'crime') {
          hubTitle = 'Crime, Máfia & Investigação';
          hubSub = 'Impérios criminosos, thrillers policiais e conspirações (estilo Tulsa King & The Wire)';
          list = list.filter(i => (i.genres || []).some(g => /Crime|Thriller|Mystery/i.test(g)));
        } else if (hub === 'prestige') {
          hubTitle = 'Séries & Dramas de Prestígio';
          hubSub = 'As produções mais aclamadas com nota IMDb superior a 8.0';
          list = list.filter(i => (i.genres || []).some(g => /Drama|History|Biography/i.test(g)) && (parseFloat(i.rating) || 0) >= 7.8);
        } else if (hub === 'scifi') {
          hubTitle = 'Ficção Científica, Espaço & Mistério';
          hubSub = 'Futuros distópicos, viagens espaciais e thrillers mentais';
          list = list.filter(i => (i.genres || []).some(g => /Sci-Fi|Science Fiction|Fantasy|Mystery/i.test(g)));
        } else if (hub === 'comedy') {
          hubTitle = 'Sitcoms & Comédias para Descontrair';
          hubSub = 'Episódios leves e rápidos para rir';
          list = list.filter(i => (i.genres || []).some(g => /Comedy|Animation|Family/i.test(g)));
        } else if (hub === 'action') {
          hubTitle = 'Ação, Adrenalina & Aventura';
          hubSub = 'Ritmo intenso do primeiro ao último minuto';
          list = list.filter(i => (i.genres || []).some(g => /Action|Adventure|War/i.test(g)));
        }

        const tp = state.activeTimePill || 'all';
        if (tp === '25') {
          list = list.filter(i => i.type === 'series' && (parseRuntimeMinutes(i) <= 35 || (i.genres || []).includes('Comedy')));
          hubSub += ' • Episódios curtos (~25 min)';
        } else if (tp === '50') {
          list = list.filter(i => i.type === 'series' && parseRuntimeMinutes(i) > 35);
          hubSub += ' • Episódios de série (~50 min)';
        } else if (tp === '95') {
          list = list.filter(i => i.type === 'movie' && parseRuntimeMinutes(i) <= 112);
          hubSub += ' • Filmes rápidos (até 1h50)';
        } else if (tp === '120') {
          list = list.filter(i => i.type === 'movie' && parseRuntimeMinutes(i) > 112);
          hubSub += ' • Sessão Cinema (+2h)';
        }

        if (!list.length) list = Array.from(poolMap.values()).slice(0, 14);
        list.sort((a, b) => (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0));

        box.innerHTML = '';
        const row = mkRow(hubTitle, hubSub, list.slice(0, 16).map(it => ({ item: it, badge: it.runtime || '' })));
        if (row) box.appendChild(row);
      }

      // S5: Faixa rápida de canais IPTV em direto na Home
      function renderHomeIptvStrip() {
        const sec = document.getElementById('homeIptvQuickStrip');
        const row = document.getElementById('homeIptvChipsRow');
        const lbl = document.getElementById('homeIptvTotalLabel');
        if (!sec || !row) return;
        if (window.getComputedStyle && window.getComputedStyle(sec).display === 'none') return;
        const show = state.appMode === 'cine' && state.activeNav === 'discover' && !state.searchQuery.trim() && !state.forceShowExplorer && Array.isArray(state.iptvChannels) && state.iptvChannels.length > 0;
        sec.classList.toggle('hidden', !show);
        if (!show) return;

        if (lbl) lbl.textContent = `• ${state.iptvChannels.length} canais disponíveis`;
        const favs = (state.iptvFavorites || []).map(id => findIptvChannel(id)).filter(Boolean);
        const recents = (state.iptvHistory || []).map(id => findIptvChannel(id)).filter(Boolean);
        const combined = [];
        const seen = new Set();
        [...favs, ...recents, ...state.iptvChannels.slice(0, 12)].forEach(ch => {
          if (ch && !seen.has(String(ch.id))) {
            seen.add(String(ch.id));
            combined.push(ch);
          }
        });

        row.innerHTML = '';
        combined.slice(0, 10).forEach(ch => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ms-iptv-chip';
          const isFav = state.iptvFavorites.includes(String(ch.id));
          btn.innerHTML = `
            <span class="w-2 h-2 rounded-full bg-emerald-400"></span>
            <span>${isFav ? '★ ' : ''}${esc(ch.name)}</span>
            <span class="text-[10px] text-slate-400 font-normal">${esc(cleanCategoryDisplayName(ch.category || 'Direto'))}</span>
          `;
          btn.addEventListener('click', () => {
            setAppMode('iptv');
            playIptvChannelById(ch.id);
          });
          row.appendChild(btn);
        });
      }

      async function preloadItemToCache(item, season, episode, epTitle) {
        if (!item) return;
        await ensureImdbId(item);
        let sNum = season || 1, eNum = episode || 1;
        if (item.type === 'series' && !season) {
          const cp = await continuePoint(item);
          if (cp) { sNum = cp.season; eNum = cp.episode; }
        }
        const label = item.type === 'series' ? `${item.title} S${pad2(sNum)}E${pad2(eNum)}` : item.title;
        showToast(`⚡ A preparar cache para ${label}…`);
        const streams = await fetchStreamsFor(item, sNum, eNum);
        const pick = pickBestStream(streams, '1080p', false) || (streams && streams[0]);
        if (!pick || (!pick.magnetUri && !pick.infoHash)) {
          showToast('Não encontrei torrent ativo para guardar em cache.');
          return;
        }
        const E = window.macstreamApp && window.macstreamApp.engineUrl;
        const magnet = pick.magnetUri || buildMagnet(pick.infoHash, item.title, []);
        if (E) {
          if (pick.infoHash) fetchAndInjectBrowserTorrent(E, pick.infoHash).catch(() => {});
          const q = new URLSearchParams({
            magnet,
            full: '1',
            title: item.title,
            imdbId: item.imdbId,
            poster: item.poster || '',
            backdrop: item.backdrop || ''
          });
          if (Number.isInteger(pick.fileIdx)) q.set('fileIdx', String(pick.fileIdx));
          if (item.type === 'series') {
            q.set('season', String(sNum));
            q.set('episode', String(eNum));
          }
          await fetch(`${E}/preload?${q.toString()}`).catch(() => {});
          showToast(`⚡ "${label}" adicionado à pasta de Cache!`);
          setTimeout(pollEpisodeCache, 400);
        } else {
          const h = (pick.infoHash || hashStr(magnet)).padEnd(40, '0').slice(0, 40);
          const simEntry = {
            infoHash: h,
            fileIdx: pick.fileIdx || 0,
            name: pick.filename || pick.title || `${item.title}.mkv`,
            title: item.title,
            imdbId: item.imdbId,
            season: item.type === 'series' ? sNum : null,
            episode: item.type === 'series' ? eNum : null,
            poster: item.poster,
            backdrop: item.backdrop,
            magnet,
            length: 550 * 1048576,
            progress: 0.24,
            paused: true,
            downloadSpeed: 0,
            numPeers: pick.seeders || 42,
            isPrimary: true,
            updatedAt: Date.now()
          };
          state.localCacheSim = [simEntry, ...(state.localCacheSim || []).filter(x => !(x.infoHash === h && x.imdbId === item.imdbId && Number(x.season || 0) === Number(simEntry.season || 0) && Number(x.episode || 0) === Number(simEntry.episode || 0)))].slice(0, 8);
          storage.set('ms_local_cache_sim', state.localCacheSim);
          pollEpisodeCache();
          showToast(`⚡ "${label}" guardado na pasta de Cache!`);
        }
      }

      async function quickPlayItemDirect(item, season, episode, resumeSec, epTitle) {
        if (!item) return;
        await ensureImdbId(item);
        let sNum = season || 1, eNum = episode || 1;
        if (item.type === 'series' && !season) {
          const cp = await continuePoint(item);
          if (cp) { sNum = cp.season; eNum = cp.episode; }
        }
        const pKey = getProgressKey(item.imdbId, item.type, sNum, eNum);
        const saved = state.watchProgressMap[pKey];
        const startAt = resumeSec != null ? resumeSec : ((saved && !saved.completed) ? saved.currentTime : 0);

        const cached = findCacheEntryForItem(item.imdbId, item.type === 'series' ? sNum : null, item.type === 'series' ? eNum : null);
        const usableCache = cached && cached.infoHash && (cached.completed || cached.remuxReady || cached.explicitCache || (cached.existsOnDisk && Number(cached.progress || 0) >= 0.35));
        if (usableCache) {
          launchVideoPlayer({
            item,
            season: sNum,
            episode: eNum,
            episodeTitle: epTitle || '',
            stream: {
              addon: 'Cache Local MacStream',
              title: cached.name || item.title,
              filename: cached.name || '',
              resolution: '1080p',
              seeders: cached.numPeers || 60,
              infoHash: cached.infoHash,
              fileIdx: cached.fileIdx,
              fromCache: Boolean(cached.completed || cached.remuxReady),
              magnetUri: cached.magnet || buildMagnet(cached.infoHash, item.title, [])
            },
            resumeSeconds: startAt
          });
          return;
        }

        const label = item.type === 'series' ? `${item.title} • S${pad2(sNum)}E${pad2(eNum)}` : item.title;
        showToast(`⚡ A escolher a fonte mais rápida para ${label}…`);
        const streams = await fetchStreamsFor(item, sNum, eNum);
        state.scrapedStreams = streams;
        state.scrapedStreamsKey = getContextStreamsKey(item, sNum, eNum);
        const best = pickBestStream(streams, '1080p', false) || (streams && streams[0]);
        if (!best) {
          showToast('Sem fontes automáticas — escolhe manualmente na gaveta.');
          openDetailDrawer(item);
          return;
        }
        launchVideoPlayer({
          item,
          season: sNum,
          episode: eNum,
          episodeTitle: epTitle || (saved && saved.episodeTitle) || '',
          stream: best,
          resumeSeconds: startAt
        });
      }

      function syncHomeVsExplorerVisibility() {
        const isHomePure = state.appMode === 'cine' && state.activeNav === 'discover' && !state.searchQuery.trim() && state.activeGenre === 'ALL' && !catFiltersActive() && !state.forceShowExplorer;
        const topDash = document.getElementById('homeTopDashboard');
        const hubsBar = document.getElementById('homeHubsAndTimeBar');
        const openBanner = document.getElementById('openExplorerBanner');
        const catSec = document.getElementById('catalogExplorerSection');
        const backBtn = document.getElementById('backToHomeFromCatalogBtn');
        if (topDash) topDash.classList.toggle('hidden', !isHomePure);
        if (hubsBar) hubsBar.classList.toggle('hidden', !isHomePure);
        if (openBanner) openBanner.classList.toggle('hidden', !isHomePure);
        if (catSec) catSec.classList.toggle('hidden', isHomePure);
        if (backBtn) backBtn.classList.toggle('hidden', state.activeNav !== 'discover');
        const pp = document.getElementById('profilePanel');
        if (pp && state.activeNav !== 'profile') pp.classList.add('hidden');
      }

      function renderAllSections() {
        syncHomeVsExplorerVisibility();
        pollEpisodeCache();
        renderContinueWatchingRow();
        renderHubSpotlightRow();
        renderHomeIptvStrip();
        if (!document.getElementById('catalogExplorerSection').classList.contains('hidden')) {
          renderCatalogGrid();
        }
        renderHomeRows();
      }

