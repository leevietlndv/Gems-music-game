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
    lobbyCountBadge: document.getElementById('tlLobbyCountBadge'),
    lobbyView: document.getElementById('tlLobbyView'),
    tableView: document.getElementById('tlTableView'),
    createOpenBtn: document.getElementById('tlCreateOpenBtn'),
    tableList: document.getElementById('tlTableList'),
    roundBadge: document.getElementById('tlRoundBadge'),
    turnTimer: document.getElementById('tlTurnTimer'),
    leaveBtn: document.getElementById('tlLeaveBtn'),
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
    waitingActions: document.getElementById('tlWaitingActions'),
    hostBetRow: document.getElementById('tlHostBetRow'),
    inlineBetInput: document.getElementById('tlInlineBetInput'),
    updateBetBtn: document.getElementById('tlUpdateBetBtn'),
    startBtn: document.getElementById('tlStartBtn'),
    readyBtn: document.getElementById('tlReadyBtn'),
    spectatorActions: document.getElementById('tlSpectatorActions'),
    spectatorJoinBtn: document.getElementById('tlSpectatorJoinBtn'),
    leaveWatchBtn: document.getElementById('tlLeaveWatchBtn'),
    spectatorsBox: document.getElementById('tlSpectatorsBox'),
    spectatorsList: document.getElementById('tlSpectatorsList'),
    chatMessages: document.getElementById('tlChatMessages'),
    chatInput: document.getElementById('tlChatInput'),
    chatSendBtn: document.getElementById('tlChatSendBtn'),
    createModal: document.getElementById('tlCreateModal'),
    createCloseBtn: document.getElementById('tlCreateCloseBtn'),
    createCancelBtn: document.getElementById('tlCreateCancelBtn'),
    createBetLabel: document.getElementById('tlCreateBetLabel'),
    createBetInput: document.getElementById('tlCreateBetInput'),
    createErrorBox: document.getElementById('tlCreateErrorBox'),
    createSubmitBtn: document.getElementById('tlCreateSubmitBtn'),
    toastBox: document.getElementById('bcToastBox'),
  };

  if (!el.view || !el.myHandWrap || !el.tableCards) return;

  const state = {
    isActiveTab: false,
    myBalance: 2000,
    lobbyTables: [],
    table: null,
    hand: [],
    selected: new Set(),
    sortMode: 'asc',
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
    const table = state.table;
    if (!table || table.phase !== 'playing' || !table.turnEndsAt) {
      el.turnTimer.hidden = true;
      el.turnTimer.classList.remove('is-warning', 'is-urgent');
      return;
    }
    const serverNow = Date.now() + state.serverOffsetMs;
    const sec = Math.max(0, Math.ceil((Number(table.turnEndsAt) - serverNow) / 1000));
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
    if (state.isActiveTab && state.table?.phase === 'playing' && state.table?.turnEndsAt && !document.hidden) {
      state.timerInterval = setInterval(updateTurnTimer, 250);
    }
  }

  function getOrderedHand() {
    const base = Rules.sortCards(state.hand);
    if (state.sortMode !== 'group') return base;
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

  function renderLobby() {
    const tables = Array.isArray(state.lobbyTables) ? state.lobbyTables : [];
    const openCount = tables.filter((t) => t.playerCount < (t.maxPlayers || 4)).length;
    if (el.lobbyCountBadge) {
      if (openCount > 0) {
        el.lobbyCountBadge.textContent = openCount > 9 ? '9+' : String(openCount);
        el.lobbyCountBadge.hidden = false;
      } else {
        el.lobbyCountBadge.hidden = true;
      }
    }

    if (!el.tableList) return;
    if (!tables.length) {
      el.tableList.innerHTML =
        '<div class="bc-muted">Chưa có bàn Tiến Lên nào. Hãy bấm <strong>➕ Tạo bàn</strong> để mở sòng!</div>';
      return;
    }

    const myId = bridge()?.getTelegramId?.() || null;
    el.tableList.innerHTML = tables
      .map((t) => {
        const isFull = t.playerCount >= (t.maxPlayers || 4);
        const isMine = myId && Array.isArray(t.players) && t.players.some((p) => p.telegramId === myId);
        const isPlaying = t.phase === 'playing';
        const statusText = isPlaying
          ? `Đang đánh (${t.playerCount}/${t.maxPlayers || 4})`
          : isFull
            ? `Đủ ${t.playerCount}/${t.maxPlayers || 4}`
            : `Đang chờ (${t.playerCount}/${t.maxPlayers || 4})`;
        const specText = t.spectatorCount > 0 ? ` · 👁️ ${t.spectatorCount}` : '';
        const betText = t.betAmount > 0 ? `💰 ${formatNumber(t.betAmount)} Xu` : '🆓 0 Xu (Vui)';

        const joinBtn = isMine
          ? `<button type="button" class="bc-debt-row-btn" data-tl-join="${escapeHtml(t.id)}">Vào lại</button>`
          : !isFull && !isPlaying
            ? `<button type="button" class="bc-debt-row-btn" data-tl-join="${escapeHtml(t.id)}">Tham gia</button>`
            : '';
        const watchBtn = !isMine
          ? `<button type="button" class="bc-mini-btn caro-watch-btn" data-tl-watch="${escapeHtml(t.id)}">👁️ Xem</button>`
          : '';

        return (
          `<div class="caro-table-item">` +
          `<div class="caro-table-meta">` +
          `<div class="caro-table-title">🃏 Bàn của ${escapeHtml(t.hostName)}</div>` +
          `<div class="caro-table-sub">${betText} · ${statusText}${specText}</div>` +
          `</div>` +
          `<div class="caro-lobby-actions">${watchBtn}${joinBtn}</div>` +
          `</div>`
        );
      })
      .join('');
  }

  function renderOpponents(table, myId) {
    if (!el.opponentsRow) return;
    const players = Array.isArray(table?.players) ? table.players : [];
    const others = players.filter((p) => p.telegramId !== myId);
    if (!others.length) {
      el.opponentsRow.innerHTML =
        '<div class="bc-muted" style="grid-column:1/-1;text-align:center;">Đang chờ người chơi khác tham gia (cần 2–4 người)...</div>';
      return;
    }

    el.opponentsRow.innerHTML = others
      .map((p) => {
        const isPlaying = table.phase === 'playing';
        const isTurn = isPlaying && table.turnTelegramId === p.telegramId;
        const isWaiting = isPlaying && table.turnTelegramId !== p.telegramId;
        const passed = isPlaying && p.passed;
        const hostTag = p.isHost ? ' 👑' : '';
        let stateText = `💰 ${formatNumber(p.balance)}`;
        if (p.finishRank) {
          stateText = `🏆 Hạng #${p.finishRank}`;
        } else if (passed) {
          stateText = '⏭ Bỏ lượt';
        } else if (isTurn) {
          stateText = '⚡ Đang đánh';
        }
        const petAnim =
          p.finishRank === 1
            ? 'happy'
            : table.phase === 'finished' && p.finishRank && p.finishRank === players.length
              ? 'sad'
              : 'idle';
        const petHtml = p.petSpriteUrl
          ? `<span class="gems-pet-mini" data-rows="${Number(p.petSpriteRows) || 6}" data-anim="${petAnim}" style="background-image:url('${escapeHtml(p.petSpriteUrl)}')" title="Pet đồng hành"></span>`
          : '';
        return (
          `<div class="tl-opp-card${isTurn ? ' is-turn' : ''}${isWaiting ? ' is-waiting' : ''}${passed ? ' is-passed' : ''}">` +
          `<div class="tl-opp-top">` +
          `<img class="tl-opp-avatar" src="${escapeHtml(safeAvatarUrl(p.avatarUrl))}" alt="" loading="lazy" />` +
          `<div class="tl-opp-name">${escapeHtml(p.name)}${hostTag}</div>` +
          petHtml +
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

  function renderResultBox(table) {
    if (!el.resultBox) return;
    const res = table?.lastResult;
    if (!res || table.phase === 'playing') {
      el.resultBox.hidden = true;
      el.resultBox.innerHTML = '';
      return;
    }

    const rankings = Array.isArray(res.rankings) ? res.rankings : [];
    const totalRanks = rankings.length;
    const rows = rankings.map((r) => {
      const net = Number(r.netEscrow || 0);
      const sign = net >= 0 ? '+' : '';
      let label = `#${r.rank}`;
      if (r.rank === 1) label = '🥇 Nhất';
      else if (totalRanks >= 2 && r.rank === totalRanks) label = '💀 Bét';
      else if (r.rank === 2) label = '🥈 Nhì';
      else if (r.rank === 3) label = '🥉 Ba';
      return `<div class="bc-podium-row"><span>${label}: ${escapeHtml(r.name)}</span><span>${sign}${formatNumber(net)} Xu</span></div>`;
    });

    const instantCardsHtml =
      res.winType === 'instant' && Array.isArray(res.instantCards) && res.instantCards.length
        ? `<div class="tl-instant-cards">${res.instantCards.map((c) => renderCardHtml(c, { isTable: true })).join('')}</div>`
        : '';

    const notes = Array.isArray(res.penaltyNotes) && res.penaltyNotes.length
      ? `<div class="tl-result-penalties">${res.penaltyNotes.map((n) => `<div>${escapeHtml(n)}</div>`).join('')}</div>`
      : '';

    const title = res.winType === 'instant'
      ? `🌟 Kết quả Ván #${res.roundNumber} · TỚI TRẮNG (${escapeHtml(res.instantLabel || '')})`
      : `🏆 Kết quả Ván #${res.roundNumber}`;

    el.resultBox.innerHTML =
      `<div class="bc-podium-title">${title}</div>` +
      instantCardsHtml +
      `<div class="bc-podium-list">${rows.join('')}</div>` +
      notes;
    el.resultBox.hidden = false;
  }

  function renderSpectators(table) {
    const specs = Array.isArray(table?.spectators) ? table.spectators : [];
    const labelEl = el.spectatorsBox?.querySelector('.caro-spectators-label');
    if (labelEl) labelEl.textContent = `👁️ Khán giả (${specs.length}):`;
    if (el.spectatorsList) {
      el.spectatorsList.textContent = specs.length
        ? specs.map((s) => s.name).join(', ')
        : 'Chưa có khán giả';
    }
  }

  function renderChatMessages(table) {
    if (!el.chatMessages) return;
    const msgs = Array.isArray(table?.messages) ? table.messages : [];
    if (!msgs.length) {
      el.chatMessages.innerHTML = '<div class="bc-muted">💬 Chat nhanh với người chơi &amp; khán giả trong bàn...</div>';
      return;
    }
    el.chatMessages.innerHTML = msgs
      .slice(-40)
      .map((m) => {
        const badge = m.role === 'player'
          ? '<span class="caro-chat-role">🃏</span>'
          : '<span class="caro-chat-role is-spec">👁️</span>';
        return `<div class="caro-chat-msg">${badge}<strong>${escapeHtml(m.senderName)}:</strong> ${escapeHtml(m.text)}</div>`;
      })
      .join('');
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
  }

  function updatePlayActionButtons(table, myPlayer, isMyTurn) {
    if (!el.playBtn || !el.passBtn) return;
    if (!isMyTurn || !myPlayer) {
      el.playBtn.disabled = true;
      el.passBtn.disabled = true;
      return;
    }
    const selectedArr = Array.from(state.selected);
    const check = selectedArr.length > 0 ? Rules.canBeat(selectedArr, table.tableCards || []) : { ok: false };
    el.playBtn.disabled = !check.ok;
    el.passBtn.disabled = !Array.isArray(table.tableCards) || table.tableCards.length === 0;
  }

  function renderTable() {
    const table = state.table;
    if (!table) return;

    const b = bridge();
    const myId = b?.getTelegramId?.() || null;
    const players = Array.isArray(table.players) ? table.players : [];
    const myPlayer = myId ? players.find((p) => p.telegramId === myId) || null : null;
    const isSpectator = !myPlayer;
    const isHost = Boolean(myId && table.hostTelegramId === myId);
    const isAdminOrOwner = b?.isAdmin?.() === true || b?.isOwner?.() === true;
    const isPlaying = table.phase === 'playing';
    const isMyTurn = Boolean(isPlaying && myPlayer && table.turnTelegramId === myId);

    if (el.roundBadge) {
      const betText = table.betAmount > 0 ? `Cược ${formatNumber(table.betAmount)} Xu` : 'Chơi vui 0 Xu';
      el.roundBadge.textContent = table.roundNumber > 0 ? `Ván #${table.roundNumber} · ${betText}` : `Chưa bắt đầu · ${betText}`;
    }

    if (el.leaveBtn) {
      el.leaveBtn.hidden = isSpectator || (isPlaying && state.hand.length > 0);
    }

    renderOpponents(table, myId);

    if (el.tableStatus) {
      el.tableStatus.textContent = table.lastActionText || '';
    }
    if (el.tableCards) {
      const top = Array.isArray(table.tableCards) ? table.tableCards : [];
      if (top.length > 0) {
        el.tableCards.innerHTML = top.map((id) => renderCardHtml(id, { isTable: true })).join('');
      } else if (table.phase === 'finished' && table.lastResult?.winType === 'instant') {
        el.tableCards.innerHTML = '<span class="bc-muted" style="color:rgba(255,255,255,0.9);">🌟 Ván kết thúc bằng Tới trắng — xem bộ bài bên dưới!</span>';
      } else {
        el.tableCards.innerHTML = '<span class="bc-muted" style="color:rgba(255,255,255,0.75);">Chưa có bài trên bàn</span>';
      }
    }
    if (el.chopPill) {
      const chopAmt = Number(table.pendingChopPenalty || 0);
      el.chopPill.hidden = chopAmt <= 0;
      if (chopAmt > 0) {
        el.chopPill.textContent = `⚡ Đang chặt: +${formatNumber(chopAmt)} Xu`;
      }
    }

    renderResultBox(table);

    const showHand = Boolean(isPlaying && myPlayer && state.hand.length > 0);
    if (el.myHandSection) {
      el.myHandSection.hidden = !showHand;
      el.myHandSection.classList.toggle('is-my-turn', showHand && isMyTurn);
      el.myHandSection.classList.toggle('is-waiting-turn', showHand && !isMyTurn);
    }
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
    updatePlayActionButtons(table, myPlayer, isMyTurn);

    if (el.waitingActions) el.waitingActions.hidden = isSpectator || isPlaying;
    if (!isSpectator && !isPlaying) {
      if (el.hostBetRow) el.hostBetRow.hidden = !isHost;
      if (el.inlineBetInput && document.activeElement !== el.inlineBetInput) {
        el.inlineBetInput.max = String(Math.max(0, Math.floor(state.myBalance)));
        el.inlineBetInput.value = String(table.betAmount);
      }
      if (el.startBtn) {
        const canStart = isHost || isAdminOrOwner;
        const enoughPlayers = players.length >= (table.minPlayers || 2);
        const unreadyCount = players.filter((p) => !p.isHost && p.ready === false).length;
        el.startBtn.hidden = !canStart;
        el.startBtn.disabled = !enoughPlayers || unreadyCount > 0;
        el.startBtn.textContent = !enoughPlayers
          ? `🃏 Chờ ${table.minPlayers || 2} người (${players.length}/${table.minPlayers || 2})`
          : unreadyCount > 0
            ? `⏳ Chờ ${unreadyCount} khách Sẵn sàng`
            : table.roundNumber > 0
              ? '🔄 Chia ván mới'
              : '🃏 Chia bài ngay';
      }
      if (el.readyBtn) {
        const isGuest = Boolean(myPlayer && !isHost);
        el.readyBtn.hidden = !isGuest;
        if (isGuest) {
          const isReady = myPlayer.ready !== false;
          el.readyBtn.textContent = isReady ? '✓ Đã sẵn sàng' : '✓ Sẵn sàng';
          el.readyBtn.title = isReady ? 'Bạn đã sẵn sàng (bấm để hủy)' : 'Bấm để xác nhận sẵn sàng';
        }
      }
    }

    if (el.spectatorActions) el.spectatorActions.hidden = !isSpectator;
    if (isSpectator && el.spectatorJoinBtn) {
      const hasOpenSeat = !isPlaying && players.length < (table.maxPlayers || 4);
      el.spectatorJoinBtn.hidden = !hasOpenSeat;
    }

    renderSpectators(table);
    renderChatMessages(table);
    syncTimerLoop();
  }

  function renderAll() {
    renderLobby();
    const inTable = Boolean(state.table);
    if (el.lobbyView) el.lobbyView.hidden = inTable;
    if (el.tableView) el.tableView.hidden = !inTable;
    if (inTable) {
      renderTable();
    } else {
      syncTimerLoop();
    }
  }

  function openCreateModal() {
    if (!el.createModal) return;
    const maxBet = Math.max(0, Math.floor(state.myBalance));
    if (el.createBetLabel) {
      el.createBetLabel.textContent = `Mức cược mỗi ván (0 Xu hoặc 10 – ${formatNumber(maxBet)} Xu):`;
    }
    if (el.createBetInput) {
      el.createBetInput.max = String(maxBet);
      el.createBetInput.value = String(Math.min(maxBet, 100));
    }
    if (el.createErrorBox) {
      el.createErrorBox.hidden = true;
      el.createErrorBox.textContent = '';
    }
    el.createModal.hidden = false;
  }

  function closeCreateModal() {
    if (el.createModal) el.createModal.hidden = true;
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

    sock.on('tienlen:lobby', (payload) => {
      state.lobbyTables = Array.isArray(payload?.tables) ? payload.tables : [];
      renderAll();
    });

    sock.on('tienlen:tableState', (table) => {
      state.table = table || null;
      if (table && Number.isFinite(Number(table.serverNow))) {
        state.serverOffsetMs = Number(table.serverNow) - Date.now();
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

    sock.on('tienlen:chatMessage', (msg) => {
      if (!msg || !state.table) return;
      if (!Array.isArray(state.table.messages)) state.table.messages = [];
      state.table.messages.push(msg);
      if (state.table.messages.length > 50) state.table.messages.shift();
      renderChatMessages(state.table);
    });

    sock.on('tienlen:toast', (payload) => {
      if (state.isActiveTab && payload?.message) {
        showToast(payload.message, payload.type || 'info');
      }
    });

    sock.on('baucua:gameEnabledChanged', (payload) => {
      if (payload?.enabled === false) {
        closeCreateModal();
        state.table = null;
        state.hand = [];
        state.selected.clear();
        renderAll();
      }
    });
  }

  function sendTableChat() {
    const text = String(el.chatInput?.value || '').trim();
    if (!text) return;
    const sock = bridge()?.getSocket?.();
    if (!sock?.connected) return;
    sock.emit('tienlen:sendChat', { text });
    if (el.chatInput) el.chatInput.value = '';
  }

  function wireUIEvents() {
    el.createOpenBtn?.addEventListener('click', openCreateModal);
    el.createCloseBtn?.addEventListener('click', closeCreateModal);
    el.createCancelBtn?.addEventListener('click', closeCreateModal);
    el.createModal?.addEventListener('click', (evt) => {
      if (evt.target === el.createModal) closeCreateModal();
    });
    el.createModal?.querySelectorAll('[data-tl-bet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!el.createBetInput) return;
        const maxBet = Math.max(0, Math.floor(state.myBalance));
        const preset = Number(btn.getAttribute('data-tl-bet') || 0);
        el.createBetInput.value = String(Math.min(maxBet, preset));
      });
    });

    el.createSubmitBtn?.addEventListener('click', () => {
      const betAmount = Math.floor(Number(el.createBetInput?.value || 0));
      const maxBet = Math.max(0, Math.floor(state.myBalance));
      if (!Number.isFinite(betAmount) || (betAmount !== 0 && betAmount < 10) || betAmount > maxBet) {
        if (el.createErrorBox) {
          el.createErrorBox.textContent = `Mức cược phải là 0 Xu hoặc từ 10 đến ${formatNumber(maxBet)} Xu.`;
          el.createErrorBox.hidden = false;
        }
        return;
      }
      bridge()?.getSocket?.()?.emit('tienlen:createTable', { betAmount });
      closeCreateModal();
    });

    el.tableList?.addEventListener('click', (evt) => {
      const joinBtn = evt.target.closest('[data-tl-join]');
      if (joinBtn && !joinBtn.disabled) {
        const tableId = joinBtn.getAttribute('data-tl-join');
        if (tableId) bridge()?.getSocket?.()?.emit('tienlen:joinTable', { tableId });
        return;
      }
      const watchBtn = evt.target.closest('[data-tl-watch]');
      if (watchBtn) {
        const tableId = watchBtn.getAttribute('data-tl-watch');
        if (tableId) bridge()?.getSocket?.()?.emit('tienlen:watchTable', { tableId });
      }
    });

    el.leaveBtn?.addEventListener('click', () => bridge()?.getSocket?.()?.emit('tienlen:leaveTable'));
    el.leaveWatchBtn?.addEventListener('click', () => bridge()?.getSocket?.()?.emit('tienlen:leaveWatch'));
    el.spectatorJoinBtn?.addEventListener('click', () => {
      if (state.table?.id) {
        bridge()?.getSocket?.()?.emit('tienlen:joinTable', { tableId: state.table.id });
      }
    });
    el.updateBetBtn?.addEventListener('click', () => {
      const betAmount = Math.floor(Number(el.inlineBetInput?.value || 0));
      bridge()?.getSocket?.()?.emit('tienlen:updateBet', { betAmount });
    });
    el.startBtn?.addEventListener('click', () => bridge()?.getSocket?.()?.emit('tienlen:startMatch'));
    el.readyBtn?.addEventListener('click', () => bridge()?.getSocket?.()?.emit('tienlen:toggleReady'));

    el.myHandWrap?.addEventListener('click', (evt) => {
      const btn = evt.target.closest('[data-card-id]');
      if (!btn) return;
      const cardId = btn.getAttribute('data-card-id');
      if (!cardId) return;
      if (state.selected.has(cardId)) state.selected.delete(cardId);
      else state.selected.add(cardId);
      btn.classList.toggle('is-selected', state.selected.has(cardId));
      btn.setAttribute('aria-pressed', state.selected.has(cardId) ? 'true' : 'false');

      const myId = bridge()?.getTelegramId?.() || null;
      const myPlayer = myId ? (state.table?.players || []).find((p) => p.telegramId === myId) : null;
      const isMyTurn = Boolean(state.table?.phase === 'playing' && myPlayer && state.table?.turnTelegramId === myId);
      updatePlayActionButtons(state.table, myPlayer, isMyTurn);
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
      if (cards.length) bridge()?.getSocket?.()?.emit('tienlen:playCards', { cards });
    });
    el.passBtn?.addEventListener('click', () => bridge()?.getSocket?.()?.emit('tienlen:pass'));

    el.chatSendBtn?.addEventListener('click', sendTableChat);
    el.chatInput?.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter') {
        evt.preventDefault();
        sendTableChat();
      }
    });

    document.addEventListener('visibilitychange', syncTimerLoop);

    window.addEventListener('gems-subgame-tab-changed', (evt) => {
      state.isActiveTab = evt?.detail?.tab === 'tienlen';
      if (state.isActiveTab) {
        const sock = bridge()?.getSocket?.();
        if (sock?.connected && bridge()?.isAuthenticated?.()) {
          sock.emit('tienlen:getLobby');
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
        bridge()?.getSocket?.()?.emit('tienlen:getLobby');
      }
      renderAll();
    });
  }

  wireUIEvents();
  bindSocketEvents();
  renderAll();
})();
