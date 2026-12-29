import { Pilot } from "./Pilot";
import { PageHead } from "../PageHead";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { Chain, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import { checkPool, type PoolCheck, type PoolRow } from "../../../census/src/pool";
import { FEEDS, type PriceSource, priceSources } from "../../../census/src/prices";
import { jumps, type Locks, priceLocks } from "../../../census/src/lock";
import { lockFit } from "../../../census/src/fit";
import { liveTransport } from "../../../census/src/transport";
import { MAX_POLICIES } from "../../../sdk/src/policy";
import censusJson from "../generated/census.json";
import story from "../generated/story.json";
import thresholdsJson from "../generated/thresholds.json";
import { type Census, STATUS, type Thresholds } from "../lib/data";
import { finish } from "../lib/done";
import { count, date, dateTime, duration, int, pct, usd } from "../lib/format";
import {
  controlOf,
  exits,
  installSteps,
  isPlaceholder,
  keepAndGive,
  moneyLine,
  ownerCalls,
  ROUTE,
  whoSigns,
  why,
} from "../lib/install";
import { isAccount, LOCK, typed } from "../lib/lookup";
import { levelFor, poolPolicies, readable, reserveName } from "../lib/policies";
import { AccountLink, Big, ContractLink, Export, Section, Table } from "../ui";
import { Account, Lenders } from "./Account";
import { fixed, FixedV21 } from "./FixedExample";
import { isConcentrated, RECORDED, type Shares, sharesLine } from "../lib/holders";
import { readShares } from "../lib/shares";
import { Alerts, Level, OwnerCalls, PriceNow, StopFacts } from "./PoolFacts";
import { OWNER_RECORD } from "../lib/owner-record";
import { Owners, Protect } from "./Owners";
import { POOL as COPY } from "./RealCopy";

const thresholds = thresholdsJson as unknown as Thresholds | null;
const snapshot = censusJson as unknown as Census | null;
const sample = snapshot?.pools.find((p) => p.name === "FixedV2.1");
const guardians = (censusJson as unknown as Census | null)?.guardians_known ?? [];
/** Shared between two public servers, with about 15 seconds of waiting in all, before the page says it can't reach the network. */
const TRIES = 5;

const ABSENT = {
  "bad-address": [
    "That isn't a Stellar address",
    "A pool's address starts with C, an account's with G or C. Both have 56 letters and digits. Check that you copied all of it. Never paste a secret key, which starts with S.",
  ],
  "no-contract": [
    "There is no contract at this address",
    "We looked on Stellar's main network. If your pool is on a test network, this page can't read it.",
  ],
} as const;

/** FixedV2.1 and BLNT Fixed: eval/rehearsal ran the lock on a copy of each. */
const COPIED = [
  "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO",
  "CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7",
];

const lending = story.needs && {
  usd: story.needs.supplied_usd,
  pools: story.needs.pools.filter((p) => p.lends).length,
  day: date(Date.parse(story.needs.read_at) / 1000),
};
const picks = story.needs?.picks ?? [],
  own = picks.filter((p) => p.code === "Blend v2").length;

type Prices = PriceSource[] | "failed" | null;
type State =
  | { kind: "idle" | "loading" }
  | { kind: "error"; message: string }
  | { kind: "done"; id: string; check: PoolCheck; ledger: number; at: number };

export function Check({ arg: id }: { arg: string }) {
  const [text, setText] = useState(id);
  const [state, setState] = useState<State>({ kind: "idle" });
  const [prices, setPrices] = useState<Prices>(null);
  const [locks, setLocks] = useState<Locks | null>(null);
  const [shares, setShares] = useState<Shares>(RECORDED);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    setText(id);
    setPrices(null);
    setLocks(null);
    setShares(RECORDED);
    if (!id || isAccount(id)) return setState({ kind: "idle" });
    let stale = false;
    setState({ kind: "loading" });
    (async () => {
      const c = new Chain(liveTransport({}, TRIES, MAINNET_RPC_BACKUP));
      const check = await checkPool(c, id, guardians);
      if (stale) return;
      setState({ kind: "done", id, check, ledger: c.latestLedger, at: Date.now() / 1000 });
      if (check.found) finish("check", `You looked into ${check.row.name}. ${LOCK[lockFit(check.row).lock]}.`);
      if (!check.found || !check.row.oracle) return;
      const p = await priceSources(c, check.row.oracle, check.row.reserves).catch(() => "failed" as const);
      if (stale) return;
      setPrices(p);
      const l = await priceLocks(c, check.row).catch(() => null);
      if (stale) return;
      setLocks(l);
      // The recorded shares stay if this fails. They carry their date.
      if (isConcentrated(id))
        await readShares(c, check.row).then(
          (s) => {
            if (!stale) setShares(s);
          },
          () => {},
        );
    })().catch((e) => !stale && setState({ kind: "error", message: (e as Error).message }));
    return () => {
      stale = true;
    };
  }, [id, attempt]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = typed(text);
    if (next === id) retry();
    else location.hash = `#/check/${encodeURIComponent(next)}`;
  };
  const s = state,
    absent = s.kind === "done" && s.id === id && !s.check.found && s.check.why;
  const account = isAccount(id) || absent === "not-blend"; // another contract, a vault for example, can have a deposit too
  const Head = id ? PoolHead : OpenHead;
  return (
    <>
      {!id && <Owners />}
      <Head>
        {!id ? (
          <h2>2. Check a pool that is open, or where you lend</h2>
        ) : (
          <h1>{account ? "Who checks the price where you lend?" : "Which lock fits your pool?"}</h1>
        )}
        {!id && lending && (
          <Big
            facts={[
              {
                n: `$${(Math.floor(lending.usd / 1e5) / 10).toFixed(1)} million`,
                words: `supplied to the ${lending.pools} pools that lend`,
                beside: `This is the size of the pools, not an amount at risk. Read from Stellar's main network on ${lending.day}. None uses our lock`,
                href: "https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/WHO-NEEDS-IT.md",
              },
            ]}
          />
        )}
        <p className="lede">
          Paste a pool's address, and see if <a href="#/door">our lock</a> fits and what it would check. Or paste the
          address you lend from, and see which pools hold your money and what they check. We read Stellar's main
          network. It needs no wallet and sends no transaction.
        </p>
        <form className="check" onSubmit={submit}>
          <label htmlFor="pool">Address of a pool or an account</label>
          <input
            id="pool"
            className="mono"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="C… or G…"
            required
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
          />
          <button className="primary" disabled={s.kind === "loading"}>
            Check
          </button>
        </form>
        {!account && (
          <>
            <Lenders />
            <nav className="picks" aria-label="Opened pools">
              <span>
                Or pick one: the {own} opened pools we found on Blend's own code, and{" "}
                {picks
                  .filter((p) => p.code !== "Blend v2")
                  .map((p) => p.name)
                  .join(", ")}
                , which lends too but on a changed copy of that code.
              </span>
              {picks.map((p) => (
                <a key={p.id} href={`#/check/${p.id}`} aria-current={p.id === id ? "true" : undefined}>
                  {p.name}
                </a>
              ))}
            </nav>
          </>
        )}
      </Head>
      {!id && <Protect />}
      <div role="status">
        {s.kind === "loading" && (
          <p className="loading">Reading the pool from mainnet. This takes about ten seconds…</p>
        )}
        {absent && absent !== "not-blend" && (
          <div className="answer-box">
            <h2>{ABSENT[absent][0]}</h2>
            <p>{ABSENT[absent][1]}</p>
          </div>
        )}
        {s.kind === "error" && (
          <div className="missing">
            <p>
              <strong>We couldn't read mainnet.</strong> We tried {TRIES} times. This says nothing about the pool.
            </p>
            <p className="mono">{s.message}</p>
            <button onClick={retry}>Try again</button>
          </div>
        )}
      </div>
      {account && <Account key={attempt} id={id} />}
      {!id && snapshot && sample && <Pilot pool={sample} ledger={snapshot.latest_ledger} prices={null} recorded />}
      {s.kind === "done" && s.check.found && (
        <Report
          row={s.check.row}
          ledger={s.ledger}
          at={s.at}
          prices={prices}
          locks={locks}
          shares={shares}
          retry={retry}
        />
      )}
    </>
  );
}

