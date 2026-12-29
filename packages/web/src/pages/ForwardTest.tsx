import { type ReactNode, useEffect, useState } from "react";
import { count, dateTime, int } from "../lib/format";
import { Big } from "../ui";

const REPO = "https://github.com/Dakshhhhh-ops/firebreak";
/** scripts/forward-score.ts writes this file, and every recorder job puts it on the branch every ten minutes. */
const SUMMARY = "https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/live-log/summary.json";
interface Summary {
  made_at_utc: string;
  void_because_changed: string[];
  status: string;
  end_utc: string;
  rounds: { possible: number; live: number; live_pct: number; bar_pct: number; bar_met: boolean };
  prices?: { live: { judged: number } };
  alarms: { asset: string }[];
}
const utc = (iso: string) => `${dateTime(Date.parse(iso) / 1000)} UTC`;
const links = (
  <>
    The <a href={`${REPO}/blob/main/eval/forward/RULE.md`}>rule of the test</a> was public before its first price. The{" "}
    <a href={`${REPO}/tree/live-log`}>logs</a> are public too.
  </>
);

/** Throws if there is nothing to count or the file has another shape. */
export function running(
  { made_at_utc, void_because_changed: changed, status, end_utc, rounds: r, alarms }: Summary,
  now: number,
): ReactNode {
  if (!(r.possible > 0 && r.live <= r.possible)) throw new Error("no count");
  const on = status === "running";
  return (
    <>
      <strong>
        Live test{" "}
        {changed.length ? `void, because ${changed.join(", ")} changed` : on ? `running until ${utc(end_utc)}` : status}
        .
      </strong>{" "}
      {int(r.live)} of {int(r.possible)} price rounds live, which means written down within 5 minutes. That is{" "}
      {r.live_pct}%, {r.bar_met ? "at or above" : "below"} our bar of {r.bar_pct}%. The rule raised{" "}
      {count(alarms.length, "alarm")}
      {alarms.length > 0 && ` (${[...new Set(alarms.map((a) => a.asset))].join(", ")}), counted as false`}. Updated{" "}
      {utc(made_at_utc)}
      {on && now - Date.parse(made_at_utc) > 3_600_000 && ", more than an hour ago, so this count is behind"}. {links}
    </>
  );
}

/** The same count as two big numbers, for the live page. Nothing if there is no count or the test is void. */
export function big(
  {
    void_because_changed: changed,
    prices,
    alarms,
    made_at_utc,
  }: Pick<Summary, "void_because_changed" | "prices" | "alarms" | "made_at_utc">,
  hidden?: boolean,
): ReactNode {
  const n = prices?.live.judged;
  if (!n || changed.length) return null;
  return (
    <Big
      facts={[
        {
          n: int(n),
          words: "real prices judged live by our rule",
          beside: `From Stellar's main network, counted on ${utc(made_at_utc)}`,
          href: `${REPO}/tree/live-log`,
          hidden,
        },
        {
          n: int(alarms.length),
          words: alarms.length === 1 ? "false alarm" : "false alarms",
          beside: "It shows how often the rule is wrong, not that it catches an attack",
          href: `${REPO}/blob/main/eval/forward/RULE.md`,
          tone: alarms.length ? "bad" : "good",
          hidden,
        },
      ]}
    />
  );
}
/** Invisible, but as large as the real ones, so that the page doesn't jump when they arrive. */
const place = big(
  { made_at_utc: "2026-12-28T00:00:00Z", void_because_changed: [], prices: { live: { judged: 9999 } }, alarms: [] },
  true,
);
export function LiveNumbers() {
  const [numbers, setNumbers] = useState<ReactNode>(place);
  useEffect(() => {
    void fetch(SUMMARY)
      .then((r) => r.json())
      .then((s: Summary) => big(s))
      .then(setNumbers, () => setNumbers(null));
  }, []);
  return numbers;
}

export const load = (): Promise<ReactNode> =>
  fetch(SUMMARY)
    .then((r) => r.json())
    .then((s: Summary) => running(s, Date.now()))
    .catch(() => <>The count of the live test can't be read right now. {links}</>);

export function ForwardTest() {
  const [text, setText] = useState<ReactNode>("Reading the count of the live test…");
  useEffect(() => {
    void load().then(setText);
  }, []);
  return <p>{text}</p>;
}
