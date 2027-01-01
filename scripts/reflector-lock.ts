// The deployed lock's code in front of a pool on Blend's code, with Reflector's real test-network feed as the first price source.
// Everything is recorded in deployments/testnet-reflector-lock.json.
//   node scripts/reflector-lock.ts      makes what is missing (finished steps are skipped), then a new borrower and three loans through the lock:
//                                       honest, our second source false, honest again. Every run is kept in the record under runs.
//   node scripts/reflector-lock.ts --code firebreak_door_v3.wasm --sha256 5b65c0b3… --record testnet-reflector-lock-v3.json
//                                       the same with other lock code from deployments/wasm, checked against its sha256, in its own record.
// The lock is a NEW instance of the deployed lock's code (sha256 3e0ff529…): a lock is bound to one pool when it is made, so the deployed
// lock CCANNQ2T… can't be put in front of another pool. The pool has one reserve, testnet XLM, lent against XLM, because our
// reflector-name translator gives a price for one token only. So the price never changes whether a loan is covered; it decides only
// whether the lock lets it through. Reflector is read through contracts/fixtures/reflector-name, already deployed for testnet-reflector.json.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  Chain,
  Keypair,
  PASSPHRASE,
  RequestType,
  sha256,
  stellarAsset,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
import {
  DEPLOYMENTS,
  ROOT,
  fund,
  keep,
  loadKeys,
  loadRecord,
  saveRecord,
  type ContractEntry,
  type Role,
  type TxEntry,
} from "./lib.ts";
import { DOLLAR, UNIT, answerOf, createOp, doorPolicy, testFeed } from "./door-lib.ts";
import { cost, type Cost } from "./worst-price-log.ts";

const { values: o } = parseArgs({
  options: {
    code: { type: "string", default: "firebreak_door_worst_price.wasm" },
    sha256: { type: "string" },
    record: { type: "string", default: "testnet-reflector-lock.json" },
  },
});
export const FILE = join(DEPLOYMENTS, o.record);
// As in reflector-testnet.ts, which can't be imported: it runs when loaded.
const REFLECTOR = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  REFLECTOR_RECORD = join(DEPLOYMENTS, "testnet-reflector.json");
/** The code of the deployed lock, the default build with the worst-price rule. */
const RULE = o.sha256 ?? "3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926",
  SHORT = `${RULE.slice(0, 8)}…`;
if (o.code !== "firebreak_door_worst_price.wasm" && (!o.sha256 || o.record === "testnet-reflector-lock.json"))
  throw new Error("--code needs --sha256 and its own --record");
interface Loan {
  label: string;
  tx: string;
  ok: boolean;
  answer: string;
  reflector: { price: string; timestamp: number; age_s: number };
  second: "honest" | "false";
  cost: Cost;
}
interface Run {
  borrower: string;
  started: string;
  loans: Loan[];
}
interface Rec {
  network: "testnet";
  passphrase: string;
  note: string;
  salt: string;
  accounts: Record<string, string>;
  contracts: Record<string, ContractEntry>;
  transactions: Record<string, TxEntry>;
  policy?: unknown;
  runs: Run[];
}

const chain = new Chain(),
  keys = loadKeys(),
  pub = (r: Role) => keys[r].publicKey();
await chain.assertTestnet();
function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unexpected: ${what}`);
}
const shared = loadRecord()!,
  translator = loadRecord<{ contracts: Record<string, ContractEntry> }>(REFLECTOR_RECORD)!.contracts.reflector_xlm;
const XLM = shared.twins!.contracts.collateral.id;
check(XLM === "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", "XLM is not the native token");
const rec: Rec = loadRecord<Rec>(FILE) ?? {
  network: "testnet",
  passphrase: PASSPHRASE,
  salt: randomBytes(16).toString("hex"),
  note: `TEST ONLY. A new instance of the lock code ${SHORT} in front of a pool on Blend's code. The first price source is Reflector's real test-network feed, the second is ours, and we made it lie. Unaudited, used by nobody.`,
  accounts: { deployer: pub("deployer"), dao: pub("dao") },
  contracts: {
    token_xlm: {
      id: XLM,
      wasm_sha256: null,
      tx: null,
      note: "The test network's own XLM, the pool's only reserve: lent against itself.",
    },
    reflector_xlm: {
      ...translator,
      note: `OURS, from testnet-reflector.json. Asks Reflector's test-network feed ${REFLECTOR} for XLM by its short name, and passes the answer on unchanged. The pool's oracle and the lock's first source.`,
    },
  },
  transactions: {},
  runs: [],
};
for (const [r, a] of Object.entries(rec.accounts))
  check(pub(r as Role) === a, `the ${r} key is not the one in ${FILE}`);
