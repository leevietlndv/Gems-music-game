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
    toggle.textContent = enabled ? '❄ Tuyết rơi: Bật' : '❄ Tuyết rơi: Tắt';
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
      ? Math.max(mobile ? 16 : 28, Math.min(mobile ? 22 : 40, Math.round(width / (mobile ? 18 : 19))))
      : Math.max(12, Math.min(mobile ? 22 : 42, Math.round(width / (mobile ? 19 : 17))));
    flakes = [];
    for (var i = 0; i < count; i++) {
      var large = victorian && i % 7 === 0;
      flakes.push({
        x: Math.random() * width,
        y: Math.random() * height,
        radius: victorian
          ? (mobile ? (large ? 2.2 + Math.random() * .8 : .8 + Math.random() * 1.1) : (large ? 3 + Math.random() * 1.4 : 1 + Math.random() * 1.5))
          : (mobile ? (1 + Math.random() * 1.5) : (1.1 + Math.random() * 2)),
        speed: victorian ? (large ? .34 + Math.random() * .22 : .22 + Math.random() * .38) : (.28 + Math.random() * .52),
        drift: (Math.random() - 0.5) * (victorian ? .25 : .34),
        phase: Math.random() * Math.PI * 2,
        alpha: victorian ? (.48 + Math.random() * .34) : (.42 + Math.random() * .38),
        large: large
      });
    }
  }

  function flakeColor(alpha) {
    return isVictorian()
      ? 'rgba(233,221,200,' + alpha + ')'
      : 'rgba(255,255,255,' + alpha + ')';
  }
  function clear() { ctx.clearRect(0, 0, width, height); }

  function drawStatic() {
    if (!active || !enabled) return;
    clear();
    flakes.forEach(function (f) {
      ctx.beginPath();
      ctx.fillStyle = flakeColor(f.alpha);
      ctx.shadowColor = isVictorian() ? 'rgba(233,221,200,.38)' : 'rgba(255,255,255,.45)';
      ctx.shadowBlur = f.large ? 4 : 3;
      ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.shadowBlur = 0;
  }

  function frame(timestamp) {
    if (!active || !enabled || (reducedMotion && reducedMotion.matches)) { rafId = 0; return; }
    if (timestamp - lastFrame < 28) { rafId = requestAnimationFrame(frame); return; }
    lastFrame = timestamp;
    clear();
    flakes.forEach(function (f) {
      f.y += f.speed;
      f.x += f.drift + Math.sin(timestamp / (isVictorian() ? 2300 : 1900) + f.phase) * (isVictorian() ? .09 : .12);
      if (f.y > height + 6) { f.y = -6; f.x = Math.random() * width; }
      if (f.x < -6) f.x = width + 6;
      if (f.x > width + 6) f.x = -6;
      ctx.beginPath();
      ctx.fillStyle = flakeColor(f.alpha);
      ctx.shadowColor = isVictorian() ? 'rgba(233,221,200,.42)' : 'rgba(255,255,255,.5)';
      ctx.shadowBlur = f.large ? 5 : 3;
      ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.shadowBlur = 0;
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
      enabled = true; // Mỗi lần vào theme có tuyết đều bật mặc định; không lưu DB.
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
