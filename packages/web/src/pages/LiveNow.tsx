// The start page's live panel, one scroll down: what lock v3 would say now about XLM, USDC and EURC on real mainnet prices.
// The answers of /api/price, which are those of `npx firebreak-check <asset>`, so the two can't disagree. Read-only, nothing signed.
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { Answer } from "../lib/price";
import type { PriceAnswer } from "../lib/price-answer";
import type { Network } from "../api/verdict";
import { Table } from "../ui";

type Row = PriceAnswer | null;
export type Got = { kind: "loading" } | { kind: "done"; rows: Row[]; ms: number };

/** The command's own two words: it lets a price through only on `ok` and refuses everything else (packages/cli/src/check.ts). */
const SAYS: Record<Answer, string> = {
  ok: "lets it through",
  jumped: "refuses: the price jumped",
  sources_differ: "refuses: two sources disagree",
  too_old: "refuses: the price is too old",
  no_second_source: "refuses: no second source confirms it",
  cannot_judge: "refuses: it can't judge this price",
};
/** What Fixed v2.1 and BLNT Fixed lend (src/api/status.ts reads both pools: these three each). */
export const ASSETS = ["XLM", "USDC", "EURC"];
const NAMES = ASSETS;

export function LiveNowPanel({ got }: { got: Got }) {
  const rows = got.kind === "done" ? got.rows : NAMES.map(() => undefined),
    ledgers = [...new Set((got.kind === "done" ? got.rows : []).flatMap((r) => (r ? [r.ledger] : [])))];
  return (
    <section className="story-section live-now" aria-labelledby="live-now-title">
      <p className="tour-tag">Live, on real mainnet prices, read-only</p>
      <h2 id="live-now-title">What lock v3 would say now</h2>
      <p>
        The three assets in Fixed v2.1 and BLNT Fixed, the two Blend pools that lend today. Neither pool uses Firebreak:
        this is what lock v3's check would say, with the settings of its test pool. Each feed's newest price round, read
        from Stellar's main network by this site (at most a minute old) or, if it can't answer, by your browser:
        read-only, nothing signed. The same answers as <code>npx firebreak-check XLM</code>.
      </p>
      <div role="status" aria-live="polite">
        <Table label="Lock v3 on XLM, USDC and EURC" stack>
          <thead>
            <tr>
              <th>Asset</th>
              <th>Newest price</th>
              <th>Gap from the median</th>
              <th>Lock v3</th>
              <th>Ledger</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={NAMES[i]}>
                <td className="lead">{NAMES[i]}</td>
                {r === undefined ? (
                  <td data-l="Lock v3" colSpan={4} className="loading">
                    Reading mainnet…
                  </td>
                ) : r === null ? (
                  <td data-l="Lock v3" colSpan={4}>
                    can't tell: mainnet could not be read. This says nothing about the price.
                  </td>
                ) : (
                  <>
                    <td data-l="Newest price">{r.price === null ? "none" : `${r.price} ${r.unit}`}</td>
                    <td data-l="Gap from the median">
                      {r.distance_from_median_pct === null ? "none" : `${r.distance_from_median_pct}%`}
                    </td>
                    <td data-l="Lock v3" title={r.explanation}>
                      {r.reason === "ok" ? SAYS.ok : <strong>{SAYS[r.reason]}</strong>}
                    </td>
                    <td data-l="Ledger">{r.ledger}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      <p className="muted">
        Which rule: the ten-minute rule of <code>firebreak-check</code> and lock v3's test pool, which wants a second
        price at most ten minutes old. RedStone writes EURC only after it moves by a tenth of a percent, or after 12
        hours, so under this rule EURC often has no second source. The lock's own EURC settings for these pools count
        RedStone's price for 13 hours, and with them it turned away none of the real requests we replayed:{" "}
        <a href="https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/SOURCES.md#eurc">docs/SOURCES.md</a>. The
        pools' table on <a href="#/price">#/price</a> judges with the pools' own settings instead.
      </p>
      <p className="muted">
        {got.kind === "done" && ledgers.length > 0 && (
          <>
            Read at ledger {ledgers.join(", ")}, in {(got.ms / 1000).toFixed(1)} s.{" "}
          </>
        )}
        It warns only and stops nothing. <a href="#/price">Every price, and both pools</a>
      </p>
    </section>
  );
}

/** Reads once, after the first screen is drawn; the browser's reading code and the Stellar library load only if needed. */
export function LiveNow() {
  const [got, setGot] = useState<Got>({ kind: "loading" });
  useEffect(() => {
    let stale = false;
    const t0 = performance.now();
    // The site's answers are kept for a minute, so most visitors get them at once. Without them (vite preview, a failure) the browser reads.
    Promise.all(
      ASSETS.map((a) =>
        fetch(`/api/price?asset=${a}&status=200`, { signal: AbortSignal.timeout(8_000) }).then(
          (r) => r.json() as Promise<PriceAnswer & { http_status?: number }>,
        ),
      ),
    )
      .then((bs) => bs.map((b) => (b.http_status || !b.ledger ? null : b)))
      .catch(() => import("../lib/live-now").then((m) => m.readNow(ASSETS)))
      // readNow answers each failed read with null itself; this is only for code that didn't load.
      .catch(() => ASSETS.map(() => null))
      .then((rows) => !stale && setGot({ kind: "done", rows, ms: performance.now() - t0 }));
    return () => {
      stale = true;
    };
  }, []);
  return <LiveNowPanel got={got} />;
}

/** One reserve of /api/verdict's answer, as far as this section shows it. */
interface PoolAsset {
  symbol: string;
  verdict: "ok" | "would_stop" | "cannot_judge";
  reason: string;
  explanation: string;
  feed: { price: number | null } | null;
  distance_from_median_pct: number | null;
}
export type Pool =
  | { kind: "idle" | "loading" }
  | { kind: "error"; message: string }
  | { kind: "done"; ledger: number; assets: PoolAsset[]; network: Network };

/** The words of `firebreak-check <pool>` (packages/cli/src/check.ts): `no_feed` is not checked, `ok` passes, everything else is refused. */
const POOL_SAYS: Record<string, string> = {
  Deviation: SAYS.jumped,
  RefDivergence: SAYS.sources_differ,
  Stale: SAYS.too_old,
  second_source_missing: SAYS.no_second_source,
};
const poolSays = (a: PoolAsset) =>
  a.reason === "no_feed"
    ? "not checked: the pool counts it as exactly 1"
    : a.verdict === "ok"
      ? SAYS.ok
      : (POOL_SAYS[a.reason] ?? SAYS.cannot_judge);

/** What the endpoint says when it answers no. Its other failures mean only that mainnet could not be read. */
const POOL_ERRORS: Record<string, string> = {
  bad_address:
    "That isn't a contract ID. A Blend pool's starts with C and has 55 more letters and digits. Never paste a secret key, which starts with S.",
  not_a_pool:
    "That contract isn't a Blend pool on the network you picked: no Blend pool factory says it made it, so there is nothing to check. A testnet pool needs Testnet picked, a mainnet pool Mainnet.",
};
// FixedV2.1 on mainnet: the real pool the site's other pages read too.
const EXAMPLE_POOL = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";
const CANT_READ = "The network could not be read, so nothing was judged. This says nothing about the pool. Try again.";

/** The answer of /api/verdict (or the same code in the browser), as this section shows it. */
export function poolOf(a: { status: number; body: Record<string, any> }, network: Network = "mainnet"): Pool {
  if (a.status === 200) return { kind: "done", ledger: a.body.ledger, assets: a.body.assets, network };
  return { kind: "error", message: POOL_ERRORS[a.body.error] ?? CANT_READ };
}

export function CheckAnyPoolPanel({ got, form }: { got: Pool; form?: ReactNode }) {
  return (
    <section className="story-section live-now" aria-labelledby="check-any-pool-title">
      <p className="tour-tag">
        {got.kind === "done" && got.network === "testnet"
          ? "On testnet data, read-only"
          : "On real mainnet data, read-only"}
      </p>
      <h2 id="check-any-pool-title">Check any Blend pool</h2>
      <p>
        Paste a Blend pool's contract ID, from Stellar's main network or, if you pick it, Blend's testnet. For each
        asset it lends, this reads the newest price rounds of the pool's own feed and says what lock v3 would do with
        them: read-only, no keys, nothing signed. The same answer as <code>npx firebreak-check &lt;pool ID&gt;</code>.
      </p>
      {form}
      <div role="status" aria-live="polite">
        {got.kind === "loading" && <p className="loading">Reading mainnet…</p>}
        {got.kind === "error" && <p id="any-pool-error">{got.message}</p>}
        {got.kind === "done" &&
          (got.assets.length ? (
            <Table label="What lock v3 would say about this pool now" stack>
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Newest price</th>
                  <th>Gap from the median</th>
                  <th>Lock v3</th>
                  <th>Ledger</th>
                </tr>
              </thead>
              <tbody>
                {got.assets.map((a, i) => (
                  <tr key={i}>
                    <td className="lead">{a.symbol}</td>
                    <td data-l="Newest price">{a.feed?.price ?? "none"}</td>
                    <td data-l="Gap from the median">
                      {a.distance_from_median_pct === null ? "none" : `${a.distance_from_median_pct}%`}
                    </td>
                    <td data-l="Lock v3" title={a.explanation}>
                      {a.verdict === "ok" || a.reason === "no_feed" ? poolSays(a) : <strong>{poolSays(a)}</strong>}
                    </td>
                    <td data-l="Ledger">{got.ledger}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <p>This pool lends no asset yet, so there is no price to check. Ledger {got.ledger}.</p>
          ))}
      </div>
      <p className="muted">
        Prices are in the feed's own unit. It warns only and stops nothing. How the lock would go in, counted over the
        pools our dry run asked mainnet about, without saying which is which:{" "}
        <a href="https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/MAINNET-DRYRUN.md">docs/MAINNET-DRYRUN.md</a>
        .
      </p>
    </section>
  );
}

/** Asks the site first; without it (vite preview, a failure) the browser reads, as the panel above does. */
export function CheckAnyPool() {
  const [text, setText] = useState(""),
    [network, setNetwork] = useState<Network>("mainnet"),
    [got, setGot] = useState<Pool>({ kind: "idle" }),
    field = useRef<HTMLInputElement>(null);
  const bad = got.kind === "error" && got.message === POOL_ERRORS.bad_address;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const id = text.trim().toUpperCase();
    if (!/^C[A-Z2-7]{55}$/.test(id)) {
      field.current?.focus(); // noValidate: the page, not the browser, says what's wrong
      return setGot({ kind: "error", message: POOL_ERRORS.bad_address });
    }
    setGot({ kind: "loading" });
    fetch(`/api/verdict?pool=${id}&network=${network}`, { signal: AbortSignal.timeout(15_000) })
      .then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, any> }))
      .then((a) => (a.status === 200 || a.body.error in POOL_ERRORS ? a : Promise.reject()))
      .catch(() => import("../lib/live-now").then((m) => m.readPool(id, network)))
      .then(
        (a) => poolOf(a, network),
        () => ({ kind: "error", message: CANT_READ }) as Pool,
      )
      .then(setGot);
  };
  const form = (
    <form className="check" onSubmit={submit} noValidate>
      <fieldset>
        <legend>Network</legend>
        {(["mainnet", "testnet"] as const).map((n) => (
          <label key={n}>
            <input type="radio" name="any-pool-network" checked={network === n} onChange={() => setNetwork(n)} />{" "}
            {n === "mainnet" ? "Mainnet" : "Testnet"}
          </label>
        ))}
      </fieldset>
      <label htmlFor="any-pool">A Blend pool's contract ID</label>
      <input
        id="any-pool"
        ref={field}
        aria-invalid={bad || undefined}
        aria-describedby={bad ? "any-pool-error" : undefined}
        className="mono"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="C…"
        required
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
      />
      <button className="primary" disabled={got.kind === "loading"}>
        Check
      </button>
      <button
        type="button"
        onClick={() => {
          setNetwork("mainnet");
          setText(EXAMPLE_POOL);
        }}
      >
        Fill in an example pool (FixedV2.1)
      </button>
    </form>
  );
  return <CheckAnyPoolPanel got={got} form={form} />;
}
