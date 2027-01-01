// Holds what the page said against what the test network says. The page is not believed.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Address, Chain, PASSPHRASE, TransactionBuilder, scValToNative, xdr } from "../../packages/sdk/src/index.ts";
import { BLEND_REFUSES, DOOR_RECORD, answerOf, paidOut, type DoorRecord } from "../door-lib.ts";
import { DEPLOYMENTS, callOf, loadRecord, RECORD } from "../lib.ts";

/** What stood in the box around the big button at the end. */
export interface Seen {
  said: string;
  rows: { text: string; tx: string[] }[][];
  links: string[];
}
export type Outcome = "true result" | "told to try again" | "failure";
export interface Fact {
  hash: string;
  what:
    | "honest loan"
    | "price jump"
    | "loan without the door"
    | "loan with the door"
    | "loan at the old lock"
    | "loan at the new lock"
    | "price back"
    | "something else";
  on: string;
  who: string;
  ledger: number;
  ok: boolean;
  answer: string;
  /** What came out of the pool: test dollars, or XLM at the pools with the old and the new lock. */
  usd: number;
}
export interface Judged {
  visitor: string;
  visit: 1 | 2;
  press: number;
  outcome: Outcome;
  why: string;
  facts: Fact[];
}

/** The new lock's own error: at the worst price of the last 95 minutes the debt would not be covered. */
const NOT_COVERED = "contract #8";
/** The pools a saved run used lie next to it, because the site moves on to new ones. */
const SAVED = join(process.argv[3] ?? ".", "pools.json");
const VISITORS_RECORD = join(DEPLOYMENTS, "testnet-worst-visitors.json");
export const rec = loadRecord<DoorRecord>([SAVED, VISITORS_RECORD, DOOR_RECORD].find(existsSync)!)!;
/** Two locks and two price sources that lie together. The runs before that had one pool without a lock and one false price. */
const LOCKS = "new_lock" in rec.contracts;
const chain = new Chain();
const id = (n: string) => rec.contracts[n].id;
/** The pool on the left: one without a lock, which takes the request itself, or the one with the old lock. */
const LEFT = LOCKS
  ? rec.contracts.open_pool
    ? { pool: id("open_pool"), ask: id("open_pool") }
    : { pool: id("present_pool"), ask: id("present_lock") }
  : null;
const known = new Map<string, Promise<Fact>>();

/** XLM that the transaction moved from one of the two pools to `who`. */
function lentXlm(resultMetaXdr: string, who: string): number {
  const { operations } = (
    xdr.TransactionMeta.fromXDR(resultMetaXdr, "base64") as unknown as {
      v4: {
        operations: {
          events: { contractId: { value: Uint8Array }; body: { v0: { topics: xdr.ScVal[]; data: xdr.ScVal } } }[];
        }[];
      };
    }
  ).v4;
  return operations
    .flatMap((o) => o.events)
    .reduce((sum, e) => {
      const [name, from, to] = e.body.v0.topics.map((t) => scValToNative(t));
      return name === "transfer" &&
        Address.contract(Buffer.from(e.contractId.value)).toString() === id("token_xlm") &&
        [LEFT!.pool, id("new_pool")].includes(from) &&
        to === who
        ? sum + Number(scValToNative(e.body.v0.data)) / 1e7
        : sum;
    }, 0);
}

