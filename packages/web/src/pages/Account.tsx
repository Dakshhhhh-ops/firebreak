import { useEffect, useState } from "react";
import { type AccountCheck, checkAccount, type InPool } from "../../../census/src/account";
import { MAINNET_RPC, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import { lockFit } from "../../../census/src/fit";
import { OPENED_POOLS } from "../../../census/src/pool";
import { liveTransport } from "../../../census/src/transport";
import { STATUS } from "../lib/data";
import { finish } from "../lib/done";
import { int, usd } from "../lib/format";
import { LENDER } from "../lib/holders";
import { covers, hasOneFeed, headline, isAccount, list, LOCK, NO_SECOND, priceChecks } from "../lib/lookup";
import { reserveName } from "../lib/policies";
import { AccountLink, ContractLink, Section, Table } from "../ui";

const TRIES = 5;

/** Small deposits must not round to 0. */
const amount = (n: number) =>
  n >= 1 || n === 0
    ? n.toLocaleString("en-US", { maximumFractionDigits: 2 })
    : n.toLocaleString("en-US", { maximumSignificantDigits: 3, maximumFractionDigits: 7 });
const worth = (n: number, price: number | null) =>
  n === 0 ? "" : price === null ? "no price" : n * price < 1 ? "under $1" : usd(n * price);

export const Lenders = () => (
  <p>
    No address at hand?{" "}
    <button
      onClick={() => {
        location.hash = `#/check/${LENDER}`;
      }}
    >
      See what a public vault has
    </button>
  </p>
);

type State =
  { kind: "loading"; found: string[] } | { kind: "error"; message: string } | { kind: "done"; check: AccountCheck };

export function Account({ id }: { id: string }) {
  const [state, setState] = useState<State>({ kind: "loading", found: [] });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let stale = false;
    const show = (s: State) => {
      if (!stale) setState(s);
    };
    show({ kind: "loading", found: [] });
    checkAccount(liveTransport({}, TRIES, MAINNET_RPC), MAINNET_RPC_BACKUP, id, (found) =>
      show({ kind: "loading", found }),
    ).then(
      (check) => {
        show({ kind: "done", check });
        if (!stale) finish("check", `You looked for an address in ${OPENED_POOLS.length} real pools.`);
      },
      (e) => show({ kind: "error", message: (e as Error).message }),
    );
    return () => {
      stale = true;
    };
  }, [id, attempt]);
  return <Answer id={id} state={state} retry={() => setAttempt((n) => n + 1)} />;
}

export function Answer({ id, state: s, retry }: { id: string; state: State; retry: () => void }) {
  const failed = s.kind === "done" ? s.check.failed : [];
  const [first, second] = s.kind === "done" ? headline(s.check) : ["", ""];
  return (
    <>
      <div role="status">
        {s.kind === "loading" && (
          <p className="loading">
            {s.found.length
              ? `Found something in ${list(s.found)}. Reading what it checks. This takes 5 to 25 seconds…`
              : `Looking for this account in ${OPENED_POOLS.length} pools on mainnet…`}
          </p>
        )}
        {s.kind === "error" && (
          <div className="missing">
            <p>
              <strong>We couldn't read mainnet.</strong> We tried {TRIES} times. This says nothing about the account.
            </p>
            <p className="mono">{s.message}</p>
            <button onClick={retry}>Try again</button>
          </div>
        )}
        {s.kind === "done" && (
          <div className="answer-box">
            <h2>{first}</h2>
            <p>{second}</p>
          </div>
        )}
        {failed.length > 0 && (
          <div className="missing">
            <p>
              <strong>Not read:</strong> {list(failed.map((x) => x.name))}. This answer is not complete.
            </p>
            <button onClick={retry}>Read them again</button>
          </div>
        )}
      </div>
      {s.kind === "done" && s.check.found.map((p) => <OnePool key={p.id} p={p} retry={retry} />)}
      {s.kind === "done" && (
        <Section
          id="read"
          title="What we read, and what we didn't"
          note={
            <>
              <p>
                {isAccount(id) ? "Account" : "Contract"} <AccountLink id={id} />
              </p>
              <p>Read from mainnet at ledger {int(s.check.ledger)}.</p>
            </>
          }
        >
          {!isAccount(id) && (
            <p>
              This contract is not a pool we know, so we looked it up as an account. If you meant a pool: Blend v1 and
              other lending contracts are not covered.
            </p>
          )}
          <p>
            <strong>We don't store the address.</strong> Your browser asks two public Stellar servers directly, and they
            see it. It also stays in this page's link and in your browser's history.
          </p>
          <p>
            Not read: money that insures a pool, deposits that a vault made for you, and lending outside these pools.
            Blent Covered Pool is left out, because a script opens and closes it by the clock.
          </p>
          <details>
            <summary>The pools we read</summary>
            <p>{list(OPENED_POOLS.filter(([, x]) => !failed.some((f) => f.id === x)).map(([name]) => name))}</p>
          </details>
        </Section>
      )}
      {s.kind === "done" && (
        <Section
          id="api"
          title="Use it in your app"
          note={<p>Free, no key, open to any website. It runs on a free plan, so it can be slow or unavailable.</p>}
        >
          <p>The same answer as JSON, for wallets and explorers:</p>
          <pre tabIndex={0}>{`curl "https://firebreak-stellar.vercel.app/api/account?address=${id}"`}</pre>
          <p className="muted">
            Our code doesn't log the address. It is in the web address of the request, so our host, Vercel, sees it and
            may log it. It also keeps a good answer for up to a minute.
          </p>
        </Section>
      )}
    </>
  );
}

