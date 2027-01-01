// Run through scripts/scenario-testnet.sh, after deploy-testnet.sh. Each step checks its own result and aborts on a surprise.
// Phases: bot (response time of the real bot), story (main pool, ends frozen), sandbox (a visitor's walkthrough),
// status-admin (the pool controlled like Fixed v2.1), recover (at least 30 minutes, finishes the story). No argument: all.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import {
  Chain,
  GUARDIAN_ERROR,
  Mode,
  Outcome,
  POLICY_ERROR,
  POOL_STATUS,
  RequestType,
  SorobanDataBuilder,
  TESTNET_BID,
  TransactionBuilder,
  readHoldId,
  readIncident,
  readOpenIncident,
  readAssets,
  sleep,
  stellarAsset,
  xdr,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
import {
  STATUS_ADMIN_SHA256,
  chainTime,
  creationOf,
  fund,
  keep,
  loadKeys,
  loadRecord,
  multisigSend,
  multisigTx,
  policyFor,
  presign,
  saveRecord,
  sendForMultisig,
  type BotSample,
  type Role,
  type ScenarioStep,
  type TxEntry,
} from "./lib.ts";

const UNIT = 10_000_000n;
const NORMAL = 1_057n * 10n ** 11n; // 1.057, the last trade before the February incident
const BAD = 10_674n * 10n ** 12n; // 106.74, the February print
const NOT_TRIPPED = `contract #${POLICY_ERROR.NotTripped}`;
const INVALID_POOL_STATUS = "contract #1206"; // Blend PoolError
const NOT_ENOUGH_SIGNATURES = "contract #5"; // AuthenticationError of Stellar's built-in account check
const ROUND_SECONDS = 300n; // the feed's resolution

const chain = new Chain();
await chain.assertTestnet();
const keys = loadKeys();
const rec = loadRecord()!;
if (!rec?.contracts.policy_engine) throw new Error("nothing deployed; run scripts/deploy-testnet.sh first");
const id = (n: string) => rec.contracts[n].id;
const pub = (r: Role) => keys[r].publicKey();
const [pool, engine, guardian, feed, asset] = [
  id("pool"),
  id("policy_engine"),
  id("guardian"),
  id("test_feed"),
  id("token_ustry"),
];
const target = { pool, asset };
const policy = policyFor(feed, asset);

