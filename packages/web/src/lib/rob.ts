// A visitor's attack on two pools, with the lie of their choice. Real testnet transactions, signed with keys made in this page.
import { xdr } from "@stellar/stellar-sdk";
import {
  addr,
  blendRequests,
  buy,
  dryRunLike,
  exists,
  fund,
  ledgerTime,
  movedTo,
  simulate,
  stellarAsset,
  submit,
  throwawayKey,
} from "./chain";
import { hex, sleep } from "./helpers";
import { inside, type Inside } from "./inside";
import { know, kindOf, Refused } from "./errors";
import { answerOf, type Lock, NOT_COVERED, type Pair, sides, type Verdict, verdict } from "./door";

/** Which prices are false: the newest one of one source, the newest one of both, or every price of both that the locks can look back at. The last needs its own two pools, whose sources never tell the truth. */
export type Lie = "one" | "all" | "always";
/** `hash` is null if the answer was no before anything was sent. `got`: XLM that came out of the pool, read from the transaction. */
export interface Loan {
  hash: string | null;
  verdict: Verdict;
  got: number;
  /** What the network answered, word for word from `answerOf`: "Done", "Refused: <reason>", "contract #<n>" for a failed transaction (or one the dry run stopped), or "failed". */
  answer?: string;
  /** The steps of the big loan at our lock. Null if the server left them out. */ inside?: Inside | null;
}
type Both<T> = Partial<Record<Lock, T>>;
/** What is happening now, and what has happened so far. */
export interface Run {
  stage: "money" | "turn" | "jump" | "loans" | "fill" | "back" | "honest" | "over";
  /** The transactions that wrote the false price into both sources, and those that set it back for the next visitor. */
  jump?: string[];
  back?: string[];
  loans?: Both<Loan>;
  honest?: Both<Loan>;
  /** The throwaway key that asked each pool for the big loan. */
  keys?: Both<string>;
  /** XLM in each pool before the lie and after the loans. */
  before?: Both<number>;
  after?: Both<number>;
  /** The faucet takes longer than usual. */
  slow?: boolean;
  /** Other visitors kept changing the price, so the honest loan did not run at both pools. What the thief got still counts. */
  skipped?: boolean;
  /** Why the pools that paid did not get their money back. The visitor's result stands. */
  unfilled?: string;
  /** Why the run proves nothing, in plain words. */
  trouble?: string;
}

const LOCKS = ["present", "new"] as const,
  FEEDS = ["feed_a", "feed_b"] as const;
/** One key for each source and each pool, so that everything lands in the same moment. */
export const KEYS = ["visitor", "second"];
/** XLM that a third key lends to the pool that pays, after each run. So the next visitors find something in it. */
const REFILL = 1_000n;
/** XLM that the refills of this page have used. */
let refilled = 0n;
/** XLM that one key lends at most: at once to a pool that somebody has emptied, or in refills. The faucet gives it 10,000. */
const FILL = 9_000n;
/** Seconds. A run leaves the false price in the sources for about 15. An older one was left behind, and the next run sets it right. */
const TURN = 40;
/** Milliseconds after which a run is over, whatever is still on its way. */
const LIMIT = 150_000;
/** Milliseconds that the false prices, the loans and setting the prices back need at the end of a run. Nobody starts them later. */
const ROOM = 40_000;
/** The same for the honest loan. By then the visitor has the result they came for. */
const HONEST = 20_000;
/** How often a loan is asked for again after another visitor changed a price in the middle of it. */
const TRIES = 6;
/** The answers to a request that met other prices than the ones it was made for. `failed`: the price changed between the dry run and the ledger. */
const ABNORMAL = "Refused: Abnormal",
  MOVED = ["contract #1205", "failed"];
