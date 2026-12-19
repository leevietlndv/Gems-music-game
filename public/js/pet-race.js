(() => {
  'use strict';

  const el = {
    view: document.getElementById('petRaceGameView'),
    raceBadge: document.getElementById('prRaceBadge'),
    timerBadge: document.getElementById('prTimerBadge'),
    startNowBtn: document.getElementById('prStartNowBtn'),
    trackBox: document.getElementById('prTrackBox'),
    resultBanner: document.getElementById('prResultBanner'),
    betGrid: document.getElementById('prBetGrid'),
    chipTray: document.getElementById('prChipTray'),
    clearBetsBtn: document.getElementById('prClearBetsBtn'),
    historyRow: document.getElementById('prHistoryRow'),
    danmakuStage: document.getElementById('prDanmakuStage'),
    danmakuPlaceholder: document.getElementById('prDanmakuPlaceholder'),
    danmakuInput: document.getElementById('prDanmakuInput'),
    danmakuSendBtn: document.getElementById('prDanmakuSendBtn'),
    danmakuToggleBtn: document.getElementById('prDanmakuToggleBtn'),
    playersCount: document.getElementById('prPlayersCount'),
    playersList: document.getElementById('prPlayersList'),
    ownerRosterBox: document.getElementById('prOwnerRosterBox'),
    rosterPills: document.getElementById('prRosterPills'),
    rosterMultHint: document.getElementById('prRosterMultHint'),
    rosterSaveBtn: document.getElementById('prRosterSaveBtn'),
  };

  if (!el.view || !el.trackBox || !el.betGrid) return;

  const state = {
    selectedChip: 50,
    race: null,
    myBets: {},
    serverOffsetMs: 0,
    boundSocket: null,
    timerInterval: null,
    danmakuEnabled: true,
    danmakuLaneNextFreeAt: [0, 0],
    draftRosterIds: null,
    lastServerRosterKey: '',
  };

  function calcMultiplier(count) {
    const n = Math.max(2, Number(count) || 2);
    if (n === 2) return 1.8;
    if (n === 3) return 2.6;
    if (n === 4) return 3.5;
    return Number((n * 0.875).toFixed(1));
  }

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

  function updateTimer() {
    if (!el.timerBadge) return;
    const race = state.race;
    if (!race || race.phase !== 'betting' || !race.phaseEndsAt) {
      el.timerBadge.hidden = true;
      return;
    }
    const serverNow = Date.now() + state.serverOffsetMs;
    const sec = Math.max(0, Math.ceil((Number(race.phaseEndsAt) - serverNow) / 1000));
    el.timerBadge.textContent = `⏱ ${sec}s`;
    el.timerBadge.hidden = false;
  }

  function syncTimerLoop() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
    updateTimer();
    if (state.race?.phase === 'betting' && state.race?.phaseEndsAt) {
      state.timerInterval = setInterval(updateTimer, 250);
    }
  }

  const FLIP_IN_RACE = new Set(['lucky_cat', 'axolotl', 'banana_cat', 'corgi']);

  function renderTrackOnly(race) {
    if (!el.trackBox || !race) return;
    const racers = Array.isArray(race.racers) ? race.racers : [];
    el.trackBox.innerHTML = racers
      .map((r) => {
        const isWinner = race.phase === 'finished' && race.winnerPetId === r.petId;
        let anim = 'idle';
        if (race.phase === 'racing') {
          anim = r.effect === 'slip' ? 'sad' : 'walk';
        } else if (race.phase === 'finished') {
          anim = isWinner ? 'happy' : 'sad';
        }
        const fxIcon =
          r.effect === 'boost' ? '⚡' : r.effect === 'slip' ? '🍌' : r.effect === 'fire' ? '🔥' : '';
        const pct = Math.max(0, Math.min(100, Number(r.progress || 0)));
        const leftCss = `calc(${(pct / 100).toFixed(4)} * (100% - 76px) + 8px)`;
        const flipClass = FLIP_IN_RACE.has(r.petId) ? ' petrace-flip-x' : '';
        const rowsAttr = r.petId === 'wukong_monkey' ? ' data-rows="6"' : '';
        return (
          `<div class="petrace-lane${isWinner ? ' is-winner' : ''}">` +
          `<span class="petrace-lane-label">${escapeHtml(r.name)}${isWinner ? ' 🏆' : ''}</span>` +
          `<div class="petrace-finish-line"></div>` +
          `<div class="petrace-runner" style="left:${leftCss}">` +
          `<span class="gems-pet-mini${flipClass}"${rowsAttr} data-anim="${anim}" style="background-image:url('${escapeHtml(r.spriteUrl)}')"></span>` +
          (fxIcon ? `<span class="petrace-fx">${fxIcon}</span>` : '') +
          `</div>` +
          `</div>`
        );
      })
      .join('');
  }

  function renderRace() {
    const race = state.race;
    if (!race) return;

    const b = bridge();
    const isAuth = b?.isAuthenticated?.() === true;
    const isOwner = b?.isOwner?.() === true;
    const isAdminOrOwner = b?.isAdmin?.() === true || isOwner;
    const racers = Array.isArray(race.racers) ? race.racers : [];

    if (el.ownerRosterBox) {
      el.ownerRosterBox.hidden = !isOwner;
      if (isOwner && Array.isArray(race.catalog) && race.catalog.length > 0) {
        const serverIds = Array.isArray(race.enabledPetIds) && race.enabledPetIds.length >= 2
          ? race.enabledPetIds
          : race.catalog.map((p) => p.id);
        const serverKey = serverIds.join(',');
        if (!state.draftRosterIds || state.lastServerRosterKey !== serverKey) {
          state.draftRosterIds = new Set(serverIds);
          state.lastServerRosterKey = serverKey;
        }
        if (el.rosterMultHint) {
          const cnt = state.draftRosterIds.size;
          el.rosterMultHint.textContent = `${cnt} Pet · ăn x${calcMultiplier(cnt)}`;
        }
        if (el.rosterPills) {
          el.rosterPills.innerHTML = race.catalog
            .map((p) => {
              const active = state.draftRosterIds.has(p.id);
              return `<button type="button" class="petrace-roster-pill${active ? ' is-active' : ''}" data-pr-roster-id="${escapeHtml(p.id)}">${active ? '✓ ' : ''}${escapeHtml(p.name)}</button>`;
            })
            .join('');
        }
      }
    }

    if (el.raceBadge) {
      const phaseText =
        race.phase === 'racing' ? 'Đang đua!' : race.phase === 'finished' ? 'Về đích!' : 'Đặt cược';
      el.raceBadge.textContent = `🐾 Lượt đua #${race.raceNumber} · ${phaseText}`;
    }
    if (el.startNowBtn) {
      el.startNowBtn.hidden = !(isAdminOrOwner && race.phase === 'betting');
    }

    renderTrackOnly(race);

    if (el.resultBanner) {
      const mult = Number(race.payoutMultiplier) || calcMultiplier(racers.length);
      if (race.phase === 'betting') {
        el.resultBanner.textContent =
          `Chọn chip (${state.selectedChip} Xu) rồi chạm Pet để đặt cược (ăn x${mult} · +10% nếu đang trang bị Pet đó)!`;
      } else if (race.phase === 'racing') {
        el.resultBanner.textContent = '🏁 Các Pet đang tăng tốc về đích! Cổ vũ nào!';
      } else if (race.phase === 'finished') {
        const winRacer = racers.find((r) => r.petId === race.winnerPetId);
        el.resultBanner.textContent = winRacer
          ? `🏆 ${winRacer.name} đã về Nhất lượt #${race.raceNumber}! Chuẩn bị lượt đua mới...`
          : '🏁 Kết thúc lượt đua!';
      }
    }

    const totals = race.poolTotals || {};
    const canBet = isAuth && race.phase === 'betting';
    el.betGrid.innerHTML = racers
      .map((r) => {
        const myAmt = Number(state.myBets[r.petId] || 0);
        const totalAmt = Number(totals[r.petId] || 0);
        const rowsAttr = r.petId === 'wukong_monkey' ? ' data-rows="6"' : '';
        return (
          `<button type="button" class="petrace-bet-card${myAmt > 0 ? ' has-mybet' : ''}" data-pr-pet="${escapeHtml(r.petId)}" ${canBet ? '' : 'disabled'}>` +
          `<span class="gems-pet-mini"${rowsAttr} data-anim="idle" style="background-image:url('${escapeHtml(r.spriteUrl)}')"></span>` +
          `<div class="petrace-bet-info">` +
          `<div class="petrace-bet-name">${escapeHtml(r.name)}</div>` +
          `<div class="petrace-bet-sub">Tổng: ${formatNumber(totalAmt)}${myAmt > 0 ? ` · Của bạn: ${formatNumber(myAmt)}` : ''}</div>` +
          `</div>` +
          `</button>`
        );
      })
      .join('');

    const totalMyBet = Object.values(state.myBets || {}).reduce((s, v) => s + (Number(v) || 0), 0);
    if (el.clearBetsBtn) {
      el.clearBetsBtn.disabled = !(canBet && totalMyBet > 0);
    }

    if (el.historyRow) {
      const hist = Array.isArray(race.history) ? race.history : [];
      el.historyRow.innerHTML = hist.length
        ? hist.map((h) => `<span class="bc-history-pill">#${h.raceNumber}: ${escapeHtml(h.winnerName)}</span>`).join('')
        : '<span class="bc-muted">Chưa có lượt đua nào</span>';
    }

    const bettors = Array.isArray(race.bettors) ? race.bettors : [];
    if (el.playersCount) {
      el.playersCount.textContent = `${bettors.length} người`;
    }
    if (el.playersList) {
      if (!bettors.length) {
        el.playersList.innerHTML = '<div class="bc-muted">Chưa có ai đặt cược lượt này.</div>';
      } else {
        const myId = b?.getTelegramId?.() || null;
        const nameMap = Object.fromEntries(racers.map((r) => [r.petId, r.name]));
        el.playersList.innerHTML = bettors
          .map((bt) => {
            const isMe = myId && bt.telegramId === myId;
            const picked = Object.entries(bt.pets || {})
              .filter(([, amt]) => Number(amt) > 0)
              .map(([pid, amt]) => `${nameMap[pid] || pid}: ${formatNumber(amt)}`)
              .join(' · ');
            return (
              `<div class="bc-player-row${isMe ? ' is-me' : ''}">` +
              `<div class="bc-player-info">` +
              `<div class="bc-player-name">${escapeHtml(bt.name)}${isMe ? ' (Bạn)' : ''}</div>` +
              `<div class="bc-player-sub">💰 Tổng: ${formatNumber(bt.totalBet)} Xu${picked ? ` · ${escapeHtml(picked)}` : ''}</div>` +
              `</div>` +
              `</div>`
            );
          })
          .join('');
      }
    }

    syncTimerLoop();
  }

  function spawnDanmakuBullet(payload) {
    if (!state.danmakuEnabled || !el.danmakuStage || !payload?.text) return;
    if (el.view.hidden || document.hidden) return;

    if (el.danmakuPlaceholder) el.danmakuPlaceholder.hidden = true;
    const now = Date.now();
    const lane = state.danmakuLaneNextFreeAt[1] < state.danmakuLaneNextFreeAt[0] ? 1 : 0;
    state.danmakuLaneNextFreeAt[lane] = now + 1800;

    const stageW = Math.max(240, el.danmakuStage.clientWidth || 320);
    const myId = bridge()?.getTelegramId?.() || null;
    const isOwn = Boolean(myId && payload.telegramId && String(payload.telegramId) === String(myId));

    const item = document.createElement('span');
    item.className = `bc-danmaku-item${isOwn ? ' is-own' : ''}`;
    item.style.top = lane === 0 ? '4px' : '28px';
    item.style.setProperty('--danmaku-stage-w', `${stageW}px`);
    const estItemW = Math.min(360, 90 + String(payload.text).length * 7);
    const durationSec = Math.max(11, Math.min(20, (stageW + estItemW) / 68));
    item.style.animationDuration = `${durationSec.toFixed(2)}s`;
    item.innerHTML = `<strong>${escapeHtml(payload.senderName || 'Người chơi')}:</strong> ${escapeHtml(payload.text)}`;

    item.addEventListener('animationend', () => {
      item.remove();
      if (el.danmakuStage && el.danmakuStage.querySelectorAll('.bc-danmaku-item').length === 0) {
        if (el.danmakuPlaceholder) el.danmakuPlaceholder.hidden = false;
      }
    });

    el.danmakuStage.appendChild(item);
  }

  function bindSocketEvents() {
    const sock = bridge()?.getSocket?.();
    if (!sock || state.boundSocket === sock) return;
    state.boundSocket = sock;

    sock.on('petrace:state', (payload) => {
      if (!payload) return;
      state.race = payload;
      if (Number.isFinite(Number(payload.serverNow))) {
        state.serverOffsetMs = Number(payload.serverNow) - Date.now();
      }
      if (payload.myBets && typeof payload.myBets === 'object' && Object.keys(payload.myBets).length > 0) {
        state.myBets = { ...payload.myBets };
      } else if (payload.phase === 'betting' && Number(payload.bettorCount || 0) === 0) {
        state.myBets = {};
      }
      renderRace();
    });

    sock.on('petrace:tick', (tick) => {
      if (!tick || !Array.isArray(tick.racers)) return;
      if (!state.race) {
        state.race = { ...tick, catalog: [], poolTotals: {}, bettors: [], history: [], lastPayouts: [] };
        renderRace();
        return;
      }
      state.race.phase = tick.phase || 'racing';
      state.race.raceNumber = tick.raceNumber ?? state.race.raceNumber;
      state.race.racers = tick.racers;
      if (Number.isFinite(Number(tick.serverNow))) {
        state.serverOffsetMs = Number(tick.serverNow) - Date.now();
      }
      renderTrackOnly(state.race);
    });

    sock.on('petrace:myBets', (payload) => {
      state.myBets = payload?.pets && typeof payload.pets === 'object' ? { ...payload.pets } : {};
      renderRace();
    });

    sock.on('baucua:danmaku', (payload) => {
      spawnDanmakuBullet(payload);
    });
  }

  function wireUIEvents() {
    el.chipTray?.addEventListener('click', (evt) => {
      const btn = evt.target.closest('[data-pr-chip]');
      if (!btn) return;
      const val = Number(btn.getAttribute('data-pr-chip') || 50);
      state.selectedChip = val;
      el.chipTray.querySelectorAll('[data-pr-chip]').forEach((b) => {
        b.classList.toggle('is-selected', Number(b.getAttribute('data-pr-chip')) === val);
      });
      renderRace();
    });

    el.betGrid?.addEventListener('click', (evt) => {
      const card = evt.target.closest('[data-pr-pet]');
      if (!card || card.disabled) return;
      const petId = card.getAttribute('data-pr-pet');
      const sock = bridge()?.getSocket?.();
      if (sock?.connected && petId) {
        sock.emit('petrace:placeBet', { petId, amount: state.selectedChip });
      }
    });

    el.clearBetsBtn?.addEventListener('click', () => {
      bridge()?.getSocket?.()?.emit('petrace:clearBets');
    });

    el.startNowBtn?.addEventListener('click', () => {
      bridge()?.getSocket?.()?.emit('petrace:startNow');
    });

    el.rosterPills?.addEventListener('click', (evt) => {
      const pill = evt.target.closest('[data-pr-roster-id]');
      if (!pill || !state.draftRosterIds) return;
      const petId = pill.getAttribute('data-pr-roster-id');
      if (!petId) return;
      if (state.draftRosterIds.has(petId)) {
        if (state.draftRosterIds.size <= 2) return; // Tối thiểu 2 Pet
        state.draftRosterIds.delete(petId);
      } else {
        state.draftRosterIds.add(petId);
      }
      renderRace();
    });

    el.rosterSaveBtn?.addEventListener('click', () => {
      if (!state.draftRosterIds || state.draftRosterIds.size < 2) return;
      bridge()?.getSocket?.()?.emit('petrace:setRacers', {
        petIds: Array.from(state.draftRosterIds),
      });
    });

    function sendDanmaku() {
      const sock = bridge()?.getSocket?.();
      if (!sock?.connected || !el.danmakuInput) return;
      const text = String(el.danmakuInput.value || '').trim();
      if (!text) return;
      sock.emit('baucua:danmaku', { text });
      el.danmakuInput.value = '';
    }

    el.danmakuSendBtn?.addEventListener('click', sendDanmaku);
    el.danmakuInput?.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter') {
        evt.preventDefault();
        sendDanmaku();
      }
    });
    el.danmakuToggleBtn?.addEventListener('click', () => {
      state.danmakuEnabled = !state.danmakuEnabled;
      el.danmakuToggleBtn.textContent = state.danmakuEnabled ? '💬' : '🔇';
      el.danmakuToggleBtn.setAttribute('aria-pressed', state.danmakuEnabled ? 'true' : 'false');
      if (el.danmakuStage) {
        el.danmakuStage.classList.toggle('is-muted', !state.danmakuEnabled);
        if (!state.danmakuEnabled) {
          el.danmakuStage.querySelectorAll('.bc-danmaku-item').forEach((n) => n.remove());
          if (el.danmakuPlaceholder) {
            el.danmakuPlaceholder.textContent = '🔇 Đã tắt chữ chạy (bấm 💬 để bật lại)';
            el.danmakuPlaceholder.hidden = false;
          }
        } else if (el.danmakuPlaceholder) {
          el.danmakuPlaceholder.textContent = '💬 Bình luận cổ vũ Đua Pet sẽ lướt ngang tại đây...';
        }
      }
    });

    window.addEventListener('gems-petrace-tab-active', () => {
      const sock = bridge()?.getSocket?.();
      if (sock?.connected && bridge()?.isAuthenticated?.()) {
        sock.emit('petrace:getState');
      }
    });

    window.addEventListener('gems-game-bridge-ready', bindSocketEvents);
    window.addEventListener('gems-game-auth-updated', (evt) => {
      bindSocketEvents();
      if (evt?.detail?.authenticated) {
        bridge()?.getSocket?.()?.emit('petrace:getState');
      }
    });
  }

  wireUIEvents();
  bindSocketEvents();
})();
