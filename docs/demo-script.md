# Demo video script (target 2:30, hard cap 3:00)

Record your screen with the dashboard (`npm run dashboard`) on one side and a terminal on the other.

| Time | Show | Say |
|---|---|---|
| 0:00–0:20 | Dashboard header, both venue cards at the same price | "Parity keeps one market at the same price on Base Sepolia and Unichain Sepolia. There's no bot: a Reactive contract on Lasna watches both pools and fixes gaps with callbacks." |
| 0:20–0:45 | README diagram | "Every pool swap emits a PriceUpdate. When the two prices drift more than 1% apart, Lasna sizes one trade per chain toward the mid price and requests two callbacks. The executors report back with Rebalanced events, and Lasna subscribes to those too, so the loop closes on-chain." |
| 0:45–1:30 | Terminal: `npm run probe` | "I'll dump 5 pETH on Base Sepolia to open about a 9% gap…" Read out the ✓ lines as they appear: GapDetected on Lasna, Rebalanced on Base, Rebalanced on Unichain, LoopClosed. "That's the full loop, and each line is a real transaction hash." |
| 1:30–1:55 | Dashboard: price chart snaps back; tiles; loop timeline row | "The chart shows both prices meeting again. On the live testnets the median is 1 second from a swap to the corrective callback trade on that same chain, and 2 seconds on Lasna's clock from detecting the gap to both acks being back. Every figure uses one chain's clock, because testnet clocks drift about a second apart. The executor also writes its own latency on-chain." |
| 1:55–2:20 | Code: `ParityExecutor.rebalance` modifiers, `_onAck` cooldown | "Safety: callbacks need both the proxy check and the reactive-sender check. Only one epoch can be in flight. Slippage or missing inventory produces a Skipped acknowledgement instead of a revert, which triggers a cooldown instead of a retry storm. Lost callbacks expire, timed with timestamps rather than block counts." |
| 2:20–2:40 | `forge test` output | "29 tests including fuzzing, on a harness that simulates Reactive Omni, plus a one-command local rehearsal on three anvil chains." |
| 2:40–2:50 | Lasna explorer page of the reactive contract | "Everything's on Lasna, Base Sepolia and Unichain Sepolia. Links are in the README." |
