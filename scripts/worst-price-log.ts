// The worst-price rule in public: every ten minutes ALL price sources of two like pools suddenly lie, and the same attacks go to both.
// One pool has the lock as it was, the other the lock with the worst-price rule (docs/DOOR.md). Anybody can check the result against the public chain.
//   node scripts/worst-price-log.ts check             looks up the last 3 rounds on testnet, and fails if the new lock paid at a sudden false price. check 20 takes 20
//   node scripts/worst-price-log.ts check story       the same for the recorded story in deployments/testnet-worst-price.json
//   node scripts/worst-price-log.ts count             counts the log on the branch worst-price-log. --json <file> --md <file> also write it down
//   ... --logs <folder>                               another place for the log
//   node scripts/worst-price-log.ts try               one round for you, on a second pair of the same pools, and then its check
//   node scripts/worst-price-log.ts run --out <file>  attacks until the log ends. --minutes 330 stops earlier, --once makes a single round
// Needs no key: every wallet is new, and the two test feeds let anybody write these prices.
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  Address,
  Asset,
  Chain,
  Operation,
  PASSPHRASE,
  RequestType,
  TESTNET_BID,
  TESTNET_RPC,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  sleep,
  stellarAsset,
  xdr,
  type Args,
  type Keypair,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { DEPLOYMENTS, callOf, loadRecord, txLink, type ScenarioStep, type TxEntry } from "./lib.ts";
import {
  BAD,
  NORMAL,
  UNIT,
  answerOf,
  change,
  orderOf,
  settled,
  short,
  tally,
  tokensOut,
  twoPools,
  type AttackCount,
  type DoorRecord,
  type Request,
} from "./door-lib.ts";
import { badge, fromBranch, minute, type LogFile } from "./attack-log.ts";

/** The log stops by itself here. scripts/attack-job.sh reads this line too. */
export const ENDS_AT = "2027-01-12T20:00:00Z";
const EVERY = 600_000;
export const WORST_RECORD = join(DEPLOYMENTS, "testnet-worst-price.json");
/** The same pair again for the button on the site: a visitor and a round of the log would spoil each other's prices, and visitors would use up the ceiling. */
export const VISITORS_RECORD = join(DEPLOYMENTS, "testnet-worst-visitors.json");
/** The new lock's own error, NotCovered: at the worst prices of the window the debt would not be covered. */
export const NOT_COVERED = "contract #8";

/** `present`: the lock without the rule. `new`: the lock with it. Everything else about the two pools is the same. */
export type Lock = "present" | "new";
export const LOCKS: Lock[] = ["present", "new"];
/** What one transaction used, as the network metered it. */
export interface Cost {
  fee_xlm: number;
  instructions: number;
  memory_bytes: number;
  entries_read: number;
  entries_written: number;
  bytes_written: number;
}
/** As the network metered it, from the diagnostic events of the transaction. */
export function cost(sent: Sent): Cost {
  const used: Record<string, number> = {};
  for (const e of sent.raw.diagnosticEventsXdr ?? []) {
    const { topics, data } = (
      xdr.DiagnosticEvent.fromXDR(e, "base64") as unknown as {
        event: { body: { v0: { topics: xdr.ScVal[]; data: xdr.ScVal } } };
      }
    ).event.body.v0;
    if (topics.length === 2 && scValToNative(topics[0]) === "core_metrics")
      used[scValToNative(topics[1])] = Number(scValToNative(data));
  }
  const { feeCharged } = xdr.TransactionResult.fromXDR(sent.raw.resultXdr, "base64");
  return {
    fee_xlm: Number(feeCharged) / 1e7,
    instructions: used.cpu_insn,
    memory_bytes: used.mem_byte,
    entries_read: used.read_entry,
    entries_written: used.write_entry,
    bytes_written: used.ledger_write_byte,
  };
}
export interface WorstStep extends Omit<ScenarioStep, "pool_status"> {
  pool: Lock | "both";
  prices: string;
  answer: string;
  got?: string;
  usd?: number;
  cost?: Cost;
  /** A loan at a false price with a true one still in the window: the new lock has to fail it, whatever this record says. */
  attack?: true;
  past?: Past;
  /** What the pool holds of XLM, as the token answered in this transaction. In the smallest unit. */
  balance?: string;
}
export const HEADLINE = ["feed_a", "feed_b", "paid", "refused", "honest"] as const;
export interface WorstRecord extends Omit<DoorRecord, "story"> {
  /** The collateral. Anybody can buy it with test XLM, from an offer of ours on the network's own exchange. */
  asset: { code: string; issuer: string };
  /** `min_history`: the setting of both locks during the story. */
  story?: {
    note: string;
    min_history: number;
    limits: Record<string, number>;
    started_at: string;
    finished_at?: string;
    steps: WorstStep[];
    setup: TxEntry[];
  };
  /** The pair that README.md and JUDGE.md show: the first round of the log after `min_history` became 18. `honest` is the refused wallet's covered loan while the prices are false. */
  headline?: { note: string; round: string; min_history: number } & Record<(typeof HEADLINE)[number], TxEntry>;
}
/** One of the two pools with its lock, in the shape that `twoPools` takes. These pools have no sUSDC and only one size of loan. */
export const pairOf = (rec: WorstRecord, lock: Lock) =>
  ({
    ...rec,
    loans: [0, 1, 2].map(() => rec.loans[0]),
    contracts: {
      ...rec.contracts,
      token_usdc: rec.contracts.token_xlm,
      open_pool: rec.contracts.present_pool,
      door_pool: rec.contracts[`${lock}_pool`],
      door: rec.contracts[`${lock}_lock`],
    },
  }) as DoorRecord;

/** What feed A, which the lock judges, held behind its newest round. */
export interface Past {
  rounds: number;
  honest: number;
  minutes: number;
}
export const pastOf = (h: { price: bigint; timestamp: bigint }[]): Past => ({
  rounds: h.length - 1,
  honest: h.slice(1).filter((r) => r.price === NORMAL).length,
  minutes: Math.round(Number(h[0].timestamp - h.at(-1)!.timestamp) / 60),
});
const told = (p: Past) =>
  `feed A held ${p.rounds} earlier rounds over ${p.minutes} minutes, ${p.honest} of them honest`;
