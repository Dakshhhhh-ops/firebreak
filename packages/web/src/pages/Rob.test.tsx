import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import alwaysJson from "../generated/always.json";
import savedJson from "../generated/robruns.json";
import visitorsJson from "../generated/visitors.json";
import { asPair } from "../lib/door";
import type { Inside } from "../lib/inside";
import type { Lie, Loan, Run } from "../lib/rob";
import { counted, LIES, Played, Rob, type Saved, Scene, Score, Theft, type Try } from "./Rob";
import type { Attempt, Wall } from "../../../census/src/wall";
import type { Tally } from "../lib/attacklog";

const id = (c: string) => ({ id: `C${c.repeat(55)}` });
const d = asPair({
  contracts: {
    collateral: id("X"),
    token_xlm: id("U"),
    feed_a: id("A"),
    feed_b: id("B"),
    present_pool: id("E"),
    present_lock: id("F"),
    new_pool: id("G"),
    new_lock: id("H"),
  },
  asset: { code: "sUSTRY", issuer: `G${"A".repeat(55)}` },
  loans: [{ symbol: "XLM", amount: "6124927831", usd: 98.57 }],
  collateral: "15300324",
  small_loan: "50000000",
  prices: { normal: 1.057, bad: 106.74 },
})!;
const at = (run: Run | null, lie: Lie = "all") =>
  renderToStaticMarkup(<Scene d={d} lie={lie} run={run} />).replace(/<!-- -->/g, "");
const said = (...x: Parameters<typeof at>) =>
  at(...x)
    .match(/role="status">(.*?)<\/p>/)![1]
    .replaceAll("&#x27;", "'");
const h = (c: string) => c.repeat(64),
  lent = { hash: h("e"), verdict: "lent" as const, got: 612.4927831 },
  refused = { hash: h("f"), verdict: "refused" as const, got: 0 };
const won: Run = {
  stage: "over",
  jump: [h("1"), h("2")],
  before: { present: 49_000, new: 49_000 },
  loans: { present: lent, new: refused },
  after: { present: 48_387.51, new: 49_000 },
  back: [h("3"), h("4")],
  honest: { present: { ...lent, hash: h("5"), got: 5 }, new: { ...lent, hash: h("6"), got: 5 } },
};

