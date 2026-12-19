'use strict';
/*
 * Erzeugt ein Beispiel-Puzzle: ein selbst gemaltes Motiv, das in echte
 * Puzzleteil-Formen (mit Nasen und Löchern) geschnitten und verdreht auf
 * einem Tuch verteilt wird. Dient zum Ausprobieren und Testen der App.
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

  function paintMotif(w, h, rand) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    // Himmel
    let gr = g.createLinearGradient(0, 0, 0, h * 0.65);
    gr.addColorStop(0, '#1f5fbf'); gr.addColorStop(1, '#a8dcff');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    // Sonne
    gr = g.createRadialGradient(w * 0.8, h * 0.18, 5, w * 0.8, h * 0.18, h * 0.16);
    gr.addColorStop(0, '#fff7b0'); gr.addColorStop(0.6, '#ffd21f'); gr.addColorStop(1, 'rgba(255,190,0,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(w * 0.8, h * 0.18, h * 0.16, 0, Math.PI * 2); g.fill();
    // Wolken
    g.fillStyle = 'rgba(255,255,255,0.9)';
    for (let i = 0; i < 4; i++) {
      const x = w * (0.08 + i * 0.2) + rand() * 30, y = h * (0.1 + rand() * 0.15);
      for (let j = 0; j < 4; j++) { g.beginPath(); g.ellipse(x + j * 28, y + (j % 2) * 8, 40, 22, 0, 0, Math.PI * 2); g.fill(); }
    }
    // Berge
    g.fillStyle = '#6b5ca5';
    g.beginPath(); g.moveTo(0, h * 0.55); g.lineTo(w * 0.18, h * 0.3); g.lineTo(w * 0.35, h * 0.52); g.lineTo(w * 0.5, h * 0.33); g.lineTo(w * 0.7, h * 0.55); g.closePath(); g.fill();
    g.fillStyle = '#ffffff';
    g.beginPath(); g.moveTo(w * 0.18, h * 0.3); g.lineTo(w * 0.145, h * 0.36); g.lineTo(w * 0.215, h * 0.36); g.closePath(); g.fill();
    // Hügel
    const hills = [['#3f9b3a', 0.55], ['#5cbf3f', 0.65], ['#2e7d32', 0.78]];
    hills.forEach(([col, base], k) => {
      g.fillStyle = col; g.beginPath(); g.moveTo(0, h);
      g.lineTo(0, h * base);
      g.bezierCurveTo(w * 0.25, h * (base - 0.12 + k * 0.03), w * 0.55, h * (base + 0.08), w, h * (base - 0.06));
      g.lineTo(w, h); g.closePath(); g.fill();
    });
    // See
    gr = g.createLinearGradient(0, h * 0.72, 0, h);
    gr.addColorStop(0, '#2b8fd6'); gr.addColorStop(1, '#0d47a1');
    g.fillStyle = gr; g.beginPath(); g.ellipse(w * 0.2, h * 0.88, w * 0.2, h * 0.09, 0, 0, Math.PI * 2); g.fill();
    // Haus
    const hx = w * 0.55, hy = h * 0.6, hw = w * 0.14, hh = h * 0.16;
    g.fillStyle = '#f4e1c1'; g.fillRect(hx, hy, hw, hh);
    g.fillStyle = '#c62828'; g.beginPath(); g.moveTo(hx - 10, hy); g.lineTo(hx + hw / 2, hy - hh * 0.7); g.lineTo(hx + hw + 10, hy); g.closePath(); g.fill();
    g.fillStyle = '#6d4c41'; g.fillRect(hx + hw * 0.4, hy + hh * 0.45, hw * 0.2, hh * 0.55);
    g.fillStyle = '#4fc3f7'; g.fillRect(hx + hw * 0.1, hy + hh * 0.2, hw * 0.2, hh * 0.25); g.fillRect(hx + hw * 0.7, hy + hh * 0.2, hw * 0.2, hh * 0.25);
    // Bäume
    for (let i = 0; i < 6; i++) {
      const tx = w * (0.05 + i * 0.16 + rand() * 0.04), ty = h * (0.62 + rand() * 0.1);
      g.fillStyle = '#5d4037'; g.fillRect(tx - 5, ty, 10, 34);
      g.fillStyle = i % 2 ? '#1b5e20' : '#33691e';
      g.beginPath(); g.arc(tx, ty - 8, 26, 0, Math.PI * 2); g.fill();
    }
    // Blumen
    const flowers = ['#e91e63', '#ffeb3b', '#ffffff', '#ff5722', '#9c27b0'];
    for (let i = 0; i < 260; i++) {
      const x = rand() * w, y = h * (0.72 + rand() * 0.28);
      g.fillStyle = flowers[i % flowers.length];
      g.beginPath(); g.arc(x, y, 3 + rand() * 4, 0, Math.PI * 2); g.fill();
    }
    // Vögel
    g.strokeStyle = '#263238'; g.lineWidth = 3;
    for (let i = 0; i < 5; i++) {
      const x = w * (0.3 + rand() * 0.4), y = h * (0.08 + rand() * 0.2);
      g.beginPath(); g.moveTo(x - 12, y); g.quadraticCurveTo(x - 6, y - 8, x, y); g.quadraticCurveTo(x + 6, y - 8, x + 12, y); g.stroke();
    }
    return c;
  }

  // Zeichnet eine Kante von A in Richtung d (Einheitsvektor) mit Länge b.
  // h = +1: Nase nach außen, -1: Loch nach innen, 0: gerade Kante.
  function edgePath(ctx, ax, ay, dx, dy, b, h) {
    const nx = dy, ny = -dx; // Normale nach außen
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

  function generate({ rows = 6, cols = 8, seed = 7 } = {}) {
    const rand = rng(seed);
    const b = 100;
    const motif = paintMotif(cols * b, rows * b, rand);
    const sgn = () => (rand() < 0.5 ? -1 : 1);
    const hS = Array.from({ length: rows - 1 }, () => Array.from({ length: cols }, sgn));
    const vS = Array.from({ length: rows }, () => Array.from({ length: cols - 1 }, sgn));

    const slot = 1.8 * b, m = 40;
    const scene = document.createElement('canvas');
    scene.width = Math.round(cols * slot + 2 * m);
    scene.height = Math.round(rows * slot + 2 * m);
    const ctx = scene.getContext('2d');
    // Tuch mit leichtem Rauschen
    ctx.fillStyle = 'rgb(38,44,58)';
    ctx.fillRect(0, 0, scene.width, scene.height);
    const id = ctx.getImageData(0, 0, scene.width, scene.height);
    for (let i = 0; i < id.data.length; i += 4) {
      const n = (rand() - 0.5) * 14;
      id.data[i] += n; id.data[i + 1] += n; id.data[i + 2] += n;
    }
    ctx.putImageData(id, 0, 0);

    const order = Array.from({ length: rows * cols }, (_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }

    order.forEach((pieceIdx, slotIdx) => {
      const r = Math.floor(pieceIdx / cols), c = pieceIdx % cols;
      const sx = m + (slotIdx % cols + 0.5) * slot + (rand() - 0.5) * 0.15 * b;
      const sy = m + (Math.floor(slotIdx / cols) + 0.5) * slot + (rand() - 0.5) * 0.15 * b;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(rand() * Math.PI * 2);
      ctx.translate(-(c + 0.5) * b, -(r + 0.5) * b);
      piecePath(ctx, r, c, b, hS, vS, rows, cols);
      ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 5; ctx.shadowOffsetX = 2; ctx.shadowOffsetY = 3;
      ctx.fillStyle = '#000'; ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.clip();
      ctx.drawImage(motif, 0, 0);
      ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.restore();
    });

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

    return { photo: scene, ref, count: rows * cols, rows, cols };
  }

  return { generate };
})();