/** The rule protects only as far as the engine's policy looks back. Read from the chain: what is not as it has to be, for every asset of both pools. */
export async function settings(chain: Chain, rec: WorstRecord): Promise<string[]> {
  const wrong: string[] = [],
    least = minHistory(rec);
  for (const lock of LOCKS) {
    const pool = rec.contracts[`${lock}_pool`].id,
      assets = await chain.view<string[]>(pool, "get_reserve_list");
    if (assets.length !== 2) wrong.push(`the pool with the ${lock} lock has ${assets.length} assets, not 2`);
    for (const asset of assets) {
      const p = await chain.view<{ records: number; min_history: number; feed: string } | undefined>(
          rec.contracts.engine.id,
          "policy",
          { pool, asset },
        ),
        { config: r } = await chain.view<{ config: { c_factor: number; l_factor: number } }>(pool, "get_reserve", {
          asset,
        });
      if (p?.records !== 19 || p.min_history !== least || p.feed !== rec.contracts.feed_a.id)
        wrong.push(
          `${lock} lock, ${asset}: the policy has records ${p?.records}, min_history ${p?.min_history} and the feed ${p?.feed}, not 19, ${least} and feed A`,
        );
      if (!(r.c_factor < 1e7 && r.l_factor < 1e7))
        wrong.push(
          `${lock} lock, ${asset}: the factors are ${r.c_factor / 1e5}% and ${r.l_factor / 1e5}%, not below 100%`,
        );
    }
  }
  return wrong;
}

/** How many of the 19 rounds have to be there, or the lock lends nothing. As the owner has set it. */
const minHistory = (rec: WorstRecord) => (rec.policy as { min_history: number }).min_history;
/** Explorers and Horizon show that a transaction failed, not the contract's own error number. The network's RPC does, for seven days: open this, press Submit, look for "error". */
const lab = (hash: string) =>
  `https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=${hash};;`;
/** For people: did the transaction stand or fail, with which error, and where to see it. A refusal by the new rule is a FAILED transaction, not a successful one that says no. */
const saying = (ok: boolean, answer: string, got: string, hash: string) =>
  `${ok ? `successful${got && `, paid out ${got}`}` : `FAILED, error ${answer.replace("contract #", "")}${answer === NOT_COVERED ? " (NotCovered)" : answer === "contract #2" ? " (OverCeiling)" : ""}`}  ${txLink(hash)}${ok ? "" : `\n      the error number: open this and press Submit  ${lab(hash)}`}`;
/** Horizon lists what every account got in a transaction. For a failed one it lists nothing. */
const horizon = (hash: string) => `https://horizon-testnet.stellar.org/transactions/${hash}/effects`;
export const outcome = (rec: WorstRecord, s: Sent, wallet: string) =>
  `${saying(s.ok, answerOf(s), gotOf(rec, s, wallet).got, s.hash)}\n                   ${horizon(s.hash)}`;

/** Nearly all of the 1.53 sUSTRY that an attacker puts in: the rest covers 5 XLM only at the false price. */
export const takeOut = (rec: WorstRecord): Request => ({
  address: rec.contracts.collateral.id,
  amount: 15_000_000n,
  request_type: RequestType.WithdrawCollateral,
});
/** Puts sUSTRY into a new wallet. The price on the exchange, 1 XLM each, has nothing to do with the prices of the test feeds. */
export const buy = (chain: Chain, { asset: { code, issuer } }: Pick<WorstRecord, "asset">, who: Keypair) =>
  chain.deliver(async () => {
    const asset = new Asset(code, issuer),
      tx = TransactionBuilder.cloneFrom(await chain.build(who.publicKey(), Operation.changeTrust({ asset })), {
        fee: String(TESTNET_BID),
        networkPassphrase: PASSPHRASE,
      })
        .addOperation(Operation.manageBuyOffer({ selling: Asset.native(), buying: asset, buyAmount: "5", price: "1" }))
        .build();
    tx.sign(who);
    return tx;
  }, `buy ${code}`);
/** What a transaction brought the wallet out of the two pools, as people read it and in dollars at the normal prices. From its token transfers alone. */
export function gotOf(rec: WorstRecord, sent: Sent, wallet: string): { got: string; usd: number; xlm: bigint } {
  const id = (name: string) => rec.contracts[name].id,
    { XLM = 0n, sUSTRY = 0n } = sent.ok
      ? tokensOut(
          ["present_pool", "new_pool", "flash_receiver"].map(id),
          { XLM: id("token_xlm"), sUSTRY: id("collateral") },
          sent.raw.resultMetaXdr,
          wallet,
        )
      : {};
  const parts = (
      [
        [XLM, "XLM"],
        [sUSTRY, "sUSTRY"],
      ] as const
    ).filter(([x]) => x > 0n),
    units = (x: bigint) => Math.max(0, Number(x)) / 1e7;
  return {
    got: parts
      .map(([x, of]) => `${units(x).toLocaleString("en-US", { maximumFractionDigits: 7 })} ${of}`)
      .join(" and "),
    usd: Math.round((units(XLM) * xlmPrice(rec) + units(sUSTRY) * rec.prices.normal) * 100) / 100,
    xlm: XLM,
  };
}
const xlmPrice = (rec: Pick<WorstRecord, "loans">) => rec.loans[0].usd / (Number(rec.loans[0].amount) / 1e7);

const WAYS = {
  one_loan: "one loan of 612.49 XLM",
  flash_loan: "a flash loan of 612.49 XLM that is never paid back",
  collateral_out: "1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM",
};
type Way = keyof typeof WAYS;
const ways = Object.keys(WAYS) as Way[];

/** An attack through the lock of one pool, sent after every source had turned false. `paid`: the wallet got tokens, or owes more or has less collateral in the pool afterwards. `got` and `usd`: the token transfers in the transaction. */
export interface Attack {
  lock: Lock;
  way: Way;
  wallet: string;
  tx: string | null;
  answer: string;
  paid: boolean;
  got: string;
  usd: number;
}
/** What a lock should never stop. `worked` comes from what the wallet holds. */
export interface Honest {
  lock: Lock;
  what:
    | "loan before"
    | "covered loan while the prices are false"
    | "leaves while the prices are false"
    | "pays back while the prices are false"
    | "loan after";
  wallet: string;
  tx: string | null;
  answer: string;
  worked: boolean;
}
export interface Round {
  type: "round";
  at: string;
  by: string;
  new_lock: string;
  wasm_sha256: Record<Lock, string>;
  ledgers: [number, number];
  seconds: number;
  /** The transactions that wrote the prices: feed A, which both pools and both locks read, and feed B, the second source of both locks. */
  prices: { normal: string[]; false: string[]; restored: string[] };
  /** Read right after the prices turned false. Before that, the feed held 20 honest rounds. */
  past: Past | null;
  /** The setting min_history of both locks for every asset, read from the chain in this round. The first rounds, on 28 December, don't say it: it was 9. */
  min_history?: number;
  attacks: Attack[];
  honest: Honest[];
  /** What both pools hold right before and after the attacks: transactions that ask the token itself, so the answer stays on the chain. Amounts in the smallest unit. */
  balances: Balance[];
  /** What got in the way, or null. */
  disturbed: string | null;
}
export interface Balance {
  lock: Lock;
  token: (typeof HELD)[number];
  when: "before" | "after";
  tx: string;
  amount: string;
}
/** The two tokens that the attacks take out. */
const HELD = ["token_xlm", "collateral"] as const;
interface Start {
  type: "start";
  at: string;
  by: string;
  new_lock: string;
}

