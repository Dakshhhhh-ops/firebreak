// A pool made by Blend's own pool factory on the test network (blend-utils testnet.contracts.json), not by our copy of its code,
// with lock v3 (deployments/wasm/firebreak_door_v3.wasm, sha256 5b65c0b3…) installed in front by scripts/install-lock.ts.
//   node scripts/blend-factory.ts      about 3 minutes. New Friendbot wallets only. Record: deployments/testnet-blend-factory.json
// Then, through the lock: an honest deposit of collateral (Done), a false price (refused by the lock), and an honest borrow, which reaches Blend
// and is stopped by Blend's own status rule. The pool can't leave On Ice: Blend's backstop asks for BLND and USDC in its exchange pool that
// a Friendbot wallet can't get (read_back.backstop below), and Blend lends nothing in a pool that is On Ice (#1206).
// The pool's price source and the lock's second source are test feeds of ours. Anyone can make the first say a false price.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PASSPHRASE,
  POOL_STATUS,
  RequestType,
  sha256,
  stellarAsset,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { BLEND } from "./blend-hashes.ts";
import { BAD, CLOSED, DOLLAR, NORMAL, UNIT, answerOf, settled, testFeed } from "./door-lib.ts";
import { DEPLOYMENTS, ROOT, keep, saveRecord, txLink, contractLink, type TxEntry } from "./lib.ts";
import { chain, create, invoke, journal, putCode, saltOf, wallet } from "./new-pool.ts";

const need = (ok: unknown, why: string): void => {
  if (!ok) throw new Error(`unexpected: ${why}`);
};
await chain.assertTestnet();
const FILE = join(DEPLOYMENTS, "testnet-blend-factory.json"),
  FEED = "deployments/wasm/thin_market_oracle.wasm",
  XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const LOCK_WASM = "deployments/wasm/firebreak_door_v3.wasm",
  LOCK_SHA = "5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142";
need(sha256(readFileSync(join(ROOT, LOCK_WASM))) === LOCK_SHA, `${LOCK_WASM} is not lock v3`);
const transactions: ({ by: string; what: string; link: string } & TxEntry)[] = [];
journal.keep = (by, what, sent) => {
  transactions.push({ by: by.name, what, ...keep(sent), link: txLink(sent.hash) });
};
const record: Record<string, unknown> = {
  network: "testnet",
  passphrase: PASSPHRASE,
  started_at: new Date().toISOString(),
  command: "node scripts/blend-factory.ts",
  note: "TEST ONLY. A pool made by Blend's own testnet pool factory, with lock v3 in front. Unaudited, used by nobody. Every wallet is a new Friendbot account; no key is kept.",
  blend: {
    source: BLEND.source,
    published_hashes: BLEND.hashes,
    pool_factory: BLEND.ids.pool_factory,
    backstop: BLEND.ids.backstop,
  },
  transactions,
};
const save = () => saveRecord(record, FILE);

const [owner, publisher, borrower] = await Promise.all(["owner", "publisher", "borrower"].map(wallet));
Object.assign(record, { accounts: { owner: owner.address, publisher: publisher.address, borrower: borrower.address } });
await putCode(publisher, "upload thin_market_oracle.wasm", FEED);
const feed = async (name: string) => {
  const id = await create(publisher, `create the ${name}`, FEED, testFeed(publisher.address));
  await invoke(publisher, `set what the ${name} may say`, id, "allow_staging", {
    prices: [{ asset: stellarAsset(XLM), normal: NORMAL, bad: BAD }],
  });
  return id;
};
const price_source = await feed("price source"),
  second_source = await feed("second price source");

// ---------------------------------------------------------------- the pool, from Blend's factory
const made = await invoke(owner, "deploy a pool with Blend's own factory", BLEND.ids.pool_factory, "deploy", {
  admin: owner.address,
  name: "Lock v3 test",
  salt: saltOf(`${owner.address}/pool`),
  oracle: price_source,
  backstop_take_rate: 1_000_000,
  max_positions: 4,
  min_collateral: DOLLAR,
});
const pool = String(made.value);
const reserve = {
  decimals: 7,
  c_factor: 9_000_000,
  l_factor: 9_500_000,
  util: 5_000_000,
  max_util: 9_500_000,
  r_base: 5_000,
  r_one: 300_000,
  r_two: 2_000_000,
  r_three: 10_000_000,
  reactivity: 50,
  supply_cap: 10n ** 20n,
  enabled: true,
  index: 0,
};
await invoke(owner, "queue_set_reserve XLM", pool, "queue_set_reserve", { asset: XLM, metadata: reserve });
await invoke(owner, "set_reserve XLM", pool, "set_reserve", { asset: XLM });
await invoke(owner, "set_status 3: Setup ends, On Ice", pool, "set_status", { pool_status: 3 });
const [isPool, poolCode] = await Promise.all([
  chain.view<boolean>(BLEND.ids.pool_factory, "is_pool", { pool_address: pool }),
  chain.wasmHash(pool),
]);
need(isPool && poolCode === BLEND.hashes.pool, `Blend's factory says is_pool ${isPool}, the pool runs ${poolCode}`);
Object.assign(record, { contracts: { pool, price_source, second_source }, factory_is_pool: isPool });
save();

// ---------------------------------------------------------------- the lock, by the existing install script
const out = mkdtempSync(join(tmpdir(), "fb-blend-factory-")),
  installRecord = join(out, "install.json");