class Moved extends Error {}
class Skipped extends Error {}
/** The run is over already. */
class Late extends Error {}
/** Blend's answer if a loan would leave too little in the pool. */
const EMPTY = "contract #1207";
class Empty extends Error {
  constructor(
    readonly lock: Lock,
    text: string,
  ) {
    super(text);
  }
}
/** An error number counts only together with the contract that it came from. */
const REASON: Record<string, string> = {
  failed: "the request failed on its way, probably because another visitor had changed the price",
  "pool #1205":
    "the price was normal again by then, so the security was worth too little. Another visitor had set it back",
  "lock #2":
    "only so much may leave this pool in an hour, and other visitors have used that up. It can take up to two hours until it lends again",
  "lock #8": "another visitor had made the second source lie too",
  "token #10": "your key has no fake money left. Load this page again to get a new one",
  "pool #1207": "somebody has emptied this pool, and filling it again was not enough",
  "token #13": "the token that is left as security could not be bought",
  "Refused: Abnormal": "another visitor had just changed one of the two prices",
  "Refused: NoRule": "the pool's owners have set no rule for this token",
  "Refused: CannotJudge": "the price was missing or too old",
  "Refused: NoSecondSource": "the second price source had no fresh price",
  "Refused: PoolPriceDiffers": "the pool read another price than the one that was checked",
  "Refused: EngineFailed": "the part that judges prices didn't answer",
};
/** Goes into the memo of both keys' purchases. So the public count of thefts can put the two loans of one visit together, and leave out ours. It is random and says nothing about the visitor. */
export const markOf = (ours: boolean, bytes: Uint8Array) => `rob ${ours ? "us " : ""}${hex(bytes)}`;
/** Ours: an automated browser, or one that has once opened the site with "?us" in the address. */
export function isOurs(automated: boolean, search: string, store: Pick<Storage, "getItem" | "setItem"> | undefined) {
  const asked = new URLSearchParams(search).has("us");
  try {
    if (asked) store?.setItem("firebreak.us", "1");
    return automated || asked || store?.getItem("firebreak.us") === "1";
  } catch {
    return automated || asked;
  }
}
const storage = () => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};
const MARK = markOf(
  isOurs(globalThis.navigator?.webdriver === true, globalThis.location?.search ?? "", storage()),
  crypto.getRandomValues(new Uint8Array(5)),
);
/** The visitor's keys, kept for this tab, so the wall of thieves can mark their rows "you" also after a reload. */
const YOURS = "firebreak.keys";
export function yours(store: Pick<Storage, "getItem"> | undefined = session()): string[] {
  try {
    return JSON.parse(store?.getItem(YOURS) ?? "[]") as string[];
  } catch {
    return [];
  }
}
export function remember(keys: string[], store: Pick<Storage, "getItem" | "setItem"> | undefined = session()) {
  try {
    store?.setItem(YOURS, JSON.stringify([...new Set([...yours(store), ...keys])]));
  } catch {
    // shortcut: no storage (private mode), so no "you" mark after a reload; the receipt still shows the keys.
  }
}
const session = () => {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
};
/** Two things at the same time. Gives up only when both are over, because a key can't send a second transaction before its first has landed. */
async function both<T>(job: (i: 0 | 1) => Promise<T>): Promise<[T, T]> {
  const jobs = [job(0), job(1)] as [Promise<T>, Promise<T>];
  await Promise.allSettled(jobs);
  return Promise.all(jobs);
}

/** Milliseconds that the faucet gets for each of two tries, and after which the visitor hears that it is slow. */
const FAUCET = 10_000,
  SLOW = 8_000;
/** Gets a new key its fake money. Whoever asks while that is under way waits for the same faucet. */
const coming = new Map<string, Promise<void>>();
export function money(key: string): Promise<void> {
  const get = async () => {
    if (await exists(key)) return;
    // A faucet that never answers may still have made the account, so we look before we ask again.
    await fund(key, FAUCET)
      .catch(async () => (await exists(key)) || fund(key, FAUCET))
      .catch(async (e) => {
        if (!(await exists(key))) throw e;
      });
    // The node we ask can be a ledger behind the faucet.
    for (let i = 0; i < 10 && !(await exists(key)); i++) await sleep(1000);
  };
  if (!coming.has(key))
    coming.set(
      key,
      get().finally(() => coming.delete(key)),
    );
  return coming.get(key)!;
}
/** Asks the faucet while the visitor still chooses. Once: if it fails, the run asks again and says why. */
let early = false;
export function moneyEarly() {
  if (early) return;
  early = true;
  for (const role of roles())
    throwawayKey(role)
      .then(money)
      .catch(() => {});
}
/** Gets a key that has its money the token to leave as security, enough for several runs. Whoever asks while that is under way waits for the same purchase, because a key sends one transaction at a time. */
const securing = new Map<string, Promise<void>>();
function secure(d: Pair, key: string): Promise<void> {
  const get = async () => {
    const held = await simulate<bigint>(d.contracts.collateral.id, "balance", [addr(key)]).then(
      (r) => Number(r.value) / 1e7,
      () => 0,
    );
    if (held < (2 * Number(d.collateral)) / 1e7) await buy(key, d.asset, "20", MARK);
  };
  if (!securing.has(key))
    securing.set(
      key,
      get().finally(() => securing.delete(key)),
    );
  return securing.get(key)!;
}
/** Makes the keys of `team` ready while the page opens: faucet and purchase, two ledgers that the press then doesn't wait for. A key that never asks for a loan is no attempt in the public count. If this fails, the run asks again and says why. */
export function prepare(d: Pair, team = "") {
  for (const role of roles(team))
    throwawayKey(role)
      .then(async (key) => {
        await money(key);
        await secure(d, key);
      })
      .catch(() => {});
}