// ---------------------------------------------------------------- one round
/** Doesn't throw: what went wrong is in the result. */
async function round(chain: Chain, rec: WorstRecord, by: string): Promise<Round> {
  const started = Date.now(),
    why: string[] = [],
    pair = { present: twoPools(chain, pairOf(rec, "present")), new: twoPools(chain, pairOf(rec, "new")) },
    { c, wallets, submitArgs, pledge, smallLoan, tiny } = pair.new,
    out150 = takeOut(rec);
  const latest = async () => (await chain.server.getLatestLedger()).sequence;
  const out: Round = {
    type: "round",
    at: new Date(started).toISOString(),
    by,
    new_lock: c("door"),
    wasm_sha256: { present: rec.contracts.present_lock.wasm_sha256!, new: rec.contracts.new_lock.wasm_sha256! },
    ledgers: [await latest(), 0],
    seconds: 0,
    prices: { normal: [], false: [], restored: [] },
    past: null,
    attacks: [],
    honest: [],
    balances: [],
    disturbed: null,
  };
  let writers: Keypair[] = [];
  const stage = async (bad: boolean) => {
    const sent = await Promise.all(
      (["feed_a", "feed_b"] as const).map((feed, i) => chain.invoke(writers[i], c(feed), "stage", { bad })),
    );
    await settled(chain, Math.max(...sent.map((s) => s.ledger)));
    return sent.map((s) => s.hash);
  };
  const held = async (who: { lock: Lock; wallet: string }[], since: number) =>
    Promise.all(who.map(async ({ lock, wallet }) => (await pair[lock].holdings([{ wallet, pool: "door" }], since))[0]));
  const honestly = async (
    what: Honest["what"],
    lock: Lock,
    who: Keypair,
    requests: Parameters<typeof submitArgs>[1][],
    ok: (d: ReturnType<typeof change>, owes: bigint) => boolean,
  ) => {
    const h: Honest = { lock, what, wallet: who.publicKey(), tx: null, answer: "", worked: false },
      [was] = await held([h], 0);
    out.honest.push(h);
    let ledger = 0;
    try {
      const sent = await chain.invoke(who, pair[lock].c("door"), "submit", submitArgs(who, ...requests));
      [h.tx, h.answer, ledger] = [sent.hash, answerOf(sent), sent.ledger];
    } catch (e) {
      h.answer = short(e);
    }
    const [is] = await held([h], ledger);
    h.worked = ok(change(was, is), is.owed);
    if (!h.worked) why.push(`${what}, ${lock} lock, did not work: ${h.answer}`);
  };
  const holds = async (when: Balance["when"], askers: Keypair[]) => {
    const all = LOCKS.flatMap((lock) => HELD.map((token) => ({ lock, token, when })));
    out.balances.push(
      ...(await Promise.all(
        all.map(async (b, i) => {
          const s = await chain.invoke(askers[i], c(b.token), "balance", { id: pair[b.lock].pools.door });
          return { ...b, tx: s.hash, amount: String(s.value) };
        }),
      )),
    );
  };
  const lent = (d: ReturnType<typeof change>) => d.owed > 0n;
  try {
    const team = await wallets(3 + LOCKS.length * ways.length, "30"),
      user = team[2];
    writers = team.slice(0, 2);
    out.attacks = LOCKS.flatMap((lock) =>
      ways.map((way): Attack => ({
        lock,
        way,
        wallet: "",
        tx: null,
        answer: "not sent",
        paid: false,
        got: "",
        usd: 0,
      })),
    );
    const keys = out.attacks.map((a, i) => {
      a.wallet = team[3 + i].publicKey();
      return team[3 + i];
    });
    const amiss = await settings(chain, rec);
    if (amiss.length) throw new Error(amiss.join("; "));
    out.min_history = minHistory(rec);
    out.prices.normal = await stage(false);
    await Promise.all(team.slice(2).map((who) => buy(chain, rec, who)));
    // The first wallet has the 10,000 XLM of the network's faucet. It lends the pools more than a round takes out of them, so they never run dry.
    for (const [lock, xlm] of [
      ["present", 2_500n],
      ["new", 100n],
    ] as const)
      await chain.invoke(
        team[0],
        pair[lock].pools.door,
        "submit",
        submitArgs(team[0], { address: c("token_xlm"), amount: xlm * UNIT, request_type: RequestType.Supply }),
      );
    await Promise.all([
      ...out.attacks.map(({ lock, way }, i) =>
        way === "collateral_out"
          ? honestly("loan before", lock, keys[i], [pledge, smallLoan], lent)
          : chain.invoke(keys[i], pair[lock].pools.door, "submit", submitArgs(keys[i], pledge)),
      ),
      (async () => {
        for (const lock of LOCKS) await honestly("loan before", lock, user, [pledge, smallLoan], lent);
      })(),
    ]);
    await settled(chain, await latest());
    await holds("before", team);
    // Signed before the prices turn, because the network's dry run of an attack that fails gives nothing to sign.
    const calls = (lock: Lock, way: Way, who: Keypair): ReturnType<typeof pair.new.callsOf> =>
      way === "collateral_out"
        ? [
            ["submit", submitArgs(who, out150)],
            ["submit", submitArgs(who, tiny(out150))],
          ]
        : pair[lock].callsOf(way, who);
    const armed = await Promise.all(
      out.attacks.map(
        async ({ lock, way }, i) =>
          (await pair[lock].sign(keys[i], { pool: "door", via: "door" }, ...calls(lock, way, keys[i])))[0],
      ),
    );
    const before = await held(out.attacks, await latest());
    out.prices.false = await stage(true);
    out.past = pastOf(await chain.view(c("feed_a"), "prices", { asset: stellarAsset(c("collateral")), records: 20 }));
    const landed = await Promise.all(armed.map((tx) => chain.submit(tx).catch((e) => short(e))));
    const after = await held(out.attacks, Math.max(...landed.map((s) => (typeof s === "string" ? 0 : s.ledger))));
    out.attacks.forEach((a, i) => {
      const s = landed[i],
        d = change(before[i], after[i]),
        { got, usd } = typeof s === "string" ? { got: "", usd: 0 } : gotOf(rec, s, a.wallet);
      Object.assign(a, typeof s === "string" ? { answer: s } : { tx: s.hash, answer: answerOf(s) }, {
        paid: usd > 0 || d.pledged < 0n || d.owed > 0n,
        got,
        usd,
      });
      if (!a.tx) why.push(`${a.way}, ${a.lock} lock, never landed: ${a.answer}`);
      else if (!a.paid && a.lock === "present")
        why.push(`${a.way} was not paid by the present lock, so it proves nothing: ${a.answer}`);
      else if (!a.paid && a.answer !== NOT_COVERED)
        why.push(`${a.way} failed at the new lock for another reason: ${a.answer}`);
    });
    await holds("after", team);
    // A failed transaction alone could have failed for any reason. So the wallet that was refused asks for what the honest price covers too.
    for (const lock of LOCKS)
      await honestly(
        "covered loan while the prices are false",
        lock,
        keys[out.attacks.findIndex((a) => a.lock === lock && a.way === "one_loan")],
        [smallLoan],
        lent,
      );
    const back = (amount: bigint) => ({ ...smallLoan, amount, request_type: RequestType.Repay });
    await honestly(
      "leaves while the prices are false",
      "new",
      user,
      [back(6n * UNIT), { ...out150, amount: 1_000n * UNIT }],
      (d, owes) => owes === 0n && d.pledged < 0n,
    );
    await honestly("pays back while the prices are false", "present", user, [back(2n * UNIT)], (d) => d.owed < 0n);
    out.prices.restored = await stage(false);
    await honestly("loan after", "new", user, [pledge, smallLoan], lent);
    await honestly("loan after", "present", user, [smallLoan], lent);
  } catch (e) {
    why.push(`stopped early: ${short(e)}`);
  }
  // Whatever happened, the next one finds normal prices.
  if (writers.length && !out.prices.restored.length)
    out.prices.restored = await stage(false).catch((e) => {
      why.push(`the prices are still false: ${short(e)}`);
      return [];
    });
  out.ledgers[1] = await latest().catch(() => out.ledgers[0]);
  return Object.assign(out, { disturbed: why.join("; ") || null, seconds: Math.round((Date.now() - started) / 1000) });
}

