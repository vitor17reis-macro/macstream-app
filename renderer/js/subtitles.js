'use strict';
      // convertSrtToVtt, decodeSubtitleBuffer, shiftVtt e sanitizeVttOverlaps em subtitles-parse.js
      function mountSubtitleTrack(entry, show) {
        if (entry.trackEl) {
          try { if (entry.trackEl.track) entry.trackEl.track.mode = 'disabled'; } catch (e) { console.warn('[legendas] desativar track falhou:', e && e.message ? e.message : e); }
          try { entry.trackEl.remove(); } catch (e) { console.warn('[legendas] remover trackEl falhou:', e && e.message ? e.message : e); }
        }
        if (entry.url) { try { URL.revokeObjectURL(entry.url); } catch (e) { console.warn('[legendas] revokeObjectURL falhou:', e && e.message ? e.message : e); } state.subtitleUrls = (state.subtitleUrls || []).filter(x => x !== entry.url); }
        const baseOff = (entry.code === state.activeSubCode && state.activeSubOffset != null) ? state.activeSubOffset : (entry.offset || 0);
        if (baseOff !== entry.offset) entry.offset = baseOff;
        const eff = baseOff - (state.compat ? state.compat.offset : 0);
        const sc = entry.scale || 1;
        const dropPast = Boolean(state.compat && state.compat.offset > 0.5);
        const mapBase = (Array.isArray(entry.map) && entry.map.length >= 2) ? entry.map[0].d : (entry.offset || 0);
        const rawVtt = (eff || sc !== 1 || entry.map || dropPast) ? shiftVtt(entry.vtt, eff, sc, entry.map, mapBase, dropPast) : entry.vtt;
        const vtt = sanitizeVttOverlaps(rawVtt);
        entry.url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
        state.subtitleUrls.push(entry.url);

        const trackEl = document.createElement('track');
        trackEl.kind = 'subtitles';
        trackEl.label = entry.label;
        trackEl.srclang = 'xx';
        trackEl.src = entry.url;
        // Legendas acima da barra de controlos, centradas e sem sobreposição entre linhas/cues simultâneas
        const fixCues = () => {
          try {
            const cs = trackEl.track.cues;
            if (!cs) return;
            for (let i = 0; i < cs.length; i++) {
              const c = cs[i];
              c.snapToLines = true;
              c.line = -3;
              c.align = 'center';
              c.position = 'auto';
              c.size = 86;
            }
          } catch (e) { console.warn('[subtitles] ajuste de cue falhou:', e && e.message ? e.message : e); }
        };
        trackEl.addEventListener('load', () => {
          fixCues();
          enforceSubtitleSelection();
        });
        el.cineVideoPlayer.appendChild(trackEl);
        entry.trackEl = trackEl;
        entry.textTrack = trackEl.track;
        trackEl.track.mode = show ? 'showing' : 'disabled';
        if (show) enforceSubtitleSelection(entry.code);
        fixCues();
      }

      function normSubLang(raw) {
        const s = String(raw || '').toLowerCase().trim();
        if (/^(por|pt|pt-pt|portugues)$/.test(s)) return 'por';
        if (/^(pob|pb|pt-br)$/.test(s)) return 'pob';
        if (/^(eng|en)$/.test(s)) return 'eng';
        if (/^(spa|es|esp)$/.test(s)) return 'spa';
        if (/^(fra|fre|fr)$/.test(s)) return 'fra';
        return s || 'und';
      }

      function appendSubtitleTrack(label, code, vttString, langCode, extraMeta) {
        const lang = normSubLang(langCode || String(code).split('-')[0]);
        const entry = {
          code,
          label,
          lang,
          isEmbedded: Boolean(extraMeta && extraMeta.isEmbedded),
          isForced: Boolean(extraMeta && extraMeta.isForced),
          fromHashMatch: Boolean(extraMeta && extraMeta.fromHashMatch),
          fromTorrentFolder: Boolean(extraMeta && extraMeta.fromTorrentFolder),
          vtt: vttString,
          offset: 0,
          scale: 1,
          map: null,
          trackEl: null,
          textTrack: null,
          url: null
        };
        state.subtitleTracks.push(entry);
        mountSubtitleTrack(entry, false);

        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = label;
        el.subtitleTrackSelect.appendChild(opt);
        return entry;
      }

      function enforceSubtitleSelection(codeArg) {
        const code = codeArg || el.subtitleTrackSelect.value;
        const sel = code && code !== 'off' ? state.subtitleTracks.find(t => t.code === code) : null;
        const validEls = new Set((state.subtitleTracks || []).map(t => t.trackEl).filter(Boolean));
        try {
          el.cineVideoPlayer.querySelectorAll('track').forEach(trEl => {
            if (!validEls.has(trEl)) {
              try { if (trEl.track) trEl.track.mode = 'disabled'; } catch (e) { console.warn('[legendas] desativar trEl falhou:', e && e.message ? e.message : e); }
              try { trEl.remove(); } catch (e) { console.warn('[legendas] remover trEl falhou:', e && e.message ? e.message : e); }
            }
          });
        } catch (e) { console.warn('[subtitles] limpeza de tracks DOM falhou:', e && e.message ? e.message : e); }
        const list = el.cineVideoPlayer.textTracks;
        let shownCount = 0;
        for (let i = 0; i < list.length; i++) {
          const isMatch = Boolean(sel && sel.textTrack === list[i] && shownCount === 0);
          if (isMatch) shownCount++;
          const want = isMatch ? 'showing' : 'disabled';
          if (list[i].mode !== want) list[i].mode = want;
        }
      }

      function getSubEpKey(c) {
        if (!c || !c.item) return '';
        return c.item.type === 'series'
          ? `ms_sub_ep_${c.item.imdbId}_S${c.season || 1}_E${c.episode || 1}`
          : `ms_sub_ep_${c.item.imdbId}`;
      }
      function getSubPref() {
        const c = state.playingContext;
        if (!c || !c.item) return null;
        const base = lsGet('ms_sub_' + c.item.imdbId, {}) || {};
        // Nunca aplica offsets antigos guardados em localStorage no arranque (todas as legendas arrancam a 0,0s como no Stremio Desktop)
        return { lang: base.lang, audioLang: base.audioLang };
      }
      function saveSubPref(patch) {
        const c = state.playingContext;
        if (!c || !c.item || !patch) return;
        const k = 'ms_sub_' + c.item.imdbId;
        const cur = lsGet(k, {}) || {};
        delete cur.offset;
        const nextSeries = { ...cur };
        if (patch.lang !== undefined) nextSeries.lang = patch.lang;
        if (patch.audioLang !== undefined) nextSeries.audioLang = patch.audioLang;
        lsSet(k, nextSeries);
        const ek = getSubEpKey(c);
        if (ek) { try { localStorage.removeItem(ek); } catch (e) { console.warn('[legendas] removeItem cache falhou:', e && e.message ? e.message : e); } }
      }

      function applySelectedSubtitleTrack(code, silent) {
        const selEntry = state.subtitleTracks.find(t => t.code === code);
        if (!silent) {
          state.activeSubManual = true;
          // Quando o utilizador muda manualmente de legenda (#1 -> #2 -> #3), arranca essa legenda limpa a 0,0s!
          if (selEntry) {
            selEntry.offset = 0;
            selEntry.scale = 1;
            selEntry.map = null;
            state.activeSubOffset = 0;
            mountSubtitleTrack(selEntry, true);
            setSubCalibBadge(selEntry.fromHashMatch ? '✓ Hash Exato · 0.0s' : (selEntry.isEmbedded ? '✓ Embutida Nativa' : (selEntry.fromTorrentFolder ? '✓ Legenda do Torrent' : '')), 'ok');
          }
          if (!String(code).startsWith('custom-')) {
            const resolvedLang = code === 'off' ? 'off' : normSubLang((selEntry && selEntry.lang) || String(code).split('-')[0]);
            if (resolvedLang === 'off' || ['por', 'pob', 'eng', 'spa'].includes(resolvedLang)) {
              saveSubPref({ lang: resolvedLang });
            }
          }
        }
        state.subtitleTracks.forEach(t => {
          if (t.textTrack) t.textTrack.mode = (code !== 'off' && t.code === code) ? 'showing' : 'disabled';
        });
        enforceSubtitleSelection(code);
        if (code !== 'off') state.lastSubCode = code;
        if (code === 'off') { state.activeSubCode = null; }
        else { state.activeSubCode = code; if (selEntry) state.activeSubOffset = selEntry.offset || 0; }
      }

      // Volta a montar a legenda escolhida (com o desvio guardado) depois de um seek/reinício, sem verificações de áudio
      function reapplyActiveSubtitle() {
        try {
          const code = state.activeSubCode;
          if (!code) return;
          const en = state.subtitleTracks.find(t => t.code === code);
          if (!en) return;
          if (state.activeSubOffset != null) en.offset = state.activeSubOffset;
          mountSubtitleTrack(en, true);
          el.subtitleTrackSelect.value = code;
          enforceSubtitleSelection(code);
        } catch (e) { console.warn('[subtitles] aplicar faixa selecionada falhou:', e && e.message ? e.message : e); }
      }

      function getSubtitleScale() {
        try {
          const v = parseFloat(localStorage.getItem('ms_sub_font_scale'));
          if (isFinite(v) && v >= 0.7 && v <= 1.6) return v;
        } catch (e) { console.warn('[subtitles] ler ms_sub_font_scale falhou:', e && e.message ? e.message : e); }
        return 1.0;
      }
      function applySubtitleScale(scale) {
        const s = Math.max(0.75, Math.min(1.5, Math.round(scale * 100) / 100));
        try { document.documentElement.style.setProperty('--ms-sub-scale', String(s)); } catch (e) { console.warn('[legendas] setProperty --ms-sub-scale falhou:', e && e.message ? e.message : e); }
        return s;
      }
      function adjustSubtitleScale(delta) {
        const next = applySubtitleScale(getSubtitleScale() + delta);
        try { localStorage.setItem('ms_sub_font_scale', String(next)); } catch (e) { console.warn('[legendas] gravar ms_sub_font_scale falhou:', e && e.message ? e.message : e); }
        showPlayerOsd(`Tamanho das legendas: ${Math.round(next * 100)}%`);
      }

      function adjustSubtitleOffset(delta) {
        const code = el.subtitleTrackSelect.value;
        const entry = state.subtitleTracks.find(t => t.code === code);
        if (!entry) { showPlayerOsd('💬 Escolhe primeiro uma legenda'); return; }
        entry.offset = Math.round((entry.offset + delta) * 100) / 100;
        if (state._calibAbortCtrl) { try { state._calibAbortCtrl.abort(); } catch (e) { console.warn('[legendas] abort calibração falhou:', e && e.message ? e.message : e); } state._calibAbortCtrl = null; }
        state.calibRunId = (state.calibRunId || 0) + 1; state.activeSubCode = code; state.activeSubOffset = entry.offset; state.activeSubManual = true;
        mountSubtitleTrack(entry, true);
        saveSubPref({ offset: entry.offset });
        showPlayerOsd(`Sincronização: ${entry.offset > 0 ? '+' : ''}${entry.offset.toFixed(1)} s`);
      }

      function resetSubtitleOffset() {
        const code = el.subtitleTrackSelect.value;
        const entry = state.subtitleTracks.find(t => t.code === code);
        if (!entry) { showPlayerOsd('💬 Escolhe primeiro uma legenda'); return; }
        entry.offset = 0;
        entry.scale = 1;
        entry.map = null;
        state.activeSubCode = code;
        state.activeSubOffset = 0;
        state.activeSubManual = true;
        mountSubtitleTrack(entry, true);
        setSubCalibBadge('✓ Reset · 0.0s', 'ok');
        showPlayerOsd('Sincronização reposta: 0,0 s');
      }

      function resolveCalibrationAudioIdx(ctx, tracks) {
        if (state.compat && Number.isInteger(state.compat.audio)) return state.compat.audio;
        const info = state.engineInfo;
        if (info && info.remuxReady && Number.isInteger(info.remuxAudioIdx)) return info.remuxAudioIdx;
        const tr = tracks || (info && state.tracks && state.tracks[`${info.infoHash}:${info.fileIdx}`]) || null;
        const audioList = tr && Array.isArray(tr.audio) ? tr.audio : [];
        if (audioList.length > 0) {
          const isCommentary = (a) => /\b(commentary|coment[aá]rio|audio\s*description|descriptive|narration|director|cast|sdh|blind)\b/i.test(String((a && a.title) || ''));
          const engIdx = audioList.findIndex(a => /^(eng|en|english)$/i.test(String((a && a.lang) || '').trim()) && !isCommentary(a));
          if (engIdx >= 0) return Number.isInteger(audioList[engIdx].n) ? audioList[engIdx].n : engIdx;
        }
        if (Number.isInteger(state.pendingAudio) && state.pendingAudio >= 0) return state.pendingAudio;
        return 0;
      }

      function loadCustomSubtitleFile(file) {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const raw = decodeSubtitleBuffer(reader.result);
          const vtt = /\.srt$/i.test(file.name) ? convertSrtToVtt(raw) : raw;
          const code = 'custom-' + Date.now();
          appendSubtitleTrack(`Ficheiro: ${file.name}`, code, vtt);
          el.subtitleTrackSelect.value = code;
          applySelectedSubtitleTrack(code);
          showToast(`Legenda carregada: ${file.name}`);
        };
        reader.readAsArrayBuffer(file);
      }

      // =======================================================================
      // ARQUITETURA LIMPA DE LEGENDAS (Baseada em Stremio opensubtitles-v3, Ventic, ffsubsync & FFmpeg silencedetect)
      // 1. Sem timers automáticos em background a mexer nos tempos durante a reprodução (arranca sempre a 0,0s intocado).
      // 2. Seleção determinística: Torrent .srt / Embutida PT -> MovieHash 64-bit (m==='h' / MatchedBy==='moviehash') -> Nome da Release (SubFileName) + Duração (Ventic).
      // 3. Botão manual 🎯 Auto (Tecla A): usa sobreposição binária de intervalos de fala (algoritmo ffsubsync + FFmpeg silencedetect / ReferenceSync) apenas na legenda ativa.
      // =======================================================================
      // Motor @ss-* extraído para subtitles-sync.js

      // Carrega legendas de texto embutidas no próprio ficheiro MKV/MP4
      async function loadEmbeddedSubtitlesFromTracks(info, subsList) {
        const E = window.macstreamApp && window.macstreamApp.engineUrl;
        if (!E || !info || !Array.isArray(subsList) || !subsList.length) return;
        const myToken = state.subToken;
        const prefOrder = ['por', 'pt', 'pob', 'pb', 'eng', 'en', 'spa', 'es', 'und'];
        const picked = subsList
          .filter(s => !s.forced && (prefOrder.includes(s.lang) || subsList.length <= 4))
          .sort((a, b) => {
            const ia = prefOrder.indexOf(a.lang), ib = prefOrder.indexOf(b.lang);
            return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
          })
          .slice(0, 5);
        for (const s of picked) {
          if (myToken !== state.subToken) return;
          const code = `emb-${s.n}`;
          if (state.subtitleTracks.some(t => t.code === code)) continue;
          try {
            const r = await fetch(`${E}/sub/${info.infoHash}/${info.fileIdx}/${s.n}`);
            if (!r.ok || myToken !== state.subToken) continue;
            const raw = await r.text();
            if (!raw || !raw.includes('-->')) continue;
            const vtt = /^\s*WEBVTT/.test(raw) ? raw : convertSrtToVtt(raw);
            const normLang = normSubLang(s.lang);
            const lname = LANG_PT[s.lang] || s.title || s.lang.toUpperCase();
            const label = `📦 Embutida: ${lname}${s.title && s.title !== lname ? ' (' + s.title.slice(0, 18) + ')' : ''}`;
            appendSubtitleTrack(label, code, vtt, normLang, { isEmbedded: true });
            const sp0 = getSubPref() || {};
            if (sp0.lang !== 'off' && !state.activeSubManual && (el.subtitleTrackSelect.value === 'off' || /^eng-/.test(el.subtitleTrackSelect.value)) && (normLang === 'por' || normLang === 'pob')) {
              el.subtitleTrackSelect.value = code;
              applySelectedSubtitleTrack(code, true);
              setSubCalibBadge('✓ Embutida Nativa', 'ok');
              showToast(`💬 ${label} ativada!`);
            }
          } catch (e) { console.warn('[subtitles] ativação de legenda falhou:', e && e.message ? e.message : e); }
        }
      }

      function updateSubtitleOptionLabel(code, newLabel) {
        const tr = state.subtitleTracks.find(t => t.code === code);
        if (tr) tr.label = newLabel;
        const opt = Array.from(el.subtitleTrackSelect.options || []).find(o => o.value === code);
        if (opt) opt.textContent = newLabel;
      }

      // Botão manual 🎯 Auto (Tecla A): usa ffsubsync (sobreposição binária com legenda de referência embutida/Hash Exato ou FFmpeg silencedetect)
      // NUNCA corre sozinho no arranque e NUNCA muda de faixa ou de idioma!
      function ssParseCuesWithText(vtt) {
        const blocks = String(vtt || '').replace(/\r\n/g, '\n').split(/\n{2,}/);
        const re = /((?:\d+:)?\d{2}:\d{2}\.\d{3})\s*-->\s*((?:\d+:)?\d{2}:\d{2}\.\d{3})/;
        const toSec = (s) => { const p = s.split(':').map(Number); return p.length === 3 ? p[0]*3600 + p[1]*60 + p[2] : p[0]*60 + p[1]; };
        const out = [];
        for (const blk of blocks) {
          const m = re.exec(blk);
          if (!m) continue;
          const start = toSec(m[1]), end = toSec(m[2]);
          if (!(end > start)) continue;
          const text = blk.slice(m.index + m[0].length).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
          if (text) out.push({ start, end, text });
        }
        return out;
      }

      async function calibrateActiveSubtitleNow(opts = null) {
        const cfg = opts || {};
        const allowSwitch = cfg.allowSwitch !== false;
        const autoRun = Boolean(cfg.autoRun);
        const info = state.engineInfo;
        const E = window.macstreamApp && window.macstreamApp.engineUrl;
        const code = el.subtitleTrackSelect.value;
        let entry = state.subtitleTracks.find(t => t.code === code);
        if (!entry || code === 'off') {
          if (!autoRun) showPlayerOsd('💬 Escolhe primeiro uma legenda para sincronizar');
          return;
        }
        if (!E || !info || !info.infoHash) {
          if (!autoRun) showPlayerOsd('💬 Usa −0,5s / +0,5s (teclas G / H) para ajustar neste modo');
          return;
        }

        const myToken = state.subToken;
        if (state._calibAbortCtrl) { try { state._calibAbortCtrl.abort(); } catch (e) { console.warn('[legendas] abort calibração prévia falhou:', e && e.message ? e.message : e); } }
        const calibCtrl = new AbortController();
        state._calibAbortCtrl = calibCtrl;
        const calibSignal = calibCtrl.signal;
        // 2.º clique em Auto na mesma faixa dentro de 45s ativa Ultra-Precisão (Camada 2 Whisper 20s)
        const nowMs = Date.now();
        const ultraPrecision = Boolean(cfg.ultraPrecision || (!autoRun && state._lastAutoSyncCode === entry.code && (nowMs - (state._lastAutoSyncAt || 0)) < 45000));
        let cues = ssParseCues(entry.vtt || '');
        if (cues.length < 8) {
          if (!autoRun) showPlayerOsd('💬 Esta legenda tem poucas linhas para sincronização automática');
          return;
        }

        setSubCalibBadge(ultraPrecision ? '🎯 Ultra-Precisão…' : '🎯 A sincronizar…', 'work');
        if (!autoRun) showPlayerOsd(ultraPrecision ? '🎯 A refinar ao milissegundo (Whisper 20s)…' : '🎯 A procurar a melhor legenda e alinhar com a voz…');

        const langPool = allowSwitch
          ? (state.subtitleTracks || []).filter(t => t.vtt && !t.isEmbedded && t.lang === entry.lang).slice(0, 8)
          : [entry];
        if (!langPool.some(t => t.code === entry.code)) langPool.unshift(entry);

        const markBestAndApply = (targetEntry, newOff, scale, map, mode, tier, engineTag) => {
          const switched = targetEntry.code !== entry.code;
          targetEntry.offset = newOff;
          targetEntry.scale = scale || 1;
          targetEntry.map = map || null;
          targetEntry._autoSynced = true;
          if (switched) {
            el.subtitleTrackSelect.value = targetEntry.code;
            state.subtitleTracks.forEach(t => { if (t.textTrack) t.textTrack.mode = t.code === targetEntry.code ? 'showing' : 'disabled'; });
            enforceSubtitleSelection(targetEntry.code);
          }
          if (!targetEntry.label.includes('★ Melhor')) {
            updateSubtitleOptionLabel(targetEntry.code, `${targetEntry.label.replace(/ ★ Melhor/g, '')} ★ Melhor`);
          }
          state.activeSubCode = targetEntry.code;
          state.activeSubOffset = newOff;
          if (!autoRun) state.activeSubManual = true;
          if (!autoRun) {
            state._lastAutoSyncCode = targetEntry.code;
            state._lastAutoSyncAt = Date.now();
          }
          remountAllSubtitles();

          const prefix = tier === 'medium' ? '~' : '';
          const offTag = mode === 'piecewise'
            ? `${map.length} segmentos`
            : (mode === 'drift' ? `${prefix}${newOff >= 0 ? '+' : ''}${newOff.toFixed(1)}s • FPS` : (newOff !== 0 ? `${prefix}${newOff > 0 ? '+' : ''}${newOff.toFixed(1)}s` : '0,0s'));
          const layerLabel = engineTag === 'whisper' ? 'Whisper 20s' : (engineTag === 'Silero VAD' ? 'Silero VAD' : (engineTag === 'Ref' ? 'Embutida' : (engineTag || 'Áudio')));
          const confLabel = tier === 'high' ? 'Alta' : (tier === 'medium' ? 'Média' : 'OK');
          setSubCalibBadge(`✓ ${layerLabel} · ${offTag} · ${confLabel}`, 'ok');
          showPlayerOsd(switched
            ? `🎯 Melhor legenda (${layerLabel} · ${offTag} · Confiança ${confLabel})`
            : `🎯 Legenda alinhada (${layerLabel} · ${offTag} · Confiança ${confLabel})`);
        };

        try {
          const cur = Math.max(10, Math.floor(pbCur() || 30));
          const dur = pbDur() || 2400;
          let winStart = Math.max(10, Math.min(Math.max(15, dur - 60), cur > 30 ? cur - 15 : 20));
          let winDur = 45;

          // CAMADA 0 (Instantânea, ~5ms): APENAS legenda verdadeiramente embutida no MKV/MP4 (!isForced, >=50 cues) + confiança alta
          const refTrack = (state.subtitleTracks || []).find(t => t.code !== entry.code && t.vtt && !t.isForced && t.isEmbedded);
          if (refTrack && !ultraPrecision) {
            const refCues = ssParseCues(refTrack.vtt, true);
            if (refCues.length >= 50) {
              const picked = ssPickBestCandidate(langPool, refCues, dur, { multiWindow: true, maxOffset: 45, numWindows: 5 });
              if (picked.best && picked.best.tier === 'high') {
                const curRes = picked.results.find(r => r.code === entry.code);
                const useBest = allowSwitch && (!curRes || curRes.tier !== 'high' || (picked.best.code !== entry.code && picked.best.peakRatio >= (curRes.peakRatio || 0) + 0.35));
                const chosenRes = useBest ? picked.best : (curRes && curRes.tier === 'high' ? curRes : picked.best);
                const targetEntry = state.subtitleTracks.find(t => t.code === chosenRes.code) || entry;
                const newOff = Math.abs(chosenRes.offset) >= 0.15 ? chosenRes.offset : 0;
                markBestAndApply(targetEntry, newOff, chosenRes.scale, chosenRes.map, chosenRes.mode, chosenRes.tier, 'Ref');
                return;
              }
              // Se a referência embutida não atingir confiança alta, desce automaticamente para a Camada 1 (Silero VAD)
            }
          }

          // CAMADA 1 (Silero VAD ONNX -> fallback automático FFmpeg silencedetect): extrai voz 1 única vez!
          const cachedTr = (state.tracks && info) ? state.tracks[`${info.infoHash}:${info.fileIdx}`] : null;
          const audioIdx = resolveCalibrationAudioIdx(state.playingContext, cachedTr);
          let usedEngine = 'Áudio';
          const probeWindow = async (s) => {
            try {
              const rv = await fetch(`${E}/vad/${info.infoHash}/${info.fileIdx}?start=${s}&dur=${winDur}&audio=${audioIdx}`);
              if (rv.ok) {
                const dv = await rv.json();
                if (dv && dv.ok && Array.isArray(dv.intervals) && dv.intervals.length >= 3) {
                  usedEngine = dv.engine === 'silero-vad' ? 'Silero VAD' : 'Áudio';
                  return dv.intervals;
                }
              }
            } catch (e) { console.warn('[subtitles] fallback VAD->silencedetect:', e && e.message ? e.message : e); }
            const r = await fetch(`${E}/silencedetect/${info.infoHash}/${info.fileIdx}?start=${s}&dur=${winDur}&audio=${audioIdx}`);
            if (!r.ok) return null;
            const d = await r.json();
            return (d && d.ok && Array.isArray(d.intervals) && d.intervals.length >= 3) ? d.intervals : null;
          };

          const isLiveDownloading = Boolean(
            !ultraPrecision &&
            !(info && info.diskComplete) &&
            !(state.lastTel && (state.lastTel.remuxReady || (state.lastTel.progress || 0) >= 0.90))
          );

          let speechIntervals = await probeWindow(winStart);
          if (!speechIntervals && !isLiveDownloading && dur > winStart + 320) {
            const altStart = Math.min(Math.max(15, dur - winDur - 10), winStart + 240);
            const alt = await probeWindow(altStart);
            if (alt) {
              winStart = altStart;
              speechIntervals = alt;
            }
          }
          if (myToken !== state.subToken) return;
          if (!speechIntervals || speechIntervals.length < 3) {
            setSubCalibBadge('⚠ Pouca fala nesta cena', 'warn');
            if (!autoRun) showPlayerOsd('💬 Pouca fala nesta cena — avança para um diálogo ou usa G / H (±0,5s)');
            return;
          }

          const maxOff = 15;
          let picked = ssPickBestCandidate(langPool, speechIntervals, dur, { multiWindow: false, winStart, winDur, maxOffset: maxOff });
          if (!picked.best && !isLiveDownloading && dur > winStart + 240) {
            const altW = Math.min(Math.max(30, dur - winDur - 10), Math.floor(dur * 0.45));
            const altIntervals = await probeWindow(altW);
            if (myToken !== state.subToken) return;
            if (altIntervals) {
              const altPicked = ssPickBestCandidate(langPool, altIntervals, dur, { multiWindow: false, winStart: altW, winDur, maxOffset: maxOff });
              if (altPicked.best) {
                picked = altPicked;
                winStart = altW;
                speechIntervals = altIntervals;
              }
            }
          }
          if (!picked.best) {
            // Resgate Camada 2 (Whisper 20s): cenas de diálogo contínuo (sitcoms) onde VAD tem pico plano
            try {
              const rescueStart = Math.max(5, Math.min(Math.max(10, dur - 25), cur > 25 ? cur - 5 : winStart));
              const rw0 = await fetch(`${E}/whisper-anchor/${info.infoHash}/${info.fileIdx}?start=${rescueStart}&dur=20&audio=${audioIdx}`);
              if (myToken !== state.subToken) return;
              if (rw0.ok) {
                const dw0 = await rw0.json();
                if (dw0 && dw0.ok && Array.isArray(dw0.segments) && dw0.segments.length >= 2) {
                  let bestRescue = null;
                  for (const cand of langPool) {
                    const ct = ssParseCuesWithText(cand.vtt || '');
                    const rr = ssRefineWithWhisperAnchor(ct, dw0.segments, 0, rescueStart, 20, 6.0);
                    if (rr.ok && (!bestRescue || rr.score > bestRescue.score)) {
                      bestRescue = { cand, offset: rr.offset, score: rr.score };
                    }
                  }
                  if (bestRescue) {
                    const newOff = Math.abs(bestRescue.offset) >= 0.15 ? bestRescue.offset : 0;
                    markBestAndApply(bestRescue.cand, newOff, 1, null, 'constant', 'high', 'whisper');
                    return;
                  }
                }
              }
            } catch (e) { console.warn('[subtitles] reset de faixa falhou:', e && e.message ? e.message : e); }
            entry.offset = 0;
            state.activeSubOffset = 0;
            setSubCalibBadge('⚠ Confiança baixa (0.0s)', 'warn');
            if (!autoRun) showPlayerOsd('⚠ Confiança baixa (mantido 0,0s) — tenta outra legenda ou G / H (±0,5s)');
            return;
          }

          const curRes = picked.results.find(r => r.code === entry.code);
          const useBest = allowSwitch && (!curRes || curRes.tier === 'reject' || (picked.best.code !== entry.code && picked.best.tier === 'high' && picked.best.peakRatio >= (curRes.peakRatio || 0) + 0.35));
          const winner = useBest ? picked.best : (curRes && curRes.tier !== 'reject' ? curRes : picked.best);
          entry = state.subtitleTracks.find(t => t.code === winner.code) || entry;
          cues = ssParseCues(entry.vtt || '');
          let syncRes = { ok: true, offset: winner.offset, score: winner.score, peakRatio: winner.peakRatio };
          const audioTier = winner.tier;

          // Passagem de refinamento fino (±0,30s) contra inícios de fala (exige >=2 alinhamentos fortes para nunca desviar o pico VAD)
          const refineStep = 0.025;
          let bestFineOff = syncRes.offset;
          let bestFineScore = -1e9;
          const fineCues = cues.filter(c => c[1] >= winStart - 50 && c[0] <= winStart + winDur + 50);
          for (let d = syncRes.offset - 0.30; d <= syncRes.offset + 0.301; d += refineStep) {
            let hit = 0;
            for (let i = 0; i < fineCues.length; i++) {
              const a = fineCues[i][0] + d;
              for (let j = 0; j < speechIntervals.length; j++) {
                const sa = speechIntervals[j][0];
                if (sa > a + 1.5) break;
                const diff = Math.abs(a - sa);
                if (diff <= 0.12) hit += (1 - diff / 0.12);
              }
            }
            if (hit > bestFineScore) {
              bestFineScore = hit;
              bestFineOff = +d.toFixed(2);
            }
          }
          if (bestFineScore >= 2.0) syncRes = { ...syncRes, offset: bestFineOff };

          // CAMADA 2 (Micro-Âncora Whisper 20s): dispara se confiança média (<2.2) ou 2.º clique (Ultra-Precisão)
          if (ultraPrecision || syncRes.peakRatio < 2.2) {
            try {
              const anchorStart = Math.max(5, Math.floor(speechIntervals[Math.min(2, speechIntervals.length - 1)][0] - 1));
              const rw = await fetch(`${E}/whisper-anchor/${info.infoHash}/${info.fileIdx}?start=${anchorStart}&dur=20&audio=${audioIdx}`);
              if (myToken !== state.subToken) return;
              if (rw.ok) {
                const dw = await rw.json();
                if (dw && dw.ok && Array.isArray(dw.segments) && dw.segments.length >= 2) {
                  const cuesText = ssParseCuesWithText(entry.vtt || '');
                  const wRef = ssRefineWithWhisperAnchor(cuesText, dw.segments, syncRes.offset, anchorStart, 20);
                  if (wRef.ok) {
                    syncRes = { ...syncRes, offset: wRef.offset };
                    usedEngine = 'whisper';
                  }
                }
              }
            } catch (e) {}
          }

          // Sondagem multi-janela (2ª e 3ª janela) apenas quando o ficheiro já está em disco (evita roubar peças P2P a 75% do vídeo durante o arranque!)
          let appliedScale = 1;
          let appliedMap = null;
          let appliedMode = 'constant';
          if (!isLiveDownloading && dur > 600 && winStart + 360 < dur - winDur - 15) {
            const w2 = Math.min(Math.max(winStart + 300, Math.floor(dur * 0.75)), dur - winDur - 15);
            try {
              const int2 = await probeWindow(w2);
              if (myToken !== state.subToken) return;
              if (int2) {
                const r2 = ssSyncToIntervals(cues, int2, w2, winDur, maxOff);
                if (r2.ok && ssClassifyConfidence(r2.peakRatio, r2.score) !== 'reject' && Math.abs(r2.offset - syncRes.offset) > 0.65) {
                  const t1 = winStart + winDur * 0.5;
                  const t2 = w2 + winDur * 0.5;
                  const estScale = 1 + ((r2.offset - syncRes.offset) / (t2 - t1));
                  const stdRatios = [25 / 23.976, 23.976 / 25, 24 / 23.976, 23.976 / 24];
                  const snapped = stdRatios.find(r => Math.abs(estScale - r) < 0.008);
                  if (snapped) {
                    appliedScale = +snapped.toFixed(5);
                    syncRes = { ...syncRes, offset: +(syncRes.offset - (t1 * (appliedScale - 1))).toFixed(2) };
                    appliedMode = 'drift';
                  } else {
                    const w3 = Math.floor((winStart + w2) * 0.5);
                    const int3 = await probeWindow(w3);
                    if (myToken !== state.subToken) return;
                    if (int3) {
                      const r3 = ssSyncToIntervals(cues, int3, w3, winDur, maxOff);
                      if (r3.ok && ssClassifyConfidence(r3.peakRatio, r3.score) !== 'reject') {
                        const t3 = w3 + winDur * 0.5;
                        const linPred = syncRes.offset + ((r2.offset - syncRes.offset) * (t3 - t1) / (t2 - t1));
                        if (Math.abs(r3.offset - linPred) <= 0.45 && Math.abs(estScale - 1) >= 0.0005) {
                          appliedScale = +estScale.toFixed(5);
                          syncRes = { ...syncRes, offset: +(syncRes.offset - (t1 * (appliedScale - 1))).toFixed(2) };
                          appliedMode = 'drift';
                        } else {
                          const segs = [{ t: 0, d: syncRes.offset }];
                          if (Math.abs(r3.offset - syncRes.offset) > 0.6) segs.push({ t: Math.round((t1 + t3) * 0.5), d: r3.offset });
                          if (Math.abs(r2.offset - segs[segs.length - 1].d) > 0.6) segs.push({ t: Math.round((t3 + t2) * 0.5), d: r2.offset });
                          if (segs.length >= 2) {
                            appliedMap = segs;
                            appliedMode = 'piecewise';
                          }
                        }
                      }
                    }
                  }
                }
              }
            } catch (e) {}
          }

          const newOff = Math.abs(syncRes.offset) >= 0.15 ? syncRes.offset : 0;
          markBestAndApply(entry, newOff, appliedScale, appliedMap, appliedMode, audioTier, usedEngine);
        } catch (e) {
          setSubCalibBadge('');
          if (!autoRun) showPlayerOsd('💬 Falha ao analisar áudio — usa G / H (±0,5s)');
        }
      }

      // Carrega as legendas exatamente como o Stremio Desktop (opensubtitles-v3.strem.io + /opensubs REST):
      // 1) Ficheiros .srt dentro do torrent
      // 2) Add-on oficial opensubtitles-v3.strem.io (preservando a ordem exata do Stremio e m===h)
      // 3) API REST direta /opensubs no engine.js (que enriquece SubFileName/MovieReleaseName e MatchedBy=moviehash)
      async function loadOnlineSubtitles(ctx, extra) {
        const { item, season, episode, episodeTitle } = ctx;
        if (!item || !item.imdbId || !item.imdbId.startsWith('tt')) return;
        const engineMode = Boolean(window.macstreamApp && ctx.stream && !ctx.stream.directUrl);
        if (!extra && engineMode) return;
        clearSubtitleTracks();
        const myToken = state.subToken;
        const sNum = item.type === 'series' ? (Number(season) || 1) : null;
        const eNum = item.type === 'series' ? (Number(episode) || 1) : null;
        const vid = item.type === 'series' ? `${item.imdbId}:${sNum}:${eNum}` : item.imdbId;
        const langNames = { por: 'Português (PT)', pob: 'Português (BR)', eng: 'English' };
        const E = window.macstreamApp && window.macstreamApp.engineUrl;
        const info = state.engineInfo;

        if (!state.isOffline && item.type === 'series' && (!state.episodesCache[item.imdbId] || !state.episodesCache[item.imdbId][sNum])) {
          try { await getSeriesEpisodesMap(item); } catch (e) { console.warn('[legendas] getSeriesEpisodesMap falhou:', e && e.message ? e.message : e); }
          if (myToken !== state.subToken) return;
        }
        const epMap = item.type === 'series' ? (state.episodesCache[item.imdbId] || (state.cwMaps && state.cwMaps[item.imdbId])) : null;
        const seasonEpList = (epMap && Array.isArray(epMap[sNum])) ? epMap[sNum] : [];
        let resolvedEpTitle = episodeTitle || '';
        if (item.type === 'series' && !resolvedEpTitle && seasonEpList.length) {
          const epFound = seasonEpList.find(ep => Number(ep.episode) === eNum);
          if (epFound && epFound.title) resolvedEpTitle = epFound.title;
        }

        const refName = (extra && extra.filename) || (info && info.name) || (ctx.stream && (ctx.stream.filename || ctx.stream.title)) || '';
        const epMapping = item.type === 'series'
          ? ssResolveEpisodeMapping(seasonEpList, sNum, eNum, resolvedEpTitle, refName)
          : null;
        const openSubsEp = epMapping ? epMapping.dvdEp : eNum;
        const allowedEps = epMapping ? epMapping.allowedEps : (eNum ? [eNum] : []);
        const cleanBaseTitle = epMapping ? epMapping.baseTitle : resolvedEpTitle;
        const otherBaseTitles = epMapping ? epMapping.otherBaseTitles : [];

        // Atualiza o cabeçalho do player quando estamos num episódio duplo fundido (ex: S04E01-E02 — Fun Run)
        if (epMapping && epMapping.isMergedPair && el.playerTitle) {
          const p0 = pad2(epMapping.pairEps[0]);
          const p1 = pad2(epMapping.pairEps[epMapping.pairEps.length - 1]);
          el.playerTitle.textContent = `${item.title} • S${pad2(sNum)}E${p0}-E${p1} — ${epMapping.baseTitle}`;
        }

        const cands = [];

        // 1. Ficheiros .srt/.vtt dentro da pasta do próprio torrent (já cortados para aquela release!)
        if (E && info && extra && Array.isArray(extra.externalSubs) && extra.externalSubs.length) {
          for (const es of extra.externalSubs.slice(0, 6)) {
            if (item.type === 'series') {
              const nameCheck = ssInspectEpisode('', es.name, sNum, openSubsEp, cleanBaseTitle, otherBaseTitles, allowedEps);
              if (nameCheck.wrongEpisode) continue;
            }
            try {
              const r = await fetch(`${E}/extsub/${info.infoHash}/${es.fileIdx}`);
              if (r.ok && myToken === state.subToken) {
                const raw = decodeSubtitleBuffer(await r.arrayBuffer());
                const vtt = /^\s*WEBVTT/.test(raw) ? raw : convertSrtToVtt(raw);
                const cues = ssParseCues(vtt);
                if (cues.length >= 5) {
                  const sc = ssScoreSubtitle(raw, es.name, refName, true, sNum, openSubsEp, cleanBaseTitle, otherBaseTitles, cues, 0, false, 0, allowedEps);
                  if (sc.wrongEpisode) continue;
                  const code = `tor-${es.fileIdx}`;
                  const shortName = es.name.split('/').pop().replace(/\.(srt|vtt)$/i, '').slice(-28);
                  const isPt = /por|portug|pt[-_.]?(?:pt|br)|pob/i.test(es.name);
                  const trLang = isPt ? 'por' : 'eng';
                  const label = `🧲 Torrent: ${shortName}`;
                  appendSubtitleTrack(label, code, vtt, trLang, { fromTorrentFolder: true });
                  cands.push({ code, lang: trLang, vtt, label, cues, relScore: sc.totalScore + 120, fromFileMatch: true, fromHashMatch: false, fromTorrentFolder: true, wrongEpisode: false });
                }
              }
            } catch (e) {}
          }
        }

        if (state.isOffline) {
          state.lastSubCands = cands;
          return;
        }

        // 2. Obtém o videoHash OSDB de 64 bits (do behaviorHints do stream, da cache em disco ou do endpoint /videohash)
        let vHash = (extra && extra.videoHash) || (info && info.videoHash) || (ctx.stream && ctx.stream.videoHash) || null;
        if (!vHash && E && info && info.infoHash && Number.isInteger(info.fileIdx)) {
          try {
            const hr = await fetch(`${E}/videohash/${info.infoHash}/${info.fileIdx}?timeout=900`);
            if (hr.ok) {
              const hd = await hr.json();
              if (hd && hd.ok && hd.videoHash) {
                vHash = hd.videoHash;
                info.videoHash = vHash;
              }
            }
          } catch (e) {}
          if (myToken !== state.subToken) return;
        }

        const vSize = (extra && extra.size) || (info && info.length) || (ctx.stream && ctx.stream.videoSize) || 0;
        const cleanFileName = (extra && extra.filename) || (info && info.name) || (ctx.stream && ctx.stream.filename) || '';
        const buildStremioPath = (hashVal, sizeVal, nameVal) => {
          const params = [];
          if (hashVal) params.push(`videoHash=${encodeURIComponent(hashVal)}`);
          if (hashVal && sizeVal > 0) params.push(`videoSize=${encodeURIComponent(String(sizeVal))}`);
          if (nameVal) {
            const fnCheck = item.type === 'series' ? ssInspectEpisode('', nameVal, sNum, openSubsEp, cleanBaseTitle, [], allowedEps) : { wrongEpisode: false };
            if (!fnCheck.wrongEpisode) params.push(`filename=${encodeURIComponent(nameVal)}`);
          }
          return params.length ? `/${params.join('&')}` : '';
        };
        const stremioQueryPath = buildStremioPath(vHash, vSize, cleanFileName);

        try {
          // Usa openSubsEp (numeração colapsada IMDb/DVD quando existem episódios duplos Parte 1 + Parte 2!)
          const openSubsVid = item.type === 'series' ? `${item.imdbId}:${sNum}:${openSubsEp}` : item.imdbId;
          const base = `${OPENSUBS_URL}/subtitles/${item.type}/${openSubsVid}`;
          const getStremioList = async (p) => {
            try { const r = await fetch(`${base}${p}.json`); if (!r.ok) return []; const d = await r.json(); return Array.isArray(d.subtitles) ? d.subtitles : []; } catch (e) { return []; }
          };
          const getDirectRestList = async (hashVal) => {
            if (!E) return [];
            try {
              const q = new URLSearchParams({ imdbId: item.imdbId });
              if (sNum) q.set('season', String(sNum));
              if (openSubsEp) q.set('episode', String(openSubsEp));
              if (allowedEps && allowedEps.length > 1) q.set('altEpisodes', allowedEps.join(','));
              if (hashVal) q.set('videoHash', hashVal);
              if (vSize) q.set('videoSize', String(vSize));
              const r = await fetch(`${E}/opensubs?${q.toString()}`);
              if (!r.ok) return [];
              const d = await r.json();
              return (d && d.ok && Array.isArray(d.subtitles)) ? d.subtitles : [];
            } catch (e) { return []; }
          };

          const getSubdlList = async () => {
            if (!E || !state.subdlApiKey) return [];
            try {
              const q = new URLSearchParams({ imdbId: item.imdbId });
              if (sNum) q.set('season', String(sNum));
              if (openSubsEp) q.set('episode', String(openSubsEp));
              const r = await fetch(`${E}/subdl?${q.toString()}`, { headers: { 'X-SubDL-Key': state.subdlApiKey } });
              if (!r.ok) return [];
              const d = await r.json();
              return (d && d.ok && Array.isArray(d.subtitles)) ? d.subtitles : [];
            } catch (e) { return []; }
          };

          const [stremioWithParams, directRest, stremioPlain, subdlList] = await Promise.all([
            stremioQueryPath ? getStremioList(stremioQueryPath) : Promise.resolve([]),
            getDirectRestList(vHash),
            getStremioList(''),
            getSubdlList()
          ]);
          if (myToken !== state.subToken) return;

          // Mapeia metadados da API REST por ID para enriquecer os itens do opensubtitles-v3.strem.io sem alterar a ordem oficial do Stremio!
          const restById = new Map();
          directRest.forEach(s => {
            if (s && s.id) restById.set(String(s.id), s);
          });

          const mergedSubs = [];
          const seenIds = new Set();
          const addSubItem = (s, isFromRest) => {
            if (!s || !s.url) return;
            const idKey = String(s.id || s.url);
            if (seenIds.has(idKey)) return;
            seenIds.add(idKey);
            const restMeta = !isFromRest ? restById.get(idKey) : s;
            const subFileName = (restMeta && restMeta.SubFileName) || s.SubFileName || '';
            const movieReleaseName = (restMeta && restMeta.MovieReleaseName) || s.MovieReleaseName || '';
            const isExactHash = isFromRest
              ? (s.MatchedBy === 'moviehash' || Boolean(vHash && s.MovieHash === vHash))
              : (Boolean(vHash && s.m === 'h') || Boolean(restMeta && (restMeta.MatchedBy === 'moviehash' || (vHash && restMeta.MovieHash === vHash))));
            const isSubBad = Boolean((restMeta && restMeta.SubBad) || s.SubBad);
            if (isSubBad) return;
            const subRating = (restMeta && typeof restMeta.SubRating === 'number') ? restMeta.SubRating : (parseFloat(s.SubRating || '0') || 0);
            const isFileSuggested = isExactHash || Boolean(subFileName || movieReleaseName);
            mergedSubs.push({
              id: idKey,
              lang: normSubLang(s.lang),
              url: s.url,
              metaName: [subFileName, movieReleaseName].filter(Boolean).join(' '),
              fromHashMatch: isExactHash,
              fromFileMatch: isFileSuggested,
              subRating,
              subBad: isSubBad,
              hearingImpaired: Boolean(s.SubHearingImpaired || (restMeta && restMeta.SubHearingImpaired))
            });
          };

          // Prioriza a lista oficial do opensubtitles-v3.strem.io (na ordem exata do Stremio Desktop!) seguida da REST direta
          stremioWithParams.forEach(s => addSubItem(s, false));
          directRest.forEach(s => addSubItem(s, true));
          subdlList.forEach(s => addSubItem(s, true));
          stremioPlain.forEach(s => addSubItem(s, false));

          const chosen = [];
          [['por', 10], ['pob', 6], ['eng', 4]].forEach(([lang, n]) => {
            mergedSubs.filter(s => s.lang === lang).slice(0, n).forEach((s, langIdx) => chosen.push({ ...s, langOrderIdx: langIdx }));
          });

          const texts = await Promise.all(chosen.map(async c => {
            try { const r = await fetch(c.url); return r.ok ? decodeSubtitleBuffer(await r.arrayBuffer()) : null; } catch (e) { return null; }
          }));
          if (myToken !== state.subToken) return;

          const sp0 = getSubPref() || {};
          const wantLang = sp0.lang && sp0.lang !== 'off' ? sp0.lang : 'por';
          // Usa apenas a duração real sondada do ficheiro de vídeo (nunca uma estimativa genérica de 22m do catálogo!)
          const probedDur = (state.compat && state.compat.duration > 300)
            ? state.compat.duration
            : ((el.cineVideoPlayer && isFinite(el.cineVideoPlayer.duration) && el.cineVideoPlayer.duration > 300)
              ? el.cineVideoPlayer.duration
              : (state.engineTrackDuration > 300 ? state.engineTrackDuration : 0));

          const rawScored = [];
          chosen.forEach((c, i) => {
            const text = texts[i];
            if (!text) return;
            const vtt = /^\s*WEBVTT/.test(text) ? text : convertSrtToVtt(text);
            const cues = ssParseCues(vtt);
            if (cues.length < 3) return;
            const sc = ssScoreSubtitle(text, c.metaName, refName, c.fromFileMatch, sNum, openSubsEp, cleanBaseTitle, otherBaseTitles, cues, probedDur, c.fromHashMatch, c.langOrderIdx || 0, allowedEps, { subRating: c.subRating, subBad: c.subBad });
            rawScored.push({
              id: c.id,
              lang: c.lang,
              vtt,
              cues,
              releaseTag: sc.releaseTag,
              fromFileMatch: c.fromFileMatch && !sc.wrongEpisode,
              fromHashMatch: Boolean(c.fromHashMatch && !sc.wrongEpisode && sc.hashTrusted),
              wrongEpisode: sc.wrongEpisode,
              exactEpMatch: sc.exactEpMatch,
              relScore: sc.totalScore
            });
          });

          const validScored = rawScored.filter(x => !x.wrongEpisode);
          const finalPool = validScored.length > 0 ? validScored : rawScored;
          // Validação cruzada rápida com legenda embutida completa (>=50 cues, não-forced — evita armadilha ffsubsync #238)
          const embRef = (state.subtitleTracks || []).find(t => t.isEmbedded && !t.isForced && t.vtt);
          if (embRef && finalPool.length > 0) {
            const refCues = ssParseCues(embRef.vtt, true);
            if (refCues.length >= 50) {
              const wStart = Math.max(30, Math.floor((probedDur || 1200) * 0.35));
              finalPool.forEach(itemSub => {
                const xRes = ssSyncToIntervals(itemSub.cues, refCues, wStart, 90, 12);
                if (xRes.ok && xRes.score >= 2.0) {
                  itemSub.relScore += 45;
                } else if (xRes.sufficientData && xRes.score <= 0.5) {
                  if (itemSub.fromHashMatch) {
                    // Hash envenenado (não coincide com o diálogo real da faixa embutida!)
                    itemSub.fromHashMatch = false;
                    itemSub.relScore -= 460;
                  } else {
                    itemSub.relScore -= 60;
                  }
                }
              });
            }
          }
          finalPool.sort((a, b) => b.relScore - a.relScore);

          const counts = {};
          finalPool.forEach(itemSub => {
            counts[itemSub.lang] = (counts[itemSub.lang] || 0) + 1;
            const idx = counts[itemSub.lang];
            const code = `${itemSub.lang}-${idx}`;
            const tagSuffix = itemSub.fromHashMatch
              ? ' ★ [Hash Exato]'
              : (itemSub.releaseTag ? ` [${itemSub.releaseTag}]` : ((idx === 1 && itemSub.exactEpMatch) ? ' ★' : ''));
            const label = `${langNames[itemSub.lang] || itemSub.lang.toUpperCase()}${idx > 1 ? ' #' + idx : ''}${tagSuffix}`;
            appendSubtitleTrack(label, code, itemSub.vtt, itemSub.lang, { fromHashMatch: itemSub.fromHashMatch });
            cands.push({
              id: itemSub.id,
              code,
              lang: itemSub.lang,
              vtt: itemSub.vtt,
              label,
              cues: itemSub.cues,
              relScore: itemSub.relScore,
              fromFileMatch: itemSub.fromFileMatch,
              fromHashMatch: itemSub.fromHashMatch,
              wrongEpisode: itemSub.wrongEpisode
            });
          });

          state.lastSubCands = cands;

          // Ativa imediatamente a legenda #1 a 0,0s (exatamente como o Stremio Desktop, sem offsets antigos!)
          if (sp0.lang !== 'off' && el.subtitleTrackSelect.value === 'off' && cands.length > 0) {
            const langOrder = wantLang === 'por' ? ['por', 'pob', 'eng'] : (wantLang === 'pob' ? ['pob', 'por', 'eng'] : [wantLang, 'por', 'pob', 'eng']);
            let initialPick = null;
            for (const lg of langOrder) {
              const pool = cands.filter(c => c.lang === lg && !c.wrongEpisode).sort((a, b) => b.relScore - a.relScore);
              if (pool.length) { initialPick = pool[0]; break; }
            }
            if (!initialPick) initialPick = cands[0];
            if (initialPick) {
              el.subtitleTrackSelect.value = initialPick.code;
              applySelectedSubtitleTrack(initialPick.code, true);
              if (initialPick.fromHashMatch) {
                setSubCalibBadge('✓ Hash Exato', 'ok');
              } else if (initialPick.fromTorrentFolder) {
                setSubCalibBadge('✓ Legenda do Torrent', 'ok');
              } else {
                setSubCalibBadge('');
              }
              if (lsGet('macstream_sub_autosync', false) === true && !state.activeSubManual && E && info && info.infoHash) {
                const triggerAutoWhenPlaying = () => {
                  if (myToken !== state.subToken || state.activeSubManual) return;
                  const v = el.cineVideoPlayer;
                  const sig = typeof getMediaAbortSignal === 'function' ? getMediaAbortSignal() : undefined;
                  const runAuto = () => {
                    const sched = typeof schedulePlaybackTimer === 'function' ? schedulePlaybackTimer : setTimeout;
                    sched(() => {
                      if (myToken === state.subToken && !state.activeSubManual) {
                        calibrateActiveSubtitleNow({ autoRun: true, allowSwitch: false });
                      }
                    }, 2500);
                  };
                  if (v && !v.paused && v.readyState >= 3) {
                    runAuto();
                  } else if (v) {
                    v.addEventListener('playing', runAuto, sig ? { once: true, signal: sig } : { once: true });
                  }
                };
                triggerAutoWhenPlaying();
              }
            }
          }

          // 3. Em P2P ao vivo, se a última peça de 64 KB ainda não tinha chegado aos 2.2s, verifica aos 5,5s se o videoHash ficou disponível!
          if (state.subLateHashTimer) { clearTimeout(state.subLateHashTimer); state.subLateHashTimer = null; }
          if (!vHash && E && info && info.infoHash && Number.isInteger(info.fileIdx)) {
            state.subLateHashTimer = setTimeout(async () => {
              state.subLateHashTimer = null;
              if (myToken !== state.subToken || state.activeSubManual || (sp0 && sp0.lang === 'off')) return;
              const curActive = state.subtitleTracks.find(t => t.code === el.subtitleTrackSelect.value);
              if (curActive && (curActive.fromHashMatch || curActive.isEmbedded)) return;
              try {
                const hr2 = await fetch(`${E}/videohash/${info.infoHash}/${info.fileIdx}?timeout=3500`);
                if (!hr2.ok || myToken !== state.subToken || state.activeSubManual) return;
                const hd2 = await hr2.json();
                if (!hd2 || !hd2.ok || !hd2.videoHash) return;
                const lateHash = hd2.videoHash;
                info.videoHash = lateHash;
                const [lateStremio, lateRest] = await Promise.all([
                  getStremioList(buildStremioPath(lateHash, vSize, cleanFileName)),
                  getDirectRestList(lateHash)
                ]);
                if (myToken !== state.subToken || state.activeSubManual) return;
                const lateRestById = new Map();
                lateRest.forEach(s => { if (s && s.id) lateRestById.set(String(s.id), s); });
                const lateDur = (state.compat && state.compat.duration > 300)
                  ? state.compat.duration
                  : ((el.cineVideoPlayer && isFinite(el.cineVideoPlayer.duration) && el.cineVideoPlayer.duration > 300)
                    ? el.cineVideoPlayer.duration
                    : (state.engineTrackDuration > 300 ? state.engineTrackDuration : 0));
                const lateEmbRef = (state.subtitleTracks || []).find(t => t.isEmbedded && !t.isForced && t.vtt);
                const lateEmbCues = lateEmbRef ? ssParseCues(lateEmbRef.vtt, true) : [];
                const langOrder = wantLang === 'por' ? ['por', 'pob'] : (wantLang === 'pob' ? ['pob', 'por'] : [wantLang, 'por', 'pob']);
                for (const lg of langOrder) {
                  const hashSub = lateRest.find(s => !s.SubBad && normSubLang(s.lang) === lg && (s.MatchedBy === 'moviehash' || s.MovieHash === lateHash))
                    || lateStremio.find(s => normSubLang(s.lang) === lg && s.m === 'h');
                  if (hashSub && hashSub.url) {
                    const rMeta = lateRestById.get(String(hashSub.id || '')) || hashSub;
                    if (rMeta && rMeta.SubBad) continue;
                    const lateMetaName = [(rMeta && rMeta.SubFileName) || '', (rMeta && rMeta.MovieReleaseName) || ''].filter(Boolean).join(' ');
                    const rSub = await fetch(hashSub.url);
                    if (!rSub.ok || myToken !== state.subToken || state.activeSubManual) return;
                    const rawSub = decodeSubtitleBuffer(await rSub.arrayBuffer());
                    const vttSub = /^\s*WEBVTT/.test(rawSub) ? rawSub : convertSrtToVtt(rawSub);
                    const cuesSub = ssParseCues(vttSub);
                    if (cuesSub.length < 10) continue;
                    const lateSc = ssScoreSubtitle(rawSub, lateMetaName, refName, true, sNum, openSubsEp, cleanBaseTitle, otherBaseTitles, cuesSub, lateDur, true, 0, allowedEps, { subRating: parseFloat((rMeta && rMeta.SubRating) || '0') || 0, subBad: Boolean(rMeta && rMeta.SubBad) });
                    if (lateSc.wrongEpisode || !lateSc.hashTrusted) continue;
                    if (lateEmbCues.length >= 50) {
                      const lwStart = Math.max(30, Math.floor((lateDur || 1200) * 0.35));
                      const lxRes = ssSyncToIntervals(cuesSub, lateEmbCues, lwStart, 90, 12);
                      if (lxRes.sufficientData && lxRes.score <= 0.5) continue;
                    }
                    const code = `${lg}-hash`;
                    const label = `${langNames[lg] || lg.toUpperCase()} ★ [Hash Exato]`;
                    appendSubtitleTrack(label, code, vttSub, lg, { fromHashMatch: true });
                    el.subtitleTrackSelect.value = code;
                    applySelectedSubtitleTrack(code, true);
                    setSubCalibBadge('✓ Hash Exato', 'ok');
                    break;
                  }
                }
              } catch (e) {}
            }, 5500);
          }
        } catch (e) { try { console.error('[legendas]', e); } catch (x) {} }
      }

      // =======================================================================
