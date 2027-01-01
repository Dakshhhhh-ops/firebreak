// The price door at a pool whose admin can only set the status, like Fixed v2.1 on mainnet. Everything is recorded in deployments/testnet-switch.json.
//   node scripts/switch.ts deploy   a pool of its own, its status admin with a 4-of-7 owner, two price feeds, a policy engine, the switch and the door.
//                                   The owners keep the pool. Finished steps are skipped, --fresh starts over
//   node scripts/switch.ts story    the recorded run: a bad price before, two calls in, the same price again, what still gets through, the owners' own choices, and one call out
//   With `blnt` behind it, both do the same with a copy of the code of mainnet's pool BLNT Fixed, which runs BLNT V3, a fork of Blend v2 (vendor/README.md).
//   Its record is deployments/testnet-switch-blnt.json. That story takes 20 minutes, because there a bad price has to last two rounds
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  POOL_STATUS,
  RequestType,
  SorobanDataBuilder,
  TESTNET_BID,
  TransactionBuilder,
  deployOp,
  rpc,
  sha256,
  sleep,
  stellarAsset,
  xdr,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
import {
  DEPLOYMENTS,
  FIXED_V2,
  ROOT,
  SIGNERS,
  THRESHOLD,
  allowanceLike,
  chainTime,
  creationOf,
  keep,
  loadKeys,
  loadRecord,
  multisigSend,
  saveRecord,
  signWith,
  type Role,
  type ScenarioStep,
  type TxEntry,
} from "./lib.ts";
import {
  BAD,
  DOLLAR,
  NORMAL,
  UNIT,
  WHY,
  answerOf,
  change,
  createOp,
  doorPolicy,
  patiently,
  testFeed,
  twoPools,
  upload,
  type DoorRecord,
  type Request,
} from "./door-lib.ts";

const BLNT = process.argv[3] === "blnt";
const FILE = join(DEPLOYMENTS, BLNT ? "testnet-switch-blnt.json" : "testnet-switch.json");
/** The pool on mainnet whose code `blnt` copies. Only read. */
const BLNT_FIXED = {
  pool: "CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7",
  status_admin: "CAEV4AKHVMUV3OKKVJBMDRF4JSQS4C5ZBIVWXPASQC3QVZJVIDEPMTEE",
};
const POOL_CODE = BLNT ? "vendor/blnt-v3/pool.wasm" : "vendor/blend-v2/pool.wasm";
const STATUS_ADMIN_CODE = BLNT
  ? "vendor/blnt-v3/pool_status_admin.wasm"
  : "vendor/pool-status-admin/pool_status_admin.wasm";
/** Blend's answer to a new loan while the pool is on ice or frozen, and to a deposit while it is frozen. */
const CLOSED = "contract #1206";
/** The pool's status while the door is closed: 4, frozen. The owners may choose 2, on ice. */
const REST = 4;

export interface SwitchStep extends ScenarioStep {
  /** `feed`: whoever writes the prices of the test feeds. */
  by: "owners" | "user" | "attacker" | "anyone" | "feed";
  answer: string;
  /** Which way a request went: straight at the pool, or through the door and the switch. */
  via?: "pool" | "door";
  /** The asset whose price didn't pass, and why, as the door returned them. */
  refused?: { asset: string; symbol: string; why: string };
  /** Index into `loans`, on February's loans. */
  loan?: number;
  /** What the pool paid out to the wallet, at normal prices. */
  usd?: number;
  /** Debt that the collateral left behind no longer covers, at normal prices. */
  lost_usd?: number;
}
/** What a transaction cost its sender and used of the network. The fee is what was charged in the end. */
export interface Cost {
  tx: string;
  fee_xlm: number;
  of_that_rent_xlm: number;
  instructions: number;
  entries_read: number;
  entries_written: number;
}
export interface SwitchRecord extends Omit<DoorRecord, "story"> {
  /** The pool on mainnet that this one is built like, and its admin. */
  copies: typeof FIXED_V2 | typeof BLNT_FIXED;
  owners: { account: string; signers: string[]; threshold: number };
  /** The pool's status while the door is closed, as given to the switch at its creation. */
  closed_status: number;
  story?: { note: string; started_at: string; finished_at?: string; steps: SwitchStep[]; setup: TxEntry[] };
  /** The same loan of 10 sUSDC, each time the first of a new user. */
  costs?: Record<"plain_pool" | "door_and_switch", Cost>;
}

const XLM_FEB = 16_093_480_931_573n; // Reflector's XLM price in the round before the big loan

const chain = new Chain();
await chain.assertTestnet();
const keys = loadKeys(),
  pub = (r: Role) => keys[r].publicKey();
