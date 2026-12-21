(() => {
  'use strict';

  const tg = window.Telegram?.WebApp;
  if (tg) {
    try { tg.ready(); } catch (_) {}
    try { tg.expand(); } catch (_) {}
  }

  const canvas = document.getElementById('worldCanvas');
  const ctx = canvas.getContext('2d');

  const el = {
    toast: document.getElementById('toastBanner'),
    petCountBadge: document.getElementById('petCountBadge'),
    houseDrawerBtn: document.getElementById('houseDrawerBtn'),
    petSheet: document.getElementById('petSheet'),
    petSheetTitle: document.getElementById('petSheetTitle'),
    petSheetSub: document.getElementById('petSheetSub'),
    petSheetFoods: document.getElementById('petSheetFoods'),
    petSheetClose: document.getElementById('petSheetClose'),
    houseSheet: document.getElementById('houseSheet'),
    houseSheetList: document.getElementById('houseSheetList'),
    houseSheetClose: document.getElementById('houseSheetClose'),
    removeHouseBtn: document.getElementById('removeHouseBtn'),
    placeBar: document.getElementById('placeBar'),
    placeHint: document.getElementById('placeHint'),
    confirmPlaceBtn: document.getElementById('confirmPlaceBtn'),
    cancelPlaceBtn: document.getElementById('cancelPlaceBtn'),
    flipHouseBtn: document.getElementById('flipHouseBtn'),
    petActionPetBtn: document.getElementById('petActionPetBtn'),
    petActionTeaseBtn: document.getElementById('petActionTeaseBtn'),
    petStatusForm: document.getElementById('petStatusForm'),
    petStatusInput: document.getElementById('petStatusInput'),
    claimIncomeBtn: document.getElementById('claimIncomeBtn'),
    dayNightBtn: document.getElementById('dayNightBtn'),
    findMyPetBtn: document.getElementById('findMyPetBtn'),
    visitorCountBadge: document.getElementById('visitorCountBadge'),
    houseActionSheet: document.getElementById('houseActionSheet'),
    houseActionTitle: document.getElementById('houseActionTitle'),
    houseActionSub: document.getElementById('houseActionSub'),
    houseActionBtns: document.getElementById('houseActionBtns'),
    houseActionClose: document.getElementById('houseActionClose'),
  };

  const FONT_FAMILY = '"Be Vietnam Pro", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const mapImage = new Image();
  mapImage.src = '/img/pet-heaven-map.webp?v=20261220a';

  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  let cachedNightLampCanvas = null;
  function getNightLampCanvas() {
    if (cachedNightLampCanvas) return cachedNightLampCanvas;
    const size = 440;
    const half = size / 2;
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const octx = off.getContext('2d');
    const grad = octx.createRadialGradient(half, half, 14, half, half, half);
    grad.addColorStop(0, 'rgba(253, 224, 71, 0.38)');
    grad.addColorStop(0.5, 'rgba(251, 191, 36, 0.15)');
    grad.addColorStop(1, 'rgba(251, 191, 36, 0)');
    octx.fillStyle = grad;
    octx.fillRect(0, 0, size, size);
    cachedNightLampCanvas = off;
    return off;
  }

  // Tự động xác định Ban ngày / Ban đêm theo giờ VN (UTC+7: 06:00-17:59 là Ngày, 18:00-05:59 là Đêm)
  function isVietnamNightNow() {
    const vnHour = (new Date().getUTCHours() + 7) % 24;
    return vnHour < 6 || vnHour >= 18;
  }

  // Tách nền trắng (#FFFFFF) của ảnh Pet House sang canvas trong suốt để đặt mượt lên bản đồ Ghibli
  const houseSpriteCache = new Map();
  function getHouseSpriteCanvas(url) {
    if (!url) return null;
    if (houseSpriteCache.has(url)) return houseSpriteCache.get(url);
    const entry = { ready: false, canvas: null };
    houseSpriteCache.set(url, entry);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = 320;
        const h = 320;
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const octx = off.getContext('2d');
        octx.drawImage(img, 0, 0, w, h);
        const imgData = octx.getImageData(0, 0, w, h);
        const data = imgData.data;
        // Flood-fill từ 4 góc để chỉ xóa nền trắng bên ngoài (giữ nguyên cửa sổ/đốm trắng bên trong nhà)
        const visited = new Uint8Array(w * h);
        const stack = [0, w - 1, (h - 1) * w, h * w - 1];
        while (stack.length > 0) {
          const idx = stack.pop();
          if (idx < 0 || idx >= w * h || visited[idx]) continue;
          const p = idx * 4;
          const r = data[p], g = data[p + 1], b = data[p + 2];
          if (r > 232 && g > 232 && b > 232) {
            visited[idx] = 1;
            data[p + 3] = 0;
            const x = idx % w;
            const y = (idx - x) / w;
            if (x > 0) stack.push(idx - 1);
            if (x < w - 1) stack.push(idx + 1);
            if (y > 0) stack.push(idx - w);
            if (y < h - 1) stack.push(idx + w);
          }
        }
        octx.putImageData(imgData, 0, 0);
        entry.canvas = off;
        entry.ready = true;
      } catch (_) {
        entry.canvas = img;
        entry.ready = true;
      }
    };
    img.src = url;
    return entry;
  }

  const state = {
    myTelegramId: null,
    myName: 'Người chơi',
    world: { width: 2400, height: 1800, waterZones: [], obstacles: [] },
    pets: [], // { ...serverPet, x, y, vx, vy, targetX, targetY, dirX, happyUntil, speechText, speechUntil, jumpPhase }
    houses: [], // { telegramId, ownerName, houseId, name, theme, emoji, posX, posY }
    foodCatalog: [],
    houseCatalog: [],
    myFoodInventory: {},
    myOwnedHouseIds: [],
    myPlacedHouse: null,
    selectedPetKey: null,
    placingHouseId: null,
    placingFlipX: false,
    ghostPos: { x: 600, y: 450 },
    camera: { x: 600, y: 450 },
    particles: [], // { x, y, vy, text, life, maxLife }
    ambientParticles: [], // petals & fireflies
    spriteCache: new Map(),
    toastTimer: null,
    busy: false,
    socket: null,
    controlledPetId: null,
    moveMarker: null, // { x, y, until }
    keysDown: new Set(),
    lastKeyEmitAt: 0,
    isNight: isVietnamNightNow(),
    petIncome: null,
  };

  function renderIncomeBtn() {
    if (!el.claimIncomeBtn) return;
    const inc = state.petIncome;
    if (!inc || inc.hourlyRate <= 0) {
      el.claimIncomeBtn.classList.add('hidden');
      return;
    }
    el.claimIncomeBtn.classList.remove('hidden');
    if (inc.pendingCoins > 0) {
      el.claimIncomeBtn.textContent = `💰 Nhận +${Number(inc.pendingCoins).toLocaleString('vi-VN')} Xu`;
      el.claimIncomeBtn.disabled = state.busy;
      el.claimIncomeBtn.classList.add('is-warn');
    } else {
      const remMin = Math.max(1, Math.ceil((Number(inc.nextClaimInSec) || 3600) / 60));
      el.claimIncomeBtn.textContent = `⏳ +${Number(inc.hourlyRate).toLocaleString('vi-VN')} Xu/h (${remMin}p)`;
      el.claimIncomeBtn.disabled = true;
      el.claimIncomeBtn.classList.remove('is-warn');
    }
  }

  function updateDayNightBtn() {
    if (!el.dayNightBtn) return;
    el.dayNightBtn.textContent = state.isNight ? '🌙 Ban đêm' : '☀️ Ban ngày';
  }
  updateDayNightBtn();

  // Ambient Ghibli petals & fireflies
  for (let i = 0; i < 42; i++) {
    state.ambientParticles.push({
      x: Math.random() * 2400,
      y: Math.random() * 1800,
      r: 2 + Math.random() * 2.5,
      speedX: (Math.random() - 0.35) * 14,
      speedY: 4 + Math.random() * 10,
      phase: Math.random() * Math.PI * 2,
    });
  }

  // Bướm bay quanh các khóm hoa ở Công viên
  const FLOWER_ANCHORS = [
    { x: 210, y: 615 },
    { x: 805, y: 735 },
    { x: 1045, y: 245 },
    { x: 1055, y: 565 },
    { x: 840, y: 215 },
    { x: 520, y: 310 },
  ];
  const BUTTERFLY_COLORS = ['#fde047', '#f9a8d4', '#93c5fd', '#fed7aa', '#c4b5fd'];
  const butterflies = Array.from({ length: 12 }, (_, idx) => {
    const anchor = FLOWER_ANCHORS[idx % FLOWER_ANCHORS.length];
    return {
      cx: anchor.x + (Math.random() - 0.5) * 50,
      cy: anchor.y + (Math.random() - 0.5) * 40,
      rx: 28 + Math.random() * 38,
      ry: 18 + Math.random() * 26,
      speed: 0.65 + Math.random() * 0.6,
      phase: Math.random() * Math.PI * 2,
      color: BUTTERFLY_COLORS[idx % BUTTERFLY_COLORS.length],
    };
  });

  // Ếch đầm lầy có animation nhún nhảy & chớp mắt trên lá sen
  const swampFrogs = [
    { x: 1635, y: 1530, phase: 0.2, facing: 1 },
    { x: 2045, y: 1475, phase: 1.7, facing: -1 },
    { x: 1990, y: 1270, phase: 3.1, facing: -1 },
    { x: 1565, y: 1350, phase: 4.5, facing: 1 },
  ];

  function getInitData() {
    return tg?.initData || '';
  }

  function showToast(msg, type = 'info', duration = 3400) {
    if (!el.toast) return;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    if (!msg) {
      el.toast.classList.add('hidden');
      return;
    }
    el.toast.textContent = msg;
    el.toast.className = 'toast-banner' + (type === 'success' ? ' is-success' : type === 'error' ? ' is-error' : '');
    if (duration > 0) {
      state.toastTimer = setTimeout(() => el.toast.classList.add('hidden'), duration);
    }
  }

  function getSpriteImage(url) {
    if (!url) return null;
    if (state.spriteCache.has(url)) return state.spriteCache.get(url);
    const img = new Image();
    img.src = url;
    state.spriteCache.set(url, img);
    return img;
  }

  function petKey(ownerId, petId) {
    return `${ownerId}:${petId}`;
  }

  function petScaleForLevel(level) {
    const lv = Math.max(1, Math.min(5, Number(level) || 1));
    return 1 + (lv - 1) * 0.15; // 1.0, 1.15, 1.30, 1.45, 1.60
  }

  function isPointInPolygon(x, y, poly) {
    if (!Array.isArray(poly) || poly.length < 3) return true;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0];
      const yi = poly[i][1];
      const xj = poly[j][0];
      const yj = poly[j][1];
      const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-9) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function distPointToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 0) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function isPointInIsland(x, y, margin = 0) {
    const poly = state.world.islandPolygon;
    if (!Array.isArray(poly) || poly.length < 3) return true;
    if (isPointInPolygon(x, y, poly)) return true;
    if (margin <= 0) return false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      if (distPointToSegment(x, y, poly[j][0], poly[j][1], poly[i][0], poly[i][1]) <= margin) {
        return true;
      }
    }
    return false;
  }

  function isPointInWater(x, y, pad = 0) {
    for (const wz of state.world.waterZones || []) {
      const dx = (x - wz.cx) / (wz.rx + pad);
      const dy = (y - wz.cy) / (wz.ry + pad);
      if (dx * dx + dy * dy <= 1) return true;
    }
    if (Array.isArray(state.world.islandPolygon) && state.world.islandPolygon.length >= 3) {
      if (!isPointInPolygon(x, y, state.world.islandPolygon)) return true;
    }
    return false;
  }

  function isAquaticPet(pet) {
    if (!pet) return false;
    return pet.petId === 'crocodile' || pet.petId === 'axolotl' || pet.species === 'crocodile' || pet.species === 'axolotl';
  }

  function isAerialPet(pet) {
    if (!pet) return false;
    return pet.petId === 'blue_bird' || pet.species === 'bird';
  }

  function isBlockedForPet(x, y, pad = 12, pet = null) {
    if (x < 45 || x > (state.world.width || 2400) - 45 || y < 45 || y > (state.world.height || 1800) - 45) {
      return true;
    }
    const coastalMargin = Number(state.world.coastalWaterMargin) || 110;
    if (isAerialPet(pet)) {
      return !isPointInIsland(x, y, coastalMargin);
    }
    if (isAquaticPet(pet)) {
      if (!isPointInIsland(x, y, coastalMargin)) return true;
    } else {
      if (!isPointInIsland(x, y, 0)) return true;
      if (isPointInWater(x, y, pad + 6)) return true;
    }
    for (const cz of state.world.cliffZones || []) {
      if (Math.hypot(x - cz.x, y - cz.y) < cz.r + pad) return true;
    }
    for (const obs of state.world.obstacles || []) {
      if (Math.hypot(x - obs.x, y - obs.y) < obs.r + pad) return true;
    }
    for (const hs of state.houses || []) {
      const dx = (x - hs.posX) / (82 + pad * 0.5);
      const dy = (y - (hs.posY - 12)) / (46 + pad * 0.4);
      if (dx * dx + dy * dy <= 1) return true;
    }
    return false;
  }

  function validatePlacementClient(x, y) {
    const w = state.world.width || 2400;
    const h = state.world.height || 1800;
    if (x < 90 || x > w - 90 || y < 100 || y > h - 90) {
      return { valid: false, reason: 'Sát mép bản đồ' };
    }
    if (!isPointInIsland(x, y, 0)) {
      return { valid: false, reason: 'Phải đặt nhà trên đất liền của đảo!' };
    }
    if (isPointInWater(x, y, 54)) {
      return { valid: false, reason: 'Không thể đặt lên mặt nước!' };
    }
    for (const cz of state.world.cliffZones || []) {
      if (Math.hypot(x - cz.x, y - cz.y) < cz.r + 40) {
        return { valid: false, reason: 'Không thể đặt trên vách đá!' };
      }
    }
    for (const obs of state.world.obstacles || []) {
      if (Math.hypot(x - obs.x, y - obs.y) < obs.r + 54) {
        return { valid: false, reason: 'Vướng vật thể trên map!' };
      }
    }
    for (const hs of state.houses) {
      if (String(hs.telegramId) === String(state.myTelegramId)) continue;
      if (Math.hypot(x - hs.posX, y - hs.posY) < 118) {
        return { valid: false, reason: 'Quá sát nhà người khác!' };
      }
    }
    return { valid: true, reason: 'Vị trí hợp lệ ✓' };
  }

  function randomSafePointNear(cx, cy, spread = 240, pet = null) {
    for (let i = 0; i < 28; i++) {
      const x = Math.max(80, Math.min((state.world.width || 2400) - 80, cx + (Math.random() - 0.5) * spread * 2));
      const y = Math.max(80, Math.min((state.world.height || 1800) - 80, cy + (Math.random() - 0.5) * spread * 2));
      if (!isBlockedForPet(x, y, 14, pet)) return { x, y };
    }
    return isAquaticPet(pet) ? { x: 1620, y: 1170 } : { x: 780, y: 620 };
  }

  function hydratePets(rawPets) {
    const existing = new Map(state.pets.map((p) => [petKey(p.ownerId, p.petId), p]));
    const houseByOwner = new Map(state.houses.map((h) => [String(h.telegramId), h]));
    const next = [];
    rawPets.forEach((rp, idx) => {
      const key = petKey(rp.ownerId, rp.petId);
      const prev = existing.get(key);
      getSpriteImage(rp.spriteUrl);
      if (prev) {
        Object.assign(prev, rp);
        next.push(prev);
      } else {
        const home = houseByOwner.get(String(rp.ownerId));
        const swampBias = isAquaticPet(rp);
        const anchorX = home ? home.posX : (swampBias ? 1620 : (480 + ((idx * 270) % 1440)));
        const anchorY = home ? home.posY + 75 : (swampBias ? 1170 : (360 + ((idx * 210) % 1080)));
        const pt = randomSafePointNear(anchorX, anchorY, home ? 140 : (swampBias ? 260 : 180), rp);
        next.push({
          ...rp,
          x: pt.x,
          y: pt.y,
          targetX: pt.x,
          targetY: pt.y,
          dirX: 1,
          waitUntil: performance.now() + 1000 + Math.random() * 2500,
          happyUntil: 0,
          speechText: '',
          speechUntil: 0,
        });
      }
    });
    state.pets = next;
    if (el.petCountBadge) {
      el.petCountBadge.textContent = `🌿 ${state.pets.length} Pet`;
    }
    const hasMyPet = state.pets.some((p) => String(p.ownerId) === String(state.myTelegramId));
    el.petStatusForm?.classList.toggle('hidden', !hasMyPet);
    el.findMyPetBtn?.classList.toggle('hidden', !hasMyPet);
  }

  function spawnHeartBurst(x, y, emoji = '💖') {
    for (let i = 0; i < 6; i++) {
      state.particles.push({
        x: x + (Math.random() - 0.5) * 34,
        y: y - 20 - Math.random() * 14,
        vy: -24 - Math.random() * 20,
        text: i % 2 === 0 ? emoji : '✨',
        life: 0,
        maxLife: 1.5 + Math.random() * 0.7,
      });
    }
  }

  // ==================== NETWORKING ====================
  async function postJson(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: getInitData(), ...body }),
    });
    return res.json();
  }

  async function loadWorld() {
    try {
      const data = await postJson('/api/pet-heaven/state', {});
      if (!data.success) {
        showToast(data.message || 'Vui lòng mở Pet Heaven từ bên trong Telegram Mini App.', 'error', 0);
        return;
      }
      state.myTelegramId = data.myTelegramId || null;
      state.myName = data.myName || 'Người chơi';
      if (data.world) state.world = data.world;
      state.houses = Array.isArray(data.houses) ? data.houses : [];
      state.foodCatalog = Array.isArray(data.foodCatalog) ? data.foodCatalog : [];
      state.houseCatalog = Array.isArray(data.houseCatalog) ? data.houseCatalog : [];
      state.myFoodInventory = data.myFoodInventory || {};
      state.myOwnedHouseIds = Array.isArray(data.myOwnedHouseIds) ? data.myOwnedHouseIds : [];
      state.myPlacedHouse = data.myPlacedHouse || null;
      state.petIncome = data.petIncome || null;
      renderIncomeBtn();
      hydratePets(Array.isArray(data.pets) ? data.pets : []);
      showToast('🌿 Chào mừng đến Pet Heaven! Chạm vào Pet để cho ăn hoặc kéo map khám phá 4 vùng.', 'success', 4200);
    } catch (_) {
      showToast('Không thể kết nối tới server Pet Heaven!', 'error', 0);
    }
  }

  // Realtime Socket.IO
  if (typeof window.io === 'function') {
    const sock = window.io({ transports: ['websocket', 'polling'] });
    state.socket = sock;
    sock.on('connect', () => {
      sock.emit('petheaven:join');
    });
    sock.on('petheaven:visitors', (evt) => {
      if (el.visitorCountBadge && evt && Number.isFinite(Number(evt.count))) {
        el.visitorCountBadge.textContent = `👥 ${Math.max(1, Number(evt.count))}`;
      }
    });
    sock.on('petheaven:petMoved', (evt) => {
      if (!evt) return;
      const p = state.pets.find((it) => String(it.ownerId) === String(evt.ownerId) && it.petId === evt.petId);
      if (p) {
        p.targetX = Number(evt.targetX) || p.targetX;
        p.targetY = Number(evt.targetY) || p.targetY;
        p.manualUntil = performance.now() + 30000;
      }
    });
    sock.on('petheaven:petSaid', (evt) => {
      if (!evt || !evt.text) return;
      const p = state.pets.find((it) => String(it.ownerId) === String(evt.ownerId) && it.petId === evt.petId);
      if (p) {
        p.speechText = `💬 ${evt.text}`;
        p.speechUntil = performance.now() + 30000;
      }
    });
    sock.on('petheaven:petRested', (evt) => {
      if (!evt || !evt.ownerId) return;
      const mode = evt.mode || (evt.resting ? 'sleep' : 'play');
      const myPets = state.pets.filter((it) => String(it.ownerId) === String(evt.ownerId));
      myPets.forEach((p, idx) => {
        p.restMode = mode; // 'play' | 'sleep' | 'inside'
        p.isResting = mode === 'sleep';
        p.isInsideHouse = false;
        if ((mode === 'sleep' || mode === 'inside') && Number.isFinite(Number(evt.homeX)) && Number.isFinite(Number(evt.homeY))) {
          p.targetX = Number(evt.homeX) + (mode === 'inside' ? 0 : (idx - (myPets.length - 1) / 2) * 38);
          p.targetY = Number(evt.homeY) + (mode === 'inside' ? 12 : 68);
          p.manualUntil = performance.now() + 3600 * 1000;
        } else {
          p.manualUntil = 0;
          p.waitUntil = performance.now() + 300;
          if (Number.isFinite(Number(evt.homeX)) && Number.isFinite(Number(evt.homeY))) {
            p.x = Number(evt.homeX);
            p.y = Number(evt.homeY) + 56;
            p.targetX = p.x + (Math.random() - 0.5) * 90;
            p.targetY = p.y + 45;
          }
        }
      });
    });
    sock.on('petheaven:petInteracted', (evt) => {
      if (!evt) return;
      const p = state.pets.find((it) => String(it.ownerId) === String(evt.ownerId) && it.petId === evt.petId);
      if (!p) return;
      const now = performance.now();
      p.isInsideHouse = false;
      p.isResting = false;
      p.restMode = 'play';
      if (evt.action === 'tease') {
        p.angryUntil = now + 5200;
        p.happyUntil = 0;
        p.speechText = `💢 Hừ! Đừng trêu nữa ${evt.actorName}!`;
        p.speechUntil = now + 5200;
        spawnHeartBurst(p.x, p.y - 24, '💢');
      } else {
        p.happyUntil = now + 5200;
        p.angryUntil = 0;
        p.speechText = `💖 Thích quá! Cảm ơn ${evt.actorName}!`;
        p.speechUntil = now + 5200;
        spawnHeartBurst(p.x, p.y - 24, '💖');
      }
    });
    sock.on('petheaven:petFed', (evt) => {
      if (!evt) return;
      const p = state.pets.find((it) => String(it.ownerId) === String(evt.ownerId) && it.petId === evt.petId);
      if (p) {
        p.exp = Number(evt.newExp) || p.exp;
        p.level = Number(evt.newLevel) || p.level;
        p.lastFedAt = evt.lastFedAt || new Date().toISOString();
        p.isHungry = false;
        p.happyUntil = performance.now() + 5500;
        p.speechText = evt.leveledUp
          ? `🎉 Lên Lv.${p.level}! Cảm ơn ${evt.feederName}!`
          : `💖 Cảm ơn ${evt.feederName}!`;
        p.speechUntil = performance.now() + 5500;
        spawnHeartBurst(p.x, p.y - 24, evt.foodEmoji || '💖');
        if (state.selectedPetKey === petKey(p.ownerId, p.petId)) {
          renderPetSheet(p);
        }
      }
    });
    sock.on('petheaven:petUpdated', (evt) => {
      if (!evt) return;
      const p = state.pets.find((it) => String(it.ownerId) === String(evt.telegramId) && it.petId === evt.petId);
      if (p) {
        p.nickname = evt.nickname || null;
        p.displayName = evt.nickname || p.defaultName;
      }
    });
    sock.on('petheaven:houseUpdated', (evt) => {
      if (!evt) return;
      if (evt.action === 'remove') {
        state.houses = state.houses.filter((h) => String(h.telegramId) !== String(evt.telegramId));
        if (String(evt.telegramId) === String(state.myTelegramId)) state.myPlacedHouse = null;
      } else if (evt.action === 'place' && evt.house) {
        state.houses = state.houses.filter((h) => String(h.telegramId) !== String(evt.house.telegramId));
        state.houses.push(evt.house);
        if (String(evt.house.telegramId) === String(state.myTelegramId)) {
          state.myPlacedHouse = { houseId: evt.house.houseId, posX: evt.house.posX, posY: evt.house.posY };
        }
      }
    });
  }

  // ==================== UI SHEETS ====================
  function renderPetSheet(pet) {
    if (!pet) {
      el.petSheet.classList.add('hidden');
      state.selectedPetKey = null;
      return;
    }
    state.selectedPetKey = petKey(pet.ownerId, pet.petId);
    el.petSheetTitle.textContent = `${pet.displayName} · Lv.${pet.level}${pet.isHungry ? ' (Đang đói 🥺)' : ''}`;
    el.petSheetSub.textContent = `Chủ nhân: ${pet.ownerName} · EXP: ${pet.exp} · Nhấp thức ăn đúng loài để cho ăn`;
    el.petSheetFoods.innerHTML = state.foodCatalog.map((f) => {
      const qty = Number(state.myFoodInventory[f.id] || 0);
      const isMatch = f.species === pet.species;
      return (
        `<button type="button" class="food-pill ${isMatch ? 'is-match' : 'is-wrong'}" data-feed-food="${escapeHtml(f.id)}" ${qty <= 0 || state.busy ? 'disabled' : ''}>` +
        `<span style="font-size:20px;">${escapeHtml(f.emoji)}</span>` +
        `<span>${escapeHtml(f.name)}</span>` +
        `<span style="font-size:11px;opacity:0.85;">${isMatch ? `Có: ${qty}` : 'Sai loài 🚫'}</span>` +
        `</button>`
      );
    }).join('');
    el.petSheet.classList.remove('hidden');
    el.houseSheet.classList.add('hidden');
  }

  function renderHouseSheet() {
    el.petSheet.classList.add('hidden');
    state.selectedPetKey = null;
    const owned = state.houseCatalog.filter((h) => state.myOwnedHouseIds.includes(h.id));
    if (!owned.length) {
      el.houseSheetList.innerHTML = '<div style="font-size:12.5px;color:#cbd5e1;padding:6px 0;">Bạn chưa sở hữu Pet House nào. Hãy vào <strong>🐾 Pet Shop → tab 🏠 Pet House</strong> để mua nhé!</div>';
    } else {
      el.houseSheetList.innerHTML = owned.map((h) => {
        const isPlaced = state.myPlacedHouse && state.myPlacedHouse.houseId === h.id;
        return (
          `<button type="button" class="house-pill${isPlaced ? ' is-selected' : ''}" data-pick-house="${escapeHtml(h.id)}">` +
          `<img src="${escapeHtml(h.imageUrl || '')}" alt="${escapeHtml(h.name)}" style="width:46px;height:46px;object-fit:contain;border-radius:8px;background:#fff;padding:2px;" />` +
          `<span>${escapeHtml(h.name)}</span>` +
          `<span style="font-size:11px;color:#a7f3d0;">${isPlaced ? 'Đang đặt (kéo đổi chỗ)' : 'Chạm để kéo thả'}</span>` +
          `</button>`
        );
      }).join('');
    }
    el.removeHouseBtn.classList.toggle('hidden', !state.myPlacedHouse);
    el.houseSheet.classList.remove('hidden');
    el.houseActionSheet?.classList.add('hidden');
  }

  function renderHouseActionSheet(house) {
    if (!house) {
      el.houseActionSheet?.classList.add('hidden');
      return;
    }
    el.petSheet?.classList.add('hidden');
    el.houseSheet?.classList.add('hidden');
    state.selectedPetKey = null;

    const isMine = String(house.telegramId) === String(state.myTelegramId);
    const myPets = state.pets.filter((p) => String(p.ownerId) === String(state.myTelegramId));
    const anyRestingOrInside = myPets.some((p) => p.isResting || p.isInsideHouse || p.restMode === 'inside');

    el.houseActionTitle.textContent = `🏠 ${house.name}`;
    el.houseActionSub.textContent = `Chủ nhân: ${house.ownerName}`;
    if (isMine && myPets.length > 0) {
      el.houseActionBtns.innerHTML =
        `<button type="button" class="hud-btn is-primary" data-house-mode="sleep" data-hx="${Number(house.posX)}" data-hy="${Number(house.posY)}">😴 Ngủ ngoài sân</button>` +
        `<button type="button" class="hud-btn is-primary" data-house-mode="inside" data-hx="${Number(house.posX)}" data-hy="${Number(house.posY)}">🚪 Vào trong nhà</button>` +
        (anyRestingOrInside ? `<button type="button" class="hud-btn is-warn" data-house-mode="play" data-hx="${Number(house.posX)}" data-hy="${Number(house.posY)}">☀️ Gọi ra chơi</button>` : '') +
        `<button type="button" class="hud-btn" data-house-move="${escapeHtml(house.houseId)}" data-hflip="${house.flipX ? '1' : '0'}">📦 Di chuyển / Xoay</button>`;
    } else if (isMine) {
      el.houseActionBtns.innerHTML =
        `<button type="button" class="hud-btn" data-house-move="${escapeHtml(house.houseId)}" data-hflip="${house.flipX ? '1' : '0'}">📦 Di chuyển / Xoay</button>`;
    } else {
      el.houseActionBtns.innerHTML = `<span style="font-size:12px;color:#cbd5e1;">Ngôi nhà ấm cúng của ${escapeHtml(house.ownerName)} 🌿</span>`;
    }
    el.houseActionSheet?.classList.remove('hidden');
  }

  function enterPlaceMode(houseId, initialFlipX = false) {
    state.placingHouseId = houseId;
    state.placingFlipX = Boolean(initialFlipX);
    state.ghostPos = { x: Math.round(state.camera.x), y: Math.round(state.camera.y) };
    el.houseSheet.classList.add('hidden');
    el.placeBar.classList.remove('hidden');
    canvas.classList.add('is-placing');
    updatePlaceHint();
  }

  function exitPlaceMode() {
    state.placingHouseId = null;
    el.placeBar.classList.add('hidden');
    canvas.classList.remove('is-placing');
  }

  function updatePlaceHint() {
    if (!state.placingHouseId) return;
    const check = validatePlacementClient(state.ghostPos.x, state.ghostPos.y);
    el.placeHint.textContent = check.valid ? '✅ Vị trí hợp lệ — Bấm Đặt' : `🚫 ${check.reason}`;
    el.confirmPlaceBtn.disabled = !check.valid || state.busy;
  }

  // ==================== EVENTS ====================
  el.petSheetClose?.addEventListener('click', () => renderPetSheet(null));
  el.houseDrawerBtn?.addEventListener('click', () => {
    if (state.placingHouseId) exitPlaceMode();
    renderHouseSheet();
  });
  el.houseSheetClose?.addEventListener('click', () => el.houseSheet.classList.add('hidden'));
  el.houseActionClose?.addEventListener('click', () => renderHouseActionSheet(null));
  el.dayNightBtn?.addEventListener('click', () => {
    state.isNight = !state.isNight;
    updateDayNightBtn();
  });
  el.claimIncomeBtn?.addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    renderIncomeBtn();
    try {
      const data = await postJson('/api/pet-heaven/claim-income', {});
      if (!data.success) {
        showToast(data.message || 'Chưa thể nhận Xu lúc này.', 'error');
      } else {
        state.petIncome = data.petIncome || state.petIncome;
        showToast(data.message || 'Đã nhận Xu thành công!', 'success', 4200);
      }
    } catch (_) {
      showToast('Lỗi kết nối khi nhận Xu!', 'error');
    } finally {
      state.busy = false;
      renderIncomeBtn();
    }
  });
  el.houseActionBtns?.addEventListener('click', (evt) => {
    const modeBtn = evt.target.closest('[data-house-mode]');
    if (modeBtn) {
      const mode = modeBtn.dataset.houseMode || 'play';
      const hx = Number(modeBtn.dataset.hx);
      const hy = Number(modeBtn.dataset.hy);
      state.socket?.emit('petheaven:petRest', {
        ownerId: state.myTelegramId,
        mode,
        homeX: hx,
        homeY: hy,
      });
      const msg = mode === 'inside'
        ? '🚪 Đã gọi Pet vào trong nhà nghỉ ngơi!'
        : mode === 'sleep'
          ? '😴 Đã gọi Pet ra trước cửa nhà ngủ!'
          : '☀️ Đã gọi Pet ra sân chơi!';
      showToast(msg, 'success');
      renderHouseActionSheet(null);
      return;
    }
    const moveBtn = evt.target.closest('[data-house-move]');
    if (moveBtn) {
      renderHouseActionSheet(null);
      enterPlaceMode(moveBtn.dataset.houseMove, moveBtn.dataset.hflip === '1');
    }
  });
  el.flipHouseBtn?.addEventListener('click', () => {
    state.placingFlipX = !state.placingFlipX;
  });
  el.petActionPetBtn?.addEventListener('click', () => {
    if (!state.selectedPetKey) return;
    const pet = state.pets.find((p) => petKey(p.ownerId, p.petId) === state.selectedPetKey);
    if (!pet) return;
    state.socket?.emit('petheaven:petInteract', {
      ownerId: pet.ownerId,
      petId: pet.petId,
      action: 'pet',
      actorName: state.myName,
    });
  });
  el.petActionTeaseBtn?.addEventListener('click', () => {
    if (!state.selectedPetKey) return;
    const pet = state.pets.find((p) => petKey(p.ownerId, p.petId) === state.selectedPetKey);
    if (!pet) return;
    state.socket?.emit('petheaven:petInteract', {
      ownerId: pet.ownerId,
      petId: pet.petId,
      action: 'tease',
      actorName: state.myName,
    });
  });
  el.cancelPlaceBtn?.addEventListener('click', exitPlaceMode);

  el.petStatusForm?.addEventListener('submit', (evt) => {
    evt.preventDefault();
    const text = String(el.petStatusInput?.value || '').trim();
    if (!text || !state.myTelegramId) return;
    const myPets = state.pets.filter((p) => String(p.ownerId) === String(state.myTelegramId));
    const activePet = myPets.find((p) => p.petId === state.controlledPetId) || myPets[0];
    if (!activePet) return;
    state.controlledPetId = activePet.petId;
    activePet.speechText = `💬 ${text}`;
    activePet.speechUntil = performance.now() + 30000;
    state.socket?.emit('petheaven:petSay', {
      ownerId: state.myTelegramId,
      petId: activePet.petId,
      text,
    });
    if (el.petStatusInput) el.petStatusInput.value = '';
    el.petStatusInput?.blur();
  });

  el.petSheetFoods?.addEventListener('click', async (evt) => {
    const btn = evt.target.closest('[data-feed-food]');
    if (!btn || btn.disabled || state.busy || !state.selectedPetKey) return;
    const foodId = btn.dataset.feedFood;
    const pet = state.pets.find((p) => petKey(p.ownerId, p.petId) === state.selectedPetKey);
    if (!pet) return;
    state.busy = true;
    try {
      const data = await postJson('/api/pet-heaven/feed', {
        ownerId: pet.ownerId,
        petId: pet.petId,
        foodId,
      });
      if (!data.success) {
        showToast(data.message || 'Không thể cho Pet ăn.', 'error');
      } else {
        state.myFoodInventory[foodId] = Number(data.remainingQty || 0);
        showToast(data.message || 'Cho ăn thành công!', 'success');
        renderPetSheet(pet);
      }
    } catch (_) {
      showToast('Lỗi kết nối khi cho Pet ăn!', 'error');
    } finally {
      state.busy = false;
    }
  });

  el.houseSheetList?.addEventListener('click', (evt) => {
    const btn = evt.target.closest('[data-pick-house]');
    if (!btn) return;
    enterPlaceMode(btn.dataset.pickHouse);
  });

  el.confirmPlaceBtn?.addEventListener('click', async () => {
    if (!state.placingHouseId || state.busy) return;
    const check = validatePlacementClient(state.ghostPos.x, state.ghostPos.y);
    if (!check.valid) {
      showToast(check.reason, 'error');
      return;
    }
    state.busy = true;
    updatePlaceHint();
    try {
      const data = await postJson('/api/pet-heaven/place-house', {
        houseId: state.placingHouseId,
        posX: state.ghostPos.x,
        posY: state.ghostPos.y,
        flipX: state.placingFlipX,
      });
      if (!data.success) {
        showToast(data.message || 'Không thể đặt nhà tại đây.', 'error');
      } else {
        state.myPlacedHouse = data.placedHouse || null;
        showToast(data.message || 'Đặt Pet House thành công!', 'success');
        exitPlaceMode();
      }
    } catch (_) {
      showToast('Lỗi kết nối khi đặt nhà!', 'error');
    } finally {
      state.busy = false;
      updatePlaceHint();
    }
  });

  el.removeHouseBtn?.addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    try {
      const data = await postJson('/api/pet-heaven/remove-house', {});
      if (data.success) {
        state.myPlacedHouse = null;
        showToast(data.message || 'Đã thu hồi nhà về kho!', 'success');
        el.houseSheet.classList.add('hidden');
      } else {
        showToast(data.message || 'Không thể thu hồi nhà.', 'error');
      }
    } catch (_) {
      showToast('Lỗi kết nối!', 'error');
    } finally {
      state.busy = false;
    }
  });

  let panAnimId = 0;
  function panCameraTo(tx, ty) {
    if (panAnimId) cancelAnimationFrame(panAnimId);
    const sx = state.camera.x;
    const sy = state.camera.y;
    const start = performance.now();
    const duration = 380;
    function step(now) {
      const p = Math.min(1, (now - start) / duration);
      const ease = 1 - Math.pow(1 - p, 3);
      state.camera.x = sx + (tx - sx) * ease;
      state.camera.y = sy + (ty - sy) * ease;
      if (p < 1) {
        panAnimId = requestAnimationFrame(step);
      } else {
        panAnimId = 0;
      }
    }
    panAnimId = requestAnimationFrame(step);
  }

  el.findMyPetBtn?.addEventListener('click', () => {
    const myPets = state.pets.filter((p) => String(p.ownerId) === String(state.myTelegramId));
    if (!myPets.length) {
      showToast('Bạn chưa có Pet nào trên đảo!', 'info', 2500);
      return;
    }
    const target = myPets[0];
    panCameraTo(target.x, target.y);
    target.happyUntil = Math.max(target.happyUntil || 0, performance.now() + 1800);
    showToast(`📍 Đã tìm thấy ${target.petName || 'Pet của bạn'}!`, 'success', 2000);
  });

  // Biome quick-jump buttons
  const BIOME_CENTERS = {
    park: { x: 780, y: 620 },
    forest: { x: 1680, y: 420 },
    desert: { x: 720, y: 1380 },
    swamp: { x: 1620, y: 1170 },
  };
  document.querySelectorAll('[data-biome]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = BIOME_CENTERS[btn.dataset.biome];
      if (!target) return;
      panCameraTo(target.x, target.y);
      if (state.placingHouseId) {
        state.ghostPos = { x: target.x, y: target.y };
        updatePlaceHint();
      }
      document.querySelectorAll('[data-biome]').forEach((b) => b.classList.toggle('is-active', b === btn));
    });
  });

  // Pointer drag (pan camera OR drag ghost house) + tap pet
  let pointerDown = false;
  let draggingGhost = false;
  let dragStart = { x: 0, y: 0 };
  let camStart = { x: 0, y: 0 };
  let movedDist = 0;

  function screenToWorld(sx, sy) {
    return {
      x: sx - viewW / 2 + state.camera.x,
      y: sy - viewH / 2 + state.camera.y,
    };
  }

  canvas.addEventListener('pointerdown', (evt) => {
    pointerDown = true;
    movedDist = 0;
    dragStart = { x: evt.clientX, y: evt.clientY };
    camStart = { x: state.camera.x, y: state.camera.y };
    if (state.placingHouseId) {
      const wp = screenToWorld(evt.clientX, evt.clientY);
      if (Math.hypot(wp.x - state.ghostPos.x, wp.y - state.ghostPos.y) < 75) {
        draggingGhost = true;
      } else {
        draggingGhost = false;
      }
    } else {
      draggingGhost = false;
    }
    canvas.classList.add('is-dragging');
    canvas.setPointerCapture(evt.pointerId);
  });

  canvas.addEventListener('pointermove', (evt) => {
    if (!pointerDown) return;
    const dx = evt.clientX - dragStart.x;
    const dy = evt.clientY - dragStart.y;
    movedDist = Math.max(movedDist, Math.hypot(dx, dy));

    if (state.placingHouseId && draggingGhost) {
      const wp = screenToWorld(evt.clientX, evt.clientY);
      state.ghostPos.x = Math.round(Math.max(80, Math.min(state.world.width - 80, wp.x)));
      state.ghostPos.y = Math.round(Math.max(80, Math.min(state.world.height - 80, wp.y)));
      updatePlaceHint();
    } else {
      state.camera.x = Math.max(0, Math.min(state.world.width, camStart.x - dx));
      state.camera.y = Math.max(0, Math.min(state.world.height, camStart.y - dy));
    }
  });

  canvas.addEventListener('pointerup', (evt) => {
    if (!pointerDown) return;
    pointerDown = false;
    canvas.classList.remove('is-dragging');
    if (movedDist < 10) {
      const wp = screenToWorld(evt.clientX, evt.clientY);
      if (state.placingHouseId) {
        state.ghostPos.x = Math.round(wp.x);
        state.ghostPos.y = Math.round(wp.y);
        updatePlaceHint();
      } else {
        // Check if user tapped a Pet
        let hitPet = null;
        let bestD = 48;
        for (const p of state.pets) {
          const d = Math.hypot(wp.x - p.x, wp.y - (p.y - 16));
          if (d < bestD) {
            bestD = d;
            hitPet = p;
          }
        }
        if (hitPet) {
          if (String(hitPet.ownerId) === String(state.myTelegramId)) {
            state.controlledPetId = hitPet.petId;
          }
          renderHouseActionSheet(null);
          renderPetSheet(hitPet);
        } else {
          // Kiểm tra xem người dùng có bấm vào Pet House nào không
          const hitHouse = state.houses.find((h) => Math.hypot(wp.x - h.posX, wp.y - (h.posY - 35)) < 110);
          if (hitHouse) {
            renderHouseActionSheet(hitHouse);
            draggingGhost = false;
            return;
          }
          renderHouseActionSheet(null);
          renderPetSheet(null);
          // Nếu user sở hữu Pet -> chạm đất trống để điều khiển Pet chạy tới đó (giữ quyền điều khiển 30s)
          const myPets = state.pets.filter((p) => String(p.ownerId) === String(state.myTelegramId));
          const activePet = myPets.find((p) => p.petId === state.controlledPetId) || myPets[0];
          if (activePet && activePet.isHungry) {
            showToast(`🍖 ${activePet.displayName} đang đói mệt nên ngồi nghỉ 1 chỗ! Hãy chạm vào bé để cho ăn nhé.`);
            return;
          }
          if (activePet && !isBlockedForPet(wp.x, wp.y, 12, activePet)) {
            activePet.isResting = false;
            state.controlledPetId = activePet.petId;
            const tx = Math.round(Math.max(45, Math.min(state.world.width - 45, wp.x)));
            const ty = Math.round(Math.max(45, Math.min(state.world.height - 45, wp.y)));
            activePet.targetX = tx;
            activePet.targetY = ty;
            activePet.manualUntil = performance.now() + 30000;
            state.moveMarker = { x: tx, y: ty, until: performance.now() + 1200 };
            state.socket?.emit('petheaven:movePet', {
              ownerId: state.myTelegramId,
              petId: activePet.petId,
              targetX: tx,
              targetY: ty,
            });
          }
        }
      }
    }
    draggingGhost = false;
  });

  window.addEventListener('keydown', (evt) => {
    if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) return;
    const k = evt.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      state.keysDown.add(k);
    }
  });
  window.addEventListener('keyup', (evt) => {
    state.keysDown.delete(evt.key.toLowerCase());
  });

  // ==================== 2D GHIBLI RENDERER ====================
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let dpr = Math.min(2, window.devicePixelRatio || 1);
  function resizeCanvas() {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(viewW * dpr);
    canvas.height = Math.floor(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resizeCanvas);
  resizeCanvas();

  function drawGhibliGround(t) {
    const W = state.world.width;
    const H = state.world.height;
    const halfW = W / 2;
    const halfH = H / 2;

    if (mapImage.complete && mapImage.naturalWidth > 0) {
      ctx.drawImage(mapImage, 0, 0, W, H);
    } else {
      // Fallback màu nền mềm trong lúc ảnh .webp đang tải
      ctx.fillStyle = '#7ec850';
      ctx.fillRect(0, 0, halfW, halfH);
      ctx.fillStyle = '#4e944f';
      ctx.fillRect(halfW, 0, halfW, halfH);
      ctx.fillStyle = '#e8c47a';
      ctx.fillRect(0, halfH, halfW, halfH);
      ctx.fillStyle = '#526b4e';
      ctx.fillRect(halfW, halfH, halfW, halfH);
    }

    // Hiệu ứng lấp lánh nhẹ trên mặt nước hồ đầm lầy & sóng ven đảo
    ctx.save();
    for (const wz of state.world.waterZones || []) {
      const phase = (t * 0.7) % 1;
      ctx.strokeStyle = `rgba(224, 242, 254, ${0.28 * (1 - phase)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(wz.cx, wz.cy, wz.rx * (0.45 + phase * 0.42), wz.ry * (0.45 + phase * 0.42), 0, 0, Math.PI * 2);
      ctx.stroke();

      for (let i = 0; i < 4; i++) {
        const sx = wz.cx + Math.sin(t * 1.1 + i * 1.7) * (wz.rx * 0.55);
        const sy = wz.cy + Math.cos(t * 0.9 + i * 2.1) * (wz.ry * 0.45);
        const alpha = 0.25 + 0.35 * Math.abs(Math.sin(t * 2.2 + i));
        ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.ellipse(sx, sy, 6, 2.2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    // Nhãn 4 vùng có viền stroke đậm dễ đọc trên mọi nền
    ctx.save();
    ctx.font = `800 20px ${FONT_FAMILY}`;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillStyle = '#ffffff';
    const labels = [
      ['🌳 CÔNG VIÊN VUI CHƠI', 64, 72],
      ['🌲 RỪNG CÂY GHIBLI', halfW + 64, 72],
      ['🏜️ SA MẠC HOÀNG HÔN', 64, halfH + 72],
      ['🐸 ĐẦM LẦY HUYỀN BÍ', halfW + 64, halfH + 72],
    ];
    for (const [text, lx, ly] of labels) {
      ctx.strokeText(text, lx, ly);
      ctx.fillText(text, lx, ly);
    }
    ctx.restore();
  }

  function drawSwampFrogs(t) {
    for (const f of swampFrogs) {
      const cycle = (t + f.phase) % 4.2;
      const hop = cycle < 0.45 ? Math.sin((cycle / 0.45) * Math.PI) * 10 : 0;
      const blink = cycle > 2.2 && cycle < 2.38;
      const croak = cycle > 3.1 && cycle < 3.65;
      const fx = f.x;
      const fy = f.y - hop;

      ctx.save();
      // Shadow
      ctx.beginPath();
      ctx.ellipse(f.x, f.y + 5, 11, 5, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.24)';
      ctx.fill();

      // Body
      ctx.translate(fx, fy);
      ctx.scale(f.facing, 1);
      ctx.fillStyle = '#4ade80';
      ctx.strokeStyle = '#166534';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(0, 0, 11, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Belly
      ctx.fillStyle = '#dcfce7';
      ctx.beginPath();
      ctx.ellipse(2, 2, 6, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Eyes
      ctx.fillStyle = '#4ade80';
      ctx.beginPath();
      ctx.arc(-4, -7, 4, 0, Math.PI * 2);
      ctx.arc(4, -7, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      if (blink) {
        ctx.fillRect(-6, -7, 4, 1.5);
        ctx.fillRect(2, -7, 4, 1.5);
      } else {
        ctx.beginPath();
        ctx.arc(-3.5, -7, 1.8, 0, Math.PI * 2);
        ctx.arc(4.5, -7, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      if (croak) {
        ctx.save();
        ctx.font = `700 11px ${FONT_FAMILY}`;
        ctx.fillStyle = '#fef08a';
        ctx.strokeStyle = 'rgba(15,23,42,0.8)';
        ctx.lineWidth = 3;
        ctx.strokeText('♪', fx + 12, fy - 12);
        ctx.fillText('♪', fx + 12, fy - 12);
        ctx.restore();
      }
    }
  }

  function drawButterflies(t) {
    for (const b of butterflies) {
      const ang = t * b.speed + b.phase;
      const bx = b.cx + Math.cos(ang) * b.rx;
      const by = b.cy + Math.sin(ang * 1.4) * b.ry;
      const flap = 0.25 + 0.75 * Math.abs(Math.sin(t * 14 + b.phase));

      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(Math.sin(ang) * 0.3);
      ctx.fillStyle = b.color;
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.45)';
      ctx.lineWidth = 0.9;
      // Left & Right wings
      ctx.beginPath();
      ctx.ellipse(-4 * flap, -1, 5.5 * flap, 3.8, -0.35, 0, Math.PI * 2);
      ctx.ellipse(4 * flap, -1, 5.5 * flap, 3.8, 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawObstacle(obs, t) {
    const { x, y, type } = obs;
    // Soft ground shadow
    ctx.beginPath();
    ctx.ellipse(x, y + 12, obs.r * 0.85, obs.r * 0.42, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fill();

    if (type === 'park_tree' || type === 'forest_tree' || type === 'swamp_tree') {
      ctx.fillStyle = '#6b4423';
      ctx.fillRect(x - 10, y - 20, 20, 34);
      const sway = Math.sin(t * 1.4 + x * 0.01) * 3;
      ctx.fillStyle = type === 'forest_tree' ? '#2d6a4f' : type === 'swamp_tree' ? '#3a5a40' : '#40916c';
      ctx.beginPath();
      ctx.arc(x + sway, y - 38, obs.r * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = type === 'forest_tree' ? '#52b788' : '#74c69d';
      ctx.beginPath();
      ctx.arc(x - 12 + sway, y - 48, obs.r * 0.52, 0, Math.PI * 2);
      ctx.fill();
    } else if (type === 'swing') {
      ctx.strokeStyle = '#7c4d2b';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(x - 32, y + 12);
      ctx.lineTo(x - 24, y - 34);
      ctx.lineTo(x + 24, y - 34);
      ctx.lineTo(x + 32, y + 12);
      ctx.stroke();
      ctx.strokeStyle = '#e5e7eb';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - 10, y - 34);
      ctx.lineTo(x - 10, y - 4);
      ctx.moveTo(x + 10, y - 34);
      ctx.lineTo(x + 10, y - 4);
      ctx.stroke();
      ctx.fillStyle = '#d97706';
      ctx.fillRect(x - 16, y - 6, 32, 7);
    } else if (type === 'bench') {
      ctx.fillStyle = '#92400e';
      ctx.fillRect(x - 28, y - 10, 56, 16);
      ctx.fillStyle = '#b45309';
      ctx.fillRect(x - 28, y - 20, 56, 8);
    } else if (type === 'flower_bed') {
      ctx.fillStyle = '#5c4033';
      ctx.beginPath();
      ctx.ellipse(x, y, 36, 22, 0, 0, Math.PI * 2);
      ctx.fill();
      const colors = ['#fb7185', '#fbbf24', '#c084fc', '#f472b6', '#fde047'];
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        ctx.fillStyle = colors[i % colors.length];
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * 18, y + Math.sin(a) * 9, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (type === 'mushroom_cluster') {
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(x - 6, y - 6, 12, 18);
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(x, y - 8, 18, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(x - 6, y - 14, 3, 0, Math.PI * 2);
      ctx.arc(x + 6, y - 12, 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (type === 'cactus') {
      ctx.fillStyle = '#2f855a';
      ctx.fillRect(x - 8, y - 34, 16, 46);
      ctx.fillRect(x - 22, y - 22, 14, 8);
      ctx.fillRect(x - 22, y - 32, 8, 14);
      ctx.fillRect(x + 8, y - 18, 14, 8);
      ctx.fillRect(x + 14, y - 28, 8, 14);
    } else if (type === 'desert_rock') {
      ctx.fillStyle = '#b7794a';
      ctx.beginPath();
      ctx.ellipse(x, y - 6, 36, 24, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d69e6c';
      ctx.beginPath();
      ctx.ellipse(x - 8, y - 12, 18, 10, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (type === 'palm_tree') {
      ctx.fillStyle = '#8b5a2b';
      ctx.fillRect(x - 6, y - 34, 12, 46);
      ctx.fillStyle = '#38a169';
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        ctx.beginPath();
        ctx.ellipse(x + Math.cos(a) * 20, y - 34 + Math.sin(a) * 10, 22, 7, a, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (type === 'bridge') {
      ctx.fillStyle = '#8b5a2b';
      ctx.fillRect(x - 42, y - 18, 84, 36);
      ctx.strokeStyle = '#5c3a1e';
      ctx.lineWidth = 3;
      for (let i = -30; i <= 30; i += 15) {
        ctx.beginPath();
        ctx.moveTo(x + i, y - 18);
        ctx.lineTo(x + i, y + 18);
        ctx.stroke();
      }
    }
  }

  function drawPetHouse(house, isGhost = false, ghostValid = true) {
    const x = house.posX;
    const y = house.posY;
    ctx.save();
    if (isGhost) {
      ctx.beginPath();
      ctx.arc(x, y, 54, 0, Math.PI * 2);
      ctx.fillStyle = ghostValid ? 'rgba(34, 197, 94, 0.35)' : 'rgba(239, 68, 68, 0.42)';
      ctx.fill();
      ctx.strokeStyle = ghostValid ? '#4ade80' : '#f87171';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.globalAlpha = 0.85;
    }

    // Vẽ ảnh 2D Ghibli thật của Pet House (hỗ trợ xoay Trái/Phải)
    const hCat = state.houseCatalog.find((c) => c.id === house.houseId);
    const imgUrl = house.imageUrl || hCat?.imageUrl || '';
    const sprite = getHouseSpriteCanvas(imgUrl);
    if (sprite && sprite.ready && sprite.canvas) {
      ctx.save();
      ctx.translate(x, y - 55);
      if (house.flipX) ctx.scale(-1, 1);
      ctx.drawImage(sprite.canvas, -130, -130, 260, 260);
      ctx.restore();
    }

    // Nhãn nếu có Pet đang ở bên trong nhà
    if (!isGhost) {
      const insideCount = state.pets.filter((p) => String(p.ownerId) === String(house.telegramId) && p.isInsideHouse).length;
      if (insideCount > 0) {
        ctx.font = `700 11.5px ${FONT_FAMILY}`;
        ctx.textAlign = 'center';
        const bTxt = `🐾 ${insideCount} Pet đang nghỉ trong nhà 💤`;
        const bw = ctx.measureText(bTxt).width + 16;
        ctx.fillStyle = 'rgba(30, 41, 59, 0.88)';
        ctx.beginPath();
        ctx.roundRect(x - bw / 2, y - 160, bw, 22, 11);
        ctx.fill();
        ctx.fillStyle = '#fde68a';
        ctx.fillText(bTxt, x, y - 145);
      }
    }

    // Label
    if (!isGhost && house.ownerName) {
      ctx.font = `700 12.5px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
      const txt = `🏠 Nhà của ${house.ownerName}`;
      const tw = ctx.measureText(txt).width + 16;
      ctx.beginPath();
      ctx.roundRect(x - tw / 2, y + 54, tw, 22, 11);
      ctx.fill();
      ctx.fillStyle = '#fef3c7';
      ctx.fillText(txt, x, y + 69);
    }
    ctx.restore();
  }

  function drawPet(p, nowMs, t) {
    if (p.isInsideHouse) return; // Pet đang nghỉ bên trong Pet House
    const img = getSpriteImage(p.spriteUrl);
    const scale = petScaleForLevel(p.level);
    const baseSize = 56 * scale;
    const isHappy = nowMs < (p.happyUntil || 0);
    const isAngry = nowMs < (p.angryUntil || 0);
    const isMoving = Math.hypot(p.targetX - p.x, p.targetY - p.y) > 4 || nowMs < (p.keyMovingUntil || 0);
    const isSleeping = (p.isResting || nowMs < (p.autoSleepUntil || 0)) && !isMoving && !isHappy && !isAngry;

    const totalRows = (img && img.complete && img.naturalWidth > 0)
      ? (img.naturalHeight > img.naturalWidth * 1.7 ? 8 : (img.naturalHeight > img.naturalWidth * 1.2 ? 6 : 4))
      : 6;

    let row = 0; // idle
    let bounceY = 0;
    if (isAngry) {
      row = 5; // angry
      bounceY = -Math.abs(Math.sin(t * 14)) * 5;
    } else if (isHappy) {
      row = 1; // happy
      bounceY = -Math.abs(Math.sin(t * 9)) * 12;
    } else if (isSleeping) {
      row = 4; // sleep
    } else if (p.isHungry) {
      row = 2; // sad
    } else if (isMoving) {
      row = 3; // walk
    }

    const frame = Math.floor(t * (isAngry ? 8 : isHappy ? 7 : isSleeping ? 2.5 : isMoving ? 6 : 3.5)) % 4;

    const inWater = isAquaticPet(p) && isPointInWater(p.x, p.y, -4);
    const isBird = isAerialPet(p);
    const alt = isBird ? (Number(p.altitude) || 8) + (isMoving ? Math.sin(t * 7) * 3.5 : Math.sin(t * 3) * 1.5) : 0;

    ctx.save();
    if (inWater) {
      // Hiệu ứng sóng nước động xung quanh sinh vật thủy sinh khi lội xuống nước
      const rippleA = (t * 0.9) % 1;
      const rippleB = (t * 0.9 + 0.5) % 1;
      for (const prog of [rippleA, rippleB]) {
        ctx.beginPath();
        ctx.ellipse(p.x, p.y + 2, (16 + prog * 18) * scale, (6 + prog * 7) * scale, 0, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(224, 242, 254, ${(1 - prog) * 0.72})`;
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    } else {
      // Shadow (ôm sát chân Pet; thu nhỏ và mờ dần khi Chim Xanh bay lên cao)
      const shadowScale = isBird ? Math.max(0.5, 1 - alt / 85) : 1;
      const shadowAlpha = isBird ? Math.max(0.1, 0.24 - alt / 320) : 0.24;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + 1, 16 * scale * shadowScale, 6.5 * scale * shadowScale, 0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(0,0,0,${shadowAlpha.toFixed(2)})`;
      ctx.fill();
    }

    // Level aura
    if (p.level >= 2 && !inWater) {
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + 1, 20 * scale, 8.5 * scale, 0, 0, Math.PI * 2);
      ctx.strokeStyle = p.level >= 5 ? '#f472b6' : p.level >= 4 ? '#facc15' : p.level >= 3 ? '#a855f7' : '#38bdf8';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Draw sprite frame from 6x4 right-facing sheet (lật ngang khi đi sang trái)
    if (img && img.complete && img.naturalWidth > 0) {
      const fw = img.naturalWidth / 4;
      const fh = img.naturalHeight / totalRows;
      if (inWater) {
        const visibleRatio = 0.54;
        const bob = Math.sin(t * 4.2 + p.x * 0.02) * 1.8;
        const drawH = baseSize * visibleRatio;
        ctx.translate(p.x, p.y - drawH * 0.45 + bounceY + bob);
        if (p.dirX < 0) ctx.scale(-1, 1);
        ctx.drawImage(img, frame * fw, row * fh, fw, fh * visibleRatio, -baseSize / 2, -drawH / 2, baseSize, drawH);
      } else {
        ctx.translate(p.x, p.y - baseSize * 0.36 + bounceY - alt);
        if (p.dirX < 0) ctx.scale(-1, 1);
        ctx.drawImage(img, frame * fw, row * fh, fw, fh, -baseSize / 2, -baseSize / 2, baseSize, baseSize);
      }
    }
    ctx.restore();

    // Nameplate (hiển thị trên đầu Pet)
    ctx.save();
    ctx.font = `700 12px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    const label = `${p.displayName} Lv.${p.level}`;
    const tw = ctx.measureText(label).width + 14;
    const headTopY = inWater
      ? (p.y - baseSize * 0.52 + bounceY)
      : (p.y - baseSize * 0.84 + bounceY - alt);
    const nameY = headTopY - 22;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.beginPath();
    ctx.roundRect(p.x - tw / 2, nameY, tw, 19, 9.5);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, p.x, nameY + 13.5);

    // Speech bubble (Status / Thank you / Hungry)
    if (nowMs < p.speechUntil && p.speechText) {
      ctx.font = `700 12.5px ${FONT_FAMILY}`;
      const sw = ctx.measureText(p.speechText).width + 20;
      const sy = nameY - 28;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.beginPath();
      ctx.roundRect(p.x - sw / 2, sy, sw, 24, 12);
      ctx.fill();
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // Little speech tail
      ctx.beginPath();
      ctx.moveTo(p.x - 5, sy + 24);
      ctx.lineTo(p.x, sy + 29);
      ctx.lineTo(p.x + 5, sy + 24);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#065f46';
      ctx.fillText(p.speechText, p.x, sy + 16.5);
    } else if (p.isResting && !isMoving) {
      ctx.font = `700 12px ${FONT_FAMILY}`;
      const sy = nameY - 8 + Math.sin(t * 2.2) * 4;
      ctx.fillStyle = 'rgba(224, 231, 255, 0.96)';
      ctx.beginPath();
      ctx.roundRect(p.x - 24, sy, 48, 22, 11);
      ctx.fill();
      ctx.fillStyle = '#3730a3';
      ctx.fillText('💤 Zzz', p.x, sy + 15);
    } else if (p.isHungry) {
      ctx.font = `700 11.5px ${FONT_FAMILY}`;
      const sy = p.y - baseSize - 8 + Math.sin(t * 3) * 3;
      ctx.fillStyle = 'rgba(254, 226, 226, 0.96)';
      ctx.beginPath();
      ctx.roundRect(p.x - 28, sy, 56, 22, 11);
      ctx.fill();
      ctx.fillStyle = '#b91c1c';
      ctx.fillText('🍖 Đói!', p.x, sy + 15);
    }
    ctx.restore();
  }

  let lastTs = performance.now();
  function loop(nowMs) {
    const dt = Math.min(0.05, (nowMs - lastTs) / 1000);
    lastTs = nowMs;
    const t = nowMs / 1000;

    // Keyboard movement (WASD / Arrow keys) for owner's active Pet
    if (state.keysDown.size > 0 && state.myTelegramId) {
      let kx = 0;
      let ky = 0;
      if (state.keysDown.has('a') || state.keysDown.has('arrowleft')) kx -= 1;
      if (state.keysDown.has('d') || state.keysDown.has('arrowright')) kx += 1;
      if (state.keysDown.has('w') || state.keysDown.has('arrowup')) ky -= 1;
      if (state.keysDown.has('s') || state.keysDown.has('arrowdown')) ky += 1;
      if (kx !== 0 || ky !== 0) {
        const myPets = state.pets.filter((p) => String(p.ownerId) === String(state.myTelegramId));
        const activePet = myPets.find((p) => p.petId === state.controlledPetId) || myPets[0];
        if (activePet && activePet.isHungry) {
          if (nowMs - state.lastKeyEmitAt > 1800) {
            state.lastKeyEmitAt = nowMs;
            showToast(`🍖 ${activePet.displayName} đang đói nên không muốn di chuyển, hãy cho bé ăn!`);
          }
        } else if (activePet) {
          state.controlledPetId = activePet.petId;
          const len = Math.hypot(kx, ky) || 1;
          const step = 110 * dt;
          const nx = Math.max(40, Math.min(state.world.width - 40, activePet.x + (kx / len) * step));
          const ny = Math.max(40, Math.min(state.world.height - 40, activePet.y + (ky / len) * step));
          if (!isBlockedForPet(nx, ny, 12, activePet)) {
            activePet.x = nx;
            activePet.y = ny;
            activePet.targetX = nx;
            activePet.targetY = ny;
            activePet.keyMovingUntil = nowMs + 180;
            activePet.isResting = false;
            activePet.isInsideHouse = false;
            activePet.restMode = 'play';
            if (kx !== 0) activePet.dirX = kx > 0 ? 1 : -1;
            activePet.manualUntil = nowMs + 30000;
            if (nowMs - state.lastKeyEmitAt > 140) {
              state.lastKeyEmitAt = nowMs;
              state.socket?.emit('petheaven:movePet', {
                ownerId: state.myTelegramId,
                petId: activePet.petId,
                targetX: Math.round(nx),
                targetY: Math.round(ny),
              });
            }
          }
        }
      }
    }

    // Update roaming pets (AI tự chủ: tự đi dạo, tự ngủ hoặc tự vào nhà khi không bị điều khiển >30s)
    for (const p of state.pets) {
      if (nowMs < (p.happyUntil || 0) || nowMs < (p.angryUntil || 0)) continue;
      const isManual = nowMs < (p.manualUntil || 0);
      if (p.isInsideHouse) {
        if (!isManual && nowMs > (p.autoInsideUntil || 0)) {
          p.isInsideHouse = false;
          p.restMode = 'play';
          p.waitUntil = nowMs + 600;
        }
        continue;
      }
      if (!isManual && nowMs < (p.autoSleepUntil || 0)) continue;

      // Khi Pet bị đói -> ưu tiên ngồi/nằm nghỉ 1 chỗ, không tự di chuyển cho tới khi được cho ăn
      if (p.isHungry) {
        p.targetX = p.x;
        p.targetY = p.y;
        if (isAerialPet(p)) p.altitude = 0;
        continue;
      }

      const dx = p.targetX - p.x;
      const dy = p.targetY - p.y;
      const dist = Math.hypot(dx, dy);
      const isMovingNow = dist > 4;

      // Chim xanh tăng độ cao bay khi di chuyển trong Pet Heaven
      if (isAerialPet(p)) {
        const targetAlt = isMovingNow ? 38 : 8;
        const curAlt = Number(p.altitude) || 8;
        p.altitude = curAlt + (targetAlt - curAlt) * Math.min(1, dt * 4.5);
      }

      if (isMovingNow) {
        const speed = isManual ? 92 : (p.isHungry ? 18 : 34);
        const step = Math.min(dist, speed * dt);
        const nextX = p.x + (dx / dist) * step;
        const nextY = p.y + (dy / dist) * step;
        if (p.restMode === 'inside' || !isBlockedForPet(nextX, nextY, 10, p)) {
          p.x = nextX;
          p.y = nextY;
          if (Math.abs(dx) > 1) p.dirX = dx >= 0 ? 1 : -1;
        } else {
          p.targetX = p.x;
          p.targetY = p.y;
          p.waitUntil = nowMs + 800;
        }
      } else {
        if (p.restMode === 'inside') {
          p.isInsideHouse = true;
          if (!isManual) p.autoInsideUntil = nowMs + 14000 + Math.random() * 10000;
          continue;
        }
        if (!isManual && nowMs > p.waitUntil) {
          const home = state.houses.find((h) => String(h.telegramId) === String(p.ownerId));
          const roll = Math.random();
          const sleepChance = state.isNight ? 0.28 : 0.12;
          if (roll < sleepChance) {
            p.autoSleepUntil = nowMs + 12000 + Math.random() * 10000;
            p.waitUntil = p.autoSleepUntil + 1200;
          } else if (home && roll < sleepChance + 0.12) {
            p.restMode = 'inside';
            p.targetX = home.posX;
            p.targetY = home.posY + 12;
          } else {
            const swampBias = isAquaticPet(p);
            const anchorX = home ? home.posX : (swampBias ? 1620 : p.x);
            const anchorY = home ? home.posY + 75 : (swampBias ? 1170 : p.y);
            const nextPt = randomSafePointNear(anchorX, anchorY, home ? 180 : (swampBias ? 280 : 220), p);
            p.targetX = nextPt.x;
            p.targetY = nextPt.y;
            p.waitUntil = nowMs + 2200 + Math.random() * 3500;
          }
        }
      }
    }

    // Camera mượt mà bám theo Pet đang được người chơi điều khiển
    if (!pointerDown && !panAnimId && state.controlledPetId) {
      const ctrlPet = state.pets.find(
        (p) => String(p.ownerId) === String(state.myTelegramId) && p.petId === state.controlledPetId
      );
      if (ctrlPet && nowMs < (ctrlPet.manualUntil || 0)) {
        const isMovingCtrl = Math.hypot(ctrlPet.targetX - ctrlPet.x, ctrlPet.targetY - ctrlPet.y) > 4 || state.keysDown.size > 0;
        if (isMovingCtrl) {
          state.camera.x += (ctrlPet.x - state.camera.x) * Math.min(1, dt * 6);
          state.camera.y += (ctrlPet.y - state.camera.y) * Math.min(1, dt * 6);
        }
      }
    }

    // Update particles
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const pt = state.particles[i];
      pt.life += dt;
      pt.y += pt.vy * dt;
      if (pt.life >= pt.maxLife) state.particles.splice(i, 1);
    }

    // Clear & camera transform (HiDPI aware)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewW, viewH);
    ctx.save();
    ctx.translate(viewW / 2 - state.camera.x, viewH / 2 - state.camera.y);

    drawGhibliGround(t);
    drawSwampFrogs(t);

    // Tap destination ripple marker
    if (state.moveMarker && nowMs < state.moveMarker.until) {
      const prog = 1 - (state.moveMarker.until - nowMs) / 1200;
      ctx.save();
      ctx.beginPath();
      ctx.arc(state.moveMarker.x, state.moveMarker.y, 10 + prog * 22, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(167, 243, 208, ${(1 - prog) * 0.9})`;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    // Y-sort houses and pets (chỉ vẽ vật thể hình học fallback nếu ảnh map .webp chưa tải xong)
    const drawables = [];
    if (!(mapImage.complete && mapImage.naturalWidth > 0)) {
      for (const obs of state.world.obstacles || []) {
        drawables.push({ y: obs.y, draw: () => drawObstacle(obs, t) });
      }
    }
    for (const h of state.houses) {
      drawables.push({ y: h.posY, draw: () => drawPetHouse(h, false) });
    }
    for (const p of state.pets) {
      drawables.push({ y: p.y, draw: () => drawPet(p, nowMs, t) });
    }
    drawables.sort((a, b) => a.y - b.y);
    for (const item of drawables) item.draw();

    drawButterflies(t);

    // Ghost house in placement mode
    if (state.placingHouseId) {
      const hCat = state.houseCatalog.find((h) => h.id === state.placingHouseId) || { theme: 'park' };
      const check = validatePlacementClient(state.ghostPos.x, state.ghostPos.y);
      drawPetHouse({ ...hCat, posX: state.ghostPos.x, posY: state.ghostPos.y, flipX: state.placingFlipX }, true, check.valid);
    }

    // Heart burst particles
    ctx.font = '18px sans-serif';
    ctx.textAlign = 'center';
    for (const pt of state.particles) {
      ctx.globalAlpha = Math.max(0, 1 - pt.life / pt.maxLife);
      ctx.fillText(pt.text, pt.x, pt.y);
    }
    ctx.globalAlpha = 1;

    // Ambient Ghibli fireflies / petals
    for (const ap of state.ambientParticles) {
      ap.x = (ap.x + ap.speedX * dt + state.world.width) % state.world.width;
      ap.y = (ap.y + ap.speedY * dt + state.world.height) % state.world.height;
      const inSwamp = ap.x > 1200 && ap.y > 900;
      const glow = 0.45 + 0.5 * Math.sin(t * 3 + ap.phase);
      ctx.fillStyle = (inSwamp || state.isNight) ? `rgba(253, 224, 71, ${glow})` : `rgba(255, 255, 255, ${glow * 0.65})`;
      ctx.beginPath();
      ctx.arc(ap.x, ap.y, state.isNight ? ap.r * 1.35 : ap.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Hiệu ứng Ban đêm phong cách Ghibli (lớp phủ xanh tím dịu + ánh đèn vàng ấm cached từ từng Pet House)
    if (state.isNight) {
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 52, 0.44)';
      ctx.fillRect(0, 0, state.world.width, state.world.height);
      if (state.houses.length > 0) {
        const lampCanvas = getNightLampCanvas();
        ctx.globalCompositeOperation = 'lighter';
        for (const h of state.houses) {
          ctx.drawImage(lampCanvas, h.posX - 220, h.posY - 260);
        }
      }
      ctx.restore();
    }

    ctx.restore();
    rafId = document.hidden ? 0 : requestAnimationFrame(loop);
  }

  let rafId = 0;
  function startRenderLoop() {
    if (rafId || document.hidden) return;
    lastTs = performance.now();
    rafId = requestAnimationFrame(loop);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    } else {
      startRenderLoop();
    }
  });

  loadWorld();
  startRenderLoop();
})();
