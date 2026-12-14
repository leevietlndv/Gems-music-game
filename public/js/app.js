// Import engine của Morphicons cho DOM thuần
    import { createMorph } from 'https://esm.sh/morphicons/dom';
    // Import dữ liệu icon nét (stroke-based) từ Lucide
    import { Play, Pause, Menu, X, Volume2, Volume1, VolumeX, Shuffle, Square, ChevronDown, ChevronUp, RefreshCw, Upload, Pencil, Send, Search, Heart, Check, Trash2, Smile } from 'https://esm.sh/lucide';

    const tg = window.Telegram?.WebApp;
    if (tg) {
      tg.ready();
      tg.expand();
    }

    // Dùng Telegram WebApp showConfirm & showAlert để tránh lỗi WebView2 trên Telegram Desktop
    // bị mất focus bàn phím (đơ không gõ được chữ vào input) sau khi đóng hộp thoại
    // window.alert() / window.confirm() gốc của trình duyệt.
    function gemsConfirm(message) {
      return new Promise((resolve) => {
        if (tg && typeof tg.showConfirm === 'function') {
          try {
            tg.showConfirm(String(message), (confirmed) => resolve(Boolean(confirmed)));
            return;
          } catch (_) {}
        }
        resolve(window.confirm(String(message)));
      });
    }

    function gemsAlert(message) {
      return new Promise((resolve) => {
        const text = String(message ?? '');
        if (tg && typeof tg.showAlert === 'function') {
          try {
            tg.showAlert(text, () => resolve());
            return;
          } catch (_) {}
        }
        window.alert(text);
        resolve();
      });
    }

    // initData có thể được Telegram tiêm TRỄ hơn thời điểm script chạy,
    // nên dùng let và chờ sự kiện ready/envSafeChanged rồi đọc lại.
    let telegramInitData = tg?.initData || '';

    function resolveTelegramInitData() {
      const d = tg?.initData || '';
      if (d && d !== telegramInitData) {
        telegramInitData = d;
        console.log('✅ initData đã có sau khi chờ Telegram ready:', d.length);
      }
      return !!telegramInitData;
    }

    if (!tg) {
      console.warn('⚠️ Trang này không được mở bên trong Telegram Mini App.');
    }

    console.log('📱 Telegram WebApp:', {
      available: !!tg,
      platform: tg?.platform || 'unknown',
      version: tg?.version || 'unknown',
      initDataLength: telegramInitData.length,
      userId: tg?.initDataUnsafe?.user?.id || null
    });

    // Telegram đôi khi tiêm initData TRỄ (đặc biệt trên iOS/Desktop) —
    // chờ ready + retry ngắn để bắt được initData trước khi authenticate.
    let telegramReadyWaiters = [];
    function onTelegramReady(callback) {
      if (resolveTelegramInitData() || (tg && tg.initData)) {
        callback();
        return;
      }
      telegramReadyWaiters.push(callback);
    }

    function flushTelegramReadyWaiters() {
      if (resolveTelegramInitData()) {
        const waiters = telegramReadyWaiters.splice(0);
        waiters.forEach(cb => {
          try { cb(); } catch (e) { console.error('❌ Telegram ready callback:', e); }
        });
      }
    }

    // Theme System Phase 3C: cầu nối tối thiểu để Theme UI dùng đúng initData
    // đã được module hiện tại quản lý; không đọc ID từ initDataUnsafe để ghi DB.
    window.GemsRadioThemeBridge = {
      onReady: onTelegramReady,
      getInitData: function () {
        resolveTelegramInitData();
        return telegramInitData;
      }
    };
    window.dispatchEvent(new Event('gems-radio-theme-bridge-ready'));

    if (tg) {
      try { tg.ready(flushTelegramReadyWaiters); } catch (e) { console.warn('tg.ready(cb) lỗi:', e); }
      // ready() có thể không nhận callback trên một số phiên bản — poll an toàn
      const initDataPoll = setInterval(() => {
        if (resolveTelegramInitData()) {
          flushTelegramReadyWaiters();
          clearInterval(initDataPoll);
        }
      }, 250);
      setTimeout(() => clearInterval(initDataPoll), 15000); // tối đa 15s
    }

    function getTelegramUserData() {
      const u = tg?.initDataUnsafe?.user;
      if (!u) return { name: 'Người dùng', id: null };

      const first = (u.first_name || '').trim();
      const last = (u.last_name || '').trim();
      const combined = `${first} ${last}`.trim();

      return {
        name: combined || u.username || 'Người dùng',
        id: u.id
      };
    }

    const userData = getTelegramUserData();
    const socket = io({ autoConnect: false });

    window.GemsGameBridge = {
      getSocket: () => socket,
      getTelegramId: () => (userData?.id ? String(userData.id) : null),
      isAdmin: () => window.isAdmin === true,
      isOwner: () => window.isOwner === true,
      isAuthenticated: () => socketAuthenticated === true,
      closeNavbar: () => setNavbarOpen(false),
    };
    window.dispatchEvent(new CustomEvent('gems-game-bridge-ready'));

    // Phase 3D: chuyển sự kiện Theme từ Socket.IO hiện có sang Theme controller.
    // Không tạo socket mới; server chỉ gửi sự kiện trong room của Telegram ID đã xác thực.
    socket.on('userThemeUpdated', (payload = {}) => {
      window.dispatchEvent(new CustomEvent('gems-radio-user-theme-updated', {
        detail: payload
      }));
    });

    const deviceInfo = {
      platform: tg?.platform || '',
      userAgent: navigator.userAgent || ''
    };

    const formOpenSwitch = document.getElementById('formOpenSwitch');
    const sessionCountdown = document.getElementById('sessionCountdown');
    const formCountdown = document.getElementById('formCountdown');
    const songUrlInput = document.getElementById('songUrl');
    const btnSubmit = document.getElementById('btnSubmit');
    const appNavbarToggle = document.getElementById('appNavbarToggle');
    const appNavbarDropdown = document.getElementById('appNavbarDropdown');
    const appNavbarAdminItems = appNavbarDropdown?.querySelectorAll('.app-navbar-item.admin-only');
    const appNavbarOwnerItems = appNavbarDropdown?.querySelectorAll('.app-navbar-item.owner-only');
    const appNavbarAdminSection = appNavbarDropdown?.querySelector('.app-navbar-section-label.admin-only');

    function setNavbarOpen(isOpen) {
      if (!appNavbarDropdown || !appNavbarToggle) return;
      appNavbarDropdown.classList.toggle('open', isOpen);
      appNavbarToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      appNavbarToggle.setAttribute('aria-label', isOpen ? 'Đóng menu' : 'Mở menu');

      // Chuyển động icon Menu <-> Close
      if (menuMorph) menuMorph.morphTo(isOpen ? X : Menu, 'snappy');
    }

    // Cầu nối để Theme Gallery có thể đóng Navbar và đồng bộ cả trạng thái Morph icon.
    window.GemsRadioSetNavbarOpen = setNavbarOpen;

    function updateNavbarAdminUI() {
      const isAdmin = window.isAdmin === true;
      const isOwner = window.isOwner === true;

      appNavbarAdminItems?.forEach((item) => {
        item.classList.toggle('admin-only', !isAdmin);
      });
      appNavbarOwnerItems?.forEach((item) => {
        item.classList.toggle('owner-only', !isOwner);
      });

      appNavbarAdminSection?.classList.toggle('admin-only', !isAdmin);

      if (!isAdmin && appNavbarDropdown?.querySelector(':focus')) {
        setNavbarOpen(false);
      }
    }

    const scriptSettings = document.getElementById('scriptSettings');
    const scriptSettingsCancel = document.getElementById('scriptSettingsCancel');
    const scriptSettingsEdit = document.getElementById('scriptSettingsEdit');
    const scriptSettingsDetails = document.getElementById('scriptSettingsDetails');
    const scriptSettingsConfirm = document.getElementById('scriptSettingsConfirm');
    const scriptSettingsReset = document.getElementById('scriptSettingsReset');
    const sessionDuration = document.getElementById('sessionDuration');
    const formOpenDuration = document.getElementById('formOpenDuration');

    let scriptSessionEndsAt = null;
    let scriptSessionCountdownTimer = null;
    let scriptFormEndsAt = null;
    let scriptFormCountdownTimer = null;
    function formatCountdownDetailed(totalSeconds) {
      const seconds = Math.max(0, Math.ceil(Number(totalSeconds) || 0));

      // Từ 1 giờ trở lên: hiển thị theo giờ + phút.
      if (seconds >= 3600) {
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        return minutes > 0
          ? `${hours} giờ ${minutes} phút`
          : `${hours} giờ`;
      }

      // Từ 1 phút đến dưới 1 giờ: chỉ hiển thị số phút.
      if (seconds >= 60) {
        return `${Math.floor(seconds / 60)} phút`;
      }

      // Dưới 1 phút: chỉ hiển thị số giây.
      return `${seconds} giây`;
    }

    function updateSessionCountdown() {
      if (!sessionCountdown) return;

      if (!Number.isFinite(scriptSessionEndsAt)) {
        sessionCountdown.hidden = true;
        sessionCountdown.textContent = '';
        return;
      }

      sessionCountdown.hidden = false;
      const remainingMs = Math.max(0, scriptSessionEndsAt - (Date.now() + serverClockOffsetMs));
      sessionCountdown.textContent = formatCountdownDetailed(remainingMs / 1000);
    }

    function setSessionCountdownState(data = null) {
      const endsAt = Number(data?.endsAt);
      scriptSessionEndsAt = data?.active === true && Number.isFinite(endsAt) ? endsAt : null;

      if (scriptSessionCountdownTimer) {
        clearInterval(scriptSessionCountdownTimer);
        scriptSessionCountdownTimer = null;
      }

      updateSessionCountdown();

      if (scriptSessionEndsAt != null) {
        scriptSessionCountdownTimer = setInterval(updateSessionCountdown, 250);
      }
      updateScriptSettingsCancelUI();
    }

    function updateScriptSettingsCancelUI() {
      if (!scriptSettingsCancel) return;
      const hasActiveTimer = Number.isFinite(scriptSessionEndsAt) || Number.isFinite(scriptFormEndsAt);
      const isAdminUser = window.isAdmin === true;
      const isOn = hasActiveTimer && isAdminUser;

      // OFF chỉ là trạng thái không có kịch bản; để bật lại, Admin dùng Edit → Xác nhận.
      // Khi ON, bấm công tắc sẽ thực hiện đúng chức năng Hủy kịch bản hiện có.
      scriptSettingsCancel.disabled = !hasActiveTimer || !isAdminUser;
      scriptSettingsCancel.classList.toggle('active', isOn);
      scriptSettingsCancel.setAttribute('aria-disabled', scriptSettingsCancel.disabled ? 'true' : 'false');
      scriptSettingsCancel.setAttribute('aria-pressed', isOn ? 'true' : 'false');
      scriptSettingsCancel.setAttribute('aria-label', isOn ? 'Kịch bản đang bật' : 'Kịch bản đang tắt');
      scriptSettingsCancel.title = isOn
        ? 'Tắt và hủy kịch bản đang đếm'
        : 'Chưa có kịch bản đang chạy';
    }

    function updateFormCountdown() {
      if (!formCountdown) return;

      if (!Number.isFinite(scriptFormEndsAt)) {
        formCountdown.hidden = true;
        formCountdown.textContent = '';
        return;
      }

      const remainingMs = Math.max(0, scriptFormEndsAt - (Date.now() + serverClockOffsetMs));
      formCountdown.hidden = false;
      formCountdown.textContent = formatCountdownDetailed(remainingMs / 1000);
    }

    function setFormCountdownState(data = null) {
      const endsAt = Number(data?.endsAt);
      scriptFormEndsAt = data?.active === true && Number.isFinite(endsAt) ? endsAt : null;

      if (scriptFormCountdownTimer) {
        clearInterval(scriptFormCountdownTimer);
        scriptFormCountdownTimer = null;
      }

      updateFormCountdown();

      if (scriptFormEndsAt != null) {
        scriptFormCountdownTimer = setInterval(updateFormCountdown, 250);
      }
      updateScriptSettingsCancelUI();
    }

    function updateScriptSettingsAdminUI() {
      if (!scriptSettings) return;
      scriptSettings.classList.toggle('admin-only', window.isAdmin !== true);
      if (window.isAdmin !== true) {
        scriptSettingsDetails?.classList.remove('open');
        scriptSettingsDetails?.setAttribute('aria-hidden', 'true');
        scriptSettingsEdit?.setAttribute('aria-expanded', 'false');
        if (scriptSettingsEdit) scriptSettingsEdit.title = 'Chỉnh sửa';
        if (scriptEditMorph) scriptEditMorph.morphTo(Pencil, 'snappy');
      }
      updateScriptSettingsCancelUI();
    }

    scriptSettingsEdit?.addEventListener('click', () => {
      if (window.isAdmin !== true || !scriptSettingsDetails) return;

      const isOpen = scriptSettingsDetails.classList.contains('open');
      if (isOpen) {
        scriptSettingsDetails.classList.remove('open');
        scriptSettingsDetails.setAttribute('aria-hidden', 'true');
        scriptSettingsEdit.setAttribute('aria-expanded', 'false');
        scriptSettingsEdit.title = 'Chỉnh sửa';
        if (scriptEditMorph) scriptEditMorph.morphTo(Pencil, 'snappy');
      } else {
        scriptSettingsDetails.classList.add('open');
        scriptSettingsDetails.setAttribute('aria-hidden', 'false');
        scriptSettingsEdit.setAttribute('aria-expanded', 'true');
        scriptSettingsEdit.title = 'Đóng cài đặt';
        if (scriptEditMorph) scriptEditMorph.morphTo(X, 'snappy');
        sessionDuration?.focus();
      }
    });

    scriptSettingsConfirm?.addEventListener('click', async () => {
      if (window.isAdmin !== true) return;

      const sessionRaw = sessionDuration?.value?.trim() ?? '';
      const formRaw = formOpenDuration?.value?.trim() ?? '';
      const sessionValue = sessionRaw === '' ? null : Number(sessionRaw);
      const formValue = formRaw === '' ? null : Number(formRaw);
      if ((sessionValue !== null && (!Number.isFinite(sessionValue) || sessionValue < 1)) ||
          (formValue !== null && (!Number.isFinite(formValue) || formValue < 1))) {
        await gemsAlert('Vui lòng nhập thời gian từ 1 phút trở lên, hoặc để trống nếu không giới hạn thời gian.');
        return;
      }

      try {
        scriptSettingsConfirm.disabled = true;
        const response = await fetch('/api/script-settings/start-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            initData: telegramInitData,
            sessionDurationMinutes: sessionValue,
            formOpenDurationMinutes: formValue
          })
        });
        const data = await response.json();
        if (!data.success) {
          await gemsAlert(data.message || 'Không thể bắt đầu phiên phát nhạc.');
          return;
        }

        setSessionCountdownState(data.session);
        setFormCountdownState(data.form);
        scriptSettingsDetails?.classList.remove('open');
        scriptSettingsDetails?.setAttribute('aria-hidden', 'true');
        scriptSettingsEdit?.setAttribute('aria-expanded', 'false');
        if (scriptSettingsEdit) scriptSettingsEdit.title = 'Chỉnh sửa';
        if (scriptEditMorph) scriptEditMorph.morphTo(Pencil, 'snappy');
      } catch (error) {
        console.error('❌ Lỗi bắt đầu phiên phát nhạc:', error);
        await gemsAlert('Lỗi kết nối đến server!');
      } finally {
        scriptSettingsConfirm.disabled = false;
      }
    });

    scriptSettingsCancel?.addEventListener('click', async () => {
      // Công tắc chỉ cho phép chuyển ON → OFF bằng chức năng Hủy kịch bản hiện có.
      // OFF → ON không tự khởi chạy với giá trị mặc định; Admin cần mở Edit và Xác nhận.
      if (window.isAdmin !== true || scriptSettingsCancel.disabled) return;

      try {
        scriptSettingsCancel.disabled = true;
        const response = await fetch('/api/script-settings/cancel-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initData: telegramInitData })
        });
        const data = await response.json();
        if (!data.success) {
          await gemsAlert(data.message || 'Không thể hủy kịch bản.');
          updateScriptSettingsCancelUI();
          return;
        }

        setSessionCountdownState(data.session);
        setFormCountdownState(data.form);
      } catch (error) {
        console.error('❌ Lỗi hủy kịch bản:', error);
        await gemsAlert('Lỗi kết nối đến server!');
        updateScriptSettingsCancelUI();
      }
    });

    scriptSettingsReset?.addEventListener('click', () => {
      if (window.isAdmin !== true) return;
      if (sessionDuration) sessionDuration.value = '60';
      if (formOpenDuration) formOpenDuration.value = '30';
    });

    updateScriptSettingsAdminUI();

    appNavbarToggle?.addEventListener('click', (event) => {
      event.stopPropagation();
      setNavbarOpen(!appNavbarDropdown?.classList.contains('open'));
    });

    async function copyTelegramIdToClipboard() {
      const telegramUser = getTelegramUserData();
      const telegramId = telegramUser?.id;

      if (telegramId === null || telegramId === undefined || telegramId === '') {
        await gemsAlert('⚠️ Không lấy được Telegram ID. Vui lòng mở ứng dụng từ Telegram Mini App.');
        return;
      }

      const text = String(telegramId);
      let copied = false;

      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          copied = true;
        }
      } catch (error) {
        console.warn('⚠️ Clipboard API không khả dụng:', error);
      }

      if (!copied) {
        try {
          const textarea = document.createElement('textarea');
          textarea.value = text;
          textarea.setAttribute('readonly', '');
          textarea.style.position = 'fixed';
          textarea.style.opacity = '0';
          document.body.appendChild(textarea);
          textarea.select();
          copied = document.execCommand('copy');
          textarea.remove();
        } catch (error) {
          console.warn('⚠️ Không thể dùng clipboard fallback:', error);
        }
      }

      if (copied) {
        await gemsAlert(`✅ Đã copy Telegram ID: ${text}`);
      } else {
        await gemsAlert(`⚠️ Không thể tự copy. Telegram ID của bạn là: ${text}`);
      }
    }

    appNavbarDropdown?.addEventListener('click', async (event) => {
      const item = event.target.closest('.app-navbar-item');
      if (!item) return;

      const navAction = item.dataset.navAction;
      if (navAction === 'copyTelegramId') {
        setNavbarOpen(false);
        await copyTelegramIdToClipboard();
        return;
      }

      const targetUrl = item.getAttribute('href');
      if (targetUrl) {
        setNavbarOpen(false);
        return;
      }

      const targetId = item.dataset.navTarget;
      const target = targetId ? document.getElementById(targetId) : null;
      if (target) {
        setNavbarOpen(false);
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });

    document.addEventListener('click', (event) => {
      if (!appNavbarDropdown?.classList.contains('open')) return;
      if (!event.target.closest('#appNavbar')) setNavbarOpen(false);
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') setNavbarOpen(false);
    });

    updateNavbarAdminUI();
    const btnAutoPlay = document.getElementById('btnAutoPlay');
    const wheelContainer = document.querySelector('.wheel-container');
    const btnReset = document.getElementById('btnReset');
    const adminPanel = document.getElementById('adminPanel');
    const songListEl = document.getElementById('songList');
    const listTitleEl = document.getElementById('listTitle');
    const canvas = document.getElementById('wheelCanvas');
    const ctx = canvas.getContext('2d');
    const playerCard = document.getElementById('playerCard');
    const winnerUser = document.getElementById('winnerUser');
    const winnerAction = document.getElementById('winnerAction');
    const ytPlayer = document.getElementById('ytPlayer');
    const audioNotice = document.getElementById('audioNotice');
    const btnAudioToggle = document.getElementById('btnAudioToggle');
    const btnPlaybackSync = document.getElementById('btnPlaybackSync');
    const btnPlaybackControl = document.getElementById('btnPlaybackControl');
    const volumeSlider = document.getElementById('volumeSlider');
    const volumeValue = document.getElementById('volumeValue');
    const iosVolumeHint = document.getElementById('iosVolumeHint');
    const playbackTimeline = document.getElementById('playbackTimeline');
    const playbackCurrentTime = document.getElementById('playbackCurrentTime');
    const playbackDuration = document.getElementById('playbackDuration');
    const onlineUserCount = document.getElementById('onlineUserCount');
    const onlineDetailsToggle = document.getElementById('onlineDetailsToggle');
    const onlineToggleIcon = document.getElementById('onlineToggleIcon');
    const onlineDetails = document.getElementById('onlineDetails');
    const onlineUserList = document.getElementById('onlineUserList');
    const onlineConnectionDetails = document.getElementById('onlineConnectionDetails');
    const blacklistBar = document.getElementById('blacklistBar');
    const blacklistCountEl = document.getElementById('blacklistCount');
    const blacklistDetailsToggle = document.getElementById('blacklistDetailsToggle');
    const blacklistToggleIcon = document.getElementById('blacklistToggleIcon');
    const blacklistDetails = document.getElementById('blacklistDetails');
    const blacklistListEl = document.getElementById('blacklistList');
    const communityChatMessagesEl = document.getElementById('communityChatMessages');
    const communityChatBackgroundManageBtn = document.getElementById('communityChatBackgroundManageBtn');
    const communityChatBackgroundManager = document.getElementById('communityChatBackgroundManager');
    const communityChatBackgroundCloseBtn = document.getElementById('communityChatBackgroundCloseBtn');
    const communityChatBackgroundFile = document.getElementById('communityChatBackgroundFile');
    const communityChatBackgroundUploadStatus = document.getElementById('communityChatBackgroundUploadStatus');
    const communityChatBackgroundPreview = document.getElementById('communityChatBackgroundPreview');
    const communityChatBackgroundPreviewImage = document.getElementById('communityChatBackgroundPreviewImage');
    const communityChatBackgroundPreviewUploadBtn = document.getElementById('communityChatBackgroundPreviewUploadBtn');
    const communityChatBackgroundPreviewCancelBtn = document.getElementById('communityChatBackgroundPreviewCancelBtn');
    const communityChatBackgroundList = document.getElementById('communityChatBackgroundList');
    const communityChatBackgroundResetBtn = document.getElementById('communityChatBackgroundResetBtn');
    let communityChatBackgroundPendingFile = null;
    let communityChatBackgroundPreviewUrl = null;
    let communityChatBackgroundBusy = false;
    let communityChatBackgrounds = [];
    let communityChatActiveBackground = null;

    const communityChatInputEl = document.getElementById('communityChatInput');
    const communityChatSendBtn = document.getElementById('communityChatSendBtn');
    const communityChatEmojiBtn = document.getElementById('communityChatEmojiBtn');
    const communityChatEmojiPicker = document.getElementById('communityChatEmojiPicker');
    const communityChatStatusEl = document.getElementById('communityChatStatus');
    const communityChatCounterEl = document.getElementById('communityChatCounter');
    const communityChatComposePreviewEl = document.getElementById('communityChatComposePreview');
    const communityChatComposePreviewTitleEl = document.getElementById('communityChatComposePreviewTitle');
    const communityChatComposePreviewTextEl = document.getElementById('communityChatComposePreviewText');
    const communityChatComposePreviewCancelBtn = document.getElementById('communityChatComposePreviewCancel');
    const communityChatImagePreviewEl = document.getElementById('communityChatImagePreview');
    const communityChatImagePreviewImgEl = document.getElementById('communityChatImagePreviewImg');
    const communityChatImagePreviewCancelBtn = document.getElementById('communityChatImagePreviewCancel');

    let communityChatPendingImageFile = null;
    let communityChatPendingImageUrl = null;
    let communityChatImageCompressionRequestId = 0;

    // Set lưu trữ ID các bài hát đã được thêm vào playlist trong phiên hiện tại
    const addedToPlaylistSet = new Set();

    // Toàn cục các biến lưu trữ instance Morph
    var menuMorph, playMorph, audioMorph, autoPlayMorph, onlineToggleMorph, blacklistToggleMorph, resetMorph, scriptEditMorph;

    // Đưa hàm createSvg ra ngoài để có thể tái sử dụng cho danh sách bài hát động
    const createSvg = (btn) => {
      btn.textContent = ''; // Xóa emoji tĩnh hiện tại
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      Object.assign(svg.style, {
        width: '22px', height: '22px', stroke: 'currentColor',
        strokeWidth: '2', fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round'
      });
      
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      svg.appendChild(path);
      btn.appendChild(svg);
      
      return path; 
    };

    function initMorphicons() {

      if (appNavbarToggle) menuMorph = createMorph(createSvg(appNavbarToggle), Menu);
      if (btnPlaybackControl) playMorph = createMorph(createSvg(btnPlaybackControl), Play);
      if (btnAudioToggle) audioMorph = createMorph(createSvg(btnAudioToggle), Volume2);
      if (btnAutoPlay) autoPlayMorph = createMorph(createSvg(btnAutoPlay), Shuffle);
      if (onlineToggleIcon) onlineToggleMorph = createMorph(createSvg(onlineToggleIcon), ChevronDown);
      if (blacklistToggleIcon) blacklistToggleMorph = createMorph(createSvg(blacklistToggleIcon), ChevronDown);
      if (btnReset) resetMorph = createMorph(createSvg(btnReset), RefreshCw);
      if (scriptSettingsEdit) scriptEditMorph = createMorph(createSvg(scriptSettingsEdit), Pencil);
    }

    // Gọi khởi tạo SVG cho các nút
    initMorphicons();

    const MUSIC_PREF_KEY = 'gemsMusicAudioPreference';

    let isFormOpen = true;
    let songs = [];
    let blockedSongs = [];
    let isSpinning = false;
    let spinRequestInFlight = false;
    let spinRequestSafetyTimer = null;
    let activeSpinAnimationToken = 0;

    function clearSpinRequestInFlight() {
      spinRequestInFlight = false;
      if (spinRequestSafetyTimer) {
        clearTimeout(spinRequestSafetyTimer);
        spinRequestSafetyTimer = null;
      }
      wheelContainer?.classList.remove('spin-pending');
    }

    function cancelActiveSpinAnimation() {
      activeSpinAnimationToken += 1;
      isSpinning = false;
      clearSpinRequestInFlight();
      wheelContainer?.classList.remove('is-spinning');
    }
    let isAdmin = false;
    let currentAngle = 0;
    let currentPlayingUrl = null;
    let currentSongId = null; // ID bài đang phát (bài này KHÔNG còn trong mảng songs)
    let currentAction = null;

    // ==================== REALTIME PLAYBACK SYNC (PHASE 6A) ====================
    // Server giữ playback state; client chỉ tính vị trí hiện tại từ startedAt.
    // Không polling socket và không gửi currentTime liên tục.
    let currentPlayback = null;
    let playbackStartTimer = null;
    let playbackScheduleToken = 0;
    // Phase 6B: timeline là UI cục bộ; không polling server và không gửi
    // currentTime liên tục. Chỉ gửi seek khi người dùng thả thanh kéo.
    let playbackTimelineTimer = null;
    let playbackTimelineDragging = false;
    let playbackTimelineSeekPending = false;
    let playbackTimelinePendingPosition = null;
    let playbackDurationSec = 0;
    let playbackTimelineSongId = null;
    const PLAYBACK_TIMELINE_TICK_MS = 250;

    // ==================== PLAYBACK CLOCK SYNC (PHASE 6C) ====================
    // Giữ offset đồng hồ server để timeline UI và nút cập nhật thủ công tính đúng vị trí.
    // Auto-seek đã tắt: không còn drift-correction interval hoặc foreground recovery.
    let serverClockOffsetMs = 0;

    // Phase 6A.1: giữ dấu vết thao tác Play vừa phát sinh trực tiếp từ user gesture.
    // Dùng để tránh server echo lại làm reload video, đồng thời reconcile theo
    // playback state authoritative sau khi server xác nhận.
    let pendingLocalPlayback = null;
    let autoplayBlockedNoticeShown = false;

    let youtubeApiPlayer = null;
    let youtubeApiReady = false;
    let youtubeApiReadyCallbacks = [];

    function flushYouTubeApiCallbacks() {
      youtubeApiReady = true;
      console.log('🎬 YouTube IFrame API đã sẵn sàng');

      const callbacks = youtubeApiReadyCallbacks.splice(0);
      callbacks.forEach(callback => {
        try {
          callback();
        } catch (error) {
          console.error('❌ Lỗi YouTube API callback:', error);
        }
      });
    }

    // YouTube API có thể tải rất nhanh trước khi callback được gán.
    // Vì vậy luôn kiểm tra window.YT ở nhiều thời điểm.
    window.onYouTubeIframeAPIReady = flushYouTubeApiCallbacks;

    // ==================== iOS AUTO PLAY DIAGNOSTIC (Step 8K) ====================
    // Chỉ ghi nhận event/order để xác định chính xác iOS chặn ở đâu.
    // Không thay đổi playback flow của Step 8J.
    const iosAutoPlayDiagnostic = {
      enabled: /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
      events: [],
      blocked: false,
      record(label, details = {}) {
        if (!this.enabled) return;
        const entry = {
          time: new Date().toISOString(),
          label,
          songId: currentSongId ?? null,
          playbackVersion: currentPlayback?.version ?? null,
          playbackStatus: currentPlayback?.status ?? null,
          youtubeState: (youtubeApiPlayer && typeof youtubeApiPlayer.getPlayerState === 'function')
            ? youtubeApiPlayer.getPlayerState() : null,
          ...details
        };
        this.events.push(entry);
        if (this.events.length > 80) this.events.shift();
        console.log('🍎 [Step 8K]', label, entry);
      }
    };

    if (iosAutoPlayDiagnostic.enabled) {
      window.__gemsIOSAutoPlayDiagnostic = iosAutoPlayDiagnostic;
      iosAutoPlayDiagnostic.record('diagnostic_ready');
    }
    if (iosVolumeHint) {
      const isIOSHardwareVolume =
        iosAutoPlayDiagnostic.enabled ||
        String(tg?.platform || '').toLowerCase() === 'ios';
      iosVolumeHint.hidden = !isIOSHardwareVolume;
    }

    // ==================== AUTO PLAY ====================
    // 0 = Phát 1 bài rồi dừng
    // 2 = Phát ngẫu nhiên

    let autoPlayMode = 0;
    let autoPlayControllerSocketId = null;

    // Chống gọi bài tiếp theo 2 lần khi YouTube
    // gửi nhiều trạng thái ENDED.

    const colors = ['#f44336', '#e91e63', '#9c27b0', '#673ab7', '#3f51b5', '#2196f3', '#03a9f4', '#00bcd4', '#009688', '#4caf50', '#8bc34a', '#cddc39', '#ffeb3b', '#ffc107', '#ff9800', '#ff5722'];

    // Xử lý Retina display cho Canvas sắc nét hơn
    const dpr = window.devicePixelRatio || 2;
    canvas.width = 300 * dpr;
    canvas.height = 300 * dpr;
    ctx.scale(dpr, dpr);

    // Parse YouTube: DÙNG CHUNG logic với server (public/shared/youtube.js).
    // Trước đây extractYouTubeId (regex) và isYouTubeUrl (URL API) viết riêng
    // ở client, dễ lệch với server — giờ chỉ còn một nguồn sự thật.
    function extractYouTubeId(url) {
      return YouTubeUtils.getYouTubeVideoId(url);
    }

    function updateOnlineSummary(summary = {}) {
      const count = Number(summary.users) || 0;
      if (onlineUserCount) {
        onlineUserCount.textContent = String(count);
      }
    }

    function renderOnlineDetails(payload = {}) {
      if (!window.isAdmin) return;

      const users = Array.isArray(payload.users) ? payload.users : [];
      const summary = payload.summary || {};
      const connections = Number(summary.connections) || 0;
      const devices = summary.devices || {};

      if (onlineUserList) {
        if (users.length === 0) {
          onlineUserList.innerHTML = '<div class="online-empty">Không có user nào đang online.</div>';
        } else {
          onlineUserList.innerHTML = users.map(user => {
            const name = escapeHtml(user.name || 'Người dùng');
            const connectionCount = Number(user.connections) || 0;
            return `<span class="online-user-chip" title="${name}">${name}${connectionCount > 1 ? ` · ${connectionCount} connections` : ''}</span>`;
          }).join('');
        }
      }

      if (onlineConnectionDetails) {
        onlineConnectionDetails.innerHTML = `
          📱 Connections: <strong>${connections}</strong><br>
          ├── 📱 Điện thoại: <strong>${Number(devices.phone) || 0}</strong><br>
          ├── 💻 Máy tính: <strong>${Number(devices.computer) || 0}</strong><br>
          └── 📲 Tablet: <strong>${Number(devices.tablet) || 0}</strong>
        `;
      }
    }

    function requestOnlineDetails() {
      if (!window.isAdmin || !socket.connected) return;
      socket.emit('requestOnlineDetails');
    }

    onlineDetailsToggle?.addEventListener('click', () => {
      if (!window.isAdmin) return;

      const open = onlineDetails?.classList.toggle('open') === true;
      onlineDetailsToggle.setAttribute('aria-expanded', String(open));

      // Morphicon: Đổi hướng mũi tên mượt mà
      if (onlineToggleMorph) {
          onlineToggleMorph.morphTo(open ? ChevronUp : ChevronDown, 'snappy');
        }

        if (open) {
          requestOnlineDetails();
        }
      });

    socket.on('onlineUsers', (summary) => {
      updateOnlineSummary(summary);

      // Nếu Admin đang mở bảng chi tiết, cập nhật ngay khi có người
      // vào/ra hoặc đổi số connection.
      if (window.isAdmin && onlineDetails?.classList.contains('open')) {
        requestOnlineDetails();
      }
    });

    socket.on('onlineDetails', (payload) => {
      renderOnlineDetails(payload);
    });

    // ==================== QUẢN LÝ TRẠNG THÁI SOCKET ====================
    // Tách rõ CONNECTED và AUTHENTICATED để tránh UI bị kẹt ở
    // "Đang kết nối" khi Socket.IO đã kết nối nhưng Telegram initData đến trễ.
    let socketAuthenticated = false;
    let authTimer = null;
    let authAttempts = 0;
    const MAX_AUTH_ATTEMPTS = 20;

    function setConnectionStatus(text, state = 'connecting') {
      // Trạng thái kết nối không còn hiển thị bằng chữ; giữ Switch an toàn
      // trong lúc socket chưa xác thực hoặc đã offline.
      if (!formOpenSwitch) return;
      if (state === 'offline' || state === 'connecting') {
        formOpenSwitch.disabled = true;
      } else {
        formOpenSwitch.disabled = window.isAdmin !== true;
      }
    }

    function clearAuthTimer() {
      if (authTimer) {
        clearInterval(authTimer);
        authTimer = null;
      }
    }

    // Biến cờ để chỉ chạy tải playlist 1 lần
    let hasPreloadedSavedSongs = false;

    // Hàm chạy ngầm tải toàn bộ nhạc trong playlist của user
    async function preloadUserSavedSongs() {
      if (!telegramInitData) return;
      try {
        const listRes = await fetch(`/api/my-playlists?initData=${encodeURIComponent(telegramInitData)}`);
        if (!listRes.ok) return;
        const listData = await listRes.json();
        if (!listData.success || !Array.isArray(listData.playlists)) return;

        // Quét từng playlist để lấy bài hát
        for (const p of listData.playlists) {
          try {
            const songsRes = await fetch(`/api/my-playlists/${p.id}/songs?initData=${encodeURIComponent(telegramInitData)}`);
            if (!songsRes.ok) continue;
            const songsData = await songsRes.json();
            if (songsData.success && Array.isArray(songsData.songs)) {
              songsData.songs.forEach(s => {
                const vid = extractYouTubeId(s.youtubeUrl);
                if (vid) addedToPlaylistSet.add(vid); // Thêm Video ID vào bộ nhớ tạm
              });
            }
          } catch (e) {}
        }
        updateUI(); // Render lại các nút Heart/Check
      } catch (e) {
        console.warn('⚠️ Lỗi tải trước playlist:', e);
      }
    }

    // ==================== COMMUNITY CHAT PHASE 3 ====================
    // Dùng socket đã xác thực sẵn của Mini App; không tạo kết nối/socket riêng.
    const communityChatMessages = new Map();
    // Phase 1B.4: Theo dõi các tin nhắn đang gửi yêu cầu cập nhật reaction.
    const communityChatReactionPending = new Set();
    const communityChatReactionPickersOpen = new Set();
    const communityChatReactionExpanded = new Set();
    const COMMUNITY_CHAT_REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👏', '🎉', '😍', '🥰', '🤣', '💯', '🙏', '🤔', '😎', '🥳', '😭', '✨'];
    const communityChatEmphasisPending = new Set();
    let communityChatSending = false;
    let communityChatLoaded = false;
    let communityChatHasMore = false;
    let communityChatNextCursor = null;
    let communityChatLoadingOlder = false;
    let communityChatReplyTo = null;
    let communityChatEditingId = null;
    let communityChatReadObserver = null;
    const communityChatReadQueue = new Set();
    let communityChatReadFlushTimer = null;
    const COMMUNITY_CHAT_MAX_CHARS = 100;

    function countChatGraphemes(value) {
      const text = String(value || '');
      if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
        return Array.from(new Intl.Segmenter('vi', { granularity: 'grapheme' }).segment(text)).length;
      }
      return Array.from(text).length;
    }

    function setCommunityChatStatus(message, isError = false) {
      if (!communityChatStatusEl) return;
      communityChatStatusEl.textContent = message;
      communityChatStatusEl.style.color = isError ? '#d32f2f' : '';
    }

    function setCommunityChatBackgroundStatus(message, isError = false) {
      if (!communityChatBackgroundUploadStatus) return;
      communityChatBackgroundUploadStatus.textContent = message || '';
      communityChatBackgroundUploadStatus.style.color = isError ? '#d32f2f' : '';
    }

    function applyCommunityChatBackground(background) {
      communityChatActiveBackground = background || null;
      if (!communityChatMessagesEl) return;
      if (background?.secureUrl) {
        const safeUrl = String(background.secureUrl).replace(/(["\\])/g, '\\$1');
        communityChatMessagesEl.style.backgroundImage = `linear-gradient(rgba(0,0,0,.15), rgba(0,0,0,.15)), url("${safeUrl}")`;
        communityChatMessagesEl.classList.add('has-custom-background');
      } else {
        communityChatMessagesEl.style.backgroundImage = '';
        communityChatMessagesEl.classList.remove('has-custom-background');
      }
      renderCommunityChatBackgroundList();
    }

    async function communityChatBackgroundRequest(url, options = {}) {
      const response = await fetch(url, options);
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data?.success !== true) throw new Error(data?.message || `Yêu cầu thất bại (${response.status}).`);
      return data;
    }

    async function loadCommunityChatBackgroundLibrary() {
      if (!window.isAdmin || !telegramInitData) return;

      try {
        const data = await communityChatBackgroundRequest(
          `/api/community-chat/backgrounds?initData=${encodeURIComponent(telegramInitData)}`,
          {
            method: 'GET',
            cache: 'no-store'
          }
        );

        communityChatBackgrounds = Array.isArray(data.backgrounds)
          ? data.backgrounds
          : [];

        applyCommunityChatBackground(data.activeBackground || null);

        renderCommunityChatBackgroundList();

      } catch (error) {
        console.error('Community Chat background library:', error);

        setCommunityChatBackgroundStatus(
          error.message || 'Không thể tải thư viện hình nền.',
          true
        );
      }
    }

    function renderCommunityChatBackgroundList() {
      if (!communityChatBackgroundList) return;
      communityChatBackgroundList.replaceChildren();
      if (!communityChatBackgrounds.length) {
        const empty = document.createElement('div');
        empty.className = 'community-chat-bg-empty';
        empty.textContent = 'Thư viện chưa có hình nền nào.';
        communityChatBackgroundList.appendChild(empty);
        return;
      }
      communityChatBackgrounds.forEach((item) => {
        const card = document.createElement('div');
        card.className = 'community-chat-bg-item' + (String(item.id) === String(communityChatActiveBackground?.id) ? ' active' : '');
        const image = document.createElement('img');
        image.src = item.secureUrl;
        image.alt = 'Hình nền Community Chat';
        image.loading = 'lazy';
        const name = document.createElement('div');
        name.className = 'community-chat-bg-item-name';

        name.textContent = `${item.format || 'image'} · ${Math.max(1, Math.round((Number(item.bytes) || 0) / 1024))} KB`;

        // Chỉ Owner mới nhìn thấy thông tin người tải ảnh.
        let uploader = null;

        if (window.isOwner) {
          uploader = document.createElement('div');
          uploader.className = 'community-chat-bg-item-uploader';

          const uploaderName =
            item.createdByName ||
            item.createdBy ||
            'Không rõ';

          const username = item.createdByUsername
            ? ` (@${String(item.createdByUsername).replace(/^@/, '')})`
            : '';

          let uploadedAt = '';

          if (item.createdAt) {
            const date = new Date(item.createdAt);

            if (!Number.isNaN(date.getTime())) {
              uploadedAt = date.toLocaleString('vi-VN');
            }
          }

          uploader.textContent =
            `Tải lên bởi: ${uploaderName}${username}` +
            (uploadedAt ? ` · ${uploadedAt}` : '');
        }

        const actions = document.createElement('div');

        actions.className = 'community-chat-bg-item-actions';
        const select = document.createElement('button');
        select.type = 'button';
        select.textContent = String(item.id) === String(communityChatActiveBackground?.id) ? 'Đang dùng' : 'Áp dụng';
        select.disabled = String(item.id) === String(communityChatActiveBackground?.id) || communityChatBackgroundBusy;
        select.addEventListener('click', () => activateCommunityChatBackground(item.id));
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'delete';
        remove.textContent = 'Xóa';
        remove.disabled = communityChatBackgroundBusy;
        remove.addEventListener('click', () => deleteCommunityChatBackground(item));
        actions.append(select, remove);
        if (uploader) {
          card.append(image, name, uploader, actions);
        } else {
          card.append(image, name, actions);
        }
        communityChatBackgroundList.appendChild(card);
      });
    }


    async function activateCommunityChatBackground(id) {
      if (!window.isAdmin || communityChatBackgroundBusy) return;

      communityChatBackgroundBusy = true;
      renderCommunityChatBackgroundList();

      try {
        const data = await communityChatBackgroundRequest(
          `/api/community-chat/backgrounds/${encodeURIComponent(id)}/active`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ initData: telegramInitData })
          }
        );

        applyCommunityChatBackground(data.background || null);

        setCommunityChatBackgroundStatus(
          'Đã áp dụng hình nền cho tài khoản của bạn.'
        );

      } catch (error) {
        setCommunityChatBackgroundStatus(error.message, true);
      } finally {
        communityChatBackgroundBusy = false;
        renderCommunityChatBackgroundList();
      }
    }

    async function deleteCommunityChatBackground(item) {
      if (!window.isAdmin || communityChatBackgroundBusy) return;
      const isActive = String(item.id) === String(communityChatActiveBackground?.id);
      const prompt = isActive
        ? 'Hình nền này đang được tài khoản của bạn sử dụng. Xóa sẽ đưa tài khoản của bạn về hình nền mặc định. Bạn có chắc chắn?'
        : 'Bạn có chắc muốn xóa hình nền này khỏi thư viện?';
      if (!(await gemsConfirm(prompt))) return;
      communityChatBackgroundBusy = true;
      renderCommunityChatBackgroundList();
      try {
        const data = await communityChatBackgroundRequest(`/api/community-chat/backgrounds/${encodeURIComponent(item.id)}`, {
          method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ initData: telegramInitData })
        });
        communityChatBackgrounds = communityChatBackgrounds.filter(
          entry => String(entry.id) !== String(item.id)
        );

        if (isActive) {
          applyCommunityChatBackground(null);
        }
        setCommunityChatBackgroundStatus('Đã xóa hình nền khỏi thư viện.');
      } catch (error) { setCommunityChatBackgroundStatus(error.message, true); }
      finally { communityChatBackgroundBusy = false; renderCommunityChatBackgroundList(); }
    }

    async function uploadCommunityChatBackground() {
      const file = communityChatBackgroundPendingFile;
      if (!window.isAdmin || !file || communityChatBackgroundBusy) return;
      const allowed = ['image/jpeg', 'image/png', 'image/webp'];
      if (!allowed.includes(file.type) || file.size < 1 || file.size > 5 * 1024 * 1024) {
        setCommunityChatBackgroundStatus('Chỉ nhận JPG, PNG, WebP và dung lượng tối đa 5 MB.', true);
        return;
      }
      communityChatBackgroundBusy = true;
      communityChatBackgroundPreviewUploadBtn.disabled = true;
      setCommunityChatBackgroundStatus('Đang chuẩn bị tải ảnh...');
      try {
        const signature = await communityChatBackgroundRequest('/api/community-chat/backgrounds/upload-signature', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ initData: telegramInitData })
        });
        const form = new FormData();
        form.append('file', file);
        form.append('api_key', signature.apiKey);
        form.append('timestamp', String(signature.timestamp));
        form.append('folder', signature.folder);
        form.append('signature', signature.signature);
        setCommunityChatBackgroundStatus('Đang tải ảnh lên kho lưu trữ...');
        const cloudResponse = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(signature.cloudName)}/image/upload`, { method: 'POST', body: form });
        const cloudData = await cloudResponse.json().catch(() => ({}));
        if (!cloudResponse.ok || !cloudData.secure_url || !cloudData.public_id) throw new Error(cloudData.error?.message || 'Cloudinary không thể tải ảnh lên.');
        const registered = await communityChatBackgroundRequest('/api/community-chat/backgrounds', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initData: telegramInitData, publicId: cloudData.public_id, secureUrl: cloudData.secure_url, format: cloudData.format, bytes: cloudData.bytes, width: cloudData.width, height: cloudData.height })
        });
        communityChatBackgrounds.unshift(registered.background);
        communityChatBackgroundPendingFile = null;
        communityChatBackgroundFile.value = '';
        communityChatBackgroundPreview.hidden = true;
        if (communityChatBackgroundPreviewUrl) URL.revokeObjectURL(communityChatBackgroundPreviewUrl);
        communityChatBackgroundPreviewUrl = null;
        renderCommunityChatBackgroundList();
        setCommunityChatBackgroundStatus('Đã thêm ảnh vào thư viện. Chọn “Áp dụng” để đặt làm hình nền cho tài khoản của bạn.');
      } catch (error) { setCommunityChatBackgroundStatus(error.message || 'Không thể tải hình nền.', true); }
      finally { communityChatBackgroundBusy = false; communityChatBackgroundPreviewUploadBtn.disabled = false; renderCommunityChatBackgroundList(); }
    }

    communityChatBackgroundManageBtn?.addEventListener('click', async () => {
      if (!window.isAdmin) return;
      const opening = communityChatBackgroundManager.hidden;
      communityChatBackgroundManager.hidden = !opening;
      communityChatBackgroundManageBtn.setAttribute('aria-expanded', String(opening));
      if (opening) await loadCommunityChatBackgroundLibrary();
    });
    communityChatBackgroundCloseBtn?.addEventListener('click', () => {
      communityChatBackgroundManager.hidden = true;
      communityChatBackgroundManageBtn?.setAttribute('aria-expanded', 'false');
    });
    communityChatBackgroundFile?.addEventListener('change', () => {
      const file = communityChatBackgroundFile.files?.[0] || null;
      if (!file) return;
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024 || file.size < 1) {
        setCommunityChatBackgroundStatus('Chỉ nhận JPG, PNG, WebP và dung lượng tối đa 5 MB.', true);
        communityChatBackgroundFile.value = '';
        return;
      }
      communityChatBackgroundPendingFile = file;
      if (communityChatBackgroundPreviewUrl) URL.revokeObjectURL(communityChatBackgroundPreviewUrl);
      communityChatBackgroundPreviewUrl = URL.createObjectURL(file);
      communityChatBackgroundPreviewImage.src = communityChatBackgroundPreviewUrl;
      communityChatBackgroundPreview.hidden = false;
      setCommunityChatBackgroundStatus('Xem trước ảnh trước khi tải lên thư viện.');
    });
    communityChatBackgroundPreviewUploadBtn?.addEventListener('click', uploadCommunityChatBackground);
    communityChatBackgroundPreviewCancelBtn?.addEventListener('click', () => {
      communityChatBackgroundPendingFile = null;
      communityChatBackgroundFile.value = '';
      communityChatBackgroundPreview.hidden = true;
      if (communityChatBackgroundPreviewUrl) URL.revokeObjectURL(communityChatBackgroundPreviewUrl);
      communityChatBackgroundPreviewUrl = null;
    });
    communityChatBackgroundResetBtn?.addEventListener('click', async () => {
      if (!window.isAdmin || communityChatBackgroundBusy) return;
      if (!(await gemsConfirm('Khôi phục background mặc định theo theme hiện tại?'))) return;
      communityChatBackgroundBusy = true;
      try {
        const data = await communityChatBackgroundRequest('/api/community-chat/backgrounds/reset', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ initData: telegramInitData })
        });
        applyCommunityChatBackground(data.background || null);
        setCommunityChatBackgroundStatus('Đã khôi phục background mặc định.');
      } catch (error) { setCommunityChatBackgroundStatus(error.message, true); }
      finally { communityChatBackgroundBusy = false; renderCommunityChatBackgroundList(); }
    });

    function formatCommunityChatTime(value) {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '';
      return date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    }

    function createCommunityChatLucideIcon(iconDefinition, action) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      const iconSize = action === 'send' ? '18' : '15';
      svg.setAttribute('width', iconSize);
      svg.setAttribute('height', iconSize);
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');

      // Một số bản build của package `lucide` export icon dưới dạng component,
      // không cung cấp `iconNode`. Dùng SVG path Lucide tương ứng làm fallback
      // để nút Reply/Edit không bị trống icon trên các môi trường đó.
      const fallbackNodes = {
        send: [
          ['path', { d: 'm22 2-7 20-4-9-9-4Z' }],
          ['path', { d: 'M22 2 11 13' }]
        ],
        reply: [
          ['path', { d: 'm22 2-7 20-4-9-9-4Z' }],
          ['path', { d: 'M22 2 11 13' }]
        ],
        edit: [
          ['path', { d: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.17a2 2 0 0 0-.5.83l-1.3 4.3a.5.5 0 0 0 .62.62l4.3-1.3a2 2 0 0 0 .83-.5z' }],
          ['path', { d: 'm15 5 4 4' }]
        ],
        enlarge: [
          ['circle', { cx: '11', cy: '11', r: '8' }],
          ['path', { d: 'm21 21-4.35-4.35' }]
        ],
        read: [
          ['path', { d: 'M20 6 9 17l-5-5' }]
        ],
        reaction: [
          ['circle', { cx: '12', cy: '12', r: '10' }],
          ['path', { d: 'M8 14s1.5 2 4 2 4-2 4-2' }],
          ['path', { d: 'M9 9h.01M15 9h.01' }]
        ],
        'reaction-expand': [
          ['path', { d: 'm6 9 6 6 6-6' }]
        ],
        'reaction-collapse': [
          ['path', { d: 'm18 15-6-6-6 6' }]
        ]
      };
      const iconNodes = Array.isArray(iconDefinition?.iconNode) && iconDefinition.iconNode.length
        ? iconDefinition.iconNode
        : (fallbackNodes[action] || []);

      iconNodes.forEach(([tag, attrs]) => {
        const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
        Object.entries(attrs || {}).forEach(([key, value]) => node.setAttribute(key, String(value)));
        svg.appendChild(node);
      });
      return svg;
    }

    function createCommunityChatActionButton(action, label, iconDefinition, messageId) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'community-chat-action-btn';
      button.dataset.chatAction = action;
      button.dataset.messageId = String(messageId);
      button.setAttribute('aria-label', label);
      button.title = label;
      button.appendChild(createCommunityChatLucideIcon(iconDefinition, action));
      return button;
    }

    function renderCommunityChatMessages(shouldScroll = true, forceBottom = false, preserveScrollHeight = false) {
      if (!communityChatMessagesEl) return;
      const previousScrollTop = communityChatMessagesEl.scrollTop;
      const previousScrollHeight = communityChatMessagesEl.scrollHeight;
      const wasNearBottom = previousScrollHeight - communityChatMessagesEl.clientHeight - previousScrollTop < 45;
      const entries = Array.from(communityChatMessages.values()).sort((a, b) => {
        const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        return diff || String(a.id).localeCompare(String(b.id), undefined, { numeric: true });
      });
      communityChatMessagesEl.replaceChildren();
      if (communityChatHasMore || communityChatLoadingOlder) {
        const moreButton = document.createElement('button');
        moreButton.type = 'button';
        moreButton.className = 'community-chat-load-more';
        moreButton.dataset.chatLoadOlder = 'true';
        moreButton.disabled = communityChatLoadingOlder;
        moreButton.textContent = communityChatLoadingOlder ? 'Đang tải tin nhắn cũ...' : '↑ Xem thêm tin nhắn cũ';
        moreButton.setAttribute('aria-label', 'Xem thêm tin nhắn cũ');
        communityChatMessagesEl.appendChild(moreButton);
      }
      if (!entries.length) {
        const empty = document.createElement('div');
        empty.className = 'community-chat-empty';
        empty.textContent = 'Chưa có tin nhắn. Hãy bắt đầu cuộc trò chuyện!';
        communityChatMessagesEl.appendChild(empty);
        return;
      }
      entries.forEach((item) => {
        const messageId = String(item.id);
        const row = document.createElement('div');
        row.className = 'community-chat-message-row' + (item.isOwn === true ? ' is-own' : '');
        row.dataset.messageId = messageId;

        const bubble = document.createElement('div');
        bubble.className = 'community-chat-message' + (item.isOwn === true ? ' is-own' : '') + (item.isEmphasized === true ? ' is-emphasized' : '');
        bubble.dataset.messageId = messageId;
      
        const meta = document.createElement('div');
        meta.className = 'community-chat-message-meta';

        const sender = document.createElement('span');
        sender.className = 'community-chat-sender';
        sender.textContent = item.senderName || 'Người dùng';

        const time = document.createElement('time');
        time.className = 'community-chat-time';
        time.textContent = formatCommunityChatTime(item.createdAt);
        meta.append(sender, time);
        if (item.isOwn === true && item.hasBeenRead === true) {
          const readIcon = createCommunityChatLucideIcon(Check, 'read');
          readIcon.classList.add('community-chat-read-icon');
          readIcon.setAttribute('aria-label', 'Đã xem');
          readIcon.setAttribute('title', 'Đã xem');
          meta.appendChild(readIcon);
        }
        bubble.appendChild(meta);

        if (item.replyTo) {
          const quote = document.createElement('div');
          quote.className = 'community-chat-reply-quote';
          const quoteSender = document.createElement('strong');
          quoteSender.textContent = item.replyTo.senderName || 'Tin nhắn được trích dẫn';
          const quoteText = document.createElement('span');
          quoteText.textContent = item.replyTo.message || '';
          quote.append(quoteSender, quoteText);
          bubble.appendChild(quote);
        }
 
                // Phase 4A: Hiển thị ảnh Cloudinary trong tin nhắn.
        if (item.imageSecureUrl) {
          try {
            const imageUrl = new URL(item.imageSecureUrl);

            // Chỉ chấp nhận ảnh HTTPS từ Cloudinary.
            if (
              imageUrl.protocol === 'https:' &&
              imageUrl.hostname === 'res.cloudinary.com'
            ) {
              const chatImage = document.createElement('img');

              chatImage.className = 'community-chat-message-image';
              chatImage.src = imageUrl.href;
              chatImage.alt = 'Ảnh đính kèm trong tin nhắn';
              chatImage.loading = 'lazy';
              chatImage.decoding = 'async';
              chatImage.referrerPolicy = 'no-referrer';

              chatImage.style.cursor = 'zoom-in';

              chatImage.addEventListener('click', (event) => {
                event.stopPropagation();
                openCommunityChatImageViewer(imageUrl.href);
              });

              bubble.appendChild(chatImage);
            }
          } catch (error) {
            console.warn('Community Chat: URL ảnh không hợp lệ.', error);
          }
        }
        
        // Dựng nội dung văn bản (nếu có).
        const messageText = String(item.message || '').trim();

        if (messageText || item.editedAt) {
          const body = document.createElement('div');
          body.className = 'community-chat-message-text';
          body.textContent = messageText;

          if (item.editedAt) {
            const edited = document.createElement('span');
            edited.className = 'community-chat-edited-label';
            edited.textContent = ' · đã chỉnh sửa';
            body.appendChild(edited);
          }

          bubble.appendChild(body);
        }

        const actions = document.createElement('div');
        actions.className = 'community-chat-message-actions';
        actions.appendChild(createCommunityChatActionButton('reply', 'Reply', Send, item.id));
        actions.appendChild(createCommunityChatActionButton('enlarge', item.isEmphasized === true ? 'Thu nhỏ' : 'Phóng to', Search, item.id));
        if (item.isOwn === true) {
          actions.appendChild(createCommunityChatActionButton('edit', 'Edit', Pencil, item.id));
        }
        actions.appendChild(createCommunityChatActionButton('reaction', 'Thả cảm xúc', Smile, item.id));
        bubble.appendChild(actions);

        // Tạo vùng nội dung riêng, chứa avatar và bubble.
        const messageContent = document.createElement('div');
        messageContent.className = 'community-chat-message-content';

        // Tạo Avatar người gửi bên ngoài bubble.
        if (item.avatarUrl) {
          const avatar = document.createElement('img');
          avatar.className = 'community-chat-sender-avatar';
          avatar.src = item.avatarUrl;
          avatar.alt = '';
          avatar.loading = 'lazy';
          avatar.referrerPolicy = 'no-referrer';

          messageContent.classList.add('has-sender-avatar');

          // Tin nhắn của mình: bubble trước, avatar bên phải.
          if (item.isOwn === true) {
            messageContent.append(bubble, avatar);
          } else {
            // Tin nhắn người khác: avatar bên trái, bubble bên phải.
            messageContent.append(avatar, bubble);
          }
        } else {
          // Không có avatar: giữ nguyên bubble.
          messageContent.appendChild(bubble);
        }

        // Bảng chọn chỉ được dựng khi người dùng gọi ra; mặc định luôn ẩn.
        const picker = document.createElement('div');
        picker.className = 'community-chat-reaction-picker';
        picker.dataset.chatReactionPicker = messageId;
        picker.hidden = !communityChatReactionPickersOpen.has(messageId);
        const visibleEmojiCount = communityChatReactionExpanded.has(messageId) ? COMMUNITY_CHAT_REACTION_EMOJIS.length : 6;
        COMMUNITY_CHAT_REACTION_EMOJIS.slice(0, visibleEmojiCount).forEach((emoji) => {
          const choice = document.createElement('button');
          choice.type = 'button';
          choice.className = 'community-chat-reaction-choice';
          choice.dataset.chatReactionEmoji = emoji;
          choice.dataset.messageId = messageId;
          choice.textContent = emoji;
          choice.setAttribute('aria-label', `Thả ${emoji}`);
          picker.appendChild(choice);
        });
        const expand = document.createElement('button');
        expand.type = 'button';
        expand.className = 'community-chat-reaction-expand';
        expand.dataset.chatReactionExpand = messageId;
        expand.setAttribute('aria-label', communityChatReactionExpanded.has(messageId) ? 'Thu gọn emoji' : 'Xem thêm emoji');
        expand.title = communityChatReactionExpanded.has(messageId) ? 'Thu gọn' : 'Xem thêm';
        expand.appendChild(createCommunityChatLucideIcon(communityChatReactionExpanded.has(messageId) ? ChevronUp : ChevronDown, communityChatReactionExpanded.has(messageId) ? 'reaction-collapse' : 'reaction-expand'));
        picker.appendChild(expand);

      // Phase 1B.4: Hiển thị emoji reaction kèm avatar người reaction.
      const reactions = Array.isArray(item.reactions) ? item.reactions : [];

      const reactionLine = document.createElement('div');
      reactionLine.className = 'community-chat-reaction-inline';

      reactions.forEach((reaction) => {
        if (!reaction || !reaction.emoji) return;

        const result = document.createElement('button');
        result.type = 'button';
        result.className = 'community-chat-reaction-result';

        if (item.myReaction === reaction.emoji) {
          result.classList.add('is-selected');
        }

        result.dataset.chatReactionToggle = 'true';
        result.dataset.messageId = messageId;
        result.dataset.emoji = reaction.emoji;

        const users = Array.isArray(reaction.users) ? reaction.users : [];

        result.setAttribute(
          'aria-label',
          `${reaction.emoji}${item.myReaction === reaction.emoji ? ', cảm xúc của bạn' : ''}`
        );

        const emojiNode = document.createElement('span');
        emojiNode.className = 'community-chat-reaction-emoji';
        emojiNode.textContent = reaction.emoji;
        result.appendChild(emojiNode);

        // Avatar của những người đã reaction emoji này.
        const avatarStack = document.createElement('span');
        avatarStack.className = 'community-chat-reaction-avatars';

        users.forEach((user) => {
          if (!user || !user.avatarUrl) return;

          const avatar = document.createElement('img');
          avatar.className = 'community-chat-reaction-avatar';
          avatar.src = user.avatarUrl;
          avatar.alt = user.displayName || 'Người dùng';
          avatar.title = user.displayName || 'Người dùng';
          avatar.loading = 'lazy';
          avatar.referrerPolicy = 'no-referrer';

          avatarStack.appendChild(avatar);
        });

        if (avatarStack.childElementCount > 0) {
          result.appendChild(avatarStack);
        }

        reactionLine.appendChild(result);
      });

      // Chỉ hiển thị dòng reaction khi có dữ liệu.
      reactionLine.hidden = reactionLine.childElementCount === 0;

      // Giữ reaction bên trong bong bóng chat.
      bubble.appendChild(reactionLine);


      // Picker vẫn độc lập với bong bóng chat.
      row.append(messageContent, picker);

        communityChatMessagesEl.appendChild(row);
      });
      if (forceBottom || (shouldScroll && wasNearBottom)) communityChatMessagesEl.scrollTop = communityChatMessagesEl.scrollHeight;
      else if (preserveScrollHeight) {
        // Giữ nguyên tin nhắn đang đọc khi chèn trang cũ vào phía trên.
        communityChatMessagesEl.scrollTop = previousScrollTop + (communityChatMessagesEl.scrollHeight - previousScrollHeight);
      } else communityChatMessagesEl.scrollTop = previousScrollTop;
      observeCommunityChatMessages();
    }

    function setCommunityChatComposeMode(mode, message = null) {
      communityChatReplyTo = mode === 'reply' ? message : null;
      communityChatEditingId = mode === 'edit' && message ? String(message.id) : null;
      if (communityChatComposePreviewEl) {
        const active = mode === 'reply' || mode === 'edit';
        communityChatComposePreviewEl.hidden = !active;
        if (active) {
          communityChatComposePreviewTitleEl.textContent = mode === 'reply'
            ? `Đang trả lời ${message?.senderName || 'người dùng'}`
            : 'Đang chỉnh sửa tin nhắn';
          communityChatComposePreviewTextEl.textContent = mode === 'reply'
            ? (message?.message || '')
            : (message?.message || '');
        }
      }
      if (communityChatSendBtn) {
        communityChatSendBtn.title = mode === 'edit' ? 'Lưu chỉnh sửa' : 'Gửi';
        communityChatSendBtn.setAttribute('aria-label', mode === 'edit' ? 'Lưu chỉnh sửa' : 'Gửi tin nhắn');
        if (mode === 'edit') {
          communityChatSendBtn.textContent = '✓';
        } else {
          communityChatSendBtn.replaceChildren(createCommunityChatLucideIcon(Send, 'send'));
        }
      }
    }

    async function compressCommunityChatImageToWebP(file) {
      let bitmap = null;
      let sourceUrl = null;

      try {
        let source;
        let width;
        let height;

        if (typeof createImageBitmap === 'function') {
          bitmap = await createImageBitmap(file);
          source = bitmap;
          width = bitmap.width;
          height = bitmap.height;
        } else {
          sourceUrl = URL.createObjectURL(file);

          const image = await new Promise((resolve, reject) => {
            const img = new Image();

            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('Không thể đọc ảnh.'));
            img.src = sourceUrl;
          });

          source = image;
          width = image.naturalWidth;
          height = image.naturalHeight;
        }

        if (!width || !height) {
          throw new Error('Kích thước ảnh không hợp lệ.');
        }

        // Không phóng to ảnh nhỏ hơn 1200 px.
        const scale = Math.min(1, 1200 / width);

        const outputWidth = Math.max(1, Math.round(width * scale));
        const outputHeight = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = outputWidth;
        canvas.height = outputHeight;

        const context = canvas.getContext('2d');

        if (!context) {
          throw new Error('Không thể khởi tạo bộ xử lý ảnh.');
        }

        context.drawImage(
          source,
          0,
          0,
          outputWidth,
          outputHeight
        );

        const blob = await new Promise((resolve, reject) => {
          canvas.toBlob(
            result => {
              if (!result) {
                reject(new Error('Không thể nén ảnh.'));
                return;
              }

              resolve(result);
            },
            'image/webp',
            0.78
          );
        });

        if (blob.type !== 'image/webp') {
          throw new Error('Trình duyệt không hỗ trợ xuất ảnh WebP.');
        }

        const originalName = String(file.name || 'image')
          .replace(/\.[^.]+$/, '');

        return new File(
          [blob],
          `${originalName}.webp`,
          {
            type: 'image/webp',
            lastModified: Date.now()
          }
        );

      } finally {
        if (bitmap) bitmap.close();

        if (sourceUrl) {
          URL.revokeObjectURL(sourceUrl);
        }
      }
    }

    function clearCommunityChatPendingImage() {
      communityChatImageCompressionRequestId++;
      communityChatPendingImageFile = null;

      if (communityChatPendingImageUrl) {
        URL.revokeObjectURL(communityChatPendingImageUrl);
        communityChatPendingImageUrl = null;
      }

      if (communityChatImagePreviewImgEl) {
        communityChatImagePreviewImgEl.removeAttribute('src');
      }

      if (communityChatImagePreviewEl) {
        communityChatImagePreviewEl.hidden = true;
      }

      updateCommunityChatCounter();
    }

    function setCommunityChatPendingImage(file) {
      if (!file || !String(file.type || '').startsWith('image/')) {
        return false;
      }

      if (communityChatEditingId) {
        setCommunityChatStatus(
          'Không thể đính kèm ảnh khi đang chỉnh sửa tin nhắn.',
          true
        );
        return false;
      }

      clearCommunityChatPendingImage();

      communityChatPendingImageFile = file;
      communityChatPendingImageUrl = URL.createObjectURL(file);

      if (communityChatImagePreviewImgEl) {
        communityChatImagePreviewImgEl.src = communityChatPendingImageUrl;
      }

      if (communityChatImagePreviewEl) {
        communityChatImagePreviewEl.hidden = false;
      }

      setCommunityChatStatus('Đã nhận ảnh WebP. Bạn có thể gửi ngay.');

      updateCommunityChatCounter();

      return true;
    }

    function beginCommunityChatReply(message) {
      if (!message) return;
      setCommunityChatComposeMode('reply', message);
      if (communityChatInputEl) {
        communityChatInputEl.value = '';
        updateCommunityChatCounter();
        communityChatInputEl.focus();
      }
    }

    function beginCommunityChatEdit(message) {
      if (!message || message.isOwn !== true) return;
      clearCommunityChatPendingImage();
      setCommunityChatComposeMode('edit', message);
      if (communityChatInputEl) {
        communityChatInputEl.value = String(message.message || '');
        updateCommunityChatCounter();
        communityChatInputEl.focus();
        communityChatInputEl.setSelectionRange(communityChatInputEl.value.length, communityChatInputEl.value.length);
      }
    }

    function openCommunityChatImageViewer(imageUrl) {
      // Không tạo nhiều hộp xem ảnh cùng lúc.
      if (document.getElementById('communityChatImageViewer')) return;

      const overlay = document.createElement('div');
      overlay.id = 'communityChatImageViewer';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-label', 'Xem ảnh phóng to');

      Object.assign(overlay.style, {
        position: 'fixed',
        inset: '0',
        zIndex: '10000',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        boxSizing: 'border-box',
        background: 'rgba(0, 0, 0, 0.92)',
        cursor: 'zoom-out'
      });

      const image = document.createElement('img');
      image.src = imageUrl;
      image.alt = 'Ảnh phóng to trong Community Chat';

      Object.assign(image.style, {
        display: 'block',
        maxWidth: '94vw',
        maxHeight: '90vh',
        width: 'auto',
        height: 'auto',
        objectFit: 'contain',
        borderRadius: '8px',
        boxShadow: '0 8px 32px rgba(0,0,0,.4)',
        cursor: 'default'
      });

      const closeButton = document.createElement('button');
      closeButton.type = 'button';
      closeButton.textContent = '×';
      closeButton.setAttribute('aria-label', 'Đóng ảnh');

      Object.assign(closeButton.style, {
        position: 'absolute',
        top: '12px',
        right: '16px',
        width: '42px',
        height: '42px',
        border: '0',
        borderRadius: '50%',
        background: 'rgba(255,255,255,.16)',
        color: '#fff',
        fontSize: '32px',
        lineHeight: '1',
        cursor: 'pointer'
      });

      const previousOverflow = document.body.style.overflow;

      function closeViewer() {
        overlay.remove();
        document.body.style.overflow = previousOverflow;
        document.removeEventListener('keydown', handleViewerKeydown);
      }

      function handleViewerKeydown(event) {
        if (event.key === 'Escape') {
          closeViewer();
        }
      }

      closeButton.addEventListener('click', closeViewer);

      overlay.addEventListener('click', (event) => {
        if (event.target === overlay) {
          closeViewer();
        }
      });

      image.addEventListener('click', (event) => {
        event.stopPropagation();
      });

      overlay.append(image, closeButton);
      document.body.appendChild(overlay);

      document.body.style.overflow = 'hidden';
      document.addEventListener('keydown', handleViewerKeydown);

      closeButton.focus();
    }

    function upsertCommunityChatMessage(message, shouldScroll = true, forceBottom = false) {
      if (!message || message.id == null) return;
      communityChatMessages.set(String(message.id), message);
      renderCommunityChatMessages(shouldScroll, forceBottom);
    }

    function queueCommunityChatRead(messageId) {
      if (!messageId || !telegramInitData) return;
      communityChatReadQueue.add(String(messageId));
      if (communityChatReadFlushTimer) return;
      communityChatReadFlushTimer = setTimeout(flushCommunityChatReadQueue, 350);
    }

    async function flushCommunityChatReadQueue() {
      communityChatReadFlushTimer = null;
      const messageIds = Array.from(communityChatReadQueue).slice(0, 100);
      messageIds.forEach(id => communityChatReadQueue.delete(id));
      if (!messageIds.length || !telegramInitData || !socketAuthenticated) return;
      try {
        const response = await fetch('/api/community-chat/messages/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initData: telegramInitData, messageIds })
        });
        const data = await response.json();
        if (!response.ok || data?.success !== true) throw new Error(data?.message || 'Read receipt failed');
      } catch (error) {
        console.warn('Community Chat read receipt:', error);
      }
      if (communityChatReadQueue.size && !communityChatReadFlushTimer) {
        communityChatReadFlushTimer = setTimeout(flushCommunityChatReadQueue, 350);
      }
    }

    function observeCommunityChatMessages() {
      if (!communityChatMessagesEl || typeof IntersectionObserver !== 'function') return;
      if (!communityChatReadObserver) {
        communityChatReadObserver = new IntersectionObserver((entries) => {
          entries.forEach(entry => {
            if (!entry.isIntersecting || entry.intersectionRatio < 0.6) return;
            const id = entry.target?.dataset?.messageId;
            const message = id ? communityChatMessages.get(String(id)) : null;
            if (message && message.isOwn !== true && message.hasBeenRead !== true) {
              message.hasBeenRead = true;
              queueCommunityChatRead(id);
            }
            communityChatReadObserver.unobserve(entry.target);
          });
        }, { root: communityChatMessagesEl, threshold: [0.6] });
      }
      communityChatMessagesEl.querySelectorAll('.community-chat-message[data-message-id]').forEach(node => {
        const message = communityChatMessages.get(String(node.dataset.messageId));
        if (message && message.isOwn !== true && message.hasBeenRead !== true) communityChatReadObserver.observe(node);
      });
    }

    function revealCommunityChatMessage(bubble) {
      if (!bubble || !communityChatMessagesEl) return;
      requestAnimationFrame(() => {
        const container = communityChatMessagesEl;
        const containerRect = container.getBoundingClientRect();
        const bubbleRect = bubble.getBoundingClientRect();
        const visibleTop = containerRect.top + 6;
        const visibleBottom = containerRect.bottom - 6;
        if (bubbleRect.height > container.clientHeight - 12) {
          // For unusually long messages, show the beginning; the user can
          // scroll within the history pane to read the remainder.
          container.scrollTop += bubbleRect.top - visibleTop;
        } else if (bubbleRect.bottom > visibleBottom) {
          container.scrollTop += bubbleRect.bottom - visibleBottom;
        } else if (bubbleRect.top < visibleTop) {
          container.scrollTop -= visibleTop - bubbleRect.top;
        }
      });
    }

    function revealCommunityChatActions(bubble) {
      if (!bubble || !communityChatMessagesEl) return;
      requestAnimationFrame(() => {
        const containerRect = communityChatMessagesEl.getBoundingClientRect();
        const actions = bubble.querySelector('.community-chat-message-actions');
        if (!actions) return;
        const actionsRect = actions.getBoundingClientRect();
        if (actionsRect.bottom > containerRect.bottom - 4) {
          communityChatMessagesEl.scrollTop += actionsRect.bottom - containerRect.bottom + 12;
        } else if (actionsRect.top < containerRect.top + 4) {
          communityChatMessagesEl.scrollTop -= containerRect.top - actionsRect.top + 12;
        }
      });
    }

    async function toggleCommunityChatEmphasis(message) {
      if (!message || message.id == null || communityChatEmphasisPending.has(String(message.id))) return;
      if (!socketAuthenticated || !telegramInitData) {
        setCommunityChatStatus('Vui lòng chờ Telegram xác thực.', true);
        return;
      }
      const messageId = String(message.id);
      const nextValue = message.isEmphasized !== true;
      communityChatEmphasisPending.add(messageId);
      try {
        const response = await fetch(`/api/community-chat/messages/${encodeURIComponent(messageId)}/emphasis`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initData: telegramInitData, isEmphasized: nextValue })
        });
        const data = await response.json();
        if (!response.ok || data?.success !== true || !data.message) {
          throw new Error(data?.message || 'Không thể cập nhật trạng thái nhấn mạnh.');
        }
        const current = communityChatMessages.get(messageId) || message;
        const isEmphasized = data.message.isEmphasized === true;
        upsertCommunityChatMessage({ ...current, isEmphasized }, false);
        if (isEmphasized) {
          requestAnimationFrame(() => {
            const bubble = communityChatMessagesEl?.querySelector(`.community-chat-message[data-message-id="${CSS.escape(messageId)}"]`);
            revealCommunityChatMessage(bubble);
          });
        }
      } catch (error) {
        console.error('❌ Community Chat emphasis error:', error);
        setCommunityChatStatus(error.message || 'Không thể cập nhật trạng thái nhấn mạnh.', true);
      } finally {
        communityChatEmphasisPending.delete(messageId);
      }
    }

    async function loadOlderCommunityChatMessages() {
      if (communityChatLoadingOlder || !communityChatHasMore || !communityChatNextCursor?.beforeId || !socketAuthenticated || !telegramInitData) return;
      communityChatLoadingOlder = true;
      renderCommunityChatMessages(false);
      const previousIds = new Set(communityChatMessages.keys());
      try {
        const params = new URLSearchParams({
          initData: telegramInitData,
          beforeId: String(communityChatNextCursor.beforeId)
        });
        const response = await fetch('/api/community-chat/messages?' + params.toString(), {
          method: 'GET',
          cache: 'no-store'
        });
        const data = await response.json();
        if (!response.ok || data?.success !== true || !Array.isArray(data.messages)) {
          throw new Error(data?.message || 'Không thể tải tin nhắn cũ.');
        }
        data.messages.forEach((message) => communityChatMessages.set(String(message.id), message));
        communityChatHasMore = data.hasMore === true;
        communityChatNextCursor = data.nextCursor || null;
        // Nếu server báo còn dữ liệu nhưng không trả thêm ID mới, dừng nút để tránh vòng lặp vô hạn.
        const addedCount = Array.from(communityChatMessages.keys()).filter(id => !previousIds.has(id)).length;
        if (addedCount === 0) communityChatHasMore = false;
        communityChatLoadingOlder = false;
        renderCommunityChatMessages(false, false, true);
      } catch (error) {
        communityChatLoadingOlder = false;
        renderCommunityChatMessages(false);
        console.error('❌ Community Chat older history error:', error);
        setCommunityChatStatus(error.message || 'Không thể tải tin nhắn cũ.', true);
      }
    }

    async function loadCommunityChatMessages() {
      if (!socketAuthenticated || !telegramInitData || !communityChatMessagesEl) return;
      try {
        setCommunityChatStatus('Đang tải tin nhắn...');
        const response = await fetch('/api/community-chat/messages?initData=' + encodeURIComponent(telegramInitData), {
          method: 'GET',
          cache: 'no-store'
        });
        const data = await response.json();
        if (!response.ok || data?.success !== true || !Array.isArray(data.messages)) {
          throw new Error(data?.message || 'Không thể tải lịch sử chat.');
        }
        // Merge thay vì clear để không làm mất sự kiện realtime vừa tới
        // trong lúc request lịch sử đang chờ phản hồi.
        data.messages.forEach((message) => communityChatMessages.set(String(message.id), message));
        communityChatHasMore = data.hasMore === true;
        communityChatNextCursor = data.nextCursor || null;
        communityChatLoaded = true;
        renderCommunityChatMessages(true);
        setCommunityChatStatus('Đã kết nối phòng chat chung');
      } catch (error) {
        console.error('❌ Community Chat load error:', error);
        setCommunityChatStatus(error.message || 'Không thể tải tin nhắn.', true);
      }
    }

async function sendCommunityChatMessage() {
  if (communityChatSending) return;

  if (!socketAuthenticated || !telegramInitData) {
    setCommunityChatStatus('Vui lòng chờ Telegram xác thực.', true);
    return;
  }

  const isEditing = !!communityChatEditingId;
  const pendingImage = communityChatPendingImageFile;
  const message = String(communityChatInputEl?.value || '').trim();
  const characterCount = countChatGraphemes(message);

  // Không cho đính kèm ảnh khi chỉnh sửa tin nhắn cũ.
  if (isEditing && pendingImage) {
    setCommunityChatStatus(
      'Không thể đính kèm ảnh khi đang chỉnh sửa tin nhắn.',
      true
    );
    return;
  }

  if (!message && !pendingImage) {
    setCommunityChatStatus(
      isEditing
        ? 'Nội dung chỉnh sửa không được để trống.'
        : 'Bạn chưa nhập tin nhắn hoặc chọn ảnh.',
      true
    );
    communityChatInputEl?.focus();
    return;
  }

  if (characterCount > COMMUNITY_CHAT_MAX_CHARS) {
    setCommunityChatStatus('Tin nhắn tối đa 100 ký tự.', true);
    return;
  }

  communityChatSending = true;
  communityChatSendBtn.disabled = true;

  setCommunityChatStatus(
    isEditing
      ? 'Đang lưu chỉnh sửa...'
      : pendingImage
        ? 'Đang chuẩn bị tải ảnh lên...'
        : 'Đang gửi...'
  );

  try {
    let imageData = null;

    // PHASE 3C: Upload ảnh lên Cloudinary trước khi gửi tin nhắn.
    if (pendingImage && !isEditing) {
      // Bước 1: Xin chữ ký upload từ server.
      const signatureResponse = await fetch(
        '/api/community-chat/messages/image-upload-signature',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            initData: telegramInitData
          })
        }
      );

      const signatureData = await signatureResponse.json();

      if (
        !signatureResponse.ok ||
        signatureData?.success !== true
      ) {
        throw new Error(
          signatureData?.message || 'Không thể xác thực quyền tải ảnh.'
        );
      }

      // Bước 2: Kiểm tra file trước khi upload.
      if (
        pendingImage.type !== 'image/webp' ||
        pendingImage.size < 1 ||
        pendingImage.size > signatureData.maxBytes
      ) {
        throw new Error('Ảnh WebP không hợp lệ hoặc vượt quá dung lượng cho phép.');
      }

      // Bước 3: Upload trực tiếp lên Cloudinary.
      setCommunityChatStatus('Đang tải ảnh lên Cloudinary...');

      const uploadForm = new FormData();
      uploadForm.append('file', pendingImage);
      uploadForm.append('api_key', signatureData.apiKey);
      uploadForm.append('timestamp', String(signatureData.timestamp));
      uploadForm.append('folder', signatureData.folder);
      uploadForm.append('public_id', signatureData.uploadFileName);
      uploadForm.append('signature', signatureData.signature);

      const uploadResponse = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(signatureData.cloudName)}/image/upload`,
        {
          method: 'POST',
          body: uploadForm
        }
      );

      const uploadData = await uploadResponse.json();

      if (!uploadResponse.ok || !uploadData?.secure_url) {
        throw new Error(
          uploadData?.error?.message || 'Không thể tải ảnh lên Cloudinary.'
        );
      }

      // Bước 4: Kiểm tra kết quả Cloudinary trả về.
      if (
        uploadData.public_id !== signatureData.expectedPublicId ||
        uploadData.format !== 'webp' ||
        !Number.isSafeInteger(uploadData.bytes) ||
        uploadData.bytes < 1 ||
        uploadData.bytes > signatureData.maxBytes ||
        !Number.isSafeInteger(uploadData.width) ||
        uploadData.width < 1 ||
        uploadData.width > 1200 ||
        !Number.isSafeInteger(uploadData.height) ||
        uploadData.height < 1 ||
        !uploadData.secure_url.startsWith(
          `https://res.cloudinary.com/${signatureData.cloudName}/image/upload/`
        )
      ) {
        throw new Error('Cloudinary trả về thông tin ảnh không hợp lệ.');
      }

      imageData = {
        publicId: uploadData.public_id,
        secureUrl: uploadData.secure_url,
        format: uploadData.format,
        bytes: uploadData.bytes,
        width: uploadData.width,
        height: uploadData.height
      };
    }

    // Bước 5: Gửi nội dung và metadata ảnh đến server.
    setCommunityChatStatus(
      pendingImage
        ? 'Đang lưu tin nhắn và ảnh...'
        : isEditing
          ? 'Đang lưu chỉnh sửa...'
          : 'Đang gửi...'
    );

    const url = isEditing
      ? `/api/community-chat/messages/${encodeURIComponent(communityChatEditingId)}`
      : '/api/community-chat/messages';

    const response = await fetch(url, {
      method: isEditing ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        initData: telegramInitData,
        message,
        ...(imageData ? { image: imageData } : {}),
        ...(communityChatReplyTo
          ? { replyToMessageId: String(communityChatReplyTo.id) }
          : {})
      })
    });

    const data = await response.json();

    if (!response.ok || data?.success !== true || !data.message) {
      throw new Error(
        data?.message ||
        (isEditing
          ? 'Không thể chỉnh sửa tin nhắn.'
          : 'Không thể gửi tin nhắn.')
      );
    }

    // Chỉ xóa ảnh chờ sau khi server xác nhận lưu thành công.
    if (pendingImage) {
      clearCommunityChatPendingImage();
    }

    if (isEditing) {
      const current =
        communityChatMessages.get(String(data.message.id)) || {};

      upsertCommunityChatMessage(
        { ...current, ...data.message, isOwn: true },
        false
      );

      setCommunityChatStatus('Đã cập nhật tin nhắn');
    } else {
      upsertCommunityChatMessage(data.message, true, true);
      setCommunityChatStatus('Đã gửi tin nhắn');
    }

    communityChatInputEl.value = '';
    setCommunityChatComposeMode(null);
    updateCommunityChatCounter();

  } catch (error) {
    console.error('❌ Community Chat send/upload error:', error);
    setCommunityChatStatus(
      error.message || 'Thao tác thất bại.',
      true
    );
  } finally {
    communityChatSending = false;
    updateCommunityChatCounter();
  }
}

    function updateCommunityChatCounter() {
      if (!communityChatInputEl || !communityChatCounterEl) return;

      const count = countChatGraphemes(communityChatInputEl.value);
      const hasText = !!String(communityChatInputEl.value || '').trim();
      const hasImage = !!communityChatPendingImageFile;
      const isEditing = !!communityChatEditingId;

      communityChatCounterEl.textContent =
        `${count}/${COMMUNITY_CHAT_MAX_CHARS}`;

      communityChatCounterEl.style.color =
        count > COMMUNITY_CHAT_MAX_CHARS ? '#d32f2f' : '';

      if (communityChatSendBtn) {
        const hasContent = isEditing
          ? hasText
          : (hasText || hasImage);

        communityChatSendBtn.disabled =
          communityChatSending ||
          !socketAuthenticated ||
          !telegramInitData ||
          !hasContent ||
          count > COMMUNITY_CHAT_MAX_CHARS;

        communityChatSendBtn.title = hasImage
          ? 'Gửi ảnh và tin nhắn'
          : (isEditing ? 'Lưu chỉnh sửa' : 'Gửi');
      }
    }
    function revealCommunityChatReactionPicker(picker) {
      if (!picker || picker.hidden || !communityChatMessagesEl) return;

      requestAnimationFrame(() => {
        if (picker.hidden || !picker.isConnected) return;

        const containerRect = communityChatMessagesEl.getBoundingClientRect();
        const pickerRect = picker.getBoundingClientRect();
        const padding = 12;

        let scrollDelta = 0;

        // Bảng emoji bị khuất ở phía dưới.
        if (pickerRect.bottom > containerRect.bottom - padding) {
          scrollDelta = pickerRect.bottom - containerRect.bottom + padding;
        }

        // Bảng emoji bị khuất ở phía trên.
        if (pickerRect.top < containerRect.top + padding) {
          scrollDelta = pickerRect.top - containerRect.top - padding;
        }

        if (scrollDelta !== 0) {
          communityChatMessagesEl.scrollTo({
            top: communityChatMessagesEl.scrollTop + scrollDelta,
            behavior: 'smooth'
          });
        }
      });
    }
    communityChatMessagesEl?.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const loadOlderButton = target?.closest('[data-chat-load-older]');
      if (loadOlderButton && communityChatMessagesEl.contains(loadOlderButton)) {
        loadOlderCommunityChatMessages();
        return;
      }

    const reactionExpand = target?.closest('button[data-chat-reaction-expand]');
    if (reactionExpand && communityChatMessagesEl.contains(reactionExpand)) {
      const messageId = String(reactionExpand.dataset.chatReactionExpand || '');
      const picker = reactionExpand.closest('.community-chat-reaction-picker');

      if (!picker) return;

      const isExpanded = !communityChatReactionExpanded.has(messageId);

      if (isExpanded) {
        communityChatReactionExpanded.add(messageId);
      } else {
        communityChatReactionExpanded.delete(messageId);
      }

      // Giữ picker mở, không dựng lại toàn bộ danh sách tin nhắn.
      communityChatReactionPickersOpen.add(messageId);
      picker.hidden = false;

      // Cập nhật danh sách emoji ngay trong picker hiện tại.
      picker.querySelectorAll('.community-chat-reaction-choice').forEach((node) => {
        node.remove();
      });

      const visibleEmojiCount = isExpanded
        ? COMMUNITY_CHAT_REACTION_EMOJIS.length
        : 6;

      COMMUNITY_CHAT_REACTION_EMOJIS.slice(0, visibleEmojiCount).forEach((emoji) => {
        const choice = document.createElement('button');
        choice.type = 'button';
        choice.className = 'community-chat-reaction-choice';
        choice.dataset.chatReactionEmoji = emoji;
        choice.dataset.messageId = messageId;
        choice.textContent = emoji;
        choice.setAttribute('aria-label', `Thả ${emoji}`);

        picker.insertBefore(choice, reactionExpand);
      });

      // Cập nhật mũi tên.
      reactionExpand.setAttribute(
        'aria-label',
        isExpanded ? 'Thu gọn emoji' : 'Xem thêm emoji'
      );
      reactionExpand.title = isExpanded ? 'Thu gọn' : 'Xem thêm';
      reactionExpand.replaceChildren(
        createCommunityChatLucideIcon(
          isExpanded ? ChevronUp : ChevronDown,
          isExpanded ? 'reaction-collapse' : 'reaction-expand'
        )
      );

      // Tự cuộn để hiển thị đầy đủ picker sau khi mở rộng hoặc thu gọn.
      revealCommunityChatReactionPicker(picker);
      event.preventDefault();
      event.stopPropagation();
      return;
    }
        
      const clickedReactionPicker = target?.closest('.community-chat-reaction-picker');
      const clickedReactionTrigger = target?.closest('button[data-chat-action="reaction"]');
      if (!clickedReactionPicker && !clickedReactionTrigger && communityChatReactionPickersOpen.size) {
        communityChatReactionPickersOpen.clear();
        communityChatReactionExpanded.clear();
        communityChatMessagesEl.querySelectorAll('.community-chat-reaction-picker').forEach((node) => { node.hidden = true; });
      }

      const reactionChoice = target?.closest('button[data-chat-reaction-emoji]');
      const reactionToggle = target?.closest('button[data-chat-reaction-toggle]');

      const reactionButton = reactionChoice || reactionToggle;

      if (reactionButton && communityChatMessagesEl.contains(reactionButton)) {
        const messageId = String(reactionButton.dataset.messageId || '');
        const emoji = reactionChoice
          ? (reactionChoice.dataset.chatReactionEmoji || '')
          : (reactionToggle.dataset.emoji || '');

        if (!messageId || !emoji || !telegramInitData) {
          setCommunityChatStatus('Không thể xác thực thao tác reaction.', true);
          return;
        }

        // Ngăn gửi nhiều yêu cầu liên tiếp cho cùng một tin nhắn.
        if (communityChatReactionPending.has(messageId)) return;

        communityChatReactionPending.add(messageId);

        (async () => {
          try {
            const response = await fetch(
              '/api/community-chat/messages/' + encodeURIComponent(messageId) + '/reaction',
              {
                method: 'PUT',
                headers: {
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                  initData: telegramInitData,
                  emoji
                })
              }
            );

            const data = await response.json();

            if (
              !response.ok ||
              data?.success !== true ||
              !Array.isArray(data.reactions)
            ) {
              throw new Error(data?.message || 'Không thể cập nhật reaction.');
            }

            // Cập nhật dữ liệu reaction nhận từ server.
            const current = communityChatMessages.get(messageId);

            if (current) {
              if (reactionChoice) {
                communityChatReactionPickersOpen.delete(messageId);
                communityChatReactionExpanded.delete(messageId);
              }

              upsertCommunityChatMessage({
                ...current,
                reactions: data.reactions,
                myReaction: data.myReaction || null
              }, false);
            }
          } catch (error) {
            console.error('❌ Community Chat reaction error:', error);
            setCommunityChatStatus(
              error.message || 'Không thể cập nhật reaction.',
              true
            );
          } finally {
            communityChatReactionPending.delete(messageId);
          }
        })();

        return;
      }
      const actionButton = target?.closest('button[data-chat-action]');
      if (actionButton && communityChatMessagesEl.contains(actionButton)) {
        const messageId = String(actionButton.dataset.messageId || '');
        const message = communityChatMessages.get(messageId);
        if (!message) return;

        // Reaction picker is already present (hidden) beside its message row.
        // Toggle it directly instead of rebuilding the entire message list:
        // this prevents the action-menu close/re-render from swallowing the picker.
        if (actionButton.dataset.chatAction === 'reaction') {
          const willOpen = !communityChatReactionPickersOpen.has(messageId);
          communityChatReactionPickersOpen.clear();
          communityChatReactionExpanded.clear();
          communityChatMessagesEl.querySelectorAll('.community-chat-reaction-picker').forEach((node) => {
            node.hidden = true;
          });
          communityChatMessagesEl.querySelectorAll('.community-chat-message.actions-open').forEach((node) => {
            node.classList.remove('actions-open');
          });
          if (willOpen) communityChatReactionPickersOpen.add(messageId);
          const row = actionButton.closest('.community-chat-message-row');
          const picker = row?.querySelector('.community-chat-reaction-picker');
          if (picker) {
            picker.hidden = !willOpen;

            if (willOpen) {
              revealCommunityChatReactionPicker(picker);
            }
          }

          event.preventDefault();
          return;
        }

        if (actionButton.dataset.chatAction === 'reply') beginCommunityChatReply(message);
        else if (actionButton.dataset.chatAction === 'edit') beginCommunityChatEdit(message);
        else if (actionButton.dataset.chatAction === 'enlarge') toggleCommunityChatEmphasis(message);
        communityChatMessagesEl.querySelectorAll('.community-chat-message.actions-open').forEach((node) => node.classList.remove('actions-open'));
        return;
      }
      const bubble = target?.closest('.community-chat-message[data-message-id]');
      if (bubble && communityChatMessagesEl.contains(bubble)) {
        bubble.classList.toggle('actions-open');
        if (bubble.classList.contains('actions-open')) revealCommunityChatActions(bubble);
      } else {
        communityChatMessagesEl.querySelectorAll('.community-chat-message.actions-open').forEach((node) => node.classList.remove('actions-open'));
      }
    });
    communityChatComposePreviewCancelBtn?.addEventListener('click', () => {
      const wasEditing = !!communityChatEditingId;
      setCommunityChatComposeMode(null);
      if (wasEditing && communityChatInputEl) communityChatInputEl.value = '';
      updateCommunityChatCounter();
    });
    communityChatImagePreviewCancelBtn?.addEventListener('click', () => {
      clearCommunityChatPendingImage();
      setCommunityChatStatus('Đã hủy ảnh đính kèm.');
    });

    communityChatInputEl?.addEventListener('paste', async (event) => {
      const items = Array.from(event.clipboardData?.items || []);

      const imageItem = items.find(item =>
        item.kind === 'file' &&
        String(item.type || '').startsWith('image/')
      );

      const file = imageItem?.getAsFile?.();

      if (!file) return;

      event.preventDefault();

      if (communityChatEditingId) {
        setCommunityChatPendingImage(file);
        return;
      }

      const requestId = ++communityChatImageCompressionRequestId;

      setCommunityChatStatus('Đang xử lý và nén ảnh WebP...');

      try {
        const compressedFile =
          await compressCommunityChatImageToWebP(file);

        // Bỏ qua kết quả của lần dán ảnh cũ.
        if (requestId !== communityChatImageCompressionRequestId) {
          return;
        }

        setCommunityChatPendingImage(compressedFile);

        setCommunityChatStatus('Đã nén ảnh WebP thành công. Sẵn sàng cho Phase 3.');

      } catch (error) {
        if (requestId !== communityChatImageCompressionRequestId) {
          return;
        }

        setCommunityChatStatus(
          error.message || 'Không thể xử lý ảnh.',
          true
        );
      }
    });

    communityChatInputEl?.addEventListener('input', updateCommunityChatCounter);
    communityChatInputEl?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendCommunityChatMessage();
      }
    });
    communityChatSendBtn?.addEventListener('click', sendCommunityChatMessage);
    communityChatEmojiBtn?.addEventListener('click', () => {
      if (!communityChatEmojiPicker) return;
      communityChatEmojiPicker.hidden = !communityChatEmojiPicker.hidden;
      communityChatEmojiBtn.setAttribute('aria-expanded', String(!communityChatEmojiPicker.hidden));
    });
    communityChatEmojiPicker?.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target?.closest('button[data-emoji]');
      if (!button || !communityChatInputEl) return;
      event.preventDefault();
      event.stopPropagation();
      const emoji = button.dataset.emoji || '';
      const start = communityChatInputEl.selectionStart ?? communityChatInputEl.value.length;
      const end = communityChatInputEl.selectionEnd ?? start;
      communityChatInputEl.setRangeText(emoji, start, end, 'end');
      // Giữ picker mở để người dùng có thể chèn liên tiếp nhiều emoji.
      updateCommunityChatCounter();
      communityChatInputEl.focus();
    });
    document.addEventListener('click', (event) => {
      if (communityChatEmojiPicker && !communityChatEmojiPicker.hidden &&
          !communityChatEmojiPicker.contains(event.target) && event.target !== communityChatEmojiBtn) {
        communityChatEmojiPicker.hidden = true;
        communityChatEmojiBtn?.setAttribute('aria-expanded', 'false');
      }
      if (communityChatMessagesEl && !communityChatMessagesEl.contains(event.target)) {
        communityChatMessagesEl.querySelectorAll('.community-chat-message.actions-open').forEach((node) => node.classList.remove('actions-open'));
        communityChatReactionPickersOpen.clear();
        communityChatReactionExpanded.clear();
        communityChatMessagesEl.querySelectorAll('.community-chat-reaction-picker').forEach((node) => { node.hidden = true; });
      }
    });

    socket.on('communityChatBackgroundUpdated', (payload) => {
      applyCommunityChatBackground(payload?.background || null);

      if (window.isAdmin && communityChatBackgroundManager && !communityChatBackgroundManager.hidden) {
        loadCommunityChatBackgroundLibrary();
      }
    });

    socket.on('communityChatMessage', (message) => {
      // Sự kiện chỉ được server phát cho socket đã xác thực trong phòng chung.
      upsertCommunityChatMessage(message, true);
      window.dispatchEvent(new CustomEvent('gems-game-chat-message', { detail: message }));
    });
    socket.on('communityChatMessageEdited', (updated) => {
      if (!updated || updated.id == null) return;
      const current = communityChatMessages.get(String(updated.id));
      if (!current) return;
      upsertCommunityChatMessage({ ...current, ...updated, isOwn: current.isOwn === true }, false);
    });
    socket.on('communityChatReadReceipt', (receipt) => {
      if (!receipt || receipt.messageId == null) return;
      const current = communityChatMessages.get(String(receipt.messageId));
      if (!current || current.isOwn !== true) return;
      upsertCommunityChatMessage({ ...current, hasBeenRead: true }, false);
    });
    socket.on('communityChatMessageEmphasis', (updated) => {
      if (!updated || updated.id == null) return;
      const current = communityChatMessages.get(String(updated.id));
      if (!current) return;
      const isEmphasized = updated.isEmphasized === true;
      upsertCommunityChatMessage({ ...current, isEmphasized }, false);
      if (isEmphasized) {
        requestAnimationFrame(() => {
          const bubble = communityChatMessagesEl?.querySelector(`.community-chat-message[data-message-id="${CSS.escape(String(updated.id))}"]`);
          revealCommunityChatMessage(bubble);
        });
      }
    });

    // Phase 1C.2: Đồng bộ số lượng reaction tới toàn bộ người dùng.
    socket.on('communityChatReactionUpdated', (updated) => {
      if (
        !updated ||
        updated.messageId == null ||
        !Array.isArray(updated.reactions)
      ) return;

      const messageId = String(updated.messageId);
      const current = communityChatMessages.get(messageId);
      if (!current) return;

      upsertCommunityChatMessage({
        ...current,
        reactions: updated.reactions
      }, false);
    });

    // Phase 1C.2: Đồng bộ reaction cá nhân giữa các thiết bị cùng Telegram ID.
    socket.on('communityChatMyReactionUpdated', (updated) => {
      if (!updated || updated.messageId == null) return;

      const messageId = String(updated.messageId);
      const current = communityChatMessages.get(messageId);
      if (!current) return;

      upsertCommunityChatMessage({
        ...current,
        myReaction: updated.myReaction || null
      }, false);
    });

    updateCommunityChatCounter();

    // Loại bỏ tin nhắn khỏi UI sau 6 giờ; việc xóa vật lý do Backend Phase 2 đảm nhiệm.
    setInterval(() => {
      const cutoff = Date.now() - 6 * 60 * 60 * 1000;
      let changed = false;
      for (const [id, message] of communityChatMessages.entries()) {
        const createdAt = new Date(message.createdAt).getTime();
        if (Number.isFinite(createdAt) && createdAt <= cutoff) {
          communityChatMessages.delete(id);
          changed = true;
        }
      }
      if (changed) renderCommunityChatMessages(false);
    }, 30 * 1000);

    function authenticateSocket() {
      if (!socket.connected || socketAuthenticated) return;

      resolveTelegramInitData();

      // Gọi tải ngầm playlist ngay khi có telegramInitData
      if (!hasPreloadedSavedSongs && telegramInitData) {
        hasPreloadedSavedSongs = true;
        preloadUserSavedSongs();
      }

      // Trong Telegram Mini App phải có initData thật.
      if (!telegramInitData) {
        authAttempts++;
        setConnectionStatus(`⏳ Chờ Telegram xác thực... (${authAttempts}/${MAX_AUTH_ATTEMPTS})`);
        console.warn('⚠️ Chưa có Telegram initData, chưa authenticate:', authAttempts);
        if (authAttempts >= MAX_AUTH_ATTEMPTS) {
          clearAuthTimer();
          setConnectionStatus('🟠 Không nhận được Telegram initData', 'offline');
        }
        return;
      }

      clearAuthTimer();
      setConnectionStatus('🔐 Đang xác thực Telegram...');
      console.log('🔑 Sending Telegram initData:', telegramInitData.length);

      socket.emit('authenticate', {
        initData: telegramInitData,
        deviceInfo
      });
    }

    socket.on('connect', () => {
      socketAuthenticated = false;
      authAttempts = 0;
      clearAuthTimer();
      console.log('🔌 Socket connected:', socket.id, 'transport:', socket.io.engine.transport.name);
      setConnectionStatus('🟢 Socket đã kết nối, đang xác thực...');

      // Thử ngay lập tức, sau đó retry mỗi 250ms trong tối đa 5 giây.
      authenticateSocket();
      authTimer = setInterval(authenticateSocket, 250);
    });

    socket.on('connect_error', (error) => {
      socketAuthenticated = false;
      clearAuthTimer();
      console.error('❌ Socket connection error:', error?.message || error);
      setConnectionStatus('❌ Lỗi kết nối máy chủ', 'offline');
    });

    socket.on('disconnect', (reason) => {
      socketAuthenticated = false;
      window.isOwner = false;
      window.isAdmin = false;
      if (communityChatBackgroundManageBtn) communityChatBackgroundManageBtn.hidden = true;
      if (communityChatBackgroundManager) communityChatBackgroundManager.hidden = true;
      clearAuthTimer();
      console.warn('🔌 Socket disconnected:', reason);
      setConnectionStatus('🔴 Mất kết nối', 'offline');
    });

    // Cập nhật phân quyền từ Backend
    socket.on('adminStatus', (data) => {
      console.log('👮 ADMIN STATUS:', data);

      socketAuthenticated = data?.authenticated === true;
      updateCommunityChatCounter();
      if (socketAuthenticated) {
        clearAuthTimer();
        setConnectionStatus('🟢 Đã kết nối');
        if (!communityChatLoaded) loadCommunityChatMessages();
      } else if (!socket.connected) {
        setConnectionStatus('❌ Mất kết nối', 'offline');
      } else {
        setConnectionStatus('🟠 Chưa xác thực Telegram', 'offline');
      }

      // Lưu trạng thái Admin để updateUI() biết có hiện nút Xóa hay không
      window.isAdmin = data?.isAdmin === true;
      window.isOwner = data?.adminRole === 'owner';
      if (communityChatBackgroundManageBtn) {
        communityChatBackgroundManageBtn.hidden = !window.isAdmin;
      }

      if (!window.isAdmin && communityChatBackgroundManager) {
        communityChatBackgroundManager.hidden = true;
      }
      if (socketAuthenticated) loadCommunityChatBackgroundLibrary();
      window.dispatchEvent(new CustomEvent('gems-game-auth-updated', {
        detail: { authenticated: socketAuthenticated, isAdmin: window.isAdmin }
      }));
      updateNavbarAdminUI();
      updateScriptSettingsAdminUI();
      updatePlaybackTimelineAccess();
      updatePlaybackControlUI();
      updateVolumeAccess();

      // Thêm dòng này để hiện/ẩn nút Auto Play theo quyền Admin
      btnAutoPlay?.classList.toggle('admin-only', !window.isAdmin);

      // THÊM DÒNG NÀY ĐỂ HIỆN NÚT RESET MỚI
      btnReset?.classList.toggle('admin-only', !window.isAdmin);

      if (onlineDetailsToggle) {
        onlineDetailsToggle.classList.toggle('admin-only', !window.isAdmin);
      }
      if (onlineDetails) {
        onlineDetails.classList.toggle('admin-only', !window.isAdmin);
        if (!window.isAdmin) {
          onlineDetails.classList.remove('open');
          onlineDetailsToggle?.setAttribute('aria-expanded', 'false');
          if (onlineToggleMorph) onlineToggleMorph.morphTo(ChevronDown, 'snappy');
        }
      }
 
      if (window.isAdmin && onlineDetails?.classList.contains('open')) {
        requestOnlineDetails();
      }

      // Đồng bộ lại quyền Controller sau khi trạng thái Admin được xác thực.
      // Điều này tránh trường hợp event autoPlayMode đến trước adminStatus.
      updateAutoPlayButton();

      wheelContainer?.classList.toggle('spin-enabled', window.isAdmin === true);
      if (window.isAdmin) {
        adminPanel?.classList.remove('admin-only');
      } else {
        adminPanel?.classList.add('admin-only');
      }

      // Cập nhật lại danh sách để nút Xóa xuất hiện/biến mất
      updateUI();
    });

    socket.on('stateUpdate', (data) => {
      isFormOpen = data.isFormOpen;
      songs = data.songs || [];
      blockedSongs = Array.isArray(data.blockedSongs) ? data.blockedSongs : [];
      currentAction = data.lastAction || null;
      updateOnlineSummary(data.online || {});
      if (Number.isFinite(Number(data.volume))) {
        setGlobalVolumeFromServer(data.volume, data.volumeVersion);
      }

      if (data.scriptSession) setSessionCountdownState(data.scriptSession);
      if (data.scriptForm) setFormCountdownState(data.scriptForm);

      if (typeof data.autoPlayMode !== 'undefined') {
        autoPlayMode = Number(data.autoPlayMode) || 0;
        autoPlayControllerSocketId = data.controllerSocketId || null;
        if (btnAutoPlay) btnAutoPlay.disabled = false;
        updateAutoPlayButton();
      }

      const incomingPlayback = data.playback || null;
      updateServerClockOffset(incomingPlayback);
      const playbackChanged =
        !currentPlayback ||
        !incomingPlayback ||
        Number(incomingPlayback.version) !== Number(currentPlayback.version);
      currentPlayback = incomingPlayback;
      updateUI();
      updateSongPlayingHighlight();
      updatePlaybackControlUI();
      // Auto-seek đã tắt: không tự chạy drift correction theo interval.
      playbackTimelineSeekPending = false;
      playbackTimelinePendingPosition = null;
      if (incomingPlayback?.songId != null) {
        playbackTimelineSongId = incomingPlayback.songId;
        startPlaybackTimelineTicker();
      } else if (!data.lastWinner) {
        resetPlaybackTimeline();
      }
      updatePlaybackTimelineUi();

      if (!data.lastWinner && Array.isArray(data.songs) && data.songs.length === 0 && isSpinning) {
        // Admin đã Reset game trong lúc vòng quay đang xoay → dừng ngay vòng quay cũ.
        cancelActiveSpinAnimation();
        drawWheel();
      }

      if (data.lastWinner && !isSpinning && currentPlayingUrl !== data.lastWinner.url) {
        renderPlayer(data.lastWinner, false, data.lastAction || currentAction, incomingPlayback);
      } else if (data.lastWinner && playbackChanged && !isSpinning) {
        syncPlayerToPlayback(incomingPlayback, { allowSeek: true });
      } else if (!data.lastWinner && !isSpinning) {
        clearPlayer();
      }
    });

    function updateVolumeSliderTrack() {
      if (!volumeSlider) return;

      const value = Math.max(0, Math.min(100, Number(globalVolume) || 0));
      const activeTheme = document.body.dataset.theme;

      if (activeTheme === 'cyber') {
        volumeSlider.style.background = `
          linear-gradient(
            to right,
            #FF003C 0%,
            #FCEE0A ${value}%,
            #1A1D29 ${value}%,
            #1A1D29 100%
          )
        `;
      } else if (activeTheme === 'neon-glass') {
        volumeSlider.style.background = `
          linear-gradient(
            to right,
            #E28EFF 0%,
            #9896FF ${Math.max(0, value * 0.6)}%,
            #7CCBFF ${value}%,
            rgba(255, 255, 255, 0.24) ${value}%,
            rgba(255, 255, 255, 0.24) 100%
          )
        `;
      } else if (activeTheme === 'sport_arena') {
        volumeSlider.style.background = `
          linear-gradient(
            to right,
            #FF5330 0%,
            #FF5330 ${value}%,
            #D9DDE7 ${value}%,
            #D9DDE7 100%
          )
        `;
      } else if (activeTheme === 'retro_cassette') {
        volumeSlider.style.background = `
          linear-gradient(
            to right,
            #F36B2A 0%,
            #F36B2A ${value}%,
            #2BB8B3 ${value}%,
            #2BB8B3 100%
          )
        `;
      } else if (activeTheme === 'tet_vietnam') {
        volumeSlider.style.background = `
          linear-gradient(
            to right,
            #C41C28 0%,
            #F5CD67 ${value}%,
            #3B1118 ${value}%,
            #3B1118 100%
          )
        `;
      } else if (activeTheme === 'christmas_victorian') {
        volumeSlider.style.background = `
          linear-gradient(
            to right,
            #9E1B32 0%,
            #E2B45A ${value}%,
            #2D1F23 ${value}%,
            #2D1F23 100%
          )
        `;
      } else {
        volumeSlider.style.background = `
          linear-gradient(
            to right,
            #2e7d32 0%,
            #2e7d32 ${value}%,
            #4a4f55 ${value}%,
            #4a4f55 100%
          )
        `;
      }
    }

    // Nhận thông báo khi bài hát được thêm vào playlist từ một thiết bị khác
    socket.on('playlistSongAdded', (data) => {
      // Chỉ nhận nếu cùng tài khoản user và có videoId hợp lệ
      if (data && data.videoId) {
        const isSameUser = !data.userId || String(data.userId) === String(userData?.id);
        if (isSameUser) {
          addedToPlaylistSet.add(data.videoId);
          updateUI(); // Tự động biến heart thành check trên điện thoại theo thời gian thực
        }
      }
    });

    // ==================== SONG PLAYED ====================
    // Nhận yêu cầu phát bài hát từ một Mini App khác.
    // Client nhận sự kiện sẽ phát ở chế độ MUTE.
    socket.on('songPlayed', (data) => {
      if (!data?.song) return;

      const song = data.song;
      currentAction = data.action || null;

      const shouldPlaySound =
        data.initiatorSocketId === socket.id;

      console.log(
        shouldPlaySound
          ? '▶️ Bạn là người phát — có tiếng'
          : '▶️ Client khác phát — mute',
        song
      );

      const incomingPlayback = data.playback || null;
      updateServerClockOffset(incomingPlayback);
      // Auto-seek đã tắt: không tự chạy drift correction theo interval.
      playbackTimelineSeekPending = false;
      playbackTimelinePendingPosition = null;
      const isLocalInitiator = shouldPlaySound;
      const matchesPendingLocal =
        isLocalInitiator &&
        pendingLocalPlayback &&
        String(pendingLocalPlayback.songId) === String(song.id);

      currentPlayback = incomingPlayback || currentPlayback;
      updateSongPlayingHighlight();
      updatePlaybackControlUI();

      currentPlayingUrl = song.url;
      currentSongId = song.id ?? null;
      playbackTimelineSongId = currentSongId;
      startPlaybackTimelineTicker();

      if (matchesPendingLocal && youtubeApiPlayer && youtubePlayerReady) {
        winnerUser.textContent = song.user || 'Người dùng';
        playerTitleText.textContent = song.title || '-';
        renderWinnerAction(currentAction);
        playerCard.style.display = 'block';
        updateAudioNotice(getEffectiveSound(true) && globalVolume > 0);
        updateAudioControls();

        syncPlayerToPlayback(incomingPlayback, { allowSeek: true });
        pendingLocalPlayback = null;
      } else {
        // Client nhận từ xa (PC khi điện thoại bấm play)
        renderPlayer(song, shouldPlaySound, data.action || currentAction, incomingPlayback || currentPlayback);
        if (isLocalInitiator) {
          pendingLocalPlayback = null;
        }

        // Đảm bảo YouTube trên PC kích hoạt phát ngay nếu player đã sẵn sàng
        if (youtubeApiPlayer && youtubePlayerReady) {
          try {
            const pos = incomingPlayback ? getPlaybackTargetPosition(incomingPlayback) : 0;
            const videoId = extractYouTubeId(song.url);
            if (videoId) {
              youtubeApiPlayer.loadVideoById(videoId, Math.max(0, pos));
              applyGlobalVolumeToPlayer(true);
              youtubeApiPlayer.playVideo();
            }
          } catch (err) {
            console.warn('⚠️ Lỗi kích hoạt phát từ xa:', err);
          }
        }
      }
    });

    socket.on('playbackSync', (incomingPlayback) => {
      if (!incomingPlayback) return;

      const isManualSync = manualPlaybackSyncPending === true;
      manualPlaybackSyncPending = false;

      updateServerClockOffset(incomingPlayback);
      const playbackChanged =
        !currentPlayback ||
        Number(incomingPlayback.version) !== Number(currentPlayback.version);

      currentPlayback = incomingPlayback;
      updateSongPlayingHighlight();
      updatePlaybackControlUI();
      playbackTimelineSeekPending = false;
      playbackTimelinePendingPosition = null;

      if (incomingPlayback.songId != null) {
        playbackTimelineSongId = incomingPlayback.songId;
        startPlaybackTimelineTicker();
      }

      updatePlaybackTimelineUi();

      if (incomingPlayback.status === 'playing') {
        // Auto-seek đã tắt: không chạy drift correction, không force recovery.
        if (currentSongId != null && String(currentSongId) === String(incomingPlayback.songId)) {
          syncPlayerToPlayback(incomingPlayback, { allowSeek: isManualSync || playbackChanged });
        }
      } else {
        if (currentSongId != null && String(currentSongId) === String(incomingPlayback.songId)) {
          syncPlayerToPlayback(incomingPlayback, { allowSeek: true });
        }
      }

      if (isManualSync) {
        audioNotice.textContent = '🎯 Đã cập nhật timeline theo máy chủ';
        audioNotice.className = 'audio-notice unmuted';
      }

      if (playbackChanged) {
        console.log('🔄 Playback sync mới từ server:', incomingPlayback);
      }
    });

    socket.on('autoPlayMode', (data) => {
      if (!data) return;

      autoPlayMode = Number(data.mode) || 0;
      autoPlayControllerSocketId = data.controllerSocketId || null;
      if (btnAutoPlay) btnAutoPlay.disabled = false;

      updateAutoPlayButton();

      console.log(
        '🎵 Nhận Auto Play Mode:',
        autoPlayMode,
        '| controller:',
        autoPlayControllerSocketId
      );
    });

    socket.on('triggerSpin', (data) => {
      const shouldPlaySound = data?.initiatorSocketId === socket.id;
      currentAction = data?.action || null;
      startSpinAnimation(
        data?.winner?.id,
        data?.winner,
        shouldPlaySound,
        data?.action || null,
        data?.playback || null,
        Array.isArray(data?.spinSongs) ? data.spinSongs : null
      );
    });

    function renderBlacklist() {
      if (!Array.isArray(blockedSongs)) {
        blockedSongs = [];
      }

      if (blacklistCountEl) {
        blacklistCountEl.textContent = String(blockedSongs.length);
      }

      if (!blacklistListEl) return;

      if (blockedSongs.length === 0) {
        blacklistListEl.innerHTML = `
          <div class="blacklist-empty">
            Chưa có bài hát nào bị chặn.
          </div>
        `;
        return;
      }

      try {
        blacklistListEl.innerHTML = blockedSongs.map((item) => {
          item = item || {};

          const id = String(item.id ?? '');
          const user = escapeHtml(item.user || 'Người dùng');
          const title = escapeHtml(item.title || item.url || 'Bài hát YouTube');
          const reason = item.blockedReason === 'health_zero'
            ? '- chặn tự động (lịch sử)'
            : '- bởi Ad';

          return `
            <div class="blacklist-item">
              <div class="blacklist-info">
                <div class="blacklist-user-row" data-font-fit="true">
                  <span class="blacklist-user-reason">${user} ${reason}</span>
                </div>
                <div class="blacklist-title" title="${title}">${title}</div>
              </div>

              <button
                class="btn-unblock-song ${window.isAdmin ? '' : 'admin-only'}"
                data-action="unblock"
                data-id="${escapeHtml(id)}"
                type="button"
                title="Gỡ bài hát khỏi blacklist"
                aria-label="Gỡ bài hát khỏi blacklist"
              >
                🔓
              </button>
            </div>
          `;
        }).join('');

        requestAnimationFrame(fitBlacklistUserReasonFonts);
      } catch (error) {
        console.error('❌ Lỗi render blacklist:', error);
        blacklistListEl.innerHTML = `
          <div class="blacklist-empty">
            ⚠️ Lỗi hiển thị blacklist.
          </div>
        `;
      }
    }

    function fitBlacklistUserReasonFonts() {
      const rows = document.querySelectorAll('.blacklist-user-row[data-font-fit="true"]');

      rows.forEach((row) => {
        const text = row.querySelector('.blacklist-user-reason');
        if (!text) return;

        const maxFontSize = 12;
        const minFontSize = 8;
        const step = 0.25;

        text.style.fontSize = `${maxFontSize}px`;
        text.style.transform = 'none';

        // Co font dần để dòng 1 luôn nằm trên một hàng.
        while (text.scrollWidth > row.clientWidth && parseFloat(text.style.fontSize) > minFontSize) {
          const current = parseFloat(text.style.fontSize);
          text.style.fontSize = `${Math.max(minFontSize, current - step)}px`;
        }

        // Nếu vẫn quá dài ở mức tối thiểu, scale nhẹ để tuyệt đối không xuống dòng.
        if (text.scrollWidth > row.clientWidth && row.clientWidth > 0) {
          const scale = Math.max(0.72, row.clientWidth / text.scrollWidth);
          text.style.transform = `scaleX(${scale})`;
        }
      });
    }

    window.addEventListener('resize', () => {
      requestAnimationFrame(fitBlacklistUserReasonFonts);
    });

    function toggleBlacklistDetails(forceOpen = null) {
      if (!blacklistDetails) return;

      const open = forceOpen === null
        ? !blacklistDetails.classList.contains('open')
        : Boolean(forceOpen);

      blacklistDetails.classList.toggle('open', open);
      blacklistDetailsToggle?.setAttribute('aria-expanded', String(open));

     // Morphicon: Đổi hướng mũi tên mượt mà
      if (blacklistToggleMorph) {
        blacklistToggleMorph.morphTo(open ? ChevronUp : ChevronDown, 'snappy');
      }
    }

    blacklistDetailsToggle?.addEventListener('click', () => {
      toggleBlacklistDetails();
    });

    async function unblockSong(blockedSongId) {
      if (!window.isAdmin) {
        await gemsAlert('Bạn không có quyền Admin!');
        return;
      }

      if (!blockedSongId) {
        await gemsAlert('Không xác định được bài hát cần gỡ chặn!');
        return;
      }

      const blockedSong = blockedSongs.find(
        item => String(item.id) === String(blockedSongId)
      );

      if (!blockedSong) {
        await gemsAlert('Không tìm thấy bài hát trong blacklist!');
        return;
      }

      const confirmed = await gemsConfirm(
        `Bạn có chắc muốn gỡ chặn bài hát này?\n\n${blockedSong.user || 'Người dùng'}\n${blockedSong.title || blockedSong.url || ''}\n\nSau khi gỡ chặn, bài hát sẽ KHÔNG tự động trở lại danh sách.`
      );

      if (!confirmed) return;

      try {
        const res = await fetch('/api/unblock-song', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            id: blockedSongId,
            initData: telegramInitData
          })
        });

        const data = await res.json();
        iosAutoPlayDiagnostic.record('auto_play_next_response', {
          success: data.success === true,
          nextSongId: data.song?.id ?? null,
          nextVideoUrl: data.song?.url ?? null,
          stopAutoPlay: data.stopAutoPlay === true
        });

        if (!data.success) {
          await gemsAlert(data.message || 'Không thể gỡ chặn bài hát!');
          return;
        }

        // Cập nhật ngay mảng blockedSongs tại client và vẽ lại giao diện
        blockedSongs = blockedSongs.filter(item => String(item.id) !== String(blockedSongId));
        renderBlacklist();

        console.log('🔓 Đã gỡ chặn thành công:', data.song || blockedSong);
      } catch (error) {
        console.error('❌ Lỗi gỡ chặn bài hát:', error);
        await gemsAlert('Lỗi kết nối đến server!');
      }
    }

    function updateSongPlayingHighlight() {
      const playingId = currentPlayback?.status === 'playing' && currentPlayback?.songId != null
        ? String(currentPlayback.songId)
        : null;

      songListEl?.querySelectorAll('.song-item').forEach(item => {
        item.classList.toggle('is-playing', playingId != null && item.dataset.songId === playingId);
      });
    }

    // Page-mascot style: mỗi mascot dùng sprite sheet 3x3, chỉ thay background-position.
    // Các asset hiện dùng trực tiếp từ bộ sprite của page-mascot; logic app vẫn vanilla JS.
    // 1. Link ảnh liếc mắt (Directions)
    const formMascotSheets = {
      bear: 'https://koboyo.com/page-mascot/mascots/bear-directions.webp',
      pug: 'https://koboyo.com/page-mascot/mascots/pug-directions.webp',
      cat: '/img/cat-directions.webp',
      fox: 'https://koboyo.com/page-mascot/mascots/fox-directions.webp',
      panda: 'https://koboyo.com/page-mascot/mascots/panda-directions.webp',
      sloth: 'https://koboyo.com/page-mascot/mascots/sloth-directions.webp',
      raccoon: 'https://koboyo.com/page-mascot/mascots/raccoon-directions.webp',
      penguin: 'https://koboyo.com/page-mascot/mascots/penguin-directions.webp',
      otter: 'https://koboyo.com/page-mascot/mascots/otter-directions.webp',
      redpanda: 'https://koboyo.com/page-mascot/mascots/redpanda-directions.webp'
    };

    // 2. Link ảnh biểu cảm (Reactions)
    const formMascotExpressions = {
      bear: 'https://koboyo.com/page-mascot/mascots/bear-reactions.webp',
      pug: 'https://koboyo.com/page-mascot/mascots/pug-reactions.webp',
      cat: '/img/cat-reactions.webp',
      fox: 'https://koboyo.com/page-mascot/mascots/fox-reactions.webp',
      panda: 'https://koboyo.com/page-mascot/mascots/panda-reactions.webp',
      sloth: 'https://koboyo.com/page-mascot/mascots/sloth-reactions.webp',
      raccoon: 'https://koboyo.com/page-mascot/mascots/raccoon-reactions.webp',
      penguin: 'https://koboyo.com/page-mascot/mascots/penguin-reactions.webp',
      otter: 'https://koboyo.com/page-mascot/mascots/otter-reactions.webp',
      redpanda: 'https://koboyo.com/page-mascot/mascots/redpanda-reactions.webp'
    };

    function initFormMascots() {
      const mascots = document.querySelectorAll('.form-mascot');

      mascots.forEach((mascot) => {
        const name = mascot.dataset.mascot;
        const dirSheet = formMascotSheets[name];
        const expSheet = formMascotExpressions[name];
        if (!dirSheet || !expSheet) return;

        mascot.style.backgroundImage = `url("${dirSheet}")`;
        mascot.style.transition = 'transform 0.15s cubic-bezier(0.34, 1.56, 0.64, 1)';
        
        // Thêm một cờ (flag) để biết mascot có đang bận "thể hiện cảm xúc" hay không
        mascot.isExpressing = false;
        let expressionTimer = null;

        // Tải trước ảnh biểu cảm vào trình duyệt để khi click lần đầu không bị chớp trắng
        const preImg = new Image();
        preImg.src = expSheet;

        // --- TƯƠNG TÁC KHI CLICK (Hiển thị biểu cảm gốc) ---
        mascot.addEventListener('pointerdown', (e) => {
          // Nhún nhẹ
          mascot.style.transform = 'scale(0.85) translateY(4px)';

          // Bật cờ biểu cảm và thay đổi ảnh nền sang bảng Expressions
          mascot.isExpressing = true;
          mascot.style.backgroundImage = `url("${expSheet}")`;

          // Cả bảng Expressions cũng là lưới 3x3, ta chọn ngẫu nhiên 1 trong 9 biểu cảm
          const randomCol = Math.floor(Math.random() * 3);
          const randomRow = Math.floor(Math.random() * 3);
          mascot.style.backgroundPosition = `${randomCol * 50}% ${randomRow * 50}%`;

          // Xóa hẹn giờ cũ (nếu user click liên tục nhiều lần)
          clearTimeout(expressionTimer);

          // Sau 1 giây, đưa mascot trở lại bình thường (ảnh Directions)
          expressionTimer = setTimeout(() => {
            mascot.isExpressing = false;
            mascot.style.backgroundImage = `url("${dirSheet}")`;
            mascot.style.backgroundPosition = '50% 50%'; // Đưa mắt về giữa
          }, 1000);
        });

        // Nhả chuột ra thì nhả hiệu ứng lún (kích thước về bình thường)
        mascot.addEventListener('pointerup', () => {
          mascot.style.transform = 'scale(1) translateY(0)';
        });
        mascot.addEventListener('pointercancel', () => {
          mascot.style.transform = 'scale(1) translateY(0)';
        });
      });

      // --- THEO DÕI CHUỘT TOÀN MÀN HÌNH (ĐÃ TỐI ƯU REFLOW & RAF) ---
      let mascotCentersDirty = true;
      let mascotCenters = [];
      let mascotMoveRafId = 0;
      let latestPointerX = 0;
      let latestPointerY = 0;

      function refreshMascotCenters() {
        mascotCenters = Array.from(mascots).map(mascot => {
          const rect = mascot.getBoundingClientRect();
          return {
            el: mascot,
            cx: rect.left + rect.width / 2,
            cy: rect.top + rect.height / 2
          };
        });
        mascotCentersDirty = false;
      }

      const markMascotCentersDirty = () => {
        mascotCentersDirty = true;
      };
      window.addEventListener('resize', markMascotCentersDirty, { passive: true });
      window.addEventListener('scroll', markMascotCentersDirty, { passive: true });

      function updateMascotsGazeFrame() {
        mascotMoveRafId = 0;
        if (mascotCentersDirty || mascotCenters.length !== mascots.length) {
          refreshMascotCenters();
        }
        const threshold = 30;
        for (let i = 0; i < mascotCenters.length; i++) {
          const item = mascotCenters[i];
          const mascot = item.el;
          if (mascot.isExpressing) continue;

          const dx = latestPointerX - item.cx;
          const dy = latestPointerY - item.cy;

          let col = 1;
          let row = 1;
          if (dx < -threshold) col = 0;
          else if (dx > threshold) col = 2;

          if (dy < -threshold) row = 0;
          else if (dy > threshold) row = 2;

          const nextPos = `${col * 50}% ${row * 50}%`;
          if (mascot._lastBgPos !== nextPos) {
            mascot._lastBgPos = nextPos;
            mascot.style.backgroundPosition = nextPos;
          }
        }
      }

      document.addEventListener('pointermove', (event) => {
        if (event.pointerType === 'touch') return;
        latestPointerX = event.clientX;
        latestPointerY = event.clientY;
        if (!mascotMoveRafId) {
          mascotMoveRafId = requestAnimationFrame(updateMascotsGazeFrame);
        }
      }, { passive: true });

      document.addEventListener('pointerleave', (event) => {
        if (event.pointerType === 'touch') return;
        mascots.forEach(mascot => {
          if (!mascot.isExpressing && mascot._lastBgPos !== '50% 50%') {
            mascot._lastBgPos = '50% 50%';
            mascot.style.backgroundPosition = '50% 50%';
          }
        });
      });
    }

    initFormMascots();

    function updateUI() {
      renderBlacklist();
      wheelContainer?.classList.toggle(
        'spin-enabled',
        window.isAdmin === true && Array.isArray(songs) && songs.length > 0
      );

      if (formOpenSwitch) {
        formOpenSwitch.checked = isFormOpen === true;
        formOpenSwitch.disabled = window.isAdmin !== true;
        formOpenSwitch.setAttribute('aria-label', isFormOpen ? 'Đóng form gửi bài hát' : 'Mở form gửi bài hát');
      }

      btnSubmit.disabled = !isFormOpen;

      // Đảm bảo songs luôn là mảng
      if (!Array.isArray(songs)) {
        console.warn('⚠️ songs không phải mảng:', songs);
        songs = [];
      }


      listTitleEl.textContent = `📋 Danh sách bài hát (${songs.length})`;

      // BẮT ĐẦU THÊM MỚI: Chuyển đổi icon Reset / Upload
      if (resetMorph) {
        if (songs.length === 0) {
          resetMorph.morphTo(Upload, 'snappy');
          btnReset.setAttribute('title', 'Cuộn lên gửi bài hát');
          btnReset.setAttribute('aria-label', 'Gửi bài hát');
        } else {
          resetMorph.morphTo(RefreshCw, 'snappy');
          btnReset.setAttribute('title', 'Reset danh sách');
          btnReset.setAttribute('aria-label', 'Reset');
        }
      }

      if (songs.length === 0) {
        songListEl.innerHTML = `
          <div style="
            text-align: center;
            color: #888;
            font-size: 13px;
            padding: 10px;
          ">
            Chưa có bài hát nào được gửi.
          </div>
        `;
      } else {
        try {
          songListEl.innerHTML = songs.map((s, idx) => {
            // Bảo vệ trường hợp dữ liệu bài hát bị thiếu
            s = s || {};

            const user = escapeHtml(
              s.user || 'Người dùng'
            );

            const title = escapeHtml(
              s.title || 'Đang cập nhật tiêu đề...'
            );
            const id = String(s.id ?? '');
            const videoId = extractYouTubeId(s.url || '');
            const thumb = videoId
              ? `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`
              : '';

            const isPlaying = currentPlayback?.status === 'playing' &&
              currentPlayback?.songId != null &&
              String(currentPlayback.songId) === id;

            // Kiểm tra Video ID xem đã có trong playlist chưa
            const isSaved = videoId && addedToPlaylistSet.has(videoId);

            return `
              <div class="song-item${isPlaying ? ' is-playing' : ''}" data-song-id="${id}">
                <div class="song-thumb-wrap" data-action="reveal-play" data-id="${id}" role="button" tabindex="0" aria-label="Hiện nút phát">
                  ${thumb ? `<img class="song-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : '<div class="song-thumb"></div>'}
                  <button
                    class="song-thumb-play ${window.isAdmin ? '' : 'admin-only'}"
                    data-action="play"
                    data-id="${id}"
                    title="Phát bài hát"
                    aria-label="Phát bài hát"
                  >▶</button>
                </div>

                <div class="song-main">
                  <div class="song-title" title="${title}">
                    <span class="song-index">${idx + 1}</span> - ${title}
                  </div>
                  <div class="song-sender" title="${user}">
                    <span class="song-sender-label">Người gửi:</span> ${user}
                  </div>
                </div>

                <div class="song-actions">
                  <button
                    class="song-action-btn btn-add-playlist ${isSaved ? 'saved' : ''}"
                    data-action="add-playlist"
                    data-id="${id}"
                    data-vid="${videoId}"
                    title="${isSaved ? 'Đã có trong Playlist' : 'Thêm vào My Playlist'}"
                    aria-label="Thêm vào My Playlist"
                    style="color: ${isSaved ? '#2e7d32' : '#d32f2f'};"
                    ${isSaved ? 'disabled' : ''}
                  ></button>

                  <button
                    class="song-action-btn song-delete btn-delete-song ${window.isAdmin ? '' : 'admin-only'}"
                    data-action="delete"
                    data-id="${id}"
                    title="Xóa bài hát"
                    aria-label="Xóa bài hát"
                  ></button>
                </div>
              </div>
            `;
          }).join('');

          // Khởi tạo Morphicons cho các nút vừa được tạo ra
          songListEl.querySelectorAll('.btn-add-playlist').forEach(btn => {
            const vid = btn.dataset.vid;
            const isSaved = vid && addedToPlaylistSet.has(vid);
            btn._morph = createMorph(createSvg(btn), isSaved ? Check : Heart);
          });
          
          songListEl.querySelectorAll('.btn-delete-song').forEach(btn => {
            createMorph(createSvg(btn), Trash2);
          });

          // KẾT THÚC THÊM MỚI

        } catch (error) {
          console.error('❌ Lỗi render danh sách bài hát:', error);
          console.error('📦 songs hiện tại:', songs);

          songListEl.innerHTML = `
            <div style="
              text-align: center;
              color: #ff6b6b;
              font-size: 13px;
              padding: 10px;
            ">
              ⚠️ Lỗi hiển thị danh sách bài hát.
            </div>
          `;
        }
      }

      if (!isSpinning) {
        drawWheel();
      }
    }


    function escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    }

    function getCurrentUserDisplayName() {
      return [userData?.first_name, userData?.last_name]
        .filter(Boolean)
        .join(' ')
        .trim() || userData?.username || 'Người dùng';
    }

    // PHASE 6A.1: bắt đầu playback ngay trong chính click/tap handler.
    // Không chờ Socket.IO/fetch vì khi đó user activation trên mobile có thể đã mất.
    function beginLocalPlaybackFromUserGesture(song) {
      if (!song?.url) return false;

      const videoId = extractYouTubeId(song.url);
      if (!videoId) return false;

      pendingLocalPlayback = {
        songId: String(song.id),
        videoId,
        requestedAt: Date.now()
      };

      autoplayBlockedNoticeShown = false;

      // Không dùng playback state cũ ở đây: server chưa xác nhận thao tác mới.
      currentPlayback = null;
      renderPlayer(
        song,
        true,
        { type: 'play', user: getCurrentUserDisplayName() },
        null
      );

      return true;
    }

    async function playSong(songId) {
      if (!window.isAdmin) {
        await gemsAlert('Bạn không có quyền Admin!');
        return;
      }

      if (isSpinning || spinRequestInFlight) {
        await gemsAlert('🎡 Vòng quay đang quay, vui lòng chờ kết quả trước khi chọn bài khác!');
        return;
      }

      if (!songId) {
        await gemsAlert('Không xác định được bài hát cần phát!');
        return;
      }

      const song = songs.find(
        s => String(s.id) === String(songId)
      );

      if (!song) {
        await gemsAlert('Không tìm thấy bài hát!');
        return;
      }

      // QUAN TRỌNG PHASE 6A.1:
      // phải gọi trước await/fetch để giữ user gesture trên Android/iOS.
      const localStarted = beginLocalPlaybackFromUserGesture(song);

      try {
        const res = await fetch('/api/play-song', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            id: songId,
            initData: telegramInitData,
            socketId: socket.id
          })
        });

        const data = await res.json();

        if (!data.success) {
          // Server từ chối/race: không để playback optimistic tiếp tục phát.
          if (pendingLocalPlayback?.songId === String(songId)) {
            pendingLocalPlayback = null;
            clearPlayer();
          }
          await gemsAlert(data.message || 'Không thể phát bài hát!');
          return;
        }

        // Server sẽ phát songPlayed + playback authoritative.
        // Client khởi tạo thao tác vẫn giữ playback hiện tại, sau đó reconcile.
        if (!localStarted) {
          console.warn('⚠️ Không thể bắt đầu local playback ngay trong user gesture.');
        }

      } catch (error) {
        console.error('❌ Lỗi phát bài hát:', error);
        if (pendingLocalPlayback?.songId === String(songId)) {
          pendingLocalPlayback = null;
          clearPlayer();
        }
        await gemsAlert('Lỗi kết nối đến server!');
      }
    }
    async function deleteSong(songId) {
      if (!window.isAdmin) {
        await gemsAlert('Bạn không có quyền Admin!');
        return;
      }

      if (isSpinning || spinRequestInFlight) {
        await gemsAlert('🎡 Vòng quay đang quay, vui lòng chờ kết quả trước khi xóa bài!');
        return;
      }

      if (!songId) return;

      const song = songs.find(s => String(s.id) === String(songId));
      if (!song) return;

      const message = `Bạn có chắc muốn xóa bài hát này?\n\n${song.user}\n${song.title || song.url}`;
      if (!(await gemsConfirm(message))) return;

      try {
        const res = await fetch('/api/delete-song', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: songId,
            initData: telegramInitData
          })
        });

        const data = await res.json();

        if (!data.success) {
          await gemsAlert(data.message || 'Không thể xóa bài hát!');
        }
      } catch (error) {
        console.error('❌ Lỗi xóa bài hát:', error);
        await gemsAlert('Lỗi kết nối đến server!');
      }
    }

    const myPlaylistPicker = document.getElementById('myPlaylistPicker');
    const myPlaylistPickerList = document.getElementById('myPlaylistPickerList');
    const myPlaylistPickerCancel = document.getElementById('myPlaylistPickerCancel');
    const myPlaylistNewName = document.getElementById('myPlaylistNewName');
    const myPlaylistCreateBtn = document.getElementById('myPlaylistCreateBtn');
    let myPlaylistPickerSong = null;

    function closeMyPlaylistPicker() {
      myPlaylistPicker?.classList.add('hidden');
      if (myPlaylistPickerList) myPlaylistPickerList.innerHTML = '';
      if (myPlaylistNewName) myPlaylistNewName.value = '';
      myPlaylistPickerSong = null;
    }

    function showMyPlaylistPicker(song, playlists) {
      myPlaylistPickerSong = song;
      const list = Array.isArray(playlists) ? playlists : [];

      myPlaylistPickerList.innerHTML = list.length
        ? list.map(p => `
            <button class="playlist-picker-option" type="button" data-playlist-id="${p.id}">
              ${escapeHtml(p.name)} <span style="color:#fff;font-weight:400">(${Number(p.songCount) || 0} bài)</span>
            </button>
          `).join('')
        : '<div class="playlist-picker-empty">Bạn chưa có playlist nào. Hãy đặt tên và tạo playlist mới bên dưới để thêm bài hát ngay.</div>';

      myPlaylistPicker.classList.remove('hidden');
      setTimeout(() => myPlaylistNewName?.focus(), 0);
    }

    async function addSongToMyPlaylist(songId, button) {
      const song = songs.find(s => String(s.id) === String(songId));
      if (!song) {
        await gemsAlert('Không tìm thấy bài hát!');
        return;
      }

      button.disabled = true; // Chỉ làm mờ, không ghi đè textContent

      try {
        const listRes = await fetch(`/api/my-playlists?initData=${encodeURIComponent(telegramInitData)}`);
        let listData = {};
        try { listData = await listRes.json(); } catch (_) {}

        if (listRes.status === 403 && listData.code === 'MY_PLAYLIST_NOT_REGISTERED') {
          const go = await gemsConfirm('Bạn chưa đăng ký My Playlist. Mở My Playlist để đăng ký ngay?');
          if (go) window.location.href = '/myplaylist.html';
          // Bật lại nút nếu user hủy
          button.disabled = false;
          return;
        }

        if (!listRes.ok || !listData.success) {
          await gemsAlert(listData.message || 'Không thể tải danh sách My Playlist.');
          button.disabled = false;
          return;
        }

        const playlists = Array.isArray(listData.playlists) ? listData.playlists : [];
        showMyPlaylistPicker(song, playlists);
        
        // Mở popup chọn thì mở lại nút để có thể bấm lại sau nếu muốn
        button.disabled = false;
      } catch (error) {
        console.error('❌ Lỗi thêm vào My Playlist:', error);
        await gemsAlert('Lỗi kết nối đến My Playlist!');
        button.disabled = false;
      }
    }

    async function createPlaylistAndAddSong() {
      const song = myPlaylistPickerSong;
      const name = myPlaylistNewName?.value.trim() || '';
      if (!song) return;
      if (!name) {
        await gemsAlert('Vui lòng nhập tên playlist mới.');
        myPlaylistNewName?.focus();
        return;
      }
      if (name.length > 100) {
        await gemsAlert('Tên playlist không được vượt quá 100 ký tự.');
        myPlaylistNewName?.focus();
        return;
      }

      myPlaylistCreateBtn.disabled = true;
      const oldText = myPlaylistCreateBtn.textContent;
      myPlaylistCreateBtn.textContent = '⏳ Đang tạo...';

      try {
        const createRes = await fetch('/api/my-playlists', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, initData: telegramInitData })
        });
        let createData = {};
        try { createData = await createRes.json(); } catch (_) {}

        if (!createRes.ok || !createData.success || !createData.playlist?.id) {
          throw new Error(createData.message || 'Không thể tạo playlist mới.');
        }

        await saveSongToSelectedPlaylist(createData.playlist, song);
        closeMyPlaylistPicker();
      } catch (e) {
        await gemsAlert(e.message || 'Không thể tạo playlist mới.');
      } finally {
        myPlaylistCreateBtn.disabled = false;
        myPlaylistCreateBtn.textContent = oldText;
      }
    }

    async function saveSongToSelectedPlaylist(playlist, song) {
      const videoId = extractYouTubeId(song.url || '');
      if (!videoId) throw new Error('Không tìm thấy YouTube Video ID.');

      const res = await fetch(`/api/my-playlists/${playlist.id}/songs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          youtubeUrl: song.url,
          title: song.title || '',
          thumbnailUrl: `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`,
          initData: telegramInitData
        })
      });

      let data = {};
      try { data = await res.json(); } catch (_) {}

      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Không thể thêm bài hát vào playlist.');
      }

      await gemsAlert(`❤️ Đã thêm vào playlist “${playlist.name}”.`);
      
      // Đánh dấu bài hát đã lưu thành công bằng Video ID
      if (videoId) {
        addedToPlaylistSet.add(videoId);
        updateUI(); // Cập nhật lại giao diện ngay lập tức

        // Phát tín hiệu qua Socket để các thiết bị khác (điện thoại) cùng đồng bộ
        if (socket && socket.connected) {
          socket.emit('playlistSongAdded', {
            videoId: videoId,
            userId: userData?.id
          });
        }
      }
    }

    myPlaylistPickerList?.addEventListener('click', async event => {
      const option = event.target.closest('.playlist-picker-option');
      if (!option) return;
      const song = myPlaylistPickerSong;
      if (!song) return;

      const playlistId = Number(option.dataset.playlistId);
      const nameText = option.textContent.replace(/\s*\(\d+ bài\)\s*$/, '').trim();
      option.disabled = true;
      try {
        await saveSongToSelectedPlaylist({ id: playlistId, name: nameText }, song);
        closeMyPlaylistPicker();
      } catch (e) {
        await gemsAlert(e.message || 'Không thể thêm bài hát vào playlist.');
        option.disabled = false;
      }
    });

    myPlaylistPickerCancel?.addEventListener('click', closeMyPlaylistPicker);
    myPlaylistCreateBtn?.addEventListener('click', createPlaylistAndAddSong);
    myPlaylistNewName?.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        createPlaylistAndAddSong();
      }
    });
    myPlaylistPicker?.addEventListener('click', event => {
      if (event.target === myPlaylistPicker) closeMyPlaylistPicker();
    });

    // Event delegation: an toàn hơn inline onclick (không nhét dữ liệu
    // vào attribute HTML, không tạo closure mỗi lần render).
    songListEl.addEventListener('click', (event) => {
      const reveal = event.target.closest('[data-action="reveal-play"]');
      if (reveal && !event.target.closest('button[data-action="play"]')) {
        const item = reveal.closest('.song-item');
        item?.classList.toggle('play-revealed');
        return;
      }

      const button = event.target.closest('button[data-action]');
      if (!button) return;

      const songId = button.dataset.id;
      if (button.dataset.action === 'play') {
        playSong(songId);
      } else if (button.dataset.action === 'add-playlist') {
        addSongToMyPlaylist(songId, button);
      } else if (button.dataset.action === 'delete') {
        deleteSong(songId);
      }
    });

    songListEl.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const reveal = event.target.closest('[data-action="reveal-play"]');
      if (!reveal || event.target.closest('button[data-action="play"]')) return;
      event.preventDefault();
      reveal.closest('.song-item')?.classList.toggle('play-revealed');
    });

    blacklistListEl?.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action="unblock"]');
      if (!button) return;

      unblockSong(button.dataset.id);
    });

    const TET_VIETNAM_WHEEL_COLORS = [
      { bg: '#B51722', text: '#FFF6DD' },
      { bg: '#F7E7C4', text: '#6E0C15' },
      { bg: '#2B080E', text: '#FCE294' },
      { bg: '#DDA531', text: '#26060A' },
      { bg: '#7A1019', text: '#FFF3D1' },
      { bg: '#185B3E', text: '#FCE294' }
    ];

    const VICTORIAN_CHRISTMAS_WHEEL_COLORS = [
      { bg: '#8E1B2E', text: '#FDF6E7' },
      { bg: '#F4EAD5', text: '#241418' },
      { bg: '#164230', text: '#F7D98C' },
      { bg: '#C99A45', text: '#1C1114' },
      { bg: '#221519', text: '#F5E8CE' },
      { bg: '#B02338', text: '#FFF7E8' }
    ];

    // Múi kính pha lê bán trong suốt (cho ánh sao & quầng sáng Sapphire-Violet xuyên qua mặt vòng quay!)
    const NEON_GLASS_WHEEL_COLORS = [
      { bg: 'rgba(154, 112, 255, 0.44)', text: '#FFFFFF' },
      { bg: 'rgba(102, 158, 255, 0.36)', text: '#FFFFFF' },
      { bg: 'rgba(255, 255, 255, 0.20)', text: '#FFFFFF' },
      { bg: 'rgba(212, 118, 255, 0.40)', text: '#FFFFFF' },
      { bg: 'rgba(88, 204, 255, 0.34)', text: '#FFFFFF' },
      { bg: 'rgba(116, 112, 255, 0.46)', text: '#FFFFFF' }
    ];

    function drawNeonGlassCrystalHub(outerRadius = 24) {
      ctx.save();
      ctx.translate(150, 150);

      // Quầng sáng tím-lam mềm lan tỏa quanh viên ngọc tâm (giống nút tròn Pause ở ảnh mẫu SoundWave)
      const bloom = ctx.createRadialGradient(0, 0, outerRadius * 0.2, 0, 0, outerRadius * 1.45);
      bloom.addColorStop(0, 'rgba(186, 148, 255, 0.55)');
      bloom.addColorStop(1, 'rgba(120, 150, 255, 0)');
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius * 1.45, 0, Math.PI * 2);
      ctx.fillStyle = bloom;
      ctx.fill();

      // Khối cầu pha lê Lavender - Periwinkle ở chính tâm
      const orbGrad = ctx.createRadialGradient(
        -outerRadius * 0.28,
        -outerRadius * 0.32,
        outerRadius * 0.1,
        0,
        0,
        outerRadius
      );
      orbGrad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      orbGrad.addColorStop(0.38, 'rgba(198, 168, 255, 0.88)');
      orbGrad.addColorStop(0.78, 'rgba(132, 118, 255, 0.86)');
      orbGrad.addColorStop(1, 'rgba(98, 156, 255, 0.90)');

      ctx.beginPath();
      ctx.arc(0, 0, outerRadius, 0, Math.PI * 2);
      ctx.fillStyle = orbGrad;
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.stroke();

      // Vòng phản quang pha lê bên trong
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius * 0.62, 0, Math.PI * 2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.stroke();

      // Điểm sáng trắng ngọc ở tâm
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius * 0.22, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();

      ctx.restore();
    }

    function drawVictorianBrassHub(outerRadius = 24) {
      ctx.save();
      ctx.translate(150, 150);

      // Đĩa bánh răng gỗ gụ đen viền đồng thau
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius, 0, Math.PI * 2);
      ctx.fillStyle = '#181013';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#DFB15B';
      ctx.stroke();

      // Hoa thị la bàn Đồng Thau 8 cánh kiểu đồng hồ quả quýt Victorian
      const points = 8;
      ctx.beginPath();
      for (let i = 0; i < points * 2; i++) {
        const r = i % 2 === 0 ? outerRadius * 0.78 : outerRadius * 0.34;
        const a = (Math.PI * i) / points - Math.PI / 2;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = '#F3CF7E';
      ctx.fill();

      // Đá Ruby Nhung Đỏ ở trục kim đồng hồ
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius * 0.25, 0, Math.PI * 2);
      ctx.fillStyle = '#9E1B32';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#FFF3CE';
      ctx.stroke();

      ctx.restore();
    }

    function drawVictorianClockworkTrack(rotationAngle = 0, fullDial = false) {
      ctx.save();
      ctx.translate(150, 150);
      ctx.rotate(rotationAngle);

      // Vành đường ray phút (Railway Minute Track) quanh viền đồng hồ
      ctx.strokeStyle = fullDial ? 'rgba(243, 207, 126, 0.65)' : 'rgba(243, 207, 126, 0.34)';
      ctx.lineWidth = 1;
      [123, 132].forEach((r) => {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();
      });

      for (let t = 0; t < 60; t++) {
        const a = (Math.PI * 2 * t) / 60 - Math.PI / 2;
        const isHour = t % 5 === 0;
        const inner = isHour ? 121.5 : 124.5;
        const outer = 131.5;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
        ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
        ctx.strokeStyle = isHour
          ? (fullDial ? '#F7D98C' : 'rgba(247, 217, 140, 0.62)')
          : (fullDial ? 'rgba(243, 207, 126, 0.42)' : 'rgba(243, 207, 126, 0.24)');
        ctx.lineWidth = isHour ? 1.8 : 0.85;
        ctx.stroke();
      }

      if (fullDial) {
        // Vòng chạm khắc bánh răng hộp nhạc bên trong
        ctx.beginPath();
        ctx.arc(0, 0, 86, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(226, 180, 90, 0.36)';
        ctx.lineWidth = 1.1;
        ctx.stroke();

        ctx.beginPath();
        ctx.setLineDash([2.5, 4.5]);
        ctx.arc(0, 0, 80, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(247, 217, 140, 0.34)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);

        // 12 chữ số La Mã quanh mặt đồng hồ quả quýt
        const numerals = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
        ctx.fillStyle = '#F7D98C';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        numerals.forEach((num, idx) => {
          const a = (Math.PI * 2 * idx) / 12 - Math.PI / 2;
          const x = Math.cos(a) * 105;
          const y = Math.sin(a) * 105;
          ctx.font = idx % 3 === 0
            ? '800 12.5px Georgia, "Times New Roman", serif'
            : '700 10.5px Georgia, "Times New Roman", serif';
          ctx.fillText(num, x, y);
        });

        // Đôi kim đồng hồ cổ điển đặt ở góc 10:10 trang nhã
        const drawHand = (angle, length, widthPx) => {
          ctx.save();
          ctx.rotate(angle);
          ctx.beginPath();
          ctx.moveTo(0, 10);
          ctx.lineTo(-widthPx, -length * 0.55);
          ctx.lineTo(0, -length);
          ctx.lineTo(widthPx, -length * 0.55);
          ctx.closePath();
          ctx.fillStyle = 'rgba(243, 207, 126, 0.78)';
          ctx.fill();
          ctx.restore();
        };
        drawHand(-Math.PI * 0.32, 54, 3.2);
        drawHand(Math.PI * 0.32, 72, 2.3);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, 52, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(247, 217, 140, 0.24)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.restore();
    }

    function drawDongSonSunHub(outerRadius = 24) {
      ctx.save();
      ctx.translate(150, 150);

      // Đĩa nền Sơn Hạ viền Đồng Hoàng Kim ở chính tâm trống
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius, 0, Math.PI * 2);
      ctx.fillStyle = '#26070C';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#E8B84B';
      ctx.stroke();

      // Vòng chỉ vàng mảnh lồng bên trong
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius * 0.84, 0, Math.PI * 2);
      ctx.lineWidth = 0.9;
      ctx.strokeStyle = 'rgba(252, 226, 148, 0.5)';
      ctx.stroke();

      // Ngôi sao Mặt Trời Đông Sơn 12 cánh sắc nét
      const rays = 12;
      const innerR = outerRadius * 0.30;
      const tipR = outerRadius * 0.78;
      ctx.beginPath();
      for (let i = 0; i < rays * 2; i++) {
        const r = i % 2 === 0 ? tipR : innerR;
        const a = (Math.PI * i) / rays - Math.PI / 2;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = '#FCE294';
      ctx.fill();

      // Hoa văn lông công chữ V xen giữa các tia mặt trời
      ctx.strokeStyle = 'rgba(221, 165, 49, 0.72)';
      ctx.lineWidth = 0.9;
      for (let i = 0; i < rays; i++) {
        const midAngle = (Math.PI * 2 * i) / rays + Math.PI / rays - Math.PI / 2;
        ctx.save();
        ctx.rotate(midAngle);
        ctx.beginPath();
        ctx.moveTo(-1.8, -outerRadius * 0.56);
        ctx.lineTo(0, -outerRadius * 0.70);
        ctx.lineTo(1.8, -outerRadius * 0.56);
        ctx.stroke();
        ctx.restore();
      }

      // Ngọc Chu Sa & tâm Vàng Ròng ở chính giữa mặt trời
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius * 0.22, 0, Math.PI * 2);
      ctx.fillStyle = '#B81723';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#FFF5C8';
      ctx.stroke();

      ctx.restore();
    }

    function drawDongSonDrumOverlay(rotationAngle = 0, opacityScale = 1) {
      if (document.body?.dataset?.theme !== 'tet_vietnam') return;

      ctx.save();
      ctx.translate(150, 150);
      ctx.rotate(rotationAngle);
      ctx.strokeStyle = '#F5D076';
      ctx.fillStyle = '#F5D076';
      ctx.lineCap = 'round';

      // Các vành đồng tâm mặt trống Ngọc Lũ
      ctx.globalAlpha = 0.42 * opacityScale;
      [54, 74, 108, 118, 130, 136].forEach((radius, index) => {
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.lineWidth = (index === 3 || index === 4) ? 1.4 : 0.95;
        ctx.stroke();
      });

      // Vành hoa văn răng cưa tam giác Đông Sơn (r = 120 -> 128)
      ctx.globalAlpha = 0.36 * opacityScale;
      const teeth = 44;
      ctx.beginPath();
      for (let i = 0; i <= teeth * 2; i++) {
        const r = i % 2 === 0 ? 120 : 128.5;
        const a = (Math.PI * i) / teeth;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.lineWidth = 1.05;
      ctx.stroke();

      // Vành vòng tròn chấm đồng tâm nhỏ (r = 113)
      ctx.globalAlpha = 0.38 * opacityScale;
      for (let i = 0; i < 32; i++) {
        const a = (Math.PI * 2 * i) / 32;
        const cx = Math.cos(a) * 113;
        const cy = Math.sin(a) * 113;
        ctx.beginPath();
        ctx.arc(cx, cy, 2.1, 0, Math.PI * 2);
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }

      // Bốn chim Lạc sải cánh bay ngược chiều kim đồng hồ quanh mặt trời
      ctx.globalAlpha = 0.46 * opacityScale;
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.rotate((Math.PI * 2 * i) / 4 + Math.PI / 4);
        ctx.translate(0, -90);
        ctx.scale(0.82, 0.82);
        // Thân & sải cánh chim Lạc
        ctx.beginPath();
        ctx.moveTo(-20, 2);
        ctx.quadraticCurveTo(-8, -4, -1, -18);
        ctx.quadraticCurveTo(4, -6, 16, -4);
        ctx.quadraticCurveTo(8, 1, 0, 3);
        ctx.quadraticCurveTo(-9, 8, -20, 2);
        ctx.closePath();
        ctx.fill();
        // Cánh dưới & mào chim Lạc
        ctx.beginPath();
        ctx.moveTo(-1, -2);
        ctx.quadraticCurveTo(-11, 13, -18, 13);
        ctx.quadraticCurveTo(-10, 4, -1, -2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(15, -4);
        ctx.lineTo(25, -7);
        ctx.moveTo(11, -5);
        ctx.quadraticCurveTo(6, -13, 1, -14);
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();

        // Hoa văn trám kỷ hà xen giữa các chim Lạc
        ctx.save();
        ctx.rotate((Math.PI * 2 * i) / 4);
        ctx.translate(0, -90);
        ctx.beginPath();
        ctx.moveTo(0, -5);
        ctx.lineTo(5, 0);
        ctx.lineTo(0, 5);
        ctx.lineTo(-5, 0);
        ctx.closePath();
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.restore();
      }

      // Vạch nhịp trống ở vòng trong (r = 57 -> 71)
      ctx.globalAlpha = 0.30 * opacityScale;
      for (let i = 0; i < 36; i++) {
        const a = (Math.PI * 2 * i) / 36;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 57, Math.sin(a) * 57);
        ctx.lineTo(Math.cos(a) * (i % 3 === 0 ? 70 : 66), Math.sin(a) * (i % 3 === 0 ? 70 : 66));
        ctx.lineWidth = i % 3 === 0 ? 1.3 : 0.8;
        ctx.stroke();
      }

      ctx.restore();
    }


    const SPORT_ARENA_WHEEL_COLORS = [
      { bg: '#FF5330', text: '#FFFFFF' },
      { bg: '#FFFFFF', text: '#0D0F12' },
      { bg: '#FFF066', text: '#0D0F12' },
      { bg: '#C7F9CC', text: '#0D0F12' },
      { bg: '#9B6BFF', text: '#FFFFFF' },
      { bg: '#0D0F12', text: '#FFFFFF' }
    ];

    const RETRO_CASSETTE_WHEEL_COLORS = [
      { bg: '#1B2020', text: '#FAF8F2' },
      { bg: '#262E2E', text: '#39F3BB' },
      { bg: '#F36B2A', text: '#FFFFFF' },
      { bg: '#1F2626', text: '#FAF8F2' },
      { bg: '#DDB168', text: '#1D2120' },
      { bg: '#153831', text: '#39F3BB' }
    ];

    function drawRetroCassetteVinylHub(outerRadius = 24) {
      ctx.save();
      // Đĩa nhãn trung tâm màu than đen
      ctx.beginPath();
      ctx.arc(150, 150, outerRadius, 0, Math.PI * 2);
      ctx.fillStyle = '#121616';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#343C3B';
      ctx.stroke();

      // Vòng đèn xanh Phosphor Cyan-Mint đặc trưng (Ảnh 5)
      ctx.beginPath();
      ctx.arc(150, 150, outerRadius * 0.66, 0, Math.PI * 2);
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = '#39F3BB';
      ctx.stroke();

      // Nắp trục giữa màu Cam Cassette
      ctx.beginPath();
      ctx.arc(150, 150, outerRadius * 0.34, 0, Math.PI * 2);
      ctx.fillStyle = '#F36B2A';
      ctx.fill();

      // Lỗ trục quay ở chính tâm
      ctx.beginPath();
      ctx.arc(150, 150, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#0B0E0E';
      ctx.fill();
      ctx.restore();
    }

    const CYBER_2077_WHEEL_COLORS = [
      { bg: '#FCEE0A', text: '#0A0A0E' },
      { bg: '#0E1017', text: '#00F0FF' },
      { bg: '#FF003C', text: '#FFFFFF' },
      { bg: '#151924', text: '#FCEE0A' },
      { bg: '#052A36', text: '#00F0FF' },
      { bg: '#260812', text: '#FFFFFF' }
    ];

    function drawCyber2077KiroshiTrack(rotation = 0, showIdleGrid = false) {
      ctx.save();
      ctx.translate(150, 150);
      ctx.rotate(rotation);

      // Vòng chia độ Kiroshi Optics 48 vạch (mỗi 6 vạch là chốt Vàng Điện / Đỏ Breach)
      for (let t = 0; t < 48; t++) {
        const a = (Math.PI * 2 * t) / 48;
        const isMajor = t % 6 === 0;
        const isMid = t % 3 === 0;
        const rOuter = 135;
        const rInner = isMajor ? 123 : isMid ? 127 : 130;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * rInner, Math.sin(a) * rInner);
        ctx.lineTo(Math.cos(a) * rOuter, Math.sin(a) * rOuter);
        ctx.strokeStyle = isMajor
          ? (t % 12 === 0 ? '#FCEE0A' : '#FF003C')
          : 'rgba(0, 240, 255, 0.45)';
        ctx.lineWidth = isMajor ? 2.2 : 1;
        ctx.stroke();
      }

      // 4 cung ngắm quang học Kiroshi đứt đoạn (segmented reticle arcs)
      for (let q = 0; q < 4; q++) {
        const startA = q * (Math.PI / 2) + 0.18;
        const endA = (q + 1) * (Math.PI / 2) - 0.18;
        ctx.beginPath();
        ctx.arc(0, 0, 118, startA, endA);
        ctx.strokeStyle = q % 2 === 0
          ? 'rgba(0, 240, 255, 0.48)'
          : 'rgba(252, 238, 10, 0.48)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      if (showIdleGrid) {
        // Vòng mạch Relic & đường chữ thập hồng tâm khi chưa có bài hát
        [52, 84].forEach((r, idx) => {
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.strokeStyle = idx === 0
            ? 'rgba(255, 0, 60, 0.42)'
            : 'rgba(0, 240, 255, 0.24)';
          ctx.lineWidth = 1.1;
          ctx.stroke();
        });

        for (let c = 0; c < 4; c++) {
          const ca = (c * Math.PI) / 2;
          ctx.beginPath();
          ctx.moveTo(Math.cos(ca) * 34, Math.sin(ca) * 34);
          ctx.lineTo(Math.cos(ca) * 112, Math.sin(ca) * 112);
          ctx.strokeStyle = 'rgba(0, 240, 255, 0.22)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      ctx.restore();
    }

    function drawCyber2077KiroshiHub(outerRadius = 25) {
      ctx.save();
      ctx.translate(150, 150);

      // Quầng sáng đỏ-cyan lõi Relic
      const glow = ctx.createRadialGradient(0, 0, outerRadius * 0.2, 0, 0, outerRadius * 1.45);
      glow.addColorStop(0, 'rgba(0, 240, 255, 0.42)');
      glow.addColorStop(0.65, 'rgba(255, 0, 60, 0.22)');
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius * 1.45, 0, Math.PI * 2);
      ctx.fillStyle = glow;
      ctx.fill();

      // Khung bát giác kim loại Arasaka / Militech ở tâm
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const ang = (Math.PI * 2 * k) / 8 + Math.PI / 8;
        const px = Math.cos(ang) * outerRadius;
        const py = Math.sin(ang) * outerRadius;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = '#0A0B10';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#FCEE0A';
      ctx.stroke();

      // Vòng tròng mắt Kiroshi Cyan phát sáng
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius * 0.62, 0, Math.PI * 2);
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#00F0FF';
      ctx.stroke();

      // Lõi laser Đỏ Breach ở chính tâm
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius * 0.30, 0, Math.PI * 2);
      ctx.fillStyle = '#FF003C';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, outerRadius * 0.12, 0, Math.PI * 2);
      ctx.fillStyle = '#FCEE0A';
      ctx.fill();

      ctx.restore();
    }

    function drawWheel(wheelSongs = songs) {
      const sourceSongs = Array.isArray(wheelSongs) ? wheelSongs : songs;
      const numSlices = sourceSongs.length;
      const activeTheme = document.body.dataset.theme;
      const isCyber = activeTheme === 'cyber';
      const isNeonGlass = activeTheme === 'neon-glass';
      const isSportArena = activeTheme === 'sport_arena';
      const isRetroCassette = activeTheme === 'retro_cassette';
      const isTetVietnam = activeTheme === 'tet_vietnam';
      const isVictorian = activeTheme === 'christmas_victorian';
      ctx.clearRect(0, 0, 300, 300);

      if (numSlices === 0) {
        if (isCyber) {
          // Mặt Thấu Kính Quang Học Kiroshi & Lõi Relic Night City 2077
          const cyberGrad = ctx.createRadialGradient(150, 150, 14, 150, 150, 140);
          cyberGrad.addColorStop(0, '#1B111A');
          cyberGrad.addColorStop(0.48, '#0F131D');
          cyberGrad.addColorStop(0.85, '#0A0C12');
          cyberGrad.addColorStop(1, '#07080C');

          ctx.beginPath();
          ctx.arc(150, 150, 140, 0, 2 * Math.PI);
          ctx.fillStyle = cyberGrad;
          ctx.fill();

          // Quét tia sáng chéo kiểu màn hình HUD Kiroshi
          ctx.save();
          ctx.translate(150, 150);
          for (const sheenAngle of [-0.72, Math.PI - 0.72]) {
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, 138, sheenAngle - 0.20, sheenAngle + 0.20);
            ctx.closePath();
            ctx.fillStyle = 'rgba(0, 240, 255, 0.06)';
            ctx.fill();
          }
          ctx.restore();

          drawCyber2077KiroshiTrack(0, true);

          // Vành giáp Vàng Điện ngoài cùng + viền trong Đỏ Breach
          ctx.beginPath();
          ctx.arc(150, 150, 139, 0, 2 * Math.PI);
          ctx.lineWidth = 3.2;
          ctx.strokeStyle = '#FCEE0A';
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(150, 150, 135.5, 0, 2 * Math.PI);
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = '#FF003C';
          ctx.stroke();

          drawCyber2077KiroshiHub(27);

          // Tem HUD vát góc chéo 45° kiểu chip Night City bên dưới tâm Kiroshi
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(64, 193);
          ctx.lineTo(242, 193);
          ctx.lineTo(242, 212);
          ctx.lineTo(234, 220);
          ctx.lineTo(58, 220);
          ctx.lineTo(58, 199);
          ctx.closePath();
          ctx.fillStyle = '#FCEE0A';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#0A0A0E';
          ctx.stroke();

          ctx.fillStyle = '#0A0A0E';
          ctx.font = '700 11.5px "Chakra Petch", "Be Vietnam Pro", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('THÊM BÀI HÁT ĐỂ QUAY', 150, 210.5);
          ctx.restore();
          return;
        }

        if (isNeonGlass) {
          // Mặt Đĩa Pha Lê Trong Suốt SoundWave (khúc xạ nền Sapphire - Periwinkle qua backdrop-filter)
          const glassGrad = ctx.createRadialGradient(115, 105, 12, 150, 150, 140);
          glassGrad.addColorStop(0, 'rgba(255, 255, 255, 0.26)');
          glassGrad.addColorStop(0.45, 'rgba(176, 196, 255, 0.14)');
          glassGrad.addColorStop(0.82, 'rgba(154, 118, 255, 0.20)');
          glassGrad.addColorStop(1, 'rgba(116, 178, 255, 0.24)');

          ctx.beginPath();
          ctx.arc(150, 150, 140, 0, 2 * Math.PI);
          ctx.fillStyle = glassGrad;
          ctx.fill();

          // Ánh phản quang vát chéo như mặt kính lăng kính pha lê
          ctx.save();
          ctx.translate(150, 150);
          for (const sheenAngle of [-0.75, Math.PI - 0.75]) {
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, 138, sheenAngle - 0.24, sheenAngle + 0.24);
            ctx.closePath();
            ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
            ctx.fill();
          }

          // Vòng sóng âm SoundWave tròn tinh tế quanh tâm cầu pha lê
          const bars = 48;
          for (let b = 0; b < bars; b++) {
            const a = (Math.PI * 2 * b) / bars;
            const waveLen = 7 + Math.abs(Math.sin(b * 0.55)) * 13;
            const r1 = 76;
            const r2 = r1 + waveLen;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
            ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
            ctx.strokeStyle = b % 2 === 0
              ? 'rgba(232, 172, 255, 0.55)'
              : 'rgba(146, 216, 255, 0.52)';
            ctx.lineWidth = 2;
            ctx.lineCap = 'round';
            ctx.stroke();
          }
          ctx.restore();

          // Các đường viền mảnh bắt sáng trắng - băng đồng tâm
          [52, 116, 132].forEach((r, idx) => {
            ctx.beginPath();
            ctx.arc(150, 150, r, 0, 2 * Math.PI);
            ctx.strokeStyle = idx === 2 ? 'rgba(255, 255, 255, 0.36)' : 'rgba(255, 255, 255, 0.20)';
            ctx.lineWidth = 1;
            ctx.stroke();
          });

          ctx.beginPath();
          ctx.arc(150, 150, 139, 0, 2 * Math.PI);
          ctx.lineWidth = 2;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
          ctx.stroke();

          drawNeonGlassCrystalHub(28);

          // Viên nang kính mờ hiển thị lời nhắc bên dưới tâm pha lê
          ctx.save();
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(58, 194, 184, 26, 13);
          } else {
            ctx.rect(58, 194, 184, 26);
          }
          ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
          ctx.fill();
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
          ctx.stroke();

          ctx.fillStyle = '#FFFFFF';
          ctx.font = '800 11.5px "Be Vietnam Pro", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('THÊM BÀI HÁT ĐỂ QUAY', 150, 211);
          ctx.restore();
          return;
        }

        if (isVictorian) {
          // Mặt Đồng Hồ Quả Quýt & Hộp Nhạc Đồng Thau Victorian đêm Giáng Sinh
          const dialGrad = ctx.createRadialGradient(150, 150, 14, 150, 150, 140);
          dialGrad.addColorStop(0, '#381A22');
          dialGrad.addColorStop(0.48, '#1E1418');
          dialGrad.addColorStop(0.82, '#132720');
          dialGrad.addColorStop(1, '#0E1915');

          ctx.beginPath();
          ctx.arc(150, 150, 140, 0, 2 * Math.PI);
          ctx.fillStyle = dialGrad;
          ctx.fill();

          // Ánh đồng ấm phản chiếu nhẹ trên mặt kính đồng hồ
          ctx.save();
          ctx.translate(150, 150);
          for (const sheenAngle of [-0.68, Math.PI - 0.68]) {
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, 138, sheenAngle - 0.22, sheenAngle + 0.22);
            ctx.closePath();
            ctx.fillStyle = 'rgba(247, 217, 140, 0.055)';
            ctx.fill();
          }
          ctx.restore();

          drawVictorianClockworkTrack(0, true);

          ctx.beginPath();
          ctx.arc(150, 150, 139, 0, 2 * Math.PI);
          ctx.lineWidth = 3.5;
          ctx.strokeStyle = '#DFB15B';
          ctx.stroke();

          drawVictorianBrassHub(27);

          // Nhãn đồng thau & gỗ gụ phía dưới tâm đồng hồ
          ctx.save();
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(58, 194, 184, 26, 13);
          } else {
            ctx.rect(58, 194, 184, 26);
          }
          ctx.fillStyle = 'rgba(22, 14, 17, 0.94)';
          ctx.fill();
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = '#DFB15B';
          ctx.stroke();

          ctx.fillStyle = '#F7D98C';
          ctx.font = '800 11.5px "Be Vietnam Pro", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('THÊM BÀI HÁT ĐỂ QUAY', 150, 211);
          ctx.restore();
          return;
        }

        if (isTetVietnam) {
          // Mặt Trống Đồng Đông Sơn đúc đồng ánh kim & sơn mài chu sa khi chưa có bài hát
          const bronzeGrad = ctx.createRadialGradient(150, 150, 16, 150, 150, 140);
          bronzeGrad.addColorStop(0, '#78451A');
          bronzeGrad.addColorStop(0.45, '#4A2210');
          bronzeGrad.addColorStop(0.78, '#331012');
          bronzeGrad.addColorStop(1, '#22070B');

          ctx.beginPath();
          ctx.arc(150, 150, 140, 0, 2 * Math.PI);
          ctx.fillStyle = bronzeGrad;
          ctx.fill();

          // Ánh kim đồng thau phản chiếu chéo nhẹ trên mặt trống
          ctx.save();
          ctx.translate(150, 150);
          for (const sheenAngle of [-0.72, Math.PI - 0.72]) {
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, 138, sheenAngle - 0.25, sheenAngle + 0.25);
            ctx.closePath();
            ctx.fillStyle = 'rgba(252, 226, 148, 0.075)';
            ctx.fill();
          }
          ctx.restore();

          // Chạm khắc toàn bộ vành răng cưa, chim Lạc & vòng đồng tâm sắc nét
          drawDongSonDrumOverlay(0, 1.45);

          // Viền vành đồng ngoài cùng
          ctx.beginPath();
          ctx.arc(150, 150, 139, 0, 2 * Math.PI);
          ctx.lineWidth = 3.5;
          ctx.strokeStyle = '#E8B84B';
          ctx.stroke();

          // Mặt trời Đông Sơn 12 cánh đúc nổi ở tâm
          drawDongSonSunHub(38);

          // Thẻ bài Sơn Hạ thếp vàng bên dưới tâm mặt trời
          ctx.save();
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(58, 196, 184, 26, 13);
          } else {
            ctx.rect(58, 196, 184, 26);
          }
          ctx.fillStyle = 'rgba(34, 6, 11, 0.94)';
          ctx.fill();
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = '#E8B84B';
          ctx.stroke();

          ctx.fillStyle = '#FCE294';
          ctx.font = '800 11.5px "Be Vietnam Pro", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('THÊM BÀI HÁT ĐỂ QUAY', 150, 213);
          ctx.restore();
          return;
        }

        if (isRetroCassette) {
          // Mặt đĩa than Vinyl đen mờ với ánh phản chiếu chéo nhẹ (Ảnh 5)
          const vinylGrad = ctx.createRadialGradient(150, 150, 18, 150, 150, 140);
          vinylGrad.addColorStop(0, '#252C2C');
          vinylGrad.addColorStop(0.55, '#191E1E');
          vinylGrad.addColorStop(1, '#121616');

          ctx.beginPath();
          ctx.arc(150, 150, 140, 0, 2 * Math.PI);
          ctx.fillStyle = vinylGrad;
          ctx.fill();

          // Ánh sáng phản chiếu chéo trên mặt đĩa than
          ctx.save();
          ctx.translate(150, 150);
          for (const sheenAngle of [-0.65, Math.PI - 0.65]) {
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, 138, sheenAngle - 0.22, sheenAngle + 0.22);
            ctx.closePath();
            ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
            ctx.fill();
          }
          ctx.restore();

          // Các rãnh đồng tâm trên mặt đĩa Vinyl
          for (let r = 38; r <= 128; r += 9) {
            ctx.beginPath();
            ctx.arc(150, 150, r, 0, 2 * Math.PI);
            ctx.strokeStyle = r === 128 ? 'rgba(57, 243, 187, 0.24)' : 'rgba(255, 255, 255, 0.065)';
            ctx.lineWidth = r === 128 ? 1.4 : 1;
            ctx.stroke();
          }

          // Viền khung đĩa ngoài
          ctx.beginPath();
          ctx.arc(150, 150, 140, 0, 2 * Math.PI);
          ctx.lineWidth = 4;
          ctx.strokeStyle = '#232726';
          ctx.stroke();

          drawRetroCassetteVinylHub(27);

          // Nhãn màn hình LCD nhỏ phía dưới tâm đĩa
          ctx.save();
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(62, 190, 176, 26, 13);
          } else {
            ctx.rect(62, 190, 176, 26);
          }
          ctx.fillStyle = 'rgba(18, 22, 22, 0.92)';
          ctx.fill();
          ctx.lineWidth = 1.3;
          ctx.strokeStyle = 'rgba(57, 243, 187, 0.55)';
          ctx.stroke();

          ctx.fillStyle = '#39F3BB';
          ctx.font = '700 12px "Chakra Petch", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('THÊM BÀI HÁT ĐỂ QUAY', 150, 207);
          ctx.restore();
          return;
        }

        ctx.beginPath();
        ctx.arc(150, 150, 140, 0, 2 * Math.PI);
        ctx.fillStyle = isSportArena ? '#FFFFFF' : '#2b384e';
        ctx.fill();

        if (isSportArena) {
          ctx.lineWidth = 4;
          ctx.strokeStyle = '#0D0F12';
          ctx.stroke();

          // Vạch chia mặt đồng hồ thể thao quanh viền
          ctx.save();
          ctx.translate(150, 150);
          for (let t = 0; t < 24; t++) {
            const angle = (Math.PI * 2 * t) / 24;
            ctx.save();
            ctx.rotate(angle);
            ctx.beginPath();
            ctx.moveTo(0, -133);
            ctx.lineTo(0, t % 3 === 0 ? -122 : -127);
            ctx.strokeStyle = t % 3 === 0 ? '#FF5330' : 'rgba(13, 15, 18, 0.25)';
            ctx.lineWidth = t % 3 === 0 ? 2.2 : 1.2;
            ctx.stroke();
            ctx.restore();
          }
          ctx.restore();
        } else {
          drawDongSonDrumOverlay();
        }

        ctx.fillStyle = isSportArena ? '#0D0F12' : '#888';
        ctx.font = isSportArena ? '800 15px "Barlow Condensed", Arial, sans-serif' : '14px Arial';
        ctx.textAlign = 'center';
        ctx.fillText('Thêm bài hát để quay', 150, 155);
        return;
      }

      const sliceAngle = (2 * Math.PI) / numSlices;
      for (let i = 0; i < numSlices; i++) {
        const start = currentAngle + i * sliceAngle;
        const end = start + sliceAngle;

        ctx.beginPath();
        ctx.moveTo(150, 150);
        ctx.arc(150, 150, 140, start, end);
        ctx.closePath();
        ctx.fillStyle = isCyber
          ? CYBER_2077_WHEEL_COLORS[i % CYBER_2077_WHEEL_COLORS.length].bg
          : isNeonGlass
            ? NEON_GLASS_WHEEL_COLORS[i % NEON_GLASS_WHEEL_COLORS.length].bg
            : isSportArena
              ? SPORT_ARENA_WHEEL_COLORS[i % SPORT_ARENA_WHEEL_COLORS.length].bg
              : isRetroCassette
                ? RETRO_CASSETTE_WHEEL_COLORS[i % RETRO_CASSETTE_WHEEL_COLORS.length].bg
                : isTetVietnam
                  ? TET_VIETNAM_WHEEL_COLORS[i % TET_VIETNAM_WHEEL_COLORS.length].bg
                  : isVictorian
                    ? VICTORIAN_CHRISTMAS_WHEEL_COLORS[i % VICTORIAN_CHRISTMAS_WHEEL_COLORS.length].bg
                    : colors[i % colors.length];
        ctx.fill();
        ctx.strokeStyle = isCyber
          ? '#0A0A0E'
          : isNeonGlass
            ? 'rgba(255, 255, 255, 0.48)'
            : isSportArena
              ? '#0D0F12'
              : isRetroCassette
                ? '#121616'
                : isTetVietnam
                  ? '#E8B84B'
                  : isVictorian
                    ? '#DFB15B'
                    : '#1c2333';
        ctx.lineWidth = isCyber ? 2.2 : isNeonGlass ? 1.4 : isSportArena ? 2.5 : (isTetVietnam || isVictorian) ? 1.8 : 2;
        ctx.stroke();
      }

      if (isCyber) {
        drawCyber2077KiroshiTrack(currentAngle, false);
        ctx.beginPath();
        ctx.arc(150, 150, 139, 0, 2 * Math.PI);
        ctx.strokeStyle = '#FCEE0A';
        ctx.lineWidth = 3.4;
        ctx.stroke();
      } else if (isNeonGlass) {
        // Vòng khúc xạ ánh sáng pha lê đồng tâm bên dưới chữ
        [56, 96, 128].forEach((r) => {
          ctx.beginPath();
          ctx.arc(150, 150, r, 0, 2 * Math.PI);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.20)';
          ctx.lineWidth = 1;
          ctx.stroke();
        });
        ctx.beginPath();
        ctx.arc(150, 150, 139, 0, 2 * Math.PI);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.lineWidth = 2.2;
        ctx.stroke();
      } else if (isSportArena) {
        // Viền ngoài đậm & tâm đồng hồ thể thao
        ctx.beginPath();
        ctx.arc(150, 150, 140, 0, 2 * Math.PI);
        ctx.strokeStyle = '#0D0F12';
        ctx.lineWidth = 4;
        ctx.stroke();
      } else if (isRetroCassette) {
        // Rãnh đĩa than đồng tâm mờ bên dưới chữ + viền máy cơ học
        for (let r = 42; r <= 126; r += 14) {
          ctx.beginPath();
          ctx.arc(150, 150, r, 0, 2 * Math.PI);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(150, 150, 140, 0, 2 * Math.PI);
        ctx.strokeStyle = '#232726';
        ctx.lineWidth = 4;
        ctx.stroke();
      } else if (isTetVietnam) {
        // Hoa văn Trống Đồng Đông Sơn xoay đồng bộ theo góc quay mặt trống
        drawDongSonDrumOverlay(currentAngle, 0.72);
        ctx.beginPath();
        ctx.arc(150, 150, 139, 0, 2 * Math.PI);
        ctx.strokeStyle = '#E8B84B';
        ctx.lineWidth = 3.5;
        ctx.stroke();
      } else if (isVictorian) {
        // Vành khắc phút đồng hồ quả quýt xoay đồng bộ cùng các múi nhạc
        drawVictorianClockworkTrack(currentAngle, false);
        ctx.beginPath();
        ctx.arc(150, 150, 139, 0, 2 * Math.PI);
        ctx.strokeStyle = '#DFB15B';
        ctx.lineWidth = 3.5;
        ctx.stroke();
      } else {
        drawDongSonDrumOverlay();
      }

      for (let i = 0; i < numSlices; i++) {
        const start = currentAngle + i * sliceAngle;
        ctx.save();
        ctx.translate(150, 150);
        ctx.rotate(start + sliceAngle / 2);
        ctx.textAlign = 'right';
        ctx.fillStyle = isCyber
          ? CYBER_2077_WHEEL_COLORS[i % CYBER_2077_WHEEL_COLORS.length].text
          : isNeonGlass
            ? NEON_GLASS_WHEEL_COLORS[i % NEON_GLASS_WHEEL_COLORS.length].text
            : isSportArena
              ? SPORT_ARENA_WHEEL_COLORS[i % SPORT_ARENA_WHEEL_COLORS.length].text
              : isRetroCassette
                ? RETRO_CASSETTE_WHEEL_COLORS[i % RETRO_CASSETTE_WHEEL_COLORS.length].text
                : isTetVietnam
                  ? TET_VIETNAM_WHEEL_COLORS[i % TET_VIETNAM_WHEEL_COLORS.length].text
                  : isVictorian
                    ? VICTORIAN_CHRISTMAS_WHEEL_COLORS[i % VICTORIAN_CHRISTMAS_WHEEL_COLORS.length].text
                    : '#ffffff';

        let label = sourceSongs[i].user || `Bài ${i + 1}`;
        if (label.length > 16) label = label.substring(0, 14) + '...';

        const fontSize = 12;
        ctx.font = (isRetroCassette || isCyber)
          ? `700 ${fontSize}px "Chakra Petch", "Be Vietnam Pro", Arial, sans-serif`
          : isNeonGlass
            ? `800 ${fontSize}px "Be Vietnam Pro", Arial, sans-serif`
            : `bold ${fontSize}px Arial`;
        if (isNeonGlass) {
          ctx.shadowColor = 'rgba(18, 24, 78, 0.55)';
          ctx.shadowBlur = 4;
        }
        ctx.fillText(label, isCyber ? 121 : 134, fontSize / 3);
        ctx.restore();
      }

      if (isCyber) {
        drawCyber2077KiroshiHub(24);
      } else if (isNeonGlass) {
        drawNeonGlassCrystalHub(23);
      } else if (isSportArena) {
        ctx.beginPath();
        ctx.arc(150, 150, 14, 0, 2 * Math.PI);
        ctx.fillStyle = '#0D0F12';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(150, 150, 6, 0, 2 * Math.PI);
        ctx.fillStyle = '#FF5330';
        ctx.fill();
      } else if (isRetroCassette) {
        drawRetroCassetteVinylHub(23);
      } else if (isTetVietnam) {
        drawDongSonSunHub(23);
      } else if (isVictorian) {
        drawVictorianBrassHub(23);
      }
    }

    // Cho phép Theme System vẽ lại vòng quay & thanh âm lượng ngay khi đổi theme.
    window.GemsRadioRedrawWheel = function () {
      drawWheel();
      updateVolumeSliderTrack();
    };

    function whenYouTubeApiReady(callback) {
      if (youtubeApiReady) {
        callback();
      } else {
        youtubeApiReadyCallbacks.push(callback);
      }
    }

