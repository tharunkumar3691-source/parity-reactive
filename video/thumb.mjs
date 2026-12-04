// node thumb.mjs -> out/thumbnail.png (1280x720) and out/thumbnail-1920.png
import puppeteer from "puppeteer-core";
import { existsSync, writeFileSync, mkdirSync } from "node:fs";
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
mkdirSync("out", { recursive: true });
const b = await puppeteer.launch({ executablePath: exe, headless: true });
try {
  const p = await b.newPage(); await p.goto(new URL("./stage.html", import.meta.url).href);
  const [big, small] = await p.evaluate(async () => {
    await document.fonts.ready;
    const c = document.getElementById("c"); PARITY.thumbnail(c.getContext("2d"));
    const s = document.createElement("canvas"); s.width = 1280; s.height = 720; const sx = s.getContext("2d"); sx.imageSmoothingQuality = "high"; sx.drawImage(c, 0, 0, 1280, 720);
    return [c.toDataURL("image/png"), s.toDataURL("image/png")];
  });
  writeFileSync("out/thumbnail-1920.png", Buffer.from(big.split(",")[1], "base64"));
  writeFileSync("out/thumbnail.png", Buffer.from(small.split(",")[1], "base64"));
  console.log("wrote out/thumbnail.png and out/thumbnail-1920.png");
} finally { b.process()?.kill(); process.exit(0); }
