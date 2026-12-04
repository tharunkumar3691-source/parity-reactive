#!/usr/bin/env node
// Latency probe: opens a price gap with a "shock" swap on one venue, then times every hop of the reactive loop.
//
//   origin swap (PriceUpdate)  ->  Lasna react (GapDetected)  ->  callbacks on both chains (Rebalanced/Skipped)
//                              ->  Lasna react (LoopClosed)
//
// Two clocks are reported for each hop:
//   * chain time  - block.timestamp of the block holding the event, minus the origin block's timestamp (1s resolution)
//   * wall time   - when this script first saw the event, minus when it saw the origin receipt (ms, includes
//                   polling interval and RPC lag, so it is an upper bound)
//
// Usage: node scripts/probe.mjs [--venue A|B] [--sell eth|usd] [--amount 5] [--timeout 240] [--no-wait]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEther, parseEventLogs } from "viem";
import {
  DEPLOYMENTS, VENUES, clients, executorAbi, fmt, lasna, loadDeployments, poolAbi, reactiveAbi, tokenAbi, wallet,
} from "./lib/config.mjs";

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : dflt;
};
const venueKey = opt("venue", "A").toUpperCase();
const sellEth = opt("sell", "eth").toLowerCase() === "eth";
const amount = parseEther(opt("amount", sellEth ? "5" : "15000"));
const timeoutMs = Number(opt("timeout", "240")) * 1000;
const noWait = args.includes("--no-wait");
const POLL_MS = Number(opt("poll", "250"));

const dep = loadDeployments();
const { lasnaClient, venues } = clients();
const venue = venues[venueKey];
if (!venue) throw new Error(`--venue must be A or B`);
const rc = dep.reactive.reactive;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now();
// Public RPCs are load-balanced: a receipt can come from a node that has the block while the next request
// lands on one that doesn't yet ("Block at number N could not be found"). Retry briefly instead of failing.
async function getBlock(client, blockNumber) {
  for (let i = 0; ; i++) {
    try { return await client.getBlock({ blockNumber }); }
    catch (e) { if (i >= 20) throw e; await sleep(250 * Math.min(i + 1, 4)); }
  }
}

async function prepare() {
  const w = wallet(venue.chain, venue.rpc);
  const me = w.account.address;
  const pool = dep[venueKey].pool;
  const token = sellEth ? dep[venueKey].token0 : dep[venueKey].token1;
  const read = (fn, a = []) => venue.client.readContract({ address: token, abi: tokenAbi, functionName: fn, args: a });
  const send = async (address, abi, functionName, a) => {
    const hash = await w.writeContract({ address, abi, functionName, args: a });
    await venue.client.waitForTransactionReceipt({ hash });
  };
  if ((await read("balanceOf", [me])) < amount) {
    console.log(`  minting ${fmt(amount)} ${sellEth ? "pETH" : "pUSD"} to ${me}`);
    await send(token, tokenAbi, "mint", [me, amount * 10n]);
  }
  if ((await read("allowance", [me, pool])) < amount) {
    console.log("  approving pool");
    await send(token, tokenAbi, "approve", [pool, 2n ** 256n - 1n]);
  }
  return { w, me, pool };
}

