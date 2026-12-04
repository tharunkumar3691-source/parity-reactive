// Shared config for the Node tooling: .env, deployments, chains, clients and ABIs.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, defineChain, http, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia, unichainSepolia } from "viem/chains";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function loadEnv() {
  const p = join(ROOT, process.env.ENV_FILE || ".env");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trimStart().startsWith("#") && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
loadEnv();

export const DEPLOYMENTS = join(ROOT, process.env.DEPLOYMENTS_DIR || "deployments");

export const lasna = defineChain({
  id: 5318007,
  name: "Reactive Lasna",
  nativeCurrency: { name: "lREACT", symbol: "lREACT", decimals: 18 },
  rpcUrls: { default: { http: [process.env.LASNA_RPC || "https://lasna-rpc.rnk.dev/"] } },
  blockExplorers: { default: { name: "ReactScan", url: "https://lasna.reactscan.net" } },
});

export const VENUES = {
  A: { key: "A", label: "Base Sepolia", chain: baseSepolia, rpc: process.env.BASE_SEPOLIA_RPC || "https://sepolia.base.org", explorer: "https://sepolia.basescan.org" },
  B: { key: "B", label: "Unichain Sepolia", chain: unichainSepolia, rpc: process.env.UNICHAIN_SEPOLIA_RPC || "https://sepolia.unichain.org", explorer: "https://sepolia.uniscan.xyz" },
};

function readJson(name) {
  const p = join(DEPLOYMENTS, name);
  if (!existsSync(p)) throw new Error(`Missing deployments/${name}. Run the deploy script first (npm run deploy).`);
  return JSON.parse(readFileSync(p, "utf8"));
}

export function loadDeployments() {
  const out = { reactive: readJson(`reactive-${lasna.id}.json`) };
  for (const v of Object.values(VENUES)) {
    out[v.key] = { ...readJson(`venue-${v.chain.id}.json`), ...readJson(`executor-${v.chain.id}.json`) };
  }
  return out;
}

export function publicClient(chain, rpc) {
  return createPublicClient({ chain, transport: http(rpc, { batch: false, retryCount: 3 }) });
}

export function clients() {
  const lasnaClient = publicClient(lasna, lasna.rpcUrls.default.http[0]);
  const venues = {};
  for (const v of Object.values(VENUES)) venues[v.key] = { ...v, client: publicClient(v.chain, v.rpc) };
  return { lasnaClient, venues };
}

export function wallet(chain, rpc) {
  const pk = process.env.PRIVATE_KEY;
  if (!pk) throw new Error("PRIVATE_KEY missing from .env");
  const account = privateKeyToAccount(pk.startsWith("0x") ? pk : `0x${pk}`);
  return createWalletClient({ account, chain, transport: http(rpc) });
}

export const tokenAbi = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
]);

export const poolAbi = parseAbi([
  "function price() view returns (uint256)",
  "function reserve0() view returns (uint256)",
  "function reserve1() view returns (uint256)",
  "function seq() view returns (uint256)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function swap(bool zeroForOne, uint256 amountIn, uint256 minOut, address to) returns (uint256)",
  "event PriceUpdate(uint256 indexed seq, uint256 reserve0, uint256 reserve1, uint256 timestamp)",
]);

export const executorAbi = parseAbi([
  "function executedCount() view returns (uint256)",
  "function skippedCount() view returns (uint256)",
  "function lastLatency() view returns (uint256)",
  "event Rebalanced(uint256 indexed epoch, bool zeroForOne, uint256 amountIn, uint256 amountOut, uint256 priceAfter, uint256 triggerChainId, uint256 triggerSeq, uint256 triggerTimestamp, uint256 latency)",
  "event Skipped(uint256 indexed epoch, uint8 reason, uint256 triggerChainId, uint256 triggerSeq, uint256 triggerTimestamp, uint256 latency)",
]);

export const reactiveAbi = parseAbi([
  "function epoch() view returns (uint256)",
  "function inFlightEpoch() view returns (uint256)",
  "function closedCount() view returns (uint256)",
  "function expiredCount() view returns (uint256)",
  "function cooldownUntil() view returns (uint256)",
  "function paused() view returns (bool)",
  "function prices() view returns (uint256 priceA, uint256 priceB, uint256 gap)",
  "event PriceObserved(uint256 indexed chainId, uint256 indexed seq, uint256 price, uint256 originTimestamp, uint256 originBlock)",
  "event GapDetected(uint256 indexed epoch, uint256 priceA, uint256 priceB, uint256 gapBps, uint256 targetPrice, uint256 triggerChainId, uint256 triggerSeq, uint256 triggerTimestamp)",
  "event RebalanceRequested(uint256 indexed epoch, uint256 indexed chainId, address executor, bool zeroForOne, uint256 amountIn, uint256 minOut)",
  "event LegAcked(uint256 indexed epoch, uint256 indexed chainId, bool executed)",
  "event LoopClosed(uint256 indexed epoch, uint256 lasnaSeconds, bool fullyExecuted)",
  "event EpochExpired(uint256 indexed epoch)",
]);

export const fmt = (wad, dp = 2) => (Number(wad) / 1e18).toLocaleString("en-US", { maximumFractionDigits: dp, minimumFractionDigits: dp });
