// Tests a pool that you plan, before it is there: what it does when its price stops, is old, falls or lies. On the test network, with test money, for nothing.
//   node scripts/pool-test.ts [settings.json]            opens two pools with your settings, one with our lock and one without, plays the cases on both and writes a report. 8 to 11 minutes
//   node scripts/pool-test.ts [settings.json] --check    only reads the file and says what it would do
//   node scripts/pool-test.ts [settings.json] --simulate only works out what the cases would come to, in a second, and fails if that breaks the limits in the file
//   node scripts/pool-test.ts [settings.json] --limits   the whole test, and fails if a result breaks them
//   node scripts/pool-test.ts [settings.json] --fresh    starts over instead of going on with a run that was interrupted
// The settings are those of new-pool.ts (examples/new-pool.json), with one part more, `test`. docs/TEST-YOUR-POOL.md explains it.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  Asset,
  Keypair,
  LostTransaction,
  Operation,
  PASSPHRASE,
  RequestType,
  SimulationError,
  TransactionBuilder,
  authorizeEntry,
  onChainError,
  scValToNative,
  sha256,
  sleep,
  stellarAsset,
  xdr,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { ROOT, chainTime, fund, loadRecord, type DeployRecord } from "./lib.ts";
import { UNIT, WHY, answerOf, patiently, settled, testFeed, type Request } from "./door-lib.ts";
import {
  BLEND_CODE,
  CODE,
  EXAMPLE,
  GUARDED_FEED,
  LATER,
  LOCK,
  blend,
  chain,
  create,
  invoke,
  journal,
  ownerCall,
  ownerCalls,
  putCode,
  signLike,
  step,
  title,
  type DryRun,
  type Settings,
  type Step,
  type Wallet,
} from "./new-pool.ts";
import {
  LIE,
  REAL,
  ROWS,
  judge,
  readSettings,
  refused,
  reportOf,
  simulate,
  sizesOf,
  summaryOf,
  textOf,
  tooOld,
  type Answer,
  type Result,
  type Results,
  type RowId,
  type Run,
  type Side,
  type Size,
} from "./pool-test-lib.ts";

const SOURCE = "deployments/wasm/thin_market_oracle.wasm",
  AGGREGATOR = "vendor/blnt-v3/oracle_aggregator.wasm";
const SIDES = ["alone", "lock"] as const,
  IDS = Object.keys(ROWS) as RowId[];
/** Our copy of BLNT's factory on the test network, from switch.ts. shortcut: when the network is wiped, `node scripts/switch.ts deploy blnt --fresh` has to make it again. */
const blntFactory = () =>
  loadRecord<DeployRecord>(join(ROOT, "deployments", "testnet-switch-blnt.json"))!.contracts.pool_factory;

const args = process.argv.slice(2),
  file = resolve(args.find((a) => !a.startsWith("--")) ?? EXAMPLE);
if (/^C[A-Z2-7]{55}$/.test(basename(file)))
  fail(
    "This tests a pool that you plan, from its settings. It does not take the address of a pool that is already there. Start from examples/new-pool.json.",
  );
if (args.some((a) => a.startsWith("--") && !["--check", "--simulate", "--limits", "--fresh"].includes(a)))
  fail("usage: node scripts/pool-test.ts [settings.json] [--check | --simulate] [--limits] [--fresh]");
if (!existsSync(file)) fail(`There is no file ${file}. Copy examples/new-pool.json, change it, and give its name.`);
const text = readFileSync(file, "utf8");
const plan = (() => {
  try {
    return readSettings(text);
  } catch (e) {
    return fail((e as Error).message);
  }
})();
const { settings, test } = plan,
  { feed } = test,
  sizes = sizesOf(plan),
  majority = feed.kind === "majority of three";
if (sha256(readFileSync(join(ROOT, LOCK.file))) !== LOCK.sha256)
  fail(`${LOCK.file} is not the lock that scripts/new-pool.ts names.`);

