# DoraHacks "Submit Build" form: paste-ready answers (judge edition)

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
Autonomous cross-chain price-parity keeper: a Reactive contract on Lasna detects divergence between Base Sepolia and Unichain Sepolia and closes it with authenticated callbacks in ~1 second, with no bot, no hot key, and every hop timed on-chain.
```

**GitHub link**
```
https://github.com/tharunkumar3691-source/parity-reactive
```

**Demo video link**
```
https://www.youtube.com/watch?v=2q8eXn2gAs0
```

**Website link (live demo dashboard)**
```
https://tharunkumar3691-source.github.io/parity-reactive/
```

**Tags:** Reactive Network, DeFi, Cross-chain, Arbitrage, Solidity, Base, Unichain

**Description** (markdown)
```markdown
# Parity: event-driven cross-chain price parity on Reactive Network

> **7 / 7 live loops closed on public testnets · 0 expired · 0 skipped · median 1 s swap → corrective callback · median 2 s full Lasna round trip**

**Live demo dashboard:** https://tharunkumar3691-source.github.io/parity-reactive/ (real testnet data: all 7 loops, every transaction linked to the explorers) · **Demo video (2:50):** https://youtu.be/2q8eXn2gAs0

## The problem
When the same asset trades on two L2s, every price divergence is a transient arbitrage window. Today it is closed by off-chain bots: processes that poll RPCs on both chains, keep a hot wallet on each, and race each other on latency. That design is operationally fragile (a process to keep alive), custodially risky (private keys on a server), and non-atomic in its view of the market (each leg is priced from a different, separately-fetched snapshot).

## The solution
Parity moves the *decision* on-chain. A single **Reactive Smart Contract** on **Reactive Lasna** becomes the keeper:

1. **Observe:** it subscribes (`SYSTEM.subscribe`) to the `PriceUpdate` event of a constant-product pool on **Base Sepolia** and on **Unichain Sepolia**, and maintains a deterministic replica of both reserves.
2. **Decide:** when the inter-venue spread exceeds the threshold (100 bps, above the 2 × 30 bps fee round trip), it computes a **closed-form trade size** (`ParityMath.amountToReachPrice`) that drives each pool to the shared mid price, sizing *both legs from one coherent view* of both markets.
3. **Act:** it emits two cross-chain callbacks via `SYSTEM.requestCallbackV_1_0`, one per destination chain.
4. **Execute:** each `ParityExecutor` (an `AbstractCallback`) authenticates the call, **re-sizes the trade against live reserves**, and swaps from its own inventory.
5. **Acknowledge:** each executor emits exactly one `Rebalanced` or `Skipped` event. Lasna subscribes to those too, so **the control loop closes on-chain** (`LegAcked ×2 → LoopClosed`).

The result is a self-contained, bot-free, keyless feedback loop: origin event → reactive computation → dual callbacks → on-chain acknowledgement.

## Why it fits "Every Second Counts"
Latency is not claimed, it is **instrumented into the protocol**:
- Every `PriceUpdate` carries the origin `block.timestamp`, which is propagated through the callback payload.
- Each executor writes `Rebalanced.latency = block.timestamp − originTimestamp`, computed **on the destination chain itself**.
- Lasna emits `LoopClosed.lasnaSeconds`, the end-to-end round trip on Reactive's own clock.
- An off-chain probe adds millisecond wall-clock resolution and records every transaction hash.

**Measured live (6 instrumented loops, 7 closed overall):**
- **1 s median**: swap → corrective callback trade on the *same* chain (single-clock, no skew).
- **2 s median**: Lasna round trip, gap detected → both chains traded → both acknowledgements back.

We deliberately report **single-clock metrics** because testnet chain clocks drift ~1 s apart; naive cross-chain subtraction can even read −1 s. Methodological honesty over flattering numbers.

