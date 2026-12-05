# Parity: cross-chain price parity with Reactive contracts

**Reactive Omni Buildathon · Track: _Every Second Counts_**

**Live demo dashboard:** https://tharunkumar3691-source.github.io/parity-reactive/ (a snapshot of the real testnet data: all 7 loops, with explorer links for every transaction) · **Demo video:** https://youtu.be/2q8eXn2gAs0

Parity keeps one market (pETH/pUSD) at the same price on **Base Sepolia** and **Unichain Sepolia**. You don't need to run a bot.

- **Watch:** a reactive contract on **Reactive Lasna** subscribes to both pools.
- **Fire:** when their prices drift more than 1% apart, it asks for one callback on each chain.
- **Trade:** each local executor trades its pool toward the shared mid price: it buys on the cheap side and sells on the rich side.
- **Close:** both executors report back, and Lasna sees those reports, which closes the loop on-chain.

Every hop is timestamped, so the time from the origin event to the callback is **measured, not claimed**.

**Live on testnet:** 7 of 7 rebalance loops closed, with 0 expired and 0 skipped legs. The median from a swap to the corrective callback trade on the same chain is **1 s**. The median Lasna round trip (gap detected → both chains traded → both acks back) is **2 s**. Contract addresses, a fully linked loop, and every run are in [docs/SUBMISSION.md](docs/SUBMISSION.md#live-deployment).

```
 Base Sepolia                      Reactive Lasna                       Unichain Sepolia
 ┌──────────────┐  PriceUpdate   ┌──────────────────────┐  PriceUpdate  ┌──────────────┐
 │ ParityPool A │ ─────────────▶ │                      │ ◀──────────── │ ParityPool B │
 └──────────────┘                │   ParityReactive     │               └──────────────┘
        ▲                        │  • tracks both prices│                      ▲
        │ swap                   │  • gap ≥ threshold?  │                      │ swap
 ┌──────┴─────────┐  callback    │  • sizes both legs   │   callback   ┌───────┴────────┐
 │ ParityExecutor │ ◀─────────── │  • one epoch in      │ ───────────▶ │ ParityExecutor │
 │       A        │              │    flight at a time  │              │       B        │
 └──────┬─────────┘              └──────────────────────┘              └───────┬────────┘
        │ Rebalanced / Skipped  (ack)   ▲               ▲   (ack)  Rebalanced / Skipped │
        └───────────────────────────────┘               └──────────────────────────────┘
```

## Why it fits "Every Second Counts"

When the same asset trades on two L2s, any price gap between them is an arbitrage window, and it doesn't stay open long. Usually someone runs a bot that polls RPCs on both chains, plus a hot wallet on each.

Here, the decision runs in a Reactive contract instead, and the trades arrive as authenticated callbacks:
- There is no off-chain process to keep alive.
- No hot key sits in a server.
- Both legs are sized from the same view of both pools.

The thing to measure is how long the whole loop takes, and Parity records that on-chain:

| Hop | Where it's recorded |
|---|---|
| 0. Origin swap moves pool A | `PriceUpdate(seq, reserves, block.timestamp)` on Base or Unichain |
| 1. Lasna reacts and sizes both legs | `GapDetected(epoch, …, triggerTimestamp)` + 2× `RebalanceRequested` |
| 2. Callbacks execute on both chains | `Rebalanced(epoch, …, triggerTimestamp, latency)`: `latency = block.timestamp − origin timestamp`, computed **on the destination chain** |
| 3. Lasna sees both acks | `LegAcked` ×2 → `LoopClosed(epoch, lasnaSeconds, fullyExecuted)` |

`npm run probe` adds a wall-clock measurement on top, in milliseconds. It sends a shock swap, polls every chain at 250 ms, and logs when it first sees each hop. It also records every transaction hash.

## Contracts

| Contract | Chain | Role |
|---|---|---|
| [`ParityReactive`](src/reactive/ParityReactive.sol) | Reactive Lasna | Subscribes to both pools' `PriceUpdate` and both executors' `Rebalanced`/`Skipped`. Detects the gap, sizes each leg, and requests callbacks through `SYSTEM.requestCallbackV_1_0`. |
| [`ParityExecutor`](src/destination/ParityExecutor.sol) | Base Sepolia, Unichain Sepolia | `AbstractCallback`. Holds inventory and swaps on its local pool when a callback arrives. Every callback ends in exactly one `Rebalanced` or `Skipped` event, and none ever reverts on business logic. |
| [`ParityPool`](src/origin/ParityPool.sol) | Base Sepolia, Unichain Sepolia | Minimal x·y=k AMM with a 0.3% fee. Emits `PriceUpdate` with a sequence number and the origin timestamp. |
| [`ParityMath`](src/lib/ParityMath.sol) | everywhere | `amountToReachPrice` (closed-form input that moves a constant-product pool to a target price), plus the gap and output math. |
| [`DemoToken`](src/tokens/DemoToken.sol) | Base Sepolia, Unichain Sepolia | pETH and pUSD demo tokens. |

Built on [`reactive-lib-omni`](https://github.com/Reactive-Network/reactive-lib-omni): `AbstractReactive`, `AbstractCallback`, and `SYSTEM.subscribe` / `requestCallbackV_1_0`.

### Safety design

- **Callbacks are checked twice.** `onlyServiceProvider` checks that `msg.sender` is the chain's callback proxy. `onlyCallbackSender(rc)` checks that the address the network wrote into the payload is *our* reactive contract. Either check alone can be bypassed: tests cover a direct call and a foreign reactive contract coming through the proxy.
- **`react()` uses `onlySystem`** and trusts nothing from the log record. The emitter and chain id must match a known pool or executor, and out-of-order or duplicate `PriceUpdate` sequence numbers are dropped. Logs that don't match return quietly instead of reverting, so they aren't billed as failures.
- **One epoch in flight.** A new rebalance can't start until both legs are acknowledged on-chain, so there's no double-firing while callbacks are in transit.
- **Every trade is re-sized against live reserves.** Lasna sizes each leg from its own view of the pool, and that view can be a few seconds old when the callback lands. The executor recomputes the trade from the pool's current reserves. It never trades more than requested, never pushes the price past the target, and scales `minOut` down to match.
- **The loop always closes.** Slippage (`minOut`), missing inventory, duplicate epochs, and "pool already at target" all produce a `Skipped` acknowledgement instead of a revert. "Already at target" means someone else closed the gap first; that's treated as a clean result, so it doesn't start a cooldown.
- **No retry storms.** An epoch with a skipped leg starts a cooldown. An epoch whose callbacks never land expires after `timeout`.
- **Timers use timestamps, never block counts**, following the Base Sepolia 200 ms-block guidance.
- **Every leg has a cap** (`maxIn0` / `maxIn1`). A larger gap is closed over several consecutive epochs.

## Quickstart

Prerequisites: [Foundry](https://book.getfoundry.sh/) ≥ 1.5 and Node ≥ 20.

```powershell
npm install
forge test            # 29 tests incl. fuzzing: full loop, auth, slippage, stale views, inventory, timeout, duplicates
```

### Rehearse locally (no testnet funds)

This starts three anvil chains, one per chain id, and places the Omni system contract and callback proxy mocks at their real addresses. It then runs the **real** deploy script, starts a local relay that stands in for Reactive Network, and runs two probes.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\local\e2e.ps1
```

Add `-KeepRunning` to keep the chains and relay up afterwards, so you can open the dashboard against them. In a second terminal, run `$env:ENV_FILE='.env.local'; $env:DEPLOYMENTS_DIR='deployments-local'; npm run dashboard`. Press Ctrl+C in the first terminal to shut everything down.

### Deploy to testnet

1. Create a **testnet-only** wallet: `npm run new-wallet` writes `.env` with a fresh key and prints only its address. Or `copy .env.example .env` and set `PRIVATE_KEY` yourself, plus the RPCs if you're using your own.
2. Fund that address:
   - **Base Sepolia ETH and Unichain Sepolia ETH**, about 0.05 each, for deployment and callback fees.
   - **lREACT on Lasna**: send Sepolia ETH to the Reactive faucet. On Base Sepolia that's `0x2afaFD298b23b62760711756088F75B7409f5967` (1 ETH → 100 lREACT, max 5 ETH per transaction). 0.04 ETH gives 4 lREACT, enough for the 2 lREACT the reactive contract is funded with plus gas. The faucet credits the *sender*, so `npm run get-lreact -- 0.04` sends it from the `.env` wallet for you.

   Then run `npm run preflight`, which checks all three balances.
   **Or do steps 3–4 hands-free:** `npm run autopilot` waits for funds to arrive. It routes Sepolia ETH into lREACT and bridges it to Base and Unichain, deploys, runs five probes, and writes `docs/SUBMISSION.md`.
3. Deploy all eight stages: venue A, venue B, reactive, executor A, executor B, wiring, then a price sync on each pool.

   The sync stages exist because Reactive only delivers events emitted *after* a subscription exists. The pools are seeded before the reactive contract is deployed, so `ParityPool.sync()` re-publishes both starting prices. Without that, the first shock would be ignored, because the contract won't act until it knows both prices.

   ```powershell
   npm run deploy
   ```

   If a stage fails, resume from it with `.\scripts\deploy.ps1 -From <n>`. Addresses are written to `deployments/*.json`.
4. Open a gap and time the loop:

   ```powershell
   npm run probe                                   # dump 5 pETH on Base Sepolia
   node scripts/probe.mjs --venue B --sell usd --amount 20000
   npm run status
   ```

5. Watch it live:

   ```powershell
   npm run dashboard          # http://localhost:8787
   npm run snapshot           # refresh dashboard/state.json, the data behind the hosted demo
   ```

Callback proxies used (from the Reactive docs, testnet table): Base Sepolia `0x476F44b11F5C942c58f4c8E3d0300E5710743585`, Unichain Sepolia `0x775c9B990ADe401060B78D0e98684eEf8d2466C1`. The system contract on Lasna is `0x8888888888888888888888888888888888888888`.

## Configuration

| Param | Default | Meaning |
|---|---|---|
| `thresholdBps` | 100 | Minimum gap that triggers a rebalance. It must be above about 2 × pool fee (60 bps) to be profitable. |
| `slippageBps` | 50 | Per-leg `minOut` tolerance against the reactive contract's view of the pool. |
| `timeout` | 180 s | How long before an unacknowledged epoch expires. |
| `cooldown` | 60 s | Back-off after an epoch with a skipped leg. |
| `callbackGasLimit` | 400k | Gas limit for each callback. |
| `maxIn0` / `maxIn1` | 20 pETH / 60k pUSD | Per-leg trade caps. |

All of these can be changed later by the owner through `setConfig`. `setPaused`, `reset`, and `withdraw` are also available.

## Repository layout

```
src/        contracts (origin/, destination/, reactive/, lib/, tokens/)
test/       Foundry tests + Omni-style mocks (system contract, callback proxy) and a loop harness
script/     forge deployment stages
scripts/    deploy.ps1, probe.mjs, status.mjs, serve.mjs (dashboard API), local/ (anvil rehearsal + relay)
dashboard/  dependency-free dashboard (price chart, loop timeline, probe runs)
docs/       submission notes and demo-video script
```

## Limitations

- **Demo market, not real liquidity.** The pools are this project's own constant-product pools with demo tokens. Pointing the executors at Uniswap pools would only change `ParityExecutor` and the event the reactive contract subscribes to.
- **Inventory drifts.** Each arbitrage moves inventory from one chain to the other. Moving it back across chains is out of scope; the per-leg caps and the `Skipped(InsufficientInventory)` path keep it safe meanwhile.
- **On-chain latency resolution is 1 second**, because that's what `block.timestamp` gives. The probe's wall-clock figure adds millisecond resolution, and it's an upper bound.
- **Chains' clocks are not synchronised.** On testnet, Lasna's block timestamps run a second or so behind Base Sepolia's, so a cross-chain chain-time difference can read 0 s or even −1 s. The headline numbers in `docs/SUBMISSION.md` therefore use the probe's single wall clock.
