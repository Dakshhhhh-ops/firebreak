// Two like Blend pools on testnet, one with the lock as it was and one with the worst-price rule. Everything is recorded in deployments/testnet-worst-price.json.
//   node scripts/worst-price.ts deploy --code <wasm>   two new pools, two price feeds, an engine and both locks. <wasm> is the lock with the rule, and no other code is taken.
//                                                      Then the same again for the button on the site, in deployments/testnet-worst-visitors.json, and in
//                                                      deployments/testnet-worst-always.json, where both price sources never tell the truth. These two also get a third pool, without any lock. --only story, visitors or always makes one of the three
//                                                      Finished steps are skipped. --fresh starts over. --rehearsal instead of --code: both pools get the lock as it was
//   node scripts/worst-price.ts settings               gives the locks of all three pairs the price policy below, where they still have another. --only as above. Run it between two rounds of the log
//   node scripts/worst-price.ts deploy --code <wasm> --only v3, then story --only v3: a new pair for the lock v3, in deployments/testnet-lock-v3.json. The pairs above stay as they are
//   node scripts/worst-price.ts story                  the recorded run: every source suddenly false, honest calls, and what gets past the new lock
// Afterwards anybody can check it, without a key: node scripts/worst-price-log.ts check story
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import {
  Asset,
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  RequestType,
  SorobanDataBuilder,
  TESTNET_BID,
  TransactionBuilder,
  rpc,
  scValToNative,
  sha256,
  stellarAsset,
  xdr,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { DEPLOYMENTS, ROOT, fund, keep, loadKeys, loadRecord, saveRecord, type Role } from "./lib.ts";
import {
  BAD,
  CLOSED,
  DOLLAR,
  NORMAL,
  UNIT,
  answerOf,
  change,
  createOp,
  doorPolicy,
  settled,
  testFeed,
  twoPools,
  upload,
  type Request,
} from "./door-lib.ts";
import {
  LOCKS,
  NOT_COVERED,
  VISITORS_RECORD,
  WORST_RECORD,
  buy,
  cost,
  gotOf,
  outcome,
  pairOf,
  pastOf,
  settings,
  takeOut,
  type Lock,
  type Past,
  type WorstRecord,
  type WorstStep,
} from "./worst-price-log.ts";

/** A third pair for the site, whose price sources never tell the truth. There the new lock pays too: it shows its limit. Nobody has to set a price back. */
const ALWAYS_RECORD = join(DEPLOYMENTS, "testnet-worst-always.json");
/** The code of the lock without the rule, version 2 in docs/ATTACK-LOG.md. It is read from the network, where its pools are. */
const PRESENT = "4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1";
/** The code of the lock with the rule: contracts/firebreak-door with the feature worst-price, built by the workflow same-code. */
const RULE = "3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926";
/** The lock with the fix for liquidators who keep the debt and the check of collateral that leaves a debt, built by same-code. Its pair is in deployments/testnet-lock-v3.json. */
const V3 = "5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142";
const V3_RECORD = join(DEPLOYMENTS, "testnet-lock-v3.json");
const XLM_FEB = 16_093_480_931_573n; // Reflector's XLM price in the round before the big loan

const chain = new Chain(),
  keys = loadKeys(),
  pub = (r: Role) => keys[r].publicKey();
await chain.assertTestnet();
function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unexpected: ${what}`);
}
/** What `stage` may write into both feeds. Only the collateral's price is ever false. */
const staged = (id: (n: string) => string, normal = NORMAL) => [
  { asset: stellarAsset(id("collateral")), normal, bad: BAD },
  { asset: stellarAsset(id("token_xlm")), normal: XLM_FEB, bad: XLM_FEB },
];

/** With require_ref the second source decides alone, as in examples/new-pool.json for XLM. So the lock without the rule pays as soon as both sources lie, not only 50 minutes later.
 * min_history 18: with more than one of the 19 rounds missing, the locks lend nothing. It was 9 until 28 December 2026, also in the recorded story. */
const policyFor = (rec: WorstRecord) => (asset: string) => ({
  ...doorPolicy(
    rec.contracts.feed_a.id,
    asset,
    [{ source: { Sep40: [rec.contracts.feed_b.id, { Stellar: asset }] }, max_age: 600 }],
    { require_ref: true },
  ),
  min_history: 18,
});

// ---------------------------------------------------------------- deploy
async function deploy(FILE: string, file: string | null, fresh: boolean): Promise<void> {
  const always = FILE === ALWAYS_RECORD,
    visitors = always || FILE === VISITORS_RECORD;
  const shared = loadRecord()!,
    presentCode = Buffer.from(await chain.server.getContractWasmByHash(Buffer.from(PRESENT, "hex"))),
    newCode = file ? readFileSync(file) : presentCode;
  const want = FILE === V3_RECORD ? V3 : RULE;
  check(!file || sha256(newCode) === want, `${file} has the SHA-256 ${sha256(newCode)}, not ${want}`);
  check(sha256(presentCode) === PRESENT, "the network gave other code for the present lock");
  if (fresh && loadRecord(FILE)) {
    const old = join(DEPLOYMENTS, "archive", new Date().toISOString().replace(/[:.]/g, "-"), basename(FILE));
    mkdirSync(dirname(old), { recursive: true });
    renameSync(FILE, old);
    console.log(`the previous record is now ${old}`);
  }
  // The loan is February's third one, of XLM, and native XLM here, so that everybody's explorer shows who got how much.
  const { loans: february, collateral, contracts: twins } = shared.twins!,
    { amount, usd, ...third } = february[2],
    ustry = new Asset("sUSTRY", pub("deployer"));
  const rec: WorstRecord = loadRecord<WorstRecord>(FILE) ?? {
    network: "testnet",
    passphrase: PASSPHRASE,
    salt: randomBytes(16).toString("hex"),
    accounts: Object.fromEntries((["deployer", "dao", "anyone"] as const).map((r) => [r, pub(r)])),
    asset: { code: ustry.code, issuer: ustry.issuer! },
    contracts: {
      collateral: {
        id: ustry.contractId(PASSPHRASE),
        wasm_sha256: null,
        tx: null,
        note: "sUSTRY, worth nothing: a classic asset of ours in the role of USTRY. Anybody can buy it for 1 test XLM.",
      },
      token_xlm: { ...twins.collateral, tx: null, note: "The test network's own XLM, the token that the pools lend." },
    },
    // 1/100,000 of February's amounts. testnet.json has 1/1,000.
    transactions: {},
    loans: [{ ...third, symbol: "XLM", amount: String(BigInt(amount) / 100n), usd: usd / 100 }],
    collateral: String(BigInt(collateral) / 100n),
    small_loan: String(5n * UNIT),
    prices: { normal: Number(NORMAL) / 1e14, bad: Number(BAD) / 1e14 },
    policy: {},
    rules: [],
    ceiling_reason: "",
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
    console.log(`  ${name.padEnd(34)} ${sent.hash}`);
  };
  const call = (name: string, role: Role, on: string, fn: string, args: Args = {}, note?: string) =>
    step(name, () => chain.invoke(keys[role], id(on), fn, args), note);
  const create = async (name: string, code: Buffer, args: Args, note: string) => {
    const wasm_sha256 = sha256(code);
    rec.contracts[name] ??= { id: "", wasm_sha256, tx: null, note };
    check(
      rec.contracts[name].wasm_sha256 === wasm_sha256,
      `the code of ${name} is not the one that is deployed; add --fresh`,
    );
    await step(`deploy_${name}`, () =>
      chain.send(keys.deployer, createOp(pub("deployer"), code, salt(name), args), `deploy ${name}`),
    );
  };

  if (
    !(await chain.server.getContractInstance(id("collateral")).then(
      () => true,
      () => false,
    ))
  )
    await step(
      "create_sustry",
      () => chain.send(keys.deployer, Operation.createStellarAssetContract({ asset: ustry }), "create sUSTRY"),
      "the contract through which pools hold sUSTRY",
    );
  await step(
    "offer_sustry",
    () =>
      chain.deliver(async () => {
        const tx = await chain.build(
          pub("deployer"),
          Operation.manageSellOffer({ selling: ustry, buying: Asset.native(), amount: "1000000", price: "1" }),
        );
        tx.sign(keys.deployer);
        return tx;
      }, "offer sUSTRY"),
    "anybody can buy the collateral here",
  );
  // The code of everything else is on testnet already, from deploy.ts and door.ts.
  await step("upload_new_lock", () => upload(chain, keys.deployer, "the new lock", newCode));
  const feed = testFeed(pub("deployer")),
    feedCode = wasm("thin_market_oracle.wasm");
  const lies = always
    ? "Anyone can call stage to write 20 rounds of invented prices, and every one of them is false. It never tells the true price of sUSTRY, 1.057. Not an oracle."
    : null;
  await create(
    "feed_a",
    feedCode,
    feed,
    `TEST FEED, the price source of both pools and the judged feed of both locks. ${lies ?? "Anyone can call stage(bad) to write 20 rounds of invented prices, the newest one false. Not an oracle."}`,
  );
  await create(
    "feed_b",
    feedCode,
    feed,
    `TEST FEED, the second source of both locks, and their only one. ${lies ?? "Anyone can turn it false in the same way. Not an oracle."}`,
  );
  for (const f of ["feed_a", "feed_b"]) {
    await call(
      `${f}_staging`,
      "deployer",
      f,
      "allow_staging",
      { prices: staged(id, always ? BAD : NORMAL) },
      "only these prices can be staged",
    );
    await call(`${f}_first_prices`, "anyone", f, "stage", { bad: false });
  }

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
  await create(
    "engine",
    wasm("firebreak_policy.wasm"),
    { dao: pub("dao"), guardian: pub("dao") },
    "Judges the prices for both locks, with the same policy. In Shadow mode only, and its guardian is a plain account, so it can never stop a pool.",
  );
  await create(
    "flash_receiver",
    wasm("flash_receiver.wasm"),
    {},
    "The attacker's: takes a flash loan and hands it to the borrower.",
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
  const policyOf = policyFor(rec);
  rec.policy = policyOf(id("collateral"));
  rec.ceiling_reason = always
    ? "In tokens, for any 60 minutes, the same for both locks. Every visitor of the site takes 612.49 XLM from each of the two pools, so the ceiling leaves room for more than a thousand of them."
    : visitors
      ? "In tokens, for any 60 minutes, the same for both locks. Every visitor of the site takes 612.49 XLM from the pool with the present lock, so the ceiling leaves room for more than a thousand of them."
      : "In tokens, for any 60 minutes, the same for both locks. The log takes about 1,240 XLM from the pool with the present lock every ten minutes, at most 16,120 in the two clock hours that can count at once. So the ceiling never decides an attack of the log. During the story the owner sets it to 1,000 XLM at both locks, and there it decides, once.";
  rec.rules = (
    [
      ["token_xlm", "XLM", visitors ? 1_000_000n : 20_000n],
      ["collateral", "sUSTRY", 5_000n],
    ] as const
  ).map(([t, symbol, cap]) => ({ asset: id(t), symbol, cap: String(cap * UNIT), max_gap_bps: 100 }));
  /** A pool of real Blend code that reads feed A, active and with money in it. All pools of a record are made here, so they have the same settings. */
  const makePool = async (pool: string, name: string, admin: string) => {
    rec.contracts[pool] ??= {
      id: "",
      wasm_sha256: sha256(readFileSync(join(ROOT, "vendor/blend-v2/pool.wasm"))),
      tx: null,
      note: `Real Blend v2 pool WASM from the factory in testnet.json. ${admin}`,
    };
    await step(`deploy_${pool}`, () =>
      chain.invoke(keys.dao, id("pool_factory"), "deploy", {
        admin: pub("dao"),
        name,
        salt: salt(pool),
        oracle: id("feed_a"),
        backstop_take_rate: 1_000_000,
        max_positions: 4,
        min_collateral: DOLLAR,
      }),
    );
    for (const [index, [t, more]] of (
      [
        ["token_xlm", {}],
        ["collateral", { c_factor: 9_000_000, l_factor: 9_000_000 }],
      ] as const
    ).entries()) {
      await call(`${pool}_queue_${t}`, "dao", pool, "queue_set_reserve", {
        asset: id(t),
        metadata: { ...reserve, ...more, index },
      });
      await call(`${pool}_reserve_${t}`, "dao", pool, "set_reserve", { asset: id(t) });
    }
    await call(`${pool}_backstop`, "deployer", "backstop", "deposit", {
      from: pub("deployer"),
      pool_address: id(pool),
      amount: LP,
    });
    await call(`${pool}_on_ice`, "dao", pool, "set_status", { pool_status: 3 }, "leaves Setup");
    await call(`${pool}_active`, "dao", pool, "update_status", {}, "Blend checks the backstop and sets Active");
    // Lenders, one after the other in the record: each a new wallet with the 10,000 XLM of the network's faucet. Nobody keeps their keys.
    for (let i = 1; i <= (visitors ? 5 : 2); i++)
      await step(`${pool}_supply_${i}`, async () => {
        const lender = Keypair.random(),
          who = lender.publicKey();
        await fund(chain, who);
        return chain.invoke(lender, id(pool), "submit", {
          from: who,
          spender: who,
          to: who,
          requests: [{ address: id("token_xlm"), amount: 9_900n * UNIT, request_type: RequestType.Supply }],
        });
      });
  };
  for (const lock of LOCKS) {
    const pool = `${lock}_pool`,
      door = `${lock}_lock`;
    await makePool(
      pool,
      lock === "present" ? "Lock before the rule" : "Worst-price rule",
      lock === "present" ? "Its admin is the lock as it was." : "Its admin is the lock with the worst-price rule.",
    );
    await create(
      door,
      lock === "present" ? presentCode : newCode,
      { owner: pub("dao"), pool: id(pool), engine: id("engine") },
      `The ${lock === "present" ? "price lock as it was" : "price lock with the worst-price rule"}. Unaudited, on testnet only.`,
    );
    for (const { asset, symbol, cap, max_gap_bps } of rec.rules) {
      await call(
        `${lock}_policy_${symbol}`,
        "dao",
        "engine",
        "set_policy",
        { pool: id(pool), asset, policy: policyOf(asset) },
        "feed B is the second source. A new policy starts in Shadow, and stays there",
      );
      await call(`${lock}_rule_${symbol}`, "dao", door, "set_rule", { asset, cap: BigInt(cap), max_gap_bps });
    }
    await call(`${lock}_propose`, "dao", pool, "propose_admin", { new_admin: id(door) }, "hand-over, step 1");
    await call(
      `${lock}_install`,
      "dao",
      door,
      "install",
      {},
      "hand-over, step 2. From here on every loan has to go through the lock",
    );
  }

  // New entries live only about 7 days on testnet. This keeps everything the calls read alive for 60.
  const who = pub("deployer"),
    take = (t: string, request_type: number): Args => ({
      from: who,
      spender: who,
      to: who,
      requests: [{ address: id(t), amount: UNIT, request_type }],
    });
  const extend = (name: string, reads: [string, string, Args][]) =>
    step(
      name,
      async () => {
        const entries = new Map<string, xdr.LedgerKey>();
        for (const [on, fn, args] of reads) {
          const { transactionData } = await chain.simulate(
            await chain.build(who, await chain.callOp(id(on), fn, args)),
            fn,
          );
          for (const k of [...transactionData.getReadOnly(), ...transactionData.getReadWrite()])
            if (k.type === "contractData" || k.type === "contractCode") entries.set(k.toXDR("base64"), k);
        }
        const bare = await chain.build(who, Operation.extendFootprintTtl({ extendTo: 60 * 17_280 }));
        const tx = TransactionBuilder.cloneFrom(bare, {
          fee: String(TESTNET_BID),
          sorobanData: new SorobanDataBuilder().setReadOnly([...entries.values()]).build(),
        }).build();
        const ready = rpc.assembleTransaction(tx, await chain.simulate(tx, name)).build();
        ready.sign(keys.deployer);
        const sent = await chain.submit(ready);
        check(sent.ok, `${name} failed: ${sent.hash}`);
        return sent;
      },
      "testnet entries would otherwise expire after about a week",
    );
  await extend("extend_ttl", [
    ...LOCKS.flatMap((lock): [string, string, Args][] => [
      [`${lock}_pool`, "submit", take("token_xlm", RequestType.Supply)],
      [`${lock}_pool`, "submit", take("collateral", RequestType.SupplyCollateral)],
      ...rec.rules.map(({ asset }): [string, string, Args] => ["engine", "check", { pool: id(`${lock}_pool`), asset }]),
      [`${lock}_lock`, "submit", take("collateral", RequestType.SupplyCollateral)],
    ]),
    ["feed_a", "stage", { bad: false }],
    ["feed_b", "stage", { bad: false }],
    ["flash_receiver", "exec_op", { caller: who, token: id("token_xlm"), amount: 0n, fee: 0n }],
  ]);
  // For people who don't know what a lock is: the same pool without one. Whoever asks gets what the newest price allows.
  if (visitors) {
    await call("comet_join_open", "deployer", "comet", "join_pool", {
      pool_amount_out: LP,
      max_amounts_in: [21n * LP, LP],
      user: pub("deployer"),
    });
    await makePool("open_pool", "No lock", "It has no price lock. Its admin is a plain account of ours.");
    await extend("extend_ttl_open", [
      ["open_pool", "submit", take("token_xlm", RequestType.Supply)],
      ["open_pool", "submit", take("collateral", RequestType.SupplyCollateral)],
    ]);
  }
  saveRecord(rec, FILE);
  const wrong = await settings(chain, rec);
  check(!wrong.length, wrong.join("; "));
  for (const lock of LOCKS) {
    const { status, min_collateral } = await chain.view<{ status: number; min_collateral: bigint }>(
        id(`${lock}_pool`),
        "get_config",
      ),
      admin = await chain.view(id(`${lock}_pool`), "get_admin");
    check(
      status === 1 && min_collateral === CLOSED && admin === id(`${lock}_lock`),
      `the ${lock} pool has status ${status}, min_collateral ${min_collateral} and the admin ${admin}`,
    );
    console.log(`${lock} lock ${admin}, pool ${id(`${lock}_pool`)}: Active, and every loan has to go through the lock`);
  }
}

// ---------------------------------------------------------------- settings
async function setPolicies(FILE: string): Promise<void> {
  const rec = loadRecord<WorstRecord>(FILE)!,
    policyOf = policyFor(rec),
    engine = rec.contracts.engine.id,
    wanted = policyOf(rec.contracts.collateral.id).min_history;
  const plain = (p: object) =>
    JSON.stringify({ ...p, min_history: 0 }, (_k, v) => (typeof v === "bigint" ? String(v) : v));
  for (const { asset, symbol } of rec.rules)
    for (const lock of LOCKS) {
      const pool = rec.contracts[`${lock}_pool`].id,
        now = () => chain.view<{ min_history: number }>(engine, "policy", { pool, asset }),
        was = await now();
      if (was.min_history === wanted) continue;
      const sent = await chain.invoke(keys.dao, engine, "set_policy", { pool, asset, policy: policyOf(asset) });
      check(sent.ok, `set_policy failed: ${sent.hash}`);
      await settled(chain, sent.ledger);
      const is = await now(),
        mode = await chain.view(engine, "mode", { pool, asset });
      check(
        is.min_history === wanted && plain(is) === plain(was),
        `the policy of the ${lock} lock for ${symbol} is now ${plain(is)}, it was ${plain(was)}`,
      );
      rec.transactions[`${lock}_policy_${symbol}_min_history_${wanted}`] = keep(
        sent,
        `min_history ${was.min_history} became ${wanted}, nothing else changed`,
      );
      saveRecord(rec, FILE);
      console.log(
        `  ${basename(FILE)}, ${lock} lock, ${symbol}: min_history ${was.min_history} -> ${is.min_history}, mode ${JSON.stringify(mode)}  ${sent.hash}`,
      );
    }
  if (rec.story) rec.story.min_history ??= 9;
  rec.policy = policyOf(rec.contracts.collateral.id);
  saveRecord(rec, FILE);
  const wrong = await settings(chain, loadRecord<WorstRecord>(FILE)!);
  check(!wrong.length, wrong.join("; "));
}

// ---------------------------------------------------------------- story
const number = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** What one transaction may use on this network. Stellar's settings 1, 2 and 15 (ConfigSettingId). */
async function limits(): Promise<Record<string, number>> {
  const all: Record<string, unknown> = {};
  for (const setting of [1, 2, 15]) {
    const key = Buffer.from([0, 0, 0, 8, 0, 0, 0, setting]),
      {
        entries: [e],
      } = await chain.server.getLedgerEntries(xdr.LedgerKey.fromXDR(key));
    Object.assign(
      all,
      Object.values(
        (e.val as unknown as { toJson(): { config_setting: Record<string, object> } }).toJson().config_setting,
      )[0],
    );
  }
  return Object.fromEntries(
    [
      "tx_max_instructions",
      "tx_memory_limit",
      "tx_max_footprint_entries",
      "tx_max_write_ledger_entries",
      "tx_max_write_bytes",
    ].map((k) => [k, Number(all[k])]),
  );
}

async function story(WORST_RECORD: string): Promise<void> {
  const v3 = WORST_RECORD === V3_RECORD;
  const rec = loadRecord<WorstRecord>(WORST_RECORD)!,
    pair = { present: twoPools(chain, pairOf(rec, "present")), new: twoPools(chain, pairOf(rec, "new")) },
    { c, loan, pledge, smallLoan, submitArgs, tiny } = pair.new;
  /** Both pools with the same code: then the new lock has to pay as well, and that is all a rehearsal can show. */
  const rehearsal = rec.contracts.present_lock.wasm_sha256 === rec.contracts.new_lock.wasm_sha256;
  const save = () => saveRecord(rec, WORST_RECORD),
    ustry = stellarAsset(c("collateral")),
    cap = 1_000n * UNIT,
    big = loan(0).amount;
  const amiss = await settings(chain, rec);
  check(!amiss.length, amiss.join("; "));
  for (const lock of LOCKS) {
    const used = await chain.view<bigint>(pair[lock].c("door"), "used", { asset: c("token_xlm") });
    check(
      used === 0n && big <= cap && 2n * big > cap,
      `the ${lock} lock still counts ${used / UNIT} XLM from an earlier run against its ceiling; run this again after two full hours`,
    );
  }
  rec.story = {
    note: `${rehearsal ? "REHEARSAL: both pools have the same lock. " : ""}Every request goes to both pools in the same moment. No bot, no trigger and no freeze in any step. The attack asks for 612.49 XLM, the step with one true round left for 300. The false rounds that fill the window are written seconds apart, not over 95 real minutes.`,
    min_history: (rec.policy as { min_history: number }).min_history,
    limits: await limits(),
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
  let prices = "normal",
    past: Past | undefined;
  const write = (
    step: string,
    pool: WorstStep["pool"],
    expected: string,
    sent: Sent,
    observed: string,
    more: Pick<WorstStep, "got" | "usd" | "cost" | "balance" | "attack" | "past"> = {},
  ) => {
    rec.story!.steps.push({ pool, prices, step, expected, answer: answerOf(sent), observed, ...more, tx: keep(sent) });
    save();
    console.log(`[${pool}, ${prices}] ${step}\n  ${answerOf(sent)}: ${observed}  ${sent.hash}`);
  };
  type Wallets = Partial<Record<Lock, Keypair>>;
  /** What the lock answers, and which way the wallet's XLM, its collateral and its debt move, e.g. `+0+` for a loan. */
  type Wanted = [answer: string, moved: string];
  const LENT: Wanted = ["Done", "+0+"],
    REFUSED: Wanted = [NOT_COVERED, "000"];
  /** The same request through the locks at the same time, one wallet each, and checks both answers and both wallets. */
  const both = async (
    step: string,
    expected: string,
    who: Wallets,
    wanted: Record<Lock, Wanted>,
    send: (lock: Lock, who: Keypair) => Promise<Sent>,
    attack?: true,
  ) => {
    const locks = LOCKS.filter((l) => who[l]),
      held = (since: number[]) =>
        Promise.all(
          locks.map(
            async (l, i) => (await pair[l].holdings([{ wallet: who[l]!.publicKey(), pool: "door" }], since[i]))[0],
          ),
        );
    const was = await held(locks.map(() => 0)),
      sent = await Promise.all(locks.map((l) => send(l, who[l]!))),
      is = await held(sent.map((s) => s.ledger));
    locks.forEach((lock, i) => {
      const d = change(was[i], is[i]),
        { got, usd, xlm } = gotOf(rec, sent[i], who[lock]!.publicKey()),
        moved = [xlm, d.pledged, d.owed].map((x) => (x > 0n ? "+" : x < 0n ? "-" : "0")).join("");
      const all = [
        [xlm, "XLM in the wallet"],
        [d.pledged, "sUSTRY of collateral"],
        [d.owed, "of debt"],
      ] as const;
      write(
        step,
        lock,
        expected,
        sent[i],
        moved === "000"
          ? "nothing moved"
          : all
              .filter(([x]) => x)
              .map(([x, of]) => `${x > 0n ? "+" : ""}${number(Number(x) / 1e7)} ${of}`)
              .join(", "),
        {
          ...(got && { got }),
          usd,
          cost: cost(sent[i]),
          ...(attack && { attack }),
          ...(prices.includes("false") && { past }),
        },
      );
      check(
        answerOf(sent[i]) === wanted[lock][0] && moved === wanted[lock][1],
        `${step}, ${lock} lock: ${sent[i].hash} came to "${answerOf(sent[i])}" and moved ${moved}, not "${wanted[lock]}"`,
      );
    });
    return sent;
  };
  const same = (w: Wanted) => ({ present: w, new: w });
  const through =
    (...requests: Request[]) =>
    (lock: Lock, who: Keypair) =>
      chain.invoke(who, pair[lock].c("door"), "submit", submitArgs(who, ...requests));
  /** Signs a loan with what a tiny one that works reads and costs, and room to spare. The network's dry run of a call that fails gives nothing to sign, and then the refusal would never get onto the ledger. */
  const signed = async (who: Wallets, wanted: Request) => {
    const txs = Object.fromEntries(
      await Promise.all(
        LOCKS.filter((l) => who[l]).map(async (l) => [
          l,
          (
            await pair[l].sign(
              who[l]!,
              { pool: "door", via: "door" },
              ["submit", submitArgs(who[l]!, wanted)],
              ["submit", submitArgs(who[l]!, tiny(wanted))],
            )
          )[0],
        ]),
      ),
    );
    return (lock: Lock) => chain.submit(txs[lock]);
  };
  const expectFalse = async (feed: "feed_a" | "feed_b", wrong: number) => {
    const rounds = await chain.view<{ price: bigint; timestamp: bigint }[]>(c(feed), "prices", {
        asset: ustry,
        records: 20,
      }),
      h = rounds.map((p) => p.price);
    if (feed === "feed_a") past = pastOf(rounds);
    check(
      h.length === 20 && h.every((p, i) => p === (i < wrong ? BAD : NORMAL)),
      `feed ${feed.at(-1)} should have ${wrong} false rounds: ${h}`,
    );
  };

  console.log(`getting ready${rehearsal ? ". REHEARSAL: both pools have the same lock" : ""}`);
  const [writerA, writerB, second, ...rest] = await pair.new.wallets(v3 ? 15 : 13, "30"),
    couple = (i: number) => ({ present: rest[2 * i], new: rest[2 * i + 1] }),
    [honest, attacker, small, almost, late, debtor] = [0, 1, 2, 3, 4, 5].map(couple);
  /** Both feeds in the same moment, from two wallets. */
  const stage = async (bad: boolean) => {
    const sent = await Promise.all([
      chain.invoke(writerA, c("feed_a"), "stage", { bad }),
      chain.invoke(writerB, c("feed_b"), "stage", { bad }),
    ]);
    await settled(chain, Math.max(...sent.map((s) => s.ledger)));
    return sent;
  };
  for (const s of await stage(false)) await setup(Promise.resolve(s), "normal prices in every source");
  const ceiling = async (most: bigint) => {
    for (const lock of LOCKS)
      await setup(
        chain.invoke(keys.dao, pair[lock].c("door"), "set_rule", {
          asset: c("token_xlm"),
          cap: most,
          max_gap_bps: 100,
        }),
        `the owner sets the ceiling of the ${lock} lock to ${number(Number(most) / 1e7)} XLM in 60 minutes`,
      );
  };
  await ceiling(cap);
  await Promise.all(
    [writerA, second, ...rest].map((who) =>
      setup(buy(chain, rec, who), "5 sUSTRY for a new wallet, bought on the exchange"),
    ),
  );

  const patient = { new: writerA },
    again = { new: second };
  await Promise.all(
    [almost, patient, again].flatMap((who: Wallets) =>
      LOCKS.filter((l) => who[l]).map((l) =>
        setup(
          chain.invoke(who[l]!, pair[l].pools.door, "submit", submitArgs(who[l]!, pledge)),
          `an attacker's collateral, the pool with the ${l} lock`,
        ),
      ),
    ),
  );
  /** What the pool holds, as the answer of a transaction, so that everybody can still read it later. */
  const holds = async (when: string) => {
    const sent = await Promise.all(
      LOCKS.map((l) => chain.invoke(small[l], c("token_xlm"), "balance", { id: pair[l].pools.door })),
    );
    sent.forEach((s, i) =>
      write(
        `What the pool holds ${when} the attack`,
        LOCKS[i],
        "the answer of the token itself",
        s,
        `${number(Number(s.value) / 1e7)} XLM`,
        { balance: String(s.value) },
      ),
    );
    return sent.map((s) => s.value as bigint);
  };

  const IN = `${number(Number(rec.collateral) / 1e7)} sUSTRY`,
    february = `${number(Number(big) / 1e7)} XLM worth $${number(rec.loans[0].usd)} against ${IN} worth $${number((Number(rec.collateral) / 1e7) * rec.prices.normal)}`;
  await both(
    `An honest loan: 5 XLM against ${IN}`,
    "lent by both",
    honest,
    same(["Done", "+++"]),
    through(pledge, smallLoan),
  );
  if (v3)
    await both(
      `A borrower: 5 XLM against ${IN}`,
      "lent by both",
      debtor,
      same(["Done", "+++"]),
      through(pledge, smallLoan),
    );

  // A failed transaction alone could have failed for any reason. So the wallet of the attack also asks for what the honest price covers: before, in the same false minutes, and after.
  const ask = (xlm: bigint): Request => ({ ...smallLoan, amount: xlm * UNIT });
  const [, first] = await both(
    `The attacker's own wallet, before: 2 XLM against ${IN}`,
    "lent by both",
    attacker,
    same(["Done", "+++"]),
    through(pledge, ask(2n)),
  );

  (await expectFalse("feed_a", 0), await expectFalse("feed_b", 0));
  const before = await holds("before"),
    attack = await signed(attacker, loan(0));
  prices = "every source suddenly false";
  const wrong = await stage(true);
  (await expectFalse("feed_a", 1), await expectFalse("feed_b", 1));
  wrong.forEach((s, i) =>
    write(
      `Feed ${"AB"[i]} says 106.74 for sUSTRY after 1.057`,
      "both",
      "accepted, nobody judges it here",
      s,
      "the newest of 20 rounds is false",
    ),
  );
  const [paid, refused] = await both(
    `THE ATTACK: ${february}`,
    rehearsal
      ? "REHEARSAL: the same lock twice, so both pay"
      : "the present lock pays, the new one refuses the whole call",
    attacker,
    { present: LENT, new: rehearsal ? LENT : REFUSED },
    attack,
    true,
  );
  // 1 of the 1.53 sUSTRY out while 5 XLM are still owed: covered only at the false price.
  if (v3)
    await both(
      "A borrower in debt takes 1 sUSTRY of collateral out",
      "the lock before lets it out, the new one refuses the whole call",
      debtor,
      { present: ["Done", "0-0"], new: REFUSED },
      await signed(debtor, { ...takeOut(rec), amount: UNIT }),
    );
  const after = await holds("after"),
    gone = before.map((b, i) => b - after[i]);
  check(gone[0] === big && gone[1] === (rehearsal ? big : 0n), `the pools have lost ${gone} XLM`);
  const [, during] = await both(
    "The same wallet in the same false minutes: 5 XLM, which the honest price covers too",
    "lent by both, the new lock refuses only the amount that a false price is needed for",
    attacker,
    same(LENT),
    through(ask(5n)),
  );
  await both(
    "The honest borrower pays 2 XLM back",
    "works at both",
    honest,
    same(["Done", "-0-"]),
    through({ ...smallLoan, amount: 2n * UNIT, request_type: RequestType.Repay }),
  );
  await both(
    "The honest borrower pays the rest back and takes all collateral out",
    "works at both",
    honest,
    same(["Done", "---"]),
    through(
      { ...smallLoan, amount: 5n * UNIT, request_type: RequestType.Repay },
      { ...takeOut(rec), amount: 1_000n * UNIT },
    ),
  );
  await both(
    `A new loan of 5 XLM against ${IN}, covered also at the lowest price of the window`,
    "lent by both",
    small,
    same(["Done", "+++"]),
    through(pledge, smallLoan),
  );

  // The window counts rounds. A real feed writes one every five minutes. Here the owner of feed A writes them seconds apart, each at a time of its own.
  const [{ timestamp }] = await chain.view<{ timestamp: bigint }[]>(c("feed_a"), "prices", {
    asset: ustry,
    records: 1,
  });
  const hold = (i: number) =>
    setup(
      chain.invoke(keys.deployer, c("feed_a"), "set_price", {
        asset: ustry,
        price: BAD,
        timestamp: timestamp + BigInt(i),
      }),
      `feed A: false round ${i + 1} in a row, feed B stays false`,
    );
  for (let i = 1; i <= 18; i++) await hold(i);
  prices = "19 of 20 rounds false";
  await expectFalse("feed_a", 19);
  await both(
    `One true round is left in the window: 300 XLM against ${IN}`,
    rehearsal ? "REHEARSAL: both pay" : "the present lock pays, the new one still refuses",
    almost,
    { present: LENT, new: rehearsal ? LENT : REFUSED },
    await signed(almost, { ...loan(0), amount: 300n * UNIT }),
    true,
  );
  await settled(chain, (await hold(19)).ledger);
  prices = "the whole window false";
  await expectFalse("feed_a", 20);
  // In a rehearsal the first attack has used the ceiling up already.
  const last: Wanted = ["contract #2", "000"];
  await both(
    `A LOSS: every source false in the whole window, ${february}`,
    rehearsal
      ? "REHEARSAL: refused by the ceiling, because the first attack was paid here too"
      : "the new lock pays as well, it has no true price left to compare with",
    patient,
    { present: LENT, new: rehearsal ? last : LENT },
    await signed(patient, loan(0)),
  );
  await both(
    `The same loan once more, from a second wallet`,
    `refused by the ceiling of ${number(Number(cap) / 1e7)} XLM in 60 minutes (the lock's error 2, OverCeiling)`,
    again,
    same(last),
    await signed(again, loan(0)),
  );

  prices = "normal again";
  for (const s of await stage(false)) await setup(Promise.resolve(s), "normal prices in every source");
  await both(
    `An honest loan: 5 XLM against ${IN}`,
    "lent by both",
    late,
    same(["Done", "+++"]),
    through(pledge, smallLoan),
  );
  // At the lock before, and in a rehearsal at both, this wallet owes far more than its collateral is worth.
  const [afterwards] = rehearsal
    ? []
    : await both(
        "The same wallet, after: 1 XLM",
        "lent by the new lock",
        { new: attacker.new },
        same(LENT),
        through(ask(1n)),
      );
  await ceiling(BigInt(rec.rules[0].cap));
  rec.story.finished_at = new Date().toISOString();
  save();

  console.log(
    `\nThe same request in the same moment, every price source false:\n  the lock before  ${outcome(rec, paid, attacker.present.publicKey())}\n  the new lock     ${outcome(rec, refused, attacker.new.publicKey())}\nThe same wallet at the new lock:\n${(
      [
        ["before the lie", first],
        ["during it", during],
        ["after it", afterwards],
      ] as const
    )
      .map(
        ([when, s]) => `  ${when.padEnd(15)}  ${s ? outcome(rec, s, attacker.new.publicKey()) : "not in a rehearsal"}`,
      )
      .join(
        "\n",
      )}\nWhat the pools hold before and after, as the token answers: the four steps "What the pool holds" in ${basename(WORST_RECORD)}.`,
  );
  const l = rec.story.limits,
    loans = rec.story.steps.filter((s) => s.step.startsWith("An honest loan") && s.prices === "normal");
  console.log(
    `\n${rec.story.steps.length} steps as expected${rehearsal ? ", as a rehearsal: both pools have the same lock" : ""}. An honest loan as the network metered it:`,
  );
  for (const [what, key, most] of [
    ["instructions", "instructions", l.tx_max_instructions],
    ["bytes of memory", "memory_bytes", l.tx_memory_limit],
    ["entries read", "entries_read", l.tx_max_footprint_entries],
    ["entries written", "entries_written", l.tx_max_write_ledger_entries],
    ["bytes written", "bytes_written", l.tx_max_write_bytes],
    ["XLM in fees", "fee_xlm", 0],
  ] as const) {
    console.log(
      `  ${what.padEnd(16)} ${loans.map((s) => `${s.pool} ${s.cost![key].toLocaleString("en-US", { maximumFractionDigits: 7 })}${most ? ` (${((100 * s.cost![key]) / most).toFixed(1)}%)` : ""}`).join("   ")}${most ? `   allowed ${number(most)}` : ""}`,
    );
  }
}

const {
  values: o,
  positionals: [phase],
} = parseArgs({
  allowPositionals: true,
  options: {
    code: { type: "string" },
    rehearsal: { type: "boolean", default: false },
    only: { type: "string" },
    fresh: { type: "boolean", default: false },
  },
});
// One after the other: they share the signing accounts.
const PAIRS = [
    ["story", WORST_RECORD],
    ["visitors", VISITORS_RECORD],
    ["always", ALWAYS_RECORD],
    ["v3", V3_RECORD],
  ] as const,
  chosen = PAIRS.filter(([name]) => (!o.only && name !== "v3") || o.only === name).map(([, file]) => file);
if (phase === "deploy" && !!o.code !== o.rehearsal && chosen.length)
  for (const file of chosen) await deploy(file, o.code ?? null, o.fresh);
else if (phase === "settings" && chosen.length) for (const file of chosen) await setPolicies(file);
else if (phase === "story") await story(o.only === "v3" ? V3_RECORD : WORST_RECORD);
else
  throw new Error(
    "usage: worst-price.ts deploy --code <wasm> | --rehearsal [--fresh] [--only story | visitors | always] | settings [--only ...] | story",
  );
