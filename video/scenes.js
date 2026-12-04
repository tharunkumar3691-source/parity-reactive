// Parity demo video: deterministic canvas animation. draw(ctx, t) renders the frame at time t (seconds).
(function () {
  const W = 1920, H = 1080, DUR = 170;
  const C = {
    bg0: '#04060d', base: '#3b82f6', uni: '#ff3ea5', rx: '#8b5cf6', rx2: '#b79cff',
    ok: '#22e3a0', warn: '#ffb020', bad: '#ff4d5e', text: '#eef1fb', dim: '#8a93b0', faint: '#3a4363',
  };
  const F = '"Segoe UI", Inter, Arial, sans-serif', M = 'Consolas, "Cascadia Mono", monospace';
  let ctx;

  // ---------- math / easing ----------
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, k) => a + (b - a) * k;
  const P = (t, a, b) => clamp((t - a) / (b - a));
  const E = {
    out: x => 1 - Math.pow(1 - x, 3),
    inOut: x => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
    back: x => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); },
    expo: x => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x)),
  };
  const vis = (t, a, b, fi = 0.6, fo = 0.6) => (t < a || t > b ? 0 : Math.min(E.out(P(t, a, a + fi)), 1 - E.inOut(P(t, b - fo, b))));
  function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
  const hexA = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  const fmt = v => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const font = (size, weight = 600, fam = F) => `${weight} ${size}px ${fam}`;

  // ---------- primitives ----------
  function txt(s, x, y, o = {}) {
    const { size = 40, weight = 600, color = C.text, align = 'center', alpha = 1, fam = F, glow = 0, ls = 0, base = 'middle' } = o;
    if (alpha <= 0.001) return;
    ctx.save(); ctx.globalAlpha *= alpha; ctx.font = font(size, weight, fam); ctx.letterSpacing = ls + 'px';
    ctx.textAlign = align; ctx.textBaseline = base; ctx.fillStyle = color;
    if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
    ctx.fillText(s, x, y); ctx.restore();
  }
  // word-by-word reveal; *word* = accent colour
  function words(s, x, y, t, t0, o = {}) {
    const { size = 56, weight = 700, color = C.text, accent = C.rx2, stagger = 0.07, dur = 0.55, align = 'center', alpha = 1, fam = F } = o;
    if (t < t0 || alpha <= 0.001) return;
    ctx.save(); ctx.font = font(size, weight, fam); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const ws = s.split(' ').map(w => { const acc = w.includes('*'); const clean = w.replace(/\*/g, ''); return { w: clean, acc, wd: ctx.measureText(clean).width }; });
    const sp = ctx.measureText(' ').width; const tot = ws.reduce((a, b) => a + b.wd, 0) + sp * (ws.length - 1);
    let cx = align === 'center' ? x - tot / 2 : align === 'right' ? x - tot : x;
    ws.forEach((w, i) => {
      const k = E.out(P(t, t0 + i * stagger, t0 + i * stagger + dur));
      ctx.globalAlpha = alpha * k; ctx.fillStyle = w.acc ? accent : color;
      ctx.shadowColor = accent; ctx.shadowBlur = w.acc ? 22 * k : 0;
      ctx.fillText(w.w, cx, y + (1 - k) * size * 0.45); cx += w.wd + sp;
    });
    ctx.restore();
  }
  const typed = (s, t, t0, cps) => s.slice(0, Math.floor(clamp((t - t0) * cps, 0, s.length)));
  function wrap(s, maxW) { const out = []; let line = ''; for (const w of s.split(' ')) { const tst = line ? line + ' ' + w : w; if (ctx.measureText(tst).width > maxW && line) { out.push(line); line = w; } else line = tst; } if (line) out.push(line); return out; }
  function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
  function card(x, y, w, h, o = {}) {
    const { fill = 'rgba(14,20,42,0.86)', stroke = 'rgba(140,160,255,0.22)', glow = null, alpha = 1, r = 18, lw = 1.5 } = o;
    if (alpha <= 0.001) return;
    ctx.save(); ctx.globalAlpha *= alpha;
    if (glow) { ctx.shadowColor = glow; ctx.shadowBlur = 34; }
    rr(x - w / 2, y - h / 2, w, h, r); ctx.fillStyle = fill; ctx.fill(); ctx.shadowBlur = 0;
    ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); ctx.restore();
  }
  function dot(x, y, r, color, glow = 20, alpha = 1) {
    if (alpha <= 0.001) return;
    ctx.save(); ctx.globalAlpha *= alpha; ctx.shadowColor = color; ctx.shadowBlur = glow; ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x, y, Math.max(0.1, r), 0, 7); ctx.fill(); ctx.restore();
  }
  const qpt = (p0, c, p1, k) => { const u = 1 - k; return [u * u * p0[0] + 2 * u * k * c[0] + k * k * p1[0], u * u * p0[1] + 2 * u * k * c[1] + k * k * p1[1]]; };
  function curve(path, color, o = {}) {
    const { alpha = 1, lw = 2, dash = null, from = 0, to = 1, offset = 0, glow = 0 } = o;
    if (alpha <= 0.001 || to <= from) return;
    const [p0, c, p1] = path;
    ctx.save(); ctx.globalAlpha *= alpha; ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'round';
    if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
    if (dash) { ctx.setLineDash(dash); ctx.lineDashOffset = offset; }
    ctx.beginPath(); const n = 80;
    for (let i = 0; i <= n; i++) { const k = lerp(from, to, i / n); const q = qpt(p0, c, p1, k); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }
    ctx.stroke(); ctx.restore();
  }
  function packet(path, k, color, label) {
    if (k <= 0 || k >= 1) return;
    const [p0, c, p1] = path; const ke = E.inOut(k);
    curve(path, color, { alpha: 0.55, lw: 3, from: Math.max(0, ke - 0.25), to: ke, glow: 14 });
    for (let j = 10; j >= 0; j--) { const q = qpt(p0, c, p1, Math.max(0, ke - j * 0.012)); dot(q[0], q[1], 9 * (1 - j / 12), color, 24, (1 - j / 11) * 0.8); }
    const q = qpt(p0, c, p1, ke); dot(q[0], q[1], 8, '#ffffff', 30);
    if (label) txt(label, q[0], q[1] - 32, { size: 22, weight: 700, color, glow: 14, alpha: Math.min(clamp((k - 0.16) * 7), (1 - k) * 6) });
  }
  function ripple(x, y, r, k, color) {
    if (k <= 0 || k >= 1) return;
    ctx.save(); ctx.globalAlpha = 1 - k; ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.shadowColor = color; ctx.shadowBlur = 16;
    ctx.beginPath(); ctx.arc(x, y, r * E.out(k), 0, 7); ctx.stroke(); ctx.restore();
  }
  function check(x, y, s, color, k, lw) {
    if (k <= 0) return;
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = lw || s * 0.16; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.shadowColor = color; ctx.shadowBlur = 12;
    const a = [x - s * 0.35, y], b = [x - s * 0.1, y + s * 0.27], c = [x + s * 0.38, y - s * 0.3];
    const L1 = Math.hypot(b[0] - a[0], b[1] - a[1]), L2 = Math.hypot(c[0] - b[0], c[1] - b[1]); const d = (L1 + L2) * clamp(k);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]);
    if (d <= L1) ctx.lineTo(lerp(a[0], b[0], d / L1), lerp(a[1], b[1], d / L1));
    else { ctx.lineTo(b[0], b[1]); const e = (d - L1) / L2; ctx.lineTo(lerp(b[0], c[0], e), lerp(b[1], c[1], e)); }
    ctx.stroke(); ctx.restore();
  }
  function cross(x, y, s, color, k) {
    if (k <= 0) return;
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = s * 0.16; ctx.lineCap = 'round'; ctx.shadowColor = color; ctx.shadowBlur = 12;
    const k1 = clamp(k * 2), k2 = clamp(k * 2 - 1);
    ctx.beginPath(); ctx.moveTo(x - s / 2, y - s / 2); ctx.lineTo(lerp(x - s / 2, x + s / 2, k1), lerp(y - s / 2, y + s / 2, k1));
    if (k2 > 0) { ctx.moveTo(x + s / 2, y - s / 2); ctx.lineTo(lerp(x + s / 2, x - s / 2, k2), lerp(y - s / 2, y + s / 2, k2)); }
    ctx.stroke(); ctx.restore();
  }
  function pill(label, x, y, color, o = {}) {
    const { size = 22, alpha = 1, align = 'center', fam = F, weight = 700 } = o;
    if (alpha <= 0.001) return 0;
    ctx.save(); ctx.font = font(size, weight, fam);
    const w = ctx.measureText(label).width + size * 2.3, h = size * 1.75; const cx = align === 'left' ? x + w / 2 : align === 'right' ? x - w / 2 : x;
    ctx.globalAlpha *= alpha; rr(cx - w / 2, y - h / 2, w, h, h / 2); ctx.fillStyle = hexA(color, 0.14); ctx.fill();
    ctx.strokeStyle = hexA(color, 0.65); ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = 10; ctx.beginPath(); ctx.arc(cx - w / 2 + size * 0.85, y, size * 0.28, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
    ctx.fillStyle = C.text; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(label, cx - w / 2 + size * 1.45, y + 1);
    ctx.restore(); return w;
  }

  // ---------- background ----------
  const stars = (() => { const r = rng(7); return Array.from({ length: 150 }, () => ({ x: r() * W, y: r() * H, z: 0.3 + r() * 0.7, ph: r() * 6.28 })); })();
  function background(t) {
    const g = ctx.createRadialGradient(W / 2, H * 0.42, 60, W / 2, H / 2, W * 0.78);
    g.addColorStop(0, '#0e1734'); g.addColorStop(0.55, '#070b1a'); g.addColorStop(1, C.bg0);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.strokeStyle = 'rgba(120,140,230,0.055)'; ctx.lineWidth = 1;
    const ox = (t * 10) % 80, oy = (t * 5) % 80;
    for (let x = -80 + ox; x < W + 80; x += 80) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = -80 + oy; y < H + 80; y += 80) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    ctx.restore();
    for (const s of stars) {
      const x = (s.x + t * 9 * s.z) % W, y = (s.y - t * 6 * s.z + H * 10) % H;
      const a = (0.12 + 0.28 * (0.5 + 0.5 * Math.sin(t * 1.3 + s.ph))) * s.z;
      ctx.fillStyle = `rgba(175,190,255,${a})`; ctx.beginPath(); ctx.arc(x, y, 1.3 * s.z + 0.3, 0, 7); ctx.fill();
    }
  }
  function vignette() {
    const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.38, W / 2, H / 2, W * 0.72);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.7)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  // ---------- logo ----------
  function logo(cx, cy, s, k, alpha = 1) {
    if (alpha <= 0.001) return;
    const off = s * (0.42 + 1.6 * (1 - E.inOut(k)));
    ctx.save(); ctx.globalAlpha *= alpha; ctx.lineWidth = s * 0.11;
    const lens = E.out(P(k, 0.85, 1));
    if (lens > 0) {
      ctx.save(); ctx.beginPath(); ctx.arc(cx - off, cy, s, 0, 7); ctx.clip();
      ctx.beginPath(); ctx.arc(cx + off, cy, s, 0, 7); ctx.fillStyle = hexA(C.rx, 0.55 * lens); ctx.shadowColor = C.rx; ctx.shadowBlur = 40; ctx.fill(); ctx.restore();
    }
    ctx.shadowBlur = 26; ctx.shadowColor = C.base; ctx.strokeStyle = C.base; ctx.beginPath(); ctx.arc(cx - off, cy, s, 0, 7); ctx.stroke();
    ctx.shadowColor = C.uni; ctx.strokeStyle = C.uni; ctx.beginPath(); ctx.arc(cx + off, cy, s, 0, 7); ctx.stroke();
    if (lens > 0) { // equals sign inside the lens
      ctx.shadowColor = '#fff'; ctx.shadowBlur = 16; ctx.fillStyle = `rgba(255,255,255,${lens})`;
      ctx.fillRect(cx - s * 0.2, cy - s * 0.17, s * 0.4, s * 0.1); ctx.fillRect(cx - s * 0.2, cy + s * 0.07, s * 0.4, s * 0.1);
    }
    ctx.restore();
  }

  // ---------- scene 1: hook (0-14) ----------
  function s1(t) {
    const a = vis(t, 0, 6.6, 0.8, 0.6);
    if (a > 0) {
      ctx.save(); ctx.globalAlpha = a;
      const R = 300; ctx.strokeStyle = 'rgba(139,92,246,0.18)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(W / 2, H / 2, R, 0, 7); ctx.stroke();
      for (let i = 0; i < 60; i++) { const an = i / 60 * Math.PI * 2 - Math.PI / 2, l = i % 5 ? 10 : 22; ctx.strokeStyle = i % 5 ? 'rgba(180,170,255,0.22)' : 'rgba(200,190,255,0.5)'; ctx.beginPath(); ctx.moveTo(W / 2 + Math.cos(an) * (R + 14), H / 2 + Math.sin(an) * (R + 14)); ctx.lineTo(W / 2 + Math.cos(an) * (R + 14 + l), H / 2 + Math.sin(an) * (R + 14 + l)); ctx.stroke(); }
      const sec = t % 1, an0 = -Math.PI / 2;
      ctx.strokeStyle = C.rx2; ctx.shadowColor = C.rx; ctx.shadowBlur = 24; ctx.lineWidth = 5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(W / 2, H / 2, R, an0, an0 + E.out(sec) * Math.PI * 2); ctx.stroke();
      const hand = an0 + (Math.floor(t) + E.back(clamp(sec * 5))) / 60 * Math.PI * 2;
      dot(W / 2 + Math.cos(hand) * (R + 26), H / 2 + Math.sin(hand) * (R + 26), 6, C.rx2, 18);
      ctx.restore();
      words('Every second a price gap stays open,', W / 2, 500, t, 0.8, { size: 58, alpha: a });
      words('someone *else* captures the *value.*', W / 2, 590, t, 2.4, { size: 58, alpha: a, accent: C.warn });
    }
    const b = vis(t, 6.6, 14, 0.7, 0.6);
    if (b > 0) {
      words('Same asset. Two chains. *Two* *prices.*', W / 2, 230, t, 6.8, { size: 60, alpha: b, accent: C.warn });
      const crash = E.out(P(t, 8.6, 9.1));
      const shake = t > 8.6 && t < 9.2 ? Math.sin(t * 90) * 10 * (1 - P(t, 8.6, 9.2)) : 0;
      const bp = lerp(3062.95, 2775.12, crash);
      const cin1 = E.back(P(t, 7.2, 8.0)), cin2 = E.back(P(t, 7.5, 8.3));
      const flash = t > 8.6 ? Math.max(0, 1 - (t - 8.6) / 1.2) : 0;
      [[560 + shake, cin1, 'BASE SEPOLIA', C.base, bp, flash], [1360, cin2, 'UNICHAIN SEPOLIA', C.uni, 3063.41, 0]].forEach(([x, k, name, col, price, fl]) => {
        if (k <= 0) return;
        const y = 560 + (1 - k) * 60;
        card(x, y, 520, 240, { alpha: b * clamp(k), stroke: hexA(col, 0.6), glow: fl > 0 ? hexA(C.bad, 0.9 * fl) : hexA(col, 0.35) });
        txt(name, x, y - 70, { size: 22, weight: 700, color: col, ls: 4, alpha: b * clamp(k) });
        txt('pETH / pUSD', x, y - 36, { size: 20, color: C.dim, alpha: b * clamp(k) });
        txt(fmt(price), x, y + 40, { size: 76, weight: 700, fam: M, color: fl > 0 ? (fl > 0.3 ? C.bad : C.text) : C.text, alpha: b * clamp(k), glow: fl > 0 ? 20 : 0 });
      });
      const g = E.back(P(t, 9.1, 9.7));
      if (g > 0) {
        const pulse = 1 + 0.06 * Math.sin(t * 7);
        ctx.save(); ctx.translate(W / 2, 560); ctx.scale(g * pulse, g * pulse);
        card(0, 0, 210, 92, { fill: 'rgba(60,40,0,0.9)', stroke: C.warn, glow: C.warn, alpha: b, r: 46 });
        txt('GAP', 0, -20, { size: 20, weight: 800, color: C.warn, ls: 4, alpha: b }); txt('10.35%', 0, 14, { size: 38, weight: 800, fam: M, color: C.warn, alpha: b, glow: 14 });
        ctx.restore();
      }
      const open = clamp(t - 9.1, 0, 9);
      if (t > 9.6) {
        txt(`gap open: ${open.toFixed(1)} s`, W / 2, 800, { size: 34, weight: 600, fam: M, color: C.warn, alpha: b * E.out(P(t, 9.6, 10.2)) });
        words('every second it stays open, value *leaks* to whoever is fastest', W / 2, 870, t, 10.4, { size: 30, weight: 500, color: C.dim, alpha: b, accent: C.warn, stagger: 0.04 });
      }
    }
  }

  // ---------- scene 2: problem (14-30) ----------
  function s2(t) {
    const a = vis(t, 14, 25.2, 0.7, 0.7);
    if (a > 0) {
      words('Today, off-chain *bots* close these gaps.', W / 2, 170, t, 14.3, { size: 58, alpha: a, accent: C.bad });
      const k1 = E.out(P(t, 15.0, 15.8)), k2 = E.out(P(t, 15.3, 16.1)), k3 = E.out(P(t, 15.6, 16.4));
      card(400, 500, 330, 140, { alpha: a * k1, stroke: hexA(C.base, 0.6) }); txt('Base Sepolia', 400, 485, { size: 30, weight: 700, alpha: a * k1 }); txt('RPC', 400, 525, { size: 20, color: C.dim, alpha: a * k1, ls: 3 });
      card(1520, 500, 330, 140, { alpha: a * k3, stroke: hexA(C.uni, 0.6) }); txt('Unichain Sepolia', 1520, 485, { size: 30, weight: 700, alpha: a * k3 }); txt('RPC', 1520, 525, { size: 20, color: C.dim, alpha: a * k3, ls: 3 });
      card(960, 500, 360, 170, { alpha: a * k2, stroke: hexA(C.bad, 0.55), glow: hexA(C.bad, 0.25) });
      // server glyph
      ctx.save(); ctx.globalAlpha = a * k2;
      for (let i = 0; i < 3; i++) { rr(960 - 60, 440 + i * 26, 120, 20, 5); ctx.strokeStyle = hexA(C.bad, 0.7); ctx.lineWidth = 2; ctx.stroke(); dot(960 + 44, 450 + i * 26, 3.5, (Math.floor(t * 4) + i) % 3 ? C.ok : C.warn, 8); }
      ctx.restore();
      txt('off-chain bot  +  hot wallet', 960, 548, { size: 24, weight: 700, color: C.text, alpha: a * k2 });
      const pl = [[565, 500], [740, 470], [775, 500]], pr = [[1355, 500], [1180, 470], [1145, 500]];
      if (t > 16.2) {
        curve([[785, 500], [670, 470], [565, 500]], C.dim, { alpha: a * 0.6, dash: [8, 10], offset: -t * 40, lw: 2 });
        curve([[1135, 500], [1250, 470], [1355, 500]], C.dim, { alpha: a * 0.6, dash: [8, 10], offset: -t * 40, lw: 2 });
        for (let i = 0; i < 4; i++) {
          const ph = ((t - 16.2) * 0.9 + i * 0.25) % 1; const k = ph < 0.5 ? ph * 2 : 2 - ph * 2;
          const q1 = qpt([785, 500], [670, 470], [565, 500], k), q2 = qpt([1135, 500], [1250, 470], [1355, 500], k);
          dot(q1[0], q1[1], 5, C.dim, 10, a * 0.9); dot(q2[0], q2[1], 5, C.dim, 10, a * 0.9);
        }
        txt('poll · poll · poll', 670, 430, { size: 20, fam: M, color: C.dim, alpha: a * E.out(P(t, 16.4, 17)) });
        txt('poll · poll · poll', 1250, 430, { size: 20, fam: M, color: C.dim, alpha: a * E.out(P(t, 16.4, 17)) });
      }
      const items = [['Polls RPCs on both chains', 'a process that must never die'], ['Hot private keys on a server', 'one breach drains the wallet'], ['Two separate snapshots', 'each leg priced from a different view']];
      items.forEach(([h, s], i) => {
        const t0 = 17.6 + i * 1.9, k = E.out(P(t, t0, t0 + 0.6)); if (k <= 0) return;
        const x = 400 + i * 560, y = 790 + (1 - k) * 30;
        card(x, y, 500, 160, { alpha: a * k, stroke: hexA(C.bad, 0.35) });
        cross(x - 200, y - 22, 30, C.bad, P(t, t0 + 0.3, t0 + 0.9));
        txt(h, x - 170, y - 22, { size: 28, weight: 700, align: 'left', alpha: a * k });
        txt(s, x - 170, y + 26, { size: 22, color: C.dim, align: 'left', alpha: a * k });
      });
    }
    const b = vis(t, 25.4, 30, 0.6, 0.6);
    if (b > 0) {
      words('What if the *chain* fixed itself?', W / 2, 500, t, 25.6, { size: 84, alpha: b, accent: C.rx2, stagger: 0.09 });
      words('No bot. No hot key. One reactive contract.', W / 2, 610, t, 27.0, { size: 36, weight: 500, color: C.dim, alpha: b, stagger: 0.06 });
    }
  }

  // ---------- scene 3: title (30-40) ----------
  function s3(t) {
    const a = vis(t, 30, 39.8, 0.4, 0.7); if (a <= 0) return;
    const k = P(t, 30.2, 32.2);
    ripple(W / 2, 420, 420, P(t, 32.2, 33.6), C.rx2);
    ripple(W / 2, 420, 620, P(t, 32.35, 34.2), C.rx);
    logo(W / 2, 420, 120, k, a);
    const wk = E.out(P(t, 32.4, 33.4));
    txt('PARITY', W / 2, 660, { size: 128, weight: 800, ls: 40 * (1 + (1 - wk) * 0.8), alpha: a * wk, glow: 30 * wk, color: '#ffffff' });
    words('Cross-chain price parity, enforced by *Reactive* *contracts.*', W / 2, 770, t, 33.4, { size: 38, weight: 500, alpha: a, color: C.dim, stagger: 0.05 });
    pill('Reactive Omni Buildathon  ·  Every Second Counts', W / 2, 860, C.rx, { size: 24, alpha: a * E.out(P(t, 34.6, 35.3)) });
  }

  // ---------- scene 4: the loop (40-86) ----------
  const mir = p => [W - p[0], p[1]];
  const mirP = path => path.map(mir);
  const PATH = {
    puB: [[200, 800], [40, 230], [660, 240]],
    cbB: [[790, 340], [430, 330], [400, 485]],
    ackB: [[470, 485], [700, 480], [860, 340]],
    exB: [[400, 635], [400, 690], [400, 745]],
    swap: [[-60, 860], [80, 860], [200, 830]],
  };
  PATH.puU = mirP(PATH.puB); PATH.cbU = mirP(PATH.cbB); PATH.ackU = mirP(PATH.ackB); PATH.exU = mirP(PATH.exB);
  function priceB(t) { if (t < 42.0) return 3062.95; if (t < 67.2) return lerp(3062.95, 2775.12, E.out(P(t, 42.0, 42.5))); return lerp(2775.12, 2919.88, E.inOut(P(t, 67.2, 69.2))); }
  function priceU(t) { return t < 67.2 ? 3063.41 : lerp(3063.41, 2919.45, E.inOut(P(t, 67.2, 69.2))); }
  function caption(n, s, t, t0, t1, accent) {
    const a = vis(t, t0, t1, 0.5, 0.4); if (a <= 0) return;
    const k = E.back(P(t, t0, t0 + 0.5));
    ctx.save(); ctx.globalAlpha = a; ctx.translate(0, (1 - clamp(k)) * 20);
    dot(300, 990, 26, C.rx, 20); txt(String(n), 300, 991, { size: 28, weight: 800 });
    ctx.restore();
    words(s, 345, 990, t, t0 + 0.1, { size: 38, weight: 600, align: 'left', alpha: a, accent: accent || C.rx2, stagger: 0.04, dur: 0.4 });
  }
  function s4(t) {
    const a = vis(t, 40, 86, 0.6, 0.7); if (a <= 0) return;
    ctx.save(); ctx.globalAlpha = a;
    // region labels + column panels
    const rk = E.out(P(t, 40.1, 41));
    [[400, C.base, 'BASE SEPOLIA · 84532'], [1520, C.uni, 'UNICHAIN SEPOLIA · 1301']].forEach(([x, col, lab]) => {
      ctx.save(); ctx.globalAlpha *= 0.9 * rk; rr(x - 250, 440, 500, 490, 26); ctx.fillStyle = hexA(col, 0.045); ctx.fill(); ctx.strokeStyle = hexA(col, 0.25); ctx.setLineDash([6, 8]); ctx.stroke(); ctx.restore();
      txt(lab, x, 462 - 0, { size: 17, weight: 700, color: col, ls: 4, alpha: rk });
    });
    txt('REACTIVE LASNA · 5318007', W / 2, 108, { size: 17, weight: 700, color: C.rx2, ls: 4, alpha: rk });
    // faint topology (subscriptions)
    const tk = P(t, 40.6, 41.8);
    ['puB', 'puU', 'cbB', 'cbU', 'ackB', 'ackU', 'exB', 'exU'].forEach(n => curve(PATH[n], 'rgba(160,170,230,1)', { alpha: 0.14, dash: [5, 9], to: tk, lw: 2 }));
    // Lasna node
    const lk = E.back(P(t, 40.3, 41.1));
    const lasGlow = t > 44.6 && t < 46 ? 1 - P(t, 44.6, 46) : t > 77.4 && t < 80 ? 1 - P(t, 77.4, 80) : 0;
    card(W / 2, 240, 600, 200, { alpha: clamp(lk), stroke: hexA(C.rx, 0.75), glow: hexA(lasGlow > 0 ? C.ok : C.rx, 0.45 + 0.5 * lasGlow) });
    txt('ParityReactive', W / 2, 172, { size: 34, weight: 800, alpha: clamp(lk) });
    txt('react()  ·  SYSTEM.requestCallbackV_1_0', W / 2, 208, { size: 19, fam: M, color: C.rx2, alpha: clamp(lk) });
    const status = t < 44.6 ? ['subscribed: 2 pools · 2 executors', C.dim] : t < 47.2 ? ['PriceUpdate received', C.base] : t < 56.4 ? ['GapDetected  ·  1035 bps', C.warn] : t < 77.6 ? ['RebalanceRequested ×2', C.rx2] : t < 78.4 ? ['LegAcked ×2', C.ok] : ['LoopClosed  ✓  fullyExecuted', C.ok];
    txt(status[0], W / 2, 254, { size: 26, weight: 700, color: status[1], alpha: clamp(lk), glow: 10 });
    const vB = t < 44.6 ? 3062.95 : t < 77.5 ? 2775.12 : 2919.88, vU = t < 77.5 ? 3063.41 : 2919.45;
    txt(`view  Base ${fmt(vB)}   ·   Unichain ${fmt(vU)}`, W / 2, 298, { size: 20, fam: M, color: C.dim, alpha: clamp(lk) });
    // executors + pools
    const ek = E.back(P(t, 40.7, 41.5)), pk = E.back(P(t, 41.0, 41.8));
    [[400, C.base, priceB(t), 1], [1520, C.uni, priceU(t), 2]].forEach(([x, col, price, lat]) => {
      const exGlow = t > 58.8 && t < 60.5 ? 1 - P(t, 58.8, 60.5) : 0;
      card(x, 560, 400, 150, { alpha: clamp(ek), stroke: hexA(col, 0.7), glow: hexA(exGlow > 0 ? C.rx : col, 0.3 + 0.6 * exGlow) });
      txt('ParityExecutor', x, 518, { size: 28, weight: 800, alpha: clamp(ek) });
      txt('AbstractCallback', x, 550, { size: 18, fam: M, color: C.dim, alpha: clamp(ek) });
      const ck1 = P(t, 59.2, 59.8), ck2 = P(t, 59.9, 60.5);
      if (ck1 > 0) { check(x - 168, 595, 22, C.ok, ck1, 4); txt('callback proxy', x - 148, 596, { size: 19, weight: 600, align: 'left', alpha: clamp(ck1 * 2) }); }
      if (ck2 > 0) { check(x + 18, 595, 22, C.ok, ck2, 4); txt('reactive sender', x + 38, 596, { size: 19, weight: 600, align: 'left', alpha: clamp(ck2 * 2) }); }
      if (t > 67.6) pill(`Rebalanced.latency = ${lat} s`, x === 400 ? x + 20 : x - 20, 690, C.ok, { size: 20, alpha: clamp(E.back(P(t, 67.6 + lat * 0.25, 68.2 + lat * 0.25))), align: x === 400 ? 'left' : 'right' });
      const poolHit = (x === 400 && t > 42 && t < 43.2) ? 1 - P(t, 42, 43.2) : 0;
      card(x, 820, 400, 150, { alpha: clamp(pk), stroke: hexA(col, 0.7), glow: hexA(poolHit > 0 ? C.bad : col, 0.3 + 0.6 * poolHit) });
      txt('ParityPool  ·  x·y=k', x, 772, { size: 22, weight: 700, color: C.dim, alpha: clamp(pk) });
      const moving = t > 67.2 && t < 69.2;
      txt(fmt(price), x, 830, { size: 56, weight: 700, fam: M, alpha: clamp(pk), color: poolHit > 0.3 ? C.bad : moving ? C.ok : C.text, glow: moving ? 18 : 0 });
      txt('pUSD per pETH', x, 873, { size: 17, color: C.dim, alpha: clamp(pk) });
    });
    // spread gauge
    const gk = E.out(P(t, 45.0, 45.8));
    if (gk > 0) {
      const pb = priceB(t), pu = priceU(t), spread = (Math.max(pu, pb) / Math.min(pu, pb) - 1) * 100 * (10.35 / 10.389);
      const gx = 780, gw = 360, gy = 440, maxS = 12;
      const shown = t < 47.2 ? spread * E.out(P(t, 45.6, 47.2)) : spread;
      ctx.save(); ctx.globalAlpha = gk;
      rr(gx, gy - 7, gw, 14, 7); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
      const col = shown > 1 ? C.warn : C.ok;
      rr(gx, gy - 7, Math.max(14, gw * clamp(shown / maxS)), 14, 7); ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 18; ctx.fill(); ctx.shadowBlur = 0;
      const thx = gx + gw * (1 / maxS); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(thx, gy - 16); ctx.lineTo(thx, gy + 16); ctx.stroke();
      ctx.restore();
      txt('threshold 1%', thx_(gx, gw, maxS), gy + 30, { size: 15, color: C.dim, alpha: gk });
      txt(`spread ${shown.toFixed(shown < 1 ? 3 : 2)}%`, W / 2, gy - 32, { size: 30, weight: 800, fam: M, color: col, alpha: gk, glow: 12 });
    }
    if (t > 49 && t < 66.5) {
      const fa = vis(t, 49.2, 66.4, 0.6, 0.5);
      txt('ParityMath.amountToReachPrice → target mid 2,919.6', W / 2, 520, { size: 21, fam: M, color: C.rx2, alpha: fa });
      txt('both legs sized from ONE coherent view', W / 2, 554, { size: 21, weight: 600, color: C.text, alpha: fa });
      txt('leg A: buy pETH on Base   ·   leg B: sell pETH on Unichain', W / 2, 588, { size: 19, color: C.dim, alpha: fa });
    }
    // events
    packet(PATH.swap, P(t, 41.3, 42.0), C.warn, 'sell 5 pETH');
    ripple(200, 830, 120, P(t, 42.0, 43.0), C.bad);
    packet(PATH.puB, P(t, 42.6, 44.6), C.base, 'PriceUpdate');
    ripple(660, 240, 160, P(t, 44.6, 45.6), C.base);
    ripple(W / 2, 240, 380, P(t, 47.2, 48.6), C.warn);
    packet(PATH.cbB, P(t, 56.6, 58.8), C.rx2, 'callback'); packet(PATH.cbU, P(t, 56.6, 58.8), C.rx2, 'callback');
    ripple(400, 485, 140, P(t, 58.8, 59.8), C.rx2); ripple(1520, 485, 140, P(t, 58.8, 59.8), C.rx2);
    packet(PATH.exB, P(t, 66.3, 67.3), C.ok, ''); packet(PATH.exU, P(t, 66.3, 67.3), C.ok, '');
    if (t > 66.6 && t < 68.6) { const fa = vis(t, 66.6, 68.6, 0.3, 0.5); txt('buy pETH', 470, 690, { size: 20, weight: 700, color: C.ok, align: 'left', alpha: fa }); txt('sell pETH', 1450, 690, { size: 20, weight: 700, color: C.ok, align: 'right', alpha: fa }); }
    ripple(400, 820, 150, P(t, 67.3, 68.3), C.ok); ripple(1520, 820, 150, P(t, 67.3, 68.3), C.ok);
    packet(PATH.ackB, P(t, 75.4, 77.5), C.ok, 'Rebalanced'); packet(PATH.ackU, P(t, 75.4, 77.5), C.ok, 'Rebalanced');
    ripple(W / 2, 240, 420, P(t, 78.4, 79.8), C.ok); ripple(W / 2, 240, 640, P(t, 78.6, 80.4), C.ok);
    // living loop
    if (t > 79.4) {
      const la = E.out(P(t, 79.4, 80.4));
      ['puB', 'puU', 'cbB', 'cbU', 'ackB', 'ackU', 'exB', 'exU'].forEach((n, i) => {
        const col = n.startsWith('pu') ? (n.endsWith('B') ? C.base : C.uni) : n.startsWith('ack') || n.startsWith('ex') ? C.ok : C.rx2;
        curve(PATH[n], col, { alpha: 0.85 * la, dash: [14, 16], offset: -t * 60, lw: 3, glow: 12 });
      });
    }
    caption(1, 'A swap on Base moves its price and emits *PriceUpdate*', t, 41.0, 48.6);
    caption(2, 'Lasna sees the gap and sizes *both* legs from one view', t, 48.8, 56.4);
    caption(3, 'Two *authenticated* callbacks fire, one per chain', t, 56.5, 66.1);
    caption(4, 'Executors re-size against *live* reserves and trade to the mid', t, 66.2, 75.2);
    caption(5, 'Both acks flow back. The loop closes *on-chain.*', t, 75.3, 80.6, C.ok);
    caption('✓', 'No bot. No hot key. Every hop *timestamped.*', t, 80.7, 86, C.ok);
    ctx.restore();
  }
  function thx_(gx, gw, maxS) { return gx + gw * (1 / maxS); }

  // ---------- scene 5: live proof (86-121) ----------
  const ROWS = [
    ['Base Sepolia', C.base, 'Origin swap  →  PriceUpdate', '0x0afba88b05099003b16e83fc36daeffc004465b8ccee72f0b5c717eeacb32cad', 't₀  ·  block 67,417,760'],
    ['Reactive Lasna', C.rx, 'react()  →  GapDetected + 2× RebalanceRequested', '0xd4bb6f87bb997fe233418705569509acf2c3d65009b63dc94e36994aa10ce088', 'gap 1035 bps'],
    ['Base Sepolia', C.base, 'Callback  →  Rebalanced', '0xcc2b53059c2aa1e0fdd381a4ba3f32340b8dd8a13aa309f3342149b14113d2e0', 'latency 1 s (Base clock)'],
    ['Unichain Sepolia', C.uni, 'Callback  →  Rebalanced', '0x88ad7730c0c82754f63567a9e73a85edc646e947d9fbf8915e95b1fc09943efe', 'latency 2 s on-chain'],
    ['Reactive Lasna', C.rx, 'react()  →  LoopClosed(fullyExecuted)', '0xb9f522b75aeceb92bb94af0d6110c353d23d1bbf7194452db34d034860cef437', 'loop closed'],
  ];
  const BARS = [['E1', 1023, 1.4], ['E3', 1014, 1.4], ['E4', 1059, 1.5], ['E5', 1035, 1.5], ['E6', 1392, 1.9], ['E7', 1004, 1.4]];
  function s5(t) {
    const a = vis(t, 86, 103, 0.6, 0.6);
    if (a > 0) {
      words('Not a simulation. *Live* on public testnets.', W / 2, 120, t, 86.3, { size: 54, alpha: a, accent: C.ok });
      txt('Epoch 5  ·  5 pETH dumped on Base Sepolia  ·  every hash is a real, successful transaction', W / 2, 182, { size: 24, color: C.dim, alpha: a * E.out(P(t, 87.2, 87.9)) });
      ROWS.forEach(([chain, col, title, hash, note], i) => {
        const t0 = 88.4 + i * 1.7, k = E.out(P(t, t0, t0 + 0.6)); if (k <= 0) return;
        const y = 290 + i * 150, al = a * k;
        if (i > 0) { ctx.save(); ctx.globalAlpha = al; ctx.strokeStyle = 'rgba(160,170,230,0.3)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(150, y - 150 + 30); ctx.lineTo(150, lerp(y - 120, y - 30, k)); ctx.stroke(); ctx.restore(); }
        dot(150, y, 24, col, 18, al); txt(String(i + 1), 150, y + 1, { size: 24, weight: 800, alpha: al });
        card(1010, y, 1640, 124, { alpha: al, stroke: hexA(col, 0.35), r: 16 });
        pill(chain, 230, y - 26, col, { size: 19, align: 'left', alpha: al });
        txt(title, 520, y - 26, { size: 28, weight: 700, align: 'left', alpha: al });
        txt(typed(hash, t, t0 + 0.2, 90), 230, y + 28, { size: 23, fam: M, color: C.dim, align: 'left', alpha: al });
        const ck = P(t, t0 + 0.9, t0 + 1.3);
        check(1770, y - 4, 40, C.ok, ck);
        txt(note, 1730, y + 34, { size: 20, weight: 700, color: i === 4 ? C.ok : C.warn, align: 'right', alpha: al * clamp(ck * 2) });
        txt('status 1', 1730, y - 26, { size: 18, fam: M, color: C.ok, align: 'right', alpha: al * clamp(ck * 2) });
      });
    }
    const b = vis(t, 103.2, 121, 0.6, 0.6);
    if (b > 0) {
      words('Measured, not *claimed.*', W / 2, 120, t, 103.4, { size: 58, alpha: b, accent: C.ok });
      const stats = [['1 s', 'median: swap → corrective callback', 'same-chain clock', C.ok, 104.4], ['2 s', 'median Lasna round trip', 'gap → both legs → both acks', C.rx2, 105.0], ['7 / 7', 'loops closed', '0 expired · 0 skipped', C.warn, 105.6]];
      stats.forEach(([big, l1, l2, col, t0], i) => {
        const k = E.back(P(t, t0, t0 + 0.7)); if (k <= 0) return;
        const x = 420 + i * 540, y = 330;
        card(x, y, 470, 250, { alpha: b * clamp(k), stroke: hexA(col, 0.5), glow: hexA(col, 0.25) });
        ctx.save(); ctx.translate(x, y - 34); ctx.scale(k, k); txt(big, 0, 0, { size: 104, weight: 800, color: col, alpha: b, glow: 26 }); ctx.restore();
        txt(l1, x, y + 58, { size: 25, weight: 700, alpha: b * clamp(k) });
        txt(l2, x, y + 94, { size: 21, color: C.dim, alpha: b * clamp(k) });
      });
      // bars: spread before -> after each loop
      const bk = P(t, 107.6, 109.2), ck = E.inOut(P(t, 111.2, 112.8));
      if (t > 107.4) {
        const x0 = 560, bw = 92, gap = 64, base = 930, hmax = 300;
        txt('spread per live loop (bps)', W / 2, 560, { size: 24, weight: 700, color: C.dim, alpha: b * E.out(P(t, 107.4, 108)), ls: 2 });
        BARS.forEach(([lab, before, after], i) => {
          const kk = E.out(clamp(bk * 1.6 - i * 0.12));
          const v = lerp(before, after, ck) * kk; const h = Math.max(3, hmax * v / 1400);
          const x = x0 + i * (bw + gap);
          const col = ck > 0.5 ? C.ok : C.warn;
          if (ck > 0) { // ghost of the pre-loop spread
            const hb = hmax * before / 1400;
            ctx.save(); ctx.globalAlpha = b * 0.5 * clamp(ck * 3); ctx.setLineDash([6, 6]); ctx.strokeStyle = C.warn; ctx.lineWidth = 2; rr(x, base - hb, bw, hb, 8); ctx.stroke(); ctx.restore();
            txt(String(before), x + bw / 2, base - hb - 20, { size: 18, fam: M, color: C.warn, alpha: b * 0.55 * clamp(ck * 3) });
          }
          ctx.save(); ctx.globalAlpha = b; rr(x, base - h, bw, h, 8); ctx.fillStyle = hexA(col, 0.85); ctx.shadowColor = col; ctx.shadowBlur = 18; ctx.fill(); ctx.restore();
          txt(ck > 0.5 ? after.toFixed(1) : String(Math.round(before * kk)), x + bw / 2, base - h - 22, { size: 22, weight: 800, fam: M, color: col, alpha: b * kk });
          txt(lab, x + bw / 2, base + 26, { size: 20, weight: 700, color: C.dim, alpha: b * kk });
        });
        words('~1,000 bps  →  ~1.5 bps, *automatically*', W / 2, 1010, t, 113.2, { size: 34, weight: 600, alpha: b, accent: C.ok });
      }
    }
  }

  // ---------- scene 6: safety (121-142) ----------
  const SAFE = [
    ['Dual-factor auth', 'Callback proxy AND reactive-sender checks. Either alone is bypassable.'],
    ['Hardened react()', 'System-only, emitter + chain allow-list, monotonic sequence numbers.'],
    ['One epoch in flight', 'Mutual exclusion: no double-firing while callbacks are in transit.'],
    ['Live re-sizing', 'Executors re-derive size from live reserves and never overshoot.'],
    ['Skip, never revert', 'Slippage or low inventory yields a Skipped ack, so the loop closes.'],
    ['Cooldown + timeout', 'Failed epochs back off, lost callbacks expire. No retry storms.'],
    ['Timestamp timers', "Never block counts: safe on Base's 200 ms blocks."],
    ['Per-leg caps', 'Bounded exposure. Big gaps converge over consecutive epochs.'],
  ];
  function s6(t) {
    const a = vis(t, 121, 142, 0.6, 0.7); if (a <= 0) return;
    words('Engineered to *fail* *safe.*', W / 2, 150, t, 121.3, { size: 64, alpha: a, accent: C.ok });
    SAFE.forEach(([h, d], i) => {
      const t0 = 122.4 + i * 0.75, k = E.back(P(t, t0, t0 + 0.6)); if (k <= 0) return;
      const col = i % 2 ? C.rx2 : C.ok;
      const x = 300 + (i % 4) * 440, y = 410 + Math.floor(i / 4) * 300;
      const hl = t > 129.5 ? Math.max(0, 1 - Math.abs(((t - 129.5) * 1.3) % 10 - i) * 1.2) : 0;
      ctx.save(); ctx.globalAlpha = a * clamp(k); ctx.translate(x, y); ctx.scale(0.9 + 0.1 * k, 0.9 + 0.1 * k);
      card(0, 0, 400, 250, { stroke: hexA(col, 0.4 + 0.5 * hl), glow: hexA(col, 0.15 + 0.5 * hl) });
      dot(-150, -78, 26, hexA(col, 0.2), 0); ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(-150, -78, 26, 0, 7); ctx.stroke();
      txt(String(i + 1).padStart(2, '0'), -150, -77, { size: 22, weight: 800, fam: M, color: col });
      txt(h, -108, -78, { size: 29, weight: 800, align: 'left' });
      ctx.font = font(22, 500); const lines = wrap(d, 340);
      lines.forEach((ln, j) => txt(ln, -170, -14 + j * 34, { size: 22, weight: 500, color: C.dim, align: 'left' }));
      ctx.restore();
    });
    words('Every callback ends in exactly one ack, so the loop *always* terminates.', W / 2, 990, t, 129.8, { size: 34, weight: 600, alpha: a, accent: C.ok, stagger: 0.04 });
  }

  // ---------- scene 7: craft (142-157) ----------
  const TESTS = ['test_gapTriggersBothLegsAndCloses', 'test_executorRejectsDirectCall', 'test_executorRejectsForeignReactiveContract', 'test_foreignReactiveViaProxyFails', 'test_reactOnlyFromSystem', 'test_spoofedEmitterIgnored', 'test_staleSequenceIgnored', 'test_inFlightSuppressesSecondTrigger', 'test_slippageSkipsLegButLoopCloses', 'test_missingInventoryBacksOffThenRetries', 'test_lostCallbacksExpireAfterTimeout', 'test_resizedLegNeverOvershootsTarget', 'test_latencyThreadedThroughCallback', 'test_cappedLegsChainEpochsUntilClosed', 'test_duplicateEpochSkipped', 'test_seedPricesObserved', 'test_unknownVenueBlocksTriggerUntilSynced', 'test_rebalanceIsProfitableAtMidPrice', 'test_reactiveViewMatchesChainsAfterLoop', 'test_staleViewSkipsAtTargetWithoutCooldown', 'test_ackFromWrongChainIgnored', 'test_smallMoveDoesNotTrigger', 'test_pausedDoesNotTrigger', 'test_subscriptionsRegistered', 'test_setExecutorsTwiceKeepsSubscriptionCount', 'test_invalidConfigRejected', 'test_onlyOwnerAdmin', 'testFuzz_amountToReachPriceHitsTarget', 'testFuzz_anyShockConverges'];
  function s7(t) {
    const a = vis(t, 142, 157, 0.6, 0.7); if (a <= 0) return;
    words('Tested, reproducible, *observable.*', W / 2, 120, t, 142.3, { size: 58, alpha: a, accent: C.rx2 });
    // terminal
    const tk = E.out(P(t, 142.8, 143.5));
    ctx.save(); ctx.globalAlpha = a * tk;
    card(520, 590, 880, 740, { fill: 'rgba(6,9,20,0.95)', stroke: 'rgba(140,160,255,0.3)', r: 16 });
    rr(80, 220, 880, 48, [16, 16, 0, 0]); ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fill();
    [C.bad, C.warn, C.ok].forEach((c, i) => dot(112 + i * 26, 244, 7, c, 0));
    txt('parity-reactive — forge test', 520, 245, { size: 19, fam: M, color: C.dim });
    ctx.restore();
    if (tk > 0) {
      ctx.save(); ctx.beginPath(); ctx.rect(80, 270, 880, 640); ctx.clip();
      const n = Math.floor(clamp((t - 143.6) / 0.19, 0, TESTS.length));
      const lines = [['$ forge test', C.text]].concat(TESTS.slice(0, n).map(s => ['[PASS] ' + s + (s.startsWith('testFuzz') ? ' (runs: 256)' : ''), C.ok]));
      if (t > 149.4) lines.push(['', C.text], ['Suite result: ok. 29 passed; 0 failed', C.ok]);
      const maxL = 16, start = Math.max(0, lines.length - maxL);
      lines.slice(start).forEach(([s, col], i) => {
        const isRes = s.startsWith('Suite');
        if (s.startsWith('[PASS]')) { txt('[PASS]', 110, 310 + i * 36, { size: 21, fam: M, color: C.ok, align: 'left', alpha: a, weight: 700 }); txt(s.slice(7), 200, 310 + i * 36, { size: 21, fam: M, color: '#c9d0e8', align: 'left', alpha: a }); }
        else txt(s, 110, 310 + i * 36, { size: isRes ? 25 : 21, fam: M, color: col, align: 'left', alpha: a, weight: isRes ? 800 : 500, glow: isRes ? 14 : 0 });
      });
      ctx.restore();
    }
    // right column
    const blocks = [
      [144.6, 'One-command local rehearsal', '3 anvil chains + a relay emulating Reactive', 'scripts/local/e2e.ps1'],
      [147.4, 'One-command testnet autopilot', 'fund → deploy (8 stages) → probe → report', 'npm run autopilot'],
      [150.2, 'Live latency dashboard', 'prices, loop timeline, every probe run', 'npm run dashboard'],
    ];
    blocks.forEach(([t0, h, d, cmd], i) => {
      const k = E.out(P(t, t0, t0 + 0.6)); if (k <= 0) return;
      const x = 1420, y = 330 + i * 250 + (1 - k) * 30;
      card(x, y, 800, 210, { alpha: a * k, stroke: hexA([C.base, C.rx, C.uni][i], 0.45) });
      txt(h, x - 360, y - 60, { size: 32, weight: 800, align: 'left', alpha: a * k });
      txt(d, x - 360, y - 16, { size: 23, color: C.dim, align: 'left', alpha: a * k });
      txt('$ ' + cmd, x - 360, y + 30, { size: 21, fam: M, color: C.rx2, align: 'left', alpha: a * k });
      // mini visuals
      if (i === 0) { [0, 1, 2].forEach(j => { const nx = x + 150 + j * 90, ny = y + 62; dot(nx, ny, 14, [C.base, C.rx, C.uni][j], 12, a * k); }); const ph = (t * 0.8) % 1; dot(x + 150 + ph * 180, y + 62, 5, '#fff', 10, a * k); }
      if (i === 1) { ['fund', 'deploy', 'probe', 'report'].forEach((s, j) => { const on = t > t0 + 0.6 + j * 0.45; const cx = x - 300 + j * 170; pill(s, cx, y + 76, on ? C.ok : C.faint, { size: 17, alpha: a * k }); if (j < 3) txt('→', cx + 85, y + 76, { size: 20, color: C.dim, alpha: a * k }); }); }
      if (i === 2) {
        ctx.save(); ctx.globalAlpha = a * k; ctx.lineWidth = 3;
        [[C.base, -1], [C.uni, 1]].forEach(([col, sgn]) => { ctx.strokeStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 10; ctx.beginPath(); for (let j = 0; j <= 60; j++) { const xx = x + 120 + j * 4.2, conv = clamp((j - 22) / 10); const yy = y + 60 + sgn * 26 * (j > 18 ? 1 - conv : j / 18) + Math.sin(j * 0.7 + t * 3) * 2; j ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy); } ctx.stroke(); });
        ctx.restore();
      }
    });
  }

  // ---------- scene 8: outro (157-170) ----------
  function s8(t) {
    const a = vis(t, 157, 170, 0.6, 1.4); if (a <= 0) return;
    ripple(W / 2, 330, 500, P(t, 158.4, 160), C.rx2);
    logo(W / 2, 330, 100, P(t, 157.2, 158.4), a);
    const wk = E.out(P(t, 158.4, 159.3));
    txt('PARITY', W / 2, 540, { size: 112, weight: 800, ls: 36, alpha: a * wk, glow: 26, color: '#fff' });
    words('No bot. No hot key. *Every* *second* *measured.*', W / 2, 650, t, 159.3, { size: 44, weight: 600, alpha: a, accent: C.rx2 });
    const rk = E.out(P(t, 160.8, 161.4));
    card(W / 2, 760, 900, 70, { alpha: a * rk, r: 35, stroke: 'rgba(183,156,255,0.6)' });
    txt('github.com/tharunkumar3691-source/parity-reactive', W / 2, 761, { size: 28, fam: M, color: C.text, alpha: a * rk });
    const ck = P(t, 161.6, 162.4);
    if (ck > 0) {
      ctx.save(); ctx.font = font(22, 700);
      const labs = [['Reactive Lasna', C.rx], ['Base Sepolia', C.base], ['Unichain Sepolia', C.uni]];
      const ws = labs.map(([l]) => ctx.measureText(l).width + 22 * 2.3); const tot = ws.reduce((x, y) => x + y, 0) + 24 * 2; ctx.restore();
      let x = W / 2 - tot / 2; labs.forEach(([l, c], i) => { pill(l, x, 860, c, { size: 22, align: 'left', alpha: a * E.out(clamp(ck * 2 - i * 0.3)) }); x += ws[i] + 24; });
    }
    txt('Reactive Omni Buildathon  ·  Every Second Counts', W / 2, 950, { size: 24, color: C.dim, ls: 2, alpha: a * E.out(P(t, 162.6, 163.4)) });
  }

  function draw(c, t) {
    ctx = c; ctx.save();
    background(t);
    if (t < 14.2) s1(t);
    if (t > 13.9 && t < 30.2) s2(t);
    if (t > 29.9 && t < 40.2) s3(t);
    if (t > 39.9 && t < 86.2) s4(t);
    if (t > 85.9 && t < 121.2) s5(t);
    if (t > 120.9 && t < 142.2) s6(t);
    if (t > 141.9 && t < 157.2) s7(t);
    if (t > 156.9) s8(t);
    vignette();
    // global fade in / out
    const f = Math.min(P(t, 0, 0.6), 1 - P(t, DUR - 1.2, DUR));
    if (f < 1) { ctx.fillStyle = `rgba(0,0,0,${1 - f})`; ctx.fillRect(0, 0, W, H); }
    ctx.restore();
  }

  // audio cue sheet (seconds)
  const CUES = {
    ticks: Array.from({ length: 14 }, (_, i) => i),
    whoosh: [13.8, 25.2, 29.7, 39.8, 85.8, 103.0, 120.8, 141.8, 156.8],
    impact: [32.2, 158.4],
    thud: [8.6, 42.0],
    swoosh: [41.3, 42.6, 56.6, 66.3, 75.4],
    ping: [44.6, 47.2, 58.8, 59.2, 59.9, 67.3, 77.5, 78.4, 104.4, 105.0, 105.6, 111.2]
      .concat(ROWS.map((_, i) => 88.4 + i * 1.7 + 0.9)),
    blip: SAFE.map((_, i) => 122.4 + i * 0.75).concat([17.9, 19.8, 21.7]),
    keys: [[88.6, 101.5], [143.6, 149.3]],
  };
  // YouTube / DoraHacks thumbnail (drawn at 1920x1080, export scaled to 1280x720)
  function thumbnail(c) {
    ctx = c; ctx.save();
    background(3.3);
    // big faint logo rings behind the right side
    ctx.save(); ctx.globalAlpha = 0.16; ctx.lineWidth = 36; [[C.base, -140], [C.uni, 140]].forEach(([col, dx]) => { ctx.strokeStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 30; ctx.beginPath(); ctx.arc(1420 + dx, 540, 330, 0, 7); ctx.stroke(); }); ctx.restore();
    // left: headline
    pill('REACTIVE NETWORK  ·  EVERY SECOND COUNTS', 110, 170, C.rx, { size: 26, align: 'left' });
    txt('Price gap hit?', 110, 300, { size: 92, weight: 800, align: 'left', color: '#ffffff' });
    txt('Corrective trade in', 110, 405, { size: 92, weight: 800, align: 'left', color: '#ffffff' });
    txt('1 SECOND', 104, 560, { size: 190, weight: 900, align: 'left', color: C.ok, glow: 50 });
    txt('Full loop closed in 2 s  ·  No bot  ·  No hot key', 112, 680, { size: 38, weight: 600, align: 'left', color: C.dim });
    // brand
    logo(170, 880, 52, 1, 1);
    txt('PARITY', 290, 882, { size: 78, weight: 800, align: 'left', ls: 18, color: '#ffffff', glow: 18 });
    // right: before / after cards
    const cx = 1470;
    card(cx, 330, 640, 270, { stroke: hexA(C.warn, 0.8), glow: hexA(C.warn, 0.45) });
    txt('BEFORE', cx, 232, { size: 26, weight: 800, color: C.warn, ls: 6 });
    txt('10.35%', cx, 320, { size: 120, weight: 900, fam: M, color: C.warn, glow: 26 });
    txt('Base 2,775  ≠  Unichain 3,063', cx, 412, { size: 30, weight: 700, color: C.text });
    // arrow
    ctx.save(); ctx.strokeStyle = C.rx2; ctx.fillStyle = C.rx2; ctx.lineWidth = 8; ctx.shadowColor = C.rx; ctx.shadowBlur = 24; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(cx, 485); ctx.lineTo(cx, 570); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - 30, 560); ctx.lineTo(cx + 30, 560); ctx.lineTo(cx, 600); ctx.closePath(); ctx.fill(); ctx.restore();
    txt('Reactive callbacks', cx + 50, 530, { size: 26, weight: 700, color: C.rx2, align: 'left' });
    card(cx, 760, 640, 270, { stroke: hexA(C.ok, 0.85), glow: hexA(C.ok, 0.5) });
    txt('AFTER', cx, 662, { size: 26, weight: 800, color: C.ok, ls: 6 });
    txt('0.015%', cx, 750, { size: 120, weight: 900, fam: M, color: C.ok, glow: 26 });
    txt('Base 2,919  =  Unichain 2,919', cx, 842, { size: 30, weight: 700, color: C.text });
    txt('LIVE ON TESTNET  ·  7/7 LOOPS CLOSED', cx, 990, { size: 28, weight: 800, color: C.text, ls: 3 });
    vignette();
    ctx.restore();
  }

  window.PARITY = { W, H, DUR, draw, CUES, thumbnail };
})();
