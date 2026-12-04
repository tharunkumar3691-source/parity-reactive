#!/usr/bin/env node
// LOCAL ONLY. A stand-in for Reactive Network across three anvil chains, so the real deploy scripts, probe and
// dashboard can be exercised end to end without testnet funds:
//   * watches every log on the two origin anvils (Base Sepolia / Unichain Sepolia ids)
//   * asks the MockSystemContract etched at 0x8888... on the Lasna anvil who subscribes to it
//   * calls react(log) on each subscriber *as* the system contract (anvil impersonation)
//   * drains callback requests and delivers them through the MockCallbackProxy etched at the real proxy address
import { createPublicClient, createTestClient, createWalletClient, http, parseAbi } from "viem";

const SYSTEM = "0x8888888888888888888888888888888888888888";
const RELAYER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"; // anvil default account #1
const DELAY_MS = Number(process.env.RELAY_DELAY_MS || 0);

const chain = (id, port) => ({
  id, name: `anvil-${id}`, nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [`http://127.0.0.1:${port}`] } },
});
const ORIGINS = [
  { chain: chain(84532, 8545), proxy: "0x476F44b11F5C942c58f4c8E3d0300E5710743585" },
  { chain: chain(1301, 8546), proxy: "0x775c9B990ADe401060B78D0e98684eEf8d2466C1" },
];
const LASNA = chain(5318007, 8547);

const sysAbi = parseAbi([
  "function subscribersFor(uint256,address,uint256,uint256,uint256,uint256) view returns (address[])",
  "function pendingCount() view returns (uint256)",
  "function takeCallbacks() returns ((address sender, uint256 chainId, address recipient, uint64 gasLimit, bytes payload)[])",
]);
const reactAbi = parseAbi([
  "function react((uint256 chainId, address contractAddress, uint256 topic0, uint256 topic1, uint256 topic2, uint256 topic3, bytes data, uint256 blockNumber, uint256 opCode, uint256 blockHash, uint256 txHash, uint256 logIndex) log_)",
]);
const proxyAbi = parseAbi(["function deliver(address sender, address recipient, uint64 gasLimit, bytes payload) returns (bool)"]);

const pub = (c) => createPublicClient({ chain: c, transport: http() });
const lasnaPub = pub(LASNA);
const lasnaTest = createTestClient({ mode: "anvil", chain: LASNA, transport: http() });
const asSystem = createWalletClient({ account: SYSTEM, chain: LASNA, transport: http() });
const asRelayer = createWalletClient({ account: RELAYER, chain: LASNA, transport: http() });
for (const o of ORIGINS) {
  o.pub = pub(o.chain);
  o.wallet = createWalletClient({ account: RELAYER, chain: o.chain, transport: http() });
}
const byId = Object.fromEntries(ORIGINS.map((o) => [o.chain.id, o]));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);

await lasnaTest.impersonateAccount({ address: SYSTEM });
await lasnaTest.setBalance({ address: SYSTEM, value: 10n ** 24n });

const cursor = {};
for (const o of ORIGINS) cursor[o.chain.id] = await o.pub.getBlockNumber();
log(`relay up: origins ${ORIGINS.map((o) => o.chain.id).join(", ")} -> lasna ${LASNA.id} (delay ${DELAY_MS}ms)`);

async function pumpOrigins() {
  for (const o of ORIGINS) {
    const latest = await o.pub.getBlockNumber();
    if (latest <= cursor[o.chain.id]) continue;
    const logs = await o.pub.getLogs({ fromBlock: cursor[o.chain.id] + 1n, toBlock: latest });
    cursor[o.chain.id] = latest;
    for (const l of logs) {
      const t = [...l.topics.map((x) => BigInt(x)), 0n, 0n, 0n, 0n].slice(0, 4);
      const subs = await lasnaPub.readContract({
        address: SYSTEM, abi: sysAbi, functionName: "subscribersFor", args: [BigInt(o.chain.id), l.address, ...t],
      });
      for (const sub of subs) {
        if (DELAY_MS) await sleep(DELAY_MS);
        const rec = {
          chainId: BigInt(o.chain.id), contractAddress: l.address, topic0: t[0], topic1: t[1], topic2: t[2], topic3: t[3],
          data: l.data, blockNumber: l.blockNumber, opCode: BigInt(l.topics.length), blockHash: BigInt(l.blockHash),
          txHash: BigInt(l.transactionHash), logIndex: BigInt(l.logIndex),
        };
        const hash = await asSystem.writeContract({ address: sub, abi: reactAbi, functionName: "react", args: [rec], gas: 3_000_000n });
        const rcpt = await lasnaPub.waitForTransactionReceipt({ hash });
        log(`react  ${o.chain.id} ${l.address.slice(0, 10)} topic ${l.topics[0].slice(0, 10)} -> ${sub.slice(0, 10)} ${rcpt.status}`);
      }
    }
  }
}

async function pumpCallbacks() {
  const n = await lasnaPub.readContract({ address: SYSTEM, abi: sysAbi, functionName: "pendingCount" });
  if (n === 0n) return;
  const { result } = await lasnaPub.simulateContract({ address: SYSTEM, abi: sysAbi, functionName: "takeCallbacks", account: RELAYER });
  const hash = await asRelayer.writeContract({ address: SYSTEM, abi: sysAbi, functionName: "takeCallbacks" });
  await lasnaPub.waitForTransactionReceipt({ hash });
  for (const cb of result) {
    const o = byId[Number(cb.chainId)];
    if (!o) { log(`skip callback to unknown chain ${cb.chainId}`); continue; }
    if (DELAY_MS) await sleep(DELAY_MS);
    const h = await o.wallet.writeContract({
      address: o.proxy, abi: proxyAbi, functionName: "deliver", args: [cb.sender, cb.recipient, cb.gasLimit, cb.payload],
      gas: cb.gasLimit + 200_000n,
    });
    const rcpt = await o.pub.waitForTransactionReceipt({ hash: h });
    log(`deliver -> ${cb.chainId} ${cb.recipient.slice(0, 10)} ${rcpt.status}`);
  }
}

for (;;) {
  try {
    await pumpOrigins();
    await pumpCallbacks();
  } catch (e) {
    log("relay error:", e.shortMessage || e.message);
  }
  await sleep(150);
}
