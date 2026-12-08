# HANDOFF — MacStream v3.0.0

## 1. Objetivo Atual
Redesign total da UI/UX do MacStream (Cine + TV Direto/IPTV) para estética **Editorial Suíça / Monocle** (inspirada em `vitoreis.vercel.app`), mantendo 100% intactas as funcionalidades do motor P2P, legendas e IPTV, além de ajustes de estabilidade de arranque no player.

## 2. Estado Atual (Concluído vs. Pendente)
**Concluído e validado:**
- Tema Editorial (`Instrument Serif`, `Space Grotesk`, `Plus Jakarta Sans`, `JetBrains Mono`), `border-radius: 0` global (exceto semáforos macOS e dots de estado), dot-grid `28px`, barra Vermilion `#D92B1C` `2px` no topo.
- **Modo Escuro (`#0B0B0D`) como predefinido**, alternável para **Modo Claro (`#EAE5DC` / `#F2EEE6`)** via `#toggleThemeBtn` (`ms_editorial_theme_v3` em `localStorage`). Player de vídeo sempre `#000000`.
- Masthead reconstruído (`MacStream.`, `01 CINE`, `02 TV DIRETO`, pesquisa `⌘K` com `border-bottom` e debounce `180ms`).
- Hero Split Editorial (`FIG. 01`), **Top 10 em Índice Suíço** (`.ms-top10-grid`), **Dossier Editorial Assimétrico** (`.ms-dossier-grid` em `Porque viste...`), **Galeria Limpa** (`168×252px`, sem badges sobrepostos à arte).
- Novo ícone editorial `build/icon.png` (`M.` em preto mate + ponto Vermilion).
- Corrigidos `slowTimer` (12s) e `startTimer` (35s) em `renderer/js/player.js`: não troca de fonte se o download já está ativo (`>= 256 KB` ou `>= 0.05 MB/s`).
- Otimização de fluidez no pré-carregamento (`engine.js` `preloadTorrent`: `throttleDownload(5000 * 1024)` quando há `primaryHash` ativo, proteção de *Season Packs* sem roubar prioridade, remoção de `startReadAheadPump` durante reprodução ativa e log de erro em vez de `catch` silencioso).
- Gatilho inteligente de pré-carregamento em `renderer/js/player.js`: arranca aos `0%` em episódios `< 30 min`, ou nos últimos `30 min` em episódios maiores.
- Barra de progresso `#playerSeekWrap` otimizada com `requestAnimationFrame` (zero *layout thrashing*).
- Áudio predefinido em **Inglês (`eng` / `en`)** quando não existe preferência guardada para a série (`renderer/js/player.js`).
- Blindagem contra sobreposição de legendas em `renderer/js/subtitles.js` (`mountSubtitleTrack` chama `enforceSubtitleSelection` no `load` e ao ativar faixa).
- Polimento QA: borda editorial aplicada em `#iptvSwitchBackupSignalBtn` (`Sinal`), emojis residuais removidos de `#settingsModal` e `#shortcutsModal`, e popovers `.ms-player-popover` (`Ajustes` / `Opções`) no Player e TV Direto.
- Modularização do motor (`engine.js` -590 linhas): extraídos `engine/user-state.js` (`createUserStateStore`), `engine/ssrf-guard.js` (`createSsrfGuard`), `engine/iptv-proxy.js` (`createIptvHandler`) e `engine/cache-manager.js` (`createCacheHelpers`).
- Modularização do frontend (`renderer/js/`): extraídos `renderer/js/catalog-constants.js` (constantes de gêneros/humores) e `renderer/js/player-tracks.js` (`LANG_PT`, `applyPreferredAudioTrack`, `getTracks`, `populateAudioSelect`).
- IPTV Minimalista: `↩ Anterior` e `↻ Recarregar` agrupados no popover `Opções` junto a `Proporção` e `Nitidez`, mantendo todos os IDs DOM (Teste 30).
- Áudio em Inglês (`eng`/`en`) garantido também em cache-hit de `getTracks` (`applyPreferredAudioTrack`) e legendas blindadas com faixa única (`shownCount <= 1` em `enforceSubtitleSelection`).

**Pendente / Opcional:**
- Build nativo `arm64` caso seja necessário para Macs Apple Silicon no futuro.

## 3. Decisões Arquiteturais e Regras
- **Não depender de Tailwind JIT para novas classes**: o CSS compilado não inclui classes adicionadas após o build; todo o layout novo deve viver em `renderer/styles/editorial-theme.css` ou `<style>` explícito.
- **Preservar todos os IDs DOM**: `tests/run.js` (Teste 30) audita todos os IDs referenciados em `el.*`. Nunca apagar IDs; usar `display: none` se um bloco for ocultado (ex.: `#homeIptvQuickStrip`).
- **TV Direto usa `#iptvWorkspaceView`** (e não `#iptvView`).
- **Cache em disco**: quando o SSD tem `< 10 GB` livres, `engine.js` reduz o teto da cache para `4 GB` e faz eviction automática dos episódios mais antigos; o progresso continua guardado em `user-state.json`. Não mover cache ativa para iCloud Drive.

## 4. Ficheiros-Chave
- `renderer/styles/editorial-theme.css`: Design System editorial completo (tokens Dark/Light, `0px` radius, Hero Split, Top 10 Índice Suíço, Dossier, TV Direto, modais).
- `renderer/js/ui-components.js`: `applyEditorialTheme` e `toggleEditorialTheme` (chave `ms_editorial_theme_v3`, default `dark`).
- `renderer/index.html`: Masthead reconstruído, sub-navegação `01`–`06`, Hero Split (`FIG. 01`), `.ms-poster-card` (`168×252px`) e `.top10-num` em `Instrument Serif`.
- `renderer/js/catalog.js`: `mkRow` com modos `numbered` (Índice Suíço `.ms-top10-grid`) e `dossier` (Split Assimétrico `.ms-dossier-grid`).
- `renderer/js/player.js`: `slowTimer` e `startTimer` protegidos para não descartar downloads ativos.
- `renderer/js/events.js`: ligação `#toggleThemeBtn` e debounce rápido (`180ms`) na pesquisa `⌘K`.
- `build/icon.png`: Ícone editorial `1024×1024` da app.

## 5. Becos sem Saída / O que NÃO funcionou
- Usar classes Tailwind novas no HTML sem recompilar Tailwind fez o Hero Split empilhar verticalmente e esmagar a imagem.
- Regras CSS antigas em `editorial-theme.css` com `border-radius: 9999px` em `#iptvWorkspaceView` sobrepunham-se ao `0px` global — sempre verificar especificidade de IDs.
- Testes HTTP locais (`127.0.0.1`) falham dentro da sandbox (`EPERM`) — correr `npm test` fora da sandbox quando necessário.

## 6. Testes e Validação
- Sintaxe JS: `node --check renderer/js/player.js && node --check renderer/js/catalog.js`
- Testes base: `npm test` (**44 ok, 0 falhas, 0 ignorados**).
- Build DMG: `npx electron-builder --mac dmg --x64`

## 7. Próximo Passo Exato
Executar `npx electron-builder --mac dmg --x64` para empacotar a correção mais recente de `renderer/js/player.js` no `dist/MacStream-3.0.0.dmg` (ou avançar diretamente para o próximo pedido do utilizador).
