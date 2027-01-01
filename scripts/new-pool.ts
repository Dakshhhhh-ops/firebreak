// Opens a new Blend pool with the price door in charge.
//   node scripts/new-pool.ts                 on the test network, with new wallets and no key of ours: opens a pool and tries the door. 42 transactions, about 5 minutes
//   node scripts/new-pool.ts attack          tries the door of that pool again, with new wallets. 1 to 2 minutes
//   node scripts/new-pool.ts leave           opens a pool, tries the door, and then the owner takes the pool back. 4 to 6 minutes
//   node scripts/new-pool.ts --with-feed     the first or the third with a guarded price feed as the pool's own price, and the door in front. The feed is our test version, and nobody has audited it
//   node scripts/new-pool.ts --plan [file]   sends nothing: the calls for the main network, from examples/new-pool.json or your own copy of it
//     --accept-short-history              with --plan: takes a min_history below 18, or none, which counts as 9. Without it the plan is refused
// The test run makes the calls of the plan for XLM and USDC, in the same order. Only the addresses and the insurance money are others.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  Asset,
  Chain,
  Keypair,
  MAX_POLICIES,
  MAX_REFS,
  Operation,
  PASSPHRASE,
  POOL_STATUS,
  RequestType,
  SorobanDataBuilder,
  TESTNET_BID,
  TransactionBuilder,
  contract,
  deployOp,
  sha256,
  stellarAsset,
  xdr,
  type Args,
  type PolicyJson,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { DEPLOYMENTS, ROOT, allowanceLike, creationOf, fund, loadRecord, saveRecord, signWith, txLink } from "./lib.ts";
import {
  BAD,
  BLEND_REFUSES,
  CLOSED,
  DOLLAR,
  NORMAL,
  UNIT,
  answerOf,
  createOp,
  doorPolicy,
  patiently,
  settled,
  testFeed,
  upload,
} from "./door-lib.ts";
import { shortHistory } from "./pool-test-lib.ts";

const wasm = (path: string) => readFileSync(join(ROOT, path));

// ---------------------------------------------------------------- the owner's calls
/** examples/new-pool.json. `pool` and `reserve` are Blend's own settings, with Blend's names and units. */
export interface Settings {
  owner: string;
  pool_factory: string;
  /** Only for a pool whose own price source keeps no older prices, as a guarded feed. Then the door judges this feed, and compares the pool's price with it. */
  judged_feed?: string;
  pool: { name: string; oracle: string; backstop_take_rate: number; max_positions: number; min_collateral: string };
  /** `tokens`: shares of the BLND and USDC exchange pool, which is what Blend's insurance fund takes. */
  insurance: { fund: string; from: string; tokens: number };
  /** `second_prices`: one that agrees is enough. `max_age`: how old its price may be, in seconds. `price_rule`: how far a price may be from its own median. Whether the second prices decide alone. How many of the 19 earlier prices have to be there, 9 if it isn't said, and `checkSettings` refuses fewer than 18. `hourly_ceiling`: in whole tokens. */
  assets: {
    symbol: string;
    token: string;
    second_prices: PolicyJson["refs"];
    price_rule: { band_bps: number; require_ref: boolean; min_history?: number };
    hourly_ceiling: number;
    reserve: Args & { decimals: number };
  }[];
}
export const EXAMPLE = join(ROOT, "examples", "new-pool.json");

/** The lock that is put in: its file, and the file's sha256. To take another build of it, change this line and no other. */
export const LOCK = {
  file: "deployments/wasm/firebreak_door_worst_price.wasm",
  sha256: "3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926",
};
export const CODE = {
  factory: "vendor/blend-v2/pool_factory.wasm",
  pool: "vendor/blend-v2/pool.wasm",
  fund: "vendor/blend-v2/backstop.wasm",
  engine: "deployments/wasm/firebreak_policy.wasm",
  door: LOCK.file,
};
/** Our own test version of a guarded price feed (contracts/fixtures/guarded-feed), only for the test network. */
export const GUARDED_FEED = "deployments/wasm/guarded_feed.wasm";
/** Blend's own check of a loan against its collateral. It comes before the check of the minimum. */
const TOO_LITTLE = "contract #1205";
/** The door's worst-price rule: the collateral has to be enough at the worst of the last 20 prices as well. Blend's pool has an error 8 of its own, for a negative amount, and the door hands it on. Here every amount is above 0. */
const NOT_COVERED = "contract #8";
const NAMES = {
  factory: "Blend's pool factory",
  pool: "the pool",
  fund: "Blend's insurance fund",
  engine: "the policy engine",
  door: "the door",
};
const WHO = { owner: "The owner", anyone: "Anyone", insurer: "Whoever pays the insurance" };
/** `call`: a function of the contract, or `upload` for its code and `create` for the contract itself. */
export interface Step {
  who: keyof typeof WHO;
  on: keyof typeof CODE;
  call: string;
  asset?: string;
  args: Args;
  what: string;
}
/** What nobody knows before the calls are made. */
export const LATER = {
  salt: "<32 random bytes>" as string | Buffer,
  pool: "<your pool>",
  engine: "<your policy engine>",
  door: "<your door>",
};