function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unexpected: ${what}`);
}
/** Any ledger from now on would do, because the same call that offers the status admin also accepts it. */
const soon = async () => (await chain.server.getLatestLedger()).sequence + 100;

// ---------------------------------------------------------------- deploy
async function deploy(): Promise<void> {
  const shared = loadRecord()!;
  if (process.argv.includes("--fresh") && loadRecord(FILE)) {
    const old = join(DEPLOYMENTS, "archive", new Date().toISOString().replace(/[:.]/g, "-"), basename(FILE));
    mkdirSync(dirname(old), { recursive: true });
    renameSync(FILE, old);
    console.log(`the previous record is now ${old}`);
  }
  const { loans, collateral, contracts: twins } = shared.twins!;
  const rec: SwitchRecord = loadRecord<SwitchRecord>(FILE) ?? {
    network: "testnet",
    passphrase: PASSPHRASE,
    salt: randomBytes(16).toString("hex"),
    accounts: Object.fromEntries(
      (["deployer", "dao", "supplier", "anyone", "multisig"] as const).map((r) => [r, pub(r)]),
    ),
    copies: BLNT ? BLNT_FIXED : FIXED_V2,
    owners: { account: pub("multisig"), signers: SIGNERS.map(pub), threshold: THRESHOLD },
    closed_status: REST,
    contracts: Object.fromEntries(
      [
        ["collateral", twins.collateral],
        ["token_usdc", twins.token_usdc],
        ["token_xlm", twins.token_xlm],
      ].map(([n, t]) => [
        n,
        { ...(t as object), tx: null, note: `${(t as { note: string }).note} The same token as in testnet.json.` },
      ]),
    ) as DoorRecord["contracts"],
    transactions: {},
    loans,
    collateral,
    small_loan: String(10n * UNIT),
    prices: { normal: Number(NORMAL) / 1e14, bad: Number(BAD) / 1e14 },
    policy: {},
    rules: [],
    ceiling_reason: "",
  };
  for (const [r, a] of Object.entries(rec.accounts))
    check(pub(r as Role) === a, `the ${r} key is not the one in ${FILE}`);

  const id = (n: string) => (rec.contracts[n] ?? shared.contracts[n]).id;
  const salt = (n: string) => Buffer.from(sha256(Buffer.from(`${rec.salt}/${n}`)), "hex");
  const wasm = (name: string) =>
    readFileSync(name.startsWith("vendor/") ? join(ROOT, name) : join(DEPLOYMENTS, "wasm", name));
  const step = async (name: string, run: () => Promise<Sent>, note?: string) => {
    if (rec.transactions[name]) return;
    const sent = await run();
    rec.transactions[name] = keep(sent, note);
    if (/^deploy_/.test(name))
      ((rec.contracts[name.slice(7)].id = String(sent.value)), (rec.contracts[name.slice(7)].tx = sent.hash));
    saveRecord(rec, FILE);
    console.log(`  ${name.padEnd(28)} ${sent.hash}`);
  };
  const call = (name: string, role: Role, on: string, fn: string, args: Args = {}, note?: string) =>
    step(
      name,
      () =>
        role === "multisig" ? multisigSend(chain, keys, id(on), fn, args) : chain.invoke(keys[role], id(on), fn, args),
      note,
    );
  const create = async (name: string, from: string, args: Args, note: string) => {
    const code = wasm(from),
      wasm_sha256 = sha256(code);
    rec.contracts[name] ??= { id: "", wasm_sha256, tx: null, note };
    check(rec.contracts[name].wasm_sha256 === wasm_sha256, `${from} changed since ${name} was deployed; add --fresh`);
    await step(`deploy_${name}`, () =>
      chain.send(keys.deployer, createOp(pub("deployer"), code, salt(name), args), `deploy ${name}`),
    );
  };

  // The code of everything else is on testnet already, from deploy.ts and door.ts.
  await step("upload_firebreak_switch", () =>
    upload(chain, keys.deployer, "firebreak_switch", wasm("firebreak_switch.wasm")),
  );
  const feed = testFeed(pub("deployer"));
  await create(
    "feed_a",
    "thin_market_oracle.wasm",
    feed,
    "TEST FEED, the price source of the pool. Anyone can call stage(bad) to write 20 rounds of invented prices, the newest one bad. Not an oracle.",
  );
  await create(
    "feed_b",
    "thin_market_oracle.wasm",
    feed,
    "TEST FEED, the second source that the door asks. Anyone can refresh it with stage, but only with the normal prices. Not an oracle.",
  );
  const staged = (bad: bigint) => ({
    prices: [
      { asset: stellarAsset(id("collateral")), normal: NORMAL, bad },
      { asset: stellarAsset(id("token_usdc")), normal: DOLLAR, bad: DOLLAR },
      { asset: stellarAsset(id("token_xlm")), normal: XLM_FEB, bad: XLM_FEB },
    ],
  });
  await call("feed_a_staging", "deployer", "feed_a", "allow_staging", staged(BAD), "only these prices can be staged");
  await call(
    "feed_b_staging",
    "deployer",
    "feed_b",
    "allow_staging",
    staged(NORMAL),
    "its bad price is the normal one, so nobody can stage a wrong price here",
  );
  for (const f of ["feed_a", "feed_b"]) await call(`${f}_first_prices`, "anyone", f, "stage", { bad: false });

  const LP = 100_000_000n * UNIT,
    POT = 10_000_000n * UNIT;
  if (BLNT) {
    // What a pool of BLNT V3 needs around it: the contract that hands prices on to it, the insurance fund with the two exchange pools that value it, and the factory.
    const from = (n: string) => `vendor/blnt-v3/${n}.wasm`;
    for (const n of ["pool", "pool_factory", "backstop", "comet", "oracle_aggregator", "pool_status_admin"])
      await step(`upload_${n}`, () => upload(chain, keys.deployer, n, wasm(from(n))));
    await create(
      "price_contract",
      from("oracle_aggregator"),
      { admin: pub("deployer"), base: { tag: "Other", values: ["USD"] }, decimals: 7, max_age: 900n },
      "A copy of the code. Hands the prices of feed A on to the pool, but gives none for one round after a jump of more than 20% (60% for sXLM), the limits at BLNT Fixed.",
    );
    await call("price_contract_feed", "deployer", "price_contract", "add_oracle", { oracle_id: id("feed_a") });
    for (const [t, max_dev] of [
      ["token_usdc", 20],
      ["token_xlm", 60],
      ["collateral", 20],
    ] as const)
      await call(`price_contract_${t}`, "deployer", "price_contract", "add_asset", {
        asset: stellarAsset(id(t)),
        oracle_id: id("feed_a"),
        oracle_asset: stellarAsset(id(t)),
        max_dev,
      });
    // The fund asks its dollar whether it may still move it. Only a Stellar Asset Contract answers that, so the insurance is in tUSDC. Its issuer is the deployer, who needs no balance to pay in.
    rec.contracts.insurance_usdc = {
      ...shared.contracts.token_usdc,
      tx: null,
      note: `${shared.contracts.token_usdc.note} The insurance is paid in it. The same token as in testnet.json.`,
    };
    await call("mint_token_xlm_insurance", "deployer", "token_xlm", "mint", {
      to: pub("deployer"),
      amount: 1_000n * UNIT,
    });
    for (const t of ["insurance_usdc", "token_xlm"]) {
      await create(
        `exchange_${t}`,
        from("comet"),
        {},
        `A copy of the code. Trades tBLND, in the role of BLNT, against ${t === "insurance_usdc" ? "tUSDC" : "sXLM"}. The insurance fund takes its shares and values them by it.`,
      );
      await call(`exchange_${t}_init`, "deployer", `exchange_${t}`, "init", {
        controller: pub("deployer"),
        tokens: [id("token_blnd"), id(t)],
        weights: [8_000_000n, 2_000_000n],
        balances: [1_000n * UNIT, 25n * UNIT],
        swap_fee: 30_000n,
      });
    }
    // The fund and the factory name each other. An address depends only on who creates the contract and on the salt, so this one is known before.
    const { id: pool_factory } = creationOf(
      (
        await chain.build(
          pub("deployer"),
          deployOp(pub("deployer"), sha256(wasm(from("pool_factory"))), salt("pool_factory"), []),
          "0",
        )
      ).toXDR(),
    )!;
    await create(
      "backstop",
      from("backstop"),
      {
        blnt_usdc_token: id("exchange_insurance_usdc"),
        blnt_xlm_token: id("exchange_token_xlm"),
        emitter: id("emitter"),
        blnt_token: id("token_blnd"),
        usdc_token: id("insurance_usdc"),
        xlm_token: id("token_xlm"),
        pool_factory,
        drop_list: [],
      },
      "A copy of the code: the insurance fund. The pool asks it before every change of its status. What sends out new BLNT there is the emitter of Blend here, and that one serves another fund.",
    );
    await create(
      "pool_factory",
      from("pool_factory"),
      {
        pool_init_meta: {
          pool_hash: Buffer.from(sha256(wasm(POOL_CODE)), "hex"),
          backstop: id("backstop"),
          blnt_id: id("token_blnd"),
        },
      },
      "A copy of the code. Made the pool, and tells the insurance fund what the insurance of a pool consists of.",
    );
    check(id("pool_factory") === pool_factory, "the insurance fund does not know this factory");
  } else {
    if (!rec.transactions.comet_join) {
      const live_until = (await chain.server.getLatestLedger()).sequence + 17_280;
      for (const t of ["token_blnd", "token_usdc"])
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
      pool_amount_out: LP,
      max_amounts_in: [21n * LP, LP],
      user: pub("deployer"),
    });
  }
  for (const t of ["token_usdc", "token_xlm"])
    await call(`mint_${t}`, "deployer", t, "mint", { to: pub("supplier"), amount: POT });
  rec.contracts.pool ??= {
    id: "",
    wasm_sha256: sha256(wasm(POOL_CODE)),
    tx: null,
    note: `${BLNT ? "A copy of the published code of BLNT Fixed on the test network, set up by us, not that pool." : "Real Blend v2 pool WASM from the factory in testnet.json."} Its admin is the status admin, which can set its status and nothing else.`,
  };
  await step("deploy_pool", () =>
    chain.invoke(keys.dao, id("pool_factory"), "deploy", {
      admin: pub("dao"),
      name: "Admin can only set the status",
      salt: salt("pool"),
      oracle: id("feed_a"),
      backstop_take_rate: 1_000_000,
      max_positions: 4,
      min_collateral: DOLLAR,
      // The price contract uses 7 decimals. BLNT Fixed's insurance has these three parts too, and no contract that may forbid somebody to borrow.
      ...(BLNT && {
        name: "Copy of code, for a test",
        oracle: id("price_contract"),
        min_collateral: UNIT,
        backstop_config: ["BlntXlm", "BlntUsdc", "Usdc"].map((tag) => ({ asset: { tag }, take_rate_weight: 1 })),
        access_controller: undefined,
      }),
    }),
  );
  const reserve = {
    decimals: 7,
    c_factor: 0,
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
  };
  for (const [index, [t, more]] of (
    [
      ["token_usdc", {}],
      ["token_xlm", {}],
      ["collateral", { c_factor: 9_000_000, l_factor: 9_000_000 }],
    ] as const
  ).entries()) {
    await call(`queue_${t}`, "dao", "pool", "queue_set_reserve", {
      asset: id(t),
      metadata: { ...reserve, ...more, index },
    });
    await call(`reserve_${t}`, "dao", "pool", "set_reserve", { asset: id(t) });
  }
  if (BLNT)
    for (const tag of ["FirstLoss", "SecondLoss", "ThirdLoss"])
      await call(`backstop_${tag}`, "deployer", "backstop", "deposit", {
        tier: { tag },
        from: pub("deployer"),
        pool_address: id("pool"),
        amount: 50n * UNIT,
      });
  else
    await call("backstop", "deployer", "backstop", "deposit", {
      from: pub("deployer"),
      pool_address: id("pool"),
      amount: LP,
    });
  // From here on it is like Fixed v2.1 and BLNT Fixed: whoever set the pool up has given its admin role away for good.
  await create(
    "status_admin",
    STATUS_ADMIN_CODE,
    { owner: pub("multisig") },
    `The admin of the pool. Unmodified mainnet WASM of pool-status-admin. Its owner is the 4-of-7 multisig, or the switch while the door is in charge.${BLNT ? " The multisig is ours and says nothing about who owns BLNT Fixed." : ""}`,
  );
  await call(
    "propose_status_admin",
    "dao",
    "pool",
    "propose_admin",
    { new_admin: id("status_admin") },
    "the account that set up the pool gives it to the status admin",
  );
  await call(
    "accept_status_admin",
    "multisig",
    "status_admin",
    "accept_admin",
    { pool: id("pool") },
    "signed by 4 of 7",
  );
  await call(
    "open",
    "multisig",
    "status_admin",
    "set_status",
    { pool: id("pool"), pool_status: 0 },
    "signed by 4 of 7: the pool lends",
  );
  await call("supply", "supplier", "pool", "submit", {
    from: pub("supplier"),
    spender: pub("supplier"),
    to: pub("supplier"),
    requests: ["token_usdc", "token_xlm"].map((t) => ({
      address: id(t),
      amount: POT,
      request_type: RequestType.Supply,
    })),
  });

  await create(
    "engine",
    "firebreak_policy.wasm",
    { dao: pub("multisig"), guardian: pub("multisig") },
    "Judges the prices for the door. In Shadow mode only, and its guardian is a plain account, so it can never stop a pool.",
  );
  await create(
    "switch",
    "firebreak_switch.wasm",
    { owner: pub("multisig"), pool: id("pool"), closed_status: REST },
    "Stands between the door and the pool. Unaudited, on testnet only.",
  );
  await create(
    "door",
    "firebreak_door.wasm",
    { owner: pub("multisig"), pool: id("switch"), engine: id("engine") },
    "The price door, unchanged. It takes the switch for the pool. Unaudited, on testnet only.",
  );
  await create(
    "flash_receiver",
    "flash_receiver.wasm",
    {},
    "The attacker's: takes a flash loan and hands it to the borrower.",
  );
  // The tested numbers, plus the second source.
  const policyOf = (asset: string) =>
    doorPolicy(id("feed_a"), asset, [{ source: { Sep40: [id("feed_b"), { Stellar: asset }] }, max_age: 600 }]);
  rec.policy = policyOf(id("collateral"));
  rec.ceiling_reason =
    "In tokens, for any 60 minutes. They are above February's three loans on purpose, so when the door refuses those, the price did it and not the ceiling.";
  rec.rules = [
    ["token_usdc", "sUSDC", 2_500n],
    ["token_xlm", "sXLM", 100_000n],
    ["collateral", "XLM", 5_000n],
  ].map(([t, symbol, cap]) => ({
    asset: id(t as string),
    symbol: symbol as string,
    cap: String((cap as bigint) * UNIT),
    max_gap_bps: 100,
  }));
  for (const { asset, symbol, cap, max_gap_bps } of rec.rules) {
    await call(
      `policy_${symbol}`,
      "multisig",
      "engine",
      "set_policy",
      { pool: id("switch"), asset, policy: policyOf(asset) },
      "signed by 4 of 7: the tested policy with feed B as the second source, filed under the switch, which the door takes for the pool",
    );
    await call(
      `rule_${symbol}`,
      "multisig",
      "door",
      "set_rule",
      { asset, cap: BigInt(cap), max_gap_bps },
      "signed by 4 of 7",
    );
  }
  saveRecord(rec, FILE);
  console.log(`the pool ${id("pool")} is in its owners' hands, and the door and the switch are ready`);
}