const statusOf = async (p: string) => (await chain.view<{ status: number }>(p, "get_config")).status;
const status = () => statusOf(pool);
const incidents = () => chain.view<number>(engine, "incident_count");
const openIncident = () => readOpenIncident(chain, engine, target);
function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unexpected: ${what}`);
}

/** Reads the file again before each write, so `sandbox` can run while `recover` waits. */
function update(change: () => void): void {
  Object.assign(rec, loadRecord());
  change();
  saveRecord(rec);
}

async function note(
  steps: () => ScenarioStep[],
  p: string,
  step: string,
  expected: string,
  observed: string,
  sent: Sent,
  error?: string,
): Promise<void> {
  const s = await statusOf(p);
  const tx = keep(sent);
  check(
    tx.ok === !error && (!error || (tx.error ?? "").startsWith(error)),
    `${step}: ${tx.hash} ${tx.ok ? "succeeded" : `failed with ${tx.error}`}`,
  );
  update(() => steps().push({ step, expected, observed, pool_status: `${s} ${POOL_STATUS[s]}`, tx }));
  console.log(
    `${step}\n  ${observed} | pool ${POOL_STATUS[s]} | ${tx.ok ? "success" : `FAILED (${tx.error})`} ${tx.hash}`,
  );
}
const record = (step: string, expected: string, observed: string, sent: Sent, error?: string) =>
  note(() => rec.scenario!.steps, pool, step, expected, observed, sent, error);
/** A transaction the story needs but that is not a step of it. Its hash is kept too. */
function setup(sent: Sent, why: string): TxEntry {
  const tx = keep(sent, why);
  update(() => rec.scenario!.setup.push(tx));
  return tx;
}

async function setPrice(price: bigint, ts?: bigint): Promise<Sent> {
  const last = await chain.view<bigint>(feed, "last_timestamp");
  const now = BigInt(await chainTime(chain));
  return chain.invoke(keys.deployer, feed, "set_price", {
    asset: stellarAsset(asset),
    price,
    timestamp: ts ?? (now > last ? now : last + 1n),
  });
}
const submitArgs = (role: Role, token: string, amount: bigint, request_type: number): Args => ({
  from: pub(role),
  spender: pub(role),
  to: pub(role),
  requests: [{ address: token, amount, request_type }],
});

/** Main pool Active, no open incident, and enough normal prices in the window. The DAO clears what an earlier run left. */
async function clean(): Promise<void> {
  if (await openIncident())
    setup(await chain.invoke(keys.dao, engine, "resolve", target), "DAO closes the open incident by hand");
  if ((await status()) > 1) {
    setup(
      await chain.invoke(keys.dao, guardian, "set_status", { pool, pool_status: 3 }),
      "DAO lifts the freeze by hand",
    );
    setup(await chain.invoke(keys.anyone, pool, "update_status"), "Blend sets the pool Active");
  }
  check((await status()) <= 1, "the pool is not active at the start");
  const now = BigInt(await chainTime(chain));
  const last = await chain.view<bigint>(feed, "last_timestamp");
  // the window reaches back records + 1 resolutions; leave room for the prices and bot runs that follow
  const window = 14n * ROUND_SECONDS;
  const rounds =
    (await chain.view<{ price: bigint; timestamp: bigint }[] | undefined>(feed, "prices", {
      asset: stellarAsset(asset),
      records: 20,
    })) ?? [];
  if (rounds.filter((r) => r.price === NORMAL && r.timestamp >= now - window).length >= 10) return;
  const from = last + 1n > now - window ? last + 1n : now - window;
  for (let i = 0n; i < 19n; i++) setup(await setPrice(NORMAL, from + ((now - from) * i) / 18n), "normal price");
}

// ---------------------------------------------------------------- bot
/** Starts the real bot and publishes a bad price at a moment it can't know. The bot only polls the chain. */
async function bot(samples = 5): Promise<void> {
  await clean();
  setup(await chain.invoke(keys.dao, engine, "set_policy", { ...target, policy }), "DAO writes the tested policy");
  setup(await setPrice(NORMAL), "normal price, because going Active needs a fresh one");
  setup(await chain.invoke(keys.dao, engine, "set_mode", { ...target, mode: 1 }), "Active for the bot runs");
  const exe = process.env.FIREBREAK_BOT;
  const args = ["run", "--policy", engine, "--watch", `${pool}:${asset}`];
  const env = { ...process.env, FIREBREAK_BOT_SECRET: keys.bot.secret() };
  const child = exe
    ? spawn(exe, args, { env })
    : spawn("cargo", ["run", "--release", "-q", "-p", "firebreak-watcher", "--", ...args], { env });
  let exited: string | null = null;
  child.on("error", (e) => {
    exited = String(e);
  });
  child.on("exit", (c) => {
    exited ??= `exit ${c}`;
  });
  child.stderr.on("data", (d) => process.stderr.write(`bot: ${d}`));
  type Line = { event: string; tx?: string; status?: string; response_seconds?: number };
  const lines: Line[] = [];
  createInterface({ input: child.stdout }).on("line", (l) => {
    console.log(`bot: ${l}`);
    lines.push(JSON.parse(l));
  });
  update(() => {
    rec.scenario!.bot = [];
  });
  try {
    for (let i = 0; i < samples; i++) {
      setup(await setPrice(NORMAL), "normal price before a bot run");
      const wait = 10_000 + Math.random() * 20_000;
      await sleep(wait);
      const from = lines.length;
      const price = keep(await setPrice(BAD), "bad price for a bot run");
      let hit: Line | undefined;
      for (let t = 0; t < 120 && !hit; t++) {
        if (exited) throw new Error(`the bot stopped: ${exited}`);
        await sleep(1_000);
        hit = lines.slice(from).find((l) => l.event === "trigger" && l.tx);
      }
      check(!!hit, "the bot did not trigger within 120 s");
      const trigger = keep(await chain.lookup(hit.tx!), "sent by the bot");
      check(trigger.ok && (await status()) === 2, `the bot's trigger ${trigger.hash} did not freeze the pool`);
      const sample: BotSample = {
        price,
        trigger,
        response_seconds: (Date.parse(trigger.closed_at) - Date.parse(price.closed_at)) / 1000,
        bot_reported_seconds: hit.response_seconds ?? null,
      };
      update(() => rec.scenario!.bot!.push(sample));
      console.log(
        `bot run ${i + 1}: ${sample.response_seconds} s, ${trigger.ledger - price.ledger} ledger(s) after the bad price`,
      );
      // normal price first, or the bot would freeze the pool again
      setup(await setPrice(NORMAL), "normal price after a bot run");
      await clean();
    }
  } finally {
    child.kill();
  }
}

