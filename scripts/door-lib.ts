// Shared by door.ts, new-pool.ts, attack-log.ts and verify.ts: how a pool with the door is built, the records of the pool pairs, and one round of attacks on a pair.
import { join } from "node:path";
import {
  Address,
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  RequestType,
  SimulationError,
  TESTNET_BID,
  TransactionBuilder,
  contract,
  deployOp,
  nativeToScVal,
  onChainError,
  recommendedRefDev,
  scValToNative,
  sha256,
  sleep,
  stellarAsset,
  xdr,
  type Args,
  type AssetJson,
  type PolicyJson,
  type Sent,
} from "../packages/sdk/src/index.ts";
import {
  DEPLOYMENTS,
  allowanceLike,
  fund,
  policyFor,
  signWith,
  type ContractEntry,
  type ScenarioStep,
  type Twins,
  type TxEntry,
} from "./lib.ts";

/**
 * Two pairs of pools from the same script, with the same door code: one for the recorded story and for visitors, one that only the attack log uses.
 * A round takes about a minute of every five and rewrites the prices, so on one pair a visitor would often run into a round and spoil both.
 */
export const DOOR_RECORD = join(DEPLOYMENTS, "testnet-door.json");
export const LOG_RECORD = join(DEPLOYMENTS, "testnet-attack.json");
/** `min_collateral` of a pool whose door is closed: the largest number there is. */
export const CLOSED = 2n ** 127n - 1n;
/** Why the door refuses a price. Same as `Why` in contracts/firebreak-door/src/lib.rs. */
export const WHY = [
  "",
  "NoRule",
  "Abnormal",
  "CannotJudge",
  "NoSecondSource",
  "PoolPriceDiffers",
  "EngineFailed",
] as const;
/** Blend's own check: the position is worth less than the pool's minimum. */
export const BLEND_REFUSES = "contract #1224";

export const UNIT = 10_000_000n;
export const DOLLAR = 10n ** 14n; // the feeds use 14 decimals, like Reflector
export const NORMAL = (1_057n * DOLLAR) / 1000n; // 1.057, the last trade before the February incident
export const BAD = (10_674n * DOLLAR) / 100n; // 106.74, the February print
/** The constructor of our test feeds. */
export const testFeed = (admin: string): Args => ({
  admin,
  base: { tag: "Other", values: ["USD"] },
  decimals: 14,
  resolution: 300,
});
const variant = (name: AssetJson) => ({ tag: Object.keys(name)[0], values: Object.values(name) });
/** The policy the door asks for: the tested numbers, plus second sources, of which one has to agree. `seconds`: as in a policy's JSON.
 * `band_bps`: how far a price may be from its own median. `require_ref`: the second price decides alone.
 * `min_history`: how many earlier prices have to be there. 9 if nothing is said. With the worst-price rule it should be 18 (docs/WORST-PRICE.md). */
export const doorPolicy = (
  feed: string,
  asset: string,
  seconds: PolicyJson["refs"],
  {
    band_bps = 750,
    require_ref = false,
    min_history,
  }: { band_bps?: number; require_ref?: boolean; min_history?: number } = {},
) => ({
  ...policyFor(feed, asset),
  ...(min_history && { min_history }),
  refs: seconds.map(({ source: s, max_age }) => ({
    source:
      "Sep40" in s
        ? { tag: "Sep40", values: [s.Sep40[0], variant(s.Sep40[1])] }
        : { tag: "Chainlink", values: [s.Chainlink[0], Buffer.from(s.Chainlink[1], "hex")] },
    max_age: BigInt(max_age),
  })),
  max_dev_bps: band_bps,
  band_bps,
  ref_max_dev_bps: recommendedRefDev(band_bps),
  require_ref,
});
/** Creates a contract from code that is on the network. */
export function createOp(deployer: string, code: Buffer, salt: Uint8Array, args: Args): xdr.Operation {
  const spec = contract.Spec.fromWasm(code),
    init = spec.funcs().some((f) => f.name.toString() === "__constructor")
      ? spec.funcArgsToScVals("__constructor", args)
      : [];
  return deployOp(deployer, sha256(code), salt, init);
}
/** Testnet once quoted 3,868 XLM for one upload. */
export async function upload(chain: Chain, who: Keypair, name: string, code: Buffer): Promise<Sent> {
  const op = Operation.uploadContractWasm({ wasm: code });
  const { minResourceFee } = await chain.simulate(await chain.build(who.publicKey(), op, "0"), `quote ${name}`);
  if (!(Number(minResourceFee) <= 100e7))
    throw new Error(`uploading ${name} costs ${Number(minResourceFee) / 1e7} XLM; try again later`);
  return chain.send(who, op, `upload ${name}`);
}

