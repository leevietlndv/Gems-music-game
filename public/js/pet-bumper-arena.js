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
    petSelect: document.getElementById('bumperPetSelect'),
    betSelect: document.getElementById('bumperBetSelect'),
    playerList: document.getElementById('bumperPlayerList'),
    joinBtn: document.getElementById('bumperJoinBtn'),
    addBotBtn: document.getElementById('bumperAddBotBtn'),
    clearBotsBtn: document.getElementById('bumperClearBotsBtn'),
    readyBtn: document.getElementById('bumperReadyBtn'),
    startBtn: document.getElementById('bumperStartBtn'),
    leaveBtn: document.getElementById('bumperLeaveBtn'),
  };

  if (!el.view || !el.canvas) return;
  const ctx = el.canvas.getContext('2d');
  const CANVAS_SIZE = 600;
  const WORLD_SIZE = 600;
  const SCALE = CANVAS_SIZE / WORLD_SIZE;

  const arenaImg = new Image();
  arenaImg.src = '/img/bumper-arena-pixel.jpg?v=20261221a';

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
    joyX: 0,
    joyY: 0,
    keysDown: new Set(),
    pendingDash: false,
    lastInputSentAt: 0,
    rafId: 0,
    lastFrameAt: 0,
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

  function sendInput(forceDash = false) {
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

    sock.emit('bumper:input', {
      moveX: mx,
      moveY: my,
      dash: Boolean(forceDash || state.pendingDash),
    });
    state.pendingDash = false;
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
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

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

      // Shadow
      ctx.beginPath();
      ctx.ellipse(sx, sy + 16, 20, 8, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.fill();

      // Highlight ring for local player / Dash aura
      if (p.dashing || isMe) {
        ctx.beginPath();
        ctx.arc(sx, sy, 25, 0, Math.PI * 2);
        ctx.strokeStyle = p.dashing ? '#f97316' : '#38bdf8';
        ctx.lineWidth = p.dashing ? 4 : 2.5;
        ctx.stroke();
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
        const frame = Math.floor(tSec * (p.dashing ? 10 : 6)) % 4;

        ctx.save();
        ctx.translate(sx, sy - 6);
        if ((p.dirX || 1) < 0) ctx.scale(-1, 1);
        ctx.drawImage(img, frame * fw, row * fh, fw, fh, -28, -28, 56, 56);
        ctx.restore();
      }

      if (p.stunned) {
        ctx.font = '700 16px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('💫', sx, sy - 34);
      }

      ctx.font = '700 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = isMe ? '#fde047' : '#ffffff';
      ctx.strokeStyle = 'rgba(15,23,42,0.88)';
      ctx.lineWidth = 4;
      ctx.strokeText(p.name, sx, sy - 32);
      ctx.fillText(p.name, sx, sy - 32);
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
        if (rp) spawnSplash(rp.x, rp.y, '#bae6fd', 14);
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

  el.dashBtn?.addEventListener('click', () => {
    state.pendingDash = true;
    sendInput(true);
  });

  window.addEventListener('keydown', (e) => {
    if (!state.isTabActive) return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      state.keysDown.add(k);
    } else if (k === ' ') {
      e.preventDefault();
      state.pendingDash = true;
      sendInput(true);
    }
  });
  window.addEventListener('keyup', (e) => {
    state.keysDown.delete(e.key.toLowerCase());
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
    } else if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
  });
})();
