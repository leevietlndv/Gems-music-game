(() => {
  'use strict';

  const Rules = window.TienLenRules;
  if (!Rules) return;

  const DEFAULT_AVATAR =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="20" fill="#334155"/><text x="20" y="25" text-anchor="middle" font-size="18" fill="#f8fafc">🃏</text></svg>'
    );

  const el = {
    view: document.getElementById('tienLenGameView'),
    roundBadge: document.getElementById('tlRoundBadge'),
    turnTimer: document.getElementById('tlTurnTimer'),
    opponentsRow: document.getElementById('tlOpponentsRow'),
    tableStatus: document.getElementById('tlTableStatus'),
    tableCards: document.getElementById('tlTableCards'),
    chopPill: document.getElementById('tlChopPill'),
    resultBox: document.getElementById('tlResultBox'),
    myHandSection: document.getElementById('tlMyHandSection'),
    myTurnLabel: document.getElementById('tlMyTurnLabel'),
    sortBtn: document.getElementById('tlSortBtn'),
    clearSelectBtn: document.getElementById('tlClearSelectBtn'),
    myHandWrap: document.getElementById('tlMyHandWrap'),
    passBtn: document.getElementById('tlPassBtn'),
    playBtn: document.getElementById('tlPlayBtn'),
    joinBtn: document.getElementById('tlJoinBtn'),
    startBtn: document.getElementById('tlStartBtn'),
    leaveBtn: document.getElementById('tlLeaveBtn'),
    toastBox: document.getElementById('bcToastBox'),
  };

  if (!el.view || !el.myHandWrap || !el.tableCards) return;

  const state = {
    isActiveTab: false,
    myBalance: 2000,
    room: null,
    hand: [],
    selected: new Set(),
    sortMode: 'asc', // 'asc' | 'group'
    serverOffsetMs: 0,
    boundSocket: null,
    timerInterval: null,
    toastTimer: null,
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

  function safeAvatarUrl(url) {
    const str = String(url || '').trim();
    if (str.startsWith('https://') || str.startsWith('http://') || str.startsWith('/')) {
      return str;
    }
    return DEFAULT_AVATAR;
  }

  function formatNumber(n) {
    const val = Number(n);
    return Number.isFinite(val) ? val.toLocaleString('vi-VN') : '0';
  }

  function showToast(message, type = 'info') {
    if (!el.toastBox) return;
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    el.toastBox.textContent = String(message || '');
    el.toastBox.classList.remove('is-error', 'is-success');
    if (type === 'error') el.toastBox.classList.add('is-error');
    if (type === 'success') el.toastBox.classList.add('is-success');
    el.toastBox.hidden = false;
    state.toastTimer = setTimeout(() => {
      if (el.toastBox) el.toastBox.hidden = true;
    }, 3600);
  }

  function renderCardHtml(cardId, { isTable = false, isSelected = false } = {}) {
    const card = Rules.parseCard(cardId);
    if (!card) return '';
    const redCls = card.isRed ? ' is-red' : '';
    const tableCls = isTable ? ' is-table' : '';
    const selCls = isSelected ? ' is-selected' : '';
    const tag = isTable ? 'div' : 'button';
    const typeAttr = isTable ? '' : ' type="button"';
    const dataAttr = isTable ? '' : ` data-card-id="${escapeHtml(card.id)}"`;
    const pressedAttr = isTable ? '' : ` aria-pressed="${isSelected ? 'true' : 'false'}"`;
    return (
      `<${tag}${typeAttr} class="tl-card${redCls}${tableCls}${selCls}"${dataAttr}${pressedAttr}>` +
      `<span class="tl-card-corner"><span>${escapeHtml(card.rankLabel)}</span><span>${card.suitSymbol}</span></span>` +
      `<span class="tl-card-center" aria-hidden="true">${card.suitSymbol}</span>` +
      `</${tag}>`
    );
  }

  function updateTurnTimer() {
    if (!el.turnTimer) return;
    const room = state.room;
    if (!room || room.phase !== 'playing' || !room.turnEndsAt) {
      el.turnTimer.hidden = true;
      el.turnTimer.classList.remove('is-warning', 'is-urgent');
      return;
    }
    const serverNow = Date.now() + state.serverOffsetMs;
    const sec = Math.max(0, Math.ceil((Number(room.turnEndsAt) - serverNow) / 1000));
    el.turnTimer.textContent = `⏱ ${sec}s`;
    el.turnTimer.classList.toggle('is-warning', sec <= 10 && sec > 5);
    el.turnTimer.classList.toggle('is-urgent', sec <= 5);
    el.turnTimer.hidden = false;
  }

  function syncTimerLoop() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
    updateTurnTimer();
    if (state.isActiveTab && state.room?.phase === 'playing' && state.room?.turnEndsAt && !document.hidden) {
      state.timerInterval = setInterval(updateTurnTimer, 250);
    }
  }

  function getOrderedHand() {
    const base = Rules.sortCards(state.hand);
    if (state.sortMode !== 'group') return base;
    // Xếp nhóm các đôi / sám / tứ quý lên trước hoặc giữ cùng rank liền kề
    const counts = new Map();
    base.forEach((id) => {
      const c = Rules.parseCard(id);
      if (c) counts.set(c.rank, (counts.get(c.rank) || 0) + 1);
    });
    return [...base].sort((a, b) => {
      const pa = Rules.parseCard(a);
      const pb = Rules.parseCard(b);
      const ca = counts.get(pa.rank) || 1;
      const cb = counts.get(pb.rank) || 1;
      if (cb !== ca) return cb - ca;
      return pa.score - pb.score;
    });
  }

  function renderOpponents(room, myId) {
    if (!el.opponentsRow) return;
    const players = Array.isArray(room?.players) ? room.players : [];
    const others = players.filter((p) => p.telegramId !== myId);
    if (!others.length) {
      el.opponentsRow.innerHTML =
        '<div class="bc-muted" style="grid-column:1/-1;text-align:center;">Chưa có đối thủ ngồi bàn (cần 2–4 người, cược 500 Xu).</div>';
      return;
    }

    el.opponentsRow.innerHTML = others
      .map((p) => {
        const isTurn = room.phase === 'playing' && room.turnTelegramId === p.telegramId;
        const passed = room.phase === 'playing' && p.passed;
        const hostTag = p.isHost ? ' 👑' : '';
        let stateText = `💰 ${formatNumber(p.balance)}`;
        if (p.finishRank) {
          stateText = `🏆 Hạng #${p.finishRank}`;
        } else if (passed) {
          stateText = '⏭ Bỏ lượt';
        } else if (isTurn) {
          stateText = '⚡ Đang đánh';
        }
        return (
          `<div class="tl-opp-card${isTurn ? ' is-turn' : ''}${passed ? ' is-passed' : ''}">` +
          `<div class="tl-opp-top">` +
          `<img class="tl-opp-avatar" src="${escapeHtml(safeAvatarUrl(p.avatarUrl))}" alt="" loading="lazy" />` +
          `<div class="tl-opp-name">${escapeHtml(p.name)}${hostTag}</div>` +
          `</div>` +
          `<div class="tl-opp-meta">` +
          `<span>${escapeHtml(stateText)}</span>` +
          `<span class="tl-opp-cards-badge">${Number(p.handCount || 0)} lá</span>` +
          `</div>` +
          `</div>`
        );
      })
      .join('');
  }

  function renderResultBox(room) {
    if (!el.resultBox) return;
    const res = room?.lastResult;
    if (!res || room.phase === 'playing') {
      el.resultBox.hidden = true;
      el.resultBox.innerHTML = '';
      return;
    }

    const medals = ['🥇 Nhất', '🥈 Nhì', '🥉 Ba', '💀 Bét'];
    const rows = (res.rankings || []).map((r) => {
      const net = Number(r.netEscrow || 0);
      const sign = net >= 0 ? '+' : '';
      const label = medals[r.rank - 1] || `#${r.rank}`;
      return `<div class="bc-podium-row"><span>${label}: ${escapeHtml(r.name)}</span><span>${sign}${formatNumber(net)} Xu</span></div>`;
    });

    const notes = Array.isArray(res.penaltyNotes) && res.penaltyNotes.length
      ? `<div class="tl-result-penalties">${res.penaltyNotes.map((n) => `<div>${escapeHtml(n)}</div>`).join('')}</div>`
      : '';

    const title = res.winType === 'instant'
      ? `🌟 Kết quả Ván #${res.roundNumber} · TỚI TRẮNG (${escapeHtml(res.instantLabel || '')})`
      : `🏆 Kết quả Ván #${res.roundNumber}`;

    el.resultBox.innerHTML =
      `<div class="bc-podium-title">${title}</div>` +
      `<div class="bc-podium-list">${rows.join('')}</div>` +
      notes;
    el.resultBox.hidden = false;
  }

  function updatePlayActionButtons(room, myPlayer, isMyTurn) {
    if (!el.playBtn || !el.passBtn) return;
    if (!isMyTurn || !myPlayer) {
      el.playBtn.disabled = true;
      el.passBtn.disabled = true;
      return;
    }
    const selectedArr = Array.from(state.selected);
    const check = selectedArr.length > 0 ? Rules.canBeat(selectedArr, room.tableCards || []) : { ok: false };
    el.playBtn.disabled = !check.ok;
    el.passBtn.disabled = !Array.isArray(room.tableCards) || room.tableCards.length === 0;
  }

  function renderAll() {
    const b = bridge();
    const isAuth = b?.isAuthenticated?.() === true;
    const myId = b?.getTelegramId?.() || null;
    const room = state.room || {
      phase: 'lobby',
      roundNumber: 0,
      maxPlayers: 4,
      minPlayers: 2,
      betAmount: 500,
      players: [],
      tableCards: [],
      pendingChopPenalty: 0,
      lastActionText: 'Bấm Tham gia để ngồi bàn (cần tối thiểu 500 Xu).',
    };
    const players = Array.isArray(room.players) ? room.players : [];
    const myPlayer = myId ? players.find((p) => p.telegramId === myId) || null : null;
    const isPlaying = room.phase === 'playing';
    const isMyTurn = Boolean(isPlaying && myPlayer && room.turnTelegramId === myId);

    if (el.roundBadge) {
      el.roundBadge.textContent = isPlaying
        ? `Ván #${room.roundNumber} · ${players.length}/${room.maxPlayers || 4}`
        : `Sảnh Tiến Lên · ${players.length}/${room.maxPlayers || 4}`;
    }

    renderOpponents(room, myId);

    if (el.tableStatus) {
      el.tableStatus.textContent = room.lastActionText || '';
    }
    if (el.tableCards) {
      const top = Array.isArray(room.tableCards) ? room.tableCards : [];
      el.tableCards.innerHTML = top.length
        ? top.map((id) => renderCardHtml(id, { isTable: true })).join('')
        : '<span class="bc-muted" style="color:rgba(255,255,255,0.75);">Chưa có bài trên bàn</span>';
    }
    if (el.chopPill) {
      const chopAmt = Number(room.pendingChopPenalty || 0);
      el.chopPill.hidden = chopAmt <= 0;
      if (chopAmt > 0) {
        el.chopPill.textContent = `⚡ Đang chặt: +${formatNumber(chopAmt)} Xu`;
      }
    }

    renderResultBox(room);

    // Bài của mình
    const showHand = Boolean(isPlaying && myPlayer && state.hand.length > 0);
    if (el.myHandSection) el.myHandSection.hidden = !showHand;
    if (showHand) {
      const ordered = getOrderedHand();
      if (el.myTurnLabel) {
        el.myTurnLabel.classList.toggle('is-my-turn', isMyTurn);
        el.myTurnLabel.textContent = isMyTurn
          ? `⚡ TỚI LƯỢT BẠN! (${ordered.length} lá)`
          : `Bài của bạn (${ordered.length} lá · chờ lượt)`;
      }
      el.myHandWrap.innerHTML = ordered
        .map((id) => renderCardHtml(id, { isTable: false, isSelected: state.selected.has(id) }))
        .join('');
    }
    updatePlayActionButtons(room, myPlayer, isMyTurn);

    // Nút sảnh
    const isSeated = Boolean(myPlayer);
    const isFull = players.length >= (room.maxPlayers || 4);
    const isHostOrAdmin = Boolean(myPlayer?.isHost) || b?.isAdmin?.() === true || b?.isOwner?.() === true;
    const betMin = Number(room.betAmount || 500);
    const notEnough = isAuth && state.myBalance < betMin;

    if (el.joinBtn) {
      el.joinBtn.hidden = isSeated || isPlaying;
      el.joinBtn.disabled = !isAuth || isFull || notEnough;
      el.joinBtn.textContent = isFull
        ? `Đủ ${room.maxPlayers || 4} người`
        : notEnough
          ? `💸 Cần ${formatNumber(betMin)} Xu`
          : `✋ Tham gia (${formatNumber(betMin)} Xu)`;
    }
    if (el.leaveBtn) {
      el.leaveBtn.hidden = !isSeated || (isPlaying && state.hand.length > 0);
      el.leaveBtn.disabled = !isAuth;
    }
    if (el.startBtn) {
      const canShowStart = isAuth && !isPlaying && isHostOrAdmin;
      const enoughPlayers = players.length >= (room.minPlayers || 2);
      el.startBtn.hidden = !canShowStart;
      el.startBtn.disabled = !enoughPlayers;
      el.startBtn.textContent = !enoughPlayers
        ? `🃏 Chờ ${room.minPlayers || 2} người (${players.length}/${room.minPlayers || 2})`
        : room.roundNumber > 0
          ? '🔄 Chia ván mới'
          : '🃏 Chia bài ngay';
    }

    syncTimerLoop();
  }

  function bindSocketEvents() {
    const sock = bridge()?.getSocket?.();
    if (!sock || state.boundSocket === sock) return;
    state.boundSocket = sock;

    sock.on('baucua:wallet', (wallet) => {
      if (wallet && Number.isFinite(Number(wallet.balance))) {
        state.myBalance = Math.max(0, Number(wallet.balance));
        if (state.isActiveTab) renderAll();
      }
    });

    sock.on('tienlen:state', (room) => {
      if (!room) return;
      state.room = room;
      if (Number.isFinite(Number(room.serverNow))) {
        state.serverOffsetMs = Number(room.serverNow) - Date.now();
      }
      renderAll();
    });

    sock.on('tienlen:hand', (payload) => {
      const nextCards = Array.isArray(payload?.cards) ? payload.cards : [];
      state.hand = nextCards;
      const handSet = new Set(nextCards);
      for (const id of Array.from(state.selected)) {
        if (!handSet.has(id)) state.selected.delete(id);
      }
      renderAll();
    });

    sock.on('tienlen:toast', (payload) => {
      if (state.isActiveTab && payload?.message) {
        showToast(payload.message, payload.type || 'info');
      }
    });
  }

  function wireUIEvents() {
    el.myHandWrap?.addEventListener('click', (evt) => {
      const btn = evt.target.closest('[data-card-id]');
      if (!btn) return;
      const cardId = btn.getAttribute('data-card-id');
      if (!cardId) return;
      if (state.selected.has(cardId)) {
        state.selected.delete(cardId);
      } else {
        state.selected.add(cardId);
      }
      btn.classList.toggle('is-selected', state.selected.has(cardId));
      btn.setAttribute('aria-pressed', state.selected.has(cardId) ? 'true' : 'false');

      const myId = bridge()?.getTelegramId?.() || null;
      const myPlayer = myId ? (state.room?.players || []).find((p) => p.telegramId === myId) : null;
      const isMyTurn = Boolean(state.room?.phase === 'playing' && myPlayer && state.room?.turnTelegramId === myId);
      updatePlayActionButtons(state.room, myPlayer, isMyTurn);
    });

    el.sortBtn?.addEventListener('click', () => {
      state.sortMode = state.sortMode === 'asc' ? 'group' : 'asc';
      el.sortBtn.textContent = state.sortMode === 'group' ? '⇅ Xếp tăng dần' : '⇅ Xếp nhóm';
      renderAll();
    });

    el.clearSelectBtn?.addEventListener('click', () => {
      state.selected.clear();
      renderAll();
    });

    el.playBtn?.addEventListener('click', () => {
      const cards = Array.from(state.selected);
      if (!cards.length) return;
      bridge()?.getSocket?.()?.emit('tienlen:playCards', { cards });
    });

    el.passBtn?.addEventListener('click', () => {
      bridge()?.getSocket?.()?.emit('tienlen:pass');
    });

    el.joinBtn?.addEventListener('click', () => {
      bridge()?.getSocket?.()?.emit('tienlen:join');
    });
    el.leaveBtn?.addEventListener('click', () => {
      bridge()?.getSocket?.()?.emit('tienlen:leave');
    });
    el.startBtn?.addEventListener('click', () => {
      bridge()?.getSocket?.()?.emit('tienlen:startMatch');
    });

    document.addEventListener('visibilitychange', syncTimerLoop);

    window.addEventListener('gems-subgame-tab-changed', (evt) => {
      state.isActiveTab = evt?.detail?.tab === 'tienlen';
      if (state.isActiveTab) {
        const sock = bridge()?.getSocket?.();
        if (sock?.connected && bridge()?.isAuthenticated?.()) {
          sock.emit('tienlen:getState');
        }
        renderAll();
      } else {
        syncTimerLoop();
      }
    });

    window.addEventListener('gems-game-bridge-ready', bindSocketEvents);
    window.addEventListener('gems-game-auth-updated', (evt) => {
      bindSocketEvents();
      if (evt?.detail?.authenticated) {
        bridge()?.getSocket?.()?.emit('tienlen:getState');
      }
      renderAll();
    });
  }

  wireUIEvents();
  bindSocketEvents();
  renderAll();
})();
