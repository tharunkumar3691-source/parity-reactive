// Packs voice/NN.wav + narration.json start times into voice-data.js (loaded by stage.html / preview.html).
import { readFileSync, writeFileSync } from "node:fs";
const lines = JSON.parse(readFileSync(new URL("./narration.json", import.meta.url), "utf8"));
const clips = lines.map((l, i) => ({ start: l.start, b64: readFileSync(new URL(`./voice/${String(i).padStart(2, "0")}.wav`, import.meta.url)).toString("base64") }));
writeFileSync(new URL("./voice-data.js", import.meta.url), "window.PARITY_VOICE = " + JSON.stringify(clips) + ";\n");
console.log(`voice-data.js: ${clips.length} clips`);
