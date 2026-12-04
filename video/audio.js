// Procedural soundtrack for the Parity demo: ambient pad score + sound design synced to PARITY.CUES.
(function () {
  function synth(sr, dur, cues) {
    const N = Math.ceil(sr * dur);
    const L = new Float32Array(N), R = new Float32Array(N);
    const fxL = new Float32Array(N), fxR = new Float32Array(N); // send bus -> delay
    let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 * 2 - 1; };
    const TAU = Math.PI * 2;
    const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
    const add = (buf, i, v) => { if (i >= 0 && i < N) buf[i] += v; };
    const P = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a)));

    // ---- intensity curve per section (0..1)
    const sect = t => {
      if (t < 14) return 0.35; if (t < 30) return 0.5; if (t < 40) return 0.75;
      if (t < 86) return 1.0; if (t < 121) return 0.8; if (t < 142) return 0.85; if (t < 157) return 0.95; return 0.7;
    };
    const smooth = new Float32Array(Math.ceil(dur * 100) + 2);
    { let v = 0.35; for (let i = 0; i < smooth.length; i++) { v += (sect(i / 100) - v) * 0.02; smooth[i] = v; } }
    const inten = t => smooth[Math.min(smooth.length - 1, Math.floor(t * 100))];

    // ---- pad: Am - F - C - G, 5 s per chord
    const chords = [[57, 60, 64, 69], [53, 57, 60, 65], [48, 55, 60, 64], [55, 59, 62, 67]];
    const CH = 5;
    for (let ci = 0; ci * CH < dur + CH; ci++) {
      const notes = chords[ci % 4]; const t0 = ci * CH - 1.5, t1 = t0 + CH + 3;
      for (const [ni, m] of notes.entries()) {
        for (const det of [-0.0016, 0, 0.0017]) {
          const f = mtof(m) * (1 + det); const pan = 0.5 + det * 180 + (ni - 1.5) * 0.08;
          const i0 = Math.max(0, Math.floor(t0 * sr)), i1 = Math.min(N, Math.floor(t1 * sr));
          // quadrature oscillator (rotation) instead of per-sample Math.sin
          const cr = Math.cos(TAU * f / sr), sr_ = Math.sin(TAU * f / sr);
          let s = 0, c = 1, g = 0;
          for (let i = i0; i < i1; i++) {
            if ((i - i0) % 64 === 0) {
              const t = i / sr; const e = Math.min(P(t, t0, t0 + 1.5), 1 - P(t, t1 - 1.5, t1));
              g = e * 0.018 * (0.6 + 0.4 * inten(t)) * (0.85 + 0.15 * Math.sin(t * 0.7 + ni));
              const m = 1 / Math.sqrt(s * s + c * c); s *= m; c *= m;
            }
            const v = (s + 0.56 * s * c + 0.1 * s * (3 - 4 * s * s)) * g;
            L[i] += v * (1 - pan); R[i] += v * pan;
            const ns = s * cr + c * sr_; c = c * cr - s * sr_; s = ns;
          }
        }
      }
    }

    // ---- rhythm section from 30 s, 96 bpm
    const beat = 60 / 96;
    for (let b = 0; b * beat < dur; b++) {
      const t = b * beat; const ci = Math.floor((t + 1.5) / CH) % 4; const root = chords[ci][0] - 24;
      const inLoop = (t >= 40 && t < 86) || (t >= 121 && t < 157);
      const soft = t >= 86 && t < 121;
      // bass pluck
      if (t >= 30 && t < 166) {
        const f = mtof(root); const len = beat * 0.95; const i0 = Math.floor(t * sr), n = Math.floor(len * sr);
        const g = (inLoop ? 0.11 : soft ? 0.06 : 0.08);
        for (let j = 0; j < n; j++) { const tt = j / sr; const e = Math.exp(-tt * 5) * Math.min(1, tt * 200); const v = (Math.sin(TAU * f * tt) + 0.35 * Math.sin(TAU * 2 * f * tt)) * e * g; add(L, i0 + j, v); add(R, i0 + j, v); }
      }
      // kick
      if (inLoop || (t >= 157 && t < 162)) {
        const i0 = Math.floor(t * sr), n = Math.floor(0.35 * sr); let ph = 0;
        for (let j = 0; j < n; j++) { const tt = j / sr; const f = 45 + 80 * Math.exp(-tt * 30); ph += TAU * f / sr; const v = Math.sin(ph) * Math.exp(-tt * 9) * 0.22; add(L, i0 + j, v); add(R, i0 + j, v); }
      }
      // hats (8ths)
      if (t >= 40 && t < 157) {
        for (const off of [0, 0.5]) {
          const i0 = Math.floor((t + off * beat) * sr), n = Math.floor(0.05 * sr); let prev = 0;
          const g = (off ? 0.035 : 0.02) * (soft ? 0.6 : 1);
          for (let j = 0; j < n; j++) { const x = rnd(); const hp = x - prev; prev = x; const v = hp * Math.exp(-j / sr * 70) * g; add(L, i0 + j, v * 0.8); add(R, i0 + j, v); }
        }
      }
      // arpeggio 16ths in the loop + craft sections
      if (inLoop) {
        const notes = chords[ci];
        for (let s = 0; s < 4; s++) {
          const m = notes[(b * 4 + s) % 4] + 12; const f = mtof(m); const i0 = Math.floor((t + s * beat / 4) * sr), n = Math.floor(0.28 * sr);
          const pan = 0.5 + 0.35 * Math.sin((b * 4 + s) * 0.9);
          for (let j = 0; j < n; j++) { const tt = j / sr; const e = Math.exp(-tt * 14) * Math.min(1, tt * 400); const v = (Math.sin(TAU * f * tt) + 0.2 * Math.sin(TAU * 3 * f * tt)) * e * 0.022; add(L, i0 + j, v * (1 - pan) * 2); add(R, i0 + j, v * pan * 2); add(fxL, i0 + j, v * 0.6); add(fxR, i0 + j, v * 0.6); }
        }
      }
    }

    // ---- sound design
    const tick = t => { const i0 = Math.floor(t * sr), n = Math.floor(0.03 * sr); for (let j = 0; j < n; j++) { const tt = j / sr; const v = (Math.sin(TAU * 2400 * tt) * 0.6 + rnd() * 0.4) * Math.exp(-tt * 260) * 0.16; add(L, i0 + j, v); add(R, i0 + j, v); add(fxL, i0 + j, v * 0.5); add(fxR, i0 + j, v * 0.5); } };
    const whoosh = (t, len = 1.1, g = 0.12) => {
      const i0 = Math.floor((t - len * 0.6) * sr), n = Math.floor(len * sr); let lp = 0, lp2 = 0;
      for (let j = 0; j < n; j++) { const k = j / n; const cut = 0.01 + 0.25 * Math.sin(Math.PI * k) ** 2; const x = rnd(); lp += (x - lp) * cut; lp2 += (lp - lp2) * cut; const e = Math.sin(Math.PI * k) ** 2; const v = lp2 * e * g * 3; add(L, i0 + j, v * (1 - k)); add(R, i0 + j, v * k); add(fxL, i0 + j, v * 0.3); add(fxR, i0 + j, v * 0.3); }
    };
    const impact = t => {
      const i0 = Math.floor(t * sr), n = Math.floor(2.2 * sr); let ph = 0, lp = 0;
      for (let j = 0; j < n; j++) { const tt = j / sr; const f = 32 + 70 * Math.exp(-tt * 6); ph += TAU * f / sr; lp += (rnd() - lp) * 0.05; const v = (Math.sin(ph) * 0.5 * Math.exp(-tt * 2.2) + lp * 0.6 * Math.exp(-tt * 5)) * 0.5; add(L, i0 + j, v); add(R, i0 + j, v); add(fxL, i0 + j, v * 0.4); add(fxR, i0 + j, v * 0.4); }
      // shimmer chord
      for (const m of [69, 76, 81, 88]) { const f = mtof(m); for (let j = 0; j < 2.5 * sr; j++) { const tt = j / sr; const v = Math.sin(TAU * f * tt) * Math.exp(-tt * 1.6) * Math.min(1, tt * 50) * 0.02; add(L, i0 + j, v); add(R, i0 + j, v); add(fxL, i0 + j, v); add(fxR, i0 + j, v); } }
    };
    const thud = t => { const i0 = Math.floor(t * sr), n = Math.floor(0.8 * sr); let ph = 0; for (let j = 0; j < n; j++) { const tt = j / sr; const f = 40 + 120 * Math.exp(-tt * 18); ph += TAU * f / sr; const v = Math.tanh(Math.sin(ph) * 2.5) * Math.exp(-tt * 5) * 0.28 + rnd() * Math.exp(-tt * 30) * 0.08; add(L, i0 + j, v); add(R, i0 + j, v); } };
    const ping = (t, i) => { const f = [1568, 1760, 2093, 1976][i % 4]; const i0 = Math.floor(t * sr), n = Math.floor(0.7 * sr); const pan = 0.35 + 0.3 * ((i * 7) % 3) / 2; for (let j = 0; j < n; j++) { const tt = j / sr; const v = (Math.sin(TAU * f * tt) + 0.3 * Math.sin(TAU * f * 2.01 * tt)) * Math.exp(-tt * 9) * Math.min(1, tt * 800) * 0.05; add(L, i0 + j, v * (1 - pan) * 2); add(R, i0 + j, v * pan * 2); add(fxL, i0 + j, v); add(fxR, i0 + j, v); } };
    const blip = (t, i) => { const f = 880 * Math.pow(2, (i % 5) * 2 / 12); const i0 = Math.floor(t * sr), n = Math.floor(0.18 * sr); for (let j = 0; j < n; j++) { const tt = j / sr; const v = Math.sin(TAU * f * tt) * Math.exp(-tt * 22) * 0.05; add(L, i0 + j, v); add(R, i0 + j, v); add(fxL, i0 + j, v * 0.7); add(fxR, i0 + j, v * 0.7); } };
    const swoosh = t => whoosh(t + 0.35, 0.6, 0.05);
    const keys = (a, b) => { let k = 0; for (let t = a; t < b; t += 0.045 + ((k * 37) % 7) * 0.012, k++) { const i0 = Math.floor(t * sr), n = Math.floor(0.012 * sr); for (let j = 0; j < n; j++) { const v = rnd() * Math.exp(-j / sr * 500) * 0.05; add(L, i0 + j, v); add(R, i0 + j, v * 0.8); } } };

    cues.ticks.forEach(tick);
    cues.whoosh.forEach(t => whoosh(t));
    cues.impact.forEach(impact);
    cues.thud.forEach(thud);
    cues.swoosh.forEach(swoosh);
    cues.ping.forEach(ping);
    cues.blip.forEach(blip);
    cues.keys.forEach(([a, b]) => keys(a, b));

    // ---- stereo ping-pong delay on the send bus
    const d = Math.floor(sr * beat * 0.75); const fb = 0.38;
    for (let i = d; i < N; i++) { fxL[i] += fxR[i - d] * fb; fxR[i] += fxL[i - d] * fb; }
    // ---- master: mix, gentle glue, fades, soft clip
    for (let i = 0; i < N; i++) {
      const t = i / sr; const fade = Math.min(1, t / 0.8, (dur - t) / 3.0);
      L[i] = Math.tanh((L[i] + fxL[i] * 0.35) * 1.6) * 0.82 * Math.max(0, fade);
      R[i] = Math.tanh((R[i] + fxR[i] * 0.35) * 1.6) * 0.82 * Math.max(0, fade);
    }
    // ---- normalise to -1 dBFS peak
    let pk = 0; for (let i = 0; i < N; i++) { const a = Math.abs(L[i]), b = Math.abs(R[i]); if (a > pk) pk = a; if (b > pk) pk = b; }
    const gn = pk > 0 ? 0.89 / pk : 1; for (let i = 0; i < N; i++) { L[i] *= gn; R[i] *= gn; }
    return [L, R];
  }
  window.PARITY_AUDIO = { synth };
})();
