'use strict';

// Gestão de faixas de áudio e seleção automática de idioma (extraído de player.js)
const LANG_PT = {
  eng: 'Inglês',
  en: 'Inglês',
  por: 'Português (PT)',
  pt: 'Português',
  pob: 'Português (BR)',
  pb: 'Português (BR)',
  spa: 'Espanhol',
  es: 'Espanhol',
  fra: 'Francês',
  fre: 'Francês',
  deu: 'Alemão',
  ger: 'Alemão',
  ita: 'Italiano',
  jpn: 'Japonês',
  kor: 'Coreano',
  rus: 'Russo',
  und: 'Original'
};

function applyPreferredAudioTrack(d) {
  if (!d) return;
  try {
    const pref = getSubPref();
    const want = (pref && pref.audioLang) || 'eng';
    const i = want && d.audio ? d.audio.findIndex(a => a.lang === want || (want === 'eng' && a.lang === 'en')) : -1;
    const ctx = state.playingContext;
    const defAudio = d.audio && (d.audio.find(a => a.def) || d.audio[0]);
    const needsCompatCodec = defAudio && /^(eac3|ac3|dts|truehd|mlp|pcm_s24le)$/i.test(defAudio.codec || '');
    const info = state.engineInfo;
    const curAudioIdx = state.compat && Number.isInteger(state.compat.audio)
      ? state.compat.audio
      : (info && info.remuxReady && Number.isInteger(info.remuxAudioIdx) ? info.remuxAudioIdx : 0);
    if (i >= 0 && i !== curAudioIdx && ctx && !ctx.audioPrefTried) {
      ctx.audioPrefTried = true;
      state.pendingAudio = i;
      const targetIsRemuxMp4 = Boolean(info && info.remuxReady && info.mp4Url && Number.isInteger(info.remuxAudioIdx) && info.remuxAudioIdx === i);
      showToast(targetIsRemuxMp4 ? '⚡ Faixa de áudio preferida em cache MP4 (0ms)…' : '🔊 A alternar faixa de áudio...');
      state._explicitAudioReq = !targetIsRemuxMp4;
      setTimeout(() => switchPlayerEngineMode(targetIsRemuxMp4 ? 'engine' : 'compat', pbCur()), 0);
    } else if (needsCompatCodec && !state.compat && ctx && !ctx.autoCompat && state.activePlayMode === 'engine') {
      setTimeout(() => {
        const v = el.cineVideoPlayer;
        if (ctx !== state.playingContext || ctx.autoCompat || state.compat) return;
        if (typeof v.webkitAudioDecodedByteCount === 'number' && v.webkitAudioDecodedByteCount === 0 && (v.currentTime > 0.5 || /^(dts|truehd|mlp)$/i.test(defAudio.codec || ''))) {
          ctx.autoCompat = true;
          state.pendingAudio = 0;
          showToast(`A converter áudio ${defAudio.codec.toUpperCase()} para o teu Mac…`);
          const resumePos = pbCur();
          switchPlayerEngineMode('compat', resumePos < 4.5 ? 0 : resumePos);
        }
      }, 1400);
    }
  } catch (e) {}
}

async function getTracks(info) {
  const E = window.macstreamApp && window.macstreamApp.engineUrl;
  if (!E || !info) return null;
  state.tracks = state.tracks || {};
  const k = info.infoHash + ':' + info.fileIdx;
  if (state.tracks[k]) {
    if (state.tracks[k].duration > 0) {
      state.engineTrackDuration = state.tracks[k].duration;
      el.playerDurationTime.textContent = formatTime(pbDur());
    }
    applyPreferredAudioTrack(state.tracks[k]);
    return state.tracks[k];
  }
  try {
    const r = await fetch(`${E}/tracks/${info.infoHash}/${info.fileIdx}`);
    const d = await r.json();
    if (d && d.ok) {
      state.tracks[k] = d;
      if (d.duration > 0) {
        state.engineTrackDuration = d.duration;
        el.playerDurationTime.textContent = formatTime(pbDur());
      }
      applyPreferredAudioTrack(d);
      return d;
    }
  } catch (e) {}
  return null;
}

function populateAudioSelect(tr, selected) {
  const wrap = document.getElementById('playerAudioWrap');
  const sel = document.getElementById('playerAudioSelect');
  if (!wrap || !sel) return;
  if (!tr || !tr.audio || tr.audio.length < 2) {
    wrap.classList.add('hidden');
    wrap.classList.remove('flex');
    return;
  }
  sel.innerHTML = tr.audio.map((a, i) => `<option value="${i}">${esc((LANG_PT[a.lang] || a.title || ('Faixa ' + (i + 1))) + ' • ' + a.codec.toUpperCase() + (a.ch ? ' ' + a.ch : ''))}</option>`).join('');
  sel.value = String(selected || 0);
  wrap.classList.remove('hidden');
  wrap.classList.add('flex');
}
