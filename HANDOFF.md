## MacStream v7.1 — Tags `[killAll]`, Telemetria `audioProbeCache` em `/report`, `catch {} <= 275` & `suite50` (`<= 6` Estáticas)
- **Fase 1 — Tags Precisas em `killAllProcs` & Telemetria `audioProbeCache` (`engine.js`, `engine/audio-probe.js`):**
  - Corrigidas as tags de `console.warn` em `killAllProcs` para refletir o grupo real (`[killAll] kill processo active/remux/iptv falhou:` e `destroy iptvProxyReq falhou:`).
  - Adicionado e exportado `getAudioProbeCacheStats()` em `engine/audio-probe.js`, exposto como `audioProbeCache: { envelope, silence, goodWindowStart }` em `GET /report`.
- **Fase 2 — Higiene de `catch {}` (`engine.js`, `engine/http-router.js`, `engine/disk-serve.js`):**
  - Substituídos 20 `catch {}` silenciosos em caminhos de I/O, streams e cleanup por `console.warn` contextuais, reduzindo o total global de `289 → 269` (`<= 275`) sem spam em testes.
- **Fase 3 — Modernização de `tests/suite50.js` & Testes `[205]`–`[208]` (`tests/suite50.js`, `tests/run.js`):**
  - Convertidos mais **6** testes estáticos legados em `tests/suite50.js` (`S05`, `S09`, `S20`, `S34`, `S35`, `S36`) para testes comportamentais reais (`50/50 ok`, `fs.readFileSync = 8`, asserções estáticas reduzidas de `12 → 6`).
  - Adicionados testes `[205]`–`[208]` em `tests/run.js` (**`208/208`**, `0` falhas), `tests/extra.js`: **`58/58`**, `qa-real.js --loopback-seed`: **`6 PASS | 0 FAIL`**.
- **Fase 4 — Modularização de `engine.js`:**
  - Mantido `engine.js` estável (já modularizado em 17 módulos `engine/*.js`) para evitar risco de regressão sem ganho estrutural claro nesta ronda.

## MacStream v7.0 — Higiene de Timers (`pruneOrphanTimer` & `beforeunload`), Limpeza de Caches de Áudio, `catch {} <= 295` & Marco `204/204`
- **Fase 1 — Eliminação de Timer Órfão `pruneOrphanTimer` (`engine.js`):**
  - Guardado `pruneOrphanTimer` (`3500 ms`, `.unref()`), introduzida flag `engineStopped` e guarda `!fs.existsSync(DL_DIR)`, com `clearTimeout(pruneOrphanTimer)` garantido em `engineApi.stop()` — elimina avisos `ENOENT` pós-fecho em reinícios rápidos e testes.
- **Fase 2 — Limpeza de Caches de Áudio em `/clear` e Evicção (`engine/audio-probe.js`, `engine.js`, `engine/http-router.js`):**
  - Adicionado e exportado `clearAudioProbeCache(hashPrefix = '')` em `createAudioProbeHelpers` (limpa seletivamente `envelopeCache`, `silenceCache` e `goodWindowStartCache` por prefixo ou na totalidade).
  - Ligado a `evictCacheEntry` (por `hash` ou `hash:idx:`) e à rota `/clear` em `engine/http-router.js`.
- **Fase 3 — Higiene de Timers & `catch {}` (`renderer/js/events-init.js`, `engine.js`):**
  - Adicionado `clearTimeout(window.__msIptvResumeTimer)` no handler `beforeunload` de `renderer/js/events-init.js`.
  - Substituídos 10 `catch {}` silenciosos em `engine.js` por `console.warn` contextuais, reduzindo o total global para **`289`** (`<= 295`).
- **Fase 4 — Modernização de `tests/suite50.js` & Testes `[200]`–`[204]` (`tests/suite50.js`, `tests/run.js`):**
  - Convertidos mais **6** testes estáticos legados em `tests/suite50.js` (`S08`, `S17`, `S18`, `S39`, `S43`, `S44`) para testes comportamentais reais (`50/50 ok`, `fs.readFileSync = 8`, asserções estáticas reduzidas para `12`).
  - Adicionados testes `[200]`–`[204]` em `tests/run.js` (**`204/204`**, `0` falhas, **0 avisos `ENOENT`**), `tests/extra.js`: **`58/58`**, `qa-real.js --loopback-seed`: **`6 PASS | 0 FAIL`**, invariantes intactos (`0 !important`, `0 blur`, `0 animate-ping/pulse`, `0` Tailwind hardcoded, `catch {} = 289`).

## MacStream v6.9 — Guarda Anti-Corrida IPTV `resume`, Cold/Warm Loopback TTFB, Cache LRU `goodWindowStartCache` & Testes `[196]`–`[199]`
- **Fase 1 — Eliminação de Corrida na Troca de Canal em `onPowerState('resume')` (`renderer/js/events-init.js`):**
  - Captura `const resumeChId = state.iptvCurrentChannelId` antes do `setTimeout(..., 800)`, guarda um único timer `window.__msIptvResumeTimer` (limpando o anterior em `resume` rápidos) e exige `state.iptvCurrentChannelId === resumeChId` antes de invocar `playIptvChannelById(resumeChId, { isFailover: true })`.
- **Fase 2 — `Cold` vs `Warm TTFB` e Hardening de Streams em `--loopback-seed` (`scripts/qa-real.js`):**
  - Adicionados listeners `rs.on('error', ...)` e `res.on('error', ...)` em `runLoopbackSeekBenchmark` para evitar unhandled stream errors.
  - Medição separada de `Loopback TTFB (Cold)` e `Loopback TTFB (Warm)` (`bytes=0-65535`), mantendo `Seek 50%`, `Tail-Probe`, `Throughput` e limpeza `0 fugas` em `finally`.
- **Fase 3 — Cache LRU `goodWindowStartCache` em `serveSilencedetect` (`engine/audio-probe.js`):**
  - Criada cache LRU `goodWindowStartCache` (teto `60`, chave `${hash}:${idx}:${aIdx}`) que memoriza `bestStartSec` quando `bestIntervals.length >= 3 && bestStartSec > startSec`.
  - Em chamadas futuras com `startSec <= 120` sem hit em `silenceCache`, testa primeiro `hintStart` antes de repetir a janela muda inicial (poupando `~9.8s` em BluRay DTS 5.1 no MacBook Air Intel 2019).
- **Fase 4 — Modernização de `tests/suite50.js` & Testes `[196]`–`[199]` (`tests/suite50.js`, `tests/run.js`):**
  - Convertidos mais **6** testes estáticos legados em `tests/suite50.js` (`S29`, `S33`, `S37`, `S40`, `S46`, `S48`) para testes comportamentais reais (`50/50 ok`, `fs.readFileSync = 8`).
  - Adicionados testes `[196]`–`[199]` em `tests/run.js` (**`199/199`**, `0` falhas), `tests/extra.js`: **`58/58`**, `qa-real.js --loopback-seed`: **`6 PASS | 0 FAIL`**, invariantes intactos (`0 !important`, `0 blur`, `0 animate-ping/pulse`, `0` Tailwind hardcoded, `catch {} = 304`).

## MacStream v6.8 — Correção Season Pack Throttle, Observabilidade `catch{}`, IPTV Resume, Loopback Seek QA & Testes Comportamentais
- **Fase 1 — Correção de Throttle em Season Packs Partilhados (`engine/torrent-lifecycle.js`):**
  - Adicionado `isSamePrimaryPack = Boolean(cacheManifest.primaryHash && cacheManifest.primaryHash === h)` em `preloadTorrent`: o throttle de `1.5 MB/s` só é aplicado quando `primaryIncomplete && !isSamePrimaryPack` (nunca estrangula o torrent partilhado do episódio atual); mantém o throttle térmico (`2 MB/s` bateria / `4.5 MB/s` AC) quando `!primaryIncomplete && nativeActive`.
- **Fase 2 — Observabilidade de `catch {}` & Recuperação IPTV em `resume` (`main.js`, `engine-process.js`, `engine.js`, `engine/torrent-lifecycle.js`, `renderer/js/events-init.js`):**
  - Substituídos os `catch {}` silenciosos introduzidos na v6.7 e no lifecycle de preload por `console.warn` contextuais, reduzindo o total global para `307` (`<= 309`).
  - Em `events-init.js` (`onPowerState('resume')`), adicionada revalidação única não-recursiva de canal IPTV parado após `wake` (`state.appMode === 'iptv'`, `!offlineNow && !document.hidden`, `paused === false && readyState < 3` → `playIptvChannelById(..., { isFailover: true })`).
- **Fase 3 — Benchmark Determinístico `--loopback-seed` (`scripts/qa-real.js`):**
  - Adicionado modo `node scripts/qa-real.js --loopback-seed` (`runLoopbackSeekBenchmark`) com ficheiro temporário de `4 MB` em `os.tmpdir()` servido via HTTP Range 206 local (`127.0.0.1:0`), medindo TTFB (`64 KB`), seek a `50%`, tail-probe (`512 KB`), débito sustentado (`MB/s`) e remoção limpa em `finally` (`0 fugas`).
- **Fase 4 — Modernização Comportamental de `tests/suite50.js`:**
  - Convertidos **8** testes estáticos legados (`S13`, `S19`, `S22`, `S25`, `S26`, `S27`, `S31`, `S32`) em testes comportamentais reais (`createKeyframeProber`, `createSsrfGuard`, `decodeSubtitleBuffer`, `shiftVtt`, `ssSyncToIntervals`, `groupIptvChannelVariants`), reduzindo `fs.readFileSync` de `16 → 8` (`<= 10`) mantendo `50/50 ok`.
- **Fase 5 — Testes Comportamentais `[191]`–`[195]` & Validação (`tests/run.js`):**
  - `tests/run.js`: **`195/195`** (`0` falhas), `tests/suite50.js`: **`50/50`**, `tests/extra.js`: **`58/58`**, `qa-real.js --loopback-seed`: **`5 PASS | 0 FAIL`** (`0 fugas`), invariantes intactos (`0 !important`, `0 blur`, `0 animate-ping/pulse`, `0` Tailwind hardcoded em JS/HTML, `307` silent `catch {}`).

## MacStream v6.7 — Proteção MP4 0ms vs Remux, `sleep`/`wake` macOS, Throttle Térmico de Preload, `metaTimeoutMs` & Tail-Probe em Seek
- **Fase 1 — Proteção da Reprodução MP4 0ms contra Remux/Re-tag Paralelo e Overwrite (`engine/remux-helpers.js`, `engine.js`):**
  - `createRemuxManager` passa a receber `hasActiveNativeStream` (`activeStreamRefs.size > 0`) e `isKeyActiveInStream`.
  - `triggerAutoRemuxIfNeeded` e `drainDeferredRemuxOnce` diferem `forceReRemux` (`retag-hvc1` / `dual-audio-mismatch`) enquanto a chave está em stream ativo (sem fazer `fs.renameSync` por cima do ficheiro em leitura e sem starvation de outros itens na fila).
  - Remux de outros episódios durante reprodução MP4 0ms corre com `playbackActive = true` (`-threads 1` em bateria / `-threads 2` em AC e `os.setPriority(pid, 10)`), nunca `-threads 0`.
- **Fase 2 — Suporte Nativo macOS `sleep`/`wake` (`main.js`, `preload.js`, `engine-process.js`, `engine.js`, `renderer/js/events-init.js`):**
  - Registados listeners `powerMonitor.on('suspend')` e `powerMonitor.on('resume')` em `main.js` com propagação para o processo do motor (`power-resume`) e renderer (`power-state` via `preload.js`).
  - Adicionado `engine.onResume()` (com cooldown de `3s`) para re-anunciar torrents incompletos via `kickTorrentWires` + `dht.announce` e limpar `_msStallSince = 0`.
- **Fase 3 — Throttle Térmico Adaptativo do Preload em Paralelo (`engine/torrent-lifecycle.js`, `engine.js`):**
  - `preloadTorrent` cria torrents de preload com `uploads: 2` (em vez de `8`), mantém `1.5 MB/s` enquanto o primário está `< 99%` (incluindo Season Packs) e aplica throttle suave (`2 MB/s` em bateria, `4.5 MB/s` em AC) quando o primário está `>= 99%` com MP4 0ms ativo, libertando (`-1`) quando não há reprodução ativa.
- **Fase 4 — `metaTimeoutMs` Configurável & Limpeza de Trackers (`engine/torrent-lifecycle.js`, `engine/http-router.js`, `engine/media-utils.js`, `scripts/qa-real.js`):**
  - `startTorrent` e `/start` aceitam `metaTimeoutMs` com clamp `5000..60000` (default `20000`); `scripts/qa-real.js` envia `metaTimeoutMs` alinhado com `--meta-timeout-sec`.
  - Removidos 4 trackers UDP obsoletos de `TRACKERS` em `engine/media-utils.js`.
- **Fase 5 — Tail-Probe `moov`/`Cues` em Seek & Refinamento *Piecewise* (`engine/torrent-helpers.js`, `renderer/js/subtitles-sync.js`):**
  - `prioritizeFilePieces` marca a cauda `1 MB` (`moov`/`Cues`) também em `byteOffset > 0` apenas se alguma peça da cauda faltar no `bitfield`.
  - `ssAlignPiecewise` refina o corte comercial para `hi - lo > 60` com passo `Math.max(15, Math.floor((hi - lo) / 5))`.
- **Fase 6 — Testes Comportamentais `[186]`–`[190]` & Validação (`tests/run.js`):**
  - `tests/run.js`: **`190/190`** (`0` falhas), `tests/suite50.js`: **`50/50`**, `tests/extra.js`: **`58/58`**, invariantes intactos (`0 !important`, `0 blur`, `0 animate-ping/pulse`, `0` Tailwind hardcoded em JS/HTML).

## MacStream v6.6 — Re-tag HEVC `hvc1` para Cache Existente, `silencedetect` Multi-Janela Rápido & Harness `qa:real:torrent` Isolado
- **Fase 1 — Re-tag Lossless `hev1 → hvc1` em `.mp4` Já em Cache (`engine/remux-helpers.js`):**
  - `planRemuxStrategy` deteta `.mp4`/`.m4v` HEVC com `videoTag === 'hev1'` já existentes na cache (`mp4ExistsValid: true`, `remuxReady: true`) quando `!entry.remuxing` e `entry.remuxVideoTag !== 'hvc1'`, aplicando a guarda de disco `1.25×` e agendando `{ action: 'retag-hvc1', forceReRemux: true }` lossless para ativar descodificação HW no Intel UHD 617.
  - `triggerAutoRemuxIfNeeded` alarga a sonda de faixas a `.mp4`/`.m4v` sem `entry.remuxVideoTag`, agenda `scheduleDeferredRemux(..., { forceReRemux: true })` também para `action === 'retag-hvc1'` e persiste `entry.remuxVideoTag` no manifesto.
- **Fase 2 — `silencedetect` Multi-Janela Rápido em Surround 5.1 (`engine/audio-probe.js`):**
  - `serveSilencedetect` recalcula `resolveDirectPath(winStart)` por janela e usa plano rápido de 2 tentativas por janela em surround (`startSec: FC -30dB → mix -25dB` → `altStart = startSec + 150: FC -30dB → mix -25dB` apenas se `< 2` intervalos e dentro da duração), com early-exit imediato em `>= 3` intervalos e retorno/cache de `usedStart`.
- **Fase 3 — Harness Opt-In `npm run qa:real:torrent` 100% Isolado (`package.json`, `scripts/qa-real.js`):**
  - Adicionado script `"qa:real:torrent": "node scripts/qa-real.js --torrent"` que corre exclusivamente numa diretoria temporária `os.tmpdir()/macstream-qa-torrent-*` limpa em `finally` (nunca toca na cache real).
  - Suporta `--magnet=`, `--file-idx=`, `--duration-sec=`, `--meta-timeout-sec=`, `--use-cache-magnet` e `--keep-tmp`, com redação de privacidade (`redactPath`, `redactMagnet`), skip limpo (`exit 0`) sem magnet, 5 fases sequenciais (Arranque/Meta, Curva/Stalls, Range 206 Head & Tail-Probe, Faixas/Remux, Stop/Leaks/Permissões `0o600`) e helpers puros exportados (`analyzeTorrentSamples`, `analyzeStopReport`).
- **Fase 5 & 6 — Testes Comportamentais `[179]`–`[185]` & Validação (`tests/run.js`):**
  - Atualizado teste `[173]` para o plano surround rápido de v6.6 e adicionados 7 testes 100% comportamentais (`[179]`–`[185]` → **`185/185`** em `tests/run.js`, **`50/50`** em `tests/suite50.js`, **`58/58`** em `tests/extra.js`), incluindo geração real de `.mp4` HEVC `hev1` temporário para validar `scripts/qa-real.js` em sub-processo sem mutações.
  - Invariantes preservados: `0 !important`, `0 backdrop-filter: blur`, `0 animate-ping/animate-pulse`, `0` classes Tailwind hardcoded em JS/HTML, `engine.js` em `1232` linhas.