// ---------------------------------------------------------------- story
const number = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
type Call = [fn: string, args: Args];

function cost(sent: Sent): Cost {
  const { v4 } = xdr.TransactionMeta.fromXDR(sent.raw.resultMetaXdr, "base64") as unknown as {
    v4: { sorobanMeta: { ext: { v1: { rentFeeCharged: bigint } } } };
  };
  const { feeCharged } = xdr.TransactionResult.fromXDR(sent.raw.resultXdr, "base64");
  const { resources: r } = (
    TransactionBuilder.fromXDR(sent.raw.envelopeXdr, PASSPHRASE).toEnvelope() as unknown as {
      v1: { tx: { ext: { sorobanData: xdr.SorobanTransactionData } } };
    }
  ).v1.tx.ext.sorobanData;
  const [ro, rw] = [r.footprint.readOnly.length, r.footprint.readWrite.length];
  return {
    tx: sent.hash,
    fee_xlm: Number(feeCharged) / 1e7,
    of_that_rent_xlm: Number(v4.sorobanMeta.ext.v1.rentFeeCharged) / 1e7,
    instructions: Number(r.instructions),
    entries_read: ro + rw,
    entries_written: rw,
  };
}

async function story(): Promise<void> {
  const rec = loadRecord<SwitchRecord>(FILE)!,
    id = (n: string) => rec.contracts[n].id,
    owner = pub("multisig");
  // The shared helpers know two pools. Here both names mean the same one.
  const w = twoPools(chain, {
    ...rec,
    story: undefined,
    contracts: { ...rec.contracts, open_pool: rec.contracts.pool, door_pool: rec.contracts.pool },
  });
  const { loan, pledge, smallLoan, takeOut, tiny } = w;
  const save = () => saveRecord(rec, FILE);
  const symbolOf = (asset: string) => rec.rules.find((r) => r.asset === asset)!.symbol;
  let status = 0; // what the pool should say after every step
  const state = async () => {
    const [{ status }, statusAdmin, inCharge] = await Promise.all([
      chain.view<{ status: number }>(id("pool"), "get_config"),
      chain.view<string>(id("status_admin"), "get_owner"),
      chain.view<string>(id("switch"), "get_admin"),
    ]);
    return { status, statusAdmin, inCharge };
  };

  const copied = `A copy of the published code of BLNT Fixed on the test network, set up by us, not that pool. The pool, its factory, its insurance fund with two exchange pools, its price contract and its status admin run the published code, byte for byte. Ours are the tokens, both price feeds, the owners and whoever insures the pool. Nobody at BLNT has agreed to the door or was asked to install it. `;
  rec.story = {
    note: `${BLNT ? copied : ""}One pool, before and after its owners let the door in. No bot and no trigger in any step.`,
    started_at: new Date().toISOString(),
    steps: [],
    setup: [],
  };
  const setup = async (sending: Promise<Sent>, why: string) => {
    const sent = await sending;
    check(answerOf(sent) === "Done", `${why}: ${sent.hash} came to "${answerOf(sent)}"`);
    rec.story!.setup.push(keep(sent, why));
    save();
    return sent;
  };
  const write = async (s: Omit<SwitchStep, "pool_status" | "refused" | "tx">, sent: Sent) => {
    check(answerOf(sent) === s.answer, `${s.step}: ${sent.hash} came to "${answerOf(sent)}"`);
    const now = (await state()).status;
    check(now === status, `${s.step}: the pool has the status ${now}`);
    const refused = s.answer.startsWith("Refused")
      ? {
          asset: (sent.value as string[])[1],
          symbol: symbolOf((sent.value as string[])[1]),
          why: WHY[(sent.value as number[])[2]],
        }
      : undefined;
    rec.story!.steps.push({
      ...s,
      pool_status: `${status} ${POOL_STATUS[status]}`,
      ...(refused && { refused }),
      tx: keep(sent),
    });
    save();
    console.log(
      `[${s.by}${s.via ? `, ${s.via}` : ""}] ${s.step}\n  ${s.answer}${refused ? ` (${refused.symbol})` : ""}: ${s.observed}  ${sent.hash}`,
    );
    return sent;
  };
  /** Sends as `who` and checks two things: the answer, and which way the wallet's sUSDC, sXLM, collateral and debt moved, e.g. `+00+` for a loan of sUSDC. */
  const step = async (
    by: "user" | "attacker",
    via: "pool" | "door",
    what: string,
    who: Keypair,
    expected: string,
    answer: string,
    moved: string,
    send: () => Promise<Sent>,
    more: Pick<SwitchStep, "loan" | "lost_usd"> = {},
  ) => {
    const held = async (since = 0) => (await w.holdings([{ wallet: who.publicKey(), pool: "door" }], since))[0];
    const was = await held(),
      sent = await send(),
      d = change(was, await held(sent.ledger));
    check(
      [d.usdc, d.xlm, d.pledged, d.owed].map((n) => (n > 0n ? "+" : n < 0n ? "-" : "0")).join("") === moved,
      `${what}: ${sent.hash} changed the wallet by ${Object.values(d)}`,
    );
    const got = [
      [d.usdc, "sUSDC in the wallet"],
      [d.xlm, "sXLM in the wallet"],
      [d.pledged, "XLM of collateral"],
      [d.owed, "of debt"],
    ] as const;
    const observed =
      moved === "0000"
        ? "nothing paid out"
        : got
            .filter(([n]) => n)
            .map(([n, of]) => `${n > 0n ? "+" : ""}${number(Number(n) / 1e7)} ${of}`)
            .join(", ");
    return write({ by, via, step: what, expected, answer, observed, ...more, usd: w.worth(d) }, sent);
  };
  /** A call that 4 of the 7 owners sign. */
  const owners = async (what: string, expected: string, observed: string, on: string, fn: string, args: Args = {}) =>
    write(
      { by: "owners", step: what, expected, answer: "Done", observed },
      await multisigSend(chain, keys, id(on), fn, args),
    );
  const ask = (who: Keypair, ...requests: Request[]): Call => ["submit", w.submitArgs(who, ...requests)];
  const flash = (who: Keypair, { address: asset, amount }: Request): Call => [
    "flash_loan",
    { from: who.publicKey(), flash_loan: { contract: id("flash_receiver"), asset, amount }, requests: [] },
  ];
  const send =
    (who: Keypair, on: "pool" | "door", [fn, args]: Call) =>
    () =>
      chain.invoke(who, id(on), fn, args);
  /** For what fails: sent later without a simulation, with what `like` needs, which works now `via` the door or the pool. */
  const signed = async (
    who: Keypair,
    on: "pool" | "door",
    [fn, args]: Call,
    [likeFn, like]: Call,
    via: "pool" | "door" = "door",
  ) => {
    const allowance = await patiently(() =>
      allowanceLike(chain, who.publicKey(), id(via), [{ fn: likeFn, args: like }]),
    );
    return async () =>
      chain.submit(
        await signWith(
          chain,
          who,
          id(on),
          fn,
          args,
          allowance,
          undefined,
          0,
          true,
          on === "door" ? id("pool") : undefined,
        ),
      );
  };
  const price = async (bad: boolean) =>
    write(
      {
        by: "anyone",
        step: bad
          ? "One bad price in feed A, the price source of the pool: 106.74 for XLM after 1.057"
          : "Feed A says 1.057 again",
        expected: bad ? "accepted, nobody judges it here" : "accepted",
        answer: "Done",
        observed: bad ? "the newest of 20 rounds in feed A is bad, feed B says 1.057" : "normal prices in both feeds",
      },
      await w.stage(keys.anyone, "feed_a", bad),
    );
  /** Five minutes later, so that the price contract of BLNT V3's pool passes the bad price on. */
  const secondRound = async () => {
    const asset = stellarAsset(id("collateral")),
      timestamp = (await chain.view<{ timestamp: bigint }>(id("feed_a"), "lastprice", { asset })).timestamp + 300n;
    while ((await chainTime(chain)) < Number(timestamp)) await sleep(5_000);
    await setup(
      w.stage(keys.anyone, "feed_b"),
      "the same normal prices in feed_b, but new ones: the door takes none older than 10 minutes",
    );
    await write(
      {
        by: "feed",
        step: "The next round of feed A, five minutes later, says 106.74 as well",
        expected: "accepted, and the pool's price contract passes it on now",
        answer: "Done",
        observed: "the two newest rounds in feed A are bad, feed B says 1.057",
      },
      await chain.invoke(keys.deployer, id("feed_a"), "set_price", { asset, price: BAD, timestamp }),
    );
  };
  const wayIn = async () => {
    await owners(
      "The owners sign the first of two calls: hand_over, on the switch",
      "the switch owns the status admin, and the pool lends as before",
      "owner of the status admin: the switch",
      "switch",
      "hand_over",
      { door: id("door"), live_until_ledger: await soon() },
    );
    check((await state()).statusAdmin === id("switch"), "the switch does not own the status admin");
    status = REST;
    await owners(
      "The owners sign the second call: install, on the door",
      "the door is in charge, and the pool is frozen",
      "who the switch obeys: the door",
      "door",
      "install",
    );
    check((await state()).inCharge === id("door"), "the door is not in charge");
  };

  console.log("getting ready");
  for (const f of ["feed_a", "feed_b"] as const) await setup(w.stage(keys.anyone, f), `normal prices in ${f}`);
  // An earlier run may have stopped in the middle.
  const { statusAdmin, inCharge } = await state();
  if (inCharge === id("door"))
    await setup(
      multisigSend(chain, keys, id("door"), "give_back", { to: owner }),
      "the owners take the pool back after an earlier run",
    );
  else if (statusAdmin === id("switch"))
    await setup(
      multisigSend(chain, keys, id("switch"), "return_status_admin", { to: owner, live_until_ledger: await soon() }),
      "the owners take the status admin back after an earlier run",
    );
  if ((await state()).status !== 0)
    await setup(
      multisigSend(chain, keys, id("status_admin"), "set_status", { pool: id("pool"), pool_status: 0 }),
      "the owners open the pool after an earlier run",
    );
  const [first, attackerBefore, debtor, second, attacker, late] = await w.wallets(6);
  for (const [who, name] of [
    [first, "a user"],
    [attackerBefore, "the attacker before the door"],
    [second, "another user"],
    [attacker, "the attacker after it"],
  ] as const)
    await setup(send(who, "pool", ask(who, pledge))(), `153 XLM of collateral from ${name}`);
  const DEBT = 100n * UNIT;
  await setup(
    send(debtor, "pool", ask(debtor, pledge, { ...smallLoan, amount: DEBT }))(),
    "a user who is in debt when the door comes: 153 XLM of collateral, 100 sUSDC borrowed",
  );
  // So that the two loans whose costs are compared start alike. The other user also pays the interest with it.
  for (const [who, name] of [
    [first, "the user"],
    [second, "the other user"],
  ] as const)
    await setup(
      chain.invoke(keys.deployer, id("token_usdc"), "mint", { to: who.publicKey(), amount: UNIT }),
      `1 sUSDC for ${name}`,
    );

  console.log("before");
  const february = rec.loans.map(
    (l, i) => `February loan ${i + 1} of ${rec.loans.length}, ${number(Number(l.amount) / 1e7)} ${l.symbol}`,
  );
  const plain = await step(
    "user",
    "pool",
    "A user borrows 10 sUSDC, straight at the pool",
    first,
    "lent, as by any Blend pool",
    "Done",
    "+00+",
    send(first, "pool", ask(first, smallLoan)),
  );
  const early =
    BLNT &&
    (await signed(attackerBefore, "pool", ask(attackerBefore, loan(0)), ask(attackerBefore, tiny(loan(0))), "pool"));
  await price(true);
  if (early) {
    await step(
      "attacker",
      "pool",
      `${february[0]}, straight at the pool, in the first round with the bad price`,
      attackerBefore,
      "not lent: the pool's own price contract gives no price for one round after such a jump",
      "wasm_vm invalid_action",
      "0000",
      early,
      { loan: 0 },
    );
    await secondRound();
  }
  for (const [i, name] of february.entries())
    await step(
      "attacker",
      "pool",
      `${name}, straight at the pool`,
      attackerBefore,
      "lent, nothing stops it",
      "Done",
      i === 2 ? "0+0+" : "+00+",
      send(attackerBefore, "pool", ask(attackerBefore, loan(i))),
      { loan: i },
    );
  await price(false);

  console.log("the way in");
  await wayIn();

  console.log("normal prices");
  await step(
    "user",
    "pool",
    "Another user asks the pool itself for 10 sUSDC",
    second,
    "Blend refuses every new loan that does not come through the door",
    CLOSED,
    "0000",
    await signed(second, "pool", ask(second, smallLoan), ask(second, tiny(smallLoan))),
  );
  const door = await step(
    "user",
    "door",
    "The same loan through the door",
    second,
    "lent",
    "Done",
    "+00+",
    send(second, "door", ask(second, smallLoan)),
  );
  rec.costs = { plain_pool: cost(plain), door_and_switch: cost(door) };

  // What these calls may cost is asked now, because nothing like them works at the bad price.
  const straight = await Promise.all(
    rec.loans.map((_, i) => signed(attacker, "pool", ask(attacker, loan(i)), ask(attacker, tiny(loan(i))))),
  );
  const flashStraight = await signed(attacker, "pool", flash(attacker, loan(1)), flash(attacker, tiny(loan(1))));
  const more = { ...pledge, amount: 10n * UNIT },
    depositStraight = await signed(second, "pool", ask(second, more), ask(second, tiny(more)));
  console.log("one bad price");
  await price(true);
  if (BLNT) await secondRound();
  for (const [i, name] of february.entries())
    await step(
      "attacker",
      "pool",
      `${name}, straight at the pool`,
      attacker,
      "Blend refuses",
      CLOSED,
      "0000",
      straight[i],
      { loan: i },
    );
  await step(
    "attacker",
    "pool",
    "A flash loan of 1,000 sUSDC that is never paid back, straight at the pool",
    attacker,
    "Blend refuses",
    CLOSED,
    "0000",
    flashStraight,
  );
  for (const [i, name] of february.entries())
    await step(
      "attacker",
      "door",
      `${name}, through the door`,
      attacker,
      "the door refuses",
      "Refused: Abnormal",
      "0000",
      send(attacker, "door", ask(attacker, loan(i))),
      { loan: i },
    );
  await step(
    "attacker",
    "door",
    "The same flash loan through the door",
    attacker,
    "the door refuses",
    "Refused: Abnormal",
    "0000",
    send(attacker, "door", flash(attacker, loan(1))),
  );
  const half = { ...takeOut, amount: takeOut.amount / 2n };
  for (const [via, what, why, out] of [
    [
      "pool",
      "A LOSS: the user who owes 100 sUSDC takes 75 of 153 XLM collateral out, straight at the pool",
      "paid, because a status stops only new loans and deposits",
      half.amount,
    ],
    [
      "door",
      "The same user takes 75 XLM more out, through the door",
      "paid as well: the door offers the pool what it did not approve, and the pool has no reason to refuse",
      takeOut.amount,
    ],
  ] as const) {
    const left = (Number(BigInt(rec.collateral) - out) / 1e7) * rec.prices.normal,
      lost_usd = Math.round((Number(DEBT) / 1e7 - left) * 100) / 100;
    await step(
      "attacker",
      via,
      what,
      debtor,
      `${why}. The collateral left is worth ${number(left)} USD against a debt of 100`,
      "Done",
      "00-0",
      send(debtor, via, ask(debtor, half)),
      { lost_usd },
    );
  }
  await step(
    "user",
    "pool",
    "The other user adds 10 XLM of collateral, straight at the pool, still at the bad price",
    second,
    "Blend refuses, a frozen pool takes no deposits",
    CLOSED,
    "0000",
    depositStraight,
  );
  await step(
    "user",
    "door",
    "The same deposit through the door, still at the bad price",
    second,
    "works",
    "Done",
    "00+0",
    send(second, "door", ask(second, more)),
  );
  await step(
    "user",
    "pool",
    "The other user pays the whole loan back, straight at the pool, still at the bad price",
    second,
    "works",
    "Done",
    "-00-",
    send(second, "pool", ask(second, { ...smallLoan, amount: 11n * UNIT, request_type: RequestType.Repay })),
  );
  await price(false);
  await step(
    "user",
    "door",
    "A new user puts 153 XLM in and borrows 10 sUSDC, through the door",
    late,
    "lent",
    "Done",
    "+0++",
    send(late, "door", ask(late, pledge, smallLoan)),
  );

  console.log("the owners' own choices");
  const [loanStraight, stopped] = await Promise.all([
    signed(late, "pool", ask(late, smallLoan), ask(late, tiny(smallLoan))),
    signed(late, "door", ask(late, smallLoan), ask(late, tiny(smallLoan))),
  ]);
  status = 2;
  await owners(
    "The owners choose that the pool is on ice while the door is closed: set_closed_status(2), on the switch",
    "on ice at once",
    "the closed status: 2",
    "switch",
    "set_closed_status",
    { pool_status: 2 },
  );
  await step(
    "user",
    "pool",
    "The new user adds 10 XLM of collateral, straight at the pool",
    late,
    "works, a pool on ice takes deposits",
    "Done",
    "00+0",
    send(late, "pool", ask(late, more)),
  );
  await step(
    "user",
    "pool",
    "The new user asks the pool itself for 10 sUSDC",
    late,
    "Blend refuses, as before",
    CLOSED,
    "0000",
    loanStraight,
  );
  status = REST;
  await owners(
    "The owners choose frozen again: set_closed_status(4), on the switch",
    "frozen at once",
    "the closed status: 4",
    "switch",
    "set_closed_status",
    { pool_status: REST },
  );
  await owners(
    "The owners stop all loans themselves: set_status(4), through the door",
    "frozen, and no request opens it",
    "the owners' status: 4",
    "door",
    "set_status",
    { pool_status: 4 },
  );
  await step(
    "user",
    "door",
    "The new user asks for 10 sUSDC more, through the door",
    late,
    "Blend refuses",
    CLOSED,
    "0000",
    stopped,
  );
  await owners(
    "The owners lift their stop: set_status(0), through the door",
    "the door lends again",
    "the owners' status: 0",
    "door",
    "set_status",
    { pool_status: 0 },
  );

  console.log("the way out");
  status = 0;
  await owners(
    "The owners sign one call: give_back, on the door",
    "they own the status admin again, and the pool lends as before",
    "owner of the status admin: the owners",
    "door",
    "give_back",
    { to: owner },
  );
  const after = await state();
  check(after.statusAdmin === owner && after.inCharge === owner, "the owners did not get everything back");
  await step(
    "user",
    "pool",
    "The new user borrows 10 sUSDC more, straight at the pool",
    late,
    "lent, it is as it was before the door",
    "Done",
    "+00+",
    send(late, "pool", ask(late, smallLoan)),
  );
  await wayIn();

  // New entries live only about 7 days on testnet. This keeps everything the calls read alive for 60.
  const reads: [Keypair, string, Call][] = [
    // The pool is frozen, so the deposit has to go through the door.
    ...(
      [
        ["token_usdc", RequestType.Withdraw, "pool"],
        ["token_xlm", RequestType.Withdraw, "pool"],
        ["collateral", RequestType.SupplyCollateral, "door"],
      ] as const
    ).map(([t, request_type, on]): [Keypair, string, Call] => [
      keys.supplier,
      on,
      ask(keys.supplier, { address: id(t), amount: UNIT, request_type }),
    ]),
    ...rec.rules.map(({ asset }): [Keypair, string, Call] => [
      late,
      "engine",
      ["check", { pool: id("switch"), asset }],
    ]),
    [late, "door", ask(late, tiny(smallLoan))],
    [late, "feed_a", ["stage", { bad: false }]],
    [late, "feed_b", ["stage", { bad: false }]],
    [late, "flash_receiver", ["exec_op", { caller: late.publicKey(), token: id("token_usdc"), amount: 0n, fee: 0n }]],
  ];
  const entries = new Map<string, xdr.LedgerKey>();
  for (const [who, on, [fn, args]] of reads) {
    const { transactionData } = await chain.simulate(
      await chain.build(who.publicKey(), await chain.callOp(id(on), fn, args)),
      fn,
    );
    for (const k of [...transactionData.getReadOnly(), ...transactionData.getReadWrite()])
      if ((k.type === "contractData" && k.contractData.durability.name === "persistent") || k.type === "contractCode")
        entries.set(k.toXDR("base64"), k);
  }
  const bare = await chain.build(pub("deployer"), Operation.extendFootprintTtl({ extendTo: 60 * 17_280 }));
  const tx = TransactionBuilder.cloneFrom(bare, {
    fee: String(TESTNET_BID),
    sorobanData: new SorobanDataBuilder().setReadOnly([...entries.values()]).build(),
  }).build();
  const ready = rpc.assembleTransaction(tx, await chain.simulate(tx, "extend_ttl")).build();
  ready.sign(keys.deployer);
  await setup(chain.submit(ready), "testnet entries would otherwise expire after about a week");
  rec.story.finished_at = new Date().toISOString();
  save();
  console.log(`${rec.story.steps.length} steps as expected\n${JSON.stringify(rec.costs, null, 1)}`);
}

const [phase, which = "blend"] = process.argv.slice(2);
const run = { deploy, story }[phase];
if (!run || !["blend", "blnt", "--fresh"].includes(which)) throw new Error("usage: switch.ts deploy | story [blnt]");
await run();
