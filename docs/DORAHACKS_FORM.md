# DoraHacks "Submit Build" form: paste-ready answers

Deadline: **Dec 5, 2026, 20:00 UTC** (Dec 6, 01:30 IST).
Event page: https://dorahacks.io/hackathon/reactive-omni-buildathon/detail → **Submit Build** → **Create new Build**.

---

## 1. Create new Build (the project page)

**Build name**
```
Parity
```

**One-liner / tagline**
```
Cross-chain price parity in ~1 second: a Reactive contract on Lasna keeps the same market at the same price on Base Sepolia and Unichain Sepolia, with no bot and no hot key, and times every hop on-chain.
```

**GitHub link**
```
https://github.com/tharunkumar3691-source/parity-reactive
```

**Demo video link** _(yours to add: YouTube or Loom, under 3 minutes)_
```
<paste your video URL>
```

**Tags:** Reactive Network, DeFi, Cross-chain, Solidity, Base, Unichain

**Description** (markdown)
```markdown
**Parity** keeps one market (pETH/pUSD) at the same price on **Base Sepolia** and **Unichain Sepolia**, with no off-chain bot.

- A reactive contract on **Reactive Lasna** subscribes to both pools' `PriceUpdate` events.
- When the two prices drift more than 1% apart, it sizes one trade per chain toward the mid price. Both legs are sized from the same view of both pools.
- It requests two callbacks through `SYSTEM.requestCallbackV_1_0`.
- Each `ParityExecutor` checks both the callback proxy and the reactive sender, re-sizes the trade against live reserves, and swaps.
- Each executor then emits `Rebalanced` or `Skipped`. Lasna subscribes to those too, so **the loop closes on-chain** (`LoopClosed`).

**Live results** (7 of 7 loops closed, 0 expired, 0 skipped):
- **1 s** median from a swap to the corrective callback trade on the same chain.
- **2 s** median Lasna round trip: gap detected → both chains traded → both acks back.

**Safety**
- Double callback authentication.
- One epoch in flight at a time.
- Slippage limits and per-leg caps.
- Live re-sizing, so a leg never overshoots the target.
- Skips instead of reverts, then a cooldown, so no retry storms.
- A timeout for lost callbacks.
- Timestamp-based timers, per the guidance for Base's 200 ms blocks.

**Craft**
- 29 Foundry tests, including fuzzing, on a harness that mimics Reactive Omni. Like the real network, it never delivers events from before a subscription.
- A one-command local rehearsal on three anvil chains.
- A one-command testnet autopilot: fund → deploy → probe → report.
- A live latency dashboard.

Contract addresses, a fully linked loop, and every measured run are in `docs/SUBMISSION.md`.
```

---

## 2. Track
**Every Second Counts**

---

## 3. Organizer questions

**Deployed contract addresses, and which network (Reactive mainnet or Lasna)?**
```
Reactive Lasna testnet (chain 5318007) with Base Sepolia (84532) and Unichain Sepolia (1301):

- ParityReactive (Lasna): 0x98AE98caf7cd8A273F8b6836E8503E45eC1175c1
- ParityPool, Base Sepolia: 0x3C1d92F084Af1fb42780b7eA1580338Cf54Fe11c
- ParityExecutor, Base Sepolia: 0x5becDa46FD887c1BB5B0B653918E5752f5054e4c
- ParityPool, Unichain Sepolia: 0x3C1d92F084Af1fb42780b7eA1580338Cf54Fe11c
- ParityExecutor, Unichain Sepolia: 0x5becDa46FD887c1BB5B0B653918E5752f5054e4c
- Demo tokens pETH / pUSD (same address on both L2s): 0x98AE98caf7cd8A273F8b6836E8503E45eC1175c1 / 0x7628Ecd47ec8a060decCF41f4FE0359d9500860B

Explorer links: https://github.com/tharunkumar3691-source/parity-reactive/blob/main/docs/SUBMISSION.md#live-deployment
```

**Transaction hashes showing the full loop, from origin event to callback.**
```
Epoch 5: 5 pETH sold on Base Sepolia opened a ~10% gap. Reactive closed it on both chains.

1. Origin swap → PriceUpdate (Base Sepolia): 0x0afba88b05099003b16e83fc36daeffc004465b8ccee72f0b5c717eeacb32cad
2. Lasna react() → GapDetected + 2× RebalanceRequested (Lasna): 0xd4bb6f87bb997fe233418705569509acf2c3d65009b63dc94e36994aa10ce088
3. Callback → Rebalanced (Base Sepolia): 0xcc2b53059c2aa1e0fdd381a4ba3f32340b8dd8a13aa309f3342149b14113d2e0
4. Callback → Rebalanced (Unichain Sepolia): 0x88ad7730c0c82754f63567a9e73a85edc646e947d9fbf8915e95b1fc09943efe
5. Lasna react() on the last ack → LoopClosed (Lasna): 0xb9f522b75aeceb92bb94af0d6110c353d23d1bbf7194452db34d034860cef437

Linked versions of all of these, plus the other 5 measured loops: docs/SUBMISSION.md in the repo.
```

**For Every Second Counts: what full-loop latency did you measure, and how?**
```
Over 6 measured live loops (7 closed in total, 0 expired, 0 skipped):

- Swap → corrective callback trade on the SAME chain (Base→Base, Unichain→Unichain): median 1 s. This covers origin event → Lasna react() → callback delivered and executed, measured on one chain's block timestamps.
- Lasna round trip, from gap detected → both chains traded → both acks back (LoopClosed): median 2 s, on Lasna's block timestamps. The contract also emits this on-chain as LoopClosed.lasnaSeconds.
- The executors record their own on-chain latency too: Rebalanced.latency = block.timestamp − origin timestamp.

How: every PriceUpdate carries the origin block timestamp, and it travels through the callback payload. scripts/probe.mjs sends a shock swap, then polls all three chains every 250 ms and records each event's block timestamp plus a wall-clock "first seen" time.

We report single-chain clocks because testnet chain clocks drift about 1 s apart (Lasna sits behind Base), so cross-chain differences can even read −1 s. The probe's wall clock over public RPC, a loose upper bound dominated by RPC lag, gives a median of about 10 s to see LoopClosed.
```

**What was the hardest part of building with Reactive?**
```
Mostly the operational edges. Reactive was easy to integrate; the hard parts were:
1. Events emitted before a subscription exists are never delivered. Our pools were seeded before the reactive contract was deployed, so it never learned the starting prices and ignored the first shock. A local rehearsal caught this, and we fixed it with a permissionless ParityPool.sync() plus a deploy stage that re-publishes both prices.
2. Measuring latency honestly across chains whose clocks aren't synchronised. We ended up reporting single-chain-clock metrics.
3. Public testnet RPC limits (Base Sepolia eth_getLogs allows only 200 blocks, and load-balanced nodes lag each other) affected the probe and the dashboard indexer.
4. Making every callback end in exactly one ack (Rebalanced or Skipped, never a revert), so the loop always closes and a failure leads to a cooldown instead of a retry storm.
```

**Was this your first time building with Reactive? Your first smart contract?** _(yours to answer)_

**How did you hear about the buildathon?** _(yours to answer)_

**Looking for teammates:** _(Yes / No, your choice)_

Then tick **I agree to the Terms of Use Agreement and Participant Agreement** → **Submit for Review**.
