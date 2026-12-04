// node audiocheck.mjs -> levels of the final mix (music + voice) inside vs outside narration windows
import puppeteer from "puppeteer-core";
import { existsSync, readFileSync } from "node:fs";
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
const lines = JSON.parse(readFileSync(new URL("./narration.json", import.meta.url), "utf8"));
const b = await puppeteer.launch({ executablePath: exe, headless: true, protocolTimeout: 0 });
try {
  const p = await b.newPage(); await p.goto(new URL("./stage.html", import.meta.url).href);
  const r = await p.evaluate(async (lines) => {
    const sr = 48000; const [L, R] = PARITY_AUDIO.synth(sr, PARITY.DUR, PARITY.CUES);
    const music = Float32Array.from(L); await mixVoice(L, R, sr);
    const rms = (x, a, e) => { let s = 0; for (let i = Math.floor(a * sr); i < Math.floor(e * sr); i++) s += x[i] * x[i]; return Math.sqrt(s / ((e - a) * sr)); };
    let pk = 0; for (let i = 0; i < L.length; i++) pk = Math.max(pk, Math.abs(L[i]));
    return { peak: pk.toFixed(2), clips: lines.slice(0, 6).map(l => `${l.start}s  music-only ${rms(music, l.start + 0.5, l.start + 2.5).toFixed(3)}  final ${rms(L, l.start + 0.5, l.start + 2.5).toFixed(3)}`), gap_30_32: rms(L, 30, 32).toFixed(3) };
  }, lines);
  console.log(r);
} finally { b.process()?.kill(); process.exit(0); }
