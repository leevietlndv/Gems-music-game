(function () {
  'use strict';
  var body = document.body;
  var overlay = document.getElementById('gemsThemeOverlay');
  var openButton = document.getElementById('themeSettingsOpen');
  var closeButton = document.getElementById('gemsThemeClose');
  var rollbackButton = document.getElementById('gemsThemeRollback');
  var saveButton = document.getElementById('gemsThemeSave');
  var status = document.getElementById('gemsThemeStatus');
  var options = Array.prototype.slice.call(document.querySelectorAll('[data-theme-preview]'));
  if (!body || !overlay || !openButton || !closeButton || !rollbackButton || !saveButton || !status || !options.length) return;

  function normalizeTheme(value) {
    return value === 'default' ||
          value === 'cyber' ||
          value === 'christmas' ||
          value === 'christmas_victorian' ||
          value === 'tet_vietnam' ||
          value === 'neon-glass' ||
          value === 'sport_arena' ||
          value === 'retro_cassette'
      ? value
      : 'neon-glass';
  }

  // Giao diện mặc định: Neon Glass (nếu tài khoản chưa lưu lựa chọn riêng).
  var savedTheme = normalizeTheme(body.getAttribute('data-theme'));
  var previewTheme = savedTheme;
  var previewChanged = false;
  var isOpen = false;
  var isSaving = false;
  var authReady = false;
  var loadStarted = false;
  var loadFinished = false;

  function themeLabel(theme) {
    if (theme === 'cyber') return 'Cyber HUD';
    if (theme === 'christmas') return 'Christmas Classic';
    if (theme === 'christmas_victorian') return 'Victorian Christmas';
    if (theme === 'tet_vietnam') return 'Tết Cổ Truyền Hoàng Kim';
    if (theme === 'neon-glass') return 'Neon Glass';
    if (theme === 'sport_arena') return 'Sport Arena';
    if (theme === 'retro_cassette') return 'Retro Cassette';
    return 'Default';
  }

  function setStatus(message, state) {
    status.textContent = message || '';
    if (state) status.setAttribute('data-state', state);
    else status.removeAttribute('data-state');
  }

  function updateControls() {
    saveButton.disabled = isSaving || !authReady || !loadFinished || !previewChanged;
    rollbackButton.disabled = isSaving || !previewChanged;
    closeButton.disabled = isSaving;
    options.forEach(function (button) {
      var theme = button.getAttribute('data-theme-preview');
      var state = button.querySelector('[data-theme-state]');
      var isPreview = theme === previewTheme;
      button.setAttribute('aria-pressed', isPreview ? 'true' : 'false');
      if (state) {
        if (isSaving && isPreview && previewChanged) state.textContent = 'ĐANG LƯU';
        else if (theme === savedTheme) state.textContent = 'ĐANG DÙNG';
        else if (isPreview && previewChanged) state.textContent = 'XEM TRƯỚC';
        else state.textContent = '—';
      }
    });
  }

  // Phase 3D: cập nhật trạng thái lưu từ thiết bị khác cùng Telegram account.
  // Không ghi đè một preview chưa lưu đang được người dùng chủ động xem.
  window.addEventListener('gems-radio-user-theme-updated', function (event) {
    var payload = event && event.detail ? event.detail : {};
    if (
      payload.themeId !== 'default' &&
      payload.themeId !== 'cyber' &&
      payload.themeId !== 'christmas' &&
      payload.themeId !== 'christmas_victorian' &&
      payload.themeId !== 'tet_vietnam' &&
      payload.themeId !== 'neon-glass' &&
      payload.themeId !== 'sport_arena' &&
      payload.themeId !== 'retro_cassette'
    ) return;
    savedTheme = normalizeTheme(payload.themeId);
    if (isOpen && previewChanged) {
      updateControls();
      setStatus('Theme đã lưu trên thiết bị khác: ' + themeLabel(savedTheme) +
        '. Bản xem trước hiện tại vẫn được giữ lại.', '');
      return;
    }

    previewChanged = false;
    applyTheme(savedTheme, false);
    updateControls();
    if (isOpen) setStatus('Theme vừa được cập nhật từ thiết bị khác: ' + themeLabel(savedTheme) + '.');
  });

  function applyTheme(theme, updateStatus) {
    var safeTheme = normalizeTheme(theme);
    body.setAttribute('data-theme', safeTheme);
    if (typeof window.GemsRadioRedrawWheel === 'function') {
      window.GemsRadioRedrawWheel();
    }
    previewTheme = safeTheme;
    previewChanged = previewTheme !== savedTheme;
    updateControls();
    if (updateStatus !== false && previewChanged) {
      setStatus('Đang xem trước: ' + themeLabel(safeTheme) + '. Chưa lưu.');
    } else if (updateStatus !== false) {
      setStatus('Đây là giao diện đang dùng. Chưa có thay đổi cần lưu.');
    }
  }

  function closeNavbarMenu() {
    if (typeof window.GemsRadioSetNavbarOpen === 'function') {
      window.GemsRadioSetNavbarOpen(false);
      return;
    }

    // Fallback an toàn nếu Navbar bridge chưa sẵn sàng.
    var navbarDropdown = document.getElementById('appNavbarDropdown');
    var navbarToggle = document.getElementById('appNavbarToggle');
    if (navbarDropdown) navbarDropdown.classList.remove('open');
    if (navbarToggle) {
      navbarToggle.setAttribute('aria-expanded', 'false');
      navbarToggle.setAttribute('aria-label', 'Mở menu');
    }
  }

  function openDialog() {
    closeNavbarMenu();
    previewTheme = savedTheme;
    previewChanged = false;
    isOpen = true;
    overlay.hidden = false;
    applyTheme(savedTheme, false);
    if (!authReady || !loadFinished) {
      setStatus('Hãy mở GEMS Radio bên trong Telegram để tải và lưu Theme cá nhân.');
    } else {
      setStatus('Theme đang dùng: ' + themeLabel(savedTheme) + '. Chọn giao diện khác để xem trước.');
    }
    updateControls();
    closeButton.focus();
  }

  function closeDialog(shouldRollback) {
    if (!isOpen || isSaving) return;
    if (shouldRollback) {
      applyTheme(savedTheme, false);
      previewChanged = false;
    }
    overlay.hidden = true;
    isOpen = false;
    openButton.focus();
  }

  async function loadSavedTheme(initData) {
    if (loadStarted || !initData) return;
    loadStarted = true;
    authReady = true;
    updateControls();
    try {
      var response = await fetch('/api/user/theme/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData: initData })
      });
      var data = await response.json().catch(function () { return {}; });
      if (!response.ok || !data.success) {
        throw new Error(data.message || ('Không thể tải Theme (HTTP ' + response.status + ').'));
      }
      savedTheme = normalizeTheme(data.themeId);
      if (!isOpen || !previewChanged) applyTheme(savedTheme, false);
      if (isOpen) {
        setStatus(previewChanged
          ? 'Theme đang dùng: ' + themeLabel(savedTheme) + '. Đang xem trước: ' + themeLabel(previewTheme) + '.'
          : 'Theme đang dùng: ' + themeLabel(savedTheme) + '. Chọn giao diện khác để xem trước.');
      }
    } catch (error) {
      console.error('❌ Theme System: không thể tải Theme đã lưu:', error);
      if (isOpen) setStatus((error && error.message) || 'Không thể tải Theme đã lưu.', 'error');
    } finally {
      loadFinished = true;
      updateControls();
    }
  }

  async function saveTheme() {
    if (isSaving || !previewChanged || !authReady || !loadFinished) return;
    var bridge = window.GemsRadioThemeBridge;
    var initData = bridge && bridge.getInitData ? bridge.getInitData() : '';
    if (!initData) {
      setStatus('Không thể lưu: hãy mở GEMS Radio bên trong Telegram.', 'error');
      return;
    }

    isSaving = true;
    updateControls();
    setStatus('Đang lưu giao diện ' + themeLabel(previewTheme) + '…', 'saving');
    try {
      var response = await fetch('/api/user/theme/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData: initData, themeId: previewTheme })
      });
      var data = await response.json().catch(function () { return {}; });
      if (!response.ok || !data.success) {
        throw new Error(data.message || ('Không thể lưu Theme (HTTP ' + response.status + ').'));
      }

      savedTheme = normalizeTheme(data.themeId || previewTheme);
      previewTheme = savedTheme;
      previewChanged = false;
      body.setAttribute('data-theme', savedTheme);
      overlay.hidden = true;
      isOpen = false;
      closeNavbarMenu();
      openButton.focus();
    } catch (error) {
      console.error('❌ Theme System: lưu Theme thất bại:', error);
      // Save thất bại: quay về theme đã lưu trước đó, không giữ preview như thể đã lưu.
      previewTheme = savedTheme;
      previewChanged = false;
      body.setAttribute('data-theme', savedTheme);
      setStatus((error && error.message) || 'Không thể lưu giao diện. Vui lòng thử lại.', 'error');
    } finally {
      isSaving = false;
      updateControls();
    }
  }

  openButton.addEventListener('click', openDialog);
  options.forEach(function (button) {
    button.addEventListener('click', function () {
      if (!isOpen || isSaving) return;
      applyTheme(button.getAttribute('data-theme-preview'));
      if (!previewChanged) setStatus('Đã trở về giao diện đang dùng: ' + themeLabel(savedTheme) + '.');
    });
  });
  saveButton.addEventListener('click', saveTheme);
  rollbackButton.addEventListener('click', function () {
    if (!isOpen || isSaving || !previewChanged) return;
    applyTheme(savedTheme, false);
    setStatus('Đã hoàn tác về giao diện đang dùng: ' + themeLabel(savedTheme) + '.');
  });
  closeButton.addEventListener('click', function () { closeDialog(true); });
  overlay.addEventListener('click', function (event) {
    if (event.target === overlay) closeDialog(true);
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && isOpen) closeDialog(true);
  });

  function connectAuthBridge() {
    var bridge = window.GemsRadioThemeBridge;
    if (!bridge || typeof bridge.onReady !== 'function') return;
    bridge.onReady(function () {
      var initData = bridge.getInitData();
      if (initData) loadSavedTheme(initData);
    });
  }

  updateControls();
  if (window.GemsRadioThemeBridge) connectAuthBridge();
  else window.addEventListener('gems-radio-theme-bridge-ready', connectAuthBridge, { once: true });
})();
