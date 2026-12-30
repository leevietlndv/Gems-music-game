(() => {
  'use strict';

  const canvas = document.getElementById('sindesCanvas');
  const ctx = canvas.getContext('2d');
  const hudEl = document.getElementById('sindesHud');
  const waveBadge = document.getElementById('sindesWaveBadge');
  const weaponBadge = document.getElementById('sindesWeaponBadge');
  const hpFill = document.getElementById('sindesHpFill');
  const hpText = document.getElementById('sindesHpText');

  const joyEl = document.getElementById('sindesJoystick');
  const knobEl = document.getElementById('sindesJoystickKnob');
  const pickBtn = document.getElementById('sindesPickBtn');
  const atkBtn = document.getElementById('sindesAtkBtn');
  const sk1Btn = document.getElementById('sindesSk1Btn');
  const sk2Btn = document.getElementById('sindesSk2Btn');
  const dashBtn = document.getElementById('sindesDashBtn');
  const atkLabel = document.getElementById('sindesAtkLabel');
  const sk1Label = document.getElementById('sindesSk1Label');
  const sk2Label = document.getElementById('sindesSk2Label');
  const dashLabel = document.getElementById('sindesDashLabel');

  const boonModal = document.getElementById('sindesBoonModal');
  const boonTitle = document.getElementById('sindesBoonTitle');
  const boonGrid = document.getElementById('sindesBoonGrid');
  const overModal = document.getElementById('sindesOverModal');
  const overStats = document.getElementById('sindesOverStats');
  const overReward = document.getElementById('sindesOverReward');
  const restartBtn = document.getElementById('sindesRestartBtn');

  if (window.Telegram?.WebApp) {
    try {
      window.Telegram.WebApp.ready();
      window.Telegram.WebApp.expand();
    } catch {}
  }

  // ==================== WORLD & ARENA CONFIG ====================
  const WORLD_W = 1600;
  const WORLD_H = 1100;
  const ARENA_PAD = 90;

  const PILLARS = [
    { x: 520, y: 380, rx: 36, ry: 22, h: 120 },
    { x: 1080, y: 380, rx: 36, ry: 22, h: 120 },
    { x: 520, y: 740, rx: 36, ry: 22, h: 120 },
    { x: 1080, y: 740, rx: 36, ry: 22, h: 120 },
  ];

  // ==================== WEAPONS CATALOG ====================
  const WEAPONS = {
    sword: {
      id: 'sword',
      name: 'Kiếm Cổ',
      icon: '⚔️',
      color: '#38bdf8',
      atkCd: 0.34,
      sk1Cd: 4.0,
      sk2Cd: 5.0,
      sk1Name: 'Xoáy',
      sk2Name: 'Kiếm Khí',
    },
    bow: {
      id: 'bow',
      name: 'Cung Linh',
      icon: '🏹',
      color: '#4ade80',
      atkCd: 0.38,
      sk1Cd: 4.2,
      sk2Cd: 5.5,
      sk1Name: 'Mưa Tên',
      sk2Name: 'Xuyên Phá',
    },
    hammer: {
      id: 'hammer',
      name: 'Búa Lôi',
      icon: '🔨',
      color: '#facc15',
      atkCd: 0.62,
      sk1Cd: 4.8,
      sk2Cd: 6.0,
      sk1Name: 'Sấm Sét',
      sk2Name: 'Chấn Động',
    },
  };

  // 3 bệ vũ khí đặt ở phía trên trung tâm để người chơi lại gần nhặt / đổi bất cứ lúc nào
  const WEAPON_PEDESTALS = [
    { id: 'sword', x: WORLD_W / 2 - 140, y: WORLD_H / 2 - 165 },
    { id: 'bow', x: WORLD_W / 2, y: WORLD_H / 2 - 185 },
    { id: 'hammer', x: WORLD_W / 2 + 140, y: WORLD_H / 2 - 165 },
  ];

  // ==================== SPRITE LOADER ====================
  function loadSpriteSheet(url, rows, cols, opts = {}) {
    const sheet = { ready: false, canvas: null, rows, cols, cellW: 0, cellH: 0, inset: 0 };
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d', { willReadFrequently: true });
      octx.drawImage(img, 0, 0);

      if (/\.jpe?g(\?|$)/i.test(url)) {
        const imgData = octx.getImageData(0, 0, w, h);
        const d = imgData.data;
        const visited = new Uint8Array(w * h);
        const queue = new Int32Array(w * h);
        let qHead = 0;
        let qTail = 0;

        const isBg = (idx4) => {
          const r = d[idx4];
          const g = d[idx4 + 1];
          const b = d[idx4 + 2];
          const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
          const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
          return mn >= 175 && (mx - mn) <= 26;
        };

        const seed = (x, y) => {
          if (x < 0 || x >= w || y < 0 || y >= h) return;
          const pos = y * w + x;
          if (visited[pos]) return;
          if (isBg(pos * 4)) {
            visited[pos] = 1;
            queue[qTail++] = pos;
          }
        };

        for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
        for (let y = 0; y < h; y++) { seed(0, y); seed(w - 1, y); }
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const sx = Math.floor((c + 0.06) * (w / cols));
            const sy = Math.floor((r + 0.06) * (h / rows));
            seed(sx, sy);
            seed(Math.floor((c + 0.94) * (w / cols)), sy);
          }
        }

        while (qHead < qTail) {
          const pos = queue[qHead++];
          d[pos * 4 + 3] = 0;
          const x = pos % w;
          const y = (pos - x) / w;
          if (x + 1 < w) seed(x + 1, y);
          if (x - 1 >= 0) seed(x - 1, y);
          if (y + 1 < h) seed(x, y + 1);
          if (y - 1 >= 0) seed(x, y - 1);
        }

        // Chỉ xóa mảng trắng bị bao kín bên trong ở cột được chỉ định (ví dụ cột 1 = Cung Linh) để KHÔNG ăn vào ánh kim lưỡi Kiếm!
        if (typeof opts.removeInnerWhiteCol === 'number') {
          const cx0 = Math.floor(opts.removeInnerWhiteCol * (w / cols));
          const cx1 = Math.floor((opts.removeInnerWhiteCol + 1) * (w / cols));
          for (let py = 0; py < h; py++) {
            const rowOff = py * w;
            for (let px = cx0; px < cx1; px++) {
              const i = (rowOff + px) * 4;
              if (d[i + 3] === 0) continue;
              const r = d[i], g = d[i + 1], b = d[i + 2];
              const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
              const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
              if (mn >= 218 && (mx - mn) <= 16) {
                d[i + 3] = 0;
              }
            }
          }
        }

        octx.putImageData(imgData, 0, 0);
        sheet.inset = 5;
      }

      sheet.canvas = off;
      sheet.cellW = w / cols;
      sheet.cellH = h / rows;

      // AUTO-NORMALIZE:
      // Bước 1: Quét khung bao tổng (gMinX..gMaxX, gMinY..gMaxY) để loại bỏ hoàn toàn lề thừa bên ngoài ảnh!
      const finalData = octx.getImageData(0, 0, w, h).data;
      let gMinX = w, gMinY = h, gMaxX = 0, gMaxY = 0;
      const pad = sheet.inset || 0;
      for (let py = pad; py < h - pad; py++) {
        const rowOff = py * w;
        for (let px = pad; px < w - pad; px++) {
          if (finalData[(rowOff + px) * 4 + 3] > 24) {
            if (px < gMinX) gMinX = px;
            if (px > gMaxX) gMaxX = px;
            if (py < gMinY) gMinY = py;
            if (py > gMaxY) gMaxY = py;
          }
        }
      }
      if (gMaxX <= gMinX || gMaxY <= gMinY) {
        gMinX = 0; gMinY = 0; gMaxX = w - 1; gMaxY = h - 1;
      }

      // Bước 2: Chia đều vùng nội dung thực thành (rows x cols) ô và quét khung bao khít của từng ô
      const contentW = gMaxX - gMinX + 1;
      const contentH = gMaxY - gMinY + 1;
      const stepW = contentW / cols;
      const stepH = contentH / rows;
      const boxes = [];
      const heights = [];
      for (let r = 0; r < rows; r++) {
        const rowArr = [];
        for (let c = 0; c < cols; c++) {
          const x0 = Math.floor(gMinX + c * stepW);
          const y0 = Math.floor(gMinY + r * stepH);
          const x1 = Math.min(w, Math.ceil(gMinX + (c + 1) * stepW));
          const y1 = Math.min(h, Math.ceil(gMinY + (r + 1) * stepH));
          let minX = x1, minY = y1, maxX = x0, maxY = y0;
          for (let py = y0; py < y1; py++) {
            const rowOff = py * w;
            for (let px = x0; px < x1; px++) {
              if (finalData[(rowOff + px) * 4 + 3] > 24) {
                if (px < minX) minX = px;
                if (px > maxX) maxX = px;
                if (py < minY) minY = py;
                if (py > maxY) maxY = py;
              }
            }
          }
          if (maxX > minX && maxY > minY) {
            const bw = maxX - minX + 1;
            const bh = maxY - minY + 1;
            rowArr.push({ sx: minX, sy: minY, sw: bw, sh: bh });
            heights.push(bh);
          } else {
            rowArr.push({ sx: x0, sy: y0, sw: Math.max(1, x1 - x0), sh: Math.max(1, y1 - y0) });
          }
        }
        boxes.push(rowArr);
      }
      sheet.boxes = boxes;
      // Dùng chiều cao trung vị (hoặc hàng 0 của bộ Hurt/Death 2x4) làm chuẩn scale đồng nhất
      if (opts.useRow0Ref && boxes[0]?.length) {
        const r0h = boxes[0].map((b) => b.sh).sort((a, b) => a - b);
        sheet.refH = r0h[Math.floor(r0h.length * 0.5)];
      } else if (rows === 1 && boxes[0]?.[0]) {
        sheet.refH = boxes[0][0].sh;
      } else if (heights.length > 0) {
        heights.sort((a, b) => a - b);
        sheet.refH = heights[Math.floor(heights.length * 0.5)];
      } else {
        sheet.refH = sheet.cellH;
      }
      sheet.ready = true;
    };
    img.src = url;
    return sheet;
  }

  const heroIdleSheet = loadSpriteSheet('/img/sindes/hero-idle.jpg?v=20261230e', 5, 4);
  const heroSheet = loadSpriteSheet('/img/sindes/hero-run.jpg?v=20261230e', 5, 4);
  const heroAttackSheet = loadSpriteSheet('/img/sindes/hero-attack.jpg?v=20261230e', 5, 4);
  const heroDeathSheet = loadSpriteSheet('/img/sindes/hero-hurt-death.jpg?v=20261230j', 2, 4, { useRow0Ref: true });
  const petSheet = loadSpriteSheet('/img/sindes/pet-monkey-run.jpg?v=20261230e', 5, 4);
  const weaponsSheet = loadSpriteSheet('/img/sindes/weapons-pack.jpg?v=20261230j', 1, 3, { removeInnerWhiteCol: 1 });

  // VFX nền đen thuần (#000000) -> không cần chroma-key, vẽ bằng globalCompositeOperation = 'lighter'
  const vfxSheet = { ready: false, img: new Image(), rows: 2, cols: 4, cellW: 0, cellH: 0 };
  vfxSheet.img.onload = () => {
    vfxSheet.cellW = vfxSheet.img.naturalWidth / 4;
    vfxSheet.cellH = vfxSheet.img.naturalHeight / 2;
    vfxSheet.ready = true;
  };
  vfxSheet.img.src = '/img/sindes/vfx-pack.jpg?v=20261230d';

  const WEAPON_COL = { sword: 0, bow: 1, hammer: 2 };

  // ==================== 5-ROW -> 8-DIRECTION MAPPER ====================
  const DIR_TABLE = [
    { name: 'E',  row: 2, flip: false },
    { name: 'SE', row: 1, flip: false },
    { name: 'S',  row: 0, flip: false },
    { name: 'SW', row: 1, flip: true  },
    { name: 'W',  row: 2, flip: true  },
    { name: 'NW', row: 3, flip: true  },
    { name: 'N',  row: 4, flip: false },
    { name: 'NE', row: 3, flip: false },
  ];

  function vectorToDir(vx, vy) {
    const angle = Math.atan2(vy, vx);
    const octant = (Math.round(angle / (Math.PI / 4)) + 8) % 8;
    return DIR_TABLE[octant];
  }

  // ==================== GAME STATE ====================
  let gameState = 'playing'; // 'playing' | 'boon' | 'dying' | 'gameover'
  let wave = 1;
  let kills = 0;
  let hitStop = 0;
  let shakeTime = 0;
  let shakeMag = 0;
  let nearbyPedestal = null;
  let deathTimer = 0;
  const DEATH_DURATION = 1.05;
  let droppedWeapon = null;

  const hero = {
    x: WORLD_W / 2,
    y: WORLD_H / 2 + 40,
    vx: 0,
    vy: 0,
    hp: 100,
    maxHp: 100,
    dmgMult: 1,
    cdMult: 1,
    speed: 275,
    radius: 22,
    size: 86, // Chiều cao thực tế (pixel) của Nhân vật chính — đồng nhất 100% giữa Idle/Run/Attack/Death!
    dir: DIR_TABLE[2],
    animTime: 0,
    isMoving: false,
    weaponId: 'sword',
    // MOBA move target (chuột phải)
    moveTarget: null,
    // Timers
    atkCd: 0,
    sk1Cd: 0,
    sk2Cd: 0,
    dashTimer: 0,
    dashDuration: 0.19,
    dashSpeed: 760,
    dashCd: 0,
    dashCooldownMax: 0.85,
    dashDirX: 0,
    dashDirY: 1,
    hurtFlash: 0,
    hurtTimer: 0,
    swingTimer: 0,
    swingDuration: 0.22,
    swingAngle: 0,
    swingSign: 1,
    afterImages: [],
    afterImageTick: 0,
  };

  const pet = {
    x: hero.x - 68,
    y: hero.y + 18,
    vx: 0,
    vy: 0,
    size: 44, // Đúng bằng 1/2 chiều cao thực tế Nhân vật chính!
    dir: DIR_TABLE[2],
    animTime: 0,
    isMoving: false,
    attackCd: 2.0,
  };

  const camera = { x: hero.x, y: hero.y };
  const enemies = [];
  const projectiles = [];
  const slashes = [];
  const spriteVfx = [];
  const particles = [];
  const shockwaves = [];
  const popups = [];
  const clickMarkers = [];

  // ==================== MOUSE & JOYSTICK INPUT (MOBA STYLE) ====================
  let mouseScreenX = window.innerWidth / 2;
  let mouseScreenY = window.innerHeight / 2;
  let rightMouseDown = false;
  let joyX = 0;
  let joyY = 0;
  let joyPointerId = null;

  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  function getCamOrigin() {
    const camX = Math.max(viewW / 2 - 80, Math.min(WORLD_W - viewW / 2 + 80, camera.x));
    const camY = Math.max(viewH / 2 - 80, Math.min(WORLD_H - viewH / 2 + 80, camera.y));
    return { ox: viewW / 2 - camX, oy: viewH / 2 - camY };
  }

  function screenToWorld(sx, sy) {
    const { ox, oy } = getCamOrigin();
    return { x: sx - ox, y: sy - oy };
  }

  function getAimAngle() {
    // Trên mobile nếu đang dùng joystick -> tự động khóa quái gần nhất trong tầm 420px
    if (joyPointerId !== null || ('ontouchstart' in window && window.innerWidth <= 820)) {
      let best = null;
      let bestD = 420;
      for (const e of enemies) {
        const d = Math.hypot(e.x - hero.x, e.y - hero.y);
        if (d < bestD) { bestD = d; best = e; }
      }
      if (best) return Math.atan2(best.y - hero.y, best.x - hero.x);
      if (Math.hypot(joyX, joyY) > 0.1) return Math.atan2(joyY, joyX);
    }
    const mw = screenToWorld(mouseScreenX, mouseScreenY);
    return Math.atan2(mw.y - hero.y, mw.x - hero.x);
  }

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('mousemove', (e) => {
    mouseScreenX = e.clientX;
    mouseScreenY = e.clientY;
    if (rightMouseDown && gameState === 'playing') {
      const w = screenToWorld(e.clientX, e.clientY);
      hero.moveTarget = {
        x: Math.max(ARENA_PAD, Math.min(WORLD_W - ARENA_PAD, w.x)),
        y: Math.max(ARENA_PAD, Math.min(WORLD_H - ARENA_PAD, w.y)),
      };
    }
  });
  canvas.addEventListener('mousedown', (e) => {
    mouseScreenX = e.clientX;
    mouseScreenY = e.clientY;
    if (gameState !== 'playing') return;
    if (e.button === 2) {
      e.preventDefault();
      rightMouseDown = true;
      const w = screenToWorld(e.clientX, e.clientY);
      hero.moveTarget = {
        x: Math.max(ARENA_PAD, Math.min(WORLD_W - ARENA_PAD, w.x)),
        y: Math.max(ARENA_PAD, Math.min(WORLD_H - ARENA_PAD, w.y)),
      };
      clickMarkers.push({ x: hero.moveTarget.x, y: hero.moveTarget.y, life: 0.4, maxLife: 0.4 });
    }
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button === 2) rightMouseDown = false;
  });

  // Phím MOBA theo yêu cầu: D = Đánh thường, W = Chiêu 1, A = Chiêu 2, Space = Lướt, E = Nhặt vũ khí
  window.addEventListener('keydown', (e) => {
    if (gameState !== 'playing') return;
    if (e.code === 'KeyD') { e.preventDefault(); castBasicAttack(); }
    else if (e.code === 'KeyW') { e.preventDefault(); castSkill1(); }
    else if (e.code === 'KeyA') { e.preventDefault(); castSkill2(); }
    else if (e.code === 'Space') { e.preventDefault(); triggerDash(); }
    else if (e.code === 'KeyE') { e.preventDefault(); pickupWeapon(); }
  });

  // Joystick Mobile
  function updateJoy(e) {
    const rect = joyEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.36;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) { dx = (dx / dist) * maxR; dy = (dy / dist) * maxR; }
    joyX = dx / maxR;
    joyY = dy / maxR;
    hero.moveTarget = null;
    knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
  }
  function resetJoy() {
    joyPointerId = null;
    joyX = 0; joyY = 0;
    knobEl.style.transform = 'translate(0px, 0px)';
  }
  joyEl.addEventListener('pointerdown', (e) => {
    joyPointerId = e.pointerId;
    joyEl.setPointerCapture(e.pointerId);
    updateJoy(e);
  });
  joyEl.addEventListener('pointermove', (e) => { if (e.pointerId === joyPointerId) updateJoy(e); });
  joyEl.addEventListener('pointerup', (e) => { if (e.pointerId === joyPointerId) resetJoy(); });
  joyEl.addEventListener('pointercancel', resetJoy);

  atkBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); castBasicAttack(); });
  sk1Btn.addEventListener('pointerdown', (e) => { e.preventDefault(); castSkill1(); });
  sk2Btn.addEventListener('pointerdown', (e) => { e.preventDefault(); castSkill2(); });
  dashBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); triggerDash(); });
  pickBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); pickupWeapon(); });

  // ==================== COMBAT & SKILLS ====================
  function addShake(time, mag) {
    shakeTime = Math.max(shakeTime, time);
    shakeMag = Math.max(shakeMag, mag);
  }

  function spawnSparks(x, y, color, count = 8) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 90 + Math.random() * 190;
      particles.push({
        x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd,
        r: 2 + Math.random() * 2.5, color, life: 0.28 + Math.random() * 0.16, maxLife: 0.44,
      });
    }
  }

  function damageEnemy(e, dmg, knockX = 0, knockY = 0, color = '#fde047') {
    const finalDmg = Math.max(1, Math.round(dmg * hero.dmgMult));
    e.hp -= finalDmg;
    e.hitFlash = 0.12;
    e.vx += knockX;
    e.vy += knockY;
    spawnSparks(e.x, e.y - e.radius * 0.5, color, 7);
    popups.push({ x: e.x + (Math.random() - 0.5) * 18, y: e.y - e.radius - 12, text: `-${finalDmg}`, color, life: 0.65, maxLife: 0.65 });
    if (e.hp <= 0) {
      kills++;
      spriteVfx.push({ row: 1, x: e.x, y: e.y - 12, angle: Math.random() * Math.PI, size: e.radius * 4.5, life: 0.26, maxLife: 0.26 });
      shockwaves.push({ x: e.x, y: e.y, r: 8, maxR: e.radius * 2.2, color: e.color, life: 0.25, maxLife: 0.25 });
    }
  }

  function damageHero(dmg) {
    if (hero.dashTimer > 0 || gameState !== 'playing') return; // i-frame khi đang Lướt!
    hero.hp = Math.max(0, hero.hp - dmg);
    hero.hurtFlash = 0.22;
    hero.hurtTimer = 0.26; // Kích hoạt trạng thái bị trúng đòn (Hurt)
    addShake(0.15, 7);
    // Hit VFX khi nhân vật bị trúng đòn: sóng đỏ + tia lửa va chạm + chớp sáng
    shockwaves.push({ x: hero.x, y: hero.y - 34, r: 10, maxR: 62, color: '#ef4444', life: 0.24, maxLife: 0.24 });
    spawnSparks(hero.x, hero.y - 34, '#f87171', 10);
    spawnSparks(hero.x, hero.y - 34, '#ffffff', 5);
    popups.push({ x: hero.x, y: hero.y - 78, text: `-${dmg}`, color: '#f87171', life: 0.75, maxLife: 0.75 });
    if (hero.hp <= 0) {
      // Chuyển sang trạng thái DYING: diễn hết 4 frame ngã + rơi vũ khí rồi mới hiện bảng Game Over
      gameState = 'dying';
      deathTimer = 0;
      hero.vx = 0;
      hero.vy = 0;
      hero.moveTarget = null;
      hero.swingTimer = 0;
      droppedWeapon = {
        id: hero.weaponId,
        x: hero.x + (hero.dir.flip ? -14 : 14),
        y: hero.y - 24,
        vx: (hero.dir.flip ? -1 : 1) * 75,
        vy: -95,
        groundY: hero.y + 8,
        rot: 0,
        vrot: (hero.dir.flip ? -1 : 1) * 6,
      };
    }
  }

  function pickupWeapon() {
    if (!nearbyPedestal || gameState !== 'playing') return;
    hero.weaponId = nearbyPedestal.id;
    const w = WEAPONS[hero.weaponId];
    weaponBadge.textContent = `${w.icon} ${w.name}`;
    sk1Label.textContent = w.sk1Name;
    sk2Label.textContent = w.sk2Name;
    shockwaves.push({ x: hero.x, y: hero.y - 20, r: 12, maxR: 85, color: w.color, life: 0.35, maxLife: 0.35 });
    popups.push({ x: hero.x, y: hero.y - 90, text: `${w.icon} ${w.name}!`, color: w.color, life: 1.0, maxLife: 1.0 });
  }

  function triggerDash() {
    if (hero.dashCd > 0 || hero.dashTimer > 0 || gameState !== 'playing') return;
    const ang = getAimAngle();
    hero.dashDirX = Math.cos(ang);
    hero.dashDirY = Math.sin(ang);
    hero.dir = vectorToDir(hero.dashDirX, hero.dashDirY);
    hero.dashTimer = hero.dashDuration;
    hero.dashCd = hero.dashCooldownMax * hero.cdMult;
    hero.afterImageTick = 0;
    hero.moveTarget = null;
  }

  // Phím D: Đòn đánh thường
  function castBasicAttack() {
    if (hero.atkCd > 0 || gameState !== 'playing') return;
    const w = WEAPONS[hero.weaponId];
    const ang = getAimAngle();
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    hero.dir = vectorToDir(dx, dy);
    hero.atkCd = w.atkCd * hero.cdMult;
    hero.swingTimer = hero.swingDuration;
    hero.swingAngle = ang;
    hero.swingSign = -hero.swingSign;

    if (hero.weaponId === 'sword') {
      spriteVfx.push({ row: 0, x: hero.x + dx * 38, y: hero.y - 26 + dy * 38, angle: ang, size: 175, life: 0.2, maxLife: 0.2 });
      slashes.push({ x: hero.x, y: hero.y - 26, angle: ang, radius: 108, arc: 1.9, color: '#38bdf8', life: 0.16, maxLife: 0.16 });
      for (const e of enemies) {
        const d = Math.hypot(e.x - hero.x, e.y - hero.y);
        if (d <= 116 + e.radius) {
          const ea = Math.atan2(e.y - hero.y, e.x - hero.x);
          const diff = Math.abs(Math.atan2(Math.sin(ea - ang), Math.cos(ea - ang)));
          if (diff <= 1.05) {
            damageEnemy(e, 24, Math.cos(ea) * 180, Math.sin(ea) * 180);
            hitStop = 0.025;
          }
        }
      }
    } else if (hero.weaponId === 'bow') {
      // Mũi tên năng lượng xanh có đuôi vệt sáng + chớp lóe đầu cung
      spriteVfx.push({ row: 0, x: hero.x + dx * 28, y: hero.y - 28 + dy * 28, angle: ang, size: 95, life: 0.14, maxLife: 0.14 });
      spawnSparks(hero.x + dx * 26, hero.y - 28 + dy * 26, '#4ade80', 5);
      projectiles.push({
        from: 'hero', x: hero.x + dx * 26, y: hero.y - 26 + dy * 26,
        vx: dx * 700, vy: dy * 700, r: 8, dmg: 20, color: '#4ade80', life: 1.2, pierce: false, isArrow: true,
      });
    } else if (hero.weaponId === 'hammer') {
      const hx = hero.x + dx * 65;
      const hy = hero.y + dy * 65;
      spriteVfx.push({ row: 1, x: hx, y: hy - 10, angle: 0, size: 220, life: 0.3, maxLife: 0.3 });
      shockwaves.push({ x: hx, y: hy, r: 14, maxR: 110, color: '#facc15', life: 0.28, maxLife: 0.28 });
      addShake(0.12, 6);
      for (const e of enemies) {
        const d = Math.hypot(e.x - hx, e.y - hy);
        if (d <= 110 + e.radius) {
          const ea = Math.atan2(e.y - hero.y, e.x - hero.x);
          damageEnemy(e, 38, Math.cos(ea) * 260, Math.sin(ea) * 260, '#facc15');
          hitStop = 0.035;
        }
      }
    }
  }

  // Phím W: Chiêu thức 1
  function castSkill1() {
    if (hero.sk1Cd > 0 || gameState !== 'playing') return;
    const w = WEAPONS[hero.weaponId];
    const ang = getAimAngle();
    hero.dir = vectorToDir(Math.cos(ang), Math.sin(ang));
    hero.sk1Cd = w.sk1Cd * hero.cdMult;

    if (hero.weaponId === 'sword') {
      // Xoáy Kiếm 360°
      hero.swingTimer = 0.28;
      hero.swingAngle = ang;
      spriteVfx.push({ row: 0, x: hero.x, y: hero.y - 24, angle: ang, size: 240, life: 0.24, maxLife: 0.24 });
      spriteVfx.push({ row: 0, x: hero.x, y: hero.y - 24, angle: ang + Math.PI, size: 240, life: 0.24, maxLife: 0.24 });
      slashes.push({ x: hero.x, y: hero.y - 24, angle: 0, radius: 138, arc: Math.PI * 2, color: '#a855f7', life: 0.25, maxLife: 0.25 });
      addShake(0.12, 5);
      for (const e of enemies) {
        const d = Math.hypot(e.x - hero.x, e.y - hero.y);
        if (d <= 145 + e.radius) {
          const ea = Math.atan2(e.y - hero.y, e.x - hero.x);
          damageEnemy(e, 45, Math.cos(ea) * 300, Math.sin(ea) * 300, '#c084fc');
        }
      }
    } else if (hero.weaponId === 'bow') {
      // Mưa 5 Mũi Tên hình quạt + VFX lóe sáng đầu cung
      hero.swingTimer = 0.22;
      hero.swingAngle = ang;
      spriteVfx.push({ row: 0, x: hero.x + Math.cos(ang) * 32, y: hero.y - 26 + Math.sin(ang) * 32, angle: ang, size: 150, life: 0.2, maxLife: 0.2 });
      spawnSparks(hero.x + Math.cos(ang) * 26, hero.y - 26 + Math.sin(ang) * 26, '#4ade80', 10);
      for (let i = -2; i <= 2; i++) {
        const a = ang + i * 0.16;
        projectiles.push({
          from: 'hero', x: hero.x + Math.cos(a) * 24, y: hero.y - 24 + Math.sin(a) * 24,
          vx: Math.cos(a) * 660, vy: Math.sin(a) * 660, r: 8, dmg: 22, color: '#4ade80', life: 1.1, pierce: false, isArrow: true,
        });
      }
    } else if (hero.weaponId === 'hammer') {
      // Đập Sấm Sét diện rộng quanh Hero
      hero.swingTimer = 0.28;
      hero.swingAngle = ang;
      spriteVfx.push({ row: 1, x: hero.x, y: hero.y - 12, angle: 0, size: 340, life: 0.36, maxLife: 0.36 });
      shockwaves.push({ x: hero.x, y: hero.y, r: 18, maxR: 175, color: '#facc15', life: 0.35, maxLife: 0.35 });
      addShake(0.2, 10);
      for (const e of enemies) {
        const d = Math.hypot(e.x - hero.x, e.y - hero.y);
        if (d <= 175 + e.radius) {
          const ea = Math.atan2(e.y - hero.y, e.x - hero.x);
          damageEnemy(e, 58, Math.cos(ea) * 360, Math.sin(ea) * 360, '#fde047');
        }
      }
    }
  }

  // Phím A: Chiêu thức 2
  function castSkill2() {
    if (hero.sk2Cd > 0 || gameState !== 'playing') return;
    const w = WEAPONS[hero.weaponId];
    const ang = getAimAngle();
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    hero.dir = vectorToDir(dx, dy);
    hero.sk2Cd = w.sk2Cd * hero.cdMult;

    if (hero.weaponId === 'sword') {
      // Phóng Kiếm Khí xuyên mục tiêu
      projectiles.push({
        from: 'hero', x: hero.x + dx * 30, y: hero.y - 24 + dy * 30,
        vx: dx * 560, vy: dy * 560, r: 22, dmg: 42, color: '#2dd4bf', life: 1.0, pierce: true, hitSet: new Set(),
      });
    } else if (hero.weaponId === 'bow') {
      // Mũi Tên Xuyên Phá tốc độ cao + VFX nổ năng lượng
      hero.swingTimer = 0.24;
      hero.swingAngle = ang;
      spriteVfx.push({ row: 1, x: hero.x + dx * 28, y: hero.y - 26 + dy * 28, angle: ang, size: 135, life: 0.22, maxLife: 0.22 });
      spawnSparks(hero.x + dx * 28, hero.y - 26 + dy * 28, '#2dd4bf', 12);
      projectiles.push({
        from: 'hero', x: hero.x + dx * 28, y: hero.y - 24 + dy * 28,
        vx: dx * 940, vy: dy * 940, r: 12, dmg: 55, color: '#2dd4bf', life: 1.1, pierce: true, hitSet: new Set(), isArrow: true,
      });
      addShake(0.1, 4);
    } else if (hero.weaponId === 'hammer') {
      // Chấn Động đẩy văng + làm chậm xung quanh
      shockwaves.push({ x: hero.x, y: hero.y, r: 15, maxR: 210, color: '#2dd4bf', life: 0.38, maxLife: 0.38 });
      addShake(0.16, 8);
      for (const e of enemies) {
        const d = Math.hypot(e.x - hero.x, e.y - hero.y);
        if (d <= 210 + e.radius) {
          const ea = Math.atan2(e.y - hero.y, e.x - hero.x);
          damageEnemy(e, 34, Math.cos(ea) * 440, Math.sin(ea) * 440, '#2dd4bf');
        }
      }
    }
  }

  // ==================== WAVE & ENEMY SPAWNER ====================
  function spawnWave(wNum) {
    enemies.length = 0;
    const count = 4 + wNum * 2;
    for (let i = 0; i < count; i++) {
      const side = Math.floor(Math.random() * 4);
      let ex = ARENA_PAD + 40;
      let ey = ARENA_PAD + 40;
      if (side === 0) { ex = ARENA_PAD + Math.random() * (WORLD_W - ARENA_PAD * 2); ey = ARENA_PAD + 20; }
      else if (side === 1) { ex = ARENA_PAD + Math.random() * (WORLD_W - ARENA_PAD * 2); ey = WORLD_H - ARENA_PAD - 20; }
      else if (side === 2) { ex = ARENA_PAD + 20; ey = ARENA_PAD + Math.random() * (WORLD_H - ARENA_PAD * 2); }
      else { ex = WORLD_W - ARENA_PAD - 20; ey = ARENA_PAD + Math.random() * (WORLD_H - ARENA_PAD * 2); }

      const isRanged = i % 3 === 2;
      enemies.push({
        type: isRanged ? 'ranged' : 'melee',
        x: ex,
        y: ey,
        vx: 0,
        vy: 0,
        radius: isRanged ? 18 : 20,
        hp: (isRanged ? 48 : 65) + wNum * 16,
        maxHp: (isRanged ? 48 : 65) + wNum * 16,
        speed: isRanged ? 115 : 140 + Math.min(50, wNum * 5),
        color: isRanged ? '#c084fc' : '#f43f5e',
        atkCd: 1.0 + Math.random(),
        windup: 0,
        hitFlash: 0,
      });
    }

    // Mini-Boss mỗi Wave chia hết cho 3
    if (wNum % 3 === 0) {
      enemies.push({
        type: 'boss',
        x: WORLD_W / 2,
        y: ARENA_PAD + 60,
        vx: 0,
        vy: 0,
        radius: 36,
        hp: 260 + wNum * 65,
        maxHp: 260 + wNum * 65,
        speed: 120,
        color: '#f97316',
        atkCd: 1.8,
        windup: 0,
        hitFlash: 0,
      });
    }
  }

  function showBoonChoices() {
    gameState = 'boon';
    boonTitle.textContent = `✨ Hoàn thành Wave ${wave}!`;
    const options = [
      { icon: '🔥', title: '+25% Sát thương', desc: 'Mọi đòn đánh & chiêu thức mạnh hơn', apply: () => { hero.dmgMult += 0.25; } },
      { icon: '⚡', title: '+15% Tốc & Hồi chiêu', desc: 'Chạy nhanh hơn & giảm hồi chiêu', apply: () => { hero.speed += 32; hero.cdMult = Math.max(0.55, hero.cdMult * 0.88); } },
      { icon: '❤️', title: '+35 HP & Hồi Máu', desc: 'Tăng máu tối đa và hồi 45 HP ngay', apply: () => { hero.maxHp += 35; hero.hp = Math.min(hero.maxHp, hero.hp + 45); } },
    ];
    boonGrid.innerHTML = '';
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sindes-boon-btn';
      btn.innerHTML = `<span style="font-size:28px;">${opt.icon}</span><strong>${opt.title}</strong><span style="font-size:11.5px;color:#94a3b8;">${opt.desc}</span>`;
      btn.onclick = () => {
        opt.apply();
        boonModal.hidden = true;
        wave++;
        gameState = 'playing';
        spawnWave(wave);
      };
      boonGrid.appendChild(btn);
    }
    boonModal.hidden = false;
  }

  async function endGame() {
    gameState = 'gameover';
    const wavesCleared = Math.max(0, wave - 1);
    overStats.textContent = `Wave đã vượt: ${wavesCleared} · Hạ gục: ${kills} quái`;
    overReward.textContent = 'Đang tổng kết Xu thưởng...';
    overModal.hidden = false;

    const initData = window.Telegram?.WebApp?.initData || '';
    if (!initData) {
      overReward.textContent = 'Mở trong Telegram Mini App để nhận Xu thưởng vào ví!';
      return;
    }
    try {
      const res = await fetch('/api/sindes/reward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData, wavesCleared, kills }),
      });
      const data = await res.json();
      overReward.textContent = data.message || 'Đã tổng kết lượt chơi!';
    } catch {
      overReward.textContent = 'Không thể kết nối máy chủ nhận Xu lúc này.';
    }
  }

  restartBtn.addEventListener('click', () => {
    overModal.hidden = true;
    wave = 1;
    kills = 0;
    hero.x = WORLD_W / 2;
    hero.y = WORLD_H / 2 + 40;
    hero.hp = 100;
    hero.maxHp = 100;
    hero.dmgMult = 1;
    hero.cdMult = 1;
    hero.speed = 275;
    hero.moveTarget = null;
    hero.swingTimer = 0;
    droppedWeapon = null;
    deathTimer = 0;
    projectiles.length = 0;
    slashes.length = 0;
    shockwaves.length = 0;
    gameState = 'playing';
    spawnWave(1);
  });

  // ==================== COLLISION HELPER ====================
  function resolveCollisions(ent, radius) {
    ent.x = Math.max(ARENA_PAD, Math.min(WORLD_W - ARENA_PAD, ent.x));
    ent.y = Math.max(ARENA_PAD, Math.min(WORLD_H - ARENA_PAD, ent.y));
    for (const p of PILLARS) {
      const dx = ent.x - p.x;
      const dy = ent.y - p.y;
      const minDist = radius + p.rx * 0.9;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.001 && dist < minDist) {
        ent.x = p.x + (dx / dist) * minDist;
        ent.y = p.y + (dy / dist) * minDist;
      }
    }
  }

  // ==================== UPDATE LOOP ====================
  function update(dt) {
    // Đang diễn hoạt ảnh bị hạ gục (chờ xong 1.05s mới hiện modal kết thúc)
    if (gameState === 'dying') {
      deathTimer += dt;
      if (droppedWeapon && droppedWeapon.y < droppedWeapon.groundY) {
        droppedWeapon.vy += 380 * dt;
        droppedWeapon.x += droppedWeapon.vx * dt;
        droppedWeapon.y = Math.min(droppedWeapon.groundY, droppedWeapon.y + droppedWeapon.vy * dt);
        droppedWeapon.rot += droppedWeapon.vrot * dt;
        if (droppedWeapon.y >= droppedWeapon.groundY) {
          droppedWeapon.vx = 0;
          droppedWeapon.vy = 0;
          droppedWeapon.vrot = 0;
        }
      }
      if (deathTimer >= DEATH_DURATION) {
        endGame();
      }
      return;
    }

    if (gameState !== 'playing') return;
    if (hitStop > 0) { hitStop -= dt; return; }
    if (shakeTime > 0) shakeTime = Math.max(0, shakeTime - dt);

    hero.atkCd = Math.max(0, hero.atkCd - dt);
    hero.sk1Cd = Math.max(0, hero.sk1Cd - dt);
    hero.sk2Cd = Math.max(0, hero.sk2Cd - dt);
    hero.dashCd = Math.max(0, hero.dashCd - dt);
    hero.hurtFlash = Math.max(0, hero.hurtFlash - dt);
    hero.hurtTimer = Math.max(0, hero.hurtTimer - dt);
    hero.swingTimer = Math.max(0, hero.swingTimer - dt);

    // Di chuyển: Dash > Joystick Mobile > Chuột phải MOBA
    if (hero.dashTimer > 0) {
      hero.dashTimer = Math.max(0, hero.dashTimer - dt);
      hero.vx = hero.dashDirX * hero.dashSpeed;
      hero.vy = hero.dashDirY * hero.dashSpeed;
      hero.isMoving = true;
      hero.animTime += dt * 14;
      hero.afterImageTick -= dt;
      if (hero.afterImageTick <= 0) {
        hero.afterImageTick = 0.045;
        hero.afterImages.push({ x: hero.x, y: hero.y, dir: hero.dir, frame: Math.floor(hero.animTime) % 4, alpha: 0.48 });
      }
    } else if (Math.hypot(joyX, joyY) > 0.08) {
      const mag = Math.min(1, Math.hypot(joyX, joyY));
      hero.vx = (joyX / mag) * hero.speed * mag;
      hero.vy = (joyY / mag) * hero.speed * mag;
      hero.dir = vectorToDir(hero.vx, hero.vy);
      hero.isMoving = true;
      hero.animTime += dt * (8 + mag * 3);
    } else if (hero.moveTarget) {
      const dx = hero.moveTarget.x - hero.x;
      const dy = hero.moveTarget.y - hero.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= 10) {
        hero.moveTarget = null;
        hero.vx = 0;
        hero.vy = 0;
        hero.isMoving = false;
      } else {
        hero.vx = (dx / dist) * hero.speed;
        hero.vy = (dy / dist) * hero.speed;
        hero.dir = vectorToDir(hero.vx, hero.vy);
        hero.isMoving = true;
        hero.animTime += dt * 10;
      }
    } else {
      hero.vx *= 0.72;
      hero.vy *= 0.72;
      hero.isMoving = false;
      hero.animTime += dt * 4.5; // Nhịp thở nhẹ cho Idle 4 frame
    }

    hero.x += hero.vx * dt;
    hero.y += hero.vy * dt;
    resolveCollisions(hero, hero.radius);

    // Kiểm tra bệ vũ khí gần nhất
    nearbyPedestal = null;
    for (const ped of WEAPON_PEDESTALS) {
      if (ped.id !== hero.weaponId && Math.hypot(hero.x - ped.x, hero.y - ped.y) < 72) {
        nearbyPedestal = ped;
        break;
      }
    }
    pickBtn.hidden = !nearbyPedestal;

    // Pet Trợ Thủ bám theo + tự bắn cầu năng lượng mỗi 3.2s
    const pdx = hero.x - pet.x;
    const pdy = hero.y - pet.y;
    const pdist = Math.hypot(pdx, pdy);
    if (pdist > 76) {
      const petSpeed = pdist > 180 ? 380 : 250;
      pet.vx = (pdx / pdist) * petSpeed;
      pet.vy = (pdy / pdist) * petSpeed;
      pet.x += pet.vx * dt;
      pet.y += pet.vy * dt;
      pet.dir = vectorToDir(pet.vx, pet.vy);
      pet.isMoving = true;
      pet.animTime += dt * 10;
    } else {
      pet.isMoving = false;
      pet.animTime += dt * 3;
    }
    resolveCollisions(pet, 14);

    pet.attackCd -= dt;
    if (pet.attackCd <= 0 && enemies.length > 0) {
      let target = null;
      let minD = 380;
      for (const e of enemies) {
        const d = Math.hypot(e.x - pet.x, e.y - pet.y);
        if (d < minD) { minD = d; target = e; }
      }
      if (target) {
        pet.attackCd = 3.2;
        const a = Math.atan2(target.y - pet.y, target.x - pet.x);
        pet.dir = vectorToDir(Math.cos(a), Math.sin(a));
        projectiles.push({
          from: 'pet', x: pet.x, y: pet.y - 18,
          vx: Math.cos(a) * 520, vy: Math.sin(a) * 520, r: 9, dmg: 18, color: '#fbbf24', life: 1.0, pierce: false,
        });
      }
    }

    // Cập nhật Quái
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (e.hp <= 0) { enemies.splice(i, 1); continue; }
      e.hitFlash = Math.max(0, e.hitFlash - dt);
      e.atkCd = Math.max(0, e.atkCd - dt);

      const dx = hero.x - e.x;
      const dy = hero.y - e.y;
      const dist = Math.hypot(dx, dy) || 1;

      if (e.windup > 0) {
        e.windup -= dt;
        e.vx *= 0.8;
        e.vy *= 0.8;
        if (e.windup <= 0) {
          if (e.type === 'melee' && dist <= e.radius + hero.radius + 36) {
            damageHero(12);
          } else if (e.type === 'boss') {
            // Boss bắn 8 viên đạn vòng tròn
            for (let k = 0; k < 8; k++) {
              const a = (Math.PI * 2 * k) / 8;
              projectiles.push({
                from: 'enemy', x: e.x, y: e.y - 16,
                vx: Math.cos(a) * 300, vy: Math.sin(a) * 300, r: 9, dmg: 14, color: '#fb923c', life: 2.2,
              });
            }
          }
          e.atkCd = e.type === 'boss' ? 2.4 : 1.5;
        }
      } else if (e.type === 'ranged') {
        if (dist > 280) {
          e.vx = (dx / dist) * e.speed;
          e.vy = (dy / dist) * e.speed;
        } else if (dist < 170) {
          e.vx = -(dx / dist) * e.speed * 0.8;
          e.vy = -(dy / dist) * e.speed * 0.8;
        } else {
          e.vx *= 0.82;
          e.vy *= 0.82;
        }
        if (e.atkCd <= 0 && dist < 440) {
          e.atkCd = 2.0;
          projectiles.push({
            from: 'enemy', x: e.x, y: e.y - 14,
            vx: (dx / dist) * 320, vy: (dy / dist) * 320, r: 8, dmg: 10, color: '#e879f9', life: 2.2,
          });
        }
      } else {
        // Melee & Boss
        if (dist > e.radius + hero.radius + 14) {
          e.vx += ((dx / dist) * e.speed - e.vx) * Math.min(1, dt * 6);
          e.vy += ((dy / dist) * e.speed - e.vy) * Math.min(1, dt * 6);
        } else if (e.atkCd <= 0) {
          e.windup = 0.42;
        }
      }

      e.x += e.vx * dt;
      e.y += e.vy * dt;
      resolveCollisions(e, e.radius);
    }

    // Cập nhật Đạn
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const pr = projectiles[i];
      pr.life -= dt;
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      let remove = pr.life <= 0 || pr.x < ARENA_PAD - 20 || pr.x > WORLD_W - ARENA_PAD + 20 || pr.y < ARENA_PAD - 20 || pr.y > WORLD_H - ARENA_PAD + 20;

      // Đạn va vào cột đá -> biến mất (trừ đạn xuyên)
      if (!remove && !pr.pierce) {
        for (const p of PILLARS) {
          if (Math.hypot(pr.x - p.x, pr.y - p.y) < p.rx * 0.85) { remove = true; break; }
        }
      }

      if (!remove && pr.from === 'enemy') {
        if (Math.hypot(pr.x - hero.x, pr.y - (hero.y - 20)) < hero.radius + pr.r) {
          damageHero(pr.dmg);
          remove = true;
        }
      } else if (!remove && (pr.from === 'hero' || pr.from === 'pet')) {
        for (const e of enemies) {
          if (pr.hitSet && pr.hitSet.has(e)) continue;
          if (Math.hypot(pr.x - e.x, pr.y - e.y) < e.radius + pr.r) {
            const len = Math.hypot(pr.vx, pr.vy) || 1;
            damageEnemy(e, pr.dmg, (pr.vx / len) * 140, (pr.vy / len) * 140, pr.color);
            if (pr.pierce) pr.hitSet.add(e);
            else { remove = true; break; }
          }
        }
      }
      if (remove) projectiles.splice(i, 1);
    }

    // Hiệu ứng VFX
    for (let i = hero.afterImages.length - 1; i >= 0; i--) {
      hero.afterImages[i].alpha -= dt * 2.4;
      if (hero.afterImages[i].alpha <= 0) hero.afterImages.splice(i, 1);
    }
    for (let i = slashes.length - 1; i >= 0; i--) {
      slashes[i].life -= dt;
      if (slashes[i].life <= 0) slashes.splice(i, 1);
    }
    for (let i = spriteVfx.length - 1; i >= 0; i--) {
      spriteVfx[i].life -= dt;
      if (spriteVfx[i].life <= 0) spriteVfx.splice(i, 1);
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.life -= dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.9;
      pt.vy *= 0.9;
      if (pt.life <= 0) particles.splice(i, 1);
    }
    for (let i = shockwaves.length - 1; i >= 0; i--) {
      shockwaves[i].life -= dt;
      if (shockwaves[i].life <= 0) shockwaves.splice(i, 1);
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      popups[i].life -= dt;
      popups[i].y -= dt * 36;
      if (popups[i].life <= 0) popups.splice(i, 1);
    }
    for (let i = clickMarkers.length - 1; i >= 0; i--) {
      clickMarkers[i].life -= dt;
      if (clickMarkers[i].life <= 0) clickMarkers.splice(i, 1);
    }

    // Hết quái trong Wave -> mở chọn Phúc Lợi (Boon)
    if (enemies.length === 0 && gameState === 'playing') {
      showBoonChoices();
    }

    // Camera bám mượt
    const lerp = 1 - Math.exp(-8 * dt);
    camera.x += (hero.x - camera.x) * lerp;
    camera.y += (hero.y - camera.y) * lerp;

    // Cập nhật HUD & nút kỹ năng
    hpFill.style.width = `${Math.max(0, (hero.hp / hero.maxHp) * 100)}%`;
    hpText.textContent = `${Math.ceil(hero.hp)}/${hero.maxHp}`;
    waveBadge.textContent = `Wave ${wave} · 👾 ${enemies.length}`;

    const w = WEAPONS[hero.weaponId];
    atkBtn.classList.toggle('is-cd', hero.atkCd > 0);
    atkLabel.textContent = hero.atkCd > 0 ? `${hero.atkCd.toFixed(1)}s` : 'Đánh';
    sk1Btn.classList.toggle('is-cd', hero.sk1Cd > 0);
    sk1Label.textContent = hero.sk1Cd > 0 ? `${hero.sk1Cd.toFixed(1)}s` : w.sk1Name;
    sk2Btn.classList.toggle('is-cd', hero.sk2Cd > 0);
    sk2Label.textContent = hero.sk2Cd > 0 ? `${hero.sk2Cd.toFixed(1)}s` : w.sk2Name;
    dashBtn.classList.toggle('is-cd', hero.dashCd > 0);
    dashLabel.textContent = hero.dashCd > 0 ? `${hero.dashCd.toFixed(1)}s` : 'Lướt';
  }

  // ==================== RENDERING ====================
  function resize() {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
  }
  window.addEventListener('resize', resize);
  resize();

  function drawArenaFloor() {
    ctx.fillStyle = '#0b1020';
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);

    const grad = ctx.createRadialGradient(WORLD_W / 2, WORLD_H / 2, 120, WORLD_W / 2, WORLD_H / 2, 860);
    grad.addColorStop(0, '#3b3248');
    grad.addColorStop(0.65, '#272235');
    grad.addColorStop(1, '#181524');
    ctx.fillStyle = grad;
    ctx.fillRect(ARENA_PAD - 26, ARENA_PAD - 26, WORLD_W - (ARENA_PAD - 26) * 2, WORLD_H - (ARENA_PAD - 26) * 2);

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 235, 200, 0.06)';
    ctx.lineWidth = 1.5;
    for (let x = ARENA_PAD - 26; x <= WORLD_W - ARENA_PAD + 26; x += 72) {
      ctx.beginPath(); ctx.moveTo(x, ARENA_PAD - 26); ctx.lineTo(x, WORLD_H - ARENA_PAD + 26); ctx.stroke();
    }
    for (let y = ARENA_PAD - 26; y <= WORLD_H - ARENA_PAD + 26; y += 72) {
      ctx.beginPath(); ctx.moveTo(ARENA_PAD - 26, y); ctx.lineTo(WORLD_W - ARENA_PAD + 26, y); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.22)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(WORLD_W / 2, WORLD_H / 2, 160, 110, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#64567a';
    ctx.lineWidth = 8;
    ctx.strokeRect(ARENA_PAD - 26, ARENA_PAD - 26, WORLD_W - (ARENA_PAD - 26) * 2, WORLD_H - (ARENA_PAD - 26) * 2);
    ctx.restore();
  }

  function drawPedestals(ts) {
    const bob = Math.sin(ts / 260) * 4;
    for (const ped of WEAPON_PEDESTALS) {
      const w = WEAPONS[ped.id];
      const isEquipped = hero.weaponId === ped.id;
      const isNear = nearbyPedestal === ped;

      ctx.save();
      ctx.fillStyle = isNear ? 'rgba(250, 204, 21, 0.28)' : 'rgba(15, 23, 42, 0.6)';
      ctx.beginPath();
      ctx.ellipse(ped.x, ped.y, 32, 18, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isEquipped ? '#4ade80' : w.color;
      ctx.lineWidth = isNear ? 3 : 2;
      ctx.stroke();

      if (weaponsSheet.ready) {
        const col = WEAPON_COL[ped.id] ?? 0;
        const inset = weaponsSheet.inset || 0;
        const sw = weaponsSheet.cellW - inset * 2;
        const sh = weaponsSheet.cellH - inset * 2;
        const aspect = sw / sh;
        const dh = 62;
        const dw = dh * aspect;
        ctx.drawImage(
          weaponsSheet.canvas,
          col * weaponsSheet.cellW + inset, inset, sw, sh,
          ped.x - dw / 2, ped.y - dh + 4 + bob, dw, dh
        );
      } else {
        ctx.font = '26px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(w.icon, ped.x, ped.y - 20 + bob);
      }

      ctx.font = '700 11px system-ui, sans-serif';
      ctx.fillStyle = isNear ? '#fde047' : '#cbd5e1';
      ctx.fillText(isNear ? `[E] Nhặt ${w.name}` : w.name, ped.x, ped.y + 24);
      ctx.restore();
    }
  }

  function drawPillar(p) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.ellipse(p.x + 8, p.y + 6, p.rx + 8, p.ry + 6, 0, 0, Math.PI * 2);
    ctx.fill();

    const bodyGrad = ctx.createLinearGradient(p.x - p.rx, p.y, p.x + p.rx, p.y);
    bodyGrad.addColorStop(0, '#475569');
    bodyGrad.addColorStop(0.45, '#94a3b8');
    bodyGrad.addColorStop(1, '#334155');
    ctx.fillStyle = bodyGrad;
    ctx.fillRect(p.x - p.rx, p.y - p.h, p.rx * 2, p.h);

    ctx.beginPath();
    ctx.ellipse(p.x, p.y, p.rx, p.ry, 0, 0, Math.PI);
    ctx.fill();

    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y - p.h, p.rx + 4, p.ry + 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function drawEnemy(e) {
    // Vòng đỏ cảnh báo trước khi vung đòn
    if (e.windup > 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
      ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.radius + (e.type === 'boss' ? 44 : 26), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + 4, e.radius * 0.9, e.radius * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = e.hitFlash > 0 ? '#ffffff' : e.color;
    ctx.beginPath();
    ctx.arc(e.x, e.y - e.radius * 0.6, e.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Icon loại quái
    ctx.font = `${Math.round(e.radius * 1.1)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(e.type === 'boss' ? '👹' : (e.type === 'ranged' ? '🧙' : '👾'), e.x, e.y - e.radius * 0.6);

    // Thanh máu quái
    const bw = e.radius * 2.1;
    const bx = e.x - bw / 2;
    const by = e.y - e.radius * 1.9 - 6;
    ctx.fillStyle = 'rgba(15,23,42,0.75)';
    ctx.fillRect(bx, by, bw, 5);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(bx, by, bw * Math.max(0, e.hp / e.maxHp), 5);
  }

  // Tọa độ bàn tay thật + góc cầm tự nhiên theo 5 hàng hướng (S, SE, E, NE, N)
  const HAND_SOCKETS = [
    { x: 14, y: -23, restAngle: 0.45 },  // 0: S (mặt trước — cầm chéo xuống sẵn sàng)
    { x: 15, y: -24, restAngle: 0.25 },  // 1: SE (3/4 trước)
    { x: 13, y: -25, restAngle: 0.05 },  // 2: E (nhìn ngang — chĩa theo hướng chạy)
    { x: 11, y: -26, restAngle: -0.35 }, // 3: NE (3/4 sau)
    { x: 12, y: -25, restAngle: -0.55 }, // 4: N (sau lưng)
  ];

  function drawHeldWeapon() {
    if (!weaponsSheet.ready || gameState === 'dying' || gameState === 'gameover') return;
    const col = WEAPON_COL[hero.weaponId] ?? 0;
    const box = weaponsSheet.boxes?.[0]?.[col];
    const sx = box ? box.sx : col * weaponsSheet.cellW;
    const sy = box ? box.sy : 0;
    const sw = box ? box.sw : weaponsSheet.cellW;
    const sh = box ? box.sh : weaponsSheet.cellH;
    const aspect = sw / sh;

    const sock = HAND_SOCKETS[hero.dir.row] || HAND_SOCKETS[0];
    const isAttacking = hero.swingTimer > 0;

    // Khi Đứng/Chạy: giữ góc cầm tự nhiên theo 8 hướng; khi Tấn công: xoay nhanh theo hướng chuột!
    let weaponAngle;
    let swingOffset = 0;
    let recoil = 0;
    if (isAttacking) {
      weaponAngle = hero.swingAngle;
      const p = 1 - hero.swingTimer / hero.swingDuration;
      if (hero.weaponId === 'bow') {
        recoil = -Math.sin(p * Math.PI) * 7;
      } else {
        swingOffset = (-1.15 + p * 2.3) * hero.swingSign;
      }
    } else {
      weaponAngle = hero.dir.flip ? (Math.PI - sock.restAngle) : sock.restAngle;
    }

    const bob = hero.isMoving ? Math.sin(hero.animTime * 1.6) * 1.8 : Math.sin(hero.animTime) * 0.9;
    const hx = hero.x + (hero.dir.flip ? -sock.x : sock.x) + (isAttacking ? Math.cos(weaponAngle) * (recoil + 5) : 0);
    const hy = hero.y + sock.y + bob + (isAttacking ? Math.sin(weaponAngle) * (recoil * 0.6) : 0);

    const dh = hero.weaponId === 'hammer' ? 54 : (hero.weaponId === 'bow' ? 46 : 52);
    const dw = dh * aspect;

    ctx.save();
    ctx.translate(hx, hy);
    const baseRot = hero.weaponId === 'bow' ? 0 : Math.PI / 2;
    ctx.rotate(weaponAngle + swingOffset + baseRot);
    if (hero.weaponId === 'bow' && Math.cos(weaponAngle) < 0) {
      ctx.scale(1, -1); // Lật Cung đúng chiều khi nhắm sang trái
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // Đặt tâm xoay (0, 0) đúng tại chuôi vũ khí (82% từ trên xuống cho Kiếm/Búa, tâm cung cho Cung)
    ctx.drawImage(
      weaponsSheet.canvas,
      sx, sy, sw, sh,
      -dw / 2, hero.weaponId === 'bow' ? -dh / 2 : -dh * 0.82, dw, dh
    );
    ctx.restore();
  }

  function drawSpriteEntity(sheet, x, y, size, dir, frame, alpha = 1, flash = false) {
    if (alpha >= 0.99) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.beginPath();
      ctx.ellipse(x, y + 2, size * 0.30, size * 0.13, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (!sheet.ready) return;

    const box = sheet.boxes?.[dir.row]?.[frame];
    const sx = box ? box.sx : frame * sheet.cellW;
    const sy = box ? box.sy : dir.row * sheet.cellH;
    const sw = box ? box.sw : sheet.cellW;
    const sh = box ? box.sh : sheet.cellH;

    // Scale theo refH chuẩn của sheet -> Idle / Run / Attack / Death luôn CÙNG 1 kích thước thực!
    const scale = size / (sheet.refH || sh);
    const dw = sw * scale;
    const dh = sh * scale;

    ctx.save();
    ctx.globalAlpha = flash ? 0.55 : alpha;
    ctx.translate(x, y);
    if (dir.flip) ctx.scale(-1, 1);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // Neo chính xác đáy-giữa của khung bao nhân vật xuống mặt đất (x, y)
    ctx.drawImage(sheet.canvas, sx, sy, sw, sh, -dw / 2, -dh, dw, dh);
    ctx.restore();
  }

  function render(ts) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewW, viewH);

    const { ox, oy } = getCamOrigin();
    const sxShake = shakeTime > 0 ? (Math.random() - 0.5) * shakeMag * 2 : 0;
    const syShake = shakeTime > 0 ? (Math.random() - 0.5) * shakeMag * 2 : 0;

    ctx.save();
    ctx.translate(Math.round(ox + sxShake), Math.round(oy + syShake));

    drawArenaFloor();
    drawPedestals(ts);

    // Vẽ dấu click chuột phải MOBA
    for (const cm of clickMarkers) {
      const p = 1 - cm.life / cm.maxLife;
      ctx.save();
      ctx.strokeStyle = `rgba(74, 222, 128, ${1 - p})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(cm.x, cm.y, 10 + p * 22, 6 + p * 12, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Vẽ sóng xung kích
    for (const sw of shockwaves) {
      const p = 1 - sw.life / sw.maxLife;
      ctx.save();
      ctx.strokeStyle = sw.color;
      ctx.globalAlpha = 1 - p;
      ctx.lineWidth = 4 * (1 - p) + 1;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.r + (sw.maxR - sw.r) * p, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Bóng mờ Dash
    for (const ai of hero.afterImages) {
      drawSpriteEntity(heroSheet, ai.x, ai.y, hero.size, ai.dir, ai.frame, ai.alpha, false);
    }

    // Y-Sorting
    const drawList = [
      ...PILLARS.map((p) => ({ y: p.y, draw: () => drawPillar(p) })),
      ...enemies.map((e) => ({ y: e.y, draw: () => drawEnemy(e) })),
      {
        y: pet.y,
        draw: () => {
          const f = pet.isMoving ? Math.floor(pet.animTime) % 4 : 0;
          const bob = pet.isMoving ? 0 : Math.sin(pet.animTime * 1.6) * 2;
          drawSpriteEntity(petSheet, pet.x, pet.y + bob, pet.size, pet.dir, f, 1, false);
        },
      },
      {
        y: hero.y,
        draw: () => {
          if (gameState === 'dying' || gameState === 'gameover') {
            const df = Math.min(3, Math.floor((deathTimer / DEATH_DURATION) * 4));
            drawSpriteEntity(heroDeathSheet, hero.x, hero.y, hero.size, { row: 1, flip: hero.dir.flip }, df, 1, false);
            if (droppedWeapon && weaponsSheet.ready) {
              const col = WEAPON_COL[droppedWeapon.id] ?? 0;
              const inset = weaponsSheet.inset || 0;
              ctx.save();
              ctx.translate(droppedWeapon.x, droppedWeapon.y);
              ctx.rotate(droppedWeapon.rot);
              ctx.drawImage(
                weaponsSheet.canvas,
                col * weaponsSheet.cellW + inset, inset,
                weaponsSheet.cellW - inset * 2, weaponsSheet.cellH - inset * 2,
                -26, -26, 52, 52
              );
              ctx.restore();
            }
            return;
          }

          // State Machine: HURT > ATTACK > RUN/DASH > IDLE
          let activeSheet = heroIdleSheet.ready ? heroIdleSheet : heroSheet;
          let activeDir = hero.dir;
          let frame = Math.floor(hero.animTime) % 4;
          if (hero.hurtTimer > 0 && heroDeathSheet.ready) {
            activeSheet = heroDeathSheet;
            activeDir = { row: 0, flip: hero.dir.flip };
            frame = Math.min(3, Math.floor((1 - hero.hurtTimer / 0.26) * 4));
          } else if (hero.swingTimer > 0 && heroAttackSheet.ready) {
            activeSheet = heroAttackSheet;
            const p = 1 - hero.swingTimer / hero.swingDuration;
            frame = Math.min(3, Math.floor(p * 4));
          } else if (hero.isMoving) {
            activeSheet = heroSheet;
          }

          const behind = hero.dir.row >= 3; // N, NE, NW -> vẽ vũ khí sau lưng
          if (behind) drawHeldWeapon();
          drawSpriteEntity(activeSheet, hero.x, hero.y, hero.size, activeDir, frame, 1, hero.hurtFlash > 0);
          if (!behind) drawHeldWeapon();
        },
      },
    ];
    drawList.sort((a, b) => a.y - b.y);
    for (const item of drawList) item.draw();

    // Vẽ vệt chém Slash
    for (const sl of slashes) {
      const a = sl.life / sl.maxLife;
      ctx.save();
      ctx.globalAlpha = a * 0.65;
      ctx.strokeStyle = sl.color;
      ctx.lineWidth = 10 * a + 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(sl.x, sl.y, sl.radius, sl.angle - sl.arc / 2, sl.angle + sl.arc / 2);
      ctx.stroke();
      ctx.restore();
    }

    // Vẽ Sprite VFX phát sáng (Additive 'lighter' blending kiểu Hades!)
    if (vfxSheet.ready && spriteVfx.length > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const fx of spriteVfx) {
        const progress = 1 - Math.max(0, fx.life / fx.maxLife);
        const frame = Math.min(3, Math.floor(progress * 4));
        ctx.save();
        ctx.translate(fx.x, fx.y);
        ctx.rotate(fx.angle);
        ctx.globalAlpha = Math.min(1, (fx.life / fx.maxLife) * 1.4);
        ctx.drawImage(
          vfxSheet.img,
          frame * vfxSheet.cellW, fx.row * vfxSheet.cellH,
          vfxSheet.cellW, vfxSheet.cellH,
          -fx.size / 2, -fx.size / 2, fx.size, fx.size
        );
        ctx.restore();
      }
      ctx.restore();
    }

    // Vẽ tia lửa particles
    for (const pt of particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Vẽ Đạn & Mũi Tên Cung Linh có vệt sáng năng lượng
    for (const pr of projectiles) {
      ctx.save();
      if (pr.isArrow) {
        const a = Math.atan2(pr.vy, pr.vx);
        ctx.translate(pr.x, pr.y);
        ctx.rotate(a);
        // Vệt đuôi phát sáng
        const tailGrad = ctx.createLinearGradient(-34, 0, 12, 0);
        tailGrad.addColorStop(0, 'rgba(74, 222, 128, 0)');
        tailGrad.addColorStop(1, pr.color);
        ctx.strokeStyle = tailGrad;
        ctx.lineWidth = pr.pierce ? 7 : 4.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-34, 0);
        ctx.lineTo(10, 0);
        ctx.stroke();
        // Mũi tên trắng sáng ở đầu
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(14, 0);
        ctx.lineTo(2, -5);
        ctx.lineTo(2, 5);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = pr.color;
        ctx.beginPath();
        ctx.arc(pr.x, pr.y, pr.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    }

    // Số sát thương nhảy lên
    for (const pop of popups) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, pop.life / pop.maxLife);
      ctx.font = '800 15px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3.5;
      ctx.strokeText(pop.text, pop.x, pop.y);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
      ctx.restore();
    }

    ctx.restore();
  }

  // ==================== MAIN LOOP ====================
  spawnWave(1);
  let lastTs = performance.now();
  let fpsFrames = 0;
  let fpsLast = performance.now();

  function loop(ts) {
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;

    update(dt);
    render(ts);

    fpsFrames++;
    if (ts - fpsLast >= 400) {
      const fps = Math.round((fpsFrames * 1000) / (ts - fpsLast));
      fpsFrames = 0;
      fpsLast = ts;
      hudEl.textContent = `FPS: ${fps} · ☠️ ${kills}`;
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
