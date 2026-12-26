(() => {
  'use strict';

  const el = {
    titleLabel: document.getElementById('communityChatTitleLabel'),
    tabBauCua: document.getElementById('bcTabBauCua'),
    tabCaro: document.getElementById('bcTabCaro'),
    tabTienLen: document.getElementById('bcTabTienLen'),
    tabPetRace: document.getElementById('bcTabPetRace'),
    tabFlappy: document.getElementById('bcTabFlappy'),
    tabBumper: document.getElementById('bcTabBumper'),
    tabNemDep: document.getElementById('bcTabNemDep'),
    tabCaNgua: document.getElementById('bcTabCaNgua'),
    tabFruit: document.getElementById('bcTabFruit'),
    lobbyCountBadge: document.getElementById('caroLobbyCountBadge'),
    baucuaView: document.getElementById('baucuaGameView'),
    caroView: document.getElementById('caroGameView'),
    tienLenView: document.getElementById('tienLenGameView'),
    petRaceView: document.getElementById('petRaceGameView'),
    flappyView: document.getElementById('flappyGameView'),
    bumperView: document.getElementById('bumperArenaView'),
    nemDepView: document.getElementById('nemDepGameView'),
    canguaView: document.getElementById('canguaGameView'),
    fruitView: document.getElementById('fruitGameView'),
    lobbyView: document.getElementById('caroLobbyView'),
    tableView: document.getElementById('caroTableView'),
    createOpenBtn: document.getElementById('caroCreateOpenBtn'),
    tableList: document.getElementById('caroTableList'),
    roundBadge: document.getElementById('caroRoundBadge'),
    pauseBadge: document.getElementById('caroPauseBadge'),
    vsPill: document.getElementById('caroVsPill'),
    turnTimer: document.getElementById('caroTurnTimer'),
    leaveBtn: document.getElementById('caroLeaveBtn'),
    playerXCard: document.getElementById('caroPlayerXCard'),
    playerOCard: document.getElementById('caroPlayerOCard'),
    statusText: document.getElementById('caroStatusText'),
    boardGrid: document.getElementById('caroBoardGrid'),
    playingActions: document.getElementById('caroPlayingActions'),
    confirmMoveBtn: document.getElementById('caroConfirmMoveBtn'),
    pauseBtn: document.getElementById('caroPauseBtn'),
    surrenderBtn: document.getElementById('caroSurrenderBtn'),
    waitingActions: document.getElementById('caroWaitingActions'),
    hostBetRow: document.getElementById('caroHostBetRow'),
    inlineBetInput: document.getElementById('caroInlineBetInput'),
    updateBetBtn: document.getElementById('caroUpdateBetBtn'),
    startRoundBtn: document.getElementById('caroStartRoundBtn'),
    readyBtn: document.getElementById('caroReadyBtn'),
    spectatorActions: document.getElementById('caroSpectatorActions'),
    spectatorJoinBtn: document.getElementById('caroSpectatorJoinBtn'),
    leaveWatchBtn: document.getElementById('caroLeaveWatchBtn'),
    spectatorsBox: document.getElementById('caroSpectatorsBox'),
    spectatorsList: document.getElementById('caroSpectatorsList'),
    chatMessages: document.getElementById('caroChatMessages'),
    chatInput: document.getElementById('caroChatInput'),
    chatSendBtn: document.getElementById('caroChatSendBtn'),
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
    state.activeTab =
      tab === 'caro' ? 'caro'
        : tab === 'tienlen' ? 'tienlen'
          : tab === 'petrace' ? 'petrace'
            : tab === 'flappy' ? 'flappy'
              : tab === 'bumper' ? 'bumper'
                : tab === 'nemdep' ? 'nemdep'
                  : tab === 'cangua' ? 'cangua'
                    : tab === 'fruit' ? 'fruit'
                      : 'baucua';
    const isCaro = state.activeTab === 'caro';
    const isTienLen = state.activeTab === 'tienlen';
    const isPetRace = state.activeTab === 'petrace';
    const isFlappy = state.activeTab === 'flappy';
    const isBumper = state.activeTab === 'bumper';
    const isNemDep = state.activeTab === 'nemdep';
    const isCaNgua = state.activeTab === 'cangua';
    const isFruit = state.activeTab === 'fruit';
    const isBauCua = state.activeTab === 'baucua';

    el.tabBauCua?.classList.toggle('is-active', isBauCua);
    el.tabBauCua?.setAttribute('aria-selected', isBauCua ? 'true' : 'false');
    el.tabCaro?.classList.toggle('is-active', isCaro);
    el.tabCaro?.setAttribute('aria-selected', isCaro ? 'true' : 'false');
    el.tabTienLen?.classList.toggle('is-active', isTienLen);
    el.tabTienLen?.setAttribute('aria-selected', isTienLen ? 'true' : 'false');
    el.tabPetRace?.classList.toggle('is-active', isPetRace);
    el.tabPetRace?.setAttribute('aria-selected', isPetRace ? 'true' : 'false');
    el.tabFlappy?.classList.toggle('is-active', isFlappy);
    el.tabFlappy?.setAttribute('aria-selected', isFlappy ? 'true' : 'false');
    el.tabBumper?.classList.toggle('is-active', isBumper);
    el.tabBumper?.setAttribute('aria-selected', isBumper ? 'true' : 'false');
    el.tabNemDep?.classList.toggle('is-active', isNemDep);
    el.tabNemDep?.setAttribute('aria-selected', isNemDep ? 'true' : 'false');
    el.tabCaNgua?.classList.toggle('is-active', isCaNgua);
    el.tabCaNgua?.setAttribute('aria-selected', isCaNgua ? 'true' : 'false');
    el.tabFruit?.classList.toggle('is-active', isFruit);
    el.tabFruit?.setAttribute('aria-selected', isFruit ? 'true' : 'false');

    if (el.baucuaView) el.baucuaView.hidden = !isBauCua;
    if (el.caroView) el.caroView.hidden = !isCaro;
    if (el.tienLenView) el.tienLenView.hidden = !isTienLen;
    if (el.petRaceView) el.petRaceView.hidden = !isPetRace;
    if (el.flappyView) el.flappyView.hidden = !isFlappy;
    if (el.bumperView) el.bumperView.hidden = !isBumper;
    if (el.nemDepView) el.nemDepView.hidden = !isNemDep;
    if (el.canguaView) el.canguaView.hidden = !isCaNgua;
    if (el.fruitView) el.fruitView.hidden = !isFruit;

    if (el.titleLabel) {
      el.titleLabel.textContent = isCaro
        ? '❌⭕ Cờ Caro'
        : isTienLen
          ? '🃏 Tiến Lên Miền Nam'
          : isPetRace
            ? '🐾 Đua Pet Đại Chiến'
            : isFlappy
              ? '🐦 Flappy Chim Xanh'
              : isBumper
                ? '🥊 Pet Bumper Arena'
                : isNemDep
                  ? '🩴 Ghét Nhau Ném Dép'
                  : isCaNgua
                    ? '🐎 Cờ Cá Ngựa Pet'
                    : isFruit
                      ? '🍉 Tranh Quả Làng Quê'
                      : '🎲 Bầu Cua Đại Chiến';
    }

    window.dispatchEvent(new CustomEvent('gems-flappy-tab-active', { detail: { active: isFlappy } }));
    window.dispatchEvent(new CustomEvent('gems-bumper-tab-active', { detail: { active: isBumper } }));
    window.dispatchEvent(new CustomEvent('gems-nemdep-tab-active', { detail: { active: isNemDep } }));
    window.dispatchEvent(new CustomEvent('gems-fruit-tab-active', { detail: { active: isFruit } }));

    if (isCaro) {
      const sock = bridge()?.getSocket?.();
      if (sock?.connected && bridge()?.isAuthenticated?.()) {
        sock.emit('caro:getLobby');
      }
      renderCaro();
    }
    if (isPetRace) {
      window.dispatchEvent(new CustomEvent('gems-petrace-tab-active'));
    }

    window.dispatchEvent(new CustomEvent('gems-subgame-tab-changed', {
      detail: { tab: state.activeTab }
    }));
  }

  function updateTurnTimer() {
    if (!el.turnTimer) return;
    const table = state.table;
    if (!table || table.status !== 'playing') {
      el.turnTimer.hidden = true;
      if (el.vsPill) el.vsPill.hidden = false;
      return;
    }
    if (el.vsPill) el.vsPill.hidden = true;
    el.turnTimer.hidden = false;
    if (table.paused) {
      const remSec = Math.max(1, Math.ceil(Number(table.remainingTurnMs || 0) / 1000));
      el.turnTimer.textContent = `⏸ ${remSec}s`;
      el.turnTimer.classList.add('is-paused');
      el.turnTimer.classList.remove('is-urgent');
      return;
    }
    el.turnTimer.classList.remove('is-paused');
    if (!table.turnEndsAt) return;
    const serverNow = Date.now() + state.serverOffsetMs;
    const sec = Math.max(0, Math.ceil((Number(table.turnEndsAt) - serverNow) / 1000));
    el.turnTimer.textContent = `⏱ ${sec}s`;
    el.turnTimer.classList.toggle('is-urgent', sec <= 8);
  }

  function syncTimerLoop() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
    updateTurnTimer();
    if (state.table?.status === 'playing' && !state.table?.paused && state.table?.turnEndsAt) {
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
        const specText = t.spectatorCount > 0 ? ` · 👁️ ${t.spectatorCount}` : '';
        const joinBtn = isMine
          ? `<button type="button" class="bc-debt-row-btn" data-caro-join="${escapeHtml(t.id)}">Vào lại</button>`
          : !isFull
            ? `<button type="button" class="bc-debt-row-btn" data-caro-join="${escapeHtml(t.id)}">Tham gia</button>`
            : '';
        const watchBtn = !isMine
          ? `<button type="button" class="bc-mini-btn caro-watch-btn" data-caro-watch="${escapeHtml(t.id)}">👁️ Xem</button>`
          : '';
        return (
          `<div class="caro-table-item">` +
          `<div class="caro-table-meta">` +
          `<div class="caro-table-title">🏠 Bàn của ${escapeHtml(t.hostName)}</div>` +
          `<div class="caro-table-sub">💰 Cược: <strong>${formatNumber(t.betAmount)} Xu</strong> · ${statusLabel}${specText}</div>` +
          `</div>` +
          `<div class="caro-lobby-actions">${watchBtn}${joinBtn}</div>` +
          `</div>`
        );
      })
      .join('');
  }

  function renderPlayerCard(container, mark, player, table, myId) {
    if (!container) return;
    const isPlaying = table.status === 'playing';
    const isTurn = isPlaying && table.turn === mark;
    const isWaiting = isPlaying && table.turn !== mark;
    container.classList.toggle('is-turn', isTurn);
    container.classList.toggle('is-waiting', isWaiting);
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
    const petAnim =
      table.status === 'finished' && table.winnerMark
        ? table.winnerMark === mark ? 'happy' : 'sad'
        : 'idle';
    const petHtml = player.petSpriteUrl
      ? `<span class="gems-pet-mini" data-rows="${Number(player.petSpriteRows) || 6}" data-anim="${petAnim}" style="background-image:url('${escapeHtml(player.petSpriteUrl)}')" title="Pet đồng hành"></span>`
      : '';
    container.innerHTML =
      `<span class="caro-player-mark ${mark === 'X' ? 'is-x' : 'is-o'}">${mark}</span>` +
      `<div class="caro-player-info">` +
      `<div class="caro-player-name">${escapeHtml(player.name)}${isMe ? ' (Bạn)' : ''}</div>` +
      `<div class="caro-player-sub">${readyTag}</div>` +
      `</div>` +
      petHtml;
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
      .map((m) => {
        const roleClass = m.role === 'X' ? 'is-x' : m.role === 'O' ? 'is-o' : 'is-spectator';
        const roleLabel = m.role === 'X' ? 'X' : m.role === 'O' ? 'O' : '👁️';
        return (
          `<div class="caro-chat-line">` +
          `<span class="caro-chat-role ${roleClass}">${roleLabel}</span>` +
          `<strong>${escapeHtml(m.senderName)}:</strong> ${escapeHtml(m.text)}` +
          `</div>`
        );
      })
      .join('');
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
  }

  function renderTable() {
    const table = state.table;
    if (!table) return;
    buildBoardCellsOnce();

    const myId = bridge()?.getTelegramId?.() || null;
    const myMark =
      table.players?.X?.telegramId === myId ? 'X' : table.players?.O?.telegramId === myId ? 'O' : null;
    const isSpectator = !myMark;
    const isHost = Boolean(myId && table.hostTelegramId === myId);
    const isPaused = Boolean(table.status === 'playing' && table.paused);
    const isMyTurn = Boolean(table.status === 'playing' && !isPaused && myMark && table.turn === myMark);

    if (!isMyTurn || (state.pendingCell != null && table.board[state.pendingCell] !== null)) {
      state.pendingCell = null;
    }

    if (el.roundBadge) {
      el.roundBadge.textContent =
        table.roundNumber > 0
          ? `Ván #${table.roundNumber} · Cược ${formatNumber(table.betAmount)} Xu`
          : `Chưa bắt đầu · Cược ${formatNumber(table.betAmount)} Xu`;
    }
    if (el.pauseBadge) {
      el.pauseBadge.hidden = !isPaused;
    }

    renderPlayerCard(el.playerXCard, 'X', table.players?.X, table, myId);
    renderPlayerCard(el.playerOCard, 'O', table.players?.O, table, myId);

    if (el.statusText) {
      if (isPaused) {
        el.statusText.textContent = `⏸ ${table.pausedByName || 'Người chơi'} đã tạm dừng ván cờ.`;
      } else if (table.status === 'waiting') {
        const hasTwo = Boolean(table.players?.X && table.players?.O);
        el.statusText.textContent = !hasTwo
          ? 'Đang chờ người chơi thứ 2 vào bàn...'
          : isSpectator
            ? 'Đã đủ 2 người — đang chờ bắt đầu ván.'
            : isHost
              ? 'Đã đủ 2 người! Bạn có thể đổi cược hoặc bấm Bắt đầu ván.'
              : 'Đã đủ 2 người! Bấm Sẵn sàng để chủ bàn bắt đầu ván.';
      } else if (table.status === 'playing') {
        if (isSpectator) {
          const turnName = table.players?.[table.turn]?.name || table.turn;
          el.statusText.textContent = `👁️ Đang xem · Lượt của ${turnName} (${table.turn})`;
        } else {
          el.statusText.textContent = isMyTurn
            ? state.pendingCell != null
              ? `Bạn (${myMark}) đã chọn ô — nhấp lại ô đó hoặc bấm ✓ Đã xong!`
              : `Tới lượt bạn (${myMark})! Nhấp 2 lần vào ô để đánh ngay.`
            : `Đang chờ đối thủ (${table.turn}) đánh nước...`;
        }
      } else if (table.status === 'finished') {
        if (table.winnerMark) {
          const winnerName = table.players?.[table.winnerMark]?.name || table.winnerMark;
          const isMeWin = table.winnerMark === myMark;
          el.statusText.textContent = isMeWin
            ? `🏆 Chúc mừng! Bạn (${table.winnerMark}) đã thắng ván #${table.roundNumber}!`
            : `🏁 ${winnerName} (${table.winnerMark}) thắng ván #${table.roundNumber}.`;
        } else {
          el.statusText.textContent = `🤝 Ván #${table.roundNumber} hòa!`;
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
    if (el.playingActions) el.playingActions.hidden = isSpectator || !isPlaying;
    if (el.confirmMoveBtn) {
      el.confirmMoveBtn.disabled = !(isMyTurn && state.pendingCell != null);
    }
    if (el.pauseBtn) {
      el.pauseBtn.textContent = isPaused ? '▶ Tiếp tục' : '⏸ Tạm dừng';
    }

    if (el.waitingActions) el.waitingActions.hidden = isSpectator || isPlaying;
    if (!isSpectator && !isPlaying) {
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
        el.readyBtn.textContent = myReady ? '✓ Đã sẵn sàng' : '✓ Sẵn sàng';
        el.readyBtn.title = myReady ? 'Bạn đã sẵn sàng (bấm để hủy)' : 'Bấm để xác nhận sẵn sàng';
      }
    }

    if (el.spectatorActions) el.spectatorActions.hidden = !isSpectator;
    if (isSpectator && el.spectatorJoinBtn) {
      const hasOpenSeat = !table.players?.X || !table.players?.O;
      el.spectatorJoinBtn.hidden = !hasOpenSeat;
    }

    renderSpectators(table);
    renderChatMessages(table);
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

    sock.on('caro:chatMessage', (msg) => {
      if (!msg || !state.table) return;
      if (!Array.isArray(state.table.messages)) state.table.messages = [];
      state.table.messages.push(msg);
      if (state.table.messages.length > 50) state.table.messages.shift();
      renderChatMessages(state.table);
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
    el.tabTienLen?.addEventListener('click', () => setActiveGameTab('tienlen'));
    el.tabPetRace?.addEventListener('click', () => setActiveGameTab('petrace'));
    el.tabFlappy?.addEventListener('click', () => setActiveGameTab('flappy'));
    el.tabBumper?.addEventListener('click', () => setActiveGameTab('bumper'));
    el.tabNemDep?.addEventListener('click', () => setActiveGameTab('nemdep'));
    el.tabCaNgua?.addEventListener('click', () => setActiveGameTab('cangua'));
    el.tabFruit?.addEventListener('click', () => setActiveGameTab('fruit'));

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
      const joinBtn = evt.target.closest('[data-caro-join]');
      if (joinBtn && !joinBtn.disabled) {
        const tableId = joinBtn.getAttribute('data-caro-join');
        const sock = bridge()?.getSocket?.();
        if (sock?.connected && tableId) {
          sock.emit('caro:joinTable', { tableId });
        }
        return;
      }
      const watchBtn = evt.target.closest('[data-caro-watch]');
      if (watchBtn && !watchBtn.disabled) {
        const tableId = watchBtn.getAttribute('data-caro-watch');
        const sock = bridge()?.getSocket?.();
        if (sock?.connected && tableId) {
          sock.emit('caro:watchTable', { tableId });
        }
      }
    });

    el.boardGrid?.addEventListener('click', (evt) => {
      const cell = evt.target.closest('.caro-cell');
      if (!cell || cell.disabled) return;
      const idx = Number(cell.dataset.cellIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx >= BOARD_SIZE * BOARD_SIZE) return;
      if (!state.table || state.table.board[idx] !== null) return;
      const row = Math.floor(idx / BOARD_SIZE);
      const col = idx % BOARD_SIZE;
      const sock = bridge()?.getSocket?.();

      // Nhấp lần 2 vào đúng ô đang chọn -> chốt nước đi ngay lập tức!
      if (state.pendingCell === idx) {
        if (!sock?.connected) return;
        state.pendingCell = null;
        if (el.confirmMoveBtn) el.confirmMoveBtn.disabled = true;
        sock.emit('caro:makeMove', { row, col });
        return;
      }

      // Nhấp lần 1 -> chọn ô preview & báo server để nếu hết 30s tự đánh ô này
      state.pendingCell = idx;
      if (sock?.connected) {
        sock.emit('caro:previewMove', { row, col });
      }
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

    el.pauseBtn?.addEventListener('click', () => {
      const sock = bridge()?.getSocket?.();
      if (!sock?.connected) return;
      sock.emit('caro:togglePause');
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

    el.spectatorJoinBtn?.addEventListener('click', () => {
      const sock = bridge()?.getSocket?.();
      if (!sock?.connected || !state.table?.id) return;
      sock.emit('caro:joinTable', { tableId: state.table.id });
    });

    el.leaveWatchBtn?.addEventListener('click', () => {
      const sock = bridge()?.getSocket?.();
      if (!sock?.connected) return;
      sock.emit('caro:leaveWatch');
    });

    function sendCaroChat() {
      const sock = bridge()?.getSocket?.();
      if (!sock?.connected || !el.chatInput) return;
      const text = String(el.chatInput.value || '').trim();
      if (!text) return;
      sock.emit('caro:sendChat', { text });
      el.chatInput.value = '';
    }

    el.chatSendBtn?.addEventListener('click', sendCaroChat);
    el.chatInput?.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter') {
        evt.preventDefault();
        sendCaroChat();
      }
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
