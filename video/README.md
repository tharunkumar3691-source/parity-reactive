# Parity demo video (2:50)

A fully code-generated motion-graphics video: every frame is drawn on a canvas by [`scenes.js`](scenes.js), and the soundtrack is synthesised by [`audio.js`](audio.js). There are no slides and no screen recordings. Headless Chrome/Edge then encodes it with WebCodecs into an H.264 + AAC MP4, so ffmpeg isn't needed.

| Time | Scene |
|---|---|
| 0:00 | **Hook**: a ticking clock, and two prices diverging by 10.35% |
| 0:14 | **Problem**: off-chain bots, hot keys, split snapshots |
| 0:30 | **Title**: the Parity logo reveal |
| 0:40 | **The loop**, animated hop by hop: PriceUpdate → react() → 2 authenticated callbacks → trades → acks → LoopClosed |
| 1:26 | **Live proof**: the 5 real transaction hashes of epoch 5, then the measured 1 s / 2 s / 7-of-7 results and the spread collapsing from ~1,000 bps to ~1.5 bps |
| 2:01 | **Safety**: 8 invariants |
| 2:22 | **Craft**: 29 passing tests, local rehearsal, autopilot, dashboard |
| 2:37 | **Outro**: repository and chains |

Every number and hash shown comes from the live testnet runs in `deployments/latency-runs.json` and `docs/SUBMISSION.md`.

## Narration

The voice-over is spoken by **Microsoft Ravi**, the built-in Windows English (India) male voice. Each line is timed to its scene in [`narration.json`](narration.json). [`voice.ps1`](voice.ps1) synthesises each line and speeds it up only as much as it needs to fit its scene. [`voice-mix.js`](voice-mix.js) lays the voice over the music and lowers the music automatically while he speaks.

## Build

```powershell
cd video
npm install
powershell -ExecutionPolicy Bypass -File voice.ps1   # voice/NN.wav (Indian English male narration)
node build-voice.mjs                                 # packs the clips into voice-data.js
node render.mjs            # -> out/parity-demo.mp4 (1920x1080, 30 fps, H.264 + AAC)
node render.mjs 40 86 loop.mp4   # render only a time range
node snap.mjs 12 60 95     # still frames -> out/snap-<t>.jpg
node verify.mjs out/parity-demo.mp4
```

To scrub through the animation with sound, open `preview.html` in Chrome or Edge.
