(function () {
  'use strict';
  var body = document.body;
  var canvas = document.getElementById('xmasSnowCanvas');
  var toggle = document.getElementById('xmasSnowToggle');
  if (!body || !canvas || !toggle || !canvas.getContext) return;
  var ctx = canvas.getContext('2d');
  if (!ctx) return;

  var active = false;
  var enabled = true;
  var rafId = 0;
  var width = 1, height = 1, dpr = 1, lastFrame = 0;
  var petals = [], sparks = [];
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  var mobileQuery = window.matchMedia && window.matchMedia('(max-width: 600px)');

  function setToggleUI() {
    toggle.textContent = enabled ? '🌼 Hoa mai xuân: Bật' : '🌼 Hoa mai xuân: Tắt';
    toggle.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    toggle.setAttribute('aria-label', enabled ? 'Tắt hiệu ứng hoa mai mùa xuân' : 'Bật hiệu ứng hoa mai mùa xuân');
  }

  function makeParticles() {
    var mobile = mobileQuery ? mobileQuery.matches : width <= 600;
    var petalCount = mobile ? 12 : Math.max(18, Math.min(32, Math.round(width / 38)));
    var sparkCount = mobile ? 14 : Math.max(22, Math.min(44, Math.round(width / 28)));
    petals = [];
    sparks = [];
    for (var i = 0; i < petalCount; i++) {
      var isFullBlossom = (i % 3 === 0);
      petals.push({
        x: Math.random() * width,
        y: Math.random() * height,
        kind: isFullBlossom ? 'blossom' : 'petal',
        size: isFullBlossom
          ? (mobile ? 4.6 + Math.random() * 2.2 : 5.4 + Math.random() * 2.8)
          : (mobile ? 3.2 + Math.random() * 2.0 : 3.8 + Math.random() * 2.6),
        speed: 0.26 + Math.random() * (mobile ? 0.36 : 0.52),
        drift: (Math.random() - 0.5) * 0.44,
        phase: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * (isFullBlossom ? 0.022 : 0.036),
        angle: Math.random() * Math.PI * 2,
        tilt: 0.65 + Math.random() * 0.35,
        alpha: 0.62 + Math.random() * 0.32
      });
    }
    for (var j = 0; j < sparkCount; j++) {
      sparks.push({
        x: Math.random() * width,
        y: Math.random() * height,
        radius: 0.5 + Math.random() * (mobile ? 0.95 : 1.35),
        phase: Math.random() * Math.PI * 2,
        pulse: 0.008 + Math.random() * 0.014,
        alpha: 0.24 + Math.random() * 0.48
      });
    }
  }

  function resizeCanvas() {
    width = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
    height = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
    dpr = Math.min(window.devicePixelRatio || 1, 1.4);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    makeParticles();
    if (active && enabled && reducedMotion && reducedMotion.matches) drawStatic();
  }

  function drawFivePetalMai(size) {
    for (var k = 0; k < 5; k++) {
      ctx.save();
      ctx.rotate((Math.PI * 2 * k) / 5);
      ctx.beginPath();
      ctx.moveTo(0, -size * 0.14);
      ctx.bezierCurveTo(-size * 0.44, -size * 0.45, -size * 0.40, -size * 0.98, 0, -size);
      ctx.bezierCurveTo(size * 0.40, -size * 0.98, size * 0.44, -size * 0.45, 0, -size * 0.14);
      ctx.closePath();
      ctx.fillStyle = k % 2 === 0 ? '#FAD65B' : '#F2BE35';
      ctx.fill();
      ctx.restore();
    }
    // Nhụy hoa mai đỏ son & tâm vàng ròng
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1.1, size * 0.22), 0, Math.PI * 2);
    ctx.fillStyle = '#C81E2B';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(0.6, size * 0.11), 0, Math.PI * 2);
    ctx.fillStyle = '#FFF4B8';
    ctx.fill();
  }

  function drawSingleMaiPetal(size, tilt) {
    ctx.scale(1, tilt);
    ctx.beginPath();
    ctx.moveTo(0, size * 0.85);
    ctx.bezierCurveTo(-size * 0.68, size * 0.25, -size * 0.58, -size * 0.78, 0, -size * 0.92);
    ctx.bezierCurveTo(size * 0.58, -size * 0.78, size * 0.68, size * 0.25, 0, size * 0.85);
    ctx.closePath();
    ctx.fillStyle = '#F7CF52';
    ctx.fill();
  }

  function drawPetal(p, alpha) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.globalAlpha = alpha;
    ctx.shadowColor = 'rgba(247, 207, 82, 0.42)';
    ctx.shadowBlur = 5;
    if (p.kind === 'blossom') {
      drawFivePetalMai(p.size);
    } else {
      drawSingleMaiPetal(p.size, p.tilt);
    }
    ctx.shadowBlur = 0;
    ctx.restore();
  }

  function drawSparks(timestamp) {
    sparks.forEach(function (s) {
      var pulse = 0.5 + 0.5 * Math.sin(timestamp * s.pulse + s.phase);
      var alpha = s.alpha * (0.35 + pulse * 0.65);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#FFEAAC';
      ctx.shadowColor = 'rgba(255, 208, 84, 0.85)';
      ctx.shadowBlur = 4 + pulse * 4;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius * (0.72 + pulse * 0.45), 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }

  function clear() { ctx.clearRect(0, 0, width, height); }

  function drawStatic() {
    if (!active || !enabled) return;
    clear();
    petals.forEach(function (p) { drawPetal(p, p.alpha); });
    drawSparks(0);
  }

  function frame(timestamp) {
    if (!active || !enabled || (reducedMotion && reducedMotion.matches)) { rafId = 0; return; }
    if (timestamp - lastFrame < 32) { rafId = requestAnimationFrame(frame); return; }
    lastFrame = timestamp;
    clear();
    petals.forEach(function (p) {
      p.y += p.speed;
      p.x += p.drift + Math.sin(timestamp / 1850 + p.phase) * 0.2;
      p.angle += p.spin;
      if (p.y > height + 14) { p.y = -14; p.x = Math.random() * width; }
      if (p.x < -14) p.x = width + 14;
      if (p.x > width + 14) p.x = -14;
      drawPetal(p, p.alpha);
    });
    drawSparks(timestamp);
    rafId = requestAnimationFrame(frame);
  }

  function stopAnimation() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    clear();
  }

  function startAnimation() {
    stopAnimation();
    if (!active || !enabled) return;
    if (reducedMotion && reducedMotion.matches) { drawStatic(); return; }
    lastFrame = 0;
    rafId = requestAnimationFrame(frame);
  }

  function syncTheme() {
    var isTet = body.getAttribute('data-theme') === 'tet_vietnam';
    if (isTet && !active) {
      active = true;
      enabled = true;
      setToggleUI();
      resizeCanvas();
      startAnimation();
    } else if (!isTet && active) {
      active = false;
      enabled = true;
      stopAnimation();
    }
  }

  toggle.addEventListener('click', function () {
    if (!active) return;
    enabled = !enabled;
    setToggleUI();
    if (enabled) startAnimation(); else stopAnimation();
  });

  window.addEventListener('resize', function () {
    if (!active) return;
    resizeCanvas();
    startAnimation();
  }, { passive: true });

  if (reducedMotion) {
    var onMotionChange = function () { if (active && enabled) startAnimation(); };
    if (typeof reducedMotion.addEventListener === 'function') reducedMotion.addEventListener('change', onMotionChange);
    else if (typeof reducedMotion.addListener === 'function') reducedMotion.addListener(onMotionChange);
  }

  var observer = new MutationObserver(syncTheme);
  observer.observe(body, { attributes: true, attributeFilter: ['data-theme'] });
  syncTheme();
})();
