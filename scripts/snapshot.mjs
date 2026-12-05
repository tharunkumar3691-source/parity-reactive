#!/usr/bin/env node
// Static snapshot for the hosted demo: starts the dashboard server, waits until it has indexed every chain,
// and saves /api/state to dashboard/state.json. The page falls back to that file when there is no API
// (e.g. on GitHub Pages). Only public on-chain data is read; no key is needed.
//   npm run snapshot
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib/config.mjs";

const PORT = 8799;
const server = spawn(process.execPath, [join(ROOT, "scripts", "serve.mjs")], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ["ignore", "inherit", "inherit"],
});

try {
  let state;
  for (let i = 0; i < 60 && !state; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const res = await fetch(`http://localhost:${PORT}/api/state`);
      const body = await res.json();
      if (!body.error) state = body;
      else console.log("waiting:", body.error);
    } catch {
      /* server still starting */
    }
  }
  if (!state) throw new Error("dashboard server never returned state");
  state.snapshot = true;
  const out = join(ROOT, "dashboard", "state.json");
  writeFileSync(out, JSON.stringify(state));
  const n = Object.values(state.events).reduce((a, e) => a + e.length, 0);
  console.log(`wrote ${out}: ${n} events, ${state.runs.length} probe runs`);
} finally {
  server.kill();
}
