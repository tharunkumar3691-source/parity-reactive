// node snap.mjs 5 9.5 44 ...  -> out/snap-<t>.jpg
import puppeteer from "puppeteer-core";
import { mkdirSync, writeFileSync } from "node:fs";
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
mkdirSync("out", { recursive: true });
const b = await puppeteer.launch({ executablePath: EDGE, headless: true });
try {
  const p = await b.newPage();
  p.on("pageerror", e => console.error("PAGE ERROR", e.message));
  await p.goto(new URL("./stage.html", import.meta.url).href);
  await p.evaluate(() => document.fonts.ready);
  for (const t of process.argv.slice(2).map(Number)) {
    const url = await p.evaluate(t => { const c = document.getElementById("c"); PARITY.draw(c.getContext("2d"), t); return c.toDataURL("image/jpeg", 0.85); }, t);
    writeFileSync(`out/snap-${t}.jpg`, Buffer.from(url.split(",")[1], "base64"));
    console.log("wrote", t);
  }
} finally { b.process()?.kill(); process.exit(0); }
