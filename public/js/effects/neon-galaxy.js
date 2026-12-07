(function () {
  'use strict';

  var body = document.body;
  var canvas = document.getElementById('neonGalaxyCanvas');
  var header = document.querySelector('.header');
  if (!body || !canvas || !header || !canvas.getContext) return;

  var ctx = canvas.getContext('2d');
  if (!ctx) return;

  var active = false;
  var enabled = true;
  var rafId = 0;
  var width = 1;
  var height = 1;
  var dpr = 1;
  var lastTimestamp = 0;
  var nextMeteorAt = 0;

  var stars = [];
  var meteors = [];
  var nebulaCanvas = null;

  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

  var STAR_PALETTE = [
    { r: 255, g: 255, b: 255 }, // Trắng ánh sao
    { r: 245, g: 241, b: 255 }, // Trắng tím nhạt
    { r: 156, g: 246, b: 255 }, // Cyan thiên hà
    { r: 218, g: 196, b: 255 }, // Tím lavender
    { r: 255, g: 206, b: 246 }  // Hồng tinh vân nhẹ
  ];

  function applyHeaderButtonState() {
    if (!active) {
      header.removeAttribute('role');
      header.removeAttribute('tabindex');
      header.removeAttribute('aria-pressed');
      header.removeAttribute('aria-label');
      header.removeAttribute('title');
      header.removeAttribute('data-galaxy-active');
      return;
    }

    header.setAttribute('role', 'button');
    header.setAttribute('tabindex', '0');
    header.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    header.setAttribute(
      'aria-label',
      enabled
        ? 'GEMS Radio — Bấm để tắt hiệu ứng thiên hà'
        : 'GEMS Radio — Bấm để bật hiệu ứng thiên hà'
    );
    header.setAttribute(
      'title',
      enabled
        ? '✨ Hiệu ứng thiên hà: Đang bật (Bấm để tắt)'
        : '✨ Hiệu ứng thiên hà: Đang tắt (Bấm để bật)'
    );
    header.setAttribute('data-galaxy-active', enabled ? 'true' : 'false');
  }

  function buildNebulaLayer() {
    var offscreen = document.createElement('canvas');
    offscreen.width = Math.max(1, Math.round(width * dpr));
    offscreen.height = Math.max(1, Math.round(height * dpr));
    var nctx = offscreen.getContext('2d');
    if (!nctx) return null;

    nctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    nctx.clearRect(0, 0, width, height);

    // Dải ngân hà chéo mềm mại (tím - cyan - hồng tinh vân) xuyên qua cả vùng trung tâm dưới các tấm kính
    nctx.save();
    nctx.translate(width * 0.5, height * 0.45);
    nctx.rotate(-0.42);
    var bandRadius = Math.max(width, height) * 0.76;
    var bandGrad = nctx.createRadialGradient(0, 0, 8, 0, 0, bandRadius);
    bandGrad.addColorStop(0, 'rgba(139, 92, 246, 0.22)');
    bandGrad.addColorStop(0.35, 'rgba(0, 229, 255, 0.11)');
    bandGrad.addColorStop(0.70, 'rgba(255, 79, 216, 0.06)');
    bandGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    nctx.scale(1.55, 0.44);
    nctx.fillStyle = bandGrad;
    nctx.beginPath();
    nctx.arc(0, 0, bandRadius, 0, Math.PI * 2);
    nctx.fill();
    nctx.restore();

    // Các đám mây tinh vân sâu ở các góc và xen kẽ sau lưng cột thẻ kính trung tâm
    var clouds = [
      { x: width * 0.16, y: height * 0.22, r: Math.max(width, height) * 0.36, color: 'rgba(139, 92, 246, 0.14)' },
      { x: width * 0.84, y: height * 0.28, r: Math.max(width, height) * 0.32, color: 'rgba(0, 229, 255, 0.11)' },
      { x: width * 0.46, y: height * 0.30, r: Math.min(width, 460) * 0.55, color: 'rgba(0, 229, 255, 0.10)' },
      { x: width * 0.54, y: height * 0.66, r: Math.min(width, 460) * 0.58, color: 'rgba(255, 79, 216, 0.085)' },
      { x: width * 0.22, y: height * 0.78, r: Math.max(width, height) * 0.30, color: 'rgba(99, 102, 241, 0.10)' },
      { x: width * 0.80, y: height * 0.76, r: Math.max(width, height) * 0.34, color: 'rgba(255, 79, 216, 0.08)' }
    ];

    for (var i = 0; i < clouds.length; i++) {
      var c = clouds[i];
      var g = nctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, c.r);
      g.addColorStop(0, c.color);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      nctx.fillStyle = g;
      nctx.beginPath();
      nctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
      nctx.fill();
    }

    return offscreen;
  }

  function createStars() {
    var mobile = width <= 600;
    var area = width * height;
    var targetCount = mobile
      ? Math.max(75, Math.min(115, Math.round(area / 4200)))
      : Math.max(130, Math.min(220, Math.round(area / 7800)));

    stars = [];
    for (var i = 0; i < targetCount; i++) {
      var palette = STAR_PALETTE[Math.floor(Math.random() * STAR_PALETTE.length)];
      var isBright = Math.random() < 0.15;
      var radius = isBright
        ? (mobile ? 1.15 + Math.random() * 0.85 : 1.25 + Math.random() * 1.15)
        : (0.45 + Math.random() * 0.95);

      stars.push({
        x: Math.random() * width,
        y: Math.random() * height,
        radius: radius,
        r: palette.r,
        g: palette.g,
        b: palette.b,
        baseAlpha: isBright ? 0.52 + Math.random() * 0.28 : 0.20 + Math.random() * 0.42,
        ampAlpha: isBright ? 0.28 + Math.random() * 0.20 : 0.14 + Math.random() * 0.26,
        twinkleSpeed: 0.0009 + Math.random() * 0.0024,
        phase: Math.random() * Math.PI * 2,
        driftX: (Math.random() - 0.5) * 0.04,
        driftY: (Math.random() - 0.5) * 0.03,
        sparkle: isBright
      });
    }
  }

  function resizeCanvas() {
    width = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
    height = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    nebulaCanvas = buildNebulaLayer();
    createStars();

    if (active && enabled && reducedMotion && reducedMotion.matches) {
      drawStaticScene();
    }
  }

  function clearCanvas() {
    ctx.clearRect(0, 0, width, height);
  }

  function scheduleNextMeteor(now, quick) {
    var delay = quick
      ? (450 + Math.random() * 650)
      : (1600 + Math.random() * 2700);
    nextMeteorAt = now + delay;
  }

  function spawnMeteor() {
    if (meteors.length >= 3) return;

    // Ưu tiên bay chéo từ trên xuống (trái -> phải hoặc phải -> trái)
    var fromLeft = Math.random() < 0.62;
    var baseAngle = fromLeft
      ? (Math.PI * (0.16 + Math.random() * 0.10))   // ~29° - 47°
      : (Math.PI * (0.84 - Math.random() * 0.10));  // ~133° - 151°

    var startX = fromLeft
      ? (Math.random() * width * 0.78 - width * 0.08)
      : (width * 0.30 + Math.random() * width * 0.78);
    var startY = -20 + Math.random() * (height * 0.36);

    var speed = (width <= 600 ? 460 : 640) + Math.random() * 320; // px/giây
    var tailLength = (width <= 600 ? 95 : 145) + Math.random() * 90;
    var maxLife = 0.65 + Math.random() * 0.55; // giây
    var cyanTint = Math.random() < 0.6;

    meteors.push({
      x: startX,
      y: startY,
      vx: Math.cos(baseAngle) * speed,
      vy: Math.sin(baseAngle) * speed,
      tailLength: tailLength,
      ux: Math.cos(baseAngle),
      uy: Math.sin(baseAngle),
      age: 0,
      maxLife: maxLife,
      width: 1.4 + Math.random() * 0.9,
      cyanTint: cyanTint
    });
  }

  function drawStars(timestamp, animate) {
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];

      if (animate) {
        s.x += s.driftX;
        s.y += s.driftY;
        if (s.x < -4) s.x = width + 4;
        else if (s.x > width + 4) s.x = -4;
        if (s.y < -4) s.y = height + 4;
        else if (s.y > height + 4) s.y = -4;
      }

      var wave = Math.sin(timestamp * s.twinkleSpeed + s.phase);
      var alpha = Math.max(0.06, Math.min(1, s.baseAlpha + wave * s.ampAlpha));

      // Hào quang dịu quanh các ngôi sao sáng
      if (s.sparkle) {
        var glowRadius = s.radius * (3.2 + (wave + 1) * 0.7);
        var glow = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, glowRadius);
        glow.addColorStop(0, 'rgba(' + s.r + ',' + s.g + ',' + s.b + ',' + (alpha * 0.36).toFixed(3) + ')');
        glow.addColorStop(1, 'rgba(' + s.r + ',' + s.g + ',' + s.b + ',0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(s.x, s.y, glowRadius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Nhân ngôi sao
      ctx.fillStyle = 'rgba(' + s.r + ',' + s.g + ',' + s.b + ',' + alpha.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.fill();

      // Tia lấp lánh 4 cánh mảnh cho ngôi sao lớn khi đạt đỉnh sáng
      if (s.sparkle && wave > -0.15) {
        var rayLen = s.radius * (3.0 + (wave + 0.15) * 2.2);
        var rayAlpha = alpha * 0.55;
        ctx.strokeStyle = 'rgba(' + s.r + ',' + s.g + ',' + s.b + ',' + rayAlpha.toFixed(3) + ')';
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(s.x - rayLen, s.y);
        ctx.lineTo(s.x + rayLen, s.y);
        ctx.moveTo(s.x, s.y - rayLen);
        ctx.lineTo(s.x, s.y + rayLen);
        ctx.stroke();
      }
    }
  }

  function updateAndDrawMeteors(dtSec) {
    for (var i = meteors.length - 1; i >= 0; i--) {
      var m = meteors[i];
      m.age += dtSec;

      if (
        m.age >= m.maxLife ||
        m.x < -m.tailLength - 80 ||
        m.x > width + m.tailLength + 80 ||
        m.y > height + m.tailLength + 80
      ) {
        meteors.splice(i, 1);
        continue;
      }

      m.x += m.vx * dtSec;
      m.y += m.vy * dtSec;

      var progress = m.age / m.maxLife;
      var fade = progress < 0.16
        ? (progress / 0.16)
        : (1 - (progress - 0.16) / 0.84);
      fade = Math.max(0, Math.min(1, fade));

      var currentTail = m.tailLength * (0.55 + 0.45 * fade);
      var tailX = m.x - m.ux * currentTail;
      var tailY = m.y - m.uy * currentTail;

      var grad = ctx.createLinearGradient(m.x, m.y, tailX, tailY);
      grad.addColorStop(0, 'rgba(255, 255, 255, ' + (0.95 * fade).toFixed(3) + ')');
      if (m.cyanTint) {
        grad.addColorStop(0.22, 'rgba(0, 229, 255, ' + (0.72 * fade).toFixed(3) + ')');
        grad.addColorStop(0.62, 'rgba(139, 92, 246, ' + (0.32 * fade).toFixed(3) + ')');
      } else {
        grad.addColorStop(0.22, 'rgba(196, 168, 255, ' + (0.76 * fade).toFixed(3) + ')');
        grad.addColorStop(0.62, 'rgba(0, 229, 255, ' + (0.28 * fade).toFixed(3) + ')');
      }
      grad.addColorStop(1, 'rgba(139, 92, 246, 0)');

      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = grad;
      ctx.lineWidth = m.width;
      ctx.beginPath();
      ctx.moveTo(m.x, m.y);
      ctx.lineTo(tailX, tailY);
      ctx.stroke();

      // Đầu sao băng phát sáng
      var headGlow = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, 9);
      headGlow.addColorStop(0, 'rgba(255, 255, 255, ' + (0.92 * fade).toFixed(3) + ')');
      headGlow.addColorStop(0.4, m.cyanTint
        ? 'rgba(0, 229, 255, ' + (0.45 * fade).toFixed(3) + ')'
        : 'rgba(183, 148, 255, ' + (0.45 * fade).toFixed(3) + ')');
      headGlow.addColorStop(1, 'rgba(0, 229, 255, 0)');
      ctx.fillStyle = headGlow;
      ctx.beginPath();
      ctx.arc(m.x, m.y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawStaticScene() {
    if (!active || !enabled) return;
    clearCanvas();
    if (nebulaCanvas) {
      ctx.drawImage(nebulaCanvas, 0, 0, width, height);
    }
    drawStars(1000, false);
  }

  function frame(timestamp) {
    if (!active || !enabled || document.hidden || (reducedMotion && reducedMotion.matches)) {
      rafId = 0;
      return;
    }

    if (!lastTimestamp) {
      lastTimestamp = timestamp;
      if (!nextMeteorAt) scheduleNextMeteor(timestamp, true);
    }

    var deltaMs = timestamp - lastTimestamp;
    // Giữ nhịp ~36fps mượt nhẹ, tiết kiệm pin cho điện thoại
    if (deltaMs < 26) {
      rafId = requestAnimationFrame(frame);
      return;
    }

    var dtSec = Math.min(0.08, deltaMs / 1000);
    lastTimestamp = timestamp;

    clearCanvas();
    if (nebulaCanvas) {
      ctx.drawImage(nebulaCanvas, 0, 0, width, height);
    }

    drawStars(timestamp, true);

    if (timestamp >= nextMeteorAt) {
      spawnMeteor();
      // Đôi khi tạo mưa sao băng đôi cách nhau rất ngắn
      if (Math.random() < 0.18) {
        nextMeteorAt = timestamp + 260 + Math.random() * 280;
      } else {
        scheduleNextMeteor(timestamp, false);
      }
    }

    updateAndDrawMeteors(dtSec);
    rafId = requestAnimationFrame(frame);
  }

  function stopAnimation(shouldClear) {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastTimestamp = 0;
    if (shouldClear !== false) {
      meteors = [];
      clearCanvas();
    }
  }

  function startAnimation(quickMeteor) {
    stopAnimation(false);
    if (!active || !enabled) {
      clearCanvas();
      return;
    }
    if (reducedMotion && reducedMotion.matches) {
      drawStaticScene();
      return;
    }
    if (document.hidden) return;

    lastTimestamp = 0;
    nextMeteorAt = 0;
    if (quickMeteor) {
      nextMeteorAt = performance.now() + 380;
    }
    rafId = requestAnimationFrame(frame);
  }

  function toggleGalaxy() {
    if (!active) return;
    enabled = !enabled;
    applyHeaderButtonState();
    if (enabled) {
      resizeCanvas();
      startAnimation(true);
    } else {
      stopAnimation(true);
    }
  }

  function syncTheme() {
    var isNeonGlass = (body.getAttribute('data-theme') || '') === 'neon-glass';
    if (isNeonGlass && !active) {
      active = true;
      enabled = true;
      applyHeaderButtonState();
      resizeCanvas();
      startAnimation(true);
    } else if (!isNeonGlass && active) {
      active = false;
      enabled = true;
      applyHeaderButtonState();
      stopAnimation(true);
    }
  }

  header.addEventListener('click', function (event) {
    if (!active) return;
    if (event.target && event.target.closest && event.target.closest('#xmasSnowToggle')) return;
    toggleGalaxy();
  });

  header.addEventListener('keydown', function (event) {
    if (!active) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggleGalaxy();
    }
  });

  window.addEventListener('resize', function () {
    if (!active) return;
    resizeCanvas();
    if (enabled) startAnimation(false);
  }, { passive: true });

  document.addEventListener('visibilitychange', function () {
    if (!active || !enabled) return;
    if (document.hidden) {
      stopAnimation(false);
    } else {
      startAnimation(false);
    }
  });

  if (reducedMotion) {
    var onMotionChange = function () {
      if (active && enabled) startAnimation(false);
    };
    if (typeof reducedMotion.addEventListener === 'function') {
      reducedMotion.addEventListener('change', onMotionChange);
    } else if (typeof reducedMotion.addListener === 'function') {
      reducedMotion.addListener(onMotionChange);
    }
  }

  var observer = new MutationObserver(syncTheme);
  observer.observe(body, { attributes: true, attributeFilter: ['data-theme'] });
  syncTheme();
})();
