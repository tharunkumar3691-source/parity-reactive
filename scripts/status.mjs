#!/usr/bin/env node
// Prints the live state of a Parity deployment: prices, gap, reactive lock, executor counters and balances.
import { formatEther, parseAbi } from "viem";
import { VENUES, clients, executorAbi, fmt, loadDeployments, poolAbi, reactiveAbi, tokenAbi } from "./lib/config.mjs";

const dep = loadDeployments();
const { lasnaClient, venues } = clients();
const rc = dep.reactive.reactive;
const SYSTEM = "0x8888888888888888888888888888888888888888";
const debtAbi = parseAbi(["function debt(address) view returns (uint256)"]);

const r = (client, address, abi, functionName, args = []) => client.readContract({ address, abi, functionName, args });

const [epoch, inFlight, closed, expired, cooldown, paused, prices, rcBal, rcDebt] = await Promise.all([
  r(lasnaClient, rc, reactiveAbi, "epoch"),
  r(lasnaClient, rc, reactiveAbi, "inFlightEpoch"),
  r(lasnaClient, rc, reactiveAbi, "closedCount"),
  r(lasnaClient, rc, reactiveAbi, "expiredCount"),
  r(lasnaClient, rc, reactiveAbi, "cooldownUntil"),
  r(lasnaClient, rc, reactiveAbi, "paused"),
  r(lasnaClient, rc, reactiveAbi, "prices"),
  lasnaClient.getBalance({ address: rc }),
  r(lasnaClient, SYSTEM, debtAbi, "debt", [rc]).catch(() => null),
]);

console.log(`Reactive (Lasna) ${rc}`);
console.log(`  balance ${formatEther(rcBal)} lREACT, debt ${rcDebt === null ? "?" : formatEther(rcDebt)}`);
console.log(`  epoch ${epoch}, in flight ${inFlight}, closed ${closed}, expired ${expired}, paused ${paused}`);
if (cooldown > BigInt(Math.floor(Date.now() / 1000))) console.log(`  cooling down until ${new Date(Number(cooldown) * 1000).toISOString()}`);
console.log(`  view: A ${fmt(prices[0])}  B ${fmt(prices[1])}  gap ${prices[2]} bps`);

for (const v of Object.values(VENUES)) {
  const { client } = venues[v.key];
  const d = dep[v.key];
  const [price, exec, skip, lat, e0, e1, gas, debt] = await Promise.all([
    r(client, d.pool, poolAbi, "price"),
    r(client, d.executor, executorAbi, "executedCount"),
    r(client, d.executor, executorAbi, "skippedCount"),
    r(client, d.executor, executorAbi, "lastLatency"),
    r(client, d.token0, tokenAbi, "balanceOf", [d.executor]),
    r(client, d.token1, tokenAbi, "balanceOf", [d.executor]),
    client.getBalance({ address: d.executor }),
    r(client, d.callbackProxy, debtAbi, "debt", [d.executor]).catch(() => null),
  ]);
  console.log(`\n${v.label}`);
  console.log(`  pool ${d.pool}  price ${fmt(price)} pUSD/pETH`);
  console.log(`  executor ${d.executor}  executed ${exec}, skipped ${skip}, last latency ${lat}s`);
  console.log(`  inventory ${fmt(e0, 4)} pETH + ${fmt(e1)} pUSD, gas ${formatEther(gas)} ETH, debt ${debt === null ? "?" : formatEther(debt)}`);
}
