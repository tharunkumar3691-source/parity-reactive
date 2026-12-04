// node render.mjs [from] [to] [out]  -> renders the demo to out/parity-demo.mp4 (H.264 + AAC) via headless Edge/Chrome.
import puppeteer from "puppeteer-core";
import { mkdirSync, openSync, writeSync, closeSync, existsSync, statSync } from "node:fs";

const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
];
const executablePath = process.env.BROWSER || BROWSERS.find(existsSync);
const [from = "0", to, outName = "parity-demo.mp4"] = process.argv.slice(2);
mkdirSync("out", { recursive: true });
const outPath = `out/${outName}`;
const fd = openSync(outPath, "w");

const browser = await puppeteer.launch({ executablePath, headless: true, protocolTimeout: 0, args: ["--disable-background-timer-throttling", "--disable-renderer-backgrounding"] });
let code = 0;
try {
  const page = await browser.newPage();
  page.on("console", m => console.log("[page]", m.text()));
  page.on("pageerror", e => console.error("[page error]", e.message));
  await page.exposeFunction("__write", (b64, pos) => { const buf = Buffer.from(b64, "base64"); writeSync(fd, buf, 0, buf.length, pos); });
  await page.goto(new URL("./stage.html", import.meta.url).href);
  const res = await page.evaluate((from, to) => window.encodeVideo({ from, to: to ?? PARITY.DUR }), Number(from), to ? Number(to) : null);
  console.log(`done: ${res.frames} frames in ${res.seconds.toFixed(0)} s`);
} catch (e) { console.error(e); code = 1; }
finally { closeSync(fd); browser.process()?.kill(); }
if (!code) console.log(`wrote ${outPath} (${(statSync(outPath).size / 1e6).toFixed(1)} MB)`);
process.exit(code);
