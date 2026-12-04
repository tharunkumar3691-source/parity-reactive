// Creates .env from .env.example with a brand-new throwaway testnet key. Prints only the address.
// Refuses to overwrite an existing .env.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ROOT } from "./lib/config.mjs";

const envPath = join(ROOT, ".env");
if (existsSync(envPath)) {
  console.error(".env already exists; not overwriting it. Delete it first if you really want a new wallet.");
  process.exit(1);
}
const key = generatePrivateKey();
writeFileSync(envPath, readFileSync(join(ROOT, ".env.example"), "utf8").replace("0xYOUR_TESTNET_PRIVATE_KEY", key));
console.log(`Created .env with a new testnet-only wallet.\nDeployer address: ${privateKeyToAccount(key).address}`);
console.log("Fund that address (see the README), then run: npm run preflight");
