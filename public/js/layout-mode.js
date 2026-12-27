(() => {
  'use strict';

  const STORAGE_KEY = 'gems_desktop_layout_mode';
  const switcher = document.getElementById('layoutModeSwitcher');
  if (!switcher) return;
  const buttons = Array.from(switcher.querySelectorAll('[data-layout-mode]'));

  function isDesktopViewport() {
    return window.innerWidth >= 1024;
  }

  function getSavedMode() {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      if (v === 'game' || v === 'music' || v === 'compact') return v;
      if (v === 'wide') return 'game';
      return 'compact';
    } catch (_) {
      return 'compact';
    }
  }

  const playerPanel = document.querySelector('.app-panel-player');
  const communityPanel = document.querySelector('.app-panel-community');
  const songlistPanel = document.querySelector('.app-panel-songlist');
  const wheelPanel = document.querySelector('.app-panel-wheel');

  function syncMusicColumnFlow() {
    if (!songlistPanel || !wheelPanel || !playerPanel || !communityPanel) return;
    if (!document.body.classList.contains('layout-mode-music')) {
      songlistPanel.style.marginTop = '';
      wheelPanel.style.marginTop = '';
      return;
    }
    const playerH = playerPanel.offsetHeight;
    const commH = communityPanel.offsetHeight;
    if (playerH <= 0) {
      songlistPanel.style.marginTop = '';
      wheelPanel.style.marginTop = '';
      return;
    }
    const diff = playerH - commH;
    if (diff > 1) {
      wheelPanel.style.marginTop = `${-diff}px`;
      songlistPanel.style.marginTop = '';
    } else if (diff < -1) {
      songlistPanel.style.marginTop = `${diff}px`;
      wheelPanel.style.marginTop = '';
    } else {
      songlistPanel.style.marginTop = '';
      wheelPanel.style.marginTop = '';
    }
  }

  function applyLayoutMode(mode) {
    const desktop = isDesktopViewport();
    const activeMode = desktop ? mode : 'compact';
    document.body.classList.toggle('layout-desktop-wide', desktop && activeMode !== 'compact');
    document.body.classList.toggle('layout-mode-game', desktop && activeMode === 'game');
    document.body.classList.toggle('layout-mode-music', desktop && activeMode === 'music');

    for (const btn of buttons) {
      const isActive = btn.dataset.layoutMode === activeMode;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }
    requestAnimationFrame(syncMusicColumnFlow);
  }

  let currentMode = getSavedMode();
  applyLayoutMode(currentMode);

  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => requestAnimationFrame(syncMusicColumnFlow));
    if (playerPanel) ro.observe(playerPanel);
    if (communityPanel) ro.observe(communityPanel);
  }
  if (playerPanel && typeof MutationObserver === 'function') {
    new MutationObserver(() => requestAnimationFrame(syncMusicColumnFlow))
      .observe(playerPanel, { attributes: true, attributeFilter: ['style'] });
  }

  switcher.addEventListener('click', (evt) => {
    const btn = evt.target.closest('[data-layout-mode]');
    if (!btn) return;
    const next = btn.dataset.layoutMode;
    if (!next || next === currentMode) return;
    currentMode = next;
    try {
      localStorage.setItem(STORAGE_KEY, currentMode);
    } catch (_) {}
    applyLayoutMode(currentMode);
    window.dispatchEvent(new Event('resize'));
  });

  window.addEventListener('resize', () => {
    applyLayoutMode(currentMode);
  });
})();