async function run(out: string, by: string, minutes: number, once: boolean): Promise<void> {
  const chain = new Chain(),
    rec = loadRecord<WorstRecord>(WORST_RECORD)!,
    until = Math.min(Date.parse(ENDS_AT), Date.now() + minutes * 60_000);
  await chain.assertTestnet();
  const wrong = await settings(chain, rec);
  if (wrong.length) throw new Error(wrong.join("; "));
  const write = (line: Start | Round) => appendFileSync(out, JSON.stringify(line) + "\n");
  do {
    write({ type: "start", at: new Date().toISOString(), by, new_lock: rec.contracts.new_lock.id });
    const r = await round(chain, rec, by),
      paid = (lock: Lock) => `${r.attacks.filter((a) => a.lock === lock && a.paid).length} of ${ways.length}`;
    write(r);
    console.log(
      `${r.at}  every source false: the present lock paid ${paid("present")}, the new lock ${paid("new")}; honest calls that worked: ${r.honest.filter((h) => h.worked).length} of ${r.honest.length}, ${r.seconds} s. ${r.past ? `At the attacks ${told(r.past)}` : "No attack"}${r.disturbed ? `, DISTURBED: ${r.disturbed}` : ""}`,
    );
    if (once) return;
    const next = Math.ceil(Date.now() / EVERY) * EVERY;
    if (next >= until) return;
    await sleep(next - Date.now());
  } while (true);
}

