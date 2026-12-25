'use strict';

// Motor puro de sincronização, scoring e alinhamento de legendas (extraído de subtitles.js)
      // @ss-begin
      const SS_STEP = 0.05; // 50ms bin (ffsubsync & plezy#2780)

      function ssParseCues(text, filterNonSpeech = true) {
        const rawAll = [];
        const speechOnly = [];
        const normTxt = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        const blocks = normTxt.split(/\n{2,}/);
        const timeRe = /(?:(\d+):(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(\d+):(\d{2}):(\d{2})[.,](\d{3})|(?:^|\n)(\d{1,2}):(\d{2})[.,](\d{3})\s*-->\s*(\d{1,2}):(\d{2})[.,](\d{3}))/;
        const creditRe = /\b(traducao|tradução|traduzido\s+por|sincronizacao|sincronização|sincronizado\s+por|legendas?\s+por|subtitles?\s+by|synced\s+by|resync\s+by|opensubtitles|addic7ed|subscene|subdivx|www\.|https?:\/\/|\.com\b|\.org\b|\.net\b|vip\s+member|apoie-nos)\b/i;

        for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
          const blk = blocks[bIdx];
          const m = timeRe.exec(blk);
          if (!m) continue;
          const a = m[1] !== undefined
            ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 1000
            : (+m[9]) * 60 + (+m[10]) + (+m[11]) / 1000;
          const b = m[1] !== undefined
            ? (+m[5]) * 3600 + (+m[6]) * 60 + (+m[7]) + (+m[8]) / 1000
            : (+m[12]) * 60 + (+m[13]) + (+m[14]) / 1000;
          if (!(b > a)) continue;
          rawAll.push([a, b]);

          if (!filterNonSpeech) continue;
          const dur = b - a;
          if (dur < 0.14 || dur > 14.5) continue;

          const body = blk.slice(m.index + m[0].length).replace(/<[^>]*>/g, ' ').replace(/\{\\[^}]*\}/g, ' ').trim();
          if (!body) continue;
          if (/[♪♫♬]/.test(body) || /^\s*#.*#\s*$/m.test(body)) continue;
          if (creditRe.test(body)) continue;

          const cleaned = body
            .replace(/\[[^\]]*\]/g, ' ')
            .replace(/\([^\)]*\)/g, ' ')
            .replace(/\{[^\}]*\}/g, ' ')
            .replace(/^[A-ZÀ-Ý0-9 _-]{2,20}:\s*/gm, ' ')
            .trim();
          if (!/[a-zA-ZÀ-ÿ0-9]/.test(cleaned)) continue;
          speechOnly.push([a, b]);
        }

        if (!filterNonSpeech) return rawAll;
        return speechOnly.length > 0 ? speechOnly : rawAll;
      }

      // Extrai o título base e a parte (1 ou 2) de episódios divididos no catálogo (ex: "Fun Run (1)" -> { baseTitle: "Fun Run", part: 1 })
      function ssParseSplitEpisodeTitle(title) {
        const raw = String(title || '').trim();
        const m = /^(.*?)(?:\s*[-–—:,]?\s*(?:\(\s*([12])\s*\)|\b(?:part|parte|pt\.?)\s*([12]|i{1,2})\b))\s*$/i.exec(raw);
        if (!m) return { baseTitle: raw, part: null };
        const pStr = (m[2] || m[3] || '').toLowerCase();
        const part = (pStr === '1' || pStr === 'i') ? 1 : ((pStr === '2' || pStr === 'ii') ? 2 : null);
        return { baseTitle: m[1].trim() || raw, part };
      }

      // Resolve automaticamente a diferença de numeração entre o catálogo TVDB/Cinemeta (que divide episódios de 40m em Parte 1 e Parte 2,
      // ex: The Office S04 com 19 episódios onde E01=E02 "Fun Run", E03=E04 "Dunder Mifflin Infinity", E05=E06 "Launch Party", E07=E08 "Money", E18=E19 "Goodbye, Toby")
      // e a numeração IMDb / BluRay / OpenSubtitles (onde cada episódio duplo de 40m conta como 1 único episódio: 1..14)!
      function ssResolveEpisodeMapping(epList, season, episode, episodeTitle, refFileName) {
        const sTarget = Number(season) || 1;
        const eTarget = Number(episode) || 1;
        const norm = (str) => String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
        const list = Array.isArray(epList) ? [...epList].sort((a, b) => Number(a.episode) - Number(b.episode)) : [];

        const units = [];
        for (let i = 0; i < list.length; i++) {
          const cur = list[i];
          const nxt = list[i + 1];
          const p1 = ssParseSplitEpisodeTitle(cur.title);
          const p2 = nxt ? ssParseSplitEpisodeTitle(nxt.title) : null;
          const sameAirDate = !cur.released || !nxt || !nxt.released || cur.released === nxt.released;
          if (p1.part === 1 && p2 && p2.part === 2 && norm(p1.baseTitle) && norm(p1.baseTitle) === norm(p2.baseTitle) && sameAirDate) {
            units.push({
              dvdEp: units.length + 1,
              pairEps: [Number(cur.episode), Number(nxt.episode)],
              baseTitle: p1.baseTitle,
              normTitle: norm(p1.baseTitle)
            });
            i++; // salta a Parte 2 já fundida neste episódio duplo de 40m
          } else {
            units.push({
              dvdEp: units.length + 1,
              pairEps: [Number(cur.episode)],
              baseTitle: p1.baseTitle || cur.title || `Episódio ${cur.episode}`,
              normTitle: norm(p1.baseTitle || cur.title || '')
            });
          }
        }

        // Verifica também se o próprio nome do ficheiro de vídeo tem código multi-episódio explícito (ex: S04E01E02 ou S04E03-E04)
        const fileMultiEps = [];
        const reMulti = /\bs0*(\d{1,2})[._\s-]*e0*(\d{1,3})(?:[._\s-]*(?:e|ep)0*(\d{1,3})|\s*-\s*0*(\d{1,3}))\b/gi;
        let mm;
        while ((mm = reMulti.exec(String(refFileName || '')))) {
          if (parseInt(mm[1], 10) === sTarget) {
            const a = parseInt(mm[2], 10);
            const b = parseInt(mm[3] || mm[4], 10);
            if (a > 0 && b >= a && b - a <= 3) {
              for (let k = a; k <= b; k++) fileMultiEps.push(k);
            }
          }
        }

        const matchedUnit = units.find(u => u.pairEps.includes(eTarget));
        if (!matchedUnit) {
          const fallbackParsed = ssParseSplitEpisodeTitle(episodeTitle);
          const allowed = Array.from(new Set([eTarget, ...fileMultiEps]));
          return {
            dvdEp: eTarget,
            primaryTvdbEp: allowed[0] || eTarget,
            pairEps: allowed,
            allowedEps: allowed,
            isMergedPair: allowed.length > 1,
            isSecondHalf: allowed.length > 1 && eTarget === allowed[1],
            hasSeasonShift: false,
            baseTitle: fallbackParsed.baseTitle || episodeTitle || '',
            otherBaseTitles: []
          };
        }

        const pairEps = Array.from(new Set([...matchedUnit.pairEps, ...fileMultiEps])).sort((a, b) => a - b);
        const normRefName = norm(String(refFileName || ''));
        const titleMatchedUnit = normRefName
          ? units.find(u => u.normTitle && u.normTitle.length >= 6 && normRefName.includes(u.normTitle))
          : null;
        const hasExplicitSingleCode = matchedUnit.pairEps.length === 1 && fileMultiEps.length === 0 &&
          new RegExp(`\\bS0*${sTarget}[._\\s-]*E0*${eTarget}\\b`, 'i').test(String(refFileName || ''));
        const dvdEp = (titleMatchedUnit && titleMatchedUnit !== matchedUnit)
          ? titleMatchedUnit.dvdEp
          : (hasExplicitSingleCode ? eTarget : matchedUnit.dvdEp);
        const primaryTvdbEp = pairEps[0];
        const hasSeasonShift = Boolean(dvdEp !== eTarget || pairEps.length > 1 || units.some(u => u.pairEps.length > 1));
        const allowedEps = Array.from(new Set([
          dvdEp,
          ...pairEps,
          ...(titleMatchedUnit ? [titleMatchedUnit.dvdEp, ...titleMatchedUnit.pairEps] : [])
        ]));
        const otherBaseTitles = units
          .filter(u => u !== matchedUnit && u.normTitle && u.normTitle.length >= 4 && u.normTitle !== matchedUnit.normTitle)
          .map(u => u.baseTitle);

        return {
          dvdEp,
          primaryTvdbEp,
          pairEps,
          allowedEps,
          isMergedPair: matchedUnit.pairEps.length > 1,
          isSecondHalf: matchedUnit.pairEps.length > 1 && eTarget === matchedUnit.pairEps[1],
          hasSeasonShift,
          baseTitle: matchedUnit.baseTitle,
          otherBaseTitles
        };
      }

      // Deteta se o nome do ficheiro ou linha de créditos pertence a outro episódio (suportando episódios duplos S04E01E02 e mapeamento DVD/TVDB)
      // IMPORTANTE: Nunca procura títulos de outros episódios no meio das falas do diálogo (apenas no nome do ficheiro subMetaName)!
      function ssInspectEpisode(subText, subMetaName, season, episode, episodeTitle, otherEpTitles, allowedEpsArg) {
        const sTarget = Number(season);
        const eTarget = Number(episode);
        if (!Number.isInteger(sTarget) || !Number.isInteger(eTarget) || sTarget < 1 || eTarget < 1) {
          return { wrongEpisode: false, exactEpMatch: false, epTitleMatch: false, scoreDelta: 0 };
        }
        const allowedSet = new Set(
          Array.isArray(allowedEpsArg) && allowedEpsArg.length
            ? allowedEpsArg.map(Number).filter(n => Number.isInteger(n) && n > 0)
            : [eTarget]
        );
        const norm = (str) => String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const metaNorm = norm(String(subMetaName || ''));
        const shortCredits = norm(String(subText || '').slice(0, 280) + ' \n ' + String(subText || '').slice(-280))
          .replace(/\d+:\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d+:\d{2}:\d{2}[.,]\d{3}/g, ' ');
        const combined = metaNorm + ' \n ' + shortCredits;

        let exactEpMatch = false;
        let conflictingExplicit = false;

        // Suporta códigos simples e duplos: S04E01, S04E01E02, S04E01-E02, S04E01-02, 4x01-02
        const reSE = /\bs0*(\d{1,2})[._\s-]*e0*(\d{1,3})(?:(?:[._\s-]*(?:e|ep)0*(\d{1,3})|\s*-\s*0*(\d{1,3}))(?:[._\s-]*(?:e|ep)0*(\d{1,3}))?)?\b/gi;
        let m;
        while ((m = reSE.exec(combined))) {
          const s = parseInt(m[1], 10);
          const epsFound = [parseInt(m[2], 10)];
          const e2Str = m[3] || m[4];
          if (e2Str) {
            const e2 = parseInt(e2Str, 10);
            if (e2 >= epsFound[0] && e2 - epsFound[0] <= 4) {
              for (let k = epsFound[0] + 1; k <= e2; k++) epsFound.push(k);
            } else if (e2 > 0) epsFound.push(e2);
          }
          if (m[5]) epsFound.push(parseInt(m[5], 10));
          if (s === sTarget && epsFound.some(e => allowedSet.has(e))) exactEpMatch = true;
          else if (s > 0 && epsFound[0] > 0) conflictingExplicit = true;
        }

        const reX = /\b0*(\d{1,2})x0*(\d{2,3})(?:[._\s-]*(?:x)?0*(\d{2,3}))?\b/gi;
        while ((m = reX.exec(combined))) {
          const s = parseInt(m[1], 10);
          const epsFound = [parseInt(m[2], 10)];
          if (m[3]) epsFound.push(parseInt(m[3], 10));
          if (s === sTarget && epsFound.some(e => allowedSet.has(e))) exactEpMatch = true;
          else if (s > 0 && epsFound[0] > 0) conflictingExplicit = true;
        }

        const reVerbose = /\b(?:season|temporada)\s*0*(\d{1,2})[\s,.:;-]*(?:episode|episodio|ep\.? )\s*0*(\d{1,3})\b/gi;
        while ((m = reVerbose.exec(combined))) {
          const s = parseInt(m[1], 10);
          const e = parseInt(m[2], 10);
          if (s === sTarget && allowedSet.has(e)) exactEpMatch = true;
          else if (s > 0 && e > 0) conflictingExplicit = true;
        }

        let conflictingStandalone = false;
        if (metaNorm && !exactEpMatch && !conflictingExplicit) {
          const reStandalone = /\b(?:episode|episodio|ep\.?)\s*0*(\d{1,3})\b/gi;
          let ms;
          while ((ms = reStandalone.exec(metaNorm))) {
            const e = parseInt(ms[1], 10);
            if (allowedSet.has(e)) exactEpMatch = true;
            else if (e > 0 && e < 200) conflictingStandalone = true;
          }
        }

        // Verifica títulos de episódios ESTRITAMENTE no nome do ficheiro da legenda (metaWords), NUNCA no diálogo!
        let epTitleMatch = false;
        let otherMetaTitleConflict = false;
        const metaWords = metaNorm.replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
        const parsedTargetTitle = ssParseSplitEpisodeTitle(episodeTitle);
        const cleanEpTitle = norm(parsedTargetTitle.baseTitle || episodeTitle || '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
        if (metaWords && cleanEpTitle.length >= 4 && !/^(?:episodio|episode|ep|parte|part)\s*\d+$/.test(cleanEpTitle)) {
          if (metaWords.includes(cleanEpTitle)) epTitleMatch = true;
        }
        if (metaWords && Array.isArray(otherEpTitles) && otherEpTitles.length) {
          for (const ot of otherEpTitles) {
            const parsedOt = ssParseSplitEpisodeTitle(ot);
            const cleanOt = norm(parsedOt.baseTitle || ot || '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
            if (cleanOt.length >= 5 && cleanOt !== cleanEpTitle && !/^(?:episodio|episode|ep|parte|part)\s*\d+$/.test(cleanOt)) {
              if (metaWords.includes(cleanOt) && !epTitleMatch) {
                otherMetaTitleConflict = true;
                break;
              }
            }
          }
        }

        const wrongEpisode = Boolean(otherMetaTitleConflict || (conflictingExplicit && !exactEpMatch && !epTitleMatch) || (conflictingStandalone && !exactEpMatch && !epTitleMatch));
        const scoreDelta = wrongEpisode ? -1000 : ((exactEpMatch ? 24 : 0) + (epTitleMatch ? 30 : 0));
        return { wrongEpisode, exactEpMatch, epTitleMatch, scoreDelta };
      }

      // Extrai uma etiqueta limpa da release (ex: "AMZN•WEB-DL•NTb", "BluRay") a partir de SubFileName/MovieReleaseName
      function ssExtractReleaseTag(subMetaName) {
        const s = String(subMetaName || '').replace(/\.(srt|vtt|sub|gz)$/i, '').trim();
        if (!s || /^https?:\/\//i.test(s) || /^\d+$/.test(s)) return '';
        const tags = [];
        const plat = /\b(AMZN|PMTP|NF|ATVP|HMAX|DSNP|HULU|PCOK|STAN|BBC|ITV)\b/i.exec(s);
        if (plat) tags.push(plat[1].toUpperCase());
        const srcType = /\b(WEB[-_.]?DL|WEBRip|BluRay|BDRip|BRRip|HDTV|DVDRip)\b/i.exec(s);
        if (srcType) tags.push(srcType[1].replace(/[-_.]/g, '-').toUpperCase());
        const grp = /-([A-Za-z0-9]{2,12})$/.exec(s);
        if (grp && !/^(por|pob|eng|srt|vtt|dl|rip|x264|x265|hevc|h264|1080p|720p|2160p)$/i.test(grp[1])) {
          tags.push(grp[1]);
        }
        return tags.join('•').slice(0, 22);
      }

      // Pontuação determinística estilo Stremio Desktop + Ventic:
      // 1) Hash Binário Exato (m===h / MatchedBy===moviehash) tem prioridade absoluta (+500).
      // 2) Similaridade de Release é comparada APENAS contra subMetaName (nunca contra o texto das falas!).
      // 3) Preserva a ordem nativa devolvida pelo opensubtitles-v3.strem.io (sourceIndex) quando subMetaName está vazio!
      function ssScoreSubtitle(subText, subMetaName, refVideoName, fromFileMatch, season, episode, episodeTitle, otherEpTitles, cues, videoDur = 0, fromHashMatch = false, sourceIndex = 0, allowedEpsArg = null, extraMeta = null) {
        if (extraMeta && extraMeta.subBad) {
          return { wrongEpisode: true, exactEpMatch: false, epTitleMatch: false, scoreDelta: -1000, totalScore: -1000, releaseTag: '', hashTrusted: false };
        }
        const epInfo = ssInspectEpisode(subText, subMetaName, season, episode, episodeTitle, otherEpTitles, allowedEpsArg);
        if (epInfo.wrongEpisode) {
          return { ...epInfo, totalScore: -1000, releaseTag: '', hashTrusted: false };
        }
        const metaLower = String(subMetaName || '').toLowerCase();
        const refLower = String(refVideoName || '').toLowerCase();
        const isVideoExt = /\b(extended|superfan|uncut)\b/i.test(refLower);
        const isSubExt = /\b(extended|superfan|uncut)\b/i.test(metaLower);
        const extMismatch = Boolean(metaLower && refLower && (isVideoExt !== isSubExt));

        const cueCount = Array.isArray(cues) ? cues.length : 0;
        let durationRatioBad = false;
        let durationRatioGood = false;
        if (videoDur > 300 && cueCount >= 12) {
          const lastCueEnd = cues[cues.length - 1][1];
          const ratio = lastCueEnd / videoDur;
          if (ratio >= 0.80 && ratio <= 1.02) durationRatioGood = true;
          else if (ratio > 1.05 || ratio < 0.55) durationRatioBad = true;
        }
        const subRating = extraMeta && typeof extraMeta.subRating === 'number' ? extraMeta.subRating : 0;
        const lowRating = subRating > 0 && subRating < 5.0;
        // Só confia cegamente no Hash Exato (+500) se não houver contradição de corte, duração ou avaliação negativa (anti hash-poisoning)
        const hashTrusted = Boolean(fromHashMatch && !extMismatch && !durationRatioBad && !lowRating);

        // Preserva a ordem oficial do Stremio (sourceIndex = 0 tem o bónus mais alto dentro do mesmo escalão)
        const orderBonus = Math.max(0, 40 - (Number(sourceIndex) || 0) * 3);
        let score = epInfo.scoreDelta + (hashTrusted ? 500 : (fromHashMatch ? 40 : 0)) + (fromFileMatch ? 25 : 0) + orderBonus;
        if (lowRating) score -= 50;

        if (metaLower && refLower) {
          // 1. Plataforma e tipo de fonte (AMZN, PMTP, NF, PCOK, WEB-DL vs BluRay vs HDTV) APENAS no nome da release!
          const platforms = ['amzn', 'amazon', 'pmtp', 'paramount', 'nf', 'netflix', 'atvp', 'apple', 'hmax', 'dsnp', 'disney', 'hulu', 'pcok', 'peacock'];
          platforms.forEach(p => {
            if (refLower.includes(p) && metaLower.includes(p)) score += 22;
          });

          const isVideoWeb = /web[-_. ]?dl|webrip|amzn|pmtp|nf|atvp|hmax|dsnp|pcok/i.test(refLower);
          const isSubWeb = /web[-_. ]?dl|webrip|amzn|pmtp|nf|atvp|hmax|dsnp|pcok/i.test(metaLower);
          const isSubHdtvOrBd = /\b(hdtv|bluray|bdrip|brrip|dvdrip)\b/i.test(metaLower) && !isSubWeb;
          const isVideoBd = /\b(bluray|bdrip|brrip)\b/i.test(refLower);
          const isSubBd = /\b(bluray|bdrip|brrip)\b/i.test(metaLower);
          if (isVideoWeb && isSubWeb) score += 18;
          if (isVideoBd && isSubBd) score += 18;
          if (isVideoWeb && isSubHdtvOrBd) score -= 20;

          // Penaliza fortemente legendas Extended / Superfan quando o vídeo não é Extended / Superfan
          if (extMismatch) score -= 180;

          // 2. Grupo de release (ex: -NTb, -FLUX, -FENiX, -DEMAND)
          const refGrp = /-([a-z0-9]{2,12})(?:\.[a-z0-9]{2,4})?$/i.exec(refLower);
          if (refGrp && refGrp[1] && metaLower.includes(refGrp[1].toLowerCase())) {
            score += 40;
          }

          const relTokens = refLower.split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !/^(the|and|mkv|mp4|avi|1080p|2160p|720p|480p|x264|x265|hevc|h264|h265|aac|ddp5|eac3|ac3|web|dl|rip|proper|repack)$/.test(w));
          relTokens.forEach(tk => {
            if (metaLower.includes(tk)) score += 3;
          });
        }

        // 3. Cobertura temporal do vídeo (método Ventic: descarta cortes Extended/Superfan quando a duração real do vídeo é conhecida)
        if (cueCount < 12) score -= 60;
        else if (cueCount >= 40) score += 6;

        if (durationRatioGood) {
          score += 30;
        } else if (durationRatioBad) {
          score -= 140;
        }

        return { ...epInfo, totalScore: score, releaseTag: ssExtractReleaseTag(subMetaName), hashTrusted };
      }

      // Algoritmo de sincronização por sobreposição binária de intervalos de fala (smacke/ffsubsync & edde746/plezy#2780):
      // Discretiza em janelas de 50ms e calcula: (# frames fala=1 & legenda=1) - (# frames silêncio=0 & legenda=1).
      function ssSyncToIntervals(cues, speechIntervals, winStart = 0, winDur = 90, maxOffset = 15) {
        if (!Array.isArray(cues) || !Array.isArray(speechIntervals) || cues.length < 5 || speechIntervals.length < 3) {
          return { ok: false, offset: 0, score: 0, confidence: 0, peakRatio: 0, sufficientData: false };
        }
        const N = Math.max(100, Math.round(winDur / SS_STEP));
        // speechMask: +1 onde há fala detetada, -1 onde há silêncio (fórmula exata do ffsubsync)
        const speechMask = new Int8Array(N);
        speechMask.fill(-1);
        let activeSpeechBins = 0;
        for (let i = 0; i < speechIntervals.length; i++) {
          const a = speechIntervals[i][0] - winStart;
          const b = speechIntervals[i][1] - winStart;
          if (b <= 0 || a >= winDur) continue;
          const k0 = Math.max(0, Math.floor(a / SS_STEP));
          const k1 = Math.min(N - 1, Math.ceil(b / SS_STEP));
          for (let k = k0; k <= k1; k++) {
            if (speechMask[k] !== 1) {
              speechMask[k] = 1;
              activeSpeechBins++;
            }
          }
        }
        if (activeSpeechBins < N * 0.05 || activeSpeechBins > N * 0.95) {
          return { ok: false, offset: 0, score: 0, confidence: 0, peakRatio: 0, sufficientData: false };
        }

        // Pré-filtra apenas as cues que podem cair na janela [winStart - maxOffset, winStart + winDur + maxOffset]
        const winCues = cues.filter(c => c[1] >= winStart - maxOffset - 2 && c[0] <= winStart + winDur + maxOffset + 2);
        if (winCues.length < 8) {
          return { ok: false, offset: 0, score: 0, confidence: 0, peakRatio: 0, sufficientData: false };
        }

        const numSteps = Math.round((maxOffset * 2) / SS_STEP) + 1;
        const scores = new Float32Array(numSteps);
        let bestIdx = 0, bestScore = -1e9;

        for (let di = 0; di < numSteps; di++) {
          const d = -maxOffset + di * SS_STEP;
          let rawSum = 0, cueBins = 0;
          for (let i = 0; i < winCues.length; i++) {
            const a = (winCues[i][0] + d) - winStart;
            const b = (winCues[i][1] + d) - winStart;
            if (b <= 0 || a >= winDur) continue;
            const k0 = Math.max(0, Math.floor(a / SS_STEP));
            const k1 = Math.min(N - 1, Math.ceil(b / SS_STEP));
            for (let k = k0; k <= k1; k++) {
              rawSum += speechMask[k];
              cueBins++;
            }
          }
          const sc = cueBins >= 20 ? (rawSum / Math.sqrt(cueBins)) : -1e6;
          scores[di] = sc;
          if (sc > bestScore) {
            bestScore = sc;
            bestIdx = di;
          }
        }

        // Verifica se o melhor pico se destaca claramente do segundo melhor fora de ±1.5s (regra plezy#2780 & suba min-peak-ratio)
        const excl = Math.round(1.5 / SS_STEP);
        let runnerUp = -1e9, bgSum = 0, bgCnt = 0;
        for (let di = 0; di < numSteps; di++) {
          if (Math.abs(di - bestIdx) > excl && scores[di] > -1e5) {
            if (scores[di] > runnerUp) runnerUp = scores[di];
            bgSum += scores[di];
            bgCnt++;
          }
        }
        const bgMean = bgCnt > 0 ? bgSum / bgCnt : 0;
        const confidence = bestScore > 0 ? (bestScore - Math.max(0, runnerUp)) / Math.max(1, bestScore - bgMean) : 0;
        const peakDenom = runnerUp > 0.25 ? runnerUp : 0.25;
        const peakRatio = bestScore > 0 ? +(bestScore / peakDenom).toFixed(2) : 0;
        const bestOffset = +((-maxOffset + bestIdx * SS_STEP).toFixed(2));
        const ok = Boolean(bestScore > 1.5 && confidence >= 0.12 && peakRatio >= 1.25);
        return { ok, offset: bestOffset, score: +bestScore.toFixed(2), confidence: +confidence.toFixed(3), peakRatio, sufficientData: true };
      }

      // Alinhamento genérico multi-janela (constante, drift linear FPS via OLS, ou cortes comerciais piecewise estilo ALASS/LAPSE)
      function ssAlignPiecewise(cues, refIntervals, videoDur = 0, opts = null) {
        const cfg = opts || {};
        const maxOffset = cfg.maxOffset || 45;
        const winDur = cfg.winDur || 90;
        const numWindows = Math.max(3, Math.min(7, cfg.numWindows || 5));
        if (!Array.isArray(cues) || cues.length < 10 || !Array.isArray(refIntervals) || refIntervals.length < 10) {
          return { ok: false, mode: 'none', offset: 0, scale: 1, map: null, peakRatio: 0, anchors: [] };
        }
        const refMaxT = refIntervals[refIntervals.length - 1][1] || 0;
        const dur = Math.max(videoDur || 0, refMaxT);
        if (dur < 180) {
          const r0 = ssSyncToIntervals(cues, refIntervals, Math.max(0, Math.floor(dur * 0.1)), Math.min(winDur, Math.max(45, dur - 10)), maxOffset);
          return { ok: r0.ok, mode: r0.ok ? 'constant' : 'none', offset: r0.offset, scale: 1, map: null, peakRatio: r0.peakRatio, anchors: r0.ok ? [{ t: dur * 0.5, d: r0.offset, peakRatio: r0.peakRatio, score: r0.score }] : [] };
        }

        const startMin = Math.max(15, Math.floor(dur * 0.06));
        const startMax = Math.max(startMin + 60, Math.floor(dur * 0.90) - winDur);
        const anchors = [];
        for (let i = 0; i < numWindows; i++) {
          const frac = numWindows === 1 ? 0.5 : i / (numWindows - 1);
          const wStart = Math.floor(startMin + frac * (startMax - startMin));
          const r = ssSyncToIntervals(cues, refIntervals, wStart, winDur, maxOffset);
          if (r.ok && r.peakRatio >= 1.35) {
            anchors.push({ t: wStart + winDur * 0.5, wStart, d: r.offset, peakRatio: r.peakRatio, score: r.score });
          }
        }
        // Se drift PAL/NTSC (25 <-> 23.976 fps, ~4.27%) esborratou janelas sem escala, testa diretamente as 2 escalas padrão
        if (anchors.length < 3 && dur >= 300) {
          for (const candScale of [25 / 23.976, 23.976 / 25]) {
            const scaledCues = cues.map(c => [c[0] * candScale, c[1] * candScale]);
            const sAnchors = [];
            for (const frac of [0.18, 0.5, 0.8]) {
              const ws = Math.max(15, Math.floor(dur * frac - winDur * 0.5));
              const sr = ssSyncToIntervals(scaledCues, refIntervals, ws, winDur, maxOffset);
              if (sr.ok && sr.peakRatio >= 1.6) {
                sAnchors.push({ t: ws + winDur * 0.5, wStart: ws, d: sr.offset, peakRatio: sr.peakRatio, score: sr.score });
              }
            }
            if (sAnchors.length >= 2) {
              const sDs = sAnchors.map(a => a.d).sort((a, b) => a - b);
              const sMed = sDs[Math.floor(sDs.length / 2)];
              const sSpread = Math.max(...sAnchors.map(a => Math.abs(a.d - sMed)));
              if (sSpread <= 0.6) {
                const sPRs = sAnchors.map(a => a.peakRatio).sort((a, b) => a - b);
                return { ok: true, mode: 'drift', offset: +sMed.toFixed(2), scale: +candScale.toFixed(5), map: null, peakRatio: sPRs[Math.floor(sPRs.length / 2)], anchors: sAnchors };
              }
            }
          }
        }
        if (anchors.length === 0) {
          return { ok: false, mode: 'none', offset: 0, scale: 1, map: null, peakRatio: 0, anchors: [] };
        }
        const sortedD = anchors.map(a => a.d).sort((a, b) => a - b);
        const medianD = sortedD[Math.floor(sortedD.length / 2)];
        const sortedPR = anchors.map(a => a.peakRatio).sort((a, b) => a - b);
        const medianPR = sortedPR[Math.floor(sortedPR.length / 2)];

        if (anchors.length === 1) {
          return { ok: true, mode: 'constant', offset: anchors[0].d, scale: 1, map: null, peakRatio: anchors[0].peakRatio, anchors };
        }

        // 1. Verifica se todos os desvios são constantes (±0.45s da mediana)
        const maxDevFromMedian = Math.max(...anchors.map(a => Math.abs(a.d - medianD)));
        if (maxDevFromMedian <= 0.45) {
          return { ok: true, mode: 'constant', offset: +medianD.toFixed(2), scale: 1, map: null, peakRatio: medianPR, anchors };
        }

        // 2. Regressão linear OLS: d(t) = a + b * t (deteta drift de FPS: 23.976 vs 25 fps, 24 vs 23.976, etc.)
        const n = anchors.length;
        let sumT = 0, sumD = 0, sumTT = 0, sumTD = 0;
        for (let i = 0; i < n; i++) {
          sumT += anchors[i].t;
          sumD += anchors[i].d;
          sumTT += anchors[i].t * anchors[i].t;
          sumTD += anchors[i].t * anchors[i].d;
        }
        const denom = n * sumTT - sumT * sumT;
        if (denom > 1) {
          const slope = (n * sumTD - sumT * sumD) / denom;
          const intercept = (sumD - slope * sumT) / n;
          const maxLinErr = Math.max(...anchors.map(a => Math.abs(a.d - (intercept + slope * a.t))));
          const estScale = 1 + slope;
          const stdRatios = [25 / 23.976, 23.976 / 25, 24 / 23.976, 23.976 / 24];
          const snapped = stdRatios.find(r => Math.abs(estScale - r) < 0.005);
          if (Math.abs(slope) >= 0.0005 && Math.abs(slope) <= 0.06 && maxLinErr <= 0.45 && (n >= 3 || (snapped && anchors.every(a => a.peakRatio >= 2.0)))) {
            const finalScale = +(snapped || estScale).toFixed(5);
            const finalOff = +(sumD / n - (finalScale - 1) * (sumT / n)).toFixed(2);
            return { ok: true, mode: 'drift', offset: finalOff, scale: finalScale, map: null, peakRatio: medianPR, anchors };
          }
        }

        // 3. Alinhamento Piecewise com Split-Penalty (cortes de comerciais, cold open, recap em falta)
        const segments = [{ t: 0, d: anchors[0].d }];
        for (let i = 1; i < anchors.length; i++) {
          const prevSeg = segments[segments.length - 1];
          if (Math.abs(anchors[i].d - prevSeg.d) > 0.6) {
            // Refina o ponto exato do corte entre anchors[i-1].t e anchors[i].t em passos de 30s
            let splitT = Math.round((anchors[i - 1].t + anchors[i].t) * 0.5);
            const lo = anchors[i - 1].t;
            const hi = anchors[i].t;
            if (hi - lo > 90) {
              const probeStep = Math.max(30, Math.floor((hi - lo) / 4));
              for (let probeT = lo + probeStep; probeT < hi - 20; probeT += probeStep) {
                const subRes = ssSyncToIntervals(cues, refIntervals, Math.max(0, probeT - 25), 50, maxOffset);
                if (subRes.ok && Math.abs(subRes.offset - anchors[i].d) < Math.abs(subRes.offset - prevSeg.d)) {
                  splitT = Math.round(probeT - probeStep * 0.5);
                  break;
                }
              }
            }
            segments.push({ t: Math.max(1, splitT), d: anchors[i].d });
          }
        }
        if (segments.length >= 2) {
          return { ok: true, mode: 'piecewise', offset: segments[0].d, scale: 1, map: segments, peakRatio: medianPR, anchors };
        }
        return { ok: true, mode: 'constant', offset: +medianD.toFixed(2), scale: 1, map: null, peakRatio: medianPR, anchors };
      }
      // Confidence Gate estilo suba/LAPSE: rejeita falsos picos (< 1.35x), aplica com alta confiança (>= 1.8x) ou média (1.35x–1.8x)
      function ssClassifyConfidence(peakRatio, score) {
        const pr = Number(peakRatio) || 0;
        const sc = Number(score) || 0;
        if (sc <= 1.5 || pr < 1.35) return 'reject';
        if (pr >= 1.8) return 'high';
        return 'medium';
      }

      // Avaliação Multi-Candidata estilo Stremio #92: testa todas as candidatas do idioma contra 1 única referência (<15ms)
      function ssPickBestCandidate(candidates, refIntervals, videoDur = 0, opts = null) {
        const cfg = opts || {};
        const multiWindow = Boolean(cfg.multiWindow);
        const winStart = cfg.winStart || 30;
        const winDur = cfg.winDur || 90;
        const maxOffset = cfg.maxOffset || (multiWindow ? 45 : 15);
        const results = [];
        if (!Array.isArray(candidates) || !candidates.length || !Array.isArray(refIntervals) || refIntervals.length < 3) {
          return { best: null, results };
        }
        const tierRank = { reject: 0, medium: 1, high: 2 };
        for (const cand of candidates) {
          const cues = Array.isArray(cand.cues) ? cand.cues : ssParseCues(cand.vtt || '');
          if (cues.length < 8) continue;
          let r;
          if (multiWindow) {
            const pw = ssAlignPiecewise(cues, refIntervals, videoDur, { maxOffset, numWindows: cfg.numWindows || 5 });
            const topScore = (pw.anchors && pw.anchors.length) ? Math.max(...pw.anchors.map(a => a.score || 0)) : 0;
            const tier = pw.ok ? ssClassifyConfidence(pw.peakRatio, topScore) : 'reject';
            r = { code: cand.code, label: cand.label || '', ok: pw.ok, mode: pw.mode, offset: pw.offset, scale: pw.scale || 1, map: pw.map || null, peakRatio: pw.peakRatio || 0, score: topScore, tier };
          } else {
            const sr = ssSyncToIntervals(cues, refIntervals, winStart, winDur, maxOffset);
            const tier = sr.ok ? ssClassifyConfidence(sr.peakRatio, sr.score) : 'reject';
            r = { code: cand.code, label: cand.label || '', ok: sr.ok, mode: 'constant', offset: sr.offset, scale: 1, map: null, peakRatio: sr.peakRatio || 0, score: sr.score || 0, tier };
          }
          results.push(r);
        }
        results.sort((a, b) => {
          const tr = (tierRank[b.tier] || 0) - (tierRank[a.tier] || 0);
          if (tr !== 0) return tr;
          if (Math.abs(b.peakRatio - a.peakRatio) > 0.15) return b.peakRatio - a.peakRatio;
          const scDiff = (b.score - Math.abs(b.offset) * 0.05) - (a.score - Math.abs(a.offset) * 0.05);
          return scDiff;
        });
        const best = results.length && results[0].tier !== 'reject' ? results[0] : null;
        return { best, results };
      }

      // Camada 2 (Micro-Âncora Whisper 20s): refina offset ao milissegundo (±50ms) ou resgata cenas de diálogo contínuo (±maxRadius) usando timestamps + tokens universais
      function ssRefineWithWhisperAnchor(cuesWithText, whisperSegments, baseOffset = 0, winStart = 0, winDur = 25, maxRadius = 1.5) {
        if (!Array.isArray(cuesWithText) || cuesWithText.length < 3 || !Array.isArray(whisperSegments) || whisperSegments.length < 2) {
          return { ok: false, offset: baseOffset, matchedTokens: 0, score: 0 };
        }
        const extractTokens = (txt) => {
          const out = new Set();
          const s = String(txt || '');
          const nums = s.match(/\b\d{2,}\b/g) || [];
          nums.forEach(n => out.add(n));
          const caps = s.match(/\b[A-Z][a-z]{3,}\b/g) || [];
          caps.forEach(w => {
            const lw = w.toLowerCase();
            if (!/^(this|that|what|when|where|with|from|they|there|their|have|just|like|know|yeah|okay|well|come|here|your|about|would|could|should|porque|como|quando|onde|aqui|isso|esse|essa|esta|este|entao|muito|tudo|nada|voce)$/.test(lw)) {
              out.add(lw);
            }
          });
          return out;
        };
        const wSegs = whisperSegments.map(s => ({
          start: Number(s.start) || 0,
          end: Number(s.end) || 0,
          tokens: extractTokens(s.text || '')
        })).filter(s => s.end > s.start).sort((a, b) => a.start - b.start);
        if (wSegs.length < 2) return { ok: false, offset: baseOffset, matchedTokens: 0, score: 0 };

        const rad = Math.max(1.0, Math.min(10.0, Number(maxRadius) || 1.5));
        const step = rad > 2.5 ? 0.04 : 0.02;
        const wMin = winStart - rad - 10, wMax = winStart + winDur + rad + 10;
        const localCues = cuesWithText.filter(c => c.end >= wMin && c.start <= wMax).map(c => ({
          start: c.start,
          end: c.end,
          tokens: extractTokens(c.text || '')
        }));
        if (localCues.length < 2) return { ok: false, offset: baseOffset, matchedTokens: 0, score: 0 };

        const evalAt = (d) => {
          let sc = 0, tokHits = 0;
          for (let i = 0; i < localCues.length; i++) {
            const ca = localCues[i].start + d;
            const cb = localCues[i].end + d;
            for (let j = 0; j < wSegs.length; j++) {
              const ws = wSegs[j];
              if (ws.start > cb + 1.2) break;
              if (ws.end < ca - 1.2) continue;
              const onsetDiff = Math.abs(ca - ws.start);
              if (onsetDiff <= 0.18) sc += (1.0 - onsetDiff / 0.18) * 2.0;
              const ov = Math.min(cb, ws.end) - Math.max(ca, ws.start);
              if (ov > 0) sc += Math.min(1.5, ov * 0.6);
              if (Math.abs(ca - ws.start) <= 0.6 && localCues[i].tokens.size && ws.tokens.size) {
                for (const tk of localCues[i].tokens) {
                  if (ws.tokens.has(tk)) { sc += 3.5; tokHits++; }
                }
              }
            }
          }
          return { sc, tokHits };
        };

        let bestOff = baseOffset;
        let bestScore = -1e9;
        let bestTokens = 0;
        let baseScore = -1e9;
        const grid = [];
        for (let d = baseOffset - rad; d <= baseOffset + rad + 0.001; d += step) {
          const r = evalAt(d);
          grid.push({ d, sc: r.sc });
          if (Math.abs(d - baseOffset) <= step * 0.6) baseScore = r.sc;
          if (r.sc > bestScore) {
            bestScore = r.sc;
            bestOff = +d.toFixed(2);
            bestTokens = r.tokHits;
          }
        }
        // Em modo resgate (rad > 2.5), refina ±0.12s a passos de 0.02s e exige destaque sobre o 2.º pico fora de ±0.8s
        if (rad > 2.5) {
          for (let d = bestOff - 0.12; d <= bestOff + 0.121; d += 0.02) {
            const r = evalAt(d);
            if (r.sc > bestScore) { bestScore = r.sc; bestOff = +d.toFixed(2); bestTokens = r.tokHits; }
          }
          let runnerUp = 0;
          for (let i = 0; i < grid.length; i++) {
            if (Math.abs(grid[i].d - bestOff) > 0.8 && grid[i].sc > runnerUp) runnerUp = grid[i].sc;
          }
          const ok = bestScore >= 2.2 && (bestScore >= runnerUp * 1.15 || bestTokens >= 1);
          return { ok, offset: ok ? bestOff : baseOffset, matchedTokens: bestTokens, score: +bestScore.toFixed(2) };
        }
        const ok = bestScore > Math.max(1.8, baseScore + 0.25);
        return { ok, offset: ok ? bestOff : baseOffset, matchedTokens: bestTokens, score: +bestScore.toFixed(2) };
      }
      // @ss-end
