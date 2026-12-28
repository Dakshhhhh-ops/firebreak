// Part 3 of "Run our tests": the visitor breaks the lock with one of the mistakes that we planted, and sees whether our tests notice.
import { useEffect, useRef, useState } from "react";
import { finish } from "../lib/done";
import { count, int } from "../lib/format";
import { REPO } from "../lib/numbers";
import { examine, getList, type Noticed, type Planted, TRIES } from "../test/planted";
import { cores } from "../test/run";

const SEED = 1, REAL = "real";
type Results = Record<string, Noticed>;

export function BreakIt() {
  const [list, setList] = useState<Planted[]>([]), [trouble, setTrouble] = useState(""), [id, setId] = useState("W01");
  const [results, setResults] = useState<Results>({}), [busy, setBusy] = useState<{ what: "one" | "all"; tries: number } | null>(null);
  const halt = useRef<AbortController | null>(null);
  useEffect(() => { getList().then(setList, (e: Error) => setTrouble(e.message)); return () => halt.current?.abort(); }, []);
  const pick = list.find((p) => p.id === id) ?? null, seen = results[id];

  const one = async (which: string) => {
    if (busy) return;
    const { signal } = (halt.current = new AbortController());
    setId(which); setBusy({ what: "one", tries: 0 });
    setResults(({ [which]: _, ...rest }) => rest);
    const p = list.find((x) => x.id === which) ?? null, r = await examine(p, SEED, signal, (tries) => setBusy({ what: "one", tries }));
    setBusy(null);
    if (signal.aborted && !r.test) return;
    setResults((o) => ({ ...o, [which]: r }));
    if (!r.trouble) finish("test", p ? `You broke the lock (${p.id}), and our tests ${r.test ? `noticed after ${count(r.tries, "test")}` : `didn't notice in ${count(r.tries, "test")}`}` : `The real lock: ${r.test ? "a test failed" : `nothing wrong in ${count(r.tries, "test")}`}`);
  };
  const every = async () => {
    if (busy) return;
    const { signal } = (halt.current = new AbortController()), left = [...list], got: Results = {};
    setBusy({ what: "all", tries: 0 }); setResults({});
    // Four at a time, and again after a second if one fails: every run needs memory, and a small computer can run out of it.
    const work = async () => { for (let p; !signal.aborted && (p = left.shift()); ) { let r = await examine(p, SEED, signal); for (let i = 0; r.trouble && i < 3 && !signal.aborted; i++) { await new Promise((ok) => setTimeout(ok, 1000)); r = await examine(p, SEED, signal); } if (!signal.aborted || r.test) { got[p.id] = r; setResults({ ...got }); } } };
    await Promise.all(Array.from({ length: Math.min(4, cores()) }, work));
    setBusy(null);
    const { noticed, tried } = tally(got);
    if (tried) finish("test", `${int(noticed)} of ${int(tried)} planted mistakes noticed in the browser`);
  };
  return (
    <section className="play" aria-labelledby="break">
      <h2 id="break">3. Break the lock yourself</h2>
      <p>Tests are only worth something if they fail when the code is wrong. We planted {list.length || "many"} mistakes in copies of the lock and its policy engine, one in each. Choose one, and our tests for the browser run against the broken copy. They don't know which mistake it is.</p>
      {trouble && <p className="said short">{trouble}</p>}
      <form className="break" onSubmit={(e) => { e.preventDefault(); void one(id); }}>
        <label>What should be wrong?
          <select value={id} disabled={!!busy} onChange={(e) => setId(e.target.value)}>
            <option value={REAL}>Nothing. This is the real lock</option>
            {([["W", "In the lock: the worst-price rule"], ["D", "In the lock: everything else"], ["C", "In the policy engine: the judgement of a price"], ["P", "In the policy engine: the emergency stop"]] as const).map(([letter, name]) => (
              <optgroup key={letter} label={name}>{list.filter((p) => p.id[0] === letter).map((p) => <option key={p.id} value={p.id}>{p.id}. {p.harm}</option>)}</optgroup>
            ))}
          </select>
        </label>
        {pick && <div className="change"><small>The code, and what we made of it</small><code><del>{pick.from}</del></code><code><ins>{pick.to}</ins></code></div>}
        <div className="actions">
          {busy ? <button type="button" className="primary" onClick={() => halt.current?.abort()}>Stop</button> : <button className="primary" disabled={!list.length}>Run the tests against it</button>}
          <button type="button" disabled={!!busy || !list.length} onClick={() => void one(list[Math.floor(Math.random() * list.length)].id)}>Pick one for me</button>
          <button type="button" disabled={!!busy || !list.length} onClick={() => void every()}>Try all {list.length || ""}</button>
        </div>
      </form>
      <div role="status">{busy ? <p>{busy.what === "all" ? "Running the tests against every broken copy." : "Running the tests against it."}</p> : seen && <Found p={pick} r={seen} />}</div>
      {busy?.what === "one" && <progress max={TRIES} value={busy.tries} aria-label="Tests run against it" />}
      {(busy?.what === "all" || tally(results).tried > 1) && <Every list={list} results={results} />}
      <p className="muted">There are 14 kinds of test here, with random loans, prices and people. They run in turn, up to {int(TRIES)} times. This is a smaller set than our tests in the terminal. <a href={`${REPO}/blob/main/packages/web/src/test/checks.ts`}>Read the tests</a></p>
    </section>
  );
}

/** How many were tried and noticed. One that couldn't be run counts as neither. */
export const tally = (results: Results) => {
  const of = Object.entries(results).filter(([id, r]) => id !== REAL && !r.trouble);
  return { tried: of.length, noticed: of.filter(([, r]) => r.test).length };
};

const terminal = (p: Planted) => p.terminal && <>In the terminal our test <code>{p.terminal}</code> notices it.</>;
export function Found({ p, r }: { p: Planted | null; r: Noticed }) {
  if (r.trouble) return <p className="said short">This one couldn't be run: {r.trouble}</p>;
  if (!p) return <div className={`answer-box ${r.test ? "lost" : "held"}`}><h3>{r.test ? "A test failed on the real lock" : `Nothing wrong in ${count(r.tries, "test")}`}</h3><p>{r.test ? <>{r.test}. What happened: {r.said}. That would be a mistake of ours. Please <a href={`${REPO}/issues`}>tell us</a>.</> : "These are the deployed files, so no test should fail."}</p></div>;
  return (
    <div className={`answer-box ${r.test ? "held" : "late"}`}>
      <h3>{r.test ? `Noticed after ${count(r.tries, "test")}` : `Not noticed in ${count(r.tries, "test")}`}</h3>
      <p>The mistake: {p.harm}</p>
      {r.test ? <><p>The test that failed: {r.test}.</p><p>What happened: {r.said}.</p></> : <p>Our browser tests are blind to this one. {p.id[0] === "P" && "It is about the emergency stop, which no loan here touches. "}{terminal(p)}</p>}
    </div>
  );
}

export function Every({ list, results }: { list: Planted[]; results: Results }) {
  const { tried, noticed } = tally(results), failed = list.filter((p) => results[p.id]?.trouble), missed = list.filter((p) => results[p.id] && !results[p.id].test && !results[p.id].trouble);
  return (
    <>
      <dl className="tally sums">
        <div><dt>tried</dt><dd>{int(tried)}</dd><dd>of {int(list.length)}</dd></div>
        <div><dt>noticed here</dt><dd className="good">{int(noticed)}</dd></div>
        <div><dt>not noticed here</dt><dd className={tried > noticed ? "bad" : undefined}>{int(tried - noticed)}</dd></div>
        {failed.length > 0 && <div><dt>couldn't be run</dt><dd className="bad">{int(failed.length)}</dd></div>}
      </dl>
      <p>This is what a quick random attack in your browser notices. Our full tests in the terminal notice more: next to each mistake that is missed here stands the test that does notice it.</p>
      {failed.length > 0 && <details><summary>Couldn't be run</summary><ul className="plain">{failed.map((p) => <li key={p.id}><strong>{p.id}</strong> {p.harm} <small className="block">{results[p.id].trouble}</small></li>)}</ul></details>}
      {missed.length > 0 && <details><summary>Not noticed here</summary><ul className="plain">{missed.map((p) => <li key={p.id}><strong>{p.id}</strong> {p.harm} <small className="block">{terminal(p)}</small></li>)}</ul></details>}
      <details><summary>Noticed, and by which test</summary><ul className="plain">{list.filter((p) => results[p.id]?.test).map((p) => <li key={p.id}><strong>{p.id}</strong> {p.harm} <small className="block">After {count(results[p.id].tries, "test")}: {results[p.id].test}</small></li>)}</ul></details>
    </>
  );
}
