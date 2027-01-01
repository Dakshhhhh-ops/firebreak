// Rehearses option B of mainnet-prepare.ts on the test network, the way you would run it on mainnet: a new Friendbot account plays you,
// runs the preparer, signs and sends what it wrote, and runs it again, until it prints "done: the pool's admin is the lock". Then it reads back
// what the lock and the pool say, pays the backstop, opens the pool and tries a loan past the lock and one through it.
//   node scripts/mainnet-rehearsal.ts --network testnet     about 5 minutes. Refuses any other network: it signs, and mainnet-prepare.ts never does
// Blend's factory and backstop are a fresh copy of new-pool.ts's stand-ins (Blend's own code, our test money and test price sources), so that the
// backstop can be paid: the helper that makes them holds the exchange-pool shares. Every transaction goes to deployments/evidence, and the record,
// without any key, to deployments/testnet-mainnet-rehearsal.json.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import {
  Asset,
  Operation,
  PASSPHRASE,
  POOL_STATUS,
  RequestType,
  TransactionBuilder,
  type Args,
} from "../packages/sdk/src/index.ts";
import { BLEND_REFUSES, CLOSED, UNIT, answerOf, settled } from "./door-lib.ts";
import { DEPLOYMENTS, ROOT, allowanceLike, keep, saveRecord, signWith, txLink, type TxEntry } from "./lib.ts";
import { chain, invoke, journal, standIns, step, wallet, type Wallet } from "./new-pool.ts";

const { values: o } = parseArgs({ options: { network: { type: "string" } } });
if (o.network !== "testnet")
  throw new Error(
    "usage: node scripts/mainnet-rehearsal.ts --network testnet. It signs and sends, so it runs on the test network only",
  );
await chain.assertTestnet();
const need = (ok: unknown, why: string): void => {
  if (!ok) throw new Error(`unexpected: ${why}`);
};

const FILE = join(DEPLOYMENTS, "testnet-mainnet-rehearsal.json"),
  started_at = new Date().toISOString();
const transactions: ({ by: string; what: string } & TxEntry)[] = [];
journal.keep = (by, what, sent) => {
  transactions.push({ by: by.name, what, ...keep(sent) });
};
const record: Record<string, unknown> = {
  network: "testnet",
  passphrase: PASSPHRASE,
  started_at,
  command: "node scripts/mainnet-rehearsal.ts --network testnet",
  transactions,
};
const save = () => saveRecord(record, FILE);

console.log(
  "Blend on the test network: a fresh copy of the factory and backstop with Blend's code, test money and three test price sources",
);
const [user, helper, publisher] = await Promise.all(["user", "helper", "publisher"].map(wallet));
const there = await standIns(helper, publisher);
Object.assign(record, { user: user.address, contracts: there });
save(); // the preparer reads the stand-ins from here

// ---------------------------------------------------------------- the user's loop: prepare, sign, send, again
const out = mkdtempSync(join(tmpdir(), "fb-rehearsal-")),
  rounds: { round: number; written: string[] }[] = [],
  seen = new Set<string>();
let done = "";
for (let round = 1; !done; round++) {
  need(round <= 8, "more than 8 rounds: option B needs 6 at most");
  const said = execFileSync(
    process.execPath,
    [
      "scripts/mainnet-prepare.ts",
      "--network",
      "testnet",
      "--option",
      "b",
      "--source",
      user.address,
      "--out",
      out,
      "--stand-ins",
      relative(ROOT, FILE),
    ],
    { cwd: ROOT, encoding: "utf8" },
  );
  done = said.split("\n").find((l) => l.startsWith("done: the pool's admin is the lock")) ?? "";
  if (done) {
    console.log(`\nround ${round}: ${done}`);
    break;
  }
  const files = readdirSync(out)
    .filter((f) => f.endsWith(".xdr"))
    .sort((a, b) => parseInt(a) - parseInt(b));
  need(files.length, `round ${round}: the preparer wrote nothing and is not done:\n${said}`);
  console.log(`\nround ${round}: the preparer wrote ${files.length}, the user signs and sends them`);
  rounds.push({ round, written: files });
  let last = 0;
  for (const f of files) {
    const label = f.replace(/^\d+-|\.xdr$/g, "");
    need(!seen.has(label), `${label} was written twice: the preparer misread what is on the network`);
    seen.add(label);
    const tx = TransactionBuilder.fromXDR(readFileSync(join(out, f), "utf8").trim(), PASSPHRASE) as Parameters<
      typeof chain.submit
    >[0];
    tx.sign(user.key);
    const sent = await chain.submit(tx),
      entry = keep(sent);
    transactions.push({ by: "user", what: `round ${round}: ${label}`, ...entry });
    console.log(`  ${label.padEnd(44)} ${sent.ok ? "ok" : `FAILED ${entry.error ?? ""}`}  ${txLink(sent.hash)}`);
    need(sent.ok, `${label} failed on the ledger: ${sent.hash}`);
    last = sent.ledger;
  }
  await settled(chain, last); // the next run must read a node that has these
}
rmSync(out, { recursive: true, force: true });
const [, pool, lock, engine] = done.match(/Pool (C\w{55}), lock (C\w{55}), engine (C\w{55})/)!;
Object.assign(record, { rounds, contracts: { ...there, pool, lock, engine } });
save();

