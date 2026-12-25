      // 7b. PÁGINA INICIAL: SUGESTÕES, TENDÊNCIAS E GOSTOS
      // =======================================================================
      // Constantes GENRE_PT, ptG, MOODS, TASTE_GENRES, lsGet, lsSet, greetingText, defaultMood em catalog-constants.js
      state.home = { mem: {}, known: storage.get('ms_known', {}), token: 0, mood: null, heroList: [], heroIdx: 0, heroTimer: null };

      // Fallback de imagens sem handlers inline (evita injeção no contexto JS do atributo)
      document.addEventListener('error', (ev) => {
        const t = ev.target;
        if (!t || t.tagName !== 'IMG' || !t.dataset) return;
        if (t.dataset.fb && !t.dataset.fbDone) {
          t.dataset.fbDone = '1';
          t.src = t.dataset.fb;
        } else if (t.dataset.mono) {
          t.style.display = 'none';
          if (t.parentElement) t.parentElement.textContent = t.dataset.mono;
        }
      }, true);

      async function fetchPool(kind, type, extra) {
        const key = `home:${type}:${kind}:${extra || ''}`;
        if (state.home.mem[key]) return state.home.mem[key];
        const cached = await CineDB.get('catalog_cache', key);
        if (cached && cached.items && Date.now() - cached.timestamp < 6 * 3600e3) return (state.home.mem[key] = cached.items);
        try {
          const r = await fetch(`https://v3-cinemeta.strem.io/catalog/${type}/${kind}${extra ? '/' + extra : ''}.json`);
          if (!r.ok) throw new Error('http');
          const d = await r.json();
          const items = (d.metas || []).filter(m => m && m.id && String(m.id).startsWith('tt')).slice(0, 100).map(m => metaToItem(m, type));
          await CineDB.put('catalog_cache', { cacheKey: key, timestamp: Date.now(), items });
          return (state.home.mem[key] = items);
        } catch (e) {
          return (cached && cached.items) || [];
        }
      }

      function knownItem(id) {
        return state.catalog.find(c => c.imdbId === id) || state.libraryMap[id] || state.home.known[id] || null;
      }
      async function ensureKnown(records) {
        const need = [];
        records.forEach(r => { if (r.imdbId && String(r.imdbId).startsWith('tt') && !knownItem(r.imdbId) && !need.find(n => n.imdbId === r.imdbId)) need.push(r); });
        await Promise.all(need.slice(0, 12).map(async r => {
          try {
            const res = await fetch(`https://v3-cinemeta.strem.io/meta/${r.type === 'series' ? 'series' : 'movie'}/${r.imdbId}.json`);
            if (!res.ok) return;
            const d = await res.json();
            if (d && d.meta) state.home.known[r.imdbId] = metaToItem({ ...d.meta, id: r.imdbId }, r.type === 'series' ? 'series' : 'movie');
          } catch (e) {}
        }));
        if (need.length) {
          const slim = {};
          Object.entries(state.home.known).forEach(([k, v]) => { slim[k] = { imdbId: v.imdbId, type: v.type, title: v.title, year: v.year, rating: v.rating, genres: v.genres, poster: v.poster, backdrop: v.backdrop, plot: (v.plot || '').slice(0, 300) }; });
          lsSet('ms_known', slim);
        }
      }

      function buildTasteProfile() {
        const g = {}, types = { movie: 0, series: 0 }, seen = new Set(), hist = [];
        const now = Date.now(), byId = {};
        Object.values(state.watchProgressMap).forEach(r => { if (r && r.imdbId) (byId[r.imdbId] = byId[r.imdbId] || []).push(r); });
        Object.entries(byId).forEach(([id, recs]) => {
          seen.add(id);
          const last = Math.max(...recs.map(r => r.updatedAt || 0));
          const done = recs.filter(r => r.completed).length;
          const deep = recs.some(r => r.currentTime > 120);
          if (!done && !deep && recs.every(r => r.currentTime < 30)) return;
          const w = (1 + Math.min(done, 6) * 0.5 + (deep ? 1 : 0)) * (now - last < 30 * 864e5 ? 1.5 : 1);
          const it = knownItem(id);
          if (!it) return;
          (it.genres || []).forEach(x => { g[x] = (g[x] || 0) + w; });
          types[it.type] = (types[it.type] || 0) + w;
          hist.push({ item: it, last, w });
        });
        Object.values(state.libraryMap).forEach(it => {
          seen.add(it.imdbId);
          (it.genres || []).forEach(x => { g[x] = (g[x] || 0) + 1.5; });
          types[it.type] = (types[it.type] || 0) + 1.5;
        });
        (lsGet('ms_taste', []) || []).forEach(x => { g[x] = (g[x] || 0) + 2.5; });
        const top = Object.entries(g).sort((a, b) => b[1] - a[1]).map(e => e[0]);
        return { genres: g, maxG: Math.max(1, ...Object.values(g)), types, seen, top, hist: hist.sort((a, b) => b.last - a.last), cold: Object.keys(g).length === 0 };
      }

      function scoreItem(it, prof) {
        const gs = it.genres || [];
        let s = gs.reduce((a, x) => a + (prof.genres[x] || 0) / prof.maxG, 0) / Math.sqrt(Math.max(1, gs.length));
        const r = parseFloat(it.rating) || 6.5;
        s += Math.max(0, r - 6) * 0.25;
        const tt = (prof.types.movie || 0) + (prof.types.series || 0) || 1;
        s += 0.4 * ((prof.types[it.type] || 0) / tt);
        if (parseInt(it.year, 10) >= 2015) s += 0.1;
        return s;
      }
      const matchPct = (s) => Math.max(55, Math.min(99, Math.round(55 + s * 17)));

      // A2: Posters Limpos de 136px × 204px (7 a 8 por fila no MacBook Air 13" — sem sinopse a tapar a capa!)
      function mkItemCard(item, o = {}) {
        const c = document.createElement('div');
        c.className = o.rank ? 'ms-rank-wrap group snap-start' : 'ms-poster-card group snap-start';
        const inLib = Boolean(state.libraryMap[item.imdbId]);
        const cEntry = findCacheEntryForItem(item.imdbId, o.ep && o.ep.season, o.ep && o.ep.episode);
        const inProg = Object.values(state.watchProgressMap || {}).some(p => p && p.imdbId === item.imdbId && !p.completed && (p.currentTime || 0) > 10);
        const isSeen = !inProg && (typeof catSeenSet === 'function' ? catSeenSet().has(item.imdbId) : false);
        const statusBadge = !cEntry && (isSeen || inProg)
          ? `<span class="ms-poster-badge-left" style="background:${isSeen ? '#15803d' : '#1d4ed8'};color:#fff;">${isSeen ? '✓ Visto' : '▶ A ver'}</span>`
          : '';
        const playLabel = o.ep ? `▶ S${pad2(o.ep.season)}E${pad2(o.ep.episode)}` : '▶ Ver';
        c.innerHTML = `
          ${o.rank ? `<span class="top10-num">${o.rank}</span>` : ''}
          <div class="${o.rank ? 'ms-rank-card' : ''}">
            <div class="ms-poster-frame">
              <img src="${esc(item.poster)}" alt="${esc(item.title)}" loading="lazy" decoding="async" data-fb="${esc(localPosterSvg(item.title, 300, 450))}" />
              <span class="ms-poster-badge-top">★ ${esc(item.rating || '—')}</span>
              ${cEntry ? `<span class="ms-poster-badge-left">⚡ ${Math.round((cEntry.progress || 0) * 100)}%</span>` : statusBadge}
              ${o.badge ? `<span class="ms-poster-badge-bottom">${esc(o.badge)}</span>` : ''}
              <div class="ms-clean-dock">
                <button type="button" data-qa="play" class="ms-qa-play" title="Reproduzir imediatamente">${esc(playLabel)}</button>
                <button type="button" data-qa="cache" class="ms-qa-ico ${cEntry ? 'active-cache' : ''}" title="Guardar na Cache">⚡</button>
                <button type="button" data-qa="lib" class="ms-qa-ico ${inLib ? 'active-lib' : ''}" title="Biblioteca">${inLib ? '♥' : '＋'}</button>
                <button type="button" data-qa="seen" class="ms-qa-ico ${isSeen ? 'active-seen' : ''}" title="Marcar como Visto">✓</button>
              </div>
            </div>
            <p class="mt-1.5 text-xs font-bold text-slate-100 truncate group-hover:text-indigo-300">${esc(item.title)}</p>
            <p class="text-[10px] text-slate-400 truncate">${esc(item.year || '')}${item.genres && item.genres[0] ? ' • ' + esc(ptG(item.genres[0])) : ''}</p>
          </div>`;
        bindCardQuickActions(c, item, o.ep || null);
        return c;
      }

      function mkRow(title, subtitle, items, o = {}) {
        if (!items || !items.length) return null;
        const sec = document.createElement('section');
        sec.className = 'space-y-3';

        // 1) Top 10 em Índice Suíço (2 colunas x 5 linhas)
        if (o.numbered) {
          sec.innerHTML = `
            <div class="flex items-baseline justify-between pb-2 border-b" style="border-color:var(--ms-hairline)">
              <div class="flex items-baseline gap-3">
                <span class="font-mono text-xs font-bold" style="color:var(--ms-accent)">TOP 10</span>
                <h2 class="text-2xl font-normal tracking-tight">${esc(title)}</h2>
              </div>
              ${subtitle ? `<span class="font-mono text-[10px] uppercase tracking-wider opacity-60">${esc(subtitle)}</span>` : ''}
            </div>
            <div class="ms-top10-grid"></div>`;
          const grid = sec.querySelector('.ms-top10-grid');
          items.slice(0, o.limit || 10).forEach((raw, i) => {
            const it = raw.item || raw;
            const row = document.createElement('div');
            row.className = 'ms-top10-row';
            row.setAttribute('tabindex', '0');
            row.setAttribute('role', 'button');
            const g = Array.isArray(it.genres) && it.genres.length ? ptG(it.genres[0]) : '';
            const meta = [it.year, g].filter(Boolean).join(' · ');
            const rVal = (it.rating && it.rating !== '—') ? it.rating : (it.imdbRating || '');
            row.innerHTML = `
              <span class="ms-top10-idx font-mono">${String(i + 1).padStart(2, '0')}</span>
              <div class="ms-top10-mini"><img src="${esc(it.poster || '')}" alt="" loading="lazy" data-fb="${esc(localPosterSvg(it.title || 'Capa', 120, 180))}" /></div>
              <div class="flex-1 min-w-0">
                <div class="font-semibold text-sm truncate" style="font-family:'Space Grotesk',sans-serif">${esc(it.title || '')}</div>
                <div class="text-xs opacity-65 truncate">${esc(meta)}</div>
              </div>
              <span class="font-mono text-[11px] opacity-75 shrink-0">${rVal ? `★ ${esc(rVal)}` : ''}</span>`;
            row.addEventListener('click', () => openDetailDrawer(it));
            row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetailDrawer(it); } });
            grid.appendChild(row);
          });
          return sec;
        }

        // 2) Dossier Editorial Assimétrico (1 destaque à esquerda + grelha 2x2 à direita)
        if (o.dossier && items.length >= 5) {
          const lead = items[0].item || items[0];
          const rest = items.slice(1, 5).map(x => x.item || x);
          const leadBg = lead.backdrop || lead.background || lead.poster || '';
          const leadRating = (lead.rating && lead.rating !== '—') ? lead.rating : (lead.imdbRating || '');
          const leadSynopsis = lead.plot || lead.description || '';
          sec.innerHTML = `
            <div class="flex items-baseline justify-between pb-2 border-b" style="border-color:var(--ms-hairline)">
              <div class="flex items-baseline gap-3">
                <span class="font-mono text-xs font-bold" style="color:var(--ms-accent)">DOSSIER</span>
                <h2 class="text-2xl font-normal tracking-tight">${esc(title)}</h2>
              </div>
              ${subtitle ? `<span class="font-mono text-[10px] uppercase tracking-wider opacity-60">${esc(subtitle)}</span>` : ''}
            </div>
            <div class="ms-dossier-grid">
              <div class="ms-dossier-lead">
                <div>
                  <div class="font-mono text-[10px] uppercase tracking-widest mb-2" style="color:var(--ms-accent)">● ESCOLHA PRINCIPAL ${leadRating ? `· ${esc(leadRating)} IMDB` : ''}</div>
                  <h3 class="text-3xl sm:text-4xl font-normal tracking-tight mb-2" style="font-family:'Instrument Serif',Georgia,serif">${esc(lead.title || '')}</h3>
                  <p class="text-xs sm:text-sm opacity-75 line-clamp-2 max-w-md">${esc(leadSynopsis)}</p>
                </div>
                <div class="ms-dossier-lead-img cursor-pointer"><img src="${esc(leadBg)}" alt="" loading="lazy" data-fb="${esc(localPosterSvg(lead.title || 'Destaque', 480, 270))}" /></div>
                <div class="flex items-center gap-2.5">
                  <button type="button" class="ms-dossier-play px-4 py-2 font-mono text-[10px] uppercase tracking-wider font-semibold" style="background:var(--ms-ink);color:var(--ms-bg);border:1px solid var(--ms-ink)">▶ Ver agora</button>
                  <button type="button" class="ms-dossier-det px-4 py-2 font-mono text-[10px] uppercase tracking-wider border" style="background:var(--ms-surface);color:var(--ms-ink);border-color:var(--ms-hairline)">Detalhes</button>
                </div>
              </div>
              <div class="ms-dossier-subgrid"></div>
            </div>`;
          sec.querySelector('.ms-dossier-lead-img').addEventListener('click', () => openDetailDrawer(lead));
          sec.querySelector('.ms-dossier-det').addEventListener('click', (e) => { e.stopPropagation(); openDetailDrawer(lead); });
          sec.querySelector('.ms-dossier-play').addEventListener('click', (e) => { e.stopPropagation(); if (typeof quickPlayItemDirect === 'function') quickPlayItemDirect(lead); else openDetailDrawer(lead); });
          const subgrid = sec.querySelector('.ms-dossier-subgrid');
          rest.forEach((it, idx) => {
            const sub = document.createElement('div');
            sub.className = 'ms-dossier-subitem';
            sub.setAttribute('tabindex', '0');
            sub.setAttribute('role', 'button');
            const g = Array.isArray(it.genres) && it.genres.length ? ptG(it.genres[0]) : '';
            const imgUrl = it.backdrop || it.background || it.poster || '';
            const subRating = (it.rating && it.rating !== '—') ? it.rating : (it.imdbRating || '');
            sub.innerHTML = `
              <div class="font-mono text-[9px] uppercase tracking-widest" style="color:var(--ms-accent)">0${idx + 1} ${subRating ? `· ${esc(subRating)} IMDB` : ''}</div>
              ${imgUrl ? `<img src="${esc(imgUrl)}" alt="" loading="lazy" data-fb="${esc(localPosterSvg(it.title || 'Capa', 320, 180))}" style="width:100%;aspect-ratio:16/9;height:auto;object-fit:cover;margin:4px 0;border:1px solid var(--ms-border,rgba(255,255,255,0.12))" />` : ''}
              <div>
                <div class="font-bold text-sm truncate" style="font-family:'Space Grotesk',sans-serif">${esc(it.title || '')}</div>
                <div class="text-xs opacity-65 truncate">${esc([it.year, g].filter(Boolean).join(' · '))}</div>
              </div>
              <div class="font-mono text-[9px] uppercase tracking-widest opacity-65">▶ VER AGORA</div>`;
            sub.addEventListener('click', () => openDetailDrawer(it));
            sub.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetailDrawer(it); } });
            subgrid.appendChild(sub);
          });
          return sec;
        }

        // 3) Galeria padrão
        sec.innerHTML = `
          <div class="flex items-end justify-between gap-3">
            <div><h2 class="text-sm font-bold text-white tracking-tight">${esc(title)}</h2>${subtitle ? `<p class="text-[11px] text-slate-400">${esc(subtitle)}</p>` : ''}</div>
            <div class="flex items-center gap-1.5">
              <div class="row-extra flex items-center gap-1"></div>
              <button type="button" class="row-scroll-btn row-prev-btn" title="Anterior">‹</button>
              <button type="button" class="row-scroll-btn row-next-btn" title="Seguinte">›</button>
            </div>
          </div>
          <div class="home-row snap-x"></div>`;
        const strip = sec.querySelector('.home-row');
        items.slice(0, o.limit || 16).forEach((it, i) => {
          const card = mkItemCard(it.item || it, { rank: 0, badge: it.badge || '', ep: it.ep || null });
          strip.appendChild(card);
        });
        sec.querySelector('.row-prev-btn').addEventListener('click', () => strip.scrollBy({ left: -580, behavior: 'smooth' }));
        sec.querySelector('.row-next-btn').addEventListener('click', () => strip.scrollBy({ left: 580, behavior: 'smooth' }));
        return sec;
      }

      function dedupe(list) {
        const seen = new Set();
        return list.filter(it => it && it.imdbId && !seen.has(it.imdbId) && seen.add(it.imdbId));
      }

      async function renderHomeRows(forceRebuild) {
        const host = document.getElementById('homeRows');
        const stats = document.getElementById('homeStatsStrip');
        if (!host) return;
        const show = state.appMode === 'cine' && state.activeNav === 'discover' && !state.searchQuery.trim() && state.activeGenre === 'ALL' && !catFiltersActive() && !state.forceShowExplorer;
        host.classList.toggle('hidden', !show);
        if (stats) stats.classList.add('hidden');
        if (!show) return;
        // Otimização 60 FPS MacBook Air 2019: não reconstrói todas as filas se já foram montadas há menos de 45s
        if (!forceRebuild && host.children.length > 2 && Date.now() - (state.home.lastBuiltAt || 0) < 45000) {
          renderHubSpotlightRow();
          return;
        }
        const token = ++state.home.token;
        try {
          await ensureKnown(Object.values(state.watchProgressMap));
          if (token !== state.home.token) return;
          const prof = buildTasteProfile();
          renderStatsStrip(stats, prof);

          const [topM, topS] = await Promise.all([fetchPool('top', 'movie'), fetchPool('top', 'series')]);
          if (token !== state.home.token) return;
          const genrePools = await Promise.all(prof.top.slice(0, 3).flatMap(g => [fetchPool('top', 'movie', 'genre=' + encodeURIComponent(g)), fetchPool('top', 'series', 'genre=' + encodeURIComponent(g))]));
          if (token !== state.home.token) return;
          const pool = dedupe([...topM, ...topS, ...state.catalog.filter(c => String(c.imdbId).startsWith('tt')), ...genrePools.flat()]);
          const unseen = pool.filter(it => !prof.seen.has(it.imdbId));
          state.home.pool = pool;

          const frag = document.createDocumentFragment();
          const add = (n) => { if (n) frag.appendChild(n); };

          // 0) Gostos (arranque a frio)
          if (prof.cold) {
            const box = document.createElement('section');
            box.className = 'p-4 rounded-2xl border mac-border bg-[#131825]/80 space-y-2.5';
            const picks = lsGet('ms_taste', []) || [];
            box.innerHTML = `<h2 class="text-sm font-bold text-white">O que costumas gostar de ver?</h2><p class="text-[11px] text-slate-400">Escolhe alguns géneros e a app começa a sugerir já. Depois aprende sozinha com o que vês.</p><div class="flex flex-wrap gap-1.5 taste-chips"></div>`;
            TASTE_GENRES.forEach(g => {
              const b = document.createElement('button');
              b.type = 'button';
              b.className = 'px-3 py-1.5 rounded-xl text-xs font-medium border mac-border ' + (picks.includes(g) ? 'bg-indigo-600 text-white' : 'bg-[#0b0f19] text-slate-300 hover:text-white');
              b.textContent = ptG(g);
              b.addEventListener('click', () => {
                const cur = lsGet('ms_taste', []) || [];
                lsSet('ms_taste', cur.includes(g) ? cur.filter(x => x !== g) : [...cur, g]);
                renderHomeRows();
              });
              box.querySelector('.taste-chips').appendChild(b);
            });
            add(box);
          }

          // 1) Novos episódios das tuas séries (histórico + biblioteca; só séries que já começaste a ver)
          const seenSer = new Set();
          const seriesHist = [...prof.hist.map(h => h.item), ...Object.values(state.libraryMap)]
            .filter(it => it && it.type === 'series' && it.imdbId && !seenSer.has(it.imdbId) && seenSer.add(it.imdbId)).slice(0, 14);
          const newEps = [];
          const today = new Date().toISOString().slice(0, 10);
          const relDay = (d) => { const n = Math.round((new Date(today) - new Date(d)) / 864e5); return n <= 0 ? 'saiu hoje' : n === 1 ? 'saiu ontem' : `saiu há ${n} dias`; };
          await Promise.all(seriesHist.map(async it => {
            try {
              const f = furthestWatched(it.imdbId);
              if (!f) return;
              const map = state.episodesCache[it.imdbId] || await getSeriesEpisodesMap(it);
              const all = Object.values(map).flat().sort((x, y) => epCmp(x.season, x.episode, y.season, y.episode));
              const next = all.find(e => epCmp(e.season, e.episode, f.season || 1, f.episode || 1) > 0 && (!e.released || e.released <= today) && !isEpisodeWatched(it.imdbId, e.season, e.episode));
              if (next) {
                const age = next.released ? (new Date(today) - new Date(next.released)) / 864e5 : 999;
                const fresh = age <= 14;
                newEps.push({ item: it, fresh, age, ep: next, badge: `${fresh ? '🆕 ' : ''}S${pad2(next.season)}E${pad2(next.episode)}${fresh ? ' · ' + relDay(next.released) : ''}` });
              }
            } catch (e) {}
          }));
          if (token !== state.home.token) return;
          newEps.sort((x, y) => (y.fresh - x.fresh) || (x.age - y.age));
          const freshEps = newEps.filter(x => x.fresh);
          add(mkRow(freshEps.length ? '🆕 Novos episódios' : 'A seguir nas tuas séries', freshEps.length ? 'Saíram há pouco e ainda não viste' : 'O que te falta ver, já disponível', newEps));
          try {
            if (freshEps.length && !sessionStorage.getItem('ms_newep_toast')) {
              sessionStorage.setItem('ms_newep_toast', '1');
              const names = freshEps.slice(0, 2).map(x => `${x.item.title} S${pad2(x.ep.season)}E${pad2(x.ep.episode)}`).join(' e ');
              showToast(`🆕 Novo episódio: ${names}${freshEps.length > 2 ? ' …' : ''}`);
            }
          } catch (e) {}

          // 2) Sugeridas para ti
          if (!prof.cold) {
            const scored = unseen.map(it => ({ it, s: scoreItem(it, prof) })).sort((a, b) => b.s - a.s);
            const recs = scored.slice(0, 16);
            state.home.recs = recs;
            const topG = prof.top.slice(0, 2).map(ptG).join(' e ');
            add(mkRow('Sugeridas para ti', `Com base no que viste: gostas de ${topG}`, recs.map(r => ({ item: r.it, badge: `🎯 ${matchPct(r.s)}% para ti` }))));

            // 3) Porque viste X (sem repetir os mesmos títulos entre filas)
            const seenBecauseIds = new Set();
            let usedDossier = false;
            prof.hist.slice(0, 2).forEach(h => {
              const hg = h.item.genres || [];
              const sim = unseen.filter(it => it.type === h.item.type && it.imdbId !== h.item.imdbId && !seenBecauseIds.has(it.imdbId))
                .map(it => ({ it, n: (it.genres || []).filter(x => hg.includes(x)).length, r: parseFloat(it.rating) || 0 }))
                .filter(x => x.n >= Math.min(2, hg.length || 1))
                .sort((a, b) => (b.n - a.n) || (b.r - a.r)).map(x => x.it);
              sim.slice(0, 14).forEach(it => seenBecauseIds.add(it.imdbId));
              add(mkRow(`Porque viste ${h.item.title}`, hg.slice(0, 3).map(ptG).join(' • '), sim, { dossier: usedDossier === false && (usedDossier = true) }));
            });
          } else {
            add(mkRow('As mais bem avaliadas para começar', '', unseen.filter(it => parseFloat(it.rating) >= 7.8)));
          }

          // 4) Top 10
          add(mkRow('Top 10 filmes hoje', 'O que toda a gente está a ver', topM, { numbered: true, limit: 10 }));
          add(mkRow('Top 10 séries hoje', '', topS, { numbered: true, limit: 10 }));

          // 5) Humor de hoje
          const moodId = state.home.mood || defaultMood();
          const mood = MOODS.find(m => m.id === moodId) || MOODS[0];
          const moodPools = await Promise.all(mood.genres.flatMap(g => [fetchPool('top', 'movie', 'genre=' + encodeURIComponent(g)), fetchPool('top', 'series', 'genre=' + encodeURIComponent(g))]));
          if (token !== state.home.token) return;
          const moodItems = dedupe(moodPools.flat()).filter(it => !prof.seen.has(it.imdbId)).sort((a, b) => (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0));
          const d = new Date();
          const dayName = d.toLocaleDateString('pt-PT', { weekday: 'long' });
          const buildMoodRow = (activeMood, items) => {
            const row = mkRow(`Humor de hoje: ${activeMood.emoji} ${activeMood.label}`, `${dayName[0].toUpperCase() + dayName.slice(1)}, ${d.getHours() >= 20 ? 'à noite' : d.getHours() >= 12 ? 'à tarde' : 'de manhã'} — escolhe o teu estado`, items);
            if (!row) return null;
            const extra = row.querySelector('.row-extra');
            MOODS.forEach(m => {
              const b = document.createElement('button');
              b.type = 'button';
              b.title = m.label;
              b.className = 'px-3 py-1.5 rounded-lg text-xs font-medium border mac-border cursor-pointer transition-colors ' + (m.id === activeMood.id ? 'bg-indigo-600 text-white' : 'bg-[#131825] hover:bg-slate-800');
              b.textContent = `${m.emoji} ${m.label}`;
              b.addEventListener('click', async () => {
                if (state.home.mood === m.id) return;
                state.home.mood = m.id;
                extra.querySelectorAll('button').forEach(btn => {
                  const isAct = btn === b;
                  btn.classList.toggle('bg-indigo-600', isAct);
                  btn.classList.toggle('text-white', isAct);
                  btn.classList.toggle('bg-[#131825]', !isAct);
                  btn.classList.toggle('hover:bg-slate-800', !isAct);
                });
                const pools = await Promise.all(m.genres.flatMap(g => [fetchPool('top', 'movie', 'genre=' + encodeURIComponent(g)), fetchPool('top', 'series', 'genre=' + encodeURIComponent(g))]));
                if (token !== state.home.token || state.home.mood !== m.id) return;
                const nextItems = dedupe(pools.flat()).filter(it => !prof.seen.has(it.imdbId)).sort((a, b) => (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0));
                const nextRow = buildMoodRow(m, nextItems);
                if (nextRow && row.parentNode) row.replaceWith(nextRow);
              });
              extra.appendChild(b);
            });
            return row;
          };
          const moodRow = buildMoodRow(mood, moodItems);
          if (moodRow) add(moodRow);

          // 6) Na tua lista
          const queued = Object.values(state.libraryMap).filter(it => !Object.values(state.watchProgressMap).some(r => r.imdbId === it.imdbId));
          add(mkRow('Na tua lista', 'Guardaste e ainda não começaste', queued));

          // 7) Joias escondidas / Curtos / Clássicos
          const [gemM, gemS, clsM] = await Promise.all([fetchPool('imdbRating', 'movie', 'skip=60'), fetchPool('imdbRating', 'series', 'skip=60'), fetchPool('imdbRating', 'movie')]);
          if (token !== state.home.token) return;
          const topIds = new Set([...topM, ...topS].slice(0, 60).map(i => i.imdbId));
          add(mkRow('Joias escondidas', 'Muito bem avaliadas e fora do radar', dedupe([...gemM, ...gemS]).filter(it => !prof.seen.has(it.imdbId) && !topIds.has(it.imdbId) && parseFloat(it.rating) >= 7.6)));
          const short = dedupe([...pool, ...gemM]).filter(it => it.type === 'movie' && !prof.seen.has(it.imdbId) && parseInt(it.runtime, 10) > 0 && parseInt(it.runtime, 10) <= 100);
          add(mkRow('Curtos para esta noite', 'Filmes até 1h40', short));
          add(mkRow('Clássicos que valem a pena', 'Antes de 2000, nota 8 ou mais', clsM.filter(it => parseInt(it.year, 10) < 2000 && parseFloat(it.rating) >= 8 && !prof.seen.has(it.imdbId))));

          host.innerHTML = '';
          host.appendChild(frag);
          state.home.lastBuiltAt = Date.now();
          renderHubSpotlightRow();

          // Hero rotativo: 1.º a tua melhor sugestão, depois as tendências
          const heroBase = [];
          if (state.home.recs && state.home.recs[0]) heroBase.push({ item: state.home.recs[0].it, tag: `🎯 Escolha para ti • ${matchPct(state.home.recs[0].s)}% compatível` });
          [...topM.slice(0, 3), ...topS.slice(0, 3)].forEach((it, i) => heroBase.push({ item: it, tag: i < 3 ? '🔥 Filme em alta' : '🔥 Série em alta' }));
          if (heroBase.filter(h => h.item && h.item.backdrop).length < 2) {
            const seenHeroIds = new Set(heroBase.map(h => h.item && h.item.imdbId));
            (state.catalog || []).filter(it => it && it.backdrop && !seenHeroIds.has(it.imdbId)).slice(0, 5).forEach((it) => {
              heroBase.push({ item: it, tag: it.type === 'series' ? '🔥 Série em destaque' : '🔥 Filme em destaque' });
            });
          }
          setHeroList(heroBase.filter(h => h.item && h.item.backdrop));
        } catch (e) { console.error('[home]', e); }
      }

      function renderStatsStrip(stats, prof) {
        const weekAgo = Date.now() - 7 * 864e5;
        const recs = Object.values(state.watchProgressMap).filter(r => (r.updatedAt || 0) > weekAgo);
        const eps = recs.filter(r => r.completed).length;
        const mins = Math.round(recs.reduce((a, r) => a + Math.min(r.currentTime || 0, r.duration || 0), 0) / 60);
        const fav = prof.top[0] ? ptG(prof.top[0]) : '';
        const time = mins >= 60 ? `${Math.floor(mins / 60)}h${pad2(mins % 60)}` : `${mins} min`;
        stats.innerHTML = `
          <div class="flex items-center justify-between gap-3 flex-wrap">
            <div><p class="text-lg font-extrabold text-white">${greetingText()} 👋</p>
              <p class="text-[11px] text-slate-400">${recs.length ? `Esta semana: ${eps} ${eps === 1 ? 'concluído' : 'concluídos'} • ${time} a ver${fav ? ' • género favorito: ' + esc(fav) : ''}` : 'Ainda não viste nada esta semana — que tal começar hoje?'}</p></div>
            <button id="statsSurpriseBtn" type="button" class="px-3.5 py-2 text-xs font-mono uppercase tracking-wider font-semibold" style="background:var(--ms-accent);color:#FFFFFF">Surpreende-me</button>
          </div>`;
        const statsSurprise = stats.querySelector('#statsSurpriseBtn');
        if (statsSurprise) statsSurprise.addEventListener('click', surpriseMe);
      }

      function surpriseMe() {
        const prof = buildTasteProfile();
        const pool = (state.home.pool && state.home.pool.length ? state.home.pool : state.catalog).filter(it => !prof.seen.has(it.imdbId) && parseFloat(it.rating) >= 7);
        if (!pool.length) { showToast('Ainda não tenho títulos para sugerir — atualiza o feed.'); return; }
        const ranked = prof.cold ? pool : pool.map(it => ({ it, s: scoreItem(it, prof) })).sort((a, b) => b.s - a.s).slice(0, 30).map(x => x.it);
        openDetailDrawer(ranked[Math.floor(Math.random() * ranked.length)]);
      }

      // ----- Hero rotativo compacto Apple TV+ -----
      function setHero(h) {
        if (!h) return;
        const it = h.item;
        state.heroItem = it;
        const $ = (id) => document.getElementById(id);
        $('heroBackdropImg').src = it.backdrop || it.poster || '';
        const pThumb = $('heroPosterThumb');
        if (pThumb) pThumb.src = it.poster || it.backdrop || '';
        $('heroTitle').textContent = it.title;
        $('heroOverview').textContent = it.plot || '';
        $('heroImdbBadge').textContent = `★ ${it.rating || '—'} IMDb`;
        $('heroYearGenre').textContent = [it.year, (it.genres || []).slice(0, 3).map(ptG).join(', '), it.runtime || ''].filter(Boolean).join(' • ');
        $('heroTag').textContent = h.tag || 'Em destaque';
        const inLib = Boolean(state.libraryMap[it.imdbId]);
        $('heroLibraryIcon').textContent = inLib ? '♥' : '＋';
        $('heroLibraryLabel').textContent = inLib ? 'Na Biblioteca' : 'Biblioteca';

        const cEntry = findCacheEntryForItem(it.imdbId);
        const hcBadge = $('heroCacheBadge');
        if (hcBadge) {
          if (cEntry) {
            hcBadge.textContent = `⚡ Cache ${Math.round((cEntry.progress || 0) * 100)}%`;
            hcBadge.classList.remove('hidden');
          } else {
            hcBadge.classList.add('hidden');
          }
        }
        const qpLabel = $('heroQuickPlayLabel');
        if (qpLabel) {
          if (it.type === 'series') {
            const fw = furthestWatched(it.imdbId);
            if (fw && !fw.completed && fw.currentTime > 5) qpLabel.textContent = `Retomar S${pad2(fw.season || 1)}E${pad2(fw.episode || 1)}`;
            else if (fw && fw.completed) qpLabel.textContent = 'Ver Seguinte';
            else qpLabel.textContent = 'Ver S01E01';
          } else {
            const pRec = state.watchProgressMap[getProgressKey(it.imdbId, 'movie', 1, 1)];
            qpLabel.textContent = (pRec && !pRec.completed && pRec.currentTime > 10) ? `Retomar (${formatTime(pRec.currentTime)})` : 'Ver Agora';
          }
        }
        const preLbl = $('heroPreloadLabel');
        if (preLbl) preLbl.textContent = cEntry ? `Cache (${Math.round((cEntry.progress || 0) * 100)}%)` : 'Cache';

        const idxCounter = $('heroIndexCounter');
        if (idxCounter && state.home.heroList.length) {
          const curIdx = Math.max(0, state.home.heroList.findIndex(x => x.item.imdbId === it.imdbId));
          idxCounter.textContent = `FIG. ${String(curIdx + 1).padStart(2, '0')} / ${String(state.home.heroList.length).padStart(2, '0')} — DESTAQUE`;
        }
        const dots = $('heroDots');
        dots.innerHTML = '';
        state.home.heroList.forEach((x, i) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.setAttribute('aria-label', `Destaque ${i + 1}: ${x.item.title || ''}`);
          b.className = 'w-2 h-2 rounded-full ' + (x.item.imdbId === it.imdbId ? 'bg-white' : 'bg-white/30 hover:bg-white/60');
          b.addEventListener('click', () => { state.home.heroIdx = i; setHero(x); restartHeroTimer(); });
          dots.appendChild(b);
        });
      }
      function setHeroList(list) {
        if (!list.length) return;
        state.home.heroList = list.slice(0, 7);
        state.home.heroIdx = 0;
        setHero(state.home.heroList[0]);
        restartHeroTimer();
      }
      function restartHeroTimer() {
        clearInterval(state.home.heroTimer);
        if (document.hidden || state.appMode !== 'cine' || state.activeNav !== 'discover' || !el.playerModal.classList.contains('hidden')) return;
        state.home.heroTimer = setInterval(() => {
          if (document.hidden || state.activeNav !== 'discover' || state.appMode !== 'cine' || !el.playerModal.classList.contains('hidden') || !el.detailModal.classList.contains('hidden')) return;
          const l = state.home.heroList;
          if (l.length < 2) return;
          state.home.heroIdx = (state.home.heroIdx + 1) % l.length;
          setHero(l[state.home.heroIdx]);
        }, 14000);
      }
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) clearInterval(state.home.heroTimer);
        else restartHeroTimer();
      });
      const heroSecEl = document.getElementById('heroBannerSection');
      if (heroSecEl && !heroSecEl.dataset.hoverBound) {
        heroSecEl.dataset.hoverBound = '1';
        heroSecEl.addEventListener('mouseenter', () => clearInterval(state.home.heroTimer));
        heroSecEl.addEventListener('mouseleave', () => restartHeroTimer());
      }

