// Mixes the narration (window.PARITY_VOICE) over the music in place, ducking the music under speech.
window.mixVoice = async function (L, R, sr) {
  const clips = window.PARITY_VOICE || [];
  if (!clips.length) return;
  const N = L.length;
  const voice = new Float32Array(N);
  for (const c of clips) {
    const bin = Uint8Array.from(atob(c.b64), ch => ch.charCodeAt(0));
    const ctx = new OfflineAudioContext(1, sr, sr); // decodeAudioData resamples to the context rate
    const buf = await ctx.decodeAudioData(bin.buffer);
    const d = buf.getChannelData(0);
    let pk = 0; for (let i = 0; i < d.length; i++) pk = Math.max(pk, Math.abs(d[i]));
    const g = pk > 0 ? 0.95 / pk : 1, i0 = Math.round(c.start * sr);
    // gentle high-pass (remove rumble) while copying
    let prevX = 0, prevY = 0; const a = 0.995;
    for (let i = 0; i < d.length && i0 + i < N; i++) { const x = d[i] * g; const y = a * (prevY + x - prevX); prevX = x; prevY = y; voice[i0 + i] += Math.tanh(2.2 * y) / Math.tanh(2.2); } // soft compression
  }
  // envelope follower -> ducking gain for the music
  const att = Math.exp(-1 / (0.06 * sr)), rel = Math.exp(-1 / (0.5 * sr));
  let env = 0;
  for (let i = 0; i < N; i++) {
    const v = Math.abs(voice[i]); env = v > env ? att * env + (1 - att) * v : rel * env + (1 - rel) * v;
    const duck = Math.min(1, env * 6);              // 0 = silence, 1 = speech present
    const mg = 0.72 * (1 - 0.68 * duck);             // music: 0.72 alone, ~0.23 under the voice
    let l = L[i] * mg + voice[i] * 0.92, r = R[i] * mg + voice[i] * 0.92;
    const lim = x => { const ax = Math.abs(x); return ax < 0.9 ? x : Math.sign(x) * (0.9 + 0.09 * Math.tanh((ax - 0.9) / 0.09)); };
    L[i] = lim(l); R[i] = lim(r);
  }
};