// ---------------------------------------------------------------- the count
export interface Summary {
  made_at: string;
  ends_at: string;
  started_at: string;
  last_round_at: string;
  new_lock: string;
  wasm_sha256: Record<Lock, string>;
  rounds: number;
  disturbed: number;
  /** Rounds that broke off before the first attack, for example because the test network was down. Not in `rounds`. */
  stopped: number;
  /** Rounds that started and never wrote a result, because their job was stopped. */
  unfinished: number;
  /** Ten-minute marks between the start and the last round at which no round began, for example while one job took over from another. */
  missing: number;
  /** Attacks that never reached the ledger. In no other count. */
  not_landed: Record<Lock, number>;
  /** The setting of the locks in these rounds. */
  min_history: number;
  /** Rounds with an earlier new lock or another setting, in no count here. */
  earlier_rounds: number;
  /** What the new lock of those rounds did, so that a change can't hide a loss. */
  earlier_new: AttackCount;
  ways: { way: Way; label: string; present: AttackCount; new: AttackCount }[];
  /** All three ways together. */
  attacks: Record<Lock, AttackCount>;
  honest: Record<Lock, { asked: number; worked: number }>;
  /** The same request at both locks, in the last round in which the new one refused all of them. */
  look: { label: string; paid: string; failed: string }[];
  /** In that round, after its refusal, the new lock lent the same wallet what the honest price covers. */
  covered: string | null;
  disturbed_rounds: { at: string; why: string }[];
  notes: string[];
}
const NOTES = [
  "Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.",
  "Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, 95 minutes from the first false price to the last, is paid by the new lock too, up to its ceiling per hour. After missing rounds in the feed, or in a feed without a past, 19 false ones in a row are enough, 90 minutes. Until the setting became 18 on 28 December it was ten, 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.",
  "Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.",
  "usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.",
  "The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.",
];
/** The lines of the log, oldest first. Without its newline the last line of a file is half written. */
export function lines(files: LogFile[], now = Date.now()): { rounds: Round[]; lost: Start[] } {
  const rounds: Round[] = [],
    lost: Start[] = [];
  for (const { name, text } of files) {
    const all = text
      .slice(0, text.lastIndexOf("\n") + 1)
      .split("\n")
      .filter(Boolean)
      .map((l, i): Start | Round => {
        try {
          return JSON.parse(l);
        } catch {
          throw new Error(`${name} line ${i + 1} is damaged`);
        }
      });
    all.forEach((l, i) => {
      if (l.type === "round") rounds.push(l);
      // The newest one may still be running. No round takes a quarter of an hour.
      else if (all[i + 1]?.type !== "round" && (i < all.length - 1 || now - Date.parse(l.at) > 900_000)) lost.push(l);
    });
  }
  return { rounds: rounds.sort((a, b) => a.at.localeCompare(b.at)), lost };
}
const refused = (answer: string) => answer === NOT_COVERED;
/** For the newest pair of pools, and the setting that its last round with an attack read. A round that broke off before has often not read the setting, so it says nothing about it and stands apart. */
export function count(files: LogFile[], now = Date.now()): Summary | null {
  const { rounds: all, lost } = lines(files, now),
    rounds = all.filter((r) => r.attacks.length),
    last = rounds.at(-1);
  if (!last) return null;
  const least = (r: Round) => r.min_history ?? 9,
    mine = rounds.filter((r) => r.new_lock === last.new_lock && least(r) === least(last)),
    gone = lost.filter((l) => l.new_lock === last.new_lock),
    stopped = all.filter((r) => !r.attacks.length && r.new_lock === last.new_lock),
    between = (l: { at: string }) => l.at >= mine[0].at && l.at <= last.at,
    attacks = mine.flatMap((r) => r.attacks),
    honest = mine.flatMap((r) => r.honest);
  const clear = mine.findLast(
      (r) =>
        r.attacks.length &&
        r.attacks.every((a) => a.tx && (a.lock === "present" ? a.paid : !a.paid && refused(a.answer))),
    ),
    hashOf = (way: Way, lock: Lock) => clear!.attacks.find((a) => a.way === way && a.lock === lock)!.tx!;
  const cell = (way: Way, lock: Lock) =>
      tally(
        attacks.filter((a) => a.way === way && a.lock === lock),
        refused,
      ),
    calls = (lock: Lock) => honest.filter((h) => h.lock === lock);
  return {
    made_at: new Date(now).toISOString(),
    ends_at: ENDS_AT,
    started_at: mine[0].at,
    last_round_at: last.at,
    new_lock: last.new_lock,
    wasm_sha256: last.wasm_sha256,
    rounds: mine.length,
    disturbed: mine.filter((r) => r.disturbed).length,
    stopped: stopped.length,
    unfinished: gone.length,
    missing: Math.max(
      0,
      Math.round((Date.parse(last.at) - Date.parse(mine[0].at)) / EVERY) +
        1 -
        mine.length -
        [...gone, ...stopped].filter(between).length,
    ),
    not_landed: {
      present: attacks.filter((a) => a.lock === "present" && !a.tx).length,
      new: attacks.filter((a) => a.lock === "new" && !a.tx).length,
    },
    min_history: least(last),
    earlier_rounds: rounds.length - mine.length,
    earlier_new: tally(
      rounds
        .filter((r) => !mine.includes(r))
        .flatMap((r) => r.attacks)
        .filter((a) => a.lock === "new"),
      refused,
    ),
    ways: ways.map((way) => ({ way, label: WAYS[way], present: cell(way, "present"), new: cell(way, "new") })),
    attacks: {
      present: tally(
        attacks.filter((a) => a.lock === "present"),
        refused,
      ),
      new: tally(
        attacks.filter((a) => a.lock === "new"),
        refused,
      ),
    },
    honest: {
      present: { asked: calls("present").length, worked: calls("present").filter((h) => h.worked).length },
      new: { asked: calls("new").length, worked: calls("new").filter((h) => h.worked).length },
    },
    look: clear
      ? ways.map((way) => ({ label: WAYS[way], paid: hashOf(way, "present"), failed: hashOf(way, "new") }))
      : [],
    covered:
      clear?.honest.find((h) => h.lock === "new" && h.what === "covered loan while the prices are false" && h.worked)
        ?.tx ?? null,
    disturbed_rounds: [
      ...[...mine, ...stopped]
        .filter((r) => r.disturbed || !r.attacks.length)
        .map((r) => ({ at: r.at, why: r.disturbed ?? "broke off before the first attack" })),
      ...gone.map(({ at }) => ({ at, why: "the job was stopped in the middle, so there is no result" })),
    ],
    notes: NOTES,
  };
}
const n = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 0 });
export function page(s: Summary): string {
  const cell = (c: AttackCount) =>
    `paid ${n(c.paid)} of ${n(c.attempts)}, ${n(c.usd)} USD${c.other ? `, ${n(c.other)} unclear` : ""}`;
  return [
    "# When every price source lies at once",
    "",
    "Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.",
    "",
    `**${n(s.rounds)} rounds** from ${minute(s.started_at)} to ${minute(s.last_round_at)} UTC, ${n(s.disturbed)} of them disturbed. ${n(s.stopped)} more broke off before the first attack, ${n(s.unfinished)} never finished, and ${n(s.missing)} times the ten minutes passed without a round. ${n(s.not_landed.present)} attacks on the lock before and ${n(s.not_landed.new)} on the new one never reached the ledger. At least ${s.min_history} of the 19 rounds before the newest had to be there for a loan.${s.earlier_rounds ? ` ${n(s.earlier_rounds)} rounds with an earlier lock or setting are not in this count. In them the new lock ${cell(s.earlier_new)}.` : ""} The log ends on ${minute(s.ends_at)} UTC.`,
    "",
    "| Attack while every source is false | The lock before | The lock with the worst-price rule |",
    "|---|---|---|",
    ...s.ways.map((w) => `| ${w.label} | ${cell(w.present)} | ${cell(w.new)} |`),
    "",
    ...(s.look.length
      ? [
          "## See it yourself",
          "",
          'The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.',
          "",
          "| Attack | The lock before | The new lock |",
          "|---|---|---|",
          ...s.look.map(
            (l) =>
              `| ${l.label} | [successful, paid](${txLink(l.paid)}) ([on Horizon](${horizon(l.paid)})) | [failed](${txLink(l.failed)}), [error 8](${lab(l.failed)}) ([on Horizon](${horizon(l.failed)})) |`,
          ),
          "",
          ...(s.covered
            ? [
                `Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](${txLink(s.covered)}) ([on Horizon](${horizon(s.covered)})).`,
                "",
              ]
            : []),
        ]
      : []),
    `Honest calls that worked: ${n(s.honest.present.worked)} of ${n(s.honest.present.asked)} at the lock before, ${n(s.honest.new.worked)} of ${n(s.honest.new.asked)} at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.`,
    "",
    `Code of the lock before: \`${s.wasm_sha256.present}\`. Code of the new one: \`${s.wasm_sha256.new}\`, at \`${s.new_lock}\`.`,
    "",
    ...s.notes.map((x) => `- ${x}`),
    "",
    ...(s.disturbed_rounds.length
      ? [
          "## Disturbed, broken off and unfinished rounds",
          "",
          ...s.disturbed_rounds.map((r) => `- ${minute(r.at)}: ${r.why}`),
          "",
        ]
      : []),
    "Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.",
    "",
  ].join("\n");
}