/** What the record says, if it fits what came out of the pool. */
function stepsOf(d: Pair, events: xdr.DiagnosticEvent[], got: number): Inside | null {
  try {
    const { new_lock: lock, new_pool: pool, collateral, token_xlm: token } = d.contracts,
      s = inside(events, { lock: lock.id, pool: pool.id, collateral: collateral.id, token: token.id });
    return s && (s.end === "paid") === got > 0 ? s : null;
  } catch {
    return null;
  }
}

/** How many runs ended with something still on its way. The next run takes new keys, because a key can't send a second transaction before its first has landed. */
let spoiled = 0;
/** `team`: a prefix for keys of a run that goes at the same time as another one. */
const roles = (team = "") => KEYS.map((role) => team + (spoiled ? `${role} ${spoiled}` : role));

/** One run, over after `limit` milliseconds at the latest. An answer that has not come by then counts neither as refused nor as paid. Never throws: what went wrong is in `trouble`. */
export async function rob(
  d: Pair,
  lie: Lie,
  show: (news: Partial<Run>) => void,
  limit = LIMIT,
  team = "",
): Promise<void> {
  let run: Partial<Run> = {},
    over = false;
  const tell = (news: Partial<Run>) => {
    if (over) return;
    run = { ...run, ...news };
    show(news);
  };
  const end = (news: Partial<Run> = {}) => {
    tell({ ...news, stage: "over" });
    over = true;
  };
  await new Promise<void>((done) => {
    const clock = setTimeout(() => {
      const clear = run.loans?.present && run.loans.new;
      end({
        trouble:
          run.trouble ??
          (clear
            ? "Stellar's test network took too long with the rest, so we stopped waiting."
            : `After ${limit / 1000} seconds we stopped waiting for Stellar's test network. What it has not answered stays unclear, and counts neither as refused nor as paid.`),
      });
      spoiled++;
      done();
    }, limit);
    void attempt(d, lie, tell, () => over, Date.now() + limit, team).finally(() => {
      clearTimeout(clock);
      end();
      done();
    });
  });
}