// ==================== GEMS PLAYLIST SCANNER - PHASE 1 ====================

let playlistPreviewPlayer = null;
let playlistScanResolve = null;
let playlistScanTimeout = null;
let pendingPlaylistId = null;
let playlistScanCompleted = false;

// Quản lý phiên quét và trạng thái Player.
let playlistScanId = 0;
let playlistPlayerReady = false;
// Quản lý phiên tải thông tin Preview.
let playlistPreviewLoadId = 0;

// Nhận diện Playlist ID từ các dạng URL YouTube phổ biến.
function getYouTubePlaylistId(url) {
  try {
    const parsed = new URL(url);

    const allowedHosts = [
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'music.youtube.com',
      'youtu.be'
    ];

    if (!allowedHosts.includes(parsed.hostname.toLowerCase())) {
      return null;
    }

    return parsed.searchParams.get('list') || null;
  } catch (error) {
    return null;
  }
}

// Kiểm tra lượt quét còn hiệu lực.
function isPlaylistScanActive(scanId) {
  return (
    scanId === playlistScanId &&
    !playlistScanCompleted
  );
}

// Đảm bảo vùng chứa Player tồn tại.
function ensurePlaylistPreviewPlayerElement() {
  let element = document.getElementById('playlistPreviewPlayer');

  if (element && element.tagName === 'DIV') {
    return element;
  }

  const newElement = document.createElement('div');
  newElement.id = 'playlistPreviewPlayer';
  newElement.style.cssText =
    'width:200px;height:200px;min-width:200px;min-height:200px;margin-top:10px;';

  if (element) {
    element.replaceWith(newElement);
  } else {
    const panel = document.getElementById('playlistScanPanel');
    const preview = document.getElementById('playlistVideoPreview');

    panel.insertBefore(newElement, preview);
  }

  return newElement;
}

