#!/usr/bin/env node
// Dashboard server: indexes Parity's on-chain events (Lasna + both venues) in memory and serves them as JSON
// at /api/state, plus the static page in ./dashboard. Reading chains server-side avoids browser CORS limits on
// public RPCs and keeps the page dependency-free.
//   npm run dashboard   ->  http://localhost:8787
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { parseAbi, parseEventLogs } from "viem";
import { DEPLOYMENTS, ROOT, VENUES, clients, executorAbi, lasna, loadDeployments, poolAbi, reactiveAbi, tokenAbi } from "./lib/config.mjs";

const PORT = Number(process.env.PORT || 8787);
// Public testnet RPCs cap eth_getLogs ranges (Base Sepolia: 200 blocks, Unichain Sepolia: 1000). Start at a size
// each chain accepts and halve on any error, so a stricter custom RPC still works. LOG_CHUNK overrides all three.
const CHUNK0 = { lasna: 1000n, A: 200n, B: 1000n };
if (process.env.LOG_CHUNK) for (const k of Object.keys(CHUNK0)) CHUNK0[k] = BigInt(process.env.LOG_CHUNK);
const dep = loadDeployments();
const { lasnaClient, venues } = clients();
const rc = dep.reactive.reactive;
const debtAbi = parseAbi(["function debt(address) view returns (uint256)"]);

// ----- incremental indexer -----
const idx = {
  lasna: { client: lasnaClient, cursor: BigInt(dep.reactive.deployBlock) - 1n, address: rc, abi: reactiveAbi, events: [] },
  A: { client: venues.A.client, cursor: BigInt(dep.A.deployBlock) - 1n, address: dep.A.executor, abi: executorAbi, events: [] },
  B: { client: venues.B.client, cursor: BigInt(dep.B.deployBlock) - 1n, address: dep.B.executor, abi: executorAbi, events: [] },
};
const blockTs = new Map();
async function tsOf(client, key, n) {
  const k = `${key}:${n}`;
  if (!blockTs.has(k)) blockTs.set(k, Number((await client.getBlock({ blockNumber: n })).timestamp));
  return blockTs.get(k);
}

async function sync(key) {
  const s = idx[key];
  s.chunk ??= CHUNK0[key];
  const latest = await s.client.getBlockNumber();
  while (s.cursor < latest) {
    const from = s.cursor + 1n;
    const to = from + s.chunk - 1n < latest ? from + s.chunk - 1n : latest;
    let raw;
    try {
      raw = await s.client.getLogs({ address: s.address, fromBlock: from, toBlock: to });
    } catch (e) {
      if (s.chunk <= 10n) throw e;
      s.chunk /= 2n; // range too large for this RPC (or a transient error): retry the same window smaller
      continue;
    }
    const logs = parseEventLogs({ abi: s.abi, logs: raw });
    for (const l of logs) {
      // Lasna block time matters for GapDetected / LoopClosed; PriceObserved carries its own origin timestamp.
      const needTs = key !== "lasna" || l.eventName !== "PriceObserved";
      s.events.push({
        event: l.eventName,
        block: Number(l.blockNumber),
        tx: l.transactionHash,
        ts: needTs ? await tsOf(s.client, key, l.blockNumber) : null,
        args: Object.fromEntries(Object.entries(l.args).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v])),
      });
    }
    s.cursor = to;
  }
}

let syncing = null;
async function syncAll() {
  if (!syncing) syncing = Promise.all(["lasna", "A", "B"].map(sync)).finally(() => (syncing = null));
  return syncing;
}

async function live() {
  const r = (client, address, abi, functionName, args = []) => client.readContract({ address, abi, functionName, args });
  const [epoch, inFlight, closed, expired, cooldownUntil, paused, bal, debt] = await Promise.all([
    r(lasnaClient, rc, reactiveAbi, "epoch"),
    r(lasnaClient, rc, reactiveAbi, "inFlightEpoch"),
    r(lasnaClient, rc, reactiveAbi, "closedCount"),
    r(lasnaClient, rc, reactiveAbi, "expiredCount"),
    r(lasnaClient, rc, reactiveAbi, "cooldownUntil"),
    r(lasnaClient, rc, reactiveAbi, "paused"),
    lasnaClient.getBalance({ address: rc }),
    r(lasnaClient, "0x8888888888888888888888888888888888888888", debtAbi, "debt", [rc]).catch(() => null),
  ]);
  const out = {
    reactive: { address: rc, epoch, inFlight, closed, expired, cooldownUntil, paused, balance: bal, debt, explorer: `${lasna.blockExplorers.default.url}/address/${rc}` },
    venues: {},
  };
  for (const v of Object.values(VENUES)) {
    const { client } = venues[v.key];
    const d = dep[v.key];
    const [price, r0, r1, executed, skipped, lastLatency, inv0, inv1, gas] = await Promise.all([
      r(client, d.pool, poolAbi, "price"),
      r(client, d.pool, poolAbi, "reserve0"),
      r(client, d.pool, poolAbi, "reserve1"),
      r(client, d.executor, executorAbi, "executedCount"),
      r(client, d.executor, executorAbi, "skippedCount"),
      r(client, d.executor, executorAbi, "lastLatency"),
      r(client, d.token0, tokenAbi, "balanceOf", [d.executor]),
      r(client, d.token1, tokenAbi, "balanceOf", [d.executor]),
      client.getBalance({ address: d.executor }),
    ]);
    out.venues[v.key] = {
      label: v.label, chainId: v.chain.id, explorer: v.explorer, pool: d.pool, executor: d.executor,
      price, reserve0: r0, reserve1: r1, executed, skipped, lastLatency, inventory0: inv0, inventory1: inv1, gas,
    };
  }
  return JSON.parse(JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
}

function runs() {
  const p = join(DEPLOYMENTS, "latency-runs.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : [];
}

// ----- http -----
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
const STATIC = join(ROOT, "dashboard");

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/api/state") {
      await syncAll();
      const body = {
        now: Math.floor(Date.now() / 1000),
        lasnaExplorer: lasna.blockExplorers.default.url,
        live: await live(),
        events: { lasna: idx.lasna.events, A: idx.A.events, B: idx.B.events },
        runs: runs(),
      };
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify(body));
    }
    const rel = normalize(url.pathname === "/" ? "/index.html" : url.pathname).replace(/^([/\\])+/, "");
    const file = join(STATIC, rel);
    if (!file.startsWith(STATIC) || !existsSync(file)) {
      res.writeHead(404);
      return res.end("not found");
    }
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" });
    res.end(readFileSync(file));
  } catch (e) {
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: e.shortMessage || e.message }));
  }
}).listen(PORT, () => console.log(`Parity dashboard on http://localhost:${PORT}  (reactive ${rc})`));
