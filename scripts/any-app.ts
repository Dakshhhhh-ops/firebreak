// Two sample vaults on the test network, for the page #/app: one asks contracts/firebreak-check before it pays, the other
// reads the newest price. Everything is recorded in deployments/testnet-any-app.json.
//   node scripts/any-app.ts            creates two test feeds and the vaults, from code in deployments/wasm. Refuses if there is a record already
//   node scripts/any-app.ts cost       a new wallet takes the same two loans from each vault, and the record gets what the network metered
// Its two keys are made here and forgotten at the end. The vaults have no owner. The feeds' admin could write other prices, so nobody can now.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  SorobanDataBuilder,
  TESTNET_BID,
  TransactionBuilder,
  rpc,
  sha256,
  stellarAsset,
  xdr,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { createOp, testFeed, upload } from "./door-lib.ts";
import { buy, cost, type Cost } from "./worst-price-log.ts";
import { DEPLOYMENTS, keep, loadRecord, saveRecord, saltFor, type ContractEntry, type TxEntry } from "./lib.ts";

interface AppRecord {
  network: "testnet";
  passphrase: string;
  salt: string;
  accounts: Record<string, string>;
  asset: { code: string; issuer: string };
  prices: { normal: number; bad: number };
  collateral: number;
  loan: number;
  small_loan: number;
  contracts: Record<string, ContractEntry>;
  transactions: Record<string, TxEntry>;
  /** What the same loan used at each vault, written by the command cost. */
  costs?: Record<string, Cost>;
}
const FILE = join(DEPLOYMENTS, "testnet-any-app.json");
const wasm = (name: string) => readFileSync(join(DEPLOYMENTS, "wasm", name));
const chain = new Chain(),
  [maker, second] = [Keypair.random(), Keypair.random()],
  me = maker.publicKey();
await chain.assertTestnet();
if (process.argv[2] === "cost") {
  await measure(loadRecord<AppRecord>(FILE)!);
  process.exit();
}
if (loadRecord(FILE)) throw new Error(`${FILE} is there already`);
for (const k of [maker, second]) await chain.server.fundAddress(k.publicKey());

const { contracts: shared, asset } = loadRecord<{
  contracts: Record<string, ContractEntry>;
  asset: { code: string; issuer: string };
}>(join(DEPLOYMENTS, "testnet-worst-visitors.json"))!;
const { collateral, token_xlm } = shared;
const rec: AppRecord = {
  network: "testnet",
  passphrase: PASSPHRASE,
  salt: randomBytes(16).toString("hex"),
  accounts: { maker: me, second: second.publicKey() },
  asset,
  // One sUSTRY costs 1 test XLM on the network's own exchange, so that is its true price here.
  prices: { normal: 1, bad: 100 },
  collateral: 10,
  loan: 500,
  small_loan: 5,
  contracts: { collateral, token_xlm },
  transactions: {},
};
const step = async (name: string, run: Promise<Sent>, note?: string) => {
  const sent = await run;
  rec.transactions[name] = keep(sent, note);
  saveRecord(rec, FILE);
  console.log(`  ${name.padEnd(20)} ${sent.hash}`);
  return sent;
};
const create = async (name: string, code: Buffer, args: Args, note: string) => {
  const salt = saltFor(rec.salt, name);
  const sent = await step(`deploy_${name}`, chain.send(maker, createOp(me, code, salt, args), `deploy ${name}`));
  rec.contracts[name] = { id: String(sent.value), wasm_sha256: sha256(code), tx: sent.hash, note };
  saveRecord(rec, FILE);
};

const feed = { ...testFeed(me), base: { tag: "Other", values: ["XLM"] } },
  price = (n: number) => BigInt(n) * 10n ** 14n;
