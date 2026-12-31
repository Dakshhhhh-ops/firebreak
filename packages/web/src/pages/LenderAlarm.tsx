// #/alarm, the lender alarm: while this tab is open, it reads a Blend pool's prices again and again on real mainnet data, read-only,
// and says when the lock's frozen rule would refuse one. The same logic as the CLI watch command (packages/cli/src/alarm.ts).
// The only supply it shows is that of the address the visitor types. It warns only.
import { StrKey } from "@stellar/stellar-sdk";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { MAINNET_RPC } from "../../../census/src/chain";
import { KNOWN_V2_POOLS } from "../../../census/src/pool";
import { liveTransport } from "../../../census/src/transport";
import {
  ALERT_NOTE,
  alertOf,
  isAlert,
  poolName,
  readSupply,
  type Round,
  roundOf,
  type Supply,
  supplyLine,
  verdictLine,
} from "../../../cli/src/alarm";
import type { PoolAnswer } from "../../../cli/src/check";
import { PageHead } from "../PageHead";
import { isAccount, typed } from "../lib/lookup";
import { Section } from "../ui";

export const EVERY_MS = 30_000;
const CANT_READ = "Mainnet could not be read just now, so nothing is known about this pool's prices. It tries again.";

export type Reading =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "done"; round: Round; at: number };

/** The pool's verdict: the site's /api/verdict, or the same endpoint in this browser if the site can't answer. */
async function readVerdict(pool: string): Promise<{ status: number; body: Record<string, any> }> {
  return fetch(`/api/verdict?pool=${pool}`, { signal: AbortSignal.timeout(15_000) })
    .then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, any> }))
    .then((a) => (a.status === 200 || a.body.error === "not_a_pool" ? a : Promise.reject()))
    .catch(() => import("../lib/live-now").then((m) => m.readPool(pool)));
}

/** A browser notification for a new refusal, if the visitor allowed them. */
export function notify(before: Round | null, now: Round, N: typeof Notification | undefined, s: Supply | null) {
  if (!N || N.permission !== "granted" || !isAlert(before, now)) return false;
  new N(`Lender alarm: ${now.name ?? "your pool"}`, { body: alertOf(now, s).text, tag: `alarm-${now.pool}` });
  return true;
}

