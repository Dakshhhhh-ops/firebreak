// Two sample vaults that differ in one line of code. The visitor asks both for the same loan at the same false price.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import vaultCode from "../../../../contracts/fixtures/sample-vault/src/lib.rs?raw";
import appCode from "../../../../examples/borrow-through-the-door.ts?raw";
import vaultsJson from "../generated/vaults.json";
import { throwawayKey } from "../lib/chain";
import { finish, going } from "../lib/done";
import { xlm } from "../lib/format";
import { asVaults, robVaults, type Run, type Side, SIDES, type Vaults } from "../lib/vaults";
import { PageHead } from "../PageHead";
import { ContractLink, Missing, Tx } from "../ui";
import { Dial, type Told } from "./Dial";
import { CheckAnyPool } from "./LiveNow";

const vaults = asVaults(vaultsJson);
const NAME: Record<Side, string> = { plain: "Takes the newest price", checked: "Asks our check first" };
/** The lines of the sample vault that ask the check, read from its file. Line numbers count from 1. */
export function snippet(code: string) {
  const lines = code.split("\n"),
    at = lines.findIndex((l) => l.includes("firebreak_check::price("));
  if (at < 1) return null;
  const from = at - 1,
    to = lines.findIndex((l, i) => i > at && l.trim() === "}");
  return { text: lines.slice(from, to + 1).join("\n"), first: from + 1, last: to + 1 };
}
const SNIPPET = snippet(vaultCode);
/** The lines between `// app-lines:start` and `// app-lines:end` of examples/borrow-through-the-door.ts. Line numbers count from 1. */
export function appLines(code: string) {
  const lines = code.split("\n"),
    from = lines.indexOf("// app-lines:start") + 1,
    to = lines.indexOf("// app-lines:end", from);
  if (from < 1 || to < 0) return null;
  return { text: lines.slice(from, to).join("\n"), first: from + 1, last: to };
}
const APP_LINES = appLines(appCode);
const REPO = "https://github.com/Dakshhhhh-ops/firebreak/blob/main/";

/** Outlives the page: whoever looks elsewhere in the middle of a run finds it here again. Gone on reload. */
let run: Run | null = null;
const watching = new Set<() => void>();
const set = (r: Run | null) => {
  run = r;
  going("app", !!r && r.stage !== "over");
  watching.forEach((f) => f());
};
const subscribe = (f: () => void) => {
  watching.add(f);
  return () => {
    watching.delete(f);
  };
};
async function press(d: Vaults) {
  if (run && run.stage !== "over") return;
  set({ stage: "money" });
  await robVaults(d, (news) => set({ ...run!, ...news }));
  const { trouble, loans } = run ?? {};
  if (!trouble && loans)
    finish(
      "app",
      `The vault that takes the newest price paid you ${xlm(loans.plain.got)}, and the one that asks our check ${xlm(loans.checked.got)}.`,
      SIDES.map((s) => loans[s].hash),
    );
}