const said = execFileSync(
  process.execPath,
  [
    "scripts/install-lock.ts",
    "--pool",
    pool,
    "--second",
    second_source,
    "--ceiling",
    "XLM=100",
    "--wasm",
    LOCK_WASM,
    "--no-owner-protection-test-only",
    "--record",
    installRecord,
  ],
  {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, FIREBREAK_SECRET: owner.key.secret() }, // the owner's key goes to the child only, and is forgotten with this run
  },
);
console.log(said);
const install = JSON.parse(readFileSync(installRecord, "utf8")) as {
  contracts: { engine: string; lock: string };
  transactions: ({ hash: string } & Record<string, unknown>)[];
} & Record<string, unknown>;
rmSync(out, { recursive: true, force: true });
install.command = String(install.command).replace(/ --record \S+/, "");
install.transactions = install.transactions.map((t) => ({ ...t, link: txLink(t.hash) }));
const { lock, engine } = install.contracts;
Object.assign(record, { install });

// ---------------------------------------------------------------- read back, with every contract's code from the network
const ids = {
  blend_pool_factory: BLEND.ids.pool_factory,
  blend_backstop: BLEND.ids.backstop,
  pool,
  lock,
  engine,
  price_source,
  second_source,
};
const hashes = Object.fromEntries(
  await Promise.all(
    Object.entries(ids).map(async ([k, id]) => [
      k,
      { id, wasm_sha256: await chain.wasmHash(id), link: contractLink(id) },
    ]),
  ),
);
const [admin, config, installed, backstop] = await Promise.all([
  chain.view<string>(pool, "get_admin"),
  chain.view<{ min_collateral: bigint; status: number }>(pool, "get_config"),
  chain.view<boolean>(lock, "installed"),
  chain.view<{ blnd: bigint; usdc: bigint; q4w_pct: bigint; tokens: bigint }>(BLEND.ids.backstop, "pool_data", {
    pool,
  }),
]);
// Blend's backstop/src/backstop/pool.rs: a pool may leave On Ice when (BLND)^4 * USDC, in whole tokens, of its backstop is at least 1e25.
const product = (backstop.blnd / UNIT) ** 4n * (backstop.usdc / UNIT);
const read_back = {
  pool_code_is_blends: hashes.pool.wasm_sha256 === BLEND.hashes.pool,
  factory_code_is_blends: hashes.blend_pool_factory.wasm_sha256 === BLEND.hashes.pool_factory,
  lock_code: hashes.lock.wasm_sha256,
  pool_admin_is_lock: admin === lock,
  lock_installed: installed,
  min_collateral_is_closed: config.min_collateral === CLOSED,
  status: POOL_STATUS[config.status] ?? config.status,
  backstop: {
    blnd: String(backstop.blnd),
    usdc: String(backstop.usdc),
    product_whole_tokens: String(product),
    needed: "1e25",
    above_threshold: product >= 10n ** 25n,
  },
};
console.log("\nRead back", read_back);
Object.assign(record, { contracts: hashes, read_back });
save();
need(
  read_back.pool_code_is_blends &&
    read_back.factory_code_is_blends &&
    read_back.lock_code === LOCK_SHA &&
    read_back.pool_admin_is_lock &&
    installed &&
    read_back.min_collateral_is_closed,
  "a read-back check failed",
);

// ---------------------------------------------------------------- through the lock
const submit = (requests: Args[]): Args => ({
  from: borrower.address,
  spender: borrower.address,
  to: borrower.address,
  requests,
});
const loans: Record<string, unknown> = {};
const through = async (label: string, what: string, requests: Args[]) => {
  const s: Sent = await invoke(borrower, what, lock, "submit", submit(requests));
  loans[label] = { tx: s.hash, ok: s.ok, link: txLink(s.hash), answer: answerOf(s) };
  save();
  return answerOf(s);
};
let last = 0;
for (const [name, id] of [
  ["price source", price_source],
  ["second source", second_source],
])
  last = Math.max(
    last,
    (await invoke(borrower, `write honest prices into the ${name}`, id, "stage", { bad: false })).ledger,
  );
await settled(chain, last);
need(
  (await through("honest_collateral", "put up 100 XLM as collateral, through the lock", [
    { address: XLM, amount: 100n * UNIT, request_type: RequestType.SupplyCollateral },
  ])) === "Done",
  "the honest deposit was not Done",
);
const borrow = [{ address: XLM, amount: 10n * UNIT, request_type: RequestType.Borrow }];
// Blend refuses it in the dry run, so it never reaches a ledger: the answer is the dry run's error.
const dry = await chain
  .simulate(await chain.build(borrower.address, await chain.callOp(lock, "submit", submit(borrow)), "0"), "submit")
  .then(
    () => "no error",
    (e) => String(e).match(/Error\(Contract, #\d+\)/)?.[0] ?? String(e).slice(0, 200),
  );
loans.honest_borrow_dry_run = {
  answer: dry,
  note: "honest prices; the lock passes it on, and Blend's pool refuses to lend while it is On Ice: #1206 is InvalidPoolStatus",
};
save();
need(dry === "Error(Contract, #1206)", `the honest borrow ended with ${dry}`);
await settled(
  chain,
  (await invoke(borrower, "make the price source say a false price", price_source, "stage", { bad: true })).ledger,
);
const why = await through("false_price_borrow", "borrow 10 XLM at the false price, through the lock", borrow);
need(why === "Refused: Abnormal", `the borrow at the false price ended with ${why}`);
await invoke(borrower, "write honest prices again", price_source, "stage", { bad: false });
Object.assign(record, { loans, finished_at: new Date().toISOString() });
save();
console.log("\nLoans", loans, `\n${transactions.length + install.transactions.length} transactions. Record: ${FILE}`);
