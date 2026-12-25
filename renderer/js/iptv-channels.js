'use strict';

// Normalização, monogramas, variantes e agrupamento de canais IPTV (extraído de iptv.js)
      const SUPERSCRIPT_MAP = {
        'ᴬ':'A','ᴮ':'B','ᴰ':'D','ᴱ':'E','ᴳ':'G','ᴴ':'H','ᴵ':'I','ᴶ':'J','ᴷ':'K','ᴸ':'L','ᴹ':'M','ᴺ':'N','ᴼ':'O','ᴾ':'P','ᴿ':'R','ᵀ':'T','ᵁ':'U','ⱽ':'V','ᵂ':'W',
        'ᵃ':'a','ᵇ':'b','ᶜ':'c','ᵈ':'d','ᵉ':'e','ᶠ':'f','ᵍ':'g','ʰ':'h','ⁱ':'i','ʲ':'j','ᵏ':'k','ˡ':'l','ᵐ':'m','ⁿ':'n','ᵒ':'o','ᵖ':'p','ʳ':'r','ˢ':'s','ᵗ':'t','ᵘ':'u','ᵛ':'v','ʷ':'w','ˣ':'x','ʸ':'y','ᶻ':'z',
        '⁰':'0','¹':'1','²':'2','³':'3','⁴':'4','⁵':'5','⁶':'6','⁷':'7','⁸':'8','⁹':'9','⁺':'+','⁻':'-'
      };
      function decodeSuperscriptText(str) {
        if (!str) return '';
        return String(str).replace(/[ᴬᴮᴰᴱᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾᴿᵀᵁⱽᵂᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/g, (seq) => {
          return ' ' + seq.split('').map(c => SUPERSCRIPT_MAP[c] || c).join('');
        });
      }

      // Limpa símbolos decorativos das pastas Xtream (ex: "★●• PORTUGAL •●★" -> "🇵🇹 Portugal")
      function cleanCategoryDisplayName(rawCat) {
        if (!rawCat || rawCat === 'ALL') return 'Todos os Canais';
        let c = decodeSuperscriptText(rawCat)
          .replace(/^[★☆●•▪▫◆◇▶►|_=\-\s]+/g, '')
          .replace(/[★☆●•▪▫◆◇◀◄|_=\-\s]+$/g, '')
          .replace(/\s{2,}/g, ' ')
          .trim();
        if (!c) c = String(rawCat).trim();
        const low = c.toLowerCase();
        // Adiciona bandeira se ainda não tiver emoji
        if (!/[\u{1F1E6}-\u{1F1FF}]/u.test(c)) {
          if (/^portugal|\bpt\b/.test(low)) c = '🇵🇹 ' + c;
          else if (/^brasil|\bbr\b/.test(low)) c = '🇧🇷 ' + c;
          else if (/^spain|espanha|\bes\b/.test(low)) c = '🇪🇸 ' + c;
          else if (/^uk\b|united kingdom|england/.test(low)) c = '🇬🇧 ' + c;
          else if (/^usa\b|united states/.test(low)) c = '🇺🇸 ' + c;
          else if (/^france|fran[cç]a/.test(low)) c = '🇫🇷 ' + c;
          else if (/^germany|alemanha/.test(low)) c = '🇩🇪 ' + c;
          else if (/^italy|it[aá]lia/.test(low)) c = '🇮🇹 ' + c;
          else if (/^holanda|netherlands/.test(low)) c = '🇳🇱 ' + c;
          else if (/^belgium|b[eé]lgica/.test(low)) c = '🇧🇪 ' + c;
          else if (/^suisse|switzerland|su[ií][cç]a/.test(low)) c = '🇨🇭 ' + c;
          else if (/^t[uü]rkiye|turkey/.test(low)) c = '🇹🇷 ' + c;
          else if (/desporto|sport/.test(low)) c = '⚽ ' + c;
          else if (/exclusiv|vip/.test(low)) c = '⭐ ' + c;
        }
        return c;
      }

      function normalizeChannelBaseName(name) {
        if (!name) return '';
        return decodeSuperscriptText(name)
          .toLowerCase()
          .replace(/\(.*?\)/g, '')
          .replace(/\[.*?\]/g, '')
          .replace(/^(pt|br|es|uk|us|fr|de|it)\s*[:|\-]\s*/i, '')
          .replace(/\b(4k|uhd|fhd|fullhd|hd|sd|low|h265|hevc|vip|pt|bkp|backup|1080p|720p|50fps|60fps|raw)\b/gi, '')
          .replace(/[^a-z0-9]/g, '');
      }

      function channelBase(ch) {
        if (ch._base === undefined) ch._base = normalizeChannelBaseName(ch.name);
        return ch._base;
      }

      function extractVariantQualityTag(name) {
        const n = decodeSuperscriptText(String(name || ''));
        if (/\b(4k|uhd)\b/i.test(n)) return '4K';
        if (/\b(h265|hevc)\b/i.test(n)) return 'H265';
        if (/\b(fhd|fullhd|1080p)\b/i.test(n)) return 'FHD';
        if (/\b(low|480p|360p)\b/i.test(n)) return 'LOW';
        if (/\bsd\b/i.test(n)) return 'SD';
        if (/\b(hd|720p)\b/i.test(n)) return 'HD';
        return 'SD/HD';
      }

      function stripQualitySuffixFromName(name) {
        const cleaned = decodeSuperscriptText(String(name || ''))
          .replace(/\s*\([^)]*\)\s*$/g, '')
          .replace(/\s*\[[^\]]*\]\s*$/g, '')
          .replace(/^(pt|br|es|uk|us|fr|de|it)\s*[:|\-]\s*/i, '')
          .replace(/\b(4k|uhd|fhd|fullhd|hd|sd|low|h265|hevc|1080p|720p|bkp|backup|50fps|60fps)\b/gi, '')
          .replace(/\s{2,}/g, ' ')
          .replace(/[\s\-|•:]+$/g, '')
          .trim();
        return cleaned.length >= 2 ? cleaned : String(name || 'Canal');
      }

      function getChannelMonogram(name) {
        const clean = stripQualitySuffixFromName(name).replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
        const parts = clean.split(/\s+/).filter(Boolean);
        if (!parts.length) return 'TV';
        if (parts.length === 1) return parts[0].slice(0, 4).toUpperCase();
        const last = parts[parts.length - 1];
        if (/^\d+$/.test(last)) {
          return (parts[0].slice(0, 3) + last).toUpperCase();
        }
        return (parts[0].slice(0, 2) + parts[1].slice(0, 2)).toUpperCase();
      }

      function renderChannelLogoHtml(ch) {
        const mono = esc(getChannelMonogram(ch && ch.name));
        const logoUrl = ch && ch.logo && /^https?:\/\//i.test(ch.logo) ? ch.logo : '';
        if (logoUrl) {
          return `<div class="ms-ch-logo"><img src="${esc(logoUrl)}" alt="${mono}" loading="lazy" decoding="async" data-mono="${mono}" /></div>`;
        }
        return `<div class="ms-ch-logo">${mono}</div>`;
      }

      function getVariantWeight(name) {
        const n = decodeSuperscriptText(name || '').toLowerCase();
        if (/\b(low|480p|360p)\b/.test(n)) return 1;
        if (/\bsd\b/.test(n)) return 2;
        if (/\b(h265|hevc)\b/.test(n)) return 3;
        if (/\b(hd|720p)\b/.test(n)) return 4;
        if (/\b(fhd|fullhd|1080p)\b/.test(n)) return 5;
        if (/\b(4k|uhd)\b/.test(n)) return 6;
        return 3;
      }

      function findSiblingVariants(channel) {
        if (!channel || !channel.name) return [];
        const base = channelBase(channel);
        if (!base || base.length < 3) return [channel];
        const sec = channel.section || 'live';
        const matches = state.iptvChannels.filter(c => (c.section || 'live') === sec && channelBase(c) === base);
        return matches.length > 0 ? matches : [channel];
      }

      function findLighterOrAlternativeVariant(channel, excludeIds) {
        const excluded = excludeIds instanceof Set
          ? excludeIds
          : new Set(Array.isArray(excludeIds) ? excludeIds.map(String) : []);
        if (channel && channel.id != null) excluded.add(String(channel.id));
        const siblings = findSiblingVariants(channel).filter(c => !excluded.has(String(c.id)));
        if (siblings.length === 0) return null;
        const fallbackRank = (c) => {
          const n = decodeSuperscriptText(c.name || '').toLowerCase();
          if (/\b(h265|hevc)\b/.test(n)) return 60; // Evita H265 como primeiro fallback em Intel Macs
          if (/\b(hd|720p)\b/.test(n)) return 10;
          if (/\bsd\b/.test(n)) return 20;
          if (/\b(low|480p|360p)\b/.test(n)) return 30;
          const w = getVariantWeight(c.name);
          if (w === 3) return 25;
          if (w === 5) return 40;
          return 50;
        };
        siblings.sort((a, b) => fallbackRank(a) - fallbackRank(b));
        return siblings[0];
      }

      // Agrupa automaticamente variantes repetidas do mesmo canal (FHD / HD / H265 / LOW) num único registo limpo
      function groupIptvChannelVariants(flatList) {
        if (!state.iptvGroupVariants || state.iptvActiveSection === 'series') {
          return flatList.map(ch => ({
            primary: ch,
            displayName: ch.name,
            variants: [{ ch, tag: extractVariantQualityTag(ch.name) }]
          }));
        }
        const groupsMap = new Map();
        const orderedGroups = [];
        flatList.forEach(ch => {
          const b = channelBase(ch);
          const sec = ch.section || 'live';
          const key = (b && b.length >= 3 && sec === 'live') ? `${sec}:${ch.category || ''}:${b}` : `id:${ch.id}`;
          let g = groupsMap.get(key);
          if (!g) {
            g = {
              key,
              primary: ch,
              displayName: stripQualitySuffixFromName(ch.name),
              variants: []
            };
            groupsMap.set(key, g);
            orderedGroups.push(g);
          }
          g.variants.push({ ch, tag: extractVariantQualityTag(ch.name), weight: getVariantWeight(ch.name) });
          // Se uma das variantes é o canal atualmente selecionado ou tem EPG/logo mais rico, promove a primary
          if (String(ch.id) === String(state.iptvCurrentChannelId)) {
            g.primary = ch;
          } else if (!g.primary.epgNow && ch.epgNow) {
            g.primary = ch;
          } else if (!g.primary.logo && ch.logo) {
            g.primary.logo = ch.logo;
          }
        });
        orderedGroups.forEach(g => {
          g.variants.sort((a, b) => b.weight - a.weight);
        });
        return orderedGroups;
      }