## MacStream v6.5 — Precisão Acústica DTS 5.1, HEVC HW `hvc1` (Intel UHD 617), Guarda de Disco & Modularização de Remux
- **Fase 1 — `silencedetect` Adaptativo para DTS 5.1 / BluRay (`engine/audio-probe.js`, `scripts/qa-real.js`):**
  - Extraído helper puro `buildSilenceFilterChain({ isSurround, useCenterChannel, thresholdDb })` em `engine/audio-probe.js`.
  - `serveSilencedetect` executa retry adaptativo ordenado em faixas surround (`FC @ -30dB → -25dB → -22dB → mix @ -30dB → -25dB`), abortando em `res.destroyed` ou assim que `bestIntervals.length >= 3`, preservando sempre o melhor resultado (`centerChannel`, `thresholdDb`, `attempts`), com `stderr` limitado a `256 KB` e cleanup de `close`/`error`.
  - `scripts/qa-real.js` adota a mesma estratégia adaptativa `FC`/`mix` e testa janela alternativa `t=240s` quando `t=90s` devolve `< 2` intervalos em episódios `> 300s`.
- **Fase 2 — Deteção de `videoTag` (`hev1` vs `hvc1`) & Modularização de Remux (`engine/media-utils.js`, `engine/remux-helpers.js`, `engine.js`, `scripts/qa-real.js`):**
  - `parseTracksFromStderr` extrai `videoTag` (`hev1`, `hvc1`, `avc1`, ou `undefined` quando ausente).
  - Criado módulo coeso `engine/remux-helpers.js` (`406` linhas) com `selectPreferredRemuxAudio`, `needsHevcHvc1Retag`, `shouldForceDualAudioReRemux`, `planRemuxStrategy`, `buildRemuxFfmpegArgs`, `shouldFallbackFromAacAt` e `createRemuxManager` — reduzindo `engine.js` de **`1459 → 1231` linhas** (`-228` linhas, meta `<= 1360`).
  - Ficheiros `.mp4`/`.m4v` HEVC com tag `hev1` passam a planear `'retag-hvc1'` lossless (`-c:v copy -tag:v hvc1 -c:a copy -movflags +faststart`) para ativar descodificação HW no Intel UHD 617, gravando `entry.remuxVideoTag = 'hvc1'`.
  - `scripts/qa-real.js` reporta `tag=` no probe e distingue `[WARN] HEVC hev1` de `[PASS] HEVC hvc1`.
- **Fase 3 & 7 — Guarda de Espaço Livre em Disco & Observabilidade (`engine/remux-helpers.js`, `engine.js`, `engine/http-router.js`, `renderer/js/player-progress.js`):**
  - Validação prévia de `diskFreeBytes` contra `1.5× length` (`remux`) ou `1.25× length` (`retag-hvc1`): em espaço insuficiente, adia sem lançar FFmpeg, grava `entry.remuxSkippedReason = 'low-disk'` e limpa automaticamente quando o espaço recupera.
  - Exposto `remuxSkippedReason` / `remuxVideoTag` em `/cache-info`, resumo `cache.diskFreeBytes` / `cache.remuxSkippedLowDisk` em `/report` e na linha de telemetria de `copyDiagnosticReport()`.
- **Fase 4 & 5 — Auditoria & Testes Comportamentais `[172]`–`[178]` (`tests/run.js`):**
  - Confirmado `forceReRemux` diferido seguro (sem apagar `.remux.mp4` até `renameSync` atómico) e `serveTranscode` sem `pan=mono|c0=FC` na reprodução e com `-tag:v hvc1` em HEVC.
  - Adicionados 7 testes 100% comportamentais (`[172]`–`[178]` → **`178/178`** em `tests/run.js`, `50/50` em `tests/suite50.js`, `58/58` em `tests/extra.js`); `catch {}` vazios em **`314`** (`<= 316`); invariantes preservados (`0 !important`, `0 blur`, `0 animate-ping|pulse`, `0` Tailwind hardcoded, `16` hexes fora de `tokens.css`).

## MacStream v6.4 — Qualidade Real de Visualização, Dual-Audio MP4 0ms, HUD vs Legendas & `qa:real`
- **Dual-Audio 100% em Cache sem Re-Remux Infinito (`engine.js`, `engine/torrent-lifecycle.js`, `engine/http-router.js`, `renderer/js/player-engine.js`, `renderer/js/player-tracks.js`, `renderer/js/player-progress.js`, `renderer/js/player.js`):**
  - Adicionado `selectPreferredRemuxAudio(tracks)` (prefere `eng` sobre dobragens `rus`/etc. e diálogo sobre comentários) em `triggerAutoRemuxIfNeeded`, mapeando `-map 0:v:0 -map 0:a:<idx>?` e persistindo `remuxAudioIdx`, `remuxAudioLang` e `remuxAudioCount` no manifesto.
  - Propagação consistente de `remuxAudioIdx`/`remuxAudioLang` em `/start` e `/status`, comparação real `audioMatchesRemux()` em `player-engine.js` e `player-tracks.js` (evitando expulsão de `MP4 0ms` para `compat` quando `eng` é a faixa `#1`), e `describePlayerWaitStatus()` corrigido para nunca mostrar *"remux em tempo real"* quando `remuxReady === true`.
  - Remux diferido automático (`forceReRemux`) para `.remux.mp4` antigos sem `remuxAudioIdx` em dual-audio, sem apagar o ficheiro original nem bloquear a reprodução atual.
- **HUD Inferior vs Legendas (`renderer/styles/base.css`, `renderer/js/player-progress.js`, `renderer/js/player-engine.js`):**
  - Substituído `translateY(-72px)` por `translateY(calc(-1 * var(--ms-hud-offset, 140px)))` (e `-18px` com HUD oculto), calculado dinamicamente por `updateHudSubtitleOffset()` com `ResizeObserver` em `#playerBottomHud` e limpeza em `beforeunload`.
- **Arranque P2P & Downloads Lentos (`engine/torrent-lifecycle.js`, `engine/torrent-helpers.js`, `engine.js`):**
  - `startTorrent` lança até 2 `altMagnets` após `4.5s` também quando `ready === true && numPeers === 0`, sem nunca matar um primário saudável com `numPeers > 0`, e regista telemetria compacta em `LOG` (`/report`) para arranques `> 2500 ms` ou trocas para `alt`.
  - `stallTimer` em `engine.js` força `tracker.update()` + `dht.announce()` quando `ready === true && numPeers === 0` (`> 8 s`, cooldown `15 s`); `prioritizeFilePieces` alarga o tail-probe (`512 KB–1 MB`) para `Cues` em `.mkv`.
- **Sincronização de Legendas (`renderer/js/subtitles.js`, `renderer/js/events-player.js`):**
  - `resolveCalibrationAudioIdx()` envia a faixa real (`state.compat.audio` / `remuxAudioIdx` / `eng`) para `/vad`, `/silencedetect` e `/whisper-anchor`; feedback honesto em confiança baixa (`⚠ Confiança baixa (0.0s)`) e reset rápido a `0,0s` ao clicar no badge.
- **Fase 7 — Melhorias Adicionais Confirmadas no Código:**
  - Corrigido o fecho de token em `pollTelemetry` no hot-swap `compat → MP4 0ms` (`token = switchTok` + sincronização de `state.engineInfo`), evitando timer zombi de 1.5s após a troca para `MP4 0ms`.
  - Corrigido `applyPreferredAudioTrack` (`player-tracks.js`) e `playerAudioSelect` (`player-progress.js`) para reconhecer `remuxAudioIdx` e regressar a `MP4 0ms` quando a faixa selecionada já está remuxada.
- **QA Real Read-Only & Testes (`scripts/qa-real.js`, `package.json`, `tests/run.js`, `tests/e2e/suites/player-ui.js`):**
  - Criado `npm run qa:real` (100% read-only sobre a cache real: integridade, probe `ffmpeg-static`, deteção dual-audio `rus`/`eng`, energia RMS em memória, TTFB Range 206, `silencedetect` e verificação `--ms-hud-offset`).
  - Adicionados 6 testes comportamentais (`[166]`–`[171]` → `171/171` em `tests/run.js`) incluindo guarda de regressão do hotfix de áudio `07c4c3c` e asserção Playwright E2E de `--ms-hud-offset`.

# HANDOFF — MacStream v6.3 Modularização do Motor, Offline Ponta-a-Ponta, Suite50 Comportamental & Tokens CSS (2026-12-30)

## Resumo Atual (v6.3 — Pós-`b8b3fbe`)
- **Fase 1 — Modularização Real de `engine.js` (`engine/torrent-helpers.js`, Dim 8 — P1):**
  - Extraídas 9 funções coesivas de torrents (`pickFile`, `collectMatchingExternalSubs`, `clearTorrentSelections`, `prioritizeFilePieces`, `startReadAheadPump`, `findExistingTorrent`, `kickTorrentWires`, `injectMetadataIntoTorrent`, `attachWireMetadataHelper`) + `activePumps` para o novo módulo `engine/torrent-helpers.js` (`createTorrentHelpers`).
  - `engine.js`: **`1610 → 1390` linhas** (**`-220` linhas**, meta `>= 200`), sem alterar assinaturas públicas, rotas HTTP nem `activeStreamRefs`.
- **Fase 2 — Resiliência Offline Ponta-a-Ponta (Dim 7 — P1):**
  - `renderer/js/catalog-streams.js` (`fetchAndInjectBrowserTorrent`): curto-circuito offline com `0` chamadas `fetch()` e sem poluir `_injectedHashes`.
  - `renderer/js/catalog-detail.js` (`fetchStreamsFor` & `fetchPtSubtitleHintsForSelection`): curto-circuito offline com `0` chamadas `fetch()`, devolvendo apenas fontes em cache de `state.episodeCacheItems` (ou `[]`).
  - `renderer/js/iptv.js` (`playIptvChannelById`, `loadIptvStreamOnVideo`, `showIptvPlaybackProblem`): bloqueia escalada multi-estágio e ciclos de reconexão em `state.isOffline === true`, mostrando aviso claro em `pt-PT` (`Sem ligação à Internet — TV em Direto indisponível`).
- **Fase 3 — Transformação Comportamental de `tests/suite50.js` (Dim 6 & 8 — P1):**
  - Evolução de **`1/50 → 18/50` testes comportamentais reais** (meta `>= 15/50`), cobrindo `engine/torrent-helpers.js`, `engine/disk-serve.js` (HTTP 416 / 206), `parseTracksFromStderr`, `detectIntroFromSilenceLog`, `convertSrtToVtt` e motor HTTP real (`/status`, `/cache`, `/iptv-close`, `/stream`, `/user-state`, `/clear`).
- **Fase 4 — Consolidação de Tokens CSS (`50 → 17` hexes fora de `tokens.css`, Dim 6 — P2):**
  - Adicionados tokens cinema-scope em `renderer/styles/tokens.css` (`--ms-on-dark-ink`, `--ms-cinema-*`) e classes semânticas em `components.css`; migrados todos os 15 `#f5f4f0`, hexes de superfície redundantes, 3 regras legadas em `base.css`, os 4 `bg-[#...]` de `renderer/index.html` e os 4 `bg-[#090d16]` de `player-progress.js`.
  - Hexes fora de `tokens.css`: **`50 → 17`** (`-33`, meta `<= 25`); `renderer/index.html` mantém apenas `#000` (cinema-scope).
- **Fase 5 — Higiene de `catch {}` Silenciosos Críticos (Dim 8 — P2):**
  - Substituídos **31** `catch {}` silenciosos em I/O, manifesto e metadados (`engine.js`, `engine/torrent-helpers.js`, `engine/http-router.js`) por `console.warn` contextual (preservando `ENOENT`, `AbortError`, `destroy()`/`kill()` silenciosos): **`341 → 310`** (meta `<= 320`).
- **Fase 6 — Testes Comportamentais `[159]`–`[165]` & Validação:**
  - `node tests/run.js`: **`165/165`** (`0` falhas — novos `[159]`–`[165]` 100% comportamentais).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas, **`18/50`** comportamentais reais).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - Invariantes preservados: `0 !important`, `0 backdrop-filter: blur`, `0 animate-ping/animate-pulse`, **`0`** Tailwind de cor hardcoded em `renderer/js/` e `renderer/index.html`.
  - Pendente no macOS local: `npx playwright test`, `npm run dist`, instalação em `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v6.2 Curto-Circuito Offline em Trailers, Zero Tailwind Hardcoded em `index.html` & Alinhamento de Telemetria (2026-12-30)

## Resumo Atual (v6.2 — Pós-`fbbc64d`)
- **Fase 1 — Curto-Circuito Offline em Trailers (Dim 7 — P1):**
  - `renderer/js/catalog-trailer.js` (`resolveTrailerId`): aceita `opts` opcional e consulta `state.isOffline` / `window.state.isOffline`; quando offline devolve imediatamente o `ytId` em cache ou embutido (`item.trailers` / `item.trailerStreams`) ou `null` sem disparar `fetch()` ao Cinemeta nem ao TMDB (sem poluir a cache LRU com `null` offline).
- **Fase 2 — 2.ª Vaga de Tokens Semânticos em `renderer/index.html` (Dim 6 — P1):**
  - `renderer/styles/components.css`: adicionadas classes utilitárias semânticas puras (`.ms-dot-accent`, `.ms-border-accent`, `.ms-border-warn`, `.ms-focus-accent:focus`) sem `!important` nem hex hardcoded.
  - `renderer/index.html`: redução de classes Tailwind de cor hardcoded **`46 → 0`** (`-46`, **-100%**, meta `<= 15`), eliminando todas as 10 ocorrências de `focus:border-indigo-500`, HUD do player (`ms-inset-card`), badges de alerta/cura (`ms-badge-warn`, `ms-dot-warn`), botões (`ms-btn-danger`, `ms-btn-warn`, `ms-badge-accent`, `ms-btn-primary`) e bordas (`ms-border-accent`, `ms-border-warn`), preservando integralmente `#000000` no cinema-scope e todos os IDs `el.*`.
- **Fase 3 — Consistência `state.isOffline` em Diagnóstico (Dim 8 — P2):**
  - `renderer/js/player-progress.js` (`copyDiagnosticReport`): `isNetOffline` combina `navigator.onLine === false` com `Boolean(state && state.isOffline)`, garantindo `Rede: Offline` consistente no relatório `/report` sem afetar as redações de segredos nem `/Users/<nome>/ → ~/`.
- **Fase 4 — Testes Comportamentais `[154]`–`[158]` & Validação:**
  - `node tests/run.js`: **`158/158`** (`0` falhas — novos `[154]`–`[158]` 100% comportamentais).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - Invariantes preservados: `0 !important`, `0 backdrop-filter: blur`, `0 animate-ping/animate-pulse`, **`0`** Tailwind de cor hardcoded em `renderer/js/` e **`0`** em `renderer/index.html`.
  - Pendente no macOS local: `npx playwright test`, `npm run dist`, instalação em `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v6.1 Curto-Circuito Offline Completo & 1.ª Vaga de Tokens em `index.html` (2026-12-30)

## Resumo Atual (v6.1 — Pós-`996ee4c`)
- **Fase 1 — Curto-Circuito Offline Completo no Renderer (Dim 7 — P1):**
  - `renderer/js/catalog.js` (`syncCatalogFromApis`): retorna imediatamente quando `state.isOffline === true`, preservando o catálogo guardado sem disparar `fetch()` nem spinner.
  - `renderer/js/iptv.js` (`prefetchSportsAndPtEpg`): retorna imediatamente quando `state.isOffline === true`, evitando pedidos HTTP de EPG em background.
  - `renderer/js/events-settings.js` (`checkForAppUpdates`): retorna imediatamente em modo offline sem consultar a API do GitHub; quando `manual === true`, mostra `showToast('📡 Sem ligação à Internet — não foi possível verificar atualizações', 'warn')`.
  - `renderer/js/subtitles.js` (`loadOnlineSubtitles`): em `state.isOffline === true`, preserva eventuais legendas embutidas/locais do torrent e salta os pedidos externos (OpenSubtitles, SubDL, Stremio, Cinemeta).
- **Fase 2 — 1.ª Vaga de Tokens Semânticos em `renderer/index.html` (Dim 6 — P1):**
  - Redução de classes Tailwind de cor hardcoded em `renderer/index.html`: **`132 → 46`** (`-86`, **-65,2%**, meta `<= 80`), mantendo todos os IDs `el.*` intactos e `0` classes Tailwind de cor em `renderer/js/`.
- **Fase 3 — Testes Comportamentais `[149]`–`[153]` & Validação:**
  - `node tests/run.js`: **`153/153`** (`0` falhas — novos `[149]`–`[153]` 100% comportamentais).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - Invariantes preservados: `0 !important`, `0 backdrop-filter: blur`, `0 animate-ping/animate-pulse`, `0` Tailwind hardcoded em `renderer/js/`.
  - Pendente no macOS local: `npx playwright test`, `npm run dist`, instalação em `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v6.0 Zero Tailwind Hardcoded em JS, Navegação ⌘K por Setas & Curto-Circuito Offline no Catálogo (2026-12-30)

