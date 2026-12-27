// A visitor's attack on both pools. Real testnet transactions, signed with a key made in this page.
import { xdr } from "@stellar/stellar-sdk";
import { addr, blendRequests, exists, fund, ledgerTime, Refused, simulate, stellarAsset, submit, throwawayKey } from "./chain";
import { answerOf, type Door, type Verdict, verdict } from "./door";

/** `hash` is null if the answer was no before anything was sent. `got`: test dollars that came into the wallet, read from the ledger. */
export interface Loan { hash: string | null; verdict: Verdict; got: number }
/** What is happening now, and what has happened so far. */
export interface Run {
  stage: "money" | "turn" | "prices" | "honest" | "jump" | "open" | "door" | "back" | "over";
  honest?: Loan; jump?: string; open?: Loan; door?: Loan;
  /** The transaction that set the price back for the next visitor. */
  back?: string;
  /** Why the run proves nothing, in plain words. */
  trouble?: string;
}

/** Seconds. The door takes prices up to 600 s old, so this leaves time for the whole run. */
const FRESH = 300;
/** Seconds. A run leaves the wrong price in the feed for about 20. An older one was left behind, and the next run sets it right. */
const TURN = 40;
const REASON: Record<string, string> = {
  "contract #1205": "the price was normal again by then, so the security was worth too little. Another visitor had set it back",
  "contract #2": "only so much may leave this pool in an hour, and other visitors have used that up. It can take up to two hours until it lends again",
  "contract #10": "your key has no fake money left. Load this page again to get a new one",
  "Refused: Abnormal": "another visitor had just made the price jump",
  "Refused: NoRule": "the pool's owners have set no rule for this token",
  "Refused: CannotJudge": "the price was missing or too old",
  "Refused: NoSecondSource": "the second price source had no fresh price",
  "Refused: PoolPriceDiffers": "the pool read another price than the one that was checked",
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Asks both pools for the same loan at a wrong price, after an honest loan at the normal one. Never throws: what went wrong is in `trouble`. */
export async function rob(d: Door, show: (news: Partial<Run>) => void): Promise<void> {
  const c = (n: keyof Door["contracts"]) => d.contracts[n].id;
  let who = "", jumped = false;

  const stage = async (feed: "feed_a" | "feed_b", bad: boolean) => {
    const r = await submit(who, c(feed), "stage", [xdr.ScVal.scvBool(bad)], () => {});
    if (!r.ok) throw new Error("The test price could not be written.");
    return r.hash;
  };
  const newest = async (feed: "feed_a" | "feed_b") => {
    const [{ value: p }, now] = await Promise.all([simulate<{ price: bigint; timestamp: bigint } | null>(c(feed), "lastprice", [stellarAsset(c("collateral"))]), ledgerTime()]);
    // The test feeds have 14 decimals.
    return { normal: Number(p?.price) / 1e14 === d.prices.normal, age: now - Number(p?.timestamp) };
  };
  const held = async () => Number((await simulate<bigint>(c("token_usdc"), "balance", [addr(who)])).value) / 1e7;
  const borrow = async (from: "open_pool" | "door", amount: string): Promise<Loan> => {
    const was = await held();
    const r = await submit(who, c(from), "submit", blendRequests(who, [
      { address: c("collateral"), amount: BigInt(d.collateral), request_type: 2 }, { address: c("token_usdc"), amount: BigInt(amount), request_type: 4 },
    ]), () => {}).catch((e) => {
      if (e instanceof Refused) return { hash: null, ok: false, code: e.code };
      throw e;
    });
    const got = await held() - was, answer = answerOf(r);
    const loan = { hash: r.hash, verdict: verdict(answer, got), got };
    show(amount === d.small_loan ? { honest: loan } : from === "door" ? { door: loan } : { open: loan });
    const expected = amount !== d.small_loan && from === "door" ? loan.verdict !== "unclear" : loan.verdict === "lent";
    if (!expected) throw new Error(`${amount === d.small_loan ? "Your honest loan was not paid" : `The pool ${from === "door" ? "with" : "without"} Firebreak did not lend, but not because of the wrong price`}: ${REASON[answer] ?? `it answered "${answer}"`}.`);
    return loan;
  };

  try {
    show({ stage: "money" });
    who = await throwawayKey();
    if (!(await exists(who))) {
      await fund(who);
      // The node we ask can be a ledger behind the faucet.
      for (let i = 0; i < 10 && !(await exists(who)); i++) await sleep(1000);
    }
    for (let p = await newest("feed_a"); !p.normal && p.age < TURN; p = await newest("feed_a")) {
      show({ stage: "turn" });
      await sleep(3000);
    }
    show({ stage: "prices" });
    for (const feed of ["feed_b", "feed_a"] as const) {
      const p = await newest(feed);
      if (!p.normal || !(p.age < FRESH)) await stage(feed, false);
    }
    show({ stage: "honest" });
    await borrow("door", d.small_loan);
    show({ stage: "jump" });
    jumped = true;
    show({ jump: await stage("feed_a", true), stage: "open" });
    await borrow("open_pool", d.loans[1].amount);
    show({ stage: "door" });
    await borrow("door", d.loans[1].amount);
  } catch (e) {
    const text = (e as Error)?.message ?? String(e);
    show({ trouble: /fetch|network error/i.test(text) ? "The test network can't be reached right now." : text });
  }
  if (jumped) {
    show({ stage: "back" });
    // If this fails, the next run waits a moment and does it first.
    await stage("feed_a", false).then((back) => show({ back }), () => {});
  }
  show({ stage: "over" });
}
