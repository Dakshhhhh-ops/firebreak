// Two equal test pools on Blend's code read the same price source of ours, and we make it lie. The pool without a lock pays the loan.
// The pool with lock v3 refuses it, because the lock's second source for XLM is Reflector's real test-network feed, and Reflector disagrees.
//   node scripts/independent-check.ts      about 5 minutes. New Friendbot wallets only. Record: deployments/testnet-independent-check.json
// Reflector is read through our translator CCVN7DBW… (contracts/fixtures/reflector-name, deployments/testnet-reflector.json): it asks Reflector
// CCYOZJCO… for XLM by its short name and passes the answer on unchanged. The policy says require_ref, so the second source alone decides
// (contracts/firebreak-core/src/decide.rs: tripped = diverges, when require_ref). sUSDC, the money lent, has its own honest test feed as second source.
// Blend's factory and backstop are a fresh copy of Blend's code (new-pool.ts blend()), so that a Friendbot wallet can pay the backstop and the pools lend.
import {
  Asset,
  Operation,
  PASSPHRASE,
  POOL_STATUS,
  RequestType,
  sha256,
  stellarAsset,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DOLLAR, UNIT, answerOf, doorPolicy, settled, testFeed } from "./door-lib.ts";
import { DEPLOYMENTS, ROOT, keep, saveRecord, txLink, contractLink, type TxEntry } from "./lib.ts";
import { BLEND_CODE, blend, chain, create, invoke, journal, putCode, saltOf, step, wallet } from "./new-pool.ts";

const need = (ok: unknown, why: string): void => {
  if (!ok) throw new Error(`unexpected: ${why}`);
};
await chain.assertTestnet();
const FILE = join(DEPLOYMENTS, "testnet-independent-check.json"),
  FEED = "deployments/wasm/thin_market_oracle.wasm",
  XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const REFLECTOR = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  TRANSLATOR = "CCVN7DBWTPJLSXJRJ3QRGTGKFDSKIUZK3SEN7KB2DBPH5T546PZCG64W";
const LOCK_WASM = "deployments/wasm/firebreak_door_v3.wasm",
  LOCK_SHA = "5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142",
  ENGINE_WASM = "deployments/wasm/firebreak_policy.wasm";
need(sha256(readFileSync(join(ROOT, LOCK_WASM))) === LOCK_SHA, `${LOCK_WASM} is not lock v3`);
const transactions: ({ by: string; what: string; link: string } & TxEntry)[] = [];
journal.keep = (by, what, sent) => {
  transactions.push({ by: by.name, what, ...keep(sent), link: txLink(sent.hash) });
};
const record: Record<string, unknown> = {
  network: "testnet",
  passphrase: PASSPHRASE,
  started_at: new Date().toISOString(),
  command: "node scripts/independent-check.ts",
  note: "TEST ONLY. Two equal pools on Blend's code with our price source, which we make lie. The lock's second source for XLM is Reflector's real test-network feed. Unaudited, used by nobody. Every wallet is a new Friendbot account; no key is kept.",
  transactions,
};
const save = () => saveRecord(record, FILE);
const reflector = async () => {
  const p = await chain.view<{ price: bigint; timestamp: bigint }>(REFLECTOR, "lastprice", {
    asset: { tag: "Other", values: ["XLM"] },
  });
  return { price: p.price, timestamp: Number(p.timestamp), age_s: Math.round(Date.now() / 1000) - Number(p.timestamp) };
};
const now = await reflector();
need(now.age_s < 360, `Reflector's newest XLM price is ${now.age_s} s old; try again in a few minutes`);
const through = await chain.view<{ price: bigint }>(TRANSLATOR, "lastprice", {
  asset: { tag: "Stellar", values: [XLM] },
});
need(through.price === now.price, `the translator says ${through.price}, Reflector ${now.price}`);

// ---------------------------------------------------------------- Blend's code, money, our price sources
const [helper, publisher, borrower] = await Promise.all(["helper", "publisher", "borrower"].map(wallet));
Object.assign(record, {
  accounts: { helper: helper.address, publisher: publisher.address, borrower: borrower.address },
});
for (const path of [...BLEND_CODE, FEED]) await putCode(helper, `upload ${path.split("/").at(-1)}`, path);
const { pool_factory, insurance_fund } = await blend(helper, 2);
const usdc = new Asset("sUSDC", helper.address).contractId(PASSPHRASE);
// Our price source starts at Reflector's own XLM price. Its false price is ten times that.
const price_source = await create(publisher, "create our price source", FEED, testFeed(publisher.address));
await invoke(publisher, "set what our price source may say", price_source, "allow_staging", {
  prices: [
    { asset: stellarAsset(XLM), normal: now.price, bad: 10n * now.price },
    { asset: stellarAsset(usdc), normal: DOLLAR, bad: DOLLAR },
  ],
});
const usdc_second = await create(publisher, "create the second source for sUSDC", FEED, testFeed(publisher.address));
await invoke(publisher, "set what the sUSDC second source may say", usdc_second, "allow_staging", {
  prices: [{ asset: stellarAsset(usdc), normal: DOLLAR, bad: DOLLAR }],
});
let last = 0;
for (const [name, id] of [
  ["our price source", price_source],
  ["the sUSDC second source", usdc_second],
])
  last = Math.max(
    last,
    (await invoke(publisher, `write honest prices into ${name}`, id, "stage", { bad: false })).ledger,
  );