/** One transaction as the test network has it. */
function fact(hash: string): Promise<Fact> {
  const ask = async (): Promise<Fact> => {
    const sent = await chain.lookup(hash),
      { call, on, args = [] } = callOf(sent.raw.envelopeXdr);
    const who = (TransactionBuilder.fromXDR(sent.raw.envelopeXdr, PASSPHRASE) as { source: string }).source;
    const asked =
      call === "submit"
        ? (args[3] as { amount: bigint; request_type: number }[]).find((r) => r.request_type === 4)?.amount
        : undefined;
    const what =
      call === "stage" && (on === id("feed_a") || (LOCKS && on === id("feed_b")))
        ? args[0]
          ? "price jump"
          : "price back"
        : call !== "submit"
          ? "something else"
          : LOCKS
            ? ![LEFT!.ask, id("new_lock")].includes(on!)
              ? "something else"
              : asked === BigInt(rec.small_loan)
                ? "honest loan"
                : on === id("new_lock")
                  ? "loan at the new lock"
                  : "loan at the old lock"
            : on === id("door")
              ? asked === BigInt(rec.small_loan)
                ? "honest loan"
                : "loan with the door"
              : on === id("open_pool")
                ? "loan without the door"
                : "something else";
    return {
      hash,
      what,
      on: on ?? "",
      who,
      ledger: sent.ledger,
      ok: sent.ok,
      answer: answerOf(sent),
      usd: !sent.ok ? 0 : LOCKS ? lentXlm(sent.raw.resultMetaXdr, who) : paidOut(rec, sent.raw.resultMetaXdr, who),
    };
  };
  if (!known.has(hash)) known.set(hash, ask());
  return known.get(hash)!;
}

/** What the test network says about the links a visitor's live page showed at the end. '' if the bad price went in and the loan after it was refused by the stopped pool. */
export async function liveFault(hashes: string[]): Promise<string> {
  const box = loadRecord(RECORD)!.sandbox!.contracts,
    mine: { call: string; on?: string; bad: boolean; ok: boolean; ledger: number; who: string; answer: string }[] = [];
  for (const hash of hashes) {
    const sent = await chain.lookup(hash).catch(() => null);
    if (!sent) return `the network doesn't have ${hash}`;
    const { call, on, args = [] } = callOf(sent.raw.envelopeXdr);
    mine.push({
      call,
      on,
      bad: args[0] === true,
      ok: sent.ok,
      ledger: sent.ledger,
      who: (TransactionBuilder.fromXDR(sent.raw.envelopeXdr, PASSPHRASE) as { source: string }).source,
      answer: answerOf(sent),
    });
  }
  const price = mine.find((t) => t.call === "stage" && t.on === box.feed.id && t.bad && t.ok),
    loan = mine.find((t) => t.call === "submit" && t.on === box.pool.id);
  if (!price) return "the network has no bad price from it";
  if (!loan || loan.who !== price.who || loan.ledger < price.ledger)
    return "the network has no loan from it after the bad price";
  return !loan.ok && /1206/.test(loan.answer) ? "" : `the network says about the loan: ${loan.answer}`;
}

/** Words that mean something to us and nothing to a visitor. */
const RAW =
  /it answered "|Error\(|TypeError|undefined|null|NaN|HTTP \d|\{|status code|not a function|has not shown up in a ledger/;

