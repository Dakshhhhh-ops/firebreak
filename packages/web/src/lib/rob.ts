// A visitor's attack on two pools: both price sources lie at once. Real testnet transactions, signed with keys made in this page.
import { xdr } from "@stellar/stellar-sdk";
import { addr, blendRequests, buy, dryRunLike, exists, fund, ledgerTime, movedTo, Refused, simulate, stellarAsset, submit, throwawayKey } from "./chain";
import { answerOf, type Lock, type Pair, type Verdict, verdict } from "./door";

/** `hash` is null if the answer was no before anything was sent. `got`: XLM that came out of the pool, read from the transaction. */
export interface Loan { hash: string | null; verdict: Verdict; got: number }
type Both<T> = Partial<Record<Lock, T>>;
/** What is happening now, and what has happened so far. */
export interface Run {
  stage: "money" | "turn" | "jump" | "loans" | "back" | "honest" | "over";
  /** The transactions that wrote the false price into both sources, and those that set it back for the next visitor. */
  jump?: string[]; back?: string[];
  loans?: Both<Loan>; honest?: Both<Loan>;
  /** XLM in each pool before the lie and after the loans. */
  before?: Both<number>; after?: Both<number>;
  /** Why the run proves nothing, in plain words. */
  trouble?: string;
}