## Resumo Atual (v6.0 — Pós-`30c00ee`)
- **Fase 1 — Zero Classes Tailwind de Cor Hardcoded em `renderer/js/` (`19 → 0`, Dim 6 — P1):**
  - `renderer/js/catalog-cache.js` (`2 → 0`): `bg-emerald-400 → ms-dot-ok`, `text-slate-400 → ms-text-muted`.
  - `renderer/js/catalog-home.js` (`2 → 0`): `text-slate-100` / `group-hover:text-indigo-300` → `ms-text-ink`.
  - `renderer/js/catalog.js` (`3 → 0`): `bg-slate-900 → ms-skeleton-block`, botões de cartão → `ms-btn-ok` / `ms-btn-danger`.
  - `renderer/js/core.js` (`4 → 0`): `showToast` usa `ms-badge-danger` (suportando `'error'`/`'err'` e `'success'`/`'ok'`) com limpeza completa de classes anteriores.
  - `renderer/js/events-init.js` (`1 → 0`): `text-slate-300 → ms-text-ink-2`.
  - `renderer/js/iptv-render.js` (`3 → 0`): `text-amber-400 → ms-text-warn`, `text-indigo-400 → ms-text-accent`, `bg-red-600 → ms-badge-danger`.
  - `renderer/js/player-progress.js` (`2 → 0`): barra de progresso de episódio → `ms-progress-track` + `ms-dot-warn`.
  - `renderer/js/player.js` (`1 → 0`) e `renderer/js/subtitles.js` (`1 → 0`): removida classe `bg-slate-900` das `<option>` de legendas.
  - Total final em `renderer/js/`: **`19 → 0`** (**-100%**, verificado automaticamente pelo teste `[147]`).
- **Fase 2 — Navegação por Setas (`ArrowDown`/`ArrowUp`) na Pesquisa `⌘K` (Dim 9 — P1):**
  - `renderer/js/player-progress.js`: `ArrowDown` no input foca a 1.ª opção `role="option"` (protegendo `blur` quando o foco entra no popover); `ArrowDown`/`ArrowUp` nas opções navegam circularmente com `preventDefault()`; `Escape` fecha e devolve foco ao input.
- **Fase 3 — Curto-Circuito Offline no Catálogo (Dim 7 — P2):**
  - `renderer/js/catalog-grid.js`: `catFetchPage` em `state.isOffline === true` serve diretamente da `CineDB` (`catalog_cache`) se disponível ou devolve `null` imediatamente (incluindo `s.special === 'imdb'`) com `0` chamadas a `fetch()`.
- **Fase 4 — Testes Comportamentais `[144]`–`[148]` & Validação:**
  - `node tests/run.js`: **`148/148`** (`0` falhas — novos `[144]`–`[148]` 100% comportamentais, cobertura comportamental >80%).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - Invariantes preservados: `0 !important`, `0 backdrop-filter: blur`, `0 animate-ping/animate-pulse`.
  - Pendente no macOS local: `npx playwright test`, `npm run dist`, instalação em `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v5.9 Resiliência Offline, Teclado ⌘K, Telemetria de Rede & Cauda Final de Tokens (2026-12-30)

## Resumo Atual (v5.9 — Pós-`8673e96`)
- **Fase 1 — Resiliência Offline & Retoma Automática (Dim 7 — P1):**
  - `renderer/js/events-init.js`: inicializado `state.isOffline = (typeof navigator !== 'undefined' && navigator.onLine === false)` e registados listeners `window` `offline`/`online` idempotentes — em `offline` marca `state.isOffline = true` e mostra toast discreto (`📡 Sem ligação à Internet — conteúdo em cache continua disponível`); em `online` (apenas quando regressa de offline) repõe `state.isOffline = false`, mostra toast de recuperação (`🟢 Ligação à Internet restaurada`) e dispara `guardedPoll()` imediato respeitando `state.appMode !== 'iptv' || state.playingContext`.
- **Fase 2 — Ativação por Teclado (`Enter`/`Space`) na Pesquisa `⌘K` (Dim 9 — P1):**
  - `renderer/js/player-progress.js`: criado helper local `bindOptionKeyboard` + `wireOptionRow` aplicado a todos os resultados `data-qcmd`, `data-cacheidx`, `data-cidx` e `data-iidx` (`role="option" tabindex="0"`), garantindo ativação via `Enter`/`Space` (`preventDefault()` em `Space`), sem duplicar `mousedown`/`click` e ignorando eventos originados em botões filhos (`data-splay`).
- **Fase 3 — Observabilidade & Cauda Final de Tokens Semânticos (Dim 6 & 8 — P2):**
  - `renderer/js/player-progress.js`: `copyDiagnosticReport` inclui agora `| Rede: Online` / `| Rede: Offline` na linha-resumo legível de telemetria `/report`, preservando integralmente a redação de `/Users/<nome>/ → ~/`, `tmdbApiKey` e `subdlApiKey`.
  - Redução da cauda final de classes Tailwind de cor hardcoded em `renderer/js/`: **38 → 19** (`-19`, **-50%**, meta `<= 20`):
    - `renderer/js/catalog-detail.js`: **5 → 0** (`-5`, `ms-skeleton-block`, `ms-dot-warn`, `var(--ms-accent)`, `var(--ms-ok-border)`)
    - `renderer/js/catalog-grid.js`: **5 → 0** (`-5`, `ms-badge ms-badge-ok` / `ms-badge-accent`)
    - `renderer/js/events-player.js`: **5 → 0** (`-5`, `ms-text-ink-2`, `ms-btn-primary`, `ms-btn-ok`)
    - `renderer/js/player-audio.js`: **4 → 0** (`-4`, `ms-btn-ok`)
- **Fase 4 — Testes Comportamentais `[139]`–`[143]` & Validação:**
  - `node tests/run.js`: **`143/143`** (`0` falhas — novos `[139]`–`[143]` 100% comportamentais).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - Invariantes preservados: `0 !important`, `0 backdrop-filter: blur`, `0 animate-ping/animate-pulse`.
  - Pendente no macOS local: `npx playwright test`, `npm run dist`, instalação em `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v5.8 A11y Painel de Cache & ⌘K, 3.ª Vaga de Tokens Semânticos & `visibilitychange` (2026-12-30)

## Resumo Atual (v5.8 — Pós-`88cc543`)
- **Fase 1 — Acessibilidade no Painel de Cache & Pesquisa `⌘K` (P1):**
  - `renderer/js/catalog-cache.js`: adicionados `aria-label` descritivos em `pt-PT` a todos os botões dinâmicos de `buildCacheEntryRow` (abrir, pausar/retomar, pré-carregar seguinte, limpar série, apagar da cache) e ao botão `🧹 Série` do grupo; cabeçalhos de grupo de série (`.ms-cache-group-header`) passam a expor `role="button"`, `tabindex="0"`, `aria-expanded`, `aria-label` dinâmico e ativação por `Enter`/`Space`.
  - `renderer/js/player-progress.js`: adicionados `role="option"` e `tabindex="0"` aos resultados `⌘K` (`data-qcmd`, `data-cacheidx`, `data-cidx`, `data-iidx`).
- **Fase 2 — 3.ª Vaga de Tokens Semânticos em `renderer/js/` (P2):**
  - `renderer/styles/components.css`: adicionadas classes semânticas baseadas exclusivamente em `var(--ms-*)` (`.ms-badge-danger`, `.ms-dot-ok`, `.ms-dot-warn`, `.ms-dot-danger`, `0` hexes, `0 !important`).
  - Redução total de classes Tailwind de cor hardcoded em `renderer/js/`: **76 → 38** (`-38`, **-50%**, meta `<= 45`):
    - `renderer/js/player-progress.js`: **11 → 2** (`-9`)
    - `renderer/js/iptv.js`: **9 → 0** (`-9`)
    - `renderer/js/events.js`: **7 → 0** (`-7`, + removido `bg-[#0b0f19]`)
    - `renderer/js/events-settings.js`: **6 → 0** (`-6`, badges `Online`/`Offline`)
    - `renderer/js/player-engine.js`: **6 → 0** (`-6`, `p2pStatusDot`)
    - `renderer/js/catalog-cache.js`: `text-amber-300 → ms-text-warn` (`-1`)
- **Fase 3 — Responsividade ao Regressar ao Foco (`visibilitychange` — P2):**
  - `renderer/js/events-init.js`: adicionado listener `visibilitychange` que dispara `guardedPoll()` imediatamente quando `!document.hidden && (state.appMode !== 'iptv' || state.playingContext)` (zero novos timers).
- **Fase 4 — Testes Comportamentais `[134]`–`[138]` & Validação:**
  - `node tests/run.js`: **`138/138`** (`0` falhas — novos `[134]`–`[138]` 100% comportamentais).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - Invariantes preservados: `0 !important`, `0 backdrop-filter: blur`, `0 animate-ping/animate-pulse`.
  - Pendente no macOS local: `npx playwright test`, `npm run dist`, instalação em `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v5.7 Ativação por Teclado em Cartões, Cleanup `beforeunload` Completo & 2.ª Vaga de Tokens Semânticos (2026-12-30)

## Resumo Atual (v5.7 — Pós-`5f5b651`)
- **Fase 1 — Acessibilidade Real de Teclado em Controlos Dinâmicos (P1):**
  - `renderer/js/catalog-detail.js`: criado helper reutilizável `bindButtonKeyboard(el)` (garante `tabindex="0"`, ativa `click()` em `Enter`/`Space` com `ev.preventDefault()` em `Space`, e ignora eventos de controlos filhos `BUTTON`/`INPUT`/`SELECT`/`TEXTAREA`/`A`); aplicado aos cartões de episódio e de fonte (`role="button"`).
- **Fase 2 — Cleanup Completo de `beforeunload` (P2):**
  - `renderer/js/events-init.js`: adicionada limpeza explícita de `state.upNextTimer` e `state.home.heroTimer` em `beforeunload`, juntando-se aos restantes timers já limpos na v5.6.
- **Fase 3 — 2.ª Vaga de Tokens Semânticos em `renderer/js/` (P2):**
  - Redução total de classes Tailwind de cor hardcoded em `renderer/js/`: **121 → 76** (`-45`, meta `<= 80`):
    - `renderer/js/player.js`: **21 → 1** (`-20`, `setSubCalibBadge` + `updatePlayModePillsUI`)
    - `renderer/js/core.js`: **14 → 4** (`-10`, `showToast`)
    - `renderer/js/catalog-grid.js`: **12 → 5** (`-7`)
    - `renderer/js/catalog.js`: **11 → 3** (`-8`, + `aria-label` nos botões `✓` e `✕` dos cartões)
- **Fase 4 — Testes Comportamentais `[129]`–`[133]` & Validação:**
  - `node tests/run.js`: **`133/133`** (`0` falhas — novos `[129]`–`[133]` 100% comportamentais).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - Invariantes preservados: `0 !important`, `0 backdrop-filter: blur`, `0 animate-ping/animate-pulse`.
  - Pendente no macOS local: `npx playwright test`, `npm run dist`, instalação em `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v5.6 Polling/Timers em Background, Cleanup `beforeunload`, Tokens Semânticos & A11y Dinâmica (2026-12-30)

## Resumo Atual (v5.6 — Pós-`7eb9133`)
- **Fase 1 — Polling & Timers em Background (CPU/Bateria Intel 2019 — P1):**
  - `renderer/js/core.js`: `window.__msEpgPrefetchInterval` passa a guardar `if (document.hidden || state.appMode !== 'iptv') return;` antes de `prefetchSportsAndPtEpg()`.
  - `renderer/js/player-engine.js`: adicionado `clearInterval(state.telemetryTimer)` + `if (document.hidden) return;` no modo Stremio server e `if (document.hidden) return;` no modo WebRTC (mantendo a guarda já ativa em `pollTelemetry`).
  - `renderer/js/events-init.js`: `window.__msEpisodeCacheInterval` passa a ignorar ticks em `document.hidden || (state.appMode === 'iptv' && !state.playingContext)`; `beforeunload` limpa explicitamente `bootTimer`, `window.__msEpisodeCacheInterval`, `window.__msEpgPrefetchInterval`, `state.telemetryTimer`, `state.progressSaveTimer` e `stopIptvWatchdogLoop()`.
- **Fase 2 — Migração de Tokens Semânticos em `renderer/js/` (P2):**
  - Redução de classes Tailwind de cor hardcoded nos 3 maiores ficheiros JS (**110 → 25**, **-77,3%**):
    - `renderer/js/catalog-detail.js`: **53 → 5** (`-48`)
    - `renderer/js/player-progress.js`: **32 → 11** (`-21`)
    - `renderer/js/iptv.js`: **25 → 9** (`-16`)
  - Substituídas exclusivamente classes com equivalente direto em `components.css`/`tokens.css` (`ms-text-*`, `ms-badge-*`, `ms-btn-primary`, `ms-btn-ghost`).
- **Fase 3 — Acessibilidade Dinâmica em Controlos Gerados (P2):**
  - `renderer/js/player-progress.js`: `#skipIntroBtn` atualiza `aria-label` em `pt-PT` com o tempo de salto (`"Saltar introdução para MM:SS"` / `"+Ns"`) ao ficar visível; linhas de episódios e botões `▶ Ver` passam a incluir `aria-label` descritivo.
  - `renderer/js/catalog-detail.js`: cartões de episódios e de fontes recebem `role="button"` e `aria-label` em `pt-PT`.
  - `renderer/js/iptv.js`: botões `.iptv-view-mode-btn` expõem `aria-pressed` e `#iptvExpandTheaterBtn` atualiza `aria-label` dinâmico em `pt-PT`.
- **Fase 4 — Testes Comportamentais `[124]`–`[128]` & Validação:**
  - `node tests/run.js`: **`128/128`** (`0` falhas — novos `[124]`–`[128]` 100% comportamentais).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - Invariantes preservados: `0 !important`, `0 backdrop-filter: blur`, `0 animate-ping/animate-pulse`.
  - Pendente no macOS local: `npx playwright test`, `npm run dist`, instalação em `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v5.5 Throttling DOM UHD 617, Caps de Memória `hls.js`, Dedup `O(n)` & Sidebar IPTV (2026-12-30)

## Resumo Atual (v5.5 — Pós-`bcd524b`)
- **Fase 1 — Throttling DOM em Playback UHD 617 (P1):**
  - `renderer/js/player-progress.js` (`onPlayerTimeUpdate` e `updateBufferBar`): referências `#playerPlayedBar`, `#playerFastSeekBadge` e `#playerBufferBar` mantidas em cache local (com invalidação segura se `isConnected === false`); evitadas mutações DOM redundantes em `playerCurrentTime`, `playerDurationTime`, `playerSeekInput` e `playerPlayedBar` quando o segundo ou o milésimo (`Math.round(frac * 1000)`) não mudou; `updateBufferBar()` limitada a no máximo 1x a cada `500 ms` em reprodução (imediata quando `v.paused`) e sem reescrever `style.width` repetido.
- **Fase 2 — Limites de Memória `hls.js` / Multi-View (P2):**
  - `renderer/js/iptv.js` (`loadIptvStreamOnVideo`): adicionados `maxMaxBufferLength: 40` e `backBufferLength: 15` (mantendo `maxBufferLength: 20` e `enableWorker: false`) para conter RAM nos ecrãs primário e secundário do Multi-View.
  - `renderer/js/player-engine.js` (`attachMediaSource`): adicionados `maxBufferLength: 30`, `maxMaxBufferLength: 60` e `backBufferLength: 30` (mantendo `enableWorker: true`).
- **Fase 3 — Deduplicação `O(n)` no Catálogo & A11y/Tokens na Sidebar IPTV (P2):**
  - `renderer/js/catalog-grid.js` (`catLoadMore`): `seen` `Set` elevado para fora do ciclo de rondas/fontes e atualizado incrementalmente via `seen.add(it.imdbId)`, eliminando reconstruções repetidas `O(k·n)`.
  - `renderer/js/iptv-render.js` (`renderIptvPortalsSidebar`): adicionado `aria-label` (e `title`) dinâmico em `pt-PT` nos botões `data-pin-cat` (`"Fixar pasta no topo"` / `"Desafixar pasta"`) e substituídas classes Tailwind hardcoded (`text-amber-400`, `bg-amber-500/20 text-amber-300`, `text-slate-500`, `hover:text-amber-300`) por tokens semânticos (`ms-text-warn`, `ms-badge ms-badge-warn`, `ms-text-muted`).
- **Fase 4 — Testes Comportamentais `[119]`–`[123]` & Validação:**
  - `node tests/run.js`: **`123/123`** (`0` falhas — novos `[119]`–`[123]` 100% comportamentais).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - Invariantes preservados: `0 !important`, `0 backdrop-filter: blur`, `0 animate-ping/animate-pulse`, `30` `aria-label` estáticos em `index.html` + `2` dinâmicos em `iptv-render.js`.
  - Pendente no macOS local: `npx playwright test`, `npm run dist`, instalação em `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v5.4 Paginação IPTV `cards`, Focus Trap `#detailModal` & Telemetria Privada em Diagnóstico (2026-12-30)

## Resumo Atual (v5.4 — Pós-`7047b47`)
- **Fase 1 — Paginação Incremental, Tokens & A11y na Vista `cards` do IPTV (P1):**
  - `renderer/js/iptv-render.js`: substituído `groups.slice(0, 120)` por limite incremental `state.iptvCardsLimit` (início `60`, botão `"Mostrar mais canais (+60 de N restantes)"` quando há mais canais), com reset automático de `iptvCardsLimit` e `iptvEpgLimit` para `60` sempre que a categoria, portal ou pesquisa mudar (`_iptvExplorerFilterKey`).
  - Substituídas as classes `text-emerald-400` e `bg-gradient-to-r from-indigo-500 to-emerald-400` na vista `cards` por tokens semânticos (`--ms-ok`, `--ms-accent`); adicionado `aria-label` descritivo em `pt-PT` (`Adicionar aos favoritos` / `Remover dos favoritos`) aos botões `data-fav-card`.
