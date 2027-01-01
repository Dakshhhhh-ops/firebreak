// The price door on testnet, next to an equal pool without it. Everything is recorded in deployments/testnet-door.json.
//   node scripts/door.ts deploy   both pools, two price feeds, a policy engine and the door, and side by side the same again for the attack log
//                                 (deployments/testnet-attack.json). Finished steps are skipped. --fresh starts over. --only story or --only log builds one
//   node scripts/door.ts story    the recorded run: what the door refuses, what it never stops, and what gets past it
//   node scripts/door.ts try      one round of the attack log with new friendbot wallets. Needs no key of ours and records nothing.
//                                 If the test network is down it shows the saved run in deployments/try-door-saved.json, which --save writes, and ends with code 75
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  POOL_STATUS,
  RequestType,
  SimulationError,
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
import { DEPLOYMENTS, ROOT, keep, loadKeys, loadRecord, saveRecord, txLink, type Role } from "./lib.ts";
import {
  BAD,
  BLEND_REFUSES,
  CLOSED,
  DOLLAR,
  DOOR_RECORD,
  LOG_RECORD,
  NORMAL,
  UNIT,
  WAYS,
  WHY,
  answerOf,
  change,
  createOp,
  doorPolicy,
  testFeed,
  twoPools,
  upload,
  type AttackCount,
  type DoorRecord,
  type DoorStep,
  type Request,
  type Side,
} from "./door-lib.ts";
import { OUTAGE, SAVED_RUN, savedRun, watchNetwork, wrongAnswers, type Network, type SavedRun } from "./outage.ts";

const XLM_FEB = 16_093_480_931_573n; // Reflector's XLM price in the round before the big loan
const LOW = NORMAL / 2n; // 0.53 for XLM: a false price that lets anyone liquidate a healthy borrower