export function AlarmView({
  reading,
  supply,
  address,
}: {
  reading: Reading;
  supply: Supply | null | undefined;
  address: string | null;
}) {
  return (
    <div role="status" aria-live="polite">
      {reading.kind === "loading" && <p className="loading">Reading mainnet…</p>}
      {reading.kind === "error" && <p id="alarm-error">{reading.message}</p>}
      {reading.kind === "done" && (
        <>
          <p>
            <strong>
              {reading.round.refused.length
                ? "The rule would refuse a price now."
                : "The rule would let it through now."}
            </strong>{" "}
            {poolName(reading.round)}: {verdictLine(reading.round)}
          </p>
          {reading.round.refused.map((x) => (
            <p key={x.symbol}>
              {x.symbol}: {x.code} {x.name}. {x.why}
            </p>
          ))}
          <p className="note">
            Read at {new Date(reading.at).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata" })} IST. {ALERT_NOTE}
          </p>
        </>
      )}
      {address &&
        (supply === undefined ? (
          <p className="loading">Reading your supply…</p>
        ) : supply === null ? (
          <p>Your supply in this pool could not be read just now.</p>
        ) : (
          <p>{supplyLine(supply)}</p>
        ))}
    </div>
  );
}

export function LenderAlarm() {
  const [text, setText] = useState(Object.values(KNOWN_V2_POOLS)[0]),
    [who, setWho] = useState(""),
    [watching, setWatching] = useState<{ pool: string; address: string | null } | null>(null),
    [reading, setReading] = useState<Reading>({ kind: "idle" }),
    [supply, setSupply] = useState<Supply | null | undefined>(undefined),
    [allowed, setAllowed] = useState(typeof Notification === "undefined" ? "unsupported" : Notification.permission),
    before = useRef<Round | null>(null);

  useEffect(() => {
    if (!watching) return;
    let stop = false;
    const supplyNow = () =>
      readSupply(liveTransport({}, 3, MAINNET_RPC), watching.pool, watching.address!).catch(() => null);
    const once = async () => {
      const a = await readVerdict(watching.pool).catch(() => null);
      if (stop) return;
      if (!a || a.status !== 200)
        return setReading({
          kind: "error",
          message: a?.body.error === "not_a_pool" ? "That is not a Blend pool this page can read." : CANT_READ,
        });
      const round = roundOf(a.body as PoolAnswer),
        alert = isAlert(before.current, round);
      setReading({ kind: "done", round, at: Date.now() });
      // The supply is read at the start and again with each alert, so the alert shows it as it is then.
      const s = watching.address && (alert || before.current === null) ? await supplyNow() : null;
      if (stop) return;
      if (watching.address && (alert || before.current === null)) setSupply(s);
      notify(before.current, round, typeof Notification === "undefined" ? undefined : Notification, s);
      before.current = round;
    };
    void once();
    const timer = setInterval(once, EVERY_MS);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [watching]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const named = Object.entries(KNOWN_V2_POOLS).find(([k]) => k.toLowerCase() === text.trim().toLowerCase())?.[1];
    const pool = named ?? text.trim().toUpperCase(),
      address = typed(who) || null;
    if (!StrKey.isValidContract(pool))
      return setReading({ kind: "error", message: "A pool is a contract address: C and 55 more letters and digits." });
    if (address && !(isAccount(address) || StrKey.isValidContract(address)))
      return setReading({ kind: "error", message: "An address is G or C and 55 more letters and digits." });
    before.current = null;
    setReading({ kind: "loading" });
    setSupply(undefined);
    setWatching({ pool, address });
  };

  return (
    <>
      <PageHead tool="check" context="Real mainnet data, read-only">
        <h1>Lender alarm</h1>
        <p className="lede">
          If you have lent to a Blend pool, this page tells you when the lock's frozen rule would refuse one of that
          pool's prices. While this tab is open it reads the pool every {EVERY_MS / 1000} seconds, on real mainnet data,
          read-only. No pool uses Firebreak: this is only what the rule would say. Nothing is signed, nothing is sent to
          us. The same as the CLI watch command in packages/cli.
        </p>
      </PageHead>
      <Section id="alarm-pool" title="Your pool">
        <form className="check" onSubmit={submit} noValidate>
          <label htmlFor="alarm-pool-id">A Blend pool: its contract address, or pick one</label>
          <input
            id="alarm-pool-id"
            list="alarm-pools"
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <datalist id="alarm-pools">
            {Object.entries(KNOWN_V2_POOLS).map(([name, id]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </datalist>
          <label htmlFor="alarm-address">Your address, if you want to see what you supplied (optional)</label>
          <input
            id="alarm-address"
            value={who}
            onChange={(e) => setWho(e.target.value)}
            placeholder="G…"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit">{watching ? "Watch this one instead" : "Start watching"}</button>
        </form>
        <AlarmView reading={reading} supply={supply} address={watching?.address ?? null} />
      </Section>
      <Section id="alarm-notify" title="Browser alerts">
        {allowed === "unsupported" ? (
          <p>This browser has no notifications. The status above still changes.</p>
        ) : allowed === "granted" ? (
          <p>On. While this tab is open, a new refusal shows a notification, once until the refusal changes.</p>
        ) : (
          <>
            <p>
              {allowed === "denied"
                ? "This browser blocks notifications from this site. You can allow them in its site settings."
                : "Off. The browser asks you first."}
            </p>
            {allowed === "default" && (
              <button type="button" onClick={() => Notification.requestPermission().then(setAllowed)}>
                Turn on browser alerts
              </button>
            )}
          </>
        )}
        <p>
          When the tab is closed, nothing watches. To be told without a tab, run{" "}
          <code>npx firebreak-check watch &lt;pool&gt; --webhook &lt;your own URL&gt;</code>, or copy{" "}
          <a href="https://github.com/Dakshhhhh-ops/firebreak/blob/main/examples/lender-alarm.yml">
            examples/lender-alarm.yml
          </a>{" "}
          into a repository of yours: it opens an issue there.
        </p>
      </Section>
    </>
  );
}
