// Opens a bare Blend pool on the test network, still in Setup and without the lock, for install-lock.ts to try on.
//   node scripts/test-pool.ts      about 3 minutes. Prints the install command for it
// Its admin is the `dao` key that the other test network scripts use (~/.config/firebreak/testnet-keys.json). Everything else comes from new-pool.ts: our copy of Blend's
// factory and insurance fund, with Blend's own code, test money and three test price sources. The addresses go to deployments/testnet-test-pool.json, no key.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEPLOYMENTS, fund, loadKeys, saveRecord } from "./lib.ts";
import { EXAMPLE, chain, invoke, standIns, transactions, wallet, type Settings, type Wallet } from "./new-pool.ts";

await chain.assertTestnet();
const made_at = new Date().toISOString(),
  key = loadKeys().dao,
  owner: Wallet = { name: "owner", key, address: key.publicKey() };
await fund(chain, owner.address);
const [helper, publisher] = await Promise.all(["helper", "publisher"].map(wallet));
const there = await standIns(helper, publisher),
  example: Settings = JSON.parse(readFileSync(EXAMPLE, "utf8"));
const { name, oracle: _, ...limits } = example.pool;
const pool = String(
  (
    await invoke(owner, "create the pool on Blend's factory", there.pool_factory, "deploy", {
      admin: owner.address,
      name,
      salt: randomBytes(32),
      oracle: there.price_source,
      ...limits,
    })
  ).value,
);
for (const [index, [symbol, token]] of [
  ["XLM", there.xlm],
  ["USDC", there.usdc],
].entries()) {
  await invoke(owner, `announce ${symbol} with the example's loan rules`, pool, "queue_set_reserve", {
    asset: token,
    metadata: { ...example.assets.find((a) => a.symbol === symbol)!.reserve, index },
  });
  await invoke(helper, `add ${symbol}`, pool, "set_reserve", { asset: token });
}
const file = join(DEPLOYMENTS, "testnet-test-pool.json");
saveRecord(
  { network: "testnet", made_at, admin: owner.address, admin_key: "dao", contracts: { pool, ...there }, transactions },
  file,
);
console.log(
  `\nA pool in Setup, admin ${owner.address}. Addresses in ${file}.\nnode scripts/install-lock.ts --pool ${pool} --second ${there.second_price_source} --owner-delay 60 --dry-run`,
);
