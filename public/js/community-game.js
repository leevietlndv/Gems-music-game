(() => {
  'use strict';

  const MASCOT_META = {
    nai: { emoji: '🦌', label: 'Nai' },
    bau: { emoji: '🎃', label: 'Bầu' },
    ga: { emoji: '🐓', label: 'Gà' },
    ca: { emoji: '🐟', label: 'Cá' },
    cua: { emoji: '🦀', label: 'Cua' },
    tom: { emoji: '🦐', label: 'Tôm' },
  };
  const PHASE_LABELS = {
    lobby: 'Sảnh chờ',
    betting: 'Đặt cược',
    shaking: 'Đang lắc bát...',
    reveal: 'Mở bát trả thưởng',
    podium: 'Tổng kết 10 ván',
  };
  const DEFAULT_AVATAR =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="20" fill="#334155"/><text x="20" y="25" text-anchor="middle" font-size="18" fill="#f8fafc">🎲</text></svg>'
    );

  const el = {
    card: document.getElementById('communityChatCard'),
    titleLabel: document.getElementById('communityChatTitleLabel'),
    toggleBtn: document.getElementById('communityChatGameToggleBtn'),
    toggleBadge: document.getElementById('communityChatGameBadge'),
    gameBanner: document.getElementById('communityChatGameBanner'),
    gameBannerText: document.getElementById('communityChatGameBannerText'),
    messagesBox: document.getElementById('communityChatMessages'),
    composeBox: document.querySelector('#communityChatCard .community-chat-compose'),
    bgManager: document.getElementById('communityChatBackgroundManager'),
    bgManageBtn: document.getElementById('communityChatBackgroundManageBtn'),
    retentionBox: document.querySelector('#communityChatCard .community-chat-retention'),
    panel: document.getElementById('communityGamePanel'),
    balanceValue: document.getElementById('bcBalanceValue'),
    loanOpenBtn: document.getElementById('bcLoanOpenBtn'),
    reliefBtn: document.getElementById('bcReliefBtn'),
    roundLabel: document.getElementById('bcRoundLabel'),
    phaseLabel: document.getElementById('bcPhaseLabel'),
    readySummary: document.getElementById('bcReadySummary'),
    timerLabel: document.getElementById('bcTimerLabel'),
    toastBox: document.getElementById('bcToastBox'),
    incomingLoanBox: document.getElementById('bcIncomingLoanBox'),
    diceStage: document.getElementById('bcDiceStage'),
    diceResults: document.getElementById('bcDiceResults'),
    roundOutcome: document.getElementById('bcRoundOutcome'),
    betGrid: document.getElementById('bcBetGrid'),
    chipTray: document.getElementById('bcChipTray'),
    clearBetsBtn: document.getElementById('bcClearBetsBtn'),
    readyBtn: document.getElementById('bcReadyBtn'),
    joinBtn: document.getElementById('bcJoinBtn'),
    startBtn: document.getElementById('bcStartBtn'),
    leaveBtn: document.getElementById('bcLeaveBtn'),
    podiumBox: document.getElementById('bcPodiumBox'),
    historyRow: document.getElementById('bcHistoryRow'),
    playersCount: document.getElementById('bcPlayersCount'),
    playersList: document.getElementById('bcPlayersList'),
    loanModal: document.getElementById('bcLoanModal'),
    loanCloseBtn: document.getElementById('bcLoanCloseBtn'),
    loanCancelBtn: document.getElementById('bcLoanCancelBtn'),
    loanTargetSelect: document.getElementById('bcLoanTargetSelect'),
    loanAmountInput: document.getElementById('bcLoanAmountInput'),
    loanNoteInput: document.getElementById('bcLoanNoteInput'),
    loanErrorBox: document.getElementById('bcLoanErrorBox'),
    loanSubmitBtn: document.getElementById('bcLoanSubmitBtn'),
    leaderboardNavBtn: document.getElementById('bcLeaderboardNavBtn'),
    leaderboardModal: document.getElementById('bcLeaderboardModal'),
    leaderboardCloseBtn: document.getElementById('bcLeaderboardCloseBtn'),
    leaderboardMyRank: document.getElementById('bcLeaderboardMyRank'),
    leaderboardList: document.getElementById('bcLeaderboardList'),
    treasureCreateNavBtn: document.getElementById('bcTreasureCreateNavBtn'),
    treasureCreateModal: document.getElementById('bcTreasureCreateModal'),
    treasureCreateCloseBtn: document.getElementById('bcTreasureCreateCloseBtn'),
    treasureCreateCancelBtn: document.getElementById('bcTreasureCreateCancelBtn'),
    treasureCoinsInput: document.getElementById('bcTreasureCoinsInput'),
    treasureMaxInput: document.getElementById('bcTreasureMaxInput'),
    treasurePreviewText: document.getElementById('bcTreasurePreviewText'),
    treasureCreateError: document.getElementById('bcTreasureCreateError'),
    treasureCreateSubmitBtn: document.getElementById('bcTreasureCreateSubmitBtn'),
    treasureDropOverlay: document.getElementById('bcTreasureDropOverlay'),
    treasureDropCloseBtn: document.getElementById('bcTreasureDropCloseBtn'),
    treasureDropInfo: document.getElementById('bcTreasureDropInfo'),
    treasureDropSlots: document.getElementById('bcTreasureDropSlots'),
    treasureClaimBtn: document.getElementById('bcTreasureClaimBtn'),
    treasureResultModal: document.getElementById('bcTreasureResultModal'),
    treasureResultBody: document.getElementById('bcTreasureResultBody'),
    treasureResultOkBtn: document.getElementById('bcTreasureResultOkBtn'),
  };

  if (!el.card || !el.toggleBtn || !el.panel) return;

  const state = {
    mode: 'chat', // 'chat' | 'game'
    selectedChip: 50,
    unreadChat: 0,
    gameAlertCount: 0,
    serverOffsetMs: 0,
    room: null,
    onlineDirectory: [],
    wallet: { telegramId: null, balance: 2000, matchesWon: 0 },
    incomingLoans: [],
    outgoingLoan: null,
    boundSocket: null,
    toastTimer: null,
    countdownTimer: null,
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

  function updateToggleUI() {
    const inGame = state.mode === 'game';
    el.toggleBtn.classList.toggle('is-active', inGame);
    el.toggleBtn.setAttribute('aria-pressed', inGame ? 'true' : 'false');
    const iconEl = el.toggleBtn.querySelector('.bc-toggle-icon');
    const labelEl = el.toggleBtn.querySelector('.bc-toggle-label');
    if (iconEl) iconEl.textContent = inGame ? '💬' : '🎲';
    if (labelEl) labelEl.textContent = inGame ? 'Chat' : 'Game';
    el.toggleBtn.title = inGame ? 'Quay lại Community Chat' : 'Chuyển sang Bầu Cua Đại Chiến';

    if (el.titleLabel) {
      el.titleLabel.textContent = inGame ? '🎲 Bầu Cua Đại Chiến' : '💬 Community';
    }

    if (el.messagesBox) el.messagesBox.hidden = inGame;
    if (el.composeBox) el.composeBox.hidden = inGame;
    if (el.retentionBox) el.retentionBox.hidden = inGame;
    if (inGame && el.bgManager) {
      el.bgManager.hidden = true;
      el.bgManageBtn?.setAttribute('aria-expanded', 'false');
    }
    if (el.bgManageBtn) {
      const canShowBgBtn = !inGame && bridge()?.isAdmin?.() === true;
      el.bgManageBtn.hidden = !canShowBgBtn;
    }

    el.panel.hidden = !inGame;
    renderChatGameBanner();
    updateToggleBadge();
  }

  function renderChatGameBanner() {
    if (!el.gameBanner || !el.gameBannerText) return;
    if (state.mode === 'game' || !state.room) {
      el.gameBanner.hidden = true;
      return;
    }
    const room = state.room;
    const players = Array.isArray(room.players) ? room.players : [];
    const maxPlayers = Number(room.maxPlayers || 15);
    const minStart = Number(room.minPlayersToStart || 3);
    const totalRounds = Number(room.totalRounds || 10);

    if (room.phase === 'betting' || room.phase === 'shaking' || room.phase === 'reveal') {
      el.gameBannerText.textContent =
        `🎲 Bầu Cua đang chơi (Ván ${room.round}/${totalRounds} · ${players.length}/${maxPlayers} người)`;
      el.gameBanner.hidden = false;
    } else if (room.phase === 'lobby' && players.length > 0) {
      el.gameBannerText.textContent =
        `🎲 Sảnh Bầu Cua đang mở (${players.length}/${maxPlayers} · cần ${minStart} người)`;
      el.gameBanner.hidden = false;
    } else if (room.phase === 'podium' && players.length > 0) {
      el.gameBannerText.textContent =
        `🏆 Bầu Cua vừa khép lại ${totalRounds} ván (${players.length} người)`;
      el.gameBanner.hidden = false;
    } else {
      el.gameBanner.hidden = true;
    }
  }

  function updateToggleBadge() {
    if (!el.toggleBadge) return;
    const count =
      state.mode === 'game'
        ? state.unreadChat
        : Math.max(state.incomingLoans.length, state.gameAlertCount);

    if (count > 0) {
      el.toggleBadge.textContent = count > 9 ? '9+' : String(count);
      el.toggleBadge.hidden = false;
    } else {
      el.toggleBadge.hidden = true;
    }
  }

  function setMode(nextMode) {
    state.mode = nextMode === 'game' ? 'game' : 'chat';
    if (state.mode === 'game') {
      state.gameAlertCount = 0;
      const sock = bridge()?.getSocket?.();
      if (sock?.connected && bridge()?.isAuthenticated?.()) {
        sock.emit('baucua:getState');
      }
    } else {
      state.unreadChat = 0;
      closeLoanModal();
    }
    updateToggleUI();
    syncCountdownLoop();
  }

  function updateTimerLabel() {
    if (!el.timerLabel) return;
    const endsAt = Number(state.room?.phaseEndsAt || 0);
    if (!endsAt) {
      el.timerLabel.hidden = true;
      el.timerLabel.classList.remove('is-warning', 'is-urgent');
      return;
    }
    const serverNow = Date.now() + state.serverOffsetMs;
    const sec = Math.max(0, Math.ceil((endsAt - serverNow) / 1000));
    const isBetting = state.room?.phase === 'betting';
    el.timerLabel.textContent = `⏱ ${sec}s`;
    el.timerLabel.classList.toggle('is-warning', isBetting && sec <= 15 && sec > 9);
    el.timerLabel.classList.toggle('is-urgent', isBetting && sec <= 9);
    el.timerLabel.hidden = false;
  }

  function syncCountdownLoop() {
    if (state.countdownTimer) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
    }
    const hasEnd = Boolean(state.room?.phaseEndsAt);
    updateTimerLabel();
    if (state.mode === 'game' && hasEnd && !document.hidden) {
      state.countdownTimer = setInterval(updateTimerLabel, 250);
    }
  }

  function renderIncomingLoans() {
    if (!el.incomingLoanBox) return;
    const loan = state.incomingLoans[0];
    if (!loan) {
      el.incomingLoanBox.hidden = true;
      el.incomingLoanBox.innerHTML = '';
      return;
    }
    const noteLine = loan.note
      ? `<div><em>"${escapeHtml(loan.note)}"</em></div>`
      : '';
    el.incomingLoanBox.innerHTML =
      `<div>🤝 <strong>${escapeHtml(loan.fromName || 'Người chơi')}</strong> muốn vay <strong>${formatNumber(loan.amount)} Xu</strong></div>` +
      noteLine +
      `<div class="bc-incoming-loan-actions">` +
      `<button type="button" class="bc-mini-btn" data-loan-action="reject" data-loan-id="${escapeHtml(loan.id)}">Từ chối</button>` +
      `<button type="button" class="bc-primary-btn" data-loan-action="accept" data-loan-id="${escapeHtml(loan.id)}">Cho vay +${formatNumber(loan.amount)}</button>` +
      `</div>`;
    el.incomingLoanBox.hidden = false;
  }

  function renderDiceAndOutcome(room, myPlayer) {
    const phase = room?.phase || 'lobby';
    if (el.diceStage) {
      el.diceStage.setAttribute('data-phase', phase);
    }

    const dice = Array.isArray(room?.dice) ? room.dice : [];
    if (el.diceResults) {
      const slots = [0, 1, 2].map((idx) => {
        const key = dice[idx];
        const meta = key ? MASCOT_META[key] : null;
        if (phase === 'shaking') return `<div class="bc-die-slot">🎲</div>`;
        if (meta && (phase === 'reveal' || phase === 'podium' || room?.history?.length)) {
          return `<div class="bc-die-slot" title="${escapeHtml(meta.label)}">${meta.emoji}</div>`;
        }
        return `<div class="bc-die-slot">?</div>`;
      });
      el.diceResults.innerHTML = slots.join('');
    }

    if (!el.roundOutcome) return;
    const players = Array.isArray(room?.players) ? room.players : [];
    const minStart = Number(room?.minPlayersToStart || 3);
    if (phase === 'lobby') {
      el.roundOutcome.textContent =
        `Đang có ${players.length}/15 người (cần tối thiểu ${minStart} người). Bất kỳ ai cũng bấm Tham gia được; Admin/Owner bấm Bắt đầu.`;
    } else if (phase === 'betting') {
      el.roundOutcome.textContent = myPlayer
        ? `Chọn chip bên dưới rồi chạm linh vật để đặt (đang chọn: ${state.selectedChip} Xu).`
        : 'Trận đang ở pha đặt cược. Bấm Tham gia nếu bàn còn chỗ!';
    } else if (phase === 'shaking') {
      el.roundOutcome.textContent = 'Đang lắc đĩa... Chuẩn bị mở bát!';
    } else if (phase === 'reveal') {
      if (myPlayer && myPlayer.betTotal > 0) {
        const net = Number(myPlayer.lastRoundNet || 0);
        const sign = net >= 0 ? '+' : '';
        el.roundOutcome.textContent = `Kết quả ván ${room.round}/${room.totalRounds}: Nhận ${formatNumber(myPlayer.lastRoundPayout)} Xu (Lãi/lỗ: ${sign}${formatNumber(net)} Xu).`;
      } else {
        const labels = dice.map((d) => MASCOT_META[d]?.label || d).join(' · ');
        el.roundOutcome.textContent = labels ? `Kết quả mở bát: ${labels}` : 'Đã mở bát!';
      }
    } else if (phase === 'podium') {
      el.roundOutcome.textContent = 'Đã hoàn thành 10 ván! Chủ bàn hoặc Admin có thể bấm Chơi trận mới.';
    }
  }

  function renderMascotGrid(room, myPlayer, isAuth) {
    if (!el.betGrid) return;
    const phase = room?.phase || 'lobby';
    const diceCounts = {};
    if (phase === 'reveal' && Array.isArray(room?.dice)) {
      room.dice.forEach((d) => {
        diceCounts[d] = (diceCounts[d] || 0) + 1;
      });
    }
    const poolTotals = room?.poolTotals || {};
    const myBets = myPlayer?.bets || {};
    const canClickBet = Boolean(isAuth && phase === 'betting' && myPlayer);

    const cards = el.betGrid.querySelectorAll('.bc-mascot-card');
    cards.forEach((card) => {
      const mascot = card.getAttribute('data-mascot');
      if (!mascot) return;
      const poolVal = Number(poolTotals[mascot] || 0);
      const myVal = Number(myBets[mascot] || 0);
      const hits = Number(diceCounts[mascot] || 0);

      card.disabled = !canClickBet;
      card.classList.toggle('has-mybet', myVal > 0);
      card.classList.toggle('is-winner', phase === 'reveal' && hits > 0 && myVal === 0);
      card.classList.toggle('is-my-hit', phase === 'reveal' && hits > 0 && myVal > 0);
      card.classList.toggle('is-loser', phase === 'reveal' && hits === 0);

      const poolEl = card.querySelector(`[data-pool="${mascot}"]`);
      if (poolEl) {
        poolEl.textContent = hits > 0 ? `x${hits} · Tổng: ${formatNumber(poolVal)}` : `Tổng: ${formatNumber(poolVal)}`;
      }
      const myEl = card.querySelector(`[data-mybet="${mascot}"]`);
      if (myEl) {
        myEl.hidden = myVal <= 0;
        myEl.textContent = formatNumber(myVal);
      }
    });
  }

  function renderPodium(room) {
    if (!el.podiumBox) return;
    const podium = Array.isArray(room?.podium) ? room.podium : [];
    if (room?.phase !== 'podium' || !podium.length) {
      el.podiumBox.hidden = true;
      el.podiumBox.innerHTML = '';
      return;
    }
    const medals = ['🥇', '🥈', '🥉'];
    const rows = podium.slice(0, 5).map((entry, idx) => {
      const net = Number(entry.netProfit || 0);
      const sign = net >= 0 ? '+' : '';
      return `<div class="bc-podium-row"><span>${medals[idx] || `#${idx + 1}`} ${escapeHtml(entry.name)}</span><span>${sign}${formatNumber(net)} Xu</span></div>`;
    });
    el.podiumBox.innerHTML =
      `<div class="bc-podium-title">🏆 Bảng xếp hạng chung cuộc (10 ván)</div>` +
      `<div class="bc-podium-list">${rows.join('')}</div>`;
    el.podiumBox.hidden = false;
  }

  function renderHistory(room) {
    if (!el.historyRow) return;
    const history = Array.isArray(room?.history) ? room.history : [];
    if (!history.length) {
      el.historyRow.innerHTML = '<span class="bc-muted">Chưa có ván nào</span>';
      return;
    }
    el.historyRow.innerHTML = history
      .slice(-5)
      .reverse()
      .map((item) => {
        const icons = (item.dice || []).map((d) => MASCOT_META[d]?.emoji || '🎲').join('');
        return `<span class="bc-history-pill">V${Number(item.round)}: ${icons}</span>`;
      })
      .join('');
  }

  function renderPlayers(room, myTelegramId) {
    const players = Array.isArray(room?.players) ? room.players : [];
    const maxPlayers = Number(room?.maxPlayers || 15);
    if (el.playersCount) {
      el.playersCount.textContent = `${players.length}/${maxPlayers}`;
    }
    if (!el.playersList) return;
    if (!players.length) {
      el.playersList.innerHTML = '<div class="bc-muted">Chưa có ai ngồi bàn. Hãy là người đầu tiên!</div>';
      return;
    }
    el.playersList.innerHTML = players
      .map((p) => {
        const isMe = myTelegramId && p.telegramId === myTelegramId;
        const hostTag = p.isHost ? ' 👑' : '';
        const net = Number(p.netProfit || 0);
        const sign = net >= 0 ? '+' : '';
        return (
          `<div class="bc-player-row${isMe ? ' is-me' : ''}">` +
          `<img class="bc-player-avatar" src="${escapeHtml(safeAvatarUrl(p.avatarUrl))}" alt="" loading="lazy" />` +
          `<div class="bc-player-info">` +
          `<div class="bc-player-name">${escapeHtml(p.name)}${hostTag}</div>` +
          `<div class="bc-player-sub">💰 ${formatNumber(p.balance)} · ${sign}${formatNumber(net)}</div>` +
          `</div>` +
          (room?.phase === 'betting' && p.ready ? '<span class="bc-player-ready-pill">✅ Xong</span>' : '') +
          `</div>`
        );
      })
      .join('');
  }

  function renderAll() {
    const b = bridge();
    const isAuth = b?.isAuthenticated?.() === true;
    const myTelegramId = b?.getTelegramId?.() || state.wallet?.telegramId || null;
    const room = state.room || {
      phase: 'lobby',
      round: 0,
      totalRounds: 10,
      maxPlayers: 15,
      players: [],
      poolTotals: {},
      dice: [],
      history: [],
      podium: [],
    };
    const players = Array.isArray(room.players) ? room.players : [];
    const myPlayer = myTelegramId ? players.find((p) => p.telegramId === myTelegramId) || null : null;
    const myBalance = Number(state.wallet?.balance ?? 2000);

    if (el.balanceValue) {
      el.balanceValue.textContent = isAuth ? formatNumber(myBalance) : '--';
    }
    if (el.loanOpenBtn) {
      const otherOnlineCount = state.onlineDirectory.filter((u) => u.telegramId !== myTelegramId).length;
      el.loanOpenBtn.disabled = !isAuth || otherOnlineCount === 0 || Boolean(state.outgoingLoan);
      el.loanOpenBtn.title = state.outgoingLoan
        ? `Đang chờ ${state.outgoingLoan.toName || 'người chơi'} duyệt lời vay`
        : otherOnlineCount === 0
          ? 'Chưa có người online khác để vay Xu'
          : 'Xin vay tối đa 500 Xu từ người đang online';
    }
    if (el.reliefBtn) {
      const canRelief = isAuth && myBalance === 0 && (!myPlayer || Number(myPlayer.betTotal || 0) === 0);
      el.reliefBtn.hidden = !canRelief;
    }

    if (el.roundLabel) {
      el.roundLabel.textContent =
        room.phase === 'lobby'
          ? `Sảnh chờ · ${players.length}/${room.maxPlayers || 15}`
          : `Ván ${room.round}/${room.totalRounds || 10}`;
    }
    if (el.phaseLabel) {
      el.phaseLabel.textContent = PHASE_LABELS[room.phase] || 'Đang chơi';
    }

    const readyCount = players.filter((p) => p.ready).length;
    if (el.readySummary) {
      const showReady = room.phase === 'betting' && players.length > 0;
      el.readySummary.hidden = !showReady;
      el.readySummary.textContent = `✓ Xong: ${readyCount}/${players.length}`;
      el.readySummary.classList.toggle('all-ready', showReady && readyCount === players.length);
    }

    if (el.clearBetsBtn) {
      el.clearBetsBtn.disabled = !(isAuth && room.phase === 'betting' && myPlayer && Number(myPlayer.betTotal || 0) > 0);
    }
    if (el.readyBtn) {
      const canReady = Boolean(isAuth && room.phase === 'betting' && myPlayer);
      const isReady = Boolean(myPlayer?.ready);
      el.readyBtn.disabled = !canReady;
      el.readyBtn.classList.toggle('is-confirmed', canReady && isReady);
      el.readyBtn.textContent = isReady ? `✓ Đã xong (${readyCount}/${players.length})` : '✓ Đã xong';
      el.readyBtn.title = isReady
        ? 'Bạn đã xác nhận xong (bấm lại để bỏ xác nhận)'
        : 'Xác nhận đã đặt xong — cả bàn xong sẽ lắc ngay';
    }

    const isSeated = Boolean(myPlayer);
    const isFull = players.length >= (room.maxPlayers || 15);
    const minStart = Number(room.minPlayersToStart || 3);
    const isAdminOrOwner = b?.isAdmin?.() === true || b?.isOwner?.() === true;
    const showStartBtn = isAuth && isAdminOrOwner && (room.phase === 'lobby' || room.phase === 'podium');
    const enoughPlayers = players.length >= minStart;

    if (el.joinBtn) {
      el.joinBtn.hidden = isSeated;
      el.joinBtn.disabled = !isAuth || isFull;
      el.joinBtn.textContent = isFull ? `Đã đủ ${room.maxPlayers || 15} người` : '✋ Tham gia';
    }
    if (el.leaveBtn) {
      el.leaveBtn.hidden = !isSeated;
      el.leaveBtn.disabled = !isAuth || room.phase === 'shaking';
    }
    if (el.startBtn) {
      el.startBtn.hidden = !showStartBtn;
      el.startBtn.disabled = !enoughPlayers;
      if (!enoughPlayers) {
        el.startBtn.textContent = `🎲 Cần đủ ${minStart} người (${players.length}/${minStart})`;
      } else {
        el.startBtn.textContent = room.phase === 'podium' ? '🔄 Chơi trận mới (10 ván)' : '🎲 Bắt đầu (10 ván)';
      }
    }

    renderChatGameBanner();

    renderIncomingLoans();
    renderDiceAndOutcome(room, myPlayer);
    renderMascotGrid(room, myPlayer, isAuth);
    renderPodium(room);
    renderHistory(room);
    renderPlayers(room, myTelegramId);
    updateToggleBadge();
    syncCountdownLoop();
  }

  function openLoanModal() {
    if (!el.loanModal || !el.loanTargetSelect) return;
    const myId = bridge()?.getTelegramId?.() || state.wallet?.telegramId;
    const candidates = state.onlineDirectory.filter((u) => u.telegramId !== myId);
    if (!candidates.length) {
      showToast('Hiện chưa có thành viên online nào khác để vay Xu.', 'error');
      return;
    }
    el.loanTargetSelect.innerHTML = candidates
      .map(
        (u) =>
          `<option value="${escapeHtml(u.telegramId)}">${escapeHtml(u.name)} (${formatNumber(u.balance)} Xu)</option>`
      )
      .join('');
    if (el.loanErrorBox) {
      el.loanErrorBox.hidden = true;
      el.loanErrorBox.textContent = '';
    }
    if (el.loanNoteInput) el.loanNoteInput.value = '';
    if (el.loanAmountInput) el.loanAmountInput.value = '100';
    el.loanModal.hidden = false;
  }

  function closeLoanModal() {
    if (el.loanModal) el.loanModal.hidden = true;
  }

  function renderLeaderboard(payload) {
    if (!el.leaderboardList) return;
    const entries = Array.isArray(payload?.entries) ? payload.entries : [];
    const myRank = payload?.myRank || null;
    const myId = bridge()?.getTelegramId?.() || state.wallet?.telegramId;

    if (el.leaderboardMyRank) {
      if (myRank) {
        el.leaderboardMyRank.textContent = `Hạng của bạn: #${myRank.rank} · 💰 ${formatNumber(myRank.balance)} Xu (${myRank.matchesWon} trận thắng)`;
        el.leaderboardMyRank.hidden = false;
      } else {
        el.leaderboardMyRank.hidden = true;
      }
    }

    if (!entries.length) {
      el.leaderboardList.innerHTML = '<div class="bc-muted">Chưa có dữ liệu người chơi.</div>';
      return;
    }

    const medals = ['🥇', '🥈', '🥉'];
    el.leaderboardList.innerHTML = entries
      .map((item) => {
        const isMe = myId && item.telegramId === myId;
        const rankLabel = medals[item.rank - 1] || `#${item.rank}`;
        return (
          `<div class="bc-lb-row${isMe ? ' is-me' : ''}">` +
          `<div class="bc-lb-rank">${escapeHtml(rankLabel)}</div>` +
          `<img class="bc-lb-avatar" src="${escapeHtml(safeAvatarUrl(item.avatarUrl))}" alt="" loading="lazy" />` +
          `<div class="bc-lb-meta">` +
          `<div class="bc-lb-name">${escapeHtml(item.name)}</div>` +
          `<div class="bc-lb-wins">🏆 ${Number(item.matchesWon || 0)} trận thắng</div>` +
          `</div>` +
          `<div class="bc-lb-balance">💰 ${formatNumber(item.balance)}</div>` +
          `</div>`
        );
      })
      .join('');
  }

  function openLeaderboardModal() {
    if (!el.leaderboardModal) return;
    bridge()?.closeNavbar?.();
    if (el.leaderboardList) {
      el.leaderboardList.innerHTML = '<div class="bc-muted">Đang tải bảng xếp hạng...</div>';
    }
    el.leaderboardModal.hidden = false;
    const sock = bridge()?.getSocket?.();
    if (sock?.connected && bridge()?.isAuthenticated?.()) {
      sock.emit('baucua:getLeaderboard');
    } else if (el.leaderboardList) {
      el.leaderboardList.innerHTML = '<div class="bc-muted">Vui lòng mở trong Telegram để xem bảng xếp hạng.</div>';
    }
  }

  function closeLeaderboardModal() {
    if (el.leaderboardModal) el.leaderboardModal.hidden = true;
  }

  function updateTreasurePreview() {
    if (!el.treasurePreviewText) return;
    const coins = Math.max(0, Math.floor(Number(el.treasureCoinsInput?.value || 0)));
    const maxUsers = Math.max(1, Math.floor(Number(el.treasureMaxInput?.value || 1)));
    const perUser = Math.floor(coins / maxUsers);
    el.treasurePreviewText.textContent = `Dự kiến mỗi người nhận ~${formatNumber(perUser)} Xu (${formatNumber(coins)} Xu / ${maxUsers} người)`;
  }

  function openTreasureCreateModal() {
    if (!el.treasureCreateModal) return;
    bridge()?.closeNavbar?.();
    if (el.treasureCreateError) {
      el.treasureCreateError.hidden = true;
      el.treasureCreateError.textContent = '';
    }
    updateTreasurePreview();
    el.treasureCreateModal.hidden = false;
  }

  function closeTreasureCreateModal() {
    if (el.treasureCreateModal) el.treasureCreateModal.hidden = true;
  }

  function renderActiveTreasure(chest) {
    if (!el.treasureDropOverlay) return;
    if (!chest) {
      el.treasureDropOverlay.hidden = true;
      state.activeTreasure = null;
      return;
    }
    state.activeTreasure = chest;
    const claimed = Number(chest.claimedCount || 0);
    const max = Math.max(1, Number(chest.maxRecipients || 1));
    const remaining = Math.max(0, max - claimed);

    if (el.treasureDropInfo) {
      el.treasureDropInfo.textContent = `${chest.creatorName || 'Owner'} vừa thả ${formatNumber(chest.totalCoins)} Xu chia đều cho ${max} người nhanh tay nhất!`;
    }
    if (el.treasureDropSlots) {
      el.treasureDropSlots.textContent = `Còn ${remaining}/${max} lượt mở`;
    }
    if (el.treasureClaimBtn) {
      el.treasureClaimBtn.disabled = false;
      el.treasureClaimBtn.textContent = '✨ Mở Rương Nhận Xu!';
    }
    el.treasureDropOverlay.hidden = false;
  }

  function closeTreasureResultModal() {
    if (el.treasureResultModal) el.treasureResultModal.hidden = true;
  }

  function bindSocketEvents() {
    const sock = bridge()?.getSocket?.();
    if (!sock || state.boundSocket === sock) return;
    state.boundSocket = sock;

    sock.on('baucua:state', (payload) => {
      if (!payload?.room) return;
      const prevPhase = state.room?.phase;
      state.room = payload.room;
      if (Array.isArray(payload.onlineDirectory)) {
        state.onlineDirectory = payload.onlineDirectory;
      }
      if (Number.isFinite(Number(payload.room.serverNow))) {
        state.serverOffsetMs = Number(payload.room.serverNow) - Date.now();
      }
      if (state.mode === 'chat' && prevPhase && prevPhase !== payload.room.phase && payload.room.phase === 'betting') {
        state.gameAlertCount = Math.min(9, state.gameAlertCount + 1);
      }
      renderAll();
    });

    sock.on('baucua:wallet', (wallet) => {
      if (!wallet) return;
      state.wallet = { ...state.wallet, ...wallet };
      renderAll();
    });

    sock.on('baucua:loansSnapshot', (snapshot) => {
      state.incomingLoans = Array.isArray(snapshot?.incomingLoans) ? snapshot.incomingLoans : [];
      state.outgoingLoan = snapshot?.outgoingLoan || null;
      renderAll();
    });

    sock.on('baucua:loanIncoming', (loan) => {
      if (!loan?.id) return;
      state.incomingLoans = [loan, ...state.incomingLoans.filter((item) => item.id !== loan.id)];
      if (state.mode === 'chat') {
        state.gameAlertCount = Math.max(1, state.gameAlertCount);
      }
      renderAll();
    });

    sock.on('baucua:loanResolved', (res) => {
      if (res?.id) {
        state.incomingLoans = state.incomingLoans.filter((item) => item.id !== res.id);
        if (state.outgoingLoan?.id === res.id) {
          state.outgoingLoan = null;
        }
      }
      if (res?.message) {
        showToast(res.message, res.status === 'accepted' ? 'success' : 'error');
      }
      renderAll();
    });

    sock.on('baucua:toast', (payload) => {
      if (!payload?.message) return;
      showToast(payload.message, payload.type === 'success' ? 'success' : 'info');
    });

    sock.on('baucua:error', (payload) => {
      if (!payload?.message) return;
      showToast(payload.message, 'error');
    });

    sock.on('baucua:leaderboard', (payload) => {
      renderLeaderboard(payload);
    });

    sock.on('treasure:spawn', (chest) => {
      renderActiveTreasure(chest);
    });

    sock.on('treasure:progress', (chest) => {
      if (!chest || !state.activeTreasure || state.activeTreasure.id !== chest.id) return;
      state.activeTreasure = chest;
      if (el.treasureDropSlots) {
        const remaining = Math.max(0, Number(chest.maxRecipients || 1) - Number(chest.claimedCount || 0));
        el.treasureDropSlots.textContent = `Còn ${remaining}/${chest.maxRecipients} lượt mở`;
      }
    });

    sock.on('treasure:closed', (chest) => {
      if (state.activeTreasure && (!chest?.id || state.activeTreasure.id === chest.id)) {
        renderActiveTreasure(null);
      }
      if (chest?.totalCoins) {
        showToast(`🎁 Rương Báu ${formatNumber(chest.totalCoins)} Xu đã có ${chest.maxRecipients} người nhận hết!`, 'info');
      }
    });

    sock.on('treasure:claimResult', (res) => {
      renderActiveTreasure(null);
      if (res?.ok && el.treasureResultModal && el.treasureResultBody) {
        el.treasureResultBody.textContent = `Bạn đã nhận được +${formatNumber(res.amount)} Xu (người mở thứ #${res.claimOrder || 1})!`;
        el.treasureResultModal.hidden = false;
      } else if (res?.message) {
        showToast(res.message, res.alreadyClaimed ? 'info' : 'error');
      }
    });

    if (sock.connected && bridge()?.isAuthenticated?.()) {
      sock.emit('baucua:getState');
    }
  }

  function wireUIEvents() {
    el.toggleBtn.addEventListener('click', () => {
      setMode(state.mode === 'chat' ? 'game' : 'chat');
    });
    el.gameBanner?.addEventListener('click', () => {
      setMode('game');
    });

    el.chipTray?.addEventListener('click', (evt) => {
      const chipBtn = evt.target.closest('.bc-chip-btn');
      if (!chipBtn) return;
      const chip = Number(chipBtn.getAttribute('data-chip'));
      if (!chip) return;
      state.selectedChip = chip;
      el.chipTray.querySelectorAll('.bc-chip-btn').forEach((btn) => {
        btn.classList.toggle('is-selected', Number(btn.getAttribute('data-chip')) === chip);
      });
      if (state.room?.phase === 'betting') {
        renderDiceAndOutcome(state.room, (state.room.players || []).find((p) => p.telegramId === bridge()?.getTelegramId?.()));
      }
    });

    el.betGrid?.addEventListener('click', (evt) => {
      const card = evt.target.closest('.bc-mascot-card');
      if (!card || card.disabled) return;
      const mascot = card.getAttribute('data-mascot');
      const sock = bridge()?.getSocket?.();
      if (!sock || !mascot) return;
      if (Number(state.wallet?.balance ?? 0) < state.selectedChip) {
        showToast(`Bạn không đủ ${state.selectedChip} Xu. Hãy chọn chip nhỏ hơn, Vay Xu hoặc nhận Cứu trợ.`, 'error');
        return;
      }
      sock.emit('baucua:placeBet', { mascot, amount: state.selectedChip });
    });

    el.clearBetsBtn?.addEventListener('click', () => {
      bridge()?.getSocket?.()?.emit('baucua:clearBets');
    });
    el.readyBtn?.addEventListener('click', () => {
      bridge()?.getSocket?.()?.emit('baucua:toggleReady');
    });
    el.joinBtn?.addEventListener('click', () => {
      bridge()?.getSocket?.()?.emit('baucua:join');
    });
    el.leaveBtn?.addEventListener('click', () => {
      bridge()?.getSocket?.()?.emit('baucua:leave');
    });
    el.startBtn?.addEventListener('click', () => {
      bridge()?.getSocket?.()?.emit('baucua:startMatch');
    });
    el.reliefBtn?.addEventListener('click', () => {
      bridge()?.getSocket?.()?.emit('baucua:claimRelief');
    });

    el.incomingLoanBox?.addEventListener('click', (evt) => {
      const btn = evt.target.closest('[data-loan-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-loan-action');
      const loanId = btn.getAttribute('data-loan-id');
      if (!loanId) return;
      bridge()?.getSocket?.()?.emit('baucua:loanRespond', {
        loanId,
        accept: action === 'accept',
      });
    });

    el.loanOpenBtn?.addEventListener('click', openLoanModal);
    el.loanCloseBtn?.addEventListener('click', closeLoanModal);
    el.loanCancelBtn?.addEventListener('click', closeLoanModal);
    el.loanModal?.addEventListener('click', (evt) => {
      if (evt.target === el.loanModal) closeLoanModal();
    });
    el.loanModal?.querySelectorAll('.bc-loan-preset').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (el.loanAmountInput) {
          el.loanAmountInput.value = btn.getAttribute('data-loan-amt') || '100';
        }
      });
    });

    el.loanSubmitBtn?.addEventListener('click', () => {
      const targetTelegramId = el.loanTargetSelect?.value;
      const amount = Math.floor(Number(el.loanAmountInput?.value || 0));
      const note = String(el.loanNoteInput?.value || '').trim().slice(0, 80);
      if (!targetTelegramId) {
        if (el.loanErrorBox) {
          el.loanErrorBox.textContent = 'Vui lòng chọn người cho vay.';
          el.loanErrorBox.hidden = false;
        }
        return;
      }
      if (!Number.isFinite(amount) || amount < 10 || amount > 500) {
        if (el.loanErrorBox) {
          el.loanErrorBox.textContent = 'Số Xu vay phải từ 10 đến 500 Xu.';
          el.loanErrorBox.hidden = false;
        }
        return;
      }
      bridge()?.getSocket?.()?.emit('baucua:loanRequest', { targetTelegramId, amount, note });
      closeLoanModal();
    });

    document.addEventListener('keydown', (evt) => {
      if (evt.key === 'Escape') {
        if (el.loanModal && !el.loanModal.hidden) closeLoanModal();
        if (el.leaderboardModal && !el.leaderboardModal.hidden) closeLeaderboardModal();
        if (el.treasureCreateModal && !el.treasureCreateModal.hidden) closeTreasureCreateModal();
        if (el.treasureResultModal && !el.treasureResultModal.hidden) closeTreasureResultModal();
      }
    });

    el.leaderboardNavBtn?.addEventListener('click', openLeaderboardModal);
    el.leaderboardCloseBtn?.addEventListener('click', closeLeaderboardModal);
    el.leaderboardModal?.addEventListener('click', (evt) => {
      if (evt.target === el.leaderboardModal) closeLeaderboardModal();
    });

    el.treasureCreateNavBtn?.addEventListener('click', openTreasureCreateModal);
    el.treasureCreateCloseBtn?.addEventListener('click', closeTreasureCreateModal);
    el.treasureCreateCancelBtn?.addEventListener('click', closeTreasureCreateModal);
    el.treasureCreateModal?.addEventListener('click', (evt) => {
      if (evt.target === el.treasureCreateModal) closeTreasureCreateModal();
    });
    el.treasureCoinsInput?.addEventListener('input', updateTreasurePreview);
    el.treasureMaxInput?.addEventListener('input', updateTreasurePreview);
    el.treasureCreateModal?.querySelectorAll('[data-treasure-coins]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (el.treasureCoinsInput) {
          el.treasureCoinsInput.value = btn.getAttribute('data-treasure-coins') || '1000';
          updateTreasurePreview();
        }
      });
    });
    el.treasureCreateSubmitBtn?.addEventListener('click', () => {
      const totalCoins = Math.floor(Number(el.treasureCoinsInput?.value || 0));
      const maxRecipients = Math.floor(Number(el.treasureMaxInput?.value || 0));
      if (!Number.isFinite(totalCoins) || totalCoins < 10 || totalCoins > 500000) {
        if (el.treasureCreateError) {
          el.treasureCreateError.textContent = 'Tổng số Xu phải từ 10 đến 500.000 Xu.';
          el.treasureCreateError.hidden = false;
        }
        return;
      }
      if (!Number.isFinite(maxRecipients) || maxRecipients < 1 || maxRecipients > 100 || totalCoins < maxRecipients) {
        if (el.treasureCreateError) {
          el.treasureCreateError.textContent = 'Số người nhận từ 1–100 và không lớn hơn tổng Xu.';
          el.treasureCreateError.hidden = false;
        }
        return;
      }
      bridge()?.getSocket?.()?.emit('treasure:create', { totalCoins, maxRecipients });
      closeTreasureCreateModal();
    });

    el.treasureDropCloseBtn?.addEventListener('click', () => renderActiveTreasure(null));
    el.treasureClaimBtn?.addEventListener('click', () => {
      const chestId = state.activeTreasure?.id;
      if (!chestId) return;
      el.treasureClaimBtn.disabled = true;
      el.treasureClaimBtn.textContent = 'Đang mở rương...';
      bridge()?.getSocket?.()?.emit('treasure:claim', { chestId });
    });
    el.treasureResultOkBtn?.addEventListener('click', closeTreasureResultModal);
    el.treasureResultModal?.addEventListener('click', (evt) => {
      if (evt.target === el.treasureResultModal) closeTreasureResultModal();
    });

    document.addEventListener('visibilitychange', syncCountdownLoop);

    window.addEventListener('gems-game-bridge-ready', bindSocketEvents);
    window.addEventListener('gems-game-auth-updated', (evt) => {
      bindSocketEvents();
      if (evt?.detail?.authenticated) {
        bridge()?.getSocket?.()?.emit('baucua:getState');
      }
      updateToggleUI();
      renderAll();
    });
    window.addEventListener('gems-game-chat-message', (evt) => {
      const msg = evt?.detail;
      if (state.mode === 'game' && msg && msg.isOwn !== true) {
        state.unreadChat = Math.min(99, state.unreadChat + 1);
        updateToggleBadge();
      }
    });
  }

  wireUIEvents();
  bindSocketEvents();
  updateToggleUI();
  renderAll();
})();