for (const f of ["feed_a", "feed_b"]) {
  await create(
    f,
    wasm("thin_market_oracle.wasm"),
    feed,
    "TEST FEED. Anyone can call stage(bad) to write 20 rounds of invented prices, the newest one false. Not an oracle.",
  );
  await step(
    `${f}_staging`,
    chain.invoke(maker, rec.contracts[f].id, "allow_staging", {
      prices: [{ asset: stellarAsset(collateral.id), normal: price(rec.prices.normal), bad: price(rec.prices.bad) }],
    }),
    "only these prices can be staged",
  );
  await step(`${f}_first_prices`, chain.invoke(second, rec.contracts[f].id, "stage", { bad: false }));
}
const vault = wasm("sample_vault.wasm");
await step("upload_vault", upload(chain, maker, "the sample vault", vault));
for (const checked of [false, true]) {
  const name = checked ? "checked" : "plain";
  await create(
    name,
    vault,
    {
      collateral: collateral.id,
      money: token_xlm.id,
      feed: rec.contracts.feed_a.id,
      second: rec.contracts.feed_b.id,
      checked,
    },
    checked
      ? "SAMPLE VAULT. Asks firebreak_check::price before it pays, with an engine of its own. No owner. Unaudited, used by nobody."
      : "SAMPLE VAULT. The same code, but reads the newest price of feed_a. No owner. Unaudited, used by nobody.",
  );
  await step(
    `fill_${name}`,
    chain.invoke(second, token_xlm.id, "transfer", {
      from: second.publicKey(),
      to: rec.contracts[name].id,
      amount: 4_500n * 10n ** 7n,
    }),
    "XLM to lend",
  );
}
const { engine } = await chain.view<{ engine: string }>(rec.contracts.checked.id, "setup");
rec.contracts.engine = {
  id: engine,
  wasm_sha256: await chain.wasmHash(engine),
  tx: null,
  note: "Our price check, unchanged. The checked vault made it when it was created, and is its owner.",
};

// New entries live only about 7 days on testnet, and 30 once somebody has used them. This keeps what a loan reads for 60. After that a visitor's own transaction restores it.
const id = (n: string) => rec.contracts[n].id,
  entries = new Map<string, xdr.LedgerKey>();
for (const [on, fn, args] of [
  ["feed_a", "stage", { bad: false }],
  ["feed_b", "stage", { bad: false }],
  ["plain", "setup", {}],
  ["checked", "setup", {}],
  ["engine", "check", { pool: id("checked"), asset: collateral.id }],
  ["token_xlm", "balance", { id: id("plain") }],
  ["token_xlm", "balance", { id: id("checked") }],
] as [string, string, Args][]) {
  const { transactionData } = await chain.simulate(await chain.build(me, await chain.callOp(id(on), fn, args)), fn);
  for (const k of [...transactionData.getReadOnly(), ...transactionData.getReadWrite()])
    if (k.type === "contractData" || k.type === "contractCode") entries.set(k.toXDR("base64"), k);
}
await step(
  "extend_ttl",
  chain.deliver(async () => {
    const bare = await chain.build(me, Operation.extendFootprintTtl({ extendTo: 60 * 17_280 }));
    const tx = TransactionBuilder.cloneFrom(bare, {
      fee: String(TESTNET_BID),
      sorobanData: new SorobanDataBuilder().setReadOnly([...entries.values()]).build(),
    }).build();
    const ready = rpc.assembleTransaction(tx, await chain.simulate(tx, "extend_ttl")).build();
    ready.sign(maker);
    return ready;
  }, "extend_ttl"),
  "keeps the feeds, the vaults and the check for 60 days",
);
console.log(JSON.stringify(rec.contracts, null, 2));

async function measure(r: AppRecord): Promise<void> {
  await chain.server.fundAddress(me);
  await buy(chain, r, maker);
  for (const f of ["feed_a", "feed_b"]) await chain.invoke(maker, r.contracts[f].id, "stage", { bad: false });
  r.costs = {};
  // The first loan of a wallet also writes its entry.
  for (const [name, collateral] of [
    ["first loan", 2n],
    ["second loan", 0n],
  ] as const)
    for (const vault of ["plain", "checked"]) {
      const sent = await chain.invoke(maker, r.contracts[vault].id, "borrow", {
        who: me,
        collateral: collateral * 10n ** 7n,
        amount: 10n ** 6n,
      });
      r.transactions[`${name}, ${vault}`] = keep(sent, "measured, see costs");
      r.costs[`${name}, ${vault}`] = cost(sent);
    }
  saveRecord(r, FILE);
  console.log(r.costs);
}
