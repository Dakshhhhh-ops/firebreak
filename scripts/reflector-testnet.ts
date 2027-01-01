// A sample vault on the test network whose first price source is Reflector's real test-network feed, and the second is ours, and
// we made it lie. Everything is recorded in deployments/testnet-reflector.json.
//   node scripts/reflector-testnet.ts      new keys from friendbot, new contracts, then three loans: honest, our second source false, honest again
// Reflector's feed knows XLM as the short name XLM. The vault asks for a token by its address, so it reads Reflector through
// contracts/fixtures/reflector-name, a small contract of ours that passes on what Reflector answers. Refuses if there is a record already.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  Asset,
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  rpc,
  sha256,
  stellarAsset,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
type Transaction = Awaited<ReturnType<Chain["prepare"]>>;
import { createOp, testFeed, upload } from "./door-lib.ts";
import { cost, type Cost } from "./worst-price-log.ts";
import { DEPLOYMENTS, keep, loadRecord, saveRecord, saltFor, type ContractEntry, type TxEntry } from "./lib.ts";

export const FILE = join(DEPLOYMENTS, "testnet-reflector.json");
/** Reflector's feed of outside prices on the test network, in USD with 14 decimals, a new round every five minutes. */
export const REFLECTOR = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const XLM = Asset.native().contractId(PASSPHRASE),
  UNIT = 10n ** 7n;
interface ReflectorRecord {
  network: "testnet";
  note: string;
  salt: string;
  accounts: Record<string, string>;
  contracts: Record<string, ContractEntry>;
  transactions: Record<string, TxEntry>;
  /** What Reflector said just before each loan, and what the loan used. */
  loans: Record<
    string,
    {
      tx: string;
      ok: boolean;
      error?: string;
      reflector: { price: string; timestamp: number; age_s: number };
      second: "honest" | "false";
      cost: Cost;
    }
  >;
}
const wasm = (name: string) => readFileSync(join(DEPLOYMENTS, "wasm", name));
const chain = new Chain(),
  [maker, borrower] = [Keypair.random(), Keypair.random()],
  me = maker.publicKey();
await chain.assertTestnet();
if (loadRecord(FILE)) throw new Error(`${FILE} is there already`);
for (const k of [maker, borrower]) await chain.server.fundAddress(k.publicKey());
const rec: ReflectorRecord = {
  network: "testnet",
  salt: randomBytes(16).toString("hex"),
  accounts: { maker: me, borrower: borrower.publicKey() },
  contracts: {},
  transactions: {},
  loans: {},
  note: "TEST ONLY. The first price source is Reflector's real test-network feed. The second is ours, and we made it lie. Unaudited, used by nobody, no owner.",
};
const step = async (name: string, run: Promise<Sent>, note?: string) => {
  const sent = await run;
  rec.transactions[name] = keep(sent, note);
  saveRecord(rec, FILE);
  console.log(`  ${name.padEnd(22)} ${sent.ok ? "ok    " : "failed"} ${sent.hash}`);
  return sent;
};
const create = async (name: string, code: Buffer, args: Args, note: string) => {
  const salt = saltFor(rec.salt, name);
  const sent = await step(`deploy_${name}`, chain.send(maker, createOp(me, code, salt, args), `deploy ${name}`));
  rec.contracts[name] = { id: String(sent.value), wasm_sha256: sha256(code), tx: sent.hash, note };
};
const reflector = async () => {
  const p = await chain.view<{ price: bigint; timestamp: bigint }>(REFLECTOR, "lastprice", {
    asset: { tag: "Other", values: ["XLM"] },
  });
  return {
    price: String(p.price),
    timestamp: Number(p.timestamp),
    age_s: Math.round(Date.now() / 1000) - Number(p.timestamp),
  };
};

