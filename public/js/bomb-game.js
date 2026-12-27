(() => {
  'use strict';

  const el = {
    view: document.getElementById('bombGameView'),
    lobbyView: document.getElementById('bombLobbyView'),
    roomView: document.getElementById('bombRoomView'),
    createMax: document.getElementById('bombCreateMax'),
    createBet: document.getElementById('bombCreateBet'),
    createBtn: document.getElementById('bombCreateBtn'),
    roomsList: document.getElementById('bombRoomsList'),
    roomBadge: document.getElementById('bombRoomBadge'),
    aliveBadge: document.getElementById('bombAliveBadge'),
    timerBadge: document.getElementById('bombTimerBadge'),
    potBadge: document.getElementById('bombPotBadge'),
    canvas: document.getElementById('bombCanvas'),
    roleNotice: document.getElementById('bombRoleNotice'),
    controls: document.getElementById('bombControls'),
    joystick: document.getElementById('bombJoystick'),
    knob: document.getElementById('bombKnob'),
    dashBtn: document.getElementById('bombDashBtn'),
    waitBox: document.getElementById('bombWaitBox'),
    petSelect: document.getElementById('bombPetSelect'),
    playersRow: document.getElementById('bombPlayersRow'),
    addBotBtn: document.getElementById('bombAddBotBtn'),
    removeBotBtn: document.getElementById('bombRemoveBotBtn'),
    readyBtn: document.getElementById('bombReadyBtn'),
    startBtn: document.getElementById('bombStartBtn'),
    leaveBtn: document.getElementById('bombLeaveBtn'),
    chatLog: document.getElementById('bombChatLog'),
    chatForm: document.getElementById('bombChatForm'),
    chatInput: document.getElementById('bombChatInput'),
    specCount: document.getElementById('bombSpecCount'),
    specList: document.getElementById('bombSpecList'),
  };

  if (!el.view || !el.canvas) return;
  const ctx = el.canvas.getContext('2d');
  const W = 760;
  const H = 440;
  const DPR = Math.min(window.devicePixelRatio || 1, 2);

  function syncCanvasDpr() {
    const tw = Math.round(W * DPR);
    const th = Math.round(H * DPR);
    if (el.canvas.width !== tw || el.canvas.height !== th) {
      el.canvas.width = tw;
      el.canvas.height = th;
    }
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
  }
  syncCanvasDpr();

  const state = {
    isTabActive: false,
    boundSocket: null,
    lobbyRooms: [],
    room: null,
    sprites: new Map(),
    shockwaves: [],
    popups: [],
    shakeUntil: 0,
    keys: new Set(),
    joyVec: { x: 0, y: 0 },
    lastSentVec: { x: 0, y: 0 },
    lastInputAt: 0,
    rafId: 0,
    lastTs: 0,
  };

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

  function getSprite(url) {
    if (!url) return null;
    let img = state.sprites.get(url);
    if (!img) {
      img = new Image();
      img.src = url;
      state.sprites.set(url, img);
    }
    return img;
  }

  function getMyId() {
    return String(bridge()?.getTelegramId?.() || '');
  }

  function renderLobby() {
    if (!el.roomsList) return;
    const rooms = state.lobbyRooms || [];
    if (!rooms.length) {
      el.roomsList.innerHTML = '<div class="bc-muted">Chưa có phòng Truyền Bom nào. Hãy tạo phòng mới!</div>';
      return;
    }
    el.roomsList.innerHTML = rooms.map((r) => {
      const canJoin = r.phase === 'lobby' && r.playerCount < r.maxPlayers;
      const statusText = r.phase === 'playing' ? '🔥 Đang chơi' : `⏳ ${r.playerCount}/${r.maxPlayers} người`;
      return `
        <div class="bomb-room-card">
          <div>
            <strong>💣 ${escapeHtml(r.roomName)}</strong>
            <div class="bc-muted" style="font-size:11.5px;">${statusText} · Cược: ${Number(r.bet || 0).toLocaleString('vi-VN')} Xu · 👁️ ${r.spectatorCount || 0}</div>
          </div>
          <div style="display:flex;gap:6px;">
            ${canJoin ? `<button type="button" class="bc-primary-btn" data-bomb-join="${escapeHtml(r.id)}">Vào phòng</button>` : ''}
            <button type="button" class="bc-mini-btn" data-bomb-spec="${escapeHtml(r.id)}">👁️ Xem</button>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderChatLog() {
    if (!el.chatLog) return;
    const msgs = state.room?.chatMessages || [];
    if (!msgs.length) {
      el.chatLog.innerHTML = '<div class="bc-muted">Chưa có tin nhắn nào trong phòng.</div>';
      return;
    }
    el.chatLog.innerHTML = msgs.map((m) =>
      `<div><strong style="color:#fbbf24;">${escapeHtml(m.senderName)}:</strong> ${escapeHtml(m.text)}</div>`
    ).join('');
    el.chatLog.scrollTop = el.chatLog.scrollHeight;
  }

  function updateRoomUI() {
    const r = state.room;
    const inRoom = Boolean(r);
    if (el.lobbyView) el.lobbyView.hidden = inRoom;
    if (el.roomView) el.roomView.hidden = !inRoom;
    if (!r) {
      renderLobby();
      return;
    }

    const myId = getMyId();
    const players = r.players || [];
    const me = players.find((p) => String(p.id) === myId);
    const isHost = String(r.hostId) === myId;
    const inLobby = r.phase === 'lobby';
    const aliveCount = players.filter((p) => p.alive).length;

    if (el.roomBadge) el.roomBadge.textContent = `💣 ${r.roomName}`;
    if (el.aliveBadge) el.aliveBadge.textContent = `❤️ Sống: ${aliveCount}/${players.length}`;
    if (el.potBadge) el.potBadge.textContent = `💰 Quỹ: ${Number(r.pot || 0).toLocaleString('vi-VN')} Xu`;

    if (el.timerBadge) {
      if (r.phase === 'playing') {
        const rem = Math.max(0, Math.ceil((r.roundRemainingMs || 0) / 1000));
        el.timerBadge.textContent = rem <= 3 ? `🔥 ${rem}s!` : `⏱ ${rem}s`;
        el.timerBadge.style.color = rem <= 3 ? '#ef4444' : '';
      } else if (r.phase === 'finished') {
        el.timerBadge.textContent = r.winner ? `🏆 ${r.winner.name}` : '🏁 Kết thúc';
        el.timerBadge.style.color = '';
      } else {
        el.timerBadge.textContent = '⏳ Chờ đủ người';
        el.timerBadge.style.color = '';
      }
    }

    if (el.waitBox) el.waitBox.hidden = r.phase === 'playing';
    if (el.controls) el.controls.hidden = !(r.phase === 'playing' && me && me.alive);
    if (el.roleNotice) {
      if (r.phase === 'playing' && !me) {
        el.roleNotice.hidden = false;
        el.roleNotice.textContent = '👁️ Bạn đang xem trận đấu Truyền Bom';
      } else if (r.phase === 'playing' && me && !me.alive) {
        el.roleNotice.hidden = false;
        el.roleNotice.textContent = '💥 Bạn đã bị nổ tung! Đang xem những người còn lại...';
      } else if (r.phase === 'finished' && r.winner) {
        el.roleNotice.hidden = false;
        el.roleNotice.textContent = `🏆 ${r.winner.name} sống sót cuối cùng! (+${Number(r.lastPayout || 0).toLocaleString('vi-VN')} Xu)`;
      } else {
        el.roleNotice.hidden = true;
      }
    }

    if (el.playersRow) {
      el.playersRow.innerHTML = players.map((p) => {
        const cls = p.ready ? 'bumper-pill is-ready' : 'bumper-pill';
        const tag = String(p.id) === String(r.hostId) ? '👑 ' : (p.isBot ? '🤖 ' : '');
        const check = p.ready ? '✓ ' : '';
        return `<span class="${cls}">${check}${tag}${escapeHtml(p.name)} · ${escapeHtml(p.petName)}</span>`;
      }).join('') || '<span class="bc-muted">Chưa có ai...</span>';
    }

    const hasBot = players.some((p) => p.isBot);
    if (el.petSelect) {
      el.petSelect.disabled = !inLobby || !me;
      if (me?.petId) el.petSelect.value = me.petId;
    }
    if (el.addBotBtn) el.addBotBtn.hidden = !inLobby || !isHost || players.length >= r.maxPlayers;
    if (el.removeBotBtn) el.removeBotBtn.hidden = !inLobby || !isHost || !hasBot;
    if (el.readyBtn) {
      el.readyBtn.hidden = !inLobby || !me || isHost;
      if (me) el.readyBtn.textContent = me.ready ? '✓ Đã sẵn sàng' : 'Sẵn sàng';
    }
    if (el.startBtn) {
      el.startBtn.hidden = !inLobby || !isHost;
      const allReady = players.length >= 2 && players.every((p) => p.ready);
      el.startBtn.disabled = !allReady;
    }
    if (el.dashBtn && me) {
      el.dashBtn.disabled = (me.dashCooldownMs || 0) > 0;
    }

    if (el.specCount) el.specCount.textContent = String((r.spectators || []).length);
    if (el.specList) {
      const specs = r.spectators || [];
      el.specList.textContent = specs.length ? specs.map((s) => s.name).join(', ') : 'Chưa có khán giả';
    }
    renderChatLog();
  }

  function drawArena(now) {
    // Nền sân đấu tối sang trọng với lưới ô nhẹ
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#1e1b2e');
    bg.addColorStop(1, '#111827');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 40; x < W; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 40; y < H; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // Vòng tròn trung tâm
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.16)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, 110, 0, Math.PI * 2);
    ctx.stroke();

    // Viền giới hạn sân
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.45)';
    ctx.lineWidth = 4;
    ctx.strokeRect(18, 22, W - 36, H - 44);

    // Shockwaves
    for (let i = state.shockwaves.length - 1; i >= 0; i--) {
      const sw = state.shockwaves[i];
      const age = (now - sw.bornAt) / sw.duration;
      if (age >= 1) {
        state.shockwaves.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = 1 - age;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 4 * (1 - age) + 1;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, 16 + age * sw.maxR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawPlayers(now) {
    const r = state.room;
    if (!r) return;
    const players = (r.players || []).slice().sort((a, b) => a.y - b.y);
    const holderId = r.bombHolderId ? String(r.bombHolderId) : '';
    const remSec = Math.max(0, (r.roundRemainingMs || 0) / 1000);

    for (const p of players) {
      if (!p.alive && r.phase === 'playing') continue;
      const isHolder = holderId && String(p.id) === holderId && r.phase === 'playing';
      const isMe = String(p.id) === getMyId();

      ctx.save();
      ctx.translate(p.x, p.y);

      // Bóng dưới chân
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.beginPath();
      ctx.ellipse(0, 18, 18, 7, 0, 0, Math.PI * 2);
      ctx.fill();

      // Vòng sáng người giữ bom / bản thân
      if (isHolder) {
        const pulse = 0.65 + 0.35 * Math.sin(now * (remSec <= 3 ? 0.025 : 0.01));
        ctx.strokeStyle = remSec <= 3 ? `rgba(239, 68, 68, ${pulse})` : `rgba(249, 115, 22, ${pulse})`;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(0, 2, 26, 0, Math.PI * 2);
        ctx.stroke();
      } else if (isMe) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 2, 24, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Sprite Pet
      const img = getSprite(p.spriteUrl);
      if (img && img.complete && img.naturalWidth > 0) {
        const cols = 4;
        const rows = Number(p.spriteRows) || 6;
        const fw = img.naturalWidth / cols;
        const fh = img.naturalHeight / rows;
        const moving = Math.hypot(p.vx || 0, p.vy || 0) > 12;
        const row = moving ? (rows >= 6 ? 2 : 1) : 0;
        const frame = Math.floor(now / (moving ? 120 : 240)) % cols;
        ctx.save();
        if (p.facing < 0) ctx.scale(-1, 1);
        ctx.drawImage(img, frame * fw, row * fh, fw, fh, -24, -28, 48, 48);
        ctx.restore();
      } else {
        ctx.fillStyle = isHolder ? '#ef4444' : '#38bdf8';
        ctx.beginPath();
        ctx.arc(0, 0, 16, 0, Math.PI * 2);
        ctx.fill();
      }

      // Tên người chơi
      ctx.font = '700 11px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.strokeText(p.name, 0, 32);
      ctx.fillStyle = isMe ? '#7dd3fc' : '#f8fafc';
      ctx.fillText(p.name, 0, 32);

      // Quả bom hẹn giờ trên đầu
      if (isHolder) {
        const bob = Math.sin(now * 0.014) * 3;
        ctx.font = '24px sans-serif';
        ctx.fillText('💣', 0, -34 + bob);
        if (remSec <= 3.5) {
          ctx.font = '900 13px "Be Vietnam Pro", sans-serif';
          ctx.fillStyle = '#fde047';
          ctx.strokeText(`${Math.ceil(remSec)}!`, 0, -56 + bob);
          ctx.fillText(`${Math.ceil(remSec)}!`, 0, -56 + bob);
        }
      }
      ctx.restore();
    }

    // Popups
    for (let i = state.popups.length - 1; i >= 0; i--) {
      const pop = state.popups[i];
      const age = (now - pop.bornAt) / 1100;
      if (age >= 1) {
        state.popups.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = 1 - age;
      ctx.font = '800 14px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.strokeText(pop.text, pop.x, pop.y - age * 28);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y - age * 28);
      ctx.restore();
    }
  }

  function sendMovement(now) {
    const r = state.room;
    if (!r || r.phase !== 'playing' || !state.boundSocket?.connected) return;
    let vx = state.joyVec.x;
    let vy = state.joyVec.y;
    if (state.keys.has('KeyA') || state.keys.has('ArrowLeft')) vx -= 1;
    if (state.keys.has('KeyD') || state.keys.has('ArrowRight')) vx += 1;
    if (state.keys.has('KeyW') || state.keys.has('ArrowUp')) vy -= 1;
    if (state.keys.has('KeyS') || state.keys.has('ArrowDown')) vy += 1;
    const mag = Math.hypot(vx, vy);
    if (mag > 1) { vx /= mag; vy /= mag; }

    const changed = Math.hypot(vx - state.lastSentVec.x, vy - state.lastSentVec.y) > 0.08;
    if (changed || (mag > 0.05 && now - state.lastInputAt > 90)) {
      state.lastSentVec = { x: vx, y: vy };
      state.lastInputAt = now;
      state.boundSocket.emit('bomb:input', { vx, vy });
    }
  }

  function drawFrame(now) {
    if (!state.isTabActive) {
      state.rafId = 0;
      return;
    }
    syncCanvasDpr();
    sendMovement(now);

    ctx.save();
    if (now < state.shakeUntil) {
      ctx.translate((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
    }
    drawArena(now);
    drawPlayers(now);
    ctx.restore();

    state.rafId = requestAnimationFrame(drawFrame);
  }

  function bindSocket() {
    const sock = bridge()?.getSocket?.();
    if (!sock || state.boundSocket === sock) return;
    state.boundSocket = sock;

    sock.on('bomb:lobby', (data) => {
      state.lobbyRooms = Array.isArray(data?.rooms) ? data.rooms : [];
      if (!state.room) renderLobby();
    });
    sock.on('bomb:state', (room) => {
      state.room = room || null;
      updateRoomUI();
    });
    sock.on('bomb:left', () => {
      state.room = null;
      updateRoomUI();
      sock.emit('bomb:getLobby');
    });
    sock.on('bomb:chatMsg', (msg) => {
      if (!msg || !state.room) return;
      if (!Array.isArray(state.room.chatMessages)) state.room.chatMessages = [];
      state.room.chatMessages.push(msg);
      if (state.room.chatMessages.length > 30) state.room.chatMessages.shift();
      renderChatLog();
    });
    sock.on('bomb:vfx', (evt) => {
      const now = performance.now();
      if (!evt) return;
      if (evt.type === 'explode') {
        state.shockwaves.push({ x: evt.x, y: evt.y, color: '#ef4444', maxR: 95, duration: 520, bornAt: now });
        state.popups.push({ x: evt.x, y: evt.y - 24, text: `💥 BÙM! ${evt.name || ''}`, color: '#fca5a5', bornAt: now });
        state.shakeUntil = now + 260;
      } else if (evt.type === 'pass') {
        state.shockwaves.push({ x: evt.x, y: evt.y, color: '#fb923c', maxR: 48, duration: 300, bornAt: now });
        state.popups.push({ x: evt.x, y: evt.y - 20, text: '💣 CHUYỀN!', color: '#fde047', bornAt: now });
      }
    });
  }

  // Joystick cảm ứng
  let joyPointerId = null;
  function updateJoystick(clientX, clientY) {
    if (!el.joystick || !el.knob) return;
    const rect = el.joystick.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.36;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const d = Math.hypot(dx, dy);
    if (d > maxR) {
      dx = (dx / d) * maxR;
      dy = (dy / d) * maxR;
    }
    el.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    state.joyVec = { x: dx / maxR, y: dy / maxR };
  }
  function resetJoystick() {
    joyPointerId = null;
    state.joyVec = { x: 0, y: 0 };
    if (el.knob) el.knob.style.transform = 'translate(0px, 0px)';
  }
  el.joystick?.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    joyPointerId = e.pointerId;
    el.joystick.setPointerCapture?.(e.pointerId);
    updateJoystick(e.clientX, e.clientY);
  });
  el.joystick?.addEventListener('pointermove', (e) => {
    if (e.pointerId === joyPointerId) updateJoystick(e.clientX, e.clientY);
  });
  el.joystick?.addEventListener('pointerup', (e) => {
    if (e.pointerId === joyPointerId) resetJoystick();
  });
  el.joystick?.addEventListener('pointercancel', resetJoystick);

  window.addEventListener('keydown', (e) => {
    if (!state.isTabActive || el.view.hidden) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (e.code === 'Space') {
      e.preventDefault();
      state.boundSocket?.emit('bomb:dash');
      return;
    }
    state.keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => {
    state.keys.delete(e.code);
  });

  el.createBtn?.addEventListener('click', () => {
    bindSocket();
    state.boundSocket?.emit('bomb:createRoom', {
      maxPlayers: Number(el.createMax?.value) || 4,
      bet: Number(el.createBet?.value) || 0,
      petId: el.petSelect?.value || 'lucky_cat',
    });
  });
  el.roomsList?.addEventListener('click', (e) => {
    const j = e.target.closest('[data-bomb-join]');
    if (j) {
      bindSocket();
      state.boundSocket?.emit('bomb:joinRoom', { roomId: j.dataset.bombJoin, petId: el.petSelect?.value || 'lucky_cat' });
      return;
    }
    const s = e.target.closest('[data-bomb-spec]');
    if (s) {
      bindSocket();
      state.boundSocket?.emit('bomb:joinRoom', { roomId: s.dataset.bombSpec, spectate: true });
    }
  });
  el.petSelect?.addEventListener('change', () => state.boundSocket?.emit('bomb:selectPet', { petId: el.petSelect.value }));
  el.addBotBtn?.addEventListener('click', () => state.boundSocket?.emit('bomb:addBot'));
  el.removeBotBtn?.addEventListener('click', () => state.boundSocket?.emit('bomb:removeBot'));
  el.readyBtn?.addEventListener('click', () => state.boundSocket?.emit('bomb:ready'));
  el.startBtn?.addEventListener('click', () => state.boundSocket?.emit('bomb:start'));
  el.leaveBtn?.addEventListener('click', () => state.boundSocket?.emit('bomb:leaveRoom'));
  el.dashBtn?.addEventListener('click', () => state.boundSocket?.emit('bomb:dash'));
  el.chatForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = (el.chatInput?.value || '').trim();
    if (!text) return;
    state.boundSocket?.emit('bomb:chat', { text });
    el.chatInput.value = '';
  });

  window.addEventListener('gems-bomb-tab-active', (e) => {
    const active = Boolean(e.detail?.active);
    state.isTabActive = active;
    if (active) {
      bindSocket();
      state.boundSocket?.emit('bomb:getLobby');
      if (!state.rafId) {
        state.lastTs = performance.now();
        state.rafId = requestAnimationFrame(drawFrame);
      }
    } else if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
  });
})();
