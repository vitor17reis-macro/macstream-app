'use strict';

// Renderização de sidebars, grelha rica e lista de canais IPTV (extraído de iptv.js)
      function renderIptvPortalsSidebar() {
        const wsPortals = document.getElementById('iptvWorkspacePortalsList');
        if (!wsPortals) return;
        const secList = getIptvSectionChannels().filter(c => matchesIptvPortal(c.category, c.name, state.iptvActivePortal));
        const countsByCat = {};
        secList.forEach(c => {
          const k = c.category || 'Geral';
          countsByCat[k] = (countsByCat[k] || 0) + 1;
        });
        const pinnedSet = new Set(state.iptvPinnedCategories || []);
        const pFilter = (state.iptvPortalFilter || '').trim().toLowerCase();
        const cats = Object.keys(countsByCat)
          .filter(c => !pFilter || c.toLowerCase().includes(pFilter))
          .sort((a, b) => {
            const ap = pinnedSet.has(a) ? 0 : 1;
            const bp = pinnedSet.has(b) ? 0 : 1;
            return ap !== bp ? ap - bp : a.localeCompare(b);
          });

        wsPortals.innerHTML = '';
        const wsFrag = document.createDocumentFragment();

        // Categoria 0: ★ FAVORITOS (Acesso Imediato no Topo estilo Android TV)
        const favCount = (state.iptvFavorites || []).length;
        const favBtn = document.createElement('button');
        favBtn.type = 'button';
        favBtn.className = 'w-full text-left px-3 py-2 flex items-center justify-between text-xs font-semibold rounded-lg mb-1 transition ' +
          (state.iptvSelectedCategory === 'FAVS' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' : 'text-slate-300 hover:bg-white/5');
        favBtn.innerHTML = `<span class="flex items-center gap-1.5"><span class="text-amber-400">★</span> Favoritos</span><span class="text-[10px] font-mono px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300">${favCount}</span>`;
        favBtn.addEventListener('click', () => {
          state.iptvSelectedCategory = 'FAVS';
          el.iptvCategorySelect.value = 'FAVS';
          renderIptvChannelList();
        });
        wsFrag.appendChild(favBtn);

        const allBtn = document.createElement('button');
        allBtn.type = 'button';
        allBtn.className = 'w-full text-left px-3 py-2 flex items-center justify-between text-xs font-semibold rounded-lg mb-1 transition ' +
          (state.iptvSelectedCategory === 'ALL' ? 'bg-indigo-600 text-white' : 'text-slate-200 hover:bg-white/5');
        allBtn.innerHTML = `<span>🌐 Todas as Pastas</span><span class="text-[10px] font-mono opacity-85">${secList.length}</span>`;
        allBtn.addEventListener('click', () => {
          state.iptvSelectedCategory = 'ALL';
          el.iptvCategorySelect.value = 'ALL';
          renderIptvChannelList();
        });
        wsFrag.appendChild(allBtn);

        cats.forEach(cat => {
          const isSel = state.iptvSelectedCategory === cat;
          const isPin = pinnedSet.has(cat);
          const row = document.createElement('div');
          row.className = 'group px-2.5 py-2 flex items-center justify-between gap-1.5 cursor-pointer text-xs ' +
            (isSel ? 'bg-indigo-600/20 text-indigo-200 font-semibold border-l-2 border-indigo-500' : 'text-slate-300 hover:bg-white/5');
          row.innerHTML = `
            <span class="truncate flex-1">${isPin ? '📌 ' : ''}${esc(cleanCategoryDisplayName(cat))}</span>
            <span class="text-[10px] font-mono text-slate-500">${countsByCat[cat]}</span>
            <button type="button" data-pin-cat="${esc(cat)}" class="${isPin ? 'opacity-100 text-amber-400' : 'opacity-0 group-hover:opacity-100 text-slate-500 hover:text-amber-300'} transition-opacity px-1 text-[10px]" title="Fixar pasta no topo">📌</button>
          `;
          row.addEventListener('click', (ev) => {
            if (ev.target.closest('[data-pin-cat]')) {
              ev.stopPropagation();
              togglePinIptvCategory(cat);
              return;
            }
            state.iptvSelectedCategory = cat;
            el.iptvCategorySelect.value = cat;
            populateIptvCategories();
            renderIptvChannelList();
          });
          wsFrag.appendChild(row);
        });
        wsPortals.appendChild(wsFrag);
      }

      function computeChannelEpgPct(ch) {
        const now = ch && ch.epgNow;
        if (now && now.start && now.end && now.end > now.start) {
          return Math.max(4, Math.min(100, Math.round(((Date.now() / 1000 - now.start) / (now.end - now.start)) * 100)));
        }
        return 0;
      }

      function renderIptvRichExplorer(pre) {
        const filtered = pre ? pre.filtered : getFilteredIptvChannels();
        const groups = pre ? pre.groups : groupIptvChannelVariants(filtered);
        const cardsBox = document.getElementById('iptvCardsGridContainer');
        const epgBox = document.getElementById('iptvEpgTimelineContainer');
        const countBadge = document.getElementById('iptvRichExplorerCountBadge');
        const headerCount = document.getElementById('iptvRichExplorerCount');
        const activeLabel = document.getElementById('iptvWorkspaceActivePortalLabel');

        if (activeLabel) {
          activeLabel.textContent = state.iptvSelectedCategory === 'ALL' ? 'Todos os Canais' : cleanCategoryDisplayName(state.iptvSelectedCategory);
        }
        const summaryTxt = state.iptvGroupVariants && groups.length !== filtered.length
          ? `${groups.length} canais (${filtered.length} sinais)`
          : `${filtered.length} canais`;
        if (countBadge) countBadge.textContent = summaryTxt;
        if (headerCount) headerCount.textContent = `• ${summaryTxt}`;

        if (state.iptvViewMode === 'cards' && cardsBox) {
          cardsBox.innerHTML = '';
          const slice = groups.slice(0, 120);
          if (!slice.length) {
            cardsBox.innerHTML = '<div class="col-span-full p-8 text-center text-xs text-slate-400">Nenhum canal encontrado para este filtro.</div>';
            return;
          }
          const cardsFrag = document.createDocumentFragment();
          slice.forEach((grp) => {
            const ch = grp.primary;
            const isCur = grp.variants.some(v => String(v.ch.id) === String(state.iptvCurrentChannelId));
            const isFav = state.iptvFavorites.includes(String(ch.id));
            const epgTitle = (ch.epgNow && ch.epgNow.title) ? ch.epgNow.title : 'Emissão em direto';
            const epgTime = (ch.epgNow && ch.epgNow.time) ? ch.epgNow.time : 'DIRETO';
            const epgPct = computeChannelEpgPct(ch);

            const varPillsHtml = grp.variants.slice(0, 4).map(v => {
              const vAct = String(v.ch.id) === String(state.iptvCurrentChannelId);
              return `<button type="button" data-var-id="${esc(v.ch.id)}" class="ms-q-pill ${vAct ? 'active' : ''}">${esc(v.tag)}</button>`;
            }).join('');

            const card = document.createElement('div');
            card.className = 'ms-iptv-card ' + (isCur ? 'active' : '');
            card.innerHTML = `
              <div class="flex items-start justify-between gap-2.5">
                <div class="flex items-center gap-2.5 min-w-0">
                  ${renderChannelLogoHtml(ch)}
                  <div class="min-w-0">
                    <span class="inline-block text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-800/90 text-indigo-300 border border-white/5 truncate max-w-[145px]">${esc(cleanCategoryDisplayName(ch.category || 'Direto'))}</span>
                    <h4 class="text-xs font-bold text-white truncate mt-0.5" title="${esc(grp.displayName)}">${esc(grp.displayName)}</h4>
                  </div>
                </div>
                <button type="button" data-fav-card="${esc(ch.id)}" class="text-sm ${isFav ? 'text-amber-400' : 'text-slate-500 hover:text-slate-300'}">${isFav ? '★' : '☆'}</button>
              </div>
              <div class="flex items-center gap-1 flex-wrap">${varPillsHtml}</div>
              <div class="p-2 rounded-xl bg-[#090d16] border border-white/5 space-y-1">
                <div class="flex items-center justify-between text-[10px]">
                  <span class="font-mono text-emerald-400 font-semibold">● ${esc(epgTime)}</span>
                  <span class="text-slate-400 font-mono">${epgPct > 0 ? epgPct + '%' : 'LIVE'}</span>
                </div>
                <p class="text-[11px] font-medium text-slate-200 truncate">${esc(epgTitle)}</p>
                <div class="w-full h-1 bg-slate-800 rounded-full overflow-hidden">
                  <div class="h-full bg-gradient-to-r from-indigo-500 to-emerald-400" style="width:${epgPct || 25}%"></div>
                </div>
              </div>
              <div class="flex items-center justify-between gap-1.5">
                <button type="button" data-play1="${esc(ch.id)}" class="flex-1 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold">▶ 1.º Ecrã</button>
                <button type="button" data-play2="${esc(ch.id)}" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-blue-600 text-slate-200 hover:text-white text-[10px] font-semibold border border-white/10" title="Abrir no 2.º Ecrã Multiview">2.º Ecrã</button>
              </div>
            `;
            card.addEventListener('click', (ev) => {
              const varBtn = ev.target.closest('[data-var-id]');
              if (varBtn) {
                ev.stopPropagation();
                playIptvChannelById(varBtn.getAttribute('data-var-id'));
                return;
              }
              if (ev.target.closest('[data-fav-card]')) {
                ev.stopPropagation();
                toggleIptvFavorite(ch.id);
                return;
              }
              if (ev.target.closest('[data-play2]')) {
                ev.stopPropagation();
                if (!state.multiViewActive) el.headerMultiViewBtn.click();
                playSecondaryIptvChannelById(ch.id);
                return;
              }
              playIptvChannelById(ch.id);
            });
            cardsFrag.appendChild(card);
          });
          cardsBox.appendChild(cardsFrag);
        } else if (state.iptvViewMode === 'epg' && epgBox) {
          epgBox.innerHTML = '';
          const slice = groups.slice(0, 120);
          if (!slice.length) {
            epgBox.innerHTML = '<div class="p-8 text-center text-xs text-slate-400">Nenhum canal encontrado no Guia EPG.</div>';
            return;
          }
          const epgFrag = document.createDocumentFragment();
          slice.forEach((grp) => {
            const ch = grp.primary;
            const isCur = grp.variants.some(v => String(v.ch.id) === String(state.iptvCurrentChannelId));
            const epgNow = ch.epgNow || { time: 'AGORA', title: 'Emissão Direta', desc: ch.category || 'Sem sinopse EPG.' };
            const epgNext = ch.epgNext || { time: 'A SEGUIR', title: 'Programação Contínua' };
            const epgPct = computeChannelEpgPct(ch) || 35;

            const row = document.createElement('div');
            row.className = 'p-3 flex flex-col md:flex-row md:items-center justify-between gap-3 cursor-pointer hover:bg-white/5 mac-transition ' +
              (isCur ? 'channel-active' : '');
            row.innerHTML = `
              <div class="flex items-center gap-3 w-full md:w-56 shrink-0">
                ${renderChannelLogoHtml(ch)}
                <div class="min-w-0">
                  <p class="text-xs font-bold text-white truncate">${esc(grp.displayName)}</p>
                  <span class="text-[10px] text-slate-400 truncate block">${esc(cleanCategoryDisplayName(ch.category || 'Direto'))}</span>
                </div>
              </div>
              <div class="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div class="p-2 rounded-xl bg-[#0c1220] border border-white/5">
                  <div class="flex items-center justify-between text-[10px] text-emerald-400 font-mono">
                    <span>● ${esc(epgNow.time || 'AGORA')}</span>
                    <span>${epgPct}%</span>
                  </div>
                  <p class="text-xs font-semibold text-white truncate mt-0.5">${esc(epgNow.title)}</p>
                  <div class="w-full h-1 bg-slate-800 rounded-full overflow-hidden mt-1.5">
                    <div class="h-full bg-gradient-to-r from-indigo-500 to-emerald-400" style="width:${epgPct}%"></div>
                  </div>
                </div>
                <div class="p-2 rounded-xl bg-[#0c1220]/60 border border-white/5">
                  <span class="text-[10px] text-indigo-300 font-mono block">⏭ ${esc(epgNext.time || 'A SEGUIR')}</span>
                  <p class="text-xs font-medium text-slate-300 truncate mt-0.5">${esc(epgNext.title)}</p>
                </div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" data-epg-play="${esc(ch.id)}" class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold">▶ Ver</button>
                <button type="button" data-epg-2nd="${esc(ch.id)}" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-blue-600 text-slate-200 text-[10px] font-mono">2.º Ecrã</button>
              </div>
            `;
            row.addEventListener('click', (ev) => {
              if (ev.target.closest('[data-epg-2nd]')) {
                ev.stopPropagation();
                if (!state.multiViewActive) el.headerMultiViewBtn.click();
                playSecondaryIptvChannelById(ch.id);
                return;
              }
              playIptvChannelById(ch.id);
            });
            epgFrag.appendChild(row);
          });
          epgBox.appendChild(epgFrag);
        }
      }

      function renderIptvQuickFavsBar() {
        el.iptvQuickFavsList.innerHTML = '';
        const favChannels = state.iptvFavorites
          .map(id => findIptvChannel(id))
          .filter(Boolean);

        const wrap = document.getElementById('iptvQuickFavsRowWrap');
        if (favChannels.length === 0) {
          if (wrap) { wrap.classList.add('hidden'); wrap.classList.remove('flex'); }
          return;
        }
        if (wrap) { wrap.classList.remove('hidden'); wrap.classList.add('flex'); }

        favChannels.forEach(ch => {
          const isCur = String(ch.id) === String(state.iptvCurrentChannelId);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'px-2.5 py-0.5 rounded-lg text-[11px] font-medium mac-transition flex items-center gap-1.5 shrink-0 ' +
            (isCur
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'bg-slate-800/90 hover:bg-slate-700 text-slate-200 border mac-border');
          const starSpan = document.createElement('span'); starSpan.className = 'text-amber-400'; starSpan.textContent = '★';
          const nameSpan = document.createElement('span'); nameSpan.textContent = stripQualitySuffixFromName(ch.name);
          btn.appendChild(starSpan); btn.appendChild(nameSpan);
          btn.addEventListener('click', () => playIptvChannelById(ch.id));
          el.iptvQuickFavsList.appendChild(btn);
        });
      }

      function renderSiblingVariantsBar() {
        el.siblingVariantsList.innerHTML = '';
        const cur = getCurrentIptvChannel();
        if (!cur) return;
        const siblings = findSiblingVariants(cur);
        siblings.slice(0, 10).forEach(v => {
          const isCur = String(v.id) === String(cur.id);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'px-2 py-0.5 rounded-lg text-[10px] font-mono font-bold mac-transition shrink-0 ' +
            (isCur
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border mac-border');
          btn.textContent = `${extractVariantQualityTag(v.name)} • ${v.name}`;
          btn.addEventListener('click', () => playIptvChannelById(v.id));
          el.siblingVariantsList.appendChild(btn);
        });
      }

      function renderIptvChannelList() {
        const filtered = getFilteredIptvChannels();
        const groups = groupIptvChannelVariants(filtered);
        const searching = state.searchQuery.trim() !== '';
        updateIptvCounts();
        if (!searching) {
          renderIptvQuickFavsBar();
          renderSiblingVariantsBar();
          renderIptvPortalsSidebar();
        }
        renderIptvRichExplorer({ filtered, groups });
        el.iptvChannelListContainer.innerHTML = '';

        // Modo "📂 Países" estilo Android TV: lista de categorias diretamente na coluna esquerda
        if (state.iptvNavTab === 'groups' && state.searchQuery.trim() === '') {
          const secList = getIptvSectionChannels();
          const countsByCat = {};
          secList.forEach(c => { const k = c.category || 'Geral'; countsByCat[k] = (countsByCat[k] || 0) + 1; });
          const cats = Object.keys(countsByCat).sort((a, b) => {
            const aPt = /portugal/i.test(a) ? 0 : 1;
            const bPt = /portugal/i.test(b) ? 0 : 1;
            return aPt !== bPt ? aPt - bPt : a.localeCompare(b);
          });
          const catFrag = document.createDocumentFragment();
          cats.forEach(cat => {
            const card = document.createElement('div');
            card.className = 'tv-category-card flex items-center justify-between cursor-pointer';
            card.innerHTML = `
              <span class="text-sm font-bold text-white truncate">${esc(cleanCategoryDisplayName(cat))}</span>
              <span class="text-xs font-bold text-indigo-400 shrink-0">${countsByCat[cat]}</span>
            `;
            card.addEventListener('click', () => {
              state.iptvNavTab = 'cat';
              state.iptvActivePortal = 'ALL';
              state.iptvSelectedCategory = cat;
              state._iptvUserPickedCat = true;
              el.iptvCategorySelect.value = cat;
              if (typeof window.__msSyncIptvTabPills === 'function') window.__msSyncIptvTabPills();
              renderIptvChannelList();
            });
            catFrag.appendChild(card);
          });
          el.iptvChannelListContainer.appendChild(catFrag);
          return;
        }

        if (state.iptvSeriesDrill && state.iptvActiveSection === 'series') {
          const back = document.createElement('div');
          back.className = 'px-3 py-2.5 cursor-pointer bg-indigo-600/15 hover:bg-indigo-600/25 text-xs font-semibold text-indigo-300 mac-transition';
          back.textContent = '← Voltar às séries • ' + state.iptvSeriesDrill.title;
          back.addEventListener('click', () => {
            state.iptvSeriesDrill = null;
            state.iptvSelectedCategory = 'ALL';
            populateIptvCategories();
            renderIptvChannelList();
          });
          el.iptvChannelListContainer.appendChild(back);
        }

        if (groups.length === 0) {
          el.iptvChannelListContainer.innerHTML = '<div class="p-6 text-center text-xs text-slate-400">Nenhum canal encontrado.</div>';
          el.iptvLoadMoreWrapper.classList.add('hidden');
          return;
        }

        const slice = groups.slice(0, state.iptvRenderLimit);
        scheduleVisibleChannelsEpgFetch(slice.slice(0, 12));

        const listFrag = document.createDocumentFragment();
        slice.forEach((grp, idx) => {
          const ch = grp.primary;
          const isCurrent = grp.variants.some(v => String(v.ch.id) === String(state.iptvCurrentChannelId));
          const isFav = state.iptvFavorites.includes(String(ch.id));
          const epgPct = computeChannelEpgPct(ch);
          const epgSubText = (ch.epgNow && ch.epgNow.title && ch.epgNow.title !== ch.name)
            ? `● ${ch.epgNow.title}`
            : (ch.epgNone ? 'Sem guia de programação do fornecedor' : cleanCategoryDisplayName(ch.category || 'Emissão Direta'));

          const activeVar = grp.variants.find(v => String(v.ch.id) === String(state.iptvCurrentChannelId)) || grp.variants[0];
          const varPillsHtml = activeVar
            ? `<button type="button" data-var-id="${esc(activeVar.ch.id)}" class="ms-q-pill ${isCurrent ? 'active' : ''}" title="${esc(activeVar.ch.name)}">${esc(activeVar.tag)}</button>`
            : '';

          const row = document.createElement('div');
          row.className = 'tv-channel-card flex items-center gap-2.5 cursor-pointer iptv-channel-item ' + (isCurrent ? 'channel-active' : '');
          row.setAttribute('data-ch-id', String(ch.id));
          row.setAttribute('tabindex', '0');
          row.innerHTML = `
            <span class="w-6 text-right text-xs font-bold text-slate-400 shrink-0">${idx + 1}</span>
            ${renderChannelLogoHtml(ch)}
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <p class="text-[14px] font-bold truncate ${isCurrent ? 'text-indigo-200' : 'text-white'}">${esc(grp.displayName)}</p>
              </div>
              <div class="flex items-center gap-1.5 mt-0.5">
                <span class="px-1.5 py-0.5 rounded bg-red-600 text-white text-[9px] font-bold shrink-0">AO VIVO</span>
                <p class="text-[11px] ${ch.epgNow ? 'text-indigo-300' : 'text-slate-400'} truncate flex-1">${esc(epgSubText)}</p>
              </div>
            </div>
          `;
          row.addEventListener('click', (ev) => {
            const varBtn = ev.target.closest('[data-var-id]');
            if (varBtn) {
              ev.stopPropagation();
              playIptvChannelById(varBtn.getAttribute('data-var-id'));
              return;
            }
            if (ev.target.closest('[data-row-2nd]')) {
              ev.stopPropagation();
              if (!state.multiViewActive) el.headerMultiViewBtn.click();
              playSecondaryIptvChannelById(ch.id);
              return;
            }
            if (ev.target.closest('[data-row-fav]')) {
              ev.stopPropagation();
              toggleIptvFavorite(ch.id);
              return;
            }
            playIptvChannelById(ch.id);
          });
          listFrag.appendChild(row);
        });
        el.iptvChannelListContainer.appendChild(listFrag);

        if (groups.length > state.iptvRenderLimit) {
          el.iptvLoadMoreWrapper.classList.remove('hidden');
          el.iptvLoadMoreBtn.textContent = `Mostrar mais canais (${groups.length - state.iptvRenderLimit} restantes)...`;
        } else {
          el.iptvLoadMoreWrapper.classList.add('hidden');
        }

        el.secondaryChannelSelect.innerHTML = '<option value="">Escolher 2.º Canal...</option>';
        const secFrag = document.createDocumentFragment();
        filtered.slice(0, 250).forEach(ch => {
          const opt = document.createElement('option');
          opt.value = ch.id;
          opt.textContent = ch.name;
          if (String(ch.id) === String(state.iptvSecondaryChannelId)) opt.selected = true;
          secFrag.appendChild(opt);
        });
        el.secondaryChannelSelect.appendChild(secFrag);
      }

