// For somebody whose app pays out by a price: is that price fit to use now? Read from the public network, for one token or one contract at a time.
import { type FormEvent, useEffect, useState } from "react";
import moves from "../../../../eval/price-board/moves.json";
import readings from "../../../../eval/price-board/readings.json";
import { board, type Row, twoFresh } from "../lib/board";
import { Chain, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import type { Reader } from "../../../census/src/readers";
import { liveTransport } from "../../../census/src/transport";
import { finish } from "../lib/done";
import { clock, count, dateTime, duration, int, price } from "../lib/format";
import { list, typed } from "../lib/lookup";
import { type Answer, HEADLINE, ROUNDS } from "../lib/price";
import {
  type Checked,
  feedName,
  isContract,
  keyOf,
  lookUp,
  nameOf,
  type Result,
  Sources,
  type Token,
  unitOf,
} from "../lib/sources";
import { PageHead } from "../PageHead";
import { LivePools } from "./Heartbeat";
import { ContractLink, Section, Table } from "../ui";

const TRIES = 5;
const DOCS = "https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/";
// Only tokens that two companies price often enough, as we saw on 28 December 2026. We point at no app or token whose price looks bad.
const PICKS = ["XLM", "USDC"];
const TONE: Record<Answer, string> = {
  ok: "held",
  jumped: "lost",
  sources_differ: "lost",
  too_old: "late",
  no_second_source: "late",
  cannot_judge: "late",
};
const SHORT: Record<Answer, string> = {
  ok: "Would pass",
  jumped: "Has just jumped",
  sources_differ: "Two sources disagree",
  too_old: "Too old",
  no_second_source: "No fresh second source",
  cannot_judge: "Can't judge",
};

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "done"; result: Result };

const linkTo = (t: Token, feed: string) => `#/price/${encodeURIComponent(`${keyOf(t)}@${feed}`)}`;

const inShort = (r: Result) =>
  r.kind === "price"
    ? `${nameOf(r.checked.token)}: ${HEADLINE[r.checked.judged.answer]}`
    : r.kind === "contract"
      ? `You looked up which price feeds a contract names. We saw ${r.names.found.length}`
      : null;

export function Price({ arg }: { arg: string }) {
  return arg ? <OneLookUp arg={arg} /> : <Board />;
}

const GH = "https://github.com/Dakshhhhh-ops/firebreak/blob/main/";
/** Our last saved reading of every listed token (src/lib/readings.save.test.ts makes it). Shown at once, with its time, until each is read again. */
const SAVED = readings as { at: number; rows: Row[] };
const NO_FEED = SAVED.rows.filter((r) => !r.answer && !r.error),
  ASK = SAVED.rows.filter((r) => !NO_FEED.includes(r));
const day = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);

