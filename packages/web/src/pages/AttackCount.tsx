// The big numbers at the top of the start page and of the lock's page. The attacks come from the public log, whose table is on the lock's page.
import savedJson from "../generated/robruns.json";
import visitorsJson from "../generated/visitors.json";
import worstJson from "../generated/worst.json";
import { type Tally, useTally } from "../lib/attacklog";
import { HELD, worstStory } from "../lib/door";
import { count, dateTime, int, usd } from "../lib/format";
import { fact, live, REPO, type Row, rows } from "../lib/numbers";
import { Big, type Fact } from "../ui";

const worst = worstStory(worstJson);
/** This version of the lock alone. Earlier ones stand below the log's table. */
const paid = ({ lock: c }: Tally, r = live): Fact => ({
  ...fact(r, `${int(c.paid)} of ${int(c.attempts)}`),
  tone: c.paid ? "bad" : "good",
});

/** The start page shows the run of the button "Try to steal" in place of the unit test's "$6,749 → $67", so that the slider, the button and this row show one figure for one lie. */
export function onChain(saved: unknown, visitors: unknown): Row | null {
  const loans = (
      saved as { all?: { run: { loans?: Record<"present" | "new", { hash: string; got: number }> } } } | null
    )?.all?.run.loans,
    loan = (visitors as { loans?: { amount: string; usd: number }[] } | null)?.loans?.[0];
  if (!loans?.present || !loans.new || !loan) return null;
  const usd = (xlm: number) => (xlm * loan.usd * 1e7) / Number(loan.amount),
    cents = (n: number) => `$${n.toFixed(n ? 2 : 0)}`;
  return {
    number: `${cents(usd(loans.present.got))} → ${cents(usd(loans.new.got))}`,
    words: "lent on a sudden lie, without and with our lock",
    beside: "the same request to two test pools, saved from Stellar's test network",
    proof: `https://stellar.expert/explorer/testnet/tx/${loans.new.hash}`,
  };
}
const mine = onChain(savedJson, visitorsJson);
export function StartNumbers() {
  const { s, offline, read } = useTally(live.proof);
  const all = mine ? rows.map((r) => (r.number?.includes("→") ? mine : r)) : rows;
  return <NumberRow all={all} s={s} offline={offline} now={Date.now()} hidden={!read} />;
}

export function NumberRow({
  all,
  s,
  offline,
  now,
  hidden,
}: {
  all: Row[];
  s: Tally | null;
  offline: boolean;
  now: number;
  hidden?: boolean;
}) {
  // The copy in the page is older. It takes the place of the live number, but isn't shown before we know that the live one can't be read.
  const attacks = (r?: Row) => (s ? [{ ...paid(s, r), hidden }] : []);
  return (
    <>
      <Big facts={all.length ? all.flatMap((r) => (r.number === null ? attacks(r) : fact(r))) : attacks()} />
      {s && <Below s={s} offline={offline} now={now} hidden={hidden} two={all.some((r) => r.number?.includes("→"))} />}
    </>
  );
}

/** `two`: the row shows what $100 borrows at the earlier lock and at the current one. Its condition has to stand with it. */
function Below({
  s,
  offline,
  now,
  hidden,
  two,
}: {
  s: Tally;
  offline: boolean;
  now: number;
  hidden?: boolean;
  two: boolean;
}) {
  const { other, fresh } = s,
    all = other.paid === other.attempts,
    some = `${int(other.paid)} of ${int(other.attempts)}`,
    made = Date.parse(s.made_at);
  return (
    <p className="fine" style={hidden ? { visibility: "hidden" } : undefined}>
      {two && (
        <>
          {HELD} <a href={`${REPO}/blob/main/contracts/firebreak-door/src/test/worst.rs`}>The test</a>.{" "}
        </>
      )}
      {fresh ? (
        <>
          The same attacks on an equal pool that only compares its two price sources: {all ? "all" : some} paid.
          {!!s.stopped && ` ${count(s.stopped, "round")} broke off before the attack.`}
        </>
      ) : (
        <>
          {worst && "The live count is from our own test pool with the earlier lock. "}
          {all
            ? "The same attacks on the pool without a lock were paid."
            : `Of the same attacks on the pool without a lock, ${some} were paid.`}
          {!worst && " Two price sources that lie together get past this lock."}
        </>
      )}
      {(offline || now - made > 3_600_000) && ` Counted on ${dateTime(made / 1000)} UTC.`}
      {offline && " The newest count can't be read right now."} <a href={live.proof}>See every round</a>
    </p>
  );
}

export function LockNumbers() {
  const { s, offline, read } = useTally(live.proof);
  return s && <LockRow s={s} offline={offline} hidden={!read} />;
}
export function LockRow({ s, offline, hidden }: { s: Tally; offline: boolean; hidden?: boolean }) {
  const { other, fresh } = s,
    beside = fresh ? live.beside : "one source faked, at the earlier lock",
    when = offline ? `counted on ${dateTime(Date.parse(s.made_at) / 1000)} UTC` : null;
  return (
    <Big
      facts={[
        { ...paid(s), beside, hidden, ...(when && { beside: `${beside}, ${when}` }) },
        {
          n: `${int(other.paid)} of ${int(other.attempts)}`,
          words: fresh ? "same attacks paid with our earlier lock" : "paid without the lock, in the same rounds",
          beside: `${usd(other.usd)} of test money.${fresh || other.attempts >= s.lock.attempts ? "" : " Fewer, because with the lock most attacks are tried twice: straight at the pool, and through the lock"}`,
          href: live.proof,
          tone: "bad",
          hidden,
        },
      ]}
    />
  );
}