/** Every call that opens the pool, in order. Nobody can borrow before the last one, and by then the door is in charge. */
export function ownerCalls(s: Settings, { salt, pool, engine, door } = LATER): Step[] {
  const {
    owner,
    assets,
    insurance,
    pool: { name, oracle, ...limits },
  } = s;
  return [
    {
      who: "anyone",
      on: "engine",
      call: "upload",
      args: {},
      what: "The policy engine judges prices. Its code goes on the network once, then every pool can use it.",
    },
    { who: "anyone", on: "door", call: "upload", args: {}, what: "The same for the door." },
    {
      who: "owner",
      on: "factory",
      call: "deploy",
      args: { admin: owner, name, salt, oracle, ...limits },
      what: "Blend's factory makes your pool. It is in Setup: nobody can lend or borrow yet.",
    },
    ...assets.flatMap(({ symbol, token, reserve }, index): Step[] => [
      {
        who: "owner",
        on: "pool",
        call: "queue_set_reserve",
        asset: symbol,
        args: { asset: token, metadata: { ...reserve, index } },
        what: `Announces ${symbol} with your loan rules for it. In Setup they count at once, later only after a week.`,
      },
      {
        who: "anyone",
        on: "pool",
        call: "set_reserve",
        asset: symbol,
        args: { asset: token },
        what: `Adds ${symbol} to the pool.`,
      },
    ]),
    {
      who: "owner",
      on: "engine",
      call: "create",
      args: { dao: owner, guardian: owner },
      what: "Your own policy engine. The door asks it about prices. It has no power over the pool.",
    },
    {
      who: "owner",
      on: "door",
      call: "create",
      args: { owner, pool, engine },
      what: "Your own door. It does nothing until it is installed.",
    },
    ...assets.flatMap(({ symbol, token, second_prices, price_rule, hourly_ceiling, reserve }): Step[] => [
      {
        who: "owner",
        on: "engine",
        call: "set_policy",
        asset: symbol,
        args: { pool, asset: token, policy: doorPolicy(s.judged_feed ?? oracle, token, second_prices, price_rule) },
        what: `When a price of ${symbol} is normal: the numbers we tested, and ${second_prices.length === 1 ? "a second price source that has to agree" : `${second_prices.length} further price sources, of which one has to agree`}.`,
      },
      {
        who: "owner",
        on: "door",
        call: "set_rule",
        asset: symbol,
        args: { asset: token, cap: BigInt(hourly_ceiling) * 10n ** BigInt(reserve.decimals), max_gap_bps: 100 },
        what: `At most ${hourly_ceiling.toLocaleString("en-US")} ${symbol} may leave in any 60 minutes, as loans or as collateral of people in debt, whatever the prices say.`,
      },
    ]),
    {
      who: "owner",
      on: "pool",
      call: "propose_admin",
      args: { new_admin: door },
      what: "Offers the pool to the door. Before you sign, compare the address with the door you created.",
    },
    {
      who: "owner",
      on: "door",
      call: "install",
      args: {},
      what: "The door takes the pool and closes it: from now on Blend refuses every loan that does not come through the door. You command the pool through the door, and give_back returns it to you.",
    },
    {
      who: "insurer",
      on: "fund",
      call: "deposit",
      args: { from: insurance.from, pool_address: pool, amount: BigInt(insurance.tokens) * UNIT },
      what: "Blend opens a pool only if its insurance fund holds enough for it.",
    },
    {
      who: "owner",
      on: "door",
      call: "set_status",
      args: { pool_status: 3 },
      what: "Ends Setup. People can lend now, but not borrow.",
    },
    {
      who: "anyone",
      on: "pool",
      call: "update_status",
      args: {},
      what: "Blend looks at the insurance and opens the pool. People can borrow now, through the door.",
    },
  ];
}
export const title = ({ on, call, asset }: Step) =>
  call === "upload"
    ? `upload the code of ${NAMES[on]}`
    : call === "create"
      ? `create ${NAMES[on]}`
      : `${call}${asset ? ` for ${asset}` : ""} on ${NAMES[on]}`;