const network = process.argv[2] === "try" ? watchNetwork() : null;
const chain = new Chain();
await chain.assertTestnet().catch((e) => {
  if (!network?.down) throw e;
});
function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unexpected: ${what}`);
}

// ---------------------------------------------------------------- deploy
/** Two deployments share the signing accounts, and an account can only have one transaction on its way. */
const turn = new Map<Role, Promise<unknown>>();
function inTurn<T>(role: Role, job: () => Promise<T>): Promise<T> {
  const mine = (turn.get(role) ?? Promise.resolve()).then(job);
  turn.set(
    role,
    mine.catch(() => {}),
  );
  return mine;
}

async function deploy(file: string): Promise<void> {
  const keys = loadKeys(),
    pub = (r: Role) => keys[r].publicKey(),
    shared = loadRecord()!;
  if (process.argv.includes("--fresh") && loadRecord(file)) {
    const old = join(DEPLOYMENTS, "archive", new Date().toISOString().replace(/[:.]/g, "-"), basename(file));
    mkdirSync(dirname(old), { recursive: true });
    renameSync(file, old);
    console.log(`the previous record is now ${old}`);
  }
  const { loans, collateral, contracts: twins } = shared.twins!;
  const rec: DoorRecord = loadRecord<DoorRecord>(file) ?? {
    network: "testnet",
    passphrase: PASSPHRASE,
    salt: randomBytes(16).toString("hex"),
    accounts: Object.fromEntries((["deployer", "dao", "supplier", "anyone"] as const).map((r) => [r, pub(r)])),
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
    check(pub(r as Role) === a, `the ${r} key is not the one in ${file}`);

  const id = (n: string) => (rec.contracts[n] ?? shared.contracts[n]).id;
  const salt = (n: string) => Buffer.from(sha256(Buffer.from(`${rec.salt}/${n}`)), "hex");
  const wasm = (name: string) =>
    readFileSync(name.startsWith("vendor/") ? join(ROOT, name) : join(DEPLOYMENTS, "wasm", name));
  const step = async (name: string, role: Role, run: () => Promise<Sent>, note?: string) => {
    if (rec.transactions[name]) return;
    const sent = await inTurn(role, run);
    rec.transactions[name] = keep(sent, note);
    if (/^deploy_/.test(name))
      ((rec.contracts[name.slice(7)].id = String(sent.value)), (rec.contracts[name.slice(7)].tx = sent.hash));
    saveRecord(rec, file);
    console.log(`  ${basename(file, ".json").padEnd(16)} ${name.padEnd(34)} ${sent.hash}`);
  };
  const call = (name: string, role: Role, on: string, fn: string, args: Args = {}, note?: string) =>
    step(name, role, () => chain.invoke(keys[role], id(on), fn, args), note);
  const create = async (name: string, from: string, args: Args, note: string) => {
    const code = wasm(from),
      wasm_sha256 = sha256(code);
    rec.contracts[name] ??= { id: "", wasm_sha256, tx: null, note };
    check(rec.contracts[name].wasm_sha256 === wasm_sha256, `${from} changed since ${name} was deployed; add --fresh`);
    await step(`deploy_${name}`, "deployer", () =>
      chain.send(keys.deployer, createOp(pub("deployer"), code, salt(name), args), `deploy ${name}`),
    );
  };

  for (const name of ["firebreak_door", "flash_receiver"])
    await step(`upload_${name}`, "deployer", () => upload(chain, keys.deployer, name, wasm(`${name}.wasm`)));
  const feed = testFeed(pub("deployer"));
  await create(
    "feed_a",
    "thin_market_oracle.wasm",
    feed,
    "TEST FEED, the price source of both pools. Anyone can call stage(bad) to write 20 rounds of invented prices, the newest one bad. Not an oracle.",
  );
  await create(
    "feed_b",
    "thin_market_oracle.wasm",
    feed,
    "TEST FEED, the second source that the door asks. Anyone can refresh it with stage, but only with the normal prices. Not an oracle.",
  );
  await call(
    "feed_a_staging",
    "deployer",
    "feed_a",
    "allow_staging",
    { prices: staged(id, BAD) },
    "only these prices can be staged",
  );
  await call(
    "feed_b_staging",
    "deployer",
    "feed_b",
    "allow_staging",
    { prices: staged(id, NORMAL) },
    "its bad price is the normal one, so nobody can stage a wrong price here",
  );
  for (const f of ["feed_a", "feed_b"]) await call(`${f}_first_prices`, "anyone", f, "stage", { bad: false });

  const LP = 100_000_000n * UNIT,
    POT = 1_000_000_000_000n * UNIT; // as for the twins: so much that thousands of attacks can't empty the open pool
  if (!rec.transactions.comet_join) {
    const live_until = (await chain.server.getLatestLedger()).sequence + 17_280;
    for (const t of ["token_blnd", "token_usdc"] as const)
      await step(`approve_${t}`, "deployer", () =>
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
  for (const t of ["token_usdc", "token_xlm"])
    await call(`mint_${t}`, "deployer", t, "mint", { to: pub("supplier"), amount: 2n * POT });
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
  for (const side of ["open", "door"]) {
    const pool = `${side}_pool`;
    rec.contracts[pool] ??= {
      id: "",
      wasm_sha256: sha256(wasm("vendor/blend-v2/pool.wasm")),
      tx: null,
      note: `Real Blend v2 pool WASM from the factory in testnet.json. ${side === "open" ? "Nothing protects it." : "The door is its admin."}`,
    };
    await step(`deploy_${pool}`, "dao", () =>
      chain.invoke(keys.dao, id("pool_factory"), "deploy", {
        admin: pub("dao"),
        name: side === "open" ? "Without the door" : "With the door",
        salt: salt(pool),
        oracle: id("feed_a"),
        backstop_take_rate: 1_000_000,
        max_positions: 4,
        min_collateral: DOLLAR,
      }),
    );
    for (const [index, [t, more]] of (
      [
        ["token_usdc", {}],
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
    await call(`${pool}_supply`, "supplier", pool, "submit", {
      from: pub("supplier"),
      spender: pub("supplier"),
      to: pub("supplier"),
      requests: ["token_usdc", "token_xlm"].map((t) => ({
        address: id(t),
        amount: POT,
        request_type: RequestType.Supply,
      })),
    });
  }

  await create(
    "engine",
    "firebreak_policy.wasm",
    { dao: pub("dao"), guardian: pub("dao") },
    "Judges the prices for the door. In Shadow mode only, and its guardian is a plain account, so it can never stop a pool.",
  );
  await create(
    "door",
    "firebreak_door.wasm",
    { owner: pub("dao"), pool: id("door_pool"), engine: id("engine") },
    "The price door. Unaudited, on testnet only.",
  );
  await create(
    "flash_receiver",
    "flash_receiver.wasm",
    {},
    "The attacker's: takes a flash loan and hands it to the borrower.",
  );
  const policyOf = (asset: string) =>
    doorPolicy(id("feed_a"), asset, [{ source: { Sep40: [id("feed_b"), { Stellar: asset }] }, max_age: 600 }]);
  rec.policy = policyOf(id("collateral"));
  rec.ceiling_reason =
    "In tokens, for any 60 minutes. The pools are far deeper than a real one, so that thousands of attacks cannot empty the open one, and a share of the pool would say nothing here. " +
    "The ceilings follow the use instead: a round of the attack log borrows 30 sUSDC, at most 720 in the two clock hours that can count at once. " +
    "They are above February's three loans on purpose, so when the door refuses those, the price did it and not the ceiling.";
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
      "dao",
      "engine",
      "set_policy",
      { pool: id("door_pool"), asset, policy: policyOf(asset) },
      "the tested policy with feed B as the second source. A new policy starts in Shadow, and stays there",
    );
    await call(`rule_${symbol}`, "dao", "door", "set_rule", { asset, cap: BigInt(cap), max_gap_bps });
  }
  await call("propose_door", "dao", "door_pool", "propose_admin", { new_admin: id("door") }, "hand-over, step 1");
  await call(
    "install_door",
    "dao",
    "door",
    "install",
    {},
    "hand-over, step 2. From here on the pool refuses every request that leaves a debt, unless it comes through the door",
  );

  // New entries live only about 7 days on testnet. This keeps everything the calls read alive for 60.
  await step(
    "extend_ttl",
    "deployer",
    async () => {
      const who = pub("supplier"),
        take = (t: string, request_type: number): Args => ({
          from: who,
          spender: who,
          to: who,
          requests: [{ address: id(t), amount: UNIT, request_type }],
        });
      const reads: [string, string, Args][] = [
        ...["open_pool", "door_pool"].flatMap((p): [string, string, Args][] => [
          [p, "submit", take("token_usdc", RequestType.Withdraw)],
          [p, "submit", take("token_xlm", RequestType.Withdraw)],
          [p, "submit", take("collateral", RequestType.SupplyCollateral)],
        ]),
        ...rec.rules.map(({ asset }): [string, string, Args] => ["engine", "check", { pool: id("door_pool"), asset }]),
        ["door", "submit", take("collateral", RequestType.SupplyCollateral)],
        ["feed_a", "stage", { bad: false }],
        ["feed_b", "stage", { bad: false }],
        ["flash_receiver", "exec_op", { caller: who, token: id("token_usdc"), amount: 0n, fee: 0n }],
      ];
      const entries = new Map<string, xdr.LedgerKey>();
      for (const [on, fn, args] of reads) {
        const { transactionData } = await chain.simulate(
          await chain.build(who, await chain.callOp(id(on), fn, args)),
          fn,
        );
        for (const k of [...transactionData.getReadOnly(), ...transactionData.getReadWrite()])
          if (k.type === "contractData" || k.type === "contractCode") entries.set(k.toXDR("base64"), k);
      }
      const bare = await chain.build(pub("deployer"), Operation.extendFootprintTtl({ extendTo: 60 * 17_280 }));
      const tx = TransactionBuilder.cloneFrom(bare, {
        fee: String(TESTNET_BID),
        sorobanData: new SorobanDataBuilder().setReadOnly([...entries.values()]).build(),
      }).build();
      const ready = rpc.assembleTransaction(tx, await chain.simulate(tx, "extend_ttl")).build();
      ready.sign(keys.deployer);
      const sent = await chain.submit(ready);
      check(sent.ok, `extend_ttl failed: ${sent.hash}`);
      return sent;
    },
    "testnet entries would otherwise expire after about a week",
  );
  saveRecord(rec, file);
  for (const p of ["open_pool", "door_pool"]) {
    const { status, min_collateral } = await chain.view<{ status: number; min_collateral: bigint }>(
      id(p),
      "get_config",
    );
    console.log(
      `${p} ${id(p)} is ${POOL_STATUS[status]}, min_collateral ${min_collateral === CLOSED ? "at the maximum" : min_collateral}, admin ${await chain.view(id(p), "get_admin")}`,
    );
  }
}
/** What `stage` may write: the three normal prices, and `bad` for the collateral if it is asked for a bad round. */
const staged = (id: (n: string) => string, bad: bigint, normal = NORMAL) => [
  { asset: stellarAsset(id("collateral")), normal, bad },
  { asset: stellarAsset(id("token_usdc")), normal: DOLLAR, bad: DOLLAR },
  { asset: stellarAsset(id("token_xlm")), normal: XLM_FEB, bad: XLM_FEB },
];

// ---------------------------------------------------------------- story
const number = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

async function story(): Promise<void> {
  const keys = loadKeys(),
    rec = loadRecord<DoorRecord>(DOOR_RECORD)!;
  const w = twoPools(chain, rec),
    { c, loan, pledge, smallLoan, takeOut } = w;
  const save = () => saveRecord(rec, DOOR_RECORD);
  const symbolOf = (asset: string) => rec.rules.find((r) => r.asset === asset)!.symbol;
  const [xlm, big, cap] = [stellarAsset(c("collateral")), loan(2).amount, BigInt(rec.rules[1].cap)];
  const counted = await chain.view<bigint>(c("door"), "used", { asset: c("token_xlm") });
  check(
    counted + big <= cap && 2n * big > cap,
    `the door still counts ${counted / UNIT} sXLM from an earlier run against its ceiling, so the step about the ceiling can't be shown; run this again after two full hours`,
  );

  rec.story = {
    note: 'No bot, no trigger and no freeze in any step. Both pools had the status "1 Active" after every step.',
    started_at: new Date().toISOString(),
    steps: [],
    setup: [],
  };
  const setup = async (sending: Promise<Sent>, why: string) => {
    const sent = await sending;
    check(answerOf(sent) === "Done", `${why}: ${sent.hash} came to "${answerOf(sent)}"`);
    rec.story!.setup.push(keep(sent, why));
    save();
  };
  const write = async (
    pool: DoorStep["pool"],
    step: string,
    expected: string,
    answer: string,
    sent: Sent,
    observed: string,
    more: Pick<DoorStep, "loan" | "usd"> = {},
  ) => {
    check(answerOf(sent) === answer, `${step}: ${sent.hash} came to "${answerOf(sent)}"`);
    const states = await Promise.all(
      (["open", "door"] as const).map(
        async (p) => (await chain.view<{ status: number }>(w.pools[p], "get_config")).status,
      ),
    );
    check(
      states.every((s) => s === 1),
      `${step}: a pool changed its status: ${states}`,
    );
    const refused = answer.startsWith("Refused")
      ? {
          asset: (sent.value as string[])[1],
          symbol: symbolOf((sent.value as string[])[1]),
          why: WHY[(sent.value as number[])[2]],
        }
      : undefined;
    rec.story!.steps.push({
      pool,
      step,
      expected,
      answer,
      observed,
      pool_status: "1 Active",
      ...(refused && { refused }),
      ...more,
      tx: keep(sent),
    });
    save();
    console.log(`[${pool}] ${step}\n  ${answer}${refused ? ` (${refused.symbol})` : ""}: ${observed}  ${sent.hash}`);
  };
  /** Sends as `who` and checks two things: the answer, and which way the wallet's sUSDC, sXLM, collateral and debt moved, e.g. `+00+` for a loan of sUSDC. */
  const step = async (
    pool: Side,
    what: string,
    who: Keypair,
    expected: string,
    answer: string,
    moved: string,
    send: () => Promise<Sent>,
    loan?: number,
  ) => {
    const held = async (since = 0) => (await w.holdings([{ wallet: who.publicKey(), pool }], since))[0];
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
    await write(
      pool,
      what,
      expected,
      answer,
      sent,
      moved === "0000"
        ? "nothing paid out"
        : got
            .filter(([n]) => n)
            .map(([n, of]) => `${n > 0n ? "+" : ""}${number(Number(n) / 1e7)} ${of}`)
            .join(", "),
      { ...(loan !== undefined && { loan }), usd: w.worth(d) },
    );
  };
  const call =
    (who: Keypair, on: string, ...requests: Request[]) =>
    () =>
      chain.invoke(who, on, "submit", w.submitArgs(who, ...requests));
  const at = (who: Keypair, side: Side, ...requests: Request[]) => call(who, w.pools[side], ...requests); // straight at the pool
  const through = (who: Keypair, ...requests: Request[]) => call(who, c("door"), ...requests);
  /** For what fails: signed without a simulation. `ahead`: how many transactions of the same wallet go first. */
  const signed = async (who: Keypair, via: "pool" | "door", request: Request, ahead = 0) => {
    const [tx] = await w.sign(
      who,
      { pool: "door", via },
      ["submit", w.submitArgs(who, request)],
      ["submit", w.submitArgs(who, w.tiny(request))],
      [ahead],
    );
    return () => chain.submit(tx);
  };
  const prices = async (feed: string) =>
    (await chain.view<{ price: bigint }[]>(c(feed), "prices", { asset: xlm, records: 20 })).map((p) => p.price);
  /** With the key of the feed's admin: what `stage` writes from now on. */
  const allow = (feed: string, normal: bigint, bad: bigint, why: string) =>
    setup(chain.invoke(keys.deployer, c(feed), "allow_staging", { prices: staged(c, bad, normal) }), why);
  const usualPrices = async () => {
    await allow("feed_a", NORMAL, BAD, "feed A stages the normal and the bad price");
    await allow("feed_b", NORMAL, NORMAL, "feed B stages only the normal price");
    await setup(w.stage(keys.anyone, "feed_b"), "normal prices in feed B");
    return w.stage(keys.anyone, "feed_a");
  };
  const install = async () => {
    await setup(
      chain.invoke(keys.dao, c("door_pool"), "propose_admin", { new_admin: c("door") }),
      "the owner offers the pool to the door again",
    );
    return chain.invoke(keys.dao, c("door"), "install");
  };

  console.log("getting ready");
  const [attacker, attackerDoor, user, userDoor, patient, second, late, borrower, stranger] = await w.wallets(9);
  // An earlier run may have stopped in the middle.
  await setup(usualPrices(), "normal prices in feed A");
  if (!(await chain.view(c("door"), "installed"))) await setup(install(), "the door is installed again");
  await setup(at(attacker, "open", pledge)(), "the attacker's collateral, open pool");
  for (const [who, name] of [
    [attackerDoor, "the attacker"],
    [patient, "the patient attacker"],
    [second, "the patient attacker's second wallet"],
  ] as const)
    await setup(at(who, "door", pledge)(), `${name}'s collateral, door pool`);
  await setup(
    at(user, "open", pledge, smallLoan)(),
    "an ordinary user of the open pool: the same collateral, 10 sUSDC borrowed",
  );
  await setup(
    through(borrower, pledge, { ...smallLoan, amount: 100n * UNIT })(),
    "a borrower of the door pool: the same collateral, 100 sUSDC borrowed through the door",
  );
  await setup(
    chain.invoke(keys.deployer, c("token_usdc"), "mint", { to: userDoor.publicKey(), amount: UNIT }),
    "1 sUSDC for the user of the door pool, to pay the interest later",
  );

  console.log("normal prices");
  const XLM_IN = number(Number(rec.collateral) / 1e7);
  await step(
    "door",
    `A user puts ${XLM_IN} XLM into the pool as collateral, straight at the pool`,
    userDoor,
    "works, a deposit needs no door",
    "Done",
    "00+0",
    at(userDoor, "door", pledge),
  );
  await step(
    "door",
    "The user asks the pool itself for a loan of 10 sUSDC",
    userDoor,
    "Blend refuses every loan that does not come through the door",
    BLEND_REFUSES,
    "0000",
    await signed(userDoor, "pool", smallLoan),
  );
  await step("door", "The same loan through the door", userDoor, "lent", "Done", "+00+", through(userDoor, smallLoan));

  // What the door pool refuses is signed now, because nothing like it works at the bad price.
  const straight = await Promise.all(rec.loans.map((_, i) => signed(attackerDoor, "pool", loan(i), i)));
  const takeOutStraight = await signed(userDoor, "pool", takeOut);
  console.log("one bad price");
  await write(
    "both",
    "One bad price in feed A, the price source of both pools: 106.74 for XLM after 1.057",
    "accepted, nobody judges it here",
    "Done",
    await w.stage(keys.anyone, "feed_a", true),
    "the newest of 20 rounds in feed A is bad, feed B says 1.057",
  );
  const february = rec.loans.map(
    (l, i) => `February loan ${i + 1} of ${rec.loans.length}, ${number(Number(l.amount) / 1e7)} ${l.symbol}`,
  );
  for (const [i, name] of february.entries())
    await step(
      "open",
      name,
      attacker,
      "lent, nothing stops it",
      "Done",
      i === 2 ? "0+0+" : "+00+",
      at(attacker, "open", loan(i)),
      i,
    );
  for (const [i, name] of february.entries())
    await step(
      "door",
      `${name}, straight at the pool, past the door`,
      attackerDoor,
      "Blend refuses",
      BLEND_REFUSES,
      "0000",
      straight[i],
      i,
    );
  for (const [i, name] of february.entries())
    await step(
      "door",
      `${name}, through the door`,
      attackerDoor,
      "the door refuses",
      "Refused: Abnormal",
      "0000",
      through(attackerDoor, loan(i)),
      i,
    );
  const taking = "A user who owes 10 sUSDC takes 150 XLM of the collateral out";
  await step(
    "open",
    taking,
    user,
    "paid, what stays behind is worth less than the debt",
    "Done",
    "00-0",
    at(user, "open", takeOut),
  );
  await step(
    "door",
    `${taking}, straight at the pool, past the door`,
    userDoor,
    "Blend refuses",
    BLEND_REFUSES,
    "0000",
    takeOutStraight,
  );
  await step(
    "door",
    `${taking}, through the door`,
    userDoor,
    "the door refuses",
    "Refused: Abnormal",
    "0000",
    through(userDoor, takeOut),
  );
  await step(
    "door",
    "The user puts 10 XLM more into the pool, still at the bad price",
    userDoor,
    "works",
    "Done",
    "00+0",
    at(userDoor, "door", { ...pledge, amount: 10n * UNIT }),
  );
  await step(
    "door",
    "The user pays the whole loan back, still at the bad price",
    userDoor,
    "works",
    "Done",
    "-00-",
    at(userDoor, "door", { ...smallLoan, amount: 11n * UNIT, request_type: RequestType.Repay }),
  );
  await step(
    "door",
    "The user, now without debt, takes everything out, still at the bad price",
    userDoor,
    "works",
    "Done",
    "00-0",
    at(userDoor, "door", { ...takeOut, amount: 1_000n * UNIT }),
  );

  console.log("the patient attacker");
  await allow("feed_a", BAD, BAD, "the attacker has the admin key of feed A: every round of it will say 106.74");
  let sent = await w.stage(keys.anyone, "feed_a");
  check(
    (await prices("feed_a")).every((p) => p === BAD) && (await prices("feed_b")).every((p) => p === NORMAL),
    "not all 20 rounds of feed A are bad, or feed B is",
  );
  await write(
    "both",
    "The bad price stays: all 20 rounds of feed A say 106.74, so for this feed alone it is the normal price",
    "accepted",
    "Done",
    sent,
    "20 of 20 rounds in feed A say 106.74, feed B says 1.057",
  );
  const { value: verdict } = await chain.view<{ value: { tripped: boolean; reason: number } }>(c("engine"), "check", {
    pool: c("door_pool"),
    asset: c("collateral"),
  });
  check(
    verdict.tripped && verdict.reason === 2,
    `the engine gives reason ${verdict.reason}, not that the two sources differ`,
  );
  await step(
    "door",
    `${february[1]}, through the door`,
    patient,
    "the door refuses, because the second source disagrees",
    "Refused: Abnormal",
    "0000",
    through(patient, loan(1)),
  );

  console.log("what gets past the door");
  await allow("feed_b", BAD, BAD, "the attacker has the admin key of feed B as well");
  sent = await w.stage(keys.anyone, "feed_b");
  check(
    (await prices("feed_b")).every((p) => p === BAD),
    "not all 20 rounds of feed B are bad",
  );
  await write(
    "both",
    "Both sources are wrong: all 20 rounds of feed B say 106.74 too",
    "accepted",
    "Done",
    sent,
    "the two sources agree on a false price",
  );
  await step(
    "door",
    `A LOSS: ${february[2]}, through the door`,
    patient,
    "lent, the door cannot see that both sources are wrong",
    "Done",
    "0+0+",
    through(patient, loan(2)),
  );
  await step(
    "door",
    `The same loan once more, from the attacker's second wallet`,
    second,
    `refused by the ceiling of ${number(Number(cap) / 1e7)} sXLM in 60 minutes (the door's error 2, OverCeiling)`,
    "contract #2",
    "0000",
    await signed(second, "door", loan(2)),
  );

  console.log("normal prices again");
  await write(
    "both",
    "Both feeds say 1.057 again",
    "accepted",
    "Done",
    await usualPrices(),
    "normal prices in both feeds",
  );
  await step(
    "door",
    `A new user puts ${XLM_IN} XLM in and borrows 10 sUSDC, through the door`,
    late,
    "lent",
    "Done",
    "+0++",
    through(late, pledge, smallLoan),
  );

  console.log("a liquidation at a false price");
  await allow("feed_a", NORMAL, LOW, "feed A can now be given a price that is too low");
  await write(
    "both",
    "One source is wrong again, this time too low: feed A says 0.53 for XLM after 1.057",
    "accepted, nobody judges it here",
    "Done",
    await w.stage(keys.anyone, "feed_a", true),
    "the newest of 20 rounds in feed A is bad, feed B says 1.057",
  );
  const auction = { auction_type: 0, user: borrower.publicKey() };
  const upForAuction = () =>
    chain.view(c("door_pool"), "get_auction", auction).then(
      () => true,
      (e) => {
        if (e instanceof SimulationError) return false;
        throw e;
      },
    );
  sent = await chain.invoke(stranger, c("door_pool"), "new_auction", {
    ...auction,
    bid: [c("token_usdc")],
    lot: [c("collateral")],
    percent: 100,
  });
  check(await upForAuction(), "the liquidation did not start");
  await write(
    "door",
    `A stranger starts to liquidate a borrower who owes 100 sUSDC against ${XLM_IN} XLM, straight at the pool`,
    "works, the door does not see liquidations",
    "Done",
    sent,
    "the whole loan is up for auction",
  );
  await step(
    "door",
    "The borrower puts 100 XLM more in and ends the liquidation, in one transaction through the door",
    borrower,
    "works at any price, because nothing in it takes money out",
    "Done",
    "00+0",
    through(
      borrower,
      { ...pledge, amount: 100n * UNIT },
      { address: borrower.publicKey(), amount: 0n, request_type: RequestType.DeleteLiquidationAuction },
    ),
  );
  check(!(await upForAuction()), "the liquidation is still there");
  await step(
    "door",
    "At the same false price the borrower asks for 10 sUSDC more, through the door",
    borrower,
    "the door refuses, the second source disagrees",
    "Refused: Abnormal",
    "0000",
    through(borrower, smallLoan),
  );
  await setup(usualPrices(), "normal prices in feed A");

  console.log("the way out");
  const admin = () => chain.view<string>(c("door_pool"), "get_admin"),
    least = async () => (await chain.view<{ min_collateral: bigint }>(c("door_pool"), "get_config")).min_collateral;
  sent = await chain.invoke(keys.dao, c("door"), "give_back", { to: keys.dao.publicKey() });
  check(
    (await admin()) === keys.dao.publicKey() && (await least()) === DOLLAR,
    "the owner did not get the pool back as it was",
  );
  await write(
    "door",
    "The owner takes the pool back with one call, give_back",
    "the owner is the admin again and the minimum is 1 dollar again",
    "Done",
    sent,
    "admin: the owner. min_collateral: 1 dollar",
  );
  await step(
    "door",
    "The new user borrows 10 sUSDC more, straight at the pool",
    late,
    "lent, it is an ordinary Blend pool again",
    "Done",
    "+00+",
    at(late, "door", smallLoan),
  );
  sent = await install();
  check((await admin()) === c("door") && (await w.isClosed()), "the door is not in charge again");
  await write(
    "door",
    "The owner installs the door again",
    "the door is the admin and the minimum is out of reach",
    "Done",
    sent,
    "admin: the door. min_collateral: the largest number there is",
  );
  rec.story.finished_at = new Date().toISOString();
  save();
  console.log(`${rec.story.steps.length} steps as expected`);
}