const PoolHead = ({ children }: { children: ReactNode }) => (
  <PageHead tool="check" context="Read-only mainnet">
    {children}
  </PageHead>
);
const OpenHead = ({ children }: { children: ReactNode }) => <section className="open-already">{children}</section>;

export function Report({
  row: p,
  ledger,
  at,
  prices,
  locks,
  shares,
  retry,
}: {
  row: PoolRow;
  ledger: number;
  at: number;
  prices: Prices;
  locks: Locks | null;
  shares: Shares;
  retry: () => void;
}) {
  const list = Array.isArray(prices) ? prices : null;
  const example = fixed?.pool === p.id ? fixed : null;
  const second = Object.fromEntries(
    example?.reserves.flatMap((r) => (r.second_price ? [[r.asset, r.second_price]] : [])) ?? [],
  );
  const level = levelFor(p.id);
  const out = list && thresholds ? poolPolicies(p, list, thresholds.policy, second) : null;
  const withSecond = out?.policies.filter((x) => x.policy.refs.length) ?? [];
  const c = controlOf(p);
  const fit = lockFit(p);
  // Who can sign for a fork's pool, and how, is not ours to publish. The emergency stop was not tested there either.
  const blend = fit.code === "Blend v2";
  const [status, blendName] =
    p.status === null ? [null, null] : (STATUS[p.status] ?? [`Unknown status ${p.status}`, ""]);
  const on = p.status === null ? null : p.status <= 1;
  const steps = installSteps(p, out?.policies.map((x) => x.asset) ?? []);
  const byHand = p.id === OWNER_RECORD.pool;
  const sides = keepAndGive(p),
    leave = exits(p);
  const votes = c?.who.governor;
  /** Assets with a collateral factor of 100%. */
  const full = p.reserves.filter((r) => (r.c_factor ?? 0) >= 1).map((r) => reserveName(r.symbol));
  return (
    <>
      <Section
        id="answer"
        title={p.name}
        note={
          <>
            <p>
              <ContractLink id={p.id} net="public" />
            </p>
            <p>Read from mainnet at ledger {int(ledger)}.</p>
          </>
        }
      >
        <p className="status">
          {LOCK[fit.lock]}
          <small>
            {fit.why}
            {fit.lock === "door+switch" && (
              <>
                {" "}
                <a href="#/door/open-pools">How that works</a>.
              </>
            )}
          </small>
        </p>
        <dl className="rows">
          <div>
            <dt>What it would check</dt>
            <dd>{fit.checks}</dd>
          </div>
          <div>
            <dt>Is borrowing on now?</dt>
            <dd>
              {on === null ? (
                "We couldn't read it."
              ) : (
                <>
                  <strong>{on ? "Yes" : "No"}.</strong> {status}. <small>Blend calls this {blendName}.</small>
                </>
              )}
            </dd>
          </div>
          <div>
            <dt>Signatures it takes</dt>
            <dd>{fit.signatures}</dd>
          </div>
        </dl>
        {fit.lock.startsWith("door") && (
          <p>
            "Fits" means the code and the rights on-chain allow it. It doesn't mean the pool's owners know of Firebreak,
            use it or plan to.
          </p>
        )}
        {fit.lock.startsWith("door") && full.length > 0 && (
          <p>
            <strong>Don't install the lock here yet.</strong> This pool counts{" "}
            {new Intl.ListFormat("en-GB").format(full)} fully as collateral, and then a very high false price gets past
            the lock. The owners have to lower that first.{" "}
            <a href="https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/DOOR.md#limits">The limit</a>
          </p>
        )}
        {COPIED.includes(p.id) && (
          <p>
            We ran the lock on{" "}
            <a href="https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/REHEARSAL.md">a copy of this pool</a>, on
            a test machine, with simulated signatures. The pool's team was not involved.
            {p.id === COPY && (
              <>
                {" "}
                <a href="#/copy">Fake a price on a copy yourself</a>
              </>
            )}
          </p>
        )}
        {p.errors.length > 0 && (
          <div className="missing">
            <p>
              <strong>Some of the pool couldn't be read.</strong>
            </p>
            <p className="mono">{p.errors.join("; ")}</p>
            <button onClick={retry}>Read it again</button>
          </div>
        )}
      </Section>

      <Pilot key={p.id} pool={p} ledger={ledger} prices={list} />
      <Section
        id="money"
        title="How much is in it"
        note={
          p.money && (
            <p>
              Read at ledger {int(p.money.ledger)}, {dateTime(p.money.time)} UTC. Dollar values use the pool's own price
              source.
            </p>
          )
        }
      >
        {p.money ? (
          <>
            <p>{moneyLine(p.money)}</p>
            {isConcentrated(p.id) && (
              <p>
                <strong>It is mostly one position.</strong> {sharesLine(shares)}
              </p>
            )}
            <Table stack label="Money in the pool by asset">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Supplied</th>
                  <th>Borrowed</th>
                  <th>Holds now</th>
                  <th>Supplied, in dollars</th>
                </tr>
              </thead>
              <tbody>
                {p.reserves.map((r) => (
                  <tr key={r.asset}>
                    <td className="lead">{reserveName(r.symbol)}</td>
                    <td data-l="Supplied">{int(r.supplied!)}</td>
                    <td data-l="Borrowed">{int(r.borrowed!)}</td>
                    <td data-l="Holds now">{int(r.held!)}</td>
                    <td data-l="In dollars">{r.price === null ? "Not priced" : usd(r.supplied! * r.price)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <p className="muted">
              Supplied and borrowed include interest. This is the size of the pool. It is not what an attacker could
              take, or what a stop would save.
            </p>
          </>
        ) : (
          <p>We couldn't read all of this pool's balances.</p>
        )}
      </Section>

      <Section
        id="prices"
        title="Where its prices come from"
        note={
          <p>
            The pool asks one contract for prices, <ContractLink id={p.oracle ?? ""} net="public" />. That contract
            usually passes on a price feed. The emergency stop reads the feed itself.
          </p>
        }
      >
        {prices === null && <p className="loading">Reading the price sources…</p>}
        {prices === "failed" && (
          <div className="missing">
            <p>
              <strong>The price sources didn't load.</strong>
            </p>
            <button onClick={retry}>Try again</button>
          </div>
        )}
        {list && (
          <Table stack label="Price source of each asset">
            <thead>
              <tr>
                <th>Asset</th>
                <th>Price source</th>
                <th>The pool's own check</th>
                <th>Could the stop read it?</th>
              </tr>
            </thead>
            <tbody>
              {list.map((x) => (
                <tr key={x.asset}>
                  <td className="lead">{reserveName(p.reserves.find((r) => r.asset === x.asset)?.symbol ?? null)}</td>
                  <td data-l="Price source">
                    <div>
                      {x.kind === "fixed" ? (
                        "None. The pool always counts it as exactly 1."
                      ) : x.kind === "unknown" ? (
                        "We can't tell from the pool's price contract."
                      ) : (
                        <>
                          {FEEDS[x.feed!] ?? "A feed we don't know"}{" "}
                          <small className="nowrap">
                            <ContractLink id={x.feed!} net="public" />
                          </small>
                        </>
                      )}
                    </div>
                  </td>
                  <td data-l="Pool's own check">
                    {x.kind !== "feed"
                      ? "None"
                      : x.max_dev_pct === null
                        ? "Not known"
                        : x.max_dev_pct === 0
                          ? "None"
                          : `Refuses a price more than ${x.max_dev_pct}% from the one before`}
                  </td>
                  <td data-l="Could the stop read it?">{canRead(x, at)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {list && <PriceNow row={p} prices={list} />}
      </Section>

      {blend && (
        <Section
          id="stop-fit"
          title="Could it install the emergency stop?"
          note={
            <p>
              The other tool: it can't refuse one loan, it stops new borrowing for everyone. A pool can have one of the
              two, not both.
            </p>
          }
        >
          <p className="status">
            {
              {
                yes: "This pool could install the emergency stop",
                no: "This pool can't install the emergency stop",
                unclear: "We can't tell if this pool could install the emergency stop",
              }[p.can_install]
            }
            <small>{why(p)}</small>
          </p>
          <dl className="rows">
            {p.install_route && (
              <div>
                <dt>Route</dt>
                <dd>{ROUTE[p.install_route]}.</dd>
              </div>
            )}
            <div>
              <dt>Who has to sign</dt>
              <dd>
                {whoSigns(p)}
                {c && byHand && (
                  <>
                    {" "}
                    <small>
                      Account <AccountLink id={c.id} />
                    </small>
                  </>
                )}
              </dd>
            </div>
            {on === false && p.can_install === "yes" && (
              <div>
                <dt>What that means today</dt>
                <dd>
                  Borrowing is already off, so there is nothing to stop. Installing it would not reopen the pool. The
                  use is that when borrowing comes back, it comes back with an emergency stop.
                </dd>
              </div>
            )}
          </dl>
          {p.can_install === "yes" && (
            <p>
              "Could" means the signatures on-chain allow it. It doesn't mean the pool's owners know of Firebreak, use
              it or plan to{!byHand && ", or that someone still holds the keys"}.
            </p>
          )}
        </Section>
      )}

      {blend && list && locks && <StopFacts row={p} locks={locks} jumps={jumps(p.reserves, list)} />}
      {byHand && <OwnerCalls />}
      {blend && p.can_install !== "no" && <Level level={level} />}

      <Section
        id="today"
        title="What you can do today, without asking anyone"
        note={<p>Shadow means the rule keeps a record and does nothing else.</p>}
      >
        <p>
          You can watch what the emergency stop would have done. This touches nothing: the pool never hears from
          Firebreak, and nobody has to agree or sign.
        </p>
        {list &&
          (list.some(readable) ? (
            <>
              <p>
                Run the recorder from the source code on this pool's price{" "}
                {new Set(list.filter(readable).map((x) => x.feed)).size === 1 ? "feed" : "feeds"}. It reads public
                prices, applies the rule to each new one, and writes the result to a file on your computer.
              </p>
              <pre tabIndex={0}>
                {example
                  ? "cargo run --release -p firebreak-watcher -- shadow-pool \\\n  --out fixed-v2.1.jsonl"
                  : [...new Set(list.filter(readable).map((x) => x.feed!))]
                      .map(
                        (f, i) =>
                          `cargo run --release -p firebreak-watcher -- shadow \\\n  --feed ${f} \\\n  --out shadow-${i + 1}.jsonl`,
                      )
                      .join("\n\n")}
              </pre>
            </>
          ) : (
            <p>The recorder can't read any of this pool's price sources yet.</p>
          ))}
        <p>
          <a href="#/policy">Try the rule on ten months of recorded prices</a> or{" "}
          <a href="#/evidence">see the log we keep ourselves</a>.
        </p>
      </Section>

      {example && <Alerts />}

      <Section
        id="api"
        title="Use it in your app"
        note={<p>Free, no key, open to any website. It runs on a free plan, so it can be slow or unavailable.</p>}
      >
        <p>
          One address tells you what our rule says about this pool's prices right now, as JSON. It only warns. It stops
          nothing, and it doesn't mean the pool uses Firebreak.
        </p>
        <pre tabIndex={0}>{`curl "https://firebreak-stellar.vercel.app/api/verdict?pool=${p.id}"`}</pre>
        <dl className="rows">
          <div>
            <dt>
              <code>ok</code>
            </dt>
            <dd>
              Every price could be read and looks normal to the rule. Attacks the rule doesn't catch look normal too.
            </dd>
          </div>
          <div>
            <dt>
              <code>would_stop</code>
            </dt>
            <dd>At least one price looks wrong. Our rule would stop new borrowing. It can be a false alarm.</dd>
          </div>
          <div>
            <dt>
              <code>cannot_judge</code>
            </dt>
            <dd>
              Something couldn't be read or checked. Treat it as unknown, not as ok. A pool with an asset that has no
              price feed always gets this, so look at each asset too.
            </dd>
          </div>
        </dl>
        <p className="muted">
          Answers can be up to a minute old. The <code>time</code> and <code>ledger</code> in each one say when it was
          read.
        </p>
      </Section>

      {example && <FixedV21 e={example} />}

      {blend && p.can_install === "yes" && p.install_route && (
        <>
          <Section
            id="steps"
            title="How it would be installed"
            note={
              <>
                <p>
                  Addresses in full are real. <mark>&lt;Marked&gt;</mark> ones don't exist yet, or are yours to choose.
                </p>
                {c && (votes || byHand) && (
                  <p>
                    The owners here are {votes ? "the voters of governor" : "the signers of account"}{" "}
                    <AccountLink id={c.id} />.
                  </p>
                )}
              </>
            }
          >
            <div className="missing">
              <p>
                <strong>Don't do this with real deposits yet.</strong> Firebreak is unaudited and has no contracts on
                mainnet. This list shows what it would take.
                {example && " For this pool we recommend stopping at the Shadow step."}
              </p>
            </div>
            {out && (
              <>
                <p>
                  The owners make {ownerCalls(steps, out.policies.length)} in total.{votes && " Each one is a vote."}
                </p>
                <ol className="try calls">
                  {steps.map((s, i) => (
                    <li key={i}>
                      <h3>
                        {s.title ?? (
                          <>
                            {s.who}: <code>{s.call}</code> on the {s.on}
                          </>
                        )}
                      </h3>
                      <p>{s.what}</p>
                      <dl>
                        {s.id && (
                          <div>
                            <dt>contract</dt>
                            <dd>{s.id}</dd>
                          </div>
                        )}
                        {s.args.map(([k, v]) => (
                          <div key={k + v}>
                            <dt>{k}</dt>
                            <dd>{isPlaceholder(v) ? <mark>{v}</mark> : v}</dd>
                          </div>
                        ))}
                      </dl>
                      {s.command && <pre tabIndex={0}>{s.command}</pre>}
                    </li>
                  ))}
                </ol>
              </>
            )}
            {!out && <p className="loading">The list needs the price sources first.</p>}
          </Section>
          <Section id="trade" title="What the owners keep, and what they give up">
            <div className="pair">
              <div>
                <h3>Keep</h3>
                <ul>
                  {sides.keep.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h3>Give up</h3>
                <ul>
                  {sides.give.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h3>To overrule Firebreak</h3>
                <p>
                  If they only reopen the pool, anyone can freeze it again while the price still looks wrong. So, in
                  this order:
                </p>
                <ol>
                  {leave.overrule.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ol>
              </div>
              <div>
                <h3>To take control back</h3>
                <ol>
                  {leave.takeBack.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ol>
              </div>
            </div>
          </Section>
        </>
      )}

      {blend && out && thresholds && (
        <Section
          id="file"
          title="A policy file for this pool"
          note={<p>Checked here with the same rules the contract applies when a policy is set.</p>}
        >
          {out.policies.length === 0 ? (
            <p>
              None of this pool's price sources can be read by the emergency stop, so there is nothing to write a policy
              for.
            </p>
          ) : (
            <>
              <p>
                {count(out.policies.length, "policy", "policies")}, one per asset, with our tested numbers: stop when a
                price is more than {pct(thresholds.policy.max_dev_bps)} from the median of the last{" "}
                {thresholds.policy.records}. Treat them as a starting point. On rarely traded assets this rule stops too
                often, and even XLM had false alarms. <a href="#/evidence">See the results</a>.
              </p>
              {withSecond.map((x) => (
                <p key={x.asset}>
                  {x.reserve} only trips when a second price, {FEEDS[second[x.asset]] ?? second[x.asset]}, disagrees
                  with the feed by more than {pct(x.policy.ref_max_dev_bps)}.
                </p>
              ))}
              <p>
                {withSecond.length ? "The other assets have" : "The file has"} no second price. You can add up to four
                per asset, and three or more is better: with none, a small price drop that is held for an hour can stop
                a healthy pool until the owners act.
              </p>
              <p>
                It asks for level {level}, which stops{" "}
                {level === 4 ? "new borrowing, deposits and collateral" : "new borrowing only"}.{" "}
                {p.can_install !== "no" && (
                  <a
                    href={`#/check/${p.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      document.getElementById("level")?.scrollIntoView();
                    }}
                  >
                    What that means
                  </a>
                )}
              </p>
              {list!.length > out.policies.length && (
                <p>
                  Left out, because there is no feed the emergency stop can read:{" "}
                  {list!
                    .filter((x) => !readable(x))
                    .map((x) => reserveName(p.reserves.find((r) => r.asset === x.asset)?.symbol ?? null))
                    .join(", ")}
                  .
                </p>
              )}
              {out.policies.length > MAX_POLICIES && (
                <p>
                  <strong>The contract takes at most {MAX_POLICIES} policies per pool.</strong> Remove some before you
                  use this file.
                </p>
              )}
              <Export
                name={`firebreak-policy-${p.name.replace(/\W+/g, "-")}.json`}
                problems={out.problems}
                data={{
                  example: example
                    ? `${example.label.join(". ")}. Recommendation: Shadow only.`
                    : "Starting values. Not endorsed by the pool's owners. Every policy starts in Shadow.",
                  network: "mainnet",
                  mode: "Shadow",
                  pool: p.id,
                  read_at_ledger: ledger,
                  policies: out.policies,
                }}
              />
            </>
          )}
        </Section>
      )}
    </>
  );
}

function canRead(x: PriceSource, now: number): string {
  if (x.kind === "fixed") return "There is nothing to check";
  if (x.kind === "unknown") return "We can't tell";
  if (x.rounds === null) return "No. The feed doesn't answer the standard question for recent prices";
  if (!readable(x)) return `No. It gave only ${count(x.rounds, "recent price")}`;
  return `Yes. The newest price was ${duration(Math.max(0, now - x.newest_ts!))} old`;
}
