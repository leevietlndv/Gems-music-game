(() => {
  'use strict';

  const canvas = document.getElementById('sindesCanvas');
  const ctx = canvas.getContext('2d');
  const waveBadge = document.getElementById('sindesWaveBadge');
  const weaponBadge = document.getElementById('sindesWeaponBadge');
  const hpFill = document.getElementById('sindesHpFill');
  const hpText = document.getElementById('sindesHpText');
  const leaveBtn = document.getElementById('sindesLeaveBtn');
  const controlsEl = document.getElementById('sindesControls');

  const joyEl = document.getElementById('sindesJoystick');
  const knobEl = document.getElementById('sindesJoystickKnob');
  const atkBtn = document.getElementById('sindesAtkBtn');
  const sk1Btn = document.getElementById('sindesSk1Btn');
  const ultBtn = document.getElementById('sindesUltBtn');
  const shieldBtn = document.getElementById('sindesShieldBtn');
  const dashBtn = document.getElementById('sindesDashBtn');
  const atkLabel = document.getElementById('sindesAtkLabel');
  const sk1Label = document.getElementById('sindesSk1Label');
  const ultLabel = document.getElementById('sindesUltLabel');
  const shieldLabel = document.getElementById('sindesShieldLabel');
  const dashLabel = document.getElementById('sindesDashLabel');

  const lobbyModal = document.getElementById('sindesLobbyModal');
  const newGameBtn = document.getElementById('sindesNewGameBtn');
  const lobbyList = document.getElementById('sindesLobbyList');
  const heroModal = document.getElementById('sindesHeroModal');
  const heroRow = document.getElementById('sindesHeroRow');
  const startBtn = document.getElementById('sindesStartBtn');
  const boonModal = document.getElementById('sindesBoonModal');
  const boonTitle = document.getElementById('sindesBoonTitle');
  const boonGrid = document.getElementById('sindesBoonGrid');
  const overModal = document.getElementById('sindesOverModal');
  const overStats = document.getElementById('sindesOverStats');
  const overReward = document.getElementById('sindesOverReward');
  const backLobbyBtn = document.getElementById('sindesBackLobbyBtn');

  if (window.Telegram?.WebApp) {
    try {
      window.Telegram.WebApp.ready();
      window.Telegram.WebApp.expand();
    } catch {}
  }

  const WORLD_W = 1600;
  const WORLD_H = 1100;
  const ARENA_PAD = 90;
  const PILLARS = [
    { x: 520, y: 380, r: 34 },
    { x: 1080, y: 380, r: 34 },
    { x: 520, y: 740, r: 34 },
    { x: 1080, y: 740, r: 34 },
  ];

  const HEROES = [
    {
      id: 'alaric', name: 'Alaric', role: 'Pháp sư', wpnCol: 0, wpnRow: 0, vfxRow: 0,
      color: '#a855f7', desc: 'Điềm tĩnh, uyên bác · Cầu phép & Thiên thạch',
      atkName: 'Cầu Phép', sk1Name: 'Vòng Phép', ultName: 'Thiên Thạch',
    },
    {
      id: 'kael', name: 'Kael', role: 'Kiếm sĩ', wpnCol: 1, wpnRow: 0, vfxRow: 1,
      color: '#38bdf8', desc: 'Dứt khoát, nhiệt huyết · Xoáy kiếm & Kiếm khí',
      atkName: 'Chém', sk1Name: 'Xoáy Kiếm', ultName: 'Kiếm Khí',
    },
    {
      id: 'lyra', name: 'Lyra', role: 'Cung thủ', wpnCol: 2, wpnRow: 0, vfxRow: 2,
      color: '#4ade80', desc: 'Thanh thoát, sắc sảo · Mưa tên & Bão gió',
      atkName: 'Bắn Tên', sk1Name: 'Mưa Tên', ultName: 'Lốc Xoáy',
    },
    {
      id: 'scarlett', name: 'Scarlett', role: 'Thần bài', wpnCol: 3, wpnRow: 0, vfxRow: 3,
      color: '#ef4444', desc: 'Sang trọng, liều lĩnh · Tứ quý & Vũ điệu bài',
      atkName: 'Phi Bài', sk1Name: 'Tứ Quý', ultName: 'Bão Bài',
    },
    {
      id: 'leon', name: 'Leon', role: 'Tay đấm', wpnCol: 0, wpnRow: 1, vfxRow: 4,
      color: '#f59e0b', desc: 'Mạnh mẽ, uy lực · Xung kích & Địa chấn',
      atkName: 'Đấm', sk1Name: 'Xung Kích', ultName: 'Địa Chấn',
    },
  ];
  const HERO_MAP = new Map(HEROES.map((h) => [h.id, h]));

  function loadSpriteSheet(url, rows, cols, opts = {}) {
    const sheet = { ready: false, canvas: null, rows, cols, cellW: 0, cellH: 0, inset: opts.inset || 0 };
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

      if (opts.stripWhite || /\.jpe?g(\?|$)/i.test(url)) {
        const imgData = octx.getImageData(0, 0, w, h);
        const d = imgData.data;
        const visited = new Uint8Array(w * h);
        const queue = new Int32Array(w * h);
        let qHead = 0, qTail = 0;
        const isBg = (i4) => d[i4] > 232 && d[i4 + 1] > 232 && d[i4 + 2] > 232;
        for (let x = 0; x < w; x++) {
          for (const y of [0, h - 1]) {
            const p = y * w + x;
            if (!visited[p] && isBg(p * 4)) { visited[p] = 1; queue[qTail++] = p; }
          }
        }
        for (let y = 0; y < h; y++) {
          for (const x of [0, w - 1]) {
            const p = y * w + x;
            if (!visited[p] && isBg(p * 4)) { visited[p] = 1; queue[qTail++] = p; }
          }
        }
        while (qHead < qTail) {
          const cur = queue[qHead++];
          d[cur * 4 + 3] = 0;
          const cx = cur % w;
          const cy = (cur - cx) / w;
          if (cx > 0 && !visited[cur - 1] && isBg((cur - 1) * 4)) { visited[cur - 1] = 1; queue[qTail++] = cur - 1; }
          if (cx + 1 < w && !visited[cur + 1] && isBg((cur + 1) * 4)) { visited[cur + 1] = 1; queue[qTail++] = cur + 1; }
          if (cy > 0 && !visited[cur - w] && isBg((cur - w) * 4)) { visited[cur - w] = 1; queue[qTail++] = cur - w; }
          if (cy + 1 < h && !visited[cur + w] && isBg((cur + w) * 4)) { visited[cur + w] = 1; queue[qTail++] = cur + w; }
        }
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

  function drawSheetCell(targetCtx, sheet, row, col, dx, dy, dw, dh, flipX = false) {
    if (!sheet?.ready || !sheet.canvas) return;
    const ins = sheet.inset || 0;
    const sx = col * sheet.cellW + ins;
    const sy = row * sheet.cellH + ins;
    const sw = Math.max(1, sheet.cellW - ins * 2);
    const sh = Math.max(1, sheet.cellH - ins * 2);
    targetCtx.save();
    targetCtx.translate(dx, dy);
    if (flipX) targetCtx.scale(-1, 1);
    targetCtx.drawImage(sheet.canvas, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
    targetCtx.restore();
  }

  const heroSheets = {};
  for (const h of HEROES) {
    const cap = h.name;
    heroSheets[h.id] = {
      idle: loadSpriteSheet(`/img/sindes/${cap}-idle.jpg?v=20261231a`, 5, 4),
      run: loadSpriteSheet(`/img/sindes/${cap}-run.jpg?v=20261231a`, 5, 4),
      attack: loadSpriteSheet(`/img/sindes/${cap}-attack.jpg?v=20261231a`, 5, 4),
      char: loadSpriteSheet(`/img/sindes/${cap}-char.jpg?v=20261231a`, 5, 4),
    };
  }
  const weaponsSheet = loadSpriteSheet('/img/sindes/Weapons.webp?v=20261231a', 2, 4, { stripWhite: true, inset: 22 });
  const vfxSheet = loadSpriteSheet('/img/sindes/vfx-heroes.png?v=20261231a', 5, 4);

  const state = {
    socket: null,
    myId: null,
    room: null,
    selectedHeroId: null,
    hoverStates: new Map(), // heroId -> { mode: 'idle'|'hover'|'shy', shyUntil: 0 }
    vfxList: [], // { heroId, type, x, y, dx, dy, bornAt, dur, dmg }
    camX: WORLD_W / 2,
    camY: WORLD_H / 2,
    keys: new Set(),
    joyVec: { x: 0, y: 0 },
    moveTarget: null,
    lastInputAt: 0,
    lastSentVec: { x: 0, y: 0 },
  };

  function buildHeroSelectCards() {
    if (!heroRow) return;
    heroRow.innerHTML = HEROES.map((h) => `
      <div class="sindes-hero-card" tabindex="0" data-hero-id="${h.id}">
        <div class="sindes-hero-name">${h.name}</div>
        <div class="sindes-hero-role">${h.role}</div>
        <canvas class="sindes-hero-preview" width="110" height="118" data-preview-hero="${h.id}"></canvas>
        <canvas class="sindes-hero-wpn" width="34" height="34" data-wpn-hero="${h.id}"></canvas>
        <div class="sindes-hero-desc">${h.desc}</div>
      </div>
    `).join('');

    heroRow.querySelectorAll('.sindes-hero-card').forEach((card) => {
      const hid = card.dataset.heroId;
      state.hoverStates.set(hid, { mode: 'idle', shyUntil: 0 });
      const enter = () => {
        state.hoverStates.set(hid, { mode: 'hover', shyUntil: 0 });
      };
      const leave = () => {
        if (state.selectedHeroId !== hid) {
          // Lướt qua không chọn -> dùng dãy 3 animation char (xấu hổ)
          state.hoverStates.set(hid, { mode: 'shy', shyUntil: performance.now() + 1400 });
        } else {
          state.hoverStates.set(hid, { mode: 'idle', shyUntil: 0 });
        }
      };
      card.addEventListener('mouseenter', enter);
      card.addEventListener('focus', enter);
      card.addEventListener('mouseleave', leave);
      card.addEventListener('blur', leave);
      card.addEventListener('click', () => {
        state.selectedHeroId = hid;
        heroRow.querySelectorAll('.sindes-hero-card').forEach((c) => {
          c.classList.toggle('is-selected', c.dataset.heroId === hid);
        });
        if (startBtn) startBtn.disabled = false;
      });
    });
  }
  buildHeroSelectCards();

  function renderLobbyList(rooms) {
    if (!lobbyList) return;
    if (!rooms || !rooms.length) {
      lobbyList.innerHTML = '<div style="text-align:center;color:#94a3b8;font-size:13px;">Chưa có ai đang chơi Sindes. Hãy bấm New Game!</div>';
      return;
    }
    lobbyList.innerHTML = rooms.map((r) => {
      const names = (r.players || []).map((p) => p.name).join(', ') || r.hostName;
      return `
        <div class="sindes-room-row">
          <div>
            <div style="font-weight:800;color:#fde047;">⚔️ Phòng #${r.id} · Wave ${r.wave || 1}</div>
            <div style="font-size:12px;color:#cbd5e1;">👥 ${r.playerCount}/4: ${names}</div>
          </div>
          <button type="button" class="sindes-primary-btn" style="padding:7px 16px;font-size:13px;" data-join-room="${r.id}">Tham gia</button>
        </div>
      `;
    }).join('');
    lobbyList.querySelectorAll('[data-join-room]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.socket?.emit('sindes:joinRoom', { roomId: btn.dataset.joinRoom });
      });
    });
  }

  function syncHud() {
    const r = state.room;
    const me = r?.players?.find((p) => String(p.id) === String(state.myId));
    const inLobby = !r;
    const needHero = Boolean(r && !me?.heroId);
    const inGame = Boolean(r && me?.heroId && r.phase !== 'gameover');

    lobbyModal.hidden = !inLobby;
    heroModal.hidden = !needHero;
    controlsEl.hidden = !inGame;
    leaveBtn.hidden = inLobby;
    if (inLobby) overModal.hidden = true;

    if (!r) return;
    waveBadge.textContent = `Wave ${r.wave || 1} · 👾 ${(r.monsters || []).length}`;
    if (me?.heroId) {
      const h = HERO_MAP.get(me.heroId);
      weaponBadge.textContent = `${h?.name || ''} · ${h?.role || ''}`;
      atkLabel.textContent = h?.atkName || 'Đánh';
      sk1Label.textContent = h?.sk1Name || 'Chiêu A';
      ultLabel.textContent = h?.ultName || 'Ult W';
      const pct = Math.max(0, Math.min(100, ((me.hp || 0) / (me.maxHp || 100)) * 100));
      hpFill.style.width = `${pct}%`;
      hpText.textContent = `${me.hp}/${me.maxHp}`;

      const cds = me.cds || {};
      atkBtn.classList.toggle('is-cd', cds.atk > 0);
      sk1Btn.classList.toggle('is-cd', cds.sk1 > 0);
      ultBtn.classList.toggle('is-cd', cds.ult > 0);
      shieldBtn.classList.toggle('is-cd', cds.shield > 0);
      dashBtn.classList.toggle('is-cd', cds.dash > 0);
      sk1Label.textContent = cds.sk1 > 0 ? `${(cds.sk1 / 1000).toFixed(1)}s` : (h?.sk1Name || 'Chiêu A');
      ultLabel.textContent = cds.ult > 0 ? `${(cds.ult / 1000).toFixed(1)}s` : (h?.ultName || 'Ult W');
      shieldLabel.textContent = cds.shield > 0 ? `${(cds.shield / 1000).toFixed(1)}s` : 'Khiên 3s';
      dashLabel.textContent = cds.dash > 0 ? `${(cds.dash / 1000).toFixed(1)}s` : 'Lướt';
    }
  }

  function connectSocket() {
    if (typeof io !== 'function') return;
    const sock = io();
    state.socket = sock;
    sock.on('connect', () => {
      const initData = window.Telegram?.WebApp?.initData || '';
      if (initData) sock.emit('auth', { initData });
      sock.emit('sindes:getLobby');
    });
    sock.on('sindes:lobby', (data) => {
      renderLobbyList(data?.rooms || []);
    });
    sock.on('sindes:joined', (data) => {
      state.myId = data?.myId || null;
      state.selectedHeroId = null;
      if (startBtn) startBtn.disabled = true;
      heroRow?.querySelectorAll('.sindes-hero-card').forEach((c) => c.classList.remove('is-selected'));
    });
    sock.on('sindes:state', (room) => {
      state.room = room || null;
      syncHud();
    });
    sock.on('sindes:boonPrompt', (data) => {
      if (!data?.choices) return;
      boonTitle.textContent = `✨ Hoàn thành Wave ${data.wave}!`;
      boonGrid.innerHTML = data.choices.map((b) => `
        <button type="button" class="sindes-boon-btn" data-boon-id="${b.id}">
          <span style="font-size:26px;">${b.icon}</span>
          <strong>${b.title}</strong>
          <span style="font-size:11.5px;color:#cbd5e1;">${b.desc}</span>
        </button>
      `).join('');
      boonGrid.querySelectorAll('[data-boon-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          boonModal.hidden = true;
          sock.emit('sindes:chooseBoon', { boonId: btn.dataset.boonId });
        });
      });
      boonModal.hidden = false;
    });
    sock.on('sindes:vfx', (evt) => {
      if (!evt) return;
      state.vfxList.push({ ...evt, bornAt: performance.now(), dur: evt.type === 'ult' ? 650 : 380 });
    });
    sock.on('sindes:gameover', (data) => {
      boonModal.hidden = true;
      const mine = (data?.results || []).find((r) => String(r.id) === String(state.myId));
      overStats.textContent = `Wave đã vượt: ${data?.wavesCleared || 0} · Hạ gục: ${mine?.kills || 0} quái`;
      overReward.textContent = mine?.reward > 0
        ? `💰 Nhận +${Number(mine.reward).toLocaleString('vi-VN')} Xu vào ví!`
        : 'Hãy vượt qua thêm quái để nhận thưởng Xu!';
      overModal.hidden = false;
    });
    sock.on('sindes:error', (err) => {
      if (err?.message) alert(err.message);
    });
  }
  connectSocket();

  newGameBtn?.addEventListener('click', () => state.socket?.emit('sindes:createRoom'));
  startBtn?.addEventListener('click', () => {
    if (!state.selectedHeroId) return;
    state.socket?.emit('sindes:selectHero', { heroId: state.selectedHeroId });
  });
  leaveBtn?.addEventListener('click', () => {
    state.socket?.emit('sindes:leaveRoom');
    state.room = null;
    syncHud();
    state.socket?.emit('sindes:getLobby');
  });
  backLobbyBtn?.addEventListener('click', () => {
    overModal.hidden = true;
    state.socket?.emit('sindes:leaveRoom');
    state.room = null;
    syncHud();
    state.socket?.emit('sindes:getLobby');
  });

  function triggerAction(type) {
    if (!state.room || state.room.phase !== 'playing') return;
    state.socket?.emit('sindes:action', { type });
  }
  atkBtn?.addEventListener('pointerdown', (e) => { e.preventDefault(); triggerAction('atk'); });
  sk1Btn?.addEventListener('pointerdown', (e) => { e.preventDefault(); triggerAction('sk1'); });
  ultBtn?.addEventListener('pointerdown', (e) => { e.preventDefault(); triggerAction('ult'); });
  shieldBtn?.addEventListener('pointerdown', (e) => { e.preventDefault(); triggerAction('shield'); });
  dashBtn?.addEventListener('pointerdown', (e) => { e.preventDefault(); triggerAction('dash'); });

  window.addEventListener('keydown', (e) => {
    if (!state.room || state.room.phase !== 'playing') return;
    if (e.code === 'KeyS') { e.preventDefault(); triggerAction('atk'); return; }
    if (e.code === 'KeyA') { e.preventDefault(); triggerAction('sk1'); return; }
    if (e.code === 'KeyW') { e.preventDefault(); triggerAction('ult'); return; }
    if (e.code === 'KeyD') { e.preventDefault(); triggerAction('shield'); return; }
    if (e.code === 'Space') { e.preventDefault(); triggerAction('dash'); return; }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      state.moveTarget = null;
      state.keys.add(e.code);
    }
  });
  window.addEventListener('keyup', (e) => state.keys.delete(e.code));

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    if (!state.room || state.room.phase !== 'playing') return;
    if (e.button === 2) {
      const rect = canvas.getBoundingClientRect();
      const wx = e.clientX - rect.left - canvas.clientWidth / 2 + state.camX;
      const wy = e.clientY - rect.top - canvas.clientHeight / 2 + state.camY;
      state.moveTarget = { x: wx, y: wy };
    }
  });

  // Joystick
  let joyPid = null;
  function updateJoy(cx, cy) {
    const rect = joyEl.getBoundingClientRect();
    const ox = rect.left + rect.width / 2;
    const oy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.36;
    let dx = cx - ox, dy = cy - oy;
    const d = Math.hypot(dx, dy);
    if (d > maxR) { dx = (dx / d) * maxR; dy = (dy / d) * maxR; }
    knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
    state.moveTarget = null;
    state.joyVec = { x: dx / maxR, y: dy / maxR };
  }
  joyEl?.addEventListener('pointerdown', (e) => {
    e.preventDefault(); joyPid = e.pointerId; joyEl.setPointerCapture?.(e.pointerId); updateJoy(e.clientX, e.clientY);
  });
  joyEl?.addEventListener('pointermove', (e) => { if (e.pointerId === joyPid) updateJoy(e.clientX, e.clientY); });
  const resetJoy = (e) => {
    if (e.pointerId !== joyPid) return;
    joyPid = null; state.joyVec = { x: 0, y: 0 }; knobEl.style.transform = 'translate(0px, 0px)';
  };
  joyEl?.addEventListener('pointerup', resetJoy);
  joyEl?.addEventListener('pointercancel', resetJoy);

  function sendMovement(now) {
    const r = state.room;
    if (!r || r.phase !== 'playing' || !state.socket?.connected) return;
    let vx = state.joyVec.x, vy = state.joyVec.y;
    if (state.keys.has('ArrowLeft')) vx -= 1;
    if (state.keys.has('ArrowRight')) vx += 1;
    if (state.keys.has('ArrowUp')) vy -= 1;
    if (state.keys.has('ArrowDown')) vy += 1;

    const me = r.players?.find((p) => String(p.id) === String(state.myId));
    if (vx === 0 && vy === 0 && state.moveTarget && me) {
      const dx = state.moveTarget.x - me.x;
      const dy = state.moveTarget.y - me.y;
      const d = Math.hypot(dx, dy);
      if (d > 14) { vx = dx / d; vy = dy / d; }
      else state.moveTarget = null;
    }
    const m = Math.hypot(vx, vy);
    if (m > 1) { vx /= m; vy /= m; }

    if (Math.hypot(vx - state.lastSentVec.x, vy - state.lastSentVec.y) > 0.08 || (m > 0.05 && now - state.lastInputAt > 90)) {
      state.lastSentVec = { x: vx, y: vy };
      state.lastInputAt = now;
      state.socket.emit('sindes:input', { vx, vy });
    }
  }

  function renderHeroPreviews(now) {
    if (heroModal.hidden) return;
    const frame = Math.floor(now / 180) % 4;
    for (const h of HEROES) {
      const cv = heroRow?.querySelector(`[data-preview-hero="${h.id}"]`);
      const wcv = heroRow?.querySelector(`[data-wpn-hero="${h.id}"]`);
      if (wcv && weaponsSheet.ready) {
        const wctx = wcv.getContext('2d');
        wctx.clearRect(0, 0, wcv.width, wcv.height);
        drawSheetCell(wctx, weaponsSheet, h.wpnRow, h.wpnCol, 17, 17, 30, 30, false);
      }
      if (!cv) continue;
      const pctx = cv.getContext('2d');
      pctx.clearRect(0, 0, cv.width, cv.height);
      const hs = heroSheets[h.id];
      const st = state.hoverStates.get(h.id) || { mode: 'idle', shyUntil: 0 };
      if (st.mode === 'shy' && now >= st.shyUntil) st.mode = 'idle';

      let sheet = hs.idle;
      let row = 0;
      if (st.mode === 'hover') {
        sheet = hs.char;
        // Dãy 1 & 2 (row 0 và 1)
        row = Math.floor(now / 720) % 2;
      } else if (st.mode === 'shy') {
        sheet = hs.char;
        // Dãy 3 (row 2): xấu hổ
        row = 2;
      }
      drawSheetCell(pctx, sheet, row, frame, 55, 62, 102, 110, false);
    }
  }

  function drawArenaAndWorld(now) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(vw * dpr) || canvas.height !== Math.round(vh * dpr)) {
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const r = state.room;
    const me = r?.players?.find((p) => String(p.id) === String(state.myId));
    if (me) {
      state.camX += (me.x - state.camX) * 0.14;
      state.camY += (me.y - state.camY) * 0.14;
    }

    ctx.fillStyle = '#0b1020';
    ctx.fillRect(0, 0, vw, vh);

    ctx.save();
    ctx.translate(vw / 2 - state.camX, vh / 2 - state.camY);

    // Sân đấu
    const floorGrad = ctx.createRadialGradient(WORLD_W / 2, WORLD_H / 2, 60, WORLD_W / 2, WORLD_H / 2, 900);
    floorGrad.addColorStop(0, '#1e293b');
    floorGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = floorGrad;
    ctx.fillRect(ARENA_PAD, ARENA_PAD, WORLD_W - ARENA_PAD * 2, WORLD_H - ARENA_PAD * 2);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = 1;
    for (let x = ARENA_PAD; x <= WORLD_W - ARENA_PAD; x += 64) {
      ctx.beginPath(); ctx.moveTo(x, ARENA_PAD); ctx.lineTo(x, WORLD_H - ARENA_PAD); ctx.stroke();
    }
    for (let y = ARENA_PAD; y <= WORLD_H - ARENA_PAD; y += 64) {
      ctx.beginPath(); ctx.moveTo(ARENA_PAD, y); ctx.lineTo(WORLD_W - ARENA_PAD, y); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
    ctx.lineWidth = 4;
    ctx.strokeRect(ARENA_PAD, ARENA_PAD, WORLD_W - ARENA_PAD * 2, WORLD_H - ARENA_PAD * 2);

    // 4 Trụ đá
    for (const pil of PILLARS) {
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.beginPath(); ctx.ellipse(pil.x, pil.y + 8, pil.r + 6, pil.r * 0.65, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(pil.x, pil.y, pil.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }

    if (!r) { ctx.restore(); return; }

    // Quái
    for (const m of r.monsters || []) {
      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.ellipse(0, m.r * 0.85, m.r, m.r * 0.4, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = m.hit ? '#ffffff' : (m.kind === 'boss' ? '#dc2626' : (m.kind === 'ranger' ? '#9333ea' : '#22c55e'));
      ctx.beginPath(); ctx.arc(0, 0, m.r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 2.5; ctx.stroke();
      // HP bar
      const bw = m.r * 2.1;
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(-bw / 2, -m.r - 12, bw, 5);
      ctx.fillStyle = '#ef4444'; ctx.fillRect(-bw / 2, -m.r - 12, bw * Math.max(0, m.hp / m.maxHp), 5);
      ctx.restore();
    }

    // Người chơi
    const frame = Math.floor(now / 140) % 4;
    for (const p of (r.players || []).slice().sort((a, b) => a.y - b.y)) {
      if (!p.heroId) continue;
      const h = HERO_MAP.get(p.heroId) || HEROES[0];
      const hs = heroSheets[h.id];
      const moving = Math.hypot(p.vx || 0, p.vy || 0) > 14;
      let sheet = hs.idle;
      let row = 0;
      if (!p.alive) {
        // Dãy 5 animation char: death
        sheet = hs.char;
        row = 4;
      } else if (p.hitStun) {
        // Dãy 4 animation char: trúng đòn đẩy lùi
        sheet = hs.char;
        row = 3;
      } else if (p.attacking) {
        sheet = hs.attack;
      } else if (moving) {
        sheet = hs.run;
      }

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.beginPath(); ctx.ellipse(0, 22, 22, 9, 0, 0, Math.PI * 2); ctx.fill();

      drawSheetCell(ctx, sheet, row, p.alive ? frame : 3, 0, -6, 86, 94, p.facing < 0);

      // Vũ khí riêng cạnh nhân vật
      if (p.alive && weaponsSheet.ready) {
        drawSheetCell(ctx, weaponsSheet, h.wpnRow, h.wpnCol, p.facing < 0 ? -24 : 24, -4, 34, 34, p.facing < 0);
      }

      // Khiên 3s (nút D)
      if (p.alive && p.shielded) {
        ctx.strokeStyle = h.color;
        ctx.fillStyle = `${h.color}28`;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, -4, 42, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }

      // Tên trên đầu
      ctx.font = '800 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.strokeText(p.name, 0, -56);
      ctx.fillStyle = String(p.id) === String(state.myId) ? '#fde047' : '#f8fafc';
      ctx.fillText(p.name, 0, -56);
      ctx.restore();
    }

    // Đạn bay (dùng VFX sprite từ vfx-heroes.png)
    for (const pr of r.projectiles || []) {
      const h = HERO_MAP.get(pr.heroId) || HEROES[0];
      const vCol = pr.kind === 'ult' ? 2 : (pr.kind === 'sk1' ? 1 : 0);
      const sz = pr.kind === 'ult' ? 92 : 44;
      const ang = Math.atan2(pr.vy || 0, pr.vx || 1);
      ctx.save();
      ctx.translate(pr.x, pr.y);
      ctx.rotate(ang);
      if (vfxSheet.ready && !pr.fromMonster) {
        drawSheetCell(ctx, vfxSheet, h.vfxRow, vCol, 0, 0, sz, sz, false);
      } else {
        ctx.fillStyle = pr.fromMonster ? '#f43f5e' : h.color;
        ctx.beginPath(); ctx.arc(0, 0, pr.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    // Hiệu ứng VFX tung đòn / trúng đòn
    for (let i = state.vfxList.length - 1; i >= 0; i--) {
      const v = state.vfxList[i];
      const age = (now - v.bornAt) / v.dur;
      if (age >= 1) { state.vfxList.splice(i, 1); continue; }
      const h = HERO_MAP.get(v.heroId) || HEROES[0];
      const col = v.type === 'hit' ? 3 : (v.type === 'ult' ? 2 : (v.type === 'sk1' ? 1 : 0));
      const baseSz = v.type === 'ult' ? 190 : (v.type === 'sk1' ? 130 : (v.type === 'hit' ? 68 : 84));
      ctx.save();
      ctx.globalAlpha = 1 - age * 0.85;
      if (v.type === 'shield' || v.type === 'block') {
        ctx.strokeStyle = h.color;
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(v.x, v.y, 38 + age * 26, 0, Math.PI * 2); ctx.stroke();
      } else if (vfxSheet.ready) {
        drawSheetCell(ctx, vfxSheet, h.vfxRow, col, v.x, v.y, baseSz * (0.85 + age * 0.35), baseSz * (0.85 + age * 0.35), false);
      }
      if (v.type === 'hit' && v.dmg) {
        ctx.font = '900 15px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fde047';
        ctx.fillText(`-${v.dmg}`, v.x, v.y - 24 - age * 24);
      }
      ctx.restore();
    }

    ctx.restore();
  }

  function loop(now) {
    renderHeroPreviews(now);
    sendMovement(now);
    drawArenaAndWorld(now);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