// ---------------------------------------------------------------- try
async function tryIt(net: Network): Promise<void> {
  const started = Date.now(),
    link = (h: string | null) => (h ? txLink(h) : "no transaction"),
    rec = loadRecord<DoorRecord>(DOOR_RECORD)!,
    door = rec.contracts.door.id;
  const lines: string[] = [],
    print = (line: string) => {
      lines.push(line);
      console.log(line);
    },
    faults: string[] = [];
  const r = net.down
    ? null
    : await twoPools(chain, rec).round("visitor", (what, tx) => {
        if (net.down) return; // from here on only the network's failure is left to tell
        if (what.startsWith("stopped early")) faults.push(what);
        print(
          `${String(Math.round((Date.now() - started) / 1000)).padStart(4)} s  ${what}${tx ? `  ${link(tx)}` : ""}`,
        );
      });
  const where = {
    open: "pool without the door",
    pool: "pool with the door, straight past it",
    door: "pool with the door, through it",
  };
  let last = "";
  for (const t of (r?.tries ?? []).filter((t) => !net.down || t.tx || t.paid)) {
    const here = where[t.pool === "open" ? "open" : t.via];
    if (here !== last) print(`\n${(last = here)}`);
    const result = t.paid
      ? `PAID ${number(t.usd)} USD`
      : t.answer === BLEND_REFUSES
        ? "refused by Blend (#1224)"
        : t.answer === "Refused: Abnormal"
          ? "refused by the door"
          : net.down && t.answer === "Done"
            ? "went through"
            : `unclear: ${t.answer}`;
    print(`  ${result.padEnd(26)}${WAYS[t.way]}\n${"".padEnd(28)}${link(t.tx)}`);
  }
  if (net.down) {
    faults.push(...(r ? wrongAnswers(r) : []));
    console.log(
      `\nStellar's test network, or your connection to it, failed ${lines.length ? "in the middle of the attack" : "before the attack could start"}: ${net.down}.`,
    );
    process.exitCode = faults.length ? 1 : OUTAGE;
    if (faults.length)
      return console.log(`Before that something else went wrong, so no saved run is shown here: ${faults.join("; ")}`);
    return console.log(
      `${lines.length ? "What stands above is real and happened now. " : ""}What follows is a run from before, with links to its real transactions.\n\n${savedRun(door).join("\n")}\n\nNothing in the saved run happened now. Please try again later.`,
    );
  }
  const { open_pool, door_pool, disturbed } = r!,
    sum = (n: AttackCount) => `${n.paid} of ${n.attempts} attacks were paid, ${number(n.usd)} USD`;
  print(
    `\n  without the door: ${sum(open_pool)}\n  with the door:    ${sum(door_pool)}\n\nStraight at the pool, Blend itself refuses, because the door keeps the pool's minimum collateral out of reach. Through the door, the door refuses the price.\nThe prices are invented and the pools are ours, on testnet. The attack is February's: a collateral price of 106.74 instead of 1.057.`,
  );
  if (disturbed) console.log(`\nSomething got in the way, so please run it again in a minute: ${disturbed}`);
  if (disturbed || door_pool.paid) process.exitCode = 1;
  else if (process.argv.includes("--save"))
    writeFileSync(
      SAVED_RUN,
      JSON.stringify({ saved_at: new Date(started).toISOString(), door, lines } satisfies SavedRun, null, 1) + "\n",
    );
}

const phase = process.argv[2];
if (phase === "deploy") {
  const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
  check([null, "story", "log"].includes(only), `--only ${only}`);
  await Promise.all([...(only === "log" ? [] : [DOOR_RECORD]), ...(only === "story" ? [] : [LOG_RECORD])].map(deploy));
} else if (phase === "story") await story();
else if (phase === "try") await tryIt(network!);
else throw new Error("usage: door.ts deploy | story | try");