- **Fase 2 — Focus Trap em `#detailModal` (P2):**
  - `renderer/js/ui-components.js`: ligado `setupModalFocusTrap` a `#detailModal` (6 modais protegidos), com guarda `!playerOpen` para nunca roubar foco ao `#playerModal` quando o vídeo é lançado a partir dos detalhes.
- **Fase 3 — Resumo Legível & Redação de Privacidade em `copyDiagnosticReport` (P2):**
  - `renderer/js/player-progress.js`: adicionada linha-resumo legível de telemetria (`RAM RSS/Heap MB`, `Bateria ON/AC`, `Streams refs/pumps/deferred`, `FFmpeg ativos`), redação automática de caminhos `/Users/<nome>/` para `~/`, e **correção extra integrada**: redação também de `state.subdlApiKey` (e `console.warn` contextual em falhas inesperadas).
- **Fase 4 — Testes Comportamentais `[114]`–`[118]` & Validação:**
  - `node tests/run.js`: **`118/118`** (`0` falhas — novos `[114]`–`[118]` 100% comportamentais).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - Invariantes preservados: `0 !important`, `0 backdrop-filter: blur`, `0 animate-ping/animate-pulse`, `48` hexes totais fora de `tokens.css`/`tailwind.css` (todos de escopo escuro/cinema-scope), `30` `aria-label` estáticos em `index.html` + `aria-label` dinâmico nos favoritos IPTV.
  - Pendente no macOS local: `npx playwright test`, `npm run dist`, instalação em `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v5.3 Gestão Térmica/Bateria, Telemetria Local `/report`, Focus Trap em Modais & Paginação EPG (2026-12-30)

## Resumo Atual (v5.3 — Pós-`93eb9cf`)
- **Fase 1 — Poupança Térmica & Bateria Real no Intel 2019 (P1):**
  - `main.js` & `engine-process.js`: integrado `powerMonitor.isOnBatteryPower()` no arranque/restart do `utilityProcess` e eventos `on-battery`/`on-ac` enviando `{ type: 'battery', on: Boolean }` para `engine.setBattery(...)`.
  - `engine.js`: `triggerAutoRemuxIfNeeded` passa a usar `-threads 1` quando `batteryMode && playbackActive` (ou `2` em bateria inativa), e `setBattery(on)` ajusta suavemente `client.maxConns` (`60` em bateria vs `120` em AC) sem interromper reprodução ou downloads primários.
- **Fase 2 — Telemetria Local de Custo Zero em `/report` (P2):**
  - `engine.js` & `engine/http-router.js`: `/report` expõe agora `memory: { rssBytes, heapUsedBytes }`, `streams: { activeStreamRefs, activePumps, deferredRemux }` e `ffmpegProcs: { remux, transcode, iptv, intro, envelope, probe }`, preservando todos os campos existentes.
- **Fase 3 — Acessibilidade por Teclado: Focus Trap & Restauro de Foco (P2):**
  - `renderer/js/ui-components.js`: adicionado helper reutilizável `setupModalFocusTrap(modalEl)` (`window.setupModalFocusTrap`), com `MutationObserver`, circulação de `Tab`/`Shift+Tab` dentro de elementos focáveis visíveis e restauro automático de `document.activeElement` ao fechar; ligado a `#settingsModal`, `#shortcutsModal`, `#magnetModal`, `#xtreamModal` e `#trailerModal`.
- **Fase 4 — Paginação EPG & Polimento de Tokens CSS (P2/P3):**
  - `renderer/js/iptv-render.js`: limite incremental `state.iptvEpgLimit` (início `60`, botão "Mostrar mais canais (+60)" quando há mais canais) e substituição das classes `text-emerald-400`/`from-indigo-500`/`text-indigo-300` por tokens semânticos (`--ms-ok`, `--ms-accent`, `--ms-accent-text`).
  - `renderer/styles/base.css`: migrado `color: #ffffff` em `video::cue` para `var(--ms-accent-ink)` (`48` hexes totais fora de `tokens.css`/`tailwind.css`, mantendo `#000000` cinema-scope, `0 !important`, `0 backdrop-filter: blur` e `0 animate-ping/animate-pulse`).
- **Fase 5 — Testes Comportamentais `[109]`–`[113]` & Validação:**
  - `node tests/run.js`: **`113/113`** (`0` falhas — novos `[109]`–`[113]` 100% comportamentais).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - Pendente no macOS local: `npx playwright test`, `npm run dist`, instalação em `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v5.2 I/O Assíncrono Coalescido, Cache TTL de `stat`, IPC Assíncrono, `0o600` em Backups & Tokens CSS (2026-12-30)

## Resumo Atual (v5.2 — Pós-`1df23a6`)
- **Fase 1 — I/O Assíncrono Coalescido & Cache de `stat` no Motor (P1):**
  - `engine.js` (`saveCacheManifest` + `flushCacheManifestSync`) & `engine/http-router.js` (`/stop`, `/pause`, `/clear`): `saveCacheManifest()` passa a coalescer escritas num debounce curto (`250 ms`) com serialização assíncrona (`_manifestWriting`/`_manifestDirty`) via `fs.promises.writeFile` + `rename` com permissão `{ mode: 0o600 }` em `cache-state.json` e `.bak` (com `console.warn` contextual se `.bak` falhar com erro != `ENOENT`). `flushCacheManifestSync()` garante persistência síncrona imediata em `engine.stop()`, `/stop`, `/pause` e `/clear`.
  - `engine.js` (`resolveLocalFilePath` + `isFileRangeOnDisk`): introduzida cache LRU curta com TTL (`2000 ms`, teto `120` via `engine/bounded-cache.js`), invalidada em `saveCacheManifest()`, `evictCacheEntry()` e remux; removido o `fs.existsSync(localPath)` duplicado em `isFileRangeOnDisk()`.
  - `engine.js` (`pruneOrphanPackFilesAsync`): a limpeza diferida em `enforceCachePolicy` usa agora `fs.promises` (sem bloquear o tick principal), preservando `activeHashes`, `remuxProcs`, `cacheManifest.items` e `.remux.mp4.tmp` recente (`< 30 min`), e o `_pruneTimer` passa a ser limpo em `engine.stop()`.
  - **Correções extras integradas:** protegido `user-state.json.bak` em `pruneOrphanCacheFiles()` (`engine.js`) e `/clear` (`engine/http-router.js`).
- **Fase 2 — Desbloqueio do Renderer: IPC Assíncrono de Estado (P2):**
  - `main.js` & `preload.js`: adicionado `ipcMain.handle('save-user-state', ...)` assíncrono (`isTrustedIpcSender`, limite `10 MB`, `sanitizeBackupObject`, escrita atómica `0o600` via `fs.promises`) exposto como `window.macstreamApp.saveUserState(...)`.
  - `renderer/js/core.js` (`syncUserStateToDisk`) & `renderer/js/events-init.js`: saves normais usam `POST /user-state` com fallback assíncrono `app.saveUserState(...)` (zero chamadas `saveUserStateSync` em saves normais e sem duplicação redundante); `saveUserStateSync` fica reservado exclusivamente ao evento `beforeunload`.
- **Fase 3 — Hardening de Permissões, Tokens CSS & Observabilidade (P2/P3):**
  - `engine/user-state.js` (`maybeWriteAutoBackup` + `saveUserStateToDisk`): backups diários `_backups/user-state-YYYY-MM-DD.json` gravados com `{ mode: 0o600 }`, `console.warn` em erros de remoção (!= `ENOENT`), e **bug extra corrigido**: `saveUserStateToDisk` passa agora a sanitizar `addons` com `sanitizeBackupObject` (impedindo `__proto__`/`constructor` em disco e backups).
  - `renderer/styles/views.css` & `renderer/styles/components.css`: migrados mais **4** `#ffffff` para `var(--ms-accent-ink)` (hexes custom CSS `48 → 44`, total incluindo `index.html` `55 → 51`), preservando `#000000` cinema-scope, `0 !important`, `0 backdrop-filter: blur` e `0 animate-ping/animate-pulse`.
- **Fase 4 — Testes Comportamentais `[104]`–`[108]` & Validação:**
  - `node tests/run.js`: **`108/108`** (`0` falhas — novos `[104]`–`[108]` 100% comportamentais).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - Pendente no macOS local: `npx playwright test`, `npm run dist`, instalação em `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v5.1 Hardening Legendas/FFmpeg, Timers/LRU, Persistência `0o600`+.bak, Tokens CSS & Acessibilidade (2026-12-30)

## Resumo Atual (v5.1 — Pós-`a63db5b`)
- **Fase 1 — Estabilidade de Rede de Legendas & FFmpeg `/detect-intro` (P1):**
  - `engine/http-router.js` (`fetchSubdlBuf` em `/subdl-dl` e `/opensubs-dl`): guarda única `fin`/`abort`, `r.on('error', abort)`, `dlReq.on('timeout', abort)`, `setTimeout` explícito (`6500ms` / `6000ms`), aborto com `dlReq.destroy()` acima dos limites (`4 MB` / `2 MB`) e validação de fronteiras ZIP (`cdOffset >= 0 && cdOffset < eocd`, `cdCount <= 256`, `p + 46 + nameLen <= buf.length`).
  - `engine/http-router.js` (`/detect-intro`): teto de `256 KB` no acumulador `stderr`, `killIntro()` idempotente em `res.close`/`res.error` com `clearTimeout(to)` e remoção de `introProcs`, além de `console.warn` contextual nos blocos críticos.
- **Fase 2 — Timers/Streams de Read-Ahead & Cache LRU de Trailers (P2):**
  - `engine.js` (`startReadAheadPump`) e `engine/http-router.js` (`/stop`, `/pause`, `/clear`): cleanup idempotente `_msCleanup` (limpa `clearTimeout(to)`, remove de `activePumps` e destrói stream anterior), `to.unref()` para não prender o event loop, e limpeza explícita no `stop()` e rotas de paragem.
  - `renderer/js/catalog-trailer.js`: `trailerCache` migrado para política LRU com teto `TRAILER_CACHE_MAX = 100` (promoção em leituras hit e eviction da entrada mais antiga).
- **Fase 3 — Segurança & Persistência de Dados do Utilizador (P2):**
  - `engine/user-state.js`: escrita atómica com permissão `0o600` em `user-state.json` e cópia de segurança atómica `user-state.json.bak` (`0o600`) quando há estado significativo; recuperação automática via `.bak` em `loadUserStateFromDisk()` antes de recorrer aos backups diários; sanitização anti-prototype-pollution (`sanitizeBackupObject`) aplicada a cada item de `r.addons`; `console.warn` em falhas de leitura/escrita.
- **Fase 4 — Design System, Acessibilidade & Diagnóstico I/O (P3):**
  - `renderer/styles/views.css` & `renderer/styles/components.css`: migrados **18** hexes hardcoded para tokens semânticos (`--ms-accent`, `--ms-accent-hover`, `--ms-accent-ink`, `--ms-ok`), reduzindo hexes custom de **66 → 48** (preservando `#000000` cinema-scope, `#f5f4f0` em overlays escuros e `0 !important` / `0 backdrop-filter: blur` / `0 animate-ping|animate-pulse`).
  - `renderer/index.html`: adicionados `aria-label` descritivos em `pt-PT` a **14** botões só-ícone sem alterar nenhum `id` DOM.
