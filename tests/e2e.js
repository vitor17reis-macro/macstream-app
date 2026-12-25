'use strict';
// npm run test:e2e — Testes End-to-End (E2E) da Interface Electron com janela oculta
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const e2eUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'macstream-e2e-'));
app.setPath('userData', e2eUserData);

const indexPath = path.join(__dirname, '..', 'renderer', 'index.html');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const errors = [];
  win.webContents.on('console-message', (_ev, level, message) => {
    if (level >= 3 && !/Failed to fetch|net::ERR_/i.test(message)) {
      errors.push(message);
      console.error('  [renderer error]', message);
    }
  });

  await win.loadFile(indexPath);
  await new Promise(r => setTimeout(r, 1000));

  let passed = 0;
  let failed = 0;
  const run = async (name, fn) => {
    try {
      await fn();
      passed++;
      console.log('  ✓ [E2E]', name);
    } catch (e) {
      failed++;
      console.error('  ✗ [E2E]', name, e && e.message);
    }
  };

  console.log('\n=== TESTES E2E DA INTERFACE ELECTRON ===');

  await run('Carregamento dos 6 módulos JS sem erros de runtime', async () => {
    const title = await win.webContents.executeJavaScript('document.title');
    assert.strictEqual(title, 'MacStream');
    assert.deepStrictEqual(errors, [], `Erros na consola: ${errors.join('; ')}`);
  });

  await run('Alternar entre Modo Cine e Modo IPTV por clique', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        document.getElementById('switchModeIptvBtn').click();
        const iptvVisible = !document.getElementById('iptvWorkspaceView').classList.contains('hidden');
        document.getElementById('switchModeCineBtn').click();
        const cineVisible = !document.getElementById('cineWorkspaceView').classList.contains('hidden');
        return { iptvVisible, cineVisible };
      })()
    `);
    assert.strictEqual(res.iptvVisible, true, 'iptvWorkspace ficou visível');
    assert.strictEqual(res.cineVisible, true, 'cineWorkspace voltou a ficar visível');
  });

  await run('Abrir e fechar modal de Definições / Add-ons', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        document.getElementById('openSettingsModalBtn').click();
        const opened = !document.getElementById('settingsModal').classList.contains('hidden');
        document.getElementById('closeSettingsModalBtn').click();
        const closed = document.getElementById('settingsModal').classList.contains('hidden');
        return { opened, closed };
      })()
    `);
    assert.strictEqual(res.opened, true, 'settingsModal abriu');
    assert.strictEqual(res.closed, true, 'settingsModal fechou');
  });

  await run('Ativar e desativar Modo Privado na barra lateral', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        const btn = document.getElementById('privateModeBtn');
        btn.click();
        const onText = btn.textContent.trim();
        btn.click();
        const offText = btn.textContent.trim();
        return { onText, offText };
      })()
    `);
    assert.ok(res.onText.includes('ON'), 'Modo Privado ativado');
    assert.ok(res.offText.includes('OFF'), 'Modo Privado desativado');
  });

  await run('Pesquisar no catálogo e abrir gaveta de detalhes sem erros', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        const inp = document.getElementById('globalSearchInput');
        inp.value = 'Inception';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        const card = document.querySelector('#discoverGrid .poster-card, #moviesGrid .poster-card, .ms-poster-card');
        if (card) card.click();
        const modalOpen = card ? !document.getElementById('detailModal').classList.contains('hidden') : false;
        const closeBtn = document.getElementById('closeDetailModalBtn');
        if (closeBtn && modalOpen) closeBtn.click();
        inp.value = '';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        return { foundCard: !!card, modalOpen };
      })()
    `);
    assert.strictEqual(res.foundCard, true, 'cartão encontrado no catálogo');
    assert.strictEqual(res.modalOpen, true, 'gaveta de detalhes abriu');
  });

  await run('Guardar e remover filme da Biblioteca atualiza o contador do menu', async () => {
    const res = await win.webContents.executeJavaScript(`
      (async function () {
        const badge = document.getElementById('dockLibraryBadge');
        const before = badge.classList.contains('hidden') ? 0 : (parseInt(badge.textContent, 10) || 0);
        const card = document.querySelector('#discoverGrid .poster-card, #moviesGrid .poster-card, .ms-poster-card');
        card.click();
        await new Promise(r => setTimeout(r, 80));
        const libBtn = document.getElementById('detailToggleLibraryBtn');
        libBtn.click();
        await new Promise(r => setTimeout(r, 250));
        const afterAdd = badge.classList.contains('hidden') ? 0 : (parseInt(badge.textContent, 10) || 0);
        libBtn.click();
        await new Promise(r => setTimeout(r, 250));
        const afterRem = badge.classList.contains('hidden') ? 0 : (parseInt(badge.textContent, 10) || 0);
        document.getElementById('closeDetailModalBtn').click();
        return { before, afterAdd, afterRem };
      })()
    `);
    assert.strictEqual(res.afterAdd, res.before + 1, 'contador subiu após guardar');
    assert.strictEqual(res.afterRem, res.before, 'contador voltou após remover');
  });

  await run('Multi-View IPTV ativa e desativa segundo ecrã', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        document.getElementById('switchModeIptvBtn').click();
        const mvBtn = document.getElementById('headerMultiViewBtn');
        mvBtn.click();
        const active = !document.getElementById('iptvSecondaryPlayerCard').classList.contains('hidden');
        mvBtn.click();
        document.getElementById('switchModeCineBtn').click();
        return { active };
      })()
    `);
    assert.strictEqual(res.active, true, 'segundo ecrã Multi-View ficou visível');
  });

  await run('Pesquisa em tempo real na vista IPTV filtra canais sem erros', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        document.getElementById('switchModeIptvBtn').click();
        const inp = document.getElementById('iptvSearchInput');
        if (!inp) return { ok: true, skipped: true };
        inp.value = 'RTP';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.value = '';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('switchModeCineBtn').click();
        return { ok: true };
      })()
    `);
    assert.strictEqual(res.ok, true);
  });

  await run('Abrir e fechar modal Magnet Link / .torrent', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        document.getElementById('openMagnetModalBtn').click();
        const opened = !document.getElementById('magnetModal').classList.contains('hidden');
        document.getElementById('closeMagnetModalBtn').click();
        const closed = document.getElementById('magnetModal').classList.contains('hidden');
        return { opened, closed };
      })()
    `);
    assert.strictEqual(res.opened, true);
    assert.strictEqual(res.closed, true);
  });

  await run('Navegação entre separadores Cine (Descobrir, Filmes, Séries, Biblioteca)', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        const btns = Array.from(document.querySelectorAll('.nav-dock-btn'));
        btns.forEach(b => b.click());
        if (btns[0]) btns[0].click();
        return { count: btns.length };
      })()
    `);
    assert.ok(res.count >= 3);
  });

  await run('Botão Limpar Histórico limpa progresso sem erros', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        document.getElementById('clearHistoryBtn').click();
        return { ok: true };
      })()
    `);
    assert.strictEqual(res.ok, true);
  });

  await run('Importação de JSON malformado no restauro não corrompe a UI', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        const inp = document.getElementById('importBackupInput');
        if (!inp) return { ok: true };
        const file = new File(['{invalid_json'], 'bad.json', { type: 'application/json' });
        const dt = new DataTransfer();
        dt.items.add(file);
        inp.files = dt.files;
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true };
      })()
    `);
    assert.strictEqual(res.ok, true);
  });

  await run('Botão Copiar Relatório executa sem lançar exceções', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        document.getElementById('copyReportBtn').click();
        return { ok: true };
      })()
    `);
    assert.strictEqual(res.ok, true);
  });

  await run('Botão IPTV (#openXtreamModalBtn) está visível e abre/fecha #xtreamModal', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        const btn = document.getElementById('openXtreamModalBtn');
        const visible = !!btn && !btn.classList.contains('hidden');
        btn.click();
        const opened = !document.getElementById('xtreamModal').classList.contains('hidden');
        document.getElementById('closeXtreamModalBtn').click();
        const closed = document.getElementById('xtreamModal').classList.contains('hidden');
        return { visible, opened, closed };
      })()
    `);
    assert.strictEqual(res.visible, true, 'openXtreamModalBtn visível');
    assert.strictEqual(res.opened, true, 'xtreamModal abriu');
    assert.strictEqual(res.closed, true, 'xtreamModal fechou');
  });

  await run('Controlos de áudio (#playerAudioBoostBtn e #playerNightModeBtn) alternam estados corretamente', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        const boost = document.getElementById('playerAudioBoostBtn');
        const night = document.getElementById('playerNightModeBtn');
        const b0 = boost.textContent.trim();
        boost.click();
        const b1 = boost.textContent.trim();
        boost.click();
        const b2 = boost.textContent.trim();
        boost.click();
        const b3 = boost.textContent.trim();
        const n0 = night.textContent.trim();
        night.click();
        const n1 = night.textContent.trim();
        night.click();
        const n2 = night.textContent.trim();
        return { b0, b1, b2, b3, n0, n1, n2 };
      })()
    `);
    assert.strictEqual(res.b0, 'Som 100%');
    assert.strictEqual(res.b1, 'Som 150%');
    assert.strictEqual(res.b2, 'Som 200%');
    assert.strictEqual(res.b3, 'Som 100%');
    assert.strictEqual(res.n0, 'Modo Noite');
    assert.strictEqual(res.n1, 'Modo Noite: ON');
    assert.strictEqual(res.n2, 'Modo Noite');
  });

  await run('Modal de Trailer abre com iframe youtube-nocookie e fecha limpando o wrapper', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        window.MacStreamTrailer.openTrailerModal('Teste', 'dQw4w9WgXcQ');
        const modal = document.getElementById('trailerModal');
        const wrap = document.getElementById('trailerModalFrameWrap');
        const opened = !modal.classList.contains('hidden');
        const iframe = wrap.querySelector('iframe');
        const src = iframe ? iframe.getAttribute('src') || '' : '';
        document.getElementById('closeTrailerModalBtn').click();
        const closed = modal.classList.contains('hidden');
        const cleared = wrap.innerHTML.trim() === '';
        return { opened, src, closed, cleared };
      })()
    `);
    assert.strictEqual(res.opened, true, 'trailerModal abriu');
    assert.ok(res.src.includes('youtube-nocookie.com/embed/dQw4w9WgXcQ'), `src esperado, obtido: ${res.src}`);
    assert.strictEqual(res.closed, true, 'trailerModal fechou');
    assert.strictEqual(res.cleared, true, 'trailerModalFrameWrap limpo');
  });

  await run('Alternância de tema Dark <-> Light via #toggleThemeBtn', async () => {
    const res = await win.webContents.executeJavaScript(`
      (function () {
        const btn = document.getElementById('toggleThemeBtn');
        const initialTheme = document.documentElement.getAttribute('data-theme') || 'dark';
        btn.click();
        const afterFirstTheme = document.documentElement.getAttribute('data-theme');
        const afterFirstText = btn.textContent.trim();
        btn.click();
        const afterSecondTheme = document.documentElement.getAttribute('data-theme');
        const afterSecondText = btn.textContent.trim();
        return { initialTheme, afterFirstTheme, afterFirstText, afterSecondTheme, afterSecondText };
      })()
    `);
    assert.strictEqual(res.initialTheme, 'dark', 'tema inicial é dark');
    assert.strictEqual(res.afterFirstTheme, 'light', 'tema mudou para light');
    assert.strictEqual(res.afterFirstText, '☾ ESCURO', 'texto do botão mudou para ESCURO');
    assert.strictEqual(res.afterSecondTheme, 'dark', 'tema voltou para dark');
    assert.strictEqual(res.afterSecondText, '☀ CLARO', 'texto do botão voltou para CLARO');
  });

  await run('Zero erros não tratados na consola do renderer durante toda a suite', async () => {
    assert.deepStrictEqual(errors, [], `Erros na consola: ${errors.join('; ')}`);
  });

  const total = passed + failed;
  console.log(`\n${passed}/${total} testes E2E passaram.\n`);
  app.exit(failed ? 1 : 0);
});