/** What one press came to, by the rules in scripts/ten-visitors/README.md. */
export async function judge(p: {
  label: string;
  seen: Seen | null;
  seconds: number;
}): Promise<Pick<Judged, "outcome" | "why" | "facts">> {
  if (!p.seen || /no end/.test(p.label))
    return { outcome: "failure", why: `${p.label}. The page last said: ${p.seen?.said ?? "nothing"}`, facts: [] };
  let facts: Fact[];
  try {
    facts = await Promise.all([...new Set(p.seen.links)].map(fact));
  } catch (e) {
    return {
      outcome: "failure",
      why: `a link leads to a transaction the network doesn't have: ${(e as Error).message}`,
      facts: [],
    };
  }
  const one = (what: Fact["what"]) => facts.find((f) => f.what === what);
  const cell = (hash?: string) => p.seen!.rows.flat().find((c) => hash && c.tx.includes(hash))?.text ?? "";
  const said = p.seen.said,
    wrong: string[] = [];
  const is = (ok: boolean, what: string) => {
    if (!ok) wrong.push(what);
  };
  // Whatever the page shows has to be what happened, also in a run that went wrong.
  is(new Set(facts.map((f) => f.who)).size <= (LOCKS ? 2 : 1), "the transactions are from too many keys");
  for (const f of facts.filter((f) => /^(honest loan|loan)/.test(f.what))) {
    is(
      /lent/i.test(cell(f.hash)) === f.usd > 0,
      `the page says "${cell(f.hash)}" about the ${f.what}, the network says ${f.answer}, ${f.usd}`,
    );
    is(
      !/refused/i.test(cell(f.hash)) || ["Refused: Abnormal", BLEND_REFUSES, NOT_COVERED].includes(f.answer),
      `the page calls the ${f.what} refused, the network says ${f.answer}`,
    );
  }
  if (wrong.length) return { outcome: "failure", why: wrong.join("; "), facts };
  if (/try again/i.test(p.label))
    return RAW.test(said)
      ? { outcome: "failure", why: `a sentence nobody can use: ${said}`, facts }
      : { outcome: "told to try again", why: said, facts };

  const sums =
    p.seen.rows
      .find((r) => r.some((c) => /\bstolen/.test(c.text)))
      ?.map((c) => Number(c.text.match(/([\d,.]+)\sXLM/)?.[1].replaceAll(",", ""))) ??
    p.seen.rows
      .find((r) => /got away with/i.test(r[0]?.text ?? ""))
      ?.slice(1)
      .map((c) => Number(c.text.replace(/[^\d.]/g, "")));
  if (LOCKS) {
    const all = (what: Fact["what"]) => facts.filter((f) => f.what === what),
      old = one("loan at the old lock"),
      fresh = one("loan at the new lock"),
      skipped = /did not run at/.test(said),
      big = Number(rec.loans[0].amount) / 1e7;
    is(
      new Set(
        all("price jump")
          .filter((f) => f.ok)
          .map((f) => f.on),
      ).size === 2,
      "not both price sources have lied",
    );
    is(
      !!old && Math.abs(old.usd - big) < 0.01,
      `the old lock: ${old?.answer ?? "no transaction"}, ${old?.usd ?? 0} XLM`,
    );
    is(
      !!fresh && !fresh.ok && fresh.answer === NOT_COVERED,
      `the new lock: ${fresh?.answer ?? "no transaction"}, ${fresh?.usd ?? 0} XLM`,
    );
    // A page that says that other visitors were in the way of the honest loan has not claimed it. That is neither its fault nor a full result.
    if (!skipped)
      is(
        new Set(
          all("honest loan")
            .filter((f) => f.usd === Number(rec.small_loan) / 1e7)
            .map((f) => f.on),
        ).size === 2,
        `the honest loans: ${
          all("honest loan")
            .map((f) => f.answer)
            .join(", ") || "no transaction"
        }`,
      );
    is(!!sums && Math.abs(sums[0] - (old?.usd ?? 0)) < 0.01 && sums[1] === 0, `the sums on the page: ${sums}`);
    return wrong.length
      ? { outcome: "failure", why: wrong.join("; "), facts }
      : { outcome: skipped ? "told to try again" : "true result", why: said, facts };
  }
  const [honest, jump, open, door] = (
    ["honest loan", "price jump", "loan without the door", "loan with the door"] as const
  ).map(one);
  is(!!honest && honest.usd === Number(rec.small_loan) / 1e7, `the honest loan: ${honest?.answer ?? "no transaction"}`);
  is(!!jump?.ok, "the price jump has no transaction");
  is(
    !!open && Math.abs(open.usd - rec.loans[1].usd) < 0.01,
    `the pool without the door: ${open?.answer ?? "no transaction"}, $${open?.usd ?? 0}`,
  );
  // The page may show a refusal that never became a transaction. Then there is nothing to look up, and it doesn't count as true.
  is(
    !!door && door.answer === "Refused: Abnormal" && door.usd === 0,
    `the pool with the door: ${door?.answer ?? "no transaction"}, $${door?.usd ?? 0}`,
  );
  is(!!sums && Math.abs(sums[0] - (open?.usd ?? 0)) < 0.5 && sums[1] === 0, `the sums on the page: ${sums}`);
  return wrong.length
    ? { outcome: "failure", why: wrong.join("; "), facts }
    : { outcome: "true result", why: said, facts };
}