const now = await reflector();
if (now.age_s > 360) throw new Error(`Reflector's newest XLM price is ${now.age_s} s old; try again in a few minutes`);
const name = wasm("reflector_name.wasm");
await step("upload_reflector_name", upload(chain, maker, "reflector-name", name));
await create(
  "reflector_xlm",
  name,
  { reflector: REFLECTOR, token: XLM, name: "XLM" },
  "OURS. Asks Reflector's test-network feed for XLM by its short name, and passes the answer on unchanged.",
);
await create(
  "second",
  wasm("thin_market_oracle.wasm"),
  testFeed(me),
  "OUR TEST FEED, the second source. Anyone can call stage(bad) to make its newest XLM price ten times too high.",
);
const price = BigInt(now.price);
await step(
  "second_staging",
  chain.invoke(maker, rec.contracts.second.id, "allow_staging", {
    prices: [{ asset: stellarAsset(XLM), normal: price, bad: 10n * price }],
  }),
  "the normal price is Reflector's at the start",
);
const stage = (bad: boolean) =>
  step(
    bad ? "second_made_false" : `second_honest_${Object.keys(rec.loans).length}`,
    chain.invoke(maker, rec.contracts.second.id, "stage", { bad }),
  );
await stage(false);

const money = new Asset("fbUSD", me),
  usd = money.contractId(PASSPHRASE);
await step(
  "issue_fbusd",
  chain.send(maker, Operation.createStellarAssetContract({ asset: money }), "fbUSD"),
  "test money of ours, worth nothing",
);
rec.contracts.fbusd = {
  id: usd,
  wasm_sha256: null,
  tx: rec.transactions.issue_fbusd.hash,
  note: "Test money of ours, worth nothing. What the vault lends.",
};
await step(
  "trust_fbusd",
  (async () => {
    const tx = await chain.build(borrower.publicKey(), Operation.changeTrust({ asset: money }));
    tx.sign(borrower);
    return chain.submit(tx);
  })(),
);
const vault = wasm("sample_vault.wasm");
await step("upload_vault", upload(chain, maker, "the sample vault", vault));
await create(
  "vault",
  vault,
  { collateral: XLM, money: usd, feed: rec.contracts.reflector_xlm.id, second: rec.contracts.second.id, checked: true },
  "SAMPLE VAULT. Lends fbUSD against XLM at the price that our check gives. No owner. Unaudited, used by nobody.",
);
await step(
  "fill_vault",
  chain.invoke(maker, usd, "mint", { to: rec.contracts.vault.id, amount: 1_000n * UNIT }),
  "fbUSD to lend",
);
const { engine } = await chain.view<{ engine: string }>(rec.contracts.vault.id, "setup");
rec.contracts.engine = {
  id: engine,
  wasm_sha256: await chain.wasmHash(engine),
  tx: null,
  note: "Our price check, unchanged. The vault made it when it was created, and is its owner.",
};

/** 100 XLM as security the first time, worth about $11, and 1 fbUSD each time. */
const borrow = (collateral: bigint) =>
  chain.callOp(rec.contracts.vault.id, "borrow", {
    who: borrower.publicKey(),
    collateral: collateral * UNIT,
    amount: UNIT,
  });
const loan = async (label: string, second: "honest" | "false", ready: Transaction) => {
  const reflector_ = await reflector(),
    s = await step(
      label,
      chain.submit(ready),
      second === "false" ? "our second source says ten times the price" : undefined,
    );
  const error = rec.transactions[label].error;
  rec.loans[label] = { tx: s.hash, ok: s.ok, ...(error && { error }), reflector: reflector_, second, cost: cost(s) };
  saveRecord(rec, FILE);
  return error;
};
/** An honest loan. If Reflector wrote a new round between the dry run and the network, the transaction lacks that entry and
 * fails with "storage exceeded_limit". That try stays in the record, and the loan is sent once more. */
const honest = async (label: string, collateral: bigint) => {
  const error = await loan(label, "honest", await chain.prepare(borrower, await borrow(collateral), label));
  if (error === "storage exceeded_limit") return honest(`${label}_again`, collateral);
  if (error) throw new Error(`${label}: ${error}`);
};
await honest("honest", 100n);
// Prepared while the second source is honest, so that it goes to the network and is refused there.
const refused = await chain.prepare(borrower, await borrow(0n), "loan at the false second price");
await stage(true);
const why = await loan("refused", "false", refused);
if (why !== "contract #7302")
  throw new Error(`the loan at the false second price ended with ${why ?? "success"}, not 7302 (Abnormal)`);
await stage(false);
await honest("honest_after", 0n);
console.log(JSON.stringify(rec.loans, null, 2));
