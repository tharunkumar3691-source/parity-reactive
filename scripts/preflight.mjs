// Checks .env and the deployer's balances on all three chains before `npm run deploy`.
// Prints the deployer ADDRESS only; the private key is never printed.
import { formatEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { lasna, VENUES, publicClient } from "./lib/config.mjs";

const ANVIL_KEY0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const pk = (process.env.PRIVATE_KEY || "").trim();
const key = pk.startsWith("0x") ? pk : `0x${pk}`;
if (!pk || pk.includes("YOUR_")) {
  console.error("PRIVATE_KEY is not set in .env (copy .env.example to .env and fill it in).");
  process.exit(1);
}
if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
  console.error("PRIVATE_KEY in .env is not a 32-byte hex key.");
  process.exit(1);
}
if (key.toLowerCase() === ANVIL_KEY0) {
  console.error("PRIVATE_KEY is anvil's public test key. Anyone can drain it on a public testnet; use your own throwaway key.");
  process.exit(1);
}

const address = privateKeyToAccount(key).address;
const reactiveFund = BigInt(process.env.REACTIVE_FUND || 2n * 10n ** 18n);
const execFund = BigInt(process.env.EXECUTOR_GAS_FUND || 10n ** 16n);

// minimum = what the deploy sends to contracts + headroom for deployment gas and the probes
const checks = [
  { name: VENUES.A.label, chain: VENUES.A.chain, rpc: VENUES.A.rpc, min: execFund + 5n * 10n ** 15n, unit: "ETH", faucet: "any Base Sepolia faucet, or bridge Sepolia ETH" },
  { name: VENUES.B.label, chain: VENUES.B.chain, rpc: VENUES.B.rpc, min: execFund + 5n * 10n ** 15n, unit: "ETH", faucet: "any Unichain Sepolia faucet, or bridge Sepolia ETH" },
  { name: lasna.name, chain: lasna, rpc: lasna.rpcUrls.default.http[0], min: reactiveFund + 6n * 10n ** 17n, unit: "lREACT", faucet: "fund Base Sepolia first, then: npm run get-lreact -- 0.04  (sends 0.04 ETH from this wallet to Reactive's faucet → 4 lREACT)" },
];

console.log(`Deployer address: ${address}\n`);
let ok = true;
for (const c of checks) {
  let line;
  try {
    const client = publicClient(c.chain, c.rpc);
    const [id, bal] = await Promise.all([client.getChainId(), client.getBalance({ address })]);
    const enough = bal >= c.min;
    if (id !== c.chain.id) {
      ok = false;
      line = `✗ ${c.name}: RPC reports chain id ${id}, expected ${c.chain.id}`;
    } else {
      ok &&= enough;
      line = `${enough ? "✓" : "✗"} ${c.name.padEnd(17)} ${Number(formatEther(bal)).toFixed(4)} ${c.unit}  (need ≥ ${formatEther(c.min)})`;
      if (!enough) line += `\n    top up: ${c.faucet}`;
    }
  } catch (e) {
    ok = false;
    line = `✗ ${c.name}: RPC error (${e.shortMessage || e.message})`;
  }
  console.log(line);
}
console.log(ok ? "\nReady: npm run deploy" : "\nNot ready yet. Fund the address above, then re-run: npm run preflight");
process.exitCode = ok ? 0 : 1;
