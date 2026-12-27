(() => {
  'use strict';

  const el = {
    view: document.getElementById('canguaGameView'),
    tab: document.getElementById('bcTabCaNgua'),
    lobbyView: document.getElementById('canguaLobbyView'),
    tableView: document.getElementById('canguaTableView'),
    modeSelect: document.getElementById('canguaCreateModeSelect'),
    betInput: document.getElementById('canguaCreateBetInput'),
    createBtn: document.getElementById('canguaCreateSubmitBtn'),
    tableList: document.getElementById('canguaTableList'),
    tableBadge: document.getElementById('canguaTableBadge'),
    potBadge: document.getElementById('canguaPotBadge'),
    leaveBtn: document.getElementById('canguaLeaveBtn'),
    seatsGrid: document.getElementById('canguaSeatsGrid'),
    canvas: document.getElementById('canguaCanvas'),
    miniDice: document.getElementById('canguaMiniDice'),
    turnText: document.getElementById('canguaTurnText'),
    addBotBtn: document.getElementById('canguaAddBotBtn'),
    removeBotBtn: document.getElementById('canguaRemoveBotBtn'),
    readyBtn: document.getElementById('canguaReadyBtn'),
    startBtn: document.getElementById('canguaStartBtn'),
    rollBtn: document.getElementById('canguaRollBtn'),
    spectatorsRow: document.getElementById('canguaSpectatorsRow'),
    spectatorsText: document.getElementById('canguaSpectatorsText'),
    chatMessages: document.getElementById('canguaChatMessages'),
    chatForm: document.getElementById('canguaChatForm'),
    chatInput: document.getElementById('canguaChatInput'),
  };

  if (!el.view || !el.canvas) return;
  const ctx = el.canvas.getContext('2d');
  const SIZE = 640;
  const DPR = Math.min(2, window.devicePixelRatio || 1);
  el.canvas.width = SIZE * DPR;
  el.canvas.height = SIZE * DPR;

  const boardImg = new Image();
  boardImg.src = '/img/cangua-board-pixel.webp?v=20261225b';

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

  // Exact 64-tile CLOCKWISE outer ring coordinates (normalized 0..1) measured on cangua-board-pixel.webp
  const Q0 = [
    [0.553, 0.073], // 0: Blue →
    [0.604, 0.075], // 1: Wood
    [0.604, 0.121], // 2: Stone
    [0.606, 0.172], // 3: Wood
    [0.607, 0.218], // 4: Stone
    [0.606, 0.266], // 5: Wood
    [0.606, 0.313], // 6: Stone
    [0.648, 0.352], // 7: Wood corner
    [0.691, 0.394], // 8: Stone
    [0.734, 0.396], // 9: Wood
    [0.781, 0.396], // 10: Stone
    [0.830, 0.396], // 11: Wood
    [0.877, 0.396], // 12: Stone
    [0.927, 0.398], // 13: Wood corner
    [0.928, 0.448], // 14: Stone
    [0.928, 0.499], // 15: Green door Stone
  ];
  const Q1 = [
    [0.927, 0.551], // 16: Green ↓
    [0.925, 0.602], // 17: Wood corner
    [0.878, 0.605], // 18: Stone
    [0.829, 0.605], // 19: Wood
    [0.781, 0.605], // 20: Stone
    [0.732, 0.605], // 21: Wood
    [0.688, 0.607], // 22: Stone
    [0.649, 0.651], // 23: Wood corner
    [0.607, 0.691], // 24: Stone
    [0.606, 0.737], // 25: Wood
    [0.606, 0.785], // 26: Stone
    [0.606, 0.832], // 27: Wood
    [0.606, 0.881], // 28: Stone
    [0.604, 0.930], // 29: Wood corner
    [0.553, 0.930], // 30: Stone
    [0.500, 0.931], // 31: Yellow door Stone
  ];
  const Q2 = [
    [0.447, 0.930], // 32: Yellow ←
    [0.396, 0.929], // 33: Wood corner
    [0.393, 0.880], // 34: Stone
    [0.393, 0.831], // 35: Wood
    [0.394, 0.785], // 36: Stone
    [0.393, 0.739], // 37: Wood
    [0.393, 0.691], // 38: Stone
    [0.351, 0.651], // 39: Wood corner
    [0.312, 0.607], // 40: Stone
    [0.266, 0.607], // 41: Wood
    [0.218, 0.606], // 42: Stone
    [0.168, 0.606], // 43: Wood
    [0.121, 0.606], // 44: Stone
    [0.074, 0.601], // 45: Wood corner
    [0.073, 0.550], // 46: Stone
    [0.072, 0.499], // 47: Red door Stone
  ];
  const Q3 = [
    [0.073, 0.449], // 48: Red ↑
    [0.073, 0.398], // 49: Wood corner
    [0.121, 0.396], // 50: Stone
    [0.172, 0.395], // 51: Wood
    [0.220, 0.396], // 52: Stone
    [0.266, 0.396], // 53: Wood
    [0.312, 0.394], // 54: Stone
    [0.352, 0.352], // 55: Wood corner
    [0.393, 0.312], // 56: Stone
    [0.394, 0.264], // 57: Wood
    [0.394, 0.216], // 58: Stone
    [0.394, 0.171], // 59: Wood
    [0.393, 0.121], // 60: Stone
    [0.396, 0.075], // 61: Wood corner
    [0.449, 0.072], // 62: Stone
    [0.500, 0.073], // 63: Blue door Stone
  ];
  function rotCW([x, y]) {
    return [1 - y, x];
  }
  const OUTER_RING = [...Q0, ...Q1, ...Q2, ...Q3];

  const BLUE_HOME = [
    [0.500, 0.122],
    [0.500, 0.170],
    [0.500, 0.218],
    [0.500, 0.266],
    [0.500, 0.314],
    [0.500, 0.362],
  ];
  const GREEN_HOME = [
    [0.874, 0.500],
    [0.826, 0.500],
    [0.778, 0.500],
    [0.730, 0.500],
    [0.683, 0.500],
    [0.636, 0.500],
  ];
  const YELLOW_HOME = [
    [0.500, 0.874],
    [0.500, 0.826],
    [0.500, 0.778],
    [0.500, 0.730],
    [0.500, 0.682],
    [0.500, 0.635],
  ];
  const RED_HOME = [
    [0.122, 0.500],
    [0.170, 0.500],
    [0.218, 0.500],
    [0.266, 0.500],
    [0.314, 0.500],
    [0.362, 0.500],
  ];
  const HOME_LANES = {
    blue: BLUE_HOME,
    green: GREEN_HOME,
    yellow: YELLOW_HOME,
    red: RED_HOME,
  };

  const YARD_SLOTS = {
    red: [[0.195, 0.215], [0.260, 0.215], [0.195, 0.275], [0.260, 0.275]],
    blue: [[0.730, 0.215], [0.795, 0.215], [0.730, 0.275], [0.795, 0.275]],
    yellow: [[0.195, 0.715], [0.260, 0.715], [0.195, 0.775], [0.260, 0.775]],
    green: [[0.735, 0.720], [0.800, 0.720], [0.735, 0.780], [0.800, 0.780]],
  };

  const COLOR_HEX = {
    red: '#ef4444',
    blue: '#3b82f6',
    yellow: '#eab308',
    green: '#22c55e',
  };
  const START_INDEX = { blue: 0, green: 16, yellow: 32, red: 48 };

  const state = {
    isTabActive: false,
    boundSocket: null,
    lobby: [],
    table: null,
    activeAnim: null, // { seatIndex, pieceIndex, pathCoords, startMs, stepMs, isKick, victim }
    victimAnim: null, // { seatIndex, pieceIndex, pet, x, y, untilMs }
    diceAnim: null, // { targetVal, startMs, rollDur, settleDur, lastSwapMs, displayVal }
    lastDiceSig: '',
    rafId: 0,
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

  function getPieceNormPos(seat, pc) {
    if (pc.state === 'yard') {
      return YARD_SLOTS[seat.color][pc.id % 4];
    }
    if (pc.state === 'ring') {
      const idx = (START_INDEX[seat.color] + pc.steps) % 64;
      return OUTER_RING[idx];
    }
    return HOME_LANES[seat.color][Math.max(0, Math.min(5, pc.homeSlot))];
  }

  function renderLobby() {
    if (!el.tableList) return;
    if (!state.lobby.length) {
      el.tableList.innerHTML = '<div class="bc-muted">Chưa có bàn nào đang mở. Hãy tạo bàn đầu tiên!</div>';
      return;
    }
    el.tableList.innerHTML = state.lobby.map((t) => {
      const modeLabel = t.mode === 'fast' ? '⚡ 2 quân' : '🏆 4 quân';
      const statusLabel = t.phase === 'waiting' ? 'Đang chờ' : t.phase === 'playing' ? 'Đang đấu' : 'Kết thúc';
      return `
        <div class="cangua-table-card">
          <div>
            <div style="font-weight:700;font-size:13px;">🐎 Bàn #${escapeHtml(t.id)} · ${escapeHtml(t.hostName)}</div>
            <div class="cangua-seat-sub">${modeLabel} · 💰 ${formatNumber(t.bet)} Xu · 👥 ${t.playerCount}/4 · 👁️ ${t.spectatorCount} · ${statusLabel}</div>
          </div>
          <div style="display:flex;gap:6px;">
            ${t.phase === 'waiting' && t.playerCount < 4 ? `<button type="button" class="bc-primary-btn" data-cg-join="${escapeHtml(t.id)}">Vào chơi</button>` : ''}
            <button type="button" class="bc-mini-btn" data-cg-watch="${escapeHtml(t.id)}">👁️ Xem</button>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderChat(messages) {
    if (!el.chatMessages) return;
    if (!Array.isArray(messages) || !messages.length) {
      el.chatMessages.innerHTML = '<div class="bc-muted">Chưa có tin nhắn nào trong bàn.</div>';
      return;
    }
    el.chatMessages.innerHTML = messages.map((m) => {
      const tag = m.isSpectator ? '👁️ ' : '';
      return `<div class="caro-chat-line"><span class="cangua-chat-sender">${tag}${escapeHtml(m.senderName)}:</span> ${escapeHtml(m.text)}</div>`;
    }).join('');
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
  }

  function renderTableUI() {
    const tbl = state.table;
    if (el.lobbyView) el.lobbyView.hidden = Boolean(tbl);
    if (el.tableView) el.tableView.hidden = !tbl;
    if (!tbl) {
      renderLobby();
      return;
    }

    const myId = String(bridge()?.getTelegramId?.() || '');
    const mySeat = tbl.seats.find((s) => String(s.playerId || '') === myId);
    const isHost = String(tbl.hostId || '') === myId;
    const activeCount = tbl.seats.filter((s) => s.playerId).length;

    if (el.tableBadge) {
      const modeTxt = tbl.mode === 'fast' ? '2 quân' : '4 quân';
      el.tableBadge.textContent = `🐎 Bàn #${tbl.id} (${modeTxt})`;
    }
    if (el.potBadge) el.potBadge.textContent = `💰 Quỹ: ${formatNumber(tbl.pot)} Xu`;

    if (el.seatsGrid) {
      el.seatsGrid.innerHTML = tbl.seats.map((s) => {
        const isTurn = tbl.phase === 'playing' && tbl.turnIndex === s.seatIndex;
        const dot = `<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${COLOR_HEX[s.color]};flex-shrink:0;"></span>`;
        const pname = s.playerId ? escapeHtml(s.playerName) : '<span style="opacity:.55;">Trống</span>';
        const rMark = tbl.phase === 'waiting' && s.playerId ? (s.ready ? ' ✅' : ' ⏳') : '';
        return `
          <div class="cangua-seat-pill ${isTurn ? 'is-turn' : ''}">
            ${dot}
            <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              <div style="font-weight:700;">${pname}${rMark}</div>
              <div class="cangua-seat-sub">🐾 ${escapeHtml(s.pet?.name || '')}</div>
            </div>
          </div>
        `;
      }).join('');
    }

    const curSeat = tbl.seats[tbl.turnIndex];
    const isMyTurn = tbl.phase === 'playing' && mySeat && curSeat && mySeat.seatIndex === curSeat.seatIndex;
    const isDiceRolling = Boolean(state.diceAnim && (performance.now() - state.diceAnim.startMs) < state.diceAnim.rollDur);

    renderMiniDice(tbl.diceValue, isDiceRolling);

    if (el.turnText) {
      if (tbl.phase === 'waiting') {
        el.turnText.textContent = `Đang chờ (${activeCount}/4 nhà · Cược ${formatNumber(tbl.bet)} Xu)`;
      } else if (tbl.phase === 'finished') {
        const w = tbl.seats[tbl.winnerSeatIndex];
        el.turnText.textContent = w ? `🏆 ${w.playerName} (${w.pet?.name}) chiến thắng!` : '🏆 Ván đấu kết thúc!';
      } else if (isDiceRolling && curSeat) {
        el.turnText.textContent = `🎲 ${curSeat.playerName} đang tung xúc xắc...`;
      } else if (curSeat) {
        const pd = Array.isArray(tbl.pendingDice) && tbl.pendingDice.length ? tbl.pendingDice : null;
        const dv = Array.isArray(tbl.diceValues) && tbl.diceValues.length === 2 ? tbl.diceValues : null;
        const diceTxt = tbl.diceValue > 0
          ? (pd && pd.length === 1 ? ` · Còn viên ${pd[0]}` : (dv ? ` · Ra ${dv[0]}+${dv[1]}=${tbl.diceValue}` : ` · Ra ${tbl.diceValue}`))
          : '';
        el.turnText.textContent = isMyTurn
          ? (tbl.canRoll
            ? '⚡ Tới lượt bạn! Hãy đổ xúc xắc'
            : (tbl.canMove ? `👆 Chạm vào Pet phát sáng để đi${diceTxt}` : `🚫 Không có nước đi hợp lệ${diceTxt}`))
          : `⏳ Lượt của ${curSeat.playerName}${diceTxt}`;
      }
    }

    const hasBots = (tbl.seats || []).some((s) => s.playerId && s.isBot);
    if (el.addBotBtn) el.addBotBtn.hidden = !(tbl.phase === 'waiting' && isHost && activeCount < 4);
    if (el.removeBotBtn) el.removeBotBtn.hidden = !(tbl.phase === 'waiting' && isHost && hasBots);
    if (el.readyBtn) {
      el.readyBtn.hidden = !(tbl.phase === 'waiting' && mySeat && !isHost);
      el.readyBtn.textContent = mySeat?.ready ? '✓ Đã sẵn sàng' : '✓ Sẵn sàng';
    }
    if (el.startBtn) {
      el.startBtn.hidden = !(tbl.phase === 'waiting' && isHost);
      el.startBtn.disabled = activeCount < 2;
    }
    if (el.rollBtn) {
      el.rollBtn.hidden = !(isMyTurn && tbl.canRoll);
    }

    if (el.spectatorsRow && el.spectatorsText) {
      const specs = tbl.spectators || [];
      el.spectatorsRow.hidden = specs.length === 0;
      el.spectatorsText.textContent = specs.map((sp) => sp.name).join(', ');
    }

    renderChat(tbl.chatMessages);
  }

  const DICE_PIPS = {
    1: [4],
    2: [2, 6],
    3: [2, 4, 6],
    4: [0, 2, 6, 8],
    5: [0, 2, 4, 6, 8],
    6: [0, 2, 3, 5, 6, 8],
  };

  function renderMiniDice(val, rolling) {
    if (!el.miniDice) return;
    const v = Number(val) || 0;
    if (v < 1 || v > 6) {
      el.miniDice.hidden = true;
      el.miniDice.classList.remove('is-rolling');
      return;
    }
    el.miniDice.hidden = false;
    el.miniDice.classList.toggle('is-rolling', Boolean(rolling));
    const shown = rolling ? (Math.floor(performance.now() / 80) % 6) + 1 : v;
    const onSet = new Set(DICE_PIPS[shown] || []);
    const isRed = shown === 1 || shown === 4;
    let html = '';
    for (let i = 0; i < 9; i++) {
      html += `<span class="cangua-pip ${onSet.has(i) ? 'is-on' : ''} ${isRed ? 'is-red' : ''}"></span>`;
    }
    el.miniDice.innerHTML = html;
  }

  function drawDie3D(cx, cy, size, val, angle, alpha = 1) {
    const pips = DICE_PIPS[val] || DICE_PIPS[1];
    const half = size / 2;
    const r = size * 0.2;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    // Drop shadow
    ctx.fillStyle = 'rgba(15, 23, 42, 0.38)';
    ctx.beginPath();
    ctx.roundRect(-half + 4, -half + 7, size, size, r);
    ctx.fill();

    // 3D bevel base
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.roundRect(-half, -half + 3, size, size, r);
    ctx.fill();

    // Top white/cream face
    ctx.fillStyle = '#fffdf7';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = Math.max(1.5, size * 0.04);
    ctx.beginPath();
    ctx.roundRect(-half, -half, size, size, r);
    ctx.fill();
    ctx.stroke();

    // Pip dots
    const step = size * 0.26;
    const pipR = val === 1 ? size * 0.12 : size * 0.085;
    ctx.fillStyle = val === 1 || val === 4 ? '#dc2626' : '#0f172a';
    for (const idx of pips) {
      const col = (idx % 3) - 1;
      const row = Math.floor(idx / 3) - 1;
      ctx.beginPath();
      ctx.arc(col * step, row * step, pipR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawTargetMarker(x, y, colorHex, isKick = false, now = performance.now()) {
    const pulse = 1 + Math.sin(now * 0.01) * 0.14;
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.arc(0, 0, 15 * pulse, 0, Math.PI * 2);
    ctx.fillStyle = isKick ? 'rgba(239, 68, 68, 0.25)' : 'rgba(255, 255, 255, 0.22)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = isKick ? '#ef4444' : colorHex;
    ctx.setLineDash([5, 4]);
    ctx.lineDashOffset = -(now * 0.025);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = isKick ? '#ef4444' : colorHex;
    ctx.fill();
    if (isKick) {
      ctx.font = '700 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('⚔️', 0, -14);
    }
    ctx.restore();
  }

  function drawPetSprite(pet, x, y, row, dirX, size, isHighlight = false, shakeX = 0) {
    const img = getSprite(pet?.spriteUrl);
    ctx.save();
    if (isHighlight) {
      const pulse = 1 + Math.sin(performance.now() * 0.008) * 0.08;
      ctx.beginPath();
      ctx.arc(x, y, size * 0.36 * pulse, 0, Math.PI * 2);
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 3.5;
      ctx.stroke();
    }
    // Bóng đổ đặt chính xác tại tâm hình tròn (x, y) nơi bàn chân Pet chạm đất
    ctx.beginPath();
    ctx.ellipse(x + shakeX, y + 3, size * 0.28, size * 0.11, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.36)';
    ctx.fill();

    if (img && img.complete && img.naturalWidth > 0) {
      const totalRows = Math.round((img.naturalHeight / img.naturalWidth) * 4) || Number(pet.spriteRows) || 6;
      const safeRow = Math.min(totalRows - 1, Math.max(0, row));
      const fw = img.naturalWidth / 4;
      const fh = img.naturalHeight / totalRows;
      const frame = Math.floor((performance.now() / 150)) % 4;
      // Nâng tâm sprite lên so với (x, y) để chân Pet đứng khít vào bóng đổ ở tâm ô tròn
      ctx.translate(x + shakeX, y - size * 0.32);
      if (dirX < 0) ctx.scale(-1, 1);
      ctx.drawImage(img, frame * fw, safeRow * fh, fw, fh, -size / 2, -size / 2, size, size);
    }
    ctx.restore();
  }

  const BUTTERFLIES = [
    { cx: 0.28, cy: 0.14, color: '#fbbf24', phase: 0.2 },
    { cx: 0.72, cy: 0.26, color: '#38bdf8', phase: 1.9 },
    { cx: 0.27, cy: 0.85, color: '#f472b6', phase: 3.4 },
    { cx: 0.73, cy: 0.73, color: '#a78bfa', phase: 5.1 },
  ];

  function drawAmbientNatureFX(now) {
    const t = now / 1000;
    ctx.save();
    // Hiệu ứng thác nước & dòng chảy nhẹ ở suối Đông Bắc và thác Tây Nam
    for (let i = 0; i < 6; i++) {
      const p1 = ((t * 0.65 + i * 0.17) % 1);
      ctx.fillStyle = `rgba(224, 242, 254, ${(0.55 * (1 - p1)).toFixed(2)})`;
      const wx1 = (0.675 + Math.sin(i * 1.9) * 0.014) * SIZE;
      const wy1 = (0.06 + p1 * 0.11) * SIZE;
      ctx.beginPath();
      ctx.ellipse(wx1, wy1, 3.2, 1.8, 0, 0, Math.PI * 2);
      ctx.fill();

      const p2 = ((t * 0.55 + i * 0.19) % 1);
      ctx.fillStyle = `rgba(224, 242, 254, ${(0.5 * (1 - p2)).toFixed(2)})`;
      const wx2 = (0.18 + Math.sin(i * 2.1) * 0.012) * SIZE;
      const wy2 = (0.62 + p2 * 0.08) * SIZE;
      ctx.beginPath();
      ctx.ellipse(wx2, wy2, 3, 1.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Sóng nhẹ dọc bờ suối & bãi biển
    for (let i = 0; i < 3; i++) {
      const wProg = ((t * 0.4 + i * 0.33) % 1);
      ctx.strokeStyle = `rgba(255, 255, 255, ${(0.35 * (1 - wProg)).toFixed(2)})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0.68 * SIZE, (0.20 + i * 0.06) * SIZE, 6 + wProg * 9, 0, Math.PI);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc((0.06 + i * 0.06) * SIZE, (0.86 + i * 0.03) * SIZE, 7 + wProg * 11, -Math.PI * 0.7, Math.PI * 0.15);
      ctx.stroke();
    }

    // Bướm nhỏ bay nhẹ quanh vườn hoa 4 góc
    for (const bf of BUTTERFLIES) {
      const bx = (bf.cx + Math.sin(t * 1.1 + bf.phase) * 0.035) * SIZE;
      const by = (bf.cy + Math.cos(t * 1.4 + bf.phase) * 0.025) * SIZE;
      const wing = 2.2 + Math.abs(Math.sin(t * 11 + bf.phase)) * 3.8;
      ctx.fillStyle = bf.color;
      ctx.beginPath();
      ctx.ellipse(bx - wing * 0.65, by, wing, 3.2, -0.35, 0, Math.PI * 2);
      ctx.ellipse(bx + wing * 0.65, by, wing, 3.2, 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(bx - 0.8, by - 2.5, 1.6, 5);
    }
    ctx.restore();
  }

  function drawBoard(now) {
    if (!state.isTabActive) {
      state.rafId = 0;
      return;
    }
    ctx.save();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, SIZE, SIZE);
    if (boardImg.complete && boardImg.naturalWidth > 0) {
      ctx.drawImage(boardImg, 0, 0, SIZE, SIZE);
    }
    drawAmbientNatureFX(now);

    const tbl = state.table;
    if (tbl) {
      const myId = String(bridge()?.getTelegramId?.() || '');
      const mySeat = tbl.seats.find((s) => String(s.playerId || '') === myId);
      const isMyMove = tbl.phase === 'playing' && mySeat && tbl.turnIndex === mySeat.seatIndex && tbl.canMove;
      const validIds = new Set((tbl.validMoves || []).map((m) => m.pieceIndex));

      // Đánh dấu trước các ô đích hợp lệ khi tới lượt bạn (sau khi xúc xắc lăn xong)
      const diceRollingNow = Boolean(state.diceAnim && (now - state.diceAnim.startMs) < state.diceAnim.rollDur);
      if (isMyMove && !diceRollingNow) {
        for (const mv of tbl.validMoves || []) {
          const destNorm = mv.targetState === 'ring'
            ? OUTER_RING[mv.targetOuter]
            : HOME_LANES[mySeat.color][Math.max(0, Math.min(5, mv.targetHomeSlot))];
          if (destNorm) {
            drawTargetMarker(destNorm[0] * SIZE, destNorm[1] * SIZE, COLOR_HEX[mySeat.color], mv.kind === 'kick', now);
          }
        }
      }

      // Đánh dấu trước ô đích cuối cùng của người đang di chuyển (bạn hoặc đối thủ) trước khi Pet tới nơi
      if (state.activeAnim && state.activeAnim.pathCoords.length >= 2) {
        const dest = state.activeAnim.pathCoords[state.activeAnim.pathCoords.length - 1];
        const moveSeat = tbl.seats[state.activeAnim.seatIndex];
        drawTargetMarker(dest[0] * SIZE, dest[1] * SIZE, COLOR_HEX[moveSeat?.color || 'blue'], state.activeAnim.isKick, now);
      }

      // Draw all pieces
      for (const seat of tbl.seats) {
        if (!seat.playerId) continue;
        for (const pc of seat.pieces || []) {
          // Skip piece currently animated in activeAnim
          if (state.activeAnim && state.activeAnim.seatIndex === seat.seatIndex && state.activeAnim.pieceIndex === pc.id) {
            continue;
          }
          const [nx, ny] = getPieceNormPos(seat, pc);
          const px = nx * SIZE;
          const py = ny * SIZE;
          const highlight = isMyMove && seat.seatIndex === mySeat.seatIndex && validIds.has(pc.id);
          const dirX = nx > 0.5 ? -1 : 1;
          const row = tbl.phase === 'finished' && tbl.winnerSeatIndex === seat.seatIndex ? 1 : 0;
          drawPetSprite(seat.pet, px, py, row, dirX, 52, highlight);
        }
      }

      // Victim hit/cry animation
      if (state.victimAnim) {
        if (now < state.victimAnim.untilMs) {
          const v = state.victimAnim;
          const img = getSprite(v.pet?.spriteUrl);
          const rows = (img && img.complete && img.naturalWidth > 0)
            ? Math.round((img.naturalHeight / img.naturalWidth) * 4)
            : (v.pet?.spriteRows || 6);
          const hitRow = rows >= 8 ? 7 : 2; // Hàng 8 (hit) hoặc hàng 3 (sad/khóc)
          const shake = Math.sin(now * 0.06) * 5;
          drawPetSprite(v.pet, v.x * SIZE, v.y * SIZE, hitRow, 1, 56, false, shake);
          ctx.font = '700 20px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('💥', v.x * SIZE, v.y * SIZE - 40);
        } else {
          state.victimAnim = null;
        }
      }

      // Active moving/attacking piece animation
      if (state.activeAnim) {
        const anim = state.activeAnim;
        const elapsed = now - anim.startMs;
        const totalDur = Math.max(1, anim.pathCoords.length - 1) * anim.stepMs;
        if (elapsed >= totalDur + (anim.isKick ? 450 : 0)) {
          state.activeAnim = null;
        } else {
          const idxFloat = Math.min(anim.pathCoords.length - 1, elapsed / anim.stepMs);
          const i0 = Math.floor(idxFloat);
          const i1 = Math.min(anim.pathCoords.length - 1, i0 + 1);
          const frac = idxFloat - i0;
          const [x0, y0] = anim.pathCoords[i0];
          const [x1, y1] = anim.pathCoords[i1];
          const curX = (x0 + (x1 - x0) * frac) * SIZE;
          const curY = (y0 + (y1 - y0) * frac) * SIZE;
          const dirX = (x1 - x0) >= 0 ? 1 : -1;

          const seat = tbl.seats[anim.seatIndex];
          const img = getSprite(seat?.pet?.spriteUrl);
          const rows = (img && img.complete && img.naturalWidth > 0)
            ? Math.round((img.naturalHeight / img.naturalWidth) * 4)
            : (seat?.pet?.spriteRows || 6);
          const atEnd = elapsed >= totalDur;
          const row = (atEnd && anim.isKick) ? (rows >= 8 ? 6 : 5) : 3; // Hàng 4 (walk), đá dùng hàng 7 (attack) hoặc 6 (angry)
          drawPetSprite(seat?.pet, curX, curY, row, dirX, 58, false);
        }
      }

      // 2x 3D Dice roll animation
      if (state.diceAnim) {
        const da = state.diceAnim;
        const elap = now - da.startMs;
        const holdEnd = da.rollDur + (da.holdDur || 2000);
        const vals = Array.isArray(da.targetVals) && da.targetVals.length === 2 ? da.targetVals : [da.targetVal || 1, da.targetVal || 1];
        if (elap < da.rollDur) {
          if (now - da.lastSwapMs >= 85) {
            da.lastSwapMs = now;
            da.displayVal1 = ((da.displayVal1 || 1) + Math.floor(Math.random() * 5)) % 6 + 1;
            da.displayVal2 = ((da.displayVal2 || 2) + Math.floor(Math.random() * 5)) % 6 + 1;
          }
          const prog = elap / da.rollDur;
          const bounce = Math.abs(Math.sin(prog * Math.PI * 7.5)) * 24;
          const ang = Math.sin(prog * Math.PI * 12) * 0.42;
          ctx.save();
          ctx.beginPath();
          ctx.ellipse(SIZE / 2, SIZE / 2, 108, 64, 0, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
          ctx.fill();
          ctx.restore();
          drawDie3D(SIZE / 2 - 46, SIZE / 2 - bounce, 74, da.displayVal1 || 1, ang, 1);
          drawDie3D(SIZE / 2 + 46, SIZE / 2 - bounce * 0.85, 74, da.displayVal2 || 2, -ang, 1);
          renderMiniDice(vals[0], true);
        } else if (elap < holdEnd) {
          if (!da.rollDoneSynced) {
            da.rollDoneSynced = true;
            renderTableUI();
          }
          ctx.save();
          ctx.beginPath();
          ctx.ellipse(SIZE / 2, SIZE / 2, 108, 64, 0, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
          ctx.fill();
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 3;
          ctx.stroke();
          ctx.restore();
          drawDie3D(SIZE / 2 - 46, SIZE / 2, 74, vals[0], 0, 1);
          drawDie3D(SIZE / 2 + 46, SIZE / 2, 74, vals[1], 0, 1);
        } else if (elap < holdEnd + da.settleDur) {
          const p = (elap - holdEnd) / da.settleDur;
          const ease = 1 - Math.pow(1 - p, 3);
          const sz = 74 + (40 - 74) * ease;
          const x1 = (SIZE / 2 - 46) + ((SIZE - 82) - (SIZE / 2 - 46)) * ease;
          const x2 = (SIZE / 2 + 46) + ((SIZE - 36) - (SIZE / 2 + 46)) * ease;
          const cy = SIZE / 2 + (40 - SIZE / 2) * ease;
          drawDie3D(x1, cy, sz, vals[0], 0, 1);
          drawDie3D(x2, cy, sz, vals[1], 0, 1);
        } else {
          state.diceAnim = null;
          renderTableUI();
        }
      } else if (tbl.phase === 'playing' && tbl.diceValue > 0) {
        const dv = Array.isArray(tbl.diceValues) && tbl.diceValues.length === 2 ? tbl.diceValues : [tbl.diceValue, null];
        if (dv[1] !== null) {
          drawDie3D(SIZE - 82, 40, 40, dv[0], 0, 0.96);
          drawDie3D(SIZE - 36, 40, 40, dv[1], 0, 0.96);
        } else {
          drawDie3D(SIZE - 44, 44, 48, dv[0], 0, 0.96);
        }
      }

      if (tbl.phase === 'finished' && tbl.winnerSeatIndex !== null && tbl.winnerSeatIndex !== undefined) {
        const w = tbl.seats?.[tbl.winnerSeatIndex];
        if (w) {
          ctx.save();
          ctx.fillStyle = 'rgba(15, 23, 42, 0.68)';
          ctx.fillRect(0, 0, SIZE, SIZE);
          ctx.fillStyle = 'rgba(30, 41, 59, 0.94)';
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.roundRect(SIZE / 2 - 205, SIZE / 2 - 74, 410, 148, 18);
          ctx.fill();
          ctx.stroke();
          ctx.textAlign = 'center';
          ctx.font = '900 18px "Be Vietnam Pro", sans-serif';
          ctx.fillStyle = '#fde047';
          ctx.fillText('🏆 NGƯỜI CHIẾN THẮNG', SIZE / 2, SIZE / 2 - 32);
          ctx.font = '900 26px "Be Vietnam Pro", sans-serif';
          ctx.fillStyle = '#ffffff';
          ctx.fillText(String(w.playerName || 'Người chơi'), SIZE / 2, SIZE / 2 + 6);
          ctx.font = '700 14px "Be Vietnam Pro", sans-serif';
          ctx.fillStyle = '#4ade80';
          const potVal = Number(tbl.pot || 0);
          const sub = potVal > 0 ? `${w.pet?.name || 'Pet'} · +${formatNumber(potVal)} Xu!` : `${w.pet?.name || 'Pet'} về đích đầu tiên!`;
          ctx.fillText(sub, SIZE / 2, SIZE / 2 + 40);
          ctx.restore();
        }
      }
    }

    ctx.restore();
    state.rafId = requestAnimationFrame(drawBoard);
  }

  function handleCanvasClick(evt) {
    const tbl = state.table;
    if (!tbl || tbl.phase !== 'playing' || !tbl.canMove) return;
    const myId = String(bridge()?.getTelegramId?.() || '');
    const mySeat = tbl.seats.find((s) => String(s.playerId || '') === myId);
    if (!mySeat || tbl.turnIndex !== mySeat.seatIndex) return;

    const rect = el.canvas.getBoundingClientRect();
    const cx = ((evt.clientX - rect.left) / rect.width) * SIZE;
    const cy = ((evt.clientY - rect.top) / rect.height) * SIZE;

    let bestPiece = null;
    let bestDist = 44;
    for (const mv of tbl.validMoves || []) {
      const pc = mySeat.pieces.find((p) => p.id === mv.pieceIndex);
      if (!pc) continue;
      const [nx, ny] = getPieceNormPos(mySeat, pc);
      const d = Math.hypot(cx - nx * SIZE, cy - (ny * SIZE - 14));
      if (d < bestDist) {
        bestDist = d;
        bestPiece = pc.id;
      }
    }
    let choiceBar = document.getElementById('canguaDiceChoiceBar');
    if (!choiceBar && el.turnText?.parentElement) {
      choiceBar = document.createElement('div');
      choiceBar.id = 'canguaDiceChoiceBar';
      choiceBar.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;justify-content:center;margin-top:6px;';
      choiceBar.hidden = true;
      el.turnText.parentElement.appendChild(choiceBar);
    }
    if (choiceBar) {
      choiceBar.hidden = true;
      choiceBar.innerHTML = '';
    }

    if (bestPiece !== null) {
      const pieceMoves = (tbl.validMoves || []).filter((m) => m.pieceIndex === bestPiece);
      if (pieceMoves.length <= 1) {
        state.boundSocket?.emit('cangua:move', { pieceIndex: bestPiece, moveId: pieceMoves[0]?.moveId });
      } else if (choiceBar) {
        choiceBar.hidden = false;
        choiceBar.innerHTML = pieceMoves.map((m) =>
          `<button type="button" class="bc-mini-btn" data-cg-move-id="${escapeHtml(m.moveId)}">${escapeHtml(m.label || 'Đi')}</button>`
        ).join('');
        choiceBar.querySelectorAll('[data-cg-move-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            choiceBar.hidden = true;
            state.boundSocket?.emit('cangua:move', { pieceIndex: bestPiece, moveId: btn.dataset.cgMoveId });
          });
        });
      }
    }
  }

  function bindSocket() {
    const sock = bridge()?.getSocket?.();
    if (!sock || state.boundSocket === sock) return;
    state.boundSocket = sock;

    sock.on('cangua:lobby', (list) => {
      state.lobby = Array.isArray(list) ? list : [];
      if (!state.table) renderLobby();
    });
    sock.on('cangua:tableState', (tbl) => {
      const prevSig = state.lastDiceSig;
      state.table = tbl;
      if (tbl && tbl.phase === 'playing' && tbl.diceValue > 0 && tbl.canMove) {
        const dv = Array.isArray(tbl.diceValues) && tbl.diceValues.length === 2 ? tbl.diceValues : [tbl.diceValue, tbl.diceValue];
        const sig = `${tbl.rollSeq || 0}_${tbl.turnIndex}_${dv.join('+')}`;
        if (sig !== prevSig) {
          state.lastDiceSig = sig;
          state.diceAnim = {
            targetVal: tbl.diceValue,
            targetVals: dv,
            startMs: performance.now(),
            rollDur: 1500,
            holdDur: 2000,
            settleDur: 350,
            lastSwapMs: 0,
            displayVal1: (dv[0] % 6) + 1,
            displayVal2: (dv[1] % 6) + 1,
            rollDoneSynced: false,
          };
        }
      } else if (!tbl || tbl.diceValue === 0) {
        state.lastDiceSig = '';
      }
      renderTableUI();
    });
    sock.on('cangua:chatMessage', (msg) => {
      if (!state.table || !msg) return;
      state.table.chatMessages = state.table.chatMessages || [];
      state.table.chatMessages.push(msg);
      if (state.table.chatMessages.length > 40) state.table.chatMessages.shift();
      renderChat(state.table.chatMessages);
    });
    sock.on('cangua:action', (act) => {
      if (!act || !state.table) return;
      if (act.type === 'no_move' || act.type === 'triple_six') {
        const dv = Array.isArray(act.diceValues) && act.diceValues.length === 2 ? act.diceValues : [act.dice || 1, act.dice || 1];
        state.diceAnim = {
          targetVal: act.dice || 1,
          targetVals: dv,
          startMs: performance.now(),
          rollDur: 1500,
          holdDur: 2000,
          settleDur: 350,
          lastSwapMs: 0,
          displayVal1: (dv[0] % 6) + 1,
          displayVal2: (dv[1] % 6) + 1,
          rollDoneSynced: false,
        };
        return;
      }
      if (act.type === 'move' || act.type === 'kick') {
        const path = [];
        const startOuter = START_INDEX[act.color];
        if (act.fromSteps < 0 && act.targetState === 'ring') {
          path.push(YARD_SLOTS[act.color][act.pieceIndex % 4]);
          path.push(OUTER_RING[startOuter]);
        } else if (act.fromSteps >= 0 && act.targetState === 'ring') {
          for (let st = act.fromSteps; st <= act.targetSteps; st++) {
            path.push(OUTER_RING[(startOuter + st) % 64]);
          }
        } else if (act.targetState === 'home') {
          if (act.fromSteps >= 0 && act.fromSteps < 64) {
            path.push(OUTER_RING[(startOuter + act.fromSteps) % 64]);
            for (let sl = 0; sl <= act.targetHomeSlot; sl++) {
              path.push(HOME_LANES[act.color][sl]);
            }
          } else {
            path.push(HOME_LANES[act.color][Math.max(0, act.fromHomeSlot)]);
            path.push(HOME_LANES[act.color][act.targetHomeSlot]);
          }
        }
        if (path.length >= 2) {
          state.activeAnim = {
            seatIndex: act.seatIndex,
            pieceIndex: act.pieceIndex,
            pathCoords: path,
            startMs: performance.now(),
            stepMs: 135,
            isKick: act.type === 'kick',
          };
        }
        if (act.type === 'kick' && act.victim) {
          const [vx, vy] = OUTER_RING[act.victim.outerTile];
          state.victimAnim = {
            seatIndex: act.victim.seatIndex,
            pieceIndex: act.victim.pieceIndex,
            pet: act.victim.pet,
            x: vx,
            y: vy,
            untilMs: performance.now() + 750,
          };
        }
      }
    });
  }

  // UI Events
  el.createBtn?.addEventListener('click', () => {
    bindSocket();
    state.boundSocket?.emit('cangua:createTable', {
      mode: el.modeSelect?.value || 'classic',
      bet: Number(el.betInput?.value) || 0,
    });
  });
  el.tableList?.addEventListener('click', (evt) => {
    const joinBtn = evt.target.closest('[data-cg-join]');
    const watchBtn = evt.target.closest('[data-cg-watch]');
    bindSocket();
    if (joinBtn) {
      state.boundSocket?.emit('cangua:joinTable', { tableId: joinBtn.dataset.cgJoin });
    } else if (watchBtn) {
      state.boundSocket?.emit('cangua:spectate', { tableId: watchBtn.dataset.cgWatch });
    }
  });
  el.leaveBtn?.addEventListener('click', () => {
    state.boundSocket?.emit('cangua:leave');
    state.table = null;
    renderTableUI();
  });
  el.addBotBtn?.addEventListener('click', () => state.boundSocket?.emit('cangua:addBot'));
  el.removeBotBtn?.addEventListener('click', () => state.boundSocket?.emit('cangua:removeBot'));
  el.readyBtn?.addEventListener('click', () => state.boundSocket?.emit('cangua:ready'));
  el.startBtn?.addEventListener('click', () => state.boundSocket?.emit('cangua:start'));
  el.rollBtn?.addEventListener('click', () => state.boundSocket?.emit('cangua:roll'));
  el.canvas?.addEventListener('click', handleCanvasClick);
  el.chatForm?.addEventListener('submit', (evt) => {
    evt.preventDefault();
    const txt = (el.chatInput?.value || '').trim();
    if (!txt) return;
    state.boundSocket?.emit('cangua:chat', { text: txt });
    el.chatInput.value = '';
  });

  // Listen to tab switching (caro-game.js toggles hidden on #canguaGameView)
  const observer = new MutationObserver(() => {
    const active = !el.view.hidden;
    if (active === state.isTabActive) return;
    state.isTabActive = active;
    if (active) {
      bindSocket();
      state.boundSocket?.emit('cangua:joinLobby');
      if (!state.rafId) state.rafId = requestAnimationFrame(drawBoard);
    } else if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
  });
  observer.observe(el.view, { attributes: true, attributeFilter: ['hidden'] });
})();