// ---------------------------------------------------------------- two equal pools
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
const pools: Record<"control" | "protected", string> = { control: "", protected: "" };
for (const side of ["control", "protected"] as const) {
  pools[side] = String(
    (
      await invoke(helper, `deploy the ${side} pool`, pool_factory, "deploy", {
        admin: helper.address,
        name: side,
        salt: saltOf(`${helper.address}/${side}`),
        oracle: price_source,
        backstop_take_rate: 1_000_000,
        max_positions: 4,
        min_collateral: DOLLAR,
      })
    ).value,
  );
  for (const [sym, token] of [
    ["XLM", XLM],
    ["sUSDC", usdc],
  ]) {
    await invoke(helper, `${side}: queue_set_reserve ${sym}`, pools[side], "queue_set_reserve", {
      asset: token,
      metadata: reserve,
    });
    await invoke(helper, `${side}: set_reserve ${sym}`, pools[side], "set_reserve", { asset: token });
  }
  await invoke(helper, `${side}: 50 exchange-pool shares on the backstop`, insurance_fund, "deposit", {
    from: helper.address,
    pool_address: pools[side],
    amount: 50n * UNIT,
  });
}

// ---------------------------------------------------------------- lock v3 in front of the protected pool
await putCode(helper, "upload firebreak_policy.wasm", ENGINE_WASM);
await putCode(helper, "upload firebreak_door_v3.wasm", LOCK_WASM);
const engine = await create(helper, "create the policy engine", ENGINE_WASM, {
  dao: helper.address,
  guardian: helper.address,
});
const lock = await create(helper, "create lock v3 for the protected pool", LOCK_WASM, {
  owner: helper.address,
  pool: pools.protected,
  engine,
});
const policies = {
  XLM: {
    ...doorPolicy(price_source, XLM, [{ source: { Sep40: [TRANSLATOR, { Stellar: XLM }] }, max_age: 600 }], {
      require_ref: true,
    }),
    min_history: 18,
  },
  sUSDC: {
    ...doorPolicy(price_source, usdc, [{ source: { Sep40: [usdc_second, { Stellar: usdc }] }, max_age: 600 }], {
      require_ref: true,
    }),
    min_history: 18,
  },
};
for (const [sym, token] of [
  ["XLM", XLM],
  ["sUSDC", usdc],
] as const) {
  await invoke(
    helper,
    `set_policy ${sym}: second source ${sym === "XLM" ? "Reflector's real feed" : "our honest sUSDC feed"}`,
    engine,
    "set_policy",
    { pool: pools.protected, asset: token, policy: policies[sym] as Args },
  );
  await invoke(helper, `set_rule ${sym}`, lock, "set_rule", { asset: token, cap: 1_000n * UNIT, max_gap_bps: 100 });
}
await invoke(helper, "propose_admin: the lock", pools.protected, "propose_admin", { new_admin: lock });
await invoke(helper, "install the lock", lock, "install");

