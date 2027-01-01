(() => {
  'use strict';

  const canvas = document.getElementById('sindesCanvas');
  const ctx = canvas.getContext('2d');
  const waveBadge = document.getElementById('sindesWaveBadge');
  const weaponBadge = document.getElementById('sindesWeaponBadge');
  const lvBadge = document.getElementById('sindesLvBadge');
  const xboxBadge = document.getElementById('sindesXboxBadge');
  const hpFill = document.getElementById('sindesHpFill');
  const hpText = document.getElementById('sindesHpText');
  const leaveBtn = document.getElementById('sindesLeaveBtn');
  const bgmBtn = document.getElementById('sindesBgmBtn');
  const sfxBtn = document.getElementById('sindesSfxBtn');
  const controlsEl = document.getElementById('sindesControls');

  const joyEl = document.getElementById('sindesJoystick');
  const knobEl = document.getElementById('sindesJoystickKnob');
  const atkBtn = document.getElementById('sindesAtkBtn');
  const sk1Btn = document.getElementById('sindesSk1Btn');
  const ultBtn = document.getElementById('sindesUltBtn');
  const shieldBtn = document.getElementById('sindesShieldBtn');
  const dashBtn = document.getElementById('sindesDashBtn');
  const atkLabel = document.getElementById('sindesAtkLabel');
  const sk1Label = document.getElementById('sindesSk1Label');
  const ultLabel = document.getElementById('sindesUltLabel');
  const shieldLabel = document.getElementById('sindesShieldLabel');
  const dashLabel = document.getElementById('sindesDashLabel');

  const lobbyModal = document.getElementById('sindesLobbyModal');
  const newGameBtn = document.getElementById('sindesNewGameBtn');
  const lobbyList = document.getElementById('sindesLobbyList');
  const lbList = document.getElementById('sindesLbList');
  const heroModal = document.getElementById('sindesHeroModal');
  const heroRow = document.getElementById('sindesHeroRow');
  const startBtn = document.getElementById('sindesStartBtn');
  const boonModal = document.getElementById('sindesBoonModal');
  const boonTitle = document.getElementById('sindesBoonTitle');
  const boonGrid = document.getElementById('sindesBoonGrid');
  const overModal = document.getElementById('sindesOverModal');
  const overStats = document.getElementById('sindesOverStats');
  const overReward = document.getElementById('sindesOverReward');
  const backLobbyBtn = document.getElementById('sindesBackLobbyBtn');

  if (window.Telegram?.WebApp) {
    try {
      window.Telegram.WebApp.ready();
      window.Telegram.WebApp.expand();
    } catch {}
  }

  const WORLD_W = 1650;
  const WORLD_H = 1100;
  const ARENA_PAD = 90;
  const ZONES = [
    { id: 0,  name: 'Sân Rừng Đổ Nát',   x1: 255, x2: 1365, y1: 315, y2: 925, imgUrl: '/img/sindes/arena-forest-ruins.webp?v=20270101d' },
    { id: 1,  name: 'Hang Động Pha Lê',  x1: 250, x2: 1395, y1: 305, y2: 925, imgUrl: '/img/sindes/arena-crystal-cave.webp?v=20270101d' },
    { id: 2,  name: 'Thánh Đường Boss',  x1: 260, x2: 1390, y1: 315, y2: 915, imgUrl: '/img/sindes/arena-boss-sanctum.webp?v=20270101d' },
    { id: 3,  name: 'Ngôi Làng Cổ',      x1: 235, x2: 1410, y1: 295, y2: 925, imgUrl: encodeURI('/img/sindes/arena-the village-4.webp') },
    { id: 4,  name: 'Quảng Trường Làng', x1: 235, x2: 1410, y1: 295, y2: 925, imgUrl: encodeURI('/img/sindes/arena-the village-5.webp') },
    { id: 5,  name: 'Cổng Làng Cuối',    x1: 235, x2: 1410, y1: 295, y2: 925, imgUrl: encodeURI('/img/sindes/arena-the village-6-final.webp') },
    { id: 6,  name: 'Thủy Cung Ngoài',   x1: 235, x2: 1410, y1: 295, y2: 925, imgUrl: '/img/sindes/arena-water7.webp' },
    { id: 7,  name: 'Thủy Cung Sâu',     x1: 235, x2: 1410, y1: 295, y2: 925, imgUrl: '/img/sindes/arena-water8.webp' },
    { id: 8,  name: 'Điện Thần Biển',    x1: 235, x2: 1410, y1: 295, y2: 925, imgUrl: '/img/sindes/arena-water9.webp' },
    { id: 9,  name: 'Đỉnh Băng Giá',     x1: 235, x2: 1410, y1: 295, y2: 925, imgUrl: '/img/sindes/arena-frozen-10.webp' },
    { id: 10, name: 'Bão Tuyết Cổ',      x1: 235, x2: 1410, y1: 295, y2: 925, imgUrl: '/img/sindes/arena-frozen-11.webp' },
    { id: 11, name: 'Ngai Vàng Băng',    x1: 235, x2: 1410, y1: 295, y2: 925, imgUrl: '/img/sindes/arena-frozen-12.webp' },
  ];

  const HEROES = [
    {
      id: 'alaric', name: 'Alaric', role: 'Pháp sư', wpnCol: 0, wpnRow: 0, vfxRow: 0,
      color: '#a855f7', desc: 'Điềm tĩnh, uyên bác · Cầu phép & Thiên thạch',
      atkName: 'Cầu Phép', sk1Name: 'Vòng Phép', ultName: 'Thiên Thạch',
    },
    {
      id: 'kael', name: 'Kael', role: 'Kiếm sĩ', wpnCol: 1, wpnRow: 0, vfxRow: 1,
      color: '#38bdf8', desc: 'Dứt khoát, nhiệt huyết · Xoáy kiếm & Kiếm khí',
      atkName: 'Chém', sk1Name: 'Xoáy Kiếm', ultName: 'Kiếm Khí',
    },
    {
      id: 'lyra', name: 'Lyra', role: 'Cung thủ', wpnCol: 2, wpnRow: 0, vfxRow: 2,
      color: '#4ade80', desc: 'Thanh thoát, sắc sảo · Mưa tên & Bão gió',
      atkName: 'Bắn Tên', sk1Name: 'Mưa Tên', ultName: 'Lốc Xoáy',
    },
    {
      id: 'scarlett', name: 'Scarlett', role: 'Thần bài', wpnCol: 3, wpnRow: 0, vfxRow: 3,
      color: '#ef4444', desc: 'Sang trọng, liều lĩnh · Tứ quý & Vũ điệu bài',
      atkName: 'Phi Bài', sk1Name: 'Tứ Quý', ultName: 'Bão Bài',
    },
    {
      id: 'leon', name: 'Leon', role: 'Tay đấm', wpnCol: 4, wpnRow: 0, vfxRow: 4,
      color: '#f59e0b', desc: 'Mạnh mẽ, uy lực · Xung kích & Địa chấn',
      atkName: 'Đấm', sk1Name: 'Xung Kích', ultName: 'Địa Chấn',
    },
  ];
  const HERO_MAP = new Map(HEROES.map((h) => [h.id, h]));

  function applyEdgeFeather(d, w, h) {
    // Khử răng cưa 1px quanh viền alpha === 0 để viền nhân vật và vũ khí mịn mượt
    const origAlpha = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) origAlpha[i] = d[i * 4 + 3];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (origAlpha[idx] === 0) continue;
        const adjZero =
          origAlpha[idx - 1] === 0 || origAlpha[idx + 1] === 0 ||
          origAlpha[idx - w] === 0 || origAlpha[idx + w] === 0;
        if (!adjZero) continue;
        const i4 = idx * 4;
        const lum = (d[i4] + d[i4 + 1] + d[i4 + 2]) / 3;
        if (lum > 145) {
          d[i4 + 3] = Math.max(0, Math.min(255, Math.round((228 - lum) * 2.8)));
        }
      }
    }
  }

  function loadSpriteSheet(url, rows, cols, opts = {}) {
    const sheet = {
      ready: false, canvas: null, rows, cols, cellW: 0, cellH: 0,
      inset: opts.inset || 0, boxes: [], refH: 1,
      anchorBottom: opts.anchorBottom !== false,
      additive: Boolean(opts.stripBlack),
    };
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const cw = w / cols;
      const ch = h / rows;

      // TỐI ƯU FPS: File .webp đã tách nền sẵn (không cần islandWeapons / stripBlack / stripWhite)
      // -> bỏ hoàn toàn getImageData quét hàng triệu pixel, dùng thẳng img gốc siêu nhẹ!
      if (/\.webp(\?|$)/i.test(url) && !opts.islandWeapons && !opts.stripBlack && !opts.stripWhite) {
        // Tính tight bounding-box 1 lần lúc load trên kênh alpha có sẵn (không flood-fill) để neo chân chống rung hình
        const ins = sheet.inset;
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const octx = off.getContext('2d', { willReadFrequently: true });
        octx.drawImage(img, 0, 0);
        const d = octx.getImageData(0, 0, w, h).data;
        const boxes = [];
        const heights = [];
        for (let r = 0; r < rows; r++) {
          const y0 = Math.floor(r * ch) + ins;
          const y1 = Math.min(h - 1, Math.floor((r + 1) * ch) - 1 - ins);
          for (let c = 0; c < cols; c++) {
            const x0 = Math.floor(c * cw) + ins;
            const x1 = Math.min(w - 1, Math.floor((c + 1) * cw) - 1 - ins);
            let minX = x1, maxX = x0, minY = y1, maxY = y0;
            let found = false;
            for (let yy = y0; yy <= y1; yy++) {
              for (let xx = x0; xx <= x1; xx++) {
                if (d[(yy * w + xx) * 4 + 3] > 28) {
                  if (xx < minX) minX = xx;
                  if (xx > maxX) maxX = xx;
                  if (yy < minY) minY = yy;
                  if (yy > maxY) maxY = yy;
                  found = true;
                }
              }
            }
            const box = found
              ? { sx: minX, sy: minY, sw: Math.max(1, maxX - minX + 1), sh: Math.max(1, maxY - minY + 1) }
              : { sx: x0, sy: y0, sw: Math.max(1, x1 - x0 + 1), sh: Math.max(1, y1 - y0 + 1) };
            boxes[r * cols + c] = box;
            if (found) heights.push(box.sh);
          }
        }
        heights.sort((a, b) => a - b);
        sheet.boxes = boxes;
        sheet.canvas = img;
        sheet.cellW = cw;
        sheet.cellH = ch;
        sheet.refH = heights.length ? heights[Math.floor(heights.length * 0.5)] : Math.max(1, ch - ins * 2);
        sheet.ready = true;
        return;
      }

      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d', { willReadFrequently: true });
      octx.drawImage(img, 0, 0);

      const imgData = octx.getImageData(0, 0, w, h);
      const d = imgData.data;
      const ins = sheet.inset;

      if (opts.stripBlack) {
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]);
          d[i + 3] = mx <= 14 ? 0 : Math.min(255, Math.round((mx - 14) * 1.4));
        }
      } else if (opts.islandWeapons) {
        // Tách nền trắng toàn cục (kể cả lỗ kín bên trong dây cung) rồi tìm 5 cụm vũ khí theo trục X
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          if (r > 224 && g > 224 && b > 220 && (Math.max(r, g, b) - Math.min(r, g, b)) < 24) {
            d[i + 3] = 0;
          }
        }
        // Dọn thêm các cụm trắng thuần bị bao kín bên trong (như vòng cung Lyra, kẽ tay/chân) >= 55px
        const innerVis = new Uint8Array(w * h);
        const isPureWhite = (i4) => {
          if (d[i4 + 3] === 0) return false;
          const r = d[i4], g = d[i4 + 1], b = d[i4 + 2];
          return r >= 232 && g >= 232 && b >= 228 && (Math.max(r, g, b) - Math.min(r, g, b)) <= 14;
        };
        for (let py = 0; py < h; py++) {
          for (let px = 0; px < w; px++) {
            const start = py * w + px;
            if (innerVis[start] || !isPureWhite(start * 4)) continue;
            let qH = 0, qT = 0;
            innerVis[start] = 1;
            queue[qT++] = start;
            while (qH < qT) {
              const p = queue[qH++];
              const cx = p % w, cy = (p - cx) / w;
              if (cx + 1 < w && !innerVis[p + 1] && isPureWhite((p + 1) * 4)) { innerVis[p + 1] = 1; queue[qT++] = p + 1; }
              if (cx - 1 >= 0 && !innerVis[p - 1] && isPureWhite((p - 1) * 4)) { innerVis[p - 1] = 1; queue[qT++] = p - 1; }
              if (cy + 1 < h && !innerVis[p + w] && isPureWhite((p + w) * 4)) { innerVis[p + w] = 1; queue[qT++] = p + w; }
              if (cy - 1 >= 0 && !innerVis[p - w] && isPureWhite((p - w) * 4)) { innerVis[p - w] = 1; queue[qT++] = p - w; }
            }
            if (qT >= 55) {
              for (let k = 0; k < qT; k++) d[queue[k] * 4 + 3] = 0;
            }
          }
        }
        applyEdgeFeather(d, w, h);
        octx.putImageData(imgData, 0, 0);

        const colHasInk = new Uint8Array(w);
        for (let x = 0; x < w; x++) {
          for (let y = 0; y < h; y++) {
            if (d[(y * w + x) * 4 + 3] > 28) { colHasInk[x] = 1; break; }
          }
        }
        const islands = [];
        let inIsland = false, ix0 = 0;
        for (let x = 0; x < w; x++) {
          if (colHasInk[x] && !inIsland) { inIsland = true; ix0 = x; }
          else if (!colHasInk[x] && inIsland) {
            inIsland = false;
            if (x - ix0 > 24) islands.push([ix0, x - 1]);
          }
        }
        if (inIsland && w - ix0 > 24) islands.push([ix0, w - 1]);

        const boxes = [];
        for (let c = 0; c < cols; c++) {
          const [bx0, bx1] = islands[c] || [Math.floor(c * cw), Math.floor((c + 1) * cw) - 1];
          let minY = h - 1, maxY = 0;
          for (let y = 0; y < h; y++) {
            for (let x = bx0; x <= bx1; x++) {
              if (d[(y * w + x) * 4 + 3] > 28) {
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }
          boxes[c] = { sx: bx0, sy: minY, sw: Math.max(1, bx1 - bx0 + 1), sh: Math.max(1, maxY - minY + 1) };
        }
        sheet.boxes = boxes;
        sheet.refH = h;
        sheet.canvas = off;
        sheet.cellW = cw;
        sheet.cellH = ch;
        sheet.ready = true;
        return;
      } else if (opts.stripWhite || /\.jpe?g(\?|$)/i.test(url)) {
        const visited = new Uint8Array(w * h);
        const queue = new Int32Array(w * h);
        const isNeutralBg = (i4) => {
          const r = d[i4], g = d[i4 + 1], b = d[i4 + 2];
          return r > 212 && g > 212 && b > 208 && (Math.max(r, g, b) - Math.min(r, g, b)) < 28;
        };

        for (let r = 0; r < rows; r++) {
          const y0 = Math.floor(r * ch);
          const y1 = Math.min(h - 1, Math.floor((r + 1) * ch) - 1);
          for (let c = 0; c < cols; c++) {
            const x0 = Math.floor(c * cw);
            const x1 = Math.min(w - 1, Math.floor((c + 1) * cw) - 1);
            const ix0 = Math.min(x1, x0 + ins);
            const ix1 = Math.max(ix0, x1 - ins);
            const iy0 = Math.min(y1, y0 + ins);
            const iy1 = Math.max(iy0, y1 - ins);
            for (let yy = y0; yy <= y1; yy++) {
              for (let xx = x0; xx <= x1; xx++) {
                if (xx < ix0 || xx > ix1 || yy < iy0 || yy > iy1) {
                  d[(yy * w + xx) * 4 + 3] = 0;
                  visited[yy * w + xx] = 1;
                }
              }
            }
            let qHead = 0, qTail = 0;
            const push = (px, py) => {
              const p = py * w + px;
              if (!visited[p] && isNeutralBg(p * 4)) {
                visited[p] = 1;
                queue[qTail++] = p;
              }
            };
            for (let xx = ix0; xx <= ix1; xx++) { push(xx, iy0); push(xx, iy1); }
            for (let yy = iy0; yy <= iy1; yy++) { push(ix0, yy); push(ix1, yy); }
            while (qHead < qTail) {
              const cur = queue[qHead++];
              d[cur * 4 + 3] = 0;
              const cx = cur % w;
              const cy = (cur - cx) / w;
              if (cx > ix0) push(cx - 1, cy);
              if (cx < ix1) push(cx + 1, cy);
              if (cy > iy0) push(cx, cy - 1);
              if (cy < iy1) push(cx, cy + 1);
            }
          }
        }
        // Dọn thêm các cụm trắng thuần bị bao kín bên trong (như vòng cung Lyra, kẽ tay/chân) >= 55px
        const innerVis = new Uint8Array(w * h);
        const isPureWhite = (i4) => {
          if (d[i4 + 3] === 0) return false;
          const r = d[i4], g = d[i4 + 1], b = d[i4 + 2];
          return r >= 232 && g >= 232 && b >= 228 && (Math.max(r, g, b) - Math.min(r, g, b)) <= 14;
        };
        for (let py = 0; py < h; py++) {
          for (let px = 0; px < w; px++) {
            const start = py * w + px;
            if (innerVis[start] || !isPureWhite(start * 4)) continue;
            let qH = 0, qT = 0;
            innerVis[start] = 1;
            queue[qT++] = start;
            while (qH < qT) {
              const p = queue[qH++];
              const cx = p % w, cy = (p - cx) / w;
              if (cx + 1 < w && !innerVis[p + 1] && isPureWhite((p + 1) * 4)) { innerVis[p + 1] = 1; queue[qT++] = p + 1; }
              if (cx - 1 >= 0 && !innerVis[p - 1] && isPureWhite((p - 1) * 4)) { innerVis[p - 1] = 1; queue[qT++] = p - 1; }
              if (cy + 1 < h && !innerVis[p + w] && isPureWhite((p + w) * 4)) { innerVis[p + w] = 1; queue[qT++] = p + w; }
              if (cy - 1 >= 0 && !innerVis[p - w] && isPureWhite((p - w) * 4)) { innerVis[p - w] = 1; queue[qT++] = p - w; }
            }
            if (qT >= 55) {
              for (let k = 0; k < qT; k++) d[queue[k] * 4 + 3] = 0;
            }
          }
        }
        applyEdgeFeather(d, w, h);
      }
      octx.putImageData(imgData, 0, 0);

      const boxes = [];
      const heights = [];
      for (let r = 0; r < rows; r++) {
        const y0 = Math.floor(r * ch) + ins;
        const y1 = Math.min(h - 1, Math.floor((r + 1) * ch) - 1 - ins);
        for (let c = 0; c < cols; c++) {
          const x0 = Math.floor(c * cw) + ins;
          const x1 = Math.min(w - 1, Math.floor((c + 1) * cw) - 1 - ins);
          let minX = x1, maxX = x0, minY = y1, maxY = y0;
          let found = false;
          for (let yy = y0; yy <= y1; yy++) {
            for (let xx = x0; xx <= x1; xx++) {
              if (d[(yy * w + xx) * 4 + 3] > 28) {
                if (xx < minX) minX = xx;
                if (xx > maxX) maxX = xx;
                if (yy < minY) minY = yy;
                if (yy > maxY) maxY = yy;
                found = true;
              }
            }
          }
          const box = found
            ? { sx: minX, sy: minY, sw: Math.max(1, maxX - minX + 1), sh: Math.max(1, maxY - minY + 1) }
            : { sx: x0, sy: y0, sw: Math.max(1, x1 - x0 + 1), sh: Math.max(1, y1 - y0 + 1) };
          boxes[r * cols + c] = box;
          if (found) heights.push(box.sh);
        }
      }
      heights.sort((a, b) => a - b);
      sheet.boxes = boxes;
      sheet.refH = heights.length ? heights[Math.floor(heights.length * 0.5)] : ch;
      sheet.canvas = off;
      sheet.cellW = cw;
      sheet.cellH = ch;
      sheet.ready = true;
    };
    img.src = url;
    return sheet;
  }

  function drawSheetCell(targetCtx, sheet, row, col, dx, dy, targetH, flipX = false, centerInBox = false) {
    if (!sheet?.ready || !sheet.canvas) return;
    const box = sheet.boxes[row * sheet.cols + col];
    if (!box) return;
    const scale = centerInBox ? (targetH / Math.max(box.sw, box.sh)) : (targetH / Math.max(1, sheet.refH));
    const dw = box.sw * scale;
    const dh = box.sh * scale;

    targetCtx.save();
    if (sheet.additive) targetCtx.globalCompositeOperation = 'lighter';
    targetCtx.translate(dx, dy);
    if (flipX) targetCtx.scale(-1, 1);
    if (centerInBox || !sheet.anchorBottom) {
      targetCtx.drawImage(sheet.canvas, box.sx, box.sy, box.sw, box.sh, -dw / 2, -dh / 2, dw, dh);
    } else {
      targetCtx.drawImage(sheet.canvas, box.sx, box.sy, box.sw, box.sh, -dw / 2, -dh, dw, dh);
    }
    targetCtx.restore();
  }

  // Ánh xạ 8 hướng (aim/move) sang 5 hàng sprite + lật ngang
  function dirToRowAndFlip(dx, dy) {
    const mag = Math.hypot(dx || 0, dy || 0);
    if (mag < 0.01) return { row: 0, flip: false };
    const ang = Math.atan2(dy, dx); // -PI..PI, 0=phải, PI/2=xuống
    const flip = Math.abs(ang) > Math.PI * 0.52;
    const ax = Math.abs(dx / mag);
    const uy = dy / mag;
    let row = 2;
    if (uy > 0.86) row = 0;       // Xuống
    else if (uy > 0.34) row = 1;  // Chéo xuống
    else if (uy < -0.86) row = 4; // Lên
    else if (uy < -0.34) row = 3; // Chéo lên
    else row = 2;                 // Ngang
    return { row, flip: (row === 0 || row === 4) ? false : (ax > 0.15 ? flip : false) };
  }

  const heroSheets = {};
  for (const h of HEROES) {
    const cap = h.name;
    // Toàn bộ 5 tướng đã chuyển sang .webp nền trong suốt -> bỏ qua JS chroma-key, mở siêu nhanh!
    heroSheets[h.id] = {
      idle: loadSpriteSheet(`/img/sindes/${cap}-idle.webp?v=20261231f`, 5, 4, { inset: 2 }),
      run: loadSpriteSheet(`/img/sindes/${cap}-run.webp?v=20261231f`, 5, 4, { inset: 2 }),
      attack: loadSpriteSheet(`/img/sindes/${cap}-attack.webp?v=20261231f`, 5, 4, { inset: 2 }),
      char: loadSpriteSheet(`/img/sindes/${cap}-char.webp?v=20261231f`, 5, 4, { inset: 2 }),
    };
  }
  const weaponsSheet = loadSpriteSheet('/img/sindes/weapons-sync.webp?v=20261231f', 1, 5, { islandWeapons: true, anchorBottom: false });

  // Bộ Concept NPC & Boss (.webp nền trong suốt, 5x4) + VFX Quái/Boss (nền đen phát sáng)
  const monsterSheets = {
    melee: loadSpriteSheet('/img/sindes/npc-melee.webp?v=20261231g', 5, 4, { inset: 2 }),
    ranger: loadSpriteSheet('/img/sindes/npc-ranged.webp?v=20261231g', 5, 4, { inset: 2 }),
    boss: loadSpriteSheet('/img/sindes/boss-infernal.webp?v=20261231g', 5, 4, { inset: 2 }),
    water_mage: loadSpriteSheet('/img/sindes/npc-ranged-7-8.webp', 5, 4, { inset: 2 }),
    lizard_spear: loadSpriteSheet('/img/sindes/npc-thanlan-7-8.webp', 5, 4, { inset: 2 }),
    water_spirit: loadSpriteSheet('/img/sindes/npc-nuoc-8-9.webp', 5, 4, { inset: 2 }),
    boss9: loadSpriteSheet('/img/sindes/Boss-9.webp', 5, 4, { inset: 2 }),
    boss9Run: loadSpriteSheet('/img/sindes/Boss-9-run.webp', 5, 4, { inset: 2 }),
  };
  const vfxEnemySheet = loadSpriteSheet('/img/sindes/vfx-enemies.jpg?v=20261231f', 3, 4, { stripBlack: true, inset: 4, anchorBottom: false });
  const vfxWaterSheet = loadSpriteSheet('/img/sindes/vfx-water-npcs.jpg', 3, 4, { stripBlack: true, inset: 4, anchorBottom: false });
  const vfxBoss9Sheet = loadSpriteSheet('/img/sindes/vfx-boss9.jpg', 4, 4, { stripBlack: true, inset: 4, anchorBottom: false });

  // 5 file VFX riêng biệt cho 5 tướng (5 hàng x 4 frame: 0=atk, 1=sk1, 2=ult, 3=shield, 4=dash)
  const vfxPackSheet = loadSpriteSheet('/img/sindes/vfx-pack.jpg?v=20261231f', 2, 4, { stripBlack: true, inset: 2, anchorBottom: false });
  const heroVfxSheets = {};
  for (const h of HEROES) {
    heroVfxSheets[h.id] = loadSpriteSheet(`/img/sindes/vfx-${h.id}.jpg?v=20261231f`, 5, 4, { stripBlack: true, inset: 4, anchorBottom: false });
  }

  const state = {
    socket: null,
    myId: null,
    room: null,
    selectedHeroId: null,
    hoverStates: new Map(),
    renderPos: new Map(),
    projPos: new Map(),
    vfxList: [],
    camX: WORLD_W / 2,
    camY: WORLD_H / 2,
    mouseClientX: window.innerWidth / 2,
    mouseClientY: window.innerHeight / 2,
    keys: new Set(),
    joyVec: { x: 0, y: 0 },
    gpMoveVec: { x: 0, y: 0 },
    gpAimVec: { x: 1, y: 0 },
    gpActive: false,
    gpLastAt: 0,
    gpRightStickAt: 0,
    gpPrevBtns: [],
    moveTarget: null,
    aimSkill: null,
    chargeStartAt: 0,
    chargeSource: null,
    moveRipples: [],
    debrisParticles: [],
    fadeUntil: 0,
    fadeDur: 420,
    deadAtMap: new Map(),
    overTimer: null,
    dashTrails: [],
    lastTrailAt: new Map(),
    lastInputAt: 0,
    lastSentVec: { x: 0, y: 0 },
    lastFrameAt: 0,
    bgmMuted: localStorage.getItem('sindes_bgm_muted') === '1',
    sfxMuted: localStorage.getItem('sindes_sfx_muted') === '1',
    shakeUntil: 0,
    shakeMag: 0,
    wasHitStun: false,
  };

  const HERO_HIT_MAP = {
    alaric: 'hit-magic',
    kael: 'hit-blade',
    lyra: 'hit-arrow',
    scarlett: 'hit-card',
    leon: 'hit-punch',
  };

  const SindesAudio = (() => {
    const howls = new Map();
    const bgms = {};
    let currentBgmKey = null;
    let unlocked = false;

    function getHowl(key, opts = {}) {
      if (typeof Howl !== 'function') return null;
      if (!howls.has(key)) {
        howls.set(key, new Howl({
          src: [`/audio/sindes/${key}.wav`],
          volume: opts.volume ?? 0.55,
          loop: Boolean(opts.loop),
          preload: true,
        }));
      }
      return howls.get(key);
    }

    function ensureBgms() {
      if (bgms.forest || typeof Howl !== 'function') return;
      bgms.forest = getHowl('bgm-forest', { loop: true, volume: 0.28 });
      bgms.boss = getHowl('bgm-boss', { loop: true, volume: 0.34 });
    }

    function updateUi() {
      if (bgmBtn) bgmBtn.textContent = state.bgmMuted ? '🎵✕' : '🎵';
      if (sfxBtn) sfxBtn.textContent = state.sfxMuted ? '🔇' : '🔊';
    }

    function syncBgm(room) {
      ensureBgms();
      const hasBoss = Boolean(room && room.phase === 'playing' && (room.wave % 3 === 0 || (room.monsters || []).some((m) => m.kind === 'boss')));
      const targetKey = hasBoss ? 'boss' : 'forest';
      const targetHowl = bgms[targetKey];
      if (!targetHowl) return;

      if (state.bgmMuted) {
        Object.values(bgms).forEach((b) => { if (b && b.playing()) b.pause(); });
        return;
      }
      if (!unlocked) return;

      if (currentBgmKey !== targetKey) {
        const prev = currentBgmKey ? bgms[currentBgmKey] : null;
        if (prev && prev.playing()) {
          prev.fade(prev.volume(), 0, 450);
          setTimeout(() => { if (currentBgmKey !== (prev === bgms.forest ? 'forest' : 'boss')) prev.stop(); }, 480);
        }
        currentBgmKey = targetKey;
        const targetVol = targetKey === 'boss' ? 0.34 : 0.28;
        targetHowl.volume(0);
        if (!targetHowl.playing()) targetHowl.play();
        targetHowl.fade(0, targetVol, 550);
      } else if (!targetHowl.playing()) {
        targetHowl.volume(targetKey === 'boss' ? 0.34 : 0.28);
        targetHowl.play();
      }
    }

    function unlock() {
      if (unlocked) return;
      unlocked = true;
      if (typeof Howler !== 'undefined' && Howler.ctx && Howler.ctx.state === 'suspended') {
        Howler.ctx.resume().catch(() => {});
      }
      syncBgm(state.room);
    }

    function playSfx(key, worldX, pitchVar = false) {
      if (state.sfxMuted || !key) return;
      const vol = key.startsWith('step-') ? 0.24 : (key.startsWith('hit-') ? 0.44 : 0.56);
      const h = getHowl(key, { volume: vol });
      if (!h) return;
      const id = h.play();
      if (pitchVar) h.rate(0.93 + Math.random() * 0.14, id);
      if (typeof worldX === 'number' && Number.isFinite(worldX)) {
        const pan = Math.max(-0.75, Math.min(0.75, (worldX - state.camX) / Math.max(240, window.innerWidth * 0.5)));
        h.stereo(pan, id);
      }
    }

    let lastStepAt = 0;
    function playFootstep(worldX, now) {
      if (state.sfxMuted || now - lastStepAt < 240) return;
      lastStepAt = now;
      const zIdx = state.room?.zoneIndex || 0;
      const key = zIdx === 0 ? 'step-stone' : 'step-cave';
      playSfx(key, worldX, true);
    }

    function playVfxEvt(evt) {
      if (!evt) return;
      const t = evt.type;
      const hid = HERO_MAP.has(evt.heroId) ? evt.heroId : 'kael';
      if (t === 'atk' || t === 'sk1' || t === 'ult') {
        playSfx(`${hid}-${t}`, evt.x, true);
      } else if (t === 'chargedShot' || t === 'chargedCone') {
        playSfx(`${hid}-sk1`, evt.x, false);
      } else if (t === 'hit') {
        playSfx(HERO_HIT_MAP[hid] || 'hit-blade', evt.x, true);
        if (evt.crit) playSfx('hit-crit', evt.x, false);
      } else if (t === 'playerHurt') {
        playSfx(`hurt-${evt.hurtKind || 'melee'}`, evt.x, true);
      } else if (t === 'gateOpen') {
        playSfx('gate-open', evt.x, false);
      } else if (t === 'shield' || t === 'thorns' || t === 'block') {
        playSfx('shield', evt.x, false);
      } else if (t === 'bossSlam' || t === 'bossCleave') {
        playSfx('boss-slam', evt.x, t === 'bossCleave');
      } else if (t === 'dash' || t === 'pickup' || t === 'revive' || t === 'explode') {
        playSfx(t, evt.x, false);
      }
    }

    updateUi();
    bgmBtn?.addEventListener('click', () => {
      state.bgmMuted = !state.bgmMuted;
      localStorage.setItem('sindes_bgm_muted', state.bgmMuted ? '1' : '0');
      updateUi();
      unlock();
      syncBgm(state.room);
    });
    sfxBtn?.addEventListener('click', () => {
      state.sfxMuted = !state.sfxMuted;
      localStorage.setItem('sindes_sfx_muted', state.sfxMuted ? '1' : '0');
      updateUi();
      unlock();
    });
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });

    return { playSfx, playFootstep, playVfxEvt, syncBgm, unlock };
  })();

  function buildHeroSelectCards() {
    if (!heroRow) return;
    heroRow.innerHTML = HEROES.map((h) => `
      <div class="sindes-hero-card" tabindex="0" data-hero-id="${h.id}">
        <div class="sindes-hero-name">${h.name}</div>
        <div class="sindes-hero-role">${h.role}</div>
        <canvas class="sindes-hero-preview" width="110" height="118" data-preview-hero="${h.id}"></canvas>
        <canvas class="sindes-hero-wpn" width="40" height="40" data-wpn-hero="${h.id}"></canvas>
        <div class="sindes-hero-desc">${h.desc}</div>
      </div>
    `).join('');

    heroRow.querySelectorAll('.sindes-hero-card').forEach((card) => {
      const hid = card.dataset.heroId;
      state.hoverStates.set(hid, { mode: 'idle', shyUntil: 0 });
      const enter = () => state.hoverStates.set(hid, { mode: 'hover', shyUntil: 0 });
      const leave = () => {
        if (state.selectedHeroId !== hid) {
          state.hoverStates.set(hid, { mode: 'shy', shyUntil: performance.now() + 1400 });
        } else {
          state.hoverStates.set(hid, { mode: 'idle', shyUntil: 0 });
        }
      };
      card.addEventListener('mouseenter', enter);
      card.addEventListener('focus', enter);
      card.addEventListener('mouseleave', leave);
      card.addEventListener('blur', leave);
      card.addEventListener('click', () => {
        state.selectedHeroId = hid;
        heroRow.querySelectorAll('.sindes-hero-card').forEach((c) => {
          c.classList.toggle('is-selected', c.dataset.heroId === hid);
        });
        if (startBtn) {
          startBtn.disabled = false;
          startBtn.textContent = '▶ Bắt đầu';
        }
      });
    });
  }
  buildHeroSelectCards();

  function renderLobbyList(rooms) {
    if (!lobbyList) return;
    if (!rooms || !rooms.length) {
      lobbyList.innerHTML = '<div style="text-align:center;color:#94a3b8;font-size:13px;">Chưa có ai đang chơi Sindes. Hãy bấm New Game!</div>';
      return;
    }
    lobbyList.innerHTML = rooms.map((r) => {
      const names = (r.players || []).map((p) => p.name).join(', ') || r.hostName;
      return `
        <div class="sindes-room-row">
          <div>
            <div style="font-weight:800;color:#fde047;">⚔️ Phòng #${r.id} · Wave ${r.wave || 1}</div>
            <div style="font-size:12px;color:#cbd5e1;">👥 ${r.playerCount}/4: ${names}</div>
          </div>
          <button type="button" class="sindes-primary-btn" style="padding:7px 16px;font-size:13px;" data-join-room="${r.id}">Tham gia</button>
        </div>
      `;
    }).join('');
    lobbyList.querySelectorAll('[data-join-room]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.socket?.emit('sindes:joinRoom', { roomId: btn.dataset.joinRoom });
      });
    });
  }

  function syncHud() {
    const r = state.room;
    const me = r?.players?.find((p) => String(p.id) === String(state.myId));
    const inLobby = !r;
    const needHero = Boolean(r && !me?.heroId);
    const inGame = Boolean(r && me?.heroId && r.phase !== 'gameover');

    lobbyModal.hidden = !inLobby;
    heroModal.hidden = !needHero;
    controlsEl.hidden = !inGame;
    leaveBtn.hidden = inLobby;
    if (inLobby) overModal.hidden = true;

    if (!r) return;
    waveBadge.textContent = r.phase === 'transition'
      ? `✨ Cổng mở! Tiến sang Tầng ${(r.wave || 1) + 1}/12`
      : `Tầng ${r.wave || 1}/${r.maxFloors || 12} · ${r.zoneName || 'Rừng'} · 👾 ${(r.monsters || []).length}`;
    if (me?.heroId) {
      const h = HERO_MAP.get(me.heroId);
      weaponBadge.textContent = `${h?.name || ''} · ${h?.role || ''}`;
      if (lvBadge) {
        const expPct = me.lv >= 12 ? 100 : Math.min(100, Math.round(((me.exp || 0) / Math.max(1, me.expNext || 70)) * 100));
        lvBadge.textContent = me.lv >= 12 ? '⭐ LV.12 (MAX)' : `⭐ LV.${me.lv || 1} (${expPct}%)`;
      }
      atkLabel.textContent = h?.atkName || 'Đánh';
      const pct = Math.max(0, Math.min(100, ((me.hp || 0) / (me.maxHp || 100)) * 100));
      hpFill.style.width = `${pct}%`;
      hpText.textContent = `${me.hp}/${me.maxHp}`;

      const cds = me.cds || {};
      atkBtn.classList.toggle('is-cd', cds.atk > 0);
      sk1Btn.classList.toggle('is-cd', cds.sk1 > 0);
      ultBtn.classList.toggle('is-cd', cds.ult > 0);
      shieldBtn.classList.toggle('is-cd', cds.shield > 0);
      dashBtn.classList.toggle('is-cd', cds.dash > 0);
      sk1Label.textContent = cds.sk1 > 0 ? `${(cds.sk1 / 1000).toFixed(1)}s` : (h?.sk1Name || 'Chiêu A');
      ultLabel.textContent = cds.ult > 0 ? `${(cds.ult / 1000).toFixed(1)}s` : (h?.ultName || 'Ult W');
      shieldLabel.textContent = cds.shield > 0 ? `${(cds.shield / 1000).toFixed(1)}s` : 'Khiên 3s';
      dashLabel.textContent = cds.dash > 0 ? `${(cds.dash / 1000).toFixed(1)}s` : 'Lướt';
    }
  }

  function connectSocket() {
    if (typeof io !== 'function') return;
    const sock = io();
    state.socket = sock;
    sock.on('connect', () => {
      const initData = window.Telegram?.WebApp?.initData || '';
      if (initData) sock.emit('authenticate', { initData });
      sock.emit('sindes:getLobby');
    });
    sock.on('authenticated', () => {
      sock.emit('sindes:getLobby');
    });
    sock.on('sindes:lobby', (data) => renderLobbyList(data?.rooms || []));
    sock.on('sindes:leaderboard', (data) => {
      if (!lbList) return;
      const rows = data?.rows || [];
      if (!rows.length) {
        lbList.innerHTML = '<div style="color:#94a3b8;">Chưa có kỷ lục nào. Hãy là người đầu tiên!</div>';
        return;
      }
      lbList.innerHTML = rows.map((r, idx) => `
        <div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px dashed rgba(148,163,184,0.16);">
          <span><strong>#${idx + 1}</strong> ${r.player_name}</span>
          <span style="color:#fde047;">Wave ${r.max_wave} · 👾 ${r.max_kills} · ⚔️ ${Number(r.max_dmg || 0).toLocaleString('vi-VN')}</span>
        </div>
      `).join('');
    });
    sock.on('sindes:joined', (data) => {
      state.myId = data?.myId || null;
      state.selectedHeroId = null;
      state.renderPos.clear();
      if (startBtn) {
        startBtn.disabled = true;
        startBtn.textContent = 'Chọn 1 nhân vật để bắt đầu';
      }
      heroRow?.querySelectorAll('.sindes-hero-card').forEach((c) => c.classList.remove('is-selected'));
    });
    sock.on('sindes:state', (room) => {
      state.room = room || null;
      const me = state.room?.players?.find((p) => String(p.id) === String(state.myId));
      if (me?.hitStun && !state.wasHitStun) {
        SindesAudio.playSfx('hurt', me.x);
        state.shakeUntil = performance.now() + 160;
        state.shakeMag = 6;
      }
      state.wasHitStun = Boolean(me?.hitStun);
      SindesAudio.syncBgm(state.room);
      syncHud();
    });
    sock.on('sindes:boonPrompt', (data) => {
      if (!data?.choices) return;
      state.keys.clear();
      state.moveTarget = null;
      state.joyVec = { x: 0, y: 0 };
      if (knobEl) knobEl.style.transform = 'translate(0px, 0px)';
      state.aimSkill = null;
      state.chargeStartAt = 0;
      state.lastSentVec = { x: 0, y: 0 };
      boonTitle.textContent = `✨ Hoàn thành Wave ${data.wave}!`;
      boonGrid.innerHTML = data.choices.map((b) => `
        <button type="button" class="sindes-boon-btn" data-boon-id="${b.id}">
          <span style="font-size:26px;">${b.icon}</span>
          <strong>${b.title}</strong>
          <span style="font-size:11.5px;color:#cbd5e1;">${b.desc}</span>
        </button>
      `).join('');
      boonGrid.querySelectorAll('[data-boon-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          boonModal.hidden = true;
          sock.emit('sindes:chooseBoon', { boonId: btn.dataset.boonId });
        });
      });
      boonModal.hidden = false;
    });
    sock.on('sindes:vfx', (evt) => {
      if (!evt) return;
      SindesAudio.playVfxEvt(evt);
      if (evt.type === 'zoneFade') {
        state.fadeUntil = performance.now() + 420;
        state.fadeDur = 420;
        return;
      }
      if (evt.type === 'bossSlam' || evt.type === 'boss9Slam') {
        spawnBossDebris(evt.x, evt.y);
        triggerRumble(0.9, 0.55, 280);
        state.shakeUntil = performance.now() + 290;
        state.shakeMag = evt.type === 'boss9Slam' ? 11 : 10;
      } else if (evt.type === 'boss9Roar') {
        triggerRumble(0.6, 0.35, 380);
        state.shakeUntil = performance.now() + 500;
        state.shakeMag = 6;
      } else if (evt.type === 'chargedCone') {
        spawnBossDebris(evt.x, evt.y);
        triggerRumble(0.65, 0.35, 180);
        state.shakeUntil = performance.now() + 230;
        state.shakeMag = 8;
      } else if (evt.type === 'ult' || evt.type === 'explode' || evt.type === 'bossCleave' || evt.type === 'boss9Tentacle') {
        triggerRumble(0.45, 0.25, 150);
        state.shakeUntil = performance.now() + 220;
        state.shakeMag = evt.type === 'ult' ? 7 : 6;
      } else if (evt.type === 'playerHurt') {
        triggerRumble(0.55, 0.3, 140);
      } else if (evt.type === 'levelUp') {
        SindesAudio.playSfx('revive', evt.x, false);
      } else if (evt.type === 'hit') {
        state.shakeUntil = Math.max(state.shakeUntil, performance.now() + 85);
        state.shakeMag = Math.max(state.shakeMag, evt.crit ? 4.5 : 2);
      }
      state.vfxList.push({ ...evt, bornAt: performance.now(), dur: evt.type === 'ult' || evt.type === 'levelUp' ? 680 : (evt.type === 'bossSlam' ? 560 : 380) });
    });
    sock.on('sindes:gameover', (data) => {
      boonModal.hidden = true;
      const overTitle = overModal?.querySelector('.sindes-modal-title');
      if (overTitle) {
        overTitle.textContent = data?.victory ? '🏆 CHIẾN THẮNG 12 TẦNG!' : '💀 KẾT THÚC LƯỢT CHƠI';
      }
      const mine = (data?.results || []).find((r) => String(r.id) === String(state.myId));
      const mvpText = data?.mvpName ? ` · 🏆 MVP: ${data.mvpName}` : '';
      overStats.textContent = `Tầng đã vượt: ${data?.wavesCleared || 0}/12 · LV.${mine?.lv || 1} · Hạ gục: ${mine?.kills || 0} quái · Sát thương: ${Number(mine?.totalDmg || 0).toLocaleString('vi-VN')}${mvpText}`;
      overReward.textContent = mine?.reward > 0
        ? `💰 Nhận +${Number(mine.reward).toLocaleString('vi-VN')} Xu vào ví!`
        : 'Hãy vượt qua thêm quái để nhận thưởng Xu!';
      clearTimeout(state.overTimer);
      // Đợi 2 giây để diễn xong hoạt ảnh nhân vật bị hạ gục rồi mới hiện bảng kết thúc ở phía trên!
      state.overTimer = setTimeout(() => {
        overModal.hidden = false;
      }, 2000);
    });
    sock.on('sindes:error', (err) => { if (err?.message) alert(err.message); });
  }
  connectSocket();

  newGameBtn?.addEventListener('click', () => state.socket?.emit('sindes:createRoom'));
  startBtn?.addEventListener('click', () => {
    if (!state.selectedHeroId) return;
    state.socket?.emit('sindes:selectHero', { heroId: state.selectedHeroId });
  });
  leaveBtn?.addEventListener('click', () => {
    state.socket?.emit('sindes:leaveRoom');
    state.room = null;
    syncHud();
    state.socket?.emit('sindes:getLobby');
  });
  backLobbyBtn?.addEventListener('click', () => {
    overModal.hidden = true;
    state.socket?.emit('sindes:leaveRoom');
    state.room = null;
    syncHud();
    state.socket?.emit('sindes:getLobby');
  });

  function getAimVector() {
    if (state.gpActive && (performance.now() - state.gpLastAt < 3000)) {
      return { aimX: state.gpAimVec.x, aimY: state.gpAimVec.y };
    }
    const me = state.room?.players?.find((p) => String(p.id) === String(state.myId));
    if (!me) return {};
    const meRp = state.renderPos.get(`p_${me.id}`) || me;
    const rect = canvas.getBoundingClientRect();
    const wx = state.mouseClientX - rect.left - canvas.clientWidth / 2 + state.camX;
    const wy = state.mouseClientY - rect.top - canvas.clientHeight / 2 + state.camY;
    const dx = wx - meRp.x;
    const dy = wy - meRp.y;
    if (Math.hypot(dx, dy) > 4) return { aimX: dx, aimY: dy };
    return {};
  }

  function triggerRumble(strong, weak, durMs) {
    try {
      const gps = navigator.getGamepads?.() || [];
      for (const gp of gps) {
        if (gp && gp.connected && gp.vibrationActuator?.playEffect) {
          gp.vibrationActuator.playEffect('dual-rumble', {
            startDelay: 0, duration: durMs, weakMagnitude: weak, strongMagnitude: strong,
          }).catch(() => {});
          break;
        }
      }
    } catch {}
  }

  function pollGamepad(now) {
    const gps = navigator.getGamepads?.();
    if (!gps) return;
    let gp = null;
    for (let i = 0; i < gps.length; i++) {
      if (gps[i] && gps[i].connected) { gp = gps[i]; break; }
    }
    if (xboxBadge) xboxBadge.hidden = !gp;
    if (!gp) { state.gpActive = false; state.gpMoveVec = { x: 0, y: 0 }; return; }

    const dz = 0.18;
    let lx = gp.axes[0] || 0;
    let ly = gp.axes[1] || 0;
    const lm = Math.hypot(lx, ly);
    if (lm < dz) { lx = 0; ly = 0; }
    else {
      const norm = Math.min(1, (lm - dz) / (1 - dz));
      lx = (lx / lm) * norm;
      ly = (ly / lm) * norm;
      state.gpActive = true;
      state.gpLastAt = now;
      state.moveTarget = null;
    }
    state.gpMoveVec = { x: lx, y: ly };

    let rx = gp.axes[2] || 0;
    let ry = gp.axes[3] || 0;
    const rm = Math.hypot(rx, ry);
    if (rm >= 0.22) {
      state.gpAimVec = { x: rx / rm, y: ry / rm };
      state.gpRightStickAt = now;
      state.gpActive = true;
      state.gpLastAt = now;
    } else if (lm >= dz && !state.aimSkill && (now - state.gpRightStickAt > 1200)) {
      state.gpAimVec = { x: lx / lm, y: ly / lm };
    }

    const isDown = (idx) => {
      const b = gp.buttons[idx];
      return Boolean(b && (b.pressed || b.value > 0.45));
    };
    const wasDown = (idx) => Boolean(state.gpPrevBtns[idx]);

    if (state.room && (state.room.phase === 'playing' || state.room.phase === 'transition')) {
      // X (2): Đánh thường / Giữ tụ lực 0.65s
      const xNow = isDown(2), xPrev = wasDown(2);
      if (xNow && !xPrev) {
        state.gpActive = true; state.gpLastAt = now;
        state.chargeStartAt = now; state.chargeSource = 'gamepad';
      } else if (!xNow && xPrev && state.chargeStartAt && state.chargeSource === 'gamepad') {
        const charged = (now - state.chargeStartAt) >= 650;
        state.chargeStartAt = 0; state.chargeSource = null;
        triggerAction('atk', true, { charged });
      }

      // RB (5) hoặc B (1): Lướt
      if ((isDown(5) && !wasDown(5)) || (isDown(1) && !wasDown(1))) {
        state.gpActive = true; state.gpLastAt = now;
        state.aimSkill = null;
        triggerAction('dash', true);
      }

      // LB (4): Bật Khiên 3s
      if (isDown(4) && !wasDown(4)) {
        state.gpActive = true; state.gpLastAt = now;
        triggerAction('shield', true);
      }

      // LT (6) hoặc A (0): Chiêu 1 (giữ ngắm, thả tung)
      const sk1Now = isDown(6) || isDown(0);
      const sk1Prev = wasDown(6) || wasDown(0);
      if (sk1Now && !sk1Prev) {
        state.gpActive = true; state.gpLastAt = now;
        state.aimSkill = 'sk1';
      } else if (!sk1Now && sk1Prev && state.aimSkill === 'sk1') {
        state.aimSkill = null;
        triggerAction('sk1', true);
      }

      // RT (7) hoặc Y (3): Ultimate (giữ ngắm, thả tung)
      const ultNow = isDown(7) || isDown(3);
      const ultPrev = wasDown(7) || wasDown(3);
      if (ultNow && !ultPrev) {
        state.gpActive = true; state.gpLastAt = now;
        state.aimSkill = 'ult';
      } else if (!ultNow && ultPrev && state.aimSkill === 'ult') {
        state.aimSkill = null;
        triggerAction('ult', true);
      }
    }

    for (let i = 0; i < gp.buttons.length; i++) {
      state.gpPrevBtns[i] = isDown(i);
    }
  }

  function triggerAction(type, useMouseAim = true, extra = {}) {
    if (!state.room || (state.room.phase !== 'playing' && state.room.phase !== 'transition')) return;
    if (state.room.phase === 'transition' && type !== 'dash') return;
    let aim = useMouseAim ? getAimVector() : {};
    if (useMouseAim && type === 'atk' && state.gpActive && (performance.now() - state.gpLastAt < 3000)) {
      const me = state.room?.players?.find((p) => String(p.id) === String(state.myId));
      const ms = state.room?.monsters || [];
      if (me && ms.length > 0) {
        let best = null, bestD = Infinity;
        for (const m of ms) {
          const d = Math.hypot(m.x - me.x, m.y - me.y);
          if (d < bestD) { bestD = d; best = m; }
        }
        if (best) aim = { aimX: best.x - me.x, aimY: best.y - me.y };
      }
    }
    state.socket?.emit('sindes:action', { type, ...aim, ...extra });
  }
  atkBtn?.addEventListener('pointerdown', (e) => { e.preventDefault(); triggerAction('atk', false); });
  sk1Btn?.addEventListener('pointerdown', (e) => { e.preventDefault(); triggerAction('sk1', false); });
  ultBtn?.addEventListener('pointerdown', (e) => { e.preventDefault(); triggerAction('ult', false); });
  shieldBtn?.addEventListener('pointerdown', (e) => { e.preventDefault(); triggerAction('shield', false); });
  dashBtn?.addEventListener('pointerdown', (e) => { e.preventDefault(); triggerAction('dash', false); });

  window.addEventListener('mousemove', (e) => {
    state.mouseClientX = e.clientX;
    state.mouseClientY = e.clientY;
    if (state.gpActive) state.gpActive = false;
  });

  // Thước nhắm MOBA cho chiêu A/W; giữ S hoặc Chuột trái 0.65s để tụ lực đánh thường!
  const SKILL_KEY_MAP = { KeyA: 'sk1', KeyW: 'ult' };
  window.addEventListener('keydown', (e) => {
    if (!state.room || (state.room.phase !== 'playing' && state.room.phase !== 'transition')) return;
    if (e.code === 'KeyS') {
      e.preventDefault();
      if (!e.repeat && !state.chargeStartAt) {
        state.chargeStartAt = performance.now();
        state.chargeSource = 'key';
      }
      return;
    }
    if (SKILL_KEY_MAP[e.code]) {
      e.preventDefault();
      if (!e.repeat) state.aimSkill = SKILL_KEY_MAP[e.code];
      return;
    }
    if (e.code === 'KeyD') { e.preventDefault(); triggerAction('shield', true); return; }
    if (e.code === 'Space') { e.preventDefault(); state.aimSkill = null; triggerAction('dash', true); return; }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      state.moveTarget = null;
      state.keys.add(e.code);
    }
  });
  window.addEventListener('keyup', (e) => {
    state.keys.delete(e.code);
    if (e.code === 'KeyS' && state.chargeStartAt && state.chargeSource === 'key') {
      const charged = (performance.now() - state.chargeStartAt) >= 650;
      state.chargeStartAt = 0;
      state.chargeSource = null;
      triggerAction('atk', true, { charged });
      return;
    }
    const sk = SKILL_KEY_MAP[e.code];
    if (sk && state.aimSkill === sk) {
      state.aimSkill = null;
      triggerAction(sk, true);
    }
  });

  window.addEventListener('blur', () => {
    state.keys.clear();
    state.moveTarget = null;
    state.joyVec = { x: 0, y: 0 };
    state.aimSkill = null;
    state.chargeStartAt = 0;
    state.chargeSource = null;
    if (state.socket?.connected && (state.lastSentVec.x !== 0 || state.lastSentVec.y !== 0)) {
      state.lastSentVec = { x: 0, y: 0 };
      state.socket.emit('sindes:input', { vx: 0, vy: 0 });
    }
  });

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    state.mouseClientX = e.clientX;
    state.mouseClientY = e.clientY;
    if (!state.room || (state.room.phase !== 'playing' && state.room.phase !== 'transition')) return;
    if (e.button === 2) {
      if (state.aimSkill) { state.aimSkill = null; return; }
      const rect = canvas.getBoundingClientRect();
      const wx = e.clientX - rect.left - canvas.clientWidth / 2 + state.camX;
      const wy = e.clientY - rect.top - canvas.clientHeight / 2 + state.camY;
      state.moveTarget = { x: wx, y: wy };
      state.moveRipples.push({ x: wx, y: wy, bornAt: performance.now() });
      if (state.moveRipples.length > 8) state.moveRipples.shift();
    } else if (e.button === 0 && e.pointerType === 'mouse') {
      if (!state.chargeStartAt) {
        state.chargeStartAt = performance.now();
        state.chargeSource = 'mouse';
      }
    }
  });
  window.addEventListener('pointerup', (e) => {
    if (e.button === 0 && state.chargeStartAt && state.chargeSource === 'mouse') {
      const charged = (performance.now() - state.chargeStartAt) >= 650;
      state.chargeStartAt = 0;
      state.chargeSource = null;
      triggerAction('atk', true, { charged });
    }
  });

  let joyPid = null;
  function updateJoy(cx, cy) {
    const rect = joyEl.getBoundingClientRect();
    const ox = rect.left + rect.width / 2;
    const oy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.36;
    let dx = cx - ox, dy = cy - oy;
    const d = Math.hypot(dx, dy);
    if (d > maxR) { dx = (dx / d) * maxR; dy = (dy / d) * maxR; }
    knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
    state.moveTarget = null;
    state.joyVec = { x: dx / maxR, y: dy / maxR };
  }
  joyEl?.addEventListener('pointerdown', (e) => {
    e.preventDefault(); joyPid = e.pointerId; joyEl.setPointerCapture?.(e.pointerId); updateJoy(e.clientX, e.clientY);
  });
  joyEl?.addEventListener('pointermove', (e) => { if (e.pointerId === joyPid) updateJoy(e.clientX, e.clientY); });
  const resetJoy = (e) => {
    if (e.pointerId !== joyPid) return;
    joyPid = null; state.joyVec = { x: 0, y: 0 }; knobEl.style.transform = 'translate(0px, 0px)';
  };
  joyEl?.addEventListener('pointerup', resetJoy);
  joyEl?.addEventListener('pointercancel', resetJoy);

  function sendMovement(now) {
    const r = state.room;
    if (!r || (r.phase !== 'playing' && r.phase !== 'transition') || !state.socket?.connected) {
      state.moveTarget = null;
      return;
    }
    let vx = state.joyVec.x, vy = state.joyVec.y;
    if (state.keys.has('ArrowLeft')) vx -= 1;
    if (state.keys.has('ArrowRight')) vx += 1;
    if (state.keys.has('ArrowUp')) vy -= 1;
    if (state.keys.has('ArrowDown')) vy += 1;

    const me = r.players?.find((p) => String(p.id) === String(state.myId));
    if (me?.alive && Math.hypot(me.vx || 0, me.vy || 0) > 28) {
      SindesAudio.playFootstep(me.x, now);
    }
    if (vx === 0 && vy === 0 && state.gpActive && Math.hypot(state.gpMoveVec.x, state.gpMoveVec.y) > 0.05) {
      vx = state.gpMoveVec.x;
      vy = state.gpMoveVec.y;
    }
    if (vx === 0 && vy === 0 && state.moveTarget && me) {
      const dx = state.moveTarget.x - me.x;
      const dy = state.moveTarget.y - me.y;
      const d = Math.hypot(dx, dy);
      if (d > 14) { vx = dx / d; vy = dy / d; }
      else state.moveTarget = null;
    }
    const m = Math.hypot(vx, vy);
    if (m > 1) { vx /= m; vy /= m; }

    if (m <= 0.05) {
      const serverMoving = me && me.alive && !me.dashing && !me.hitStun && Math.hypot(me.vx || 0, me.vy || 0) > 15;
      if (state.lastSentVec.x !== 0 || state.lastSentVec.y !== 0 || (serverMoving && now - state.lastInputAt > 250)) {
        state.lastSentVec = { x: 0, y: 0 };
        state.lastInputAt = now;
        state.socket.emit('sindes:input', { vx: 0, vy: 0 });
      }
      return;
    }
    if (Math.hypot(vx - state.lastSentVec.x, vy - state.lastSentVec.y) > 0.05 || (now - state.lastInputAt > 33)) {
      state.lastSentVec = { x: vx, y: vy };
      state.lastInputAt = now;
      state.socket.emit('sindes:input', { vx, vy });
    }
  }

  function renderHeroPreviews(now) {
    if (heroModal.hidden) return;
    const frame = Math.floor(now / 180) % 4;
    for (const h of HEROES) {
      const cv = heroRow?.querySelector(`[data-preview-hero="${h.id}"]`);
      const wcv = heroRow?.querySelector(`[data-wpn-hero="${h.id}"]`);
      if (wcv && weaponsSheet.ready) {
        const wctx = wcv.getContext('2d');
        wctx.clearRect(0, 0, wcv.width, wcv.height);
        drawSheetCell(wctx, weaponsSheet, h.wpnRow, h.wpnCol, 20, 20, 32, false, true);
      }
      if (!cv) continue;
      const pctx = cv.getContext('2d');
      pctx.clearRect(0, 0, cv.width, cv.height);
      const hs = heroSheets[h.id];
      const st = state.hoverStates.get(h.id) || { mode: 'idle', shyUntil: 0 };
      if (st.mode === 'shy' && now >= st.shyUntil) st.mode = 'idle';

      let sheet = hs.idle;
      let row = 0;
      if (st.mode === 'hover') {
        sheet = hs.char;
        row = Math.floor(now / 720) % 2;
      } else if (st.mode === 'shy') {
        sheet = hs.char;
        row = 2;
      }
      drawSheetCell(pctx, sheet, row, frame, 55, 112, 92, false, false);
    }
  }

  function lerpEntity(key, tx, ty, dt) {
    let rp = state.renderPos.get(key);
    if (!rp) {
      rp = { x: tx, y: ty };
      state.renderPos.set(key, rp);
    } else {
      const k = Math.min(1, dt * 22);
      rp.x += (tx - rp.x) * k;
      rp.y += (ty - rp.y) * k;
    }
    return rp;
  }

  // Nạp 3 ảnh khu vực để nối bản đồ tuyến tính & thực hiện Viewport Culling
  const zoneImgs = ZONES.map((z) => {
    const obj = { ready: false, img: new Image() };
    obj.img.onload = () => { obj.ready = true; };
    obj.img.src = z.imgUrl;
    return obj;
  });

  const FIREFLIES = Array.from({ length: 56 }, (_, i) => ({
    x: 90 + ((i * 293) % (WORLD_W - 180)),
    y: 90 + ((i * 313) % (WORLD_H - 180)),
    sp: 0.4 + (i % 5) * 0.16,
    ph: i * 1.17,
    r: 1.8 + (i % 3) * 0.9,
    col: i % 3 === 0 ? '#a7f3d0' : '#fde68a',
  }));

  function drawBridgeAndStream(b, now, viewL, viewR) {
    if (!b || b.x2 < viewL || b.x1 > viewR) return;
    const bw = b.x2 - b.x1;
    const bh = b.y2 - b.y1;
    ctx.save();
    if (b.kind === 'wood') {
      // Suối nước chảy dưới cầu gỗ
      const waterGrad = ctx.createLinearGradient(b.x1, 0, b.x2, 0);
      waterGrad.addColorStop(0, '#0c4a6e');
      waterGrad.addColorStop(0.5, '#0284c7');
      waterGrad.addColorStop(1, '#0c4a6e');
      ctx.fillStyle = waterGrad;
      ctx.fillRect(b.x1 - 30, 0, bw + 60, WORLD_H);
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.25)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 8; i++) {
        const wy = ((now * 0.06 + i * 140) % WORLD_H);
        const wx = b.x1 + 25 + ((i * 67) % Math.max(40, bw - 50));
        ctx.beginPath(); ctx.moveTo(wx, wy); ctx.lineTo(wx, wy + 28); ctx.stroke();
      }
      // Sàn cầu gỗ
      ctx.fillStyle = '#5c3a21';
      ctx.fillRect(b.x1, b.y1, bw, bh);
      ctx.strokeStyle = '#3b2313';
      ctx.lineWidth = 2;
      for (let px = b.x1; px < b.x2; px += 28) {
        ctx.beginPath(); ctx.moveTo(px, b.y1); ctx.lineTo(px, b.y2); ctx.stroke();
      }
      ctx.fillStyle = '#7c4d2b';
      ctx.fillRect(b.x1, b.y1 - 10, bw, 12);
      ctx.fillRect(b.x1, b.y2 - 2, bw, 12);
    } else {
      // Hành lang đá cổ
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(b.x1, b.y1, bw, bh);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 2;
      for (let px = b.x1; px < b.x2; px += 44) {
        ctx.beginPath(); ctx.moveTo(px, b.y1); ctx.lineTo(px, b.y2); ctx.stroke();
      }
      ctx.fillStyle = '#334155';
      ctx.fillRect(b.x1, b.y1 - 10, bw, 10);
      ctx.fillRect(b.x1, b.y2, bw, 10);
    }
    ctx.restore();
  }

  function spawnBossDebris(x, y) {
    const now = performance.now();
    for (let i = 0; i < 14; i++) {
      const ang = (Math.PI * 2 * i) / 14 + (Math.random() - 0.5) * 0.35;
      const spd = 95 + Math.random() * 165;
      state.debrisParticles.push({
        kind: 'rock',
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd * 0.65,
        z: 6,
        vz: 180 + Math.random() * 160,
        sz: 5 + Math.random() * 6,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 10,
        bornAt: now, dur: 680 + Math.random() * 220,
      });
    }
    for (let i = 0; i < 10; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 90;
      state.debrisParticles.push({
        kind: 'smoke',
        x: x + Math.cos(ang) * 18,
        y: y + Math.sin(ang) * 12,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd * 0.6 - 18,
        sz: 16 + Math.random() * 16,
        bornAt: now, dur: 580 + Math.random() * 240,
      });
    }
    if (state.debrisParticles.length > 90) {
      state.debrisParticles.splice(0, state.debrisParticles.length - 90);
    }
  }

  function drawStitchedWorld(r, now) {
    const zIdx = r?.zoneIndex || 0;
    const curZ = ZONES[zIdx] || ZONES[0];
    const zi = zoneImgs[zIdx] || zoneImgs[0];
    if (zi.ready && zi.img.naturalWidth > 0) {
      ctx.drawImage(zi.img, 0, 0, WORLD_W, WORLD_H);
    } else {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(curZ.x1, curZ.y1, curZ.x2 - curZ.x1, curZ.y2 - curZ.y1);
    }

    // Vòng gợn sóng khi chuột phải di chuyển
    for (let i = state.moveRipples.length - 1; i >= 0; i--) {
      const rp = state.moveRipples[i];
      const age = (now - rp.bornAt) / 480;
      if (age >= 1) { state.moveRipples.splice(i, 1); continue; }
      ctx.save();
      ctx.globalAlpha = 1 - age;
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(rp.x, rp.y, 8 + age * 24, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    if (!r) return;

    // Cổng Quái ở cuối sàn bên phải khi đang chuẩn bị / thả quái
    if ((r.pendingMonsters || 0) > 0 || (r.graceMs || 0) > 0) {
      const gx = curZ.x2 - 80;
      const gy = 590;
      const pulse = 0.65 + 0.35 * Math.sin(now * 0.008);
      ctx.save();
      ctx.strokeStyle = `rgba(192, 132, 252, ${pulse})`;
      ctx.fillStyle = 'rgba(147, 51, 234, 0.24)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(gx, gy, 32, 54, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    // Cổng Dịch Chuyển sang màn tiếp theo
    if (r.phase === 'transition') {
      const px = curZ.x2 - 90;
      const py = 590;
      const pulse = 0.6 + 0.4 * Math.sin(now * 0.008);
      ctx.save();
      ctx.strokeStyle = `rgba(74, 222, 128, ${pulse})`;
      ctx.fillStyle = 'rgba(34, 197, 94, 0.26)';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.ellipse(px, py, 38, 62, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#4ade80';
      ctx.font = '900 18px "Be Vietnam Pro", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('TIẾN VÀO CỔNG ➜', px - 10, py - 74);
      ctx.restore();
    }
  }

  function drawMobaCursor(r, vw, vh) {
    const mx = state.mouseClientX;
    const my = state.mouseClientY;
    if (!Number.isFinite(mx) || !Number.isFinite(my) || mx < 0 || my < 0 || mx > vw || my > vh) return;
    const rect = canvas.getBoundingClientRect();
    const wx = mx - rect.left - canvas.clientWidth / 2 + state.camX;
    const wy = my - rect.top - canvas.clientHeight / 2 + state.camY;
    const hoverMonster = Boolean(r?.monsters?.some((m) => Math.hypot(m.x - wx, m.y - wy) <= m.r + 18));
    const col = hoverMonster ? '#ef4444' : (state.aimSkill ? '#a855f7' : '#38bdf8');

    ctx.save();
    ctx.translate(mx, my);
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = 2;
    ctx.shadowColor = col;
    ctx.shadowBlur = 8;
    ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 14, Math.sin(a) * 14);
      ctx.lineTo(Math.cos(a) * 19, Math.sin(a) * 19);
      ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(0, 0, 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  const BUBBLES = Array.from({ length: 34 }, (_, i) => ({
    x: 120 + ((i * 211) % (WORLD_W - 240)),
    y: 120 + ((i * 173) % (WORLD_H - 200)),
    sp: 28 + (i % 5) * 10,
    r: 3 + (i % 4) * 2.2,
    ph: i * 0.9,
  }));

  const SNOWFLAKES = Array.from({ length: 58 }, (_, i) => ({
    x: (i * 193) % WORLD_W,
    y: (i * 137) % WORLD_H,
    sp: 34 + (i % 5) * 12,
    r: 2 + (i % 3) * 1.4,
    ph: i * 1.1,
  }));

  function drawAmbientForestOverlay(now, vw, vh, r) {
    const zIdx = r?.zoneIndex || 0;
    const isWater = zIdx >= 6 && zIdx <= 8;
    const isSnow = zIdx >= 9;
    if (isWater) {
      // Bong bóng nước dưới biển bay lên cho Tầng 7-8-9
      for (const b of BUBBLES) {
        const bx = b.x + Math.sin(now * 0.002 + b.ph) * 14;
        const by = WORLD_H - (((now * 0.001 * b.sp + b.y) % (WORLD_H - 120)) + 60);
        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = '#bae6fd';
        ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(bx, by, b.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.restore();
      }
    } else if (isSnow) {
      // Tuyết rơi nhẹ cho Tầng 10-11-12
      for (const s of SNOWFLAKES) {
        const sx = (s.x + Math.sin(now * 0.0015 + s.ph) * 28 + now * 0.012) % WORLD_W;
        const sy = (s.y + now * 0.001 * s.sp) % WORLD_H;
        ctx.save();
        ctx.globalAlpha = 0.72;
        ctx.fillStyle = '#e0f2fe';
        ctx.beginPath(); ctx.arc(sx, sy, s.r, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    } else {
      // Đom đóm & bào tử phát sáng cho Tầng 1-6
      for (const f of FIREFLIES) {
        const fx = f.x + Math.sin(now * 0.0012 * f.sp + f.ph) * 26;
        const fy = f.y + Math.cos(now * 0.0015 * f.sp + f.ph) * 18;
        const alpha = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(now * 0.004 + f.ph));
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = f.col;
        ctx.shadowColor = f.col;
        ctx.shadowBlur = 8;
        ctx.beginPath(); ctx.arc(fx, fy, f.r, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();

    // Tia nắng + sương mù nhẹ viền màn hình
    ctx.save();
    const rayGrad = ctx.createLinearGradient(0, 0, vw * 0.65, vh * 0.75);
    rayGrad.addColorStop(0, 'rgba(253, 230, 138, 0.09)');
    rayGrad.addColorStop(0.55, 'rgba(167, 243, 208, 0.02)');
    rayGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = rayGrad;
    ctx.fillRect(0, 0, vw, vh);

    const vig = ctx.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.36, vw / 2, vh / 2, Math.max(vw, vh) * 0.76);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(6, 12, 20, 0.38)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, vw, vh);

    // Banner chuẩn bị Wave (2.5 giây đầu màn)
    if (r && r.graceMs > 0) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.beginPath(); ctx.roundRect?.(vw / 2 - 170, 74, 340, 44, 12); ctx.fill();
      ctx.font = '900 18px "Be Vietnam Pro", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fde047';
      ctx.fillText(`⚔️ WAVE ${r.wave} — Sẵn sàng (${(r.graceMs / 1000).toFixed(1)}s)`, vw / 2, 102);
    }

    // Hiệu ứng fade khi chuyển màn
    if (now < state.fadeUntil) {
      const a = Math.sin(((state.fadeUntil - now) / state.fadeDur) * Math.PI);
      ctx.fillStyle = `rgba(6, 10, 18, ${Math.max(0, Math.min(0.92, a))})`;
      ctx.fillRect(0, 0, vw, vh);
    }
    ctx.restore();

    drawMobaCursor(r, vw, vh);
  }

  function drawMobaIndicator(me, meRp) {
    if (!state.aimSkill || !me || !me.alive) return;
    const h = HERO_MAP.get(me.heroId) || HEROES[0];
    const aim = getAimVector();
    const ang = Math.atan2(aim.aimY || 0, aim.aimX || 1);
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const sk = state.aimSkill;

    ctx.save();
    ctx.strokeStyle = h.color;
    ctx.fillStyle = `${h.color}2e`;
    ctx.lineWidth = 2.5;

    if (sk === 'ult' && (h.id === 'alaric' || h.id === 'scarlett' || h.id === 'leon')) {
      const cx = (h.id === 'leon') ? meRp.x : meRp.x + dx * 170;
      const cy = (h.id === 'leon') ? meRp.y : meRp.y + dy * 170;
      ctx.beginPath(); ctx.arc(cx, cy, 125, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    } else if (sk === 'sk1' && h.id === 'alaric') {
      ctx.beginPath(); ctx.arc(meRp.x + dx * 150, meRp.y + dy * 150, 105, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    } else if (sk === 'sk1' && (h.id === 'kael' || h.id === 'leon')) {
      ctx.beginPath(); ctx.arc(meRp.x, meRp.y, 105, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    } else if (sk === 'sk1' && (h.id === 'lyra' || h.id === 'scarlett')) {
      const spread = h.id === 'lyra' ? 0.42 : 0.34;
      ctx.beginPath();
      ctx.moveTo(meRp.x, meRp.y);
      ctx.arc(meRp.x, meRp.y, 340, ang - spread, ang + spread);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
    } else if (sk === 'atk' && (h.id === 'kael' || h.id === 'leon')) {
      ctx.beginPath(); ctx.arc(meRp.x + dx * 42, meRp.y + dy * 42, 56, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    } else {
      const len = sk === 'ult' ? 420 : 340;
      const halfW = sk === 'ult' ? 38 : 14;
      ctx.translate(meRp.x, meRp.y);
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.rect(14, -halfW, len - 24, halfW * 2);
      ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(len + 12, 0);
      ctx.lineTo(len - 10, -halfW - 8);
      ctx.lineTo(len - 10, halfW + 8);
      ctx.closePath();
      ctx.fillStyle = h.color;
      ctx.fill();
    }
    ctx.restore();
  }

  function drawArenaAndWorld(now, dt) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    if (canvas.width !== Math.round(vw * dpr) || canvas.height !== Math.round(vh * dpr)) {
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;

    const r = state.room;
    const me = r?.players?.find((p) => String(p.id) === String(state.myId));
    let meRp = null;
    if (me) {
      meRp = lerpEntity(`p_${me.id}`, me.x, me.y, dt);
      let targetCamX = vw >= WORLD_W ? WORLD_W / 2 : Math.max(vw / 2, Math.min(WORLD_W - vw / 2, meRp.x));
      let targetCamY = vh >= WORLD_H ? WORLD_H / 2 : Math.max(vh / 2, Math.min(WORLD_H - vh / 2, meRp.y));
      if (Math.hypot(targetCamX - state.camX, targetCamY - state.camY) > 600) {
        state.camX = targetCamX;
        state.camY = targetCamY;
      } else {
        state.camX += (targetCamX - state.camX) * Math.min(1, dt * 14);
        state.camY += (targetCamY - state.camY) * Math.min(1, dt * 14);
      }
    } else {
      state.camX = WORLD_W / 2;
      state.camY = WORLD_H / 2;
    }

    ctx.fillStyle = '#0b1020';
    ctx.fillRect(0, 0, vw, vh);

    ctx.save();
    let shakeX = 0, shakeY = 0;
    if (now < state.shakeUntil) {
      shakeX = (Math.random() - 0.5) * 2 * state.shakeMag;
      shakeY = (Math.random() - 0.5) * 2 * state.shakeMag;
    }
    ctx.translate(vw / 2 - state.camX + shakeX, vh / 2 - state.camY + shakeY);

    drawStitchedWorld(r, now);

    if (!r) { ctx.restore(); return; }

    // Vẽ vật phẩm rơi (Heal / Hồi chiêu)
    for (const dr of r.drops || []) {
      const bob = Math.sin(now * 0.006 + dr.id) * 4;
      const isHeal = dr.kind === 'heal' || dr.kind === 'boss_heal';
      ctx.save();
      ctx.translate(dr.x, dr.y + bob);
      ctx.fillStyle = isHeal ? 'rgba(34, 197, 94, 0.25)' : 'rgba(56, 189, 248, 0.25)';
      ctx.strokeStyle = isHeal ? '#4ade80' : '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, dr.kind === 'boss_heal' ? 20 : 15, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.font = `${dr.kind === 'boss_heal' ? 20 : 16}px system-ui`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isHeal ? '❤️' : '⚡', 0, 1);
      ctx.restore();
    }

    if (me && meRp) drawMobaIndicator(me, meRp);

    // Vẽ tia ngắm tím 0.4s của Quái đánh xa + luồng phun lửa Boss 9 + vòng đỏ cảnh báo
    for (const m of r.monsters || []) {
      if (m.fireCone) {
        const fc = m.fireCone;
        const mp = state.renderPos.get(`m_${m.id}`) || fc;
        const mouthX = mp.x + ((m.facing || 1) >= 0 ? 18 : -18);
        const mouthY = mp.y - 68;
        ctx.save();
        ctx.translate(mouthX, mouthY);
        ctx.rotate(fc.ang);
        if (!fc.active) {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 290, -0.58, 0.58); ctx.closePath(); ctx.fill(); ctx.stroke();
        } else if (vfxBoss9Sheet.ready) {
          const fCol = Math.floor(now / 110) % 4;
          drawSheetCell(ctx, vfxBoss9Sheet, 2, fCol, 118, 0, 240, false, true);
        }
        ctx.restore();
      }
      if (m.aimLine) {
        ctx.save();
        ctx.strokeStyle = 'rgba(192, 132, 252, 0.72)';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.beginPath(); ctx.moveTo(m.x, m.y - 16); ctx.lineTo(m.aimLine.tx, m.aimLine.ty); ctx.stroke();
        ctx.restore();
      }
      if (!m.windup) continue;
      const w = m.windup;
      ctx.save();
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.9)';
      ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(w.x, w.y, w.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(239, 68, 68, 0.32)';
      ctx.beginPath(); ctx.arc(w.x, w.y, w.r * w.pct, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    // Vẽ gạch vỡ bay lên & khói bụi khi Boss bổ xuống
    for (let i = state.debrisParticles.length - 1; i >= 0; i--) {
      const dp = state.debrisParticles[i];
      const age = (now - dp.bornAt) / dp.dur;
      if (age >= 1) { state.debrisParticles.splice(i, 1); continue; }
      if (dp.kind === 'rock') {
        dp.x += dp.vx * dt;
        dp.y += dp.vy * dt;
        dp.vz -= 680 * dt;
        dp.z = Math.max(0, dp.z + dp.vz * dt);
        if (dp.z === 0) { dp.vx *= 0.75; dp.vy *= 0.75; }
        dp.rot += dp.vrot * dt;
        ctx.save();
        ctx.globalAlpha = 1 - age * 0.65;
        ctx.translate(dp.x, dp.y - dp.z);
        ctx.rotate(dp.rot);
        ctx.fillStyle = '#57534e';
        ctx.strokeStyle = '#fb923c';
        ctx.lineWidth = 1.2;
        ctx.fillRect(-dp.sz / 2, -dp.sz / 2, dp.sz, dp.sz * 0.8);
        ctx.strokeRect(-dp.sz / 2, -dp.sz / 2, dp.sz, dp.sz * 0.8);
        ctx.restore();
      } else {
        dp.x += dp.vx * dt;
        dp.y += dp.vy * dt;
        ctx.save();
        ctx.globalAlpha = (1 - age) * 0.42;
        ctx.fillStyle = '#94a3b8';
        ctx.beginPath(); ctx.arc(dp.x, dp.y, dp.sz * (0.7 + age * 0.9), 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }

    const frame = Math.floor(now / 155) % 4;
    for (const m of (r.monsters || []).slice().sort((a, b) => a.y - b.y)) {
      const mp = lerpEntity(`m_${m.id}`, m.x, m.y, dt);
      const isBoss9 = m.kind === 'boss9';
      const mvx = m.vx !== undefined ? m.vx : (m.x - mp.x) * 20;
      const mvy = m.vy !== undefined ? m.vy : (m.y - mp.y) * 20;
      const mMoving = Math.hypot(mvx, mvy) > 10;
      const mSheet = isBoss9
        ? ((m.actionRow !== null && m.actionRow !== undefined) ? monsterSheets.boss9 : (mMoving ? monsterSheets.boss9Run : monsterSheets.boss9))
        : (monsterSheets[m.kind] || monsterSheets.melee);
      const mH = isBoss9 ? (m.isClone ? 136 : 156) : (m.kind === 'boss' ? 124 : 68);
      const leapZ = m.leapZ || 0;
      const shadowScale = Math.max(0.4, 1 - leapZ / 160);
      ctx.save();
      ctx.translate(mp.x, mp.y);
      if (m.kind === 'bomber') {
        const pulse = 0.65 + 0.35 * Math.sin(now * 0.015);
        ctx.strokeStyle = `rgba(249, 115, 22, ${pulse})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(0, 0, m.r + 7, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(0,0,0,0.38)';
      ctx.beginPath(); ctx.ellipse(0, m.r * 0.72, m.r * 1.1 * shadowScale, m.r * 0.45 * shadowScale, 0, 0, Math.PI * 2); ctx.fill();

      ctx.translate(0, -leapZ);
      if (mSheet?.ready) {
        let flip = Math.abs(mvx) > 4 ? (mvx < 0) : ((m.facing || 1) < 0);
        let mRow = 0;
        let mCol = frame;
        if (isBoss9) {
          if (m.actionRow !== null && m.actionRow !== undefined) {
            mRow = m.actionRow;
            mCol = (m.leapFrame !== null && m.leapFrame !== undefined) ? m.leapFrame : frame;
            flip = (m.facing || 1) < 0;
          } else if (mMoving) {
            const d8 = dirToRowAndFlip(mvx, mvy);
            mRow = d8.row;
            flip = d8.flip;
          } else {
            mRow = 0;
            mCol = 0;
          }
        } else if (m.leapFrame !== null && m.leapFrame !== undefined) {
          mRow = 3;
          mCol = m.leapFrame;
        } else if (m.hit) {
          mRow = 4;
          mCol = 0;
        } else if (m.attacking || m.windup) {
          mRow = 3;
        } else if (mvy < -18 && Math.abs(mvy) >= Math.abs(mvx) * 0.55) {
          mRow = 2;
        } else if (Math.abs(mvx) > Math.abs(mvy) * 1.35) {
          mRow = 1;
        }
        if (m.hit) ctx.globalAlpha = 0.72;
        drawSheetCell(ctx, mSheet, mRow, mCol, 0, m.r * 0.75, mH, flip, false);
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = m.hit ? '#ffffff' : (m.kind === 'boss' || isBoss9 ? '#dc2626' : (m.kind === 'ranger' ? '#9333ea' : '#22c55e'));
        ctx.beginPath(); ctx.arc(0, 0, m.r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 2.5; ctx.stroke();
      }

      const bw = (m.kind === 'boss' || isBoss9) ? 110 : 44;
      const barY = -mH + m.r * 0.4;
      ctx.fillStyle = 'rgba(15,23,42,0.78)'; ctx.fillRect(-bw / 2, barY, bw, 5);
      ctx.fillStyle = (m.kind === 'boss' || isBoss9) ? '#f97316' : (m.kind === 'bomber' ? '#fb923c' : '#ef4444');
      ctx.fillRect(-bw / 2, barY, bw * Math.max(0, m.hp / m.maxHp), 5);
      if (m.kind === 'bomber') {
        ctx.font = '12px system-ui'; ctx.textAlign = 'center';
        ctx.fillText('💣', 0, barY - 4);
      } else if (m.kind === 'boss' || isBoss9) {
        ctx.font = '800 11px "Be Vietnam Pro", system-ui, sans-serif'; ctx.textAlign = 'center';
        ctx.fillStyle = m.isFinalBoss ? '#fde047' : '#fb923c';
        ctx.fillText(isBoss9 ? (m.isClone ? 'PHÂN THÂN' : '🔱 THỦY MA BOSS LV.' + (m.lv || 11)) : (m.isFinalBoss ? `👑 ĐẠI BOSS LV.${m.lv || 12}` : `BOSS LV.${m.lv || 1}`), 0, barY - 5);
      } else {
        ctx.font = '700 10px "Be Vietnam Pro", system-ui, sans-serif'; ctx.textAlign = 'center';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(`LV.${m.lv || 1}`, 0, barY - 4);
      }
      ctx.restore();
    }

    // Hoạt ảnh Boss bị đánh bại slow-motion nằm xuống (chờ 3 giây trước khi hiện menu Buff)
    if (r.dyingBoss) {
      const db = r.dyingBoss;
      const isB9 = db.kind === 'boss9';
      const dSheet = isB9 ? monsterSheets.boss9 : monsterSheets.boss;
      const dH = isB9 ? 156 : 124;
      const dCol = Math.min(3, Math.floor((db.pct || 0) * 4));
      ctx.save();
      ctx.translate(db.x, db.y);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.beginPath(); ctx.ellipse(0, 24, 52, 20, 0, 0, Math.PI * 2); ctx.fill();
      if (dSheet?.ready) {
        drawSheetCell(ctx, dSheet, 4, dCol, 0, 26, dH, (db.facing || 1) < 0, false);
      }
      ctx.font = '900 18px "Be Vietnam Pro", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fde047';
      ctx.fillText('⚔️ BOSS ĐÃ BỊ HẠ GỤC!', 0, -dH + 10);
      ctx.restore();
    }

    // Vẽ vệt bóng mờ (After-image) khi nhân vật đang Lướt!
    for (let i = state.dashTrails.length - 1; i >= 0; i--) {
      const tr = state.dashTrails[i];
      const age = (now - tr.bornAt) / 240;
      if (age >= 1) { state.dashTrails.splice(i, 1); continue; }
      ctx.save();
      ctx.translate(tr.x, tr.y);
      ctx.globalAlpha = (1 - age) * 0.42;
      drawSheetCell(ctx, tr.sheet, tr.row, tr.frame, 0, 22, 78, tr.flip, false);
      ctx.restore();
    }

    for (const p of (r.players || []).slice().sort((a, b) => a.y - b.y)) {
      if (!p.heroId) continue;
      const rp = lerpEntity(`p_${p.id}`, p.x, p.y, dt);
      const h = HERO_MAP.get(p.heroId) || HEROES[0];
      const hs = heroSheets[h.id];
      const moving = Math.hypot(p.vx || 0, p.vy || 0) > 14;
      const isMe = String(p.id) === String(state.myId);
      const aim = isMe ? getAimVector() : {};
      const dirX = aim.aimX ?? (p.aimX ?? p.facing ?? 1);
      const dirY = aim.aimY ?? (p.aimY ?? 0);
      const dir = dirToRowAndFlip(dirX, dirY);

      let sheet = hs.idle;
      let row = dir.row;
      let flip = dir.flip;
      let drawFrame = frame;
      if (!p.alive) {
        if (!state.deadAtMap.has(p.id)) state.deadAtMap.set(p.id, now);
        const deadAge = now - state.deadAtMap.get(p.id);
        drawFrame = Math.min(3, Math.floor((deadAge / 800) * 4));
        sheet = hs.char; row = 4; flip = false;
      } else {
        state.deadAtMap.delete(p.id);
        if (p.hitStun) { sheet = hs.char; row = 3; flip = p.facing < 0; }
        else if (p.attacking) { sheet = hs.attack; }
        else if (moving) { sheet = hs.run; }
      }

      // Lưu vệt bóng mờ khi đang Lướt (Dash)
      if (p.alive && p.dashing) {
        const lastT = state.lastTrailAt.get(p.id) || 0;
        if (now - lastT >= 42) {
          state.lastTrailAt.set(p.id, now);
          state.dashTrails.push({ x: rp.x, y: rp.y, sheet, row, frame, flip, bornAt: now });
          if (state.dashTrails.length > 24) state.dashTrails.shift();
        }
      }

      ctx.save();
      ctx.translate(rp.x, rp.y);
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.beginPath(); ctx.ellipse(0, 22, 22, 9, 0, 0, Math.PI * 2); ctx.fill();

      drawSheetCell(ctx, sheet, row, drawFrame, 0, 22, 78, flip, false);

      // Vũ khí gắn vào tay xoay góc theo 8 hướng + vung khi đánh
      if (p.alive && weaponsSheet.ready) {
        const aimAng = Math.atan2(dirY, dirX);
        const handX = Math.cos(aimAng) * 18;
        const handY = -12 + Math.sin(aimAng) * 14;
        const swingOffset = p.attacking ? Math.sin(now * 0.03) * 0.85 : 0;
        ctx.save();
        ctx.translate(handX, handY);
        ctx.rotate(aimAng + Math.PI * 0.25 + swingOffset);
        drawSheetCell(ctx, weaponsSheet, h.wpnRow, h.wpnCol, 6, -6, 30, false, true);
        ctx.restore();
      }

      if (p.alive && p.shielded) {
        ctx.strokeStyle = h.color;
        ctx.fillStyle = `${h.color}28`;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, -14, 42, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      if (isMe && p.alive && state.chargeStartAt > 0) {
        const pct = Math.min(1, (now - state.chargeStartAt) / 650);
        const col = pct >= 1 ? '#fde047' : '#38bdf8';
        // Hiển thị vùng hình nón tụ lực trực tiếp TRONG LÚC GIỮ NÚT cho 2 tướng cận chiến Kael & Leon
        if (p.heroId === 'kael' || p.heroId === 'leon') {
          const chargeAng = Math.atan2(dirY, dirX);
          ctx.save();
          ctx.rotate(chargeAng);
          ctx.fillStyle = pct >= 1 ? 'rgba(253, 224, 71, 0.22)' : 'rgba(56, 189, 248, 0.14)';
          ctx.strokeStyle = col;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, 165, -0.92, 0.92);
          ctx.closePath();
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, 165 * pct, -0.92, 0.92);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        ctx.strokeStyle = col;
        ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.arc(0, 12, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct); ctx.stroke();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        ctx.fillRect(-26, 30, 52, 6);
        ctx.fillStyle = col;
        ctx.fillRect(-25, 31, 50 * pct, 4);
      }
      if (!p.alive) {
        ctx.strokeStyle = 'rgba(74, 222, 128, 0.45)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.beginPath(); ctx.arc(0, 0, 65, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        if ((p.reviveProgress || 0) > 0) {
          ctx.strokeStyle = '#4ade80';
          ctx.lineWidth = 4;
          ctx.beginPath(); ctx.arc(0, 0, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.reviveProgress); ctx.stroke();
          ctx.font = '700 11px "Be Vietnam Pro", system-ui, sans-serif';
          ctx.textAlign = 'center'; ctx.fillStyle = '#4ade80';
          ctx.fillText(`Hồi sinh ${Math.round(p.reviveProgress * 100)}%`, 0, 46);
        }
      }

      // Tên User + Thanh Máu đi theo ngay trên đầu nhân vật
      ctx.font = '800 12px "Be Vietnam Pro", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.92)';
      const labelTxt = `[LV.${p.lv || 1}] ${p.name}`;
      ctx.strokeText(labelTxt, 0, -72);
      ctx.fillStyle = isMe ? '#fde047' : '#f8fafc';
      ctx.fillText(labelTxt, 0, -72);

      const hpPct = Math.max(0, Math.min(1, (p.hp || 0) / Math.max(1, p.maxHp || 100)));
      const hpW = 48;
      const hpH = 6;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.fillRect(-hpW / 2 - 1, -65, hpW + 2, hpH + 2);
      ctx.fillStyle = hpPct > 0.5 ? '#22c55e' : (hpPct > 0.25 ? '#eab308' : '#ef4444');
      ctx.fillRect(-hpW / 2, -64, hpW * hpPct, hpH);
      ctx.restore();
    }

    const activeProjIds = new Set();
    for (const pr of r.projectiles || []) {
      activeProjIds.add(pr.id);
      let pp = state.projPos.get(pr.id);
      if (!pp) {
        pp = { x: pr.x, y: pr.y };
        state.projPos.set(pr.id, pp);
      } else {
        pp.x += (pr.vx || 0) * dt;
        pp.y += (pr.vy || 0) * dt;
        pp.x += (pr.x - pp.x) * 0.25;
        pp.y += (pr.y - pp.y) * 0.25;
      }
      const h = HERO_MAP.get(pr.heroId) || HEROES[0];
      const hVfx = heroVfxSheets[h.id];
      // Sửa lỗi nhân bản chùm tia: đạn bay của Lyra & Scarlett (sk1) dùng Hàng 0 (1 mũi tên / 1 lá bài đơn sắc nét!)
      const isSingleProj = pr.kind === 'sk1' && (h.id === 'lyra' || h.id === 'scarlett');
      const vRow = pr.kind === 'ult' ? 2 : (isSingleProj ? 0 : (pr.kind === 'sk1' ? 1 : 0));
      const sz = pr.kind === 'ult' ? 96 : 50;
      const ang = Math.atan2(pr.vy || 0, pr.vx || 1);
      ctx.save();
      ctx.translate(pp.x, pp.y);
      ctx.rotate(ang);
      if (hVfx?.ready && !pr.fromMonster) {
        drawSheetCell(ctx, hVfx, vRow, frame, 0, 0, sz, false, true);
      } else if (pr.fromMonster && pr.kind === 'water_vortex' && vfxWaterSheet.ready) {
        drawSheetCell(ctx, vfxWaterSheet, 0, frame % 3, 0, 0, 56, false, true);
      } else if (pr.fromMonster && vfxEnemySheet.ready) {
        drawSheetCell(ctx, vfxEnemySheet, 1, frame, 0, 0, 44, false, true);
      } else {
        ctx.fillStyle = pr.fromMonster ? '#f43f5e' : h.color;
        ctx.beginPath(); ctx.arc(0, 0, pr.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
    for (const pid of state.projPos.keys()) {
      if (!activeProjIds.has(pid)) state.projPos.delete(pid);
    }

    const VFX_ROW_MAP = { atk: 0, sk1: 1, ult: 2, shield: 3, block: 3, dash: 4 };
    for (let i = state.vfxList.length - 1; i >= 0; i--) {
      const v = state.vfxList[i];
      const age = (now - v.bornAt) / v.dur;
      if (age >= 1) { state.vfxList.splice(i, 1); continue; }
      const h = HERO_MAP.get(v.heroId) || HEROES[0];
      const hVfx = heroVfxSheets[h.id];
      const animFrame = Math.min(3, Math.floor(age * 4));
      ctx.save();
      ctx.globalAlpha = 1 - age * 0.65;
      if (v.type === 'hit' && vfxPackSheet.ready) {
        drawSheetCell(ctx, vfxPackSheet, 1, animFrame, v.x, v.y, 72, false, true);
      } else if ((v.type === 'lizardThrust' || v.type === 'waterClaw') && vfxWaterSheet.ready) {
        const wRow = v.type === 'lizardThrust' ? 1 : 2;
        const ang = Math.atan2(v.dy || 0, v.dx || 1);
        ctx.save();
        ctx.translate(v.x, v.y);
        ctx.rotate(ang);
        drawSheetCell(ctx, vfxWaterSheet, wRow, animFrame, 0, 0, 135, false, true);
        ctx.restore();
      } else if ((v.type === 'boss9Tentacle' || v.type === 'boss9Slam' || v.type === 'boss9Roar') && vfxBoss9Sheet.ready) {
        const bRow = v.type === 'boss9Tentacle' ? 0 : (v.type === 'boss9Slam' ? 1 : 3);
        const bSz = v.type === 'boss9Roar' ? 320 : (v.type === 'boss9Slam' ? 300 : 210);
        if (v.type === 'boss9Tentacle') {
          const ang = Math.atan2(v.dy || 0, v.dx || 1);
          ctx.save(); ctx.translate(v.x, v.y); ctx.rotate(ang);
          drawSheetCell(ctx, vfxBoss9Sheet, bRow, animFrame, 0, 0, bSz, false, true);
          ctx.restore();
        } else {
          drawSheetCell(ctx, vfxBoss9Sheet, bRow, animFrame, v.x, v.y, bSz, false, true);
        }
      } else if ((v.type === 'monsterAtk' || v.type === 'bossCleave' || v.type === 'bossSlam') && vfxEnemySheet.ready) {
        const eRow = v.type === 'bossSlam' ? 2 : 0;
        const eSz = v.type === 'bossSlam' ? 255 : (v.type === 'bossCleave' ? 180 : 104);
        if (v.type === 'bossSlam') {
          drawSheetCell(ctx, vfxEnemySheet, eRow, animFrame, v.x, v.y, eSz, false, true);
        } else {
          const ang = Math.atan2(v.dy || 0, v.dx || 1);
          ctx.save();
          ctx.translate(v.x, v.y);
          ctx.rotate(ang);
          drawSheetCell(ctx, vfxEnemySheet, eRow, animFrame, 0, 0, eSz, false, true);
          ctx.restore();
        }
      } else if (hVfx?.ready && VFX_ROW_MAP[v.type] !== undefined) {
        const vRow = VFX_ROW_MAP[v.type];
        // Đồng bộ đường kính VFX khớp 100% với bán kính Hitbox trên server (atk=115, sk1=210, ult=250)
        const baseSz = v.type === 'ult' ? 250 : (v.type === 'sk1' ? 210 : (v.type === 'shield' || v.type === 'block' ? 108 : 115));
        const shouldRotate = (v.type === 'atk' || v.type === 'sk1' || v.type === 'dash') && v.dx !== undefined && v.dy !== undefined;
        const ang = shouldRotate ? Math.atan2(v.dy, v.dx) : 0;
        ctx.save();
        ctx.translate(v.x, v.y);
        if (ang) ctx.rotate(ang);
        drawSheetCell(ctx, hVfx, vRow, animFrame, 0, 0, baseSz * (0.88 + age * 0.24), false, true);
        ctx.restore();
      } else if (v.type === 'explode' || v.type === 'thorns') {
        ctx.strokeStyle = v.type === 'explode' ? '#f97316' : h.color;
        ctx.fillStyle = v.type === 'explode' ? 'rgba(249,115,22,0.28)' : `${h.color}30`;
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(v.x, v.y, 26 + age * 78, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      } else if (v.type === 'pickup' || v.type === 'revive') {
        const col = v.type === 'revive' ? '#4ade80' : (v.kind === 'cdr' ? '#38bdf8' : '#4ade80');
        ctx.strokeStyle = col;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(v.x, v.y, 18 + age * 46, 0, Math.PI * 2); ctx.stroke();
        ctx.font = '800 13px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.fillStyle = col;
        const lbl = v.type === 'revive' ? '✨ HỒI SINH!' : (v.kind === 'cdr' ? '-3s CD!' : (v.kind === 'boss_heal' ? '+55 HP!' : '+22 HP!'));
        ctx.fillText(lbl, v.x, v.y - 18 - age * 26);
      } else if (v.type === 'chargedCone') {
        const ang = Math.atan2(v.dy || 0, v.dx || 1);
        if (hVfx?.ready) {
          ctx.save();
          ctx.translate(v.x, v.y);
          ctx.rotate(ang);
          drawSheetCell(ctx, hVfx, 1, animFrame, 0, 0, 195 * (0.9 + age * 0.25), false, true);
          ctx.restore();
        }
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(v.x, v.y, 40 + age * 95, ang - 0.92, ang + 0.92); ctx.stroke();
      } else if (v.type === 'chargedShot') {
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(v.x, v.y, 14 + age * 36, 0, Math.PI * 2); ctx.stroke();
      } else if (v.type === 'levelUp') {
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(v.x, v.y, 22 + age * 65, 0, Math.PI * 2); ctx.stroke();
        ctx.font = '900 15px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.fillStyle = '#fde047';
        ctx.fillText(`✨ LEVEL UP! LV.${v.lv || ''}`, v.x, v.y - 34 - age * 36);
      } else if (v.type === 'gateOpen') {
        ctx.strokeStyle = '#4ade80';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(v.x, v.y, 24 + age * 90, 0, Math.PI * 2); ctx.stroke();
      } else if (v.type === 'shield' || v.type === 'block') {
        ctx.strokeStyle = h.color;
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(v.x, v.y, 38 + age * 28, 0, Math.PI * 2); ctx.stroke();
      }
      if (v.type === 'hit' && v.dmg) {
        ctx.strokeStyle = v.crit ? '#fb7185' : '#fde047';
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(v.x, v.y, 14 + age * 32, 0, Math.PI * 2); ctx.stroke();
        ctx.font = v.crit ? '900 19px "Be Vietnam Pro", system-ui, sans-serif' : '900 15px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = v.crit ? '#fb7185' : '#fde047';
        ctx.fillText(v.crit ? `💥 -${v.dmg}!` : `-${v.dmg}`, v.x, v.y - 24 - age * 24);
      }
      ctx.restore();
    }

    drawAmbientForestOverlay(now, vw, vh, r);
  }

  function loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - (state.lastFrameAt || now)) / 1000));
    state.lastFrameAt = now;
    try {
      pollGamepad(now);
      renderHeroPreviews(now);
      sendMovement(now);
      drawArenaAndWorld(now, dt);
    } catch (err) {
      console.error('[Sindes loop]', err);
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