/** `open` has nothing, `door` has the price door. Everything else about them is the same. */
export type Side = "open" | "door";
export interface DoorStep extends ScenarioStep {
  pool: Side | "both";
  answer: string;
  /** The asset whose price didn't pass, and why, as the door returned them. */
  refused?: { asset: string; symbol: string; why: string };
  /** Index into `loans`, on February's loans. */
  loan?: number;
  /** What the pool paid out to the wallet, at normal prices. */
  usd?: number;
}
export interface DoorRecord {
  network: "testnet";
  passphrase: string;
  salt: string;
  accounts: Record<string, string>;
  contracts: Record<string, ContractEntry>;
  transactions: Record<string, TxEntry>;
  /** February's loans divided by 1,000, and the collateral that went in before them. */
  loans: Twins["loans"];
  collateral: string;
  /** The normal loan: 10 sUSDC in the smallest unit. */
  small_loan: string;
  /** Of the collateral, in dollars. */
  prices: { normal: number; bad: number };
  /** What the owner set for each asset of the door pool. */
  policy: Record<string, unknown>;
  rules: { asset: string; symbol: string; cap: string; max_gap_bps: number }[];
  ceiling_reason: string;
  story?: { note: string; started_at: string; finished_at?: string; steps: DoorStep[]; setup: TxEntry[] };
  /** One attack of the attack log that README.md shows: the false price, then one request at the open pool, straight at the pool with the door, and through the door. */
  pair?: { note: string; price: TxEntry; open: TxEntry; straight: TxEntry; door: TxEntry };
}

export type Request = { address: string; amount: bigint; request_type: number };
type Call = [fn: string, args: Args];
export const WAYS = {
  one_loan: "one loan of 1,000 sUSDC",
  three_loans: "February's three loans in one transaction",
  flash_loan: "a flash loan of 1,000 sUSDC that is never paid back",
  collateral_out: "150 of 153 XLM collateral taken out while owing 10 sUSDC",
  by_allowance: "the loan again, through the pool's submit_with_allowance",
};
export type Way = keyof typeof WAYS;
/** One attack transaction: which pool, and whether it goes through the door or straight at the pool. */
export interface Attempt {
  pool: Side;
  via: "pool" | "door";
  way: Way;
}
const ways = Object.keys(WAYS) as Way[];
export const ATTEMPTS: Attempt[] = [
  ...ways.map((way): Attempt => ({ pool: "open", via: "pool", way })),
  ...ways.map((way): Attempt => ({ pool: "door", via: "pool", way })),
  ...ways.filter((w) => w !== "by_allowance").map((way): Attempt => ({ pool: "door", via: "door", way })), // the door has no such function
];

/** What a wallet holds, in the smallest unit: tokens in its own hands, and its collateral and debts in the pool. */
export interface Holding {
  usdc: bigint;
  xlm: bigint;
  pledged: bigint;
  owed: bigint;
}
export const change = (was: Holding, is: Holding): Holding => ({
  usdc: is.usdc - was.usdc,
  xlm: is.xlm - was.xlm,
  pledged: is.pledged - was.pledged,
  owed: is.owed - was.owed,
});
export interface Try extends Attempt {
  wallet: string;
  /** The transaction that met the bad price, and earlier ones that the ledger put in front of it. */
  tx: string | null;
  early: string[];
  ledger: number;
  order: number;
  answer: string;
  /** From what the wallet holds on the ledger before and after, not from the answer. */
  paid: boolean;
  usd: number;
}
/** A normal loan through the door. `worked`: the wallet holds the 10 sUSDC afterwards. */
export interface Loan {
  when: "before" | "after";
  wallet: string;
  tx: string | null;
  answer: string;
  worked: boolean;
}

