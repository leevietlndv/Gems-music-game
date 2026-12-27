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
    particles: [],
    afterimages: [],
    shockwaves: [],
    popups: [],
    flashUntil: 0,
    shakeUntil: 0,
    shakePower: 8,
    keys: new Set(),
    joyVec: { x: 0, y: 0 },
    lastSentVec: { x: 0, y: 0 },
    lastInputAt: 0,
    lastSparkAt: 0,
    lastTrailAt: 0,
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

  function spawnParticles(x, y, count, opts = {}) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (opts.minSpd || 40) + Math.random() * (opts.maxSpd || 140);
      state.particles.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + (opts.vyBias || 0),
        r: (opts.minR || 2) + Math.random() * (opts.maxR || 4),
        color: Array.isArray(opts.colors) ? opts.colors[Math.floor(Math.random() * opts.colors.length)] : (opts.color || '#fb923c'),
        gravity: opts.gravity || 0,
        life: 0,
        maxLife: (opts.minLife || 0.28) + Math.random() * (opts.maxLife || 0.35),
      });
    }
    if (state.particles.length > 260) {
      state.particles.splice(0, state.particles.length - 260);
    }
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
        const rem = Math.max(0, (r.roundRemainingMs || 0) / 1000);
        if (rem <= 3.5) {
          el.timerBadge.textContent = `🔥 ${Math.ceil(rem)}s!`;
          el.timerBadge.style.color = '#ef4444';
        } else {
          el.timerBadge.textContent = '💣 ??s';
          el.timerBadge.style.color = '#fbbf24';
        }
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
      const cd = me.dashCooldownMs || 0;
      el.dashBtn.disabled = cd > 0;
      const lbl = el.dashBtn.querySelector('span:last-child');
      if (lbl) lbl.textContent = cd > 0 ? `${(cd / 1000).toFixed(1)}s` : 'LƯỚT';
    }

    if (el.specCount) el.specCount.textContent = String((r.spectators || []).length);
    if (el.specList) {
      const specs = r.spectators || [];
      el.specList.textContent = specs.length ? specs.map((s) => s.name).join(', ') : 'Chưa có khán giả';
    }
    renderChatLog();
  }

  function drawArena(now, dt) {
    const r = state.room;
    const remSec = r?.phase === 'playing' ? Math.max(0, (r.roundRemainingMs || 0) / 1000) : 99;
    const urgent = remSec <= 3.5;

    // Nền đấu trường đá cổ có tâm sáng
    const bg = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.68);
    bg.addColorStop(0, '#2a243d');
    bg.addColorStop(0.65, '#191728');
    bg.addColorStop(1, '#0e111b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Lưới gạch đá cổ
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 38; x < W; x += 48) {
      ctx.beginPath(); ctx.moveTo(x, 22); ctx.lineTo(x, H - 22); ctx.stroke();
    }
    for (let y = 38; y < H; y += 48) {
      ctx.beginPath(); ctx.moveTo(18, y); ctx.lineTo(W - 18, y); ctx.stroke();
    }

    // Vòng tròn ma pháp trung tâm
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate(now * 0.0003);
    ctx.strokeStyle = urgent ? `rgba(239, 68, 68, ${0.28 + 0.2 * Math.sin(now * 0.02)})` : 'rgba(251, 146, 60, 0.18)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.arc(0, 0, 106, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(0, 0, 72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Viền năng lượng sân đấu
    const borderAlpha = urgent ? 0.5 + 0.4 * Math.abs(Math.sin(now * 0.015)) : 0.45;
    ctx.strokeStyle = urgent ? `rgba(239, 68, 68, ${borderAlpha})` : `rgba(249, 115, 22, ${borderAlpha})`;
    ctx.lineWidth = 4;
    ctx.strokeRect(18, 22, W - 36, H - 44);

    // (Không còn trụ vật cản — sân đấu mở hoàn toàn)

    // Power-ups lơ lửng phát sáng
    for (const pu of (r?.powerups || [])) {
      const bob = Math.sin(now * 0.006 + pu.id) * 4;
      const color = pu.type === 'speed' ? '#facc15' : (pu.type === 'reflect' ? '#38bdf8' : '#67e8f9');
      const icon = pu.type === 'speed' ? '⚡' : (pu.type === 'reflect' ? '🛡️' : '❄️');
      ctx.save();
      ctx.translate(pu.x, pu.y + bob);
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.22 + 0.1 * Math.sin(now * 0.01);
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = '18px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(icon, 0, 1);
      ctx.restore();
    }

    // Shockwaves
    for (let i = state.shockwaves.length - 1; i >= 0; i--) {
      const sw = state.shockwaves[i];
      const age = (now - sw.bornAt) / sw.duration;
      if (age >= 1) { state.shockwaves.splice(i, 1); continue; }
      ctx.save();
      ctx.globalAlpha = 1 - age;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 4.5 * (1 - age) + 1;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, 14 + age * sw.maxR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Cập nhật & vẽ Particles
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const pt = state.particles[i];
      pt.life += dt;
      if (pt.life >= pt.maxLife) { state.particles.splice(i, 1); continue; }
      pt.vy += pt.gravity * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      const alpha = 1 - pt.life / pt.maxLife;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r * (0.4 + 0.6 * alpha), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawPlayers(now) {
    const r = state.room;
    if (!r) return;
    const players = (r.players || []).slice().sort((a, b) => a.y - b.y);
    const holderId = r.bombHolderId ? String(r.bombHolderId) : '';
    const remSec = Math.max(0, (r.roundRemainingMs || 0) / 1000);

    // Dư ảnh (Afterimages)
    for (let i = state.afterimages.length - 1; i >= 0; i--) {
      const ai = state.afterimages[i];
      const age = (now - ai.bornAt) / 260;
      if (age >= 1) { state.afterimages.splice(i, 1); continue; }
      const img = getSprite(ai.spriteUrl);
      if (img && img.complete && img.naturalWidth > 0) {
        const fw = img.naturalWidth / 4;
        const fh = img.naturalHeight / ai.rows;
        ctx.save();
        ctx.globalAlpha = (1 - age) * 0.36;
        ctx.translate(ai.x, ai.y);
        if (ai.facing < 0) ctx.scale(-1, 1);
        ctx.drawImage(img, ai.frame * fw, ai.row * fh, fw, fh, -24, -28, 48, 48);
        ctx.restore();
      }
    }

    const emitTrail = now - state.lastTrailAt > 45;
    if (emitTrail) state.lastTrailAt = now;
    const emitSpark = now - state.lastSparkAt > (remSec <= 3.5 ? 45 : 105);
    if (emitSpark) state.lastSparkAt = now;

    for (const p of players) {
      if (!p.alive && r.phase === 'playing') continue;
      const isHolder = holderId && String(p.id) === holderId && r.phase === 'playing';
      const isMe = String(p.id) === getMyId();
      const speedMag = Math.hypot(p.vx || 0, p.vy || 0);
      const moving = speedMag > 14;
      const rows = Number(p.spriteRows) || 6;
      const row = moving ? (rows >= 6 ? 2 : 1) : 0;
      const frame = Math.floor(now / (moving ? 110 : 240)) % 4;

      if (emitTrail && (p.dashing || p.boosted)) {
        state.afterimages.push({
          x: p.x, y: p.y, spriteUrl: p.spriteUrl, rows, row, frame, facing: p.facing, bornAt: now,
        });
      } else if (emitTrail && moving && Math.random() < 0.65) {
        spawnParticles(p.x, p.y + 16, 1, {
          minSpd: 10, maxSpd: 28, minR: 2, maxR: 3.5, minLife: 0.2, maxLife: 0.25, color: 'rgba(203, 213, 225, 0.55)',
        });
      }

      if (isHolder && emitSpark) {
        spawnParticles(p.x + 4, p.y - 42, remSec <= 3.5 ? 3 : 1, {
          minSpd: 35, maxSpd: 110, vyBias: -45, gravity: 240, minR: 1.8, maxR: 3.2,
          minLife: 0.2, maxLife: 0.3, colors: ['#fde047', '#fb923c', '#ef4444'],
        });
      }

      ctx.save();
      ctx.translate(p.x, p.y);

      // Bóng dưới chân
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.beginPath();
      ctx.ellipse(0, 18, 19, 7.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Aura Khiên Phản Bom / Miễn nhiễm / Tốc độ / Đóng băng
      if (p.hasReflect) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([8, 5]);
        ctx.beginPath(); ctx.arc(0, 2, 28, now * 0.004, now * 0.004 + Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (p.immune) {
        ctx.strokeStyle = 'rgba(74, 222, 128, 0.85)';
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(0, 2, 24, 0, Math.PI * 2); ctx.stroke();
      }
      if (p.slowed) {
        ctx.fillStyle = 'rgba(103, 232, 249, 0.22)';
        ctx.beginPath(); ctx.arc(0, 2, 23, 0, Math.PI * 2); ctx.fill();
      }

      // Vòng lửa người giữ bom
      if (isHolder) {
        const pulse = 0.65 + 0.35 * Math.sin(now * (remSec <= 3.5 ? 0.028 : 0.012));
        ctx.strokeStyle = remSec <= 3.5 ? `rgba(239, 68, 68, ${pulse})` : `rgba(251, 146, 60, ${pulse})`;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(0, 2, 27, 0, Math.PI * 2);
        ctx.stroke();
      } else if (isMe) {
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 2, 23, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Squash & Stretch theo vận tốc
      const sx = p.dashing ? 1.18 : (moving ? 1 + 0.06 * Math.sin(now * 0.022) : 1);
      const sy = p.dashing ? 0.86 : (moving ? 1 - 0.06 * Math.sin(now * 0.022) : 1);

      const img = getSprite(p.spriteUrl);
      if (img && img.complete && img.naturalWidth > 0) {
        const fw = img.naturalWidth / 4;
        const fh = img.naturalHeight / rows;
        ctx.save();
        ctx.scale((p.facing < 0 ? -1 : 1) * sx, sy);
        ctx.drawImage(img, frame * fw, row * fh, fw, fh, -24, -28, 48, 48);
        ctx.restore();
      } else {
        ctx.fillStyle = isHolder ? '#ef4444' : '#38bdf8';
        ctx.beginPath(); ctx.arc(0, 0, 16, 0, Math.PI * 2); ctx.fill();
      }

      // Tên người chơi
      ctx.font = '700 11px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.strokeText(p.name, 0, 33);
      ctx.fillStyle = isMe ? '#7dd3fc' : '#f8fafc';
      ctx.fillText(p.name, 0, 33);

      // Quả bom trên đầu
      if (isHolder) {
        const bob = Math.sin(now * (remSec <= 3.5 ? 0.026 : 0.014)) * 3.5;
        ctx.font = '25px sans-serif';
        ctx.fillText('💣', 0, -35 + bob);
        if (remSec <= 3.5) {
          ctx.font = '900 14px "Be Vietnam Pro", sans-serif';
          ctx.fillStyle = '#fde047';
          ctx.strokeText(`${Math.ceil(remSec)}!`, 0, -57 + bob);
          ctx.fillText(`${Math.ceil(remSec)}!`, 0, -57 + bob);
        }
      }
      ctx.restore();
    }

    // Popups
    for (let i = state.popups.length - 1; i >= 0; i--) {
      const pop = state.popups[i];
      const age = (now - pop.bornAt) / 1100;
      if (age >= 1) { state.popups.splice(i, 1); continue; }
      ctx.save();
      ctx.globalAlpha = 1 - age;
      ctx.font = '800 14px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.strokeText(pop.text, pop.x, pop.y - age * 30);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y - age * 30);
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
    const dt = Math.min(0.05, Math.max(0.001, (now - (state.lastTs || now)) / 1000));
    state.lastTs = now;
    syncCanvasDpr();
    sendMovement(now);

    ctx.save();
    if (now < state.shakeUntil) {
      const p = state.shakePower;
      ctx.translate((Math.random() - 0.5) * p, (Math.random() - 0.5) * p);
    }
    drawArena(now, dt);
    drawPlayers(now);
    if (state.room?.phase === 'finished' && state.room?.winner) {
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.92)';
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(W / 2 - 220, H / 2 - 66, 440, 132, 18);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.font = '900 18px "Be Vietnam Pro", sans-serif';
      ctx.fillStyle = '#fde047';
      ctx.fillText('🏆 NGƯỜI CHIẾN THẮNG', W / 2, H / 2 - 24);
      ctx.font = '900 28px "Be Vietnam Pro", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(state.room.winner.name || 'Người chơi'), W / 2, H / 2 + 12);
      const payout = Number(state.room.lastPayout || 0);
      ctx.font = '700 15px "Be Vietnam Pro", sans-serif';
      ctx.fillStyle = '#4ade80';
      ctx.fillText(payout > 0 ? `+${payout.toLocaleString('vi-VN')} Xu vào ví!` : 'Sống sót cuối cùng!', W / 2, H / 2 + 44);
      ctx.restore();
    }
    if (now < state.flashUntil) {
      ctx.fillStyle = `rgba(255, 240, 200, ${((state.flashUntil - now) / 180) * 0.45})`;
      ctx.fillRect(0, 0, W, H);
    }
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
        state.shockwaves.push({ x: evt.x, y: evt.y, color: '#ef4444', maxR: 130, duration: 580, bornAt: now });
        state.shockwaves.push({ x: evt.x, y: evt.y, color: '#fde047', maxR: 85, duration: 420, bornAt: now });
        spawnParticles(evt.x, evt.y, 30, {
          minSpd: 70, maxSpd: 260, gravity: 180, minR: 3, maxR: 6.5, minLife: 0.45, maxLife: 0.5,
          colors: ['#ffffff', '#fde047', '#fb923c', '#ef4444', '#64748b'],
        });
        state.popups.push({ x: evt.x, y: evt.y - 26, text: `💥 BÙM! ${evt.name || ''}`, color: '#fca5a5', bornAt: now });
        state.shakePower = 14;
        state.shakeUntil = now + 340;
        state.flashUntil = now + 180;
      } else if (evt.type === 'pass') {
        state.shockwaves.push({ x: evt.x, y: evt.y, color: '#fb923c', maxR: 54, duration: 300, bornAt: now });
        spawnParticles(evt.x, evt.y, 12, {
          minSpd: 50, maxSpd: 140, minR: 2, maxR: 4, minLife: 0.25, maxLife: 0.3,
          colors: ['#fde047', '#fb923c'],
        });
        state.popups.push({ x: evt.x, y: evt.y - 20, text: '💣 CHUYỀN!', color: '#fde047', bornAt: now });
      } else if (evt.type === 'reflect') {
        state.shockwaves.push({ x: evt.x, y: evt.y, color: '#38bdf8', maxR: 64, duration: 340, bornAt: now });
        spawnParticles(evt.x, evt.y, 14, {
          minSpd: 60, maxSpd: 160, minR: 2, maxR: 4.5, minLife: 0.28, maxLife: 0.32,
          colors: ['#7dd3fc', '#38bdf8', '#ffffff'],
        });
        state.popups.push({ x: evt.x, y: evt.y - 24, text: '🛡️ PHẢN ĐÒN!', color: '#7dd3fc', bornAt: now });
        state.shakePower = 7;
        state.shakeUntil = now + 150;
      } else if (evt.type === 'powerup') {
        const label = evt.powerType === 'speed' ? '⚡ TỐC ĐỘ!' : (evt.powerType === 'reflect' ? '🛡️ KHIÊN PHẢN!' : '❄️ ĐÓNG BĂNG!');
        const col = evt.powerType === 'speed' ? '#facc15' : (evt.powerType === 'reflect' ? '#38bdf8' : '#67e8f9');
        state.shockwaves.push({ x: evt.x, y: evt.y, color: col, maxR: evt.powerType === 'freeze' ? 150 : 50, duration: 380, bornAt: now });
        spawnParticles(evt.x, evt.y, 14, { minSpd: 45, maxSpd: 130, color: col, minR: 2.5, maxR: 4.5 });
        state.popups.push({ x: evt.x, y: evt.y - 22, text: label, color: col, bornAt: now });
      } else if (evt.type === 'dash') {
        spawnParticles(evt.x, evt.y + 10, 8, { minSpd: 30, maxSpd: 90, color: '#cbd5e1', minR: 2, maxR: 4, minLife: 0.2, maxLife: 0.25 });
      }
    });
  }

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