const id = (n: string) => (rec.contracts[n] ?? shared.contracts[n]).id;
const salt = (n: string) => Buffer.from(sha256(Buffer.from(`${rec.salt}/${n}`)), "hex");
const wasm = (name: string) => readFileSync(join(DEPLOYMENTS, "wasm", name));
const step = async (name: string, run: () => Promise<Sent>, note?: string) => {
  if (rec.transactions[name]) return;
  const sent = await run();
  rec.transactions[name] = keep(sent, note);
  if (/^deploy_/.test(name))
    ((rec.contracts[name.slice(7)].id = String(sent.value)), (rec.contracts[name.slice(7)].tx = sent.hash));
  saveRecord(rec, FILE);
  console.log(`  ${name.padEnd(30)} ${sent.ok ? "ok    " : "failed"} ${sent.hash}`);
  check(sent.ok, `${name} failed: ${rec.transactions[name].error}`);
};
const call = (name: string, role: Role, on: string, fn: string, args: Args = {}, note?: string) =>
  step(name, () => chain.invoke(keys[role], id(on), fn, args), note);
const create = async (name: string, code: Buffer, args: Args, note: string) => {
  rec.contracts[name] ??= { id: "", wasm_sha256: sha256(code), tx: null, note };
  await step(`deploy_${name}`, () =>
    chain.send(keys.deployer, createOp(pub("deployer"), code, salt(name), args), `deploy ${name}`),
  );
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

// ---------------------------------------------------------------- what is missing
const lockCode = wasm(o.code);
check(sha256(lockCode) === RULE, `deployments/wasm/${o.code} is not the lock ${SHORT}`);
await create(
  "second",
  wasm("thin_market_oracle.wasm"),
  testFeed(pub("deployer")),
  "OUR TEST FEED, the lock's second source. Anyone can call stage(bad) to make its newest XLM price ten times too high.",
);
await call(
  "second_staging",
  "deployer",
  "second",
  "allow_staging",
  { prices: [{ asset: stellarAsset(XLM), normal: BigInt(now.price), bad: 10n * BigInt(now.price) }] },
  "the normal price is Reflector's at the start",
);
await create(
  "engine",
  wasm("firebreak_policy.wasm"),
  { dao: pub("dao"), guardian: pub("dao") },
  "Our price check for the lock, unchanged. In Shadow mode only, and its guardian is a plain account, so it can never stop the pool.",
);
const LP = 100_000_000n * UNIT;
if (!rec.transactions.comet_join) {
  const live_until = (await chain.server.getLatestLedger()).sequence + 17_280;
  for (const t of ["token_blnd", "token_usdc"] as const)
    await step(`approve_${t}`, () =>
      chain.invoke(keys.deployer, shared.contracts[t].id, "approve", {
        from: pub("deployer"),
        spender: id("comet"),
        amount: 300n * LP,
        live_until_ledger: live_until,
        expiration_ledger: live_until,
      }),
    );
}
await call("comet_join", "deployer", "comet", "join_pool", {
  pool_amount_out: 2n * LP,
  max_amounts_in: [42n * LP, 2n * LP],
  user: pub("deployer"),
});
rec.contracts.pool ??= {
  id: "",
  wasm_sha256: sha256(readFileSync(join(ROOT, "vendor/blend-v2/pool.wasm"))),
  tx: null,
  note: "Real Blend v2 pool WASM from the factory in testnet.json. Its oracle is the translator, so it reads Reflector's price. Its admin is the lock.",
};
await step("deploy_pool", () =>
  chain.invoke(keys.dao, id("pool_factory"), "deploy", {
    admin: pub("dao"),
    name: "Reflector lock",
    salt: salt("pool"),
    oracle: id("reflector_xlm"),
    backstop_take_rate: 1_000_000,
    max_positions: 4,
    min_collateral: DOLLAR,
  }),
);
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
await call("pool_queue_token_xlm", "dao", "pool", "queue_set_reserve", { asset: XLM, metadata: reserve });
await call("pool_reserve_token_xlm", "dao", "pool", "set_reserve", { asset: XLM });
await call("pool_backstop", "deployer", "backstop", "deposit", {
  from: pub("deployer"),
  pool_address: id("pool"),
  amount: LP,
});
await call("pool_on_ice", "dao", "pool", "set_status", { pool_status: 3 }, "leaves Setup");
await call("pool_active", "dao", "pool", "update_status", {}, "Blend checks the backstop and sets Active");
await step(
  "pool_supply",
  async () => {
    const lender = Keypair.random(),
      who = lender.publicKey();
    await fund(chain, who);
    return chain.invoke(lender, id("pool"), "submit", {
      from: who,
      spender: who,
      to: who,
      requests: [{ address: XLM, amount: 9_900n * UNIT, request_type: RequestType.Supply }],
    });
  },
  "a new wallet lends 9,900 XLM from the faucet; nobody keeps its key",
);
await create(
  "lock",
  lockCode,
  { owner: pub("dao"), pool: id("pool"), engine: id("engine") },
  `A NEW instance of the lock code (sha256 ${SHORT}), the pool's admin. Unaudited, on testnet only.`,
);
// As in worst-price.ts: the second source decides alone, and 18 of the 19 earlier rounds must be there.
rec.policy = {
  ...doorPolicy(id("reflector_xlm"), XLM, [{ source: { Sep40: [id("second"), { Stellar: XLM }] }, max_age: 600 }], {
    require_ref: true,
  }),
  min_history: 18,
};
await call(
  "policy_XLM",
  "dao",
  "engine",
  "set_policy",
  { pool: id("pool"), asset: XLM, policy: rec.policy as Args },
  "first source: Reflector through the translator; second: our feed",
);
await call("rule_XLM", "dao", "lock", "set_rule", { asset: XLM, cap: 1_000n * UNIT, max_gap_bps: 100 });
await call("propose", "dao", "pool", "propose_admin", { new_admin: id("lock") }, "hand-over, step 1");
await call(
  "install",
  "dao",
  "lock",
  "install",
  {},
  "hand-over, step 2. From here on every loan has to go through the lock",
);

// ---------------------------------------------------------------- three loans
const borrower = Keypair.random(),
  who = borrower.publicKey();
await fund(chain, who);
const run: Run = { borrower: who, started: new Date().toISOString(), loans: [] };
rec.runs.push(run);
const n = rec.runs.length;
const send = async (name: string, sent: Promise<Sent>, note?: string) => {
  const s = await sent;
  rec.transactions[`run${n}_${name}`] = keep(s, note);
  saveRecord(rec, FILE);
  console.log(`  run${n}_${name.padEnd(25)} ${answerOf(s).padEnd(18)} ${s.hash}`);
  return s;
};
const stage = (bad: boolean) =>
  send(
    bad ? "second_made_false" : `second_honest_${run.loans.length}`,
    chain.invoke(keys.deployer, id("second"), "stage", { bad }),
  );
/** 100 XLM as security the first time, and 10 XLM lent each time. */
const loan = async (label: string, second: Loan["second"], collateral: bigint): Promise<string> => {
  const requests = [
    ...(collateral ? [{ address: XLM, amount: collateral * UNIT, request_type: RequestType.SupplyCollateral }] : []),
    { address: XLM, amount: 10n * UNIT, request_type: RequestType.Borrow },
  ];
  const reflector_ = await reflector(),
    s = await send(
      label,
      chain.invoke(borrower, id("lock"), "submit", { from: who, spender: who, to: who, requests }),
      second === "false" ? "our second source says ten times the price" : undefined,
    );
  const answer = answerOf(s);
  run.loans.push({ label, tx: s.hash, ok: s.ok, answer, reflector: reflector_, second, cost: cost(s) });
  saveRecord(rec, FILE);
  // Reflector wrote a new round between the dry run and the network: the try stays in the record, and the loan is sent again.
  return answer === "storage exceeded_limit" ? loan(`${label}_again`, second, collateral) : answer;
};
await stage(false);
check((await loan("honest", "honest", 100n)) === "Done", "the honest loan was not paid");
await stage(true);
const why = await loan("refused", "false", 0n);
// The lock 3e0ff529… answers Abnormal; a later one may fail the call with its NotCovered (#8) first.
check(
  why === "Refused: Abnormal" || why === "contract #8",
  `the loan at the false second price ended with ${why}, not a refusal`,
);
await stage(false);
check((await loan("honest_after", "honest", 0n)) === "Done", "the honest loan after was not paid");
console.log(
  JSON.stringify(
    run.loans.map(({ label, tx, answer, reflector: r }) => ({
      label,
      tx,
      answer,
      reflector_price: r.price,
      age_s: r.age_s,
    })),
    null,
    2,
  ),
);