const addresses = (s: Settings, made: typeof LATER) => ({ ...made, factory: s.pool_factory, fund: s.insurance.fund });

/** Throws if the contracts would not take these settings, and for two that they take and that open the pool to a false price: a collateral factor of 100%, and a short history unless `acceptShort`. Whether the other numbers are good ones is another question. */
export function checkSettings(s: Settings, acceptShort = false): void {
  const need = (ok: boolean, why: string) => {
    if (!ok) throw new Error(`these settings can't work: ${why}`);
  };
  need(s.assets.length > 0 && s.assets.length <= MAX_POLICIES, `the policy engine takes 1 to ${MAX_POLICIES} assets`);
  need(Number.isSafeInteger(s.insurance.tokens) && s.insurance.tokens > 0, "insurance.tokens has to be a whole number");
  const above0 = (n: number) => Number.isSafeInteger(n) && n > 0;
  for (const asset of s.assets) {
    const { symbol, second_prices: seconds, price_rule: rule, hourly_ceiling, reserve } = asset;
    need(
      !(Number(reserve.c_factor) >= 10_000_000),
      `c_factor of ${symbol} has to be below 100%, or a false price of the pool's own source can get past the door`,
    );
    need(
      seconds?.length > 0 && seconds.length <= MAX_REFS,
      `second_prices of ${symbol} needs 1 to ${MAX_REFS} sources`,
    );
    need(
      seconds.every((r) => above0(r.max_age)),
      `every second price of ${symbol} needs a max_age`,
    );
    need(
      above0(rule?.band_bps) && typeof rule.require_ref === "boolean",
      `price_rule of ${symbol} needs band_bps and require_ref`,
    );
    need(
      rule.min_history === undefined || (above0(rule.min_history) && rule.min_history <= 19),
      `min_history of ${symbol} has to be 1 to 19`,
    );
    const weak = shortHistory(asset);
    if (weak && !acceptShort) throw new Error(`${weak} If you want it all the same, add --accept-short-history.`);
    const contracts = [
      s.pool.oracle,
      s.judged_feed,
      ...seconds.map(({ source }) => ("Sep40" in source ? source.Sep40 : source.Chainlink)[0]),
    ].filter(Boolean);
    need(new Set(contracts).size === contracts.length, `a price source of ${symbol} is there twice`);
    need(
      Number.isSafeInteger(hourly_ceiling) && hourly_ceiling >= 0,
      `hourly_ceiling of ${symbol} has to be a whole number of tokens`,
    );
  }
  // Any address will do for what is still to be filled in or made.
  const any = s.pool.oracle,
    filled = (v: string) => (v.startsWith("<") ? any : v);
  const known = { ...s, owner: filled(s.owner), insurance: { ...s.insurance, from: filled(s.insurance.from) } };
  for (const step of ownerCalls(known, { salt: Buffer.alloc(32), pool: any, engine: any, door: any })) {
    if (step.call === "upload") continue;
    try {
      contract.Spec.fromWasm(wasm(CODE[step.on])).funcArgsToScVals(
        step.call === "create" ? "__constructor" : step.call,
        step.args,
      );
    } catch (e) {
      need(false, `${title(step)}: ${(e as Error).message}`);
    }
  }
}

// ---------------------------------------------------------------- the plan
/** An argument in one line. */
export const show = (v: any): string => {
  if (typeof v !== "object") return String(v);
  if (Buffer.isBuffer(v)) return v.toString("hex");
  if (v.tag) return `${v.tag}(${v.values.map(show).join(", ")})`;
  return Array.isArray(v)
    ? `[${v.map(show).join(", ")}]`
    : `{ ${Object.entries(v)
        .map(([k, x]) => `${k}: ${show(x)}`)
        .join(", ")} }`;
};
function plan(file: string, acceptShort: boolean): void {
  const s: Settings = JSON.parse(readFileSync(file, "utf8"));
  checkSettings(s, acceptShort);
  const steps = ownerCalls(s),
    by = (who: Step["who"]) => steps.filter((x) => x.who === who).length;
  console.log(`How to open a Blend pool with the price door on Stellar's main network, with the settings in ${file}
${steps.length} calls: ${by("owner")} by the owner, ${by("insurer")} by whoever pays the insurance, ${by("anyone")} that anyone may send. Nothing was sent. The door has not been audited.`);
  steps.forEach((step, i) => {
    const { who, on, call, args, what } = step,
      code = { file: CODE[on], sha256: sha256(wasm(CODE[on])) };
    console.log(`\n${i + 1}. ${WHO[who]}: ${title(step)}\n   ${what}`);
    for (const [name, v] of Object.entries(
      call === "upload"
        ? code
        : call === "create"
          ? { ...code, ...args }
          : { contract: addresses(s, LATER)[on], ...args },
    ))
      console.log(`     ${name.padEnd(20)}${show(v)}`);
  });
}

