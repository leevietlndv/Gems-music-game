(function () {
  'use strict';
  var body = document.body;
  var canvas = document.getElementById('xmasSnowCanvas');
  var toggle = document.getElementById('xmasSnowToggle');
  if (!body || !canvas || !toggle || !canvas.getContext) return;

  var ctx = canvas.getContext('2d');
  if (!ctx) return;
  var active = false;
  var activeTheme = '';
  var enabled = true;
  var rafId = 0;
  var flakes = [];
  var embers = [];
  var width = 0;
  var height = 0;
  var dpr = 1;
  var lastFrame = 0;
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

  function isSnowTheme(theme) {
    return theme === 'christmas' || theme === 'christmas_victorian';
  }
  function isVictorian() { return activeTheme === 'christmas_victorian'; }

  function setToggleUI() {
    if (isVictorian()) {
      toggle.textContent = enabled ? '❄️ Tuyết đêm Đông: Bật' : '❄️ Tuyết đêm Đông: Tắt';
    } else {
      toggle.textContent = enabled ? '❄ Tuyết rơi: Bật' : '❄ Tuyết rơi: Tắt';
    }
    toggle.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    toggle.setAttribute('aria-label', enabled ? 'Tắt hiệu ứng tuyết rơi' : 'Bật hiệu ứng tuyết rơi');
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
    createFlakes();
    if (active && enabled && reducedMotion && reducedMotion.matches) drawStatic();
  }

  function createFlakes() {
    var mobile = width <= 600;
    var victorian = isVictorian();
    var count = victorian
      ? Math.max(mobile ? 16 : 28, Math.min(mobile ? 24 : 42, Math.round(width / (mobile ? 18 : 19))))
      : Math.max(12, Math.min(mobile ? 22 : 42, Math.round(width / (mobile ? 19 : 17))));
    flakes = [];
    embers = [];

    for (var i = 0; i < count; i++) {
      var crystal = victorian && i % 4 === 0;
      flakes.push({
        x: Math.random() * width,
        y: Math.random() * height,
        radius: victorian
          ? (crystal
              ? (mobile ? 3.8 + Math.random() * 1.8 : 4.6 + Math.random() * 2.4)
              : (mobile ? 1.0 + Math.random() * 1.3 : 1.2 + Math.random() * 1.8))
          : (mobile ? (1 + Math.random() * 1.5) : (1.1 + Math.random() * 2)),
        speed: victorian
          ? (crystal ? 0.28 + Math.random() * 0.24 : 0.24 + Math.random() * 0.36)
          : (0.28 + Math.random() * 0.52),
        drift: (Math.random() - 0.5) * (victorian ? 0.28 : 0.34),
        phase: Math.random() * Math.PI * 2,
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.018,
        alpha: victorian ? (crystal ? 0.58 + Math.random() * 0.3 : 0.44 + Math.random() * 0.34) : (0.42 + Math.random() * 0.38),
        crystal: crystal
      });
    }

    if (victorian) {
      var emberCount = mobile ? 10 : Math.max(14, Math.min(26, Math.round(width / 42)));
      for (var j = 0; j < emberCount; j++) {
        embers.push({
          x: Math.random() * width,
          y: Math.random() * height,
          radius: 0.6 + Math.random() * (mobile ? 0.9 : 1.25),
          phase: Math.random() * Math.PI * 2,
          pulse: 0.007 + Math.random() * 0.012,
          alpha: 0.18 + Math.random() * 0.38
        });
      }
    }
  }

  function flakeColor(alpha) {
    return isVictorian()
      ? 'rgba(250, 242, 226, ' + alpha + ')'
      : 'rgba(255, 255, 255, ' + alpha + ')';
  }

  function drawSixPointCrystal(f) {
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(f.angle);
    ctx.strokeStyle = flakeColor(f.alpha);
    ctx.lineWidth = Math.max(0.9, f.radius * 0.18);
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(247, 217, 140, 0.35)';
    ctx.shadowBlur = 4;

    var r = f.radius;
    for (var k = 0; k < 6; k++) {
      ctx.save();
      ctx.rotate((Math.PI * k) / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -r);
      ctx.moveTo(0, -r * 0.58);
      ctx.lineTo(-r * 0.26, -r * 0.78);
      ctx.moveTo(0, -r * 0.58);
      ctx.lineTo(r * 0.26, -r * 0.78);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  function drawEmbers(timestamp) {
    if (!isVictorian() || !embers.length) return;
    embers.forEach(function (e) {
      var pulse = 0.5 + 0.5 * Math.sin(timestamp * e.pulse + e.phase);
      ctx.globalAlpha = e.alpha * (0.35 + pulse * 0.65);
      ctx.fillStyle = '#F7D98C';
      ctx.shadowColor = 'rgba(242, 192, 94, 0.75)';
      ctx.shadowBlur = 4 + pulse * 4;
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.radius * (0.75 + pulse * 0.4), 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }

  function drawFlakeItem(f) {
    if (f.crystal) {
      drawSixPointCrystal(f);
      return;
    }
    ctx.beginPath();
    ctx.fillStyle = flakeColor(f.alpha);
    ctx.shadowColor = isVictorian() ? 'rgba(247, 226, 184, 0.38)' : 'rgba(255, 255, 255, 0.48)';
    ctx.shadowBlur = 3;
    ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  function clear() { ctx.clearRect(0, 0, width, height); }

  function drawStatic() {
    if (!active || !enabled) return;
    clear();
    flakes.forEach(drawFlakeItem);
    drawEmbers(0);
  }

  function frame(timestamp) {
    if (!active || !enabled || (reducedMotion && reducedMotion.matches)) { rafId = 0; return; }
    if (timestamp - lastFrame < 28) { rafId = requestAnimationFrame(frame); return; }
    lastFrame = timestamp;
    clear();
    flakes.forEach(function (f) {
      f.y += f.speed;
      f.x += f.drift + Math.sin(timestamp / (isVictorian() ? 2200 : 1900) + f.phase) * (isVictorian() ? 0.12 : 0.12);
      if (f.crystal) f.angle += f.spin;
      if (f.y > height + 10) { f.y = -10; f.x = Math.random() * width; }
      if (f.x < -10) f.x = width + 10;
      if (f.x > width + 10) f.x = -10;
      drawFlakeItem(f);
    });
    drawEmbers(timestamp);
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
    var theme = body.getAttribute('data-theme') || '';
    var shouldBeActive = isSnowTheme(theme);
    if (shouldBeActive && (!active || activeTheme !== theme)) {
      active = true;
      activeTheme = theme;
      enabled = true;
      setToggleUI();
      resizeCanvas();
      startAnimation();
    } else if (!shouldBeActive && active) {
      active = false;
      activeTheme = '';
      enabled = true;
      setToggleUI();
      stopAnimation();
    }
  }

  toggle.addEventListener('click', function () {
    if (!active) return;
    enabled = !enabled;
    setToggleUI();
    if (enabled) startAnimation();
    else stopAnimation();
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
  setToggleUI();
  syncTheme();
})();