- **Fase 5 — Testes Comportamentais `[99]`–`[103]` & Validação:**
  - `node tests/run.js`: **`103/103`** (`0` falhas — novos `[99]`–`[103]` 100% comportamentais).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - Pendente no macOS local: `npx playwright test`, `npm run dist`, instalação em `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v5.0 Hardening IPTV/HTTP, Encapsulamento `_testHooks`, LRU Suave & Tokens CSS (2026-12-30)

## Resumo Atual (v5.0 — Pós-`864b9b5`)
- **Fase 1 — Estabilidade de Rede, IPTV & Streaming (P1):**
  - `engine/iptv-proxy.js`: adicionados listeners `res.on('error')` em `handleIptvRemux` e `startFfmpegRemux`, guarda `upRes.on('error')` pré-handoff e durante o pipe `pipeFromStream` (destruindo `ff`, `upReq`, `upRes` e limpando `iptvProxyReqs`), além de guardas `!res.headersSent && !res.writableEnded` nos ramos de erro/timeout de `handleIptvProxy` e `handleIptvRemux`.
  - `engine/media-utils.js`: `httpGetFollowRedirects` reforçado com guarda única `settled`/`done`, `res.on('error', abortAndFinish)`, destruição do socket em timeout/excesso de tamanho (>6 MB) ou redirects esgotados e limpeza consistente de `timer`.
- **Fase 2 — Segurança, Encapsulamento & Eficiência LRU (P2):**
  - `engine.js`: `_testHooks` exposto apenas quando `isTestEnv || process.env.MACSTREAM_TEST_HOOKS === '1'` (oculto em produção).
  - `engine/ssrf-guard.js`: `dohCache` migrado de `.clear()` brusco (`> 500`) para eviction LRU suave (`getBoundedMap`/`setBoundedMap`, teto 250).
  - `engine/vad-probe.js`, `engine/whisper-anchor.js` & `engine/audio-probe.js`: leituras de `tracksCache` migradas para `getBoundedRecord` (renovação LRU); guardas `res.headersSent` adicionadas em `serveEnvelope` e `serveSilencedetect`.
- **Fase 3 — Observabilidade & Feedback Seguro (P2):**
  - `renderer/js/player-progress.js`: `console.warn` contextual em falhas de `/cache-remove` (`!res.ok && res.status !== 409` ou erro de rede), mantendo `409` silencioso.
  - `main.js`: `sanitizeBackupObject` aplicado também em `save-user-state-sync` e `icloud-export-backup` (além de `icloud-restore-backup`), preservando `warnSafeStorageUnavailable()`.
- **Fase 4 — Design System & Testes Comportamentais `[94]`–`[98]` (P3):**
  - `renderer/styles/views.css`: migração cirúrgica de hexes com equivalente direto em `tokens.css` (`--ms-accent`, `--ms-accent-ink`, `--ms-ok`, `--ms-warn`) preservando integralmente o `#000000` cinema-scope do player e zero `!important`/`backdrop-filter: blur`.
  - Validação: `98/98` (`node tests/run.js`), `50/50` (`node tests/suite50.js`), `58/58` (`node tests/extra.js`). Pendente no macOS local: `npx playwright test`, `npm run dist`, `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v4.9 Estabilidade P1 (DoH/VAD/Streams), Caches LRU & Timer Cleanup (2026-12-30)

## Resumo Atual (v4.9 — Pós-`d577331`)
- **Fase 1 — Estabilidade P1 (DoH Double-Callback, Download Silero VAD & Streams de Vídeo):**
  - `engine/ssrf-guard.js`: adicionada guarda `done` / `finish()` em `resolveViaDoh` para garantir callback único mesmo em `timeout` + `destroy()` + `error`, e adicionado listener `res.on('error', finish)`; exportado `resolveViaDoh` para testes comportamentais diretos.
  - `engine/vad-probe.js`: `downloadFileWithRedirects` endurecido com guarda `settled`, helper `fail(err)` (destrói `req`/`out`, limpa `destTmp` ignorando `ENOENT` e regista `console.warn` em falhas reais de I/O) e listener `res.on('error', fail)` antes de `res.pipe(out)`.
  - `engine/disk-serve.js` & `engine/http-router.js`: adicionados listeners `res.on('error', onClientAbort)` em `serveDiskFileRange`, `serveFile` e `/extsub` para destruir o stream subjacente e libertar `activeStreamRefs` exatamente 1 vez em abortos `EPIPE`/`ECONNRESET`.
- **Fase 2 — Controlo de RAM LRU & Limpeza de Timers (P2):**
  - `engine.js`: `stop()` limpa explicitamente `client._msStallTimer` com `clearInterval` antes de `client.destroy()`; `_testHooks` expõe `getClient` / `getClientIfAny` para validação comportamental.
  - `engine/media-utils.js`: `torrentBufCache` limitado a **16 entradas** via `getBoundedMap` / `setBoundedMap` (`engine/bounded-cache.js`).
  - `engine/ffmpeg-transcode.js`: `keyframeCache` limitado a **120 entradas** via `getBoundedRecord` / `setBoundedRecord`.
  - `engine/media-probe.js`, `engine/audio-probe.js` & `engine.js`: `tracksCache` limitado a **60 entradas** e `videoHashCache` limitado a **60 entradas** via `getBoundedRecord` / `setBoundedRecord`.
- **Fase 3 — Testes Comportamentais `[89]`–`[93]` & Validação Real:**
  - `node tests/run.js`: **`93/93`** (`0` falhas — novos `[89]`–`[93]` 100% comportamentais).
  - `node tests/suite50.js`: **`50/50`** (`0` falhas).
  - `node tests/extra.js`: **`58/58`** (`0` falhas).
  - `npx playwright test`: **`8/8`** (`0` falhas).
  - Invariantes preservadas: `0 !important`, `0 backdrop-filter: blur`, integridade DOM Teste 30, isolamento `${infoHash}:${fileIdx}` e `activeStreamRefs`, zero novos pacotes npm.

---

# HANDOFF — MacStream v4.8 Estabilidade P1 (IPTV/Sub/Transcode), Limites de RAM LRU & Segurança Defensiva (2026-12-30)

## Resumo Atual (v4.8 — Pós-`d6c0f37`)
- **Fase 1 — Estabilidade P1 (IPTV, Legendas Embutidas & Live Transcode):**
  - `engine/iptv-proxy.js`: adicionados listeners `upRes.on('error')`, `upRes.on('end')` e `res.on('error')` no ramo passthrough não-m3u8 de `handleIptvProxy` (além de destruição segura de `res` em `upReq.on('error')`), libertando `iptvProxyReqs` e evitando crash do `utilityProcess` em `ECONNRESET`.
  - `engine/media-probe.js`: `serveEmbeddedSub` drena `ff.stderr` com buffer limitado a 2 KB (elimina deadlock do pipe de 64 KB em faixas corrompidas ou baseadas em imagem); `computeFileVideoHash` regista e liberta apenas as peças `_critical` marcadas por si quando `readSlice` conclui ou expira.
  - `engine/audio-probe.js`: `serveTranscode` aguarda o primeiro chunk de `ff.stdout` antes de emitir cabeçalhos `200` (mantendo `HEAD` imediato e `X-MacStream-Source`), aplicando fallback automático `aac_at → aac` via `resolveAacEncoder(true)` + `shouldFallbackFromAacAt` se `aac_at` falhar na inicialização em macOS x64 sem perder a proteção de `activeStreamRefs`.
- **Fase 2 — Controlo de RAM, Limpeza de Timers & Corridas (P2):**
  - `engine/bounded-cache.js`: helper reutilizável LRU/FIFO (`getBoundedRecord`, `setBoundedRecord`, `getBoundedMap`, `setBoundedMap`) aplicado a `netFetchedHashes` em `main.js` (cap 16), `envelopeCache` e `silenceCache` em `engine/audio-probe.js` (cap 30) e `extractedSubCache` em `engine/media-probe.js` (cap 30).
  - `main.js`: `clearTimeout(t)` em `fetchTorrentViaChromiumNet` movido para bloco `finally` após `await r.arrayBuffer()` para proteger contra bodies pendurados.
  - `engine.js` & `engine/http-router.js`: extraído `clearDeferredRemuxQueue()` (esvazia `deferredRemuxQueue` e limpa `deferredRemuxTimer`) e invocado em `/stop`, `/clear` e `stop()`.
  - `engine/torrent-lifecycle.js`: `startTorrent` e `preloadTorrent` removem explicitamente `onReady` e `onError` via `removeListener` num único `finish()`, eliminando listeners órfãos.
- **Fase 3 — Segurança Defensiva & Higiene de Código (P3):**
  - `engine/backup-sanitize.js` & `main.js`: sanitização recursiva anti-prototype-pollution (`__proto__`, `constructor`, `prototype`) aplicada em `icloud-restore-backup` antes de devolver `data` ao renderer.
  - Adicionados `console.warn` contextuais apenas nos caminhos críticos tocados (I/O em `main.js`, rede em `fetchTorrentViaChromiumNet`, spawn/extração em `media-probe.js` e fallback `aac_at` em `audio-probe.js`).
- **Fase 4 — Testes Comportamentais `[84]`–`[88]` & Validação:**
  - `node tests/run.js`: `88/88` (`0` falhas, novos `[84]`–`[88]` 100% comportamentais).
  - `node tests/suite50.js`: `50/50` (`0` falhas).
  - `node tests/extra.js`: `58/58` (`0` falhas).
  - Pendente em macOS local: `npx playwright test`, `npm run dist`, atualização de `/Applications/MacStream.app` e `git push origin main`.

---

# HANDOFF — MacStream v4.7 Robustez do Diferimento FFmpeg, Cobertura Real & Higiene de Erros (2026-12-30)

## Resumo Atual (v4.7 — Pós-`5e2b1f9`)
- **Fase 1 — Correções P1/P2 da Auditoria de `5e2b1f9`:**
  - `engine.js`: extraído `drainDeferredRemuxOnce()` para `deferredRemuxQueue` — valida que `cacheManifest.items[k]` ainda existe, `completed === true`, `!remuxReady` e `fs.existsSync(item.localPath)` antes de lançar FFmpeg (descartando entradas obsoletas em ciclo contínuo); `evictCacheEntry()` executa `deferredRemuxQueue.delete(k)`; `playbackActive` inclui `introProcs.size > 0 || envelopeProcs.size > 0` para aplicar `-threads 2` + `nice 10` durante calibração/deteção de intro no dual-core i5.
  - `engine.js`: `cors()` expõe `X-MacStream-Fallback` em `Access-Control-Expose-Headers`.
  - `engine/http-router.js`: `/stop` persiste `primaryKey: null` e `primaryHash: null` via `saveCacheManifest()`; `/clear` limpa também `cacheManifest.primaryKey = null` e chama `saveCacheManifest()`.
  - `renderer/js/catalog-cache.js` & `renderer/js/player-progress.js`: flag explícita `state._cacheInfoLoaded` impede marcar `ctx._prevCacheCleaned = true` antes da primeira resposta válida de `/cache-info`, permitindo retentar no ciclo seguinte.
- **Fase 2 — Higiene Direcionada de Erros Silenciosos:**
  - Adicionados `console.warn` contextuais em blocos `catch` críticos de cache/disco/remux/IPTV (`engine.js`, `engine/cache-manager.js`, `engine/http-router.js`, `engine/iptv-proxy.js`), preservando silêncio em `ENOENT`/`AbortError`/`destroy()`.
- **Fase 3 — Testes Comportamentais `[81]`–`[83]`:**
  - Validado `83/83` (`node tests/run.js`), `50/50` (`node tests/suite50.js`) e `58/58` (`node tests/extra.js`).

---

# HANDOFF — MacStream v4.6 Hotfixes `291b1ee`, Hardening Onda 2 & Controlo de Recursos Intel 2019 (2026-12-30)

## Resumo Atual (v4.6 — Pós-`291b1ee`)
- **Fase 1 — Hotfixes a `291b1ee`:**
  - `renderer/js/player-progress.js`: `saveCurrentPlaybackProgress()` cruza candidatos com `state.episodeCacheItems` em memória antes de disparar `POST /cache-remove` (elimina dezenas de pedidos em séries longas); `playEpisodeTarget()` só executa `evictPrev` depois de `launchVideoPlayer(...)` e com `pick.infoHash` + `pick.fileIdx` explicitamente resolvidos e distintos de `prevHash:prevIdx` (ou `pick.directUrl`).
  - `engine.js`: `shouldFallbackFromAacAt(code, aacEnc, errTail)` (exportado) só desativa `aac_at` em falha real de encoder/AudioToolbox (`code !== 0 && code !== null` + stderr de encoder), nunca em `SIGKILL`/evicção/shutdown.
  - `engine/torrent-lifecycle.js`: se `winMagnet` estiver vazio (ex.: `.torrent` via `Buffer` em `POST /start`), reconstrói `magnet:?xt=urn:btih:${winHash}` para retoma fiável após reiniciar.
  - Limpeza: corrigidos os 5 `hidden hidden` duplicados em `renderer/index.html` e removidos `keyframeCache`/`keyframeInFlight` mortos em `engine.js` e `engine/http-router.js`.
- **Fase 2 — Controlo Global de FFmpeg (Intel 2019) & Logs Críticos:**
  - `engine.js`: `hasActiveLiveFfmpeg()` + fila diferida `scheduleDeferredRemux()` evitam que `remuxProcs` concorra por CPU no dual-core i5 enquanto `transcodeProcs` ou `iptvProcs` estão ativos (limpa timer em `stop()`).
  - Adicionados `console.warn` contextuais em blocos `catch` críticos de persistência (`engine/user-state.js`) e erro de arranque de remux (`engine.js`), mantendo silêncio em erros benignos de `destroy()`/`AbortError`.
- **Fase 3 — IPTV & Segurança Onda 2:**
  - IPTV: removidas variáveis mortas e handlers órfãos `[data-row-2nd]`/`[data-row-fav]` em `renderer/js/iptv-render.js`; `showIptvPlaybackProblem()` aguarda `/iptv-close` (com timeout de 450ms) antes de agendar reconexão (`max_connections=1`); `core.js` chama `stopIptvWatchdogLoop()` no `.catch()` do Auto-PiP.
  - Segurança: `Access-Control-Allow-Origin` restrito à origem autorizada (`null`/`file://`/`127.0.0.1`, zero `*`) em `engine.js` e `main.js`; removido fallback `?apiKey=` em `/subdl` (apenas header `X-SubDL-Key`); aplicado `lookup: createSafeDnsLookup(false)` em `/subdl-dl` e `/opensubs-dl`; aviso explícito em `main.js` quando `safeStorage.isEncryptionAvailable()` é `false`.
- **Fase 4 — Design System & UHD 617:**
  - Substituídos hexes/rgba hardcoded em `renderer/styles/base.css` por variáveis de `tokens.css` (mantendo `0 !important` e `0 backdrop-filter: blur`); removidas animações contínuas `animate-ping` (`iptv.js`) e `animate-pulse` (`catalog-grid.js`).
- **Fase 5 — Testes Comportamentais `[77]`–`[80]`:**
  - Validado `80/80` (`node tests/run.js`), `50/50` (`node tests/suite50.js`) e `58/58` (`node tests/extra.js`).

---

# HANDOFF — MacStream v4.5.1 Otimização Auto-Remux AudioToolbox, Blindagem de RAM V8 & Polimento Visual Fino (2026-12-26)

## Resumo Atual (v4.5.1 — `5ecc590`, `b9137a9`, `1b7e164` + Polimento Visual Detalhado)
- **Proteção de `.remux.mp4.tmp` & Wait Badge (`5ecc590`):** `pruneOrphanPackFiles` protege `.remux.mp4.tmp` ativos em `remuxProcs` ou com `< 30m`, evitando apagar remuxes em curso; `#playerFastSeekBadge` oculta-se automaticamente em `timeupdate` quando o vídeo está em reprodução ativa.
- **Blindagem de RAM V8 em *Season Packs* (`b9137a9`):** `storeCacheSlots` reduzido de `32` → `2` (baixa teto de memória em packs BluRay de ~1 GB para ~64 MB, eliminando *GC death spiral*); cache-hit `100%` não acorda o WebTorrent; preload diferido até `!tel.remuxing`.
- **Auto-Remux Acelerado (`1b7e164`):** `aac_at` (Apple AudioToolbox nativo em macOS) em `engine.js` e `audio-probe.js`, `-moov_size 6291456` com `+faststart` numa única passagem, threads/prioridade adaptativas (`-threads 2` + `nice 10` em reprodução; `-threads 0` em *idle*) e sondagem prévia de `.mkv` para `-c:a copy` quando o áudio já é AAC/MP3.
- **Polimento Visual Detalhado:**
  - Corrigidos Hero (`#heroTitle` sem corte no topo), semáforos macOS nativos sem duplicação (`.ms-macos-traffic-spacer`), bolinha P2P (`#headerP2pStatusDot`), utilitários em falta (`.items-baseline`, `.font-normal`, `.opacity-*`), contraste WCAG >8:1 em badges/botões vermelhos (`--ms-accent-text`, `--ms-danger-text`), cards `Continuar a Ver` (`.ms-cw-cache-pill`, `.ms-cw-progress-track`), chevrons SVG na Cache (`.ms-cache-chevron`, `.ms-cache-group-chevron`), HUD do Player estável sem saltos nem roxo legado e `::cue` legível sobre cenas claras.
- **Validação:** `188/188` testes OK (`72/72` `npm test`, `50/50` `test:suite50`, `58/58` `test:extra`, `8/8` `npx playwright test`), `/Applications/MacStream.app` e `dist/MacStream-4.0.0.dmg` atualizados.

---

# HANDOFF — MacStream v4.5.0 Uniformização Visual Total & Auditoria/Correção do Motor P2P (2026-12-25)

## Resumo Atual (v4.5.0 — Acabamento Visual 8px + 6 Blocos de Correção do Motor de Downloads)
- **Frente 1 — Espaçamentos, Alinhamento & Uniformização Total de Cards/Botões:**
  - Introduzida estrutura de modais semântica (`.ms-modal-header` com `padding: 16px 24px`, `.ms-modal-body` com `20px 24px`, `.ms-modal-title`, `.ms-modal-close`) aplicada a `#settingsModal`, `#magnetModal`, `#xtreamModal` e `#shortcutsModal`, eliminando os títulos e botões `✕ ESC` colados às bordas causados por classes Tailwind não compiladas (`px-6`, `pb-3`).
  - Uniformizados 100% dos botões e cartões legados para o Design System (`--ms-radius-sm`/`--ms-radius-md`, `.ms-btn*`): botões do Dossier (`▶ Ver agora`, `Detalhes`), miniaturas do Dossier (`.ms-dossier-subitem-img`), `#statsSurpriseBtn`, `#trailerModal` (`.ms-trailer-panel`/`.ms-trailer-close`), todos os 10 controlos do popover de Ajustes do Player (`.ms-popover-btn`), cartões de Série em Curso em `catalog-cache.js` (`.ms-cache-ep-row`, `.ms-dash-thumb-sm` sem `!important` inline) e linhas EPG em `iptv-render.js` (`.ms-epg-row`, `.ms-epg-channel-col`).
  - Substituídas classes Tailwind não compiladas (`px-6`, `py-6`, `gap-6`, `sm:px-7`, `space-y-5`, `space-y-8`, `sm:grid-cols-4`, `flex-row`, `md:flex-row`, `md:w-56`, `py-0.2`), removidas cores hardcoded `#D92B1C` e `'Space Grotesk'` inline. Mantidos zero `!important` em `renderer/styles/*.css`, zero `backdrop-filter: blur(` e 403/403 IDs DOM.
- **Frente 2 — Motor de Downloads P2P (6 Blocos de Correção & Otimização para MacBook Air Intel 2019):**
  1. **Pausa/Retoma Real por Torrent:** `/pause?hash=...` aplica `throttleDownload(0)` + `t.pause()` + `t._msPaused = true` apenas no hash pedido (sem matar reprodução ativa), e `/resume-download` repõe `throttleDownload(-1)` + `t.resume()` + `kickTorrentWires`; botão de pausa da cache em `catalog-cache.js` passa o hash exato do episódio.
  2. **Seleção de Peças & `_critical` Limpos:** `selectOnlyFile` marca `_fullFileSelectedKey` (evita `[fStart, fEnd]` duplicado em `_selections`); `prioritizeFilePieces` limpa `_critical` anterior antes de marcar a janela ativa e respeita `windowBytes` pedido (sem inflar sondagens de cauda de 512 KB para 16 MB).
  3. **Corrida `altMagnets` & Opções Uniformes:** `maxConns` afinado para `120` e opções uniformes (`strategy: 'sequential', uploads: 8, storeCacheSlots: 32`) em `startTorrent`, `altMagnets`, `preloadTorrent` e fallback de `injectMetadataIntoTorrent` (com `attachWireMetadataHelper`); corrida `altMagnets` deixa de matar alternativas quando `curPrimary` tem `0` peers até aos `12s`; `_injectedHashes` só regista após confirmação `ok: true` de `/inject`.
  4. **Auto-Remux Zero-CPU em Áudio Compatível & Remux de Preload:** `triggerAutoRemuxIfNeeded` usa `-c:a copy` quando a faixa de áudio já é AAC/MP3 compatível, corrige o `catch` de `fs.renameSync` para nunca deixar `remuxing: true` preso, e desbloqueia o remux de episódios de preload concluídos assim que o episódio primário termina.
  5. **Stall Watchdog P2P & APFS-Safe `isDiskFileTrulyComplete`:** watchdog no motor (`6s`) deteta torrents bloqueados a `0 B/s` com peers `> 0` durante `> 12s` e dispara re-announce + `kickTorrentWires` (máx. 1x/20s); `isDiskFileTrulyComplete` evita falsos negativos por compressão transparente APFS em ficheiros já confirmados completos preservando intacta a proteção `if (!torrentFile && prevCompleted === false) return false;`.
  6. **Retoma Automática no Arranque:** quando `cacheExitPolicy === 'continue'`, retoma no máximo o **1 episódio parcial mais recente** (`progress > 0.01` e `< 24h`) para evitar sobrecarga de re-hash SHA-1 simultâneo no Intel 2019.
- **Validação:** `72/72` (`npm test`, incluindo Teste 69 atualizado e novo Teste 72), `50/50` (`test:suite50`), `58/58` (`test:extra`), auditoria Chromium Dark/Light (todos os 5 modais com inset `>= 21px`, botões com raio `>= 8px`, `0` `pageerror`) e E2E `settings-shortcuts.js` reforçado com asserções de `leftInset >= 16px`, `rightInset >= 16px` e `borderRadius >= 6px`.

---

# HANDOFF — MacStream v4.4.0 Ergonomia Desktop, Performance Intel UHD 617 & Auditoria Completa (2026-12-25)