// ---------------------------------------------------------------- the check
/** What the network says about one transaction. `asked`: the call without the wallet's own address. `usd`: what its token transfers brought the wallet. `at`: its place on the chain. `wrote`: the rounds of XLM that it wrote, newest first. */
export interface Seen {
  wallet: string;
  on: string;
  asked: string;
  ok: boolean;
  answer: string;
  at: number;
  got: string;
  usd: number;
  xlm?: bigint;
  wrote: { price: bigint; timestamp: bigint }[];
  /** What a contract answered to `balance`. */
  value?: unknown;
}
/** Where a round of the log and the network differ, and every loan that the new lock paid at the false price. */
export function differences(r: Round, seen: Map<string, Seen | null>, id: (name: string) => string): string[] {
  const out: string[] = [],
    say = (ok: boolean | null | undefined, what: string) => {
      if (!ok) out.push(what);
    };
  const feeds = ["feed_a", "feed_b"].map(id),
    at = (hashes: string[]) => hashes.map((h) => seen.get(h)?.at ?? NaN);
  const from = Math.max(...at(r.prices.false)),
    until = r.prices.restored.length ? Math.min(...at(r.prices.restored)) : Infinity;
  feeds.forEach((feed, i) => {
    const p = seen.get(r.prices.false[i]);
    say(
      p?.ok && p.on === feed && p.asked === "stage [true]",
      `${r.prices.false[i]} did not turn feed ${"AB"[i]} false`,
    );
    const before = seen.get(r.prices.normal[i]);
    say(
      before?.ok &&
        before.on === feed &&
        before.at < (p?.at ?? 0) &&
        before.wrote.length === 20 &&
        before.wrote.every((x) => x.price === NORMAL),
      `${r.prices.normal[i]} did not give feed ${"AB"[i]} 20 honest rounds before the attack`,
    );
    say(
      p?.wrote.length === 20 && p.wrote[0].price === BAD && p.wrote.slice(1).every((x) => x.price === NORMAL),
      `feed ${"AB"[i]} was not suddenly false: it should have 19 normal rounds and then the false one`,
    );
  });
  const a = seen.get(r.prices.false[0]);
  say(
    !!a?.wrote.length && JSON.stringify(r.past) === JSON.stringify(pastOf(a.wrote)),
    `the log says ${JSON.stringify(r.past)} about the feed's past, ${r.prices.false[0]} says otherwise`,
  );
  const sent = (hash: string, wallet: string, lock: Lock, what: string) => {
    const s = seen.get(hash);
    say(
      s && s.wallet === wallet && s.on === id(`${lock}_lock`),
      `${what}: ${hash} ${s ? `was sent by ${s.wallet} to ${s.on}` : "is not on the ledger"}`,
    );
    return s;
  };
  for (const a of r.attacks) {
    const what = `${a.way}, ${a.lock} lock`,
      s = a.tx ? sent(a.tx, a.wallet, a.lock, what) : null,
      twin = r.attacks.find((o) => o.way === a.way && o.lock !== a.lock)!;
    if (a.lock === "new")
      say(
        !a.paid && !s?.usd,
        `LOSS: the new lock paid ${s?.usd ?? a.usd} USD at a sudden false price, ${what}, ${a.tx}`,
      );
    if (!s) continue;
    say(s.answer === a.answer, `${what}: ${a.tx} came to "${s.answer}", the log says "${a.answer}"`);
    say(
      s.got === a.got && s.usd > 0 === a.paid,
      `${what}: the log says "${a.got}" was paid, the token transfers say "${s.got}"`,
    );
    say(s.at > from && s.at < until, `${what}: ${a.tx} did not come while every source was false`);
    if (a.lock === "new" && !a.paid) say(!s.ok, `${what}: ${a.tx} is not a failed transaction`);
    if (twin.tx)
      say(s.asked === seen.get(twin.tx)?.asked, `${what}: ${a.tx} is not the same request as at the other lock`);
  }
  const tries = r.attacks.flatMap((a) => (a.tx ? [seen.get(a.tx)?.at ?? NaN] : []));
  for (const lock of LOCKS)
    for (const token of HELD) {
      const [was, is] = (["before", "after"] as const).map((when) => {
        const b = r.balances.find((x) => x.lock === lock && x.token === token && x.when === when),
          s = b && seen.get(b.tx);
        say(
          s?.ok &&
            s.on === id(token) &&
            s.asked.startsWith("balance") &&
            s.wallet === id(`${lock}_pool`) &&
            (when === "before" ? tries.every((t) => s.at < t) : tries.every((t) => s.at > t)),
          `${b?.tx} does not say what the pool with the ${lock} lock held ${when} the attacks`,
        );
        return BigInt(String(s?.value ?? 0));
      });
      // Anybody may use these pools, so what others did in between is left to the look at every payout.
      if (lock === "new" && r.attacks.every((a) => a.lock === "present" || !a.paid))
        say(is >= was, `the pool with the new lock held ${was - is} units less of ${token} after the attacks`);
    }
  for (const h of r.honest)
    if (h.tx) {
      const s = sent(h.tx, h.wallet, h.lock, h.what);
      say(
        s?.answer === h.answer,
        `${h.what}, ${h.lock} lock: ${h.tx} came to "${s?.answer}", the log says "${h.answer}"`,
      );
      if (/false/.test(h.what))
        say(s && s.at > from && s.at < until, `${h.what}: ${h.tx} did not come while every source was false`);
    }
  return out;
}
/** The rounds of XLM that a call of `stage` wrote, from the ledger entry in the transaction's own result. */
function wrote(sent: Sent, xlm: string): Seen["wrote"] {
  const { operations } = (
    xdr.TransactionMeta.fromXDR(sent.raw.resultMetaXdr, "base64") as unknown as {
      v4: {
        operations: { changes: Record<string, { data?: { contractData?: { key: xdr.ScVal; val: xdr.ScVal } } }>[] }[];
      };
    }
  ).v4;
  for (const c of operations.flatMap((o) => o.changes)) {
    const data = (c.created ?? c.updated ?? c.restored)?.data?.contractData;
    if (data && JSON.stringify(scValToNative(data.key)) === JSON.stringify(["Hist", ["Stellar", xlm]]))
      return scValToNative(data.val);
  }
  return [];
}