// Hủy Player của lượt quét trước.
function destroyPlaylistPreviewPlayer() {
  const oldPlayer = playlistPreviewPlayer;

  // Vô hiệu hóa tham chiếu cũ trước khi hủy.
  playlistPreviewPlayer = null;
  playlistPlayerReady = false;

  if (oldPlayer) {
    try {
      oldPlayer.destroy();
    } catch (error) {
      console.warn(
        'Không thể hủy Playlist Preview Player:',
        error
      );
    }
  }

  ensurePlaylistPreviewPlayerElement();
}

// Kết thúc một lượt quét.
function finishPlaylistScan(result, scanId) {
  if (!isPlaylistScanActive(scanId)) return;

  playlistScanCompleted = true;

  if (playlistScanTimeout) {
    clearTimeout(playlistScanTimeout);
    playlistScanTimeout = null;
  }

  const resolve = playlistScanResolve;
  playlistScanResolve = null;

  if (resolve) {
    resolve(result);
  }
}

// Đọc Video ID từ đúng Player của lượt quét hiện tại.
function collectPlaylistVideoIds(scanId, player) {
  if (!isPlaylistScanActive(scanId)) return;
  if (player !== playlistPreviewPlayer) return;

  if (
    !player ||
    typeof player.getPlaylist !== 'function'
  ) {
    return;
  }

  const videoIds = player.getPlaylist() || [];

  if (!videoIds.length) {
    document.getElementById('playlistScanStatus').textContent =
      'Không đọc được video trong Playlist. Playlist có thể riêng tư, không khả dụng hoặc không có video.';

    finishPlaylistScan({
      success: false,
      videoIds: []
    }, scanId);

    return;
  }

  window.__gemsPlaylistVideoIds = videoIds.slice();

  console.log('🎵 GEMS Playlist Scanner - Video IDs:');

  console.table(videoIds.map((id, index) => ({
    order: index + 1,
    videoId: id,
    url: `https://www.youtube.com/watch?v=${id}`
  })));

  document.getElementById('playlistScanStatus').textContent =
    `Đã đọc thành công ${videoIds.length} video ID từ Playlist.`;

  finishPlaylistScan({
    success: true,
    videoIds: videoIds
  }, scanId);
}

