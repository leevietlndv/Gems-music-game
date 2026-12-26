(() => {
  'use strict';

  const el = {
    view: document.getElementById('fruitGameView'),
    lobbyView: document.getElementById('fruitLobbyView'),
    roomView: document.getElementById('fruitRoomView'),
    createMode: document.getElementById('fruitCreateMode'),
    createBet: document.getElementById('fruitCreateBet'),
    createBtn: document.getElementById('fruitCreateBtn'),
    roomsList: document.getElementById('fruitRoomsList'),
    roomBadge: document.getElementById('fruitRoomBadge'),
    scoreRed: document.getElementById('fruitScoreRed'),
    scoreBlue: document.getElementById('fruitScoreBlue'),
    potBadge: document.getElementById('fruitPotBadge'),
    canvas: document.getElementById('fruitCanvas'),
    roleNotice: document.getElementById('fruitRoleNotice'),
    controls: document.getElementById('fruitControls'),
    joystick: document.getElementById('fruitJoystick'),
    knob: document.getElementById('fruitKnob'),
    skillsWrap: document.getElementById('fruitSkillsWrap'),
    btnWeb: document.getElementById('fruitBtnWeb'),
    btnDash: document.getElementById('fruitBtnDash'),
    waitBox: document.getElementById('fruitWaitBox'),
    petSelect: document.getElementById('fruitPetSelect'),
    playersRow: document.getElementById('fruitPlayersRow'),
    addBotBtn: document.getElementById('fruitAddBotBtn'),
    removeBotBtn: document.getElementById('fruitRemoveBotBtn'),
    readyBtn: document.getElementById('fruitReadyBtn'),
    startBtn: document.getElementById('fruitStartBtn'),
    leaveBtn: document.getElementById('fruitLeaveBtn'),
    chatLog: document.getElementById('fruitChatLog'),
    chatForm: document.getElementById('fruitChatForm'),
    chatInput: document.getElementById('fruitChatInput'),
    specCount: document.getElementById('fruitSpecCount'),
    specList: document.getElementById('fruitSpecList'),
  };

  if (!el.view || !el.canvas) return;
  const ctx = el.canvas.getContext('2d');
  const W = 960;
  const H = 540;
  const DPR = Math.min(2, window.devicePixelRatio || 1);
  el.canvas.width = Math.round(W * DPR);
  el.canvas.height = Math.round(H * DPR);
  const FONT_VI = '"Be Vietnam Pro", "Segoe UI", Roboto, Arial, sans-serif';

  const mapImg = new Image();
  mapImg.src = '/img/fruit-arena-vn.webp?v=20261226c';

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
    lobbyRooms: [],
    room: null,
    renderPos: new Map(),
    shockwaves: [],
    popups: [],
    shakeUntil: 0,
    joyX: 0,
    joyY: 0,
    keysDown: new Set(),
    lastInputAt: 0,
    rafId: 0,
    lastTs: 0,
  };

  function bridge() { return window.GemsGameBridge || null; }
  function escapeHtml(t) {
    return String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function formatNumber(n) { return Number(n || 0).toLocaleString('vi-VN'); }

  function renderLobby() {
    if (!el.roomsList) return;
    if (!state.lobbyRooms.length) {
      el.roomsList.innerHTML = '<div class="bc-muted">Chưa có phòng Tranh Quả nào. Hãy tạo phòng mới!</div>';
      return;
    }
    el.roomsList.innerHTML = state.lobbyRooms.map((r) => (
      `<div class="fruit-room-card">` +
      `<div style="font-size:12.5px;"><strong>${escapeHtml(r.roomName)}</strong> · 💰 ${formatNumber(r.bet)} Xu · 👥 ${r.playerCount}/${r.maxPlayers} · ${r.phase === 'playing' ? 'Đang đấu' : 'Đang chờ'}</div>` +
      `<div style="display:flex;gap:6px;">` +
      (r.phase === 'lobby' && r.playerCount < r.maxPlayers ? `<button type="button" class="bc-primary-btn" style="width:auto!important;padding:5px 10px;" data-fruit-join="${r.id}">Vào</button>` : '') +
      `<button type="button" class="bc-mini-btn" data-fruit-spec="${r.id}">👁️ Xem</button>` +
      `</div></div>`
    )).join('');
  }

  function renderChat() {
    if (!el.chatLog) return;
    const msgs = state.room?.chatMessages || [];
    if (!msgs.length) {
      el.chatLog.innerHTML = '<div class="bc-muted">Chưa có tin nhắn nào trong phòng.</div>';
      return;
    }
    el.chatLog.innerHTML = msgs.map((m) => {
      const col = m.team === 'red' ? '#f87171' : m.team === 'blue' ? '#60a5fa' : '#cbd5e1';
      return `<div><strong style="color:${col};">${escapeHtml(m.senderName)}:</strong> ${escapeHtml(m.text)}</div>`;
    }).join('');
    el.chatLog.scrollTop = el.chatLog.scrollHeight;
  }

  function updateUI() {
    const r = state.room;
    if (el.lobbyView) el.lobbyView.hidden = Boolean(r);
    if (el.roomView) el.roomView.hidden = !r;
    if (!r) { renderLobby(); return; }

    const myId = String(bridge()?.getTelegramId?.() || '');
    const players = r.players || [];
    const me = players.find((p) => String(p.id) === myId);
    const isHost = String(r.hostId) === myId;
    const inLobby = r.phase === 'lobby';
    const hasBots = players.some((p) => p.isBot);

    if (el.roomBadge) el.roomBadge.textContent = `🍉 ${r.roomName}`;
    if (el.scoreRed) el.scoreRed.textContent = `🔴 Đỏ: ${r.scores?.red || 0}/${r.winScore || 15}`;
    if (el.scoreBlue) el.scoreBlue.textContent = `🔵 Xanh: ${r.scores?.blue || 0}/${r.winScore || 15}`;
    if (el.potBadge) el.potBadge.textContent = `💰 Quỹ: ${formatNumber(r.pot)} Xu`;

    if (el.playersRow) {
      el.playersRow.innerHTML = players.map((p) => {
        const badge = r.phase === 'playing' ? (p.role === 'eater' ? '🍎' : '🛡️') : (p.ready || p.id === r.hostId ? '✅' : '⏳');
        return `<span class="bumper-pill is-ready">${badge} ${escapeHtml(p.name)} · ${escapeHtml(p.petName)}</span>`;
      }).join('');
    }

    if (el.waitBox) el.waitBox.hidden = r.phase === 'playing';
    if (el.addBotBtn) el.addBotBtn.hidden = !(inLobby && isHost && players.length < r.maxPlayers);
    if (el.removeBotBtn) el.removeBotBtn.hidden = !(inLobby && isHost && hasBots);
    if (el.readyBtn) {
      el.readyBtn.hidden = !(inLobby && me && !isHost);
      el.readyBtn.textContent = me?.ready ? '✓ Đã sẵn sàng' : '✓ Sẵn sàng';
    }
    if (el.startBtn) {
      el.startBtn.hidden = !(inLobby && isHost);
      el.startBtn.disabled = players.length !== r.maxPlayers;
    }

    const isPlaying = r.phase === 'playing';
    if (el.controls) el.controls.hidden = !(isPlaying && me);
    if (el.skillsWrap && me) {
      el.skillsWrap.hidden = false;
      const isGuard = me.role === 'guard';
      if (el.btnWeb) el.btnWeb.hidden = !isGuard;
      if (el.btnDash) el.btnDash.hidden = false;
    }
    if (el.roleNotice) {
      if (isPlaying && !me) {
        el.roleNotice.hidden = false;
        el.roleNotice.textContent = '👁️ Bạn đang xem trận đấu ở chế độ Khán giả!';
      } else if (isPlaying && me) {
        el.roleNotice.hidden = false;
        const teamTxt = me.team === 'red' ? '🔴 Đội Đỏ' : '🔵 Đội Xanh';
        el.roleNotice.textContent = me.role === 'eater'
          ? `${teamTxt} · Vai trò: 🍎 NGƯỜI ĂN QUẢ (Ăn đủ 15 quả để thắng · Space để Húc tự vệ!)`
          : `${teamTxt} · Vai trò: 🛡️ BẢO KÊ (Dùng Lưới / Húc cản địch & chắn chiêu!)`;
      } else if (r.phase === 'finished') {
        el.roleNotice.hidden = false;
        el.roleNotice.textContent = `🏆 ${r.winnerTeam === 'red' ? 'ĐỘI ĐỎ' : 'ĐỘI XANH'} CHIẾN THẮNG!${r.lastPayout > 0 ? ` (+${formatNumber(r.lastPayout)} Xu/người)` : ''}`;
      } else {
        el.roleNotice.hidden = true;
      }
    }

    if (me && isPlaying) {
      if (me.role === 'guard' && el.btnWeb) {
        el.btnWeb.disabled = (me.webCdMs || 0) > 0;
        el.btnWeb.innerHTML = (me.webCdMs || 0) > 0 ? `<span>⏳</span><span>${(me.webCdMs / 1000).toFixed(1)}s</span>` : '<span>🕸️</span><span>Lưới</span>';
      }
      if (el.btnDash) {
        el.btnDash.disabled = (me.dashCdMs || 0) > 0 || me.rooted;
        el.btnDash.innerHTML = (me.dashCdMs || 0) > 0 ? `<span>⏳</span><span>${(me.dashCdMs / 1000).toFixed(1)}s</span>` : '<span>⚡</span><span>Húc</span>';
      }
    }

    const specs = r.spectators || [];
    if (el.specCount) el.specCount.textContent = String(specs.length);
    if (el.specList) el.specList.textContent = specs.length ? specs.map((s) => s.name).join(', ') : 'Chưa có khán giả';
    renderChat();
  }

  function getMouseAim() {
    if (state.mouseX === null || state.mouseY === null || !state.room) return {};
    const myId = String(bridge()?.getTelegramId?.() || '');
    const me = (state.room.players || []).find((p) => String(p.id) === myId);
    if (!me) return {};
    const dx = state.mouseX - me.x;
    const dy = state.mouseY - me.y;
    if (Math.hypot(dx, dy) < 2) return {};
    return { aimX: dx, aimY: dy };
  }

  function sendInput(opts = {}) {
    if (!state.boundSocket || !state.room || state.room.phase !== 'playing') return;
    let mx = state.joyX;
    let my = state.joyY;
    if (state.keysDown.has('KeyA') || state.keysDown.has('ArrowLeft')) mx -= 1;
    if (state.keysDown.has('KeyD') || state.keysDown.has('ArrowRight')) mx += 1;
    if (state.keysDown.has('KeyW') || state.keysDown.has('ArrowUp')) my -= 1;
    if (state.keysDown.has('KeyS') || state.keysDown.has('ArrowDown')) my += 1;
    const payload = {
      moveX: Math.max(-1, Math.min(1, mx)),
      moveY: Math.max(-1, Math.min(1, my)),
      dash: Boolean(opts.dash),
      web: Boolean(opts.web),
    };
    if (Number.isFinite(opts.aimX) && Number.isFinite(opts.aimY)) {
      payload.aimX = opts.aimX;
      payload.aimY = opts.aimY;
    }
    state.boundSocket.emit('fruit:input', payload);
    state.lastInputAt = performance.now();
  }

  function drawFrame(ts) {
    if (!state.isTabActive) { state.rafId = 0; return; }
    const dt = Math.min(0.05, Math.max(0.008, (ts - (state.lastTs || ts)) / 1000));
    state.lastTs = ts;
    const tSec = ts / 1000;

    if (state.room?.phase === 'playing' && ts - state.lastInputAt > 35) {
      sendInput();
    }

    ctx.save();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, W, H);
    if (ts < state.shakeUntil) {
      ctx.translate((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
    }

    if (mapImg.complete && mapImg.naturalWidth > 0) {
      // Vẽ trực tiếp 1:1 ảnh bản đồ 8:2 chuẩn (bệ máy bắn đã nằm sẵn bên phải)
      ctx.drawImage(mapImg, 0, 0, W, H);
    } else {
      ctx.fillStyle = '#b45309';
      ctx.fillRect(0, 0, 725, H);
      ctx.fillStyle = '#3f6212';
      ctx.fillRect(725, 0, W - 725, H);
    }

    const r = state.room;
    // Vẽ các quả trái cây (hỗ trợ nhiều quả & quả đặc biệt 🍍/🌶️/🥥)
    const fruitList = (r?.fruits && r.fruits.length) ? r.fruits : (r?.fruit ? [r.fruit] : []);
    for (const f of fruitList) {
      ctx.save();
      const ringColor = f.kind === 'chili' ? '#f97316' : f.kind === 'shield' ? '#38bdf8' : '#facc15';
      if (!f.landed) {
        ctx.beginPath();
        ctx.ellipse(f.targetX, f.targetY + 10, 26, 11, 0, 0, Math.PI * 2);
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 3;
        ctx.stroke();
      } else {
        const pulse = (tSec * 1.6) % 1;
        ctx.beginPath();
        ctx.arc(f.x, f.y, 26 + pulse * 16, 0, Math.PI * 2);
        ctx.strokeStyle = ringColor;
        ctx.globalAlpha = (1 - pulse) * 0.85;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.globalAlpha = 1;

        ctx.beginPath();
        ctx.arc(f.x, f.y, 26, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
        ctx.fill();
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 3.5;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 36px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(f.emoji, f.x, f.y + 1);
      if (f.landed && f.kind === 'golden') {
        ctx.font = `900 13px ${FONT_VI}`;
        ctx.fillStyle = '#fde047';
        ctx.fillText('+2', f.x + 22, f.y - 20);
      }
      ctx.restore();
    }

    // Vẽ đạn Lưới Nhện
    for (const pr of r?.projectiles || []) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, 17, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(241,245,249,0.92)';
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.font = '700 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🕸️', pr.x, pr.y + 1);
      ctx.restore();
    }

    // Vẽ người chơi (Pet + Huy hiệu vai trò + Hiệu ứng trói / đảo hướng)
    const players = r?.players || [];
    for (const p of players) {
      let rp = state.renderPos.get(p.id);
      if (!rp) { rp = { x: p.x, y: p.y }; state.renderPos.set(p.id, rp); }
      else {
        rp.x += (p.x - rp.x) * Math.min(1, dt * 16);
        rp.y += (p.y - rp.y) * Math.min(1, dt * 16);
      }
      const scale = Number(p.scale || 1);
      const sz = 68 * scale;

      // Vòng màu đội dưới chân
      ctx.beginPath();
      ctx.ellipse(rp.x, rp.y + 14 * scale, 22 * scale, 9 * scale, 0, 0, Math.PI * 2);
      ctx.fillStyle = p.team === 'red' ? 'rgba(239,68,68,0.38)' : 'rgba(59,130,246,0.38)';
      ctx.fill();
      ctx.strokeStyle = p.team === 'red' ? '#ef4444' : '#3b82f6';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      const img = getSprite(p.spriteUrl);
      if (img && img.complete && img.naturalWidth > 0) {
        const autoRows = (img.naturalHeight / img.naturalWidth) > 1.7 ? 8 : (p.spriteRows || 6);
        const fw = img.naturalWidth / 4;
        const fh = img.naturalHeight / autoRows;
        let row = 0;
        if (p.stunned || p.rooted) row = autoRows >= 8 ? 7 : 2;
        else if (p.dashing) row = autoRows >= 8 ? 6 : 5;
        else if (Math.hypot(p.vx || 0, p.vy || 0) > 16) row = 3;
        const frame = Math.floor(tSec * (p.dashing || p.stunned ? 5 : 6)) % 4;
        ctx.save();
        ctx.translate(rp.x, rp.y - 6 * scale);
        if ((p.dirX || 1) < 0) ctx.scale(-1, 1);
        ctx.drawImage(img, frame * fw, row * fh, fw, fh, -sz / 2, -sz / 2, sz, sz);
        ctx.restore();
      }

      // Vẽ mũi tên chỉ hướng ngắm cho người chơi hiện tại (giúp Húc & bắn Lưới chuẩn hơn)
      const myId = String(bridge()?.getTelegramId?.() || '');
      if (String(p.id) === myId && r?.phase === 'playing') {
        const aim = getMouseAim();
        let adx = Number.isFinite(aim.aimX) ? aim.aimX : state.joyX;
        let ady = Number.isFinite(aim.aimY) ? aim.aimY : state.joyY;
        if (Math.hypot(adx, ady) < 0.08) {
          if (state.keysDown.has('KeyA') || state.keysDown.has('ArrowLeft')) adx -= 1;
          if (state.keysDown.has('KeyD') || state.keysDown.has('ArrowRight')) adx += 1;
          if (state.keysDown.has('KeyW') || state.keysDown.has('ArrowUp')) ady -= 1;
          if (state.keysDown.has('KeyS') || state.keysDown.has('ArrowDown')) ady += 1;
        }
        const alen = Math.hypot(adx, ady);
        const ux = alen > 0.08 ? adx / alen : (p.dirX >= 0 ? 1 : -1);
        const uy = alen > 0.08 ? ady / alen : 0;
        const ang = Math.atan2(uy, ux);
        ctx.save();
        ctx.translate(rp.x + ux * (30 * scale), rp.y + uy * (30 * scale));
        ctx.rotate(ang);
        ctx.fillStyle = '#fde047';
        ctx.strokeStyle = 'rgba(15,23,42,0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(10, 0);
        ctx.lineTo(-4, -6);
        ctx.lineTo(-1, 0);
        ctx.lineTo(-4, 6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // Hiệu ứng Khiên Dừa Giáp & Buff Tốc Ớt Cay
      if (p.hasShield) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(rp.x, rp.y - 4 * scale, 28 * scale, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
      }
      if (p.speedBoost) {
        ctx.font = '700 16px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('🔥', rp.x - 20 * scale, rp.y - sz / 2 - 4);
      }

      // Hiệu ứng Lưới Nhện trói chân
      if (p.rooted) {
        ctx.font = '700 26px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('🕸️', rp.x, rp.y);
      }

      // Huy hiệu vai trò (🍎 / 🛡️) + Tên
      const roleIcon = p.role === 'eater' ? '🍎' : '🛡️';
      ctx.font = `800 12.5px ${FONT_VI}`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(15,23,42,0.92)';
      ctx.fillStyle = p.team === 'red' ? '#fecaca' : '#bfdbfe';
      const label = `${roleIcon} ${p.name}`;
      ctx.strokeText(label, rp.x, rp.y - sz / 2 - 8);
      ctx.fillText(label, rp.x, rp.y - sz / 2 - 8);
    }

    // Shockwaves & VFX Popups
    for (let i = state.shockwaves.length - 1; i >= 0; i--) {
      const sw = state.shockwaves[i];
      sw.life -= dt;
      if (sw.life <= 0) { state.shockwaves.splice(i, 1); continue; }
      const prog = 1 - sw.life / sw.maxLife;
      ctx.save();
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, 12 + prog * 54, 0, Math.PI * 2);
      ctx.strokeStyle = sw.color;
      ctx.globalAlpha = 1 - prog;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.restore();
    }
    for (let i = state.popups.length - 1; i >= 0; i--) {
      const pp = state.popups[i];
      pp.life -= dt;
      pp.y -= 30 * dt;
      if (pp.life <= 0) { state.popups.splice(i, 1); continue; }
      ctx.save();
      ctx.globalAlpha = Math.max(0, pp.life / pp.maxLife);
      ctx.font = `900 18px ${FONT_VI}`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0f172a';
      ctx.fillStyle = pp.color;
      ctx.strokeText(pp.text, pp.x, pp.y);
      ctx.fillText(pp.text, pp.x, pp.y);
      ctx.restore();
    }

    // Đếm ngược 3 - 2 - 1 ở vùng trung tâm màn hình trước khi bắn quả
    if (r?.phase === 'playing' && r.countdownMs > 0) {
      const sec = Math.max(1, Math.ceil(r.countdownMs / 1000));
      ctx.save();
      ctx.font = `900 72px ${FONT_VI}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 8;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.fillStyle = '#fde047';
      ctx.strokeText(String(sec), W * 0.4, H * 0.48);
      ctx.fillText(String(sec), W * 0.4, H * 0.48);
      ctx.restore();
    }

    // Banner thông báo đội chiến thắng nổi bật ngay giữa màn hình khi kết thúc ván
    if (r?.phase === 'finished' && r.winnerTeam) {
      const isRedWin = r.winnerTeam === 'red';
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.fillRect(0, 0, W, H);
      const bw = 480;
      const bh = 170;
      const bx = (W - bw) / 2;
      const by = (H - bh) / 2;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 20);
      ctx.fill();
      ctx.strokeStyle = isRedWin ? '#ef4444' : '#3b82f6';
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 32px ${FONT_VI}`;
      ctx.fillStyle = isRedWin ? '#fca5a5' : '#93c5fd';
      ctx.fillText(`🏆 ${isRedWin ? 'ĐỘI ĐỎ' : 'ĐỘI XANH'} CHIẾN THẮNG!`, W / 2, by + 56);

      ctx.font = `700 18px ${FONT_VI}`;
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(`Tỉ số: 🔴 ${r.scores?.red || 0}  —  ${r.scores?.blue || 0} 🔵`, W / 2, by + 104);

      ctx.font = `700 15px ${FONT_VI}`;
      ctx.fillStyle = '#fde047';
      const subTxt = r.lastPayout > 0
        ? `💰 Thưởng +${formatNumber(r.lastPayout)} Xu / thành viên đội thắng!`
        : '✨ Trận đấu kết thúc — Đang trở về phòng chờ...';
      ctx.fillText(subTxt, W / 2, by + 140);
      ctx.restore();
    }

    ctx.restore();
    state.rafId = requestAnimationFrame(drawFrame);
  }

  // Joystick multi-touch
  let joyPointerId = null;
  function updateJoy(evt) {
    const rect = el.joystick.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.38;
    let dx = evt.clientX - cx;
    let dy = evt.clientY - cy;
    const d = Math.hypot(dx, dy);
    if (d > maxR) { dx = (dx / d) * maxR; dy = (dy / d) * maxR; }
    state.joyX = dx / maxR;
    state.joyY = dy / maxR;
    if (el.knob) el.knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }
  function resetJoy() {
    joyPointerId = null;
    state.joyX = 0; state.joyY = 0;
    if (el.knob) el.knob.style.transform = 'translate(0px, 0px)';
    sendInput();
  }
  el.joystick?.addEventListener('pointerdown', (e) => {
    joyPointerId = e.pointerId;
    el.joystick.setPointerCapture(e.pointerId);
    updateJoy(e);
  });
  el.joystick?.addEventListener('pointermove', (e) => { if (e.pointerId === joyPointerId) updateJoy(e); });
  el.joystick?.addEventListener('pointerup', (e) => { if (e.pointerId === joyPointerId) resetJoy(); });
  el.joystick?.addEventListener('pointercancel', resetJoy);

  function updateMousePos(e) {
    if (!el.canvas) return;
    const rect = el.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    state.mouseX = (e.clientX - rect.left) * (W / rect.width);
    state.mouseY = (e.clientY - rect.top) * (H / rect.height);
  }
  state.mouseX = null;
  state.mouseY = null;
  el.canvas?.addEventListener('mousemove', updateMousePos);
  el.canvas?.addEventListener('contextmenu', (e) => { e.preventDefault(); });
  el.canvas?.addEventListener('mousedown', (e) => {
    if (document.activeElement && document.activeElement !== document.body) {
      try { document.activeElement.blur(); } catch {}
    }
    if (!state.isTabActive || !state.room || state.room.phase !== 'playing') return;
    updateMousePos(e);
    const aim = getMouseAim();
    if (e.button === 0) {
      e.preventDefault();
      sendInput({ web: true, ...aim });
    }
  });

  el.btnWeb?.addEventListener('pointerdown', (e) => { e.preventDefault(); sendInput({ web: true }); });
  el.btnDash?.addEventListener('pointerdown', (e) => { e.preventDefault(); sendInput({ dash: true }); });

  const MOVE_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  window.addEventListener('keydown', (e) => {
    if (!state.isTabActive) return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const code = e.code;
    if (MOVE_CODES.has(code)) {
      if (code.startsWith('Arrow')) e.preventDefault();
      state.keysDown.add(code);
      sendInput();
    } else if (code === 'Space') { e.preventDefault(); sendInput({ dash: true, ...getMouseAim() }); }
    else if (code === 'KeyQ') { e.preventDefault(); sendInput({ web: true, ...getMouseAim() }); }
  });
  window.addEventListener('keyup', (e) => {
    if (state.keysDown.delete(e.code)) sendInput();
  });
  window.addEventListener('blur', () => {
    if (state.keysDown.size > 0) {
      state.keysDown.clear();
      sendInput();
    }
  });

  function bindSocket() {
    const sock = bridge()?.getSocket?.();
    if (!sock || state.boundSocket === sock) return;
    state.boundSocket = sock;
    sock.on('fruit:lobby', (d) => { state.lobbyRooms = d?.rooms || []; renderLobby(); });
    sock.on('fruit:state', (r) => { state.room = r; updateUI(); });
    sock.on('fruit:left', () => { state.room = null; updateUI(); });
    sock.on('fruit:chatMsg', (msg) => {
      if (!state.room || !msg) return;
      state.room.chatMessages = [...(state.room.chatMessages || []), msg].slice(-30);
      renderChat();
    });
    sock.on('fruit:vfx', (evt) => {
      if (!evt) return;
      const now = performance.now();
      if (evt.type === 'hit') {
        state.shockwaves.push({ x: evt.x, y: evt.y, color: '#f97316', life: 0.3, maxLife: 0.3 });
        state.shakeUntil = now + 140;
      } else if (evt.type === 'web') {
        state.shockwaves.push({ x: evt.x, y: evt.y, color: '#e2e8f0', life: 0.35, maxLife: 0.35 });
        state.popups.push({ x: evt.x, y: evt.y - 20, text: '🕸️ TRÓI 2s!', color: '#f8fafc', life: 0.9, maxLife: 0.9 });
        state.shakeUntil = now + 130;
      } else if (evt.type === 'chili') {
        state.shockwaves.push({ x: evt.x, y: evt.y, color: '#f97316', life: 0.35, maxLife: 0.35 });
        state.popups.push({ x: evt.x, y: evt.y - 20, text: '🌶️ +1 · TỐC ĐỘ!', color: '#fb923c', life: 1.0, maxLife: 1.0 });
      } else if (evt.type === 'shield') {
        state.shockwaves.push({ x: evt.x, y: evt.y, color: '#38bdf8', life: 0.35, maxLife: 0.35 });
        state.popups.push({ x: evt.x, y: evt.y - 20, text: '🥥 +1 · KHIÊN GIÁP!', color: '#7dd3fc', life: 1.0, maxLife: 1.0 });
      } else if (evt.type === 'shield_break') {
        state.shockwaves.push({ x: evt.x, y: evt.y, color: '#38bdf8', life: 0.35, maxLife: 0.35 });
        state.popups.push({ x: evt.x, y: evt.y - 20, text: '🛡️ VỠ KHIÊN!', color: '#bae6fd', life: 0.9, maxLife: 0.9 });
        state.shakeUntil = now + 110;
      } else if (evt.type === 'block') {
        state.shockwaves.push({ x: evt.x, y: evt.y, color: '#38bdf8', life: 0.3, maxLife: 0.3 });
        state.popups.push({ x: evt.x, y: evt.y - 20, text: '🛡️ CHẮN CHIÊU!', color: '#7dd3fc', life: 0.9, maxLife: 0.9 });
        state.shakeUntil = now + 100;
      } else if (evt.type === 'scaleup') {
        state.shockwaves.push({ x: evt.x, y: evt.y, color: '#fde047', life: 0.4, maxLife: 0.4 });
        const ptsTxt = evt.pts > 1 ? `+${evt.pts} 🍍 DỨA VÀNG!` : '✨ TO LÊN!';
        state.popups.push({ x: evt.x, y: evt.y - 24, text: ptsTxt, color: '#fde047', life: 1.0, maxLife: 1.0 });
        state.shakeUntil = now + 110;
      } else if (evt.type === 'eat') {
        state.popups.push({ x: evt.x, y: evt.y - 16, text: `+${evt.pts || 1} ${evt.emoji || '🍉'}`, color: '#4ade80', life: 0.8, maxLife: 0.8 });
      }
    });
  }

  el.createBtn?.addEventListener('click', () => {
    bindSocket();
    state.boundSocket?.emit('fruit:createRoom', {
      mode: el.createMode?.value || '2v2',
      bet: Number(el.createBet?.value) || 0,
      petId: el.petSelect?.value || 'lucky_cat',
    });
  });
  el.roomsList?.addEventListener('click', (e) => {
    const j = e.target.closest('[data-fruit-join]');
    if (j) { bindSocket(); state.boundSocket?.emit('fruit:joinRoom', { roomId: j.dataset.fruitJoin, petId: el.petSelect?.value || 'lucky_cat' }); return; }
    const s = e.target.closest('[data-fruit-spec]');
    if (s) { bindSocket(); state.boundSocket?.emit('fruit:joinRoom', { roomId: s.dataset.fruitSpec, spectate: true }); }
  });
  el.petSelect?.addEventListener('change', () => state.boundSocket?.emit('fruit:selectPet', { petId: el.petSelect.value }));
  el.addBotBtn?.addEventListener('click', () => state.boundSocket?.emit('fruit:addBot'));
  el.removeBotBtn?.addEventListener('click', () => state.boundSocket?.emit('fruit:removeBot'));
  el.readyBtn?.addEventListener('click', () => state.boundSocket?.emit('fruit:ready'));
  el.startBtn?.addEventListener('click', () => state.boundSocket?.emit('fruit:start'));
  el.leaveBtn?.addEventListener('click', () => state.boundSocket?.emit('fruit:leaveRoom'));
  el.chatForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = String(el.chatInput?.value || '').trim();
    if (!text) return;
    state.boundSocket?.emit('fruit:chat', { text });
    el.chatInput.value = '';
  });

  window.addEventListener('gems-fruit-tab-active', (evt) => {
    const active = Boolean(evt.detail?.active);
    state.isTabActive = active;
    if (active) {
      bindSocket();
      state.boundSocket?.emit('fruit:getLobby');
      if (!state.rafId) { state.lastTs = performance.now(); state.rafId = requestAnimationFrame(drawFrame); }
    } else if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
  });
})();
