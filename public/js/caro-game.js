(() => {
  'use strict';

  const el = {
    titleLabel: document.getElementById('communityChatTitleLabel'),
    tabBauCua: document.getElementById('bcTabBauCua'),
    tabCaro: document.getElementById('bcTabCaro'),
    lobbyCountBadge: document.getElementById('caroLobbyCountBadge'),
    baucuaView: document.getElementById('baucuaGameView'),
    caroView: document.getElementById('caroGameView'),
    lobbyView: document.getElementById('caroLobbyView'),
    tableView: document.getElementById('caroTableView'),
    createOpenBtn: document.getElementById('caroCreateOpenBtn'),
    tableList: document.getElementById('caroTableList'),
    roundBadge: document.getElementById('caroRoundBadge'),
    turnTimer: document.getElementById('caroTurnTimer'),
    leaveBtn: document.getElementById('caroLeaveBtn'),
    playerXCard: document.getElementById('caroPlayerXCard'),
    playerOCard: document.getElementById('caroPlayerOCard'),
    statusText: document.getElementById('caroStatusText'),
    boardGrid: document.getElementById('caroBoardGrid'),
    playingActions: document.getElementById('caroPlayingActions'),
    confirmMoveBtn: document.getElementById('caroConfirmMoveBtn'),
    surrenderBtn: document.getElementById('caroSurrenderBtn'),
    waitingActions: document.getElementById('caroWaitingActions'),
    hostBetRow: document.getElementById('caroHostBetRow'),
    inlineBetInput: document.getElementById('caroInlineBetInput'),
    updateBetBtn: document.getElementById('caroUpdateBetBtn'),
    startRoundBtn: document.getElementById('caroStartRoundBtn'),
    readyBtn: document.getElementById('caroReadyBtn'),
    createModal: document.getElementById('caroCreateModal'),
    createCloseBtn: document.getElementById('caroCreateCloseBtn'),
    createCancelBtn: document.getElementById('caroCreateCancelBtn'),
    createBetLabel: document.getElementById('caroCreateBetLabel'),
    createBetInput: document.getElementById('caroCreateBetInput'),
    createErrorBox: document.getElementById('caroCreateErrorBox'),
    createSubmitBtn: document.getElementById('caroCreateSubmitBtn'),
  };

  if (!el.tabCaro || !el.caroView || !el.boardGrid) return;

  const BOARD_SIZE = 15;
  const state = {
    activeTab: 'baucua', // 'baucua' | 'caro'
    myBalance: 2000,
    lobbyTables: [],
    table: null,
    pendingCell: null, // index 0..224 selected before pressing "Đã xong"
    serverOffsetMs: 0,
    boundSocket: null,
    timerInterval: null,
  };

  const cellButtons = [];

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

  function buildBoardCellsOnce() {
    if (cellButtons.length > 0) return;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < BOARD_SIZE * BOARD_SIZE; i += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'caro-cell';
      btn.dataset.cellIndex = String(i);
      btn.setAttribute('role', 'gridcell');
      cellButtons.push(btn);
      frag.appendChild(btn);
    }
    el.boardGrid.innerHTML = '';
    el.boardGrid.appendChild(frag);
  }

  function setActiveGameTab(tab) {
    state.activeTab = tab === 'caro' ? 'caro' : 'baucua';
    const isCaro = state.activeTab === 'caro';
    el.tabBauCua?.classList.toggle('is-active', !isCaro);
    el.tabBauCua?.setAttribute('aria-selected', !isCaro ? 'true' : 'false');
    el.tabCaro?.classList.toggle('is-active', isCaro);
    el.tabCaro?.setAttribute('aria-selected', isCaro ? 'true' : 'false');

    if (el.baucuaView) el.baucuaView.hidden = isCaro;
    if (el.caroView) el.caroView.hidden = !isCaro;

    if (el.titleLabel) {
      el.titleLabel.textContent = isCaro ? '❌⭕ Cờ Caro' : '🎲 Bầu Cua Đại Chiến';
    }

    if (isCaro) {
      const sock = bridge()?.getSocket?.();
      if (sock?.connected && bridge()?.isAuthenticated?.()) {
        sock.emit('caro:getLobby');
      }
      renderCaro();
    }
  }

  function updateTurnTimer() {
    if (!el.turnTimer) return;
    const table = state.table;
    if (!table || table.status !== 'playing' || !table.turnEndsAt) {
      el.turnTimer.hidden = true;
      return;
    }
    const serverNow = Date.now() + state.serverOffsetMs;
    const sec = Math.max(0, Math.ceil((Number(table.turnEndsAt) - serverNow) / 1000));
    el.turnTimer.textContent = `⏱ ${sec}s`;
    el.turnTimer.classList.toggle('is-urgent', sec <= 8);
    el.turnTimer.hidden = false;
  }

  function syncTimerLoop() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
    updateTurnTimer();
    if (state.table?.status === 'playing' && state.table?.turnEndsAt) {
      state.timerInterval = setInterval(updateTurnTimer, 250);
    }
  }

  function renderLobby() {
    const tables = Array.isArray(state.lobbyTables) ? state.lobbyTables : [];
    const waitingCount = tables.filter((t) => t.playerCount < 2).length;
    if (el.lobbyCountBadge) {
      if (waitingCount > 0) {
        el.lobbyCountBadge.textContent = waitingCount > 9 ? '9+' : String(waitingCount);
        el.lobbyCountBadge.hidden = false;
      } else {
        el.lobbyCountBadge.hidden = true;
      }
    }

    if (!el.tableList) return;
    if (!tables.length) {
      el.tableList.innerHTML =
        '<div class="bc-muted">Chưa có bàn Cờ Caro nào. Hãy bấm <strong>➕ Tạo bàn</strong> để mở kèo!</div>';
      return;
    }

    const myId = bridge()?.getTelegramId?.() || null;
    el.tableList.innerHTML = tables
      .map((t) => {
        const isFull = t.playerCount >= 2;
        const isMine = myId && (t.players?.X?.telegramId === myId || t.players?.O?.telegramId === myId);
        const statusLabel = t.status === 'playing' ? 'Đang đấu' : isFull ? 'Đủ 2/2' : 'Đang chờ (1/2)';
        const btnText = isMine ? 'Vào lại' : isFull ? 'Đã đủ' : 'Tham gia';
        return (
          `<div class="caro-table-item">` +
          `<div class="caro-table-meta">` +
          `<div class="caro-table-title">🏠 Bàn của ${escapeHtml(t.hostName)}</div>` +
          `<div class="caro-table-sub">💰 Cược: <strong>${formatNumber(t.betAmount)} Xu</strong> · ${statusLabel}</div>` +
          `</div>` +
          `<button type="button" class="bc-debt-row-btn" data-caro-join="${escapeHtml(t.id)}" ${!isMine && isFull ? 'disabled' : ''}>${btnText}</button>` +
          `</div>`
        );
      })
      .join('');
  }

  function renderPlayerCard(container, mark, player, table, myId) {
    if (!container) return;
    const isTurn = table.status === 'playing' && table.turn === mark;
    container.classList.toggle('is-turn', isTurn);
    if (!player) {
      container.innerHTML =
        `<span class="caro-player-mark ${mark === 'X' ? 'is-x' : 'is-o'}">${mark}</span>` +
        `<div class="caro-player-info"><div class="caro-player-name">Đang chờ...</div><div class="caro-player-sub">Ghế trống</div></div>`;
      return;
    }
    const isHost = player.telegramId === table.hostTelegramId;
    const isMe = myId && player.telegramId === myId;
    const readyTag =
      table.status !== 'playing'
        ? isHost
          ? '👑 Chủ bàn'
          : player.ready
            ? '✅ Sẵn sàng'
            : '⏳ Chưa sẵn sàng'
        : isTurn
          ? '🎯 Đang đi...'
          : `🏆 ${Number(player.wins || 0)} thắng`;
    container.innerHTML =
      `<span class="caro-player-mark ${mark === 'X' ? 'is-x' : 'is-o'}">${mark}</span>` +
      `<div class="caro-player-info">` +
      `<div class="caro-player-name">${escapeHtml(player.name)}${isMe ? ' (Bạn)' : ''}</div>` +
      `<div class="caro-player-sub">${readyTag}</div>` +
      `</div>`;
  }

  function renderTable() {
    const table = state.table;
    if (!table) return;
    buildBoardCellsOnce();

    const myId = bridge()?.getTelegramId?.() || null;
    const myMark =
      table.players?.X?.telegramId === myId ? 'X' : table.players?.O?.telegramId === myId ? 'O' : null;
    const isHost = Boolean(myId && table.hostTelegramId === myId);
    const isMyTurn = Boolean(table.status === 'playing' && myMark && table.turn === myMark);

    if (!isMyTurn || (state.pendingCell != null && table.board[state.pendingCell] !== null)) {
      state.pendingCell = null;
    }

    if (el.roundBadge) {
      el.roundBadge.textContent =
        table.roundNumber > 0
          ? `Ván #${table.roundNumber} · Cược ${formatNumber(table.betAmount)} Xu`
          : `Chưa bắt đầu · Cược ${formatNumber(table.betAmount)} Xu`;
    }

    renderPlayerCard(el.playerXCard, 'X', table.players?.X, table, myId);
    renderPlayerCard(el.playerOCard, 'O', table.players?.O, table, myId);

    if (el.statusText) {
      if (table.status === 'waiting') {
        const hasTwo = Boolean(table.players?.X && table.players?.O);
        el.statusText.textContent = !hasTwo
          ? 'Đang chờ người chơi thứ 2 vào bàn...'
          : isHost
            ? 'Đã đủ 2 người! Bạn có thể đổi cược hoặc bấm Bắt đầu ván.'
            : 'Đã đủ 2 người! Bấm Sẵn sàng để chủ bàn bắt đầu ván.';
      } else if (table.status === 'playing') {
        el.statusText.textContent = isMyTurn
          ? state.pendingCell != null
            ? `Bạn (${myMark}) đã chọn ô — bấm ✓ Đã xong để chốt nước!`
            : `Tới lượt bạn (${myMark})! Chạm 1 ô trống rồi bấm ✓ Đã xong.`
          : `Đang chờ đối thủ (${table.turn}) đánh nước...`;
      } else if (table.status === 'finished') {
        if (table.winnerMark) {
          const winnerName = table.players?.[table.winnerMark]?.name || table.winnerMark;
          const isMeWin = table.winnerMark === myMark;
          el.statusText.textContent = isMeWin
            ? `🏆 Chúc mừng! Bạn (${table.winnerMark}) đã thắng ván #${table.roundNumber}!`
            : `🏁 ${winnerName} (${table.winnerMark}) thắng ván #${table.roundNumber}. Có thể đổi cược và chơi tiếp!`;
        } else {
          el.statusText.textContent = `🤝 Ván #${table.roundNumber} hòa! Có thể đổi cược và chơi tiếp.`;
        }
      }
    }

    const winSet = new Set(Array.isArray(table.winningCells) ? table.winningCells : []);
    for (let i = 0; i < cellButtons.length; i += 1) {
      const btn = cellButtons[i];
      const val = table.board[i];
      const isPreview = isMyTurn && state.pendingCell === i && val === null;
      btn.textContent = val || (isPreview ? myMark : '');
      btn.classList.toggle('is-x', val === 'X' || (isPreview && myMark === 'X'));
      btn.classList.toggle('is-o', val === 'O' || (isPreview && myMark === 'O'));
      btn.classList.toggle('is-preview', isPreview);
      btn.classList.toggle('is-last', table.lastMove === i);
      btn.classList.toggle('is-win', winSet.has(i));
      btn.disabled = !isMyTurn || val !== null;
    }

    const isPlaying = table.status === 'playing';
    if (el.playingActions) el.playingActions.hidden = !isPlaying;
    if (el.confirmMoveBtn) {
      el.confirmMoveBtn.disabled = !(isMyTurn && state.pendingCell != null);
    }

    if (el.waitingActions) el.waitingActions.hidden = isPlaying;
    if (!isPlaying) {
      const hasTwo = Boolean(table.players?.X && table.players?.O);
      const guest = table.players?.X?.telegramId === table.hostTelegramId ? table.players?.O : table.players?.X;
      if (el.hostBetRow) el.hostBetRow.hidden = !isHost;
      if (el.inlineBetInput && document.activeElement !== el.inlineBetInput) {
        el.inlineBetInput.max = String(Math.max(0, Math.floor(state.myBalance)));
        el.inlineBetInput.value = String(table.betAmount);
      }
      if (el.startRoundBtn) {
        el.startRoundBtn.hidden = !isHost;
        el.startRoundBtn.disabled = !(hasTwo && guest?.ready);
        el.startRoundBtn.textContent = table.roundNumber > 0 ? '🔄 Chơi ván mới' : '▶ Bắt đầu ván';
      }
      if (el.readyBtn) {
        el.readyBtn.hidden = isHost || !myMark;
        const myReady = Boolean(myMark && table.players?.[myMark]?.ready);
        el.readyBtn.textContent = myReady ? '✓ Đã sẵn sàng (bấm để hủy)' : '✓ Sẵn sàng';
      }
    }

    syncTimerLoop();
  }

  function renderCaro() {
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
      el.createBetInput.value = String(maxBet >= 100 ? 100 : 0);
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
      }
    });

    sock.on('caro:lobby', (payload) => {
      state.lobbyTables = Array.isArray(payload?.tables) ? payload.tables : [];
      renderCaro();
    });

    sock.on('caro:tableState', (table) => {
      state.table = table || null;
      if (table && Number.isFinite(Number(table.serverNow))) {
        state.serverOffsetMs = Number(table.serverNow) - Date.now();
      }
      if (!table) {
        state.pendingCell = null;
      }
      renderCaro();
    });

    sock.on('baucua:gameEnabledChanged', (payload) => {
      if (payload?.enabled === false) {
        closeCreateModal();
        state.table = null;
        state.pendingCell = null;
        renderCaro();
      }
    });
  }

  function wireUIEvents() {
    el.tabBauCua?.addEventListener('click', () => setActiveGameTab('baucua'));
    el.tabCaro?.addEventListener('click', () => setActiveGameTab('caro'));

    el.createOpenBtn?.addEventListener('click', openCreateModal);
    el.createCloseBtn?.addEventListener('click', closeCreateModal);
    el.createCancelBtn?.addEventListener('click', closeCreateModal);
    el.createModal?.addEventListener('click', (evt) => {
      if (evt.target === el.createModal) closeCreateModal();
    });
    el.createModal?.querySelectorAll('[data-caro-bet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!el.createBetInput) return;
        const maxBet = Math.max(0, Math.floor(state.myBalance));
        const preset = Number(btn.getAttribute('data-caro-bet') || 0);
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
      const sock = bridge()?.getSocket?.();
      if (!sock?.connected) return;
      sock.emit('caro:createTable', { betAmount });
      closeCreateModal();
    });

    el.tableList?.addEventListener('click', (evt) => {
      const btn = evt.target.closest('[data-caro-join]');
      if (!btn || btn.disabled) return;
      const tableId = btn.getAttribute('data-caro-join');
      const sock = bridge()?.getSocket?.();
      if (sock?.connected && tableId) {
        sock.emit('caro:joinTable', { tableId });
      }
    });

    el.boardGrid?.addEventListener('click', (evt) => {
      const cell = evt.target.closest('.caro-cell');
      if (!cell || cell.disabled) return;
      const idx = Number(cell.dataset.cellIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx >= BOARD_SIZE * BOARD_SIZE) return;
      if (!state.table || state.table.board[idx] !== null) return;
      state.pendingCell = idx;
      renderTable();
    });

    el.confirmMoveBtn?.addEventListener('click', () => {
      const sock = bridge()?.getSocket?.();
      if (!sock?.connected || state.pendingCell == null || el.confirmMoveBtn.disabled) return;
      const idx = state.pendingCell;
      const row = Math.floor(idx / BOARD_SIZE);
      const col = idx % BOARD_SIZE;
      state.pendingCell = null;
      el.confirmMoveBtn.disabled = true;
      sock.emit('caro:makeMove', { row, col });
    });

    el.surrenderBtn?.addEventListener('click', () => {
      const sock = bridge()?.getSocket?.();
      if (!sock?.connected) return;
      sock.emit('caro:surrender');
    });

    el.leaveBtn?.addEventListener('click', () => {
      const sock = bridge()?.getSocket?.();
      if (!sock?.connected) return;
      sock.emit('caro:leaveTable');
    });

    el.updateBetBtn?.addEventListener('click', () => {
      const sock = bridge()?.getSocket?.();
      if (!sock?.connected) return;
      const betAmount = Math.floor(Number(el.inlineBetInput?.value || 0));
      sock.emit('caro:updateBet', { betAmount });
    });

    el.startRoundBtn?.addEventListener('click', () => {
      const sock = bridge()?.getSocket?.();
      if (!sock?.connected || el.startRoundBtn.disabled) return;
      sock.emit('caro:startRound');
    });

    el.readyBtn?.addEventListener('click', () => {
      const sock = bridge()?.getSocket?.();
      if (!sock?.connected) return;
      sock.emit('caro:toggleReady');
    });

    document.addEventListener('keydown', (evt) => {
      if (evt.key === 'Escape' && el.createModal && !el.createModal.hidden) {
        closeCreateModal();
      }
    });

    window.addEventListener('gems-game-bridge-ready', bindSocketEvents);
    window.addEventListener('gems-game-auth-updated', (evt) => {
      bindSocketEvents();
      if (evt?.detail?.authenticated && state.activeTab === 'caro') {
        bridge()?.getSocket?.()?.emit('caro:getLobby');
      }
    });
  }

  wireUIEvents();
  bindSocketEvents();
})();