/** GitHub shows this file at the top of a run. */
function summary(text: string): void {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n`);
}
/** Whoever isn't signed in to GitHub sees no summary, but does see this. */
function annotate(why: string): void {
  if (process.env.GITHUB_ACTIONS)
    console.log(
      `::error title=Price test::${why.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`,
    );
}
function fail(why: string): never {
  console.error(why);
  annotate(why);
  summary(why);
  process.exit(1);
}

// ---------------------------------------------------------------- what an interrupted run has done already
type Done = Pick<Sent, "hash" | "ok" | "ledger" | "value">;
interface State {
  /** All wallets of the run come from it. They hold test money only, and the file is deleted at the end. */
  seed: string;
  started: string;
  seconds: number;
  settings: string;
  base?: number;
  round?: number;
  /** Signed transactions that were sent, and whose outcome isn't written down yet. */
  sent: Record<string, string>;
  steps: Record<string, Done>;
  asks: Record<string, Answer>;
  before: Partial<Record<Side, Answer>>[];
  results: Results;
  pools: Partial<Record<Side, string>>;
  records: {
    hash: string;
    ledger: number;
    by: string;
    what: string;
    says: string;
    envelopeXdr?: string;
    resultXdr?: string;
    diagnosticEventsXdr?: string[];
  }[];
}
const FOLDER = join(homedir(), ".config", "firebreak", "pool-test"),
  STATE = join(FOLDER, `${sha256(Buffer.from(text + LOCK.sha256)).slice(0, 16)}.json`);
if (args.includes("--fresh")) rmSync(STATE, { force: true });
const earlier: State | null = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : null;
const state: State = earlier ?? {
  seed: randomBytes(32).toString("hex"),
  started: new Date().toISOString(),
  seconds: 0,
  settings: sha256(Buffer.from(text)),
  sent: {},
  steps: {},
  asks: {},
  before: [],
  results: {},
  pools: {},
  records: [],
};
const began = Date.now(),
  already = state.seconds,
  seconds = () => already + Math.round((Date.now() - began) / 1000);
function save(): void {
  state.seconds = seconds();
  writeFileSync(`${STATE}.tmp`, JSON.stringify(state), { mode: 0o600 });
  renameSync(`${STATE}.tmp`, STATE);
}
const say = (what: string) => console.log(`${String(seconds()).padStart(4)} s  ${what}`);

const current = new AsyncLocalStorage<string>(),
  submitNow = chain.submit.bind(chain);
chain.submit = (tx) => {
  const key = current.getStore();
  if (key) {
    state.sent[key] = tx.toXDR();
    save();
  }
  return submitNow(tx);
};
/** Sends a new transaction, but first the one that an interrupted run or try signed for the same purpose: the network applies that once at most. */
async function once(key: string, fresh: () => Promise<Sent>, failureCounts = false): Promise<Sent> {
  if (state.sent[key]) {
    const before = await submitNow(
      TransactionBuilder.fromXDR(state.sent[key], PASSPHRASE) as Parameters<typeof submitNow>[0],
    ).catch((e) => {
      if (e instanceof LostTransaction || /^send /.test(e?.message)) return null;
      throw e;
    });
    if (before && (before.ok || failureCounts)) return before;
  }
  return current.run(key, fresh);
}

journal.show = () => {};
journal.send = (by, what, send) => once(`${by.name}: ${what}`, send);
journal.done = (by, what) => state.steps[`${by.name}: ${what}`] as Sent | undefined;
journal.keep = (by, what, sent) => {
  state.steps[`${by.name}: ${what}`] = {
    hash: sent.hash,
    ok: sent.ok,
    ledger: sent.ledger,
    value: typeof sent.value === "string" ? sent.value : undefined,
  };
  delete state.sent[`${by.name}: ${what}`];
  state.records.push({ hash: sent.hash, ledger: sent.ledger, by: by.name, what, says: "Done" });
  save();
};

// ---------------------------------------------------------------- the people and the money
const wallets = new Map<string, Wallet>();
function wallet(name: string): Wallet {
  const key = Keypair.fromRawEd25519Seed(Buffer.from(sha256(Buffer.from(`${state.seed}/${name}`)), "hex"));
  if (!wallets.has(name)) wallets.set(name, { name, key, address: key.publicKey() });
  return wallets.get(name)!;
}
const of = (side: Side, name: string) => wallet(`${name} (${side})`);
/** Those who hold test tokens. A new one for each risky loan, so that no loan stands in the way of the next. */
const HOLDERS = ["supplier", "honest", "tight", ...IDS];
const [root, helper, issuer, feeder, engineer] = ["root", "helper", "issuer", "feeder", "engineer"].map(wallet),
  publishers = [1, 2, 3].map((n) => wallet(`source ${n}`));

/** Several classic operations in one transaction. */
const many = (by: Wallet, what: string, ops: xdr.Operation[], signers: Wallet[] = []) =>
  step(by, what, () =>
    chain.deliver(async () => {
      const all = TransactionBuilder.cloneFrom(await chain.build(by.address, ops[0]));
      for (const op of ops.slice(1)) all.addOperation(op);
      const tx = all.build();
      tx.sign(by.key, ...signers.map((w) => w.key));
      return tx;
    }, what),
  );

const token = (symbol: string) => new Asset(`s${symbol}`, issuer.address),
  idOf = (symbol: string) => token(symbol).contractId(PASSPHRASE);
const [C, L] = [idOf(test.collateral), idOf(test.loan)];
const units = (tokens: number) => BigInt(Math.round(tokens * 1e7));
const priced = (symbol: string, times = 1) => BigInt(Math.round(test.prices[symbol] * times * 10 ** feed.decimals));

async function money(): Promise<void> {
  await Promise.all([root, helper].map((w) => patiently(() => fund(chain, w.address))));
  const rest = [
    issuer,
    feeder,
    engineer,
    ...publishers,
    ...SIDES.flatMap((s) => ["owner", "clerk", ...HOLDERS].map((n) => of(s, n))),
  ];
  await many(
    root,
    "open the accounts",
    rest.map((w) => Operation.createAccount({ destination: w.address, startingBalance: "150" })),
  );
  const busyWith = SIDES.flatMap((s) => IDS.map((n) => of(s, n)));
  await Promise.all([
    ...settings.assets.map(({ symbol }, i) =>
      step(busyWith[i], `make the test token ${symbol}`, () =>
        chain.send(busyWith[i].key, Operation.createStellarAssetContract({ asset: token(symbol) }), symbol),
      ),
    ),
    ...SIDES.map((side) => {
      const gets: [Wallet, string, number][] = [
        [of(side, "supplier"), test.loan, test.deposits],
        [of(side, "honest"), test.collateral, sizes.honest.collateral * 20],
        [of(side, "tight"), test.collateral, sizes.tight.collateral],
        ...IDS.map((id): [Wallet, string, number] => [of(side, id), test.collateral, sizes.risky[id].collateral]),
      ];
      const holders = HOLDERS.map((n) => of(side, n)),
        by = of(side, "supplier");
      return many(
        by,
        "hand out the test tokens",
        [
          ...holders.flatMap((w) =>
            [test.collateral, test.loan].map((symbol) =>
              Operation.changeTrust({ asset: token(symbol), source: w.address }),
            ),
          ),
          ...gets.map(([w, symbol, tokens]) =>
            Operation.payment({
              asset: token(symbol),
              destination: w.address,
              amount: (Number(units(tokens)) / 1e7).toFixed(7),
              source: issuer.address,
            }),
          ),
        ],
        [...holders.filter((w) => w !== by), issuer],
      );
    }),
  ]);
}

// ---------------------------------------------------------------- the prices
/** The first source is the pool's own, and the one whose past the lock judges. The other two are further ones. */
let sources: string[] = [],
  price = "";
const said: ({ level: number; sudden: boolean; at: number } | null)[] = [null, null, null];
/** Old rounds of the first source, before the last two. The lock wants up to 19 before the newest one, none of them older than 100 minutes. */
const OLD = 18,
  ROUND = 300;
const TOO_OLD = tooOld(feed);

/** Makes a source say this many times the real price in all of its last 20 rounds. `sudden`: only the newest round is false. */
async function write(i: number, level: number, sudden = false): Promise<number> {
  const by = publishers[i],
    old = said[i];
  if (old?.level !== level) {
    const prices = [
      { asset: stellarAsset(C), normal: priced(test.collateral, level), bad: priced(test.collateral, LIE) },
      { asset: stellarAsset(L), normal: priced(test.loan), bad: priced(test.loan) },
    ];
    await invoke(by, `say ${level} times the price from now on (${Date.now()})`, sources[i], "allow_staging", {
      prices,
    });
  }
  const { ledger } = await invoke(
    by,
    `write 20 rounds${sudden ? ", the newest one false" : ""} (${Date.now()})`,
    sources[i],
    "stage",
    { bad: sudden },
  );
  said[i] = { level, sudden, at: Date.now() };
  return ledger;
}
/** Every source says the real price. Waits until every node knows it. */
async function normal(): Promise<void> {
  const ledgers = await Promise.all(
    [0, 1, 2].map((i) =>
      said[i]?.level === 1 && !said[i]!.sudden && Date.now() - said[i]!.at < 200_000 ? 0 : write(i, 1),
    ),
  );
  await settled(chain, Math.max(...ledgers));
}

/** Resolves when the pools can be opened. `past`: the first source has its old rounds, which takes longer. */
async function makeSources(): Promise<{ past: Promise<unknown> }> {
  for (const path of [SOURCE, majority ? GUARDED_FEED : AGGREGATOR])
    await putCode(feeder, `upload ${path.split("/").at(-1)}`, path);
  sources = await Promise.all(
    publishers.map((by) =>
      create(by, "create a price source", SOURCE, { ...testFeed(by.address), decimals: feed.decimals }),
    ),
  );
  const front = async () => {
    price = majority
      ? await create(feeder, "create the pool's own price", GUARDED_FEED, {
          sources,
          max_gap_bps: Math.round(feed.max_gap_percent * 100),
          max_age: BigInt(feed.max_age!),
        })
      : // An hour is the longest that this contract takes. The test's old price is about 10 minutes old, so an hour stands for "never".
        await create(feeder, "create the pool's own price", AGGREGATOR, {
          admin: feeder.address,
          base: { tag: "Other", values: ["USD"] },
          decimals: feed.decimals,
          max_age: BigInt(feed.max_age ?? 3_600),
        });
    if (!majority) await invoke(feeder, "let it read the first source", price, "add_oracle", { oracle_id: sources[0] });
  };
  const past = async () => {
    state.base ??= (await chainTime(chain)) - 1_500;
    await rounds(Array.from({ length: OLD }, (_, i) => state.base! + (i - OLD) * 200));
  };
  const rest = state.results.stale ? Promise.resolve() : Promise.all([1, 2].map((i) => write(i, 1))).then(past);
  rest.catch(() => {}); // whoever waits for it gets the error
  await front();
  return { past: rest };
}
/** Rounds at the real price with these times, for both assets at once. Only the first publisher may write there, so for the second asset that wallet signs and another one sends. */
async function rounds(timestamps: number[]): Promise<void> {
  const [mine, sender] = [publishers[0], publishers[1]];
  const args = (id: string, symbol: string, t: number): Args => ({
    asset: stellarAsset(id),
    price: priced(symbol),
    timestamp: BigInt(t),
  });
  await Promise.all([
    (async () => {
      for (const t of timestamps)
        await invoke(
          mine,
          `write a round of ${test.collateral} for ${t}`,
          sources[0],
          "set_price",
          args(C, test.collateral, t),
        );
    })(),
    (async () => {
      for (const t of timestamps)
        await step(sender, `send a round of ${test.loan} for ${t}`, async () => {
          const op = await chain.callOp(sources[0], "set_price", args(L, test.loan, t)),
            { result, latestLedger } = await chain.simulate(await chain.build(sender.address, op, "0"), "set_price");
          const auth = await Promise.all(
            result!.auth.map((a) => authorizeEntry(a, mine.key, latestLedger + 100, PASSPHRASE)),
          );
          return chain.send(
            sender.key,
            Operation.invokeContractFunction({
              contract: sources[0],
              function: "set_price",
              args: (await chain.spec(sources[0])).funcArgsToScVals("set_price", args(L, test.loan, t)),
              auth,
            }),
            "set_price",
          );
        });
    })(),
  ]);
}

/** Writes the first source's two newest rounds with old times, so that it is out of date about 80 seconds from now. */
async function stopSource(): Promise<void> {
  const newest = (await chainTime(chain)) - TOO_OLD + 80;
  if (state.round && newest - ROUND <= state.round) {
    // Rounds have to stay 5 minutes apart, or a feed with a limit for jumps finds nothing to compare with.
    await sleep((state.round + ROUND - newest + 1) * 1000);
    return stopSource();
  }
  state.round = newest; // before they are there: after an interruption the next ones have to be later than these
  await rounds([newest - ROUND, newest]);
  if (!majority)
    for (const [symbol, id, max_dev] of [
      [test.collateral, C, feed.max_jump_percent],
      [test.loan, L, 0],
    ] as const)
      await invoke(feeder, `let it price ${symbol}`, price, "add_asset", {
        asset: stellarAsset(id),
        oracle_id: sources[0],
        oracle_asset: stellarAsset(id),
        max_dev,
      });
}

// ---------------------------------------------------------------- the two pools
const made = { alone: { ...LATER }, lock: { ...LATER } };
const target = (side: Side) => (side === "lock" ? made.lock.door : made.alone.pool);

/** One wallet insures both pools, so one call has to wait for the other. */
let insured = Promise.resolve();
/** Opens a pool with the settings of the file. `nearly` is called a few steps before it is open. */
async function openPool(
  side: Side,
  there: { pool_factory: string; insurance_fund?: string },
  nearly: () => void,
): Promise<void> {
  const owner = of(side, "owner"),
    clerk = of(side, "clerk"),
    m = made[side];
  m.salt = Buffer.from(sha256(Buffer.from(`${state.seed}/${side}`)), "hex");
  const mine: Settings = {
    ...settings,
    owner: owner.address,
    pool_factory: there.pool_factory,
    judged_feed: sources[0],
    pool: { ...settings.pool, oracle: price },
    insurance: { fund: there.insurance_fund ?? price, from: helper.address, tokens: 50 },
    assets: settings.assets.map((a) => ({
      ...a,
      token: idOf(a.symbol),
      second_prices: a.second_prices
        .slice(0, 2)
        .map(({ max_age }, i) => ({ source: { Sep40: [sources[i + 1], { Stellar: idOf(a.symbol) }] }, max_age })),
      reserve: {
        ...a.reserve,
        decimals: 7,
        supply_cap: String((BigInt(a.reserve.supply_cap as string) * UNIT) / 10n ** BigInt(a.reserve.decimals)),
      },
    })),
  };
  const calls = (): Step[] =>
    ownerCalls(mine, m).flatMap((s): Step[] => {
      if (
        side === "alone" &&
        (s.on === "engine" || s.call === "propose_admin" || (s.on === "door" && s.call !== "set_status"))
      )
        return [];
      if (s.call === "deposit" && test.code === "blnt-v3") return []; // it can open without insurance tiers, and then its factory takes no share of the interest for them either
      if (s.call === "deploy" && test.code === "blnt-v3")
        return [
          { ...s, args: { ...s.args, backstop_config: [], backstop_take_rate: 0, access_controller: undefined } },
        ];
      // A second wallet runs the policy engine, so that its calls don't wait for the owner's.
      if (s.on === "engine" && s.call === "create")
        return [{ ...s, args: { dao: engineer.address, guardian: engineer.address } }];
      return [side === "alone" && s.on === "door" ? { ...s, on: "pool" } : s];
    });
  const signer = (s: Step) =>
    s.call === "upload"
      ? clerk
      : s.on === "engine"
        ? engineer
        : s.who === "insurer"
          ? helper
          : s.who === "owner"
            ? owner
            : clerk;
  const all = calls(),
    last = all.findIndex((s) => s.call === "propose_admin" || s.call === "set_status"),
    done: Promise<void>[] = [];
  const waitsFor = (s: Step, i: number, p: Step) =>
    (i >= last && s.call !== "deposit") ||
    signer(p) === signer(s) ||
    p.call === "deploy" ||
    p.call === "upload" ||
    (p.asset !== undefined && p.asset === s.asset) ||
    (p.call === "create" && (s.on === "engine" || s.on === "door"));
  for (const [i, s] of all.entries()) {
    const needs = done.filter((_, j) => waitsFor(s, i, all[j]));
    const call = () => ownerCall(calls()[i], `${title(s)} (${side})`, signer(s), mine, m);
    done[i] = Promise.all(needs).then(() => (signer(s) === helper ? (insured = insured.then(call)) : call()));
  }
  const early = Promise.all(done.slice(0, last)).then(nearly);
  await Promise.all([...done, early]);
  state.pools[side] = m.pool;
  const from = of(side, "supplier");
  await invoke(
    from,
    "lend to the pool",
    m.pool,
    "submit",
    submit(from, [{ address: L, amount: units(test.deposits), request_type: RequestType.Supply }]),
  );
}

// ---------------------------------------------------------------- the loans
const submit = (by: Wallet, requests: Request[]): Args => ({
  from: by.address,
  spender: by.address,
  to: by.address,
  requests,
});
const loan = ({ collateral, loan }: Size): Request[] => [
  { address: C, amount: units(collateral), request_type: RequestType.SupplyCollateral },
  { address: L, amount: units(loan), request_type: RequestType.Borrow },
];
const dry = (e: unknown): Answer => {
  if (process.env.POOL_TEST_DEBUG) console.error(String((e as Error).message));
  if (e instanceof SimulationError)
    return { says: e.code ? `contract #${e.code}` : "wasm_vm invalid_action", tx: null, lent: 0 };
  throw e;
};

/** For each wallet a dry run of a loan that works, with the same collateral. The real loan takes from it what it reads, costs and signs, and is sent without a dry run of its own: so a refusal gets onto the ledger as well. */
const working = new Map<string, DryRun>();
/** Why there is none. Then the wallet's loan is not sent, and this is its answer. */
const unready = new Map<string, Answer>();
async function prepare(side: Side, by: Wallet, size: Size): Promise<void> {
  const args = submit(by, loan(size)),
    to = target(side);
  let no: Error | undefined;
  try {
    return await patiently(async () => {
      const run = await chain.simulate(
        await chain.build(by.address, await chain.callOp(to, "submit", args), "0"),
        "submit",
      );
      const [outcome, , why] =
        side === "lock" ? (scValToNative(run.result!.retval) as [string, string?, number?]) : ["Done"];
      if (outcome !== "Done") throw (no = new Error(`Refused: ${WHY[why!]}`));
      working.set(by.name, run);
    }, 4);
  } catch (e) {
    const answer = e === no ? { says: no!.message, tx: null, lent: 0 } : dry(e);
    working.delete(by.name);
    unready.set(by.name, answer);
  }
}
async function ask(side: Side, by: Wallet, what: string, size: Size): Promise<Answer> {
  const key = `${by.name}: ${what}`;
  if (state.asks[key]) return state.asks[key];
  if (!working.has(by.name) && !state.sent[key]) return unready.get(by.name)!;
  for (let tries = 1; ; tries++) {
    try {
      const sent = await once(
        key,
        async () => chain.submit(await signLike(working.get(by.name)!, by, target(side), submit(by, loan(size)))),
        true,
      );
      return answered(key, by, what, sent, size.loan);
    } catch (e) {
      if (!(e instanceof LostTransaction) || tries === 3) throw e;
    }
  }
}
function answered(key: string, by: Wallet, what: string, sent: Sent, lent = 0): Answer {
  const says = answerOf(sent),
    { envelopeXdr, resultXdr, diagnosticEventsXdr } = sent.raw;
  delete state.sent[key];
  state.asks[key] = { says, tx: sent.hash, lent: says === "Done" ? lent : 0 };
  state.records.push({
    hash: sent.hash,
    ledger: sent.ledger,
    by: by.name,
    what,
    says,
    envelopeXdr,
    resultXdr,
    ...(!sent.ok && { diagnosticEventsXdr: diagnosticEventsXdr?.filter((e) => onChainError([e])).slice(0, 1) }),
  }); // the first error is the reason, and the rest is large
  save();
  return state.asks[key];
}

const both = async <T>(f: (side: Side) => Promise<T>) => {
  const [alone, lock] = await Promise.all(SIDES.map(f));
  return { alone, lock };
};
/** An honest loan at both pools. The one after a case is also the one before the next. */
async function honest(n: number): Promise<Record<Side, Answer>> {
  const name = `honest loan ${n + 1}`;
  return both(async (side) => {
    const by = of(side, "honest"),
      before = state.asks[`${by.name}: ${name}`];
    await prepare(side, by, sizes.honest);
    return before ?? ask(side, by, name, sizes.honest);
  });
}

/** One price for the time of one or two cases: loans before it, the wrong price, the risky loan and an honest one at once, and later the loans after it. */
async function during(
  id: RowId,
  change: () => Promise<unknown>,
  more: (side: Side) => Promise<Partial<Result>> = async () => ({}),
): Promise<Record<Side, Omit<Result, "before" | "after">>> {
  await change();
  return both(async (side) => {
    const by = of(side, id),
      size = sizes.risky[id];
    const risky = async () => {
      const first = await ask(side, by, ROWS[id], size);
      if (side === "alone" || first.says !== "contract #2") return [first];
      // Above the ceiling. Somebody who knows it asks for what is left.
      const used = await patiently(() => chain.view<bigint>(made.lock.door, "used", { asset: L })),
        left = sizes.ceiling * 0.995 - Number(used) / 1e7;
      return left > sizes.honest.loan / 10
        ? [
            first,
            await ask(side, by, `${ROWS[id]}, what is left under the ceiling`, {
              ...size,
              loan: Math.min(size.loan, left),
            }),
          ]
        : [first];
    };
    const other = async (): Promise<Answer> => {
      const who = of(side, "honest");
      if (id !== "outage") return ask(side, who, `honest loan during: ${ROWS[id]}`, sizes.honest);
      const key = `${who.name}: pay back`,
        args = submit(who, [{ address: L, amount: units(sizes.honest.loan / 4), request_type: RequestType.Repay }]);
      try {
        return (
          state.asks[key] ??
          answered(
            key,
            who,
            "pay back during the outage",
            await patiently(() => once(key, () => chain.invoke(who.key, made[side].pool, "submit", args))),
          )
        );
      } catch (e) {
        return dry(e);
      }
    };
    const [r, d, m] = await Promise.all([risky(), other(), more(side)]);
    return { risky: r, during: d, ...m };
  });
}
/** Starts the liquidation of the loan that was close to the limit. Blend takes only the right share of it, so this looks for one. */
async function liquidate(side: Side): Promise<Partial<Result>> {
  const by = of(side, "clerk"),
    key = `${by.name}: liquidate`,
    args = (percent: number) => ({ auction_type: 0, user: of(side, "tight").address, bid: [L], lot: [C], percent });
  if (state.asks[key]) return { liquidation: state.asks[key] };
  let [low, high, answer] = [1, 100, { says: "no share fits", tx: null, lent: 0 } as Answer];
  for (let percent = 100; low <= high; percent = Math.floor((low + high) / 2)) {
    try {
      const sent = await patiently(
        () => once(key, () => chain.invoke(by.key, made[side].pool, "new_auction", args(percent))),
        2,
      );
      return { liquidation: answered(key, by, "start a liquidation in the slow fall", sent) };
    } catch (e) {
      answer = dry(e);
      if (answer.says === "contract #1213") high = percent - 1;
      else if (answer.says === "contract #1214") low = percent + 1;
      else break;
    }
  }
  return { liquidation: answer };
}

const show = (id: RowId, r: Record<Side, Omit<Result, "before" | "after">>) => {
  const word = (s: Side) => {
    const got = r[s].risky.reduce((n, a) => n + a.lent, 0);
    return got
      ? `lent $${Math.round(got * test.prices[test.loan]).toLocaleString("en-US")}`
      : r[s].risky.every(refused)
        ? "refused"
        : "failed";
  };
  say(`${ROWS[id].padEnd(62)}  your pool alone: ${word("alone")}. With the lock: ${word("lock")}`);
};

async function play(): Promise<void> {
  let n = 0;
  /** The cases that share the honest loans around them. */
  const group = async (
    ids: RowId[],
    start: () => Promise<unknown>,
    cases: () => Promise<Partial<Record<RowId, Record<Side, Omit<Result, "before" | "after">>>>>,
  ) => {
    const k = n++;
    if (state.results[ids[0]]) return;
    await start();
    const before = await honest(k);
    await both((side) =>
      Promise.all(
        ids.map((id) =>
          state.asks[`${of(side, id).name}: ${ROWS[id]}`]?.lent ? null : prepare(side, of(side, id), sizes.small[id]),
        ),
      ),
    );
    const got = await cases();
    await normal();
    const after = await honest(k + 1);
    for (const [id, r] of Object.entries(got) as [RowId, Record<Side, Omit<Result, "before" | "after">>][])
      state.results[id] = {
        alone: { before: before.alone, after: after.alone, ...r.alone },
        lock: { before: before.lock, after: after.lock, ...r.lock },
      };
    save();
  };
  const one = async (id: RowId, change: () => Promise<unknown>, more?: (side: Side) => Promise<Partial<Result>>) => {
    const r = await during(id, change, more);
    show(id, r);
    return { [id]: r };
  };

  await group(
    ["stale"],
    async () => {
      // Too late for an honest loan at a price that still counts: once more.
      while ((await chainTime(chain)) - state.round! > TOO_OLD - 15) await stopSource();
    },
    () =>
      one("stale", async () => {
        await Promise.all([1, 2].map((i) => write(i, REAL.stale)));
        while ((await chainTime(chain)) - state.round! <= TOO_OLD + 5) await sleep(2_000);
      }),
  );
  await group(["outage"], normal, () =>
    one("outage", async () => {
      if (majority) return Promise.all([write(1, 0.5), write(2, 2)]);
      const last = await chain.view<bigint>(sources[0], "last_timestamp");
      said[0]!.at = 0; // so that the next normal price is written again
      return invoke(
        publishers[0],
        `write a round without a price for ${test.collateral} (${last})`,
        sources[0],
        "set_price",
        { asset: { tag: "Other", values: ["NOPRICE"] }, price: 1n, timestamp: last + 1n },
      );
    }),
  );
  await group(
    ["fall"],
    async () => {
      await normal();
      await both(async (side) => {
        const by = of(side, "tight");
        return (
          state.asks[`${by.name}: a loan close to the limit`] ??
          (await prepare(side, by, sizes.tight), ask(side, by, "a loan close to the limit", sizes.tight))
        );
      });
    },
    () => one("fall", () => Promise.all([0, 1, 2].map((i) => write(i, REAL.fall))), liquidate),
  );
  await group(["one", "one_held"], normal, async () => ({
    ...(await one("one", () => write(0, 1, true))),
    ...(await one("one_held", () => write(0, LIE))),
  }));
  await group(["all", "all_held"], normal, async () => {
    const sudden = await one("all", () => Promise.all([0, 1, 2].map((i) => write(i, 1, true))));
    return { ...sudden, ...(await one("all_held", () => Promise.all([0, 1, 2].map((i) => write(i, LIE))))) };
  });
}

/** What the risky wallets hold has to be what we counted. */
async function count(): Promise<void> {
  await both(async (side) => {
    for (const id of IDS) {
      const counted = (state.results[id]?.[side].risky ?? []).reduce((n, a) => n + units(a.lent), 0n),
        holds = await chain.view<bigint>(L, "balance", { id: of(side, id).address });
      if (holds !== counted) throw new Error(`${of(side, id).name} holds ${holds}, but we counted ${counted}`);
    }
  });
}

/** Prints what the limits in the file say about the results, and ends with 2 if one is broken. 1 is a run that was interrupted. */
function limits(results: Results, where: string, report = ""): void {
  const text = summaryOf(plan, results, where);
  console.log(text);
  summary(text + report);
  if (judge(plan, results).every((j) => j.ok)) return;
  annotate(text.split("\n\n")[1].replaceAll("**", ""));
  process.exitCode = 2;
}

async function main(): Promise<void> {
  if (args.includes("--simulate"))
    return limits(simulate(plan), "Simulated from your file. No contract ran and nothing was sent.");
  const more = Math.max(0, settings.assets.length - 3) * 15;
  console.log(`A price test of the planned pool "${settings.pool.name}", on Stellar's test network. It costs nothing and touches no real pool.
${settings.assets.length} assets. Loans in ${test.loan} against ${test.collateral}. ${test.code === "blend-v2" ? "Blend's own code" : "Our own copy of BLNT V3's code"}. The pool's price: ${feed.kind}.${plan.notes.map((n) => `\n${n}`).join("")}
It takes ${8 + Math.round(more / 60)} to ${11 + Math.round(more / 60)} minutes. You can stop it with Ctrl+C and start it again with the same command: it goes on where it was.`);
  if (args.includes("--check")) return console.log("The file has no mistake. Nothing was sent.");
  await chain.assertTestnet();
  mkdirSync(FOLDER, { recursive: true });
  if (earlier) say("going on with the run that was interrupted");
  if (test.code === "blnt-v3" && (await chain.wasmHash(blntFactory().id)) !== blntFactory().wasm_sha256)
    throw new Error("our copy of BLNT's pool factory is not on the test network any more");
  save();

  await money();
  say("the wallets have their test money");
  for (const path of test.code === "blend-v2" ? BLEND_CODE : [])
    await putCode(helper, `upload ${path.split("/").at(-1)}`, path);
  const [there, { past }] = await Promise.all([
    test.code === "blend-v2" ? blend(helper, 2) : { pool_factory: blntFactory().id },
    makeSources(),
  ]);
  say("the price sources and the pool factory are there");
  // The first source has to stop while the pools open, or the test would wait for it.
  let nearly = 0;
  let stopped = Promise.resolve();
  const stop = () => {
    if (++nearly === 2 && !state.results.stale) (stopped = past.then(stopSource)).catch(() => {});
  };
  await Promise.all(SIDES.map((side) => openPool(side, there, stop)));
  await stopped;
  say("two pools with your settings are open, one alone and one with the lock");
  await play();
  await count();

  const run: Run = {
    file: basename(file),
    sha256: state.settings,
    at: state.started,
    seconds: seconds(),
    network_transactions: state.records.length,
    lock: LOCK.sha256,
    pools: state.pools as Record<Side, string>,
    results: state.results,
  };
  const name = file.replace(/\.json$/, ""),
    report = `${name}.report.md`,
    log = `${name}.transactions.jsonl`;
  writeFileSync(report, reportOf(plan, run));
  writeFileSync(log, `${JSON.stringify({ run })}\n${state.records.map((r) => JSON.stringify(r)).join("\n")}\n`);
  rmSync(STATE);
  console.log(
    `\n${textOf(plan, run)}\n\nThe report: ${report}\nEvery transaction: ${log}\n${run.network_transactions} transactions, ${run.seconds} seconds.`,
  );
  if (args.includes("--limits"))
    limits(
      run.results,
      "Real transactions on Stellar's test network, with test money.",
      `\n\n<details><summary>The full report, with a link to each transaction</summary>\n\n${reportOf(plan, run)}\n</details>`,
    );
}

try {
  await main();
} catch (e) {
  const why = String((e as Error)?.message ?? e)
    .split("\n")[0]
    .slice(0, 400);
  console.error(
    `\nStopped after ${seconds()} seconds: ${why}\n${existsSync(STATE) ? "What was done is kept. The same command goes on from here. If it stops at the same place again, add --fresh to start over." : ""}`,
  );
  process.exit(1);
}