// ---------------------------------------------------------------- story
async function story(): Promise<void> {
  await clean();
  setup(
    await chain.invoke(keys.dao, engine, "set_policy", { ...target, policy }),
    "DAO writes the tested policy, which starts in Shadow",
  );

  // ---- 1. normal price
  {
    setup(await setPrice(NORMAL), "normal price");
    const before = await incidents();
    // A call that fails in simulation returns no footprint, so borrow it from `check` and `mode`, which read the same entries.
    const entries = new Map<string, xdr.LedgerKey>();
    for (const fn of ["check", "mode", "open_incident"]) {
      const sim = await chain.simulate(await chain.build(pub("anyone"), await chain.callOp(engine, fn, target)), fn);
      for (const k of [...sim.transactionData.getReadOnly(), ...sim.transactionData.getReadWrite()])
        entries.set(k.toXDR("base64"), k);
    }
    const data = new SorobanDataBuilder()
      .setFootprint([...entries.values()], [])
      .setResources(40_000_000, 100_000, 0)
      .setResourceFee("5000000")
      .build();
    const bare = await chain.build(pub("anyone"), await chain.callOp(engine, "trigger", target));
    const tx = TransactionBuilder.cloneFrom(bare, { fee: String(5_000_000 + TESTNET_BID), sorobanData: data }).build();
    tx.sign(keys.anyone);
    const sent = await chain.submit(tx);
    check(
      !sent.ok && (await incidents()) === before && (await status()) <= 1,
      "a trigger at a normal price did something",
    );
    await record("Trigger at a normal price", "rejected, nothing stored", "NotTripped", sent, NOT_TRIPPED);
  }

  // ---- 2. bad price, Shadow
  await record("Bad price published (106.74 after 1.057)", "the feed accepts it", "price stored", await setPrice(BAD));
  {
    const sent = await chain.invoke(keys.anyone, engine, "trigger", target);
    const inc = await openIncident();
    check(inc?.mode === Mode.Shadow && inc.hold === 0 && (await status()) <= 1, "Shadow mode touched the pool");
    await record(
      "Trigger in Shadow mode, sent by an outsider",
      "incident recorded, pool untouched",
      `Shadow incident ${inc.id} recorded`,
      sent,
    );
  }

  // ---- 3. the DAO promotes the policy
  await record(
    "DAO promotes the policy to Active",
    "accepted",
    "mode is Active",
    await chain.invoke(keys.dao, engine, "set_mode", { ...target, mode: 1 }),
  );

  // ---- 4. a borrow that only works at the bad price, signed before the freeze
  setup(await setPrice(BAD), "bad price again");
  const loot = submitArgs("borrower", id("token_usdc"), 50_000n * UNIT, RequestType.Borrow);
  const borrow = await chain.prepare(
    keys.borrower,
    await chain.callOp(pool, "submit", loot),
    "borrow at the bad price",
  );
  {
    const sent = await chain.invoke(keys.anyone, engine, "trigger", target);
    const inc = await openIncident();
    check(inc?.mode === Mode.Active && (await status()) === 2, "the pool was not frozen");
    check(
      inc.hold !== 0 && inc.hold === (await readHoldId(chain, guardian, pool)),
      "the freeze is not the hold of this incident",
    );
    await record(
      "Trigger in Active mode, sent by an outsider",
      "pool goes to Admin_On_Ice",
      `Active incident ${inc.id} opened`,
      sent,
    );
  }
  await record(
    "Borrow of 50,000 tUSDC, which simulated successfully before the freeze",
    "fails",
    "Blend InvalidPoolStatus",
    await chain.submit(borrow),
    INVALID_POOL_STATUS,
  );

  // ---- 5. exits stay open
  await record(
    "Supplier withdraws 1,000 tUSDC while frozen",
    "works",
    "withdrawn",
    await chain.invoke(
      keys.supplier,
      pool,
      "submit",
      submitArgs("supplier", id("token_usdc"), 1_000n * UNIT, RequestType.Withdraw),
    ),
  );
  await record(
    "Borrower repays 1 tUSDC while frozen",
    "works",
    "repaid",
    await chain.invoke(
      keys.borrower,
      pool,
      "submit",
      submitArgs("borrower", id("token_usdc"), UNIT, RequestType.Repay),
    ),
  );

  // ---- 6. an outsider tries the DAO lane
  {
    const op = await chain.callOp(guardian, "set_status", { pool, pool_status: 0 });
    // The simulation asks for the DAO's signature; the outsider sends it without one.
    const sent = await chain.submit(await chain.prepare(keys.anyone, op, "outsider set_status"));
    check(!sent.ok && (await status()) === 2, "an outsider changed the pool status");
    await record(
      "Outsider calls the guardian to unfreeze the pool",
      "fails, no DAO signature",
      "rejected",
      sent,
      "auth",
    );
  }
}