## Resumo Atual (v4.4.0 — Modais Desktop, Fluidez, Motor/Player, Silero VAD Otimizado & Persistência)
- **Frente 1 — Modais Desktop & Ergonomia:** `#settingsModal` redesenhado em 2 colunas estilo macOS System Settings (`min(92vw, 980px)` × `min(86vh, 760px)`, barra lateral fixa `224px` + conteúdo `754px`, grelha Debrid sem truncagem, loja curada 2 colunas, zero scroll horizontal); `#detailModal` com painel de fontes `clamp(380px, 36vw, 480px)`, zero sobreposição de `#closeDetailModalBtn` e scroll único de episódios; `#magnetModal` (`680px`), `#xtreamModal` (`700px`) e `#shortcutsModal` (`780px`) com botões semânticos Dark/Light, fecho no backdrop e `Escape` sequencial.
- **Frente 2 — Performance Intel UHD 617:** diffing por assinatura antes de `innerHTML = ''` na cache e em Continuar a Ver; timers pausados fora de vista (`pollEpisodeCache`, `startIptvWatchdogLoop`, `__msEpgPrefetchInterval`); `Promise.all` no arranque IndexedDB; debounce único de `250ms` na pesquisa `⌘K`; deduplicação em voo de `getSeriesEpisodesMap` e `fetchAndInjectBrowserTorrent` (com `AbortController` partilhado); `content-visibility: auto` nas listas reais (`.tv-channel-card`, `.ms-catalog-card`, `.ms-ep-row`, `.ms-stream-card`, `.ms-cache-ep-card`, `.ms-addon-row`); remoção de transições de `box-shadow` e `width`; `loading="lazy" decoding="async"` nas miniaturas.
- **Frente 3 — Motor P2P, Player, Silero VAD, IPTV & Persistência:**
  - Motor/Cache: `/start` e `/start-torrent` devolvem `mp4Url` quando `remuxReady`; `evictCacheEntry` usa `targetIdx`; `pruneOrphanPackFiles` limpa `.remux.mp4`/`.tmp` órfãos na raiz; `enforceCachePolicy` contabiliza `remuxMp4Path` e faz debounce da limpeza; `triggerAutoRemuxIfNeeded` grava manifesto em `error`.
  - Player: hot-swap `compat` → `.remux.mp4` usa `seekingExact = true` (elimina recuo de 5 s); timeout `fastCompatSeek` cancelável; `jumpToEpisode` só apaga a cache anterior após confirmar fonte seguinte; removida auto-calibração surpresa ao trocar manualmente de legenda.
  - Legendas (Silero VAD mantido e melhorado): `vad-probe.js` reutiliza `inputTensor` fora do loop PCM (zero GC churn) e reduz janela padrão de `75s` → `45s` (~40% mais rápido mantendo precisão Silero VAD); timeout de `/videohash` no arranque reduzido de `2200ms` → `900ms`.
  - IPTV: `-probesize 1M -analyzeduration 1500000` em `/iptv-remux` (zapping mais rápido); toggle `.channel-active` in-place ao trocar de canal sem limpar 5 contentores DOM.
  - Persistência: removido `BACKUP_NAME_RE` vazado em `listAutoBackups`; `beforeunload` respeita `state.privateMode`; `hydrateUserStateFromDisk` só sincroniza de volta após sucesso; `maybeWriteAutoBackup` protege snapshot diário contra encolhimento; `applyImportedUserState` restaura também `addons` e `iptvHistory`.
- **Validação:** `71/71` (`npm test`), `50/50` (`test:suite50`), `58/58` (`test:extra`), auditoria Chromium Dark/Light (`980×760`, `0` overflow, `4/4` abas sem corte, `overlaps: false`, `0` `pageerror`) e suites E2E `settings-shortcuts.js` + `detail-drawer.js` alargadas.

---

# HANDOFF — MacStream v4.3.1 Fecho da Refatoração Design System (2026-12-25)

## Resumo Atual (v4.3.1 — Cascata Limpa + Migração Semântica Completa)
- **Cascata CSS determinística sem `@layer`:** removidos `@layer ms-tokens` e `@layer ms-base` de `renderer/styles/tokens.css` e `renderer/styles/base.css` para que a ordem de carregamento (`tailwind.css` → `tokens.css` → `base.css` → `components.css` → `views.css`) prevaleça sempre sobre utilitários unlayered do `tailwind.css` sem `!important`.
- **Remoção total de `:not(#playerModal)` e da ponte legada:** `renderer/styles/editorial-theme.css` reduzido a marcador limpo (7 linhas, zero regras de especificidade de ID e zero inversões legadas).
- **Migração semântica completa (HTML + JS):** eliminadas as classes dark hardcoded fora das zonas cinematográficas (`#playerModal`, `.ms-iptv-video-stage`, `#trailerModal`) em `renderer/index.html` (`0` residuais além dos 3 semáforos macOS; 403/403 IDs preservados) e em `iptv-render.js`, `catalog.js`, `catalog-home.js`, `catalog-grid.js`, `catalog-detail.js`, `events-settings.js`, `events-player.js`, `events.js` e `core.js`, usando novos componentes `.ms-catalog-card`, `.ms-stat-card`, `.ms-season-tab`, `.ms-mood-chip`, `.ms-modal-tab`, `.ms-epg-box`, `.ms-addon-row` e `.ms-cw-body`.
- **Validação reforçada (`tests/e2e/suites/settings-shortcuts.js`):** asserções reais via `getComputedStyle()` em Dark e Light Mode também para cartões do catálogo, gaveta de detalhes, lista IPTV, `<select>`, bordas visíveis e isolamento `#000000` do player (`71/71` base, `50/50` suite50, `58/58` extra + auditoria Chromium `0` erros: `body 15.56:1`, `select 18.07:1`, `iptv 18.07:1`, `detailTitle 18.07:1`).

---

# HANDOFF — MacStream v4.3 Design System & Light/Dark UI (2026-12-25)

## Resumo Atual (v4.3 — Revolução CSS/UI)
- **Design System Modular (Zero `!important`, Zero `backdrop-filter: blur`):** `renderer/styles/editorial-theme.css` (antes 2.823 linhas com linha 6 partida que invalidava `:root, [data-theme="light"]`) foi substituído por 4 camadas limpas baseadas em tokens semânticos `--ms-*`:
  - `renderer/styles/tokens.css` (Dark Mode grafite `#0B0C0F` + Light Mode papel quente `#F5F2EB` / cards `#FFFFFF`, contraste WCAG AAA)
  - `renderer/styles/base.css` (reset, tipografia, scrollbars, legendas e regras de performance Intel UHD 617)
  - `renderer/styles/components.css` (botões `.ms-btn*`, cartões `.ms-card`/`.ms-inset-card`, modais, pósteres 2:3, Continuar a Ver, `.piece-map-mini`, popovers)
  - `renderer/styles/views.css` (Masthead, Hero Split, Painel de Cache sem cortes, Top 10/Dossier, Gaveta de Detalhes, Estúdio IPTV 2 colunas, Player isolado em `#000000`, Definições)
  - `renderer/styles/editorial-theme.css` (ponte mínima de compatibilidade Light Mode, 105 linhas, zero `!important`).
- **Migração Semântica HTML/JS:** `renderer/index.html` (403/403 IDs DOM preservados), `renderer/js/catalog-cache.js` e `renderer/js/catalog-detail.js` migrados de classes dark hardcoded para `.ms-*`.
- **Validação & Testes:** `tests/run.js` Teste 50 expandido para auditar todos os `renderer/styles/*.css`; `tests/e2e/suites/settings-shortcuts.js` reforçado com asserções reais de luminosidade e contraste WCAG via `getComputedStyle()` em Dark (`17.77:1`), Light (`15.23:1`, `<select>` `12.05:1`) e isolamento `#000000` do Player. Validado: `71/71` (`npm test`), `50/50` (`test:suite50`), `58/58` (`test:extra`) e auditoria visual Chromium Playwright (`0` erros).

---

# HANDOFF — MacStream v4.2 Final (2026-12-25)

## Resumo Atual (v4.2 Final)
- **Preload adaptativo corrigido (`engine/torrent-lifecycle.js`, `engine.js`):** `getPrimaryFileProgress()` mede o progresso do **ficheiro ativo do episódio primário** (`prim.files[prim._selectedFileIdx]` / `cacheManifest.primaryKey`) em vez de `prim.progress` (corrigindo *Season Packs*), e `releasePreloadThrottleIfPrimaryDone()` liberta automaticamente `throttleDownload(-1)` no torrent de preload assim que o episódio primário chega a 100% em disco. Validado no **Teste 71** (`tests/run.js`).
- **IPTV minimalista, robusta e ergonómica (`renderer/js/iptv.js`, `renderer/js/core.js`, `renderer/js/events.js`, `renderer/js/events-settings.js`, `engine.js`):**
  - Estúdio 2 colunas sem sidebar/botão `☰` duplicados, 4 separadores (**Portugal** por predefinição, **Desporto**, **Favoritos**, **Países** com limpeza de `iptvActivePortal = 'ALL'`), botão `↻` de atualização com feedback em toast/spinner e HUD próprio Swiss Cinema (sem `<video controls>` nativo do Chromium).
  - Novo overlay `#iptvPrimaryStatusOverlay` com estados claros (**A ligar**, **Buffering** e **Sem sinal** com botões diretos `↻ Recarregar` e `🔀 Outro Sinal`, zero `backdrop-filter: blur`).
  - Zapping por teclado (`ArrowUp`/`ArrowDown` e `PageUp`/`PageDown`) na lista filtrada (`window.__msZapIptvChannel`) e memória do último canal visto (`ms_iptv_last_ch`) ao regressar à aba TV Direto.
  - Encerramento imediato de ligações `/iptv-close` ao sair da aba TV Direto, ao fechar a janela (`sendBeacon`) e no `killAllProcs()`/`killPlaybackProcs()` do motor (proteção `max_connections=1`).
- **Player & Cache sincronizados em tempo real (`renderer/js/events-player.js`, `renderer/js/events-init.js`):** fechar o player atualiza imediatamente "Continuar a ver", contadores da dock e barra de cache (`pollEpisodeCache()`), e `engine-status: restarted` re-sincroniza `/cache-info` automaticamente com aviso discreto.
- **Qualidade & Distribuição:** `71/71` (`npm test`) + `50/50` (`test:suite50`) + `58/58` (`test:extra`) + `8/8` Playwright E2E (`187/187` total), `/Applications/MacStream.app` (`npm run dist`) e `dist/MacStream-4.0.0.dmg` (`npm run dist:dmg`).

---

Última atualização: 2026-12-25 (v4.2) — Correções dos 4 prints (clipping da cache + barra de progresso 0%–100% real, remoção da sidebar/botão ☰ SISTEMA com Modo Privado e Política de Saída movidos para Definições → Sistema, correção do motor IPTV mpegts.js + FFmpeg -f mpegts e simplificação radical da UI de TV Direto), reforço de concorrência/resiliência do motor e player (backoff exponencial + IPC engine-status, integridade APFS em findFile/evictCacheEntry, throttle adaptativo no preload secundário, guarda anti-concorrência _jumpToken/_playerAbortCtrl/_calibAbortCtrl, flush imediato de watchProgressMap em pause/seeked/fecho, feedback claro de camada/confiança de legendas) e evolução da suíte Playwright E2E (178/178 testes Node + 7/7 integração real do motor v4.2 OK).

### Novidades v4.2 (2026-12-25)
- **Print 1 (Cache visual + barra de progresso 0%–100%):** `#episodeCacheGrid` passou para `max-height: 60vh; padding-bottom: 10px;` com `flex-shrink: 0` nos cartões (elimina o corte vertical do último episódio). Em `renderer/js/catalog-cache.js`, o `pieceMap` (48/64 buckets) agora faz downsampling proporcional de 0% a 100% em 32 segmentos (corrigindo o bug em que 60% aparecia 100% verde) e o fallback sem `pieceMap` preenche exatamente `Math.round(pct * 32 / 100)` segmentos.
- **Prints 2 e 3 (Limpeza da Sidebar):** `#cineSidebar` e `#toggleCineSidebarQuickBtn` (`☰ SISTEMA`) ocultos permanentemente via `editorial-theme.css` preservando todos os IDs DOM (Teste 30). **Modo Privado** (`#settingsPrivateModeBtn`) e **Política de Saída da Cache** (`#settingsCacheExitPolicySelect`) adicionados em **Definições → Sistema** com sincronização bidirecional.
- **Print 4 (IPTV a funcionar + UI simplificada):** `renderer/js/iptv.js` corrigido para `type: 'mpegts'` com `enableStashBuffer: true` (`256 KB`) e `autoCleanupSourceBuffer: true` + watchdog `12s/9s`; `engine/iptv-proxy.js` envia `-f mpegts` + `-probesize 4M -analyzeduration 4000000` antes de `pipe:0` no `handleIptvRemux`. Barra superior e controlos de IPTV simplificados (ocultando sobreposição de badge de contagem, pílulas duplicadas e botões redundantes).
- **Resiliência do Motor, Player & Legendas:**
  - `main.js` + `preload.js` + `events-init.js`: recuperação automática do processo do motor com backoff exponencial (`[600, 1500, 3000, 6000]ms`) e notificação IPC `engine-status` com toast.
  - `engine.js` + `engine/torrent-lifecycle.js`: `findFile` valida integridade real em disco (`isDiskFileTrulyComplete`), `evictCacheEntry` remove `.remux.mp4` do `fileIdx` e diretórios `DL_DIR/<hash>` vazios, e preload secundário recebe throttle adaptativo (`1500 KB/s`) enquanto o primário `< 99%`.
  - `player.js`, `player-engine.js`, `player-progress.js`, `subtitles.js`: tokens/AbortController (`_playerAbortCtrl`, `_jumpToken`, `_calibAbortCtrl`), encerramento de FFmpeg anterior via `/stop`, transição segura `compat`→`.remux.mp4`, flush de `watchProgressMap` em `pause`/`seeked`/`closePlayer`, e feedback explícito da camada/confiança de calibração de legendas.
- **Playwright E2E (`tests/e2e/suites/`):** atualizadas as suítes `discover-home.js`, `settings-shortcuts.js`, `iptv.js`, `cache-panel.js` (teste explícito da barra de 60% com 64 buckets) e `real-video-flow.js` (clique real em `▶ Abrir` na cache, `/tracks`, `/stream-mp4`, `/transcode?start=1`, persistência de progresso, concorrência `jumpToEpisode` e limpeza `/evict` + `/cache-prune`).

---

Última atualização: 2026-12-22 - Simplificação e remoção de todas as restrições/limites de velocidade P2P, correção do bug de seleção global em Season Packs no preloadTorrent, troca automática para MP4 pronto durante reprodução, desativação por defeito de add-ons mortos/bloqueados (mantidos Torrentio + Peerflix), limpeza automática de entradas 0% (>2h) no arranque + remoção do episódio anterior ao avançar + botão rápido "Limpar 0%" (POST /cache-prune), feedback tátil/UI otimista nos botões, modularização em 7 novos módulos (subtitles-parse.js, subtitles-sync.js, iptv-channels.js, iptv-search.js, iptv-render.js, core-storage.js, core-backup.js), 196/196 testes OK, app instalada em /Applications/MacStream.app e dist/MacStream-4.0.0.dmg (137M) atualizado.

---

# RESUMO DE TRANSIÇÃO (2026-12-22)

## 1. Objetivo
Manter o MacStream v4.0.0 (Electron macOS `x86_64` para MacBook Air Intel 2019 — P2P WebTorrent + IPTV) rápido, simples e sem engasgos, com código modularizado e zero serviços pagos.

## 2. Estado Atual
- **Feito e a funcionar (196/196 testes OK, instalado em `/Applications/MacStream.app` e `dist/MacStream-4.0.0.dmg` 137 MB):**
  - Download P2P sem limites: `prioritizeFilePieces` (`engine.js`) seleciona todo o episódio `[fStart, fEnd]` (`priority: 1` no primário, `0` no preload) com `critical(...)` deslizante; `preloadTorrent` descarrega o episódio inteiro sem `throttleDownload`.
  - Bug corrigido em `engine/torrent-lifecycle.js`: `selectOnlyFile(torrent, file, priority, keepSubIdxs)` limpa sempre a seleção global `[0..fim]` em Season Packs (evitando descarregar episódios aleatórios de outras temporadas).
  - Troca automática para MP4 pronto em `renderer/js/player-engine.js`: se o `.remux.mp4` ficar pronto a meio da reprodução em `compat` (FFmpeg), muda sozinho para o MP4 no segundo exato (`state._mp4SwitchDone`), exceto se `audio > 0`.
  - Código morto removido: `PRELOAD_HEAD_BYTES`, `isPrimaryComplete`, `selectPreloadPiecesLowPrio`, `pausePreload`, `resumePreload` (`engine/torrent-lifecycle.js`), rotas `/preload-pause` & `/preload-resume` (`engine/http-router.js`), e `getBufferedAheadSec` / `shieldPausePreload` / `scheduleShieldResumePreload` (`renderer/js/player-progress.js`).
  - Add-ons por defeito em `renderer/js/core.js`: mantidos ativos `Torrentio` (`200`, 69 streams) e `Peerflix` (`200`, 2 streams); desativados `MediaFusion` (0 streams), `Comet` (`403 Forbidden`) e `ThePirateBay+` (offline).
  - Cache em disco: `MAX_TOTAL_CACHE_BYTES = 16 GB` (`6 eps`), `pruneOrphanPackFiles()` apaga entradas `0%` com `>2h` no arranque, `POST /cache-prune` exposto em `engine/http-router.js` e ligado ao botão `#pruneZeroCacheBtn` (`Limpar 0%`) em `renderer/index.html` + `renderer/js/events-player.js`, e `jumpToEpisode(1)` (`renderer/js/player-progress.js`) apaga o episódio anterior via `POST /cache-remove/:hash/:idx`.
  - UI otimista e cliques rápidos: `button:active:not(:disabled)` (`scale(0.97)`) em `renderer/styles/base.css`, remoção otimista em `.cache-evict-btn` (`renderer/js/catalog-cache.js`), e overlay de carregamento imediato em `jumpToEpisode`.
  - Modularização (7 novos ficheiros, zero regressões): `subtitles-parse.js` (127), `subtitles-sync.js` (685), `iptv-channels.js` (186), `iptv-search.js` (105), `iptv-render.js` (426), `core-storage.js` (154), `core-backup.js` (92). Tamanhos finais: `subtitles.js` `984`, `iptv.js` `1048`, `core.js` `949`, `engine.js` `1120`.
