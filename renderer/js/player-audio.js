(function () {
  'use strict';

  const BOOST_LEVELS = [1.0, 1.5, 2.0];
  const LS_BOOST_KEY = 'macstream_audio_boost';
  const LS_NIGHT_KEY = 'macstream_night_mode';

  let audioCtx = null;
  let sourceNode = null;
  let compressorNode = null;
  let gainNode = null;
  let connectedVideo = null;

  let boostIndex = 0;
  let nightMode = false;

  try {
    const savedBoost = parseFloat(localStorage.getItem(LS_BOOST_KEY));
    const idx = BOOST_LEVELS.indexOf(savedBoost);
    if (idx >= 0) boostIndex = idx;
    nightMode = localStorage.getItem(LS_NIGHT_KEY) === '1';
  } catch (e) { console.warn('[player-audio] ler preferências de áudio falhou:', e && e.message ? e.message : e); }

  function applyNodes() {
    if (!compressorNode || !gainNode || !audioCtx) return;
    try {
      const now = audioCtx.currentTime;
      const baseBoost = BOOST_LEVELS[boostIndex] || 1.0;
      const makeup = nightMode ? 1.25 : 1.0;
      gainNode.gain.setTargetAtTime(baseBoost * makeup, now, 0.02);

      if (nightMode) {
        compressorNode.threshold.setTargetAtTime(-24, now, 0.02);
        compressorNode.knee.setTargetAtTime(30, now, 0.02);
        compressorNode.ratio.setTargetAtTime(8, now, 0.02);
        compressorNode.attack.setTargetAtTime(0.003, now, 0.02);
        compressorNode.release.setTargetAtTime(0.25, now, 0.02);
      } else {
        compressorNode.threshold.setTargetAtTime(0, now, 0.02);
        compressorNode.knee.setTargetAtTime(0, now, 0.02);
        compressorNode.ratio.setTargetAtTime(1, now, 0.02);
      }
    } catch (e) { console.warn('[player-audio] aplicar parâmetros WebAudio falhou:', e && e.message ? e.message : e); }
  }

  function applyUI() {
    const boostBtn = document.getElementById('playerAudioBoostBtn');
    if (boostBtn) {
      const pct = Math.round((BOOST_LEVELS[boostIndex] || 1.0) * 100);
      boostBtn.textContent = `Som ${pct}%`;
      boostBtn.classList.toggle('ms-btn-ok', boostIndex > 0);
    }
    const nightBtn = document.getElementById('playerNightModeBtn');
    if (nightBtn) {
      nightBtn.textContent = nightMode ? 'Modo Noite: ON' : 'Modo Noite';
      nightBtn.classList.toggle('ms-btn-ok', nightMode);
    }
  }

  function isCorsSafeForWebAudio(videoEl) {
    if (!videoEl) return false;
    const src = String(videoEl.currentSrc || videoEl.getAttribute('src') || '');
    if (!src || src.startsWith('blob:') || src.startsWith('data:')) return true;
    if (/^https?:\/\//i.test(src)) {
      try {
        const u = new URL(src);
        if (u.origin === window.location.origin) return true;
      } catch (_) {}
      // Em Chromium/Electron, createMediaElementSource num <video> cross-origin SEM crossorigin="anonymous"
      // silencia permanentemente o áudio para zeros sem lançar erro!
      return Boolean(videoEl.crossOrigin);
    }
    return true;
  }

  function init(videoEl) {
    if (!videoEl) return false;
    try {
      if (connectedVideo !== videoEl && !isCorsSafeForWebAudio(videoEl)) {
        return false;
      }
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return false;
      if (!audioCtx) {
        audioCtx = new Ctx();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      if (connectedVideo !== videoEl) {
        // createMediaElementSource can only be called once per <video> element
        sourceNode = audioCtx.createMediaElementSource(videoEl);
        compressorNode = audioCtx.createDynamicsCompressor();
        gainNode = audioCtx.createGain();
        sourceNode.connect(compressorNode);
        compressorNode.connect(gainNode);
        gainNode.connect(audioCtx.destination);
        connectedVideo = videoEl;
        videoEl.addEventListener('play', () => {
          if (audioCtx && audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
          }
        });
      }
      applyNodes();
      applyUI();
      return true;
    } catch (e) {
      return false;
    }
  }

  function cycleBoost(videoEl) {
    if (videoEl) init(videoEl);
    boostIndex = (boostIndex + 1) % BOOST_LEVELS.length;
    try { localStorage.setItem(LS_BOOST_KEY, String(BOOST_LEVELS[boostIndex])); } catch (e) { console.warn('[player-audio] gravar boost falhou:', e && e.message ? e.message : e); }
    applyNodes();
    applyUI();
    return Math.round(BOOST_LEVELS[boostIndex] * 100);
  }

  function toggleNightMode(videoEl) {
    if (videoEl) init(videoEl);
    nightMode = !nightMode;
    try { localStorage.setItem(LS_NIGHT_KEY, nightMode ? '1' : '0'); } catch (e) { console.warn('[player-audio] gravar modo noite falhou:', e && e.message ? e.message : e); }
    applyNodes();
    applyUI();
    return nightMode;
  }

  function getState() {
    return {
      boostPct: Math.round((BOOST_LEVELS[boostIndex] || 1.0) * 100),
      nightMode
    };
  }

  window.MacStreamPlayerAudio = {
    init,
    cycleBoost,
    toggleNightMode,
    getState,
    applyUI
  };
})();