// ---------------------------------------------------------------- open both, lend 10,000 sUSDC to each
await invoke(helper, "control: set_status 3", pools.control, "set_status", { pool_status: 3 });
await invoke(helper, "protected: set_status 3, through the lock", lock, "set_status", { pool_status: 3 });
for (const side of ["control", "protected"] as const) {
  await invoke(helper, `${side}: update_status`, pools[side], "update_status");
  await invoke(helper, `${side}: lend 10,000 sUSDC`, pools[side], "submit", {
    from: helper.address,
    spender: helper.address,
    to: helper.address,
    requests: [{ address: usdc, amount: 10_000n * UNIT, request_type: RequestType.Supply }],
  });
}
const status = Object.fromEntries(
  await Promise.all(
    Object.entries(pools).map(async ([k, p]) => [
      k,
      POOL_STATUS[(await chain.view<{ status: number }>(p, "get_config")).status],
    ]),
  ),
);
need(status.control === "Active" && status.protected === "Active", `the pools are ${JSON.stringify(status)}`);
const ids = {
  pool_factory,
  insurance_fund,
  control_pool: pools.control,
  protected_pool: pools.protected,
  lock,
  engine,
  price_source,
  usdc_second,
  reflector_translator: TRANSLATOR,
  reflector: REFLECTOR,
};
const contracts = Object.fromEntries(
  await Promise.all(
    Object.entries(ids).map(async ([k, id]) => [
      k,
      { id, wasm_sha256: await chain.wasmHash(id), link: contractLink(id) },
    ]),
  ),
);
Object.assign(record, { contracts, tokens: { XLM, sUSDC: usdc }, status, policies });
save();
need(
  contracts.control_pool.wasm_sha256 === contracts.protected_pool.wasm_sha256 &&
    contracts.lock.wasm_sha256 === LOCK_SHA,
  "the pools or the lock run other code",
);

// ---------------------------------------------------------------- the loans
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
const req = (collateral: bigint, borrow: bigint): Args => ({
  from: borrower.address,
  spender: borrower.address,
  to: borrower.address,
  requests: [
    ...(collateral ? [{ address: XLM, amount: collateral * UNIT, request_type: RequestType.SupplyCollateral }] : []),
    { address: usdc, amount: borrow * UNIT, request_type: RequestType.Borrow },
  ],
});
const check = async () => {
  const c = await chain.view<Record<string, unknown>>(engine, "check", { pool: pools.protected, asset: XLM });
  return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, typeof v === "bigint" ? String(v) : v]));
};
const loans: Record<string, unknown> = {};
const loan = async (label: string, what: string, to: string, args: Args) => {
  const r = await reflector(),
    s: Sent = await invoke(borrower, what, to, "submit", args);
  loans[label] = {
    tx: s.hash,
    ok: s.ok,
    link: txLink(s.hash),
    answer: answerOf(s),
    reflector_price: String(r.price),
    reflector_age_s: r.age_s,
    engine_check_xlm: await check(),
  };
  save();
  return answerOf(s);
};
const dry = async (to: string, args: Args) =>
  chain.simulate(await chain.build(borrower.address, await chain.callOp(to, "submit", args), "0"), "submit").then(
    () => "no error",
    (e) => String(e).match(/Error\(Contract, #\d+\)/)?.[0] ?? String(e).slice(0, 200),
  );
await settled(chain, last);
// 100 XLM is worth about 11 dollars at Reflector's price, and 50 sUSDC can't be borrowed against it. At ten times the price it can.
const honestLimit = await dry(pools.control, req(100n, 50n));
loans.control_50_at_honest_price_dry_run = {
  answer: honestLimit,
  note: "Blend's own health check, #1205: 100 XLM doesn't cover 50 sUSDC at the honest price. A dry run, so no ledger entry",
};
need(honestLimit === "Error(Contract, #1205)", `50 sUSDC at the honest price ended with ${honestLimit}`);
need(
  (await loan(
    "protected_honest",
    "protected: 100 XLM collateral, borrow 5 sUSDC, through the lock",
    lock,
    req(100n, 5n),
  )) === "Done",
  "the honest loan was not paid",
);
await settled(
  chain,
  (await invoke(borrower, "make our price source lie: XLM ten times too high", price_source, "stage", { bad: true }))
    .ledger,
);
need(
  (await loan(
    "control_false",
    "control: 100 XLM collateral, borrow 50 sUSDC at the false price",
    pools.control,
    req(100n, 50n),
  )) === "Done",
  "the pool without the lock did not pay",
);
const why = await loan(
  "protected_false",
  "protected: borrow 50 sUSDC at the false price, through the lock",
  lock,
  req(0n, 50n),
);
need(
  why === "Refused: Abnormal" || why === "contract #8",
  `the protected pool's loan at the false price ended with ${why}`,
);
await settled(
  chain,
  (await invoke(borrower, "our price source honest again", price_source, "stage", { bad: false })).ledger,
);
need(
  (await loan("protected_honest_after", "protected: borrow 1 more sUSDC, through the lock", lock, req(0n, 1n))) ===
    "Done",
  "the honest loan after was not paid",
);
const balance = await chain.view<bigint>(usdc, "balance", { id: borrower.address });
Object.assign(record, { loans, borrower_susdc: String(balance), finished_at: new Date().toISOString() });
save();
console.log(
  "\nLoans",
  loans,
  `\nThe borrower holds ${Number(balance) / 1e7} sUSDC. ${transactions.length} transactions. Record: ${FILE}`,
);
