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
    toggle.textContent = enabled ? '🌸 Hiệu ứng mùa xuân: Bật' : '🌸 Hiệu ứng mùa xuân: Tắt';
    toggle.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    toggle.setAttribute('aria-label', enabled ? 'Tắt hiệu ứng mùa xuân' : 'Bật hiệu ứng mùa xuân');
  }
  function makeParticles() {
    var mobile = mobileQuery ? mobileQuery.matches : width <= 600;
    var petalCount = mobile ? 11 : Math.max(18, Math.min(34, Math.round(width / 34)));
    var sparkCount = mobile ? 12 : Math.max(20, Math.min(42, Math.round(width / 27)));
    petals = []; sparks = [];
    for (var i = 0; i < petalCount; i++) {
      petals.push({
        x: Math.random() * width, y: Math.random() * height,
        size: mobile ? 3 + Math.random() * 2 : 3.5 + Math.random() * 3.2,
        speed: .27 + Math.random() * (mobile ? .40 : .56),
        drift: (Math.random() - .5) * .48,
        phase: Math.random() * Math.PI * 2,
        spin: (Math.random() - .5) * .035,
        angle: Math.random() * Math.PI * 2,
        alpha: .55 + Math.random() * .35
      });
    }
    for (var j = 0; j < sparkCount; j++) {
      sparks.push({
        x: Math.random() * width, y: Math.random() * height,
        radius: .45 + Math.random() * (mobile ? .9 : 1.25),
        phase: Math.random() * Math.PI * 2,
        pulse: .008 + Math.random() * .014,
        alpha: .22 + Math.random() * .5
      });
    }
  }
  function resizeCanvas() {
    width = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
    height = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
    dpr = Math.min(window.devicePixelRatio || 1, 1.35);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    makeParticles();
    if (active && enabled && reducedMotion && reducedMotion.matches) drawStatic();
  }
  function drawPetal(p, alpha) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#F2C94C';
    ctx.shadowColor = 'rgba(255,213,91,.45)';
    ctx.shadowBlur = 5;
    ctx.beginPath();
    ctx.ellipse(0, 0, p.size * .62, p.size * 1.18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.restore();
  }
  function drawSparks(timestamp) {
    sparks.forEach(function (s) {
      var pulse = .5 + .5 * Math.sin(timestamp * s.pulse + s.phase);
      var alpha = s.alpha * (.35 + pulse * .65);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#FFE6A0';
      ctx.shadowColor = 'rgba(255,207,82,.85)';
      ctx.shadowBlur = 4 + pulse * 4;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius * (.7 + pulse * .45), 0, Math.PI * 2);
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
      p.x += p.drift + Math.sin(timestamp / 1900 + p.phase) * .16;
      p.angle += p.spin;
      if (p.y > height + 12) { p.y = -12; p.x = Math.random() * width; }
      if (p.x < -12) p.x = width + 12;
      if (p.x > width + 12) p.x = -12;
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
      enabled = true; // Mỗi lần quay lại theme Tết, hiệu ứng bật mặc định; không lưu DB.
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
