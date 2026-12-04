// In-browser encoder: renders every frame of PARITY.draw, encodes H.264 + AAC with WebCodecs, muxes MP4.
// Output bytes are streamed to Node through window.__write(base64, position).
window.encodeVideo = async function ({ fps = 30, from = 0, to = PARITY.DUR, bitrate = 10e6 } = {}) {
  const { W, H, draw, CUES } = PARITY;
  const SR = 48000;
  const canvas = document.getElementById('c'); const ctx = canvas.getContext('2d');
  await document.fonts.ready;
  const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const pending = [];
  const muxer = new Mp4Muxer.Muxer({
    target: new Mp4Muxer.StreamTarget({ onData: (data, pos) => pending.push(window.__write(b64(data), pos)), chunked: true, chunkSize: 4 * 1024 * 1024 }),
    video: { codec: 'avc', width: W, height: H, frameRate: fps },
    audio: { codec: 'aac', numberOfChannels: 2, sampleRate: SR },
    fastStart: false,
  });
  let err = null;
  const ve = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: e => (err = e) });
  ve.configure({ codec: 'avc1.640028', width: W, height: H, bitrate, framerate: fps, avc: { format: 'avc' } });
  const ae = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: e => (err = e) });
  ae.configure({ codec: 'mp4a.40.2', sampleRate: SR, numberOfChannels: 2, bitrate: 192000 });

  // audio first (cheap)
  const dur = to - from;
  const [L0, R0] = PARITY_AUDIO.synth(SR, PARITY.DUR, CUES);
  await window.mixVoice(L0, R0, SR);
  const s0 = Math.floor(from * SR), sN = Math.floor(dur * SR);
  const L = L0.subarray(s0, s0 + sN), R = R0.subarray(s0, s0 + sN);
  const FR = 1024;
  for (let i = 0; i < sN; i += FR) {
    const n = Math.min(FR, sN - i); const buf = new Float32Array(n * 2); buf.set(L.subarray(i, i + n), 0); buf.set(R.subarray(i, i + n), n);
    const ad = new AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(i / SR * 1e6), data: buf });
    ae.encode(ad); ad.close();
  }
  await ae.flush();

  const frames = Math.round(dur * fps); const t0 = performance.now();
  for (let f = 0; f < frames; f++) {
    if (err) throw err;
    draw(ctx, from + f / fps);
    const vf = new VideoFrame(canvas, { timestamp: Math.round(f * 1e6 / fps), duration: Math.round(1e6 / fps) });
    ve.encode(vf, { keyFrame: f % (fps * 2) === 0 }); vf.close();
    while (ve.encodeQueueSize > 6) await new Promise(r => setTimeout(r, 1));
    if (f % 300 === 0) console.log(`frame ${f}/${frames}  ${((performance.now() - t0) / 1000).toFixed(0)}s`);
  }
  await ve.flush();
  if (err) throw err;
  muxer.finalize();
  await Promise.all(pending);
  return { frames, seconds: (performance.now() - t0) / 1000 };
};
