(() => {
  'use strict';

  const canvas = document.getElementById('sindesCanvas');
  const ctx = canvas.getContext('2d');
  const hudEl = document.getElementById('sindesHud');
  const joyEl = document.getElementById('sindesJoystick');
  const knobEl = document.getElementById('sindesJoystickKnob');
  const dashBtn = document.getElementById('sindesDashBtn');
  const dashLabel = document.getElementById('sindesDashLabel');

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

  // 4 cột đá cổ để test va chạm & Y-sorting (đi sau bị che, đi trước nổi lên)
  const PILLARS = [
    { x: 520, y: 380, rx: 36, ry: 22, h: 120 },
    { x: 1080, y: 380, rx: 36, ry: 22, h: 120 },
    { x: 520, y: 740, rx: 36, ry: 22, h: 120 },
    { x: 1080, y: 740, rx: 36, ry: 22, h: 120 },
  ];

  // ==================== SPRITE LOADER (AUTO CHROMA-KEY FOR JPG MOCKUPS) ====================
  // Hỗ trợ cả .webp nền trong suốt (khi bạn vẽ bản chính thức) lẫn .jpg phôi mẫu nền #F4F4F6.
  function loadSpriteSheet(url, rows, cols) {
    const sheet = { ready: false, canvas: null, rows, cols, cellW: 0, cellH: 0 };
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

      // Nếu là ảnh JPG phôi mẫu (không có kênh alpha), tự động tách nền sáng #F4F4F6 + kẻ lưới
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
          return mn >= 204 && (mx - mn) <= 24;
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
        // Seed thêm các góc trong của từng ô 5x4 để xóa sạch nền từng ô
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

        // Làm mềm nhẹ viền (1px anti-alias)
        octx.putImageData(imgData, 0, 0);
      }

      sheet.canvas = off;
      sheet.cellW = w / cols;
      sheet.cellH = h / rows;
      sheet.ready = true;
    };
    img.src = url;
    return sheet;
  }

  const heroSheet = loadSpriteSheet('/img/sindes/hero-run.jpg?v=20261230a', 5, 4);
  const petSheet = loadSpriteSheet('/img/sindes/pet-monkey-run.jpg?v=20261230a', 5, 4);

  // ==================== 5-ROW -> 8-DIRECTION MAPPER ====================
  // Row 0: S (Down), Row 1: SE (Down-Right), Row 2: E (Right), Row 3: NE (Up-Right), Row 4: N (Up)
  // Flip X cho SW, W, NW
  const DIR_TABLE = [
    { name: 'E',  row: 2, flip: false }, // 0 deg
    { name: 'SE', row: 1, flip: false }, // 45 deg
    { name: 'S',  row: 0, flip: false }, // 90 deg
    { name: 'SW', row: 1, flip: true  }, // 135 deg
    { name: 'W',  row: 2, flip: true  }, // 180 deg
    { name: 'NW', row: 3, flip: true  }, // -135 deg
    { name: 'N',  row: 4, flip: false }, // -90 deg
    { name: 'NE', row: 3, flip: false }, // -45 deg
  ];

  function vectorToDir(vx, vy) {
    const angle = Math.atan2(vy, vx); // -PI..PI, 0 = East, PI/2 = South
    const octant = (Math.round(angle / (Math.PI / 4)) + 8) % 8;
    return DIR_TABLE[octant];
  }

  // ==================== ENTITIES ====================
  const hero = {
    x: WORLD_W / 2,
    y: WORLD_H / 2 + 40,
    vx: 0,
    vy: 0,
    speed: 270,
    radius: 22,
    size: 116, // Chiều cao hiển thị Nhân vật chính
    dir: DIR_TABLE[2], // Mặc định nhìn thẳng S
    animTime: 0,
    isMoving: false,
    // Dash kiểu Hades
    dashTimer: 0,
    dashDuration: 0.19,
    dashSpeed: 760,
    dashCd: 0,
    dashCooldownMax: 0.8,
    dashDirX: 0,
    dashDirY: 1,
    afterImages: [],
    afterImageTick: 0,
  };

  const pet = {
    x: hero.x - 68,
    y: hero.y + 18,
    vx: 0,
    vy: 0,
    size: 58, // Đúng bằng 1/2 chiều cao Nhân vật chính!
    dir: DIR_TABLE[2],
    animTime: 0,
    isMoving: false,
  };

  const camera = { x: hero.x, y: hero.y };

  // ==================== INPUT (WASD + ARROWS + JOYSTICK + DASH) ====================
  const keysDown = new Set();
  const MOVE_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  let joyX = 0;
  let joyY = 0;
  let joyPointerId = null;

  function triggerDash() {
    if (hero.dashCd > 0 || hero.dashTimer > 0) return;
    const inp = getMoveInput();
    let dx = inp.x;
    let dy = inp.y;
    if (Math.hypot(dx, dy) < 0.1) {
      // Nếu đang đứng yên, Dash theo hướng đang nhìn
      const map = {
        E: [1, 0], SE: [0.707, 0.707], S: [0, 1], SW: [-0.707, 0.707],
        W: [-1, 0], NW: [-0.707, -0.707], N: [0, -1], NE: [0.707, -0.707],
      };
      [dx, dy] = map[hero.dir.name] || [0, 1];
    } else {
      const len = Math.hypot(dx, dy);
      dx /= len;
      dy /= len;
    }
    hero.dashDirX = dx;
    hero.dashDirY = dy;
    hero.dir = vectorToDir(dx, dy);
    hero.dashTimer = hero.dashDuration;
    hero.dashCd = hero.dashCooldownMax;
    hero.afterImageTick = 0;
  }

  function getMoveInput() {
    let x = joyX;
    let y = joyY;
    if (keysDown.has('KeyA') || keysDown.has('ArrowLeft')) x -= 1;
    if (keysDown.has('KeyD') || keysDown.has('ArrowRight')) x += 1;
    if (keysDown.has('KeyW') || keysDown.has('ArrowUp')) y -= 1;
    if (keysDown.has('KeyS') || keysDown.has('ArrowDown')) y += 1;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    return { x, y };
  }

  window.addEventListener('keydown', (e) => {
    if (MOVE_CODES.has(e.code)) {
      if (e.code.startsWith('Arrow')) e.preventDefault();
      keysDown.add(e.code);
    } else if (e.code === 'Space') {
      e.preventDefault();
      triggerDash();
    }
  });
  window.addEventListener('keyup', (e) => { keysDown.delete(e.code); });
  window.addEventListener('blur', () => { keysDown.clear(); });

  function updateJoy(e) {
    const rect = joyEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.36;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    joyX = dx / maxR;
    joyY = dy / maxR;
    knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  function resetJoy() {
    joyPointerId = null;
    joyX = 0;
    joyY = 0;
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
  dashBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); triggerDash(); });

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
    if (hero.dashCd > 0) hero.dashCd = Math.max(0, hero.dashCd - dt);

    if (hero.dashTimer > 0) {
      hero.dashTimer = Math.max(0, hero.dashTimer - dt);
      hero.vx = hero.dashDirX * hero.dashSpeed;
      hero.vy = hero.dashDirY * hero.dashSpeed;
      hero.isMoving = true;
      hero.animTime += dt * 14;
      hero.afterImageTick -= dt;
      if (hero.afterImageTick <= 0) {
        hero.afterImageTick = 0.045;
        hero.afterImages.push({
          x: hero.x,
          y: hero.y,
          dir: hero.dir,
          frame: Math.floor(hero.animTime) % 4,
          alpha: 0.48,
        });
      }
    } else {
      const inp = getMoveInput();
      const mag = Math.hypot(inp.x, inp.y);
      if (mag > 0.06) {
        hero.vx = inp.x * hero.speed;
        hero.vy = inp.y * hero.speed;
        hero.dir = vectorToDir(inp.x, inp.y);
        hero.isMoving = true;
        hero.animTime += dt * (8 + mag * 3);
      } else {
        hero.vx *= 0.72;
        hero.vy *= 0.72;
        hero.isMoving = false;
        hero.animTime = 0;
      }
    }

    hero.x += hero.vx * dt;
    hero.y += hero.vy * dt;
    resolveCollisions(hero, hero.radius);

    // Cập nhật bóng mờ Dash
    for (let i = hero.afterImages.length - 1; i >= 0; i--) {
      hero.afterImages[i].alpha -= dt * 2.4;
      if (hero.afterImages[i].alpha <= 0) hero.afterImages.splice(i, 1);
    }

    // Pet Trợ Thủ bám theo Hero (giữ khoảng cách ~74px, tự tăng tốc khi bị bỏ xa)
    const pdx = hero.x - pet.x;
    const pdy = hero.y - pet.y;
    const pdist = Math.hypot(pdx, pdy);
    const followDist = 74;
    if (pdist > followDist) {
      const petSpeed = pdist > 180 ? 380 : 250;
      const nx = pdx / pdist;
      const ny = pdy / pdist;
      pet.vx = nx * petSpeed;
      pet.vy = ny * petSpeed;
      pet.x += pet.vx * dt;
      pet.y += pet.vy * dt;
      pet.dir = vectorToDir(nx, ny);
      pet.isMoving = true;
      pet.animTime += dt * 10;
    } else {
      pet.isMoving = false;
      pet.animTime += dt * 3;
    }
    resolveCollisions(pet, 14);

    // Camera bám mượt
    const lerp = 1 - Math.exp(-8 * dt);
    camera.x += (hero.x - camera.x) * lerp;
    camera.y += (hero.y - camera.y) * lerp;

    // Cập nhật nút Dash
    if (hero.dashCd > 0) {
      dashBtn.classList.add('is-cd');
      dashLabel.textContent = `${hero.dashCd.toFixed(1)}s`;
    } else {
      dashBtn.classList.remove('is-cd');
      dashLabel.textContent = 'DASH';
    }
  }

  // ==================== RENDERING ====================
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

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
    // Nền ngoài đấu trường (vực tối kiểu Hades)
    ctx.fillStyle = '#0b1020';
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);

    // Sàn đá cổ 2.5D
    const grad = ctx.createRadialGradient(WORLD_W / 2, WORLD_H / 2, 120, WORLD_W / 2, WORLD_H / 2, 860);
    grad.addColorStop(0, '#3b3248');
    grad.addColorStop(0.65, '#272235');
    grad.addColorStop(1, '#181524');
    ctx.fillStyle = grad;
    ctx.fillRect(ARENA_PAD - 26, ARENA_PAD - 26, WORLD_W - (ARENA_PAD - 26) * 2, WORLD_H - (ARENA_PAD - 26) * 2);

    // Lưới gạch đá isometric nhẹ
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 235, 200, 0.06)';
    ctx.lineWidth = 1.5;
    const tile = 72;
    for (let x = ARENA_PAD - 26; x <= WORLD_W - ARENA_PAD + 26; x += tile) {
      ctx.beginPath();
      ctx.moveTo(x, ARENA_PAD - 26);
      ctx.lineTo(x, WORLD_H - ARENA_PAD + 26);
      ctx.stroke();
    }
    for (let y = ARENA_PAD - 26; y <= WORLD_H - ARENA_PAD + 26; y += tile) {
      ctx.beginPath();
      ctx.moveTo(ARENA_PAD - 26, y);
      ctx.lineTo(WORLD_W - ARENA_PAD + 26, y);
      ctx.stroke();
    }

    // Vòng tròn trung tâm đấu trường
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.22)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(WORLD_W / 2, WORLD_H / 2, 160, 110, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Viền tường đá bao quanh
    ctx.strokeStyle = '#64567a';
    ctx.lineWidth = 8;
    ctx.strokeRect(ARENA_PAD - 26, ARENA_PAD - 26, WORLD_W - (ARENA_PAD - 26) * 2, WORLD_H - (ARENA_PAD - 26) * 2);
    ctx.restore();
  }

  function drawPillar(p) {
    // Bóng đổ dưới chân cột
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.ellipse(p.x + 8, p.y + 6, p.rx + 8, p.ry + 6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Thân cột 2.5D
    const bodyGrad = ctx.createLinearGradient(p.x - p.rx, p.y, p.x + p.rx, p.y);
    bodyGrad.addColorStop(0, '#475569');
    bodyGrad.addColorStop(0.45, '#94a3b8');
    bodyGrad.addColorStop(1, '#334155');
    ctx.fillStyle = bodyGrad;
    ctx.fillRect(p.x - p.rx, p.y - p.h, p.rx * 2, p.h);

    // Đáy cong cột
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, p.rx, p.ry, 0, 0, Math.PI);
    ctx.fill();

    // Đỉnh cột 2.5D
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y - p.h, p.rx + 4, p.ry + 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function drawSpriteEntity(sheet, x, y, size, dir, frame, alpha = 1, shadowScale = 1) {
    // Bóng elip mềm dưới chân
    if (alpha >= 0.99) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.beginPath();
      ctx.ellipse(x, y + 2, size * 0.24 * shadowScale, size * 0.11 * shadowScale, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    if (!sheet.ready) {
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(x, y - size * 0.4, size * 0.25, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    const sx = frame * sheet.cellW;
    const sy = dir.row * sheet.cellH;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    if (dir.flip) ctx.scale(-1, 1);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // Neo chân tại mốc ~86% chiều cao ô
    ctx.drawImage(
      sheet.canvas,
      sx, sy, sheet.cellW, sheet.cellH,
      -size / 2, -size * 0.86, size, size
    );
    ctx.restore();
  }

  function render() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewW, viewH);

    // Camera clamp nhẹ
    const camX = Math.max(viewW / 2 - 80, Math.min(WORLD_W - viewW / 2 + 80, camera.x));
    const camY = Math.max(viewH / 2 - 80, Math.min(WORLD_H - viewH / 2 + 80, camera.y));

    ctx.save();
    ctx.translate(Math.round(viewW / 2 - camX), Math.round(viewH / 2 - camY));

    drawArenaFloor();

    // Vẽ bóng mờ Dash
    for (const ai of hero.afterImages) {
      drawSpriteEntity(heroSheet, ai.x, ai.y, hero.size, ai.dir, ai.frame, ai.alpha, 0);
    }

    // Y-Sorting: sắp xếp cột, Hero, Pet theo tọa độ Y để che khuất đúng chiều sâu 2.5D
    const drawList = [
      ...PILLARS.map((p) => ({ y: p.y, draw: () => drawPillar(p) })),
      {
        y: pet.y,
        draw: () => {
          const f = pet.isMoving ? Math.floor(pet.animTime) % 4 : 0;
          const bob = pet.isMoving ? 0 : Math.sin(pet.animTime * 1.6) * 2;
          drawSpriteEntity(petSheet, pet.x, pet.y + bob, pet.size, pet.dir, f, 1, 1);
        },
      },
      {
        y: hero.y,
        draw: () => {
          const f = hero.isMoving ? Math.floor(hero.animTime) % 4 : 0;
          drawSpriteEntity(heroSheet, hero.x, hero.y, hero.size, hero.dir, f, 1, 1);
        },
      },
    ];
    drawList.sort((a, b) => a.y - b.y);
    for (const item of drawList) item.draw();

    ctx.restore();
  }

  // ==================== MAIN LOOP & FPS HUD ====================
  let lastTs = performance.now();
  let fpsFrames = 0;
  let fpsLast = performance.now();
  let currentFps = 60;

  function loop(ts) {
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;

    update(dt);
    render();

    fpsFrames++;
    if (ts - fpsLast >= 400) {
      currentFps = Math.round((fpsFrames * 1000) / (ts - fpsLast));
      fpsFrames = 0;
      fpsLast = ts;
      const st = hero.dashTimer > 0 ? 'DASH' : (hero.isMoving ? 'RUN' : 'IDLE');
      hudEl.innerHTML = `FPS: <strong>${currentFps}</strong> · Hướng: <strong>${hero.dir.name}</strong> · ${st}`;
    }

    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
