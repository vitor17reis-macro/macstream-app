# MacStream v3.0.0

Aplicação híbrida de streaming **Cine (P2P/Torrents + TMDB + OpenSubtitles v3)** e **TV Direto (IPTV Xtream Codes & M3U)**, com cliente desktop para **macOS / Windows**, aplicação nativa para **Android TV** (`android-tv/`) e versão web mobile para **iOS** (`ios-pwa/`).

---

## Plataformas Incluídas

- **macOS (`main.js`, `engine.js`, `renderer/`)**: Electron otimizado para MacBook Air Intel (8 GB RAM), `sandbox: true`, `contextIsolation: true`, cifragem via Keychain (`safeStorage`) e aceleração FFmpeg.
- **Windows**: Compatível via Electron (`npm run dist:win`).
- **Android TV (`android-tv/`)**: Aplicação 100% nativa em Java + Media3 ExoPlayer (`SurfaceView`), navegação por comando D-Pad, Safe-Area Overscan, EPG, seletor de qualidade e DoH (Cloudflare + Quad9).
- **iOS Web App / PWA (`ios-pwa/`)**: Interface mobile adaptada para Safari iPhone com modo horizontal *fullscreen*, gaveta lateral de canais, pesquisa e agrupamento de qualidades.

---

## Instalação / Execução (Desktop)

- **App empacotada (macOS)**:
  - Abre `dist/MacStream-3.0.0.dmg` e arrasta **MacStream** para **Aplicações**.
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

## Testes Automatizados (149 testes)

```bash
npm test             # 41 testes base (Motor, Segurança, Legendas, IPTV, Privacidade)
npm run test:suite50 # 50 testes (P2P, Streaming/FFmpeg, Legendas, IPTV/EPG, UI)
npm run test:extra   # 58 testes complementares (IPC, SSRF, Quotas, Codecs, Cleanup)
```