// ---------------------------------------------------------------- recover
/** The tested policy wants 6 normal rounds and a hold of 360 ledgers. Rounds are published in real time, one per 300 s. */
async function recover(): Promise<void> {
  const inc = await openIncident();
  check(inc?.mode === Mode.Active, "no Active incident to recover from; run the story phase first");
  // Either would only show after the 30-minute wait.
  check(!inc.dao_only, "only the DAO may close this incident");
  check(
    inc.hold === (await readHoldId(chain, guardian, pool)),
    "the DAO has moved the pool since the freeze; run the story phase again",
  );
  // A stale or tripping neighbour blocks recovery, and this phase only publishes prices for one asset.
  const watched = await readAssets(chain, engine, pool);
  check(watched.length === 1 && watched[0] === asset, `the pool has other policies: ${watched}`);
  // counted from the feed, so an interrupted run picks up where it stopped
  const normalRounds = async () => {
    const rounds = await chain.view<{ price: bigint; timestamp: bigint }[]>(feed, "prices", {
      asset: stellarAsset(asset),
      records: 20,
    });
    const bad = rounds.findIndex((r) => r.price !== NORMAL);
    return { count: bad < 0 ? rounds.length : bad, last: rounds[0].timestamp };
  };
  for (;;) {
    const { count, last } = await normalRounds();
    const ledger = (await chain.server.getLatestLedger()).sequence;
    const held = ledger > inc.opened_ledger + policy.min_hold_ledgers;
    const now = BigInt(await chainTime(chain));
    if (count >= policy.normal_rounds && held && now - last < 400n) break;
    if (now - last >= ROUND_SECONDS || count === 0) {
      setup(await setPrice(NORMAL), "back to the normal price");
      console.log(
        `normal round ${count + 1}; ${Math.max(0, inc.opened_ledger + policy.min_hold_ledgers - ledger)} ledgers of the hold left`,
      );
    }
    await sleep(10_000);
  }
  const sent = await chain.invoke(keys.anyone, engine, "recover", target);
  const closed = await readIncident(chain, engine, inc.id);
  check(closed?.outcome === Outcome.Recovered && (await status()) === 1, "the pool did not recover");
  await record(
    `Recovery after ${policy.normal_rounds} normal rounds and a hold of ${policy.min_hold_ledgers} ledgers, sent by an outsider`,
    "pool is Active again",
    `incident ${inc.id} closed as Recovered`,
    sent,
  );
  await record(
    "Borrow of 10 tUSDC after recovery",
    "works",
    "borrowed",
    await chain.invoke(
      keys.borrower,
      pool,
      "submit",
      submitArgs("borrower", id("token_usdc"), 10n * UNIT, RequestType.Borrow),
    ),
  );
  update(() => {
    rec.scenario!.finished_at = new Date().toISOString();
  });
}

// ---------------------------------------------------------------- sandbox
/** What the dashboard does for a judge, with a wallet that has only friendbot XLM. */
async function sandbox(): Promise<void> {
  const box = rec.sandbox!;
  const c = (n: string) => box.contracts[n].id;
  const t = { pool: c("pool"), asset: c("token_xlm") };
  update(() => {
    rec.sandbox!.walkthrough = [];
  });
  const me = keys.visitor;
  const log = (...a: [string, string, string, Sent]) => note(() => rec.sandbox!.walkthrough!, t.pool, ...a);
  const stage = (bad: boolean) => chain.invoke(me, c("feed"), "stage", { bad });
  const borrow = (amount: string) => submitArgs("visitor", c("token_usd"), BigInt(amount), RequestType.Borrow);
  const refused = async (contractId: string, fn: string, args: Args, code: number, what: string) => {
    const e = await chain
      .build(pub("visitor"), await chain.callOp(contractId, fn, args))
      .then((tx) => chain.simulate(tx, fn))
      .then(
        () => null,
        (err) => err,
      );
    check(e?.code === code, `${what}: expected error ${code}, got ${e ? e.message : "success"}`);
    console.log(`${what}\n  refused with error ${code}`);
  };
  /** Any visitor, whatever the last one left behind. */
  const repair = async () => {
    await log(
      "Visitor stages a normal history",
      "works without any key of ours",
      "20 normal rounds, ending now",
      await stage(false),
    );
    const open = await readOpenIncident(chain, c("policy_engine"), t);
    if (!open) return;
    while ((await chain.server.getLatestLedger()).sequence <= open.opened_ledger + 3) await sleep(2_000);
    await log(
      "Visitor recovers the pool",
      "pool is Active again",
      "recovered",
      await chain.invoke(me, c("policy_engine"), "recover", t),
    );
  };
  await repair();
  await log(
    "Visitor supplies 100 XLM from friendbot as collateral",
    "works",
    "supplied",
    await chain.invoke(
      me,
      t.pool,
      "submit",
      submitArgs("visitor", t.asset, BigInt(box.attack.collateral), RequestType.SupplyCollateral),
    ),
  );
  await refused(t.pool, "submit", borrow(box.attack.borrow), 1205, "Borrow of 5,000 sUSD at the normal price");
  await refused(c("policy_engine"), "trigger", t, POLICY_ERROR.NotTripped, "Trigger at the normal price");
  await log(
    "Visitor stages the bad price",
    "works without any key of ours",
    "newest round is 106.74",
    await stage(true),
  );
  await chain.simulate(
    await chain.build(pub("visitor"), await chain.callOp(t.pool, "submit", borrow(box.attack.borrow))),
    "borrow at the bad price",
  );
  console.log("The same borrow at the bad price\n  would go through (simulated, not sent)");
  await log(
    "Visitor triggers",
    "pool goes to Admin_On_Ice",
    "frozen",
    await chain.invoke(me, c("policy_engine"), "trigger", t),
  );
  await refused(t.pool, "submit", borrow(box.attack.borrow), 1206, "The same borrow after the freeze");
  await repair();
  await log(
    "Visitor borrows 10 sUSD",
    "works",
    "borrowed",
    await chain.invoke(me, t.pool, "submit", borrow(box.attack.small_borrow)),
  );
  check((await statusOf(t.pool)) === 1, "the sandbox is not Active at the end");
}

