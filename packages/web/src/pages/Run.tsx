// The hub: all that a visitor can do here, what it takes, and what came out of it in this browser.
import { forget, touring, useKept } from "../lib/done";
import { inWords, linkTo, nextStop, type Stop, stopAt } from "../lib/tour";
import { PageHead } from "../PageHead";
import { Tx } from "../ui";

export function Run({ stops, more = [] }: { stops: Stop[]; more?: Stop[] }) {
  const { done, tour } = useKept(),
    mine = [...stops, ...more].filter((s) => done[s.id]),
    next = stops.find((s) => !done[s.id]);
  const hashes = mine.reduce((n, s) => n + done[s.id].txs.length, 0);
  return (
    <div className="run">
      <PageHead tool="run" context="No wallet, no install">
        <h1>Run it yourself</h1>
        <p className="lede">
          Everything here works in this browser. You need no wallet and no account, and the money you use is pretend.
        </p>
        <div className="actions">
          {next ? (
            <a className="button" href={linkTo(next)} onClick={() => touring(true)}>
              {tour && mine.length ? "Go on with the tour" : "Start the tour"}
            </a>
          ) : (
            <strong>You have done all {stops.length} steps.</strong>
          )}
          {next && (
            <span className="muted">
              {stops.length} steps. {inWords(stops.reduce((n, s) => n + s.seconds, 0))} of waiting, plus reading.
            </span>
          )}
        </div>
      </PageHead>
      {mine.length > 0 && (
        <section className="did" aria-labelledby="did">
          <h2 id="did">What you did</h2>
          <ul>
            {mine.map((s) => (
              <li key={s.id}>
                <strong>{done[s.id].result}</strong>
                {done[s.id].txs.map((h) => (
                  <Tx key={h} hash={h} />
                ))}
              </li>
            ))}
          </ul>
          <p className="muted">
            {hashes > 0 && "The links lead to your own transactions on Stellar's test network. "}This list is kept in
            this browser only.{" "}
            <button className="link" onClick={forget}>
              Forget it
            </button>
          </p>
        </section>
      )}
      <ol className="stops">
        {stops.map((s) => (
          <li key={s.id} className={done[s.id] && "done"}>
            <div>
              <h2>
                {s.name}
                {done[s.id] && <small> Done</small>}
              </h2>
              <p>{s.says}</p>
              <p className="muted">
                {inWords(s.seconds)}. {s.does}.
              </p>
            </div>
            <a className={done[s.id] ? "button again" : "button"} href={linkTo(s)}>
              {s.button}
              {done[s.id] && " again"}
            </a>
          </li>
        ))}
      </ol>
      {more.length > 0 && (
        <section aria-labelledby="more">
          <h2 id="more">More to run</h2>
          <ul className="more">
            {more.map((s) => (
              <li key={s.id}>
                <a href={linkTo(s)}>{s.name}</a>
                {done[s.id] && <small> Done</small>}{" "}
                <span>
                  {s.says}{" "}
                  <span className="muted">
                    {inWords(s.seconds)}. {s.does}.
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Stays at the lower edge of every page while the tour runs. */
export function TourBar({ stops, page, arg }: { stops: Stop[]; page: string; arg: string }) {
  const { done, tour } = useKept();
  if (!tour || page === "run") return null;
  const here = stopAt(stops, page, arg),
    next = nextStop(stops, here, done),
    mine = here && done[here.id];
  return (
    <aside className="tour-bar" aria-label="Guided tour">
      <p role="status">
        {here ? (
          <>
            <strong>
              Step {stops.indexOf(here) + 1} of {stops.length}
            </strong>{" "}
            <span>{mine ? mine.result : here.name}</span>
          </>
        ) : (
          <strong>Your tour is waiting</strong>
        )}
      </p>
      <a
        className={here && !mine ? "button again" : "button"}
        href={next ? linkTo(next) : "#/run"}
        onClick={() => scrollTo(0, 0)}
      >
        {next ? (
          <>
            {mine || !here ? "Next" : "Skip"}
            <span>: {next.name}</span>
          </>
        ) : here && !mine ? (
          "Skip"
        ) : (
          "Finish"
        )}
      </a>
      <button className="link" onClick={() => touring(false)}>
        Leave<span> the tour</span>
      </button>
    </aside>
  );
}
