(() => {
  'use strict';

  const el = {
    view: document.getElementById('flappyGameView'),
    canvas: document.getElementById('flappyCanvas'),
    scoreBadge: document.getElementById('flappyScoreBadge'),
    coinsBadge: document.getElementById('flappyCoinsBadge'),
    bestBadge: document.getElementById('flappyBestBadge'),
    overlay: document.getElementById('flappyOverlay'),
    overlayTitle: document.getElementById('flappyOverlayTitle'),
    overlaySub: document.getElementById('flappyOverlaySub'),
    startBtn: document.getElementById('flappyStartBtn'),
    exitBtn: document.getElementById('flappyExitBtn'),
    bonusNote: document.getElementById('flappyBonusNote'),
    lbList: document.getElementById('flappyLeaderboardList'),
  };

  if (!el.view || !el.canvas) return;
  const ctx = el.canvas.getContext('2d');
  const W = 360;
  const H = 420;
  const GROUND_H = 54;
  const PLAY_H = H - GROUND_H;
  const DPR = Math.min(window.devicePixelRatio || 1, 2);

  function syncFlappyCanvasDpr() {
    const targetW = Math.round(W * DPR);
    const targetH = Math.round(H * DPR);
    if (el.canvas.width !== targetW || el.canvas.height !== targetH) {
      el.canvas.width = targetW;
      el.canvas.height = targetH;
    }
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
  }
  syncFlappyCanvasDpr();

  const birdImg = new Image();
  birdImg.src = '/img/pets/Blue-bird.webp';

  const state = {
    isTabActive: false,
    phase: 'ready', // 'ready' | 'playing' | 'gameover'
    score: 0,
    myBestScore: 0,
    hasBlueBird: false,
    top5: [],
    startedAt: 0,
    birdY: PLAY_H * 0.45,
    birdVy: 0,
    flapParity: 1, // Đảo 0 <-> 1 mỗi lần nhảy: 0 dùng frame [0,1], 1 dùng frame [2,3]
    flapTimer: 0,
    pipes: [], // { x, gapY, gapH, passed }
    spawnDist: 0,
    scrollCloud: 0,
    scrollHill: 0,
    scrollGround: 0,
    popTexts: [], // { x, y, text, life }
    rafId: 0,
    lastTs: 0,
    boundSocket: null,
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

  function calcCurrentCoins(score) {
    const base = Math.floor(score / 10) * 20;
    return state.hasBlueBird ? Math.floor(base * 1.2) : base;
  }

  function updateHUD() {
    if (el.scoreBadge) el.scoreBadge.textContent = `🎯 Điểm: ${state.score}`;
    if (el.coinsBadge) el.coinsBadge.textContent = `💰 Thưởng: ${formatNumber(calcCurrentCoins(state.score))} Xu`;
    if (el.bestBadge) el.bestBadge.textContent = `🏆 Kỷ lục: ${Math.max(state.myBestScore, state.score)}`;
    if (el.bonusNote) {
      el.bonusNote.textContent = state.hasBlueBird ? '10 ống = 24 Xu (+20% Chim Xanh)' : '10 ống = 20 Xu';
    }
  }

  function renderLeaderboard() {
    if (!el.lbList) return;
    const list = Array.isArray(state.top5) ? state.top5 : [];
    if (!list.length) {
      el.lbList.innerHTML = '<div class="bc-muted">Chưa có kỷ lục nào. Hãy bay mở màn!</div>';
      return;
    }
    const myId = bridge()?.getTelegramId?.() || null;
    const medals = ['🥇', '🥈', '🥉', '#4', '#5'];
    el.lbList.innerHTML = list
      .slice(0, 5)
      .map((item, idx) => {
        const isMe = myId && String(item.telegramId) === String(myId);
        return (
          `<div class="flappy-lb-row${isMe ? ' is-me' : ''}">` +
          `<div class="flappy-lb-left">` +
          `<span>${medals[idx] || `#${idx + 1}`}</span>` +
          `<span class="flappy-lb-name">${escapeHtml(item.playerName)}</span>` +
          `</div>` +
          `<span class="flappy-lb-score">${Number(item.score || 0)} ống · +${formatNumber(item.coinsEarned)} Xu</span>` +
          `</div>`
        );
      })
      .join('');
  }

  function resetRound() {
    state.score = 0;
    state.birdY = PLAY_H * 0.45;
    state.birdVy = 0;
    state.flapParity = 1;
    state.flapTimer = 0;
    state.pipes = [];
    state.spawnDist = 0;
    state.popTexts = [];
    updateHUD();
  }

  function returnToMenu() {
    resetRound();
    state.phase = 'ready';
    if (el.overlayTitle) el.overlayTitle.textContent = '🐦 Chim Xanh Ghibli';
    if (el.overlaySub) {
      el.overlaySub.textContent = 'Chạm màn hình hoặc nhấn Space để bay qua ống cống. Mỗi 10 ống = +20 Xu!';
    }
    if (el.startBtn) el.startBtn.textContent = '▶ Bắt đầu bay';
    if (el.exitBtn) el.exitBtn.hidden = true;
    if (el.overlay) el.overlay.hidden = false;
    startLoop();
  }

  function startRound() {
    resetRound();
    state.phase = 'playing';
    state.startedAt = Date.now();
    state.flapParity = 0;
    state.flapTimer = 0.24;
    state.birdVy = -265;
    if (el.exitBtn) el.exitBtn.hidden = true;
    if (el.overlay) el.overlay.hidden = true;
    startLoop();
  }

  function flap() {
    if (!state.isTabActive) return;
    if (state.phase === 'ready') {
      startRound();
      return;
    }
    if (state.phase === 'playing') {
      state.birdVy = -265;
      state.flapParity = 1 - state.flapParity;
      state.flapTimer = 0.24;
    }
  }

  function triggerGameOver() {
    if (state.phase !== 'playing') return;
    state.phase = 'gameover';
    state.flapTimer = 0;
    const durationMs = Math.max(0, Date.now() - state.startedAt);
    const estCoins = calcCurrentCoins(state.score);

    if (el.overlayTitle) el.overlayTitle.textContent = `💥 Kết thúc · ${state.score} ống!`;
    if (el.overlaySub) {
      el.overlaySub.textContent =
        estCoins > 0
          ? `Đang quy đổi +${formatNumber(estCoins)} Xu vào ví...`
          : `Bạn cần vượt qua 10 ống cống để nhận +20 Xu (đã đạt ${state.score}/10).`;
    }
    if (el.startBtn) el.startBtn.textContent = '🔄 Bay lại';
    if (el.exitBtn) el.exitBtn.hidden = false;
    if (el.overlay) el.overlay.hidden = false;

    const sock = bridge()?.getSocket?.();
    if (sock?.connected && bridge()?.isAuthenticated?.()) {
      sock.emit('flappy:submitScore', { score: state.score, durationMs });
    }
  }

  function spawnPipe() {
    const gapH = Math.max(122, 148 - Math.min(26, Math.floor(state.score / 5) * 3));
    const minY = 58 + gapH / 2;
    const maxY = PLAY_H - 58 - gapH / 2;
    const gapY = minY + Math.random() * Math.max(20, maxY - minY);
    state.pipes.push({
      x: W + 32,
      gapY,
      gapH,
      passed: false,
    });
  }

  function drawGhibliParallax() {
    // 1. Bầu trời Ghibli dịu ấm
    const sky = ctx.createLinearGradient(0, 0, 0, PLAY_H);
    sky.addColorStop(0, '#5ec2e6');
    sky.addColorStop(0.55, '#bae6fd');
    sky.addColorStop(1, '#fef3c7');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, PLAY_H);

    // Mặt trời ấm áp
    ctx.fillStyle = 'rgba(254, 240, 138, 0.72)';
    ctx.beginPath();
    ctx.arc(290, 68, 30, 0, Math.PI * 2);
    ctx.fill();

    // 2. Mây trắng Ghibli trôi lặp vô tận
    const cloudSpan = 420;
    const cOff = -(state.scrollCloud % cloudSpan);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
    for (let rep = 0; rep < 2; rep++) {
      const bx = cOff + rep * cloudSpan;
      for (const c of [
        { x: 55, y: 66, r: 22 },
        { x: 185, y: 48, r: 18 },
        { x: 315, y: 82, r: 24 },
      ]) {
        const cx = bx + c.x;
        ctx.beginPath();
        ctx.arc(cx, c.y, c.r, 0, Math.PI * 2);
        ctx.arc(cx + c.r * 0.85, c.y + 4, c.r * 0.78, 0, Math.PI * 2);
        ctx.arc(cx - c.r * 0.8, c.y + 5, c.r * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Đồi núi xa xanh ngọc Ghibli (lặp vô tận)
    const hillSpan = 360;
    const hOff = -(state.scrollHill % hillSpan);
    ctx.fillStyle = '#6ee7b7';
    for (let rep = 0; rep < 2; rep++) {
      const bx = hOff + rep * hillSpan;
      ctx.beginPath();
      ctx.moveTo(bx, PLAY_H);
      ctx.quadraticCurveTo(bx + 90, PLAY_H - 96, bx + 180, PLAY_H - 36);
      ctx.quadraticCurveTo(bx + 270, PLAY_H - 112, bx + 360, PLAY_H);
      ctx.closePath();
      ctx.fill();
    }

    // 4. Đồi cỏ gần & rặng cây tròn Ghibli
    const nearSpan = 360;
    const nOff = -(state.scrollGround * 0.55 % nearSpan);
    ctx.fillStyle = '#34d399';
    for (let rep = 0; rep < 2; rep++) {
      const bx = nOff + rep * nearSpan;
      ctx.beginPath();
      ctx.moveTo(bx, PLAY_H);
      ctx.quadraticCurveTo(bx + 120, PLAY_H - 58, bx + 240, PLAY_H - 22);
      ctx.quadraticCurveTo(bx + 300, PLAY_H - 52, bx + 360, PLAY_H);
      ctx.closePath();
      ctx.fill();

      // Cây tròn Ghibli
      ctx.fillStyle = '#15803d';
      for (const tx of [48, 168, 288]) {
        ctx.beginPath();
        ctx.arc(bx + tx, PLAY_H - 18, 17, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#34d399';
    }
  }

  function drawPipes() {
    const pipeW = 50;
    for (const p of state.pipes) {
      const topH = Math.max(16, p.gapY - p.gapH / 2);
      const botY = p.gapY + p.gapH / 2;
      const botH = Math.max(16, PLAY_H - botY);

      const grad = ctx.createLinearGradient(p.x, 0, p.x + pipeW, 0);
      grad.addColorStop(0, '#2e7d32');
      grad.addColorStop(0.35, '#66bb6a');
      grad.addColorStop(1, '#1b5e20');

      // Ống trên
      ctx.fillStyle = grad;
      ctx.fillRect(p.x, 0, pipeW, topH);
      ctx.fillRect(p.x - 4, topH - 18, pipeW + 8, 18);
      ctx.strokeStyle = '#14532d';
      ctx.lineWidth = 2;
      ctx.strokeRect(p.x, -1, pipeW, topH + 1);
      ctx.strokeRect(p.x - 4, topH - 18, pipeW + 8, 18);

      // Ống dưới
      ctx.fillStyle = grad;
      ctx.fillRect(p.x, botY, pipeW, botH);
      ctx.fillRect(p.x - 4, botY, pipeW + 8, 18);
      ctx.strokeRect(p.x, botY, pipeW, botH + 1);
      ctx.strokeRect(p.x - 4, botY, pipeW + 8, 18);

      // Điểm nhấn rêu Ghibli trên nắp ống
      ctx.fillStyle = '#bef264';
      ctx.fillRect(p.x + 2, topH - 15, 14, 4);
      ctx.fillRect(p.x + 2, botY + 3, 14, 4);
    }
  }

  function drawGround() {
    ctx.fillStyle = '#16a34a';
    ctx.fillRect(0, PLAY_H, W, 12);
    ctx.fillStyle = '#92400e';
    ctx.fillRect(0, PLAY_H + 12, W, GROUND_H - 12);

    // Gờ cỏ lặp vô tận
    const step = 24;
    const off = -(state.scrollGround % step);
    ctx.fillStyle = '#4ade80';
    for (let x = off - step; x < W + step; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, PLAY_H + 12);
      ctx.lineTo(x + 12, PLAY_H + 2);
      ctx.lineTo(x + 24, PLAY_H + 12);
      ctx.fill();
    }
  }

  function drawBird(t) {
    const birdX = 86;
    const size = 64;
    let frame = 0;
    if (state.phase === 'playing') {
      const baseFrame = state.flapParity === 0 ? 0 : 2;
      frame = state.flapTimer > 0
        ? (state.flapTimer > 0.12 ? baseFrame : baseFrame + 1)
        : baseFrame;
    }
    const rot = state.phase === 'playing'
      ? Math.max(-0.45, Math.min(0.65, state.birdVy / 460))
      : Math.sin(t * 4) * 0.06;

    ctx.save();
    ctx.translate(birdX, state.birdY);
    ctx.rotate(rot);
    if (birdImg.complete && birdImg.naturalWidth > 0) {
      const fw = birdImg.naturalWidth / 4;
      const fh = birdImg.naturalHeight / 6;
      // Dùng hàng thứ 4 (index 3) của sprite sheet 6x4 Chim Xanh theo từng cặp frame khi nhảy
      ctx.drawImage(birdImg, frame * fw, 3 * fh, fw, fh, -size / 2, -size / 2, size, size);
    } else {
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function step(nowMs) {
    if (!state.isTabActive || document.hidden) {
      state.rafId = 0;
      return;
    }
    const dt = Math.min(0.04, Math.max(0.001, (nowMs - state.lastTs) / 1000));
    state.lastTs = nowMs;
    const t = nowMs / 1000;

    if (state.phase === 'ready') {
      state.scrollCloud += 14 * dt;
      state.scrollHill += 24 * dt;
      state.scrollGround += 75 * dt;
      state.birdY = PLAY_H * 0.44 + Math.sin(t * 4) * 8;
    } else if (state.phase === 'playing') {
      const speed = Math.min(185, 132 + state.score * 1.1);
      state.scrollCloud += 18 * dt;
      state.scrollHill += 34 * dt;
      state.scrollGround += speed * dt;

      state.birdVy += 760 * dt;
      state.birdY += state.birdVy * dt;
      if (state.flapTimer > 0) {
        state.flapTimer = Math.max(0, state.flapTimer - dt);
      }

      state.spawnDist += speed * dt;
      if (state.spawnDist >= 196) {
        state.spawnDist = 0;
        spawnPipe();
      }

      const birdX = 86;
      const hitR = 20;
      const pipeW = 50;

      for (let i = state.pipes.length - 1; i >= 0; i--) {
        const p = state.pipes[i];
        p.x -= speed * dt;

        if (!p.passed && p.x + pipeW < birdX) {
          p.passed = true;
          state.score += 1;
          updateHUD();
          if (state.score > 0 && state.score % 10 === 0) {
            state.popTexts.push({ x: birdX, y: state.birdY - 26, text: '+20 Xu!', life: 1.1 });
          }
        }

        // Kiểm tra va chạm
        if (birdX + hitR > p.x && birdX - hitR < p.x + pipeW) {
          const topEdge = p.gapY - p.gapH / 2;
          const botEdge = p.gapY + p.gapH / 2;
          if (state.birdY - hitR < topEdge || state.birdY + hitR > botEdge) {
            triggerGameOver();
          }
        }

        if (p.x + pipeW < -20) {
          state.pipes.splice(i, 1);
        }
      }

      if (state.birdY + hitR >= PLAY_H || state.birdY - hitR <= 0) {
        state.birdY = Math.max(hitR, Math.min(PLAY_H - hitR, state.birdY));
        triggerGameOver();
      }
    }

    for (let i = state.popTexts.length - 1; i >= 0; i--) {
      const pt = state.popTexts[i];
      pt.y -= 28 * dt;
      pt.life -= dt;
      if (pt.life <= 0) state.popTexts.splice(i, 1);
    }

    syncFlappyCanvasDpr();
    drawGhibliParallax();
    drawPipes();
    drawGround();
    drawBird(t);

    if (state.phase === 'playing') {
      ctx.save();
      ctx.font = '900 24px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.strokeText(String(state.score), W / 2, 42);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(state.score), W / 2, 42);

      ctx.font = '800 15px "Be Vietnam Pro", sans-serif';
      for (const pt of state.popTexts) {
        ctx.globalAlpha = Math.max(0, Math.min(1, pt.life));
        ctx.fillStyle = '#fde047';
        ctx.strokeText(pt.text, pt.x, pt.y);
        ctx.fillText(pt.text, pt.x, pt.y);
      }
      ctx.restore();
    }

    state.rafId = requestAnimationFrame(step);
  }

  function startLoop() {
    if (state.rafId || !state.isTabActive || document.hidden) return;
    state.lastTs = performance.now();
    state.rafId = requestAnimationFrame(step);
  }

  function stopLoop() {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
  }

  function bindSocketEvents() {
    const sock = bridge()?.getSocket?.();
    if (!sock || state.boundSocket === sock) return;
    state.boundSocket = sock;

    sock.on('flappy:leaderboard', (data) => {
      if (Array.isArray(data?.top5)) state.top5 = data.top5;
      if (Number.isFinite(Number(data?.myBestScore))) state.myBestScore = Number(data.myBestScore);
      if (typeof data?.hasBlueBird === 'boolean') state.hasBlueBird = data.hasBlueBird;
      updateHUD();
      renderLeaderboard();
    });

    sock.on('flappy:result', (res) => {
      if (Array.isArray(res?.top5)) state.top5 = res.top5;
      if (Number.isFinite(Number(res?.myBestScore))) state.myBestScore = Number(res.myBestScore);
      if (typeof res?.hasBlueBird === 'boolean') state.hasBlueBird = res.hasBlueBird;
      updateHUD();
      renderLeaderboard();
      if (el.overlaySub && res) {
        const bonusTxt = res.hasBlueBird ? ' (gồm +20% Chim Xanh)' : '';
        el.overlaySub.textContent =
          res.coinsEarned > 0
            ? `🎉 Nhận +${formatNumber(res.coinsEarned)} Xu${bonusTxt}! Kỷ lục của bạn: ${res.myBestScore} ống.`
            : `Đạt ${res.score} ống (cần tối thiểu 10 ống = +20 Xu). Kỷ lục của bạn: ${res.myBestScore} ống.`;
      }
    });
  }

  el.canvas.addEventListener('pointerdown', (evt) => {
    evt.preventDefault();
    flap();
  });
  el.startBtn?.addEventListener('click', (evt) => {
    evt.stopPropagation();
    startRound();
  });
  el.exitBtn?.addEventListener('click', (evt) => {
    evt.stopPropagation();
    returnToMenu();
  });
  document.addEventListener('keydown', (evt) => {
    if (!state.isTabActive || el.view.hidden) return;
    if (evt.code === 'Space' || evt.key === ' ') {
      evt.preventDefault();
      if (state.phase === 'gameover' || state.phase === 'ready') startRound();
      else flap();
    }
  });

  window.addEventListener('gems-flappy-tab-active', (evt) => {
    state.isTabActive = Boolean(evt?.detail?.active);
    if (state.isTabActive) {
      bindSocketEvents();
      const sock = bridge()?.getSocket?.();
      if (sock?.connected && bridge()?.isAuthenticated?.()) {
        sock.emit('flappy:getLeaderboard');
      }
      startLoop();
    } else {
      stopLoop();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopLoop();
    else if (state.isTabActive) startLoop();
  });

  window.addEventListener('gems-game-bridge-ready', bindSocketEvents);
  window.addEventListener('gems-game-auth-updated', () => {
    bindSocketEvents();
    if (state.isTabActive && bridge()?.isAuthenticated?.()) {
      bridge()?.getSocket?.()?.emit('flappy:getLeaderboard');
    }
  });

  bindSocketEvents();
  updateHUD();
  renderLeaderboard();
})();