// ---------------------------------------------------------------- status-admin
/** The pool controlled like Fixed v2.1 on mainnet. Starts and ends without Firebreak in charge, so it can be run again. */
async function statusAdmin(): Promise<void> {
  if (!rec.status_admin) throw new Error("this record has no status-admin pool; run scripts/deploy-testnet.sh");
  const c = (n: string) => rec.status_admin!.contracts[n].id;
  const [p, sa, reh, g, eng, owner] = [
    c("pool"),
    c("status_admin"),
    c("rehearsal"),
    c("guardian"),
    c("policy_engine"),
    pub("multisig"),
  ];
  const t = { pool: p, asset };
  const counts: Record<string, number> = {};
  update(() => {
    Object.assign(rec.status_admin!, { steps: [], setup: [], checks: [], multisig_transactions: counts });
  });
  const log = (...a: [string, string, string, Sent, string?]) => note(() => rec.status_admin!.steps!, p, ...a);
  const aside = (sent: Sent, why: string) => update(() => rec.status_admin!.setup!.push(keep(sent, why)));
  /** One transaction with four signatures, counted under `part`. */
  const multisig = async (part: string, contractId: string, fn: string, args: Args = {}) => {
    const sent = await multisigSend(chain, keys, contractId, fn, args);
    counts[part] = (counts[part] ?? 0) + 1;
    update(() => {
      rec.status_admin!.multisig_transactions = counts;
    });
    return sent;
  };
  const stage = async (bad: boolean) =>
    aside(
      await chain.invoke(keys.anyone, c("feed"), "stage", { bad }),
      bad ? "price goes to 106.74" : "price is 1.057 again",
    );
  const outsider = (fn: string) => chain.invoke(keys.anyone, eng, fn, t);
  const pay = (role: Role, token: string, amount: bigint, type: number) =>
    chain.invoke(keys[role], p, "submit", submitArgs(role, token, amount * UNIT, type));
  const open = () => readOpenIncident(chain, eng, t);
  const statusIs = async (want: number, what: string) => {
    const s = await statusOf(p);
    check(s === want, `${what}: the pool is ${POOL_STATUS[s]}`);
  };
  const ownerIs = async (want: string, contractId = sa) => {
    const o = await chain.view<string>(contractId, "get_owner");
    check(o === want, `${contractId} is owned by ${o}`);
  };
  /** Reads, records and insists. */
  const confirm = async (when: string, reads: [string, () => Promise<unknown>, unknown][]) => {
    for (const [read, get, want] of reads) {
      const { sequence } = await chain.server.getLatestLedger();
      const value = String(await get());
      const ok = value === String(want);
      update(() => rec.status_admin!.checks!.push({ when, ledger: sequence, read, value, ok }));
      console.log(`${when}: ${read} = ${value}`);
      check(ok, `${read} is ${value}, not ${want}`);
    }
  };
  const code = (name: string) => rec.status_admin!.contracts[name].wasm_sha256;
  /** The code a contract started with, from the transaction that created it. Later code could sit on planted storage. */
  const born = async (name: string) => {
    const { id: contractId, tx } = rec.status_admin!.contracts[name];
    const made = creationOf((await chain.lookup(tx!)).raw.envelopeXdr);
    return made?.id === contractId ? made.wasm : `not created by ${tx}`;
  };
  const ready = () => chain.view<boolean>(g, "is_ready", { pool: p, engine: eng });
  const deadline = async (ledgers = 1_000) => (await chain.server.getLatestLedger()).sequence + ledgers;
  const heldEnough = async () => {
    const i = await open();
    while ((await chain.server.getLatestLedger()).sequence <= i!.opened_ledger + 3) await sleep(2_000);
  };

  // ---- what an interrupted run left
  for (const contractId of [sa, reh])
    if ((await chain.view<string>(contractId, "get_owner")) === g) {
      aside(
        await multisigSend(chain, keys, g, "return_status_admin", {
          status_admin: contractId,
          to: owner,
          live_until_ledger: await deadline(),
        }),
        "clean-up after an earlier run",
      );
      aside(await multisigSend(chain, keys, contractId, "accept_ownership", {}), "clean-up after an earlier run");
    }
  if (await open()) aside(await multisigSend(chain, keys, eng, "resolve", t), "clean-up after an earlier run");
  await stage(false);

  // ---- 1. as on mainnet today
  await log(
    "Multisig sets the status to Admin_Active through the status-admin, as on mainnet today",
    "works with 4 of 7 signatures",
    "status set",
    await multisig("before", sa, "set_status", { pool: p, pool_status: 0 }),
  );
  await statusIs(0, "start");
  check(!(await ready()), "Firebreak is in charge before the hand-over");

  // ---- 2. everything that gives Firebreak no power yet. Same order as docs/handoff/contracts.md
  await log(
    "Multisig names the policy engine in the guardian",
    "works",
    "engine set",
    await multisig("hand_over", g, "set_policy_engine", { engine: eng }),
  );
  await log(
    "Multisig tells the guardian to set the status of this pool through the status-admin",
    "works",
    "route set",
    await multisig("hand_over", g, "set_status_admin", { pool: p, status_admin: sa }),
  );
  await log(
    "Multisig opens the policy lane for the pool",
    "works",
    "pool registered",
    await multisig("hand_over", g, "set_target", { pool: p, enabled: true }),
  );
  await log(
    "Multisig writes the policy at level 4, which starts in Shadow",
    "works",
    "policy set",
    await multisig("policy", eng, "set_policy", { ...t, policy: policyFor(c("feed"), asset, 3, 4) }),
  );
  await stage(true);
  {
    const sent = await outsider("trigger");
    const inc = await open();
    check(inc?.mode === Mode.Shadow && inc.hold === 0, "no Shadow incident");
    await log(
      "Trigger in Shadow mode before the hand-over, sent by an outsider",
      "incident recorded, pool untouched",
      `Shadow incident ${inc.id} recorded`,
      sent,
    );
    await statusIs(0, "Shadow mode");
  }
  await stage(false);

  const daoAndCode: [string, () => Promise<unknown>, unknown][] = [
    ["guardian.dao()", () => chain.view(g, "dao"), owner],
    ["guardian code hash", () => chain.wasmHash(g), code("guardian")],
    ["guardian code at creation", () => born("guardian"), code("guardian")],
  ];
  await confirm("before the rehearsal", [
    ...daoAndCode,
    ["engine.dao()", () => chain.view(eng, "dao"), owner],
    ["engine code hash", () => chain.wasmHash(eng), code("policy_engine")],
    ["engine code at creation", () => born("policy_engine"), code("policy_engine")],
    ["guardian.policy_engine()", () => chain.view(g, "policy_engine"), eng],
    ["engine.guardian()", () => chain.view(eng, "guardian"), g],
    ["guardian.status_admin(pool)", () => chain.view(g, "status_admin", { pool: p }), sa],
    ["pool.get_admin()", () => chain.view(p, "get_admin"), sa],
    ["status-admin code hash", () => chain.wasmHash(sa), STATUS_ADMIN_SHA256],
    ["rehearsal code hash", () => chain.wasmHash(reh), STATUS_ADMIN_SHA256],
  ]);

  // ---- 3. the rehearsal, with a status-admin that serves no pool
  await log(
    "Rehearsal: multisig offers a spare status-admin to the guardian",
    "works",
    "ownership offered",
    await multisig("rehearsal", reh, "transfer_ownership", { new_owner: g, live_until_ledger: await deadline() }),
  );
  await log(
    "Rehearsal: multisig makes the guardian accept it",
    "works",
    "ownership moved",
    await multisig("rehearsal", g, "accept_status_admin", { status_admin: reh }),
  );
  await ownerIs(g, reh);
  await log(
    "Rehearsal: multisig makes the guardian offer it back",
    "works",
    "ownership offered",
    await multisig("rehearsal", g, "return_status_admin", {
      status_admin: reh,
      to: owner,
      live_until_ledger: await deadline(),
    }),
  );
  await log(
    "Rehearsal: multisig accepts it",
    "the multisig owns it again",
    "ownership moved",
    await multisig("rehearsal", reh, "accept_ownership"),
  );
  await confirm("after the rehearsal", [["rehearsal.get_owner()", () => chain.view(reh, "get_owner"), owner]]);

  // ---- 4. a guardian that belongs to somebody else. If the multisig ever offers to a wrong address, this stops it.
  const foreign = c("foreign_guardian");
  const take = { status_admin: reh };
  await log(
    "Multisig offers the spare status-admin to a guardian with another DAO, by mistake",
    "works, an offer changes nothing yet",
    "ownership offered",
    await multisig("wrong_guardian", reh, "transfer_ownership", {
      new_owner: foreign,
      live_until_ledger: await deadline(),
    }),
  );
  const refusal = await chain
    .build(pub("dao"), await chain.callOp(foreign, "accept_status_admin", take))
    .then((tx) => chain.simulate(tx, "accept"))
    .then(
      () => null,
      (e) => e.code,
    );
  if (refusal === GUARDIAN_ERROR.WrongOwner) {
    const like = [
      { fn: "dao", args: {} },
      { id: reh, fn: "get_owner", args: {} },
    ];
    await log(
      "The other DAO tries to accept it with its guardian",
      "fails, the owner is not its DAO",
      "WrongOwner",
      await chain.submit(await presign(chain, keys.dao, foreign, "accept_status_admin", take, like, undefined, true)),
      `contract #${GUARDIAN_ERROR.WrongOwner}`,
    );
  } else {
    check(refusal === null, `the other DAO was refused with ${refusal}`);
    console.log("This guardian is from before 24 Dec 2026 and would accept it, so that step is left out");
  }
  await log(
    "Multisig withdraws the wrong offer",
    "works",
    "offer withdrawn",
    await multisig("wrong_guardian", reh, "transfer_ownership", { new_owner: foreign, live_until_ledger: 0 }),
  );
  await ownerIs(owner, reh);

  // ---- 5. the real hand-over
  await confirm("right before the real offer", daoAndCode);
  const offer = { new_owner: g, live_until_ledger: await deadline(120_960) }; // about a week
  const answer = await chain.submit(await multisigTx(chain, keys, sa, "transfer_ownership", offer, 3)).then(
    () => "accepted",
    (e) => String(e.message),
  );
  check(/tx_bad_auth/.test(answer), `a transaction with three signatures: ${answer}`);
  update(() => {
    rec.status_admin!.three_signature_envelope = "tx_bad_auth, refused before it reached a ledger";
  });
  console.log("Hand-over sent by the multisig with three signatures\n  refused by the network: tx_bad_auth");
  await log(
    "Hand-over with three of the seven signatures, sent by an outsider",
    "fails, four are needed",
    "rejected",
    await sendForMultisig(chain, keys, sa, "transfer_ownership", offer, 3),
    NOT_ENOUGH_SIGNATURES,
  );
  await log(
    "Multisig offers the status-admin to the guardian",
    "works",
    "ownership offered",
    await multisig("hand_over", sa, "transfer_ownership", offer),
  );
  await ownerIs(owner);
  await log(
    "Multisig makes the guardian accept it",
    "the guardian owns the status-admin",
    "ownership moved",
    await multisig("hand_over", g, "accept_status_admin", { status_admin: sa }),
  );
  await confirm("after the hand-over", [
    ["status_admin.get_owner()", () => chain.view(sa, "get_owner"), g],
    ["guardian.is_ready(pool, engine)", ready, true],
    ["pool.get_admin()", () => chain.view(p, "get_admin"), sa],
  ]);

  // ---- 6. Active
  await log(
    "Multisig promotes the policy to Active",
    "works",
    "mode is Active",
    await multisig("policy", eng, "set_mode", { ...t, mode: Mode.Active }),
  );
  await stage(true);
  const loot = submitArgs("borrower", id("token_usdc"), 50_000n * UNIT, RequestType.Borrow);
  const borrow = await chain.prepare(keys.borrower, await chain.callOp(p, "submit", loot), "borrow at the bad price");
  const deposit = await chain.prepare(
    keys.supplier,
    await chain.callOp(p, "submit", submitArgs("supplier", id("token_usdc"), 100n * UNIT, RequestType.Supply)),
    "supply before the freeze",
  );
  const freeze = async (step: string) => {
    const sent = await outsider("trigger");
    const inc = await open();
    check(
      inc?.mode === Mode.Active && inc.hold !== 0 && inc.hold === (await readHoldId(chain, g, p)),
      "no Active incident behind a hold",
    );
    await log(step, "pool goes to Admin_Frozen", `Active incident ${inc.id} opened`, sent);
    await statusIs(4, "freeze");
    return inc.id;
  };
  await freeze("Trigger in Active mode, sent by an outsider. The guardian sets the status through the status-admin");
  await log(
    "Borrow of 50,000 tUSDC, which simulated successfully before the freeze",
    "fails",
    "Blend InvalidPoolStatus",
    await chain.submit(borrow),
    INVALID_POOL_STATUS,
  );
  await log(
    "New supply of 100 tUSDC, which simulated successfully before the freeze",
    "fails: level 4 also stops supplying",
    "Blend InvalidPoolStatus",
    await chain.submit(deposit),
    INVALID_POOL_STATUS,
  );
  await log(
    "Supplier withdraws 1,000 tUSDC while frozen",
    "works",
    "withdrawn",
    await pay("supplier", id("token_usdc"), 1_000n, RequestType.Withdraw),
  );
  await log(
    "Borrower repays 1 tUSDC while frozen",
    "works",
    "repaid",
    await pay("borrower", id("token_usdc"), 1n, RequestType.Repay),
  );
  await stage(false);
  await heldEnough();
  await log(
    "Recovery, sent by an outsider. SHORTENED: a hold of 3 ledgers, not 360, and normal rounds staged at once",
    "pool is Admin_Active again",
    "recovered",
    await outsider("recover"),
  );
  await statusIs(0, "recovery");
  await log(
    "Borrow of 10 tUSDC after recovery",
    "works",
    "borrowed",
    await pay("borrower", id("token_usdc"), 10n, RequestType.Borrow),
  );

  // ---- 7. the multisig overrules Firebreak: first without closing the lane, then the safe way
  await stage(true);
  await freeze("Second bad price, second freeze by an outsider");
  await log(
    "Multisig lifts the freeze but leaves the policy lane open, while the price is still bad",
    "works, but does not last",
    "status set",
    await multisig("override_lane_open", g, "set_status", { pool: p, pool_status: 0 }),
  );
  await statusIs(0, "override");
  const last = await freeze("An outsider freezes the pool again, because the evidence still trips");
  await log(
    "Multisig closes the policy lane first",
    "works",
    "lane closed",
    await multisig("override", g, "set_target", { pool: p, enabled: false }),
  );
  {
    const sent = await multisig("override", g, "set_status", { pool: p, pool_status: 0 });
    const e = await outsider("trigger").then(
      () => null,
      (err) => err,
    );
    check(e?.code === POLICY_ERROR.GuardianRejected, `a trigger with the lane closed: ${e ? e.message : "success"}`);
    await log(
      "Multisig lifts the freeze with the lane closed, while the price is still bad",
      "works and lasts",
      "status set. A trigger is then refused in simulation: GuardianRejected (8)",
      sent,
    );
    await statusIs(0, "override with the lane closed");
  }
  await stage(false);
  await log(
    "Multisig opens the lane again once the price is normal",
    "works",
    "pool registered",
    await multisig("override", g, "set_target", { pool: p, enabled: true }),
  );
  check(await ready(), "the lane did not open again");
  await log(
    "Recovery call after the override, sent by an outsider",
    "only closes the incident",
    "incident closed as Resolved, pool untouched",
    await outsider("recover"),
  );
  check(
    (await readIncident(chain, eng, last))?.outcome === Outcome.Resolved,
    "the incident was not closed as Resolved",
  );
  await statusIs(0, "after the override");

  // ---- 8. the way back
  await log(
    "Multisig switches the policy engine off",
    "no new freeze is possible",
    "no engine",
    await multisig("take_back", g, "set_policy_engine", { engine: undefined }),
  );
  await log(
    "Multisig makes the guardian offer the status-admin back",
    "works",
    "ownership offered",
    await multisig("take_back", g, "return_status_admin", {
      status_admin: sa,
      to: owner,
      live_until_ledger: await deadline(),
    }),
  );
  await log(
    "Multisig accepts it",
    "the multisig owns the status-admin again",
    "ownership moved",
    await multisig("take_back", sa, "accept_ownership"),
  );
  await ownerIs(owner);
  check(!(await ready()), "Firebreak is still in charge");
  await log(
    "Multisig sets the status directly again: on ice",
    "works",
    "status set",
    await multisig("after", sa, "set_status", { pool: p, pool_status: 2 }),
  );
  await statusIs(2, "direct control");
  await log(
    "Multisig sets the status directly again: active",
    "works",
    "status set",
    await multisig("after", sa, "set_status", { pool: p, pool_status: 0 }),
  );
  await statusIs(0, "end");
  console.log("multisig transactions", counts);
}

// ---------------------------------------------------------------- run
const phase = process.argv[2] ?? "all";
if (!["all", "bot", "story", "sandbox", "status-admin", "recover"].includes(phase))
  throw new Error("usage: scenario.ts [all] | bot | story | sandbox | status-admin | recover");
await fund(chain, pub("bot"));
await fund(chain, pub("visitor"));
if (phase === "sandbox") await sandbox();
else if (phase === "status-admin") await statusAdmin();
else if (phase === "recover") await recover();
else if (phase === "all" || phase === "bot" || phase === "story") {
  const old = rec.scenario;
  const kept = phase === "story" && old ? { bot: old.bot, setup: old.setup } : {};
  update(() => {
    rec.scenario = { started_at: new Date().toISOString(), steps: [], setup: [], ...kept };
  });
  if (phase !== "story") await bot();
  if (phase !== "bot") await story();
  if (phase === "all") {
    await sandbox();
    await statusAdmin();
    await recover();
  }
}