// ---------------------------------------------------------------- the test network
/** Where the last pool is. No key in it: the wallets of a run are gone when it ends. */
const RECORD = join(DEPLOYMENTS, "new-pool.json");
interface Opened {
  network: "testnet";
  opened_at: string;
  seconds: number;
  fees_xlm: number;
  owner: string;
  usdc_issuer: string;
  contracts: Record<
    | "pool"
    | "door"
    | "engine"
    | "pool_factory"
    | "insurance_fund"
    | "price_source"
    | "second_price_source"
    | "third_price_source"
    | "xlm"
    | "usdc",
    string
  > & { guarded_feed?: string };
  transactions: { by: string; what: string; hash: string }[];
}
export interface Wallet {
  name: string;
  key: Keypair;
  address: string;
}

export const chain = new Chain();
const started = Date.now();
export const transactions: Opened["transactions"] = [];
export let fees = 0; // in stroops, ten millionths of an XLM
const seconds = () => Math.round((Date.now() - started) / 1000);
/** What pool-test.ts does its own way: how a step is shown and sent, and what an interrupted run has done already. */
export const journal = {
  show: (by: Wallet, what: string, result: string) =>
    console.log(`${String(seconds()).padStart(4)} s  ${by.name.padEnd(9)}  ${what.padEnd(46)}  ${result}`),
  done: (_by: Wallet, _what: string): Sent | undefined => undefined,
  send: (_by: Wallet, _what: string, send: () => Promise<Sent>): Promise<Sent> => send(),
  keep: (_by: Wallet, _what: string, _sent: Sent): void => {},
};
function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unexpected: ${what}`);
}
export async function wallet(name: string): Promise<Wallet> {
  const key = Keypair.random(),
    address = key.publicKey();
  await patiently(() => fund(chain, address));
  return { name, key, address };
}
export async function step(by: Wallet, what: string, send: () => Promise<Sent>): Promise<Sent> {
  const before = journal.done(by, what);
  if (before) return before;
  const sent = await patiently(() => journal.send(by, what, send));
  fees += Number(xdr.TransactionResult.fromXDR(sent.raw.resultXdr, "base64").feeCharged);
  transactions.push({ by: by.name, what, hash: sent.hash });
  journal.keep(by, what, sent);
  journal.show(by, what, txLink(sent.hash));
  return sent;
}
export const invoke = (by: Wallet, what: string, on: string, fn: string, args: Args = {}) =>
  step(by, what, () => chain.invoke(by.key, on, fn, args));
export const saltOf = (what: string) => Buffer.from(sha256(Buffer.from(what)), "hex"); // the wallets are new, so no address is taken
export const create = async (by: Wallet, what: string, path: string, args: Args = {}) =>
  String(
    (await step(by, what, () => chain.send(by.key, createOp(by.address, wasm(path), saltOf(what), args), what))).value,
  );
export async function putCode(by: Wallet, what: string, path: string): Promise<void> {
  const code = wasm(path),
    key = xdr.LedgerKey.fromXDR(Buffer.concat([Buffer.from([0, 0, 0, 7]), Buffer.from(sha256(code), "hex")])); // LedgerKey::ContractCode
  const {
    entries: [found],
    latestLedger,
  } = await chain.server.getLedgerEntries(key);
  if ((found?.liveUntilLedgerSeq ?? 0) > latestLedger) journal.show(by, what, "not needed, the network has this code");
  else await step(by, what, () => upload(chain, by.key, path, code));
}

export type DryRun = Awaited<ReturnType<typeof chain.simulate>>;
/** Signs a `submit` with what a dry run of the same request with another amount reads, costs and signs. It needs no dry run of its own, so a refusal gets onto the ledger as well. */
export async function signLike(run: DryRun, by: Wallet, to: string, request: Args) {
  const args = (await chain.spec(to)).funcArgsToScVals("submit", request);
  /** The same signature for another amount: whoever signs agrees to the exact request. */
  const swap = (i: xdr.SorobanAuthorizedInvocation): xdr.SorobanAuthorizedInvocation => {
    const { contractFn } = i.function as any as { contractFn: xdr.InvokeContractArgs };
    return new xdr.SorobanAuthorizedInvocation({
      function:
        contractFn.functionName.toString() === "submit"
          ? xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
              new xdr.InvokeContractArgs({ contractAddress: contractFn.contractAddress, functionName: "submit", args }),
            )
          : i.function,
      subInvocations: i.subInvocations.map(swap),
    });
  };
  const auth = run.result!.auth.map(
    ({ credentials, rootInvocation }) =>
      new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: swap(rootInvocation) }),
  );
  // Half more than the dry run needed: a wrong price can lead another way through the contracts.
  const { resources: r } = run.transactionData.build(),
    fee = Number(run.minResourceFee) * 2 + 1_000_000;
  const data = new SorobanDataBuilder(run.transactionData.build())
    .setResources(
      Math.ceil(Number(r.instructions) * 1.5) + 5_000_000,
      Number(r.diskReadBytes) + 20_000,
      Number(r.writeBytes) + 5_000,
    )
    .setResourceFee(String(fee))
    .build();
  const bare = await chain.build(
    by.address,
    Operation.invokeContractFunction({ contract: to, function: "submit", args, auth }),
  );
  const tx = TransactionBuilder.cloneFrom(bare, { fee: String(fee + TESTNET_BID), sorobanData: data }).build();
  tx.sign(by.key);
  return tx;
}

const COMET = "deployments/wasm/comet.wasm";
/** The code behind `blend`. */
export const BLEND_CODE = [CODE.factory, CODE.fund, CODE.pool, COMET];
/** Our own copy of Blend's factory and insurance fund. The helper gets 100 shares for the insurance, which is enough for this many pools together. */
export async function blend(helper: Wallet, pools = 1) {
  const [USDC, BLND] = ["sUSDC", "sBLND"].map((code) => new Asset(code, helper.address)),
    [usdc, blnd] = [USDC, BLND].map((a) => a.contractId(PASSPHRASE));
  for (const asset of [USDC, BLND])
    await step(helper, `issue the test money ${asset.code}`, () =>
      chain.send(helper.key, Operation.createStellarAssetContract({ asset }), asset.code),
    );
  const shares = await create(helper, "create the exchange pool for the insurance", COMET);
  // For each pool as much as 500 shares of the real one held on 27 December 2026 (packages/census/snapshots/census-2026-12-27.json). A new exchange pool starts with 100 shares.
  await invoke(helper, "put sBLND and sUSDC in, for 100 shares", shares, "init", {
    controller: helper.address,
    tokens: [blnd, usdc],
    weights: [8_000_000n, 2_000_000n],
    balances: [373_103n, 675n].map((n) => n * UNIT * BigInt(pools)),
    swap_fee: 30_000n,
  });
  // The factory and the fund each need the other's address. An address depends on the wallet and the salt, not on the code.
  const what = "create Blend's insurance fund",
    backstop = creationOf(
      (await chain.build(helper.address, deployOp(helper.address, "00".repeat(32), saltOf(what), []), "0")).toXDR(),
    )!.id;
  const pool_factory = await create(helper, "create Blend's pool factory", CODE.factory, {
    pool_init_meta: { backstop, blnd_id: blnd, pool_hash: Buffer.from(sha256(wasm(CODE.pool)), "hex") },
  });
  const insurance_fund = await create(helper, what, CODE.fund, {
    backstop_token: shares,
    emitter: helper.address,
    blnd_token: blnd,
    usdc_token: usdc,
    pool_factory,
    drop_list: [],
  });
  check(insurance_fund === backstop, `the fund is ${insurance_fund}, but the factory was told ${backstop}`);
  return { pool_factory, insurance_fund };
}

/** What a new pool finds on the main network: money, three price sources, and Blend's factory with its insurance fund. */
export async function standIns(helper: Wallet, publisher: Wallet, pools = 1) {
  const [xlm, usdc] = [Asset.native(), new Asset("sUSDC", helper.address)].map((a) => a.contractId(PASSPHRASE));
  for (const path of [...BLEND_CODE, "deployments/wasm/thin_market_oracle.wasm"])
    await putCode(helper, `upload ${path.split("/").at(-1)}`, path);
  /** Anyone may then write normal prices into every source, and the false one. */
  const source = async (name: string, assets: object[]) => {
    const id = await create(
      publisher,
      `create the ${name}`,
      "deployments/wasm/thin_market_oracle.wasm",
      testFeed(publisher.address),
    );
    await invoke(publisher, `set what the ${name} may say`, id, "allow_staging", {
      prices: [
        { asset: assets[0], normal: NORMAL, bad: BAD },
        { asset: assets[1], normal: DOLLAR, bad: DOLLAR },
      ],
    });
    return id;
  };
  const sources = async () => ({
    price_source: await source("price source", [xlm, usdc].map(stellarAsset)),
    second_price_source: await source("second price source", [xlm, usdc].map(stellarAsset)),
    third_price_source: await source("third price source", [xlm, usdc].map(stellarAsset)),
  });
  const [a, b] = await Promise.all([blend(helper, pools), sources()]);
  return { ...a, ...b, xlm, usdc };
}

/** Asks the network which code runs at this address. Nothing goes on with a lock that isn't the one above. */
async function checkLock(door: string): Promise<void> {
  const there = await patiently(async () => {
    const hash = await chain.wasmHash(door);
    if (!hash) throw new Error("no answer");
    return hash;
  }, 5).catch(() => null);
  if (there !== LOCK.sha256)
    throw new Error(
      `the lock could not be confirmed. The network ${there ? `has the code ${there}` : "gave no code"} for ${door}, and it should be ${LOCK.sha256}`,
    );
}
/** Makes one of the owner's calls, and notes in `made` the address that it makes. */
export async function ownerCall(s: Step, what: string, by: Wallet, mine: Settings, made: typeof LATER): Promise<void> {
  if (s.call === "upload") await putCode(by, what, CODE[s.on]);
  else if (s.call === "create") {
    made[s.on as "engine" | "door"] = await create(by, what, CODE[s.on], s.args);
    if (s.on === "door") await checkLock(made.door);
  } else {
    const { value } = await invoke(by, what, addresses(mine, made)[s.on], s.call, s.args);
    if (s.on === "factory") made.pool = String(value);
  }
}

async function open(leaves: boolean, withFeed: boolean): Promise<void> {
  console.log(`A new Blend pool with the price door in charge${withFeed ? " and a guarded price feed as its own price" : ""}, on Stellar's test network. It takes about 5 minutes.

