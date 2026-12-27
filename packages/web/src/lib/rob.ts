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
/** Milliseconds of waiting for a turn. After that the visitor is told. */
const PATIENCE = 150_000;
/** How often a part starts over after another visitor changed the price in the middle of it. */
const TRIES = 6;
/** The answers to a request that met another price than the one it was made for. `failed`: the price changed between the dry run and the ledger. */
const MOVED = ["contract #1205", "Refused: Abnormal", "failed"];
class Moved extends Error {}
const REASON: Record<string, string> = {
  failed: "the request failed on its way, probably because another visitor had changed the price",
  "contract #1205": "the price was normal again by then, so the security was worth too little. Another visitor had set it back",
  "contract #2": "only so much may leave this pool in an hour, and other visitors have used that up. It can take up to two hours until it lends again",
  "contract #10": "your key has no fake money left. Load this page again to get a new one",
  "Refused: Abnormal": "another visitor had just made the price jump",
  "Refused: NoRule": "the pool's owners have set no rule for this token",
  "Refused: CannotJudge": "the price was missing or too old",
  "Refused: NoSecondSource": "the second price source had no fresh price",
  "Refused: PoolPriceDiffers": "the pool read another price than the one that was checked",
  "Refused: EngineFailed": "the part that judges prices didn't answer",
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Asks both pools for the same loan at a wrong price, after an honest loan at the normal one. Never throws: what went wrong is in `trouble`. */
export async function rob(d: Door, show: (news: Partial<Run>) => void): Promise<void> {
  const c = (n: keyof Door["contracts"]) => d.contracts[n].id;
  const start = Date.now();
  /** `jumped`: when our wrong price was written, in ledger time. */
  let who = "", jumped = 0;

  /** Gets a new key its fake money. */
  const money = async (key: string) => {
    if (await exists(key)) return;
    await fund(key);
    // The node we ask can be a ledger behind the faucet.
    for (let i = 0; i < 10 && !(await exists(key)); i++) await sleep(1000);
  };
  const stage = async (feed: "feed_a" | "feed_b", bad: boolean, by = who) => {
    const r = await submit(by, c(feed), "stage", [xdr.ScVal.scvBool(bad)], () => {});
    if (!r.ok) throw new Error("The test price could not be written.");
    return r.hash;
  };
  const newest = async (feed: "feed_a" | "feed_b") => {
    const [{ value: p }, now] = await Promise.all([simulate<{ price: bigint; timestamp: bigint } | null>(c(feed), "lastprice", [stellarAsset(c("collateral"))]), ledgerTime()]);
    // The test feeds have 14 decimals.
    return { normal: Number(p?.price) / 1e14 === d.prices.normal, age: now - Number(p?.timestamp), at: Number(p?.timestamp) };
  };
  /** Whether the normal price has to be written again before a loan. */
  const old = (p: Awaited<ReturnType<typeof newest>>) => !p.normal || !(p.age < FRESH);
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
    const expected = amount !== d.small_loan && from === "door" ? loan.verdict !== "unclear" : loan.verdict === "lent", moved = !expected && MOVED.includes(answer);
    if (!moved) show(amount === d.small_loan ? { honest: loan } : from === "door" ? { door: loan } : { open: loan });
    if (!expected) throw new (moved ? Moved : Error)(`${amount === d.small_loan ? "Your honest loan was not paid" : `The pool ${from === "door" ? "with" : "without"} Firebreak did not lend, but not because of the wrong price`}: ${REASON[answer] ?? `it answered "${answer}"`}.`);
    return loan;
  };

  /** Waits while another visitor's wrong price is there. One that was left behind, or an old price, is written again. */
  const turn = async () => {
    for (let p = await newest("feed_a"); old(p); p = await newest("feed_a")) {
      const taken = !p.normal && p.age < TURN;
      if (taken && Date.now() > start + PATIENCE) throw new Error("Many visitors are using these two pools right now.");
      show({ stage: taken ? "turn" : "prices" });
      await (taken ? sleep(3000) : stage("feed_a", false));
    }
  };
  const jump = async () => {
    show({ stage: "jump" });
    jumped = Infinity;
    show({ jump: await stage("feed_a", true) });
    jumped = (await newest("feed_a")).at;
  };
  /** Everybody shares these two pools. A part that met another visitor's price starts over. */
  const again = async (part: (first: boolean) => Promise<unknown>) => {
    for (let i = 1; ; i++) {
      try { return await part(i === 1); } catch (e) {
        if (!(e instanceof Moved) || i === TRIES) throw e;
      }
    }
  };

  try {
    show({ stage: "money" });
    who = await throwawayKey();
    // A head start: a second key writes the second price while the first one waits for its money. If that fails or takes too long, the first one writes both.
    const feedB = newest("feed_b");
    const second = feedB.then(async (p) => {
      if (!old(p)) return;
      const helper = await throwawayKey("second price");
      await money(helper);
      await stage("feed_b", false, helper);
    }).catch(() => {});
    // Together, so an unreachable network shows at once.
    await Promise.all([feedB, money(who)]);
    await again(async () => {
      await turn();
      show({ stage: "prices" });
      await Promise.race([second, sleep(15_000)]);
      if (old(await newest("feed_b"))) await stage("feed_b", false);
      await turn();
      show({ stage: "honest" });
      await borrow("door", d.small_loan);
    });
    await jump();
    for (const from of ["open_pool", "door"] as const) await again(async (first) => {
      if (!first) await jump();
      show({ stage: from === "door" ? "door" : "open" });
      await borrow(from, d.loans[1].amount);
    });
  } catch (e) {
    const text = (e as Error)?.message ?? String(e);
    show({ trouble: /fetch|network error|timeout|status code/i.test(text) ? "The test network can't be reached right now." : text });
  }
  if (jumped) {
    show({ stage: "back" });
    // Whoever made the price jump last sets it back: the others may still need it. If this fails, the next run waits a moment and does it first.
    const p = await newest("feed_a").catch(() => null);
    if (!p || !(p.at > jumped)) await stage("feed_a", false).then((back) => show({ back }), () => {});
  }
  show({ stage: "over" });
}