// ---------------------------------------------------------------- read back
const tokens = { XLM: there.xlm, USDC: there.usdc };
const [admin, lockPool, installed, config, assets, ...policies] = await Promise.all([
  chain.view<string>(pool, "get_admin"),
  chain.view<string>(lock, "pool"),
  chain.view<boolean>(lock, "installed"),
  chain.view<{ min_collateral: bigint; status: number }>(pool, "get_config"),
  chain.view<string[]>(engine, "assets", { pool }),
  ...Object.values(tokens).map((asset) => chain.view<unknown>(engine, "policy", { pool, asset })),
]);
const read_back = {
  pool_admin_is_lock: admin === lock,
  lock_pool_is_pool: lockPool === pool,
  lock_installed: installed,
  engine_assets: assets,
  engine_has_policies: policies.every(Boolean) && Object.values(tokens).every((t) => assets.includes(t)),
  min_collateral: String(config.min_collateral),
  min_collateral_is_closed: config.min_collateral === CLOSED,
  status_after_install: POOL_STATUS[config.status] ?? config.status,
};
console.log("\nRead back", read_back);
Object.assign(record, { read_back });
save();
const {
  pool_admin_is_lock: a1,
  lock_pool_is_pool: a2,
  lock_installed: a3,
  engine_has_policies: a4,
  min_collateral_is_closed: a5,
} = read_back;
need(a1 && a2 && a3 && a4 && a5, "a read-back check failed");

// ---------------------------------------------------------------- open the pool and try a loan past the lock and through it
const me: Wallet = { name: "user", key: user.key, address: user.address };
await invoke(helper, "deposit 100 exchange-pool shares on the backstop for the pool", there.insurance_fund, "deposit", {
  from: helper.address,
  pool_address: pool,
  amount: 100n * UNIT,
});
await invoke(me, "set_status 3 on the lock: Setup ends", lock, "set_status", { pool_status: 3 });
await invoke(helper, "update_status on the pool: Blend sees the backstop", pool, "update_status");
const { status } = await chain.view<{ status: number }>(pool, "get_config");
need(status === 1, `the pool is ${POOL_STATUS[status]} after update_status`);
await invoke(helper, "lend 10,000 sUSDC to the pool", pool, "submit", {
  from: helper.address,
  spender: helper.address,
  to: helper.address,
  requests: [{ address: there.usdc, amount: 10_000n * UNIT, request_type: RequestType.Supply }],
});
const borrower = await wallet("borrower");
await step(borrower, "get ready to receive sUSDC", () =>
  chain.deliver(async () => {
    const tx = await chain.build(
      borrower.address,
      Operation.changeTrust({ asset: new Asset("sUSDC", helper.address) }),
    );
    tx.sign(borrower.key);
    return tx;
  }, "changeTrust"),
);
let last = 0;
for (const [what, src] of [
  ["the price source", there.price_source],
  ["the second one", there.second_price_source],
  ["the third one", there.third_price_source],
])
  last = Math.max(
    last,
    (await invoke(borrower, `write normal prices into ${what}`, src, "stage", { bad: false })).ledger,
  );
await settled(chain, last);
const loan: Args = {
  from: borrower.address,
  spender: borrower.address,
  to: borrower.address,
  requests: [
    { address: there.xlm, amount: 153n * UNIT, request_type: RequestType.SupplyCollateral },
    { address: there.usdc, amount: 10n * UNIT, request_type: RequestType.Borrow },
  ],
};
const cost = await allowanceLike(chain, borrower.address, lock, [{ fn: "submit", args: loan }]);
const past = await step(borrower, "ask the pool for 10 sUSDC with 153 XLM, past the lock", async () =>
  chain.submit(await signWith(chain, borrower.key, pool, "submit", loan, cost)),
);
const through = await step(borrower, "ask the lock for 10 sUSDC with 153 XLM", () =>
  chain.invoke(borrower.key, lock, "submit", loan),
);
const got = await chain.view<bigint>(there.usdc, "balance", { id: borrower.address });
const loans = {
  status: POOL_STATUS[status],
  past_the_lock: { hash: past.hash, answer: answerOf(past), expected: BLEND_REFUSES },
  through_the_lock: { hash: through.hash, answer: answerOf(through), expected: "Done" },
  borrower_susdc: String(got),
};
console.log("\nLoans", loans);
Object.assign(record, { loans, finished_at: new Date().toISOString() });
save();
need(
  loans.past_the_lock.answer === BLEND_REFUSES && loans.through_the_lock.answer === "Done" && got === 10n * UNIT,
  "the loans did not come out as the rules say",
);
console.log(`\n${transactions.length} transactions, all saved in deployments/evidence. Record: ${FILE}`);