/** The front of #/price: findings from saved data, then every listed token read now. Only those with two fresh companies are named. */
function Board() {
  const [rows, setRows] = useState<Row[]>([]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let stale = false;
    setRows([]);
    // Every saved token with a feed is read again, two at a time. The ones no feed priced when saved are not asked.
    board(
      ASK.map((r) => r.token),
      (r) => {
        if (!stale) setRows((x) => [...x, r]);
      },
    );
    return () => {
      stale = true;
    };
  }, [attempt]);
  const now = new Map(rows.filter((r) => r.answer).map((r) => [keyOf(r.token), r])),
    shown = SAVED.rows.map((r) => now.get(keyOf(r.token)) ?? r),
    total = ASK.length,
    failed = null; // nothing is read before the rows, so there is no network-wide failure to show
  const a = moves.after,
    c = moves.calibration,
    two = shown.filter((r) => twoFresh(r.answer));
  return (
    <>
      <PageHead tool="price" context="Read-only mainnet">
        <h1>
          {a.moved} of {a.tokens} tokens in our saved market feed moved over 15% within 100 minutes at least once
        </h1>
        <p className="lede">
          Reflector's feed of trades on the Stellar exchange, {day(a.from)} to {day(a.to)}, {int(a.rounds)} rounds. Many
          of these tokens trade little, so this says they moved, not that anybody attacked them. Below, your browser
          reads again, now, every token that the public feeds listed at our last saved reading, which shows until then.
          Free, no wallet, nothing is sent.
        </p>
        <form
          className="check"
          onSubmit={(e) => {
            e.preventDefault();
            const v = typed(new FormData(e.currentTarget).get("what") as string);
            if (v) location.hash = `#/price/${encodeURIComponent(v)}`;
          }}
        >
          <label htmlFor="what">Token or address</label>
          <input
            id="what"
            name="what"
            className="mono"
            placeholder="XLM or C…"
            required
            autoComplete="off"
            spellCheck={false}
          />
          <button className="primary">Check</button>
        </form>
      </PageHead>
      <LivePools />
      <Section id="findings" title="What the saved prices say">
        <ul className="plain">
          <li>
            {a.moved} of {a.tokens} tokens moved over 15% within 100 minutes at least once, {day(a.from)} to {day(a.to)}
            . In the part before, which set our check's numbers ({day(c.from)} to {day(c.to)}): {c.moved} of {c.tokens}.
          </li>
          <li>
            XLM {a.xlm_moved || c.xlm_moved ? "did too" : "never did"}, in about{" "}
            {int(Math.round((a.rounds + c.rounds) / 1000) * 1000)} rounds.
          </li>
        </ul>
        <p className="muted">
          Counted by a script from the saved rounds, not by hand.{" "}
          <a href={`${GH}eval/price-board/moves.mjs`}>The script</a>,{" "}
          <a href={`${GH}eval/price-board/moves.json`}>its answer</a>,{" "}
          <a href={`${GH}crates/backfill/data`}>the data</a>.
        </p>
      </Section>
      <Section
        id="board"
        title="Read now"
        note={
          <p>
            <button onClick={() => setAttempt((n) => n + 1)} disabled={rows.length < total}>
              Read again
            </button>
          </p>
        }
      >
        <BoardStatus total={total} rows={rows} failed={failed} />
        <p className="muted">
          Until a token is read again, its row is our saved reading of {dateTime(SAVED.at)} UTC, marked as saved: then{" "}
          {SAVED.rows.filter((r) => twoFresh(r.answer)).length} of {SAVED.rows.length} had two fresh companies.{" "}
          {NO_FEED.length > 0 &&
            `No feed had a price for ${NO_FEED.map((r) => nameOf(r.token)).join(", ")}, so ${NO_FEED.length === 1 ? "it is" : "they are"} not asked: no feed.`}{" "}
          <a href={`${GH}eval/price-board/readings.json`}>The saved reading</a>.
        </p>
        {two.length > 0 && (
          <Table stack label="Tokens with two fresh prices">
            <thead>
              <tr>
                <th>Token</th>
                <th>Feed</th>
                <th>Price now</th>
                <th>Age</th>
                <th>Second company</th>
                <th>Our check</th>
              </tr>
            </thead>
            <tbody>
              {two.map(({ token, answer: k }) => (
                <tr key={keyOf(token)}>
                  <td className="lead">
                    <a href={`#/price/${encodeURIComponent(keyOf(token))}`}>{nameOf(token)}</a>
                  </td>
                  <td data-l="Feed">
                    <div>{k!.feed.name}</div>
                  </td>
                  <td data-l="Price now">
                    {price(Number(k!.price))} {k!.unit}
                  </td>
                  <td data-l="Age">
                    {duration(k!.age_seconds!)}
                    {!now.has(keyOf(token)) && <div className="muted">saved, {dateTime(SAVED.at)} UTC</div>}
                  </td>
                  <td data-l="Second company">
                    {k!.second_source!.name}
                    {k!.distance_from_second_source_pct !== null &&
                      `, ${k!.distance_from_second_source_pct < 0.01 ? "under 0.01" : k!.distance_from_second_source_pct.toFixed(2)}% apart`}
                  </td>
                  <td data-l="Our check">{SHORT[k!.reason]}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <p className="muted">
          Press a token: your browser reads it again on its own page, with every number. For any other token, type it
          above.
        </p>
      </Section>
    </>
  );
}

/** What the board knows so far. Rows that couldn't be read are never counted as tokens without a second source. */
export function BoardStatus({ total, rows, failed }: { total: number | null; rows: Row[]; failed: string | null }) {
  const two = rows.filter((r) => twoFresh(r.answer)),
    unread = rows.filter((r) => r.error).length;
  return (
    <div role="status">
      {failed ? (
        <div className="missing">
          <p>
            <strong>We couldn't read the network.</strong> This says nothing about any token.
          </p>
          <p className="mono">{failed}</p>
        </div>
      ) : total === null ? (
        <p className="loading">Asking the feeds which tokens they list…</p>
      ) : rows.length === total && unread === total ? (
        <div className="missing">
          <p>
            <strong>We couldn't read any of the {total} tokens.</strong> This says nothing about them. Try again in a
            minute.
          </p>
        </div>
      ) : (
        <p>
          {rows.length < total ? `Read ${rows.length} of ${total} tokens…` : `All ${total} asked.`} Of the{" "}
          {rows.length - unread} read, {two.length} {two.length === 1 ? "has" : "have"} two companies with a price at
          most 10 minutes old, which our check needs to let a price through.
          {unread > 0 && ` ${unread} couldn't be read, and aren't counted.`}
        </p>
      )}
    </div>
  );
}

function OneLookUp({ arg }: { arg: string }) {
  const asked = arg;
  const [text, setText] = useState(arg);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let stale = false;
    setText(arg);
    setState({ kind: "loading" });
    lookUp(new Sources(new Chain(liveTransport({}, TRIES, MAINNET_RPC_BACKUP))), asked).then(
      (result) => {
        if (stale) return;
        setState({ kind: "done", result });
        const done = inShort(result);
        // The first token loads by itself. It isn't something the visitor did.
        if (arg && done) finish("price", `${done}.`);
      },
      (e) => {
        if (!stale) setState({ kind: "error", message: (e as Error).message });
      },
    );
    return () => {
      stale = true;
    };
  }, [arg, asked, attempt]);
  const again = () => setAttempt((n) => n + 1);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = typed(text);
    if (next === arg) again();
    else location.hash = `#/price/${encodeURIComponent(next)}`;
  };
  return (
    <>
      <PageHead tool="price" context="Read-only mainnet">
        <h1>Is the price your app reads fit to use now?</h1>
        <p className="lede">
          Pick a token, or paste the address of a contract, a token or a price feed. Your browser asks Stellar's main
          network for the price as it is now, and tells you what our check would say. Free, no wallet, nothing is sent.
        </p>
        <form className="check" onSubmit={submit}>
          <label htmlFor="what">Token or address</label>
          <input
            id="what"
            className="mono"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="XLM or C…"
            required
            autoComplete="off"
            spellCheck={false}
          />
          <button className="primary" disabled={state.kind === "loading"}>
            Check
          </button>
        </form>
        <nav className="picks" aria-label="Examples">
          <span>Or pick one:</span>
          {PICKS.map((p) => (
            <a key={p} href={`#/price/${p}`} aria-current={p === asked ? "true" : undefined}>
              {p}
            </a>
          ))}
        </nav>
      </PageHead>
      <div role="status">
        {state.kind === "loading" && (
          <p className="loading">
            Asking Stellar's main network about {isContract(asked) ? "this contract" : asked.split("@")[0]}. This takes
            a few seconds…
          </p>
        )}
        {state.kind === "error" && (
          <div className="missing">
            <p>
              <strong>We couldn't read the network.</strong> We tried {TRIES} times. This says nothing about the token
              or the contract.
            </p>
            <p className="mono">{state.message}</p>
            <button onClick={again}>Try again</button>
          </div>
        )}
        {state.kind === "done" && <Head r={state.result} />}
      </div>
      {state.kind === "done" && <Body r={state.result} again={again} />}
    </>
  );
}

/** The answer in a box, right below the form. */
export function Head({ r }: { r: Result }) {
  if (r.kind === "nothing")
    return (
      <div className="answer-box">
        <h2>{r.title}</h2>
        <p>{r.text}</p>
      </div>
    );
  if (r.kind === "feed")
    return (
      <div className="answer-box">
        <h2>This is a price feed of {r.feed.operator}</h2>
        <p>
          {r.offers
            ? `It has prices for ${count(r.offers.length, "token")}. Which one does your app use?`
            : "This page can't read its prices, so we can't say anything about them."}
        </p>
      </div>
    );
  if (r.kind === "price") {
    const { judged: j, token, unit, decimals } = r.checked;
    return (
      <div className={`answer-box ${TONE[j.answer]}`}>
        <h2>
          {nameOf(token)}: {HEADLINE[j.answer]}
        </h2>
        <p>
          {j.now !== null && (
            <>
              <strong>
                {price(Number(j.now) / 10 ** decimals)} {unit}
              </strong>
              , {duration(j.age_seconds!)} old.{" "}
            </>
          )}
          {j.reason}
        </p>
      </div>
    );
  }
  const { found, direct } = r.names,
    companies = [...new Set(found.map((f) => f.feed.operator))];
  if (!found.length)
    return (
      <div className="answer-box late">
        <h2>We couldn't see a price feed</h2>
        <p>
          Neither this contract's own entry nor the contracts it names have the address of a feed we know. That doesn't
          mean that it reads none: it can be one step further away, come with each call, or be a feed that isn't on our
          list.
        </p>
      </div>
    );
  return (
    <div className="answer-box">
      <h2>
        It names{" "}
        {companies.length === 1
          ? `one price company: ${companies[0]}`
          : `${companies.length} price companies: ${list(companies)}`}
      </h2>
      <p>
        {direct
          ? "The address stands in the contract's own entry."
          : "The address stands in a contract that this one names."}{" "}
        "Names" is all we can see. If it uses that feed, and for what, is in its code.
      </p>
    </div>
  );
}

export function Body({ r, again }: { r: Result; again: () => void }) {
  if (r.kind === "price") return <OnePrice c={r.checked} again={again} />;
  if (r.kind === "feed")
    return (
      <Section
        id="offers"
        title="Its tokens"
        note={
          <p>
            <ContractLink id={r.feed.address} net="public" />
          </p>
        }
      >
        <p>{feedName(r.feed)}.</p>
        {r.offers && (
          <>
            <nav className="picks" aria-label="Tokens of this feed">
              {r.offers
                .filter((t) => t.symbol)
                .map((t) => (
                  <a key={keyOf(t)} href={linkTo(t, r.feed.address)}>
                    {t.symbol}
                  </a>
                ))}
            </nav>
            {r.offers.some((t) => !t.symbol) && (
              <p>
                It lists {r.offers.some((t) => t.symbol) ? "the others" : "its tokens"} by address only. Paste the
                address of yours above.
              </p>
            )}
          </>
        )}
      </Section>
    );
  if (r.kind === "contract") return <OneContract r={r} again={again} />;
  return null;
}

const Next = ({ pool }: { pool?: string }) => (
  <Section id="next" title="What to do next">
    {pool ? (
      <p>
        <a className="button" href={`#/check/${pool}`}>
          See if our lock fits this pool
        </a>
      </p>
    ) : (
      <>
        <p>
          Let your contract ask the same question itself, right before it pays out. It is one call, and the payment
          fails if the answer is no.
        </p>
        <p>
          <a className="button" href="#/app">
            Add the check to your app
          </a>
        </p>
        <p className="muted">
          About to open a lending pool? <a href="#/plan">Test its settings first</a>.
        </p>
      </>
    )}
    <p className="muted">
      Our check is not audited and runs only on the test network. It can be wrong in both ways: a lie that every source
      tells for long enough gets through, and an honest price can be refused.
    </p>
  </Section>
);

function OnePrice({ c, again }: { c: Checked; again: () => void }) {
  const { judged: j, second: s } = c,
    show = (n: bigint) => price(Number(n) / 10 ** c.decimals);
  return (
    <>
      <Section
        id="numbers"
        title="What we read"
        note={
          <>
            <p>
              Read at ledger {int(c.ledger)}, {dateTime(c.now)} UTC.
            </p>
            <p>
              <button onClick={again}>Read it again</button>
            </p>
          </>
        }
      >
        <dl className="rows">
          <div>
            <dt>The feed</dt>
            <dd>
              {feedName(c.feed)} <ContractLink id={c.feed.address} net="public" />
            </dd>
          </div>
          <div>
            <dt>Price now</dt>
            <dd>
              {j.now === null ? (
                "None"
              ) : (
                <>
                  <strong>
                    {show(j.now)} {c.unit}
                  </strong>
                  , {duration(j.age_seconds!)} old
                </>
              )}
            </dd>
          </div>
          <div>
            <dt>Prices before it</dt>
            <dd>
              {j.rounds < 2 ? (
                "This feed doesn't hand out any."
              ) : (
                <>
                  The last {j.rounds} go from {show(j.low!)} to {show(j.high!)}.{" "}
                  {j.missing === null ? (
                    "They don't come every five minutes, so we can't say if one is missing."
                  ) : j.missing === 0 ? (
                    "None is missing."
                  ) : (
                    <strong>
                      {j.missing} of the last {ROUNDS} {j.missing === 1 ? "is" : "are"} missing.
                    </strong>
                  )}
                </>
              )}
            </dd>
          </div>
          <div>
            <dt>A second company</dt>
            <dd>
              {!s ? (
                "We know of none with a price for this token on Stellar."
              ) : (
                <>
                  {feedName(s.feed)} <ContractLink id={s.feed.address} net="public" />.{" "}
                  {s.price === null ? (
                    "It has no price now."
                  ) : (
                    <>
                      <strong>
                        {show(s.price)} {s.unit}
                      </strong>
                      , {duration(s.age_seconds!)} old
                    </>
                  )}
                  {!s.direct &&
                    ". This page can read it. Our check in a contract can't ask it directly: your app would need a small contract in between."}
                </>
              )}
            </dd>
          </div>
          {s?.apart_pct != null && (
            <div>
              <dt>How far apart</dt>
              <dd>
                {s.apart_pct < 0.01 ? "Under 0.01" : s.apart_pct.toFixed(2)}%
                {s.unit !== c.unit &&
                  `. One counts in ${c.unit}, the other in ${s.unit}, so a small difference is normal`}
              </dd>
            </div>
          )}
        </dl>
        {c.prices.length > 1 && (
          <details>
            <summary>The last {c.prices.length} prices</summary>
            <Table label={`The last ${c.prices.length} prices`}>
              <thead>
                <tr>
                  <th>Time, UTC</th>
                  <th>Price in {c.unit}</th>
                </tr>
              </thead>
              <tbody>
                {c.prices.map((p) => (
                  <tr key={p.ts}>
                    <td>{clock(p.ts)}</td>
                    <td>{show(p.price)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </details>
        )}
      </Section>
      <Section id="rule" title="What our check asks">
        <ul className="plain">
          <li>Is the price at most 10 minutes old?</li>
          <li>Are at least 18 of the 19 prices before it there?</li>
          <li>Does a second company show about the same, at most 6.9% away, and not older than 10 minutes?</li>
          <li>
            Is it at most 7.5% from the median of those 19? If not, but the second company shows the same move, it
            counts as real.
          </li>
        </ul>
        <p className="muted">
          The numbers are fixed, and we tested them on feeds with a price every five minutes.{" "}
          <a href={`${DOCS}SPEC.md`}>The rule in full</a>
        </p>
      </Section>
      <Next />
    </>
  );
}

const KIND: Partial<Record<Reader["kind"], string>> = {
  "bets and futures": "an app for bets or futures",
  other: "of another kind, such as payments or games",
  unknown: "of a kind we couldn't tell",
  adapter: "a contract that only passes prices on to others",
};
const kindOf = (k: Reader["kind"]) => KIND[k] ?? (/^[aeiou]/.test(k) ? `an ${k}` : `a ${k}`);

function OneContract({ r, again }: { r: Extract<Result, { kind: "contract" }>; again: () => void }) {
  const { found } = r.names,
    silent = found.filter((f) => !f.tokens.length);
  // The saved list is only fetched for somebody who asks about a contract, and only its one line is shown.
  const [counted, setCounted] = useState<Reader | null | "loading" | "failed">("loading");
  useEffect(() => {
    import("../../../census/readers/results.json").then(
      (m) => setCounted((m.default.readers as Reader[]).find((x) => x.address === r.id) ?? null),
      () => setCounted("failed"),
    );
  }, [r.id]);
  const known = typeof counted === "object" ? counted : null;
  return (
    <>
      <Section
        id="feeds"
        title="The prices it names, right now"
        note={
          <>
            <p>
              <ContractLink id={r.id} net="public" />
            </p>
            <p>
              <button onClick={again}>Read it again</button>
            </p>
          </>
        }
      >
        {known && (
          <p>
            It is in <a href={`${DOCS}WHO-READS-PRICES.md`}>our count of 28 December 2026</a>, by its code{" "}
            {kindOf(known.kind)}
            {known.awake ? "" : ", and was asleep then"}.{" "}
            {known.companies === 1
              ? "Its prices came from one company. That isn't a mistake in itself."
              : `Its prices came from ${known.companies} companies. That doesn't mean that it compares them.`}
          </p>
        )}
        {counted === null && (
          <p>
            It isn't in <a href={`${DOCS}WHO-READS-PRICES.md`}>our count of 28 December 2026</a>.
          </p>
        )}
        {r.rows.length > 0 && (
          <Table stack label="Prices that this contract names">
            <thead>
              <tr>
                <th>Token</th>
                <th>Feed</th>
                <th>Price now</th>
                <th>Age</th>
                <th>Our check</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map(({ feed, token, checked: c }) => (
                <tr key={feed.address + keyOf(token)}>
                  <td className="lead">
                    <a href={linkTo(token, feed.address)}>{nameOf(token)}</a>
                  </td>
                  <td data-l="Feed">
                    <div>{feedName(feed)}</div>
                  </td>
                  <td data-l="Price now">
                    {c && c.judged.now !== null
                      ? `${price(Number(c.judged.now) / 10 ** c.decimals)} ${unitOf(feed.address)}`
                      : "None"}
                  </td>
                  <td data-l="Age">{c?.judged.age_seconds != null ? duration(c.judged.age_seconds) : "Not known"}</td>
                  <td data-l="Our check">{c ? SHORT[c.judged.answer] : SHORT.cannot_judge}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {r.rows.length > 0 && (
          <p className="muted">
            "Our check" is what our rule would say. The contract doesn't use it, and it may have limits of its own.
            Press a token for the details.
          </p>
        )}
        {r.left > 0 && <p>It names {int(r.left)} more. To see one, paste the token's address above.</p>}
        {silent.map(({ feed, readable }) => (
          <p key={feed.address}>
            <strong>{feedName(feed)}:</strong>{" "}
            {readable ? (
              <>
                we can't tell for which token. <a href={`#/price/${feed.address}`}>Pick one</a>.
              </>
            ) : (
              "this page can't read its prices."
            )}
          </p>
        ))}
        {!found.length && <p>If you know which feed your app reads, paste that feed's address or the token's.</p>}
      </Section>
      <Next pool={known?.kind === "lending pool" ? r.id : undefined} />
    </>
  );
}
