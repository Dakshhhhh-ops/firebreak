// Runs the snippet of docs/INTEGRATE.md, "Sending requests through the lock", on testnet with a new wallet from friendbot, and records both answers.
//   node scripts/through-the-lock.ts      about a minute. No key: the wallet is new each time. Writes deployments/testnet-through-the-lock.json
// 1. The wallet buys 5 sUSTRY with test XLM, as keep-v3-fresh.ts does, and sends Blend's request (1.53 sUSTRY in, 5 XLM out) through lock v3: Done.
// 2. The same request, signed the same way, straight to the pool: refused by Blend itself (#1224), because the lock keeps min_collateral at CLOSED.
import { join } from "node:path";
import { Chain, Keypair, stellarAsset } from "../packages/sdk/src/index.ts";
import { blendSubmit, submitThroughTheLock } from "../examples/through-the-lock.ts";
import { BLEND_REFUSES, CLOSED, answerOf } from "./door-lib.ts";
import {
  DEPLOYMENTS,
  allowanceLike,
  fund,
  keep,
  loadRecord,
  saveRecord,
  signWith,
  txLink,
  type TxEntry,
} from "./lib.ts";
import { buy, type WorstRecord } from "./worst-price-log.ts";
import { readFileSync } from "node:fs";

const text = (f: string) => readFileSync(join(import.meta.dirname, "..", f), "utf8").replace(/\r\n/g, "\n"); // the same check as scripts/through-the-lock.test.ts
if (!text("docs/INTEGRATE.md").includes("```ts\n" + text("examples/through-the-lock.ts") + "```\n"))
  throw new Error("docs/INTEGRATE.md no longer quotes examples/through-the-lock.ts as it is");
const rec = loadRecord<WorstRecord & { small_loan: string; collateral: string; policy: { max_age: string } }>(
  join(DEPLOYMENTS, "testnet-lock-v3.json"),
)!;
const id = (n: string) => rec.contracts[n].id,
  lock = id("new_lock"),
  pool = id("new_pool");
const chain = new Chain(),
  me = Keypair.random(),
  who = me.publicKey();
await chain.assertTestnet();
await fund(chain, who);
console.log(`a new wallet from friendbot: ${who}`);
const setup: TxEntry[] = [keep(await buy(chain, rec, me), `5 ${rec.asset.code} for 5 test XLM`)];

// The lock refuses a price older than its policy allows (CannotJudge). Then write the fixed test price first, as keep-v3-fresh.ts does.
const p = await chain.view<{ timestamp: bigint } | null>(id("feed_a"), "lastprice", {
  asset: stellarAsset(id("collateral")),
});
const age = Number((await chain.server.getLatestLedger()).closeTime) - Number(p?.timestamp ?? 0);
if (age > Number(rec.policy.max_age) - 120)
  for (const f of ["feed_a", "feed_b"])
    setup.push(
      keep(
        await chain.invoke(me, id(f), "stage", { bad: false }),
        `stage(false) on ${f}: the fixed test price, the feed was ${age} s old`,
      ),
    );

const args = blendSubmit(who, id("collateral"), BigInt(rec.collateral), id("token_xlm"), BigInt(rec.small_loan));
// Signed with the room the lock's dry run needs, as new-pool.ts does: the pool's own dry run fails, so it has none to give. Asked before the loan changes the wallet.
const room = await allowanceLike(chain, who, lock, [{ fn: "submit", args }]);
const through = await submitThroughTheLock(chain, me, lock, args),
  viaLock = answerOf(through);
console.log(`through the lock: ${viaLock} ${txLink(through.hash)}`);
if (viaLock !== "Done") throw new Error(`the lock answered ${viaLock}`);

const straight = await chain.submit(await signWith(chain, me, pool, "submit", args, room)),
  atPool = answerOf(straight);
console.log(`straight to the pool: ${atPool} ${txLink(straight.hash)}`);
const { min_collateral } = await chain.view<{ min_collateral: bigint }>(pool, "get_config");
if (straight.ok || atPool !== BLEND_REFUSES || min_collateral !== CLOSED)
  throw new Error(`the pool answered ${atPool}, min_collateral ${min_collateral}`);

saveRecord(
  {
    network: "testnet",
    passphrase: rec.passphrase,
    note: "The snippet of docs/INTEGRATE.md run by scripts/through-the-lock.ts with a new wallet from friendbot: the same Blend submit through lock v3, then straight to its pool.",
    at: new Date().toISOString(),
    wallet: who,
    lock,
    pool,
    min_collateral: String(min_collateral),
    request: JSON.parse(JSON.stringify(args, (_k, v) => (typeof v === "bigint" ? String(v) : v))),
    setup,
    through_lock: { answer: viaLock, tx: keep(through, "the request through the lock") },
    straight_to_pool: { answer: atPool, tx: keep(straight, "the same request straight to the pool") },
  },
  join(DEPLOYMENTS, "testnet-through-the-lock.json"),
);