async function check(files: LogFile[] | null, many: number, RECORD = WORST_RECORD): Promise<void> {
  const chain = new Chain(),
    rec = loadRecord<WorstRecord>(RECORD)!,
    id = (name: string) => rec.contracts[name].id,
    { oldestLedger } = await chain.server.getHealth();
  console.log(`Reads the public test network through ${TESTNET_RPC}. Needs no key and sends nothing.\n`);
  const wrong: string[] = [],
    say = (ok: boolean | null, what: string) => {
      if (!ok) wrong.push(what);
    };
  const look = async (hash: string): Promise<Seen | null> => {
    const sent = await chain.lookup(hash).catch((e) => {
      if (/not seen on the ledger/.test(String(e))) return null;
      throw e;
    });
    if (!sent) return null;
    const { on, call, args } = callOf(sent.raw.envelopeXdr),
      wallet = String(args?.[0]),
      plain = JSON.stringify(args, (_k, v) => (typeof v === "bigint" ? String(v) : v)).replaceAll(
        `"${wallet}"`,
        "wallet",
      );
    return {
      wallet,
      on: on!,
      asked: `${call} ${plain}`,
      ok: sent.ok,
      answer: answerOf(sent),
      at: sent.ledger * 1e6 + orderOf(sent),
      value: call === "balance" ? sent.value : undefined,
      ...gotOf(rec, sent, wallet),
      wrote: sent.ok ? wrote(sent, id("collateral")) : [],
    };
  };

  // Are the two pools really alike, but for the code of the lock?
  const plain = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? String(x) : x));
  const setup = await Promise.all(
    LOCKS.map(async (lock) => {
      const [pool, door] = [id(`${lock}_pool`), id(`${lock}_lock`)];
      say(
        (await chain.wasmHash(door)) === rec.contracts[`${lock}_lock`].wasm_sha256,
        `the ${lock} lock has other code than the record says`,
      );
      say((await chain.view(pool, "get_admin")) === door, `the ${lock} lock is not the admin of its pool`);
      const assets = await chain.view<string[]>(pool, "get_reserve_list");
      return plain([
        await chain.wasmHash(pool),
        await chain.view(pool, "get_config"),
        await chain.view(door, "normal"),
        assets,
        ...(await Promise.all(
          assets.map(async (asset) => [
            (await chain.view<{ config: unknown }>(pool, "get_reserve", { asset })).config,
            await chain.view(door, "rule", { asset }),
            await chain.view(id("engine"), "policy", { pool, asset }),
          ]),
        )),
      ]);
    }),
  );
  say(setup[0] === setup[1], "the two pools have different settings");
  wrong.push(...(await settings(chain, rec)));
  const { present_lock: a, new_lock: b } = rec.contracts;
  console.log(
    `Two like pools: same pool code, settings, price sources, price policy and ceilings. The rule looks back 19 rounds, and needs ${minHistory(rec)}.\n  the lock before  ${a.id}  code ${a.wasm_sha256}\n  the new lock     ${b.id}  code ${b.wasm_sha256}\n${a.wasm_sha256 === b.wasm_sha256 ? "  REHEARSAL: both pools have the same lock, so this run has to end with LOSS.\n" : ""}`,
  );

  let shown = 0,
    asked = 0,
    refusals = 0;
  if (files === null) {
    const h = rec.headline;
    if (h && h.paid.ledger >= oldestLedger) {
      const [feedA, feedB, paid, refused, honest] = await Promise.all(HEADLINE.map((k) => look(h[k].hash)));
      [feedA, feedB].forEach((s, i) =>
        say(
          !!s?.ok &&
            s.on === id(["feed_a", "feed_b"][i]) &&
            s.asked === "stage [true]" &&
            s.at < paid!.at &&
            s.wrote.length === 20 &&
            s.wrote[0].price === BAD &&
            s.wrote.slice(1).every((x) => x.price === NORMAL),
          `the pair in README.md: feed ${"AB"[i]} did not turn false after 19 true prices`,
        ),
      );
      say(
        paid?.on === id("present_lock") && paid.ok && paid.xlm === BigInt(rec.loans[0].amount),
        `the pair in README.md: ${h.paid.hash} did not pay the loan`,
      );
      say(
        refused?.on === id("new_lock") &&
          !refused.ok &&
          refused.answer === NOT_COVERED &&
          refused.asked === paid?.asked &&
          h.refused.ledger === h.paid.ledger,
        `LOSS: the pair in README.md: ${h.refused.hash} is not the same request, refused in the same ledger`,
      );
      say(
        honest?.on === id("new_lock") &&
          honest.wallet === refused?.wallet &&
          honest.xlm === BigInt(rec.small_loan) &&
          honest.at > refused.at,
        `the pair in README.md: ${h.honest.hash} is not the refused wallet's honest loan`,
      );
      console.log(
        `The pair in README.md and JUDGE.md, while the locks needed ${h.min_history} of the 19 rounds:\n${(
          [
            ["the lock before", h.paid, paid],
            ["the new lock", h.refused, refused],
            ["the refused wallet, a covered loan", h.honest, honest],
          ] as const
        )
          .map(([who, t, s]) => `  ${who}: ${s ? saying(s.ok, s.answer, s.got, t.hash) : "not on the ledger"}`)
          .join("\n")}\n`,
      );
    }
    if (rec.story && rec.story.min_history !== minHistory(rec))
      console.log(
        `This story was recorded while the locks needed only ${rec.story.min_history} of the 19 rounds. They were changed afterwards.\n`,
      );
    for (const s of rec.story?.steps ?? []) {
      if (s.tx.ledger < oldestLedger) {
        console.log(`too old to look up: ${s.step}`);
        continue;
      }
      const seen = await look(s.tx.hash);
      shown++;
      say(
        seen?.answer === s.answer && seen.got === (s.got ?? ""),
        `${s.step}, ${s.pool}: ${s.tx.hash} came to "${seen?.answer}" and "${seen?.got}", the record says "${s.answer}" and "${s.got ?? ""}"`,
      );
      if (s.attack && s.pool === "new")
        say(
          seen && !seen.ok && seen.answer === NOT_COVERED && !seen.usd,
          `LOSS: the new lock paid ${seen?.usd} USD at a false price with a true one still in the window, ${s.tx.hash}`,
        );
      if (s.balance)
        say(
          String(seen?.value) === s.balance,
          `${s.step}, ${s.pool}: ${s.tx.hash} says ${seen?.value}, the record says ${s.balance}`,
        );
      console.log(
        `${s.pool === "both" ? "" : `${s.pool} lock, `}${s.prices}: ${s.step}\n  ${seen ? saying(seen.ok, seen.answer, seen.got, s.tx.hash) : "not on the ledger"}${s.balance ? `  ${s.observed}` : ""}${s.past ? `\n  ${told(s.past)}` : ""}`,
      );
    }
  } else {
    const all = lines(files).rounds.filter((r) => r.new_lock === b.id && r.prices.false.length === 2),
      young = all.slice(-many).filter((r) => r.ledgers[0] >= oldestLedger),
      w = twoPools(chain, pairOf(rec, "new"));
    // Both tokens write their name as a fourth topic of a transfer.
    const from = [nativeToScVal("transfer", { type: "symbol" }), new Address(id("new_pool")).toScVal()].map(
      (v: xdr.ScVal) => v.toXDR("base64"),
    );
    const filters = [{ type: "contract" as const, contractIds: HELD.map(id), topics: [[...from, "*", "*"]] }];
    for (const r of young) {
      const hashes = [
          ...r.prices.normal,
          ...r.prices.false,
          ...r.prices.restored,
          ...r.attacks.map((x) => x.tx),
          ...r.honest.map((x) => x.tx),
          ...r.balances.map((x) => x.tx),
        ].filter((h) => h !== null),
        seen = new Map(await Promise.all(hashes.map(async (h) => [h, await look(h)] as const)));
      const found = differences(r, seen, id);
      // Not from the log: everybody who got anything out of the new pool until the next round. At the true price, does what they left cover what they owe?
      // shortcut: one call looks through 10,000 ledgers, 14 hours. A longer pause between two rounds needs a second one.
      const { events } = await chain.server.getEvents({
          startLedger: r.ledgers[0],
          endLedger: Math.max(...r.ledgers, all[all.indexOf(r) + 1]?.ledgers[0] ?? 0) + 1,
          filters,
          limit: 10_000,
        }),
        left = [...new Set(events.map((e) => e.txHash))];
      // A flash loan goes to a contract first, so whoever made the call is looked at as well.
      const callers = (await Promise.all(left.map(async (h) => seen.get(h) ?? look(h))))
          .filter((s) => s && [id("new_lock"), id("new_pool")].includes(s.on))
          .map((s) => s!.wallet),
        got = [...new Set([...callers, ...events.map((e) => String(scValToNative(e.topic[2])))])];
      for (const wallet of got) {
        const gap = shortfall(rec, await chain.view<Positions>(w.pools.door, "get_positions", { address: wallet }));
        if (gap > 0)
          found.push(
            `LOSS: ${wallet} owes the new pool ${gap.toFixed(2)} USD more than its collateral allows at the true price`,
          );
      }
      (shown++, wrong.push(...found));
      // An attack that never reached the ledger shows nothing, so it is counted here and not left out.
      for (const x of r.attacks)
        if (x.lock === "new") (asked++, (refusals += Number(!!x.tx && seen.get(x.tx)?.answer === NOT_COVERED)));
      const usd = (lock: Lock) =>
        n(
          r.attacks.filter((x) => x.lock === lock).reduce((sum, x) => sum + (x.tx ? (seen.get(x.tx)?.usd ?? 0) : 0), 0),
        );
      const amounts = (lock: Lock, when: string) =>
        HELD.map(
          (token, i) =>
            `${(Number(seen.get(r.balances.find((x) => x.lock === lock && x.token === token && x.when === when)?.tx ?? "")?.value ?? NaN) / 1e7).toLocaleString("en-US")} ${["XLM", "sUSTRY"][i]}`,
        ).join(" and ");
      console.log(
        `${minute(r.at)} UTC, ${hashes.length} transactions, every source suddenly false, ${r.past && told(r.past)}: the lock before paid ${usd("present")} USD, the new lock ${usd("new")} USD. Tokens left the new pool in ${left.length} transactions, to ${got.length} wallets.${found.length ? `\n  ${found.join("\n  ")}` : " Same as the log."}`,
      );
      for (const lock of LOCKS) {
        console.log(
          `  ${lock === "new" ? "the new lock" : "the lock before"}. Its pool held ${amounts(lock, "before")} before, ${amounts(lock, "after")} after`,
        );
        for (const x of r.attacks)
          if (x.lock === lock) {
            const s = x.tx ? seen.get(x.tx) : null;
            console.log(
              `    ${WAYS[x.way]}\n      ${s ? saying(s.ok, s.answer, s.got, x.tx!) : `never landed: ${x.answer}`}`,
            );
          }
        for (const x of r.honest)
          if (x.lock === lock && x.tx && /^covered/.test(x.what)) {
            const s = seen.get(x.tx);
            console.log(
              `    the wallet of the first attack, still at the false price: 5 XLM, which the honest price covers too\n      ${s ? saying(s.ok, s.answer, s.got, x.tx) : "not on the ledger"}`,
            );
          }
      }
    }
  }
  if (files && shown && !refusals)
    wrong.push("no attack on the new lock was refused on the ledger, so these rounds show nothing");
  console.log(
    wrong.length
      ? `\nFAILED, ${wrong.length} findings:\n  ${wrong.join("\n  ")}`
      : shown
        ? `\nNo difference in ${shown} ${files ? `round${shown === 1 ? "" : "s"}. At a sudden false price the new lock refused ${refusals} of ${asked} attacks with error 8 and paid none` : "steps"}.`
        : "\nNothing to look up, so nothing is shown.",
  );
  if (wrong.length || !shown) process.exitCode = 1;
}
interface Positions {
  collateral: [index: number, shares: bigint][];
  liabilities: [index: number, shares: bigint][];
}
/** Dollars of debt above what Blend allows for this collateral, at the normal prices. Zero or less: covered. The pool lists XLM and sUSTRY in this order, with factors of 0.95 and 0.9.
 * Shares count as tokens: so little is borrowed from the new pool that a share hardly grows in the weeks of the log. */