- **A meio / Em falta:** nada pendente no código. Apenas confirmação visual do utilizador em reprodução real de ponta a ponta (`S05E06 → S05E07` e botão `Limpar 0%`).

## 3. Decisões Tomadas
- **Zero restrições de download:** sem `throttleDownload` no preload, sem corte de 25 MB, sem `Modo Burst` de 2 peças (causava peers ociosos).
- **Política ao sair do player:** default `continue` (`ms_cache_exit_policy` em `catalog-cache.js` e `events-player.js`).
- **Preload:** regra única — arranca episódio completo aos `100%` em disco ou nos últimos `30 min` (`dur - cur <= 1800`).
- **Modularização:** `engine.js` (`1120` linhas) mantido como está (estável); só módulos puros extraídos para `renderer/js/` com ordem `<script defer>` preservada em `renderer/index.html`.
- **Restrição fixa:** zero serviços pagos (sem Debrid pago, sem assinatura Apple paga).

## 4. Tentado e Falhou
- `Modo Burst Inicial` (2 peças / `32 MB` com `deselect` repetido): deixava peers ociosos em packs de peças de 16 MB e foi removido.
- Remover `deselect` sem limpar seleção global `[0..fim]` em `preloadTorrent`: fez o WebTorrent descarregar 5,5 GB de episódios aleatórios de outras temporadas no pack de *Shameless*. Corrigido com `selectOnlyFile`.
- `getExistingClient` / `triggerAutoRemuxIfNeeded` removidos acidentalmente de `createTorrentLifecycle` durante limpeza de deps: quebrou o teste de isolamento de cache; restaurados imediatamente.
- Testes de fatia de string (`tests/run.js`, `tests/extra.js`) falharam após extrair `core-storage.js` e `core-backup.js` até ajustar os marcadores (`// @end-core-storage` e ordem de concatenação).

## 5. Contexto Técnico
- Stack: Electron `32.3.3` (`darwin x64`), WebTorrent `1.9.7`, `ffmpeg-static`, `onnxruntime-node@1.20.1` (`x64`), `electron-builder@24.13.3`. Sem repositório Git.
- Comandos (fora da sandbox / `BypassSandbox: true` para HTTP loopback, Electron e build):
  - `npm test` (`70/70`), `npm run test:suite50` (`50/50`), `npm run test:extra` (`58/58`), `npm run test:e2e` (`18/18`).
  - `npm run dist` (gera `dist/mac/MacStream.app` em ~20–30s).
  - `npm run dist:dmg` (gera `dist/MacStream-4.0.0.dmg`, 137 MB).
- Ficheiros principais atualizados/criados nesta sessão: `/Users/vitorreis/Documents/macstream-app/{engine.js,engine/torrent-lifecycle.js,engine/http-router.js,renderer/index.html,renderer/styles/base.css,renderer/js/core.js,renderer/js/core-storage.js,renderer/js/core-backup.js,renderer/js/iptv.js,renderer/js/iptv-channels.js,renderer/js/iptv-search.js,renderer/js/iptv-render.js,renderer/js/subtitles.js,renderer/js/subtitles-parse.js,renderer/js/subtitles-sync.js,renderer/js/player-engine.js,renderer/js/player-progress.js,renderer/js/catalog-cache.js,renderer/js/catalog-detail.js,renderer/js/events-player.js,tests/run.js,tests/suite50.js,tests/extra.js,dist/MacStream-4.0.0.dmg}`.

## 6. Trechos Críticos
- Seleção única de ficheiro: `/Users/vitorreis/Documents/macstream-app/engine/torrent-lifecycle.js` (`selectOnlyFile`).
- Troca automática para MP4 pronto: `/Users/vitorreis/Documents/macstream-app/renderer/js/player-engine.js` (`state._mp4SwitchDone`).
- Remoção do episódio anterior ao avançar: `/Users/vitorreis/Documents/macstream-app/renderer/js/player-progress.js` (`jumpToEpisode`).
- Limpeza de `0%` antigos e rota `/cache-prune`: `/Users/vitorreis/Documents/macstream-app/engine.js` (`pruneOrphanPackFiles`) e `/Users/vitorreis/Documents/macstream-app/engine/http-router.js`.

## 7. Preferências e Regras
- Idioma: **português europeu**, respostas curtas e diretas, com links `file://` clicáveis.
- Preservar todos os IDs DOM (Teste 30 em `tests/run.js`) e não depender de classes Tailwind JIT novas.
- Validar com `npm test` antes de compilar `/Applications/MacStream.app`.

## 8. Problemas em Aberto
- Mega-packs multi-temporada antigos (ex.: `Shameless S01-S11 [QxR]`) podem ter poucos seeders reais por temporada (0,3–2,8 MB/s) mesmo sem limites no código.
- Confirmação visual final do utilizador na janela da app (`S05E06 → S05E07` e remoção automática do anterior).

## 9. Próximos Passos
1. Confirmar com o utilizador como correu a utilização real da build instalada em `/Applications/MacStream.app` (`S05E06 → S05E07`, áudio, legendas PT, botão `Limpar 0%`, rapidez dos botões).
2. Caso apareça algum engasgo apenas quando o episódio seguinte vem de outro torrent, avaliar reposição de um limite simples só nesse caso.
3. Opcional: se surgir necessidade futura, criar testes dedicados para os módulos extraídos.

## 10. Acessos e Permissões
- Sandbox local: comandos HTTP loopback (`127.0.0.1`), `npm test`, `npm run test:e2e`, `npm run dist`, `npm run dist:dmg`, `ps`, `top`, `open -a` e acesso a `~/Library/Application Support/MacStream/episode-cache` exigem `BypassSandbox: true`.

---

## Histórico Anterior

Última atualização: 2026-12-19 - MacStream v4.0.0: sincronização de legendas em 3 camadas (Multi-Candidata ★ Melhor + Silero VAD v5.1.2 ONNX x64 c/ SHA-256 + Whisper 20s opcional + SubDL), motor isolado em utilityProcess, pré-carregamento anti-engasgo (cabeçalho 25 MB + teto 2 MB/s + escudo /preload-pause & /preload-resume), auto-recuperação de stalls -> compat + penalização de fontes instáveis, 70/70 testes base + 50/50 suite50 + 58/58 extra + 18/18 E2E e build dist/MacStream-4.0.0.dmg.

# HANDOFF — MacStream v4.0.0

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
- Amplificador de Áudio (`100% / 150% / 200%`) e Modo Noite via Web Audio API (`renderer/js/player-audio.js`) no popover `Ajustes`.
- Trailers integrados na ficha de Filmes/Séries (`renderer/js/catalog-trailer.js` + `#trailerModal` com `youtube-nocookie.com`).
- CSP atualizada em `renderer/index.html` (`frame-src https://www.youtube-nocookie.com`, `style-src` / `font-src` para Google Fonts) e limpeza de emojis residuais.
- Modularização completa: `engine.js` reduzido para ~1050 linhas (extraídos `http-router.js`, `torrent-lifecycle.js`, `media-probe.js`, `audio-probe.js`, `vad-probe.js`, `whisper-anchor.js`, `disk-serve.js`, `ffmpeg-transcode.js`, `media-utils.js`); `catalog.js`, `player.js` e `events.js` divididos em módulos focados.
- Sincronização de legendas em 3 camadas (`subtitles.js`, `vad-probe.js`, `whisper-anchor.js`) + 2.ª fonte opcional SubDL (`/subdl`, `/subdl-dl` com hardening ZIP `flags & 0x09 === 0`) e validação SHA-256 do modelo `silero_vad.onnx` (`v5.1.2`) em `onnxruntime-node 1.20.1` (`x64`).
- Anti-engasgo de pré-carregamento (`PRELOAD_HEAD_BYTES = 25 MB`, guarda de *Season Pack*, limite `2 MB/s` em torrents separados enquanto o atual descarrega, escudo `/preload-pause` & `/preload-resume`, e ativação imediata de wires quando o atual já está `100%` em disco).
- Auto-recuperação para modo `compat` quando `Cache MP4` ou stream direto encrava em buffer, mais penalização de fontes com múltiplos *stalls* em `pickBestStream`.

**Pendente / Opcional:**
- Build nativo `arm64` caso seja necessário para Macs Apple Silicon no futuro.
- Instalar `whisper-cli` + modelo `ggml-tiny` localmente se se quiser ativar a Camada 2 de alinhamento por transcrição.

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
- Sintaxe JS: `node --check main.js engine.js engine-process.js preload.js engine/*.js renderer/js/*.js`
- Testes base: `npm test` (**70 ok, 0 falhas, 0 ignorados**).
- Suite 50: `npm run test:suite50` (**50 ok, 0 falhas**).
- Suite Extra: `npm run test:extra` (**58 ok, 0 falhas**).
- Testes E2E: `npm run test:e2e` (**18/18 passaram**).
- Build App / DMG: `npm run dist` / `npm run dist:dmg` (`dist/MacStream-4.0.0.dmg`).

## 7. Próximo Passo Exato
Testar `dist/MacStream-4.0.0.dmg` em uso real no MacBook ou avançar para novas funcionalidades.
---

## Atualização v4.1 — Redesenho Editorial UI/UX, Segurança do Motor & Simulação E2E de Vídeo Real

### 1. Redesenho UI/UX (Swiss Cinema — Dark & Light Mode)
- **Cascata CSS & Performance Intel UHD 617:** `editorial-theme.css` reordenado após `tailwind.css` e `base.css`; removidos todos os `backdrop-blur-*` residuais (`renderer/index.html` e `renderer/js/catalog.js`), `@import` externo de Google Fonts, `animate-ping`/`animate-pulse` em estado *idle*, `transition: all` e transições que causavam *layout thrashing* (`padding-left` → `transform: translateX(4px)`).
- **7 Secções Redesenhadas:**
  - **Home/Hero:** indicador `#heroIndexCounter` (`FIG. 01 / 07 — DESTAQUE`), pausa de auto-rotação no *hover*, Dossier com `quickPlayItemDirect(lead)` (preservando retoma de séries/filmes) e campos normalizados (`rating`, `plot`, `backdrop`).
  - **Catálogo:** barra sticky `#catalogToolbarBox` e chips removíveis de filtros ativos (`#catalogActiveFiltersBar`).
  - **Cache:** medidor visual de quota (`#episodeCacheMeterBar` / `#episodeCacheMeterFill` com limiares warn/danger), resumo dinâmico (`#episodeCacheSummaryText`) e indicador P2P no Masthead (`#headerP2pStatusPill`).
  - **Detalhes, IPTV & Player:** split editorial 62/38, HUD edge-to-edge no Player (`ms-player-deck` com `−10s`/`+10s`), contraste Light/Dark unificado em todos os modais, `<select>`/`<option>`, badges sobre pósteres e `.cache-play-btn`.
  - **Definições:** organização em 4 abas (`#settingsTabsBar`: `addons`, `metadata`, `backup`, `system`) com navegação por teclado (`ArrowLeft`/`ArrowRight`) e atributos ARIA completos (`role="dialog"`, `aria-modal="true"`, `role="tablist"`, `role="tab"`, `role="tabpanel"`).
- **Invariantes preservados:** todos os 376 IDs DOM originais preservados (Teste 30 OK), zero `backdrop-filter: blur` (Teste 50 OK), CSP estrita mantida.

### 2. Bugs Reais & Segurança Encontrados e Corrigidos
1. **Confinamento de caminho (`path traversal` / symlink) em `/stream-mp4` (`engine/http-router.js`) e `findFile` (`engine.js`):** validação via `fs.realpathSync` dentro de `DL_DIR` + `st.isFile() && st.size > 0` antes de servir qualquer ficheiro do disco, mais cabeçalho `X-MacStream-Fallback: raw-stream` no fallback.
2. **Suporte completo a `.mp4` em `/stream-mp4`:** passa a verificar `entry.remuxMp4Path`, `entry.mp4Path`, `getRemuxMp4Path` e `entry.localPath` (`.mp4` concluído).
3. **ID duplicado `#clearHistoryBtn` (`renderer/index.html`) e `#surpriseBtn` em runtime (`catalog-home.js`):** renomeados para `#sidebarClearHistoryBtn` e `#statsSurpriseBtn`, eliminando empilhamento de *event listeners*.
4. **Tag `</div>` órfã em `#playerModal` (`renderer/index.html`):** removida; estrutura HTML 100% balanceada.
5. **Classes Tailwind JIT inexistentes no CSS estático:** substituídas por regras reais em `editorial-theme.css` (`.ms-header-p2p-pill`, `.ms-player-autosave-pill`, `.ms-iptv-portal-bar`, `.ms-iptv-count-badge`, `.ms-settings-body`).
6. **Retoma quebrada no Dossier & campos não normalizados (`catalog-home.js`):** corrigido `quickPlayItemDirect(lead)` e leitura de `rating`/`plot`/`backdrop`.
7. **Versão desatualizada:** `#settingsAppVersionLabel` e banner do motor atualizados para `v4.0.0` / `v4.0`.

### 3. Suíte Playwright E2E + Simulação Determinística de Vídeo Real
- `tests/e2e/sharedFixture.js`: pré-semeia um vídeo real H.264/AAC (4s MKV + faststart remux MP4 via `ffmpeg-static`) em `downloads/cache-state.json` **antes** do arranque do motor para carregar em `cacheManifest.items` em memória; adiciona `setStrictMediaErrors(true)`.
- `tests/e2e/suites/real-video-flow.js`: valida ciclo completo local sem trackers externos — `/cache-info` em memória → telemetria parcial 35% → HTTP 206 em `/stream-mp4` e `/stream` → reprodução real no `<video id="cineVideoPlayer">` (`readyState >= 2`, `videoWidth === 640`, `duration >= 3.5`, avanço real de `currentTime`, *seek* para `2.0s`, velocidade `1.25x`, atraso de legendas, *mute*) → `/evict` + `POST /cache-prune` com verificação de remoção em memória e disco (`mkvPath` e `mp4Path`).
- Suítes `discover-home.js`, `catalog-search.js`, `cache-panel.js`, `settings-shortcuts.js` e `all-in-one.spec.js` atualizadas sem qualquer `if (isVisible())` silencioso.

## MacStream v7.2 (sobre `f6c56dd`)
- **Higiene de `catch {}` silenciosos (`engine/iptv-proxy.js`, `main.js`)**: substituídos 26 blocos `catch {}` silenciosos (19 em `engine/iptv-proxy.js` e 7 em `main.js`) por `console.warn` contextualizados, reduzindo o total global de **`269 → 243`** (`<= 250`) sem spam de logs nos testes.
- **Telemetria `AudioCache` no diagnóstico (`renderer/js/player-progress.js`)**: `copyDiagnosticReport()` passa a incluir `| AudioCache: env=X sil=Y win=Z` na linha-resumo quando `/report` expõe `audioProbeCache`, preservando a redação de `/Users/<nome>/ → ~/`, `tmdbApiKey`, `subdlApiKey`, `xtreamConfig.password` e `Rede: Online/Offline`.
- **Zero asserções estáticas em `tests/suite50.js`**: convertidos os últimos 6 testes (`S38`, `S41`, `S42`, `S47`, `S49`, `S50`) para execução comportamental real em runtime (**`50/50 ok`**, **`0`** asserções estáticas sobre código-fonte, `fs.readFileSync` reduzido de `8 → 5`).
- **4 novos testes comportamentais (`tests/run.js` `[209]`–`[212]`)**: **`212/212 ok`** (diagnóstico `AudioCache` + redação, reset `ECONNRESET` em `iptv-proxy.js`, guarda `0` asserções estáticas em `suite50.js` e guarda `catch {} <= 250`).

## MacStream v7.3 (sobre `1657996`)
- **Higiene de `catch {}` silenciosos (`engine/whisper-anchor.js`, `engine/torrent-lifecycle.js`, `renderer/js/subtitles.js`, `renderer/js/player-progress.js`)**: substituídos 28 blocos `catch {}` silenciosos (7 em `whisper-anchor.js`, 10 em `torrent-lifecycle.js`, 6 em `subtitles.js`, 5 em `player-progress.js`) por `console.warn` contextualizados, reduzindo o total global de **`243 → 215`** (`<= 220`), sem spam nos testes.
- **Saída estruturada `--json` em `scripts/qa-real.js`**: suporte a `--json` em `parseCliArgs()` e `printSummary()` emitindo exclusivamente `{ summary: { pass, warn, fail, info }, results }` em `stdout` com redação de privacidade intacta.
- **4 novos testes comportamentais (`tests/run.js` `[213]`–`[216]`)**: **`216/216 ok`** (`qa-real.js --loopback-seed --json`, falhas síncronas/assíncronas em `whisper-anchor.js`, rejeição/resposta inválida em `loadOnlineSubtitles()` e guarda permanente `catch {} <= 220`).