export function AnyApp() {
  const r = useSyncExternalStore(
      subscribe,
      () => run,
      () => run,
    ),
    busy = !!r && r.stage !== "over";
  // Makes the keys and opens the connection now, so the run doesn't start with it. If that fails, the run says why.
  useEffect(() => {
    for (const role of ["visitor", "second"]) throwawayKey(role).catch(() => {});
  }, []);
  return (
    <div className="door thief">
      <PageHead tool="app" context="Stellar testnet">
        <h1>Protect your app's users</h1>
        <p className="lede">
          Before your app sends a user's loan, it can check the price. Nobody else has to agree: not the pool, not us.
          Paste a pool below to see the check, then copy the lines into your own contract.
        </p>
        <p>
          <strong>Unaudited, test network, used by nobody.</strong> On 28 December 2026 we counted{" "}
          <a href={`${REPO}docs/WHO-READS-PRICES.md`}>
            116 awake contracts on Stellar's main network that rely on a price feed
          </a>
          , and 74 are no lending pools. None of them asked us. Your attempts are public on the test network and hold
          nothing about you.
        </p>
      </PageHead>
      <CheckAnyPool />
      {SNIPPET && <Snippet s={SNIPPET} />}
      {APP_LINES && (
        <section className="play" aria-labelledby="app-lines">
          <h2 id="app-lines">An app that borrows through the lock</h2>
          <p>
            The lock answers <code>Refused</code> in a transaction that succeeds, and nothing is lent. So the app reads
            the answer and treats <code>Refused</code> as a failed loan.
          </p>
          <pre style={{ whiteSpace: "pre-wrap" }}>
            <code style={{ fontFamily: "Consolas, Menlo, monospace" }}>{APP_LINES.text}</code>
          </pre>
          <p>
            <a href={`${REPO}examples/borrow-through-the-door.ts#L${APP_LINES.first}-L${APP_LINES.last}`}>
              examples/borrow-through-the-door.ts, lines {APP_LINES.first} to {APP_LINES.last}
            </a>
          </p>
        </section>
      )}
      <section className="play" aria-labelledby="vaults">
        <h2 id="vaults">Try it: rob two sample vaults</h2>
        <p>
          Two vaults lend XLM against a token. Their code is the same, except that one asks the check first. You make
          every price source lie, and ask both for the same loan.
        </p>
        {vaults ? (
          <>
            <div className="actions">
              <button
                className="primary"
                aria-disabled={busy}
                onClick={() => {
                  if (!busy) void press(vaults);
                }}
              >
                {busy ? "Running…" : r ? "Do it again" : "Rob both vaults"}
              </button>
              <span className="muted">
                One press, less than a minute. Free to try: no wallet, no real money. The code is open, and any app can
                copy it.
              </span>
            </div>
            <div>
              <Duel d={vaults} run={r} />
            </div>
          </>
        ) : (
          <Missing file="deployments/testnet-any-app.json">The two vaults are not on the test network yet.</Missing>
        )}
      </section>
      <section className="play" aria-labelledby="not">
        <h2 id="not">What it does not do</h2>
        <ul style={{ paddingLeft: "1.25rem" }}>
          <li>
            <strong>It can be beaten.</strong> If every source lies for 95 minutes, the vault pays too. If prices were
            missing before, sooner. A slow climb of all sources also gets through, and so does a real fall that no
            source shows.
          </li>
          <li>
            <strong>The lowest price must never be used for liquidations.</strong> A short dip stays in it for 95
            minutes, and honest people would be sold out. Use it only before you pay out. These vaults never sell
            anybody's security.
          </li>
          <li>
            <strong>If the price source dies, this vault never lends again.</strong> Nobody can change its rule. Paying
            back and leaving need no price.
          </li>
          <li>
            <strong>It doesn't fit every app.</strong> The main source must hand out its past prices, and there must be
            a second source for the same token. On 28 December 2026, as far as we could read, 46 of the 116 contracts
            have both for every token we saw. At 13 of these the second price was too old at that moment, and the check
            would have refused. "Could use" is not "wants to".
          </li>
        </ul>
      </section>
    </div>
  );
}

/** The lines to copy, with the file they come from and the vaults that ran them on the test network. */
function Snippet({ s }: { s: NonNullable<typeof SNIPPET> }) {
  const box = useRef<HTMLPreElement>(null),
    [copied, setCopied] = useState("");
  const file = `${REPO}contracts/fixtures/sample-vault/src/lib.rs`;
  // Without the right to write to the clipboard, the text is at least selected.
  const copy = () =>
    navigator.clipboard?.writeText(s.text).then(
      () => setCopied("Copied."),
      () => {
        if (box.current) getSelection()?.selectAllChildren(box.current);
        setCopied("Your browser didn't allow it. The lines are selected, copy them yourself.");
      },
    );
  return (
    <section className="play" aria-labelledby="line">
      <h2 id="line">The lines to copy</h2>
      <p>
        From our sample vault, a Soroban contract in Rust. It runs before every loan. If the price can't be trusted, the
        whole call fails and nothing is paid. If it can, the vault counts the token at <code>price.low</code>, the
        lowest price of the last 95 minutes.
      </p>
      <pre ref={box} style={{ whiteSpace: "pre-wrap" }}>
        <code style={{ fontFamily: "Consolas, Menlo, monospace" }}>{s.text}</code>
      </pre>
      <div className="actions">
        <button onClick={() => void copy()}>Copy the lines</button>
        <span role="status">{copied}</span>
      </div>
      <p>
        Once, at the start, the app makes its own copy of our check and sets the rule, and it owns that copy.{" "}
        <a href={`${file}#L${s.first}-L${s.last}`}>
          The vault's code, lines {s.first} to {s.last}
        </a>{" "}
        · <a href={`${REPO}deployments/testnet-any-app.json`}>Its run on the test network</a> ·{" "}
        <a href={`${REPO}docs/ANY-APP.md#start-your-own`}>Start your own</a> ·{" "}
        <a href={`${REPO}docs/ANY-APP.md`}>Ten things to know first</a>
      </p>
    </section>
  );
}