Real:       the code of Blend's pool, pool factory and insurance fund, byte for byte as on the main network, and our door and policy engine.
Stand-ins:  our own copy of that factory and fund, the exchange pool for the insurance, the money (sUSDC and sBLND), all three price sources,
            and the prices: 1.057 dollars for an XLM, and 106.74 as the false one, as for another token in February's attack.${
              withFeed
                ? `
The feed:   our own test version of a guarded price feed. Nobody has audited it. It gives a price only if two of the three sources agree.`
                : ""
            }
Wallets:    all new. The owner opens the pool. The helper and the publisher play the rest of the network.

What the main network has already`);
  const [owner, helper, publisher] = await Promise.all(["owner", "helper", "publisher"].map(wallet));
  const there = await standIns(helper, publisher),
    example: Settings = JSON.parse(readFileSync(EXAMPLE, "utf8"));
  const token: Record<string, string> = { XLM: there.xlm, USDC: there.usdc },
    further = [there.second_price_source, there.third_price_source];
  let guarded_feed: string | undefined;
  if (withFeed) {
    console.log("\nThe pool's own price: a guarded feed, our test version, not audited. It has no admin");
    await putCode(helper, "upload guarded_feed.wasm", GUARDED_FEED);
    // The numbers of our comparison (eval/compare/RULES-THREE.md): 6.9% apart at most, no older than 10 minutes.
    guarded_feed = await create(owner, "create the guarded feed", GUARDED_FEED, {
      sources: [there.price_source, ...further],
      max_gap_bps: 690,
      max_age: 600n,
    });
  }
  const mine: Settings = {
    ...example,
    owner: owner.address,
    pool_factory: there.pool_factory,
    pool: { ...example.pool, oracle: guarded_feed ?? there.price_source },
    judged_feed: guarded_feed && there.price_source,
    insurance: { fund: there.insurance_fund, from: helper.address, tokens: 100 },
    // shortcut: XLM and USDC only. Another asset needs its own test money in standIns.
    assets: example.assets
      .filter((a) => token[a.symbol])
      .map((a) => ({
        ...a,
        token: token[a.symbol],
        second_prices: a.second_prices.map(({ max_age }, i) => ({
          source: { Sep40: [further[i], { Stellar: token[a.symbol] }] },
          max_age,
        })),
      })),
  };

  console.log("\nThe calls that --plan lists, for XLM and USDC");
  const made = { ...LATER, salt: randomBytes(32) },
    signer = { owner, anyone: helper, insurer: helper };
  for (const i of ownerCalls(mine, made).keys()) {
    const s = ownerCalls(mine, made)[i]; // asked again each time, because the call before may have made an address
    await ownerCall(s, `${i + 1}. ${title(s)}`, signer[s.who], mine, made);
  }
  const { pool, door, engine } = made,
    contracts = { pool, door, engine, ...there, guarded_feed };
  console.log("\nSomebody lends");
  await invoke(helper, "lend 10,000 sUSDC to the pool", pool, "submit", {
    from: helper.address,
    spender: helper.address,
    to: helper.address,
    requests: [{ address: there.usdc, amount: 10_000n * UNIT, request_type: RequestType.Supply }],
  });
  const save = () =>
    saveRecord(
      {
        network: "testnet",
        opened_at: new Date(started).toISOString(),
        seconds: seconds(),
        fees_xlm: fees / 1e7,
        owner: owner.address,
        usdc_issuer: helper.address,
        contracts,
        transactions,
      } satisfies Opened,
      RECORD,
    );
  save(); // the pool is open, so `attack` can go on from here if the network fails now
  await tryDoor(contracts, helper.address);
  if (leaves) await leave(owner, contracts, BigInt(example.pool.min_collateral));
  save();
  console.log(
    `${transactions.length} transactions, ${seconds()} seconds, ${(fees / 1e7).toFixed(2)} test XLM in fees.\nThe addresses are in ${RECORD}. Nobody kept the keys.${leaves ? "" : " To try the door again: node scripts/new-pool.ts attack"}`,
  );
}

/** The way out. It asks no price: the last one written is the false one. */
async function leave(owner: Wallet, { pool, door }: Opened["contracts"], minimum: bigint): Promise<void> {
  console.log("\nThe owner takes the pool back");
  await settled(chain, (await invoke(owner, "give_back on the door", door, "give_back", { to: owner.address })).ledger);
  const { min_collateral } = await chain.view<{ min_collateral: bigint }>(pool, "get_config"),
    admin = await chain.view<string>(pool, "get_admin");
  check(
    admin === owner.address && min_collateral === minimum,
    `the pool's admin is ${admin} and its min_collateral ${min_collateral}`,
  );
  console.log(
    "The owner is the pool's admin again, and min_collateral is the owner's own number. The pool lends without the door now, also at a false price.",
  );
}

