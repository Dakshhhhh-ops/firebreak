// The public attack log in one line, for the start page. The table is on the door page.
import { useAttackLog, withDoor, without } from "../lib/attacklog";
import type { AttackLog } from "../lib/door";
import { dateTime, int, usd } from "../lib/format";

export function AttackCount() {
  const { s, offline, read } = useAttackLog();
  // Hidden until then: the page doesn't jump, and nobody takes the copy for the newest count.
  return s && <CountLine s={s} offline={offline} now={Date.now()} hidden={!read} />;
}

export function CountLine({ s, offline, now, hidden }: { s: AttackLog; offline: boolean; now: number; hidden?: boolean }) {
  // Attacks on earlier versions of the door count too. One that got through must not vanish with a new version.
  const all = [s, ...s.earlier], door = withDoor(...all), open = without(...all);
  const made = Date.parse(s.made_at);
  return (
    <p className="fine" style={hidden ? { visibility: "hidden" } : undefined}>
      {int(door.attempts)} attacks on our test pools with the lock: <b>{int(door.paid)} paid{door.paid > 0 && `, ${usd(door.usd)} in total`}</b>. The same attacks without it: <b>{int(open.paid)} paid</b>.
      {(offline || now - made > 3_600_000) && ` Counted on ${dateTime(made / 1000)} UTC.`}{offline && " The newest count can't be read right now."} <a href="https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log">See every round</a>
    </p>
  );
}
