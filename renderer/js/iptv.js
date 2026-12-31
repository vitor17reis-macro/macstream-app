'use strict';
      // =======================================================================
      // 5C. MACSTREAM PRO IPTV LIVE ENGINE v2.5 (LOGOS + VARIANT GROUPING + 4 VISTAS)
      // =======================================================================
      function findIptvChannel(id) {
        if (id === undefined || id === null || id === '') return null;
        const s = String(id);
        return state.iptvChannels.find(c => String(c.id) === s) || state.iptvExtra[s] || null;
      }

      function getCurrentIptvChannel() {
        return findIptvChannel(state.iptvCurrentChannelId) || state.iptvChannels[0] || null;
      }

      function getSecondaryIptvChannel() {
        return findIptvChannel(state.iptvSecondaryChannelId);
      }

      // Converte caracteres Unicode sobrescritos/modificadores (ex: RTP1ᶠᴴᴰ, RTP1⁴ᴷ, SICᴴᴰ) para ASCII normal
      // Normalização e agrupamento de canais extraídos para iptv-channels.js
      function saveChannels(list) {
        CineDB.put('kv', { key: 'channels', value: list });
        try { localStorage.removeItem('macstream_channels'); } catch (e) { console.warn('[iptv] removeItem macstream_channels falhou:', e && e.message ? e.message : e); }
      }

      function buildIptvStreamUrl(ch, extOverride) {
        if (!ch) return '';
        let url = ch.url || '';
        if (ch.xtreamStreamId && state.xtreamConfig.server) {
          let base = state.xtreamConfig.server.trim().replace(/\/+$/, '');
          if (!/^https?:\/\//i.test(base)) base = 'http://' + base;
          const u = encodeURIComponent(state.xtreamConfig.username.trim());
          const p = encodeURIComponent(state.xtreamConfig.password.trim());
          const sid = encodeURIComponent(String(ch.xtreamStreamId));
          const safeExt = (ext) => String(ext || 'mp4').replace(/[^a-z0-9]/gi, '') || 'mp4';
          if (ch.section === 'vod') {
            url = `${base}/movie/${u}/${p}/${sid}.${safeExt(ch.format)}`;
          } else if (ch.section === 'series') {
            url = `${base}/series/${u}/${p}/${sid}.${safeExt(ch.format)}`;
          } else {
            const ext = safeExt(extOverride || (state.iptvEngineMode === 'ts' ? 'ts' : 'm3u8'));
            url = `${base}/live/${u}/${p}/${sid}.${ext}`;
          }
        }
        return url;
      }

      function updateIptvCounts() {
        const liveCount = state.iptvChannels.filter(c => (c.section || 'live') === 'live').length;
        const vodCount = state.iptvChannels.filter(c => c.section === 'vod').length;
        const seriesCount = state.iptvChannels.filter(c => c.section === 'series').length;
        el.countLiveBadge.textContent = liveCount;
        el.countVodBadge.textContent = vodCount;
        el.countSeriesBadge.textContent = seriesCount;
        el.countFavsBadge.textContent = state.iptvFavorites.length;
        el.countHistoryBadge.textContent = state.iptvHistory.length;
        el.headerIptvCountBadge.textContent = String(state.iptvChannels.length);
      }

      function getIptvSectionChannels() {
        if (state.iptvSeriesDrill && state.iptvActiveSection === 'series') {
          return state.iptvSeriesDrill.episodes;
        }
        if (state.iptvActiveSection === 'favs') {
          return state.iptvChannels.filter(c => state.iptvFavorites.includes(String(c.id)));
        }
        if (state.iptvActiveSection === 'history') {
          return state.iptvHistory.map(id => findIptvChannel(id)).filter(Boolean);
        }
        return state.iptvChannels.filter(c => (c.section || 'live') === state.iptvActiveSection);
      }

      function matchesIptvPortal(catName, chName, portalCode) {
        if (!portalCode || portalCode === 'ALL') return true;
        const cat = String(catName || 'Geral');
        const combined = `${cat} ${chName || ''}`.toLowerCase();
        if (portalCode === 'PINNED') {
          return Array.isArray(state.iptvPinnedCategories) && state.iptvPinnedCategories.includes(cat);
        }
        if (portalCode === 'PT') {
          return /(\bpt\b|portugal|portug|tuga|rtp|sic|tvi|cmt|porto canal|sport ?tv|eleven|bnt|benfica|sporting|lusit)/i.test(combined);
        }
        if (portalCode === 'SPORT') {
          return /(desporto|sport|futebol|soccer|dazn|eleven|eurosport|nba|f1|motor|ufc|combat|bola|premier|champions)/i.test(combined);
        }
        if (portalCode === 'CINE') {
          return /(cinema|filme|movie|series|séries|tvcine|hollywood|hbo|axn|fox|star|syfy|amc|disney|kids|infantil|doc)/i.test(combined);
        }
        if (portalCode === 'INTL') {
          return /(\buk\b|\bus\b|\busa\b|\bes\b|\bbr\b|\bfr\b|brasil|espanha|english|france|deutsch|italia|internacional|world|news|bbc|cnn|sky)/i.test(combined);
        }
        return true;
      }

      function togglePinIptvCategory(catName) {
        const target = catName || state.iptvSelectedCategory;
        if (!target || target === 'ALL') {
          showToast('Seleciona primeiro uma pasta na coluna da esquerda para a fixares 📌');
          return;
        }
        const list = Array.isArray(state.iptvPinnedCategories) ? [...state.iptvPinnedCategories] : [];
        const idx = list.indexOf(target);
        if (idx >= 0) {
          list.splice(idx, 1);
          showToast(`Pasta "${target}" desafixada`);
        } else {
          list.unshift(target);
          showToast(`Pasta "${target}" fixada no topo 📌`);
        }
        state.iptvPinnedCategories = list;
        storage.set('ms_iptv_pinned_cats', list);
        syncUserStateToDisk();
        populateIptvCategories();
        renderIptvChannelList();
      }

      function populateIptvCategories() {
        const secList = getIptvSectionChannels().filter(c => matchesIptvPortal(c.category, c.name, state.iptvActivePortal));
        const pinnedSet = new Set(state.iptvPinnedCategories || []);
        const rawCats = Array.from(new Set(secList.map(c => c.category || 'Geral')));
        rawCats.sort((a, b) => {
          const ap = pinnedSet.has(a) ? 0 : 1;
          const bp = pinnedSet.has(b) ? 0 : 1;
          if (ap !== bp) return ap - bp;
          const aPt = /portugal/i.test(a) ? 0 : 1;
          const bPt = /portugal/i.test(b) ? 0 : 1;
          if (aPt !== bPt) return aPt - bPt;
          return a.localeCompare(b);
        });
        const prev = state.iptvSelectedCategory;
        const favCount = (state.iptvFavorites || []).length;
        el.iptvCategorySelect.innerHTML = `
          <option value="FAVS">★ Favoritos (${favCount})</option>
          <option value="ALL">Todas as Pastas (${secList.length})</option>
        `;
        const rawCatsFrag = document.createDocumentFragment();
        rawCats.forEach(cat => {
          const opt = document.createElement('option');
          opt.value = cat;
          opt.textContent = (pinnedSet.has(cat) ? '📌 ' : '') + cleanCategoryDisplayName(cat);
          rawCatsFrag.appendChild(opt);
        });
        el.iptvCategorySelect.appendChild(rawCatsFrag);
        const defaultPt = rawCats.find(c => /^🇵🇹\s*portugal$/i.test(cleanCategoryDisplayName(c)) || /^portugal$/i.test(cleanCategoryDisplayName(c))) || rawCats.find(c => /portugal/i.test(c) && !/low/i.test(c));
        if (prev === 'FAVS' || rawCats.includes(prev)) {
          el.iptvCategorySelect.value = prev;
        } else if (defaultPt && !state._iptvUserPickedCat && state.iptvActiveSection === 'live') {
          state.iptvSelectedCategory = defaultPt;
          el.iptvCategorySelect.value = defaultPt;
        } else {
          state.iptvSelectedCategory = 'ALL';
          el.iptvCategorySelect.value = 'ALL';
        }
        const pinBtn = document.getElementById('pinCurrentIptvCategoryBtn');
        if (pinBtn) {
          const isPinned = pinnedSet.has(state.iptvSelectedCategory);
          pinBtn.className = 'hidden';
          pinBtn.setAttribute('data-pinned', isPinned ? '1' : '0');
        }
      }

      let _iptvSearchIndex = null;
      let _iptvSearchIndexLen = -1;

      // Índice de pesquisa extraído para iptv-search.js
      function getFilteredIptvChannels() {
        if (!_iptvSearchIndex || _iptvSearchIndexLen !== (state.iptvChannels || []).length) {
          rebuildIptvSearchIndex();
        }
        const combinedQuery = (state.searchQuery.trim() + ' ' + (state.iptvLocalFilter || '').trim()).trim();
        const favSet = new Set(state.iptvFavorites || []);

        if (combinedQuery) {
          return searchIptvIndex(combinedQuery);
        }

        if (state.iptvNavTab === 'sports') {
          const cFilter = state.iptvSportsCountry || 'ALL';
          const order = { PT: 0, UK: 1, ES: 2, FR: 3, OTHER: 4 };
          const sports = _iptvSearchIndex.filter(entry => entry.isSports && (cFilter === 'ALL' || entry.country === cFilter));
          sports.sort((a, b) => (order[a.country] ?? 4) - (order[b.country] ?? 4));
          return sports.map(m => m.ch);
        }

        let list = getIptvSectionChannels();

        if (state.iptvSelectedCategory === 'FAVS') {
          list = state.iptvChannels.filter(c => favSet.has(String(c.id)));
        } else {
          if (state.iptvActivePortal && state.iptvActivePortal !== 'ALL') {
            list = list.filter(c => matchesIptvPortal(c.category, c.name, state.iptvActivePortal));
          }
          if (state.iptvSelectedCategory !== 'ALL') {
            list = list.filter(c => (c.category || 'Geral') === state.iptvSelectedCategory);
          }
        }
        return list;
      }

      // Lazy-Fetch automático do EPG (get_short_epg) para os canais Xtream visíveis no ecrã
      let _epgBatchTimer = null;
      const _epgFetchedAt = {};
      function scheduleVisibleChannelsEpgFetch(groupsSlice) {
        if (!state.xtreamConfig || !state.xtreamConfig.server) return;
        clearTimeout(_epgBatchTimer);
        _epgBatchTimer = setTimeout(async () => {
          const now = Date.now();
          const candidates = [];
          for (const g of (groupsSlice || [])) {
            const ch = g.primary || g;
            if (!ch || !ch.xtreamStreamId || (ch.section || 'live') !== 'live') continue;
            if (ch.epgNow && (_epgFetchedAt[ch.id] && now - _epgFetchedAt[ch.id] < 600000)) continue;
            _epgFetchedAt[ch.id] = now;
            candidates.push(ch);
            if (candidates.length >= 6) break;
          }
          if (!candidates.length) return;
          await Promise.all(candidates.map(ch => fetchXtreamShortEpg(ch, true)));
          renderIptvRichExplorer();
        }, 450);
      }

      // Seletor de 4 Vistas IPTV Zero-Scroll: Workspace · Cartões · Guia EPG · Teatro
      function setIptvViewMode(mode, quiet) {
        const norm = mode === 'list' ? 'workspace' : mode;
        const valid = ['workspace', 'cards', 'epg', 'theater'].includes(norm) ? norm : 'workspace';
        state.iptvViewMode = valid;
        try {
          localStorage.setItem('ms_iptv_view_mode_v25', valid);
          localStorage.setItem('ms_iptv_view_mode', valid);
        } catch (e) {}

        el.iptvWorkspaceView.setAttribute('data-view', valid);

        document.querySelectorAll('.iptv-view-mode-btn').forEach(btn => {
          const m = btn.getAttribute('data-iptv-view');
          btn.className = 'iptv-view-mode-btn px-2.5 py-1 rounded-lg text-[11px] font-semibold mac-transition ' +
            (m === valid ? 'ms-btn-primary shadow-sm' : 'ms-text-ink-2');
          btn.setAttribute('aria-pressed', m === valid ? 'true' : 'false');
        });

        const listBox = el.iptvChannelListContainer;
        const cardsBox = document.getElementById('iptvCardsGridContainer');
        const epgBox = document.getElementById('iptvEpgTimelineContainer');
        const thBtn = document.getElementById('iptvExpandTheaterBtn');

        if (listBox && cardsBox && epgBox) {
          listBox.classList.toggle('hidden', valid !== 'workspace');
          cardsBox.classList.toggle('hidden', valid !== 'cards');
          epgBox.classList.toggle('hidden', valid !== 'epg');
        }
        if (thBtn) {
          thBtn.textContent = valid === 'theater' ? '🖥 Voltar ao Workspace' : '🎬 Teatro';
          thBtn.setAttribute('aria-label', valid === 'theater' ? 'Voltar ao Workspace IPTV' : 'Expandir para modo Teatro');
        }
        renderIptvChannelList();

        if (!quiet) {
          const labels = {
            workspace: '🖥 Vista Workspace (Portais + Canais Deduplicados + Player)',
            cards: '🗂 Vista Cartões EPG + Mini-Player Flutuante',
            epg: '📅 Vista Guia de Programação EPG em Tempo Real',
            theater: '🎬 Modo Teatro (Janela Inteira sem Scroll)'
          };
          showToast(labels[valid]);
        }
      }

      // Renderização IPTV extraída para iptv-render.js
      function toggleIptvFavorite(channelId) {
        const idStr = String(channelId);
        const idx = state.iptvFavorites.indexOf(idStr);
        if (idx >= 0) {
          state.iptvFavorites.splice(idx, 1);
          showToast('Canal removido dos Favoritos');
        } else {
          state.iptvFavorites.unshift(idStr);
          showToast('Canal adicionado aos Favoritos ★');
        }
        storage.set('macstream_favs', state.iptvFavorites);
        syncUserStateToDisk();
        updateCurrentIptvChannelInfoUI();
        renderIptvChannelList();
      }

      function pushIptvHistory(channelId) {
        const idStr = String(channelId);
        state.iptvHistory = [idStr, ...state.iptvHistory.filter(x => x !== idStr)].slice(0, 40);
        storage.set('macstream_history', state.iptvHistory);
      }

      function closeIptvConnections(screenNum) {
        const app = window.macstreamApp;
        if (!app || !app.engineUrl) return;
        const screens = screenNum ? [screenNum] : [1, 2];
        screens.forEach((s) => {
          try { fetch(`${app.engineUrl}/iptv-close?screen=${s}`).catch(() => {}); } catch (_) {}
        });
      }

      function setIptvPrimaryStatus(mode, title, subtitle) {
        const ov = document.getElementById('iptvPrimaryStatusOverlay');
        if (!ov) return;
        const spin = document.getElementById('iptvStatusSpinner');
        const tEl = document.getElementById('iptvStatusTitle');
        const sEl = document.getElementById('iptvStatusSubtitle');
        const act = document.getElementById('iptvStatusActions');
        const dot = el.screen1HealthDot;
        if (!mode || mode === 'hidden') {
          ov.classList.add('hidden');
          ov.classList.remove('is-buffering');
          if (act) act.classList.add('hidden');
          if (dot) dot.className = 'w-2 h-2 rounded-full ms-dot-ok shrink-0';
          return;
        }
        ov.classList.remove('hidden');
        ov.classList.toggle('is-buffering', mode === 'buffering');
        if (tEl && title) tEl.textContent = title;
        if (sEl) sEl.textContent = subtitle || '';
        if (spin) spin.classList.toggle('hidden', mode === 'offline');
        if (act) act.classList.toggle('hidden', mode !== 'offline');
        if (dot) {
          dot.className = mode === 'offline'
            ? 'w-2 h-2 rounded-full ms-dot-danger shrink-0'
            : 'w-2 h-2 rounded-full ms-dot-warn shrink-0';
        }
      }
      window.__msSetIptvPrimaryStatus = setIptvPrimaryStatus;

      function zapIptvChannel(delta) {
        const list = typeof getFilteredIptvChannels === 'function' ? getFilteredIptvChannels() : [];
        if (!list.length) return false;
        const curIdx = list.findIndex(c => String(c.id) === String(state.iptvCurrentChannelId));
        const nextIdx = curIdx < 0
          ? (delta >= 0 ? 0 : list.length - 1)
          : (curIdx + delta + list.length) % list.length;
        const target = list[nextIdx];
        if (!target) return false;
        playIptvChannelById(target.id);
        setTimeout(() => {
          const row = document.querySelector(`.iptv-channel-item[data-ch-id="${CSS.escape(String(target.id))}"]`);
          if (row && typeof row.scrollIntoView === 'function') {
            row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          }
        }, 30);
        return true;
      }
      window.__msZapIptvChannel = zapIptvChannel;

      function destroyPrimaryIptvEngines() {
        if (primaryIptvHls) { try { primaryIptvHls.destroy(); } catch (e) { console.warn('[iptv] primaryIptvHls.destroy falhou:', e && e.message ? e.message : e); } primaryIptvHls = null; }
        if (primaryIptvMpegts) { try { primaryIptvMpegts.destroy(); } catch (e) { console.warn('[iptv] primaryIptvMpegts.destroy falhou:', e && e.message ? e.message : e); } primaryIptvMpegts = null; }
      }

      function destroySecondaryIptvEngines() {
        if (secondaryIptvHls) { try { secondaryIptvHls.destroy(); } catch (e) { console.warn('[iptv] secondaryIptvHls.destroy falhou:', e && e.message ? e.message : e); } secondaryIptvHls = null; }
        if (secondaryIptvMpegts) { try { secondaryIptvMpegts.destroy(); } catch (e) { console.warn('[iptv] secondaryIptvMpegts.destroy falhou:', e && e.message ? e.message : e); } secondaryIptvMpegts = null; }
      }

      function resetIptvScreenMonitor(key) {
        iptvMon[key].lastTime = -1;
        iptvMon[key].stallSeconds = 0;
        iptvMon[key].healingLockUntil = Date.now() + 3500;
      }

      function playIptvChannelById(channelId, opts = {}) {
        const ch = findIptvChannel(channelId);
        if (!ch) return;
        if (state && state.isOffline) {
          const mon = iptvMon && iptvMon.screen1;
          if (mon) {
            clearTimeout(mon.retryTimer);
            mon.retryTimer = null;
            mon.retrying = false;
            mon.failed = true;
          }
          if (typeof setIptvPrimaryStatus === 'function') {
            setIptvPrimaryStatus('offline', ch.name || 'TV em Direto', 'Sem ligação à Internet — TV em Direto indisponível');
          }
          if (typeof showToast === 'function') {
            showToast('📡 Sem ligação à Internet — TV em Direto indisponível', 'warn');
          }
          return;
        }

        // Séries Xtream: abrir lista de episódios em vez de tentar reproduzir a série
        if (ch.section === 'series' && ch.xtreamStreamId && !ch.url) {
          openXtreamSeries(ch);
          return;
        }

        const mon = iptvMon.screen1;
        clearTimeout(mon.retryTimer);
        mon.retryTimer = null;
        mon.retrying = false;
        mon.failed = false;
        if (!opts.isFailover) {
          mon.triedVariantIds = new Set([String(ch.id)]);
          mon.consecutiveHeals = 0;
        } else {
          if (!(mon.triedVariantIds instanceof Set)) mon.triedVariantIds = new Set();
          mon.triedVariantIds.add(String(ch.id));
        }

        state.iptvCurrentChannelId = ch.id;
        if (!state.privateMode) {
          try { localStorage.setItem('ms_iptv_last_ch', String(ch.id)); } catch (e) { console.warn('[iptv] gravar ms_iptv_last_ch falhou:', e && e.message ? e.message : e); }
        }
        resetIptvScreenMonitor('screen1');
        pushIptvHistory(ch.id);
        updateCurrentIptvChannelInfoUI();
        const existingList = el.iptvChannelListContainer;
        const targetNode = existingList && existingList.querySelector(`[data-ch-id="${CSS.escape(String(ch.id))}"]`);
        if (targetNode && existingList.childElementCount > 0) {
          existingList.querySelectorAll('.channel-active').forEach(n => n.classList.remove('channel-active'));
          targetNode.classList.add('channel-active');
          if (typeof renderSiblingVariantsBar === 'function') renderSiblingVariantsBar();
          if (typeof renderIptvQuickFavsBar === 'function') renderIptvQuickFavsBar();
        } else {
          renderIptvChannelList();
        }

        if (ch.xtreamStreamId && state.xtreamConfig.server && (ch.section || 'live') === 'live') {
          fetchXtreamShortEpg(ch);
        }
        loadIptvStreamOnVideo(el.iptvPrimaryVideo, ch, true);
      }

      function playSecondaryIptvChannelById(channelId, opts = {}) {
        const ch = findIptvChannel(channelId);
        if (!ch || (ch.section === 'series' && ch.xtreamStreamId && !ch.url)) return;
        const mon = iptvMon.screen2;
        clearTimeout(mon.retryTimer);
        mon.retryTimer = null;
        mon.retrying = false;
        mon.failed = false;
        if (!opts.isFailover) {
          mon.triedVariantIds = new Set([String(ch.id)]);
          mon.consecutiveHeals = 0;
        } else {
          if (!(mon.triedVariantIds instanceof Set)) mon.triedVariantIds = new Set();
          mon.triedVariantIds.add(String(ch.id));
        }
        state.iptvSecondaryChannelId = ch.id;
        resetIptvScreenMonitor('screen2');
        el.secondaryChannelSelect.value = ch.id;
        el.secondaryChannelTitle.textContent = ch.name;
        loadIptvStreamOnVideo(el.iptvSecondaryVideo, ch, false);
      }

      function showIptvPlaybackProblem(isPrimary, expectedToken) {
        const ch = isPrimary ? getCurrentIptvChannel() : getSecondaryIptvChannel();
        const videoElem = isPrimary ? el.iptvPrimaryVideo : el.iptvSecondaryVideo;
        const mon = iptvMon[isPrimary ? 'screen1' : 'screen2'];
        if (expectedToken != null && expectedToken !== mon.loadToken) return;
        if (mon.retrying) return;

        clearTimeout(videoElem && videoElem._startupTimer);
        clearTimeout(videoElem && videoElem._stableTimer);
        if (isPrimary) destroyPrimaryIptvEngines();
        else destroySecondaryIptvEngines();

        const app = window.macstreamApp;
        const screenNum = isPrimary ? 1 : 2;
        const closePromise = (app && app.engineUrl)
          ? Promise.race([
              fetch(`${app.engineUrl}/iptv-close?screen=${screenNum}`).catch(() => {}),
              new Promise(r => setTimeout(r, 450))
            ])
          : Promise.resolve();
        if (videoElem) {
          videoElem.onerror = null;
          videoElem.pause();
          videoElem.removeAttribute('src');
          videoElem.load();
        }

        if (state && state.isOffline) {
          mon.failed = true;
          mon.retrying = false;
          if (typeof showScreenHealStatus === 'function') {
            showScreenHealStatus(isPrimary, '📡 Sem ligação à Internet — TV em Direto indisponível', 4000);
          }
          if (isPrimary && typeof setIptvPrimaryStatus === 'function') {
            setIptvPrimaryStatus('offline', ch ? ch.name : 'TV em Direto', 'Sem ligação à Internet — TV em Direto indisponível');
          }
          return;
        }

        // Escalada Automática com cooldown para libertar slot max_connections=1 no servidor Xtream:
        // Stage 1 (Remux FFmpeg) -> Stage 2 (Proxy VLC TS) -> Stage 3 (Proxy VLC HLS) -> Stage 4 (Direct Chromium DoH + HLS) -> Stage 5 (Variante Irmã não tentada)
        if (ch && (ch.section || 'live') === 'live') {
          const stageKey = isPrimary ? '_autoStage1' : '_autoStage2';
          const curStage = ch[stageKey] || 0;
          const autoMode = (state.iptvEngineMode || 'auto') === 'auto';
          const curTok = mon.loadToken;

          const scheduleStage = (nextStage, mode, label) => {
            ch[stageKey] = nextStage;
            mon.retrying = true;
            showScreenHealStatus(isPrimary, label, 2800);
            if (isPrimary) setIptvPrimaryStatus('connecting', ch ? ch.name : 'TV Direto', label);
            closePromise.finally(() => {
              if (curTok !== mon.loadToken || state.appMode !== 'iptv') return;
              mon.retryTimer = setTimeout(() => {
                if (curTok !== mon.loadToken || state.appMode !== 'iptv') return;
                mon.retrying = false;
                loadIptvStreamOnVideo(videoElem, ch, isPrimary, mode);
              }, 900);
            });
          };

          if (autoMode) {
            if (curStage === 0 && app && app.engineUrl) return scheduleStage(1, 'remux', '🔥 A ligar via Remux FFmpeg H.264/AAC...');
            if (curStage <= 1 && app && app.engineUrl) return scheduleStage(2, 'proxy-ts', '🛡️ A ligar via Proxy Local VLC (MPEG-TS)...');
            if (curStage <= 2 && app && app.engineUrl) return scheduleStage(3, 'proxy-hls', '⚡ A ligar via Proxy Local VLC (HLS)...');
            if (curStage <= 3) return scheduleStage(4, 'direct-hls', '🌐 A ligar via Electron Direto (DoH + HLS)...');
          }

          if (state.autoFailoverVariant !== false) {
            if (!(mon.triedVariantIds instanceof Set)) mon.triedVariantIds = new Set();
            mon.triedVariantIds.add(String(ch.id));
            if (mon.triedVariantIds.size < 4) {
              const alt = findLighterOrAlternativeVariant(ch, mon.triedVariantIds);
              if (alt && String(alt.id) !== String(ch.id)) {
                mon.retrying = true;
                showScreenHealStatus(isPrimary, `🔀 A mudar para sinal alternativo (${stripQualitySuffixFromName(alt.name)} ${extractVariantQualityTag(alt.name)})...`, 3000);
                mon.retryTimer = setTimeout(() => {
                  if (curTok !== mon.loadToken || state.appMode !== 'iptv') return;
                  mon.retrying = false;
                  if (isPrimary) playIptvChannelById(alt.id, { isFailover: true });
                  else playSecondaryIptvChannelById(alt.id, { isFailover: true });
                }, 1200);
                return;
              }
            }
          }
        }

        // Terminal stop: todas as variantes/motores esgotados — não entra em ciclo infinito
        mon.failed = true;
        mon.retrying = false;
        showScreenHealStatus(isPrimary, '⚠ Sem sinal em todas as variantes — verifica ligação ou escolhe outro canal', 4500);
        if (isPrimary) {
          setIptvPrimaryStatus('offline', ch ? `${ch.name} — Sem sinal` : 'Sinal indisponível', 'Tenta recarregar a emissão ou mudar para um sinal alternativo.');
          if (el.safariBlockBanner) el.safariBlockBanner.classList.add('hidden');
        }
      }

      function loadIptvStreamOnVideo(videoElem, ch, isPrimary, modeOverride) {
        if (!ch || !videoElem) return;
        const mon = iptvMon[isPrimary ? 'screen1' : 'screen2'];
        if (state && state.isOffline) {
          clearTimeout(mon.retryTimer);
          mon.retryTimer = null;
          mon.retrying = false;
          mon.failed = true;
          if (isPrimary && typeof destroyPrimaryIptvEngines === 'function') destroyPrimaryIptvEngines();
          else if (!isPrimary && typeof destroySecondaryIptvEngines === 'function') destroySecondaryIptvEngines();
          if (isPrimary && typeof setIptvPrimaryStatus === 'function') {
            setIptvPrimaryStatus('offline', ch.name || 'TV em Direto', 'Sem ligação à Internet — TV em Direto indisponível');
          }
          if (typeof showToast === 'function') {
            showToast('📡 Sem ligação à Internet — TV em Direto indisponível', 'warn');
          }
          return;
        }
        const loadToken = ++mon.loadToken;
        clearTimeout(mon.retryTimer);
        mon.retryTimer = null;
        mon.retrying = false;
        mon.failed = false;
        clearTimeout(videoElem._startupTimer);
        clearTimeout(videoElem._stableTimer);
        if (videoElem._playingCleanup) {
          try { videoElem._playingCleanup(); } catch (_) {}
          videoElem._playingCleanup = null;
        }
        if (!modeOverride) {
          ch[isPrimary ? '_autoStage1' : '_autoStage2'] = 0;
        }
        if (isPrimary) {
          destroyPrimaryIptvEngines();
          if (el.safariBlockBanner) el.safariBlockBanner.classList.add('hidden');
          setIptvPrimaryStatus('connecting', ch.name || 'TV Direto', 'A ligar emissão em direto...');
          resetIptvScreenMonitor('screen1');
        } else {
          destroySecondaryIptvEngines();
          resetIptvScreenMonitor('screen2');
        }

        videoElem.onerror = null;
        videoElem.pause();
        videoElem.removeAttribute('src');
        videoElem.load();

        const app = window.macstreamApp;
        const screenNum = isPrimary ? 1 : 2;
        const wanted = modeOverride || state.iptvEngineMode || 'auto';
        const isLive = (ch.section || 'live') === 'live';
        const isXtreamLive = Boolean(ch.xtreamStreamId && state.xtreamConfig && state.xtreamConfig.server && isLive);

        // Determina o motor ideal:
        // Na app Desktop Electron, canais Xtream em direto usam o Proxy VLC / Remux FFmpeg local para evitar bloqueios CORS, User-Agent e codecs AC3/MP2!
        let effectiveMode = wanted;
        if (wanted === 'auto') {
          if (app && app.engineUrl && isLive) {
            // Para servidores Xtream em direto, começa com Remux FFmpeg (.ts -> MP4 H.264/AAC) ou Proxy HLS
            effectiveMode = isXtreamLive ? 'remux' : 'proxy-hls';
            ch[isPrimary ? '_autoStage1' : '_autoStage2'] = isXtreamLive ? 1 : 3;
          } else {
            effectiveMode = 'direct-hls';
            ch[isPrimary ? '_autoStage1' : '_autoStage2'] = 4;
          }
        } else if (wanted === 'proxy') {
          effectiveMode = isXtreamLive ? 'proxy-ts' : 'proxy-hls';
        }

        const wantTsExt = (effectiveMode === 'ts' || effectiveMode === 'remux' || effectiveMode === 'proxy-ts');
        const rawUrl = buildIptvStreamUrl(ch, wantTsExt ? 'ts' : 'm3u8');
        if (!rawUrl) {
          showToast('Este canal não tem URL de reprodução.');
          return;
        }

        let streamUrl = rawUrl;
        let engine = 'native';

        if (effectiveMode === 'remux' && app && app.engineUrl) {
          streamUrl = `${app.engineUrl}/iptv-remux?url=${encodeURIComponent(rawUrl)}&screen=${screenNum}&_t=${Date.now()}`;
          engine = 'remux';
        } else if ((effectiveMode === 'proxy-ts' || effectiveMode === 'proxy-hls') && app && app.engineUrl) {
          const modeQs = effectiveMode === 'proxy-hls' ? '&mode=hls' : '';
          streamUrl = `${app.engineUrl}/iptv-proxy?url=${encodeURIComponent(rawUrl)}&screen=${screenNum}${modeQs}&_t=${Date.now()}`;
          if (effectiveMode === 'proxy-ts' || /\.ts(\?|$)/i.test(rawUrl)) {
            engine = (window.mpegts && window.mpegts.isSupported()) ? 'ts' : 'native';
          } else {
            engine = (window.Hls && window.Hls.isSupported()) ? 'hls' : 'native';
          }
        } else {
          // Fecha qualquer stream antigo no motor local se mudou para modo direto (Electron DoH + VLC UA)
          if (app && app.engineUrl) {
            fetch(`${app.engineUrl}/iptv-close?screen=${screenNum}`).catch(() => {});
          }
          const isHls = /\.m3u8(\?|$)/i.test(streamUrl);
          const isTs = /\.ts(\?|$)/i.test(streamUrl);
          const nativeHls = Boolean(videoElem.canPlayType('application/vnd.apple.mpegurl'));
          if (effectiveMode === 'direct-hls') engine = (window.Hls && window.Hls.isSupported()) ? 'hls' : 'native';
          else if (!isHls && !isTs) engine = 'native';
          else if (isTs) engine = 'ts';
          else if (effectiveMode === 'hlsjs' || !nativeHls) engine = 'hls';
          else engine = 'native';
        }

        const labels = {
          native: ['Nativo HTML5', 'Nativo'],
          hls: [streamUrl.includes('/iptv-proxy') ? 'Proxy VLC + HLS' : 'Electron DoH + HLS.js', streamUrl.includes('/iptv-proxy') ? 'Proxy HLS' : 'HLS.js'],
          ts: [streamUrl.includes('/iptv-proxy') ? 'Proxy VLC + MPEG-TS' : 'MPEG-TS (.ts)', streamUrl.includes('/iptv-proxy') ? 'Proxy TS' : 'MPEG-TS'],
          remux: ['FFmpeg Live Remux (H.264/AAC)', 'Auto Remux']
        };
        if (isPrimary && labels[engine]) {
          el.engineBadge.textContent = labels[engine][0];
          el.osdEngineTag.textContent = labels[engine][1];
        }

        const safePlay = () => {
          if (loadToken !== mon.loadToken) return;
          const p = videoElem.play();
          if (p && p.catch) {
            p.catch((err) => {
              if (loadToken !== mon.loadToken) return;
              // Só silencia se o Chromium bloquear autoplay (NotAllowedError) — nunca em AbortError por troca de fonte!
              if (err && err.name === 'NotAllowedError') {
                videoElem.muted = true;
                videoElem.play().catch(() => {});
              }
            });
          }
        };

        // Watchdog de Arranque: 9.5s para Remux FFmpeg (probe + keyframe), 7.5s para TS/HLS/Direct
        if (isLive) {
          const timeoutMs = engine === 'remux' ? 12000 : 9000;
          videoElem._startupTimer = setTimeout(() => {
            if (loadToken !== mon.loadToken || state.appMode !== 'iptv') return;
            const curCh = isPrimary ? getCurrentIptvChannel() : getSecondaryIptvChannel();
            if (!curCh || String(curCh.id) !== String(ch.id)) return;
            if (videoElem.readyState < 2 && (videoElem.currentTime || 0) < 0.1) {
              showIptvPlaybackProblem(isPrimary, loadToken);
            }
          }, timeoutMs);
          const onPlaying = () => {
            if (loadToken !== mon.loadToken) return;
            clearTimeout(videoElem._startupTimer);
            mon.failed = false;
            if (isPrimary) setIptvPrimaryStatus('hidden');
            clearTimeout(videoElem._stableTimer);
            videoElem._stableTimer = setTimeout(() => {
              if (loadToken === mon.loadToken && !videoElem.paused && videoElem.readyState >= 2) {
                mon.triedVariantIds = new Set([String(ch.id)]);
                mon.consecutiveHeals = 0;
              }
            }, 5000);
          };
          const onWaiting = () => {
            if (loadToken !== mon.loadToken || mon.failed) return;
            if (isPrimary && !videoElem.paused) {
              setIptvPrimaryStatus('buffering', ch.name || 'TV Direto', 'A carregar buffer...');
            }
          };
          videoElem.addEventListener('playing', onPlaying);
          videoElem.addEventListener('canplay', onPlaying);
          videoElem.addEventListener('waiting', onWaiting);
          videoElem.addEventListener('stalled', onWaiting);
          videoElem._playingCleanup = () => {
            videoElem.removeEventListener('playing', onPlaying);
            videoElem.removeEventListener('canplay', onPlaying);
            videoElem.removeEventListener('waiting', onWaiting);
            videoElem.removeEventListener('stalled', onWaiting);
          };
        }

        let errored = false;
        const failOnce = () => {
          if (errored || loadToken !== mon.loadToken) return;
          errored = true;
          showIptvPlaybackProblem(isPrimary, loadToken);
        };

        if (engine === 'ts') {
          if (!(window.mpegts && window.mpegts.isSupported())) { failOnce(); return; }
          try {
            const player = window.mpegts.createPlayer(
              { type: 'mpegts', isLive, url: streamUrl },
              { enableWorker: false, enableStashBuffer: true, stashInitialSize: 256 * 1024, autoCleanupSourceBuffer: true }
            );
            player.attachMediaElement(videoElem);
            player.load();
            safePlay();
            player.on(window.mpegts.Events.ERROR, failOnce);
            if (isPrimary) primaryIptvMpegts = player; else secondaryIptvMpegts = player;
          } catch (e) {
            failOnce();
          }
          return;
        }

        if (engine === 'hls' && window.Hls && window.Hls.isSupported()) {
          const hls = new window.Hls({ enableWorker: false, maxBufferLength: 20, maxMaxBufferLength: 40, backBufferLength: 15, manifestLoadingTimeOut: 7000 });
          if (isPrimary) primaryIptvHls = hls; else secondaryIptvHls = hls;
          let mediaRecoveries = 0;
          let netRecoveries = 0;
          hls.on(window.Hls.Events.ERROR, (ev, data) => {
            if (loadToken !== mon.loadToken || !data || !data.fatal) return;
            if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && netRecoveries < 1) {
              netRecoveries++;
              try { hls.startLoad(); } catch (e) { failOnce(); }
            } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 1) {
              mediaRecoveries++;
              try { hls.recoverMediaError(); } catch (e) { failOnce(); }
            } else {
              failOnce();
            }
          });
          hls.loadSource(streamUrl);
          hls.attachMedia(videoElem);
          hls.on(window.Hls.Events.MANIFEST_PARSED, safePlay);
          return;
        }

        // Reprodução direta / Remux MP4 contínuo
        videoElem.onerror = failOnce;
        videoElem.src = streamUrl;
        safePlay();
      }

      function formatClock(ts) {
        if (!ts) return '';
        const d = new Date(ts * 1000);
        return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
      }

      function updateEpgProgress() {
        const bar = el.epgProgressBar;
        if (!bar) return;
        const ch = getCurrentIptvChannel();
        const now = ch && ch.epgNow;
        const wrap = bar.parentElement;
        if (now && now.start && now.end && now.end > now.start) {
          const pct = Math.max(0, Math.min(100, ((Date.now() / 1000 - now.start) / (now.end - now.start)) * 100));
          bar.style.width = pct.toFixed(1) + '%';
          wrap.classList.remove('hidden');
        } else {
          wrap.classList.add('hidden');
        }
      }

      function updateCurrentIptvChannelInfoUI() {
        const ch = getCurrentIptvChannel();
        if (!ch) return;
        el.osdChannelName.textContent = ch.name;
        el.iptvInfoChannelTitle.textContent = ch.name;
        el.iptvInfoCategoryBadge.textContent = cleanCategoryDisplayName(ch.category || 'Direto');
        el.iptvInfoStreamIdBadge.textContent = 'ID #' + ch.id;

        const isFav = state.iptvFavorites.includes(String(ch.id));
        el.iptvFavCurrentStar.textContent = isFav ? '★' : '☆';
        el.iptvFavCurrentLabel.textContent = isFav ? 'Nos Favoritos' : 'Favorito';

        const now = ch.epgNow || { time: 'AGORA', title: ch.name, desc: 'Transmissão em direto.' };
        const next = ch.epgNext || { time: 'A SEGUIR', title: 'Sem informação', desc: 'O guia de programação aparece quando o servidor o fornece.' };

        el.epgNowTime.textContent = now.time || 'AGORA';
        el.epgNowTitle.textContent = now.title || ch.name;
        el.epgNowDesc.textContent = now.desc || '';
        el.epgNextTime.textContent = next.time || 'A SEGUIR';
        el.epgNextTitle.textContent = next.title || 'Próximo Programa';
        el.epgNextDesc.textContent = next.desc || '';
        updateEpgProgress();
        renderSiblingVariantsBar();
      }

      function getBufferAhead(videoElem) {
        if (!videoElem || !videoElem.buffered || videoElem.buffered.length === 0) return 0;
        try {
          return Math.max(0, videoElem.buffered.end(videoElem.buffered.length - 1) - videoElem.currentTime);
        } catch (e) {
          return 0;
        }
      }

      function showScreenHealStatus(isPrimary, text, autoHideMs) {
        const badge = isPrimary ? el.screen1HealBadge : el.screen2HealBadge;
        const label = isPrimary ? el.screen1HealText : el.screen2HealText;
        const dot = isPrimary ? el.screen1HealthDot : el.screen2HealthDot;

        label.textContent = text;
        badge.classList.remove('hidden');
        dot.className = 'w-2 h-2 rounded-full ms-dot-warn shrink-0';

        clearTimeout(badge._hideTimer);
        badge._hideTimer = setTimeout(() => {
          badge.classList.add('hidden');
          dot.className = 'w-2 h-2 rounded-full ms-dot-ok shrink-0';
        }, autoHideMs || 3000);
      }

      function watchIptvScreen(key, videoElem, isPrimary) {
        const m = iptvMon[key];
        if (Date.now() < m.healingLockUntil || m.retrying || m.failed) return;
        if (isPrimary && el.safariBlockBanner && !el.safariBlockBanner.classList.contains('hidden')) return;

        const ch = isPrimary ? getCurrentIptvChannel() : getSecondaryIptvChannel();
        // Só faz auto-cura em emissões em direto (recarregar um filme VOD faria perder a posição)
        if (!ch || (ch.section || 'live') !== 'live' || videoElem.paused || videoElem.ended) {
          m.stallSeconds = 0;
          m.lastTime = videoElem.currentTime || 0;
          return;
        }

        const cur = videoElem.currentTime || 0;
        const buf = getBufferAhead(videoElem);
        const frozen = cur > 1 && Math.abs(cur - m.lastTime) < 0.005 && buf < 0.3;
        const neverStarted = cur <= 1 && videoElem.readyState < 2;
        m.lastTime = cur;

        if (!(frozen || neverStarted)) {
          m.stallSeconds = 0;
          return;
        }

        m.stallSeconds++;
        if (m.stallSeconds < 14) return;

        m.stallSeconds = 0;
        m.healingLockUntil = Date.now() + 35000;
        m.consecutiveHeals++;
        state.retryCount++;
        el.metricRetries.textContent = String(state.retryCount);

        if (m.consecutiveHeals > 6) {
          m.failed = true;
          showScreenHealStatus(isPrimary, '⚠ Sem sinal estável — tenta outro canal', 4000);
          if (isPrimary) setIptvPrimaryStatus('offline', ch ? `${ch.name} — Sem sinal` : 'Sinal instável', 'Sem sinal estável — recarrega ou escolhe outro canal.');
          return;
        }

        if (m.consecutiveHeals >= 2 && state.autoFailoverVariant) {
          if (!(m.triedVariantIds instanceof Set)) m.triedVariantIds = new Set();
          m.triedVariantIds.add(String(ch.id));
          if (m.triedVariantIds.size < 4) {
            const lighter = findLighterOrAlternativeVariant(ch, m.triedVariantIds);
            if (lighter) {
              m.consecutiveHeals = 0;
              showScreenHealStatus(isPrimary, `🔀 Auto-Failover para ${lighter.name}...`, 3500);
              if (isPrimary) playIptvChannelById(lighter.id, { isFailover: true });
              else playSecondaryIptvChannelById(lighter.id, { isFailover: true });
              return;
            }
          }
          m.failed = true;
          showScreenHealStatus(isPrimary, '⚠ Sem sinal estável em todas as variantes', 4000);
          if (isPrimary) setIptvPrimaryStatus('offline', ch ? `${ch.name} — Sem sinal` : 'Sinal indisponível', 'Sem sinal estável em todas as variantes.');
          return;
        }
        showScreenHealStatus(isPrimary, '↻ Auto-Cura: A reconectar emissão...', 3000);
        loadIptvStreamOnVideo(videoElem, ch, isPrimary);
      }

      function startIptvWatchdogLoop() {
        clearInterval(iptvWatchdogInterval);
        iptvWatchdogInterval = setInterval(() => {
          if (document.hidden || state.appMode !== 'iptv') return;

          const buf1 = getBufferAhead(el.iptvPrimaryVideo);
          if (state.multiViewActive) {
            const buf2 = getBufferAhead(el.iptvSecondaryVideo);
            el.metricBuffer.textContent = `${buf1.toFixed(1)}s / ${buf2.toFixed(1)}s`;
          } else {
            el.metricBuffer.textContent = `${buf1.toFixed(1)}s`;
          }

          if (el.iptvPrimaryVideo.videoHeight > 0) {
            const h1 = el.iptvPrimaryVideo.videoHeight + 'p';
            const h2 = (state.multiViewActive && el.iptvSecondaryVideo.videoHeight > 0)
              ? ` • ${el.iptvSecondaryVideo.videoHeight}p`
              : '';
            el.metricResolution.textContent = h1 + h2;
          }

          updateEpgProgress();

          if (state.autoReconnect) {
            watchIptvScreen('screen1', el.iptvPrimaryVideo, true);
            if (state.multiViewActive) watchIptvScreen('screen2', el.iptvSecondaryVideo, false);
          }
        }, 1000);
      }

      function stopIptvWatchdogLoop() {
        clearInterval(iptvWatchdogInterval);
        iptvWatchdogInterval = null;
      }

      function buildXtreamApiUrl(action, extra = '') {
        let base = state.xtreamConfig.server.trim().replace(/\/+$/, '');
        if (!/^https?:\/\//i.test(base)) base = 'http://' + base;
        const u = encodeURIComponent(state.xtreamConfig.username.trim());
        const p = encodeURIComponent(state.xtreamConfig.password.trim());
        const act = action ? '&action=' + encodeURIComponent(String(action)) : '';
        return `${base}/player_api.php?username=${u}&password=${p}${act}${extra}`;
      }

      async function fetchXtreamShortEpg(ch) {
        try {
          const res = await fetch(buildXtreamApiUrl('get_short_epg', `&stream_id=${encodeURIComponent(String(ch.xtreamStreamId || ''))}&limit=2`));
          if (!res.ok) return;
          const data = await res.json();
          if (data && Array.isArray(data.epg_listings) && data.epg_listings.length > 0) {
            const decodeB64 = (str) => {
              if (!str) return '';
              try { return decodeURIComponent(escape(atob(str))); } catch (e) { return str; }
            };
            const first = data.epg_listings[0];
            const start = Number(first.start_timestamp) || 0;
            const end = Number(first.stop_timestamp) || 0;
            ch.epgNow = {
              time: start && end ? `${formatClock(start)} – ${formatClock(end)}` : 'AGORA',
              start, end,
              title: decodeB64(first.title) || ch.name,
              desc: decodeB64(first.description) || 'Emissão em direto.'
            };
            if (data.epg_listings[1]) {
              const second = data.epg_listings[1];
              const s2 = Number(second.start_timestamp) || 0;
              ch.epgNext = {
                time: s2 ? `Às ${formatClock(s2)}` : 'A SEGUIR',
                title: decodeB64(second.title) || 'Seguinte',
                desc: decodeB64(second.description) || ''
              };
            }
            if (String(ch.id) === String(state.iptvCurrentChannelId)) updateCurrentIptvChannelInfoUI();
            ch.epgNone = false;
            touchIptvIndexEpg(ch);
          } else {
            // O fornecedor não envia guia para este canal (ex.: alguns canais DAZN)
            ch.epgNone = true;
          }
        } catch (e) {}
      }

      // Pré-carrega em segundo plano o EPG de TODOS os canais de Portugal e Desporto (4 pedidos em paralelo, ~10 min de validade),
      // para que a pesquisa (ex.: "benfica", "bournemouth") encontre o canal onde o jogo está a dar.
      let _epgPrefetchRunning = false;
      async function prefetchSportsAndPtEpg() {
        if (_epgPrefetchRunning || document.hidden || state.isOffline) return;
        if (!state.xtreamConfig || !state.xtreamConfig.server || !(state.iptvChannels || []).length) return;
        _epgPrefetchRunning = true;
        try {
          if (!_iptvSearchIndex || _iptvSearchIndexLen !== state.iptvChannels.length) rebuildIptvSearchIndex();
          const now = Date.now();
          const targets = _iptvSearchIndex
            .filter(e => (e.ch.section || 'live') === 'live' && e.ch.xtreamStreamId && (e.isSports || e.country === 'PT'))
            .filter(e => !(_epgFetchedAt[e.ch.id] && now - _epgFetchedAt[e.ch.id] < 600000))
            .sort((a, b) => ((a.country === 'PT' ? 0 : 1) - (b.country === 'PT' ? 0 : 1)) || ((a.isSports ? 0 : 1) - (b.isSports ? 0 : 1)))
            .map(e => e.ch);
          let next = 0, done = 0;
          const worker = async () => {
            while (next < targets.length) {
              const ch = targets[next++];
              _epgFetchedAt[ch.id] = Date.now();
              await fetchXtreamShortEpg(ch);
              done++;
              if (done % 25 === 0 && state.appMode === 'iptv' && !state.searchQuery.trim()) renderIptvRichExplorer();
            }
          };
          await Promise.all(Array.from({ length: 4 }, worker));
          if (state.appMode === 'iptv' && !state.searchQuery.trim()) renderIptvChannelList();
        } catch (e) {
        } finally {
          _epgPrefetchRunning = false;
        }
      }

      async function openXtreamSeries(ch) {
        if (!state.xtreamConfig.server) { showToast('Configura primeiro o Servidor Xtream.'); return; }
        showToast('A carregar episódios de "' + ch.name + '"...');
        try {
          const res = await fetch(buildXtreamApiUrl('get_series_info', `&series_id=${encodeURIComponent(String(ch.xtreamStreamId || ''))}`));
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const data = await res.json();
          let base = state.xtreamConfig.server.trim().replace(/\/+$/, '');
          if (!/^https?:\/\//i.test(base)) base = 'http://' + base;
          const u = encodeURIComponent(state.xtreamConfig.username.trim());
          const p = encodeURIComponent(state.xtreamConfig.password.trim());
          const episodes = [];
          const seasons = data && data.episodes ? data.episodes : {};
          Object.keys(seasons).sort((a, b) => Number(a) - Number(b)).forEach(sn => {
            (seasons[sn] || []).forEach(ep => {
              const ext = String(ep.container_extension || 'mp4').replace(/[^a-z0-9]/gi, '') || 'mp4';
              const id = 'sep-' + ep.id;
              const obj = {
                id,
                name: `S${pad2(sn)}E${pad2(ep.episode_num || 0)} • ${ep.title || ch.name}`,
                category: `Temporada ${sn}`,
                section: 'seriesep',
                format: ext,
                url: `${base}/series/${u}/${p}/${encodeURIComponent(String(ep.id || ''))}.${ext}`
              };
              episodes.push(obj);
              state.iptvExtra[id] = obj;
            });
          });
          if (episodes.length === 0) { showToast('Esta série não devolveu episódios.'); return; }
          state.iptvSeriesDrill = { title: ch.name, episodes };
          state.iptvSelectedCategory = 'ALL';
          state.iptvRenderLimit = 300;
          populateIptvCategories();
          renderIptvChannelList();
          showToast(`${episodes.length} episódios — escolhe um para reproduzir`);
        } catch (e) {
          showToast('Não foi possível obter os episódios (CORS/servidor).');
        }
      }

      function showXtreamModalFeedback(msg, type) {
        el.xtreamFeedbackBox.classList.remove('hidden', 'ms-badge-danger', 'ms-badge-ok', 'ms-badge-accent');
        el.xtreamFeedbackBox.classList.add('border');
        if (type === 'error') el.xtreamFeedbackBox.classList.add('ms-badge-danger');
        else if (type === 'success') el.xtreamFeedbackBox.classList.add('ms-badge-ok');
        else el.xtreamFeedbackBox.classList.add('ms-badge-accent');
        el.xtreamFeedbackBox.textContent = msg;
      }

      async function syncXtreamServer(ev) {
        if (ev) ev.preventDefault();
        const profileName = el.xtreamProfileName.value.trim() || 'Servidor Principal Mac';
        const server = el.xtreamServerInput.value.trim().replace(/\/+$/, '');
        const username = el.xtreamUserInput.value.trim();
        const password = el.xtreamPassInput.value.trim();

        if (!server || !username || !password) {
          showXtreamModalFeedback('Preenche o servidor, utilizador e password.', 'error');
          return;
        }

        state.xtreamConfig = { profileName, server, username, password };
        storage.set('macstream_xtream', state.xtreamConfig);
        showXtreamModalFeedback('A sincronizar canais em direto, filmes e séries do servidor...', 'info');
        showToast('↻ A atualizar lista de canais IPTV...', 'info');
        if (el.refreshIptvPlaylistBtn) { el.refreshIptvPlaylistBtn.disabled = true; el.refreshIptvPlaylistBtn.classList.add('is-spinning'); }

        try {
          const authRes = await fetch(buildXtreamApiUrl(''));
          if (!authRes.ok) throw new Error('HTTP ' + authRes.status);
          const authData = await authRes.json();
          if (!authData || !authData.user_info || Number(authData.user_info.auth) === 0) {
            showXtreamModalFeedback('Utilizador ou password incorretos.', 'error');
            return;
          }

          const maxCons = authData.user_info.max_connections || '1';
          const activeCons = authData.user_info.active_cons || '0';
          state.xtreamConfig.maxConnections = maxCons;
          storage.set('macstream_xtream', state.xtreamConfig);

          const [liveCatsRes, liveStreamsRes, vodCatsRes, vodStreamsRes, seriesCatsRes, seriesRes] = await Promise.all([
            fetch(buildXtreamApiUrl('get_live_categories')).catch(() => null),
            fetch(buildXtreamApiUrl('get_live_streams')).catch(() => null),
            fetch(buildXtreamApiUrl('get_vod_categories')).catch(() => null),
            fetch(buildXtreamApiUrl('get_vod_streams')).catch(() => null),
            fetch(buildXtreamApiUrl('get_series_categories')).catch(() => null),
            fetch(buildXtreamApiUrl('get_series')).catch(() => null)
          ]);

          const liveCats = (liveCatsRes && liveCatsRes.ok) ? await liveCatsRes.json() : [];
          const liveStreams = (liveStreamsRes && liveStreamsRes.ok) ? await liveStreamsRes.json() : [];
          const vodCats = (vodCatsRes && vodCatsRes.ok) ? await vodCatsRes.json() : [];
          const vodStreams = (vodStreamsRes && vodStreamsRes.ok) ? await vodStreamsRes.json() : [];
          const seriesCats = (seriesCatsRes && seriesCatsRes.ok) ? await seriesCatsRes.json() : [];
          const seriesList = (seriesRes && seriesRes.ok) ? await seriesRes.json() : [];

          const catMap = {};
          [].concat(liveCats || [], vodCats || [], seriesCats || []).forEach(c => {
            if (c && c.category_id) catMap[String(c.category_id)] = c.category_name;
          });

          let cleanBase = /^https?:\/\//i.test(server) ? server : 'http://' + server;
          cleanBase = cleanBase.replace(/\/+$/, '');
          const u = encodeURIComponent(username);
          const p = encodeURIComponent(password);

          const allMapped = [];
          if (Array.isArray(liveStreams)) {
            liveStreams.forEach(st => {
              allMapped.push({
                id: 'xt-' + st.stream_id,
                xtreamStreamId: st.stream_id,
                name: st.name || ('Canal ' + st.stream_id),
                category: catMap[String(st.category_id)] || 'TV em Direto',
                logo: st.stream_icon || '',
                section: 'live',
                format: 'm3u8',
                url: `${cleanBase}/live/${u}/${p}/${st.stream_id}.m3u8`
              });
            });
          }

          if (Array.isArray(vodStreams)) {
            vodStreams.slice(0, 8000).forEach(vd => {
              const ext = vd.container_extension || 'mp4';
              allMapped.push({
                id: 'vod-' + vd.stream_id,
                xtreamStreamId: vd.stream_id,
                name: vd.name || ('Filme ' + vd.stream_id),
                category: catMap[String(vd.category_id)] || 'Filmes VOD',
                section: 'vod',
                format: ext,
                url: `${cleanBase}/movie/${u}/${p}/${vd.stream_id}.${ext}`
              });
            });
          }

          if (Array.isArray(seriesList)) {
            seriesList.slice(0, 4000).forEach(sr => {
              allMapped.push({
                id: 'ser-' + (sr.series_id || sr.num),
                xtreamStreamId: sr.series_id,
                name: sr.name || 'Série',
                category: catMap[String(sr.category_id)] || 'Séries',
                section: 'series',
                format: 'mp4',
                url: ''
              });
            });
          }

          if (allMapped.length > 0) {
            state.iptvChannels = allMapped;
            _iptvSearchIndex = null;
            _iptvSearchIndexLen = -1;
            saveChannels(allMapped);
            state.iptvNavTab = 'pt';
            state.iptvActivePortal = 'PT';
            state.iptvSelectedCategory = 'ALL';
            state._iptvUserPickedCat = false;
            const ptFirst = allMapped.find(c => (c.section || 'live') === 'live' && matchesIptvPortal(c.category, c.name, 'PT')) || allMapped[0];
            state.iptvCurrentChannelId = ptFirst.id;
            el.headerSubStatus.textContent = `${profileName} • ${allMapped.length} canais IPTV + Cine P2P`;
            el.iptvAccountStatusFooter.textContent = `Watchdog Ativo • Ligações: ${activeCons}/${maxCons}`;
            updateIptvCounts();
            populateIptvCategories();
            if (typeof window.__msSyncIptvTabPills === 'function') window.__msSyncIptvTabPills();
            renderIptvChannelList();
            setAppMode('iptv');
            playIptvChannelById(ptFirst.id);
            showXtreamModalFeedback(`Sincronizado! ${allMapped.length} canais carregados.`, 'success');
            showToast(`✓ Lista atualizada: ${allMapped.length} canais carregados!`, 'success');
            setTimeout(() => el.xtreamModal.classList.add('hidden'), 650);
          } else {
            showXtreamModalFeedback('Ligado, mas não foram devolvidos canais.', 'error');
            showToast('Servidor ligado mas sem canais devolvidos.', 'warn');
          }
        } catch (err) {
          const errMsg = err && err.message ? err.message : 'erro de ligação';
          showXtreamModalFeedback('Erro ao comunicar com o servidor Xtream (' + errMsg + ').', 'error');
          showToast('Erro ao atualizar lista IPTV: ' + errMsg, 'error');
        } finally {
          if (el.refreshIptvPlaylistBtn) { el.refreshIptvPlaylistBtn.disabled = false; el.refreshIptvPlaylistBtn.classList.remove('is-spinning'); }
        }
      }

      // =======================================================================
      // 6. METADATA ENGINE: CINEMETA + TMDB API + INDEXEDDB SMART CACHE
