(function () {
  'use strict';

  const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
  const TRAILER_CACHE_MAX = 100;
  const trailerCache = new Map();

  function pickYouTubeId(list) {
    if (!Array.isArray(list)) return null;
    const preferred = list.find(t => t && t.source && YT_ID_RE.test(t.source) && t.type === 'Trailer');
    if (preferred) return preferred.source;
    const fallback = list.find(t => t && t.source && YT_ID_RE.test(t.source));
    return fallback ? fallback.source : null;
  }

  async function resolveTrailerId(item, tmdbApiKey, opts) {
    if (!item) return null;
    const cacheKey = item.imdbId || (item.tmdbId ? `tmdb-${item.type}-${item.tmdbId}` : null);
    if (cacheKey && trailerCache.has(cacheKey)) {
      const hit = trailerCache.get(cacheKey);
      trailerCache.delete(cacheKey);
      trailerCache.set(cacheKey, hit);
      return hit;
    }

    let ytId = pickYouTubeId(item.trailers) || pickYouTubeId(item.trailerStreams);

    const isOffline = Boolean(
      (opts && opts.offline === true)
      || (typeof state !== 'undefined' && state && state.isOffline)
      || (typeof window !== 'undefined' && window.state && window.state.isOffline)
    );
    if (isOffline) {
      return ytId || null;
    }

    if (!ytId && item.imdbId && item.imdbId.startsWith('tt')) {
      try {
        const kind = item.type === 'series' ? 'series' : 'movie';
        const r = await fetch(`https://v3-cinemeta.strem.io/meta/${kind}/${encodeURIComponent(item.imdbId)}.json`);
        if (r.ok) {
          const data = await r.json();
          if (data && data.meta) {
            ytId = pickYouTubeId(data.meta.trailers) || pickYouTubeId(data.meta.trailerStreams);
          }
        }
      } catch (e) {}
    }

    if (!ytId && item.tmdbId && tmdbApiKey && tmdbApiKey.trim().length > 10) {
      try {
        const kind = item.type === 'series' ? 'tv' : 'movie';
        const key = encodeURIComponent(tmdbApiKey.trim());
        const r = await fetch(`https://api.themoviedb.org/3/${kind}/${encodeURIComponent(item.tmdbId)}/videos?api_key=${key}`);
        if (r.ok) {
          const data = await r.json();
          if (data && Array.isArray(data.results)) {
            const ytList = data.results.filter(v => v && v.site === 'YouTube' && v.key && YT_ID_RE.test(v.key));
            const tr = ytList.find(v => v.type === 'Trailer') || ytList.find(v => v.type === 'Teaser') || ytList[0];
            if (tr) ytId = tr.key;
          }
        }
      } catch (e) {}
    }

    if (cacheKey) {
      if (trailerCache.has(cacheKey)) trailerCache.delete(cacheKey);
      while (trailerCache.size >= TRAILER_CACHE_MAX) {
        trailerCache.delete(trailerCache.keys().next().value);
      }
      trailerCache.set(cacheKey, ytId || null);
    }
    return ytId || null;
  }

  function openTrailerModal(title, youtubeId) {
    if (!youtubeId || !YT_ID_RE.test(youtubeId)) return;
    const modal = document.getElementById('trailerModal');
    const titleEl = document.getElementById('trailerModalTitle');
    const wrap = document.getElementById('trailerModalFrameWrap');
    const extLink = document.getElementById('trailerOpenExternalLink');
    if (!modal || !wrap) return;

    if (titleEl) titleEl.textContent = title || 'Trailer';
    if (extLink) extLink.href = `https://www.youtube.com/watch?v=${youtubeId}`;

    wrap.innerHTML = '';
    const iframe = document.createElement('iframe');
    const engineUrl = window.macstreamApp && window.macstreamApp.engineUrl;
    iframe.src = engineUrl
      ? `${engineUrl}/trailer/${youtubeId}`
      : `https://www.youtube-nocookie.com/embed/${youtubeId}?autoplay=1&rel=0`;
    iframe.style.cssText = 'width:100%; height:100%; border:0; display:block;';
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    wrap.appendChild(iframe);

    modal.classList.remove('hidden');
  }

  function closeTrailerModal() {
    const modal = document.getElementById('trailerModal');
    const wrap = document.getElementById('trailerModalFrameWrap');
    if (wrap) wrap.innerHTML = '';
    if (modal) modal.classList.add('hidden');
  }

  function bindTrailerEvents() {
    const btn = document.getElementById('detailTrailerBtn');
    if (btn) {
      btn.addEventListener('click', () => {
        const ytId = btn.dataset.ytId;
        const titleEl = document.getElementById('detailTitle');
        if (ytId) openTrailerModal(titleEl ? titleEl.textContent : '', ytId);
      });
    }
    const closeBtn = document.getElementById('closeTrailerModalBtn');
    if (closeBtn) closeBtn.addEventListener('click', closeTrailerModal);
    const modal = document.getElementById('trailerModal');
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeTrailerModal();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const m = document.getElementById('trailerModal');
        if (m && !m.classList.contains('hidden')) {
          e.stopPropagation();
          closeTrailerModal();
        }
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindTrailerEvents);
  } else {
    bindTrailerEvents();
  }

  window.MacStreamTrailer = {
    resolveTrailerId,
    openTrailerModal,
    closeTrailerModal
  };
})();