async function main() {
  const [pa, pb] = await Promise.all([
    venues.A.client.readContract({ address: dep.A.pool, abi: poolAbi, functionName: "price" }),
    venues.B.client.readContract({ address: dep.B.pool, abi: poolAbi, functionName: "price" }),
  ]);
  console.log(`Prices before: ${VENUES.A.label} ${fmt(pa)} | ${VENUES.B.label} ${fmt(pb)} pUSD/pETH`);

  const { w, me, pool } = await prepare();
  const prevEpoch = await lasnaClient.readContract({ address: rc, abi: reactiveAbi, functionName: "epoch" });
  const [lasnaStart, aStart, bStart] = await Promise.all([
    lasnaClient.getBlockNumber(), venues.A.client.getBlockNumber(), venues.B.client.getBlockNumber(),
  ]);

  console.log(`\nShock: sell ${fmt(amount)} ${sellEth ? "pETH" : "pUSD"} on ${venue.label}`);
  const tSend = now();
  const hash = await w.writeContract({ address: pool, abi: poolAbi, functionName: "swap", args: [sellEth, amount, 0n, me] });
  const receipt = await venue.client.waitForTransactionReceipt({ hash, pollingInterval: 100 });
  const tOrigin = now();
  const originBlock = await getBlock(venue.client, receipt.blockNumber);
  const priceUpdate = parseEventLogs({ abi: poolAbi, logs: receipt.logs, eventName: "PriceUpdate" })[0];
  const originTs = Number(originBlock.timestamp);
  console.log(`  origin tx ${hash} in block ${receipt.blockNumber} (seq ${priceUpdate?.args.seq}), ${tOrigin - tSend} ms to receipt`);
  if (noWait) return;

  const m = {}; // milestones
  const mark = async (key, client, log, extra = {}) => {
    if (m[key]) return;
    const blk = await getBlock(client, log.blockNumber);
    m[key] = { wallMs: now() - tOrigin, blockTs: Number(blk.timestamp), block: Number(log.blockNumber), tx: log.transactionHash, ...extra };
    const t = Number(blk.timestamp) - originTs;
    console.log(`  ✓ ${key.padEnd(22)} +${String(t).padStart(3)}s chain  +${String(m[key].wallMs).padStart(6)}ms seen  ${log.transactionHash}`);
  };

  let epoch = null;
  console.log(`\nWaiting for the reactive loop (epoch > ${prevEpoch})...`);
  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    const rcLogs = await lasnaClient.getLogs({ address: rc, fromBlock: lasnaStart, toBlock: "latest" })
      .then((logs) => parseEventLogs({ abi: reactiveAbi, logs })).catch(() => []);
    for (const l of rcLogs) {
      if (l.eventName === "GapDetected" && l.args.epoch > prevEpoch && epoch === null) {
        epoch = l.args.epoch;
        await mark("lasna: GapDetected", lasnaClient, l, { epoch: Number(epoch), gapBps: Number(l.args.gapBps) });
      }
      if (epoch !== null && l.args.epoch === epoch) {
        if (l.eventName === "LoopClosed") await mark("lasna: LoopClosed", lasnaClient, l, { fullyExecuted: l.args.fullyExecuted });
        if (l.eventName === "EpochExpired") await mark("lasna: EpochExpired", lasnaClient, l);
      }
    }
    if (epoch !== null) {
      for (const [v, from] of [[venues.A, aStart], [venues.B, bStart]]) {
        const logs = await v.client.getLogs({ address: dep[v.key].executor, fromBlock: from, toBlock: "latest" })
          .then((x) => parseEventLogs({ abi: executorAbi, logs: x })).catch(() => []);
        for (const l of logs) {
          if (l.args.epoch !== epoch) continue;
          await mark(`${v.key === "A" ? "base" : "unichain"}: ${l.eventName}`, v.client, l, {
            onChainLatency: Number(l.args.latency), ...(l.eventName === "Skipped" ? { reason: Number(l.args.reason) } : {}),
          });
        }
      }
    }
    if (m["lasna: LoopClosed"] || m["lasna: EpochExpired"]) break;
    await sleep(POLL_MS);
  }

  const done = m["lasna: LoopClosed"];
  if (!done) console.log(epoch === null ? "\n✗ No GapDetected seen (gap below threshold? reactive contract unfunded?)" : "\n✗ Loop did not close before the timeout");

  const legs = Object.entries(m).filter(([k]) => k.startsWith("base") || k.startsWith("unichain"));
  const summary = {
    at: new Date(tOrigin).toISOString(),
    venue: venue.label,
    shock: { sell: sellEth ? "pETH" : "pUSD", amount: fmt(amount, 4), tx: hash, block: Number(receipt.blockNumber), timestamp: originTs, msToReceipt: tOrigin - tSend },
    epoch: epoch === null ? null : Number(epoch),
    milestones: m,
    chainSeconds: {
      toReact: m["lasna: GapDetected"] ? m["lasna: GapDetected"].blockTs - originTs : null,
      toLastCallback: legs.length ? Math.max(...legs.map(([, x]) => x.blockTs)) - originTs : null,
      toLoopClosed: done ? done.blockTs - originTs : null,
    },
    wallMs: {
      toReact: m["lasna: GapDetected"]?.wallMs ?? null,
      toLastCallback: legs.length ? Math.max(...legs.map(([, x]) => x.wallMs)) : null,
      toLoopClosed: done?.wallMs ?? null,
    },
  };

  const [pa2, pb2] = await Promise.all([
    venues.A.client.readContract({ address: dep.A.pool, abi: poolAbi, functionName: "price" }),
    venues.B.client.readContract({ address: dep.B.pool, abi: poolAbi, functionName: "price" }),
  ]);
  summary.pricesAfter = { A: fmt(pa2), B: fmt(pb2) };
  console.log(`\nPrices after:  ${VENUES.A.label} ${fmt(pa2)} | ${VENUES.B.label} ${fmt(pb2)}`);
  console.log(`Chain-time:  react +${summary.chainSeconds.toReact}s, callbacks +${summary.chainSeconds.toLastCallback}s, loop closed +${summary.chainSeconds.toLoopClosed}s`);
  console.log(`Wall-clock:  react +${summary.wallMs.toReact}ms, callbacks +${summary.wallMs.toLastCallback}ms, loop closed +${summary.wallMs.toLoopClosed}ms`);

  const out = join(DEPLOYMENTS, "latency-runs.json");
  const runs = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : [];
  runs.push(summary);
  writeFileSync(out, JSON.stringify(runs, null, 2));
  console.log(`\nSaved to ${out} (${runs.length} runs). Explorer: ${lasna.blockExplorers.default.url}/address/${rc}`);
  if (!done) process.exitCode = 2;
}

main().catch((e) => {
  console.error(e.shortMessage || e.message || e);
  process.exit(1);
});
