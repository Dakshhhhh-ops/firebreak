// The big numbers at the top of the start page and of the lock's page. The attacks come from the public log, whose table is on the lock's page.
import worstJson from "../generated/worst.json";
import { useAttackLog, withDoor, without } from "../lib/attacklog";
import { type AttackLog, HELD, worstStory } from "../lib/door";
import { dateTime, int, usd } from "../lib/format";
import { fact, live, REPO, type Row, rows } from "../lib/numbers";
import { Big, type Fact } from "../ui";

const worst = worstStory(worstJson);
/** This version of the lock alone. Earlier ones stand below the log's table. */
const paid = (s: AttackLog, r = live): Fact => { const c = withDoor(s); return { ...fact(r, `${int(c.paid)} of ${int(c.attempts)}`), tone: c.paid ? "bad" : "good" }; };

export function StartNumbers() {
  const { s, offline, read } = useAttackLog();
  return <NumberRow all={rows} s={s} offline={offline} now={Date.now()} hidden={!read} />;
}

export function NumberRow({ all, s, offline, now, hidden }: { all: Row[]; s: AttackLog | null; offline: boolean; now: number; hidden?: boolean }) {
  // The copy in the page is older. It takes the place of the live number, but isn't shown before we know that the live one can't be read.
  const attacks = (r?: Row) => (s ? [{ ...paid(s, r), hidden }] : []);
  return <>
    <Big facts={all.length ? all.flatMap((r) => (r.number === null ? attacks(r) : fact(r))) : attacks()} />
    {s && <Below s={s} offline={offline} now={now} hidden={hidden} two={all.some((r) => r.number?.includes("→"))} />}
  </>;
}

/** `two`: the row shows what $100 borrows at the old lock and at the new one. Its condition has to stand with it. */
function Below({ s, offline, now, hidden, two }: { s: AttackLog; offline: boolean; now: number; hidden?: boolean; two: boolean }) {
  const open = without(s), made = Date.parse(s.made_at);
  return (
    <p className="fine" style={hidden ? { visibility: "hidden" } : undefined}>
      {two && <>{HELD} <a href={`${REPO}/blob/main/contracts/firebreak-door/src/test/worst.rs`}>The test</a>. </>}{worst && "The live count is from our own test pool with the first version of the lock. "}{open.paid === open.attempts ? "The same attacks on the pool without a lock were paid." : `Of the same attacks on the pool without a lock, ${int(open.paid)} of ${int(open.attempts)} were paid.`}{!worst && " Two price sources that lie together get past this lock."}
      {(offline || now - made > 3_600_000) && ` Counted on ${dateTime(made / 1000)} UTC.`}{offline && " The newest count can't be read right now."} <a href={`${REPO}/tree/attack-log`}>See every round</a>
    </p>
  );
}

export function LockNumbers() {
  const { s, offline, read } = useAttackLog();
  return s && <LockRow s={s} offline={offline} hidden={!read} />;
}
export function LockRow({ s, offline, hidden }: { s: AttackLog; offline: boolean; hidden?: boolean }) {
  const open = without(s), when = offline ? `counted on ${dateTime(Date.parse(s.made_at) / 1000)} UTC` : null;
  return <Big facts={[
    { ...paid(s), hidden, ...(when && { beside: `${live.beside}, ${when}` }) },
    { n: `${int(open.paid)} of ${int(open.attempts)}`, words: "same attacks paid without the lock", beside: `${usd(open.usd)} of test money`, href: `${REPO}/tree/attack-log`, tone: "bad", hidden },
  ]} />;
}
