// Funding watcher for the .env deployer. Polls balances and routes whatever test ETH arrives:
//   * Sepolia ETH -> lREACT (Reactive faucet on Ethereum Sepolia), and bridged to Base / Unichain Sepolia
//   * Base Sepolia ETH -> lREACT (Reactive faucet on Base Sepolia) when Sepolia has none to spare
// Exits 0 once Base, Unichain and Lasna all hold enough to deploy. Prints the address only, never the key.
// Usage: node scripts/autopilot/fund.mjs [--hours 24]
import { formatEther, parseEther } from "viem";
import { sepolia } from "viem/chains";
import { lasna, VENUES, wallet, publicClient } from "../lib/config.mjs";

const hours = Number(process.argv[process.argv.indexOf("--hours") + 1]) || 24;
const SEPOLIA_RPC = process.env.SEPOLIA_RPC || "https://ethereum-sepolia-rpc.publicnode.com";

// Faucets credit lREACT on Lasna to the SENDER (1 ETH -> 100 lREACT).
const LREACT_FAUCET = { sepolia: "0x9b9BB25f1A81078C544C829c5EB7822d747Cf434", base: "0x2afaFD298b23b62760711756088F75B7409f5967" };
// OP-stack L1StandardBridge proxies on Sepolia (from viem's chain definitions). A plain ETH transfer from an EOA
// deposits the same amount to the same address on L2, usually within a few minutes.
const BRIDGE = { A: VENUES.A.chain.contracts.l1StandardBridge[sepolia.id].address, B: VENUES.B.chain.contracts.l1StandardBridge[sepolia.id].address };

const E = (x) => parseEther(String(x));
const execFund = BigInt(process.env.EXECUTOR_GAS_FUND || E("0.01"));
const reactiveFund = BigInt(process.env.REACTIVE_FUND || E("2"));
const NEED = {
  A: execFund + E("0.005"),           // executor's callback-fee float + deploy/probe gas (L2 gas is ~0.006 gwei)
  B: execFund + E("0.005"),
  lasna: reactiveFund + E("0.6"),     // reactive contract float + ~0.36 lREACT of deploy/wiring gas at ~112 gwei
};
const BRIDGE_AMOUNT = E(process.env.BRIDGE_ETH || "0.02");
const L1_GAS = E("0.002");
const RETRY_MS = 15 * 60 * 1000;      // don't repeat an action while its funds may still be in flight

const chains = {
  sepolia: { client: publicClient(sepolia, SEPOLIA_RPC), w: wallet(sepolia, SEPOLIA_RPC) },
  A: { client: publicClient(VENUES.A.chain, VENUES.A.rpc), w: wallet(VENUES.A.chain, VENUES.A.rpc) },
  B: { client: publicClient(VENUES.B.chain, VENUES.B.rpc) },
  lasna: { client: publicClient(lasna, lasna.rpcUrls.default.http[0]) },
};
const me = chains.sepolia.w.account.address;
const lastAction = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (s) => console.log(`[${new Date().toLocaleTimeString("en-GB", { hour12: false })}] ${s}`);
const eth = (v) => Number(formatEther(v)).toFixed(4);
const lreactFor = (missing) => { // ETH to send to a faucet for `missing` lREACT, rounded up to 0.01, at least 0.01
  const wei = (missing + 99n) / 100n;
  const step = E("0.01");
  return ((wei + step - 1n) / step) * step;
};

async function balances() {
  const get = async (k) => { try { return await chains[k].client.getBalance({ address: me }); } catch { return null; } };
  const [S, A, B, L] = await Promise.all(["sepolia", "A", "B", "lasna"].map(get));
  return { S, A, B, L };
}

async function act(key, chain, to, value, what) {
  if (lastAction[key] && Date.now() - lastAction[key] < RETRY_MS) return false;
  lastAction[key] = Date.now();
  log(`${what}: sending ${eth(value)} ETH to ${to}`);
  try {
    const hash = await chains[chain].w.sendTransaction({ to, value });
    const r = await chains[chain].client.waitForTransactionReceipt({ hash, timeout: 180_000 });
    log(`  ${r.status === "success" ? "✓" : "✗"} ${hash}`);
    return r.status === "success";
  } catch (e) {
    log(`  ✗ ${e.shortMessage || e.message}`);
    return false;
  }
}

log(`Deployer ${me}. Waiting for test ETH on Sepolia, Base Sepolia or Unichain Sepolia (up to ${hours}h).`);
log(`Targets: Base ≥ ${eth(NEED.A)} ETH, Unichain ≥ ${eth(NEED.B)} ETH, Lasna ≥ ${eth(NEED.lasna)} lREACT`);
const deadline = Date.now() + hours * 3600_000;
let last = "";
let lastLogged = 0;
while (Date.now() < deadline) {
  const b = await balances();
  const line = `balances: Sepolia ${b.S == null ? "?" : eth(b.S)} | Base ${b.A == null ? "?" : eth(b.A)} | Unichain ${b.B == null ? "?" : eth(b.B)} | Lasna ${b.L == null ? "?" : eth(b.L)} lREACT`;
  // Log on change, and at least every 10 minutes so a stalled watcher is easy to tell from a waiting one.
  if (line !== last || Date.now() - lastLogged > 600_000) { log(line); last = line; lastLogged = Date.now(); }
  if (b.A >= NEED.A && b.B >= NEED.B && b.L >= NEED.lasna) {
    log("✓ funded on all three chains");
    process.exit(0);
  }
  let spare = b.S == null ? 0n : b.S - L1_GAS; // Sepolia ETH we can still route this round

  // 1. lREACT (Lasna) - prefer Sepolia ETH, else Base ETH beyond what Base itself needs.
  if (b.L != null && b.L < NEED.lasna) {
    const value = lreactFor(NEED.lasna - b.L + E("0.4")); // a little headroom for probes
    if (spare >= value) {
      if (await act("lreact", "sepolia", LREACT_FAUCET.sepolia, value, "lREACT via Ethereum Sepolia faucet")) spare -= value;
    } else if (b.A != null && b.A - NEED.A - E("0.001") >= value) {
      await act("lreact", "A", LREACT_FAUCET.base, value, "lREACT via Base Sepolia faucet");
    }
  }
  // 2. Bridge Sepolia ETH to each L2 that is short.
  for (const k of ["A", "B"]) {
    if (b[k] != null && b[k] < NEED[k] && spare >= BRIDGE_AMOUNT) {
      if (await act(`bridge-${k}`, "sepolia", BRIDGE[k], BRIDGE_AMOUNT, `bridge to ${VENUES[k].label}`)) spare -= BRIDGE_AMOUNT;
    }
  }
  await sleep(20_000);
}
log("✗ timed out waiting for funds");
process.exit(1);