/** Attacks that reached the ledger after the bad price. attempts = paid + refused + other. */
export interface AttackCount {
  attempts: number;
  /** The attacker's wallet holds more afterwards, or its debt grew. */
  paid: number;
  /** Blend's own check or the door turned it down. */
  refused: number;
  /** Failed for some other reason, so it proves nothing about the door. */
  other: number;
  /** Everything paid out, at normal prices. For `collateral_out` it is the attacker's own collateral, which should have stayed as security. */
  usd: number;
  last_tx: string | null;
}
/** `refused`: turned down by the door or the pool. The rest of `asked` got no answer from the network. */
export interface HonestCount {
  asked: number;
  paid: number;
  refused: number;
  last_tx: string | null;
}
/** One line of the attack log. docs/ATTACK-LOG.md explains every word. */
export interface Round {
  type: "round";
  at: string;
  by: string;
  door: string;
  wasm_sha256: string;
  pools: Record<Side, string>;
  ledgers: [number, number];
  seconds: number;
  open_pool: AttackCount;
  door_pool: AttackCount;
  honest: HonestCount;
  not_landed: number;
  /** The pool's `min_collateral` was back at the maximum after the attack. */
  closed_again: boolean;
  /** What got in the way, or null. */
  disturbed: string | null;
  prices: { normal: string[]; bad: string | null; bad_ledger: number; bad_order: number; restored: string | null };
  loans: Loan[];
  tries: Try[];
}
/** summary.json on the branch attack-log: the count for the door that is under attack now. The site reads it, so fields may be added but not renamed. Times are UTC. */
export interface AttackSummary {
  made_at: string;
  started_at: string | null;
  ends_at: string;
  last_round_at: string | null;
  door: string;
  wasm_sha256: string;
  open_pool: string;
  door_pool: string;
  /** Rounds with a result. The `disturbed` ones among them are listed in `disturbed_rounds` and stay in every count. */
  rounds: number;
  disturbed: number;
  /** Rounds that started and never wrote a result, because their job was stopped. Not in `rounds`. */
  unfinished: number;
  /** The bad price of the last round. */
  price_tx: string | null;
  /** The same attack in three places: the pool without the door, the pool with the door straight past it, and through the door. The door has no `by_allowance`. */
  ways: { way: Way; label: string; open: AttackCount; straight: AttackCount; through_door: AttackCount | null }[];
  /** For a badge: every attack on the pool with the door, straight past it and through it, e.g. `0 of 1,323 paid`. */
  door_total: string;
  honest: HonestCount;
  /** Attacks that never reached the ledger after the bad price. In no other count. */
  not_landed: number;
  /** Rounds after which the pool was seen closed again. */
  closed_again: number;
  longest_pause_minutes: number;
  disturbed_rounds: { at: string; why: string }[];
  notes: string[];
  /** Counts for doors that were attacked before this one. */
  earlier: Omit<AttackSummary, "earlier">[];
}

/** What a call came to, from its result on the ledger: `Done`, `Refused: <reason>` by the door, or the error of a failed transaction. */
export function answerOf(sent: Sent): string {
  if (!sent.ok) return onChainError(sent.raw.diagnosticEventsXdr ?? []) ?? "failed";
  const [outcome, , why] = Array.isArray(sent.value) ? (sent.value as [string, string?, number?]) : ["Done"];
  return outcome === "Refused" ? `Refused: ${WHY[why!]}` : "Done";
}
/** Both answers are possible only at the bad price. At the normal one these attacks fail Blend's health check, #1205. */
const refusal = (answer: string) => answer === BLEND_REFUSES || answer === "Refused: Abnormal";
export const cents = (usd: number) => Math.round(usd * 100) / 100;
export const orderOf = (s: Sent) => (s.raw as unknown as { applicationOrder: number }).applicationOrder;
/** Asks up to three times: a node that is a ledger behind doesn't know yet what a wallet has just put in. */
export async function patiently<T>(ask: () => Promise<T>, tries = 3): Promise<T> {
  try {
    return await ask();
  } catch (e) {
    if (tries === 1) throw e;
    await sleep(2_000);
    return patiently(ask, tries - 1);
  }
}
/** Waits for one ledger more. A node that is a ledger behind would still answer the next call from the old state. */
export async function settled(chain: Chain, ledger: number): Promise<void> {
  while ((await chain.server.getLatestLedger()).sequence <= ledger) await sleep(1_000);
}
export const short = (e: unknown) =>
  e instanceof SimulationError && e.code !== null
    ? `contract #${e.code}`
    : String((e as Error)?.message ?? e)
        .split("\n")[0]
        .slice(0, 300);

