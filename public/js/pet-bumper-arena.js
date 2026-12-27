(() => {
  'use strict';

  const el = {
    view: document.getElementById('bumperArenaView'),
    canvas: document.getElementById('bumperCanvas'),
    phaseBadge: document.getElementById('bumperPhaseBadge'),
    potBadge: document.getElementById('bumperPotBadge'),
    timerBadge: document.getElementById('bumperTimerBadge'),
    overlay: document.getElementById('bumperOverlay'),
    overlayTitle: document.getElementById('bumperOverlayTitle'),
    overlaySub: document.getElementById('bumperOverlaySub'),
    joystick: document.getElementById('bumperJoystick'),
    knob: document.getElementById('bumperKnob'),
    dashBtn: document.getElementById('bumperDashBtn'),
    shootBtn: document.getElementById('bumperShootBtn'),
    petSelect: document.getElementById('bumperPetSelect'),
    betSelect: document.getElementById('bumperBetSelect'),
    playerList: document.getElementById('bumperPlayerList'),
    joinBtn: document.getElementById('bumperJoinBtn'),
    addBotBtn: document.getElementById('bumperAddBotBtn'),
    clearBotsBtn: document.getElementById('bumperClearBotsBtn'),
    readyBtn: document.getElementById('bumperReadyBtn'),
    startBtn: document.getElementById('bumperStartBtn'),
    leaveBtn: document.getElementById('bumperLeaveBtn'),
    controlsBox: document.getElementById('bumperControls'),
    spectatorNotice: document.getElementById('bumperSpectatorNotice'),
    spectatorsCount: document.getElementById('bumperSpectatorsCount'),
    spectatorsList: document.getElementById('bumperSpectatorsList'),
  };

  if (!el.view || !el.canvas) return;
  const ctx = el.canvas.getContext('2d');
  const CANVAS_SIZE = 600;
  const WORLD_SIZE = 600;
  const SCALE = CANVAS_SIZE / WORLD_SIZE;
  const DPR = Math.min(2, window.devicePixelRatio || 1);
  el.canvas.width = Math.round(CANVAS_SIZE * DPR);
  el.canvas.height = Math.round(CANVAS_SIZE * DPR);

  const arenaImg = new Image();
  arenaImg.src = '/img/bumper-arena-pixel.webp?v=20261221c';

  // Trái tim pixel 7x6 có viền đen sắc nét
  const PIXEL_HEART = [
    '0110110',
    '1221221',
    '1222221',
    '0122210',
    '0012100',
    '0001000',
  ];
  function drawPixelHeart(cx, cy, filled) {
    const px = 2; // mỗi ô pixel = 2x2px -> tim 14x12px
    const startX = Math.round(cx - (7 * px) / 2);
    const startY = Math.round(cy - (6 * px) / 2);
    for (let r = 0; r < PIXEL_HEART.length; r++) {
      const row = PIXEL_HEART[r];
      for (let c = 0; c < row.length; c++) {
        const ch = row[c];
        if (ch === '0') continue;
        ctx.fillStyle = ch === '1' ? '#0f172a' : (filled ? '#ef4444' : '#475569');
        ctx.fillRect(startX + c * px, startY + r * px, px, px);
      }
    }
  }

  const spriteCache = new Map();
  function getSprite(url) {
    if (!url) return null;
    if (!spriteCache.has(url)) {
      const img = new Image();
      img.src = url;
      spriteCache.set(url, img);
    }
    return spriteCache.get(url);
  }

  const state = {
    isTabActive: false,
    boundSocket: null,
    server: null,
    renderPos: new Map(), // id -> { x, y }
    particles: [],
    trails: new Map(), // id -> [{ x, y, life, color }]
    shockwaves: [], // { x, y, r, maxR, color, life, maxLife }
    vfxPopups: [], // { x, y, vx, vy, text, life, maxLife }
    prevStunned: new Set(),
    shakeUntil: 0,
    joyX: 0,
    joyY: 0,
    keysDown: new Set(),
    pendingDash: false,
    pendingShoot: false,
    lastInputSentAt: 0,
    rafId: 0,
    lastFrameAt: 0,
  };

  const PET_DASH_VFX = {
    wukong_monkey: { color: '#facc15', secondary: '#f97316', icon: '🔥', arc: true },
    lucky_cat:     { color: '#ef4444', secondary: '#fbbf24', icon: '💰', arc: false },
    banana_cat:    { color: '#fde047', secondary: '#f59e0b', icon: '🍌', arc: false },
    corgi:         { color: '#fb923c', secondary: '#fed7aa', icon: '🐾', arc: false },
    axolotl:       { color: '#f472b6', secondary: '#67e8f9', icon: '🫧', arc: false },
    crocodile:     { color: '#22c55e', secondary: '#14b8a6', icon: '🌊', arc: true },
    blue_bird:     { color: '#38bdf8', secondary: '#bae6fd', icon: '🪶', arc: true },
  };
  function getPetVfx(petId) {
    return PET_DASH_VFX[petId] || PET_DASH_VFX.lucky_cat;
  }
  function spawnImpactVfx(wx, wy, vfx, triggerShake = true) {
    state.shockwaves.push({
      x: wx,
      y: wy,
      r: 12,
      maxR: 62,
      color: vfx.color,
      life: 0.28,
      maxLife: 0.28,
    });
    spawnSplash(wx, wy, vfx.color, 10);
    spawnSplash(wx, wy, vfx.secondary, 6);
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.random() * 0.6;
      const spd = 48 + Math.random() * 55;
      state.vfxPopups.push({
        x: wx,
        y: wy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 20,
        text: vfx.icon,
        life: 0.55,
        maxLife: 0.55,
      });
    }
    if (triggerShake) {
      state.shakeUntil = performance.now() + 130;
    }
  }

  function bridge() {
    return window.GemsGameBridge || null;
  }

  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatNumber(n) {
    const val = Number(n);
    return Number.isFinite(val) ? val.toLocaleString('vi-VN') : '0';
  }

  function spawnSplash(wx, wy, color = '#bae6fd', count = 12) {
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 40 + Math.random() * 95;
      state.particles.push({
        x: wx,
        y: wy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.55,
        maxLife: 0.55,
        size: 4 + Math.floor(Math.random() * 4),
        color,
      });
    }
  }

  function updateUI() {
    const srv = state.server;
    if (!srv) return;
    const myId = String(bridge()?.getTelegramId?.() || '');
    const players = Array.isArray(srv.players) ? srv.players : [];
    const me = players.find((p) => String(p.id) === myId);
    const isHost = myId && String(srv.hostId || '') === myId;
    const aliveCount = players.filter((p) => p.alive).length;

    if (el.phaseBadge) {
      el.phaseBadge.textContent =
        srv.phase === 'playing' ? `🥊 Còn ${aliveCount}/${players.length}`
          : srv.phase === 'countdown' ? '⏳ Chuẩn bị...'
            : srv.phase === 'finished' ? '🏆 Kết thúc'
              : `🥊 Sảnh (${players.length}/8)`;
    }
    if (el.potBadge) {
      el.potBadge.textContent = `💰 Quỹ: ${formatNumber(srv.pot)} Xu`;
    }
    if (el.timerBadge) {
      const sec = srv.phase === 'playing'
        ? Math.ceil((srv.remainingMs || 0) / 1000)
        : srv.phase === 'countdown'
          ? Math.ceil((srv.countdownMs || 0) / 1000)
          : 90;
      el.timerBadge.textContent = `⏱ ${sec}s`;
    }

    if (el.betSelect) {
      el.betSelect.value = String(srv.entryBet || 0);
      el.betSelect.disabled = srv.phase !== 'lobby' || (srv.hostId && !isHost);
    }
    if (el.petSelect) {
      if (me?.petId) el.petSelect.value = me.petId;
      el.petSelect.disabled = srv.phase !== 'lobby';
    }

    if (el.playerList) {
      if (!players.length) {
        el.playerList.innerHTML = '<span class="bc-muted">Chưa có ai vào đấu trường...</span>';
      } else {
        el.playerList.innerHTML = players.map((p) => {
          const readyIcon = p.ready || String(p.id) === String(srv.hostId) ? '✅' : '⏳';
          return `<span class="bumper-pill ${p.ready ? 'is-ready' : ''}">${readyIcon} ${escapeHtml(p.name)} · ${escapeHtml(p.petName)}</span>`;
        }).join('');
      }
    }

    const inLobby = srv.phase === 'lobby';
    const hasBots = players.some((p) => p.isBot);
    if (el.joinBtn) el.joinBtn.hidden = !inLobby || Boolean(me);
    if (el.addBotBtn) el.addBotBtn.hidden = !inLobby || players.length >= 8;
    if (el.clearBotsBtn) el.clearBotsBtn.hidden = !inLobby || !hasBots;
    if (el.readyBtn) {
      el.readyBtn.hidden = !inLobby || !me || isHost;
      el.readyBtn.textContent = me?.ready ? '✓ Đã sẵn sàng' : '✓ Sẵn sàng';
    }
    if (el.startBtn) {
      el.startBtn.hidden = !inLobby || !me || !isHost;
      el.startBtn.disabled = players.length < 2;
    }
    if (el.leaveBtn) el.leaveBtn.hidden = !inLobby || !me;

    if (el.dashBtn) {
      const canDash = srv.phase === 'playing' && me?.alive && (me.dashReadyInMs || 0) <= 0;
      el.dashBtn.disabled = !canDash;
      el.dashBtn.textContent = (me?.dashReadyInMs || 0) > 0
        ? `⏳ ${(me.dashReadyInMs / 1000).toFixed(1)}s`
        : '⚡ HÚC';
    }
    if (el.shootBtn) {
      const ammo = Number(me?.skillAmmo || 0);
      const canShoot = srv.phase === 'playing' && me?.alive && ammo > 0;
      el.shootBtn.disabled = !canShoot;
      el.shootBtn.textContent = ammo > 0 ? `🎯 BẮN (${ammo})` : '🎯 BẮN';
    }

    // Chế độ Khán giả: ẩn cụm điều khiển khi đang xem trận đấu (không tham gia hoặc đã hết 3 mạng)
    const isActiveMatch = srv.phase === 'playing' || srv.phase === 'countdown';
    const isSpectatingMatch = isActiveMatch && (!me || !me.alive);
    if (el.controlsBox) el.controlsBox.hidden = isSpectatingMatch;
    if (el.spectatorNotice) {
      el.spectatorNotice.hidden = !isSpectatingMatch;
      if (isSpectatingMatch) {
        el.spectatorNotice.textContent = me && !me.alive
          ? '💀 Bạn đã hết 3 mạng — Đang theo dõi trận đấu ở chế độ Khán giả!'
          : '👁️ Bạn đang ở chế độ Khán giả — Theo dõi trận đấu & chờ ván sau để tham gia!';
      }
    }

    const specs = Array.isArray(srv.spectators) ? srv.spectators : [];
    if (el.spectatorsCount) el.spectatorsCount.textContent = String(specs.length);
    if (el.spectatorsList) {
      el.spectatorsList.textContent = specs.length
        ? specs.map((s) => s.name || 'Khán giả').join(', ')
        : 'Chưa có khán giả';
    }

    if (el.overlay && el.overlayTitle && el.overlaySub) {
      if (srv.phase === 'countdown') {
        el.overlay.hidden = false;
        el.overlayTitle.textContent = `⏳ Bắt đầu sau ${Math.max(1, Math.ceil((srv.countdownMs || 0) / 1000))}...`;
        el.overlaySub.textContent = 'Chuẩn bị giữ thăng bằng và đẩy đối thủ xuống nước!';
      } else if (srv.phase === 'finished' && srv.lastResult) {
        el.overlay.hidden = false;
        const rows = (srv.lastResult.rankings || []).slice(0, 3).map((r) => {
          const medal = r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : '🥉';
          const prizeTxt = r.prize > 0 ? ` (+${formatNumber(r.prize)} Xu)` : '';
          return `${medal} ${escapeHtml(r.name)} (${escapeHtml(r.petName)})${prizeTxt}`;
        });
        el.overlayTitle.textContent = '🏆 Kết quả Đấu Trường';
        el.overlaySub.innerHTML = rows.join('<br>') || 'Hòa!';
      } else {
        el.overlay.hidden = true;
      }
    }
  }

  function sendInput(forceDash = false, forceShoot = false, aimX = null, aimY = null) {
    const sock = state.boundSocket;
    if (!sock || !state.server || state.server.phase !== 'playing') return;
    let mx = state.joyX;
    let my = state.joyY;
    if (state.keysDown.has('a') || state.keysDown.has('arrowleft')) mx -= 1;
    if (state.keysDown.has('d') || state.keysDown.has('arrowright')) mx += 1;
    if (state.keysDown.has('w') || state.keysDown.has('arrowup')) my -= 1;
    if (state.keysDown.has('s') || state.keysDown.has('arrowdown')) my += 1;
    mx = Math.max(-1, Math.min(1, mx));
    my = Math.max(-1, Math.min(1, my));

    const payload = {
      moveX: mx,
      moveY: my,
      dash: Boolean(forceDash || state.pendingDash),
      shoot: Boolean(forceShoot || state.pendingShoot),
    };
    if (Number.isFinite(aimX) && Number.isFinite(aimY)) {
      payload.aimX = aimX;
      payload.aimY = aimY;
    }
    sock.emit('bumper:input', payload);
    state.pendingDash = false;
    state.pendingShoot = false;
    state.lastInputSentAt = performance.now();
  }

  function drawFrame(ts) {
    if (!state.isTabActive) {
      state.rafId = 0;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.008, (ts - (state.lastFrameAt || ts)) / 1000));
    state.lastFrameAt = ts;

    if (state.server?.phase === 'playing' && ts - state.lastInputSentAt > 50) {
      sendInput(false);
    }

    ctx.save();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    if (ts < state.shakeUntil) {
      ctx.translate((Math.random() - 0.5) * 7, (Math.random() - 0.5) * 7);
    }

    // Pixel ocean backdrop + island map
    ctx.fillStyle = '#0c4a6e';
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    if (arenaImg.complete && arenaImg.naturalWidth > 0) {
      ctx.drawImage(arenaImg, 0, 0, CANVAS_SIZE, CANVAS_SIZE);
    }

    const srv = state.server;
    const arenaR = (srv?.arenaRadius || 235) * SCALE;
    const cx = CANVAS_SIZE / 2;
    const cy = CANVAS_SIZE / 2;

    // Shrinking ring danger overlay
    if (srv && (srv.arenaRadius || 235) < 234) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
      ctx.arc(cx, cy, arenaR, 0, Math.PI * 2, true);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.24)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, arenaR, 0, Math.PI * 2);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.stroke();
      ctx.restore();
    }

    // Puddles
    for (const pd of srv?.puddles || []) {
      ctx.beginPath();
      ctx.arc(pd.x * SCALE, pd.y * SCALE, pd.r * SCALE, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(14, 116, 144, 0.35)';
      ctx.fill();
    }

    // Particles
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const pt = state.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.life -= dt;
      if (pt.life <= 0) {
        state.particles.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.fillRect(Math.round(pt.x * SCALE), Math.round(pt.y * SCALE), pt.size, pt.size);
    }
    ctx.globalAlpha = 1;

    // Players
    const players = srv?.players || [];
    const myId = String(bridge()?.getTelegramId?.() || '');
    const tSec = ts / 1000;

    // Cập nhật & vẽ Shockwaves (sóng xung kích khi húc trúng)
    for (let i = state.shockwaves.length - 1; i >= 0; i--) {
      const sw = state.shockwaves[i];
      sw.life -= dt;
      if (sw.life <= 0) {
        state.shockwaves.splice(i, 1);
        continue;
      }
      const prog = 1 - sw.life / sw.maxLife;
      const curR = sw.r + (sw.maxR - sw.r) * prog;
      ctx.save();
      ctx.beginPath();
      ctx.arc(sw.x * SCALE, sw.y * SCALE, curR * SCALE, 0, Math.PI * 2);
      ctx.strokeStyle = sw.color;
      ctx.globalAlpha = (1 - prog) * 0.9;
      ctx.lineWidth = 5 * (1 - prog * 0.6);
      ctx.stroke();
      ctx.restore();
    }

    // Cập nhật & vẽ Dash Trails (vệt tốc độ phía sau Pet đang Húc)
    for (const [pid, arr] of state.trails.entries()) {
      for (let i = arr.length - 1; i >= 0; i--) {
        arr[i].life -= dt;
        if (arr[i].life <= 0) arr.splice(i, 1);
      }
      if (!arr.length) {
        state.trails.delete(pid);
        continue;
      }
      for (const tr of arr) {
        const alpha = Math.max(0, tr.life / 0.22) * 0.42;
        ctx.save();
        ctx.beginPath();
        ctx.arc(tr.x * SCALE, tr.y * SCALE, 20 * (0.5 + (tr.life / 0.22) * 0.5), 0, Math.PI * 2);
        ctx.fillStyle = tr.color;
        ctx.globalAlpha = alpha;
        ctx.fill();
        ctx.restore();
      }
    }

    // Vẽ các quả cầu Buff nổi bật rõ nét tại trung tâm sàn đấu
    const BUFF_META = {
      speed: { color: '#facc15', glow: 'rgba(250, 204, 21, 0.48)', icon: '⚡', label: 'TỐC ĐỘ' },
      power: { color: '#fb7185', glow: 'rgba(251, 113, 133, 0.5)', icon: '💪', label: 'LỰC HÚC' },
      cooldown: { color: '#2dd4bf', glow: 'rgba(45, 212, 191, 0.48)', icon: '⏱️', label: 'HỒI CHIÊU' },
      skillshot: { color: '#38bdf8', glow: 'rgba(56, 189, 248, 0.52)', icon: '❄️', label: 'ĐẠN BĂNG' },
      heal: { color: '#ef4444', glow: 'rgba(239, 68, 68, 0.52)', icon: '❤️', label: 'HỒI MÁU' },
    };
    for (const bf of srv?.buffs || []) {
      const meta = BUFF_META[bf.type] || BUFF_META.speed;
      const bx = bf.x * SCALE;
      const by = bf.y * SCALE + Math.sin(tSec * 4.5 + bf.id) * 4;
      const pulse = (tSec * 1.4) % 1;
      ctx.save();
      // Vòng sóng phát sáng lan tỏa
      ctx.beginPath();
      ctx.arc(bx, by, 24 + pulse * 18, 0, Math.PI * 2);
      ctx.strokeStyle = meta.color;
      ctx.globalAlpha = (1 - pulse) * 0.75;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.globalAlpha = 1;

      // Vầng sáng mềm xung quanh
      ctx.beginPath();
      ctx.arc(bx, by, 30, 0, Math.PI * 2);
      ctx.fillStyle = meta.glow;
      ctx.fill();

      // Quả cầu nền tối tương phản cao + viền neon dày
      ctx.beginPath();
      ctx.arc(bx, by, 24, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
      ctx.fill();
      ctx.strokeStyle = meta.color;
      ctx.lineWidth = 3.5;
      ctx.stroke();

      // Icon lớn ở giữa
      ctx.font = '700 22px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(meta.icon, bx, by + 1);

      // Nhãn tên Buff viền đen sắc nét ngay bên dưới
      ctx.font = '800 11px sans-serif';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.95)';
      ctx.fillStyle = meta.color;
      ctx.strokeText(meta.label, bx, by + 33);
      ctx.fillText(meta.label, bx, by + 33);
      ctx.restore();
    }

    // Vẽ đạn kỹ năng định hướng (Skillshot) đang bay
    for (const pr of srv?.projectiles || []) {
      const px = pr.x * SCALE;
      const py = pr.y * SCALE;
      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, 12, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.9)';
      ctx.fill();
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.font = '700 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('❄️', px, py + 1);
      ctx.restore();
    }
    for (const p of players) {
      if (!p.alive) continue;
      let rp = state.renderPos.get(p.id);
      if (!rp) {
        rp = { x: p.x, y: p.y };
        state.renderPos.set(p.id, rp);
      } else {
        rp.x += (p.x - rp.x) * Math.min(1, dt * 16);
        rp.y += (p.y - rp.y) * Math.min(1, dt * 16);
      }

      const sx = rp.x * SCALE;
      const sy = rp.y * SCALE;
      const isMe = String(p.id) === myId;
      const vfx = getPetVfx(p.petId);

      // Phát hiện vừa bị húc trúng (stunned: false -> true) để bắn Shockwave + Screen Shake
      const wasStunned = state.prevStunned.has(p.id);
      if (p.stunned && !wasStunned) {
        state.prevStunned.add(p.id);
        // Tìm kẻ đang húc gần nhất để lấy màu effect của kẻ tấn công
        let attackerVfx = vfx;
        let bestD = 120;
        for (const other of players) {
          if (other.id === p.id || !other.alive) continue;
          const d = Math.hypot(other.x - p.x, other.y - p.y);
          if (d < bestD) { bestD = d; attackerVfx = getPetVfx(other.petId); }
        }
        spawnImpactVfx(rp.x, rp.y, attackerVfx, true);
      } else if (!p.stunned && wasStunned) {
        state.prevStunned.delete(p.id);
      }

      // Lưu vệt Dash Trail + sinh hạt đặc trưng khi đang Húc
      if (p.dashing) {
        let trArr = state.trails.get(p.id);
        if (!trArr) { trArr = []; state.trails.set(p.id, trArr); }
        trArr.push({ x: rp.x, y: rp.y, life: 0.22, color: vfx.color });
        if (trArr.length > 8) trArr.shift();
        if (Math.random() < 0.38) {
          state.vfxPopups.push({
            x: rp.x + (Math.random() - 0.5) * 18,
            y: rp.y + (Math.random() - 0.5) * 14,
            vx: -(p.vx || 0) * 0.12,
            vy: -(p.vy || 0) * 0.12 - 14,
            text: vfx.icon,
            life: 0.35,
            maxLife: 0.35,
          });
        }
      }

      // Cảnh báo mép đấu trường khi đứng quá sát rìa
      const distEdge = Math.hypot(rp.x - 300, rp.y - 300);
      const arenaR = Number(srv?.arenaRadius || 235);
      if (distEdge > arenaR - 32 && srv?.phase === 'playing') {
        const pulse = 0.45 + 0.4 * Math.abs(Math.sin(tSec * 10));
        ctx.beginPath();
        ctx.arc(sx, sy, 29, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(239, 68, 68, ${pulse})`;
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      // Bụi chân khi chạy nhanh
      if (!p.dashing && Math.hypot(p.vx || 0, p.vy || 0) > 85 && Math.random() < 0.28) {
        state.particles.push({
          x: rp.x + (Math.random() - 0.5) * 12,
          y: rp.y + 15,
          vx: -(p.vx || 0) * 0.15 + (Math.random() - 0.5) * 20,
          vy: -(p.vy || 0) * 0.15 - 8,
          r: 2.5 + Math.random() * 2,
          color: 'rgba(226, 232, 240, 0.55)',
          life: 0.22,
          maxLife: 0.22,
        });
      }

      // Shadow
      ctx.beginPath();
      ctx.ellipse(sx, sy + 16, 20, 8, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.fill();

      // Highlight ring for local player / Dash / Buff / Slow aura
      if (p.dashing || p.slowed || p.powerBuff || p.speedBuff || isMe) {
        ctx.beginPath();
        ctx.arc(sx, sy, 25, 0, Math.PI * 2);
        ctx.strokeStyle = p.slowed ? '#38bdf8' : p.dashing ? vfx.color : p.powerBuff ? '#ef4444' : p.speedBuff ? '#facc15' : '#38bdf8';
        ctx.lineWidth = (p.dashing || p.slowed || p.powerBuff || p.speedBuff) ? 4 : 2.5;
        ctx.stroke();
      }

      // Vòng cung năng lượng phía trước mặt khi đang Húc (cực kỳ có lực cho Khỉ/Cá Sấu/Chim Xanh & mọi Pet)
      if (p.dashing) {
        const ang = Math.atan2(p.vy || 0, p.vx || (p.dirX >= 0 ? 1 : -1));
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.arc(6, 0, vfx.arc ? 32 : 28, -0.85, 0.85);
        ctx.strokeStyle = vfx.color;
        ctx.lineWidth = vfx.arc ? 6 : 4;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(11, 0, vfx.arc ? 26 : 22, -0.65, 0.65);
        ctx.strokeStyle = vfx.secondary;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
      }

      const img = getSprite(p.spriteUrl);
      if (img && img.complete && img.naturalWidth > 0) {
        const autoRows = (img.naturalHeight / img.naturalWidth) > 1.7 ? 8 : (p.spriteRows || 6);
        const fw = img.naturalWidth / 4;
        const fh = img.naturalHeight / autoRows;
        let row = 0;
        if (p.stunned) row = autoRows >= 8 ? 7 : 2;
        else if (p.dashing) row = autoRows >= 8 ? 6 : 5;
        else if (Math.hypot(p.vx || 0, p.vy || 0) > 16) row = 3;
        const frame = Math.floor(tSec * (p.dashing || p.stunned ? 5 : 6)) % 4;

        const sqX = p.dashing ? 1.2 : (p.stunned ? 0.85 : 1);
        const sqY = p.dashing ? 0.84 : (p.stunned ? 1.15 : 1);
        ctx.save();
        ctx.translate(sx, sy - 6);
        ctx.scale(((p.dirX || 1) < 0 ? -1 : 1) * sqX, sqY);
        ctx.drawImage(img, frame * fw, row * fh, fw, fh, -28, -28, 56, 56);
        ctx.restore();
      }

      // Vẽ 3 trái tim đỏ style pixel viền đen phía trên phần tên
      const lives = Math.max(0, Math.min(3, Number(p.lives ?? 3)));
      for (let hi = 0; hi < 3; hi++) {
        drawPixelHeart(sx + (hi - 1) * 16, sy - 50, hi < lives);
      }

      if (p.stunned || p.slowed) {
        ctx.font = '700 16px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(p.stunned ? '💫' : '❄️', sx, sy - 64);
      }

      ctx.font = '700 14px "Be Vietnam Pro", "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = isMe ? '#fde047' : '#ffffff';
      ctx.strokeStyle = 'rgba(15,23,42,0.88)';
      ctx.lineWidth = 4;
      ctx.strokeText(p.name, sx, sy - 32);
      ctx.fillText(p.name, sx, sy - 32);
    }

    // Vẽ hạt emoji VFX bay tung tóe khi Húc / Va chạm
    for (let i = state.vfxPopups.length - 1; i >= 0; i--) {
      const vp = state.vfxPopups[i];
      vp.life -= dt;
      if (vp.life <= 0) {
        state.vfxPopups.splice(i, 1);
        continue;
      }
      vp.x += vp.vx * dt;
      vp.y += vp.vy * dt;
      ctx.save();
      ctx.globalAlpha = Math.max(0, vp.life / vp.maxLife);
      ctx.font = '700 15px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(vp.text, vp.x * SCALE, vp.y * SCALE);
      ctx.restore();
    }

    ctx.restore();
    state.rafId = requestAnimationFrame(drawFrame);
  }

  function bindSocket() {
    const sock = bridge()?.getSocket?.();
    if (!sock || state.boundSocket === sock) return;
    state.boundSocket = sock;

    sock.on('bumper:state', (srv) => {
      state.server = srv;
      updateUI();
    });
    sock.on('bumper:event', (evt) => {
      if (!evt) return;
      if (evt.type === 'ringout') {
        const rp = Array.from(state.renderPos.values())[0];
        if (rp) spawnSplash(rp.x, rp.y, '#bae6fd', 18);
        state.shakeUntil = performance.now() + 260;
      } else if (evt.type === 'clash' && Number.isFinite(evt.x) && Number.isFinite(evt.y)) {
        spawnImpactVfx(evt.x, evt.y, { color: '#fde047', secondary: '#fb923c', icon: '💥' }, true);
        spawnSplash(evt.x, evt.y, '#fde047', 16);
      } else if (evt.type === 'icehit' && Number.isFinite(evt.x) && Number.isFinite(evt.y)) {
        spawnSplash(evt.x, evt.y, '#67e8f9', 14);
      }
    });
  }

  // Virtual Joystick events
  let joyPointerId = null;
  function updateJoystick(clientX, clientY) {
    if (!el.joystick || !el.knob) return;
    const rect = el.joystick.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.36;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    el.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    state.joyX = dx / maxR;
    state.joyY = dy / maxR;
  }

  el.joystick?.addEventListener('pointerdown', (e) => {
    joyPointerId = e.pointerId;
    el.joystick.setPointerCapture?.(e.pointerId);
    updateJoystick(e.clientX, e.clientY);
  });
  el.joystick?.addEventListener('pointermove', (e) => {
    if (joyPointerId !== e.pointerId) return;
    updateJoystick(e.clientX, e.clientY);
  });
  const resetJoy = (e) => {
    if (joyPointerId !== e.pointerId) return;
    joyPointerId = null;
    state.joyX = 0;
    state.joyY = 0;
    if (el.knob) el.knob.style.transform = 'translate(0px, 0px)';
  };
  el.joystick?.addEventListener('pointerup', resetJoy);
  el.joystick?.addEventListener('pointercancel', resetJoy);

  el.dashBtn?.addEventListener('pointerdown', (evt) => {
    if (el.dashBtn.disabled) return;
    evt.preventDefault();
    evt.stopPropagation();
    state.pendingDash = true;
    sendInput(true, false);
  });
  el.shootBtn?.addEventListener('pointerdown', (evt) => {
    if (el.shootBtn.disabled) return;
    evt.preventDefault();
    evt.stopPropagation();
    state.pendingShoot = true;
    sendInput(false, true);
  });

  // Bấm chuột trái (hoặc chạm trực tiếp trên điện thoại) lên sàn đấu để bắn kỹ năng định hướng
  el.canvas?.addEventListener('pointerdown', (evt) => {
    if (evt.pointerType === 'mouse' && evt.button !== 0) return;
    if (!state.isTabActive || state.server?.phase !== 'playing') return;
    const myId = String(bridge()?.getTelegramId?.() || '');
    const me = (state.server?.players || []).find((p) => String(p.id) === myId);
    if (!me || !me.alive || !(Number(me.skillAmmo) > 0)) return;
    const rect = el.canvas.getBoundingClientRect();
    const wx = ((evt.clientX - rect.left) / (rect.width || 1)) * WORLD_SIZE;
    const wy = ((evt.clientY - rect.top) / (rect.height || 1)) * WORLD_SIZE;
    const aimX = wx - me.x;
    const aimY = wy - me.y;
    state.pendingShoot = true;
    sendInput(false, true, aimX, aimY);
  });

  function clearStuckInputs() {
    state.keysDown.clear();
    state.joyX = 0;
    state.joyY = 0;
    if (el.knob) el.knob.style.transform = 'translate(0px, 0px)';
    sendInput(false, false);
  }
  window.addEventListener('blur', clearStuckInputs);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearStuckInputs();
  });

  window.addEventListener('keydown', (e) => {
    if (!state.isTabActive) return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      state.keysDown.add(k);
      sendInput(false, false);
    } else if (k === ' ') {
      e.preventDefault();
      state.pendingDash = true;
      sendInput(true, false);
    }
  });
  window.addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    if (state.keysDown.delete(k)) {
      sendInput(false, false);
    }
  });

  // Lobby buttons
  el.joinBtn?.addEventListener('click', () => {
    bindSocket();
    state.boundSocket?.emit('bumper:joinTable', { petId: el.petSelect?.value || 'lucky_cat' });
  });
  el.addBotBtn?.addEventListener('click', () => {
    bindSocket();
    state.boundSocket?.emit('bumper:addBot');
  });
  el.clearBotsBtn?.addEventListener('click', () => {
    bindSocket();
    state.boundSocket?.emit('bumper:removeBots');
  });
  el.readyBtn?.addEventListener('click', () => {
    state.boundSocket?.emit('bumper:ready');
  });
  el.startBtn?.addEventListener('click', () => {
    state.boundSocket?.emit('bumper:start');
  });
  el.leaveBtn?.addEventListener('click', () => {
    state.boundSocket?.emit('bumper:leave');
  });
  el.petSelect?.addEventListener('change', () => {
    state.boundSocket?.emit('bumper:selectPet', { petId: el.petSelect.value });
  });
  el.betSelect?.addEventListener('change', () => {
    state.boundSocket?.emit('bumper:setBet', { bet: Number(el.betSelect.value) || 0 });
  });

  window.addEventListener('gems-bumper-tab-active', (evt) => {
    const active = Boolean(evt.detail?.active);
    state.isTabActive = active;
    if (active) {
      bindSocket();
      state.boundSocket?.emit('bumper:join');
      if (!state.rafId) {
        state.lastFrameAt = performance.now();
        state.rafId = requestAnimationFrame(drawFrame);
      }
    } else {
      state.boundSocket?.emit('bumper:leaveView');
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
    }
  });
})();