function OnePool({ p, retry }: { p: InPool; retry: () => void }) {
  const fit = p.row && lockFit(p.row),
    owes = p.holdings.some((h) => h.borrowed > 0);
  const again = (what: string) => (
    <>
      We couldn't read {what}. <button onClick={retry}>Try again</button>
    </>
  );
  return (
    <Section
      id={p.id}
      title={p.name}
      note={
        <>
          <p>
            <ContractLink id={p.id} net="public" />
          </p>
          <p>
            <a href={`#/check/${p.id}`}>Everything we read about this pool</a>
          </p>
        </>
      }
    >
      <Table stack label={`What this account has in ${p.name}`}>
        <thead>
          <tr>
            <th>Token</th>
            <th>Lent</th>
            <th>Borrowed</th>
          </tr>
        </thead>
        <tbody>
          {p.holdings.map((h) => (
            <tr key={h.asset}>
              <td className="lead">{reserveName(h.symbol)}</td>
              {(
                [
                  ["Lent", h.lent],
                  ["Borrowed", h.borrowed],
                ] as const
              ).map(([name, n]) => (
                <td key={name} data-l={name}>
                  <div>
                    {amount(n)} <small>{worth(n, h.price)}</small>
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="muted">With interest. Lent includes collateral. Dollars are at the pool's own price.</p>
      <dl className="rows">
        <div>
          <dt>Does it lend today?</dt>
          <dd>
            <strong>{p.status < 2 ? "Yes" : "No"}.</strong> {STATUS[p.status]?.[0] ?? `Unknown status ${p.status}`}.
          </dd>
        </div>
        <div>
          <dt>How it checks a price</dt>
          <dd>
            {p.prices ? (
              <>
                <ul className="plain">
                  {priceChecks(p.prices).map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
                {hasOneFeed(p.prices) && NO_SECOND}
              </>
            ) : (
              again("where its prices come from")
            )}
          </dd>
        </div>
        <div>
          <dt>Would our lock fit?</dt>
          <dd>
            {fit ? (
              <>
                <strong>{LOCK[fit.lock]}.</strong> {fit.why} It is not installed there: no pool uses Firebreak, and no
                team has agreed to it.
              </>
            ) : (
              again("enough to tell")
            )}
          </dd>
        </div>
        {fit && (
          <div>
            <dt>What the lock would check, and what not</dt>
            <dd>{covers(fit)}</dd>
          </div>
        )}
        {owes && (
          <div>
            <dt>The debt here</dt>
            <dd>A false price could also start a liquidation of this account's collateral.</dd>
          </div>
        )}
      </dl>
    </Section>
  );
}