// Tạo Player riêng cho từng lượt quét.
function initPlaylistPreviewPlayer(scanId, playlistId) {
  if (!isPlaylistScanActive(scanId)) return;

  if (!window.YT || !window.YT.Player) {
    throw new Error('YouTube IFrame API chưa sẵn sàng.');
  }

  const playerElement = ensurePlaylistPreviewPlayerElement();

  playlistPlayerReady = false;

  const player = new YT.Player(playerElement.id, {
    width: '200',
    height: '200',

    playerVars: {
      autoplay: 0,
      controls: 1,
      rel: 0,
      playsinline: 1
    },

    events: {
      onReady: (event) => {
        if (!isPlaylistScanActive(scanId)) return;
        if (event.target !== playlistPreviewPlayer) return;

        playlistPlayerReady = true;

        // Cue đúng Playlist được truyền vào lượt quét này.
        event.target.cuePlaylist({
          listType: 'playlist',
          list: playlistId,
          index: 0
        });

        console.log(
          '🎵 GEMS Playlist Scanner - Đang cue:',
          playlistId,
          'Scan ID:',
          scanId
        );
      },

      onStateChange: (event) => {
        if (!isPlaylistScanActive(scanId)) return;
        if (event.target !== playlistPreviewPlayer) return;

        if (event.data === YT.PlayerState.CUED) {
          collectPlaylistVideoIds(scanId, event.target);
        }
      },

      onError: (event) => {
        if (!isPlaylistScanActive(scanId)) return;
        if (event.target !== playlistPreviewPlayer) return;

        console.error(
          '❌ GEMS Playlist Scanner - YouTube error:',
          event.data
        );

        document.getElementById('playlistScanStatus').textContent =
          `YouTube không thể đọc Playlist (mã lỗi ${event.data}).`;

        finishPlaylistScan({
          success: false,
          videoIds: [],
          error: event.data
        }, scanId);
      }
    }
  });

  playlistPreviewPlayer = player;
}

