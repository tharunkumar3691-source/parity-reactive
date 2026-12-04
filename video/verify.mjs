// node verify.mjs out/file.mp4 -> metadata + decoded check via a <video> element
import puppeteer from "puppeteer-core";
import { existsSync } from "node:fs";
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
const b = await puppeteer.launch({ executablePath: exe, headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
try {
  const p = await b.newPage();
  await p.goto(new URL("./stage.html", import.meta.url).href);
  const r = await p.evaluate(async (src) => {
    const v = document.createElement("video"); v.src = src; v.muted = false; document.body.appendChild(v);
    await new Promise((ok, no) => { v.onloadedmetadata = ok; v.onerror = () => no(new Error("video error " + v.error?.code)); });
    v.currentTime = Math.min(3, v.duration / 2); await new Promise(ok => (v.onseeked = ok));
    await v.play().catch(() => {}); await new Promise(r => setTimeout(r, 1500)); v.pause();
    return { duration: v.duration, w: v.videoWidth, h: v.videoHeight, audioBytes: v.webkitAudioDecodedByteCount, videoBytes: v.webkitVideoDecodedByteCount, frames: v.getVideoPlaybackQuality?.().totalVideoFrames };
  }, new URL("./" + process.argv[2], import.meta.url).href);
  console.log(r);
} finally { b.process()?.kill(); process.exit(0); }