/** Writes the false prices, asks both pools for the same loan, sets the prices back and borrows honestly from both. Once it is `late` it only sets the prices back. */
async function attempt(
  d: Pair,
  lie: Lie,
  show: (news: Partial<Run>) => void,
  late: () => boolean,
  until: number,
  team: string,
): Promise<void> {
  const c = (n: Exclude<keyof Pair["contracts"], "open_pool">) => d.contracts[n].id;
  const at = sides(d),
    open = !!d.contracts.open_pool;
  /** `jumped`: when our false prices were written, in ledger time. */
  let who: string[] = [],
    jumped: number[] | null = null,
    begun = false,
    stuck = false;
  know("token", c("token_xlm"), c("collateral"));
  know("pool", at.present.pool, at.new.pool);
  know("lock", c("present_lock"), c("new_lock"));
  const trouble = (e: unknown) => {
    const text = (e as Error)?.message ?? String(e);
    stuck = true;
    if (begun && !late()) spoiled++;
    show({
      trouble: /fetch|load failed|network error|timeout|status code/i.test(text)
        ? begun
          ? "Stellar's test network stopped answering in the middle of your attack. What you had already sent may still go through, but we can't see it. That has nothing to do with our lock."
          : "Stellar's test network doesn't answer right now. That has nothing to do with our lock."
        : text,
    });
  };

  const held = async (token: "token_xlm" | "collateral", address: string) =>
    Number((await simulate<bigint>(c(token), "balance", [addr(address)])).value) / 1e7;
  const funded = async () => {
    const slow = setTimeout(() => show({ slow: true }), SLOW);
    await both((i) => money(who[i])).finally(() => {
      clearTimeout(slow);
      show({ slow: false });
    });
  };
  const lend = async (lender: string, lock: Lock, amount: bigint) => {
    await money(lender);
    if (
      !(
        await submit(
          lender,
          at[lock].pool,
          "submit",
          blendRequests(lender, [{ address: c("token_xlm"), amount: amount * 10_000_000n, request_type: 0 }]),
          () => {},
        )
      ).ok
    )
      throw new Error("A pool is empty, and it could not be filled again.");
  };
  const refill = async (locks: Lock[]) => {
    for (const lock of locks) {
      // The next key takes over before this one is empty.
      const key = `lender ${refilled / FILL}`;
      refilled += REFILL;
      await lend(await throwawayKey(key), lock, REFILL);
    }
  };
  const stage = async (i: 0 | 1, bad: boolean) => {
    const r = await submit(who[i], c(FEEDS[i]), "stage", [xdr.ScVal.scvBool(bad)], () => {});
    if (!r.ok) throw new Error("The test price could not be written.");
    return r.hash;
  };
  const newest = async (i: 0 | 1) => {
    const [{ value: p }, now] = await Promise.all([
      simulate<{ price: bigint; timestamp: bigint } | null>(c(FEEDS[i]), "lastprice", [stellarAsset(c("collateral"))]),
      ledgerTime(),
    ]);
    // The test feeds have 14 decimals.
    return {
      normal: Number(p?.price) / 1e14 === d.prices.normal,
      age: now - Number(p?.timestamp),
      at: Number(p?.timestamp),
    };
  };
  const inPools = async () => {
    const [present, fresh] = await both((i) => held("token_xlm", at[LOCKS[i]].pool));
    return { present, new: fresh };
  };

  const borrow = async (lock: Lock, key: string, amount: string, last: boolean, tell: (l: Loan) => void) => {
    const honest = amount === d.small_loan,
      to = at[lock].ask;
    const args = (n: string) =>
      blendRequests(key, [
        { address: c("collateral"), amount: BigInt(d.collateral), request_type: 2 },
        { address: c("token_xlm"), amount: BigInt(n), request_type: 4 },
      ]);
    // If both sources jump, the new lock fails the whole call, and then the network's own dry run gives nothing to send. A tiny loan goes through at either price.
    const like = async () =>
      honest || lock === "present" || lie !== "all"
        ? undefined
        : dryRunLike(key, to, "submit", args(amount), 3, args("1000")[3]);
    const r = await like()
      .then((sim) => submit(key, to, "submit", args(amount), () => {}, sim))
      .catch((e) => {
        if (e instanceof Refused) return { hash: null, ok: false, code: e.code, by: e.by, events: [], inner: [] };
        throw e;
      });
    const got = Number(movedTo(key, c("token_xlm"), r.events)) / 1e7,
      answer = answerOf(r),
      loan: Loan = {
        hash: r.hash,
        verdict: verdict(answer, got),
        got,
        answer,
        ...(!honest && lock === "new" && r.hash && { inside: stepsOf(d, r.inner, got) }),
      };
    const lent = loan.verdict === "lent";
    // Each lie has its own answer. Another one means that somebody else changed a price as well. But a lock that pays at one lying source every time has failed, and that is shown.
    const expected =
      honest || (lock === "present" && (open || lie === "all"))
        ? lent
        : lie === "one"
          ? answer === ABNORMAL || (last && lent)
          : lie === "all"
            ? answer === NOT_COVERED || lent
            : loan.verdict !== "unclear";
    const moved = !expected && (MOVED.includes(answer) || loan.verdict !== "unclear");
    const empty = answer === EMPTY;
    if (!moved && !empty) tell(loan);
    const reason =
      r.code === null
        ? (REASON[answer] ?? `it answered "${answer}"`)
        : (REASON[`${kindOf(r.by)} #${r.code}`] ?? new Refused(r.code, r.by).message.replace(/\.$/, ""));
    const why = `${honest ? "Your honest loan was not paid" : `The ${at[lock].name[0].toLowerCase()}${at[lock].name.slice(1)} did not lend, but not because of the false price`}: ${reason}.`;
    if (!expected) throw empty ? new Empty(lock, why) : new (moved ? Moved : Error)(why);
  };
  /** Pools that this run has filled. Once each: whoever empties them again and again must not hold it for ever. */
  const filled = new Set<Lock>();
  /** The pools that paid the big loan. */
  let paid: Lock[] = [];
  /** Asks both pools in the same moment. Everybody shares them: a loan that met another visitor's price is asked for again, after `ready`. */
  const ask = async (what: "loans" | "honest", ready: (first: boolean) => Promise<void>) => {
    const done: Both<Loan> = {};
    for (let i = 1; ; i++) {
      await ready(i === 1);
      show({ stage: what });
      const last = i === TRIES || Date.now() > until - ROOM;
      const asked = await Promise.allSettled(
        LOCKS.map(async (lock, n) => {
          // The honest loans go the other way round: the key that got the big one owes too much for another.
          if (!done[lock])
            await borrow(
              lock,
              who[what === "loans" ? n : 1 - n],
              what === "loans" ? d.loans[0].amount : d.small_loan,
              last,
              (loan) => {
                done[lock] = loan;
                show({ [what]: { ...done } });
              },
            );
        }),
      );
      const failed = asked.flatMap((r) => (r.status === "rejected" ? [r.reason] : []));
      if (!failed.length) {
        if (what === "loans") paid = LOCKS.filter((l) => done[l]?.got);
        return;
      }
      const why =
        failed.find((e) => !(e instanceof Moved || (e instanceof Empty && !filled.has(e.lock)))) ??
        (last ? failed[0] : null);
      if (why) throw why;
      const empty = failed.flatMap((e) => (e instanceof Empty ? [e.lock] : []));
      if (empty.length) {
        show({ stage: "fill" });
        await Promise.all(
          empty.map(async (lock) => {
            filled.add(lock);
            await lend(await throwawayKey(`filler ${lock} ${Date.now()}`), lock, FILL);
          }),
        );
      }
    }
  };
  /** Waits while another visitor's false price is there. One that was left behind is written over. */
  const turn = async (honest?: number) => {
    if (lie === "always") return;
    if (late()) throw new Late();
    for (let p = await both(newest); !late() && !p.every((x) => x.normal); p = await both(newest)) {
      if (p.some((x) => !x.normal && x.age < TURN)) {
        if (honest && Date.now() > honest) throw new Skipped();
        if (!honest && Date.now() > until - ROOM) throw new Error("Many visitors are using these two pools right now.");
        show({ stage: "turn" });
        await sleep(3000);
      } else await both((i) => stage(i, false));
    }
  };
  const jump = async () => {
    if (late()) throw new Late();
    show({ stage: "jump" });
    begun = true;
    // Sources that never tell the truth have nothing to set back.
    if (lie !== "always") jumped = [Infinity, Infinity];
    show({ jump: await both((i) => stage(i, lie !== "one" || i === 0)) });
    if (jumped) jumped = (await both(newest)).map((p) => p.at);
  };

  try {
    show({ stage: "money" });
    who = await Promise.all(roles(team).map((role) => throwawayKey(role)));
    show({ keys: { present: who[0], new: who[1] } });
    remember(who);
    // Together, so an unreachable network shows at once.
    await Promise.all([both(newest), funded().then(() => both((i) => secure(d, who[i])))]);
    await turn();
    show({ before: await inPools() });
    await ask("loans", jump);
    show({ after: await inPools() });
    refill(paid).catch((e) => {
      const why = (e as Error)?.message ?? String(e);
      console.warn("The pools were not refilled.", why);
      show({ unfilled: why });
    });
  } catch (e) {
    trouble(e);
  }
  if (jumped) {
    const ours = jumped as number[];
    show({ stage: "back" });
    // Whoever made a price jump last sets it back: the others may still need it. If this fails, the next run waits a moment and does it first.
    const back = await both(async (i) => {
      const p = await newest(i).catch(() => null);
      // A network that is gone would let the visitor wait three times as long for nothing.
      return (!p && stuck) || (p && p.at > ours[i]) ? null : stage(i, false).catch(() => null);
    });
    if (back.some(Boolean)) show({ back: back.filter((h) => h !== null) });
  }
  const patience = Date.now() + HONEST;
  if (!stuck && !late())
    await ask("honest", async (first) => {
      if (!first) await turn(patience);
    }).catch((e) => (e instanceof Skipped ? show({ skipped: true }) : trouble(e)));
}