// Bắt đầu đọc Playlist.
function scanYouTubePlaylist(playlistId) {
  const panel = document.getElementById('playlistScanPanel');
  const status = document.getElementById('playlistScanStatus');

  // Tạo mã riêng cho lượt quét mới.
  const scanId = ++playlistScanId;

  // Vô hiệu hóa mọi tác vụ tải Preview của Playlist trước.
  playlistPreviewLoadId++;

  // Dọn timeout cũ.
  if (playlistScanTimeout) {
    clearTimeout(playlistScanTimeout);
    playlistScanTimeout = null;
  }

  // Kết thúc Promise cũ nếu còn đang chờ.
  const previousResolve = playlistScanResolve;
  playlistScanResolve = null;

  if (previousResolve) {
    previousResolve({
      success: false,
      videoIds: [],
      error: 'superseded'
    });
  }

  playlistScanCompleted = false;
  pendingPlaylistId = playlistId;

  // Không cho phép sử dụng dữ liệu của Playlist trước.
  window.__gemsPlaylistVideoIds = [];

  // Hủy Player cũ trước khi tạo Player mới.
  destroyPlaylistPreviewPlayer();

  panel.hidden = false;
  // Ẩn HUD YouTube ngay khi bắt đầu gửi link Playlist.
  const playlistHud =
    document.getElementById('playlistPreviewPlayer');

  if (playlistHud) {
    playlistHud.hidden = true;
  }

  status.textContent = 'Đang kết nối YouTube và đọc Playlist...';

  return new Promise((resolve) => {
    playlistScanResolve = resolve;

    playlistScanTimeout = setTimeout(() => {
      if (!isPlaylistScanActive(scanId)) return;

      status.textContent =
        'Quá thời gian chờ đọc Playlist. Vui lòng thử lại.';

      finishPlaylistScan({
        success: false,
        videoIds: [],
        error: 'timeout'
      }, scanId);

    }, 20000);

    whenYouTubeApiReady(() => {
      if (!isPlaylistScanActive(scanId)) return;

      try {
        initPlaylistPreviewPlayer(scanId, playlistId);
      } catch (error) {
        if (!isPlaylistScanActive(scanId)) return;

        console.error(
          '❌ Playlist Scanner init error:',
          error
        );

        status.textContent =
          'Không thể khởi tạo trình đọc Playlist.';

        finishPlaylistScan({
          success: false,
          videoIds: [],
          error: error.message
        }, scanId);
      }
    });
  });
}

