# MacStream v4.0.0

Aplicação desktop híbrida de streaming **Cine (P2P/Torrents + TMDB + OpenSubtitles v3 + SubDL)** e **TV Direto (IPTV Xtream Codes & M3U)** para **macOS** e **Windows**, com estética Editorial Suíça.

---

## Plataformas Suportadas

- **macOS (`main.js`, `engine.js`, `engine/`, `renderer/`)**: Electron otimizado para MacBook Air Intel (`x64`, 8 GB RAM), motor P2P isolado em `utilityProcess`, `sandbox: true`, `contextIsolation: true`, cifragem via Keychain (`safeStorage`), Silero VAD (`onnxruntime-node`) e aceleração FFmpeg.
- **Windows**: Compatível via Electron (`npm run dist:win`).

---

## Instalação / Execução (Desktop)

- **App empacotada (macOS)**:
  - Abre `dist/MacStream-4.0.0.dmg` e arrasta **MacStream** para **Aplicações**.
- **Modo de desenvolvimento**:
  ```bash
  npm install
  npm start
  ```

---

## Funcionalidades Principais

- **Cine (Filmes & Séries)**:
  - Catálogo TMDB / Cinemeta com pesquisa global (`⌘K`), navegação horizontal no topo, filtros compactos e **Continuar a ver**.
  - Add-ons P2P + Magnet links + `.torrent` locais + Debrid, com cache isolada por episódio/série, pré-carregamento inteligente (`8 MB/s`, 10 min antes do fim) e sincronização de legendas (`OpenSubtitles v3` + `ffsubsync` + `seekToken`).
- **TV Direto (IPTV)**:
  - Interface unificada estilo Android TV (`🇵🇹 Portugal`, `★ Favoritos`, `📂 Países`), cartões numerados, logos, badge `AO VIVO` e EPG.
  - Auto-Remux FFmpeg, fallback automático `.m3u8` → `.ts`, proteção `max_connections=1`, navegação por setas (`↑` / `↓`) e Picture-in-Picture (`P`).
- **Privacidade & Segurança**:
  - Credenciais cifradas localmente (`safeStorage`), servidor loopback autenticado por token, proteção SSRF e DNS Rebinding, remoção de `Referer`/`Set-Cookie` externos e **Modo Privado**.

---

## Build

```bash
# macOS Intel (x64)
npm run dist

# macOS Apple Silicon (arm64)
npm run dist:arm

# Windows (x64)
npm run dist:win
```

---

## Testes Automatizados (196 testes)

```bash
npm test             # 70 testes base (Motor, Segurança, Legendas 3 Camadas, Anti-Engasgo, IPTV, Privacidade)
npm run test:suite50 # 50 testes (P2P, Streaming/FFmpeg, Legendas, IPTV/EPG, UI)
npm run test:extra   # 58 testes complementares (IPC, SSRF, Quotas, Codecs, Cleanup)
npm run test:e2e     # 18 testes E2E reais em Electron
```
