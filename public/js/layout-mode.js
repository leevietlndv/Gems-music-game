(() => {
  'use strict';

  const STORAGE_KEY = 'gems_desktop_layout_mode';
  const btn = document.getElementById('layoutModeToggleBtn');
  if (!btn) return;

  function isDesktopViewport() {
    return window.innerWidth >= 1024;
  }

  function getSavedMode() {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'wide' ? 'wide' : 'compact';
    } catch (_) {
      return 'compact';
    }
  }

  function applyLayoutMode(mode) {
    const useWide = isDesktopViewport() && mode === 'wide';
    document.body.classList.toggle('layout-desktop-wide', useWide);
    btn.textContent = useWide ? '📱 Gọn' : '🖥️ Full';
    btn.setAttribute('aria-pressed', useWide ? 'true' : 'false');
    btn.title = useWide
      ? 'Chuyển về chế độ xem Gọn (480px)'
      : 'Mở chế độ Full màn hình máy tính (đa cột)';
  }

  let currentMode = getSavedMode();
  applyLayoutMode(currentMode);

  btn.addEventListener('click', () => {
    currentMode = currentMode === 'wide' ? 'compact' : 'wide';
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
