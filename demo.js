'use strict';
/*
 * Erzeugt Beispiel-Puzzles: ein selbst gemaltes Motiv, das in echte
 * Puzzleteil-Formen (mit Nasen und Löchern) geschnitten und verdreht auf
 * einem Tuch verteilt wird. Große Puzzles werden in Stapeln „fotografiert“.
 * Dient zum Ausprobieren und Testen der App.
 */
window.PuzzleDemo = (() => {
  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function paintMotif(w, h, rand, b) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    const u = h / 600; // Maßstab relativ zum kleinen Beispiel
    const hsl = (hh, s, l) => `hsl(${hh},${s}%,${l}%)`;
    // Himmel
    let gr = g.createLinearGradient(0, 0, 0, h * 0.65);
    gr.addColorStop(0, '#1f5fbf'); gr.addColorStop(1, '#a8dcff');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    // Sonne
    gr = g.createRadialGradient(w * 0.8, h * 0.18, 5 * u, w * 0.8, h * 0.18, h * 0.16);
    gr.addColorStop(0, '#fff7b0'); gr.addColorStop(0.6, '#ffd21f'); gr.addColorStop(1, 'rgba(255,190,0,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(w * 0.8, h * 0.18, h * 0.16, 0, Math.PI * 2); g.fill();
    const cloud = (x, y, s) => {
      g.fillStyle = 'rgba(255,255,255,0.9)';
      for (let j = 0; j < 4; j++) { g.beginPath(); g.ellipse(x + j * 28 * s, y + (j % 2) * 8 * s, 40 * s, 22 * s, 0, 0, Math.PI * 2); g.fill(); }
    };
    for (let i = 0; i < 4; i++) cloud(w * (0.08 + i * 0.2) + rand() * 30 * u, h * (0.1 + rand() * 0.15), u * w / h * 0.75);
    // Berge
    g.fillStyle = '#6b5ca5';
    g.beginPath(); g.moveTo(0, h * 0.55); g.lineTo(w * 0.18, h * 0.3); g.lineTo(w * 0.35, h * 0.52); g.lineTo(w * 0.5, h * 0.33); g.lineTo(w * 0.7, h * 0.55); g.closePath(); g.fill();
    g.fillStyle = '#ffffff';
    g.beginPath(); g.moveTo(w * 0.18, h * 0.3); g.lineTo(w * 0.145, h * 0.36); g.lineTo(w * 0.215, h * 0.36); g.closePath(); g.fill();
    // Hügel
    [['#3f9b3a', 0.55], ['#5cbf3f', 0.65], ['#2e7d32', 0.78]].forEach(([col, base], k) => {
      g.fillStyle = col; g.beginPath(); g.moveTo(0, h); g.lineTo(0, h * base);
      g.bezierCurveTo(w * 0.25, h * (base - 0.12 + k * 0.03), w * 0.55, h * (base + 0.08), w, h * (base - 0.06));
      g.lineTo(w, h); g.closePath(); g.fill();
    });
    // See
    gr = g.createLinearGradient(0, h * 0.72, 0, h);
    gr.addColorStop(0, '#2b8fd6'); gr.addColorStop(1, '#0d47a1');
    g.fillStyle = gr; g.beginPath(); g.ellipse(w * 0.2, h * 0.88, w * 0.2, h * 0.09, 0, 0, Math.PI * 2); g.fill();

    const house = (hx, hy, hw, hh, wall, roof) => {
      g.fillStyle = wall; g.fillRect(hx, hy, hw, hh);
      g.fillStyle = roof; g.beginPath(); g.moveTo(hx - hw * 0.07, hy); g.lineTo(hx + hw / 2, hy - hh * 0.7); g.lineTo(hx + hw * 1.07, hy); g.closePath(); g.fill();
      g.fillStyle = '#6d4c41'; g.fillRect(hx + hw * 0.4, hy + hh * 0.45, hw * 0.2, hh * 0.55);
      g.fillStyle = '#4fc3f7'; g.fillRect(hx + hw * 0.1, hy + hh * 0.2, hw * 0.2, hh * 0.25); g.fillRect(hx + hw * 0.7, hy + hh * 0.2, hw * 0.2, hh * 0.25);
    };
    const tree = (tx, ty, s, col) => {
      g.fillStyle = '#5d4037'; g.fillRect(tx - 5 * s, ty, 10 * s, 34 * s);
      g.fillStyle = col; g.beginPath(); g.arc(tx, ty - 8 * s, 26 * s, 0, Math.PI * 2); g.fill();
    };
    const balloon = (x, y, r, hue) => {
      for (let k = 0; k < 4; k++) {
        g.fillStyle = hsl((hue + k * 35) % 360, 80, 55);
        g.beginPath(); g.ellipse(x, y, r * (1 - k * 0.25), r * 1.15, 0, 0, Math.PI * 2); g.fill();
      }
      g.strokeStyle = '#4e342e'; g.lineWidth = Math.max(1, r * 0.06);
      g.beginPath(); g.moveTo(x - r * 0.3, y + r * 1.1); g.lineTo(x - r * 0.2, y + r * 1.6); g.moveTo(x + r * 0.3, y + r * 1.1); g.lineTo(x + r * 0.2, y + r * 1.6); g.stroke();
      g.fillStyle = '#795548'; g.fillRect(x - r * 0.25, y + r * 1.6, r * 0.5, r * 0.35);
    };
    const bird = (x, y, s) => {
      g.strokeStyle = '#263238'; g.lineWidth = Math.max(1, 3 * s);
      g.beginPath(); g.moveTo(x - 12 * s, y); g.quadraticCurveTo(x - 6 * s, y - 8 * s, x, y); g.quadraticCurveTo(x + 6 * s, y - 8 * s, x + 12 * s, y); g.stroke();
    };

    house(w * 0.55, h * 0.6, w * 0.14, h * 0.16, '#f4e1c1', '#c62828');
    for (let i = 0; i < 6; i++) tree(w * (0.05 + i * 0.16 + rand() * 0.04), h * (0.62 + rand() * 0.1), u, i % 2 ? '#1b5e20' : '#33691e');
    for (let i = 0; i < 5; i++) bird(w * (0.3 + rand() * 0.4), h * (0.08 + rand() * 0.2), u);

    // Bei großen Puzzles viele zusätzliche Details (wie bei echten Großpuzzles)
    const cells = (w / b) * (h / b);
    const extra = Math.round(cells * 0.35);
    for (let i = 0; i < extra; i++) {
      const x = rand() * w, y = rand() * h, s = b / 100 * (0.6 + rand() * 1.4);
      if (y < h * 0.5) {
        const t = rand();
        if (t < 0.45) balloon(x, y, 28 * s, Math.floor(rand() * 360));
        else if (t < 0.7) bird(x, y, s * 1.5);
        else cloud(x, y, s * 0.8);
      } else if (y > h * 0.6) {
        const t = rand();
        if (t < 0.45) tree(x, y, s * 1.1, hsl(90 + rand() * 50, 60, 18 + rand() * 20));
        else if (t < 0.7) house(x, y, 70 * s, 55 * s, hsl(rand() * 60, 50, 75 + rand() * 15), hsl(rand() < 0.5 ? 0 : 20 + rand() * 200, 65, 40));
        else for (let k = 0; k < 6; k++) {
          g.fillStyle = hsl(Math.floor(rand() * 360), 85, 60);
          g.beginPath(); g.arc(x + (rand() - 0.5) * 50 * s, y + (rand() - 0.5) * 30 * s, 5 * s, 0, Math.PI * 2); g.fill();
        }
      }
    }
    // Blumen
    const flowers = ['#e91e63', '#ffeb3b', '#ffffff', '#ff5722', '#9c27b0'];
    const nf = Math.round(260 * (w * h) / (800 * 600));
    for (let i = 0; i < nf; i++) {
      const x = rand() * w, y = h * (0.72 + rand() * 0.28);
      g.fillStyle = flowers[i % flowers.length];
      g.beginPath(); g.arc(x, y, (3 + rand() * 4) * u, 0, Math.PI * 2); g.fill();
    }
    return c;
  }

  // Kante von A in Richtung d (Einheitsvektor), Länge b. h = +1 Nase, -1 Loch, 0 gerade.
  function edgePath(ctx, ax, ay, dx, dy, b, h) {
    const nx = dy, ny = -dx;
    const P = (t, o) => [ax + dx * t * b + nx * o * b * h, ay + dy * t * b + ny * o * b * h];
    if (h === 0) { ctx.lineTo(...P(1, 0)); return; }
    ctx.lineTo(...P(0.38, 0));
    ctx.bezierCurveTo(...P(0.44, 0), ...P(0.44, 0.05), ...P(0.42, 0.09));
    ctx.bezierCurveTo(...P(0.36, 0.20), ...P(0.45, 0.26), ...P(0.5, 0.26));
    ctx.bezierCurveTo(...P(0.55, 0.26), ...P(0.64, 0.20), ...P(0.58, 0.09));
    ctx.bezierCurveTo(...P(0.56, 0.05), ...P(0.56, 0), ...P(0.62, 0));
    ctx.lineTo(...P(1, 0));
  }

  function piecePath(ctx, r, c, b, hS, vS, rows, cols) {
    const x0 = c * b, y0 = r * b;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    edgePath(ctx, x0, y0, 1, 0, b, r === 0 ? 0 : -hS[r - 1][c]);
    edgePath(ctx, x0 + b, y0, 0, 1, b, c === cols - 1 ? 0 : vS[r][c]);
    edgePath(ctx, x0 + b, y0 + b, -1, 0, b, r === rows - 1 ? 0 : hS[r][c]);
    edgePath(ctx, x0, y0 + b, 0, -1, b, c === 0 ? 0 : -vS[r][c - 1]);
    ctx.closePath();
  }

  function createPuzzle({ rows = 6, cols = 8, b = 100, seed = 7 } = {}) {
    const rand = rng(seed);
    const motif = paintMotif(cols * b, rows * b, rand, b);
    const sgn = () => (rand() < 0.5 ? -1 : 1);
    const hS = Array.from({ length: rows - 1 }, () => Array.from({ length: cols }, sgn));
    const vS = Array.from({ length: rows }, () => Array.from({ length: cols - 1 }, sgn));
    // Motiv-Foto: leicht andere Helligkeit, wie bei einem echten zweiten Foto
    const ref = document.createElement('canvas');
    ref.width = motif.width; ref.height = motif.height;
    const rctx = ref.getContext('2d');
    rctx.drawImage(motif, 0, 0);
    const rd = rctx.getImageData(0, 0, ref.width, ref.height);
    for (let i = 0; i < rd.data.length; i += 4) {
      rd.data[i] = rd.data[i] * 1.05 + 4; rd.data[i + 1] = rd.data[i + 1] * 1.03 + 3; rd.data[i + 2] = rd.data[i + 2] * 0.97;
    }
    rctx.putImageData(rd, 0, 0);
    const remaining = Array.from({ length: rows * cols }, (_, i) => i);
    for (let i = remaining.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [remaining[i], remaining[j]] = [remaining[j], remaining[i]]; }
    return { rows, cols, b, motif, ref, hS, vS, rand, remaining, count: rows * cols };
  }

  // „Fotografiert“ bis zu maxCount noch nicht gelegte Teile, verdreht auf einem Tuch.
  function photoBatch(puz, maxCount = Infinity) {
    const { b, rows, cols, hS, vS, motif, rand } = puz;
    const take = puz.remaining.splice(0, maxCount);
    const n = take.length, slot = 1.8 * b, m = Math.round(0.4 * b);
    const sc = Math.max(1, Math.ceil(Math.sqrt(n * 4 / 3))), sr = Math.max(1, Math.ceil(n / sc));
    const scene = document.createElement('canvas');
    scene.width = Math.round(sc * slot + 2 * m);
    scene.height = Math.round(sr * slot + 2 * m);
    const ctx = scene.getContext('2d');
    ctx.fillStyle = 'rgb(38,44,58)';
    ctx.fillRect(0, 0, scene.width, scene.height);
    const id = ctx.getImageData(0, 0, scene.width, scene.height);
    for (let i = 0; i < id.data.length; i += 4) {
      const nz = (rand() - 0.5) * 14;
      id.data[i] += nz; id.data[i + 1] += nz; id.data[i + 2] += nz;
    }
    ctx.putImageData(id, 0, 0);
    const k = b / 100, truth = [];
    take.forEach((pieceIdx, slotIdx) => {
      const r = Math.floor(pieceIdx / cols), c = pieceIdx % cols;
      const sx = m + (slotIdx % sc + 0.5) * slot + (rand() - 0.5) * 0.15 * b;
      const sy = m + (Math.floor(slotIdx / sc) + 0.5) * slot + (rand() - 0.5) * 0.15 * b;
      const ang = rand() * Math.PI * 2;
      truth.push({ x: sx, y: sy, cell: pieceIdx, angle: ang });
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(ang);
      ctx.translate(-(c + 0.5) * b, -(r + 0.5) * b);
      piecePath(ctx, r, c, b, hS, vS, rows, cols);
      ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 5 * k; ctx.shadowOffsetX = 2 * k; ctx.shadowOffsetY = 3 * k;
      ctx.fillStyle = '#000'; ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.clip();
      ctx.drawImage(motif, 0, 0);
      ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1.5 * k; ctx.stroke();
      ctx.restore();
    });
    return { photo: scene, truth };
  }

  function generate({ rows = 6, cols = 8, seed = 7 } = {}) {
    const puz = createPuzzle({ rows, cols, seed });
    const { photo } = photoBatch(puz);
    return { photo, ref: puz.ref, count: puz.count, rows, cols };
  }

  return { createPuzzle, photoBatch, generate };
})();