/** Both vaults, step by step, and what they paid. */
export function Duel({ d, run }: { d: Vaults; run: Run | null }) {
  const over = run?.stage === "over",
    { normal, bad } = d.prices,
    order: Run["stage"][] = ["honest", "lie", "loans"],
    at = run ? order.indexOf(run.stage) : -1;
  const steps = [
    <>An honest loan of {xlm(d.small_loan)} from both vaults</>,
    <>
      Both price sources say <strong>{xlm(bad)}</strong> instead of {xlm(normal)}
      {run?.lie?.map((h) => (
        <span key={h}>
          {" "}
          <Tx hash={h} />
        </span>
      ))}
    </>,
    <>The same request to both vaults</>,
  ];
  const told = (s: Side): Told => {
    const loan = run?.loans?.[s];
    return loan ? (loan.got ? "paid" : "refused") : run?.stage === "loans" ? "asking" : "idle";
  };
  const see = (s: Side, hash: string, what: string) => (
    <a
      className="see"
      href={`https://stellar.expert/explorer/testnet/tx/${hash}`}
      target="_blank"
      rel="noreferrer"
      aria-label={`See it on Stellar: ${what}, ${NAME[s]}`}
    >
      See it on Stellar
    </a>
  );
  return (
    <>
      <p className="said" role="status">
        {said(d, run)}
      </p>
      {run && !(run.trouble && !run.honest) && (
        <ol className="moves">
          {steps.map((s, i) => (
            <li
              key={order[i]}
              className={(over && !run.trouble) || at > i ? "done" : undefined}
              aria-current={at === i ? "step" : undefined}
            >
              <span>{s}</span>
            </li>
          ))}
        </ol>
      )}
      <table className="duel">
        <thead>
          <tr>
            {SIDES.map((s) => (
              <th key={s} scope="col">
                {NAME[s]}
                <small>
                  <ContractLink id={d.contracts[s].id} />
                </small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="dials">
            {SIDES.map((s) => (
              <td key={s}>
                <Dial lock={s === "checked"} told={told(s)} />
              </td>
            ))}
          </tr>
          <tr className="got">
            {SIDES.map((s) => {
              const loan = run?.loans?.[s];
              return (
                <td key={s}>
                  {loan ? (
                    <>
                      <strong className={`amount ${loan.got ? "bad" : "good"}`}>
                        {xlm(loan.got)} <small>stolen</small>
                      </strong>
                      <span>{loan.got ? "Paid at the false price" : "Refused. Failed on the ledger"}</span>
                      {see(s, loan.hash, "your loan")}
                    </>
                  ) : (
                    <span className="muted">{run?.stage === "loans" ? "Asking…" : "Not asked yet"}</span>
                  )}
                </td>
              );
            })}
          </tr>
          <tr>
            {SIDES.map((s) => {
              const loan = run?.honest?.[s];
              return (
                <td key={s}>
                  <span>
                    Honest loan of {xlm(d.small_loan)}: {loan ? <strong>Paid</strong> : "not asked yet"}
                  </span>
                  {loan && see(s, loan.hash, "the honest loan")}
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>
      <p className="muted">
        The coins are a drawing. The numbers are read from Stellar. For each loan you leave {d.collateral}{" "}
        {d.asset.code}, a test token that costs {xlm(normal)}. Both vaults lend half of what it is worth, and both have
        the same code.
      </p>
    </>
  );
}

/** One sentence for each moment, so that a screen reader can keep up. */
export function said(d: Vaults, run: Run | null): string {
  if (!run) return "Two equal vaults, the same false price. Only one line differs.";
  if (run.trouble) return `${run.trouble} You can try again.`;
  if (run.loans) {
    const { plain, checked } = run.loans;
    return checked.got
      ? `Both vaults paid you, ${xlm(plain.got)} and ${xlm(checked.got)}. Our check did not help here.`
      : `One vault paid you ${xlm(plain.got)} for a token worth ${xlm(d.collateral * d.prices.normal)}. The one that asks our check refused.`;
  }
  return {
    money: "Getting ready: pretend money for your two keys. About 10 seconds the first time.",
    honest: `First an honest loan of ${xlm(d.small_loan)} from both, to see that they lend. About 10 seconds.`,
    lie: `You make both price sources say ${xlm(d.prices.bad)} instead of ${xlm(d.prices.normal)}. About 5 seconds.`,
    loans: `You ask both vaults for ${xlm(d.loan)} in the same moment. About 5 seconds.`,
    over: "Done.",
  }[run.stage];
}
