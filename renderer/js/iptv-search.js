'use strict';

// Índice de pesquisa difusa (fuzzy) e deteção de desporto/país IPTV (extraído de iptv.js)
      function normSearchText(str) {
        return String(str || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
      }

      function isSportsChannel(ch) {
        if (!ch) return false;
        const txt = `${ch.name || ''} ${ch.category || ''}`;
        return /\b(sport|sports|desporto|dazn|eleven|btv|benfica|sporting tv|porto canal|canal 11|eurosport|bein|sky sports|tnt sports|espn|nba|ufc|f1|motogp|gol|movistar|laliga|premier|arena sport)\b/i.test(txt);
      }

      function detectChannelCountry(ch) {
        if (!ch) return 'OTHER';
        const txt = `${ch.category || ''} ${ch.name || ''}`;
        if (/portugal|\bpt\b|🇵🇹|sport\s*tv|btv|benfica|sporting\s*tv|porto\s*canal|canal\s*11|dazn\s*\d*\s*pt/i.test(txt)) return 'PT';
        if (/\buk\b|united kingdom|🇬🇧|sky\s*sports|tnt\s*sports|bt\s*sport|bbc|itv/i.test(txt)) return 'UK';
        if (/espanha|spain|\bes\b|🇪🇸|movistar|laliga|dazn\s*es|gol\s*play/i.test(txt)) return 'ES';
        if (/franca|frança|france|\bfr\b|🇫🇷|canal\+|bein\s*sports\s*fr|rmc\s*sport/i.test(txt)) return 'FR';
        return 'OTHER';
      }

      let _iptvIndexById = new Map();
      let _iptvIndexVersion = 0;
      let _searchMemo = { key: '', out: [] };

      function buildIndexHay(ch) {
        const e = ch.epgNow, n = ch.epgNext;
        return normSearchText(`${ch.name || ''} ${ch.category || ''} ${(e && e.title) || ''} ${(e && e.desc) || ''} ${(n && n.title) || ''}`);
      }

      function rebuildIptvSearchIndex() {
        const src = state.iptvChannels || [];
        _iptvIndexById = new Map();
        _iptvSearchIndex = src.map(ch => {
          const entry = { ch, country: detectChannelCountry(ch), isSports: isSportsChannel(ch), hay: buildIndexHay(ch), words: null };
          _iptvIndexById.set(String(ch.id), entry);
          return entry;
        });
        _iptvSearchIndexLen = src.length;
        _iptvIndexVersion++;
      }

      function touchIptvIndexEpg(ch) {
        const entry = _iptvIndexById.get(String(ch.id));
        if (entry) { entry.hay = buildIndexHay(ch); entry.words = null; }
        _iptvIndexVersion++;
      }

      // Distância de edição limitada (tolera gralhas como "bournmouth" -> "bournemouth")
      function editDistanceLE(a, b, max) {
        if (Math.abs(a.length - b.length) > max) return false;
        let prev = new Array(b.length + 1);
        for (let j = 0; j <= b.length; j++) prev[j] = j;
        for (let i = 1; i <= a.length; i++) {
          const cur = [i];
          let rowMin = i;
          for (let j = 1; j <= b.length; j++) {
            const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            cur[j] = v;
            if (v < rowMin) rowMin = v;
          }
          if (rowMin > max) return false;
          prev = cur;
        }
        return prev[b.length] <= max;
      }

      function fuzzyHasWord(entry, token) {
        if (!entry.words) entry.words = entry.hay.split(/[^a-z0-9]+/).filter(w => w.length >= 3);
        const max = token.length >= 8 ? 2 : 1;
        return entry.words.some(w => editDistanceLE(w, token, max));
      }

      // Pesquisa instantânea sobre o índice pré-calculado (nome + pasta + programa atual/seguinte), com cache por consulta
      function searchIptvIndex(rawQuery) {
        if (!_iptvSearchIndex || _iptvSearchIndexLen !== (state.iptvChannels || []).length) rebuildIptvSearchIndex();
        const q = normSearchText(rawQuery).trim();
        if (!q) return [];
        const favSet = new Set(state.iptvFavorites || []);
        const memoKey = `${q}|${_iptvIndexVersion}|${favSet.size}`;
        if (_searchMemo.key === memoKey) return _searchMemo.out;

        const tokens = q.split(/\s+/).filter(Boolean);
        let hits = _iptvSearchIndex.filter(e => tokens.every(t => e.hay.includes(t)));
        if (!hits.length && q.length >= 4) {
          hits = _iptvSearchIndex.filter(e => (e.isSports || e.ch.epgNow) && tokens.every(t => t.length < 4 ? e.hay.includes(t) : (e.hay.includes(t) || fuzzyHasWord(e, t))));
        }
        const decorated = hits.map(e => {
          const nowTitle = e.ch.epgNow && e.ch.epgNow.title ? normSearchText(e.ch.epgNow.title) : '';
          return {
            e,
            k1: favSet.has(String(e.ch.id)) ? 0 : 1,
            k2: (e.ch.section || 'live') === 'live' ? 0 : 1,
            k3: nowTitle && tokens.every(t => nowTitle.includes(t)) ? 0 : 1,
            k4: e.country === 'PT' ? 0 : 1
          };
        });
        decorated.sort((a, b) => (a.k1 - b.k1) || (a.k2 - b.k2) || (a.k3 - b.k3) || (a.k4 - b.k4));
        const out = decorated.map(d => d.e.ch);
        _searchMemo = { key: memoKey, out };
        return out;
      }

