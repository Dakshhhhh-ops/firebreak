// Part 3 of "Run our tests": the visitor breaks the lock with one of the mistakes that we planted, and sees whether our tests notice.
import { useEffect, useRef, useState } from "react";
import { finish } from "../lib/done";
import { count, int } from "../lib/format";
import { REPO } from "../lib/numbers";
import { examine, getList, type Noticed, type Planted, TRIES } from "../lab/planted";

const SEED = 1,
  REAL = "real";

export function BreakIt() {
  const [list, setList] = useState<Planted[]>([]),
    [trouble, setTrouble] = useState(""),
    [id, setId] = useState("W01");
  const [results, setResults] = useState<Record<string, Noticed>>({}),
    [busy, setBusy] = useState<{ tries: number } | null>(null);
  const halt = useRef<AbortController | null>(null);
  useEffect(() => {
    getList().then(setList, (e: Error) => setTrouble(e.message));
    return () => halt.current?.abort();
  }, []);
  const pick = list.find((p) => p.id === id) ?? null,
    seen = results[id];

  const one = async (which: string) => {
    if (busy) return;
    const { signal } = (halt.current = new AbortController());
    setId(which);
    setBusy({ tries: 0 });
    setResults(({ [which]: _, ...rest }) => rest);
    const p = list.find((x) => x.id === which) ?? null,
      r = await examine(p, SEED, signal, (tries) => setBusy({ tries }));
    setBusy(null);
    if (signal.aborted && !r.test) return;
    setResults((o) => ({ ...o, [which]: r }));
    if (!r.trouble)
      finish(
        "test",
        p
          ? `You broke the lock (${p.id}), and our tests ${r.test ? `noticed after ${count(r.tries, "test")}` : `didn't notice in ${count(r.tries, "test")}`}`
          : `The real lock: ${r.test ? "a test failed" : `nothing wrong in ${count(r.tries, "test")}`}`,
      );
  };
  return (
    <section className="play" aria-labelledby="break">
      <h2 id="break">3. Break the lock yourself</h2>
      <p>
        Tests are only worth something if they fail when the code is wrong. We planted {list.length || "many"} mistakes
        in copies of the lock and its policy engine, one in each. Choose one, and our tests for the browser run against
        the broken copy. They don't know which mistake it is.
      </p>
      {trouble && <p className="said short">{trouble}</p>}
      <form
        className="break"
        onSubmit={(e) => {
          e.preventDefault();
          void one(id);
        }}
      >
        <label>
          What should be wrong?
          <select value={id} disabled={!!busy} onChange={(e) => setId(e.target.value)}>
            <option value={REAL}>Nothing. This is the real lock</option>
            {(
              [
                ["W", "In the lock: the worst-price rule"],
                ["D", "In the lock: everything else"],
                ["C", "In the policy engine: the judgement of a price"],
                ["P", "In the policy engine: the emergency stop"],
              ] as const
            ).map(([letter, name]) => (
              <optgroup key={letter} label={name}>
                {list
                  .filter((p) => p.id[0] === letter)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.id}. {p.harm}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        {pick && (
          <div className="change">
            <small>The code, and what we made of it</small>
            <code>
              <del>{pick.from}</del>
            </code>
            <code>
              <ins>{pick.to}</ins>
            </code>
          </div>
        )}
        <div className="actions">
          {busy ? (
            <button type="button" className="primary" onClick={() => halt.current?.abort()}>
              Stop
            </button>
          ) : (
            <button className="primary" disabled={!list.length}>
              Run the tests against it
            </button>
          )}
          <button
            type="button"
            disabled={!!busy || !list.length}
            onClick={() => void one(list[Math.floor(Math.random() * list.length)].id)}
          >
            Pick one for me
          </button>
        </div>
      </form>
      <div role="status">{busy ? <p>Running the tests against it.</p> : seen && <Found p={pick} r={seen} />}</div>
      {busy && <progress max={TRIES} value={busy.tries} aria-label="Tests run against it" />}
      <p className="muted">
        There are 14 kinds of test here, with random loans, prices and people. They run in turn, up to {int(TRIES)}{" "}
        times. This is a smaller set than our tests in the terminal.{" "}
        <a href={`${REPO}/blob/main/packages/web/src/lab/checks.ts`}>Read the tests</a>
      </p>
    </section>
  );
}

const terminal = (p: Planted) =>
  p.terminal && (
    <>
      In the terminal our test <code>{p.terminal}</code> notices it.
    </>
  );
export function Found({ p, r }: { p: Planted | null; r: Noticed }) {
  if (r.trouble) return <p className="said short">This one couldn't be run: {r.trouble}</p>;
  if (!p)
    return (
      <div className={`answer-box ${r.test ? "lost" : "held"}`}>
        <h3>{r.test ? "A test failed on the real lock" : `Nothing wrong in ${count(r.tries, "test")}`}</h3>
        <p>
          {r.test ? (
            <>
              {r.test}. What happened: {r.said}. That would be a mistake of ours. Please{" "}
              <a href={`${REPO}/issues`}>tell us</a>.
            </>
          ) : (
            "These are the deployed files, so no test should fail."
          )}
        </p>
      </div>
    );
  return (
    <div className={`answer-box ${r.test ? "held" : "late"}`}>
      <h3>{r.test ? `Noticed after ${count(r.tries, "test")}` : `Not noticed in ${count(r.tries, "test")}`}</h3>
      <p>The mistake: {p.harm}</p>
      {r.test ? (
        <>
          <p>The test that failed: {r.test}.</p>
          <p>What happened: {r.said}.</p>
        </>
      ) : (
        <p>
          Our browser tests are blind to this one.{" "}
          {p.id[0] === "P" && "It is about the emergency stop, which no loan here touches. "}
          {terminal(p)}
        </p>
      )}
    </div>
  );
}
