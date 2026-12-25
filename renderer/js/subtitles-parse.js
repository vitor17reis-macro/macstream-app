'use strict';

// Parsing, conversão, deslocamento e limpeza de sobreposições de legendas (extraído de subtitles.js)
      function convertSrtToVtt(srtText) {
        const normalized = String(srtText)
          .replace(/^﻿/, '')
          .replace(/\r\n/g, '\n')
          .replace(/\r/g, '\n')
          .replace(/\{\\[^}]*\}/g, '') // limpa tags ASS/SSA {\an8}, {\pos(...)}
          .replace(/<font[^>]*>/gi, '')
          .replace(/<\/font>/gi, '')
          .replace(/\b(\d):(\d{2}:\d{2})[,.](\d{3})\b/g, '0$1:$2.$3')
          .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
        return 'WEBVTT\n\n' + normalized;
      }

      function decodeSubtitleBuffer(buf) {
        let txt = new TextDecoder('utf-8').decode(buf);
        if ((txt.match(/\uFFFD/g) || []).length > 3) {
          try { txt = new TextDecoder('windows-1252').decode(buf); } catch (e) {}
        }
        return txt;
      }

      function shiftVtt(vtt, delta, scale, map, base, dropPast) {
        scale = scale || 1;
        const hasMap = Array.isArray(map) && map.length >= 2;
        const extraDelta = hasMap ? ((Number(delta) || 0) - (Number(base) || 0)) : (Number(delta) || 0);
        const getSegOffset = (t) => {
          if (!hasMap) return extraDelta;
          let d = map[0].d;
          for (let i = 1; i < map.length; i++) {
            if (t >= map[i].t) d = map[i].d;
            else break;
          }
          return d + extraDelta;
        };
        const parse = (s) => {
          const p = s.split(':').map(Number);
          return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
        };
        const fmt = (t) => {
          t = Math.max(0, t);
          const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
          return `${pad2(h)}:${pad2(m)}:${s.toFixed(3).padStart(6, '0')}`;
        };
        if (!dropPast) {
          return vtt.replace(/^(.*?)((?:\d+:)?\d{2}:\d{2}\.\d{3})(\s*-->\s*)((?:\d+:)?\d{2}:\d{2}\.\d{3})(.*)$/gm,
            (m, pre, a, arrow, b, post) => {
              const ta = parse(a), tb = parse(b);
              const d = getSegOffset(ta);
              return pre + fmt(ta * scale + d) + arrow + fmt(tb * scale + d) + post;
            });
        }
        const blocks = String(vtt || '').replace(/\r\n/g, '\n').split(/\n{2,}/);
        const outBlocks = [];
        const cueRe = /^(.*?)((?:\d+:)?\d{2}:\d{2}\.\d{3})(\s*-->\s*)((?:\d+:)?\d{2}:\d{2}\.\d{3})(.*)$/m;
        for (let i = 0; i < blocks.length; i++) {
          const blk = blocks[i];
          if (i === 0 && /^\s*WEBVTT/i.test(blk)) {
            outBlocks.push(blk);
            continue;
          }
          const m = cueRe.exec(blk);
          if (!m) {
            if (blk.trim()) outBlocks.push(blk);
            continue;
          }
          const ta = parse(m[2]), tb = parse(m[4]);
          const d = getSegOffset(ta);
          const tas = ta * scale + d;
          const tbs = tb * scale + d;
          if (tbs <= 0.05) continue; // descarta cues anteriores ao ponto de seek para não acumular em 00:00:00.000
          const replaced = blk.replace(cueRe, (_, pre, a, arrow, b, post) => {
            return pre + fmt(Math.max(0.02, tas)) + arrow + fmt(tbs) + post;
          });
          outBlocks.push(replaced);
        }
        return outBlocks.join('\n\n') + '\n';
      }

      function sanitizeVttOverlaps(vtt) {
        const parseT = (s) => {
          const p = s.split(':').map(Number);
          return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
        };
        const fmtT = (t) => {
          t = Math.max(0, t);
          const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
          return `${pad2(h)}:${pad2(m)}:${s.toFixed(3).padStart(6, '0')}`;
        };
        const rawBlocks = String(vtt || '').replace(/\r\n/g, '\n').split(/\n{2,}/);
        const cueRe = /^((?:\d+:)?\d{2}:\d{2}\.\d{3})(\s*-->\s*)((?:\d+:)?\d{2}:\d{2}\.\d{3})(.*)$/;
        const parsed = [];
        for (let i = 0; i < rawBlocks.length; i++) {
          const blk = rawBlocks[i].trim();
          if (!blk || (i === 0 && /^WEBVTT/i.test(blk))) continue;
          const lines = blk.split('\n');
          const tIdx = lines.findIndex(l => cueRe.test(l));
          if (tIdx < 0) continue;
          const m = cueRe.exec(lines[tIdx]);
          const a = parseT(m[1]), b = parseT(m[3]);
          if (!(b > a)) continue;
          const body = lines.slice(tIdx + 1).join('\n').trim();
          if (!body) continue;
          parsed.push({ a, b, post: m[4] || '', body });
        }
        parsed.sort((x, y) => x.a - y.a);
        const cleaned = [];
        for (let i = 0; i < parsed.length; i++) {
          const cur = parsed[i];
          const prev = cleaned[cleaned.length - 1];
          if (prev && prev.body === cur.body && Math.abs(cur.a - prev.a) < 0.35) {
            if (cur.b > prev.b) prev.b = cur.b;
            continue;
          }
          if (prev && prev.b > cur.a) {
            if (Math.abs(cur.a - prev.a) < 0.12) {
              // Duas falas no mesmo instante: funde num único bloco (máx. 1 cue ativa)
              if (!prev.body.includes(cur.body)) prev.body = `${prev.body}\n${cur.body}`;
              if (cur.b > prev.b) prev.b = cur.b;
              continue;
            }
            prev.b = cur.a - 0.02;
          }
          cleaned.push(cur);
        }
        return 'WEBVTT\n\n' + cleaned.map(c => `${fmtT(c.a)} --> ${fmtT(c.b)}${c.post}\n${c.body}`).join('\n\n') + '\n';
      }