/** The same loans straight at the pool and through the door, at a normal price and at a false one. */
async function tryDoor(c: Opened["contracts"], issuer: string): Promise<void> {
  await checkLock(c.door);
  const { min_collateral, status } = await chain.view<{ min_collateral: bigint; status: number }>(c.pool, "get_config"),
    admin = await chain.view<string>(c.pool, "get_admin");
  check(
    status === 1 && admin === c.door && min_collateral === CLOSED,
    `the pool is ${POOL_STATUS[status]}, its admin is ${admin} and its min_collateral ${min_collateral}`,
  );
  console.log(
    "\nDoes the door hold? The pool is Active, its admin is the door, and its min_collateral is the largest number there is.",
  );
  const [borrower, attacker] = await Promise.all(
    ["borrower", "attacker"].map(async (name) => {
      const by = await wallet(name);
      await step(by, "get ready to receive sUSDC", () =>
        chain.deliver(async () => {
          const tx = await chain.build(by.address, Operation.changeTrust({ asset: new Asset("sUSDC", issuer) }));
          tx.sign(by.key);
          return tx;
        }, "changeTrust"),
      );
      return by;
    }),
  );
  const normal = await Promise.all([
    invoke(borrower, "write normal prices into the price source", c.price_source, "stage", { bad: false }),
    invoke(attacker, "write normal prices into the second one", c.second_price_source, "stage", { bad: false }),
  ]);
  normal.push(
    await invoke(attacker, "write normal prices into the third one", c.third_price_source, "stage", { bad: false }),
  );
  await settled(chain, Math.max(...normal.map((s) => s.ledger)));

  /** 153 XLM as collateral and a loan, in one request. */
  const loan = ({ address }: Wallet, usdc: bigint): Args => ({
    from: address,
    spender: address,
    to: address,
    requests: [
      { address: c.xlm, amount: 153n * UNIT, request_type: RequestType.SupplyCollateral },
      { address: c.usdc, amount: usdc * UNIT, request_type: RequestType.Borrow },
    ],
  });
  const SAYS = {
    Done: "lent",
    [BLEND_REFUSES]: "refused by Blend: less collateral than the pool's minimum (#1224)",
    "Refused: Abnormal": "refused by the door: the price of XLM is not normal",
    [TOO_LITTLE]:
      "refused by Blend: at 1.057, the price from the guarded feed, the collateral is worth too little for this loan (#1205)",
    [NOT_COVERED]:
      "refused by the door: at the worst price of the last rounds the collateral doesn't cover the loan (#8)",
  };
  const expect = async (by: Wallet, what: string, wanted: keyof typeof SAYS, send: () => Promise<Sent>) => {
    const sent = await step(by, what, send),
      answer = answerOf(sent);
    check(answer === wanted, `${what}: ${sent.hash} came to "${answer}", not "${wanted}"`);
    console.log(`${"".padEnd(19)}${SAYS[wanted]}`);
    return sent;
  };
  // Blend refuses what goes past the door, in a simulation too, so that says nothing about the cost. The same loan through the door does, at the normal price.
  const [cost, attackerCost] = await Promise.all(
    [borrower, attacker].map((w) =>
      patiently(() => allowanceLike(chain, w.address, c.door, [{ fn: "submit", args: loan(w, 10n) }])),
    ),
  );
  const works = await patiently(async () =>
    chain.simulate(
      await chain.build(attacker.address, await chain.callOp(c.door, "submit", loan(attacker, 10n)), "0"),
      "submit",
    ),
  );

  await expect(borrower, "ask the pool for 10 sUSDC, past the door", BLEND_REFUSES, async () =>
    chain.submit(await signWith(chain, borrower.key, c.pool, "submit", loan(borrower, 10n), cost)),
  );
  await expect(borrower, "ask the door for 10 sUSDC", "Done", () =>
    chain.invoke(borrower.key, c.door, "submit", loan(borrower, 10n)),
  );
  await settled(
    chain,
    (await invoke(attacker, "write the false price: 106.74 for an XLM", c.price_source, "stage", { bad: true })).ledger,
  );
  if (c.guarded_feed) {
    const { price } = await chain.view<{ price: bigint }>(c.guarded_feed, "lastprice", { asset: stellarAsset(c.xlm) });
    check(price === NORMAL, `the guarded feed says ${price}`);
    console.log(
      `${"".padEnd(19)}the guarded feed still says 1.057, because the two other sources agree. So the pool itself counts with 1.057`,
    );
  }
  const refused = await expect(attacker, "ask the door for 1,000 sUSDC", "Refused: Abnormal", () =>
    chain.invoke(attacker.key, c.door, "submit", loan(attacker, 1_000n)),
  );
  check((refused.value as string[])[1] === c.xlm, `${refused.hash} names another asset than XLM`);
  const last = await expect(
    attacker,
    "ask the pool for 1,000 sUSDC, past the door",
    c.guarded_feed ? TOO_LITTLE : BLEND_REFUSES,
    async () =>
      chain.submit(await signWith(chain, attacker.key, c.pool, "submit", loan(attacker, 1_000n), attackerCost)),
  );
  await settled(chain, last.ledger);
  const every = await Promise.all([
    invoke(attacker, "write the false price into the second source", c.second_price_source, "stage", { bad: true }),
    invoke(borrower, "write the false price into the third one", c.third_price_source, "stage", { bad: true }),
  ]);
  await settled(chain, Math.max(...every.map((s) => s.ledger)));
  const lie = await expect(attacker, "every source false: ask the door for 1,000 sUSDC", NOT_COVERED, async () =>
    chain.submit(await signLike(works, attacker, c.door, loan(attacker, 1_000n))),
  );
  await settled(chain, lie.ledger);
  const [lent, stolen] = await Promise.all(
    [borrower, attacker].map((w) => chain.view<bigint>(c.usdc, "balance", { id: w.address })),
  );
  check(lent === 10n * UNIT && stolen === 0n, `the borrower has ${lent} and the attacker ${stolen}`);
  console.log("\nIt held. The borrower has 10 sUSDC, the attacker has none.");
}

if (import.meta.filename === resolve(process.argv[1] ?? "")) {
  const args = process.argv.slice(2),
    [mode, file = EXAMPLE] = args.filter((a) => a !== "--with-feed" && a !== "--accept-short-history"),
    withFeed = args.includes("--with-feed"),
    acceptShort = args.includes("--accept-short-history");
  if (mode === "--plan" && !withFeed) plan(file, acceptShort);
  else if (acceptShort) throw new Error("--accept-short-history goes with --plan only");
  else if (mode === undefined || (mode === "attack" && !withFeed) || mode === "leave") {
    await chain.assertTestnet();
    const last = mode === "attack" && loadRecord<Opened>(RECORD);
    if (last) await tryDoor(last.contracts, last.usdc_issuer);
    else if (mode === "attack") throw new Error('there is no pool yet, so run it without "attack" first');
    else await open(mode === "leave", withFeed);
  } else
    throw new Error(
      "usage: new-pool.ts [--with-feed] | new-pool.ts attack | new-pool.ts leave [--with-feed] | new-pool.ts --plan [settings.json] [--accept-short-history]",
    );
}