## Security & robustness invariants
- **Dual-factor callback authentication:** `onlyServiceProvider` (sender = the chain's callback proxy) **and** `onlyCallbackSender` (reactive-VM id in the payload = *our* contract). Either check alone is bypassable; tests prove both attack paths fail.
- **Hardened `react()`:** `onlySystem`, strict emitter + chain-id allow-list, monotonic sequence numbers drop replayed or reordered events, and non-matching logs return silently (no billed reverts).
- **Single epoch in flight:** a mutual-exclusion state machine prevents double-firing while callbacks are in transit.
- **Stale-view protection:** executors recompute size from live reserves, never overshoot the target price, and scale `minOut` proportionally.
- **Liveness guarantee:** slippage, missing inventory, duplicate epochs, or "already at target" yield a `Skipped` ack instead of a revert, so the loop *always* terminates.
- **Back-pressure:** failed epochs trigger a cooldown (no retry storms); lost callbacks expire after a timeout.
- **Timestamp-based timers** (never block counts), per the guidance for Base's 200 ms blocks.
- **Per-leg exposure caps** (`maxIn0` / `maxIn1`); large dislocations converge over consecutive epochs.

## Engineering craft
- **29 Foundry tests including fuzzing**, on a harness that faithfully emulates Reactive Omni (system contract, callback proxy, and the subtle rule that events emitted *before* a subscription are never delivered).
- **One-command local rehearsal** across three anvil chains with a relay standing in for Reactive Network, running the *real* deployment scripts.
- **One-command testnet autopilot**: funding watcher → 8-stage resumable deployment → probes → auto-generated submission report.
- **Zero-dependency live dashboard**: dual-venue price chart, loop timeline, per-run latency table.

## Live deployment (Reactive Lasna + Base Sepolia + Unichain Sepolia)
- ParityReactive (Lasna): `0x98AE98caf7cd8A273F8b6836E8503E45eC1175c1`
- ParityPool (Base & Unichain): `0x3C1d92F084Af1fb42780b7eA1580338Cf54Fe11c`
- ParityExecutor (Base & Unichain): `0x5becDa46FD887c1BB5B0B653918E5752f5054e4c`

Full address list, a fully linked 5-transaction loop, and every measured run: `docs/SUBMISSION.md` in the repository.

## Roadmap
- Point executors at production AMMs (e.g. Uniswap v4 pools): only the executor adapter and subscribed event change.
- Cross-chain inventory rebalancing to counter directional drift.
- N-venue generalisation: one reactive contract keeping a whole set of chains at parity.
```

---

## 2. Track
**Every Second Counts**

---

## 3. Organizer questions

**Deployed contract addresses, and which network (Reactive mainnet or Lasna)?**
```
Network: Reactive Lasna testnet (chain id 5318007), with destination/origin chains Base Sepolia (84532) and Unichain Sepolia (1301).

Reactive layer
• ParityReactive (Lasna): 0x98AE98caf7cd8A273F8b6836E8503E45eC1175c1
  Subscribes to both pools' PriceUpdate and both executors' Rebalanced/Skipped; detects the gap, sizes both legs, requests callbacks via SYSTEM.requestCallbackV_1_0.

Origin + destination layer (CREATE-deterministic, identical address on both L2s)
• ParityPool, Base Sepolia & Unichain Sepolia: 0x3C1d92F084Af1fb42780b7eA1580338Cf54Fe11c
• ParityExecutor (AbstractCallback), Base Sepolia & Unichain Sepolia: 0x5becDa46FD887c1BB5B0B653918E5752f5054e4c
• Demo tokens pETH / pUSD (both L2s): 0x98AE98caf7cd8A273F8b6836E8503E45eC1175c1 / 0x7628Ecd47ec8a060decCF41f4FE0359d9500860B

Callback proxies used: Base Sepolia 0x476F44b11F5C942c58f4c8E3d0300E5710743585, Unichain Sepolia 0x775c9B990ADe401060B78D0e98684eEf8d2466C1.

Explorer-linked list: https://github.com/tharunkumar3691-source/parity-reactive/blob/main/docs/SUBMISSION.md#live-deployment
```

**Transaction hashes showing the full loop, from origin event to callback.**
```
Showcase: epoch 5. A 5 pETH sell on Base Sepolia opened a ~10.35% (1035 bps) inter-venue spread; Reactive closed it on both chains and acknowledged it on-chain. All 5 transactions succeeded (status 1).

1. ORIGIN: shock swap → PriceUpdate (Base Sepolia)
   0x0afba88b05099003b16e83fc36daeffc004465b8ccee72f0b5c717eeacb32cad
2. REACT: Lasna react() → GapDetected + 2× RebalanceRequested (Reactive Lasna)
   0xd4bb6f87bb997fe233418705569509acf2c3d65009b63dc94e36994aa10ce088
3. CALLBACK leg A → Rebalanced, on-chain latency 1 s (Base Sepolia)
   0xcc2b53059c2aa1e0fdd381a4ba3f32340b8dd8a13aa309f3342149b14113d2e0
4. CALLBACK leg B → Rebalanced, on-chain latency 2 s (Unichain Sepolia)
   0x88ad7730c0c82754f63567a9e73a85edc646e947d9fbf8915e95b1fc09943efe
5. CLOSE: Lasna react() on the final ack → LoopClosed(fullyExecuted = true) (Reactive Lasna)
   0xb9f522b75aeceb92bb94af0d6110c353d23d1bbf7194452db34d034860cef437

Post-trade prices: Base 2,919.88 vs Unichain 2,919.45 pUSD/pETH (spread collapsed from ~10% to ~0.015%).
Five further fully-hashed loops (epochs 1, 3, 4, 6, 7; shocks on both venues, both directions) are in docs/SUBMISSION.md.
```

**For Every Second Counts: what full-loop latency did you measure, and how?**
```
RESULTS (6 instrumented live loops; 7/7 closed overall, 0 expired, 0 skipped legs)
• Swap → corrective callback trade on the SAME chain: median 1 s (Base→Base, Unichain→Unichain). Covers origin event → Lasna react() → callback delivery → execution.
• Lasna round trip (GapDetected → both chains traded → both acks back → LoopClosed): median 2 s on Lasna's clock, also emitted on-chain as LoopClosed.lasnaSeconds.
• Executor-recorded on-chain latency: Rebalanced.latency = 1 s on Base and 2 s on Unichain in every run.

METHODOLOGY
1. Protocol-level instrumentation: every PriceUpdate embeds the origin block.timestamp, which travels through the reactive contract into the callback payload, so the destination executor computes latency itself, trustlessly, on-chain.
2. Off-chain probe (scripts/probe.mjs): fires a calibrated shock swap (≈10–14% gap), then polls all three chains every 250 ms, recording each milestone's block number, block timestamp, tx hash and a wall-clock "first seen" time.
3. Single-clock discipline: testnet chain clocks are skewed ~1 s (Lasna lags Base), so cross-chain timestamp subtraction is unreliable (it can read −1 s). We therefore only report intervals measured on ONE chain's clock, which is the scientifically defensible choice.
4. Wall-clock upper bound: the probe sees LoopClosed after a median of ~10 s, but that figure is dominated by public-RPC indexing lag, not protocol latency; we publish it for transparency.

Resolution is bounded at 1 s by block.timestamp granularity, so true values lie within ±1 s of the reported figures.
```

**What was the hardest part of building with Reactive?**
```
The core integration was clean; the difficulty lay in the operational and epistemic edges of an event-driven, multi-chain system:

1. Subscription-time causality. Reactive only delivers events emitted AFTER a subscription exists. Our pools were seeded before the reactive contract was deployed, so it never learned the initial prices and silently ignored the first shock. A local three-chain rehearsal surfaced this; we fixed it with a permissionless ParityPool.sync() and a dedicated deploy stage that re-publishes both prices post-subscription.
2. Honest latency measurement across unsynchronised clocks. Lasna's timestamps trail Base's by ~1 s, producing negative cross-chain intervals. We redesigned the metrics around single-clock measurements plus on-chain self-reported latency.
3. Guaranteeing loop termination. Every callback must end in exactly one ack (Rebalanced or Skipped, never a revert) so the state machine always converges, with cooldowns and timeouts preventing retry storms and deadlocks.
4. Stale state between decision and execution. Lasna's view can be seconds old when a callback lands, so executors re-derive the trade from live reserves and never overshoot the target.
5. Public-RPC constraints: Base Sepolia's 200-block eth_getLogs cap and load-balanced nodes lagging each other required adaptive chunking and retry logic in our indexer and probe.
```

**Was this your first time building with Reactive? Your first smart contract?** _(yours to answer)_

**How did you hear about the buildathon?** _(yours to answer)_

**Looking for teammates:** _(Yes / No, your choice)_

Then tick **I agree to the Terms of Use Agreement and Participant Agreement** → **Submit for Review**.
