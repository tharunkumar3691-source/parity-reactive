// Buys lREACT for the deployer: sends Base Sepolia ETH from the .env wallet to Reactive's faucet contract,
// which credits lREACT on Lasna to the SENDER (1 ETH -> 100 lREACT, max 5 ETH per tx).
// Usage: npm run get-lreact -- 0.04
import { formatEther, parseEther } from "viem";
import { VENUES, wallet, publicClient } from "./lib/config.mjs";

const FAUCET = "0x2afaFD298b23b62760711756088F75B7409f5967"; // Reactive Lasna faucet on Base Sepolia
const eth = process.argv[2] ?? "0.04";
const value = parseEther(eth);
if (value <= 0n || value > parseEther("5")) throw new Error("Amount must be > 0 and ≤ 5 ETH");

const { chain, rpc } = VENUES.A;
const w = wallet(chain, rpc);
const client = publicClient(chain, rpc);
const bal = await client.getBalance({ address: w.account.address });
if (bal < value + parseEther("0.001")) {
  console.error(`Deployer ${w.account.address} has ${formatEther(bal)} ETH on Base Sepolia; need ${eth} + gas.`);
  process.exit(1);
}
console.log(`Sending ${eth} ETH from ${w.account.address} to the lREACT faucet on Base Sepolia…`);
const hash = await w.sendTransaction({ to: FAUCET, value });
const r = await client.waitForTransactionReceipt({ hash });
console.log(`${r.status === "success" ? "✓" : "✗"} ${hash}`);
console.log(`Expect ~${Number(eth) * 100} lREACT on Lasna within a minute or two. Then: npm run preflight`);
process.exitCode = r.status === "success" ? 0 : 1;