const NAMES = { left: "Pool with our earlier lock", right: "Pool with the 28 December lock" };
/** The first row of results: left, right. */
const got = (html: string) =>
  [...html.match(/<tr class="got">(.*?)<\/tr>/)![1].matchAll(/<td>(.*?)<\/td>/g)].map((m) =>
    m[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );

test("before the press: the two pools' names, and nothing that looks like a result", () => {
  const html = at(null);
  for (const x of [NAMES.left, NAMES.right.replaceAll("'", "&#x27;"), "Press the button to find out."])
    expect(html).toContain(x);
  expect(html).not.toMatch(/\/tx\/|stolen|\?<|class="moves"/);
  expect(html).toContain(
    "you leave 1.53 sUSTRY, a test token worth $1.62. At the false price it counts as $163.32, enough for 612.49 XLM, worth $98.57.",
  );
});

test("while it runs, only what has happened is shown", () => {
  const html = at({ stage: "loans", jump: [h("1"), h("2")], loans: { present: lent } });
  expect(got(html)).toEqual(["$98.57 stolen Lent 612.49 XLM See it on Stellar", "Asking…"]);
  expect(html.match(/class="done"/g)).toHaveLength(1);
  expect(html).toContain("Not asked yet");
});

test("both sources lie: says what each pool paid, in dollars first, with every transaction", () => {
  expect(said(won)).toBe(
    "The pool with our earlier lock paid you $98.57. The pool with the 28 December lock refused. Both paid the honest 5 XLM.",
  );
  // Whoever opens the refused loan finds a failed transaction. The page says it, and only there.
  expect(got(at(won))).toEqual([
    "$98.57 stolen Lent 612.49 XLM See it on Stellar",
    "$0 stolen Refused, 0 XLM. Failed on the ledger See it on Stellar",
  ]);
  expect(at(won)).toContain("Both sources say <strong>$106.74</strong> instead of $1.057");
  // The pool that paid shows both balances, the one that refused its only one.
  expect([...at(won).matchAll(/class="till">(.*?)<\/p>/g)].map((m) => m[1])).toEqual([
    "In the pool <s>49,000</s> <strong>48,387.51 XLM</strong>",
    "In the pool <strong>49,000 XLM</strong>",
  ]);
  for (const c of "ef123456") expect(at(won)).toContain(`/testnet/tx/${h(c)}`);
  expect(said({ ...won, loans: { present: lent, new: lent } })).toContain("Our lock did not help here");
});

test("a run that went wrong claims nothing", () => {
  const stuck: Run = {
    ...won,
    honest: undefined,
    loans: { new: { hash: null, verdict: "unclear", got: 0 } },
    trouble: "Somebody was faster.",
  };
  expect(said(stuck)).toBe("Somebody was faster. Nothing is broken. You can try again.");
  expect(got(at(stuck))).toEqual(["No clear answer", "Unclear No money, but not because of the lie"]);
  expect(at(stuck)).not.toMatch(/ledger|class="done"|good/);
  expect(at({ stage: "over", trouble: "No network." })).toBe(
    '<p class="said" role="status">No network. Nothing is broken. You can try again.</p>',
  );
});

test("one source lies: a refusal is a transaction that succeeded, so nothing is called failed", () => {
  const run: Run = { ...won, loans: { present: refused, new: refused } };
  expect(said(run, "one")).toBe(
    "Caught. The two prices don't match, so neither pool paid. Both paid the honest 5 XLM.",
  );
  expect(at(run, "one")).toContain("One source says");
  expect(at(run, "one")).not.toMatch(/failed/i);
  expect(said({ ...run, loans: { present: refused, new: lent } }, "one")).toBe(
    "The pool with the 28 December lock paid you $98.57 at the false price. The other one refused.",
  );
});

test("sources that have lied all along: warned before, and the visitor has won, with the reason. If the lock refuses after all, nobody has won", () => {
  expect(LIES.always[1]).toMatch(/set up to lie from the start.*This one gets through\.$/);
  const run: Run = { ...won, back: undefined, loans: { present: lent, new: lent } };
  expect(said(run, "always")).toBe("You won. Our lock paid you too.");
  expect(at(run, "always")).toContain("nothing true to compare with");
  expect(at(run, "always")).toContain('href="#/limits"');
  expect(at(run, "always")).not.toContain("back to normal");
  expect(said(won, "always")).not.toContain("won");
  expect(at(won, "always")).not.toContain("nothing true to compare with");
});

test("with a pool without a lock, the left side has its name and its address", () => {
  const open = asPair({ ...d, contracts: { ...d.contracts, open_pool: id("Z") } })!,
    html = renderToStaticMarkup(<Scene d={open} lie="one" run={won} />);
  for (const x of ["Pool without a lock", "Pool with our lock", id("Z").id, d.contracts.new_pool.id])
    expect(html).toContain(x);
  expect(html).not.toMatch(/earlier lock|current lock|28 December lock/i);
  expect(asPair({ ...d, contracts: { ...d.contracts, open_pool: { id: "" } } })).toBeNull();
});

test("what was stolen so far: a row for each lie, untried ones too, and a loss of our lock shows as one", () => {
  const show = (tries: Try[]) => renderToStaticMarkup(<Score tries={tries} />).replace(/<!-- -->/g, "");
  expect(show([]).match(/Not tried yet/g)).toHaveLength(3);
  expect(show([])).not.toContain("$");
  const html = show([
    { lie: "all", got: { present: 98.57, new: 0 } },
    { lie: "all", got: { present: 98.57, new: 0 } },
    { lie: "always", got: { present: 98.57, new: 98.57 } },
  ]);
  expect(html).toContain(
    'Every source suddenly lies<small> 2 tries</small></th><td class="bad">$197.14</td><td class="good">$0</td>',
  );
  expect(html).toContain('Together</th><td class="bad">$295.71</td><td class="bad">$98.57</td>');
  expect(html.match(/Not tried yet/g)).toHaveLength(1);
});

test("the page asks for nothing but a choice and one press, and shows no result before it", () => {
  // The ladder shows recorded transactions of ours, not results of the visitor.
  const html = renderToStaticMarkup(<Rob />).replace(/<section class="play ladder"[^]*?<\/section>/, "");
  expect(html.match(/type="radio"/g)).toHaveLength(3);
  expect(html).toContain("Pretend money, no wallet.");
  expect(html).not.toMatch(/\/tx\/|stolen<|A saved run/);
});

const real = savedJson as Partial<Record<Lie, Saved>> | null;
test("the theft is told first: while the honest loan waits, if it never ran, and if the network dies after it", () => {
  const { honest: _, ...theft } = won,
    first = /^The pool with our earlier lock paid you \$98\.57\. The pool with the 28 December lock refused\. /;
  const waits = said({ ...theft, stage: "turn" }),
    never = said({ ...theft, skipped: true }),
    half = said({ ...theft, skipped: true, honest: { present: lent } }),
    dead = said({ ...theft, trouble: "No network." });
  for (const x of [waits, never, half, dead]) expect(x).toMatch(first);
  expect(waits).toContain("20 seconds at most");
  expect(never).toContain("did not run at either pool");
  expect(half).toContain("did not run at both pools");
  expect(at({ ...theft, skipped: true })).toContain("Didn&#x27;t run");
  expect(
    said({
      ...won,
      loans: { present: lent, new: { ...refused, verdict: "unclear" } },
      honest: undefined,
      trouble: "No answer.",
    }),
  ).toMatch(/^No answer\./);
});

test("after both lies: both results, and one way on", () => {
  const html = renderToStaticMarkup(
    <Played
      tries={[
        { lie: "all", got: { present: 98.57, new: 0 } },
        { lie: "always", got: { present: 98.57, new: 98.57 } },
      ]}
    />,
  ).replace(/<!-- -->/g, "");
  expect(html).toContain("The pool without a lock paid you $98.57, and our lock refused: $0 stolen.");
  expect(html).toContain(
    "At the same time, when both sources had lied all along, our lock paid you $98.57. That lie beats our lock.",
  );
  expect(html.match(/href="#[^"]+"/g)).toEqual(['href="#/limits"', 'href="#/proof"']);
});

test("a slow faucet changes the text", () => {
  expect([false, true].map((slow) => at({ stage: "money", slow }).includes("is slow right now"))).toEqual([
    false,
    true,
  ]);
});

test.skipIf(!real)("the saved runs are finished ones, each with the end its lie has", () => {
  const ends = (l: Lie) => [real![l]!.run.loans!.present!.verdict, real![l]!.run.loans!.new!.verdict];
  expect([ends("one"), ends("all"), ends("always")]).toEqual([
    ["lent", "refused"],
    ["lent", "refused"],
    ["lent", "lent"],
  ]);
  for (const { at, run } of Object.values(real!)) {
    expect([run.stage, run.trouble]).toEqual(["over", undefined]);
    expect(Date.parse(at)).toBeGreaterThan(0);
  }
});
test.skipIf(!alwaysJson)("the pools whose sources always lie are not the others, and have the same locks", () => {
  const a = asPair(alwaysJson)!,
    b = asPair(visitorsJson)!;
  for (const n of ["present_lock", "new_lock"] as const) {
    expect(a.contracts[n].id).not.toBe(b.contracts[n].id);
    expect(a.contracts[n].wasm_sha256).toBe(b.contracts[n].wasm_sha256);
  }
  expect(a.prices).toEqual(b.prices);
});

test("the dials follow the answers as they land, and never run ahead of them", () => {
  const dials = (...x: Parameters<typeof at>) => [...at(...x).matchAll(/class="dial (\w+)"/g)].map((m) => m[1]);
  expect(dials(null)).toEqual(["idle", "idle"]);
  expect(dials({ stage: "jump" })).toEqual(["idle", "idle"]);
  expect(dials({ stage: "loans" })).toEqual(["asking", "asking"]);
  expect(dials({ stage: "loans", loans: { present: lent } })).toEqual(["paid", "asking"]);
  expect(dials(won)).toEqual(["paid", "refused"]);
  expect(dials({ ...won, loans: { present: lent, new: lent } }, "always")).toEqual(["paid", "paid"]);
  expect(dials({ ...won, trouble: "x", loans: { new: { hash: null, verdict: "unclear", got: 0 } } })).toEqual([
    "idle",
    "unclear",
  ]);
});

test("inside the loan at our lock: the steps that the network recorded, where they stop, and nothing if there are none", () => {
  const prices: Inside["prices"] = [
      [1.057, 19],
      [106.74, 1],
    ],
    show = (inside: Inside | null | undefined, lie: Lie = "all", loan: Loan = refused) =>
      at({ ...won, loans: { present: lent, new: { ...loan, inside } } }, lie)
        .split('aria-labelledby="inside"')[1]
        ?.replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ");
  expect(show({ prices, newest: 106.74, second: 106.74, sent: 612.492783, end: "undone" })).toMatch(
    /The pool sends the loan 612\.49 XLM .*Lowest of the last 20: \$1\.057 No The whole transaction failed, so nothing moved \$0 /,
  );
  const one = show({ prices, newest: 106.74, second: 1.057, sent: 0, end: "shut" }, "one");
  expect(one).toMatch(/\$106\.74 and \$1\.057 No .*(Not reached .*){4}The pool was never opened \$0 /);
  expect(one).not.toContain("0 XLM");
  expect(
    show({ prices: [[106.74, 20]], newest: 106.74, second: 106.74, sent: 612.492783, end: "paid" }, "always", lent),
  ).toMatch(/All of the last 20: \$106\.74 Five steps, and the pool pays the thief \$98\.57 /);
  // The server gave a loan without its steps: said, with the link. No loan on the ledger: nothing.
  expect(show(null)).toMatch(/left out the steps/);
  expect(show(undefined)).toBeUndefined();
});

test("the counter counts each attack once, only sudden lies at our lock, and adds what was taken", () => {
  const side = (tx: string, taken = 0) =>
    ({ who: "G…", tx, at: "", result: taken ? "paid" : "refused", error: null, taken, tries: 1 }) as const;
  const a = (lie: Attempt["lie"], tx: string, taken = 0): Attempt => ({
    at: "",
    lie,
    by_us: false,
    complete: true,
    open: side("o" + tx, 612.4927831),
    locked: side(tx, taken),
  });
  const w = {
    made_at: "",
    newest: [a("all", h("f")), a("one", h("8")), a("always", h("9"), 612.4927831), a(null, h("7"))],
  } as unknown as Wall;
  const log = { lock: { attempts: 75, paid: 0, refused: 75, other: 0, usd: 0 } } as Tally;
  // The saved run whose loan at our lock has hash f is on the wall already.
  const runs = {
    all: { at: "", run: won },
    one: { at: "", run: { ...won, loans: { present: lent, new: { ...refused, hash: h("d") } } } },
  };
  expect(counted(w, log, runs, d)).toEqual({ wall: 2, runs: 1, log: 75, n: 78, usd: 0 });
  expect(counted(null, null, null, d)).toEqual({ wall: 0, runs: 0, log: 0, n: 0, usd: 0 });
  const paid = { ...w, newest: [a("all", h("e"), 612.4927831)] } as Wall;
  expect(counted(paid, { ...log, lock: { ...log.lock, usd: 1.5 } }, null, d).usd).toBeCloseTo(98.57 + 1.5, 2);
});

test("the start page's button: one press, no result before it", () => {
  const html = renderToStaticMarkup(<Theft />);
  expect(html).toContain("Watch it stop a theft");
  expect(html).not.toMatch(/\/tx\/|taken/);
});