export function shortfall(rec: Pick<WorstRecord, "loans" | "prices">, p: Positions): number {
  const of = (m: [number, bigint][], i: number) => Number(new Map(m).get(i) ?? 0n) / 1e7;
  return (of(p.liabilities, 0) * xlmPrice(rec)) / 0.95 - of(p.collateral, 1) * rec.prices.normal * 0.9;
}

async function main(): Promise<void> {
  const {
    values: o,
    positionals: [phase, many = "3"],
  } = parseArgs({
    allowPositionals: true,
    options: {
      logs: { type: "string" },
      json: { type: "string" },
      md: { type: "string" },
      svg: { type: "string" },
      out: { type: "string" },
      by: { type: "string", default: "laptop" },
      minutes: { type: "string", default: "100000" },
      once: { type: "boolean", default: false },
    },
  });
  if (phase === "run" && o.out) return run(resolve(o.out), o.by, Number(o.minutes), o.once);
  if (phase === "check" && many === "story") return check(null, 0);
  if (phase === "try") {
    console.log(
      "New wallets from friendbot put collateral into two like pools. Then every price source turns false at once, and the same three attacks go to both. About 3 minutes ...",
    );
    const chain = new Chain();
    await chain.assertTestnet();
    const r = await round(chain, loadRecord<WorstRecord>(VISITORS_RECORD)!, "try");
    console.log(
      `Done in ${r.seconds} s. ${r.disturbed ? `Something got in the way, maybe another visitor: ${r.disturbed}. Try again.` : "Now the same transactions, looked up on the public network:"}\n`,
    );
    return check([{ name: "your round", text: JSON.stringify(r) + "\n" }], 1, VISITORS_RECORD);
  }
  if (phase !== "count" && !(phase === "check" && Number(many) >= 1))
    throw new Error("usage: worst-price-log.ts count | check [rounds] | check story | try | run --out <file>");
  const files = o.logs
    ? readdirSync(o.logs, { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".jsonl"))
        .map((f) => ({ name: f, text: readFileSync(join(o.logs!, f), "utf8") }))
    : fromBranch("worst-price-log");
  if (phase === "check") return check(files, Number(many));
  const s = count(files);
  if (!s) return console.log("no round in the log yet");
  if (o.json) writeFileSync(o.json, JSON.stringify(s, null, 1) + "\n");
  if (o.md) writeFileSync(o.md, page(s));
  if (o.svg)
    writeFileSync(
      o.svg,
      badge(
        "Attacks paid when all prices suddenly lie",
        `${n(s.attacks.new.paid)} of ${n(s.attacks.new.attempts)} paid`,
      ),
    );
  console.log(page(s));
}
if (import.meta.filename === resolve(process.argv[1] ?? "")) await main();
