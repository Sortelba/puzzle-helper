'use strict';
/*
 * Puzzle-Helfer – läuft komplett im Browser, auch für große Puzzles (bis 10 000 Teile).
 *
 * Ablauf:
 *  1. Puzzle anlegen: Teilezahl, Motiv-Foto, Raster. Wird in IndexedDB gespeichert,
 *     zusammen mit den schon belegten Plätzen.
 *  2. Pro Foto (Stapel) Teile vom Untergrund trennen und vermessen: Ausrichtung,
 *     Körper, gerade Kanten → Ecke/Rand/Innen, Nase/Loch je Seite, 4×4-Farbraster.
 *  3. Teile den noch freien Plätzen zuordnen: Vorauswahl nach Farbe und Kantentyp,
 *     genauer Vergleich der Farbraster (4 Drehungen), globale bzw. gierige Zuordnung,
 *     Farbangleich zwischen den Fotos, Verfeinerung über passende Nasen/Löcher.
 *  4. Ansichten mit Zoom: fertiges Puzzle und Schritt für Schritt.
 */
(() => {
  const $ = (id) => document.getElementById(id);
  const G = 4;    // Farbraster pro Teil
  const CS = 40;  // Größe einer Rasterzelle in der Zielansicht (Weltkoordinaten)
  const TYPE_NAMES = { corner: 'Ecke', edge: 'Randteil', inner: 'Innenteil' };
  const TYPE_COLORS = { corner: [255, 59, 48], edge: [255, 179, 0], inner: [50, 173, 230] };
  const CONF_COLORS = { sicher: '#2fb344', mittel: '#f5a400', unsicher: '#e5383b' };
  const fmt = (n) => n.toLocaleString('de-DE');

  const state = {
    count: 1000, refImg: null, refBlob: null, rows: 0, cols: 0, placed: null, ref: null,
    photoImg: null, seg: null, pieces: [], sol: null,
    step: 0, maxStep: 0, tab: 'full', selected: -1, swapFirst: -1, demo: null,
  };

  /* ------------------------------------------------------------------ Farbe */
  const LIN = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  const labF = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  function rgb2lab(r, g, b, out, o) {
    const R = LIN[r], Gg = LIN[g], B = LIN[b];
    const fx = labF((R * 0.4124 + Gg * 0.3576 + B * 0.1805) / 0.95047);
    const fy = labF(R * 0.2126 + Gg * 0.7152 + B * 0.0722);
    const fz = labF((R * 0.0193 + Gg * 0.1192 + B * 0.9505) / 1.08883);
    out[o] = 116 * fy - 16; out[o + 1] = 500 * (fx - fy); out[o + 2] = 200 * (fy - fz);
  }

  /* ---------------------------------------------------------------- Helfer */
  function setStatus(id, msg, kind) { const el = $(id); el.textContent = msg; el.className = 'status ' + (kind || ''); }
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  function loadImage(blob) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('Das Bild konnte nicht geladen werden.'));
      img.src = URL.createObjectURL(blob);
    });
  }
  const imgW = (im) => im.naturalWidth || im.width;
  const imgH = (im) => im.naturalHeight || im.height;
  function toCanvas(src, maxDim) {
    const w = imgW(src), h = imgH(src);
    const s = Math.min(1, maxDim / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c;
  }
  function percentile(arr, p) {
    if (!arr.length) return 0;
    const a = Float32Array.from(arr).sort();
    return a[Math.min(a.length - 1, Math.floor(p * a.length))];
  }
  const placedCount = () => (state.placed ? state.placed.reduce((s, v) => s + v, 0) : 0);

  /* ---------------------------------------------------- Speicher (IndexedDB) */
  const DB = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('puzzle-helfer', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
    const tx = async (mode, fn) => {
      const db = await open();
      return new Promise((res, rej) => {
        const t = db.transaction('kv', mode), req = fn(t.objectStore('kv'));
        t.oncomplete = () => res(req && req.result);
        t.onerror = () => rej(t.error);
      });
    };
    return { get: (k) => tx('readonly', (s) => s.get(k)), set: (k, v) => tx('readwrite', (s) => s.put(v, k)), del: (k) => tx('readwrite', (s) => s.delete(k)) };
  })();
  let saveTimer = 0;
  function saveProject() {
    if (state.demo || !state.refBlob || !state.placed) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      DB.set('project', { count: state.count, rows: state.rows, cols: state.cols, refBlob: state.refBlob, placed: state.placed, updated: Date.now() })
        .catch((e) => console.warn('Speichern fehlgeschlagen', e));
    }, 300);
  }

  /* --------------------------------------------------------- Zoom-Ansicht */
  function makeViewer(canvas, opts) {
    const v = { W: 1, H: 1, scale: 1, ox: 0, oy: 0, draw: opts.draw, onTap: opts.onTap };
    const ptrs = new Map();
    let drag = null;
    const size = () => [canvas.clientWidth || 300, canvas.clientHeight || 300];
    v.fitScale = () => { const [cw, ch] = size(); return Math.min(cw / v.W, ch / v.H); };
    const clampScale = () => { const fs = v.fitScale(); v.scale = Math.max(fs, Math.min(v.scale, Math.max(fs, 8))); };
    const clampPos = () => {
      const [cw, ch] = size(), vw = cw / v.scale, vh = ch / v.scale;
      v.ox = vw >= v.W ? (v.W - vw) / 2 : Math.max(0, Math.min(v.W - vw, v.ox));
      v.oy = vh >= v.H ? (v.H - vh) / 2 : Math.max(0, Math.min(v.H - vh, v.oy));
    };
    v.setWorld = (W, H) => { v.W = Math.max(1, W); v.H = Math.max(1, H); };
    v.autoHeight = (frac) => {
      const cw = canvas.clientWidth || 300;
      canvas.style.height = Math.max(220, Math.round(Math.min(window.innerHeight * frac, cw * v.H / v.W))) + 'px';
    };
    v.fit = () => { v.scale = v.fitScale(); v.ox = 0; v.oy = 0; clampPos(); v.render(); };
    v.focus = (x, y, span) => {
      const [cw, ch] = size();
      v.scale = Math.min(cw, ch) / span; clampScale();
      v.ox = x - cw / 2 / v.scale; v.oy = y - ch / 2 / v.scale; clampPos(); v.render();
    };
    v.zoom = (f, sx, sy) => {
      const [cw, ch] = size();
      if (sx === undefined) { sx = cw / 2; sy = ch / 2; }
      const wx = v.ox + sx / v.scale, wy = v.oy + sy / v.scale;
      v.scale *= f; clampScale();
      v.ox = wx - sx / v.scale; v.oy = wy - sy / v.scale; clampPos(); v.render();
    };
    v.render = () => {
      if (!canvas.clientWidth) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1), [cw, ch] = size();
      const pw = Math.round(cw * dpr), ph = Math.round(ch * dpr);
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#e9e5df'; ctx.fillRect(0, 0, pw, ph);
      const k = dpr * v.scale;
      ctx.setTransform(k, 0, 0, k, -v.ox * k, -v.oy * k);
      ctx.imageSmoothingQuality = 'high';
      v.draw(ctx, { x0: v.ox, y0: v.oy, x1: v.ox + cw / v.scale, y1: v.oy + ch / v.scale, px: 1 / v.scale });
    };
    canvas.addEventListener('pointerdown', (e) => {
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* egal */ }
      ptrs.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (ptrs.size === 1) drag = { sx: e.offsetX, sy: e.offsetY, ox: v.ox, oy: v.oy, moved: false };
      else if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        drag = { pinch: true, d: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: v.scale, moved: true };
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!ptrs.has(e.pointerId) || !drag) return;
      ptrs.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (!drag.pinch && ptrs.size === 1) {
        const dx = e.offsetX - drag.sx, dy = e.offsetY - drag.sy;
        if (Math.abs(dx) + Math.abs(dy) > 6) drag.moved = true;
        if (drag.moved) { v.ox = drag.ox - dx / v.scale; v.oy = drag.oy - dy / v.scale; clampPos(); v.render(); }
      } else if (drag.pinch && ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        v.zoom((drag.scale * d / drag.d) / v.scale, (a.x + b.x) / 2, (a.y + b.y) / 2);
      }
    });
    const end = (e) => {
      if (!ptrs.has(e.pointerId)) return;
      const tap = drag && !drag.moved && !drag.pinch && ptrs.size === 1 && e.type === 'pointerup';
      ptrs.delete(e.pointerId);
      if (tap && v.onTap) v.onTap(v.ox + e.offsetX / v.scale, v.oy + e.offsetY / v.scale, v);
      if (!ptrs.size) drag = null;
      else { const [p] = [...ptrs.values()]; drag = { sx: p.x, sy: p.y, ox: v.ox, oy: v.oy, moved: true }; }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); v.zoom(Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY); }, { passive: false });
    if (window.ResizeObserver) new ResizeObserver(() => v.render()).observe(canvas);
    return v;
  }

  // Drehungsunabhängige Kurzbeschreibung eines Farbrasters: Mitte (2×2) und Rand (12 Felder)
  const CENTER = new Set([G + 1, G + 2, 2 * G + 1, 2 * G + 2]);
  function invariant(desc, cnt, base) {
    const o = new Float32Array(6), w = [0, 0];
    for (let g = 0; g < G * G; g++) {
      if (cnt && cnt[g] < 2) continue;
      const t = CENTER.has(g) ? 0 : 1;
      for (let c = 0; c < 3; c++) o[3 * t + c] += desc[base + 3 * g + c];
      w[t]++;
    }
    for (let t = 0; t < 2; t++) for (let c = 0; c < 3; c++) o[3 * t + c] /= w[t] || 1;
    if (!w[0]) for (let c = 0; c < 3; c++) o[c] = o[3 + c];
    if (!w[1]) for (let c = 0; c < 3; c++) o[3 + c] = o[c];
    return o;
  }

  /* ---------------------------------------------------- Bildverarbeitung */
  function morph(src, W, H, r, dilate) {
    const tmp = new Uint8Array(W * H), out = new Uint8Array(W * H);
    const P = new Int32Array(Math.max(W, H) + 1);
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) P[x + 1] = P[x] + src[row + x];
      for (let x = 0; x < W; x++) {
        const lo = x - r < 0 ? 0 : x - r, hi = x + r >= W ? W - 1 : x + r, c = P[hi + 1] - P[lo];
        tmp[row + x] = dilate ? (c > 0 ? 1 : 0) : (c === hi - lo + 1 ? 1 : 0);
      }
    }
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) P[y + 1] = P[y] + tmp[y * W + x];
      for (let y = 0; y < H; y++) {
        const lo = y - r < 0 ? 0 : y - r, hi = y + r >= H ? H - 1 : y + r, c = P[hi + 1] - P[lo];
        out[y * W + x] = dilate ? (c > 0 ? 1 : 0) : (c === hi - lo + 1 ? 1 : 0);
      }
    }
    return out;
  }

  function fillHoles(m, W, H) {
    const seen = new Uint8Array(W * H), q = new Int32Array(W * H);
    let qh = 0, qt = 0;
    const push = (i) => { if (!m[i] && !seen[i]) { seen[i] = 1; q[qt++] = i; } };
    for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
    for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
    while (qh < qt) {
      const i = q[qh++], x = i % W;
      if (x > 0) push(i - 1);
      if (x < W - 1) push(i + 1);
      if (i >= W) push(i - W);
      if (i < W * (H - 1)) push(i + W);
    }
    for (let i = 0; i < W * H; i++) if (!m[i] && !seen[i]) m[i] = 1;
  }

  function labelComponents(m, W, H) {
    const lab = new Int32Array(W * H), q = new Int32Array(W * H), comps = [];
    let n = 0;
    for (let i0 = 0; i0 < W * H; i0++) {
      if (!m[i0] || lab[i0]) continue;
      n++;
      let qh = 0, qt = 0;
      q[qt++] = i0; lab[i0] = n;
      let area = 0, minx = W, maxx = 0, miny = H, maxy = 0, sx = 0, sy = 0;
      while (qh < qt) {
        const j = q[qh++], x = j % W, y = (j - x) / W;
        area++; sx += x; sy += y;
        if (x < minx) minx = x; if (x > maxx) maxx = x;
        if (y < miny) miny = y; if (y > maxy) maxy = y;
        if (x > 0 && m[j - 1] && !lab[j - 1]) { lab[j - 1] = n; q[qt++] = j - 1; }
        if (x < W - 1 && m[j + 1] && !lab[j + 1]) { lab[j + 1] = n; q[qt++] = j + 1; }
        if (y > 0 && m[j - W] && !lab[j - W]) { lab[j - W] = n; q[qt++] = j - W; }
        if (y < H - 1 && m[j + W] && !lab[j + W]) { lab[j + W] = n; q[qt++] = j + W; }
      }
      comps.push({ label: n, area, minx, maxx, miny, maxy, cx: sx / area + 0.5, cy: sy / area + 0.5 });
    }
    return { lab, comps, n };
  }

  function otsu(values, maxV, bins) {
    const hist = new Float64Array(bins);
    for (let i = 0; i < values.length; i++) hist[Math.min(bins - 1, Math.floor(values[i] / maxV * bins))]++;
    let sum = 0;
    for (let i = 0; i < bins; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = 0, bestT = 0;
    for (let t = 0; t < bins; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = values.length - wB; if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; bestT = t; }
    }
    return (bestT + 1) / bins * maxV;
  }

  function twoPeaks(h, off, minSep) {
    const n = h.length, s = new Float32Array(n);
    for (let i = 1; i < n - 1; i++) s[i] = h[i - 1] + 2 * h[i] + h[i + 1];
    let i1 = 1;
    for (let i = 1; i < n - 1; i++) if (s[i] > s[i1]) i1 = i;
    let i2 = -1;
    for (let i = 1; i < n - 1; i++) if (Math.abs(i - i1) >= minSep && (i2 < 0 || s[i] > s[i2])) i2 = i;
    if (i2 < 0) i2 = i1;
    const refine = (i) => { const a = s[i - 1], b = s[i], c = s[i + 1], den = a - 2 * b + c; return i + (den < 0 ? 0.5 * (a - c) / den : 0) - off; };
    const p1 = refine(i1), p2 = refine(i2);
    return { lo: Math.min(p1, p2), hi: Math.max(p1, p2) };
  }

  function analyzePiece(comp, labels, W, H, rgba) {
    const { label, minx, maxx, miny, maxy, cx, cy } = comp;
    const bx = [], by = [];
    for (let y = miny; y <= maxy; y++) {
      for (let x = minx; x <= maxx; x++) {
        const i = y * W + x;
        if (labels[i] !== label) continue;
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1 ||
            labels[i - 1] !== label || labels[i + 1] !== label || labels[i - W] !== label || labels[i + W] !== label) {
          bx.push(x + 0.5 - cx); by.push(y + 0.5 - cy);
        }
      }
    }
    const n = bx.length;
    const ext = Math.max(maxx - minx, maxy - miny) + 1;
    const nb = Math.ceil(ext * 3) + 8, off = nb / 2;
    const hu = new Float32Array(nb), hv = new Float32Array(nb);
    const fill = (th) => {
      hu.fill(0); hv.fill(0);
      const c = Math.cos(th), s = Math.sin(th);
      for (let k = 0; k < n; k++) {
        const u = bx[k] * c + by[k] * s + off, v = -bx[k] * s + by[k] * c + off;
        const iu = Math.floor(u), fu = u - iu, iv = Math.floor(v), fv = v - iv;
        hu[iu] += 1 - fu; hu[iu + 1] += fu; hv[iv] += 1 - fv; hv[iv + 1] += fv;
      }
    };
    const score = (th) => { fill(th); let s = 0; for (let i = 0; i < nb; i++) s += hu[i] * hu[i] + hv[i] * hv[i]; return s; };
    // Ausrichtung: bei der richtigen Drehung liegen die geraden Kantenstücke auf wenigen Linien
    let best = 0, bestS = -1;
    for (let d = 0; d < 90; d += 1) { const sc = score(d * Math.PI / 180); if (sc > bestS) { bestS = sc; best = d; } }
    let fine = best;
    for (let d = best - 1; d <= best + 1.001; d += 0.2) { const sc = score(d * Math.PI / 180); if (sc > bestS) { bestS = sc; fine = d; } }
    const theta = fine * Math.PI / 180, ct = Math.cos(theta), st = Math.sin(theta);
    fill(theta);
    const us = new Float32Array(n), vs = new Float32Array(n);
    let umin = 1e9, umax = -1e9, vmin = 1e9, vmax = -1e9;
    for (let k = 0; k < n; k++) {
      const u = bx[k] * ct + by[k] * st, v = -bx[k] * st + by[k] * ct;
      us[k] = u; vs[k] = v;
      if (u < umin) umin = u; if (u > umax) umax = u;
      if (v < vmin) vmin = v; if (v > vmax) vmax = v;
    }
    const pu = twoPeaks(hu, off, 0.45 * (umax - umin)), pv = twoPeaks(hv, off, 0.45 * (vmax - vmin));
    const left = pu.lo, right = pu.hi, top = pv.lo, bottom = pv.hi;
    const bw = Math.max(2, right - left), bh = Math.max(2, bottom - top), bs = (bw + bh) / 2;

    // Gerade Kante: in der Seitenmitte liegt die Kontur auf der Linie (bei Nase/Loch nicht)
    const tol = Math.max(1.2, 0.035 * bs), NB = Math.max(4, Math.min(10, Math.round(0.2 * bs / 1.6)));
    const cov = [new Uint8Array(NB), new Uint8Array(NB), new Uint8Array(NB), new Uint8Array(NB)];
    const out = [0, 0, 0, 0];
    for (let k = 0; k < n; k++) {
      const u = us[k], v = vs[k], gu = (u - left) / bw, gv = (v - top) / bh;
      if (gu >= 0.4 && gu < 0.6) {
        const b = Math.min(NB - 1, Math.floor((gu - 0.4) / 0.2 * NB));
        if (Math.abs(v - top) <= tol) cov[0][b] = 1;
        if (Math.abs(v - bottom) <= tol) cov[2][b] = 1;
        if (v < top - 3 * tol) out[0]++;
        if (v > bottom + 3 * tol) out[2]++;
      }
      if (gv >= 0.4 && gv < 0.6) {
        const b = Math.min(NB - 1, Math.floor((gv - 0.4) / 0.2 * NB));
        if (Math.abs(u - right) <= tol) cov[1][b] = 1;
        if (Math.abs(u - left) <= tol) cov[3][b] = 1;
        if (u > right + 3 * tol) out[1]++;
        if (u < left - 3 * tol) out[3]++;
      }
    }
    const sideScores = cov.map((c, s) => {
      let v = 0; for (let i = 0; i < NB; i++) v += c[i];
      v /= NB;
      if (out[s] > 0.1 * bs) v *= 0.3;
      return v;
    });
    const flats = sideScores.map((v) => v >= 0.75);
    const knobs = flats.map((f, s) => (f ? 0 : out[s] > 0.1 * bs ? 1 : -1)); // 1 Nase, -1 Loch, 0 gerade
    const aspectBad = bw / bh < 0.75 || bw / bh > 1.33;
    let typeUnsure = aspectBad || sideScores.some((v) => v >= 0.45 && v < 0.75);
    const nFlat = flats.filter(Boolean).length;
    let type = 'inner';
    if (nFlat === 1) type = 'edge';
    else if (nFlat >= 2) {
      type = 'corner';
      if (!(nFlat === 2 && !(flats[0] && flats[2]) && !(flats[1] && flats[3]))) typeUnsure = true;
    }

    // Farbraster im Kern des ausgerichteten Teils
    const desc = new Float32Array(G * G * 3), cnt = new Float32Array(G * G), mean = new Float32Array(3), lab = new Float32Array(3);
    let area = 0;
    for (let y = miny; y <= maxy; y++) {
      for (let x = minx; x <= maxx; x++) {
        const i = y * W + x;
        if (labels[i] !== label) continue;
        area++;
        rgb2lab(rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2], lab, 0);
        mean[0] += lab[0]; mean[1] += lab[1]; mean[2] += lab[2];
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        const gu = ((dx * ct + dy * st) - left) / bw, gv = ((-dx * st + dy * ct) - top) / bh;
        if (gu < 0.1 || gu >= 0.9 || gv < 0.1 || gv >= 0.9) continue;
        const gi = Math.floor((gv - 0.1) / 0.8 * G) * G + Math.floor((gu - 0.1) / 0.8 * G);
        desc[3 * gi] += lab[0]; desc[3 * gi + 1] += lab[1]; desc[3 * gi + 2] += lab[2]; cnt[gi]++;
      }
    }
    for (let g = 0; g < G * G; g++) if (cnt[g]) { desc[3 * g] /= cnt[g]; desc[3 * g + 1] /= cnt[g]; desc[3 * g + 2] /= cnt[g]; }
    mean[0] /= area; mean[1] /= area; mean[2] /= area;
    const inv = invariant(desc, cnt, 0);

    // Ausgeschnittenes Bild des Teils
    const cw = maxx - minx + 1, ch = maxy - miny + 1;
    const crop = document.createElement('canvas');
    crop.width = cw; crop.height = ch;
    const cctx = crop.getContext('2d'), cd = cctx.createImageData(cw, ch);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const i = (y + miny) * W + (x + minx), o = 4 * (y * cw + x);
        cd.data[o] = rgba[4 * i]; cd.data[o + 1] = rgba[4 * i + 1]; cd.data[o + 2] = rgba[4 * i + 2];
        cd.data[o + 3] = labels[i] === label ? 255 : 0;
      }
    }
    cctx.putImageData(cd, 0, 0);

    const bu = (left + right) / 2, bv = (top + bottom) / 2;
    return {
      label, x0: minx, y0: miny, w: cw, h: ch, cx, cy, area, theta,
      bcx: cx + bu * ct - bv * st, bcy: cy + bu * st + bv * ct,
      bodySize: bs, flats, knobs, sideScores, type, typeUnsure,
      desc, cnt, mean, inv, crop, removed: false, notes: [],
      cell: -1, k: 0, conf: null, userFixed: false,
    };
  }

  function segment(img, sens, fast) {
    const canvas = toCanvas(img, fast ? 2000 : 4000);
    const W = canvas.width, H = canvas.height, N = W * H;
    const rgba = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const lab = new Float32Array(3);

    // Hintergrundfarbe vom Bildrand
    const bw = Math.max(3, Math.round(Math.min(W, H) * 0.02));
    const every = Math.max(1, Math.floor(2 * bw * (W + H) / 40000));
    const samples = [];
    let c = 0;
    for (let y = 0; y < H; y++) {
      const inRow = y < bw || y >= H - bw;
      for (let x = 0; x < W; x++) {
        if (!inRow && x >= bw && x < W - bw) { x = W - bw - 1; continue; }
        if ((c++ % every) === 0) samples.push(y * W + x);
      }
    }
    const sLab = samples.map((i) => { rgb2lab(rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2], lab, 0); return [lab[0], lab[1], lab[2]]; });
    const bg = [0, 1, 2].map((ch) => percentile(sLab.map((v) => v[ch]), 0.5));
    const WL = 0.5; // Helligkeit weniger stark gewichten (Schatten)
    const dist = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      rgb2lab(rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2], lab, 0);
      const dl = (lab[0] - bg[0]) * WL, da = lab[1] - bg[1], db = lab[2] - bg[2];
      dist[i] = Math.sqrt(dl * dl + da * da + db * db);
    }
    const noise = percentile(samples.map((i) => dist[i]), 0.9);
    const thr = Math.max(noise * 1.6 + 2, otsu(dist, 120, 240) * 0.5) * sens;
    let mask = new Uint8Array(N);
    for (let i = 0; i < N; i++) mask[i] = dist[i] > thr ? 1 : 0;

    const r = Math.max(1, Math.round(Math.min(W, H) / 700));
    mask = morph(morph(mask, W, H, r, false), W, H, r, true);
    mask = morph(morph(mask, W, H, r, true), W, H, r, false);
    fillHoles(mask, W, H);
    const { lab: labels, comps, n } = labelComponents(mask, W, H);

    let cand = comps.filter((cp) => cp.area >= Math.max(30, N * 0.000005) && cp.area < N * 0.5);
    const medArea = percentile(cand.map((cp) => cp.area), 0.5);
    cand = cand.filter((cp) => cp.area >= 0.3 * medArea);

    const labelToPiece = new Int32Array(n + 1).fill(-1);
    const pieces = cand.map((cp, idx) => {
      labelToPiece[cp.label] = idx;
      const p = analyzePiece(cp, labels, W, H, rgba);
      p.id = idx;
      p.touchesBorder = cp.minx === 0 || cp.miny === 0 || cp.maxx === W - 1 || cp.maxy === H - 1;
      return p;
    });
    const medBody = percentile(pieces.map((p) => p.bodySize), 0.5);
    for (const p of pieces) {
      if (p.area > 1.8 * medArea) { p.typeUnsure = true; p.notes.push('vielleicht mehrere Teile, die sich berühren'); }
      if (p.bodySize < 0.7 * medBody || p.bodySize > 1.4 * medBody) { p.typeUnsure = true; p.notes.push('ungewöhnliche Größe'); }
      if (p.touchesBorder) { p.typeUnsure = true; p.notes.push('liegt am Bildrand (evtl. abgeschnitten)'); }
    }
    return { canvas, W, H, labels, labelToPiece, pieces, medBody };
  }

  /* ------------------------------------------------- Erkennungs-Overlay */
  function buildOverlay() {
    const seg = state.seg;
    const c = document.createElement('canvas');
    c.width = seg.W; c.height = seg.H;
    seg.overlay = c; seg.octx = c.getContext('2d', { willReadFrequently: true });
    state.pieces.forEach((_, i) => paintOverlayPiece(i));
  }
  function paintOverlayPiece(i) {
    const seg = state.seg, p = state.pieces[i], { W, H, labels } = seg;
    const t = Math.max(1, Math.round(Math.max(W, H) / 700));
    const col = i === state.selected ? [255, 255, 255] : p.removed ? [120, 120, 120] : TYPE_COLORS[p.type];
    const id = seg.octx.getImageData(p.x0, p.y0, p.w, p.h), d = id.data;
    for (let y = 0; y < p.h; y++) {
      for (let x = 0; x < p.w; x++) {
        const gx = x + p.x0, gy = y + p.y0, gi = gy * W + gx;
        if (labels[gi] !== p.label) continue;
        const edge = gx < t || gy < t || gx >= W - t || gy >= H - t ||
          labels[gi - t] !== p.label || labels[gi + t] !== p.label || labels[gi - t * W] !== p.label || labels[gi + t * W] !== p.label;
        const o = 4 * (y * p.w + x);
        d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2];
        d[o + 3] = edge ? 255 : (p.removed ? 150 : 80);
      }
    }
    seg.octx.putImageData(id, p.x0, p.y0);
  }
  function drawDetect(ctx, r) {
    const seg = state.seg;
    if (!seg) return;
    ctx.drawImage(seg.canvas, 0, 0);
    ctx.drawImage(seg.overlay, 0, 0);
    const rad = Math.max(9 * r.px, seg.medBody * 0.18);
    ctx.font = `bold ${rad * 1.3}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const p of state.pieces) {
      if (p.cx < r.x0 - rad || p.cx > r.x1 + rad || p.cy < r.y0 - rad || p.cy > r.y1 + rad) continue;
      if (p.removed) {
        ctx.strokeStyle = '#fff'; ctx.lineWidth = rad * 0.3;
        ctx.beginPath(); ctx.moveTo(p.cx - rad, p.cy - rad); ctx.lineTo(p.cx + rad, p.cy + rad);
        ctx.moveTo(p.cx + rad, p.cy - rad); ctx.lineTo(p.cx - rad, p.cy + rad); ctx.stroke();
      } else if (p.typeUnsure) {
        ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.strokeStyle = '#222'; ctx.lineWidth = rad * 0.12;
        ctx.beginPath(); ctx.arc(p.cx, p.cy, rad, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#222'; ctx.fillText('?', p.cx, p.cy + rad * 0.05);
      }
    }
  }

  /* -------------------------------------------- Typ von Hand korrigieren */
  function setType(p, t) {
    p.typeUnsure = false;
    if (t === 'removed') { p.removed = !p.removed; return; }
    p.removed = false; p.type = t;
    const sc = p.sideScores;
    if (t === 'inner') p.flats = [false, false, false, false];
    else if (t === 'edge') {
      let bi = 0; for (let s = 1; s < 4; s++) if (sc[s] > sc[bi]) bi = s;
      p.flats = [0, 1, 2, 3].map((s) => s === bi);
    } else {
      let bi = 0, bv = -1;
      for (let s = 0; s < 4; s++) { const v = sc[s] + sc[(s + 1) % 4]; if (v > bv) { bv = v; bi = s; } }
      p.flats = [0, 1, 2, 3].map((s) => s === bi || s === (bi + 1) % 4);
    }
    p.knobs = p.flats.map((f, s) => (f ? 0 : p.knobs[s] || -1));
  }

  /* ---------------------------------------------------------- Zuordnung */
  const ROT = [Array.from({ length: G * G }, (_, i) => i)];
  const R1 = Array.from({ length: G * G }, (_, i) => { const r = Math.floor(i / G), c = i % G; return (G - 1 - c) * G + r; });
  for (let k = 1; k < 4; k++) ROT.push(ROT[k - 1].map((_, i) => ROT[k - 1][R1[i]]));
  const rot4 = (arr, k, empty) => { const o = [empty, empty, empty, empty]; for (let s = 0; s < 4; s++) o[(s + k) % 4] = arr[s]; return o; };

  function gridLayout(rows, cols) {
    const pad = Math.round(CS * 0.45), cells = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      cells.push({ r, c, cx: pad + (c + 0.5) * CS, cy: pad + (r + 0.5) * CS, s: CS, border: [r === 0, c === cols - 1, r === rows - 1, c === 0], label: `Reihe ${r + 1}, Spalte ${c + 1}` });
    }
    return { W: cols * CS + 2 * pad, H: rows * CS + 2 * pad, cells, pad, rows, cols, headers: [] };
  }

  function gridRank(rows, cols) {
    const rank = new Int32Array(rows * cols).fill(-1);
    let n = 0;
    const add = (r, c) => { const i = r * cols + c; if (rank[i] < 0) rank[i] = n++; };
    add(0, 0); add(0, cols - 1); add(rows - 1, cols - 1); add(rows - 1, 0);
    for (let c = 1; c < cols - 1; c++) add(0, c);
    for (let r = 1; r < rows - 1; r++) add(r, cols - 1);
    for (let c = cols - 2; c >= 1; c--) add(rows - 1, c);
    for (let r = rows - 2; r >= 1; r--) add(r, 0);
    for (let r = 1; r < rows - 1; r++) for (let c = 1; c < cols - 1; c++) add(r, c);
    return rank;
  }

  // Motiv vorbereiten: Farbraster für jede Rasterzelle
  function prepareRef(img, rows, cols) {
    const maxDim = Math.min(6000, Math.max(1200, Math.max(rows, cols) * 30));
    const canvas = toCanvas(img, maxDim);
    const W = canvas.width, H = canvas.height, m = rows * cols;
    const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const desc = new Float32Array(m * G * G * 3), cnt = new Float32Array(m * G * G), mean = new Float32Array(m * 3);
    const lab = new Float32Array(3);
    const stride = Math.max(1, Math.floor(Math.min(W / cols, H / rows) / 24));
    for (let y = 0; y < H; y += stride) {
      const r = Math.min(rows - 1, Math.floor(y * rows / H));
      const gv = (((y + 0.5) * rows / H - r) - 0.1) / 0.8;
      if (gv < 0 || gv >= 1) continue;
      const gr = Math.floor(gv * G);
      for (let x = 0; x < W; x += stride) {
        const c = Math.min(cols - 1, Math.floor(x * cols / W));
        const gu = (((x + 0.5) * cols / W - c) - 0.1) / 0.8;
        if (gu < 0 || gu >= 1) continue;
        const i = 4 * (y * W + x);
        rgb2lab(d[i], d[i + 1], d[i + 2], lab, 0);
        const idx = (r * cols + c) * G * G + gr * G + Math.floor(gu * G);
        desc[3 * idx] += lab[0]; desc[3 * idx + 1] += lab[1]; desc[3 * idx + 2] += lab[2]; cnt[idx]++;
      }
    }
    for (let j = 0; j < m; j++) {
      let w = 0;
      for (let g = 0; g < G * G; g++) {
        const idx = j * G * G + g;
        if (!cnt[idx]) continue;
        for (let ch = 0; ch < 3; ch++) { desc[3 * idx + ch] /= cnt[idx]; mean[3 * j + ch] += desc[3 * idx + ch]; }
        w++;
      }
      if (w) for (let ch = 0; ch < 3; ch++) mean[3 * j + ch] /= w;
    }
    const inv = new Float32Array(m * 6);
    for (let j = 0; j < m; j++) inv.set(invariant(desc, null, j * G * G * 3), j * 6);
    return { canvas, rows, cols, m, desc, mean, inv, key: `${rows}x${cols}` };
  }

  // Ungarische Methode (n ≤ m), Kosten als flaches Array n×m
  function hungarian(cost, n, m) {
    const INF = 1e18;
    const u = new Float64Array(n + 1), v = new Float64Array(m + 1);
    const p = new Int32Array(m + 1), way = new Int32Array(m + 1);
    const minv = new Float64Array(m + 1), used = new Uint8Array(m + 1);
    for (let i = 1; i <= n; i++) {
      p[0] = i; let j0 = 0;
      minv.fill(INF); used.fill(0);
      do {
        used[j0] = 1;
        const i0 = p[j0], row = (i0 - 1) * m;
        let delta = INF, j1 = 0;
        for (let j = 1; j <= m; j++) {
          if (used[j]) continue;
          const cur = cost[row + j - 1] - u[i0] - v[j];
          if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
          if (minv[j] < delta) { delta = minv[j]; j1 = j; }
        }
        for (let j = 0; j <= m; j++) { if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta; }
        j0 = j1;
      } while (p[j0] !== 0);
      do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
    }
    const ans = new Int32Array(n).fill(-1);
    for (let j = 1; j <= m; j++) if (p[j]) ans[p[j] - 1] = j - 1;
    return ans;
  }

  function solveGrid(ps) {
    const ref = state.ref, rows = ref.rows, cols = ref.cols, m = ref.m, n = ps.length;
    const layout = gridLayout(rows, cols);
    const placed = state.placed;
    const free = [];
    for (let j = 0; j < m; j++) if (!placed[j]) free.push(j);
    const F = free.length;
    const isBorder = (j) => layout.cells[j].border.some(Boolean);
    const isCorner = (j) => { const b = layout.cells[j].border; return (b[0] || b[2]) && (b[1] || b[3]); };
    const pools = { corner: free.filter(isCorner), edge: free.filter((j) => isBorder(j) && !isCorner(j)), inner: free.filter((j) => !isBorder(j)) };
    const dense = n * F <= 1e6;            // exakte globale Zuordnung (Ungarische Methode)
    const exhaustive = n * F <= 4.5e6;     // jedes Teil gegen jeden freien Platz vergleichen
    const K = dense ? F : 150;             // so viele beste Plätze pro Teil merken
    let tf = [[1, 0], [1, 0], [1, 0]]; // Farbangleich je Kanal: a·x + b

    const applyTf = (p) => {
      p.ndesc = new Float32Array(G * G * 3);
      for (let g = 0; g < G * G; g++) for (let c = 0; c < 3; c++) p.ndesc[3 * g + c] = p.desc[3 * g + c] * tf[c][0] + tf[c][1];
      p.ninv = Float32Array.from(p.inv, (v, i) => v * tf[i % 3][0] + tf[i % 3][1]);
    };
    const costFn = (p, j, k) => {
      const base = j * G * G * 3, map = ROT[k], cd = ref.desc;
      let s = 0, w = 0;
      for (let i = 0; i < G * G; i++) {
        const src = map[i];
        if (p.cnt[src] < 2) continue;
        const dl = p.ndesc[3 * src] - cd[base + 3 * i], da = p.ndesc[3 * src + 1] - cd[base + 3 * i + 1], db = p.ndesc[3 * src + 2] - cd[base + 3 * i + 2];
        s += Math.sqrt(dl * dl + da * da + db * db); w++;
      }
      const rf = rot4(p.flats, k, false), border = layout.cells[j].border;
      let mis = 0; for (let q = 0; q < 4; q++) if (rf[q] !== border[q]) mis++;
      return (w ? s / w : 60) + mis * (p.typeUnsure ? 8 : 25);
    };
    const bestFor = (p, j) => {
      let bc = Infinity, bk = 0;
      for (let k = 0; k < 4; k++) { const c = costFn(p, j, k); if (c < bc) { bc = c; bk = k; } }
      return { c: bc, k: bk };
    };
    const topK = (pool, score, k) => {
      if (pool.length <= k) return pool;
      const lim = Float32Array.from(score).sort()[k - 1], sel = [];
      for (let t = 0; t < pool.length && sel.length < k; t++) if (score[t] <= lim) sel.push(pool[t]);
      return sel;
    };
    const candidates = (p) => {
      let pool = dense || p.typeUnsure ? free : pools[p.type];
      if (!pool.length) pool = free;
      if (!exhaustive && pool.length > 4 * K) {
        // Vorauswahl über drehungsunabhängige Farben (Mitte + Rand des Teils)
        const dd = new Float32Array(pool.length), cv = ref.inv, pv = p.ninv;
        for (let t = 0; t < pool.length; t++) {
          const b = pool[t] * 6; let s = 0;
          for (let q = 0; q < 6; q++) { const d = (pv[q] - cv[b + q]) * (q % 3 === 0 ? 0.6 : 1); s += d * d; }
          dd[t] = s;
        }
        pool = topK(pool, dd, 4 * K);
      }
      const res = pool.map((j) => { const b = bestFor(p, j); return { j, c: b.c, k: b.k }; });
      if (res.length > K) { res.sort((a, b) => a.c - b.c); res.length = K; return res; }
      return res.sort((a, b) => a.c - b.c);
    };

    let cellPiece, cands;
    const assignAll = () => {
      ps.forEach(applyTf);
      cands = ps.map(candidates);
      cellPiece = new Int32Array(m).fill(-1);
      ps.forEach((p) => { p.cell = -1; });
      if (dense) {
        const colOf = new Int32Array(m).fill(-1);
        free.forEach((j, t) => { colOf[j] = t; });
        const cost = new Float64Array(n * F), kk = new Uint8Array(n * F);
        cands.forEach((cl, i) => cl.forEach((c) => { cost[i * F + colOf[c.j]] = c.c; kk[i * F + colOf[c.j]] = c.k; }));
        let assign;
        if (n <= F) assign = hungarian(cost, n, F);
        else {
          const t = new Float64Array(F * n);
          for (let i = 0; i < n; i++) for (let jj = 0; jj < F; jj++) t[jj * n + i] = cost[i * F + jj];
          const a2 = hungarian(t, F, n);
          assign = new Int32Array(n).fill(-1);
          for (let jj = 0; jj < F; jj++) if (a2[jj] >= 0) assign[a2[jj]] = jj;
        }
        for (let i = 0; i < n; i++) if (assign[i] >= 0) { const j = free[assign[i]]; ps[i].cell = j; ps[i].k = kk[i * F + assign[i]]; cellPiece[j] = i; }
      } else {
        // Gierig: die besten Paare zuerst
        const pairs = [];
        cands.forEach((cl, i) => cl.forEach((c) => pairs.push([c.c, i, c.j, c.k])));
        pairs.sort((a, b) => a[0] - b[0]);
        for (const [, i, j, k] of pairs) {
          if (ps[i].cell >= 0 || cellPiece[j] >= 0) continue;
          ps[i].cell = j; ps[i].k = k; cellPiece[j] = i;
        }
      }
    };
    const marginOf = (i) => {
      const p = ps[i], cl = cands[i];
      if (p.cell < 0) return 0;
      const c1 = cl.find((c) => c.j === p.cell);
      const c2 = cl.find((c) => c.j !== p.cell);
      return (c2 ? c2.c : (c1 ? c1.c : 0) + 50) - (c1 ? c1.c : 0);
    };

    // Durchgang 1, dann Farbangleich aus den sichersten Paaren, Durchgang 2
    assignAll();
    const good = ps.map((p, i) => [i, marginOf(i)]).filter(([i]) => ps[i].cell >= 0).sort((a, b) => b[1] - a[1]);
    const use = good.slice(0, Math.max(5, Math.floor(good.length / 2)));
    if (use.length >= 5) {
      const sx = [0, 0, 0], sy = [0, 0, 0], sxx = [0, 0, 0], sxy = [0, 0, 0];
      let w = 0;
      for (const [i] of use) {
        const p = ps[i], map = ROT[p.k], base = p.cell * G * G * 3;
        for (let g = 0; g < G * G; g++) {
          const src = map[g]; if (p.cnt[src] < 2) continue;
          for (let c = 0; c < 3; c++) {
            const x = p.desc[3 * src + c], y = ref.desc[base + 3 * g + c];
            sx[c] += x; sy[c] += y; sxx[c] += x * x; sxy[c] += x * y;
          }
          w++;
        }
      }
      tf = [0, 1, 2].map((c) => {
        const mx = sx[c] / w, my = sy[c] / w, vx = sxx[c] / w - mx * mx, cxy = sxy[c] / w - mx * my;
        const a = Math.min(1.4, Math.max(0.7, vx > 1e-6 ? cxy / vx : 1));
        return [a, my - a * mx];
      });
      assignAll();
    }

    // Verfeinern: Nasen müssen in Löcher benachbarter Teile passen
    const NBR = [[-1, 0], [0, 1], [1, 0], [0, -1]];
    const neighbor = (j, s) => {
      const r = Math.floor(j / cols) + NBR[s][0], c = (j % cols) + NBR[s][1];
      return r < 0 || c < 0 || r >= rows || c >= cols ? -1 : r * cols + c;
    };
    let toPiece = (qi) => ps[qi];
    const knobMis = (p, j, k, skip = -1) => {
      const kn = rot4(p.knobs, k, 0); let mis = 0;
      for (let s = 0; s < 4; s++) {
        const nj = neighbor(j, s); if (nj < 0) continue;
        const qi = cellPiece[nj]; if (qi < 0 || qi === skip) continue;
        const q = toPiece(qi), other = rot4(q.knobs, q.k, 0)[(s + 2) % 4];
        if (kn[s] === 0 || other === 0 || kn[s] === other) mis++;
      }
      return mis;
    };
    const energy = (p, j, k, skip) => costFn(p, j, k) + 10 * knobMis(p, j, k, skip);
    const bestRot = (p, j, skip) => {
      let be = Infinity, bk = 0, second = Infinity;
      for (let k = 0; k < 4; k++) { const e = energy(p, j, k, skip); if (e < be) { second = be; be = e; bk = k; } else if (e < second) second = e; }
      return { e: be, k: bk, second };
    };
    const refineRotations = () => { for (let it = 0; it < 3; it++) for (const p of ps) if (p.cell >= 0) p.k = bestRot(p, p.cell).k; };
    refineRotations();
    for (let pass = 0; pass < 2; pass++) {
      ps.forEach((p, i) => {
        const j = p.cell; if (j < 0) return;
        const cur = cands[i].find((c) => c.j === j), base = cur ? cur.c : costFn(p, j, p.k);
        for (const cand of cands[i]) {
          const jj = cand.j;
          if (jj === j) continue;
          if (cand.c > base + 8) break;
          const qi = cellPiece[jj], q = qi >= 0 ? ps[qi] : null;
          const before = energy(p, j, p.k) + (q ? energy(q, jj, q.k) : 0);
          cellPiece[j] = qi; cellPiece[jj] = i;
          const a = bestRot(p, jj, qi), b = q ? bestRot(q, j, i) : { e: 0, k: 0 };
          if (a.e + b.e < before - 0.5) {
            p.cell = jj; p.k = a.k;
            if (q) { q.cell = j; q.k = b.k; }
            return;
          }
          cellPiece[j] = i; cellPiece[jj] = qi;
        }
      });
      refineRotations();
    }

    // Sicherheit schätzen
    ps.forEach((p, i) => {
      p.userFixed = false;
      if (p.cell < 0) { p.conf = null; return; }
      const c1 = costFn(p, p.cell, p.k), margin = marginOf(i), br = bestRot(p, p.cell), mis = knobMis(p, p.cell, p.k);
      p.cost = c1; p.margin = margin; p.knobMis = mis;
      if (c1 > 30 || margin < 1 || mis >= 2) p.conf = 'unsicher';
      else if (c1 > 18 || margin < 3 || br.second - br.e < 2 || mis === 1 || p.typeUnsure) p.conf = 'mittel';
      else p.conf = 'sicher';
    });

    // Ab jetzt verweist cellPiece auf state.pieces
    for (let j = 0; j < m; j++) if (cellPiece[j] >= 0) cellPiece[j] = state.pieces.indexOf(ps[cellPiece[j]]);
    toPiece = (qi) => state.pieces[qi];
    const bestForSol = (p, j) => bestRot(p, j, -1);
    return { mode: 'grid', layout, cellPiece, rank: gridRank(rows, cols), bestFor: bestForSol, colorFit: tf };
  }

  function solveTray(ps) {
    const groups = [['corner', 'Ecken'], ['edge', 'Randteile'], ['inner', 'Innenteile']];
    const perRow = Math.max(6, Math.ceil(Math.sqrt(ps.length) * 1.4));
    const pad = Math.round(CS * 0.45), headH = Math.round(CS * 0.6), step = CS * 1.25;
    const cells = [], headers = [], cellPiece = [];
    let y = pad;
    const hue = (p) => { const chroma = Math.hypot(p.mean[1], p.mean[2]); return chroma < 8 ? 10 + p.mean[0] / 100 : Math.atan2(p.mean[2], p.mean[1]); };
    for (const [type, title] of groups) {
      const list = ps.filter((p) => p.type === type).sort((a, b) => hue(a) - hue(b));
      if (!list.length) continue;
      headers.push({ text: `${title} (${list.length})`, y: y + headH * 0.7 });
      y += headH;
      const border = type === 'corner' ? [true, false, false, true] : type === 'edge' ? [true, false, false, false] : [false, false, false, false];
      list.forEach((p, n) => {
        cells.push({ cx: pad + (n % perRow + 0.5) * step, cy: y + (Math.floor(n / perRow) + 0.5) * step, s: CS, border, label: `${title}, Platz ${n + 1}` });
        cellPiece.push(state.pieces.indexOf(p));
      });
      y += Math.ceil(list.length / perRow) * step + pad * 0.5;
    }
    const layout = { W: Math.round(perRow * step + 2 * pad), H: Math.round(y + pad), cells, pad, headers };
    const bestFor = (p, j) => {
      let bk = 0, bm = 9;
      for (let k = 0; k < 4; k++) {
        const rf = rot4(p.flats, k, false); let mis = 0;
        for (let q = 0; q < 4; q++) if (rf[q] !== cells[j].border[q]) mis++;
        if (mis < bm) { bm = mis; bk = k; }
      }
      return { e: bm, k: bk, second: Infinity };
    };
    cellPiece.forEach((pi, j) => {
      const p = state.pieces[pi];
      p.cell = j; p.k = bestFor(p, j).k; p.userFixed = false;
      p.conf = p.typeUnsure ? 'unsicher' : 'sicher';
    });
    return { mode: 'tray', layout, cellPiece: Int32Array.from(cellPiece), rank: Int32Array.from(cells.map((_, j) => j)), bestFor };
  }

  /* --------------------------------------------------------- Zeichnen */
  function drawPiece(ctx, p, cx, cy, size, k, alpha = 1) {
    const s = size / p.bodySize;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.rotate(k * Math.PI / 2);
    ctx.scale(s, s);
    ctx.rotate(-p.theta);
    ctx.translate(-p.bcx, -p.bcy);
    ctx.drawImage(p.crop, p.x0, p.y0);
    ctx.restore();
  }

  const activePieces = () => state.pieces.filter((p) => !p.removed);

  // Reihenfolge der Schritte: Zellen mit Teil, sortiert nach Ecken → Rand → Innen
  function stepOrder() {
    const sol = state.sol, out = [];
    for (let j = 0; j < sol.cellPiece.length; j++) if (sol.cellPiece[j] >= 0) out.push(j);
    return out.sort((a, b) => sol.rank[a] - sol.rank[b]);
  }

  function renderTarget(ctx, r, opts = {}) {
    const sol = state.sol;
    if (!sol) return;
    const L = sol.layout, px = r.px;
    const { upto = Infinity, order = null, highlight = -1, showConf = false, showRef = false, select = -1 } = opts;
    if (sol.mode === 'grid') {
      const gx = L.pad, gy = L.pad, gw = L.cols * CS, gh = L.rows * CS;
      const c0 = Math.max(0, Math.floor((r.x0 - gx) / CS)), c1 = Math.min(L.cols - 1, Math.floor((r.x1 - gx) / CS));
      const r0 = Math.max(0, Math.floor((r.y0 - gy) / CS)), r1 = Math.min(L.rows - 1, Math.floor((r.y1 - gy) / CS));
      // Erst alles grau (bzw. Motiv halb durchscheinend), dann die schon gelegten Plätze aus dem Motiv
      const refc = state.ref.canvas, sx = refc.width / L.cols, sy = refc.height / L.rows;
      if (showRef) ctx.drawImage(refc, gx, gy, gw, gh);
      ctx.fillStyle = showRef ? 'rgba(216,210,200,0.7)' : '#d8d2c8';
      ctx.fillRect(gx, gy, gw, gh);
      const placed = state.placed;
      for (let rr = r0; rr <= r1; rr++) {
        let run = -1;
        for (let cc = c0; cc <= c1 + 1; cc++) {
          const done = cc <= c1 && placed[rr * L.cols + cc];
          if (done && run < 0) run = cc;
          if (!done && run >= 0) {
            ctx.drawImage(refc, run * sx, rr * sy, (cc - run) * sx, sy, gx + run * CS, gy + rr * CS, (cc - run) * CS, CS);
            run = -1;
          }
        }
      }
      if (CS / px > 7) {
        ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = px;
        ctx.beginPath();
        for (let rr = r0; rr <= r1 + 1; rr++) { ctx.moveTo(gx + c0 * CS, gy + rr * CS); ctx.lineTo(gx + (c1 + 1) * CS, gy + rr * CS); }
        for (let cc = c0; cc <= c1 + 1; cc++) { ctx.moveTo(gx + cc * CS, gy + r0 * CS); ctx.lineTo(gx + cc * CS, gy + (r1 + 1) * CS); }
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = '#333'; ctx.font = `bold ${Math.round(CS * 0.38)}px system-ui, sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      for (const h of L.headers) ctx.fillText(h.text, L.pad, h.y);
      ctx.strokeStyle = 'rgba(0,0,0,0.15)'; ctx.lineWidth = px;
      for (const c of L.cells) if (c.cx > r.x0 - CS && c.cx < r.x1 + CS && c.cy > r.y0 - CS && c.cy < r.y1 + CS) ctx.strokeRect(c.cx - c.s / 2, c.cy - c.s / 2, c.s, c.s);
    }
    const inView = (c) => c.cx > r.x0 - CS && c.cx < r.x1 + CS && c.cy > r.y0 - CS && c.cy < r.y1 + CS;
    const shown = order ? order.slice(0, upto) : stepOrder();
    for (const j of shown) {
      const cell = L.cells[j], pi = sol.cellPiece[j];
      if (pi < 0 || j === highlight || !inView(cell)) continue;
      const p = state.pieces[pi];
      drawPiece(ctx, p, cell.cx, cell.cy, cell.s, p.k);
    }
    if (showConf && sol.mode === 'grid') {
      for (const j of shown) {
        const cell = L.cells[j], p = state.pieces[sol.cellPiece[j]];
        if (!inView(cell) || (p.conf === 'sicher' && !p.userFixed)) continue;
        const lw = Math.max(2 * px, cell.s * 0.08);
        ctx.strokeStyle = p.userFixed ? CONF_COLORS.sicher : CONF_COLORS[p.conf]; ctx.lineWidth = lw;
        ctx.strokeRect(cell.cx - cell.s / 2 + lw / 2, cell.cy - cell.s / 2 + lw / 2, cell.s - lw, cell.s - lw);
      }
    }
    if (select >= 0) {
      const cell = L.cells[select];
      ctx.strokeStyle = '#2563eb'; ctx.lineWidth = Math.max(3 * px, cell.s * 0.12);
      ctx.strokeRect(cell.cx - cell.s / 2, cell.cy - cell.s / 2, cell.s, cell.s);
    }
    if (highlight >= 0) {
      const cell = L.cells[highlight], pi = sol.cellPiece[highlight];
      if (pi >= 0) drawPiece(ctx, state.pieces[pi], cell.cx, cell.cy, cell.s, state.pieces[pi].k);
      const lw = Math.max(3 * px, cell.s * 0.1), h = Math.max(cell.s * 0.6, 14 * px);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = lw * 2;
      ctx.strokeRect(cell.cx - h, cell.cy - h, 2 * h, 2 * h);
      ctx.strokeStyle = '#ff2d55'; ctx.lineWidth = lw;
      ctx.strokeRect(cell.cx - h, cell.cy - h, 2 * h, 2 * h);
    }
  }

  function cellAt(x, y) {
    const L = state.sol.layout;
    if (state.sol.mode === 'grid') {
      const c = Math.floor((x - L.pad) / CS), r = Math.floor((y - L.pad) / CS);
      return r >= 0 && c >= 0 && r < L.rows && c < L.cols ? r * L.cols + c : -1;
    }
    let best = -1, bd = Infinity;
    L.cells.forEach((c, j) => { const d = Math.max(Math.abs(x - c.cx), Math.abs(y - c.cy)); if (d < c.s * 0.6 && d < bd) { bd = d; best = j; } });
    return best;
  }

  /* --------------------------------------------------- Korrekturen */
  function assignPiece(pi, j) {
    if (pi >= 0) { const p = state.pieces[pi]; p.cell = j; if (j >= 0) p.k = state.sol.bestFor(p, j).k; }
    if (j >= 0) state.sol.cellPiece[j] = pi;
  }
  function swapCells(a, b) {
    const sol = state.sol, pa = sol.cellPiece[a], pb = sol.cellPiece[b];
    assignPiece(-1, a); assignPiece(-1, b);
    assignPiece(pa, b); assignPiece(pb, a);
    if (pa >= 0) state.pieces[pa].userFixed = true;
    if (pb >= 0) state.pieces[pb].userFixed = true;
  }

  /* ------------------------------------------------------------ Ansichten */
  const detectV = makeViewer($('detectCanvas'), {
    draw: (ctx, r) => drawDetect(ctx, r),
    onTap: (x, y, v) => selectPieceAt(x, y, 14 / v.scale),
  });
  const fullV = makeViewer($('fullCanvas'), {
    draw: (ctx, r) => renderTarget(ctx, r, { showConf: $('showConf').checked, showRef: $('showRef').checked, select: state.swapFirst }),
    onTap: (x, y) => onFullTap(x, y),
  });
  const photoV = makeViewer($('photoCanvas'), { draw: (ctx, r) => drawStepPhoto(ctx, r) });
  const targetV = makeViewer($('targetCanvas'), {
    draw: (ctx, r) => { const st = stepState(); if (st) renderTarget(ctx, r, { order: st.order, upto: state.step, highlight: st.j, showRef: false }); },
    onTap: (x, y) => onTargetTap(x, y),
  });
  const viewers = { detect: detectV, full: fullV, photo: photoV, target: targetV };
  document.querySelectorAll('.zoombar').forEach((bar) => bar.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const v = viewers[bar.dataset.viewer];
    if (b.dataset.z === 'in') v.zoom(1.6); else if (b.dataset.z === 'out') v.zoom(1 / 1.6); else v.fit();
  }));

  function stepState() {
    if (!state.sol) return null;
    const order = stepOrder();
    if (!order.length) return null;
    state.step = Math.max(0, Math.min(state.step, order.length - 1));
    return { order, j: order[state.step] };
  }

  function drawStepPhoto(ctx, r) {
    const st = stepState(), seg = state.seg;
    if (!st || !seg) return;
    const p = state.pieces[state.sol.cellPiece[st.j]];
    const pos = new Map(st.order.map((j, i) => [j, i]));
    ctx.drawImage(seg.canvas, 0, 0);
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(0, 0, seg.W, seg.H);
    for (const q of state.pieces) {
      if (q.removed || q === p) continue;
      if (q.cell >= 0 && pos.has(q.cell) && pos.get(q.cell) < state.step) continue; // schon gelegt
      if (q.cx < r.x0 - q.w || q.cx > r.x1 + q.w || q.cy < r.y0 - q.h || q.cy > r.y1 + q.h) continue;
      ctx.globalAlpha = 0.75; ctx.drawImage(q.crop, q.x0, q.y0); ctx.globalAlpha = 1;
    }
    ctx.drawImage(p.crop, p.x0, p.y0);
    const rad = Math.max(p.bodySize * 0.95, 22 * r.px), lw = 3 * r.px;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = lw * 2.2;
    ctx.beginPath(); ctx.arc(p.cx, p.cy, rad, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#ff2d55'; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.arc(p.cx, p.cy, rad, 0, Math.PI * 2); ctx.stroke();
  }

  function renderSummary() {
    const sol = state.sol, ps = activePieces(), placedNow = ps.filter((p) => p.cell >= 0);
    const by = { sicher: 0, mittel: 0, unsicher: 0 };
    placedNow.forEach((p) => { by[p.userFixed ? 'sicher' : p.conf]++; });
    let html;
    if (sol.mode === 'grid') {
      const left = ps.length - placedNow.length;
      html = `<b>${fmt(placedNow.length)} Teile von diesem Foto zugeordnet</b> – geschätzte Sicherheit: <span class="badge" style="background:${CONF_COLORS.sicher}">${fmt(by.sicher)} sicher</span> <span class="badge" style="background:${CONF_COLORS.mittel}">${fmt(by.mittel)} mittel</span> <span class="badge" style="background:${CONF_COLORS.unsicher}">${fmt(by.unsicher)} unsicher</span><ul>`;
      if (left) html += `<li class="warn">${fmt(left)} Teile passten auf keinen freien Platz (vielleicht Fehl-Erkennungen).</li>`;
      if (placedCount()) html += `<li>${fmt(placedCount())} Plätze sind schon gelegt (dort ist das Motiv zu sehen) und wurden nicht mehr vergeben.</li>`;
      html += '<li>Die Zuordnung beruht auf den Farben im Motiv-Foto. Bei einfarbigen Flächen (Himmel, Wasser) ist sie oft unsicher – dort lieber anprobieren.</li></ul>';
    } else {
      html = `<b>${fmt(placedNow.length)} Teile sortiert</b> in Ecken, Rand und Innenteile, jeweils nach Farbe geordnet. Für die genaue Position im Bild braucht die App ein Foto vom Motiv.`;
    }
    $('solveSummary').innerHTML = html;
  }

  function renderStep(refocus = true) {
    const st = stepState();
    if (!st) { $('stepText').textContent = 'Keine Teile vorhanden.'; return; }
    const sol = state.sol, p = state.pieces[sol.cellPiece[st.j]], cell = sol.layout.cells[st.j];
    state.maxStep = Math.max(state.maxStep, state.step);
    if (refocus) {
      photoV.focus(p.cx, p.cy, p.bodySize * 9);
      targetV.focus(cell.cx, cell.cy, CS * 11);
    } else { photoV.render(); targetV.render(); }

    const ic = $('insetCanvas'), ictx = ic.getContext('2d');
    ictx.clearRect(0, 0, ic.width, ic.height);
    drawPiece(ictx, p, ic.width / 2, ic.height / 2, ic.width * 0.55, p.k);
    if (sol.mode === 'grid') { ictx.fillStyle = 'rgba(0,0,0,0.55)'; ictx.font = 'bold 16px system-ui'; ictx.textAlign = 'center'; ictx.fillText('▲ oben', ic.width / 2, 16); }

    $('stepInfo').textContent = `Teil ${fmt(state.step + 1)} von ${fmt(st.order.length)}`;
    $('prevBtn').disabled = state.step === 0;
    $('nextBtn').disabled = state.step >= st.order.length - 1;
    let ang = (p.k * 90 - p.theta * 180 / Math.PI) % 360;
    if (ang > 180) ang -= 360; if (ang <= -180) ang += 360;
    const rot = Math.abs(ang) < 10 ? 'nicht drehen' : `um etwa ${Math.round(Math.abs(ang) / 5) * 5}° ${ang > 0 ? 'im Uhrzeigersinn' : 'gegen den Uhrzeigersinn'} drehen`;
    const conf = p.userFixed ? 'von dir bestätigt' : p.conf, confColor = p.userFixed ? CONF_COLORS.sicher : CONF_COLORS[p.conf];
    let txt = `<b>${TYPE_NAMES[p.type]}</b> · Sicherheit: <span class="badge" style="background:${confColor}">${conf}</span><br>`;
    if (sol.mode === 'grid') {
      txt += `Nimm das rot eingekreiste Teil (links) und lege es an die markierte Stelle (rechts): <b>${cell.label}</b>. Drehung (bezogen auf dein Foto): <b>${rot}</b>.`;
      if (p.conf === 'unsicher' && !p.userFixed) txt += ' <i>Die App ist hier unsicher – bitte anprobieren.</i>';
    } else {
      txt += `Lege das rot eingekreiste Teil zu den <b>${p.type === 'corner' ? 'Ecken' : p.type === 'edge' ? 'Randteilen' : 'Innenteilen'}</b> (${cell.label}).`;
    }
    if (p.notes.length) txt += `<br><small>Hinweis: ${p.notes.join(', ')}.</small>`;
    $('stepText').innerHTML = txt;
    $('moveHint').classList.toggle('hidden', sol.mode !== 'grid');
    updateBatchButtons();
  }

  function updateBatchButtons() {
    const sol = state.sol; if (!sol) return;
    const grid = sol.mode === 'grid';
    const total = stepOrder().length;
    $('allDoneBtn').textContent = grid ? 'Alle Teile dieses Fotos gelegt – nächstes Foto' : 'Nächstes Foto';
    const showPart = grid && state.tab === 'steps' && state.maxStep < total - 1;
    $('partDoneBtn').classList.toggle('hidden', !showPart);
    $('partDoneBtn').textContent = `Nur Teil 1–${fmt(state.maxStep + 1)} gelegt – nächstes Foto`;
    $('batchText').textContent = grid
      ? 'Wenn du die Teile gelegt hast: Die App merkt sich diese Plätze als belegt und vergibt sie nicht mehr. Teile, die du nicht gelegt hast, kommen einfach beim nächsten Foto wieder mit.'
      : 'Ohne Motiv-Foto merkt sich die App keine Plätze.';
  }

  function showTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $('tab-full').classList.toggle('hidden', tab !== 'full');
    $('tab-steps').classList.toggle('hidden', tab !== 'steps');
    if (tab === 'full') { fullV.setWorld(state.sol.layout.W, state.sol.layout.H); fullV.autoHeight(0.7); fullV.fit(); }
    else {
      photoV.setWorld(state.seg.W, state.seg.H);
      targetV.setWorld(state.sol.layout.W, state.sol.layout.H);
      renderStep();
    }
    updateBatchButtons();
  }

  /* ------------------------------------------------------ Projekt-UI */
  function updateProjectUI() {
    const hasRef = !!state.refImg;
    $('gridBox').classList.toggle('hidden', !hasRef);
    $('resetBtn').classList.toggle('hidden', !hasRef || !!state.demo);
    $('progressBox').classList.toggle('hidden', !hasRef || !state.placed);
    if (hasRef && state.placed) {
      const pc = placedCount(), m = state.placed.length;
      $('progressBar').style.width = `${(100 * pc / m).toFixed(1)}%`;
      $('progressText').textContent = `Gelegt: ${fmt(pc)} von ${fmt(m)} Plätzen (${(100 * pc / m).toFixed(1).replace('.', ',')} %)`;
    }
    const r = state.rows, c = state.cols;
    $('gridInfo').textContent = r && c ? `= ${fmt(r * c)} Plätze` + (state.count && r * c !== state.count ? ` (du hast ${fmt(state.count)} Teile angegeben)` : '') : '';
  }

  function suggestGrid() {
    const N = state.count;
    if (!state.refImg || !N) return;
    const a = imgW(state.refImg) / imgH(state.refImg);
    let best = null;
    for (let r = 1; r <= N; r++) {
      if (N % r) continue;
      const c = N / r, err = Math.abs(Math.log((c / r) / a));
      if (!best || err < best.err) best = { r, c, err };
    }
    if (!best || best.err > 0.25) { const c = Math.max(1, Math.round(Math.sqrt(N * a))); best = { r: Math.max(1, Math.round(N / c)), c }; }
    setGrid(best.r, best.c, true);
  }

  function setGrid(rows, cols, force) {
    if (!force && rows === state.rows && cols === state.cols) return;
    if (state.placed && placedCount() && !confirm('Wenn du das Raster änderst, wird der gespeicherte Fortschritt (gelegte Teile) zurückgesetzt. Fortfahren?')) {
      $('rowsInput').value = state.rows; $('colsInput').value = state.cols; return;
    }
    state.rows = rows; state.cols = cols;
    $('rowsInput').value = rows; $('colsInput').value = cols;
    state.placed = new Uint8Array(rows * cols);
    state.ref = null;
    invalidateSolution();
    updateProjectUI();
    saveProject();
  }

  async function loadSaved() {
    try {
      const p = await DB.get('project');
      if (!p || !p.refBlob || state.demo) return;
      state.count = p.count; state.rows = p.rows; state.cols = p.cols;
      state.refBlob = p.refBlob; state.refImg = await loadImage(p.refBlob);
      state.placed = p.placed instanceof Uint8Array && p.placed.length === p.rows * p.cols ? p.placed : new Uint8Array(p.rows * p.cols);
      $('pieceCount').value = p.count; $('rowsInput').value = p.rows; $('colsInput').value = p.cols;
      $('refPreview').src = state.refImg.src; $('refPreview').classList.remove('hidden');
      $('savedNote').textContent = `Dein gespeichertes Puzzle wurde geladen (${fmt(p.count)} Teile, ${fmt(placedCount())} schon gelegt). Mach einfach mit dem nächsten Foto weiter.`;
      $('savedNote').classList.remove('hidden');
      updateProjectUI();
    } catch (e) { console.warn('Laden fehlgeschlagen', e); }
  }

  /* ------------------------------------------------------------ Ablauf */
  function selectPieceAt(x, y, R) {
    const seg = state.seg; if (!seg) return;
    let found = -1, bd = Infinity;
    const st = Math.max(1, Math.round(R / 6));
    for (let dy = -R; dy <= R; dy += st) for (let dx = -R; dx <= R; dx += st) {
      const xx = Math.round(x + dx), yy = Math.round(y + dy);
      if (xx < 0 || yy < 0 || xx >= seg.W || yy >= seg.H) continue;
      const lb = seg.labels[yy * seg.W + xx]; if (!lb) continue;
      const pi = seg.labelToPiece[lb]; if (pi < 0) continue;
      const d = dx * dx + dy * dy; if (d < bd) { bd = d; found = pi; }
    }
    const prev = state.selected;
    state.selected = found;
    if (prev >= 0) paintOverlayPiece(prev);
    if (found < 0) { $('pieceTools').classList.add('hidden'); detectV.render(); return; }
    paintOverlayPiece(found);
    const p = state.pieces[found];
    $('selInfo').innerHTML = `Ausgewähltes Teil: <b>${p.removed ? 'kein Puzzleteil' : TYPE_NAMES[p.type]}</b>${p.typeUnsure ? ' (unsicher)' : ''}${p.notes.length ? ' – ' + p.notes.join(', ') : ''}. Was ist es?`;
    document.querySelectorAll('#pieceTools [data-type]').forEach((b) => b.classList.toggle('active-type', !p.removed && b.dataset.type === p.type));
    $('removeBtn').textContent = p.removed ? 'Doch ein Puzzleteil' : 'Kein Puzzleteil';
    $('pieceTools').classList.remove('hidden');
    detectV.render();
  }

  function updateDetectStats() {
    const ps = activePieces(), seg = state.seg;
    if (!seg) return;
    const nc = ps.filter((p) => p.type === 'corner').length, ne = ps.filter((p) => p.type === 'edge').length;
    const ni = ps.length - nc - ne, nu = ps.filter((p) => p.typeUnsure).length;
    const cls = (ok) => (ok ? 'good' : 'warn');
    let html = `<b>${fmt(ps.length)} Teile auf diesem Foto gefunden</b>`;
    const single = !placedCount() && state.count && ps.length > state.count * 0.6;
    if (single) html += ` <span class="${cls(ps.length === state.count)}">(dein Puzzle hat ${fmt(state.count)})</span>`;
    html += '<ul>';
    if (state.refImg && state.rows && state.cols && state.placed) {
      const L = gridLayout(state.rows, state.cols);
      let fc = 0, fe = 0;
      L.cells.forEach((c, j) => {
        if (state.placed[j]) return;
        const b = c.border, corner = (b[0] || b[2]) && (b[1] || b[3]);
        if (corner) fc++; else if (b.some(Boolean)) fe++;
      });
      html += `<li>Ecken: <b>${nc}</b> <span class="${cls(single ? nc === fc : nc <= fc)}">(noch offen im Puzzle: ${fc})</span></li>`;
      html += `<li>Randteile: <b>${fmt(ne)}</b> <span class="${cls(single ? ne === fe : ne <= fe)}">(noch offen im Puzzle: ${fmt(fe)})</span></li>`;
    } else {
      html += `<li>Ecken: <b>${nc}</b> <span class="${cls(nc <= 4)}">(ein Puzzle hat 4)</span></li>`;
      html += `<li>Randteile: <b>${fmt(ne)}</b></li>`;
    }
    html += `<li>Innenteile: <b>${fmt(ni)}</b></li>`;
    if (nu) html += `<li class="warn">${fmt(nu)} Teile sind unsicher (mit ? markiert) – bitte kurz prüfen.</li>`;
    html += '</ul>';
    if (seg.medBody < 30) html += `<p class="warn">Die Teile sind auf dem Foto sehr klein (ca. ${Math.round(seg.medBody)} Pixel). Für eine zuverlässige Erkennung näher herangehen und weniger Teile pro Foto fotografieren${$('fastMode').checked ? ' – und den Schnell-Modus ausschalten' : ''}.</p>`;
    if (single && ps.length < state.count * 0.9) html += '<p class="warn">Deutlich weniger Teile gefunden als erwartet. Berühren sich Teile? Evtl. Empfindlichkeit verringern.</p>';
    if (single && ps.length > state.count * 1.1) html += '<p class="warn">Mehr Teile gefunden als erwartet. Flecken oder Schatten antippen und „Kein Puzzleteil“ wählen, oder Empfindlichkeit erhöhen.</p>';
    $('detectStats').innerHTML = html;
  }

  async function runAnalysis(sens) {
    if (!state.photoImg) return;
    $('analyzeBtn').disabled = true;
    setStatus('status', 'Suche Puzzleteile … (bei großen Fotos einige Sekunden)', 'busy');
    await nextFrame();
    try {
      const t0 = performance.now();
      state.seg = segment(state.photoImg, sens, $('fastMode').checked);
      state.pieces = state.seg.pieces;
      state.sol = null; state.selected = -1;
      console.log(`Segmentierung: ${state.pieces.length} Teile in ${Math.round(performance.now() - t0)} ms (${state.seg.W}×${state.seg.H})`);
      if (!state.pieces.length) {
        setStatus('status', 'Es wurden keine Teile gefunden. Ist der Untergrund einfarbig und gut vom Puzzle zu unterscheiden? Versuch es mit einer niedrigeren Empfindlichkeit.', 'error');
        return;
      }
      buildOverlay();
      $('sens2').value = Math.round(sens * 100); $('sens2Val').textContent = `${Math.round(sens * 100)} %`;
      $('step-detect').classList.remove('hidden');
      $('step-result').classList.add('hidden');
      $('pieceTools').classList.add('hidden');
      $('noRefNote').classList.toggle('hidden', !!state.refImg);
      updateDetectStats();
      detectV.setWorld(state.seg.W, state.seg.H); detectV.autoHeight(0.7); detectV.fit();
      setStatus('status', `Fertig: ${fmt(state.pieces.length)} Teile gefunden. Bitte unten prüfen.`, 'ok');
      setStatus('status2', '');
      $('step-detect').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      console.error(err);
      setStatus('status', 'Fehler bei der Erkennung: ' + err.message, 'error');
    } finally {
      $('analyzeBtn').disabled = !state.photoImg;
    }
  }

  async function runSolve() {
    const ps = activePieces();
    if (!ps.length) return;
    try {
      const t0 = performance.now();
      state.pieces.forEach((p) => { p.cell = -1; });
      if (state.refImg) {
        if (!(state.rows > 0 && state.cols > 0)) { setStatus('status2', 'Bitte Reihen und Spalten angeben.', 'error'); return; }
        if (!state.ref || state.ref.key !== `${state.rows}x${state.cols}`) {
          setStatus('status2', 'Bereite das Motiv vor …', 'busy'); await nextFrame();
          state.ref = prepareRef(state.refImg, state.rows, state.cols);
        }
        if (placedCount() >= state.placed.length) { setStatus('status2', 'Alle Plätze sind schon als gelegt markiert.', 'error'); return; }
        setStatus('status2', `Suche Plätze für ${fmt(ps.length)} Teile …`, 'busy'); await nextFrame();
        state.sol = solveGrid(ps);
      } else {
        state.sol = solveTray(ps);
      }
      console.log(`Zuordnung in ${Math.round(performance.now() - t0)} ms`);
      state.step = 0; state.maxStep = 0; state.swapFirst = -1;
      const grid = state.sol.mode === 'grid';
      $('showRefWrap').classList.toggle('hidden', !grid);
      $('confLegend').classList.toggle('hidden', !grid);
      $('swapHint').classList.toggle('hidden', !grid);
      setStatus('swapStatus', '');
      $('step-result').classList.remove('hidden');
      setStatus('status2', 'Fertig!', 'ok');
      renderSummary();
      showTab(state.tab);
      $('step-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      console.error(err);
      setStatus('status2', 'Fehler: ' + err.message, 'error');
    }
  }

  function invalidateSolution() {
    if (state.sol) { state.sol = null; $('step-result').classList.add('hidden'); setStatus('status2', 'Geändert – bitte „Plätze finden“ erneut drücken.'); }
  }

  async function finishBatch(upto) {
    const sol = state.sol;
    if (sol && sol.mode === 'grid') {
      const order = stepOrder();
      const list = upto === undefined ? order : order.slice(0, upto + 1);
      list.forEach((j) => { state.placed[j] = 1; });
      saveProject();
      setStatus('status', `${fmt(list.length)} Teile als gelegt gespeichert. Jetzt das nächste Foto machen!`, 'ok');
    } else setStatus('status', 'Jetzt das nächste Foto machen!', 'ok');
    state.sol = null; state.seg = null; state.pieces = []; state.photoImg = null;
    $('step-detect').classList.add('hidden'); $('step-result').classList.add('hidden');
    $('photoInput').value = ''; $('photoPreview').classList.add('hidden');
    updateProjectUI();
    $('analyzeBtn').disabled = true;
    if (state.demo && state.demo.batch && state.demo.puz.remaining.length) {
      await nextFrame();
      loadDemoBatch();
      await runAnalysis($('sens').value / 100);
    } else {
      if (state.demo && state.demo.puz.remaining.length === 0) setStatus('status', 'Beispiel fertig – alle Teile wurden fotografiert.', 'ok');
      $('sec-photo').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  /* ------------------------------------------------------------ Beispiel */
  function loadDemoBatch() {
    const d = state.demo;
    const { photo, truth } = window.PuzzleDemo.photoBatch(d.puz, d.batch || Infinity);
    d.truth = truth;
    state.photoImg = photo;
    $('photoPreview').src = photo.toDataURL('image/jpeg', 0.7); $('photoPreview').classList.remove('hidden');
    $('analyzeBtn').disabled = false;
  }

  // Nur für Tests: Anteil richtig zugeordneter Teile im Beispiel
  function demoAccuracy() {
    const d = state.demo; if (!d || !d.truth || !state.sol) return null;
    let ok = 0, okRot = 0, n = 0;
    const byConf = {};
    for (const p of activePieces()) {
      if (p.cell < 0) continue;
      let best = null, bd = Infinity;
      for (const t of d.truth) { const dd = (t.x - p.cx) ** 2 + (t.y - p.cy) ** 2; if (dd < bd) { bd = dd; best = t; } }
      n++;
      const hit = best.cell === p.cell;
      ok += hit;
      const c = p.userFixed ? 'fix' : p.conf;
      byConf[c] = byConf[c] || [0, 0]; byConf[c][0] += hit; byConf[c][1]++;
      const a = ((p.k * 90 - p.theta * 180 / Math.PI + best.angle * 180 / Math.PI) % 360 + 360) % 360;
      if (hit && (a < 15 || a > 345)) okRot++;
    }
    return { n, ok, okRot, byConf };
  }

  /* ------------------------------------------------------------- Events */
  $('pieceCount').addEventListener('change', () => {
    const N = Math.max(4, Math.min(10000, parseInt($('pieceCount').value, 10) || 0));
    $('pieceCount').value = N; state.count = N;
    if (state.refImg && !placedCount()) suggestGrid();
    updateProjectUI(); saveProject();
    if (state.seg) updateDetectStats();
  });
  $('refInput').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (placedCount() && !state.demo && !confirm('Ein neues Motiv-Foto beginnt ein neues Puzzle. Der gespeicherte Fortschritt wird gelöscht. Fortfahren?')) { e.target.value = ''; return; }
    try {
      state.demo = null; $('demoNote').classList.add('hidden');
      state.refImg = await loadImage(f); state.refBlob = f;
      state.count = parseInt($('pieceCount').value, 10) || state.count;
      $('refPreview').src = state.refImg.src; $('refPreview').classList.remove('hidden');
      state.placed = null; state.rows = 0; state.cols = 0;
      suggestGrid();
      if (state.seg) { $('noRefNote').classList.add('hidden'); updateDetectStats(); }
    } catch (err) { setStatus('status', err.message, 'error'); }
  });
  ['rowsInput', 'colsInput'].forEach((id) => $(id).addEventListener('change', () => {
    const r = parseInt($('rowsInput').value, 10), c = parseInt($('colsInput').value, 10);
    if (r > 0 && c > 0 && r * c <= 40000) setGrid(r, c);
    if (state.seg) updateDetectStats();
  }));
  $('resetBtn').addEventListener('click', async () => {
    if (!confirm('Neues Puzzle anfangen? Motiv, Raster und der gespeicherte Fortschritt werden gelöscht.')) return;
    await DB.del('project').catch(() => {});
    location.reload();
  });
  $('photoInput').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      state.photoImg = await loadImage(f);
      $('photoPreview').src = state.photoImg.src; $('photoPreview').classList.remove('hidden');
      setStatus('status', 'Foto geladen. Jetzt „Teile erkennen“ drücken.');
    } catch (err) { setStatus('status', err.message, 'error'); }
    $('analyzeBtn').disabled = !state.photoImg;
  });
  $('sens').addEventListener('input', () => { $('sensVal').textContent = `${$('sens').value} %`; });
  $('sens2').addEventListener('input', () => { $('sens2Val').textContent = `${$('sens2').value} %`; });
  $('analyzeBtn').addEventListener('click', () => runAnalysis($('sens').value / 100));
  $('reanalyzeBtn').addEventListener('click', () => { $('sens').value = $('sens2').value; $('sensVal').textContent = `${$('sens').value} %`; runAnalysis($('sens2').value / 100); });
  $('solveBtn').addEventListener('click', runSolve);

  $('demoBtn').addEventListener('click', async () => {
    setStatus('status', 'Erzeuge Beispiel-Puzzle … (bei 10 000 Teilen ein paar Sekunden)', 'busy');
    await nextFrame();
    const [dims, batch] = $('demoSize').value.split(':');
    const [rows, cols] = dims.split('x').map(Number);
    const b = rows * cols > 5000 ? 40 : rows * cols > 500 ? 60 : 100;
    const puz = window.PuzzleDemo.createPuzzle({ rows, cols, b, seed: rows * 100 + cols });
    state.demo = { puz, batch: batch ? Number(batch) : 0 };
    $('demoNote').classList.remove('hidden'); $('savedNote').classList.add('hidden');
    state.count = puz.count; $('pieceCount').value = puz.count;
    state.refImg = puz.ref; state.refBlob = null; state.ref = null;
    $('refPreview').src = puz.ref.toDataURL('image/jpeg', 0.7); $('refPreview').classList.remove('hidden');
    state.rows = rows; state.cols = cols; $('rowsInput').value = rows; $('colsInput').value = cols;
    state.placed = new Uint8Array(rows * cols);
    updateProjectUI();
    loadDemoBatch();
    await runAnalysis($('sens').value / 100);
  });

  document.querySelectorAll('#pieceTools [data-type]').forEach((b) => b.addEventListener('click', () => {
    if (state.selected < 0) return;
    const i = state.selected;
    setType(state.pieces[i], b.dataset.type);
    state.selected = -1;
    paintOverlayPiece(i);
    $('pieceTools').classList.add('hidden');
    detectV.render(); updateDetectStats(); invalidateSolution();
  }));

  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('showConf').addEventListener('change', () => fullV.render());
  $('showRef').addEventListener('change', () => fullV.render());

  function onFullTap(x, y) {
    if (!state.sol || state.sol.mode !== 'grid') return;
    const j = cellAt(x, y);
    if (j < 0) return;
    if (state.placed[j]) { setStatus('swapStatus', 'Dieser Platz ist schon gelegt.', ''); return; }
    if (state.swapFirst < 0) {
      state.swapFirst = j;
      setStatus('swapStatus', `${state.sol.layout.cells[j].label} ausgewählt – jetzt den zweiten Platz antippen.`, 'busy');
    } else if (state.swapFirst === j) {
      state.swapFirst = -1; setStatus('swapStatus', '');
    } else {
      const a = state.sol.layout.cells[state.swapFirst].label, b = state.sol.layout.cells[j].label;
      swapCells(state.swapFirst, j);
      state.swapFirst = -1;
      setStatus('swapStatus', `Getauscht: ${a} ↔ ${b}.`, 'ok');
      renderSummary();
    }
    fullV.render();
  }

  function onTargetTap(x, y) {
    if (!state.sol || state.sol.mode !== 'grid') return;
    const st = stepState(); if (!st) return;
    const t = cellAt(x, y);
    if (t < 0 || t === st.j || state.placed[t]) return;
    const pi = state.sol.cellPiece[st.j];
    swapCells(st.j, t);
    state.step = Math.max(0, stepOrder().indexOf(state.pieces[pi].cell));
    renderSummary(); renderStep();
    $('stepText').insertAdjacentHTML('afterbegin', `<span class="good">✓ Teil nach ${state.sol.layout.cells[t].label} verschoben.</span><br>`);
  }

  function go(delta) {
    const st = stepState(); if (!st) return;
    state.step = Math.max(0, Math.min(st.order.length - 1, state.step + delta));
    renderStep();
  }
  $('prevBtn').addEventListener('click', () => go(-1));
  $('nextBtn').addEventListener('click', () => go(1));
  document.addEventListener('keydown', (e) => {
    if (!state.sol || state.tab !== 'steps' || e.target.tagName === 'INPUT') return;
    if (e.key === 'ArrowRight') go(1);
    if (e.key === 'ArrowLeft') go(-1);
  });
  $('okBtn').addEventListener('click', () => {
    const st = stepState(); if (!st) return;
    state.pieces[state.sol.cellPiece[st.j]].userFixed = true;
    renderSummary(); go(1);
  });
  $('rotBtn').addEventListener('click', () => {
    const st = stepState(); if (!st) return;
    const p = state.pieces[state.sol.cellPiece[st.j]];
    p.k = (p.k + 1) % 4; p.userFixed = true;
    renderStep(false);
  });
  $('notPieceBtn').addEventListener('click', () => {
    const st = stepState(); if (!st) return;
    const pi = state.sol.cellPiece[st.j];
    state.pieces[pi].removed = true; state.pieces[pi].cell = -1;
    state.sol.cellPiece[st.j] = -1;
    paintOverlayPiece(pi);
    renderSummary(); renderStep(); updateDetectStats();
  });
  $('allDoneBtn').addEventListener('click', () => finishBatch());
  $('partDoneBtn').addEventListener('click', () => finishBatch(state.maxStep));

  loadSaved();

  // Für Tests in der Konsole
  window.__puzzle = state;
  window.__puzzleTest = { demoAccuracy, finishBatch };
})();