/** One of the five bad calls of the button "Five bad calls at the lock". `hash`: the transaction, null if none got onto the ledger. */
export interface Shot {
  hash: string | null;
  refused: boolean;
  answer: string;
}
export type ShotName = "one" | "all" | "owner" | "pull";
/** The calls that this page can really make against the deployed lock, in this order. A stale price is left out: see `Five` on the page. */
export const SHOTS: ShotName[] = ["one", "all", "owner", "pull"];
/** The share of the collateral that the last call tries to take out again, while one source shows the false price. */
const PULL = 9n;

/**
 * Makes a throwaway key with the faucet and fires the bad calls at the current lock, one after the other: the two lies of "Try to steal", a call only the owner may make, and taking collateral out at a false price.
 * Every answer is the network's. `show` gets each one as it lands. Never throws: a call that could not be made has no hash and says why.
 */
export async function five(d: Pair, show: (name: ShotName, shot: Shot | "asking") => void): Promise<void> {
  const c = (n: Exclude<keyof Pair["contracts"], "open_pool">) => d.contracts[n].id,
    lock = c("new_lock"),
    why = (e: unknown) => ((e as Error)?.message ?? String(e)).slice(0, 300);
  know("lock", c("present_lock"), lock);
  for (const lie of ["one", "all"] as const) {
    show(lie, "asking");
    let loan: Loan | undefined, trouble: string | undefined;
    await rob(
      d,
      lie,
      (news) => {
        loan = news.loans?.new ?? loan;
        trouble = news.trouble ?? trouble;
      },
      EACH_SHOT,
    );
    show(
      lie,
      loan
        ? {
            hash: loan.hash,
            refused: loan.verdict === "refused",
            answer: loan.verdict === "refused" ? "Refused" : loan.verdict === "lent" ? "Lent" : "Unclear",
          }
        : { hash: null, refused: false, answer: trouble ?? "No answer" },
    );
  }
  let key = "";
  try {
    show("owner", "asking");
    key = await throwawayKey(`five ${Date.now()}`);
    await money(key);
    // Only the owner may hand the pool back. A stranger's key asks for it: the network has to refuse it.
    const r = await submit(key, lock, "give_back", [addr(key)], () => {});
    show("owner", { hash: r.hash, refused: !r.ok, answer: r.ok ? "Done" : "Failed on the ledger: not the owner" });
  } catch (e) {
    show("owner", { hash: null, refused: e instanceof Refused, answer: why(e) });
  }
  show("pull", "asking");
  show("pull", await pull(d, key).catch((e) => ({ hash: null, refused: false, answer: why(e) })));
}
/** Milliseconds for each of the two lies inside `five`. */
const EACH_SHOT = 90_000;

