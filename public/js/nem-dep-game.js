(() => {
  'use strict';

  const el = {
    view: document.getElementById('nemDepGameView'),
    canvas: document.getElementById('nemDepCanvas'),
    turnBadge: document.getElementById('nemDepTurnBadge'),
    windBadge: document.getElementById('nemDepWindBadge'),
    potBadge: document.getElementById('nemDepPotBadge'),
    timerBadge: document.getElementById('nemDepTimerBadge'),
    skillsBar: document.getElementById('nemDepSkillsBar'),
    chargeBtn: document.getElementById('nemDepChargeBtn'),
    skillDouble: document.getElementById('nemDepSkillDouble'),
    skillGold: document.getElementById('nemDepSkillGold'),
    petSelect: document.getElementById('nemDepPetSelect'),
    betSelect: document.getElementById('nemDepBetSelect'),
    playersRow: document.getElementById('nemDepPlayersRow'),
    joinBtn: document.getElementById('nemDepJoinBtn'),
    addBotBtn: document.getElementById('nemDepAddBotBtn'),
    removeBotBtn: document.getElementById('nemDepRemoveBotBtn'),
    startBtn: document.getElementById('nemDepStartBtn'),
    leaveBtn: document.getElementById('nemDepLeaveBtn'),
    chatModePet: document.getElementById('nemDepChatModePet'),
    chatModePublic: document.getElementById('nemDepChatModePublic'),
    publicLog: document.getElementById('nemDepPublicLog'),
    chatForm: document.getElementById('nemDepChatForm'),
    chatInput: document.getElementById('nemDepChatInput'),
    specCount: document.getElementById('nemDepSpecCount'),
    specList: document.getElementById('nemDepSpecList'),
  };

  if (!el.view || !el.canvas) return;
  const ctx = el.canvas.getContext('2d');
  const W = 800;
  const H = 450;
  const GROUND_Y = 408;
  const SLOTS_X = [135, 665];
  const GRAVITY = 560;
  const DPR = Math.min(2, window.devicePixelRatio || 1);
  el.canvas.width = Math.round(W * DPR);
  el.canvas.height = Math.round(H * DPR);

  const FONT_VI = '"Be Vietnam Pro", "Segoe UI", Roboto, Arial, sans-serif';
  const arenaImg = new Image();
  arenaImg.src = '/img/nem-dep-arena.webp?v=20261222c';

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
    chatMode: 'pet', // 'pet' | 'public'
    selectedSkill: null, // null | 'double' | 'gold'
    charging: false,
    chargePower: 0, // 0..1
    chargeDir: 1,
    turnEndsAtLocal: 0,
    lastTimerSec: -1,
    activeShots: [], // { x, y, vx, vy, wind, rot, isGold, hitType, hitX, hitY, damage, delay, done }
    popups: [], // { x, y, text, color, life, maxLife }
    bubbles: [null, null], // [{ text, until }]
    animUntil: [0, 0], // attack/hurt anim override
    animKind: ['idle', 'idle'],
    shakeUntil: 0,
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

  function formatNumber(n) {
    return Number(n || 0).toLocaleString('vi-VN');
  }

  function getMySlotIndex() {
    const myId = String(bridge()?.getTelegramId?.() || '');
    const players = state.server?.players || [];
    return players.findIndex((p) => p && String(p.id) === myId);
  }

  function isMyTurn() {
    const srv = state.server;
    const idx = getMySlotIndex();
    return Boolean(srv && srv.phase === 'playing' && !srv.throwLocked && idx !== -1 && idx === srv.turnIndex);
  }

  function renderChatLog() {
    if (!el.publicLog) return;
    const msgs = state.server?.chatMessages || [];
    if (!msgs.length) {
      el.publicLog.innerHTML = '<div class="bc-muted">Chưa có tin nhắn nào. Hãy giao lưu cùng khán giả!</div>';
      return;
    }
    el.publicLog.innerHTML = msgs.map((m) =>
      `<div><strong style="color:${m.isPlayer ? '#fbbf24' : '#38bdf8'};">${escapeHtml(m.senderName)}${m.isPlayer ? ' 🥊' : ''}:</strong> ${escapeHtml(m.text)}</div>`
    ).join('');
    el.publicLog.scrollTop = el.publicLog.scrollHeight;
  }

  function updateUI() {
    const srv = state.server;
    if (!srv) return;
    const myIdx = getMySlotIndex();
    const me = myIdx !== -1 ? srv.players[myIdx] : null;
    const inLobby = srv.phase === 'lobby';
    const curPlayer = srv.players[srv.turnIndex];

    if (el.turnBadge) {
      el.turnBadge.textContent = srv.phase === 'playing'
        ? `👡 Lượt: ${curPlayer?.name || '...'}`
        : srv.phase === 'finished'
          ? `🏆 ${srv.lastWinner?.name || 'Kết thúc'} thắng!`
          : '👡 Sảnh Ném Dép (1v1)';
    }
    if (el.windBadge) {
      const w = Number(srv.wind || 0);
      el.windBadge.textContent = w === 0 ? '💨 Gió: Lặng' : (w > 0 ? `💨 Gió: → ${w}` : `💨 Gió: ← ${Math.abs(w)}`);
    }
    if (el.potBadge) el.potBadge.textContent = `💰 Quỹ: ${formatNumber(srv.pot)} Xu`;
    if (el.timerBadge) el.timerBadge.textContent = `⏱ ${Math.ceil((srv.turnRemainingMs || 0) / 1000)}s`;

    if (el.playersRow) {
      const list = srv.players.filter(Boolean);
      el.playersRow.innerHTML = list.length
        ? list.map((p, i) => `<span class="bumper-pill is-ready">${i === 0 ? '⬅️' : '➡️'} ${escapeHtml(p.name)} · ${escapeHtml(p.petName)}</span>`).join('')
        : '<span class="bc-muted">Chưa có đấu thủ nào...</span>';
    }

    if (el.betSelect) {
      el.betSelect.value = String(srv.entryBet || 0);
      el.betSelect.disabled = !inLobby;
    }
    if (el.petSelect) el.petSelect.disabled = !inLobby;
    if (el.joinBtn) el.joinBtn.hidden = !inLobby || Boolean(me) || (srv.players[0] && srv.players[1]);
    if (el.addBotBtn) el.addBotBtn.hidden = !inLobby || (srv.players[0] && srv.players[1]);
    if (el.removeBotBtn) el.removeBotBtn.hidden = !inLobby || !srv.players.some((p) => p && p.isBot);
    if (el.startBtn) {
      el.startBtn.hidden = !inLobby || !(srv.players[0] && srv.players[1]);
      el.startBtn.disabled = !(srv.players[0] && srv.players[1]);
    }
    if (el.leaveBtn) el.leaveBtn.hidden = !me;

    if (el.skillsBar) {
      el.skillsBar.hidden = !(srv.phase === 'playing' && me);
    }
    if (el.chargeBtn) {
      el.chargeBtn.disabled = !isMyTurn();
    }
    if (el.skillDouble && me) {
      el.skillDouble.textContent = `👡×2 Ném Đôi (${me.doubleLeft})`;
      el.skillDouble.disabled = me.doubleLeft <= 0 || !isMyTurn();
      el.skillDouble.classList.toggle('is-active', state.selectedSkill === 'double');
    }
    if (el.skillGold && me) {
      el.skillGold.textContent = `⚡ Dép Vàng (${me.goldLeft})`;
      el.skillGold.disabled = me.goldLeft <= 0 || !isMyTurn();
      el.skillGold.classList.toggle('is-active', state.selectedSkill === 'gold');
    }

    const specs = Array.isArray(srv.spectators) ? srv.spectators : [];
    if (el.specCount) el.specCount.textContent = String(specs.length);
    if (el.specList) {
      el.specList.textContent = specs.length ? specs.map((s) => s.name).join(', ') : 'Chưa có khán giả';
    }
    renderChatLog();
  }

  function computeChargeVelocity(slotIdx, power01) {
    const dir = slotIdx === 0 ? 1 : -1;
    // Góc ném cầu vồng chuẩn ~52 độ vượt hàng rào tre (giống Fleabag vs Mutt / Gunny)
    const speed = 260 + Math.max(0, Math.min(1, power01)) * 520; // 260 .. 780
    const angleRad = (52 * Math.PI) / 180;
    return {
      vx: dir * Math.cos(angleRad) * speed,
      vy: -Math.sin(angleRad) * speed,
    };
  }

  function drawSlipper(x, y, rot, isGold) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    // Dép tổ ong pixel cách điệu
    ctx.fillStyle = isGold ? '#facc15' : '#fef3c7';
    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(-16, -8, 32, 16, 8);
    ctx.fill();
    ctx.stroke();
    // Quai dép tổ ong có lỗ
    ctx.fillStyle = isGold ? '#f59e0b' : '#f5deb3';
    ctx.beginPath();
    ctx.roundRect(-6, -9, 14, 18, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#78350f';
    ctx.fillRect(-2, -4, 2.5, 2.5);
    ctx.fillRect(2, -4, 2.5, 2.5);
    ctx.fillRect(-2, 1, 2.5, 2.5);
    ctx.fillRect(2, 1, 2.5, 2.5);
    ctx.restore();
  }

  function drawFrame(ts) {
    if (!state.isTabActive) {
      state.rafId = 0;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.008, (ts - (state.lastTs || ts)) / 1000));
    state.lastTs = ts;
    const tSec = ts / 1000;

    ctx.save();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, W, H);
    if (ts < state.shakeUntil) {
      ctx.translate((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9);
    }

    // Cập nhật đếm ngược thời gian lượt chạy thật từng giây
    if (state.server?.phase === 'playing' && state.turnEndsAtLocal > 0 && el.timerBadge) {
      const remSec = Math.max(0, Math.ceil((state.turnEndsAtLocal - Date.now()) / 1000));
      if (remSec !== state.lastTimerSec) {
        state.lastTimerSec = remSec;
        el.timerBadge.textContent = `⏱ ${remSec}s`;
      }
    }

    // Gồng lực ping-pong 0% -> 100% -> 0% khi đang giữ nút
    if (state.charging && isMyTurn()) {
      state.chargePower += state.chargeDir * dt * 0.92;
      if (state.chargePower >= 1) { state.chargePower = 1; state.chargeDir = -1; }
      else if (state.chargePower <= 0.05) { state.chargePower = 0.05; state.chargeDir = 1; }
    }

    // Sân gạch tàu dân gian Việt Nam (vẽ full-bleed 1:1 chuẩn hình chữ nhật)
    if (arenaImg.complete && arenaImg.naturalWidth > 0) {
      ctx.drawImage(arenaImg, 0, 0, W, H);
    } else {
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#b45309';
      ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
    }

    const srv = state.server;
    const players = srv?.players || [null, null];

    // Vẽ 2 Pet đấu thủ + thanh máu + bong bóng chat đối thủ
    for (let i = 0; i < 2; i++) {
      const p = players[i];
      if (!p) continue;
      const px = SLOTS_X[i];
      const py = GROUND_Y;
      const img = getSprite(p.spriteUrl);

      // Bóng chân
      ctx.beginPath();
      ctx.ellipse(px, py + 2, 26, 8, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fill();

      // Vòng sáng báo lượt
      if (srv?.phase === 'playing' && srv.turnIndex === i) {
        ctx.beginPath();
        ctx.ellipse(px, py + 2, 34, 11, 0, 0, Math.PI * 2);
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      if (img && img.complete && img.naturalWidth > 0) {
        const autoRows = (img.naturalHeight / img.naturalWidth) > 1.7 ? 8 : (p.spriteRows || 6);
        const fw = img.naturalWidth / 4;
        const fh = img.naturalHeight / autoRows;
        let row = 0;
        if (ts < state.animUntil[i]) {
          row = state.animKind[i] === 'attack' ? (autoRows >= 8 ? 6 : 5) : (autoRows >= 8 ? 7 : 2);
        }
        const frame = Math.floor(tSec * (ts < state.animUntil[i] ? 5 : 4)) % 4;
        ctx.save();
        ctx.translate(px, py - 34);
        // Tất cả sprite 6x4/8x4 đều hướng mặt sang phải mặc định: bên trái (i=0) giữ nguyên, bên phải (i=1) lật sang trái
        if (i === 1) ctx.scale(-1, 1);
        ctx.drawImage(img, frame * fw, row * fh, fw, fh, -38, -38, 76, 76);
        ctx.restore();
      }

      // Thanh máu HP (tối đa 200 HP)
      const maxHp = Number(p.maxHp) || 200;
      const hpPct = Math.max(0, Math.min(1, (Number(p.hp) || 0) / maxHp));
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.fillRect(px - 36, py - 92, 72, 10);
      ctx.fillStyle = hpPct > 0.5 ? '#22c55e' : hpPct > 0.25 ? '#facc15' : '#ef4444';
      ctx.fillRect(px - 34, py - 90, Math.round(68 * hpPct), 6);

      // Tên người chơi (font tiếng Việt chuẩn)
      ctx.font = `800 13px ${FONT_VI}`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(15,23,42,0.9)';
      ctx.fillStyle = '#ffffff';
      ctx.strokeText(`${p.name} (${p.hp})`, px, py - 98);
      ctx.fillText(`${p.name} (${p.hp})`, px, py - 98);

      // Bong bóng chat khịa đối thủ trên đầu Pet
      const bub = state.bubbles[i];
      if (bub && ts < bub.until) {
        ctx.font = `700 12.5px ${FONT_VI}`;
        const tw = ctx.measureText(bub.text).width + 20;
        const bx = Math.max(tw / 2 + 8, Math.min(W - tw / 2 - 8, px));
        const by = py - 134;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
        ctx.beginPath();
        ctx.roundRect(bx - tw / 2, by, tw, 24, 12);
        ctx.fill();
        ctx.strokeStyle = '#ea580c';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#0f172a';
        ctx.fillText(bub.text, bx, by + 16);
      }
    }

    // Vẽ thanh gồng lực (Fleabag vs Mutt / Gunny) ngay phía trên Pet khi đang giữ nút
    if (state.charging && isMyTurn()) {
      const idx = getMySlotIndex();
      const px = SLOTS_X[idx];
      const py = GROUND_Y - 122;
      const barW = 110;
      const barH = 14;
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.beginPath();
      ctx.roundRect(px - barW / 2 - 2, py - 2, barW + 4, barH + 4, 8);
      ctx.fill();
      const grad = ctx.createLinearGradient(px - barW / 2, py, px + barW / 2, py);
      grad.addColorStop(0, '#22c55e');
      grad.addColorStop(0.55, '#facc15');
      grad.addColorStop(1, '#ef4444');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(px - barW / 2, py, Math.max(4, barW * state.chargePower), barH, 6);
      ctx.fill();
      ctx.font = `800 12.5px ${FONT_VI}`;
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3.5;
      ctx.fillStyle = '#fde047';
      const pct = Math.round(state.chargePower * 100);
      ctx.strokeText(`⚡ Lực ném: ${pct}%`, px, py - 6);
      ctx.fillText(`⚡ Lực ném: ${pct}%`, px, py - 6);
      ctx.restore();
    }

    // Cập nhật & vẽ Dép Tổ Ong đang bay
    for (let i = state.activeShots.length - 1; i >= 0; i--) {
      const sh = state.activeShots[i];
      if (sh.delay > 0) {
        sh.delay -= dt;
        continue;
      }
      sh.vx += (sh.wind * 26) * dt;
      sh.vy += GRAVITY * dt;
      sh.x += sh.vx * dt;
      sh.y += sh.vy * dt;
      sh.rot += (sh.vx >= 0 ? 14 : -14) * dt;
      drawSlipper(sh.x, sh.y, sh.rot, sh.isGold);

      const distToHit = Math.hypot(sh.x - sh.hitX, sh.y - sh.hitY);
      if (distToHit < 22 || sh.y >= GROUND_Y + 6 || sh.x < -50 || sh.x > W + 50) {
        const targetIdx = sh.shooterIdx === 0 ? 1 : 0;
        if (sh.hitType === 'headshot') {
          state.animKind[targetIdx] = 'hurt';
          state.animUntil[targetIdx] = ts + 750;
          state.shakeUntil = ts + 220;
          state.popups.push({ x: sh.hitX, y: sh.hitY - 16, text: `🔥 CHÍ MẠNG! -${sh.damage}`, color: '#ef4444', life: 1.3, maxLife: 1.3 });
        } else if (sh.hitType === 'body') {
          state.animKind[targetIdx] = 'hurt';
          state.animUntil[targetIdx] = ts + 600;
          state.shakeUntil = ts + 140;
          state.popups.push({ x: sh.hitX, y: sh.hitY - 12, text: `💥 BỐP! -${sh.damage}`, color: '#f97316', life: 1.1, maxLife: 1.1 });
        } else if (sh.hitType === 'fence') {
          state.popups.push({ x: sh.hitX, y: sh.hitY - 10, text: '🪵 TRÚNG RÀO!', color: '#fde047', life: 0.9, maxLife: 0.9 });
        } else {
          state.popups.push({ x: sh.hitX, y: GROUND_Y - 14, text: '💨 HỤT!', color: '#cbd5e1', life: 0.8, maxLife: 0.8 });
        }
        state.activeShots.splice(i, 1);
      }
    }

    // Vẽ chữ nổ sát thương
    for (let i = state.popups.length - 1; i >= 0; i--) {
      const pp = state.popups[i];
      pp.life -= dt;
      pp.y -= 32 * dt;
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

    ctx.restore();
    state.rafId = requestAnimationFrame(drawFrame);
  }

  // Giữ nút / giữ Canvas / giữ Space để gồng lực (Fleabag vs Mutt / Gunny)
  function startCharging(evt) {
    if (!isMyTurn() || state.charging) return;
    if (evt) evt.preventDefault();
    state.charging = true;
    state.chargePower = 0.08;
    state.chargeDir = 1;
    el.canvas.classList.add('is-charging');
  }

  function releaseCharge() {
    if (!state.charging) return;
    state.charging = false;
    el.canvas.classList.remove('is-charging');
    if (!isMyTurn()) return;
    const idx = getMySlotIndex();
    const { vx, vy } = computeChargeVelocity(idx, state.chargePower);
    state.boundSocket?.emit('nemdep:throw', { vx, vy, skill: state.selectedSkill });
    state.selectedSkill = null;
    updateUI();
  }

  el.canvas.addEventListener('pointerdown', startCharging);
  el.chargeBtn?.addEventListener('pointerdown', startCharging);
  window.addEventListener('pointerup', releaseCharge);
  window.addEventListener('pointercancel', () => {
    state.charging = false;
    el.canvas.classList.remove('is-charging');
  });
  window.addEventListener('keydown', (e) => {
    if (!state.isTabActive || e.repeat) return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.code === 'Space') {
      e.preventDefault();
      startCharging();
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') releaseCharge();
  });

  function bindSocket() {
    const sock = bridge()?.getSocket?.();
    if (!sock || state.boundSocket === sock) return;
    state.boundSocket = sock;

    sock.on('nemdep:state', (srv) => {
      state.server = srv;
      state.turnEndsAtLocal = srv?.phase === 'playing' ? Date.now() + (Number(srv.turnRemainingMs) || 0) : 0;
      state.lastTimerSec = -1;
      updateUI();
    });
    sock.on('nemdep:throwResult', (res) => {
      if (!res || !Array.isArray(res.shots)) return;
      const idx = Number(res.shooterIdx) || 0;
      state.animKind[idx] = 'attack';
      state.animUntil[idx] = performance.now() + 850;
      res.shots.forEach((s, si) => {
        state.activeShots.push({
          shooterIdx: idx,
          x: SLOTS_X[idx],
          y: GROUND_Y - 46,
          vx: s.vx,
          vy: s.vy,
          wind: s.wind,
          rot: 0,
          isGold: Boolean(s.isGold),
          hitType: s.hitType,
          hitX: s.hitX,
          hitY: s.hitY,
          damage: s.damage,
          delay: si * 0.28,
        });
      });
    });
    sock.on('nemdep:petBubble', (evt) => {
      if (!evt || typeof evt.slotIdx !== 'number') return;
      state.bubbles[evt.slotIdx] = { text: evt.text, until: performance.now() + 6500 };
    });
    sock.on('nemdep:chatMsg', (msg) => {
      if (!msg || !state.server) return;
      if (!Array.isArray(state.server.chatMessages)) state.server.chatMessages = [];
      state.server.chatMessages.push(msg);
      if (state.server.chatMessages.length > 30) state.server.chatMessages.shift();
      renderChatLog();
    });
  }

  // UI listeners
  el.joinBtn?.addEventListener('click', () => {
    bindSocket();
    state.boundSocket?.emit('nemdep:joinTable', { petId: el.petSelect?.value || 'lucky_cat' });
  });
  el.addBotBtn?.addEventListener('click', () => {
    bindSocket();
    state.boundSocket?.emit('nemdep:addBot');
  });
  el.removeBotBtn?.addEventListener('click', () => {
    bindSocket();
    state.boundSocket?.emit('nemdep:removeBot');
  });
  el.startBtn?.addEventListener('click', () => state.boundSocket?.emit('nemdep:start'));
  el.leaveBtn?.addEventListener('click', () => state.boundSocket?.emit('nemdep:leave'));
  el.petSelect?.addEventListener('change', () => {
    state.boundSocket?.emit('nemdep:selectPet', { petId: el.petSelect.value });
  });
  el.betSelect?.addEventListener('change', () => {
    state.boundSocket?.emit('nemdep:setBet', { bet: Number(el.betSelect.value) || 0 });
  });
  el.skillDouble?.addEventListener('click', () => {
    state.selectedSkill = state.selectedSkill === 'double' ? null : 'double';
    updateUI();
  });
  el.skillGold?.addEventListener('click', () => {
    state.selectedSkill = state.selectedSkill === 'gold' ? null : 'gold';
    updateUI();
  });

  function setChatMode(mode) {
    state.chatMode = mode;
    el.chatModePet?.classList.toggle('is-active', mode === 'pet');
    el.chatModePublic?.classList.toggle('is-active', mode === 'public');
    if (el.publicLog) el.publicLog.hidden = mode !== 'public';
    if (el.chatInput) {
      el.chatInput.placeholder = mode === 'pet'
        ? '💬 Nhập lời khịa hiện trên đầu Pet...'
        : '📢 Nhập tin nhắn giao lưu cùng khán giả...';
    }
  }
  el.chatModePet?.addEventListener('click', () => setChatMode('pet'));
  el.chatModePublic?.addEventListener('click', () => setChatMode('public'));
  el.chatForm?.addEventListener('submit', (evt) => {
    evt.preventDefault();
    const text = String(el.chatInput?.value || '').trim();
    if (!text) return;
    bindSocket();
    if (state.chatMode === 'pet' && getMySlotIndex() !== -1) {
      state.boundSocket?.emit('nemdep:petChat', { text });
    } else {
      state.boundSocket?.emit('nemdep:publicChat', { text });
    }
    if (el.chatInput) el.chatInput.value = '';
  });

  window.addEventListener('gems-nemdep-tab-active', (evt) => {
    const active = Boolean(evt.detail?.active);
    state.isTabActive = active;
    if (active) {
      bindSocket();
      state.boundSocket?.emit('nemdep:join');
      if (!state.rafId) {
        state.lastTs = performance.now();
        state.rafId = requestAnimationFrame(drawFrame);
      }
    } else {
      state.boundSocket?.emit('nemdep:leaveView');
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
    }
  });
})();
