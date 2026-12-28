// The numbers of the page "What gets through", each read from the file that proves it. If a file or its sentence is gone, the build stops:
// a page about our own failures must not lose one quietly. Only the big count may be missing, and the page then says so.

/** Kinds of simulated lies, in eval/big-tests/methods.json, and what each lock did to them. `null` until the file is there: it is written only after the whole count. */
export function simulated(m) {
  if (!m) return null;
  const old = m.methods?.indexOf("old lock, second source decides") ?? -1, fresh = m.methods?.indexOf("new lock, second source decides") ?? -1;
  if (old < 0 || fresh < 0 || !m.rows?.every((r) => r.cases > 0 && r.stopped.length === m.methods.length)) throw new Error("eval/big-tests/methods.json has another shape than the page expects");
  return m.rows.map((r) => ({ kind: r.kind.replace(/^simulated:? /, ""), honest: r.honest, all: r.cases, old_stopped: r.stopped[old], new_stopped: r.stopped[fresh] }));
}

export function getsThrough(text, json) {
  const need = (value, what) => { if (value === null || value === undefined) throw new Error(`The page "What gets through" needs ${what}`); return value; };
  const file = (p) => need(json(p), p);
  /** The numbers in one sentence of a page. */
  const says = (p, pattern) => need(need(text(p), p).match(pattern), `${pattern} in ${p}`).slice(1).map((n) => Number(n.replace(/,/g, "")));

  const attacks = file("eval/attack-log/summary.json"), sudden = file("eval/worst-price-log/summary.json");
  const story = file("deployments/testnet-worst-price.json"), before = file("deployments/testnet-door.json").story.steps;
  const real = file("eval/worst-price/results.json").real_loans, window = real.windows["95"];
  const add = (counts) => counts.reduce((n, c) => ({ attempts: n.attempts + c.attempts, paid: n.paid + c.paid, usd: n.usd + c.usd }), { attempts: 0, paid: 0, usd: 0 });
  const step = (what, which) => need(which, `the step "${what}"`);
  const at = (pool, prices, answer) => step(`${pool}, ${prices}, ${answer}`, story.story.steps.find((s) => s.pool === pool && s.prices === prices && s.answer === answer && s.tx.call === "submit" && (s.attack || prices !== "every source suddenly false")));
  const tx = ({ got, usd, tx: { hash } }) => ({ got: got ?? null, usd, hash });
  // Runs of the page where visitors play the thief. Its first pool has no lock, though the file calls it "present".
  const runs = file("deployments/testnet-visitor-runs.json");
  const open = (lie) => step(`a pool without a lock pays, ${lie}`, runs[lie].run.loans.present.verdict === "lent" && runs[lie].run.loans.present.hash);
  const lost = at("new", "the whole window false", "Done");
  const allFalse = before.findIndex((s) => s.step.startsWith("The bad price stays"));
  // What Reflector's own code hands out when prices are missing, and what the lock does then.
  const silence = file("eval/big-tests/gaps.json"), gap = (what, which) => step(`gaps.json: ${what}`, silence.table.find(which));
  const short = gap("a silence after which a lie takes fewest rounds", (g) => g.false_rounds_needed === Math.min(...silence.table.map((t) => t.false_rounds_needed)) && /^The newest \d+ to/.test(g.missing));
  const long = gap("the longest silence that changes nothing", (g) => g.false_rounds_needed === silence.table[0].false_rounds_needed && /^The newest \d+ to/.test(g.missing));
  const ten = gap("ten missing", (g) => g.missing.startsWith("The newest 10,"));
  const out = attacks.ways.find((w) => w.way === "collateral_out"), worst = "docs/WORST-PRICE.md";

  return {
    records: story.policy.records, min_history: story.policy.min_history, round_minutes: 5, max_age_minutes: Number(story.policy.max_age) / 60, second_source_pct: story.policy.ref_max_dev_bps / 100,
    one_source: { from: attacks.started_at, until: attacks.last_round_at, open: { ...add(attacks.ways.map((w) => w.open)), tx: attacks.ways[0].open.last_tx }, lock: { ...add(attacks.ways.flatMap((w) => [w.straight, w.through_door ?? { attempts: 0, paid: 0, usd: 0 }])), tx: attacks.ways[0].through_door.last_tx }, out: { attempts: out.open.attempts, paid: out.open.paid, tx: out.open.last_tx } },
    all_sources: { from: sudden.started_at, until: sudden.last_round_at, old: sudden.attacks.present, new: sudden.attacks.new },
    story: {
      lost: { ...tx(lost), security_usd: Number(need(lost.step.match(/worth \$([\d.]+)$/), "the security's worth in the lost step")[1]) }, next: tx(at("new", "the whole window false", "contract #2")),
      old: tx(at("present", "every source suddenly false", "Done")), new: tx(at("new", "every source suddenly false", "contract #8")),
      /** One source false for all of its rounds, the other honest. */
      held: tx(step("all rounds of one source false", before.slice(allFalse).find((s) => s.answer === "Refused: Abnormal"))),
      old_lost: tx(step("A LOSS", before.find((s) => s.step.startsWith("A LOSS")))),
    },
    no_lock: { always: open("always"), all: open("all") },
    test: {
      short: says(worst, /\| (\d+), (\d+) or (\d+) rounds \|/), long: [...says(worst, /\| \*\*(\d+) rounds, \d+ minutes/), ...says(worst, /\| (\d+) rounds \| \$/)],
      // At Reflector, whose feed hands out one more price: false rounds, and minutes after the first.
      reflector: says(worst, /it takes (\d+) there, (\d+) minutes after the first/),
      climb: says(worst, /at ([\d.]+)% a round, a loan is worth more than its collateral after (\d+) rounds instead of (\d+)/),
      // False rounds that are enough at a new source.
      new_feed: says(worst, /Nothing, the feed is new \| \| \*\*\d+\*\* \| (\d+) \|/)[0], 
      // `from`: so many missing rounds make it easier, `until`: so many still don't. `before_minutes`: enough with the setting of 9.
      silence: { from: Number(short.missing.match(/\d+/)[0]), rounds: short.false_rounds_needed, minutes: short.minutes_from_first_to_last_false_price, until: Number(long.missing.match(/to (\d+)/)[1]), full_minutes: long.minutes_from_first_to_last_false_price, before_minutes: says("eval/big-tests/GAPS.md", /a lie of (\d+) minutes would be enough\. We fixed how to choose/)[0] },
      // Tokens, what they still get, and what would be right.
      old_price: says(worst, /Then (\d+) tokens still get \$(\d+), as at the deployed lock\. \$(\d+) would be right/),
      // Only the feed climbs: the pool without the lock, and the one with it.
      one_climbs: says("eval/second-sources/README.md", /(\d+)% a round for 49 rounds, then stand still/).concat(says("eval/second-sources/README.md", /RedStone and Chainlink \| pays from round (\d+) on \| refuses all (\d+) rounds/)),
      tolerance: says("docs/DOOR-ATTACKS.md", /The loan is larger, (\d+) dollars instead of (\d+) against ([\d,]+)\./),
    },
    honest: {
      loans: real.stopped_by_todays_lock.loans + window.loans.asked, by_limit: real.stopped_by_todays_lock.loans, by_rule: window.loans.refused, past_limit: window.loans.asked, pct: window.loans.pct,
      requests: window.all.asked, requests_refused: window.all.refused, requests_pct: window.all.pct, target_pct: says("eval/worst-price/RULES.md", /Below (\d+)% at 95 minutes/)[0],
      largest_usd: window.loans.largest_refused_usd, if_smaller: window.loans.would_pass_if_smaller_by_pct["at most 1"], days: says("eval/worst-price/RULES.md", /Real loans, (\d+) to (\d+) December 2026/),
      less: says("eval/worst-price/README.md", /can borrow ([\d.]+)% less on a normal day\.\*\* One time in (\d+) it is ([\d.]+)%/),
      after_rise: says(worst, /really rises to (\d+)%.*?\| (\d+) \| (\d+) \|/), after_lie: says(worst, /shows the collateral at (\d+)%.*?for one round \| (\d+) \| (\d+) \|/),
      // Rounds until an honest loan passes again after ten missing ones, and the minutes it took with the setting of 9.
      after_ten: [Math.max(...ten.honest_loan_passes_after_rounds), says("eval/big-tests/GAPS.md", /honest people would wait only (\d+) minutes after ten missing prices/)[0]],
      gaps: says(worst, /it is ([\d,]+) rounds, ([\d.]+) days, instead of (\d+) rounds/),
      unjudged: says("eval/real-loans/README.md", /\*\*(\d+) real loans: .* The other (\d+) it could not judge/), thin: says("eval/README.md", /(\d+) of (\d+) assets fail/),
    },
    simulated: simulated(json("eval/big-tests/methods.json")), moments: json("eval/big-tests/methods.json")?.moments ?? null,
    // The count of sudden lies alone. Its longest lie is shorter, so more moments have room for it.
    sudden_moments: file("eval/big-tests/results/run-deployed-18.json").lie_moments,
  };
}