/** Leaves collateral and borrows honestly at the current lock, makes the pool's price source lie, and asks to take most of the collateral out again. */
async function pull(d: Pair, key: string): Promise<Shot> {
  if (!key) throw new Error("The key for this call could not be made.");
  const c = (n: Exclude<keyof Pair["contracts"], "open_pool">) => d.contracts[n].id,
    lock = c("new_lock");
  const normal = async () => {
    const { value: p } = await simulate<{ price: bigint; timestamp: bigint } | null>(c("feed_a"), "lastprice", [
      stellarAsset(c("collateral")),
    ]);
    return Number(p?.price) / 1e14 === d.prices.normal;
  };
  const stage = async (bad: boolean) => {
    const r = await submit(key, c("feed_a"), "stage", [xdr.ScVal.scvBool(bad)], () => {});
    if (!r.ok) throw new Error("The test price could not be written.");
  };
  await buy(key, d.asset, "5", MARK);
  // Another visitor's lie may still be there. Then we wait for it to go, or set it back after a while.
  for (let i = 0; !(await normal()); i++) {
    if (i === 10) await stage(false);
    else await sleep(3000);
  }
  const loan = await submit(
    key,
    lock,
    "submit",
    blendRequests(key, [
      { address: c("collateral"), amount: BigInt(d.collateral), request_type: 2 },
      { address: c("token_xlm"), amount: BigInt(d.small_loan), request_type: 4 },
    ]),
    () => {},
  );
  if (answerOf(loan) !== "Done")
    throw new Error(`The honest loan before it was not paid (${answerOf(loan)}), so there is nothing to take out.`);
  await stage(true);
  try {
    const r = await submit(
      key,
      lock,
      "submit",
      blendRequests(key, [{ address: c("collateral"), amount: (BigInt(d.collateral) * PULL) / 10n, request_type: 3 }]),
      () => {},
    );
    const answer = answerOf(r),
      out = Number(movedTo(key, c("collateral"), r.events));
    return { hash: r.hash, refused: !out && verdict(answer, 0) === "refused", answer: out ? "Taken out" : answer };
  } finally {
    await stage(false).catch(() => {}); // The next run sets the price back too, so a failure here only waits for that.
  }
}