const LOCKS = ["present", "new"] as const, FEEDS = ["feed_a", "feed_b"] as const;
/** One key for each source and each pool, so that everything lands in the same moment. */
export const KEYS = ["visitor", "second"];
/** XLM that a third key lends to the pool that pays, after each run. So the next visitors find something in it. */
const REFILL = 1_000n;
/** Seconds. A run leaves the false price in the sources for about 15. An older one was left behind, and the next run sets it right. */
const TURN = 40;
/** Milliseconds of waiting for a turn. After that the visitor is told. */
const PATIENCE = 150_000;
/** How often a loan is asked for again after another visitor changed a price in the middle of it. */
const TRIES = 6;
/** The answers to a request that met other prices than the ones it was made for. `failed`: the price changed between the dry run and the ledger. */
const MOVED = ["contract #1205", "Refused: Abnormal", "failed"];
class Moved extends Error {}
const REASON: Record<string, string> = {
  failed: "the request failed on its way, probably because another visitor had changed the price",
  "contract #1205": "the price was normal again by then, so the security was worth too little. Another visitor had set it back",
  "contract #2": "only so much may leave this pool in an hour, and other visitors have used that up. It can take up to two hours until it lends again",
  "contract #10": "your key has no fake money left. Load this page again to get a new one",
  "contract #13": "the token that is left as security could not be bought",
  "Refused: Abnormal": "another visitor had just changed one of the two prices",
  "Refused: NoRule": "the pool's owners have set no rule for this token",
  "Refused: CannotJudge": "the price was missing or too old",
  "Refused: NoSecondSource": "the second price source had no fresh price",
  "Refused: PoolPriceDiffers": "the pool read another price than the one that was checked",
  "Refused: EngineFailed": "the part that judges prices didn't answer",
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Two things at the same time. Gives up only when both are over, because a key can't send a second transaction before its first has landed. */
async function both<T>(job: (i: 0 | 1) => Promise<T>): Promise<[T, T]> {
  const jobs = [job(0), job(1)] as [Promise<T>, Promise<T>];
  await Promise.allSettled(jobs);
  return Promise.all(jobs);
}

/** Makes both price sources lie, asks both pools for the same loan, sets the prices back and borrows honestly from both. Never throws: what went wrong is in `trouble`. */
export async function rob(d: Pair, show: (news: Partial<Run>) => void): Promise<void> {
  const c = (n: keyof Pair["contracts"]) => d.contracts[n].id;
  const start = Date.now();
  /** `jumped`: when our false prices were written, in ledger time. */
  let who: string[] = [], jumped: number[] | null = null, stuck = false;
  const trouble = (e: unknown) => {
    const text = (e as Error)?.message ?? String(e);
    stuck = true;
    show({ trouble: /fetch|network error|timeout|status code/i.test(text) ? "The test network can't be reached right now." : text });
  };

  const held = async (token: "token_xlm" | "collateral", address: string) => Number((await simulate<bigint>(c(token), "balance", [addr(address)])).value) / 1e7;
  /** Gets a new key its fake money. */
  const money = async (key: string) => {
    if (await exists(key)) return;
    await fund(key);
    // The node we ask can be a ledger behind the faucet.
    for (let i = 0; i < 10 && !(await exists(key)); i++) await sleep(1000);
  };
  /** Gets it the token to leave as security, enough for several runs. */
  const security = async (key: string) => {
    if (await held("collateral", key).catch(() => 0) < 2 * Number(d.collateral) / 1e7) await buy(key, d.asset, "20");
  };
  const refill = async () => {
    const lender = await throwawayKey("lender");
    await money(lender);
    await submit(lender, c("present_pool"), "submit", blendRequests(lender, [{ address: c("token_xlm"), amount: REFILL * 10_000_000n, request_type: 0 }]), () => {});
  };
  const stage = async (i: 0 | 1, bad: boolean) => {
    const r = await submit(who[i], c(FEEDS[i]), "stage", [xdr.ScVal.scvBool(bad)], () => {});
    if (!r.ok) throw new Error("The test price could not be written.");
    return r.hash;
  };
  const newest = async (i: 0 | 1) => {
    const [{ value: p }, now] = await Promise.all([simulate<{ price: bigint; timestamp: bigint } | null>(c(FEEDS[i]), "lastprice", [stellarAsset(c("collateral"))]), ledgerTime()]);
    // The test feeds have 14 decimals.
    return { normal: Number(p?.price) / 1e14 === d.prices.normal, age: now - Number(p?.timestamp), at: Number(p?.timestamp) };
  };
  const inPools = async () => {
    const [present, fresh] = await both((i) => held("token_xlm", c(`${LOCKS[i]}_pool`)));
    return { present, new: fresh };
  };

  const borrow = async (lock: Lock, key: string, amount: string, tell: (l: Loan) => void) => {
    const honest = amount === d.small_loan, to = c(`${lock}_lock`);
    const args = (n: string) => blendRequests(key, [{ address: c("collateral"), amount: BigInt(d.collateral), request_type: 2 }, { address: c("token_xlm"), amount: BigInt(n), request_type: 4 }]);
    // The new lock fails the whole call, and then the network's own dry run gives nothing to send. A tiny loan goes through at either price.
    const like = async () => honest || lock === "present" ? undefined : dryRunLike(key, to, "submit", args(amount), 3, args("1000")[3]);
    const r = await like().then((sim) => submit(key, to, "submit", args(amount), () => {}, sim)).catch((e) => {
      if (e instanceof Refused) return { hash: null, ok: false, code: e.code, events: [] };
      throw e;
    });
    const got = Number(movedTo(key, c("token_xlm"), r.events)) / 1e7, answer = answerOf(r), loan = { hash: r.hash, verdict: verdict(answer, got), got };
    const expected = honest || lock === "present" ? loan.verdict === "lent" : loan.verdict !== "unclear", moved = !expected && MOVED.includes(answer);
    if (!moved) tell(loan);
    if (!expected) throw new (moved ? Moved : Error)(`${honest ? "Your honest loan was not paid" : `The pool with the ${lock === "new" ? "new" : "old"} lock did not lend, but not because of the false price`}: ${REASON[answer] ?? `it answered "${answer}"`}.`);
  };
  /** Asks both pools in the same moment. Everybody shares them: a loan that met another visitor's price is asked for again, after `ready`. */
  const ask = async (what: "loans" | "honest", ready: (first: boolean) => Promise<void>) => {
    const done: Both<Loan> = {};
    for (let i = 1; ; i++) {
      await ready(i === 1);
      show({ stage: what });
      const asked = await Promise.allSettled(LOCKS.map(async (lock, n) => {
        // The honest loans go the other way round: the key that got the big one owes too much for another.
        if (!done[lock]) await borrow(lock, who[what === "loans" ? n : 1 - n], what === "loans" ? d.loans[0].amount : d.small_loan, (loan) => { done[lock] = loan; show({ [what]: { ...done } }); });
      }));
      const failed = asked.flatMap((r) => (r.status === "rejected" ? [r.reason] : []));
      if (!failed.length) return;
      const why = failed.find((e) => !(e instanceof Moved)) ?? (i === TRIES ? failed[0] : null);
      if (why) throw why;
    }
  };
  /** Waits while another visitor's false price is there. One that was left behind is written over. */
  const turn = async () => {
    for (let p = await both(newest); !p.every((x) => x.normal); p = await both(newest)) {
      if (p.some((x) => !x.normal && x.age < TURN)) {
        if (Date.now() > start + PATIENCE) throw new Error("Many visitors are using these two pools right now.");
        show({ stage: "turn" });
        await sleep(3000);
      } else await both((i) => stage(i, false));
    }
  };
  const jump = async () => {
    show({ stage: "jump" });
    jumped = [Infinity, Infinity];
    show({ jump: await both((i) => stage(i, true)) });
    jumped = (await both(newest)).map((p) => p.at);
  };

  try {
    show({ stage: "money" });
    who = await Promise.all(KEYS.map((role) => throwawayKey(role)));
    // Together, so an unreachable network shows at once.
    await Promise.all([both(newest), both((i) => money(who[i]).then(() => security(who[i])))]);
    await turn();
    show({ before: await inPools() });
    await ask("loans", jump);
    show({ after: await inPools() });
    refill().catch(() => {});
  } catch (e) { trouble(e); }
  if (jumped) {
    const ours = jumped as number[];
    show({ stage: "back" });
    // Whoever made a price jump last sets it back: the others may still need it. If this fails, the next run waits a moment and does it first.
    const back = await both(async (i) => {
      const p = await newest(i).catch(() => null);
      return p && p.at > ours[i] ? null : stage(i, false).catch(() => null);
    });
    if (back.some(Boolean)) show({ back: back.filter((h) => h !== null) });
  }
  if (!stuck) await ask("honest", async (first) => { if (!first) await turn(); }).catch(trouble);
  show({ stage: "over" });
}