## MacStream v7.4 (sobre `9e52d8b`)
- **Quebra da barreira dos 200 `catch {}` silenciosos (`engine.js`, `renderer/js/player.js`, `renderer/js/player-engine.js`, `renderer/js/iptv.js`)**: substituídos 24 blocos `catch {}` silenciosos (`8` em `engine.js`, `7` em `player.js`, `3` em `player-engine.js`, `6` em `iptv.js`) por `console.warn` contextualizados, reduzindo o total global de **`215 → 191`** (`<= 195`), sem spam nos testes.
- **`issues` estruturados em `--torrent --json` (`scripts/qa-real.js`)**: `runTorrentRealQa()` devolve `detectedIssues` e `printSummary(results, asJson, issues)` (agora exportado) inclui `issues` sanitizados com `redactPath()` quando presentes e omite o campo quando vazio.
- **Marco `220/220` em `tests/run.js` (`[217]`–`[220]`)**: validação de `qa-real.js --json` com cache inexistente (skip limpo em JSON puro), `printSummary()` com/sem `issues` sanitizados, resiliência de cleanup em `engine.js` sem corromper `activeStreamRefs` e guarda permanente `catch {} <= 195`.

## MacStream v7.5 (sobre `63b4799`)
- **Micro-correções da auditoria v7.4 (`engine.js`, `scripts/qa-real.js`)**: tag `[killPlayback]` corrigida em `engine.js:108-110` (incluindo `destroy iptvProxyReq`) e `redactMagnet` aplicado em conjunto com `redactPath` às mensagens de `issues` em `printSummary()`.
- **Higiene de `catch {}` silenciosos (`renderer/js/core-storage.js`, `engine/vad-probe.js`, `renderer/js/subtitles.js`, `renderer/js/player-progress.js`, `engine.js`)**: substituídos 24 blocos `catch {}` silenciosos por `console.warn` contextualizados, reduzindo o total global de **`191 → 167`** (`<= 170`), sem spam nos testes.
- **4 novos testes comportamentais (`tests/run.js` `[221]`–`[224]`)**: **`224/224 ok`** (redação de magnet+path em `printSummary`, reset de rede + limpeza `.tmp` em `engine/vad-probe.js`, recuperação de JSON corrompido em `core-storage.js` e guarda permanente `catch {} <= 170`).

## MacStream v7.6 (sobre `bb51856`)
- **Unificação de `vadCache` com LRU, `clearVadCache(prefix)` & Telemetria em `/report` (`engine/vad-probe.js`, `engine.js`, `engine/http-router.js`, `renderer/js/player-progress.js`)**: substituído o FIFO manual de `vadCache` por `getBoundedRecord` / `setBoundedRecord` (teto LRU de `30` entradas), exportados `clearVadCache(hashPrefix)` e `getVadCacheSize()`, ligados a `evictCacheEntry` e `/clear`, exposto `audioProbeCache.vad` em `GET /report` e acrescentado `vad=<n>` em `AudioCache:` no `copyDiagnosticReport()` preservando redação de privacidade.
- **Higiene de `catch {}` silenciosos (`engine/media-probe.js`, `engine/media-utils.js`, `renderer/js/core.js`, `main.js`, `engine/iptv-proxy.js`)**: substituídos 30 blocos `catch {}` silenciosos (7 em `media-probe.js`, 6 em `media-utils.js`, 6 em `core.js`, 6 em `main.js`, 5 em `iptv-proxy.js`) por `console.warn` contextualizados, reduzindo o total global de **`167 → 137`** (`<= 150`), sem spam nos testes.
- **4 novos testes comportamentais (`tests/run.js` `[225]`–`[228]`)**: **`228/228 ok`** (LRU de 30 entradas + `clearVadCache` seletivo/total + `getVadCacheSize()`, `GET /report` `audioProbeCache.vad >= 0`, `copyDiagnosticReport()` com `vad=<n>` + redação de `/Users/<nome>/` e chaves, e guarda permanente `catch {} <= 150`); `tests/suite50.js`: **`50/50`** (`0` estáticas); `tests/extra.js`: **`58/58`**; `qa-real.js --loopback-seed --json`: **`6 PASS | 0 FAIL`** (`0` fugas).

## MacStream v7.7 (sobre `fa9360c`)
- **Invalidação de `tracksCache` & `videoHashCache` + Telemetria `metaCache` (`engine.js`, `engine/http-router.js`)**: criado helper `clearProbeMetaCaches(hashPrefix = '')` (limpeza seletiva por prefixo `hash` ou `hash:idx` e limpeza total quando vazio), ligado a `evictCacheEntry` e à rota `/clear` (default `() => {}`), e exposto `metaCache: { tracks, videoHash }` em `GET /report`.
- **Higiene de `catch {}` silenciosos (`engine/audio-probe.js`, `renderer/js/subtitles.js`, `renderer/js/player-engine.js`, `renderer/js/player-progress.js`)**: substituídos 25 blocos `catch {}` silenciosos (6 em `audio-probe.js`, 7 em `subtitles.js`, 6 em `player-engine.js`, 6 em `player-progress.js`) por `console.warn` contextualizados, reduzindo o total global de **`137 → 112`** (`<= 120`), sem spam nos testes.
- **4 novos testes comportamentais (`tests/run.js` `[229]`–`[232]`)**: **`232/232 ok`** (`clearProbeMetaCaches` seletivo/total em `tracksCache` e `videoHashCache`, `/clear` a zerar `metaCache` em `GET /report`, contadores inteiros `>= 0` de `metaCache` em `GET /report` e guarda permanente `catch {} <= 120`); `tests/suite50.js`: **`50/50`** (`0` estáticas); `tests/extra.js`: **`58/58`**; `qa-real.js --loopback-seed --json`: **`6 PASS | 0 FAIL`** (`0` fugas).

## MacStream v8.0 — Release Consolidada (sobre `5419cdb`)
- **Invalidação 100% das caches em memória & Telemetria `metaCache` completa (`engine/media-probe.js`, `engine/ffmpeg-transcode.js`, `engine/media-utils.js`, `engine.js`)**:
  - Exportados `clearExtractedSubCache(hashPrefix)` / `getExtractedSubCacheSize()`, `clearKeyframeCache(hashPrefix)` / `getKeyframeCacheSize()` e `clearTorrentBufCache(hashPrefix)` / `getTorrentBufCacheSize()`.
  - Integrados em `clearProbeMetaCaches(hashPrefix)` (acionado em `evictCacheEntry()` e `/clear`), preservando `torrentBufCache` em *Season Packs* quando a evicção é por episódio (`hash:idx`).
  - Expandido `GET /report` `metaCache` para `{ tracks, videoHash, extractedSub, keyframe, torrentBuf }` e expostas as 3 caches em `_testHooks`.
- **Telemetria `MetaCache` em `copyDiagnosticReport()` (`renderer/js/player-progress.js`)**:
  - Acrescentado `| MetaCache: tr=X vh=Y sub=Z kf=W tb=K` na linha-resumo quando `/report` expõe `metaCache`, mantendo integralmente a redação de `/Users/<nome>/ → ~/`, chaves de API, `xtreamConfig.password` e `Rede: Online/Offline`.
- **Varredura final de `catch {}` silenciosos (`112 → 72`, `<= 80`)**:
  - Substituídos `40` blocos `catch {}` não-benignos por `console.warn` contextuais em `renderer/js/events.js`, `renderer/js/player.js`, `renderer/js/player-audio.js`, `renderer/js/events-init.js`, `renderer/js/catalog.js`, `engine/torrent-helpers.js`, `engine/iptv-proxy.js`, `engine/ffmpeg-transcode.js` e `main.js`, sem spam de logs nos testes.
- **5 testes comportamentais finais (`tests/run.js` `[233]`–`[237]`) & Validação Consolidada**:
  - `tests/run.js`: **`237/237 ok`** (invalidação seletiva/total das 3 caches + proteção de *Season Pack*, `/clear` a zerar todos os 5 contadores de `metaCache`, contadores inteiros `>= 0` em `GET /report`, linha `MetaCache:` + redação de privacidade em `copyDiagnosticReport()` e guarda permanente `catch {} <= 80`).
  - `tests/suite50.js`: **`50/50 ok`** (`0` asserções estáticas); `tests/extra.js`: **`58/58 ok`** (`0` estáticas); `qa-real.js --loopback-seed --json`: **`6 PASS | 0 FAIL`** (`0` fugas); invariantes CSS/HTML/DOM intactos (`0 !important`, `0 backdrop-filter: blur`, `0 animate-ping/pulse`, `0` Tailwind hardcoded).
- **Estado:** Série de auditorias e hardening concluída — **MacStream v8.0** pronto para uso diário no MacBook Air Intel 2019 após aplicação do patch e build/instalação em macOS.

## MacStream v8.1 — Áudio 5.1 `stereo-pan-v1`, Proteção de Reprodução em Disco, Compactação Pós-Remux (`remuxOnly`) & Despejo por Série/Episódio (sobre `975baaf`)
- **Correção de atenuação `-7.7/-8.1 dB` em `aac_at` para `5.1/surround` (`engine/remux-helpers.js`, `engine/audio-probe.js`):**
  - Introduzido `SURROUND_DOWNMIX_FILTER` (`pan=stereo|c0=FL+0.707*FC+0.707*BL+0.707*SL|c1=FR+0.707*FC+0.707*BR+0.707*SR,alimiter=limit=0.95`), `isSurroundAudioChannel()`, `getAacAtDownmixFilter()` e `AUDIO_MIX_TAG = 'stereo-pan-v1'`, aplicado em `buildRemuxFfmpegArgs` e `serveTranscode` (recupera `+8.0 dB` em DTS/EAC3 `5.1(side)` mantendo `~29%` mais velocidade face a `aac` nativo e nível `±0.1 dB` em `stereo`/`mono`).
  - Re-remux seguro em background para `.remux.mp4` antigos sem `remuxAudioMix === 'stereo-pan-v1'` (respeitando guarda de disco `1.5×` e `isKeyActiveInStream`).
- **Proteção de reprodução `100%` em disco durante preload de *Season Packs* (`engine/torrent-lifecycle.js`, `engine/http-router.js`, `renderer/js/player-engine.js`):**
  - `startTorrent` (cache-hit `100%`) e `releasePreloadThrottleIfPrimaryDone` mantêm o throttle térmico (`2 MB/s` bateria / `4.5 MB/s` AC) enquanto `hasActiveNativeStream()` está ativo.
  - `/stream` e `/transcode` deixam de chamar `releaseDownloadThrottle` quando o episódio pedido (`h:idx`) já está `completed: true`.
  - Em `/stream-mp4/`, o badge de espera aguarda `1500 ms` e a auto-recuperação para `compat` exige `stalls >= 2` e `10 s` (eliminando interrupções por micro-stalls de I/O).
- **Compactação pós-remux (`cleanupOriginalAfterRemux`, `remuxOnly: true`) & Despejo inteligente (`engine/remux-helpers.js`, `engine.js`):**
  - Após `.remux.mp4` validado (`code === 0`, `> 64 KB`, `>= 40%` do original, caminho distinto não partilhado e sem `activeStreamRefs` ativo — caso contrário adiado via `pendingOrigCleanup` e limpo em `releaseStreamRef`), preserva `videoHash` + `originalName`, desseleciona/liberta o torrent para impedir re-download, remove o `.mkv` duplicado (`~52%` de espaço poupado em SSD), atualiza `localPath = mp4Path` / `length = mp4Size` / `remuxOnly = true` e limpa duplicados já validados no arranque.
  - `enforceCachePolicy` prioriza episódios da mesma série ativa (`activeImdbId`) antes de outras séries e preserva o episódio mais baixo (`E05` antes de `E06`) em despejos por quota.
- **Testes `[238]`–`[244]` & Validação:**
  - `node tests/run.js`: **`244/244 ok`** (`0` falhas); `node tests/suite50.js`: **`50/50 ok`**; `node tests/extra.js`: **`58/58 ok`**; `qa-real.js --loopback-seed --json`: **`6 PASS | 0 FAIL`** (`0` fugas).

## MacStream v8.2 — Correção Falso "Visto" / Preload Precoce & Proteção de Escolha em *Season Packs* (sobre `71d0aaf`)
- **Duração real obrigatória antes de marcar "Visto" ou disparar preload (`renderer/js/player-progress.js`):**
  - `saveCurrentPlaybackProgress()` calcula `hasRealDur = knownDur > 0` e exige `hasRealDur` antes de avaliar `isNearEnd` (elimina falso `completed: true` aos `10–12 s` em MKVs em `compat` antes de `getTracks()` devolver a duração real).
  - Preload de próximo episódio exige `hasRealDurForPreload = realDur >= 300` quando baseado no tempo restante `(realDur - cur) <= 1800` (mantendo arranque imediato em `primaryDiskComplete`).
- **Proteção de *Season Packs* com peers ativos na corrida `altMagnets` (`engine/torrent-lifecycle.js`):**
  - `altMagnets` só são lançados quando `!curPrimary || primPeers === 0` (já não substitui um *Season Pack* com peers ativos escolhido pelo utilizador apenas porque os metadados demoraram `> 4.5 s` a chegar), e o ciclo vencedor exige `at.numPeers > primPeers` quando `primPeers > 0`.
- **Testes `[245]`–`[246]` & Validação:**
  - Atualizado teste legado `[70]` e adicionados `[245]` e `[246]` em `tests/run.js` (**`246/246 ok`**, `suite50.js`: **`50/50 ok`**, `extra.js`: **`58/58 ok`**).

## MacStream v8.3 — Respeito Estrito a Escolha Manual de Fonte & Limpeza de Caches `.torrent` Mortas (sobre `313e40b`)
- **Escolha manual nunca é substituída por `altMagnets` (`renderer/js/catalog-detail.js`, `renderer/js/player-engine.js`):**
  - `playScrapedStream()` marca `manualPick: true`; `switchPlayerEngineMode()` envia `altPool = []` em `/start` e `slowTimer` (12 s) deixa de auto-trocar a fonte quando o utilizador escolheu manualmente uma release específica (ex.: pack `f3cc0ba3` QxR `1.93 GB`, validado ao vivo com `29` peers e `10.1 MB/s` via `itorrents.org` em `518 ms`).
- **Remoção de caches `.torrent` mortas (`engine/media-utils.js`):**
  - Removidos `watercache.nanobytes.org` (`ENOTFOUND`) e `btcache.me` (`HTTP 403`) de `fetchCachedTorrentBuffer`.
- **Teste `[247]` & Validação:**
  - `node tests/run.js`: **`247/247 ok`**, `suite50.js`: **`50/50 ok`**, `extra.js`: **`58/58 ok`**.

## MacStream v8.4 — Bloqueio de Downgrade para `360p` & Proteção Total de `manualPick` em `tryNextSource` (sobre `c6f9eb1`)
- **Deteção de `360p` & penalização de resolução em `speedScore` (`renderer/js/catalog-detail.js`):**
  - `detectResolution()` reconhece `360p` explicitamente e `speedScore` aplica `resFactor` (`360p: 0.12`, `480p: 0.25`, `SD: 0.35`), impedindo que packs `360p` (`197 MB`, `67` seeders) ultrapassem releases `1080p` (`125` seeders).
- **`tryNextSource()` respeita `manualPick` e preserva resolução HD (`renderer/js/player.js`):**
  - Em `manualPick: true`, `tryNextSource(..., manual=false)` retorna `false` imediatamente (cobre `startTimer`, `v.onerror` e erro de `/start` de uma só vez, mantendo o botão manual `"Outra fonte"` e o fallback `engine → compat` no mesmo ficheiro).
  - Em auto-fallback a partir de `4K`/`1080p`/`720p`, filtra primeiro candidatos HD antes de aceitar SD/`360p`.
- **Teste `[248]` & Validação:**
  - `node tests/run.js`: **`248/248 ok`**, `suite50.js`: **`50/50 ok`**, `extra.js`: **`58/58 ok`**.

## MacStream v8.5 — Eliminação do Loop Infinito de `destroy` (180 ms) em Mega-Packs (`injectMetadataIntoTorrent`) (sobre `a600e21`)
- **Causa-raiz real de `HTTP 504` / `0 fontes` em `f3cc0ba3` (`QxR`, `221` ficheiros, `1.93 GB`, `125` seeders) (`engine/torrent-helpers.js`, `engine/torrent-lifecycle.js`):**
  - Quando `ready` de um mega-pack demorava `> 180 ms` (`~637 ms` em `f3cc0ba3`), o timer de fallback `180 ms` em `injectMetadataIntoTorrent()` destruía o torrent e recriava-o com `attachWireMetadataHelper()`, que voltava a chamar `injectMetadataIntoTorrent()` a partir de `torrentBufCache` — criando um **loop infinito de destroy/recreate a cada `180 ms`** até ao timeout `HTTP 504` (`20 s`).
  - Corrigido com `_msCreatedFromBuf`, `_msMetaInjected`, guarda `t.files.length > 0`, skip de `fetchCachedTorrentBuffer` em `attachWireMetadataHelper()` quando já tem metadados, e atraso de fallback `2500 ms` apenas quando `files.length === 0`.
  - **Prova real ao vivo:** `GET /start` para `f3cc0ba3` passou de **`HTTP 504` (20 s)** para **`HTTP 200` em `2.5 s`** (`fileIdx: 145`, `2.07 GB`).
- **Teste `[249]` & Validação:**
  - `node tests/run.js`: **`249/249 ok`**, `suite50.js`: **`50/50 ok`**, `extra.js`: **`58/58 ok`**.
