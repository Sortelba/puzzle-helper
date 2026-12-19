'use strict';
/*
 * Puzzle-Helfer – läuft komplett im Browser.
 *
 * Ablauf:
 *  1. Teile vom Untergrund trennen (Farbabstand zur Hintergrundfarbe, Schwelle, Aufräumen).
 *  2. Jedes Teil vermessen: Ausrichtung, Körper (das Quadrat ohne Nasen), gerade Kanten
 *     → Ecke / Rand / Innenteil, dazu ein kleines 4×4-Farbraster des Teils.
 *  3. Mit Motiv-Foto: jedes Teil dem Platz im Raster zuordnen, dessen Farben am besten
 *     passen (unter Beachtung der geraden Kanten). Globale Zuordnung (Ungarische Methode).
 *     Ohne Motiv-Foto: Teile nur sortieren (Ecken, Rand, Innen – nach Farbe).
 */
(() => {
  const $ = (id) => document.getElementById(id);
  const G = 4; // Größe des Farbrasters pro Teil
  const TYPE_NAMES = { corner: 'Ecke', edge: 'Randteil', inner: 'Innenteil' };
  const TYPE_COLORS = { corner: [255, 59, 48], edge: [255, 179, 0], inner: [50, 173, 230] };
  const CONF_COLORS = { sicher: '#2fb344', mittel: '#f5a400', unsicher: '#e5383b' };

  const state = {
    photoImg: null, refImg: null, seg: null, pieces: [],
    sol: null, step: 0, selected: -1, swapFirst: -1, tab: 'full',
  };

  /* ------------------------------------------------------------------ Farbe */
  const LIN = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  const labF = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  function rgb2lab(r, g, b, out, o) {
    const R = LIN[r], Gg = LIN[g], B = LIN[b];
    const X = (R * 0.4124 + Gg * 0.3576 + B * 0.1805) / 0.95047;
    const Y = R * 0.2126 + Gg * 0.7152 + B * 0.0722;
    const Z = (R * 0.0193 + Gg * 0.1192 + B * 0.9505) / 1.08883;
    const fx = labF(X), fy = labF(Y), fz = labF(Z);
    out[o] = 116 * fy - 16; out[o + 1] = 500 * (fx - fy); out[o + 2] = 200 * (fy - fz);
  }

  /* ---------------------------------------------------------------- Helfer */
  function setStatus(id, msg, kind) { const el = $(id); el.textContent = msg; el.className = 'status ' + (kind || ''); }
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  function loadImageFromFile(file) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('Das Bild konnte nicht geladen werden.'));
      img.src = URL.createObjectURL(file);
    });
  }
  function toCanvas(src, maxDim) {
    const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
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
  function canvasPoint(cv, e) {
    const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height };
  }

  /* ---------------------------------------------------- Bildverarbeitung */
  function morph(src, W, H, r, dilate) {
    const tmp = new Uint8Array(W * H), out = new Uint8Array(W * H);
    const P = new Int32Array(Math.max(W, H) + 1);
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) P[x + 1] = P[x] + src[row + x];
      for (let x = 0; x < W; x++) {
        const lo = x - r < 0 ? 0 : x - r, hi = x + r >= W ? W - 1 : x + r;
        const c = P[hi + 1] - P[lo];
        tmp[row + x] = dilate ? (c > 0 ? 1 : 0) : (c === hi - lo + 1 ? 1 : 0);
      }
    }
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) P[y + 1] = P[y] + tmp[y * W + x];
      for (let y = 0; y < H; y++) {
        const lo = y - r < 0 ? 0 : y - r, hi = y + r >= H ? H - 1 : y + r;
        const c = P[hi + 1] - P[lo];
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
    const lab = new Int32Array(W * H), q = new Int32Array(W * H);
    const comps = [];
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
    for (let i = 0; i < values.length; i++) {
      const b = Math.min(bins - 1, Math.floor(values[i] / maxV * bins));
      hist[b]++;
    }
    let total = values.length, sum = 0;
    for (let i = 0; i < bins; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = 0, bestT = 0;
    for (let t = 0; t < bins; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; bestT = t; }
    }
    return (bestT + 1) / bins * maxV;
  }

  // Zwei stärkste, ausreichend weit auseinanderliegende Spitzen eines Histogramms
  function twoPeaks(h, off, minSep) {
    const n = h.length, s = new Float32Array(n);
    for (let i = 1; i < n - 1; i++) s[i] = h[i - 1] + 2 * h[i] + h[i + 1];
    let i1 = 1;
    for (let i = 1; i < n - 1; i++) if (s[i] > s[i1]) i1 = i;
    let i2 = -1;
    for (let i = 1; i < n - 1; i++) if (Math.abs(i - i1) >= minSep && (i2 < 0 || s[i] > s[i2])) i2 = i;
    if (i2 < 0) i2 = i1;
    const refine = (i) => {
      const a = s[i - 1], b = s[i], c = s[i + 1], den = a - 2 * b + c;
      return i + (den < 0 ? 0.5 * (a - c) / den : 0) - off;
    };
    const p1 = refine(i1), p2 = refine(i2);
    return { lo: Math.min(p1, p2), hi: Math.max(p1, p2), weak: Math.min(s[i1], s[i2]) };
  }

  function analyzePiece(comp, labels, W, H, rgba, lab) {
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
    const score = (th) => {
      fill(th);
      let s = 0;
      for (let i = 0; i < nb; i++) s += hu[i] * hu[i] + hv[i] * hv[i];
      return s;
    };
    // Ausrichtung: bei der richtigen Drehung liegen die geraden Kantenstücke auf wenigen Linien
    let best = 0, bestS = -1;
    for (let d = 0; d < 90; d += 1) { const sc = score(d * Math.PI / 180); if (sc > bestS) { bestS = sc; best = d; } }
    let fine = best;
    for (let d = best - 1; d <= best + 1.001; d += 0.2) { const sc = score(d * Math.PI / 180); if (sc > bestS) { bestS = sc; fine = d; } }
    const theta = fine * Math.PI / 180;
    const ct = Math.cos(theta), st = Math.sin(theta);
    fill(theta);
    const us = new Float32Array(n), vs = new Float32Array(n);
    let umin = 1e9, umax = -1e9, vmin = 1e9, vmax = -1e9;
    for (let k = 0; k < n; k++) {
      const u = bx[k] * ct + by[k] * st, v = -bx[k] * st + by[k] * ct;
      us[k] = u; vs[k] = v;
      if (u < umin) umin = u; if (u > umax) umax = u;
      if (v < vmin) vmin = v; if (v > vmax) vmax = v;
    }
    const pu = twoPeaks(hu, off, 0.45 * (umax - umin));
    const pv = twoPeaks(hv, off, 0.45 * (vmax - vmin));
    const left = pu.lo, right = pu.hi, top = pv.lo, bottom = pv.hi;
    const bw = Math.max(2, right - left), bh = Math.max(2, bottom - top), bs = (bw + bh) / 2;

    // Gerade Kanten: in der Mitte jeder Seite liegt bei einer geraden Kante die Kontur auf der Linie,
    // bei Nase oder Loch nicht.
    const tol = Math.max(1.2, 0.035 * bs);
    const NB = 10;
    const cov = [new Uint8Array(NB), new Uint8Array(NB), new Uint8Array(NB), new Uint8Array(NB)];
    const out = [0, 0, 0, 0];
    for (let k = 0; k < n; k++) {
      const u = us[k], v = vs[k];
      const gu = (u - left) / bw, gv = (v - top) / bh;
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
    // Nase (1) oder Loch (-1) je Seite, 0 = gerade
    const knobs = flats.map((f, s) => (f ? 0 : out[s] > 0.1 * bs ? 1 : -1));
    const aspectBad = bw / bh < 0.75 || bw / bh > 1.33;
    let typeUnsure = aspectBad || sideScores.some((v) => v >= 0.45 && v < 0.85);
    const nFlat = flats.filter(Boolean).length;
    let type = 'inner';
    if (nFlat === 1) type = 'edge';
    else if (nFlat >= 2) {
      type = 'corner';
      const adjacent = nFlat === 2 && !(flats[0] && flats[2]) && !(flats[1] && flats[3]);
      if (!adjacent) typeUnsure = true;
    }

    // Farbraster im ausgerichteten Teil (Kern des Körpers)
    const desc = new Float32Array(G * G * 3), cnt = new Float32Array(G * G);
    const mean = [0, 0, 0];
    let area = 0;
    for (let y = miny; y <= maxy; y++) {
      for (let x = minx; x <= maxx; x++) {
        const i = y * W + x;
        if (labels[i] !== label) continue;
        area++;
        mean[0] += lab[3 * i]; mean[1] += lab[3 * i + 1]; mean[2] += lab[3 * i + 2];
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        const gu = ((dx * ct + dy * st) - left) / bw, gv = ((-dx * st + dy * ct) - top) / bh;
        if (gu < 0.1 || gu >= 0.9 || gv < 0.1 || gv >= 0.9) continue;
        const gi = Math.floor((gv - 0.1) / 0.8 * G) * G + Math.floor((gu - 0.1) / 0.8 * G);
        desc[3 * gi] += lab[3 * i]; desc[3 * gi + 1] += lab[3 * i + 1]; desc[3 * gi + 2] += lab[3 * i + 2];
        cnt[gi]++;
      }
    }
    for (let g = 0; g < G * G; g++) if (cnt[g]) { desc[3 * g] /= cnt[g]; desc[3 * g + 1] /= cnt[g]; desc[3 * g + 2] /= cnt[g]; }
    mean[0] /= area; mean[1] /= area; mean[2] /= area;

    // Ausgeschnittenes Bild des Teils (mit Transparenz)
    const cw = maxx - minx + 1, ch = maxy - miny + 1;
    const crop = document.createElement('canvas');
    crop.width = cw; crop.height = ch;
    const cctx = crop.getContext('2d');
    const cd = cctx.createImageData(cw, ch);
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
      bodySize: bs, flats, knobs, sideScores, type, typeUnsure, autoType: type,
      desc, cnt, mean, crop, removed: false, notes: [],
      cell: -1, k: 0, conf: null, userFixed: false,
    };
  }

  function segment(img, sens, highRes) {
    const canvas = toCanvas(img, highRes ? 3000 : 2000);
    const W = canvas.width, H = canvas.height, N = W * H;
    const rgba = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const lab = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) rgb2lab(rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2], lab, 3 * i);

    // Hintergrundfarbe vom Bildrand
    const bw = Math.max(3, Math.round(Math.min(W, H) * 0.02));
    const samples = [];
    const total = 2 * bw * (W + H);
    const every = Math.max(1, Math.floor(total / 40000));
    let c = 0;
    for (let y = 0; y < H; y++) {
      const inRow = y < bw || y >= H - bw;
      for (let x = 0; x < W; x++) {
        if (!inRow && x >= bw && x < W - bw) { x = W - bw - 1; continue; }
        if ((c++ % every) === 0) samples.push(y * W + x);
      }
    }
    const bg = [0, 1, 2].map((ch) => percentile(samples.map((i) => lab[3 * i + ch]), 0.5));
    const WL = 0.5; // Helligkeit weniger stark gewichten (Schatten)
    const dist = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const dl = (lab[3 * i] - bg[0]) * WL, da = lab[3 * i + 1] - bg[1], db = lab[3 * i + 2] - bg[2];
      dist[i] = Math.sqrt(dl * dl + da * da + db * db);
    }
    const noise = percentile(samples.map((i) => dist[i]), 0.9);
    const ot = otsu(dist, 120, 240);
    const thr = Math.max(noise * 1.6 + 2, ot * 0.5) * sens;
    let mask = new Uint8Array(N);
    for (let i = 0; i < N; i++) mask[i] = dist[i] > thr ? 1 : 0;

    const r = Math.max(1, Math.round(Math.min(W, H) / 700));
    mask = morph(morph(mask, W, H, r, false), W, H, r, true);   // Öffnen: Flecken weg
    mask = morph(morph(mask, W, H, r, true), W, H, r, false);   // Schließen: Lücken zu
    fillHoles(mask, W, H);
    const { lab: labels, comps, n } = labelComponents(mask, W, H);

    let cand = comps.filter((cp) => cp.area >= Math.max(30, N * 0.00002) && cp.area < N * 0.5);
    const medArea = percentile(cand.map((cp) => cp.area), 0.5);
    cand = cand.filter((cp) => cp.area >= 0.3 * medArea);

    const labelToPiece = new Int32Array(n + 1).fill(-1);
    const pieces = cand.map((cp, idx) => {
      labelToPiece[cp.label] = idx;
      const p = analyzePiece(cp, labels, W, H, rgba, lab);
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
    return { canvas, W, H, labels, labelToPiece, pieces, medBody, thr };
  }

  /* -------------------------------------------- Typ von Hand korrigieren */
  function setType(p, t) {
    p.userType = true; p.typeUnsure = false;
    if (t === 'removed') { p.removed = !p.removed; return; }
    p.removed = false; p.type = t;
    const sc = p.sideScores;
    const fixKnobs = () => { p.knobs = p.flats.map((f, s) => (f ? 0 : p.knobs[s] || -1)); };
    if (t === 'inner') p.flats = [false, false, false, false];
    else if (t === 'edge') {
      let bi = 0; for (let s = 1; s < 4; s++) if (sc[s] > sc[bi]) bi = s;
      p.flats = [0, 1, 2, 3].map((s) => s === bi);
    } else {
      let bi = 0, bv = -1;
      for (let s = 0; s < 4; s++) { const v = sc[s] + sc[(s + 1) % 4]; if (v > bv) { bv = v; bi = s; } }
      p.flats = [0, 1, 2, 3].map((s) => s === bi || s === (bi + 1) % 4);
    }
    fixKnobs();
  }

  /* ---------------------------------------------------------- Zuordnung */
  // ROT[k][i]: aus welchem Feld des Teil-Rasters kommt Feld i, wenn das Teil k×90° im Uhrzeigersinn gedreht wird
  const ROT = [Array.from({ length: G * G }, (_, i) => i)];
  const R1 = Array.from({ length: G * G }, (_, i) => { const r = Math.floor(i / G), c = i % G; return (G - 1 - c) * G + r; });
  for (let k = 1; k < 4; k++) ROT.push(ROT[k - 1].map((_, i) => ROT[k - 1][R1[i]]));
  const rotKnobs = (kn, k) => { const o = [0, 0, 0, 0]; for (let s = 0; s < 4; s++) o[(s + k) % 4] = kn[s]; return o; };
  const rotFlats = (flats, k) => { const o = [false, false, false, false]; for (let s = 0; s < 4; s++) o[(s + k) % 4] = flats[s]; return o; };

  function gridLayout(rows, cols) {
    const cs = Math.max(24, Math.min(110, Math.floor(1100 / cols)));
    const pad = Math.round(cs * 0.45);
    const cells = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      cells.push({
        r, c, cx: pad + (c + 0.5) * cs, cy: pad + (r + 0.5) * cs, s: cs,
        border: [r === 0, c === cols - 1, r === rows - 1, c === 0],
        label: `Reihe ${r + 1}, Spalte ${c + 1}`,
      });
    }
    return { W: cols * cs + 2 * pad, H: rows * cs + 2 * pad, cells, cs, pad, rows, cols, headers: [] };
  }

  function gridOrder(rows, cols) {
    const idx = (r, c) => r * cols + c, seen = new Set(), order = [];
    const add = (r, c) => { const i = idx(r, c); if (!seen.has(i)) { seen.add(i); order.push(i); } };
    add(0, 0); add(0, cols - 1); add(rows - 1, cols - 1); add(rows - 1, 0);
    for (let c = 1; c < cols - 1; c++) add(0, c);
    for (let r = 1; r < rows - 1; r++) add(r, cols - 1);
    for (let c = cols - 2; c >= 1; c--) add(rows - 1, c);
    for (let r = rows - 2; r >= 1; r--) add(r, 0);
    for (let r = 1; r < rows - 1; r++) for (let c = 1; c < cols - 1; c++) add(r, c);
    return order;
  }

  function cellDescriptors(refCanvas, rows, cols) {
    const W = refCanvas.width, H = refCanvas.height;
    const d = refCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const lab = new Float32Array(3);
    const descs = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const desc = new Float32Array(G * G * 3), cnt = new Float32Array(G * G);
      const x0 = c * W / cols, y0 = r * H / rows, cw = W / cols, ch = H / rows;
      for (let y = Math.floor(y0 + 0.1 * ch); y < Math.ceil(y0 + 0.9 * ch); y++) {
        const gv = ((y + 0.5 - y0) / ch - 0.1) / 0.8;
        if (gv < 0 || gv >= 1) continue;
        for (let x = Math.floor(x0 + 0.1 * cw); x < Math.ceil(x0 + 0.9 * cw); x++) {
          const gu = ((x + 0.5 - x0) / cw - 0.1) / 0.8;
          if (gu < 0 || gu >= 1) continue;
          const i = 4 * (y * W + x);
          rgb2lab(d[i], d[i + 1], d[i + 2], lab, 0);
          const gi = Math.floor(gv * G) * G + Math.floor(gu * G);
          desc[3 * gi] += lab[0]; desc[3 * gi + 1] += lab[1]; desc[3 * gi + 2] += lab[2]; cnt[gi]++;
        }
      }
      for (let g = 0; g < G * G; g++) if (cnt[g]) { desc[3 * g] /= cnt[g]; desc[3 * g + 1] /= cnt[g]; desc[3 * g + 2] /= cnt[g]; }
      descs.push(desc);
    }
    return descs;
  }

  function stats(list, getVals) {
    const m = [0, 0, 0], s = [0, 0, 0]; let w = 0;
    for (const it of list) for (const [v, wt] of getVals(it)) { w += wt; for (let c = 0; c < 3; c++) m[c] += v[c] * wt; }
    for (let c = 0; c < 3; c++) m[c] /= w || 1;
    for (const it of list) for (const [v, wt] of getVals(it)) for (let c = 0; c < 3; c++) s[c] += (v[c] - m[c]) ** 2 * wt;
    for (let c = 0; c < 3; c++) s[c] = Math.sqrt(s[c] / (w || 1)) || 1;
    return { m, s };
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
        for (let j = 0; j <= m; j++) {
          if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
        }
        j0 = j1;
      } while (p[j0] !== 0);
      do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
    }
    const ans = new Int32Array(n).fill(-1);
    for (let j = 1; j <= m; j++) if (p[j]) ans[p[j] - 1] = j - 1;
    return ans;
  }

  function solveGrid(pieces, refImg, rows, cols) {
    const refCanvas = toCanvas(refImg, 1200);
    const layout = gridLayout(rows, cols);
    const cellDesc = cellDescriptors(refCanvas, rows, cols);
    const m = cellDesc.length, n = pieces.length;

    // Helligkeit/Farbe der beiden Fotos aneinander angleichen
    const ps = stats(pieces, (p) => Array.from({ length: G * G }, (_, g) => [p.desc.subarray(3 * g, 3 * g + 3), p.cnt[g] ? 1 : 0]));
    const cst = stats(cellDesc, (d) => Array.from({ length: G * G }, (_, g) => [d.subarray(3 * g, 3 * g + 3), 1]));
    for (const p of pieces) {
      p.ndesc = new Float32Array(G * G * 3);
      for (let g = 0; g < G * G; g++) for (let c = 0; c < 3; c++) {
        const ratio = Math.min(1.4, Math.max(0.7, cst.s[c] / ps.s[c]));
        p.ndesc[3 * g + c] = (p.desc[3 * g + c] - ps.m[c]) * ratio + cst.m[c];
      }
    }

    const costFn = (p, j, k) => {
      const cd = cellDesc[j], map = ROT[k];
      let s = 0, w = 0;
      for (let i = 0; i < G * G; i++) {
        const src = map[i];
        if (p.cnt[src] < 2) continue;
        const dl = p.ndesc[3 * src] - cd[3 * i], da = p.ndesc[3 * src + 1] - cd[3 * i + 1], db = p.ndesc[3 * src + 2] - cd[3 * i + 2];
        s += Math.sqrt(dl * dl + da * da + db * db); w++;
      }
      const color = w ? s / w : 60;
      const rf = rotFlats(p.flats, k), border = layout.cells[j].border;
      let mis = 0; for (let q = 0; q < 4; q++) if (rf[q] !== border[q]) mis++;
      return color + mis * (p.typeUnsure ? 8 : 25);
    };
    const bestFor = (p, j) => {
      let bc = Infinity, bk = 0, second = Infinity;
      for (let k = 0; k < 4; k++) {
        const c = costFn(p, j, k);
        if (c < bc) { second = bc; bc = c; bk = k; } else if (c < second) second = c;
      }
      return { c: bc, k: bk, second };
    };

    const cost = new Float64Array(n * m), bestK = new Uint8Array(n * m);
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      const b = bestFor(pieces[i], j);
      cost[i * m + j] = b.c; bestK[i * m + j] = b.k;
    }

    let assign; // Teil i → Platz
    if (n <= m) assign = hungarian(cost, n, m);
    else {
      const t = new Float64Array(m * n);
      for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) t[j * n + i] = cost[i * m + j];
      const a2 = hungarian(t, m, n);
      assign = new Int32Array(n).fill(-1);
      for (let j = 0; j < m; j++) if (a2[j] >= 0) assign[a2[j]] = j;
    }

    const cellPiece = new Int32Array(m).fill(-1);
    for (let i = 0; i < n; i++) {
      const p = pieces[i], j = assign[i];
      p.cell = j; p.userFixed = false;
      if (j >= 0) { cellPiece[j] = i; p.k = bestK[i * m + j]; }
    }

    // Verfeinern: Nasen müssen in Löcher der Nachbarn passen (hilft bei einfarbigen Flächen)
    const NBR = [[-1, 0], [0, 1], [1, 0], [0, -1]];
    const neighbor = (j, s) => {
      const r = Math.floor(j / cols) + NBR[s][0], c = (j % cols) + NBR[s][1];
      return r < 0 || c < 0 || r >= rows || c >= cols ? -1 : r * cols + c;
    };
    const KNOB_W = 10;
    let toPiece = (qi) => pieces[qi];
    const knobMis = (p, j, k, skip = -1) => {
      const kn = rotKnobs(p.knobs, k); let mis = 0;
      for (let s = 0; s < 4; s++) {
        const nj = neighbor(j, s); if (nj < 0) continue;
        const qi = cellPiece[nj]; if (qi < 0 || qi === skip) continue;
        const q = toPiece(qi), other = rotKnobs(q.knobs, q.k)[(s + 2) % 4];
        if (kn[s] === 0 || other === 0 || kn[s] === other) mis++;
      }
      return mis;
    };
    const energy = (p, j, k, skip) => costFn(p, j, k) + KNOB_W * knobMis(p, j, k, skip);
    const bestRot = (p, j, skip) => {
      let be = Infinity, bk = 0, second = Infinity;
      for (let k = 0; k < 4; k++) { const e = energy(p, j, k, skip); if (e < be) { second = be; be = e; bk = k; } else if (e < second) second = e; }
      return { e: be, k: bk, second };
    };
    const refineRotations = () => {
      for (let it = 0; it < 3; it++) for (let i = 0; i < n; i++) { const p = pieces[i]; if (p.cell >= 0) p.k = bestRot(p, p.cell).k; }
    };
    refineRotations();
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const p = pieces[i], j = p.cell; if (j < 0) continue;
        const base = cost[i * m + j];
        for (let jj = 0; jj < m; jj++) {
          if (jj === j || cost[i * m + jj] > base + 8) continue;
          const qi = cellPiece[jj], q = qi >= 0 ? pieces[qi] : null;
          const before = energy(p, j, p.k) + (q ? energy(q, jj, q.k) : 0);
          cellPiece[j] = qi; cellPiece[jj] = i;
          const a = bestRot(p, jj, qi), b = q ? bestRot(q, j, i) : { e: 0, k: 0 };
          if (a.e + b.e < before - 0.5) {
            p.cell = jj; p.k = a.k;
            if (q) { q.cell = j; q.k = b.k; }
            break;
          }
          cellPiece[j] = i; cellPiece[jj] = qi;
        }
      }
      refineRotations();
    }

    for (let i = 0; i < n; i++) {
      const p = pieces[i], j = p.cell;
      if (j < 0) { p.conf = null; continue; }
      const c1 = cost[i * m + j];
      let c2 = Infinity;
      for (let jj = 0; jj < m; jj++) if (jj !== j && cost[i * m + jj] < c2) c2 = cost[i * m + jj];
      const margin = c2 - c1;
      const br = bestRot(p, j);
      const rotMargin = br.second - br.e;
      const mis = knobMis(p, j, p.k);
      p.cost = c1; p.margin = margin; p.knobMis = mis;
      if (c1 > 30 || margin < 1 || mis >= 2) p.conf = 'unsicher';
      else if (c1 > 18 || margin < 3 || rotMargin < 2 || mis === 1 || p.typeUnsure) p.conf = 'mittel';
      else p.conf = 'sicher';
    }
    // Ab jetzt verweist cellPiece auf state.pieces (dort sind auch entfernte Teile enthalten)
    for (let j = 0; j < m; j++) if (cellPiece[j] >= 0) cellPiece[j] = state.pieces.indexOf(pieces[cellPiece[j]]);
    toPiece = (qi) => state.pieces[qi];
    const bestForSol = (p, j) => { const r = bestRot(p, j, -1); return { c: r.e, k: r.k, second: r.second }; };
    return { mode: 'grid', layout, cellPiece, refCanvas, order: gridOrder(rows, cols), bestFor: bestForSol };
  }

  function solveTray(pieces) {
    const groups = [['corner', 'Ecken'], ['edge', 'Randteile'], ['inner', 'Innenteile']];
    const total = pieces.length;
    const perRow = Math.max(6, Math.ceil(Math.sqrt(total) * 1.4));
    const cs = Math.max(30, Math.min(90, Math.floor(1100 / perRow)));
    const pad = Math.round(cs * 0.45), headH = Math.round(cs * 0.6);
    const cells = [], headers = [], cellPiece = [];
    let y = pad;
    const hue = (p) => { const h = Math.atan2(p.mean[2], p.mean[1]); const chroma = Math.hypot(p.mean[1], p.mean[2]); return chroma < 8 ? 10 + p.mean[0] / 100 : h; };
    for (const [type, title] of groups) {
      const list = pieces.map((p, i) => i).filter((i) => pieces[i].type === type).sort((a, b) => hue(pieces[a]) - hue(pieces[b]));
      if (!list.length) continue;
      headers.push({ text: `${title} (${list.length})`, y: y + headH * 0.7 });
      y += headH;
      list.forEach((pi, n) => {
        const r = Math.floor(n / perRow), c = n % perRow;
        const border = type === 'corner' ? [true, false, false, true] : type === 'edge' ? [true, false, false, false] : [false, false, false, false];
        cells.push({ cx: pad + (c + 0.5) * cs * 1.25, cy: y + (r + 0.5) * cs * 1.25, s: cs, border, label: `${title}, Platz ${n + 1}` });
        cellPiece.push(pi);
      });
      y += Math.ceil(list.length / perRow) * cs * 1.25 + pad * 0.5;
    }
    const layout = { W: Math.round(perRow * cs * 1.25 + 2 * pad), H: Math.round(y + pad), cells, cs, pad, headers };
    const bestFor = (p, j) => {
      let bk = 0, bm = 9;
      for (let k = 0; k < 4; k++) {
        const rf = rotFlats(p.flats, k); let mis = 0;
        for (let q = 0; q < 4; q++) if (rf[q] !== cells[j].border[q]) mis++;
        if (mis < bm) { bm = mis; bk = k; }
      }
      return { c: bm, k: bk, second: Infinity };
    };
    cellPiece.forEach((pi, j) => {
      const p = pieces[pi];
      p.cell = j; p.k = bestFor(p, j).k; p.userFixed = false;
      p.conf = p.typeUnsure ? 'unsicher' : 'sicher';
    });
    return { mode: 'tray', layout, cellPiece: Int32Array.from(cellPiece), refCanvas: null, order: cells.map((_, j) => j), bestFor };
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

  function activePieces() { return state.pieces.filter((p) => !p.removed); }

  function drawDetect() {
    const seg = state.seg, { W, H, labels, labelToPiece } = seg;
    const cv = $('detectCanvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.drawImage(seg.canvas, 0, 0);
    const ov = new ImageData(W, H), od = ov.data;
    const t = Math.max(1, Math.round(Math.max(W, H) / 500));
    const pcol = state.pieces.map((p, i) => (i === state.selected ? [255, 255, 255] : p.removed ? [120, 120, 120] : TYPE_COLORS[p.type]));
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x, lb = labels[i];
        if (!lb) continue;
        const pi = labelToPiece[lb];
        if (pi < 0) continue;
        const edge = x < t || y < t || x >= W - t || y >= H - t ||
          labels[i - t] !== lb || labels[i + t] !== lb || labels[i - t * W] !== lb || labels[i + t * W] !== lb;
        const col = pcol[pi], o = 4 * i;
        od[o] = col[0]; od[o + 1] = col[1]; od[o + 2] = col[2];
        od[o + 3] = edge ? 255 : (state.pieces[pi].removed ? 150 : 45);
      }
    }
    const tmp = document.createElement('canvas');
    tmp.width = W; tmp.height = H;
    tmp.getContext('2d').putImageData(ov, 0, 0);
    ctx.drawImage(tmp, 0, 0);
    // Fragezeichen für unsichere Teile
    const rad = Math.max(8, seg.medBody * 0.18);
    ctx.font = `bold ${Math.round(rad * 1.3)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    state.pieces.forEach((p) => {
      if (p.removed) {
        ctx.strokeStyle = '#fff'; ctx.lineWidth = rad * 0.3;
        ctx.beginPath(); ctx.moveTo(p.cx - rad, p.cy - rad); ctx.lineTo(p.cx + rad, p.cy + rad);
        ctx.moveTo(p.cx + rad, p.cy - rad); ctx.lineTo(p.cx - rad, p.cy + rad); ctx.stroke();
        return;
      }
      if (!p.typeUnsure) return;
      ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.strokeStyle = '#222'; ctx.lineWidth = Math.max(1, rad * 0.12);
      ctx.beginPath(); ctx.arc(p.cx, p.cy, rad, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#222'; ctx.fillText('?', p.cx, p.cy + rad * 0.05);
    });
  }

  function expectedGrid() {
    const N = parseInt($('pieceCount').value, 10) || 0;
    const rows = parseInt($('rowsInput').value, 10) || 0, cols = parseInt($('colsInput').value, 10) || 0;
    if (state.refImg && rows && cols) return { rows, cols };
    if (!N) return null;
    const c = Math.round(Math.sqrt(N * 4 / 3)), r = Math.max(1, Math.round(N / c));
    return { rows: r, cols: c, guessed: true };
  }

  function updateDetectStats() {
    const ps = activePieces();
    const N = parseInt($('pieceCount').value, 10) || 0;
    const nc = ps.filter((p) => p.type === 'corner').length;
    const ne = ps.filter((p) => p.type === 'edge').length;
    const ni = ps.filter((p) => p.type === 'inner').length;
    const nu = ps.filter((p) => p.typeUnsure).length;
    const g = expectedGrid();
    const expEdge = g ? Math.max(0, 2 * (g.rows + g.cols) - 8) : null;
    const cls = (ok) => (ok ? 'good' : 'warn');
    let html = `<b>${ps.length} Teile gefunden</b>`;
    if (N) html += ` <span class="${cls(ps.length === N)}">(erwartet: ${N})</span>`;
    html += '<ul>';
    html += `<li>Ecken: <b>${nc}</b> <span class="${cls(nc === 4)}">(ein Puzzle hat 4)</span></li>`;
    html += `<li>Randteile: <b>${ne}</b>${expEdge !== null ? ` <span class="${cls(ne === expEdge)}">(${g.guessed ? 'ungefähr ' : ''}erwartet: ${expEdge})</span>` : ''}</li>`;
    html += `<li>Innenteile: <b>${ni}</b></li>`;
    if (nu) html += `<li class="warn">${nu} Teile sind unsicher (mit ? markiert) – bitte kurz prüfen.</li>`;
    html += '</ul>';
    if (N && ps.length < N * 0.9) html += '<p class="warn">Es wurden deutlich weniger Teile gefunden als erwartet. Liegen alle Teile auf dem Foto? Berühren sich Teile? Evtl. Empfindlichkeit verringern.</p>';
    if (N && ps.length > N * 1.1) html += '<p class="warn">Es wurden mehr Teile gefunden als erwartet. Vielleicht wurden Flecken oder Schatten als Teil erkannt – diese antippen und „Kein Puzzleteil“ wählen, oder Empfindlichkeit erhöhen.</p>';
    $('detectStats').innerHTML = html;
  }

  function updateGridInfo() {
    const r = parseInt($('rowsInput').value, 10) || 0, c = parseInt($('colsInput').value, 10) || 0;
    const N = parseInt($('pieceCount').value, 10) || 0;
    $('gridInfo').textContent = `= ${r * c} Plätze` + (N && r * c !== N ? ` (du hast ${N} Teile angegeben)` : '');
  }

  function suggestGrid() {
    const N = parseInt($('pieceCount').value, 10) || 0;
    if (!state.refImg || !N) return;
    const a = (state.refImg.naturalWidth || state.refImg.width) / (state.refImg.naturalHeight || state.refImg.height);
    let best = null;
    // Raster suchen, das genau N ergibt und am besten zum Seitenverhältnis passt
    for (let r = 1; r <= N; r++) {
      if (N % r) continue;
      const c = N / r, err = Math.abs(Math.log((c / r) / a));
      if (!best || err < best.err) best = { r, c, err };
    }
    if (!best || best.err > 0.25) {
      const c = Math.max(1, Math.round(Math.sqrt(N * a)));
      best = { r: Math.max(1, Math.round(N / c)), c };
    }
    $('rowsInput').value = best.r; $('colsInput').value = best.c;
    updateGridInfo();
  }

  function renderTarget(ctx, opts = {}) {
    const sol = state.sol, L = sol.layout;
    const { upto = Infinity, highlight = -1, showConf = false, showRef = false, select = -1 } = opts;
    ctx.canvas.width = L.W; ctx.canvas.height = L.H;
    ctx.fillStyle = '#e9e5df'; ctx.fillRect(0, 0, L.W, L.H);
    if (sol.mode === 'grid') {
      const gx = L.pad, gy = L.pad, gw = L.cols * L.cs, gh = L.rows * L.cs;
      ctx.fillStyle = '#d8d2c8'; ctx.fillRect(gx, gy, gw, gh);
      if (showRef && sol.refCanvas) { ctx.globalAlpha = 0.35; ctx.drawImage(sol.refCanvas, gx, gy, gw, gh); ctx.globalAlpha = 1; }
      ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = 1;
      for (let r = 0; r <= L.rows; r++) { ctx.beginPath(); ctx.moveTo(gx, gy + r * L.cs); ctx.lineTo(gx + gw, gy + r * L.cs); ctx.stroke(); }
      for (let c = 0; c <= L.cols; c++) { ctx.beginPath(); ctx.moveTo(gx + c * L.cs, gy); ctx.lineTo(gx + c * L.cs, gy + gh); ctx.stroke(); }
    } else {
      ctx.fillStyle = '#333'; ctx.font = `bold ${Math.round(L.cs * 0.38)}px system-ui, sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      for (const h of L.headers) ctx.fillText(h.text, L.pad, h.y);
      ctx.strokeStyle = 'rgba(0,0,0,0.15)';
      for (const c of L.cells) ctx.strokeRect(c.cx - c.s / 2, c.cy - c.s / 2, c.s, c.s);
    }
    const rank = new Map(sol.order.map((j, i) => [j, i]));
    L.cells.forEach((cell, j) => {
      const pi = sol.cellPiece[j];
      if (pi < 0) {
        if (sol.mode === 'grid' && upto === Infinity) {
          ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.font = `bold ${Math.round(cell.s * 0.5)}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('?', cell.cx, cell.cy);
        }
        return;
      }
      if (j === highlight) return;
      if (upto !== Infinity && !(rank.get(j) < upto)) return;
      const p = state.pieces[pi];
      drawPiece(ctx, p, cell.cx, cell.cy, cell.s, p.k);
    });
    if (showConf) {
      L.cells.forEach((cell, j) => {
        const pi = sol.cellPiece[j]; if (pi < 0) return;
        const p = state.pieces[pi];
        if (p.conf === 'sicher' && !p.userFixed) return;
        const lw = Math.max(2, cell.s * 0.08);
        ctx.strokeStyle = p.userFixed ? CONF_COLORS.sicher : CONF_COLORS[p.conf]; ctx.lineWidth = lw;
        ctx.strokeRect(cell.cx - cell.s / 2 + lw / 2, cell.cy - cell.s / 2 + lw / 2, cell.s - lw, cell.s - lw);
      });
    }
    if (select >= 0) {
      const cell = L.cells[select];
      ctx.strokeStyle = '#2563eb'; ctx.lineWidth = Math.max(3, cell.s * 0.12);
      ctx.strokeRect(cell.cx - cell.s / 2, cell.cy - cell.s / 2, cell.s, cell.s);
    }
    if (highlight >= 0) {
      const cell = L.cells[highlight], pi = sol.cellPiece[highlight];
      if (pi >= 0) drawPiece(ctx, state.pieces[pi], cell.cx, cell.cy, cell.s, state.pieces[pi].k);
      const lw = Math.max(3, cell.s * 0.1);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = lw * 2;
      ctx.strokeRect(cell.cx - cell.s * 0.6, cell.cy - cell.s * 0.6, cell.s * 1.2, cell.s * 1.2);
      ctx.strokeStyle = '#ff2d55'; ctx.lineWidth = lw;
      ctx.strokeRect(cell.cx - cell.s * 0.6, cell.cy - cell.s * 0.6, cell.s * 1.2, cell.s * 1.2);
    }
  }

  function cellAt(x, y) {
    const L = state.sol.layout;
    let best = -1, bd = Infinity;
    L.cells.forEach((c, j) => {
      const d = Math.max(Math.abs(x - c.cx), Math.abs(y - c.cy));
      if (d < c.s * 0.6 && d < bd) { bd = d; best = j; }
    });
    return best;
  }

  /* --------------------------------------------------- Korrekturen */
  function assignPiece(pi, j) {
    const sol = state.sol;
    if (pi >= 0) {
      const p = state.pieces[pi];
      p.cell = j;
      if (j >= 0) p.k = sol.bestFor(p, j).k;
    }
    if (j >= 0) sol.cellPiece[j] = pi;
  }
  function swapCells(a, b) {
    const sol = state.sol, pa = sol.cellPiece[a], pb = sol.cellPiece[b];
    assignPiece(pa, b); assignPiece(pb, a);
    if (pa >= 0) state.pieces[pa].userFixed = true;
    if (pb >= 0) state.pieces[pb].userFixed = true;
  }

  /* ---------------------------------------------------- Ergebnisansichten */
  function renderFull() {
    const ctx = $('fullCanvas').getContext('2d');
    renderTarget(ctx, { showConf: $('showConf').checked, showRef: $('showRef').checked, select: state.swapFirst });
  }

  function renderSummary() {
    const sol = state.sol, ps = activePieces();
    const placed = ps.filter((p) => p.cell >= 0);
    const by = { sicher: 0, mittel: 0, unsicher: 0 };
    placed.forEach((p) => { by[p.userFixed ? 'sicher' : p.conf]++; });
    let html;
    if (sol.mode === 'grid') {
      const empty = Array.from(sol.cellPiece).filter((x) => x < 0).length;
      const left = ps.length - placed.length;
      html = `<b>${placed.length} Teile zugeordnet</b> – geschätzte Sicherheit: <span class="badge" style="background:${CONF_COLORS.sicher}">${by.sicher} sicher</span> <span class="badge" style="background:${CONF_COLORS.mittel}">${by.mittel} mittel</span> <span class="badge" style="background:${CONF_COLORS.unsicher}">${by.unsicher} unsicher</span>`;
      html += '<ul>';
      if (empty) html += `<li class="warn">${empty} Plätze sind leer (mit ? markiert) – dafür wurde kein Teil gefunden.</li>`;
      if (left) html += `<li class="warn">${left} Teile passten auf keinen Platz (vielleicht Fehl-Erkennungen).</li>`;
      html += '<li>Die Zuordnung beruht auf den Farben im Motiv-Foto. Bei einfarbigen Flächen (Himmel, Wasser) ist sie oft unsicher – dort lieber anprobieren.</li>';
      html += '</ul>';
    } else {
      html = `<b>${placed.length} Teile sortiert</b> in Ecken, Rand und Innenteile, jeweils nach Farbe geordnet. Für die genaue Position im Bild braucht die App ein Foto vom Motiv.`;
    }
    $('solveSummary').innerHTML = html;
  }

  function currentStepCell() {
    const order = state.sol.order.filter((j) => state.sol.cellPiece[j] >= 0);
    state.step = Math.max(0, Math.min(state.step, order.length - 1));
    return { order, j: order[state.step] };
  }

  function renderStep() {
    const sol = state.sol, seg = state.seg;
    const { order, j } = currentStepCell();
    if (j === undefined) { $('stepText').textContent = 'Keine Teile vorhanden.'; return; }
    const p = state.pieces[sol.cellPiece[j]], cell = sol.layout.cells[j];
    const rank = new Map(order.map((jj, i) => [jj, i]));

    // Links: Foto mit markiertem Teil
    const pc = $('photoCanvas'), pctx = pc.getContext('2d');
    pc.width = seg.W; pc.height = seg.H;
    pctx.drawImage(seg.canvas, 0, 0);
    pctx.fillStyle = 'rgba(0,0,0,0.6)'; pctx.fillRect(0, 0, seg.W, seg.H);
    state.pieces.forEach((q) => {
      if (q.removed || q === p) return;
      const done = q.cell >= 0 && rank.has(q.cell) && rank.get(q.cell) < state.step;
      if (done) return; // schon gelegte Teile bleiben dunkel
      pctx.globalAlpha = 0.75; pctx.drawImage(q.crop, q.x0, q.y0); pctx.globalAlpha = 1;
    });
    pctx.drawImage(p.crop, p.x0, p.y0);
    const rad = Math.max(p.bodySize * 1.0, Math.min(seg.W, seg.H) * 0.035);
    const lw = Math.max(3, Math.max(seg.W, seg.H) / 250);
    pctx.strokeStyle = '#fff'; pctx.lineWidth = lw * 2.2;
    pctx.beginPath(); pctx.arc(p.cx, p.cy, rad, 0, Math.PI * 2); pctx.stroke();
    pctx.strokeStyle = '#ff2d55'; pctx.lineWidth = lw;
    pctx.beginPath(); pctx.arc(p.cx, p.cy, rad, 0, Math.PI * 2); pctx.stroke();

    // Rechts: Ziel
    renderTarget($('targetCanvas').getContext('2d'), { upto: state.step, highlight: j, showRef: sol.mode === 'grid' });

    // Klein: so herum hinlegen
    const ic = $('insetCanvas'), ictx = ic.getContext('2d');
    ictx.clearRect(0, 0, ic.width, ic.height);
    drawPiece(ictx, p, ic.width / 2, ic.height / 2, ic.width * 0.55, p.k);
    if (sol.mode === 'grid') {
      ictx.fillStyle = 'rgba(0,0,0,0.55)'; ictx.font = 'bold 16px system-ui'; ictx.textAlign = 'center';
      ictx.fillText('▲ oben', ic.width / 2, 16);
    }

    const total = order.length;
    $('stepInfo').textContent = `Teil ${state.step + 1} von ${total}`;
    $('prevBtn').disabled = state.step === 0;
    $('nextBtn').disabled = state.step >= total - 1;
    let ang = (p.k * 90 - p.theta * 180 / Math.PI) % 360;
    if (ang > 180) ang -= 360; if (ang <= -180) ang += 360;
    const rot = Math.abs(ang) < 10 ? 'nicht drehen' : `um etwa ${Math.round(Math.abs(ang) / 5) * 5}° ${ang > 0 ? 'im Uhrzeigersinn' : 'gegen den Uhrzeigersinn'} drehen`;
    const conf = p.userFixed ? 'von dir bestätigt' : p.conf;
    const confColor = p.userFixed ? CONF_COLORS.sicher : CONF_COLORS[p.conf];
    let phase = TYPE_NAMES[p.type];
    let txt = `<b>${phase}</b> · Sicherheit: <span class="badge" style="background:${confColor}">${conf}</span><br>`;
    if (sol.mode === 'grid') {
      txt += `Nimm das rot eingekreiste Teil (links) und lege es an die markierte Stelle (rechts): <b>${cell.label}</b>. Drehung (bezogen auf dein Foto): <b>${rot}</b>.`;
      if (p.conf === 'unsicher' && !p.userFixed) txt += ' <i>Die App ist hier unsicher – bitte anprobieren.</i>';
    } else {
      txt += `Lege das rot eingekreiste Teil zu den <b>${TYPE_NAMES[p.type] === 'Ecke' ? 'Ecken' : TYPE_NAMES[p.type] === 'Randteil' ? 'Randteilen' : 'Innenteilen'}</b> (${cell.label}).`;
    }
    if (p.notes.length) txt += `<br><small>Hinweis: ${p.notes.join(', ')}.</small>`;
    $('stepText').innerHTML = txt;
    $('moveHint').classList.toggle('hidden', sol.mode !== 'grid');
  }

  function showTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $('tab-full').classList.toggle('hidden', tab !== 'full');
    $('tab-steps').classList.toggle('hidden', tab !== 'steps');
    if (tab === 'full') renderFull(); else renderStep();
  }

  function refreshResult() {
    renderSummary();
    if (state.tab === 'full') renderFull(); else renderStep();
  }

  /* ------------------------------------------------------------ Ablauf */
  async function runAnalysis(sens) {
    if (!state.photoImg) return;
    $('analyzeBtn').disabled = true;
    setStatus('status', 'Suche Puzzleteile … (das kann ein paar Sekunden dauern)', 'busy');
    await nextFrame();
    try {
      const t0 = performance.now();
      state.seg = segment(state.photoImg, sens, $('highRes').checked);
      state.pieces = state.seg.pieces;
      state.sol = null; state.selected = -1;
      console.log(`Segmentierung: ${state.pieces.length} Teile in ${Math.round(performance.now() - t0)} ms`);
      if (!state.pieces.length) {
        setStatus('status', 'Es wurden keine Teile gefunden. Ist der Untergrund einfarbig und gut vom Puzzle zu unterscheiden? Versuch es mit einer niedrigeren Empfindlichkeit.', 'error');
        return;
      }
      $('sens2').value = Math.round(sens * 100); $('sens2Val').textContent = `${Math.round(sens * 100)} %`;
      $('step-detect').classList.remove('hidden');
      $('step-result').classList.add('hidden');
      $('pieceTools').classList.add('hidden');
      $('gridBox').classList.toggle('hidden', !state.refImg);
      $('noRefNote').classList.toggle('hidden', !!state.refImg);
      if (state.refImg && !$('rowsInput').value) suggestGrid();
      drawDetect();
      updateDetectStats();
      setStatus('status', `Fertig: ${state.pieces.length} Teile gefunden. Bitte unten prüfen.`, 'ok');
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
    setStatus('status2', 'Setze das Puzzle zusammen …', 'busy');
    await nextFrame();
    try {
      const t0 = performance.now();
      state.pieces.forEach((p) => { p.cell = -1; });
      if (state.refImg) {
        const rows = parseInt($('rowsInput').value, 10), cols = parseInt($('colsInput').value, 10);
        if (!(rows > 0 && cols > 0)) { setStatus('status2', 'Bitte Reihen und Spalten angeben.', 'error'); return; }
        state.sol = solveGrid(ps, state.refImg, rows, cols);
      } else {
        state.sol = solveTray(ps);
        state.sol.cellPiece = state.sol.cellPiece.map((i) => state.pieces.indexOf(ps[i]));
      }
      console.log(`Zuordnung in ${Math.round(performance.now() - t0)} ms`);
      state.step = 0; state.swapFirst = -1;
      $('showRefWrap').classList.toggle('hidden', state.sol.mode !== 'grid');
      $('confLegend').classList.toggle('hidden', state.sol.mode !== 'grid');
      $('swapHint').classList.toggle('hidden', state.sol.mode !== 'grid');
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
    if (state.sol) { state.sol = null; $('step-result').classList.add('hidden'); setStatus('status2', 'Geändert – bitte „Puzzle zusammensetzen“ erneut drücken.'); }
  }

  /* ------------------------------------------------------------- Events */
  function updateAnalyzeBtn() { $('analyzeBtn').disabled = !state.photoImg; }

  $('photoInput').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      state.photoImg = await loadImageFromFile(f);
      $('photoPreview').src = state.photoImg.src; $('photoPreview').classList.remove('hidden');
      setStatus('status', 'Foto geladen. Jetzt „Teile erkennen“ drücken.');
    } catch (err) { setStatus('status', err.message, 'error'); }
    updateAnalyzeBtn();
  });
  $('refInput').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      state.refImg = await loadImageFromFile(f);
      $('refPreview').src = state.refImg.src; $('refPreview').classList.remove('hidden');
      $('refClear').classList.remove('hidden');
      $('rowsInput').value = ''; suggestGrid();
      if (state.seg) { $('gridBox').classList.remove('hidden'); $('noRefNote').classList.add('hidden'); updateDetectStats(); invalidateSolution(); }
    } catch (err) { setStatus('status', err.message, 'error'); }
  });
  $('refClear').addEventListener('click', () => {
    state.refImg = null; $('refInput').value = '';
    $('refPreview').classList.add('hidden'); $('refClear').classList.add('hidden');
    $('rowsInput').value = ''; $('colsInput').value = '';
    if (state.seg) { $('gridBox').classList.add('hidden'); $('noRefNote').classList.remove('hidden'); updateDetectStats(); invalidateSolution(); }
  });
  $('pieceCount').addEventListener('change', () => { if (state.refImg) suggestGrid(); if (state.seg) updateDetectStats(); });
  ['rowsInput', 'colsInput'].forEach((id) => $(id).addEventListener('input', () => { updateGridInfo(); if (state.seg) updateDetectStats(); }));
  $('sens').addEventListener('input', () => { $('sensVal').textContent = `${$('sens').value} %`; });
  $('sens2').addEventListener('input', () => { $('sens2Val').textContent = `${$('sens2').value} %`; });
  $('analyzeBtn').addEventListener('click', () => runAnalysis($('sens').value / 100));
  $('reanalyzeBtn').addEventListener('click', () => { $('sens').value = $('sens2').value; $('sensVal').textContent = `${$('sens').value} %`; runAnalysis($('sens2').value / 100); });
  $('solveBtn').addEventListener('click', runSolve);

  $('demoBtn').addEventListener('click', async () => {
    setStatus('status', 'Erzeuge Beispiel-Puzzle …', 'busy');
    await nextFrame();
    const [rows, cols] = $('demoSize').value.split('x').map(Number);
    const demo = window.PuzzleDemo.generate({ rows, cols, seed: rows * 100 + cols });
    state.photoImg = demo.photo; state.refImg = demo.ref;
    $('pieceCount').value = demo.count;
    const photoUrl = demo.photo.toDataURL('image/jpeg', 0.9), refUrl = demo.ref.toDataURL('image/jpeg', 0.9);
    $('photoPreview').src = photoUrl; $('photoPreview').classList.remove('hidden');
    $('refPreview').src = refUrl; $('refPreview').classList.remove('hidden'); $('refClear').classList.remove('hidden');
    $('demoPhotoLink').href = photoUrl; $('demoRefLink').href = refUrl; $('demoLinks').classList.remove('hidden');
    $('rowsInput').value = rows; $('colsInput').value = cols; updateGridInfo();
    updateAnalyzeBtn();
    await runAnalysis($('sens').value / 100);
  });

  $('detectCanvas').addEventListener('click', (e) => {
    const seg = state.seg; if (!seg) return;
    const { x, y } = canvasPoint($('detectCanvas'), e);
    const R = Math.round(Math.max(seg.W, seg.H) / 80);
    let found = -1, bd = Infinity;
    for (let dy = -R; dy <= R; dy += 2) for (let dx = -R; dx <= R; dx += 2) {
      const xx = Math.round(x + dx), yy = Math.round(y + dy);
      if (xx < 0 || yy < 0 || xx >= seg.W || yy >= seg.H) continue;
      const lb = seg.labels[yy * seg.W + xx]; if (!lb) continue;
      const pi = seg.labelToPiece[lb]; if (pi < 0) continue;
      const d = dx * dx + dy * dy; if (d < bd) { bd = d; found = pi; }
    }
    state.selected = found;
    if (found < 0) { $('pieceTools').classList.add('hidden'); drawDetect(); return; }
    const p = state.pieces[found];
    $('selInfo').innerHTML = `Ausgewähltes Teil: <b>${p.removed ? 'kein Puzzleteil' : TYPE_NAMES[p.type]}</b>${p.typeUnsure ? ' (unsicher)' : ''}${p.notes.length ? ' – ' + p.notes.join(', ') : ''}. Was ist es?`;
    document.querySelectorAll('#pieceTools [data-type]').forEach((b) => b.classList.toggle('active-type', !p.removed && b.dataset.type === p.type));
    $('removeBtn').textContent = p.removed ? 'Doch ein Puzzleteil' : 'Kein Puzzleteil';
    $('pieceTools').classList.remove('hidden');
    drawDetect();
  });
  document.querySelectorAll('#pieceTools [data-type]').forEach((b) => b.addEventListener('click', () => {
    if (state.selected < 0) return;
    setType(state.pieces[state.selected], b.dataset.type);
    state.selected = -1;
    $('pieceTools').classList.add('hidden');
    drawDetect(); updateDetectStats(); invalidateSolution();
  }));

  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('showConf').addEventListener('change', renderFull);
  $('showRef').addEventListener('change', renderFull);

  $('fullCanvas').addEventListener('click', (e) => {
    if (!state.sol || state.sol.mode !== 'grid') return;
    const { x, y } = canvasPoint($('fullCanvas'), e);
    const j = cellAt(x, y);
    if (j < 0) return;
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
    renderFull();
  });

  function go(delta) {
    const { order } = currentStepCell();
    state.step = Math.max(0, Math.min(order.length - 1, state.step + delta));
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
    const { j } = currentStepCell(); if (j === undefined) return;
    state.pieces[state.sol.cellPiece[j]].userFixed = true;
    renderSummary(); go(1);
  });
  $('rotBtn').addEventListener('click', () => {
    const { j } = currentStepCell(); if (j === undefined) return;
    const p = state.pieces[state.sol.cellPiece[j]];
    p.k = (p.k + 1) % 4; p.userFixed = true;
    renderStep();
  });
  $('notPieceBtn').addEventListener('click', () => {
    const { j } = currentStepCell(); if (j === undefined) return;
    const pi = state.sol.cellPiece[j];
    state.pieces[pi].removed = true; state.pieces[pi].cell = -1;
    state.sol.cellPiece[j] = -1;
    renderSummary(); renderStep();
    if (state.seg) { drawDetect(); updateDetectStats(); }
  });
  $('targetCanvas').addEventListener('click', (e) => {
    if (!state.sol || state.sol.mode !== 'grid') return;
    const { j } = currentStepCell(); if (j === undefined) return;
    const { x, y } = canvasPoint($('targetCanvas'), e);
    const t = cellAt(x, y);
    if (t < 0 || t === j) return;
    swapCells(j, t);
    const label = state.sol.layout.cells[t].label;
    renderSummary(); renderStep();
    $('stepText').insertAdjacentHTML('afterbegin', `<span class="good">✓ Teil nach ${label} verschoben. Für die markierte Stelle schlägt die App jetzt ein anderes Teil vor.</span><br>`);
  });

  // Für Tests in der Konsole
  window.__puzzle = state;
})();