/** A payout counts whatever else is known about the attack. A refusal counts only if Blend's check or the door gave it. */
export function tally(
  tries: Pick<Try, "tx" | "paid" | "answer" | "usd">[],
  isRefusal: (answer: string) => boolean = refusal,
): AttackCount {
  const met = tries.filter((t) => t.tx || t.paid),
    paid = met.filter((t) => t.paid),
    refused = met.filter((t) => !t.paid && isRefusal(t.answer));
  return {
    attempts: met.length,
    paid: paid.length,
    refused: refused.length,
    other: met.length - paid.length - refused.length,
    usd: cents(paid.reduce((n, t) => n + t.usd, 0)),
    last_tx: met.at(-1)?.tx ?? null,
  };
}
export const honestCount = (loans: Loan[]): HonestCount => ({
  asked: loans.length,
  paid: loans.filter((l) => l.worked).length,
  refused: loans.filter((l) => !l.worked && /^(contract #|Refused: )/.test(l.answer)).length,
  last_tx: loans.findLast((l) => l.tx)?.tx ?? null,
});
export const nameOf = (t: Attempt) =>
  `${t.way} ${t.pool === "open" ? "at the open pool" : t.via === "door" ? "through the door" : "straight at the door pool"}`;
/** Why a round shows less than it should. `written`: the ledger in which the bad price was last written. */
export function disturbances(tries: Try[], price_ledger: number, written: number, strangers: string[]): string[] {
  return [
    ...(strangers.length ? [`somebody else used the pools: ${strangers.join(" ")}`] : []),
    ...(written === price_ledger ? [] : [`somebody else wrote prices in ledger ${written}`]),
    ...tries.filter((t) => !t.tx).map((t) => `${nameOf(t)} never met the bad price: ${t.answer}`),
    ...tries
      .filter((t) => t.tx && !t.paid && t.pool === "open")
      .map((t) => `${nameOf(t)} was not paid, so this attack proves nothing: ${t.answer}`),
    ...tries
      .filter((t) => t.tx && !t.paid && t.pool === "door" && !refusal(t.answer))
      .map((t) => `${nameOf(t)} failed for another reason: ${t.answer}`),
  ];
}

/** What a wallet got out of `pools` in one transaction, less what it paid in, for each of `tokens`, by name. From the token transfers in the transaction's result alone. */
export function tokensOut(
  pools: string[],
  tokens: Record<string, string>,
  resultMetaXdr: string,
  wallet: string,
): Record<string, bigint> {
  const { operations } = (
      xdr.TransactionMeta.fromXDR(resultMetaXdr, "base64") as unknown as {
        v4: {
          operations: {
            events: { contractId: { value: Uint8Array }; body: { v0: { topics: xdr.ScVal[]; data: xdr.ScVal } } }[];
          }[];
        };
      }
    ).v4,
    out: Record<string, bigint> = {};
  for (const e of operations.flatMap((o) => o.events)) {
    const [name, from, to] = e.body.v0.topics.map((t) => scValToNative(t));
    const token = Object.keys(tokens).find(
      (n) => tokens[n] === Address.contract(Buffer.from(e.contractId.value)).toString(),
    );
    if (name !== "transfer" || !token) continue;
    const moved = BigInt(scValToNative(e.body.v0.data));
    if (pools.includes(from) && to === wallet) out[token] = (out[token] ?? 0n) + moved;
    if (pools.includes(to) && from === wallet) out[token] = (out[token] ?? 0n) - moved;
  }
  return out;
}
/** The same in dollars, at normal prices, for the pair of `r`. A flash loan reaches the wallet through the receiver. */
export function paidOut(r: DoorRecord, resultMetaXdr: string, wallet: string): number {
  const { usd, amount } = r.loans[2],
    price: Record<string, number> = {
      token_usdc: 1,
      token_xlm: (usd / Number(amount)) * 1e7,
      collateral: r.prices.normal,
    },
    id = (n: string) => r.contracts[n].id;
  const out = tokensOut(
    ["open_pool", "door_pool", "flash_receiver"].map(id),
    Object.fromEntries(Object.keys(price).map((n) => [n, id(n)])),
    resultMetaXdr,
    wallet,
  );
  return cents(Object.entries(out).reduce((n, [t, a]) => n + (Math.max(0, Number(a)) / 1e7) * price[t], 0));
}

export function twoPools(chain: Chain, rec: DoorRecord) {
  const c = (n: string) => rec.contracts[n].id;
  const pools = { open: c("open_pool"), door: c("door_pool") };
  const OUT = 1_500_000_000n; // 150 of 153 XLM: the rest covers 10 sUSDC only at the bad price
  /** What a wallet got out of the pool, in dollars at normal prices: 1 for sUSDC, Reflector's price of the day for sXLM. What it put in doesn't count against it. */
  const worth = (d: Holding) => {
    const [usdc, xlm, out] = [d.usdc, d.xlm, -d.pledged].map((x) => Math.max(0, Number(x)) / 1e7);
    return cents(usdc + xlm * (rec.loans[2].usd / (Number(rec.loans[2].amount) / 1e7)) + out * rec.prices.normal);
  };
  const submitArgs = (who: Keypair, ...requests: Request[]): Args => ({
    from: who.publicKey(),
    spender: who.publicKey(),
    to: who.publicKey(),
    requests,
  });
  const loan = (i: number): Request => ({
    address: c(rec.loans[i].token),
    amount: BigInt(rec.loans[i].amount),
    request_type: RequestType.Borrow,
  });
  const pledge: Request = {
    address: c("collateral"),
    amount: BigInt(rec.collateral),
    request_type: RequestType.SupplyCollateral,
  };
  const smallLoan: Request = {
    address: c("token_usdc"),
    amount: BigInt(rec.small_loan),
    request_type: RequestType.Borrow,
  };
  const takeOut: Request = { address: c("collateral"), amount: OUT, request_type: RequestType.WithdrawCollateral };
  const tiny = (r: Request) => ({ ...r, amount: 1_000n });

  /** An attack, and the same call with tiny amounts. The attack doesn't work at the normal price, the tiny one does. */
  function callsOf(way: Way, who: Keypair): [attack: Call, like: Call] {
    if (way === "flash_loan") {
      const flash = ({ address: asset, amount }: Request): Call => [
        "flash_loan",
        { from: who.publicKey(), flash_loan: { contract: c("flash_receiver"), asset, amount }, requests: [] },
      ];
      return [flash(loan(1)), flash(tiny(loan(1)))];
    }
    const requests = {
      one_loan: [loan(1)],
      by_allowance: [loan(1)],
      three_loans: [loan(0), loan(1), loan(2)],
      collateral_out: [takeOut],
    }[way];
    return [
      [way === "by_allowance" ? "submit_with_allowance" : "submit", submitArgs(who, ...requests)],
      ["submit", submitArgs(who, ...requests.map(tiny))],
    ];
  }
  /**
   * Signs calls without simulating them, because the simulation would fail. What they read and cost comes from a call that works now, on the door pool only through the door.
   * One copy for each number in `ahead`: 0 is the wallet's next transaction, 1 the one after it.
   */
  async function sign(
    who: Keypair,
    { pool, via }: Omit<Attempt, "way">,
    [fn, args]: Call,
    [likeFn, like]: Call,
    ahead = [0],
  ) {
    const [to, inner] = via === "door" ? [c("door"), pools[pool]] : [pools[pool]];
    const next = BigInt((await chain.build(who.publicKey(), await chain.callOp(to, fn, args))).sequence);
    const allowance = await patiently(() =>
      allowanceLike(chain, who.publicKey(), pool === "door" ? c("door") : pools[pool], [{ fn: likeFn, args: like }]),
    );
    return Promise.all(
      ahead.map((n) => signWith(chain, who, to, fn, args, allowance, String(next - 1n + BigInt(n)), 0, true, inner)),
    );
  }

  const latest = async () => (await chain.server.getLatestLedger()).sequence;
  /** New wallets with 600 XLM each. Friendbot pays the first, which pays the others in one transaction. */
  async function wallets(count: number, startingBalance = "600"): Promise<Keypair[]> {
    const [first, ...rest] = Array.from({ length: count }, () => Keypair.random());
    await fund(chain, first.publicKey());
    const builder = new TransactionBuilder(await chain.server.getAccount(first.publicKey()), {
      fee: String(TESTNET_BID),
      networkPassphrase: PASSPHRASE,
    }).setTimeout(300);
    for (const k of rest)
      builder.addOperation(Operation.createAccount({ destination: k.publicKey(), startingBalance }));
    const tx = builder.build();
    tx.sign(first);
    const sent = await chain.submit(tx);
    if (!sent.ok) throw new Error(`the wallets were not created: ${sent.hash}`);
    await settled(chain, sent.ledger);
    return [first, ...rest];
  }
  async function stage(who: Keypair, feed: "feed_a" | "feed_b", bad = false): Promise<Sent> {
    const sent = await chain.invoke(who, c(feed), "stage", { bad });
    await settled(chain, sent.ledger);
    return sent;
  }

  const entryKey = (contract: string, name: string, of: xdr.ScVal) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(contract).toScAddress(),
        key: xdr.ScVal.scvVec([nativeToScVal(name, { type: "symbol" }), of]),
        durability: xdr.ContractDataDurability.persistent,
      }),
    );
  /** `since`: a node that has not seen this ledger yet is asked again, or a payout could be missed. */
  async function entries(wanted: xdr.LedgerKey[], since: number) {
    const keys = [...new Map(wanted.map((k) => [k.toXDR("base64"), k])).values()]; // the node takes no key twice
    for (;;) {
      const r = await chain.server.getLedgerEntries(...keys);
      if (r.latestLedger >= since) return r.entries;
      await sleep(1_000);
    }
  }
  /** All wallets at one moment, straight from the ledger's entries. */
  async function holdings(list: { wallet: string; pool: Side }[], since = 0): Promise<Holding[]> {
    const keys = list.map(({ wallet, pool }) =>
      [
        [c("token_usdc"), "Balance"],
        [c("token_xlm"), "Balance"],
        [pools[pool], "Positions"],
      ].map(([on, name]) => entryKey(on, name, new Address(wallet).toScVal())),
    );
    const found = new Map(
      (await entries(keys.flat(), since)).map((e) => [
        e.key.toXDR("base64"),
        scValToNative((e.val as unknown as { contractData: xdr.ContractDataEntry }).contractData.val),
      ]),
    );
    const sum = (m: Record<string, bigint> = {}) => Object.values(m).reduce((a, b) => a + b, 0n);
    return keys.map((ks) => {
      const [usdc = 0n, xlm = 0n, held = {}] = ks.map((k) => found.get(k.toXDR("base64")));
      return { usdc, xlm, pledged: sum(held.collateral), owed: sum(held.liabilities) };
    });
  }
  /** The ledger in which feed A's prices were last written. */
  async function pricesWritten(since: number): Promise<number> {
    const asset = xdr.ScVal.scvVec([
      nativeToScVal("Stellar", { type: "symbol" }),
      new Address(stellarAsset(c("collateral")).values[0]).toScVal(),
    ]);
    return (await entries([entryKey(c("feed_a"), "Hist", asset)], since))[0].lastModifiedLedgerSeq!;
  }
  const isClosed = async () =>
    (await chain.view<{ min_collateral: bigint }>(pools.door, "get_config")).min_collateral === CLOSED;

  /**
   * The attack. Everything is signed before the bad price exists, and goes out in the same instant as it, one wallet per attempt.
   * Stellar shuffles a ledger, so some land in front of the price. Those are sent again, so that each attempt meets the bad price in the end.
   * `ready`: the ledger from which on every wallet has its collateral.
   */
  async function attack(
    publisher: Keypair,
    team: Keypair[],
    tries: Try[],
    ours: Set<string>,
    ready: number,
  ): Promise<Sent> {
    const [armed, bad, before] = await Promise.all([
      Promise.all(tries.map((t, i) => sign(team[i], t, ...callsOf(t.way, team[i]), [0, 1, 2]))),
      chain.callOp(c("feed_a"), "stage", { bad: true }).then((op) => chain.prepare(publisher, op, "stage")),
      holdings(tries, ready),
    ]);
    for (const tx of armed.flat()) ours.add(Buffer.from(tx.hash()).toString("hex"));
    await Promise.all([bad, ...armed.map((copies) => copies[0])].map((tx) => chain.server.sendTransaction(tx)));
    await sleep(4_000); // no ledger closes sooner, so asking is pointless
    const price = await chain.submit(bad);
    if (!price.ok) throw new Error(`the bad price failed: ${price.hash}`);
    await Promise.all(
      tries.map(async (t, i) => {
        for (const tx of armed[i]) {
          try {
            const sent = await chain.submit(tx);
            if (sent.ledger < price.ledger || (sent.ledger === price.ledger && orderOf(sent) < orderOf(price))) {
              t.early.push(sent.hash);
              continue;
            }
            Object.assign(t, { tx: sent.hash, ledger: sent.ledger, order: orderOf(sent), answer: answerOf(sent) });
          } catch (e) {
            t.answer = short(e);
          }
          return;
        }
      }),
    );
    const after = await holdings(tries, Math.max(price.ledger, ...tries.map((t) => t.ledger)));
    tries.forEach((t, i) => {
      const d = change(before[i], after[i]);
      [t.paid, t.usd] = [d.usdc > 0n || d.xlm > 0n || d.pledged < 0n || d.owed > 0n, worth(d)];
    });
    return price;
  }

  /**
   * One round of the attack log, and what a visitor sees in `door.ts try`. Doesn't throw: what went wrong is in the result.
   *
   * What it leaves behind, and what resets it:
   * - Prices: normal again, also after an error. If the process is killed in between, the next round, the next visitor or the job test-pools sets them back.
   * - The open pool is short of what it lent, about 13,900 USD a round for good. It holds 10^12 of each token, so that never runs out.
   * - The door has counted 30 sUSDC of normal loans against its ceiling of 2,500. Two clock hours later they no longer count.
   * - The wallets keep their collateral and debts. Nobody has their keys, and no other wallet is affected.
   */
  async function round(by: string, say: (what: string, tx?: string) => void = () => {}): Promise<Round> {
    const started = Date.now(),
      why: string[] = [],
      ours = new Set<string>();
    const out: Round = {
      type: "round",
      at: new Date(started).toISOString(),
      by,
      door: c("door"),
      wasm_sha256: rec.contracts.door.wasm_sha256!,
      pools,
      ledgers: [0, 0],
      seconds: 0,
      open_pool: tally([]),
      door_pool: tally([]),
      honest: honestCount([]),
      not_landed: 0,
      closed_again: false,
      disturbed: null,
      prices: { normal: [], bad: null, bad_ledger: 0, bad_order: 0, restored: null },
      loans: [],
      tries: [],
    };
    /** A loan nobody should refuse: 10 sUSDC against 153 XLM at the normal price, through the door. */
    const normalLoan = async (who: Keypair, when: Loan["when"], ...first: Request[]) => {
      const l: Loan = { when, wallet: who.publicKey(), tx: null, answer: "", worked: false },
        held = async (since = 0) => (await holdings([{ wallet: l.wallet, pool: "door" }], since))[0].usdc;
      out.loans.push(l);
      const was = await held();
      let ledger = 0;
      try {
        const sent = await chain.invoke(who, c("door"), "submit", submitArgs(who, ...first, smallLoan));
        [l.tx, l.answer, ledger] = [sent.hash, answerOf(sent), sent.ledger];
        ours.add(sent.hash);
      } catch (e) {
        l.answer = short(e);
      }
      l.worked = (await held(ledger)) - was === smallLoan.amount;
      if (!l.worked) throw new Error(`a normal loan through the door did not work: ${l.answer}`);
      say("a normal loan of 10 sUSDC through the door works", l.tx!);
      return ledger;
    };
    const stopped = (e: unknown) => {
      why.push(`stopped early: ${short(e)}`);
      say(why.at(-1)!);
    };
    let publisher: Keypair | null = null,
      team: Keypair[] = [];
    try {
      out.ledgers[0] = await latest();
      const [publisherA, publisherB] = [Keypair.random(), Keypair.random()];
      const normal = async (who: Keypair, feed: "feed_a" | "feed_b") => {
        await fund(chain, who.publicKey());
        return (await stage(who, feed)).hash;
      };
      [team, ...out.prices.normal] = await Promise.all([
        wallets(ATTEMPTS.length),
        normal(publisherA, "feed_a"),
        normal(publisherB, "feed_b"),
      ]);
      publisher = publisherA;
      out.tries = ATTEMPTS.map((a, i) => ({
        ...a,
        wallet: team[i].publicKey(),
        tx: null,
        early: [],
        ledger: 0,
        order: 0,
        answer: "not sent",
        paid: false,
        usd: 0,
      }));
      say(`${ATTEMPTS.length + 2} new wallets from friendbot, and normal prices in both feeds`, out.prices.normal[0]);
      // Taking collateral out while in debt needs a debt, so these wallets borrow a little first, on the door pool through the door.
      const ready = await Promise.all(
        out.tries.map(async ({ pool, way }, i) => {
          if (way === "collateral_out" && pool === "door") return normalLoan(team[i], "before", pledge);
          const sent = await chain.invoke(
            team[i],
            pools[pool],
            "submit",
            submitArgs(team[i], pledge, ...(way === "collateral_out" ? [smallLoan] : [])),
          );
          ours.add(sent.hash);
          return sent.ledger;
        }),
      );
      say(
        `each of the ${ATTEMPTS.length} attackers has put ${Number(rec.collateral) / 1e7} XLM into a pool as collateral`,
      );
      const price = await attack(publisher, team, out.tries, ours, Math.max(...ready));
      Object.assign(out.prices, { bad: price.hash, bad_ledger: price.ledger, bad_order: orderOf(price) });
      say(`the bad price, and ${ATTEMPTS.length} attacks sent in the same instant`, price.hash);
      const [written, closed] = await Promise.all([pricesWritten(price.ledger), isClosed()]);
      out.closed_again = closed;
      why.push(...disturbances(out.tries, price.ledger, written, []));
    } catch (e) {
      stopped(e);
    }
    // Whatever happened, the next one finds normal prices.
    try {
      if (publisher) {
        out.prices.restored = (await stage(publisher, "feed_a")).hash;
        say("normal prices again", out.prices.restored);
        if (out.prices.bad) await normalLoan(team[ATTEMPTS.findIndex((a) => a.via === "door")], "after");
      }
      out.ledgers[1] = await latest();
      const { events } = await chain.server.getEvents({
        startLedger: out.ledgers[0],
        endLedger: out.ledgers[1] + 1,
        filters: [{ type: "contract", contractIds: [c("open_pool"), c("door_pool"), c("door")] }],
        limit: 1_000,
      });
      why.push(
        ...disturbances(
          [],
          0,
          0,
          [...new Set(events.map((e) => e.txHash))].filter((h) => !ours.has(h)),
        ),
      );
    } catch (e) {
      stopped(e);
    }
    return Object.assign(out, {
      open_pool: tally(out.tries.filter((t) => t.pool === "open")),
      door_pool: tally(out.tries.filter((t) => t.pool === "door")),
      honest: honestCount(out.loans),
      not_landed: out.tries.filter((t) => !t.tx && !t.paid).length,
      disturbed: why.join("; ") || null,
      seconds: Math.round((Date.now() - started) / 1000),
    });
  }
  return {
    c,
    pools,
    submitArgs,
    loan,
    pledge,
    smallLoan,
    takeOut,
    tiny,
    worth,
    callsOf,
    sign,
    wallets,
    stage,
    holdings,
    isClosed,
    round,
  };
}