// ==================== END GEMS PLAYLIST SCANNER ====================

// ==================== PLAYLIST PREVIEW - PHASE 2 ====================

    let gemsPlaylistPreviewItems = [];

    async function getPlaylistVideoInfo(videoId) {
      const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;

      try {
        const response = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`
        );

        if (!response.ok) {
          throw new Error('Không lấy được thông tin video');
        }

        const data = await response.json();

        return {
          videoId,
          title: data.title || `Video ${videoId}`,
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          url: videoUrl
        };
      } catch (error) {
        console.warn('Không lấy được tiêu đề video:', videoId, error);

        return {
          videoId,
          title: `Video ${videoId}`,
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          url: videoUrl
        };
      }
    }

    function updatePlaylistSelectedCount() {
      const selected = gemsPlaylistPreviewItems.filter(item => item.selected).length;
      const total = gemsPlaylistPreviewItems.length;

      document.getElementById('playlistSelectedCount').textContent =
        `Đã chọn ${selected}/${total} bài`;

      const selectAll = document.getElementById('playlistSelectAll');

      selectAll.checked = total > 0 && selected === total;
      selectAll.indeterminate = selected > 0 && selected < total;
    }

    function renderPlaylistVideoList() {
      const container = document.getElementById('playlistVideoList');
      container.innerHTML = '';

      gemsPlaylistPreviewItems.forEach((item, index) => {
        const row = document.createElement('div');

        row.style.cssText = `
          display:flex;
          align-items:center;
          gap:10px;
          padding:9px;
          border:1px solid var(--border-color, #888);
          border-radius:9px;
          min-width:0;
        `;

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = item.selected;
        checkbox.style.flexShrink = '0';

        checkbox.addEventListener('change', () => {
          item.selected = checkbox.checked;
          updatePlaylistSelectedCount();
        });

        const thumbnail = document.createElement('img');
        thumbnail.src = item.thumbnail;
        thumbnail.alt = '';
        thumbnail.loading = 'lazy';
        thumbnail.style.cssText = `
          width:105px;
          aspect-ratio:16/9;
          object-fit:cover;
          border-radius:6px;
          flex-shrink:0;
        `;

        const title = document.createElement('div');
        title.textContent = `${index + 1}. ${item.title}`;
        title.style.cssText = `
          flex:1;
          min-width:0;
          font-size:13px;
          line-height:1.4;
          overflow-wrap:anywhere;
        `;

        row.append(checkbox, thumbnail, title);
        container.appendChild(row);
      });

      updatePlaylistSelectedCount();
    }

    async function loadPlaylistPreview(videoIds) {
      // Ghi nhận phiên tải Preview hiện tại.
      const previewLoadId = ++playlistPreviewLoadId;
      const panel = document.getElementById('playlistVideoPreview');
      const status = document.getElementById('playlistScanStatus');

      // Phase 4B.2: Reset dữ liệu Playlist cũ

      // Xóa trạng thái xử lý Playlist trước
      window.__gemsSelectedPlaylistItems = [];
      window.__gemsPlaylistPhase3SourceKey = null;
      window.__gemsPlaylistPhase3Pending = [];
      window.__gemsPlaylistPhase3Report = null;

      // Ẩn bảng kết quả cũ
      const resultPanel =
        document.getElementById('playlistResultPanel');

      if (resultPanel) {
        resultPanel.hidden = true;
      }

      // Phase 4C.6: Khôi phục hai nút khi mở Playlist mới
      const confirmButton =
        document.getElementById('playlistPreviewContinue');

      if (confirmButton) {
        confirmButton.disabled = false;
        confirmButton.textContent = 'Tiếp tục';

        // Hiển thị lại vùng chứa hai nút
        if (confirmButton.parentElement) {
          confirmButton.parentElement.style.display = 'flex';
        }
      }

      // Reset tiến trình và thống kê
      const resetElements = {
        playlistResultTotal: '0/0 bài',
        playlistProgressLabel: 'Đang chờ xử lý',
        playlistProgressPercent: '0%',
        playlistResultSuccess: '0',
        playlistResultDuplicate: '0',
        playlistResultBlacklist: '0',
        playlistResultFailed: '0'
      };

      Object.entries(resetElements).forEach(([id, value]) => {
        const element = document.getElementById(id);
        if (element) element.textContent = value;
      });

      const progressBar =
        document.getElementById('playlistProgressBar');

      if (progressBar) {
        progressBar.style.width = '0%';
      }

      panel.hidden = false;

      gemsPlaylistPreviewItems = [];

      status.textContent =
        `Đang lấy thông tin ${videoIds.length} video...`;

      // Chia thành từng nhóm 5 video để tránh gửi quá nhiều request cùng lúc.
      for (let i = 0; i < videoIds.length; i += 5) {
        const batch = videoIds.slice(i, i + 5);

        const results = await Promise.all(
          batch.map(videoId => getPlaylistVideoInfo(videoId))
        );

        // Nếu đã đóng Scanner hoặc có Playlist mới,
        // không cho phép kết quả cũ cập nhật giao diện.
        if (previewLoadId !== playlistPreviewLoadId || panel.hidden) {
          return;
        }

        gemsPlaylistPreviewItems.push(
          ...results.map(item => ({
            ...item,
            selected: true
          }))
        );

        renderPlaylistVideoList();

        status.textContent =
          `Đã tải thông tin ${gemsPlaylistPreviewItems.length}/${videoIds.length} video`;
      }

      // Chỉ phiên Preview còn hiệu lực mới được cập nhật trạng thái cuối.
      if (previewLoadId !== playlistPreviewLoadId || panel.hidden) {
        return;
      }

      status.textContent =
        `Playlist có ${gemsPlaylistPreviewItems.length} video. Hãy chọn những bài hát muốn thêm.`;
    }

    // Chọn tất cả / bỏ chọn tất cả
    document.getElementById('playlistSelectAll')
      .addEventListener('change', function () {
        gemsPlaylistPreviewItems.forEach(item => {
          item.selected = this.checked;
        });

        renderPlaylistVideoList();
      });

    // Hủy xem trước và dọn dẹp toàn bộ phiên Scanner.
    document.getElementById('playlistPreviewCancel')
      .addEventListener('click', function () {

        // 1. Vô hiệu hóa lượt quét hiện tại trước tiên.
        // Callback cũ sẽ không còn quyền cập nhật giao diện.
        playlistScanId++;
        playlistScanCompleted = true;
        playlistPreviewLoadId++;

        // 2. Hủy timeout đang chờ.
        if (playlistScanTimeout) {
          clearTimeout(playlistScanTimeout);
          playlistScanTimeout = null;
        }

        // 3. Kết thúc Promise nếu lượt quét vẫn đang chờ.
        const previousResolve = playlistScanResolve;
        playlistScanResolve = null;

        if (previousResolve) {
          previousResolve({
            success: false,
            videoIds: [],
            error: 'cancelled'
          });
        }

        // 4. Xóa Playlist ID đang chờ.
        pendingPlaylistId = null;

        // 5. Hủy Player hiện tại.
        destroyPlaylistPreviewPlayer();

        // 6. Xóa dữ liệu Preview.
        gemsPlaylistPreviewItems = [];

        // 7. Xóa dữ liệu tạm của Phase 3.
        window.__gemsSelectedPlaylistItems = [];
        window.__gemsPlaylistPhase3SourceKey = null;
        window.__gemsPlaylistPhase3Pending = [];
        window.__gemsPlaylistPhase3Report = null;

        // 8. Xóa danh sách Video ID đã quét.
        window.__gemsPlaylistVideoIds = [];

        // 9. Đóng toàn bộ giao diện Playlist.
        document.getElementById('playlistVideoPreview').hidden = true;
        document.getElementById('playlistScanPanel').hidden = true;

        const resultPanel =
          document.getElementById('playlistResultPanel');

        if (resultPanel) {
          resultPanel.hidden = true;
        }

        // 10. Khôi phục nút Tiếp tục.
        const confirmButton =
          document.getElementById('playlistPreviewContinue');

        if (confirmButton) {
          confirmButton.disabled = false;
          confirmButton.textContent = 'Tiếp tục';

          if (confirmButton.parentElement) {
            confirmButton.parentElement.style.display = 'flex';
          }
        }

        console.log(
          '🧹 GEMS Playlist Scanner: Đã đóng và dọn dẹp phiên quét.'
        );

      });

    
// ======================================================
// GEMS PLAYLIST - PHASE 3A
// Gửi bài hát theo lô qua /api/submit-batch (giảm request & tránh chạm Rate Limit)
// ======================================================
const PLAYLIST_SUBMIT_BATCH_SIZE = 10;

document.getElementById('playlistPreviewContinue')
  .addEventListener('click', async function () {

    const selectedItems = gemsPlaylistPreviewItems.filter(
      item => item.selected
    );

    if (selectedItems.length === 0) {
      await gemsAlert('Bạn chưa chọn bài hát nào.');
      return;
    }

    const status = document.getElementById('playlistScanStatus');
    const confirmButton = document.getElementById('playlistPreviewContinue');
    const cancelButton = document.getElementById('playlistPreviewCancel');

    // Nhận diện danh sách hiện tại để hỗ trợ gửi lại những bài lỗi.
    const sourceKey = selectedItems
      .map(item => item.videoId)
      .join(',');

    if (window.__gemsPlaylistPhase3SourceKey !== sourceKey) {
      window.__gemsPlaylistPhase3SourceKey = sourceKey;
      window.__gemsPlaylistPhase3Pending = selectedItems.map(item => ({
        ...item
      }));
    }

    const pendingItems = window.__gemsPlaylistPhase3Pending || [];

    if (pendingItems.length === 0) {
      await gemsAlert('Danh sách này đã được xử lý hoàn tất.');
      return;
    }

    if (!telegramInitData) {
      await gemsAlert(
        'Chưa nhận được dữ liệu xác thực Telegram. ' +
        'Vui lòng tải lại Mini App.'
      );
      return;
    }

    // Ẩn hai nút sau khi bắt đầu xử lý Playlist
    confirmButton.parentElement.style.display = 'none';

    const originalButtonText = confirmButton.textContent;
    confirmButton.textContent = 'Đang gửi...';

    const report = {
      total: pendingItems.length,
      success: 0,
      duplicate: 0,
      blacklist: 0,
      failed: 0
    };

    const remainingItems = [];

    // Phase 4A.2: Kết nối bảng kết quả
    const resultPanel = document.getElementById('playlistResultPanel');
    const resultTotal = document.getElementById('playlistResultTotal');

    const progressLabel = document.getElementById('playlistProgressLabel');
    const progressPercent = document.getElementById('playlistProgressPercent');
    const progressBar = document.getElementById('playlistProgressBar');

    const resultSuccess = document.getElementById('playlistResultSuccess');
    const resultDuplicate = document.getElementById('playlistResultDuplicate');
    const resultBlacklist = document.getElementById('playlistResultBlacklist');
    const resultFailed = document.getElementById('playlistResultFailed');

    // Hiển thị bảng kết quả khi bắt đầu gửi.
    if (resultPanel) resultPanel.hidden = false;

    // Đặt lại giao diện cho lượt gửi hiện tại.
    if (resultTotal) resultTotal.textContent = `0/${report.total} bài`;

    if (progressLabel) progressLabel.textContent = 'Đang chuẩn bị...';
    if (progressPercent) progressPercent.textContent = '0%';
    if (progressBar) progressBar.style.width = '0%';

    if (resultSuccess) resultSuccess.textContent = '0';
    if (resultDuplicate) resultDuplicate.textContent = '0';
    if (resultBlacklist) resultBlacklist.textContent = '0';
    if (resultFailed) resultFailed.textContent = '0';

    try {

      for (let start = 0; start < pendingItems.length; start += PLAYLIST_SUBMIT_BATCH_SIZE) {

        const batch = pendingItems.slice(start, start + PLAYLIST_SUBMIT_BATCH_SIZE);
        const rangeStart = start + 1;
        const rangeEnd = start + batch.length;

        status.textContent = batch.length === 1
          ? `Đang gửi bài ${rangeStart}/${pendingItems.length}: ${batch[0].title}`
          : `Đang gửi bài ${rangeStart}–${rangeEnd}/${pendingItems.length}...`;

        if (progressLabel) {
          progressLabel.textContent = batch.length === 1
            ? `Đang xử lý bài ${rangeStart}/${report.total}`
            : `Đang xử lý bài ${rangeStart}–${rangeEnd}/${report.total}`;
        }

        try {

          const response = await fetch('/api/submit-batch', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              items: batch.map(item => ({
                url: item.url,
                title: item.title
              })),
              initData: telegramInitData
            })
          });

          const data = await response.json().catch(() => ({}));

          if (response.ok && data.success === true && Array.isArray(data.results)) {

            batch.forEach((item, batchIndex) => {
              const itemResult = data.results[batchIndex] || {};
              const itemStatus = String(itemResult.status || '');
              const message = String(itemResult.message || '');

              if (itemStatus === 'success') {
                report.success++;
              } else if (
                itemStatus === 'duplicate' ||
                /đã tồn tại|trùng lặp|đã có trong danh sách/i.test(message)
              ) {
                report.duplicate++;
              } else if (
                itemStatus === 'blacklist' ||
                /blacklist|gỡ chặn|admin chặn/i.test(message)
              ) {
                report.blacklist++;
              } else {
                report.failed++;
                remainingItems.push(item);

                console.warn(
                  '[GEMS Playlist] Không gửi được:',
                  item.videoId,
                  message
                );
              }
            });

          } else {

            const batchMessage = String(data.message || `HTTP ${response.status}`);

            batch.forEach(item => {
              report.failed++;
              remainingItems.push(item);
            });

            console.warn(
              '[GEMS Playlist] Không gửi được lô bài hát:',
              `${rangeStart}-${rangeEnd}`,
              batchMessage
            );
          }

        } catch (error) {

          batch.forEach(item => {
            report.failed++;
            remainingItems.push(item);
          });

          console.error(
            '[GEMS Playlist] Lỗi gửi lô video:',
            `${rangeStart}-${rangeEnd}`,
            error
          );
        }

        // Phase 4A.2: Cập nhật bảng thống kê và tiến trình sau mỗi lô
        const processed = rangeEnd;
        const percent = Math.round(
          (processed / report.total) * 100
        );

        if (resultTotal) {
          resultTotal.textContent =
            `${processed}/${report.total} bài`;
        }

        if (progressPercent) {
          progressPercent.textContent = `${percent}%`;
        }

        if (progressBar) {
          progressBar.style.width = `${percent}%`;
        }

        if (progressLabel) {
          progressLabel.textContent =
            processed === report.total
              ? 'Đã xử lý xong'
              : `Đã xử lý ${processed}/${report.total} bài`;
        }

        if (resultSuccess) {
          resultSuccess.textContent = report.success;
        }

        if (resultDuplicate) {
          resultDuplicate.textContent = report.duplicate;
        }

        if (resultBlacklist) {
          resultBlacklist.textContent = report.blacklist;
        }

        if (resultFailed) {
          resultFailed.textContent = report.failed;
        }

        // Cập nhật tiến độ sau mỗi lô.
        status.textContent =
          `Đã xử lý ${processed}/${pendingItems.length} bài | ` +
          `Thành công: ${report.success} | ` +
          `Trùng: ${report.duplicate} | ` +
          `Blacklist: ${report.blacklist} | ` +
          `Lỗi: ${report.failed}`;
      }

    } finally {

      // Chỉ giữ lại những bài thực sự chưa gửi được.
      window.__gemsPlaylistPhase3Pending = remainingItems;

      confirmButton.disabled = false;
      cancelButton.disabled = false;

      if (remainingItems.length > 0) {

        confirmButton.textContent =
          `Thử gửi lại ${remainingItems.length} bài lỗi`;

      } else {

        confirmButton.textContent = 'Đã hoàn tất';
        confirmButton.disabled = true;
      }
    }

    window.__gemsPlaylistPhase3Report = report;

    status.textContent =
      `Hoàn tất xử lý ${report.total} bài hát.`;

  });

    // Phase 4B.3: Đóng toàn bộ Playlist và dọn dữ liệu tạm
    document.getElementById('playlistResultClose')
    .addEventListener('click', function () {

      const cancelButton =
        document.getElementById('playlistPreviewCancel');

      if (cancelButton) {
        cancelButton.click();
      }

    });

    // ==================== YOUTUBE PLAYER API ====================
    let pendingPlayerSong = null;
    let pendingPlayerSound = false;
    let pendingPlayerPlayback = null;
    let youtubePlayerReady = false;

    function initYouTubePlayer() {
      if (youtubeApiPlayer) return;
      if (!window.YT || !window.YT.Player) return;

      youtubeApiReady = true;
      youtubeApiPlayer = new YT.Player('ytPlayer', {
        playerVars: {
          autoplay: 0,
          controls: 1,
          rel: 0,
          playsinline: 1,
          enablejsapi: 1,
          origin: window.location.origin
        },
        events: {
          onReady: (event) => {
            youtubePlayerReady = true;
            console.log('🎬 YouTube Player đã sẵn sàng');
            // Phase Volume Sync Fix: Player mới luôn nhận global volume mới nhất.
            pendingServerVolumeState = null;
            applyGlobalVolumeToPlayer(true);
            updateAudioControls();

            if (pendingPlayerSong) {
              const song = pendingPlayerSong;
              const sound = pendingPlayerSound;
              const playback = pendingPlayerPlayback;
              pendingPlayerSong = null;
              pendingPlayerSound = false;
              pendingPlayerPlayback = null;
              loadSongIntoPlayer(song, sound, playback);
            }
          },
          onStateChange: onYouTubePlayerStateChange,
          onAutoplayBlocked: () => {
            iosAutoPlayDiagnostic.record('youtube_autoplay_blocked');
            iosAutoPlayDiagnostic.blocked = true;
            console.warn('⚠️ YouTube chặn autoplay/playback tự động trên thiết bị này.');
            if (!autoplayBlockedNoticeShown) {
              autoplayBlockedNoticeShown = true;
              audioNotice.textContent = '▶️ Thiết bị yêu cầu bạn bấm Play YouTube một lần để cho phép phát nhạc.';
              audioNotice.className = 'audio-notice muted';
            }
          },
          onError: (event) => {
            const errorCode = Number(event.data);
            console.warn('⚠️ YouTube Player error:', errorCode);

            // Error 153 = request YouTube không có HTTP Referer hoặc client identity tương đương.
            // server.js đã sửa Referrer-Policy; đoạn này là fallback chẩn đoán rõ ràng
            // nếu reverse proxy/CDN hoặc một WebView khác ghi đè header.
            if (errorCode === 153) {
              autoplayBlockedNoticeShown = false;
              audioNotice.textContent = '⚠️ YouTube không nhận được thông tin nguồn phát (lỗi 153). Hãy tải lại Mini App; nếu vẫn lỗi, kiểm tra Referrer-Policy trên server/proxy.';
              audioNotice.className = 'audio-notice muted';
            }
          }
        }
      });
    }

    // API có thể đã tải trước khi callback được đăng ký.
    function ensureYouTubePlayerReady() {
      if (window.YT && window.YT.Player) {
        if (!youtubeApiReady) flushYouTubeApiCallbacks();
        initYouTubePlayer();
        return true;
      }
      return false;
    }

    ensureYouTubePlayerReady();
    whenYouTubeApiReady(initYouTubePlayer);

    window.addEventListener('load', () => {
      ensureYouTubePlayerReady();
    });

    const youtubeReadyPoll = setInterval(() => {
      if (ensureYouTubePlayerReady()) {
        clearInterval(youtubeReadyPoll);
      }
    }, 100);

    // ==================== CÁ NHÂN HÓA ÂM THANH ====================
    // null = chưa từng chọn, true = luôn bật, false = luôn mute.
    // Mute/unmute vẫn là thiết lập riêng của từng thiết bị; volume là global.
    let savedAudioPreference = null;
    // Phase 6D.1: volume chung do server làm nguồn sự thật.
    // Phase 6D.2: theo dõi giá trị đã áp dụng thực tế vào YouTube Player
    // để tránh setVolume() lặp lại không cần thiết khi stateUpdate và
    // volumeState cùng được nhận.
    let globalVolume = 70;
    let lastAppliedGlobalVolume = null;
    let lastGlobalVolumeVersion = -1;
    let pendingServerVolumeState = null;
    let lastAudioMorphIcon = null;

    try {
      const storedPreference = localStorage.getItem(MUSIC_PREF_KEY);
      if (storedPreference === 'true') savedAudioPreference = true;
      if (storedPreference === 'false') savedAudioPreference = false;
    } catch (error) {
      console.warn('⚠️ Không đọc được thiết lập âm thanh:', error);
    }

    function saveAudioPreference(value) {
      savedAudioPreference = value;
      try {
        localStorage.setItem(MUSIC_PREF_KEY, String(value));
      } catch (error) { }
      updateAudioControls();
    }

    function applyGlobalVolumeToPlayer(force = false) {
      if (!youtubeApiPlayer || !youtubePlayerReady) return;

      try {
        let playerActualVolume = null;
        if (typeof youtubeApiPlayer.getVolume === 'function') {
          const readVol = Number(youtubeApiPlayer.getVolume());
          if (Number.isFinite(readVol)) playerActualVolume = Math.round(readVol);
        }

        if (
          force ||
          lastAppliedGlobalVolume !== globalVolume ||
          (playerActualVolume !== null && playerActualVolume !== globalVolume)
        ) {
          youtubeApiPlayer.setVolume(globalVolume);
          lastAppliedGlobalVolume = globalVolume;
        }

        // Mute là trạng thái riêng của từng thiết bị. Chỉ khi global volume
        // bằng 0 thì player bắt buộc không có tiếng. Khi user đã chọn Bật
        // nhạc, global volume mới được áp dụng nhưng không làm mất preference.
        if (savedAudioPreference === false || globalVolume === 0) {
          youtubeApiPlayer.mute();
        } else if (savedAudioPreference === true) {
          youtubeApiPlayer.unMute();
        }
      } catch (error) {
        console.warn('⚠️ Không thể áp dụng global volume:', error);
      }
    }

    // Phase Volume Sync Fix v2: server-authoritative global volume, không bao giờ kẹt khóa.
    let volumeUserInteracting = false;
    let volumeInteractionWatchdog = null;

    function clearVolumeInteractionWatchdog() {
      if (volumeInteractionWatchdog) {
        clearTimeout(volumeInteractionWatchdog);
        volumeInteractionWatchdog = null;
      }
    }

    function armVolumeInteractionWatchdog() {
      clearVolumeInteractionWatchdog();
      // Tự động nhả khóa sau 1.2s nếu người dùng chỉ chạm nhẹ vào thanh kéo mà không kéo
      // hoặc thả chuột/ngón tay bên ngoài cửa sổ WebView khiến event change không bắn.
      volumeInteractionWatchdog = setTimeout(() => {
        if (volumeUserInteracting) {
          releaseVolumeInteractionLock();
        }
      }, 1200);
    }

    function parseIncomingServerVolume(value, version = null) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return null;

      const normalized = Math.max(0, Math.min(100, Math.round(numeric)));
      const parsedVersion = Number(version);
      const hasVersion = Number.isFinite(parsedVersion);

      if (hasVersion && parsedVersion < lastGlobalVolumeVersion) return null;
      return {
        volume: normalized,
        version: hasVersion ? parsedVersion : null
      };
    }

    function setGlobalVolumeFromServer(value, version = null) {
      const incoming = parseIncomingServerVolume(value, version);
      if (!incoming) return;

      if (incoming.version !== null) {
        lastGlobalVolumeVersion = incoming.version;
      }

      if (volumeUserInteracting) {
        // Không ghi đè globalVolume đang kéo trên tay Admin, chỉ lưu tạm gói mới nhất của server.
        pendingServerVolumeState = incoming;
        return;
      }

      pendingServerVolumeState = null;
      globalVolume = incoming.volume;
      updateAudioControls();
      updateVolumeAccess();
      applyGlobalVolumeToPlayer(true);
    }

    function sendGlobalVolume(value) {
      if (window.isAdmin !== true || !socket.connected) return;
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return;
      socket.emit('volumeChange', {
        volume: Math.max(0, Math.min(100, Math.round(numeric)))
      });
    }

    function sendYouTubeCommand(func, args = []) {
      if (!youtubeApiPlayer || !youtubePlayerReady) return;

      try {
        if (func === 'setVolume') {
          youtubeApiPlayer.setVolume(Number(args[0]) || 0);
        } else if (func === 'mute') {
          youtubeApiPlayer.mute();
        } else if (func === 'unMute') {
          youtubeApiPlayer.unMute();
        } else if (func === 'playVideo') {
          youtubeApiPlayer.playVideo();
        } else if (func === 'pauseVideo') {
          youtubeApiPlayer.pauseVideo();
        } else if (func === 'stopVideo') {
          youtubeApiPlayer.stopVideo();
        }
      } catch (error) {
        console.warn(`⚠️ Không gửi được lệnh YouTube ${func}:`, error);
      }
    }

      function updateAudioControls() {
        const muted = savedAudioPreference === false || globalVolume === 0;
        
        // Morphicons: Chỉ gọi morphTo khi nhóm icon thực sự thay đổi để không gây nghẽn SVG khi kéo volume
        const targetIcon = muted ? VolumeX : (globalVolume < 50 ? Volume1 : Volume2);
        if (audioMorph && lastAudioMorphIcon !== targetIcon) {
          lastAudioMorphIcon = targetIcon;
          audioMorph.morphTo(targetIcon, 'snappy');
        }

        const actionLabel = muted ? 'Bật nhạc' : 'Tắt nhạc';
        if (btnAudioToggle.getAttribute('aria-label') !== actionLabel) {
          btnAudioToggle.setAttribute('aria-label', actionLabel);
          btnAudioToggle.title = actionLabel;
        }
        btnAudioToggle.classList.toggle('enabled', !muted);
        const volStr = String(globalVolume);
        if (!volumeUserInteracting && volumeSlider.value !== volStr) {
          volumeSlider.value = volStr;
        } else if (volumeUserInteracting && volumeSlider.value !== volStr) {
          volumeSlider.value = volStr;
        }
        if (volumeValue.textContent !== volStr) {
          volumeValue.textContent = volStr;
        }
        updateVolumeSliderTrack();
      }

    function updateVolumeAccess() {
      if (!volumeSlider) return;

      const canChangeVolume = window.isAdmin === true;
      volumeSlider.disabled = !canChangeVolume;
      volumeSlider.setAttribute('aria-disabled', canChangeVolume ? 'false' : 'true');
      volumeSlider.tabIndex = canChangeVolume ? 0 : -1;
      volumeSlider.style.cursor = canChangeVolume ? 'pointer' : 'default';
      volumeSlider.title = canChangeVolume
        ? 'Điều chỉnh âm lượng chung cho tất cả thiết bị'
        : 'Chỉ Admin được điều chỉnh âm lượng chung';
    }

    function applyAudioSettings(playAfterUnmute = false) {
      if (!youtubeApiPlayer || !youtubePlayerReady) return;

      applyGlobalVolumeToPlayer(true);

      if (savedAudioPreference === false || globalVolume === 0) {
        youtubeApiPlayer.mute();
      } else {
        youtubeApiPlayer.unMute();
        if (playAfterUnmute) {
          youtubeApiPlayer.playVideo();
        }
      }

      updateAudioControls();
    }

    let playbackSyncButtonTimer = null;
    // Manual-only timeline sync: chỉ seek khi người dùng bấm nút cập nhật.
    let manualPlaybackSyncPending = false;

    function requestManualPlaybackSync() {
      if (!btnPlaybackSync) return;
      if (!socket.connected) {
        audioNotice.textContent = '⚠️ Chưa kết nối máy chủ — không thể cập nhật timeline';
        audioNotice.className = 'audio-notice muted';
        return;
      }

      btnPlaybackSync.classList.add('syncing');
      clearTimeout(playbackSyncButtonTimer);
      playbackSyncButtonTimer = setTimeout(() => {
        btnPlaybackSync.classList.remove('syncing');
      }, 700);

      // Chỉ yêu cầu server trả playback state mới nhất.
      // Không tạo ra thay đổi playback và không ảnh hưởng user khác.
      // Response này được đánh dấu là manual để được phép seekTo() đúng một lần.
      manualPlaybackSyncPending = true;
      socket.emit('requestPlaybackSync');
    }

    btnPlaybackSync?.addEventListener('click', requestManualPlaybackSync);

    btnAudioToggle.addEventListener('click', () => {
      const globallyMuted = globalVolume === 0;
      const locallyMuted = savedAudioPreference === false;

      if (globallyMuted) {
        audioNotice.textContent = '🔇 Âm lượng chung đang ở 0% — chỉ Admin có thể tăng';
        audioNotice.className = 'audio-notice muted';
        updateAudioControls();
        return;
      }

      if (locallyMuted) {
        saveAudioPreference(true);
        applyAudioSettings(true);
        audioNotice.textContent = '🔊 Âm thanh: Đang Bật';
        audioNotice.className = 'audio-notice unmuted';
      } else {
        saveAudioPreference(false);
        applyAudioSettings(false);
        audioNotice.textContent = '🔇 Âm thanh: Đã Tắt';
        audioNotice.className = 'audio-notice muted';
      }
    });

    // Phase 6D.1 + Multi-Device Sync Fix: chỉ Admin được thay đổi global volume.
    // Đảm bảo khóa tương tác luôn được giải phóng dù chỉ chạm nhẹ không kéo hoặc thả tay ngoài cửa sổ.
    let volumeEmitTimer = null;
    let pendingGlobalVolume = null;
    let volumeChangedDuringDrag = false;

    function releaseVolumeInteractionLock({ sendFinal = false } = {}) {
      clearVolumeInteractionWatchdog();
      if (!volumeUserInteracting) return;

      if (sendFinal && window.isAdmin === true && volumeChangedDuringDrag) {
        const value = Math.max(0, Math.min(100, Math.round(Number(volumeSlider.value) || 0)));
        globalVolume = value;
        pendingGlobalVolume = null;
        clearTimeout(volumeEmitTimer);
        volumeEmitTimer = null;
        applyGlobalVolumeToPlayer(true);
        sendGlobalVolume(value);
        updateAudioControls();
      } else {
        clearTimeout(volumeEmitTimer);
        volumeEmitTimer = null;
        pendingGlobalVolume = null;
      }

      const hadLocalEdit = volumeChangedDuringDrag;
      volumeChangedDuringDrag = false;
      volumeUserInteracting = false;

      // Nếu người dùng chỉ chạm nhẹ mà không kéo (hadLocalEdit === false),
      // hoặc trong lúc kéo có Admin khác gửi state mới hơn, áp dụng lại ngay state của server.
      if (pendingServerVolumeState) {
        const serverState = pendingServerVolumeState;
        pendingServerVolumeState = null;
        if (!hadLocalEdit || serverState.volume !== globalVolume) {
          globalVolume = serverState.volume;
          updateAudioControls();
          updateVolumeAccess();
          applyGlobalVolumeToPlayer(true);
        }
      }
    }

    volumeSlider.addEventListener('pointerdown', () => {
      if (window.isAdmin === true) {
        volumeUserInteracting = true;
        volumeChangedDuringDrag = false;
        armVolumeInteractionWatchdog();
      }
    });

    volumeSlider.addEventListener('touchstart', () => {
      if (window.isAdmin === true) {
        volumeUserInteracting = true;
        volumeChangedDuringDrag = false;
        armVolumeInteractionWatchdog();
      }
    }, { passive: true });

    volumeSlider.addEventListener('input', () => {
      if (window.isAdmin !== true) {
        updateVolumeAccess();
        return;
      }

      volumeUserInteracting = true;
      volumeChangedDuringDrag = true;
      armVolumeInteractionWatchdog();

      const value = Math.max(0, Math.min(100, Math.round(Number(volumeSlider.value) || 0)));
      globalVolume = value;
      pendingGlobalVolume = value;

      // Cập nhật local ngay lập tức, không chờ server round-trip.
      updateAudioControls();
      applyGlobalVolumeToPlayer();

      // Throttle 60ms để các thiết bị khác nhận mượt theo thời gian thực khi đang kéo.
      if (volumeEmitTimer === null) {
        sendGlobalVolume(value);
        pendingGlobalVolume = null;
        volumeEmitTimer = setTimeout(() => {
          volumeEmitTimer = null;
          if (pendingGlobalVolume != null) {
            sendGlobalVolume(pendingGlobalVolume);
            pendingGlobalVolume = null;
          }
        }, 60);
      }
    });

    volumeSlider.addEventListener('change', () => {
      if (window.isAdmin !== true) {
        updateVolumeAccess();
        return;
      }
      volumeChangedDuringDrag = true;
      releaseVolumeInteractionLock({ sendFinal: true });
    });

    volumeSlider.addEventListener('pointerup', () => {
      releaseVolumeInteractionLock({ sendFinal: true });
    });

    volumeSlider.addEventListener('touchend', () => {
      releaseVolumeInteractionLock({ sendFinal: true });
    }, { passive: true });

    volumeSlider.addEventListener('pointercancel', () => {
      releaseVolumeInteractionLock({ sendFinal: true });
    });

    window.addEventListener('pointerup', () => {
      if (volumeUserInteracting) {
        releaseVolumeInteractionLock({ sendFinal: true });
      }
    }, { passive: true });

    window.addEventListener('touchend', () => {
      if (volumeUserInteracting) {
        releaseVolumeInteractionLock({ sendFinal: true });
      }
    }, { passive: true });

    window.addEventListener('blur', () => {
      if (volumeUserInteracting) {
        releaseVolumeInteractionLock({ sendFinal: true });
      }
    });

    socket.on('volumeState', (data) => {
      setGlobalVolumeFromServer(data?.volume, data?.version);
    });

    updateAudioControls();
    updateVolumeAccess();

    function getEffectiveSound(shouldPlaySound) {
      return savedAudioPreference === null
        ? shouldPlaySound
        : savedAudioPreference;
    }

    function updateAudioNotice(effectiveSound) {
      if (effectiveSound) {
        audioNotice.textContent = '🔊 Âm thanh: Đang Bật';
        audioNotice.className = 'audio-notice unmuted';
      } else {
        audioNotice.textContent = savedAudioPreference === false
          ? '🔇 Âm thanh: Đã Tắt'
          : '🔇 Âm thanh: Tắt (Bấm 🔇 để nghe)';
        audioNotice.className = 'audio-notice muted';
      }
    }

    function formatPlaybackTime(seconds) {
      const value = Math.max(0, Math.floor(Number(seconds) || 0));
      const hours = Math.floor(value / 3600);
      const minutes = Math.floor((value % 3600) / 60);
      const secs = value % 60;

      if (hours > 0) {
        return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      }
      return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }

    function updatePlaybackControlUI() {
      if (!btnPlaybackControl) return;

      const isAdmin = window.isAdmin === true;
      btnPlaybackControl.classList.toggle('admin-only', !isAdmin);

      const status = currentPlayback?.status;
      const canControl = isAdmin &&
        currentPlayback?.songId != null &&
        (status === 'playing' || status === 'paused');

      btnPlaybackControl.disabled = !canControl;

      if (status === 'paused') {
        // Morphicons: Chuyển sang nút Play
        if (playMorph) playMorph.morphTo(Play, 'snappy');
        btnPlaybackControl.setAttribute('aria-label', 'Tiếp tục phát');
        btnPlaybackControl.setAttribute('title', 'Tiếp tục phát');
      } else {
        // Morphicons: Chuyển sang nút Pause
        if (playMorph) playMorph.morphTo(Pause, 'snappy');
        btnPlaybackControl.setAttribute('aria-label', 'Tạm dừng');
        btnPlaybackControl.setAttribute('title', 'Tạm dừng');
      }
    }

    function sendPlaybackControl(action) {
      if (window.isAdmin !== true) return;
      if (!socket.connected || !currentPlayback || currentPlayback.songId == null) return;

      const status = currentPlayback.status;
      if (action === 'pause' && status !== 'playing') return;
      if (action === 'play' && status !== 'paused') return;

      const payload = {
        action,
        songId: currentPlayback.songId,
        version: currentPlayback.version
      };

      // Resume phải gọi playVideo() trực tiếp trong user gesture để giảm
      // nguy cơ YouTube Mobile/WebView chặn autoplay. Server vẫn là nguồn
      // sự thật và sẽ broadcast playbackState authoritative ngay sau đó.
      if (action === 'play' && youtubeApiPlayer && youtubePlayerReady) {
        try {
          youtubeApiPlayer.seekTo(
            Math.max(0, Number(currentPlayback.position) || 0),
            true
          );
          youtubeApiPlayer.playVideo();
        } catch (error) {
          console.warn('⚠️ Không thể Resume YouTube từ user gesture:', error);
        }
      }

      socket.emit('playbackControl', payload);
    }

    btnPlaybackControl?.addEventListener('click', () => {
      if (window.isAdmin !== true || !currentPlayback) return;

      if (currentPlayback.status === 'playing') {
        if (youtubeApiPlayer && youtubePlayerReady) {
          try { youtubeApiPlayer.pauseVideo(); } catch (error) {}
        }
        sendPlaybackControl('pause');
      } else if (currentPlayback.status === 'paused') {
        sendPlaybackControl('play');
      }
    });

    function updatePlaybackTimelineAccess() {
      if (!playbackTimeline) return;

      // Chỉ Admin được phép tương tác/seek. User thường vẫn nhìn thấy
      // timeline và vị trí hiện tại nhưng không thể kéo hoặc nhấn vào slider.
      const canSeek = window.isAdmin === true &&
        playbackDurationSec > 0 &&
        currentSongId != null &&
        ['playing', 'paused'].includes(currentPlayback?.status);

      playbackTimeline.disabled = !canSeek;
      playbackTimeline.setAttribute('aria-disabled', canSeek ? 'false' : 'true');
      playbackTimeline.tabIndex = canSeek ? 0 : -1;
      playbackTimeline.style.cursor = canSeek ? 'pointer' : 'default';
    }

    function setPlaybackTimelineDuration(duration) {
      const value = Math.max(0, Number(duration) || 0);
      playbackDurationSec = value;

      if (playbackDuration) {
        playbackDuration.textContent = formatPlaybackTime(value);
      }
      if (playbackTimeline) {
        playbackTimeline.max = String(value);
        updatePlaybackTimelineAccess();
      }
    }

    function updateServerClockOffset(playback) {
      const serverNow = Number(playback?.serverNow);
      if (!Number.isFinite(serverNow)) return;

      const measuredOffset = serverNow - Date.now();

      // Làm mượt nhẹ để tránh vị trí nhảy do network jitter.
      if (!Number.isFinite(serverClockOffsetMs)) {
        serverClockOffsetMs = measuredOffset;
      } else {
        serverClockOffsetMs = (serverClockOffsetMs * 0.8) + (measuredOffset * 0.2);
      }
    }

    function getAuthoritativeNowMs() {
      return Date.now() + (Number.isFinite(serverClockOffsetMs) ? serverClockOffsetMs : 0);
    }

    function getLocalPlaybackPosition() {
      if (!currentPlayback) return 0;

      if (currentPlayback.status === 'playing') {
        return getPlaybackTargetPosition(currentPlayback);
      }

      return Math.max(0, Number(currentPlayback.position) || 0);
    }

    let lastRenderedTimelineTimeText = '';
    let lastRenderedTimelineProgressText = '';

    function updatePlaybackTimelineUi() {
      if (!playbackTimeline || !playbackCurrentTime) return;
      if (document.hidden && !playbackTimelineDragging) return;

      const pendingPosition = playbackTimelineSeekPending
        ? Number(playbackTimelinePendingPosition)
        : NaN;
      const position = Math.max(0, Number(
        playbackTimelineDragging
          ? playbackTimeline.value
          : Number.isFinite(pendingPosition)
            ? pendingPosition
            : getLocalPlaybackPosition()
      ) || 0);

      const max = Math.max(0, Number(playbackDurationSec) || Number(playbackTimeline.max) || 0);
      const displayPosition = max > 0 ? Math.min(position, max) : position;

      const formattedTime = formatPlaybackTime(displayPosition);
      if (lastRenderedTimelineTimeText !== formattedTime) {
        lastRenderedTimelineTimeText = formattedTime;
        playbackCurrentTime.textContent = formattedTime;
      }

      if (!playbackTimelineDragging) {
        const nextVal = displayPosition.toFixed(1);
        if (playbackTimeline.value !== nextVal) {
          playbackTimeline.value = nextVal;
        }
      }

      const timelineProgress = max > 0
        ? Math.max(0, Math.min(100, (displayPosition / max) * 100))
        : 0;
      const progressStr = `${timelineProgress.toFixed(2)}%`;
      if (lastRenderedTimelineProgressText !== progressStr) {
        lastRenderedTimelineProgressText = progressStr;
        playbackTimeline.style.setProperty('--neon-timeline-progress', progressStr);
      }

      updatePlaybackTimelineAccess();
    }

    function stopPlaybackTimelineTicker() {
      if (playbackTimelineTimer) {
        clearInterval(playbackTimelineTimer);
        playbackTimelineTimer = null;
      }
    }

    function startPlaybackTimelineTicker() {
      if (playbackTimelineTimer) return;
      playbackTimelineTimer = setInterval(updatePlaybackTimelineUi, PLAYBACK_TIMELINE_TICK_MS);
      updatePlaybackTimelineUi();
    }

    function refreshPlaybackDuration() {
      if (!youtubeApiPlayer || !youtubePlayerReady || currentSongId == null) return;

      try {
        const duration = Number(youtubeApiPlayer.getDuration()) || 0;
        if (duration > 0) {
          setPlaybackTimelineDuration(duration);
        }
      } catch (error) {
        // YouTube chưa có duration tại thời điểm này; lần tick sau sẽ thử lại.
      }
    }

    function resetPlaybackTimeline() {
      stopPlaybackTimelineTicker();
      playbackTimelineDragging = false;
      playbackTimelineSeekPending = false;
      playbackTimelinePendingPosition = null;
      playbackDurationSec = 0;
      playbackTimelineSongId = null;

      if (playbackTimeline) {
        playbackTimeline.value = '0';
        playbackTimeline.max = '0';
        updatePlaybackTimelineAccess();
      }
      if (playbackCurrentTime) playbackCurrentTime.textContent = '00:00';
      if (playbackDuration) playbackDuration.textContent = '00:00';
    }

    function updatePlaybackTimelineFromPlayer() {
      if (!youtubeApiPlayer || !youtubePlayerReady || currentSongId == null) return;

      refreshPlaybackDuration();
      updatePlaybackTimelineUi();
    }

    function sendPlaybackSeek(position) {
      // Client-side guard: user thường không được phát sinh seek request.
      // Server cũng kiểm tra quyền Admin để chống sửa JS/DevTools.
      if (window.isAdmin !== true) return;
      if (!socket.connected || !currentPlayback || currentPlayback.songId == null) return;
      if (!['playing', 'paused'].includes(currentPlayback.status)) return;
      if (playbackTimelineSongId != null && String(playbackTimelineSongId) !== String(currentPlayback.songId)) return;

      const duration = Number(playbackDurationSec) || 0;
      let target = Math.max(0, Number(position) || 0);
      if (duration > 0) target = Math.min(target, duration);

      playbackTimelineSeekPending = true;
      playbackTimelinePendingPosition = target;
      socket.emit('playbackSeek', {
        songId: currentPlayback.songId,
        version: currentPlayback.version,
        position: target
      });
    }

    function commitPlaybackTimelineSeek() {
      if (window.isAdmin !== true) {
        if (playbackTimeline) playbackTimelineDragging = false;
        return;
      }
      if (!playbackTimeline || !playbackTimelineDragging) return;

      const target = Number(playbackTimeline.value) || 0;
      playbackTimelineDragging = false;
      sendPlaybackSeek(target);
      updatePlaybackTimelineUi();
    }

    if (playbackTimeline) {
      playbackTimeline.addEventListener('input', () => {
        if (window.isAdmin !== true) return;
        playbackTimelineDragging = true;
        updatePlaybackTimelineUi();
      });

      playbackTimeline.addEventListener('change', () => {
        commitPlaybackTimelineSeek();
      });

      playbackTimeline.addEventListener('pointerup', () => {
        commitPlaybackTimelineSeek();
      });

      playbackTimeline.addEventListener('touchend', () => {
        commitPlaybackTimelineSeek();
      }, { passive: true });
    }

    function clearPlaybackStartTimer() {
      playbackScheduleToken += 1;
      if (playbackStartTimer) {
        clearTimeout(playbackStartTimer);
        playbackStartTimer = null;
      }
    }

    function getPlaybackTargetPosition(playback) {
      if (!playback || playback.status !== 'playing') {
        return Math.max(0, Number(playback?.position) || 0);
      }

      const basePosition = Math.max(0, Number(playback.position) || 0);
      const startedAt = Number(playback.startedAt);

      if (!Number.isFinite(startedAt)) {
        return basePosition;
      }

      const elapsed = Math.max(0, (getAuthoritativeNowMs() - startedAt) / 1000);
      return basePosition + elapsed;
    }

    function schedulePlaybackStart(playback) {
      clearPlaybackStartTimer();
      const scheduleToken = ++playbackScheduleToken;

      if (!playback || playback.status !== 'playing') return;

      const startedAt = Number(playback.startedAt);
      const delayMs = Number.isFinite(startedAt)
        ? Math.max(0, startedAt - Date.now())
        : 0;

      const start = () => {
        if (scheduleToken !== playbackScheduleToken) return;
        playbackStartTimer = null;

        if (!youtubeApiPlayer || !youtubePlayerReady) return;

        try {
          youtubeApiPlayer.playVideo();
        } catch (error) {
          console.warn('⚠️ Không thể bắt đầu playback theo lịch:', error);
        }
      };

      if (delayMs <= 50) {
        start();
      } else {
        playbackStartTimer = setTimeout(start, delayMs);
      }
    }

    function syncPlayerToPlayback(playback, options = {}) {
      if (!playback || !youtubeApiPlayer || !youtubePlayerReady) return;
      if (!currentSongId || playback.songId == null) return;
      if (String(playback.songId) !== String(currentSongId)) return;

      updateServerClockOffset(playback);
      // Auto-seek đã tắt: không tự kiểm tra drift khi đang phát.
      if (playback.status !== 'playing') {
      }

      playbackTimelineSongId = playback.songId;
      startPlaybackTimelineTicker();
      refreshPlaybackDuration();

      if (playback.status !== 'playing') {
        clearPlaybackStartTimer();
        try {
          youtubeApiPlayer.pauseVideo();
          youtubeApiPlayer.seekTo(
            Math.max(0, Number(playback.position) || 0),
            true
          );
        } catch (error) {
          console.warn('⚠️ Không thể đồng bộ playback pause:', error);
        }
        return;
      }

      const target = getPlaybackTargetPosition(playback);

      if (options.allowSeek === true) {
        try {
          const currentTime = Number(youtubeApiPlayer.getCurrentTime()) || 0;
          if (Math.abs(currentTime - target) > 0.5) {
            youtubeApiPlayer.seekTo(Math.max(0, target), true);
          }
        } catch (error) {
          console.warn('⚠️ Không thể đọc vị trí YouTube để đồng bộ:', error);
        }
      }

      schedulePlaybackStart(playback);
    }

    function loadSongIntoPlayer(song, shouldPlaySound, playback = currentPlayback) {
      const videoId = extractYouTubeId(song.url);
      if (!videoId) return;

      clearPlaybackStartTimer();
      playbackTimelineSongId = song.id ?? null;
      startPlaybackTimelineTicker();

      if (!youtubeApiPlayer || !youtubePlayerReady) {
        pendingPlayerSong = song;
        pendingPlayerSound = shouldPlaySound;
        pendingPlayerPlayback = playback || null;
        if (shouldPlaySound) {
          console.warn('⚠️ YouTube Player chưa sẵn sàng tại thời điểm user tap; không thể đảm bảo giữ user gesture.');
        }
        return;
      }

      autoplayBlockedNoticeShown = false;

      const effectiveSound = getEffectiveSound(shouldPlaySound);
      const targetPosition = getPlaybackTargetPosition(playback);

      // 1. Nạp video theo vị trí hiện tại
      const targetPos = Math.max(0, targetPosition || 0);
      youtubeApiPlayer.loadVideoById(videoId, targetPos);

      // 2. Đồng bộ Volume & Mute/Unmute
      applyGlobalVolumeToPlayer(true);

      if (effectiveSound && globalVolume > 0) {
        try { youtubeApiPlayer.unMute(); } catch (e) {}
      } else {
        try { youtubeApiPlayer.mute(); } catch (e) {}
      }

      // 3. Xử lý phát video:
      // Chỉ khi video đang PAUSED rõ ràng thì mới dừng lại, còn lại phát tự do như bản cũ
      if (playback?.status === 'paused') {
        try {
          youtubeApiPlayer.pauseVideo();
        } catch (e) {}
      } else {
        try {
          youtubeApiPlayer.playVideo();
        } catch (error) {
          console.warn('⚠️ Không thể tự phát YouTube:', error);
        }
      }

      updateAudioNotice(effectiveSound && globalVolume > 0);
      updateAudioControls();
      refreshPlaybackDuration();
      updatePlaybackTimelineUi();
    }

    function clearPlayer() {
      clearPlaybackStartTimer();
      pendingPlayerSong = null;
      pendingPlayerSound = false;
      pendingPlayerPlayback = null;
      pendingLocalPlayback = null;
      serverClockOffsetMs = 0;
      currentPlayback = null;
      updatePlaybackControlUI();
      currentPlayingUrl = null;
      currentSongId = null;
      resetPlaybackTimeline();

      lastAppliedGlobalVolume = null;

      if (youtubeApiPlayer && youtubePlayerReady) {
        try {
          youtubeApiPlayer.stopVideo();
          youtubeApiPlayer.clearVideo();
        } catch (error) {
          console.warn('⚠️ Không thể dừng YouTube Player:', error);
        }
      }

      playerCard.style.display = 'none';
      if (playerTitleText) {
        delete playerTitleText.dataset.rawTitle;
        playerTitleText.classList.remove('marquee');
        playerTitleText.innerHTML = '';
      }
      
      // Xóa mặt nạ mờ 2 cạnh của container khi dừng nhạc
      const titleContainer = document.getElementById('playerTitle');
      if (titleContainer) titleContainer.classList.remove('has-marquee');

      currentAction = null;
      if (winnerAction) winnerAction.textContent = '';
    }

    let lastObservedPlayerTitleWidth = 0;

    function syncPlayerTitleMarquee() {
      if (!playerTitleText) return;
      const rawTitle = playerTitleText.dataset.rawTitle;
      if (!rawTitle) return;

      const container = document.getElementById('playerTitle');
      const safeHtml = escapeHtml(rawTitle);

      // Đặt về 1 bản text trước để đo chính xác độ dài thực so với khung hiện tại
      playerTitleText.classList.remove('marquee');
      if (container) container.classList.remove('has-marquee');
      playerTitleText.innerHTML = safeHtml;

      requestAnimationFrame(() => {
        if (!playerTitleText.dataset.rawTitle) return;
        if (container && container.clientWidth > 0 && playerTitleText.scrollWidth > container.clientWidth) {
          playerTitleText.classList.add('marquee');
          container.classList.add('has-marquee');
          playerTitleText.innerHTML = `<span>${safeHtml}</span><span aria-hidden="true">${safeHtml}</span>`;
        }
      });
    }

    // Tự cập nhật chữ chạy khi kéo rộng / thu hẹp Player Card (480px <-> 1040px)
    {
      const titleContainer = document.getElementById('playerTitle');
      if (titleContainer && typeof ResizeObserver === 'function') {
        const titleResizeObserver = new ResizeObserver((entries) => {
          const width = Math.round(entries[0]?.contentRect?.width || 0);
          if (width <= 0 || width === lastObservedPlayerTitleWidth) return;
          lastObservedPlayerTitleWidth = width;
          syncPlayerTitleMarquee();
        });
        titleResizeObserver.observe(titleContainer);
      }
    }


    function renderWinnerAction(action = currentAction) {
      if (!winnerAction) return;

      if (action?.type === 'spin' && action.user) {
        winnerAction.innerHTML =
          ` - <span class="action-label">Quay bởi:</span> ` +
          `<strong class="action-user">${escapeHtml(action.user)}</strong>`;

      } else if (action?.type === 'play' && action.user) {
        winnerAction.innerHTML =
          ` - <span class="action-label">Play bởi:</span> ` +
          `<strong class="action-user">${escapeHtml(action.user)}</strong>`;

      } else if (action?.type === 'replace' && action.title) {
        winnerAction.innerHTML =
          ` - <span class="action-label">Thay thế:</span> ` +
          `<strong class="action-user">${escapeHtml(action.title)}</strong>`;

      } else {
        winnerAction.innerHTML = '';
      }
    }

    function renderPlayer(winner, shouldPlaySound, action = currentAction, playback = currentPlayback) {
      if (!winner?.url) return;

      const videoId = extractYouTubeId(winner.url);
      if (!videoId) return;

      currentPlayingUrl = winner.url;
      currentSongId = winner.id ?? null;
      currentAction = action || null;
      currentPlayback = playback || currentPlayback;
      updatePlaybackControlUI();
      winnerUser.textContent = winner.user || 'Người dùng';
      renderWinnerAction(currentAction);
      playerCard.style.display = 'block';

      // --- XỬ LÝ HIỆU ỨNG SEAMLESS MARQUEE ---
      if (playerTitleText) {
        playerTitleText.dataset.rawTitle = winner.title || '-';
        syncPlayerTitleMarquee();
      }
      // --------------------------------------------------


      const effectiveSound = getEffectiveSound(shouldPlaySound);
      updateAudioNotice(effectiveSound && globalVolume > 0);
      updateAudioControls();

      loadSongIntoPlayer(winner, shouldPlaySound, currentPlayback);
    }

    function onYouTubePlayerStateChange(event) {
      console.log('🎬 YouTube state:', event.data);
      iosAutoPlayDiagnostic.record('youtube_state_change', { state: event.data });
      if (event.data !== (typeof YT !== 'undefined' ? YT.PlayerState.ENDED : -1)) {
        refreshPlaybackDuration();
        updatePlaybackTimelineUi();
      }

      // Khi YouTube chuyển sang PLAYING hoặc CUED (đặc biệt trên Android sau khi loadVideoById),
      // ép áp lại globalVolume để chống hiện tượng YouTube IFrame nuốt/reset lệnh setVolume trước đó.
      if (
        typeof YT !== 'undefined' &&
        (event.data === YT.PlayerState.PLAYING || event.data === YT.PlayerState.CUED)
      ) {
        applyGlobalVolumeToPlayer(true);
      }

      // Auto-seek đã tắt: khi YouTube báo PLAYING chỉ cập nhật notice/UI,
      // không gọi syncPlayerToPlayback() để tránh tự tua ngoài ý muốn.
      if (
        typeof YT !== 'undefined' &&
        event.data === YT.PlayerState.PLAYING &&
        currentPlayback &&
        currentPlayback.status === 'playing'
      ) {
        autoplayBlockedNoticeShown = false;
        updatePlaybackTimelineUi();
      }

      if (
        typeof YT !== 'undefined' &&
        event.data === YT.PlayerState.ENDED
      ) {
        console.log('🏁 BÀI HÁT ĐÃ KẾT THÚC');
        iosAutoPlayDiagnostic.record('youtube_ended');

        // Báo server ngay khi YouTube kết thúc. Server sẽ xác nhận đúng
        // songId + playback version rồi chuyển authoritative state sang
        // STOPPED (khi Auto Play không xử lý bài kế tiếp).
        const endedSongId = currentPlayback?.songId ?? null;
        if (endedSongId != null && currentPlayback?.status === 'playing') {
          try {
            socket.emit('playbackEnded', {
              songId: endedSongId,
              version: currentPlayback.version,
              position: Number(youtubeApiPlayer.getCurrentTime?.() || 0)
            });
          } catch (error) {
            console.warn('⚠️ Không thể báo server bài đã kết thúc:', error);
          }
        }

        // Server tự xử lý chuyển bài ngẫu nhiên qua playbackEnded.
      }
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (volumeUserInteracting) {
          releaseVolumeInteractionLock({ sendFinal: true });
        }
        return;
      }

      // Khi thiết bị Android/PC quay lại màn hình chính, đồng bộ lại ngay mức âm lượng mới nhất từ server.
      applyGlobalVolumeToPlayer(true);
      updateAudioControls();
      if (socket.connected) {
        socket.emit('requestVolumeSync');
      }

      // Auto-seek đã tắt: khi quay lại foreground chỉ cập nhật UI cục bộ,
      // không request/force sync để tránh YouTube tự tua. Bấm nút cập nhật
      // timeline nếu cần ép về thời gian chuẩn của server.
      if (currentPlayback?.status === 'playing') {
        updatePlaybackTimelineUi();
      }
    });

    window.addEventListener('pageshow', () => {
      if (document.hidden) return;
      if (currentPlayback?.status === 'playing') {
        updatePlaybackTimelineUi();
      }
    });

    function isYouTubeUrl(inputUrl) {
      return YouTubeUtils.isValidYouTubeUrl(inputUrl);
    }

    function updateAutoPlayButton() {
      if (!btnAutoPlay) return;

      // Chỉ hiển thị trạng thái tự động; người dùng không thể ghi đè chế độ.
      btnAutoPlay.setAttribute('aria-disabled', 'true');
      btnAutoPlay.tabIndex = -1;
      btnAutoPlay.style.pointerEvents = 'none';

      if (autoPlayMode === 2) {
        if (autoPlayMorph) autoPlayMorph.morphTo(Shuffle, 'snappy');
        btnAutoPlay.setAttribute('aria-label', 'Phát ngẫu nhiên');
        btnAutoPlay.title = 'Phát ngẫu nhiên';
        btnAutoPlay.style.background = '#00aaff';
      } else {
        if (autoPlayMorph) autoPlayMorph.morphTo(Square, 'snappy');
        btnAutoPlay.setAttribute('aria-label', 'Phát 1 bài rồi dừng');
        btnAutoPlay.title = 'Phát 1 bài rồi dừng';
        btnAutoPlay.style.background = '#37474f';
      }
    }

    updateAutoPlayButton();

    function startSpinAnimation(winnerId, winner, shouldPlaySound, action = currentAction, playback = currentPlayback, spinSongs = null) {
      if (isSpinning) return;
      clearSpinRequestInFlight();
      isSpinning = true;
      const spinToken = ++activeSpinAnimationToken;
      wheelContainer?.classList.add('is-spinning');

      clearPlayer();

      // Freeze đúng snapshot mà server đã dùng để chọn winner.
      // StateUpdate có thể đến trong 4 giây animation nhưng không được
      // làm thay đổi các ô/names đang hiển thị của vòng quay hiện tại.
      const wheelSongs = Array.isArray(spinSongs) && spinSongs.length
        ? spinSongs.map(song => ({ ...song }))
        : songs.map(song => ({ ...song }));
      const numSlices = wheelSongs.length;
      const sliceAngle = numSlices > 0 ? (2 * Math.PI) / numSlices : 0;

      const targetIndex = wheelSongs.findIndex(
        song => String(song.id) === String(winnerId)
      );
      if (targetIndex < 0 || numSlices === 0) {
        console.warn('⚠️ Không tìm thấy winner trong snapshot vòng quay:', winnerId);
        isSpinning = false;
        wheelContainer?.classList.remove('is-spinning');
        return;
      }

      const targetSliceStartAngle = targetIndex * sliceAngle;
      const targetSliceCenterAngle = targetSliceStartAngle + sliceAngle / 2;
      const extraSpins = 5 * 2 * Math.PI;
      const desiredFinalAngle = (1.5 * Math.PI) - targetSliceCenterAngle;
      const startAngle = currentAngle % (2 * Math.PI);
      const totalRotation = extraSpins + (desiredFinalAngle - startAngle);

      let startTime = null;
      const duration = 4000;

      function animateSpin(timestamp) {
        if (spinToken !== activeSpinAnimationToken) return;
        if (!startTime) startTime = timestamp;
        const progress = Math.min((timestamp - startTime) / duration, 1);
        const easeOut = 1 - Math.pow(1 - progress, 3);

        currentAngle = startAngle + totalRotation * easeOut;
        drawWheel(wheelSongs);

        if (progress < 1) {
          requestAnimationFrame(animateSpin);
        } else {
          isSpinning = false;
          wheelContainer?.classList.remove('is-spinning');
          drawWheel();
          currentPlayback = playback || currentPlayback;
          renderPlayer(winner, shouldPlaySound, action, currentPlayback);
          playerCard.scrollIntoView({ behavior: 'smooth' });
        }
      }

      requestAnimationFrame(animateSpin);
    }

    btnSubmit.addEventListener('click', async () => {
      const url = songUrlInput.value.trim();
      if (!url) {
        await gemsAlert('Vui lòng nhập link!');
        songUrlInput?.focus();
        return;
      }

      btnSubmit.disabled = true;
      try {
        const cleanUrl = url.trim();

        // Phase 1: Nếu là Playlist, đọc danh sách Video ID trước.
        // Không gửi Playlist URL trực tiếp đến /api/submit.
        const playlistId = getYouTubePlaylistId(cleanUrl);

        if (playlistId) {
          const result = await scanYouTubePlaylist(playlistId);

          if (result.success) {
            await loadPlaylistPreview(result.videoIds);

            // Xóa link Playlist khỏi form sau khi tải Preview.
            songUrlInput.value = '';
          } else {
            await gemsAlert('Không thể đọc Playlist. Vui lòng kiểm tra lại đường link.');
            songUrlInput?.focus();
          }

          return;
        }

        if (!isYouTubeUrl(cleanUrl)) {
          await gemsAlert('❌ Vui lòng nhập link YouTube hợp lệ!');
          songUrlInput?.focus();
          return;
        }
        const res = await fetch('/api/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: cleanUrl,
            initData: telegramInitData
          })
        });
        const data = await res.json();
        if (data.success) {
          songUrlInput.value = '';
        } else {
          await gemsAlert(data.message);
          songUrlInput?.focus();
        }
      } catch (e) {
        await gemsAlert('Lỗi kết nối!');
        songUrlInput?.focus();
      } finally {
        btnSubmit.disabled = !isFormOpen;
      }
    });

    async function handleWheelSpinClick() {
      if (isSpinning || spinRequestInFlight) return;

      if (!socket.connected || !socketAuthenticated) {
        if (userData?.id != null) {
          await gemsAlert('⏳ Đang đồng bộ kết nối máy chủ, vui lòng thử lại sau 1 giây!');
        }
        return;
      }

      if (!window.isAdmin || songs.length === 0) return;

      resolveTelegramInitData();
      spinRequestInFlight = true;
      wheelContainer?.classList.add('spin-pending');
      // Safety unlock phòng trường hợp gói Socket triggerSpin bị rớt khi chuyển mạng 4G/Wi-Fi.
      spinRequestSafetyTimer = setTimeout(() => {
        clearSpinRequestInFlight();
      }, 6000);

      try {
        const res = await fetch('/api/spin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            initData: telegramInitData,
            socketId: socket.id
          })
        });
        const data = await res.json();
        if (!data.success) {
          clearSpinRequestInFlight();
          // Nếu chính một Admin khác vừa bấm quay trước đó vài mili-giây và vòng quay
          // đã bắt đầu xoay trên máy này thì bỏ qua thông báo trùng để không làm phiền.
          if (data.code === 'SPIN_IN_PROGRESS' && isSpinning) {
            return;
          }
          await gemsAlert(data.message || 'Không thể quay vòng quay!');
        } else if (!isSpinning && data.winner?.id != null) {
          // Dự phòng khi HTTP response về trước hoặc gói Socket triggerSpin bị rớt/trễ:
          // kích hoạt quay ngay từ HTTP response authoritative (nếu Socket đến sau sẽ tự bỏ qua nhờ isSpinning === true).
          const shouldPlaySound = !data.initiatorSocketId || data.initiatorSocketId === socket.id;
          currentAction = data.action || currentAction;
          startSpinAnimation(
            data.winner.id,
            data.winner,
            shouldPlaySound,
            data.action || null,
            data.playback || null,
            Array.isArray(data.spinSongs) ? data.spinSongs : null
          );
        }
      } catch (e) {
        clearSpinRequestInFlight();
        await gemsAlert('Lỗi kết nối khi quay, vui lòng thử lại!');
      }
    }

    (wheelContainer || canvas).addEventListener('click', handleWheelSpinClick);

    formOpenSwitch?.addEventListener('change', () => {
      if (window.isAdmin !== true) {
        updateUI();
        return;
      }

      // Giữ nguyên API đóng/mở Form hiện tại; Switch chỉ thay đổi UI điều khiển.
      formOpenSwitch.disabled = true;
      fetch('/api/toggle-form', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          initData: telegramInitData
        })
      }).finally(() => {
        formOpenSwitch.disabled = false;
      });
    });

  btnReset.addEventListener('click', async () => {
    if (songs.length === 0) {
      // Trạng thái Upload: Cuộn lên phần form nhập link
      const inputGroup = document.querySelector('.input-group');
      if (inputGroup) {
        inputGroup.scrollIntoView({ behavior: 'smooth', block: 'center' });
        // Tự động focus vào ô nhập link sau khi cuộn xong
        setTimeout(() => {
          if (songUrlInput) songUrlInput.focus();
        }, 400); 
      }
    } else {
      // Trạng thái Reset: Xóa danh sách
      if (await gemsConfirm('Xóa tất cả bài hát?')) {
        cancelActiveSpinAnimation();
        clearPlayer();
        fetch('/api/reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            initData: telegramInitData,
            socketId: socket.id
          })
        });
      }
    }
  });

    // Chỉ kết nối SAU KHI toàn bộ socket.on(...) đã được đăng ký.
    // Tránh trường hợp socket kết nối quá sớm và event connect bị bỏ lỡ.
    console.log('🚀 Bắt đầu kết nối Socket.IO...');
    setConnectionStatus('⏳ Đang kết nối máy chủ...');
    socket.connect();
