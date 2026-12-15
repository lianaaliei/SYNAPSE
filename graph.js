/* SYNAPSE — force-directed knowledge graph on canvas, with 2D and 3D (own perspective projection). */
const Graph = (() => {
  let cv, ctx, W = 0, H = 0, dpr = 1;
  let N = [], E = [], byId = new Map();
  const pos = new Map();
  let alpha = 0, ticks = 0, is3 = false, yaw = 0.5, pitch = 0.35, spin = true;
  let scale = 1, tx = 0, ty = 0, dirty = true, needFit = false;
  let hover = null, sel = null, hiN = null, path = [];
  let cb = {};
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const COL = { paper: '#3b82f6', concept: '#22c55e', note: '#f59e0b' };
  const ECOL = { concept: 'rgba(34,197,94,0.32)', cite: 'rgba(59,130,246,0.65)', sim: 'rgba(96,150,240,0.28)', link: 'rgba(245,158,11,0.5)' };

  function init(canvas, callbacks) {
    cv = canvas; ctx = cv.getContext('2d'); cb = callbacks || {};
    new ResizeObserver(resize).observe(cv);
    resize(); bind(); requestAnimationFrame(loop);
  }
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = cv.clientWidth; H = cv.clientHeight;
    cv.width = Math.max(1, W * dpr); cv.height = Math.max(1, H * dpr); dirty = true;
  }

  function setData(nodes, edges) {
    const fresh = !N.length && nodes.length;
    N = nodes; byId = new Map(N.map((n) => [n.id, n]));
    N.forEach((n) => {
      const p = pos.get(n.id);
      if (p) { n.x = p.x; n.y = p.y; n.z = p.z; n.isNew = false; } else n.isNew = true;
      n.vx = n.vy = n.vz = 0; n.deg = 0;
    });
    E = [];
    for (const e of edges) {
      const a = byId.get(e.s), b = byId.get(e.t);
      if (a && b && a !== b) { E.push({ a, b, k: e.k, w: e.w || 1 }); a.deg++; b.deg++; }
    }
    for (const e of E) { // new nodes start beside a placed neighbour
      const [n, m] = e.a.isNew && !e.b.isNew ? [e.a, e.b] : e.b.isNew && !e.a.isNew ? [e.b, e.a] : [];
      if (n) { n.x = m.x + rnd(30); n.y = m.y + rnd(30); n.z = is3 ? m.z + rnd(30) : 0; n.isNew = false; }
    }
    const R = 20 * Math.sqrt(N.length + 1);
    N.forEach((n) => {
      if (n.isNew) { n.x = rnd(R); n.y = rnd(R); n.z = is3 ? rnd(R) : 0; n.isNew = false; }
      n.r = (n.type === 'concept' ? 3.5 : 4.5) + Math.min(12, Math.sqrt(n.deg) * 1.6);
    });
    alpha = Math.max(alpha, fresh ? 1 : 0.45); ticks = 0;
    if (fresh) needFit = true;
    if (sel && !byId.has(sel)) sel = null;
    dirty = true;
  }
  const rnd = (r) => (Math.random() - 0.5) * 2 * r;

  function tick() {
    const n = N.length;
    const rep = 70 * alpha, R2 = 420 * 420;
    const step = n > 1400 ? Math.ceil(n / 900) : 1; // sample repulsion on very large graphs
    for (let i = 0; i < n; i++) {
      const a = N[i];
      for (let j = i + 1 + (step > 1 ? (i + ticks) % step : 0); j < n; j += step) {
        const b = N[j];
        let dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > R2) continue;
        if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
        const f = (rep * step) / d2;
        a.vx += dx * f; a.vy += dy * f; a.vz += dz * f;
        b.vx -= dx * f; b.vy -= dy * f; b.vz -= dz * f;
      }
    }
    for (const e of E) {
      const a = e.a, b = e.b;
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const L = e.k === 'concept' ? 46 : e.k === 'sim' ? 70 : 40;
      const s = (e.k === 'sim' ? 0.08 : 0.3) / Math.min(a.deg, b.deg);
      const f = ((d - L) / d) * alpha * s * e.w;
      a.vx += dx * f; a.vy += dy * f; a.vz += dz * f;
      b.vx -= dx * f; b.vy -= dy * f; b.vz -= dz * f;
    }
    const g = 0.012 * alpha;
    for (const p of N) {
      if (p.fx) { p.vx = p.vy = p.vz = 0; continue; }
      p.vx -= p.x * g; p.vy -= p.y * g; p.vz -= p.z * g;
      p.vx *= 0.6; p.vy *= 0.6; p.vz *= 0.6;
      p.x += p.vx; p.y += p.vy;
      if (is3) p.z += p.vz; else { p.z *= 0.85; p.vz = 0; }
      pos.set(p.id, { x: p.x, y: p.y, z: p.z });
    }
    ticks++;
  }

  function project() {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), F = 900;
    for (const n of N) {
      let x = n.x, y = n.y, s = 1;
      n.d = 0;
      if (is3) {
        const x1 = x * cy - n.z * sy, z1 = x * sy + n.z * cy;
        const y1 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
        s = Math.max(0.05, F / (F + z2)); x = x1 * s; y = y1 * s; n.d = z2;
      }
      n.ux = x; n.uy = y; n.ps = s;
      n.sx = W / 2 + tx + x * scale; n.sy = H / 2 + ty + y * scale;
      n.rr = Math.max(1.6, n.r * (is3 ? Math.min(3, s) * Math.sqrt(scale) : Math.sqrt(scale)));
    }
  }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    project();
    ctx.lineWidth = 1;
    for (const k of ['concept', 'sim', 'link', 'cite']) {
      ctx.strokeStyle = ECOL[k];
      ctx.globalAlpha = hiN ? 0.12 : 1;
      if (k === 'sim') ctx.setLineDash([3, 4]);
      ctx.beginPath();
      for (const e of E) if (e.k === k) { ctx.moveTo(e.a.sx, e.a.sy); ctx.lineTo(e.b.sx, e.b.sy); }
      ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
    const focus = hiN || (sel ? new Set([sel]) : null);
    if (focus) { // bright edges among highlighted nodes / around the selection
      ctx.lineWidth = 1.6;
      for (const e of E) {
        if (hiN ? hiN.has(e.a.id) && hiN.has(e.b.id) : e.a.id === sel || e.b.id === sel) {
          ctx.strokeStyle = ECOL[e.k].replace(/[\d.]+\)$/, '0.95)');
          ctx.beginPath(); ctx.moveTo(e.a.sx, e.a.sy); ctx.lineTo(e.b.sx, e.b.sy); ctx.stroke();
        }
      }
    }
    if (path.length > 1) {
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.5; ctx.beginPath();
      path.forEach((id, i) => { const n = byId.get(id); if (n) i ? ctx.lineTo(n.sx, n.sy) : ctx.moveTo(n.sx, n.sy); });
      ctx.stroke();
    }
    const order = is3 ? [...N].sort((a, b) => b.d - a.d) : N;
    for (const n of order) {
      ctx.globalAlpha = hiN && !hiN.has(n.id) ? 0.18 : is3 ? Math.max(0.35, Math.min(1, n.ps)) : 1;
      ctx.fillStyle = COL[n.type] || '#8a9bb5';
      ctx.beginPath(); ctx.arc(n.sx, n.sy, n.rr, 0, 6.2832); ctx.fill();
      if (n.id === sel || n === hover) {
        ctx.globalAlpha = 1; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(n.sx, n.sy, n.rr + 3, 0, 6.2832); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    ctx.font = '12px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const maxDeg = N.reduce((m, n) => Math.max(m, n.deg), 1);
    let shown = 0;
    for (const n of order) {
      const must = n.id === sel || n === hover || (hiN && hiN.has(n.id));
      const zoomed = n.rr >= 8 || scale > 1.7 || (n.type === 'concept' && n.deg >= maxDeg * 0.4 && N.length < 400);
      if (!must && (!zoomed || shown > 160 || hiN)) continue;
      if (n.sx < -50 || n.sx > W + 50 || n.sy < -20 || n.sy > H + 20) continue;
      shown++;
      const t = n.label.length > 42 ? n.label.slice(0, 40) + '…' : n.label;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(15,26,43,0.9)';
      ctx.strokeText(t, n.sx + n.rr + 4, n.sy);
      ctx.fillStyle = must ? '#ffffff' : '#c9d5e8';
      ctx.fillText(t, n.sx + n.rr + 4, n.sy);
    }
  }

  function loop() {
    if (alpha > 0.004 && N.length) { tick(); alpha *= 0.978; dirty = true; }
    if (needFit && (ticks > 90 || alpha <= 0.004)) { needFit = false; fit(); }
    if (is3 && spin && !still && !down) { yaw += 0.0025; dirty = true; }
    if (dirty) { draw(); dirty = false; }
    requestAnimationFrame(loop);
  }

  function hit(x, y) {
    let best = null, bd = Infinity;
    for (const n of N) {
      const d = Math.hypot(n.sx - x, n.sy - y);
      if (d < n.rr + 8 && d < bd) { bd = d; best = n; }
    }
    return best;
  }
  function zoomAt(x, y, f) {
    const ns = Math.min(8, Math.max(0.08, scale * f));
    const wx = (x - W / 2 - tx) / scale, wy = (y - H / 2 - ty) / scale;
    scale = ns; tx = x - W / 2 - wx * scale; ty = y - H / 2 - wy * scale; dirty = true;
  }

  const pts = new Map();
  let down = null, drag = null, pinch = null, last = null, moved = 0;
  function bind() {
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: scale, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
        if (drag) drag.fx = false;
        drag = null; return;
      }
      const n = hit(e.offsetX, e.offsetY);
      down = { n, pan: e.shiftKey || e.button === 2 }; last = { x: e.offsetX, y: e.offsetY }; moved = 0;
      if (n && !is3) { drag = n; n.fx = true; }
      cv.classList.add('drag');
    });
    cv.addEventListener('pointermove', (e) => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()];
        zoomAt(pinch.cx, pinch.cy, (pinch.s * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.d / scale);
        return;
      }
      if (!down) {
        const h = hit(e.offsetX, e.offsetY);
        if (h !== hover) { hover = h; cv.classList.toggle('hover', !!h); dirty = true; }
        return;
      }
      const dx = e.offsetX - last.x, dy = e.offsetY - last.y;
      last = { x: e.offsetX, y: e.offsetY }; moved += Math.abs(dx) + Math.abs(dy);
      if (drag) {
        drag.x = (e.offsetX - W / 2 - tx) / scale; drag.y = (e.offsetY - H / 2 - ty) / scale;
        alpha = Math.max(alpha, 0.2);
      } else if (is3 && !down.pan) {
        yaw += dx * 0.006; pitch = Math.max(-1.4, Math.min(1.4, pitch + dy * 0.006)); spin = false;
      } else { tx += dx; ty += dy; }
      dirty = true;
    });
    const up = (e) => {
      pts.delete(e.pointerId);
      if (pinch) { if (pts.size < 2) pinch = null; down = null; return; }
      if (drag) drag.fx = false;
      if (down && moved < 6) { sel = down.n ? down.n.id : null; dirty = true; cb.select && cb.select(sel); }
      down = null; drag = null; cv.classList.remove('drag');
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => { if (hover && !down) { hover = null; dirty = true; } });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  }

  function fit() {
    if (!N.length) return;
    const s0 = scale, x0 = tx, y0 = ty;
    scale = 1; tx = 0; ty = 0; project();
    let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
    N.forEach((n) => { x1 = Math.min(x1, n.ux); x2 = Math.max(x2, n.ux); y1 = Math.min(y1, n.uy); y2 = Math.max(y2, n.uy); });
    scale = Math.min(3, Math.max(0.08, Math.min(W / (x2 - x1 + 120), H / (y2 - y1 + 120))));
    if (!isFinite(scale)) { scale = s0; tx = x0; ty = y0; return; }
    tx = (-(x1 + x2) / 2) * scale; ty = (-(y1 + y2) / 2) * scale; dirty = true;
  }
  function focus(id) {
    const n = byId.get(id); if (!n) return;
    project(); sel = id;
    if (scale < 0.9) scale = 1.1;
    tx = -n.ux * scale; ty = -n.uy * scale; dirty = true;
  }
  return {
    init, setData, fit, focus,
    highlight(set, p) { hiN = set && set.size ? set : null; path = p || []; dirty = true; },
    select(id) { sel = id; dirty = true; },
    set3D(b) {
      is3 = b; spin = true;
      if (b) N.forEach((n) => { if (Math.abs(n.z) < 1) n.z = rnd(60 + Math.sqrt(N.length) * 8); });
      alpha = Math.max(alpha, 0.5); ticks = 0; needFit = true; dirty = true;
    },
    zoom(f) { zoomAt(W / 2, H / 2, f); },
  };
})();
