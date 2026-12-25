      // =======================================================================
      // CATÁLOGO: páginas do Cinemeta (scroll infinito), filtros, temas e pesquisa tolerante
      // =======================================================================
      const GENRES_ALL = [['Action', 'Ação'], ['Adventure', 'Aventura'], ['Animation', 'Animação'], ['Biography', 'Biografia'], ['Comedy', 'Comédia'], ['Crime', 'Crime'], ['Documentary', 'Documentário'], ['Drama', 'Drama'], ['Family', 'Família'], ['Fantasy', 'Fantasia'], ['History', 'História'], ['Horror', 'Terror'], ['Music', 'Música'], ['Mystery', 'Mistério'], ['Romance', 'Romance'], ['Sci-Fi', 'Ficção Científica'], ['Sport', 'Desporto'], ['Thriller', 'Suspense'], ['War', 'Guerra'], ['Western', 'Western']];
      const CAT_YEAR_NOW = new Date().getFullYear();
      const CAT_THEMES = [
        { id: 'hot', label: '🔥 Em alta', sort: 'popular' },
        { id: 'new', label: '🆕 Estreias recentes', sort: 'year', kind: 'year', yearMin: CAT_YEAR_NOW - 1 },
        { id: 'classics', label: '🏆 Clássicos', sort: 'rating', yearMax: 1995, minRating: 7.5 },
        { id: 'gems', label: '💎 Joias escondidas', sort: 'rating', startSkip: 100, minRating: 7.5 },
        { id: 'docs', label: '🎞 Documentários', genre: 'Documentary', sort: 'popular' },
        { id: 'anim', label: '✨ Animação', genre: 'Animation', sort: 'popular' },
        { id: 'family', label: '👨‍👩‍👧 Família', genre: 'Family', sort: 'popular' },
        { id: 'horror', label: '😱 Terror', genre: 'Horror', sort: 'popular' }
      ];
      const CAT = { key: '', gen: 0, src: [], loading: false, done: false, sentVisible: false, chain: 0, note: '', fallbacks: [], err: false, renderedKey: '', rendered: 0, firstId: '' };

      function catFilters() { return state.catFilters || (state.catFilters = lsGet('ms_catfilters', {}) || {}); }
      function saveCatFilters() { lsSet('ms_catfilters', catFilters()); }
      function catFiltersActive() { const f = catFilters(); return !!(f.yearMin || f.yearMax || f.minRating || f.hideSeen || f.theme); }
      function isRemoteCatalog() { return state.appMode === 'cine' && ['discover', 'movies', 'series'].includes(state.activeNav); }
      function catSearch() { return state.searchCommitted || ''; }
      function catNorm(t) { return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim(); }
      function catParseSearch(q) { const m = /^(.*\S)\s+((?:19|20)\d{2})$/.exec(String(q || '').trim()); return m ? { text: m[1], year: m[2] } : { text: String(q || '').trim(), year: '' }; }
      function catSeenSet() {
        const ids = new Set();
        Object.values(state.watchProgressMap).forEach(r => { if (r && r.imdbId && (r.completed || (r.type === 'series' && r.currentTime > 120))) ids.add(r.imdbId); });
        return ids;
      }
      function catKey() { return JSON.stringify([state.activeNav, state.activeGenre, state.sortBy || 'popular', catSearch(), catFilters().theme || '', CAT.fallbacks.length]); }

      function catBuildSources(override) {
        const types = state.activeNav === 'movies' ? ['movie'] : state.activeNav === 'series' ? ['series'] : ['movie', 'series'];
        const sort = state.sortBy || 'popular';
        const q = catParseSearch(catSearch());
        const text = override || q.text;
        const th = CAT_THEMES.find(t => t.id === catFilters().theme);
        if (text && /^tt\d{6,}$/i.test(text)) return types.map(type => ({ type, special: 'imdb', id: text, items: [], skip: 0, done: false }));
        const kind = text ? 'top' : ((th && th.kind) || (sort === 'rating' ? 'imdbRating' : sort === 'year' ? 'year' : 'top'));
        return types.map(type => ({ type, kind, genre: (!text && state.activeGenre !== 'ALL') ? state.activeGenre : '', search: text, skip: (!text && th && th.startSkip) || 0, items: [], done: false, err: 0 }));
      }
      function catUrl(s) {
        const ex = [];
        if (s.search) ex.push('search=' + encodeURIComponent(s.search));
        if (s.genre) ex.push('genre=' + encodeURIComponent(s.genre));
        if (s.skip) ex.push('skip=' + s.skip);
        return `https://v3-cinemeta.strem.io/catalog/${s.type}/${s.kind}${ex.length ? '/' + ex.join('&') : ''}.json`;
      }
      async function catFetchPage(s) {
        if (s.special === 'imdb') {
          try {
            const r = await fetch(`https://v3-cinemeta.strem.io/meta/${s.type}/${s.id}.json`);
            const d = r.ok ? await r.json() : null;
            return { items: d && d.meta && d.meta.id ? [metaToItem(d.meta, s.type)] : [], raw: 0, last: true };
          } catch (e) { return null; }
        }
        const url = catUrl(s), key = 'cat:' + url;
        try {
          const c = await CineDB.get('catalog_cache', key);
          if (c && c.items && Date.now() - c.timestamp < 6 * 3600e3) return { items: c.items, raw: c.raw || c.items.length };
        } catch (e) {}
        try {
          const r = await fetch(url);
          if (!r.ok) return null;
          const d = await r.json();
          const metas = Array.isArray(d.metas) ? d.metas : [];
          const items = metas.filter(m => m && m.id && String(m.id).startsWith('tt')).map(m => metaToItem(m, s.type));
          try { await CineDB.put('catalog_cache', { cacheKey: key, timestamp: Date.now(), items, raw: metas.length }); } catch (e) {}
          return { items, raw: metas.length };
        } catch (e) { return null; }
      }

      function catStatus() {
        const box = document.getElementById('catalogSentinel');
        if (!box) return;
        const n = catView().length;
        if (CAT.loading) box.textContent = 'A carregar mais…';
        else if (CAT.err && !CAT.src.some(s => s.items.length)) box.textContent = 'Sem ligação ao Cinemeta — a mostrar o catálogo guardado.';
        else if (CAT.done && n) box.textContent = `— fim: ${n} títulos —`;
        else box.textContent = CAT.note || '';
        if (CAT.note && !CAT.loading && n) box.textContent = CAT.note;
      }

      function catEnsure() {
        const k = catKey();
        if (k === CAT.key) return;
        CAT.key = k; CAT.gen++;
        CAT.src = catBuildSources(CAT.fallbacks.length ? CAT.fallbacks[CAT.fallbacks.length - 1] : '');
        CAT.done = false; CAT.loading = false; CAT.err = false; CAT.chain = 0; CAT.renderedKey = '';
        if (!CAT.fallbacks.length) CAT.note = '';
        catLoadMore();
      }

      async function catLoadMore() {
        if (CAT.loading || CAT.done) return;
        const gen = CAT.gen;
        CAT.loading = true;
        catStatus();
        try {
          const before = catView().length;
          for (let round = 0; round < 6; round++) {
            const live = CAT.src.filter(s => !s.done);
            if (!live.length) { CAT.done = true; break; }
            const pages = await Promise.all(live.map(s => catFetchPage(s)));
            if (gen !== CAT.gen) return;
            const added = [];
            live.forEach((s, i) => {
              const pg = pages[i];
              if (!pg) { s.err = (s.err || 0) + 1; CAT.err = true; if (s.err >= 2) s.done = true; return; }
              if (!pg.raw && !pg.items.length) { s.done = true; return; }
              const seen = new Set(CAT.src.flatMap(x => x.items.map(it => it.imdbId)));
              pg.items.forEach(it => { if (!seen.has(it.imdbId)) { seen.add(it.imdbId); s.items.push(it); added.push(it); } });
              s.skip += pg.raw || pg.items.length;
              if (pg.last || !(pg.raw || pg.items.length)) s.done = true;
            });
            if (added.length) mergeCatalogItems(added);
            if (CAT.src.every(s => s.done)) CAT.done = true;
            if (CAT.done || catView().length - before >= 24) break;
          }
        } catch (e) {
          CAT.err = true;
        } finally {
          if (gen === CAT.gen) CAT.loading = false;
        }
        if (gen !== CAT.gen) return;
        // pesquisa sem resultados: tenta variantes (sem acentos, palavra mais longa)
        if (CAT.done && catSearch() && !CAT.src.some(s => s.items.length) && !CAT.err) {
          const text = catParseSearch(catSearch()).text;
          const tried = new Set([catNorm(text), ...CAT.fallbacks.map(catNorm)]);
          const cands = [];
          const plain = text.normalize('NFD').replace(/[̀-ͯ]/g, '');
          if (plain !== text) cands.push(plain);
          const longest = text.split(/\s+/).filter(w => w.length >= 4).sort((x, y) => y.length - x.length)[0];
          if (longest) cands.push(longest);
          if (text.length > 5) cands.push(text.slice(0, -1));
          const next = cands.find(c => !tried.has(catNorm(c)));
          if (next) {
            CAT.fallbacks.push(next);
            CAT.note = `Sem resultados para «${text}» — a mostrar «${next}»`;
            CAT.key = ''; // força nova montagem
            CAT.loading = false;
            renderCatalogGrid();
            return;
          }
        }
        renderCatalogGrid();
        catStatus();
      }

      function catApplyClient(list) {
        const f = catFilters();
        const seen = f.hideSeen ? catSeenSet() : null;
        const q = catParseSearch(catSearch());
        const g = state.activeGenre !== 'ALL' ? state.activeGenre.toLowerCase() : '';
        return list.filter(it => {
          const y = parseInt(String(it.year || '').slice(0, 4), 10) || 0;
          if (f.yearMin && y < f.yearMin) return false;
          if (f.yearMax && y > f.yearMax) return false;
          if (f.minRating && (parseFloat(it.rating) || 0) < f.minRating) return false;
          if (q.year && y && String(y) !== q.year) return false;
          if (g && !(Array.isArray(it.genres) && it.genres.some(x => String(x).toLowerCase().includes(g)))) return false;
          if (seen && seen.has(it.imdbId)) return false;
          return true;
        });
      }

      function catView() {
        const sort = state.sortBy || 'popular';
        const per = CAT.src.map(s => s.items);
        let list = [];
        if (sort === 'popular' || catSearch()) {
          const n = Math.max(0, ...per.map(a => a.length));
          for (let i = 0; i < n; i++) per.forEach(a => { if (a[i]) list.push(a[i]); });
        } else {
          list = per.flat();
          if (sort === 'rating') list.sort((a, b) => (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0));
          else if (sort === 'year') list.sort((a, b) => (parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0));
        }
        if (catSearch()) {
          // atores/realizadores: títulos já conhecidos em que o nome aparece no elenco
          const t = catNorm(catParseSearch(catSearch()).text);
          if (t.length >= 4) {
            const have = new Set(list.map(i => i.imdbId));
            const pool = [...state.catalog, ...Object.values(state.home.known || {})];
            const cast = [];
            pool.forEach(i => { if (i && i.cast && !have.has(i.imdbId) && catNorm(i.cast).includes(t)) { have.add(i.imdbId); cast.push(i); } });
            list = [...list, ...cast];
          }
        }
        return catApplyClient(list);
      }

      function catLev(a, b) {
        if (a === b) return 0;
        const m = a.length, n = b.length;
        if (!m || !n) return Math.max(m, n);
        let prev = Array.from({ length: n + 1 }, (_, j) => j);
        for (let i = 1; i <= m; i++) {
          const cur = [i];
          for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
          prev = cur;
        }
        return prev[n];
      }
      function catDidYouMean(text) {
        const t = catNorm(text);
        if (t.length < 4) return '';
        let best = '', bd = 99;
        const pool = [...state.catalog, ...Object.values(state.home.known || {})];
        pool.forEach(i => {
          if (!i || !i.title) return;
          const n = catNorm(i.title);
          const d = Math.min(catLev(t, n), ...n.split(' ').filter(w => w.length >= 4).map(w => catLev(t, w)));
          if (d < bd) { bd = d; best = i.title; }
        });
        return bd <= Math.max(2, Math.floor(t.length * 0.34)) ? best : '';
      }

      function isSeriesFinished(item) {
        if (!item || item.type !== 'series') return null;
        const status = String(item.status || '').toLowerCase();
        if (status === 'ended' || status === 'canceled' || status === 'cancelled') return true;
        if (status === 'continuing' || status === 'returning series') return false;
        const rel = String(item.releaseInfo || item.year || '').trim();
        if (/^[0-9]{4}\s*[-–—]\s*[0-9]{4}$/.test(rel)) return true;
        if (/^[0-9]{4}\s*[-–—]\s*$/.test(rel)) return false;
        return null;
      }

      function catCardInfo() {
        const info = {};
        const watchedSeriesSet = new Set();
        Object.values(state.watchProgressMap).forEach(r => {
          if (!r || !r.imdbId) return;
          const o = info[r.imdbId] || (info[r.imdbId] = { done: false, part: null, ep: null });
          if (r.type === 'series') {
            if ((r.completed || r.currentTime > 60) && (!o.ep || epCmp(r.season || 1, r.episode || 1, o.ep.season || 1, o.ep.episode || 1) > 0)) o.ep = r;
            if (!watchedSeriesSet.has(r.imdbId)) {
              const map = state.episodesCache[r.imdbId] || (state.cwMaps && state.cwMaps[r.imdbId]);
              if (map && typeof isSeriesFullyWatched === 'function' && isSeriesFullyWatched(r.imdbId, map)) {
                watchedSeriesSet.add(r.imdbId);
                o.done = true;
              }
            } else {
              o.done = true;
            }
          } else if (r.completed) o.done = true;
          else if (r.currentTime > 60 && r.duration > 0) o.part = r;
        });
        return info;
      }

      function bindCardQuickActions(cardEl, item, epMeta = null) {
        cardEl.addEventListener('click', async (ev) => {
          const qaBtn = ev.target.closest('[data-qa]');
          if (!qaBtn) {
            openDetailDrawer(item);
            return;
          }
          ev.stopPropagation();
          const act = qaBtn.getAttribute('data-qa');
          const sNum = epMeta && epMeta.season ? epMeta.season : undefined;
          const eNum = epMeta && epMeta.episode ? epMeta.episode : undefined;
          const epTitle = epMeta && epMeta.title ? epMeta.title : '';
          if (act === 'play') {
            await quickPlayItemDirect(item, sNum, eNum, 0, epTitle);
          } else if (act === 'cache') {
            await preloadItemToCache(item, sNum, eNum, epTitle);
          } else if (act === 'lib') {
            await toggleLibraryItem(item);
            const inLib = Boolean(state.libraryMap[item.imdbId]);
            qaBtn.textContent = inLib ? '♥' : '＋';
            qaBtn.classList.toggle('active-lib', inLib);
          } else if (act === 'seen') {
            const key = getProgressKey(item.imdbId, item.type, sNum || 1, eNum || 1);
            const cur = state.watchProgressMap[key];
            const nextVal = !(cur && cur.completed);
            const rec = { key, imdbId: item.imdbId, title: item.title, type: item.type, poster: item.poster, backdrop: item.backdrop, season: sNum || 1, episode: eNum || 1, currentTime: nextVal ? 3600 : 0, duration: 3600, completed: nextVal, updatedAt: Date.now() };
            state.watchProgressMap[key] = rec;
            await CineDB.put('watch_progress', rec);
            qaBtn.classList.toggle('active-seen', nextVal);
            showToast(nextVal ? `"${item.title}" marcado como Visto ✓` : `"${item.title}" marcado como por ver`);
            renderContinueWatchingRow();
            renderCatalogGrid();
          }
        });
      }

      function buildCatalogCard(item, info) {
        const st = info[item.imdbId] || {};
        const inLib = Boolean(state.libraryMap[item.imdbId]);
        const cEntry = findCacheEntryForItem(item.imdbId);
        let mark = '';
        if (cEntry) mark = `<div class="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-emerald-500 text-slate-950 font-mono font-bold text-[10px] pointer-events-none">⚡ ${Math.round((cEntry.progress || 0) * 100)}%</div>`;
        else if (st.done) mark = `<div class="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-emerald-500 text-slate-950 font-bold text-[10px] pointer-events-none">✓ VISTO</div>`;
        else if (item.type === 'series' && st.ep) mark = `<div class="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-indigo-500 text-white font-bold text-[10px] pointer-events-none">▶ S${pad2(st.ep.season || 1)}E${pad2(st.ep.episode || 1)}</div>`;

        let typePill = item.type === 'series' ? 'Série' : 'Filme';
        let pillColor = item.type === 'series' ? 'text-purple-300' : 'text-indigo-300';
        if (item.type === 'series') {
          const finished = isSeriesFinished(item);
          if (finished === true) {
            typePill = 'Série • Fim';
            pillColor = 'text-slate-300';
          } else if (finished === false) {
            typePill = 'Série • Em curso';
            pillColor = 'text-emerald-300';
          }
        }

        const card = document.createElement('div');
        card.className = 'poster-card group relative rounded-xl overflow-hidden bg-[#111726] border mac-border cursor-pointer flex flex-col';
        card.innerHTML = `
          <div class="relative aspect-[2/3] w-full bg-slate-900 overflow-hidden">
            <img src="${esc(item.poster)}" alt="${esc(item.title)}" loading="lazy" decoding="async" class="w-full h-full object-cover"
              data-fb="${esc(localPosterSvg(item.title, 300, 450))}" />
            <div class="absolute top-2 left-2 right-2 flex items-center justify-between pointer-events-none">
              <span class="px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-bold uppercase ${pillColor}">${typePill}</span>
              <span class="px-1.5 py-0.5 rounded bg-black/80 text-amber-300 font-mono text-[10px] font-bold">★ ${esc(item.rating || '—')}</span>
            </div>
            ${mark}
            <div class="ms-clean-dock">
              <button type="button" data-qa="play" class="ms-qa-play" title="Reproduzir imediatamente">▶ Ver</button>
              <button type="button" data-qa="cache" class="ms-qa-ico ${cEntry ? 'active-cache' : ''}" title="Guardar na pasta de Cache">⚡</button>
              <button type="button" data-qa="lib" class="ms-qa-ico ${inLib ? 'active-lib' : ''}" title="Biblioteca">${inLib ? '♥' : '＋'}</button>
              <button type="button" data-qa="seen" class="ms-qa-ico ${st.done ? 'active-seen' : ''}" title="Marcar Visto">✓</button>
            </div>
          </div>
          <div class="p-2.5 flex-1 flex flex-col justify-between bg-[#111726]">
            <h3 class="text-xs font-bold text-slate-100 group-hover:text-indigo-300 truncate">${esc(item.title)}</h3>
            <div class="flex items-center justify-between text-[11px] text-slate-400 mt-0.5">
              <span>${esc(item.year || '—')}</span>
              <span class="truncate max-w-[80px]">${esc(ptG((item.genres && item.genres[0]) || 'HD'))}</span>
            </div>
          </div>`;
        bindCardQuickActions(card, item);
        return card;
      }

      function renderCatalogGrid() {
        const remote = isRemoteCatalog();
        if (remote) catEnsure();
        const ready = remote && CAT.src.some(s => s.items.length) && state.searchQuery.trim() === catSearch();
        const items = ready ? catView() : getFilteredCatalog();
        const sentinel = document.getElementById('catalogSentinel');
        if (sentinel) sentinel.classList.toggle('hidden', !remote);
        el.catalogCountLabel.textContent = `${items.length}${ready && !CAT.done ? '+' : ''} títulos`;

        if (items.length === 0) {
          CAT.renderedKey = '';
          if (CAT.loading) {
            el.catalogGrid.innerHTML = Array.from({ length: 12 }, () => `
              <div class="rounded-2xl overflow-hidden bg-white/[0.03] border border-white/5 animate-pulse">
                <div class="aspect-[2/3] bg-slate-800/70"></div>
                <div class="p-2.5 space-y-2">
                  <div class="h-3 bg-slate-800/80 rounded w-3/4"></div>
                  <div class="h-2.5 bg-slate-800/60 rounded w-1/2"></div>
                </div>
              </div>
            `).join('');
            if (remote) catStatus();
            return;
          }
          const typed = catParseSearch(state.searchQuery).text;
          const dym = typed.length >= 4 ? catDidYouMean(typed) : '';
          el.catalogGrid.innerHTML = `
            <div class="col-span-full py-14 text-center space-y-2">
              <p class="text-sm font-semibold text-slate-300">Nenhum título encontrado para este filtro.</p>
              ${dym ? `<p class="text-xs text-slate-400">Querias dizer <button type="button" id="dymBtn" class="text-indigo-300 underline">${esc(dym)}</button>?</p>` : ''}
              <p class="text-xs text-slate-500">Experimenta outro nome, afrouxar os filtros ou colar um Magnet Link no topo.</p>
            </div>`;
          const b = document.getElementById('dymBtn');
          if (b) b.addEventListener('click', () => { el.globalSearchInput.value = dym; el.globalSearchInput.dispatchEvent(new Event('input')); });
          if (remote) catStatus();
          if (remote && !CAT.loading && !CAT.done && CAT.chain < 8) { CAT.chain++; catLoadMore(); }
          return;
        }

        const info = catCardInfo();
        const rk = JSON.stringify([CAT.key, ready, catFilters(), state.activeGenre, state.sortBy]);
        const canAppend = ready && rk === CAT.renderedKey && items.length >= CAT.rendered && el.catalogGrid.children.length === CAT.rendered && items[0].imdbId === CAT.firstId && (state.sortBy || 'popular') === 'popular';
        if (canAppend) {
          const frag = document.createDocumentFragment();
          items.slice(CAT.rendered).forEach(it => frag.appendChild(buildCatalogCard(it, info)));
          el.catalogGrid.appendChild(frag);
        } else {
          const frag = document.createDocumentFragment();
          items.forEach(it => frag.appendChild(buildCatalogCard(it, info)));
          el.catalogGrid.innerHTML = '';
          el.catalogGrid.appendChild(frag);
        }
        CAT.renderedKey = rk; CAT.rendered = items.length; CAT.firstId = items[0].imdbId;

        if (remote) {
          catStatus();
          // filtros apertados deixam poucos resultados: vai buscar mais páginas (com limite)
          if (ready && items.length < 30 && !CAT.loading && !CAT.done && CAT.chain < 8) { CAT.chain++; catLoadMore(); }
          else if (ready && CAT.sentVisible && !CAT.loading && !CAT.done && CAT.chain < 8) { CAT.chain++; catLoadMore(); }
        }
      }

      function syncCatalogFilterUi() {
        const f = catFilters();
        const set = (id, v) => { const n = document.getElementById(id); if (n) n.value = v; };
        set('fltGenre', state.activeGenre === 'ALL' ? '' : state.activeGenre);
        set('fltRating', String(f.minRating || 0));
        set('fltDecade', f.yearMax && !f.yearMin ? (f.yearMax <= 1979 ? 'pre1980' : '') : f.yearMin && (f.yearMax === f.yearMin + 9) ? String(f.yearMin) : '');
        const hs = document.getElementById('fltHideSeen'); if (hs) hs.checked = !!f.hideSeen;
        const rs = document.getElementById('fltReset'); if (rs) rs.classList.toggle('hidden', !(catFiltersActive() || state.activeGenre !== 'ALL'));
        const sort = document.getElementById('catalogSortSelect'); if (sort) sort.value = state.sortBy || 'popular';
        document.querySelectorAll('.genre-pill').forEach(b => {
          const on = b.getAttribute('data-genre') === state.activeGenre;
          b.className = 'genre-pill px-3 py-1.5 rounded-xl text-xs ' + (on ? 'font-semibold bg-indigo-600 text-white' : 'font-medium bg-[#131825] hover:bg-slate-800 text-slate-300 border mac-border') + ' mac-transition';
        });
        document.querySelectorAll('.theme-chip').forEach(b => {
          const on = b.getAttribute('data-theme') === f.theme;
          b.className = 'theme-chip px-3 py-1.5 rounded-xl text-xs ' + (on ? 'font-semibold bg-indigo-600 text-white' : 'font-medium bg-[#131825] hover:bg-slate-800 text-slate-300 border mac-border') + ' mac-transition';
        });
        const chipsBar = document.getElementById('catalogActiveFiltersBar');
        if (chipsBar) {
          const chips = [];
          if (state.activeGenre && state.activeGenre !== 'ALL') chips.push({ k: 'genre', label: `Género: ${ptG(state.activeGenre)}` });
          if (f.yearMin || f.yearMax) chips.push({ k: 'decade', label: f.yearMax <= 1979 ? 'Antes de 1980' : `Anos ${f.yearMin}` });
          if (f.minRating) chips.push({ k: 'rating', label: `IMDb ★ ${f.minRating}+` });
          if (f.hideSeen) chips.push({ k: 'hideSeen', label: 'Só por ver' });
          if (f.theme) chips.push({ k: 'theme', label: `Tema: ${f.theme}` });
          chipsBar.classList.toggle('hidden', chips.length === 0);
          chipsBar.innerHTML = '';
          chips.forEach((chItem) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ms-active-filter-chip';
            btn.textContent = `${chItem.label} ✕`;
            btn.addEventListener('click', () => {
              const fl = catFilters();
              if (chItem.k === 'genre') state.activeGenre = 'ALL';
              else if (chItem.k === 'decade') { delete fl.yearMin; delete fl.yearMax; }
              else if (chItem.k === 'rating') delete fl.minRating;
              else if (chItem.k === 'hideSeen') delete fl.hideSeen;
              else if (chItem.k === 'theme') delete fl.theme;
              catRefresh();
            });
            chipsBar.appendChild(btn);
          });
        }
      }
      function catRefresh() { saveCatFilters(); syncCatalogFilterUi(); CAT.chain = 0; renderCatalogGrid(); renderHomeRows(); }

      function initCatalogFilters() {
        const g = document.getElementById('fltGenre');
        if (!g) return;
        g.innerHTML = '<option value="">Todos os géneros</option>' + GENRES_ALL.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
        const f = catFilters(); delete f.theme;
        g.addEventListener('change', () => { state.activeGenre = g.value || 'ALL'; delete catFilters().theme; catRefresh(); });
        document.getElementById('fltDecade').addEventListener('change', (ev) => {
          const v = ev.target.value, fl = catFilters();
          delete fl.theme;
          if (!v) { delete fl.yearMin; delete fl.yearMax; }
          else if (v === 'pre1980') { delete fl.yearMin; fl.yearMax = 1979; }
          else { fl.yearMin = parseInt(v, 10); fl.yearMax = fl.yearMin + 9; }
          catRefresh();
        });
        document.getElementById('fltRating').addEventListener('change', (ev) => { const fl = catFilters(); delete fl.theme; const n = parseFloat(ev.target.value) || 0; if (n) fl.minRating = n; else delete fl.minRating; catRefresh(); });
        document.getElementById('fltHideSeen').addEventListener('change', (ev) => { const fl = catFilters(); if (ev.target.checked) fl.hideSeen = true; else delete fl.hideSeen; catRefresh(); });
        document.getElementById('fltReset').addEventListener('click', () => {
          state.catFilters = {}; state.activeGenre = 'ALL'; state.sortBy = 'popular'; catRefresh();
        });
        document.getElementById('catalogSortSelect').addEventListener('change', () => { delete catFilters().theme; setTimeout(catRefresh, 0); });
        const box = document.getElementById('catalogThemes');
        CAT_THEMES.forEach(t => {
          const b = document.createElement('button');
          b.type = 'button'; b.setAttribute('data-theme', t.id); b.textContent = t.label;
          b.addEventListener('click', () => {
            const fl = catFilters();
            if (fl.theme === t.id) { state.catFilters = {}; state.activeGenre = 'ALL'; state.sortBy = 'popular'; return catRefresh(); }
            state.catFilters = { theme: t.id, hideSeen: fl.hideSeen };
            if (t.yearMin) state.catFilters.yearMin = t.yearMin;
            if (t.yearMax) state.catFilters.yearMax = t.yearMax;
            if (t.minRating) state.catFilters.minRating = t.minRating;
            state.activeGenre = t.genre || 'ALL';
            state.sortBy = t.sort || 'popular';
            catRefresh();
          });
          box.appendChild(b);
        });
        syncCatalogFilterUi();
        const sent = document.getElementById('catalogSentinel');
        if (sent && 'IntersectionObserver' in window) {
          new IntersectionObserver((es) => {
            CAT.sentVisible = es.some(e => e.isIntersecting);
            if (CAT.sentVisible && isRemoteCatalog() && !CAT.loading && !CAT.done) { CAT.chain = 0; catLoadMore(); }
          }, { rootMargin: '900px' }).observe(sent);
        }
      }


      // =======================================================================
