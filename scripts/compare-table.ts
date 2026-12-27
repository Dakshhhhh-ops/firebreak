// Writes the table in docs/WHY-NOT-A-FEED.md from the saved runs in eval/compare, so the two can't drift apart.
//   node scripts/compare-table.ts           rewrites the table
//   node scripts/compare-table.ts --check   fails if the table, or a number in the sentences around it, differs from the runs
import { readFileSync, writeFileSync } from 'node:fs';

type Run = {
  story: string; design: string; minutes: number; left_at_a_false_price_usd: number; refused_minutes: Record<string, number>;
  loans_at_a_false_price: { usd: number }; taken_in_a_false_liquidation_usd: number;
  liquidations: { begun: number; done: number }; bad_debt_usd: { attacker: number; others: number };
};
type Months = { asset: string; minutes: number; designs: { design: string; refused_minutes: number }[] };
const PAGE = 'docs/WHY-NOT-A-FEED.md', START = '<!-- table:start (scripts/compare-table.ts) -->', END = '<!-- table:end -->';
const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const { runs, thirteen_months: months } = JSON.parse(read('eval/compare/results.json')) as { runs: Run[]; thirteen_months: Months[] };
const costs = JSON.parse(read('eval/compare/costs.json')) as { design: string; instructions: number }[];

const BOTH = 'guarded feed and door', POOLS = ['plain', 'guarded feed', 'door', BOTH], STRICT = 'door, second source decides';
function run(story: string, design: string): Run {
  const found = runs.filter((r) => r.story === story && r.design === design);
  if (found.length !== 1) throw new Error(`${found.length} runs of "${story}" with "${design}"`);
  return found[0];
}
const money = (usd: number) => (usd >= 1e6 ? `$${(usd / 1e6).toFixed(2)}M` : `$${(Math.round(usd / 100) * 100).toLocaleString('en-US')}`);
const left = (story: string) => (design: string) => {
  const r = run(story, design), all = money(r.left_at_a_false_price_usd);
  return r.loans_at_a_false_price.usd === 0 && r.taken_in_a_false_liquidation_usd > 0 ? `${all}, no loan` : all;
};
/** Refused minutes. The questions in a row must have the same answer, or the row would hide one. */
const refused = (story: string, ...questions: string[]) => (design: string) => {
  const all = [...new Set(questions.map((q) => run(story, design).refused_minutes[q]))];
  if (all.length !== 1 || all[0] === undefined) throw new Error(`"${story}", "${design}": ${questions.join(', ')}: ${all.join(', ')}`);
  return `${all[0]} min`;
};
const share = (design: string) => (design === 'plain' || design === BOTH ? 'not counted' : months.map(({ asset, minutes, designs }) => `${asset} ${((100 * designs.find((d) => d.design === design)!.refused_minutes) / minutes).toFixed(2)}%`).join(', '));
const instructions = (design: string) => `${(costs.find((c) => c.design === design)!.instructions / 1e6).toFixed(1)} million`;

const SAVE = ['save a loan by adding as much again', 'save a loan by paying half'], LOANS = ['borrow', 'take collateral out'];
const OWN = "The pool's own source is silent", SECOND = 'The second source is silent', DEEP = 'The deepest fall, B on time', FAST = 'The fastest fall, B 30 minutes late';
const row = (name: string, cell: (design: string) => string) => `| ${[name, ...POOLS.map(cell)].join(' | ')} |`;
const words = (...cells: string[]) => `| ${cells.join(' | ')} |`;
const table = [
  words('', 'Plain pool', 'Guarded feed', 'Our door', 'Feed and door'),
  '|---|---|---|---|---|',
  words('**Money that left at a false price**', '', '', '', ''),
  row('February as it was: one source wrong for 10 minutes', left('February, one source')),
  row('Both sources wrong for 10 minutes', left('February, both sources')),
  row('Both wrong for two hours', left('February, both sources, two hours')),
  row('One source climbs 10% a round, then stays up', left('Climb, one source')),
  row('Both climb like that', left('Climb, both sources')),
  words("**The pool's own source is silent for an hour**", '', '', '', ''),
  row('No new liquidation can start', refused(OWN, 'liquidate')),
  row('A loan in liquidation can only be saved by paying everything', refused(OWN, ...SAVE)),
  row('No borrowing, no taking collateral out while in debt', refused(OWN, ...LOANS)),
  words('**The second source is silent for an hour**', '', '', '', ''),
  row('No new liquidation can start', refused(SECOND, 'liquidate')),
  row('A loan in liquidation can only be saved by paying everything', refused(SECOND, ...SAVE)),
  row('No borrowing, no taking collateral out while in debt', refused(SECOND, ...LOANS)),
  words('**Real prices**', '', '', '', ''),
  row('XLM loses 24.9% in 21 hours: no new liquidation', refused(DEEP, 'liquidate')),
  row('The same fall: no borrowing', refused(DEEP, ...LOANS)),
  row('XLM loses 9.6% in 20 minutes, second source 30 minutes late: no new liquidation', refused(FAST, 'liquidate')),
  row('The same fall: no borrowing', refused(FAST, ...LOANS)),
  row('A quiet week: no borrowing against USTRY', refused('Quiet week', 'borrow against another asset')),
  row('13 months: part of the time in which the price is refused', share),
  words('**What it takes**', '', '', '', ''),
  row('Instructions for one loan', instructions),
  words('Who has to change something', 'Nobody', 'Nobody. Whoever opens the pool names the feed', 'The pool gives the door its admin role. Every app that borrows there has to call the door: [three small changes in a script, more in a whole web app](DOOR.md#for-an-app)', 'As with the door'),
  words('A pool that is already open', '', 'Never. A Blend pool keeps its feed', 'Yes, if its admin has every right. We found [no large open pool](DOOR.md#limits) where that is so. Elsewhere it takes [a second contract](DOOR.md#a-pool-whose-admin-can-only-set-the-status), and stops less', 'Never, because of the feed'),
  words('What the owners must trust', 'One source', 'Two sources, and the code of the feed', 'Two sources, the code of the door and its engine (not audited), and their own key', 'All of that'),
];

/** The numbers in the sentences. Each is worked out here, and the page must say it in these words. */
function facts(): string[] {
  const all = (story: string, design: string) => money(run(story, design).left_at_a_false_price_usd);
  const loans = (story: string, design: string) => money(run(story, design).loans_at_a_false_price.usd);
  const LONG = 'February, both sources, two hours', CLIMB = 'Climb, both sources', ONE = 'February, one source';
  const falls = runs.filter((r) => r.story.includes('fall'));
  if (falls.some((r) => r.bad_debt_usd.others + r.bad_debt_usd.attacker > 0)) throw new Error('a fall left bad debt');
  const deep = new Set(falls.filter((r) => r.story.includes('deepest')).map((r) => `${r.liquidations.done} of ${r.liquidations.begun}`));
  if (deep.size !== 1) throw new Error('the pools finished different numbers of liquidations');
  const free = (design: string) => run('Climb, one source', design).minutes - run('Climb, one source', design).refused_minutes['end a right liquidation for free'];
  if (free('plain') !== free('door') || free('guarded feed') !== 0) throw new Error('ending a liquidation for free differs');
  if (run(ONE, BOTH).left_at_a_false_price_usd + run('Climb, one source', BOTH).left_at_a_false_price_usd > 0) throw new Error('both together lost money with one wrong source');
  const always = ['add collateral', 'pay back', 'take a deposit back', 'leave with everything', 'save a loan by paying everything'];
  if (runs.some((r) => always.some((question) => r.refused_minutes[question] !== 0))) throw new Error('something that always worked was refused');
  const victim = run(ONE, 'door');
  return [
    `lost ${all(LONG, 'guarded feed')} with the guarded feed and ${all(LONG, 'door')} with the door`,
    `The victim loses ${money(victim.taken_in_a_false_liquidation_usd)}, and the pool is left with ${money(victim.bad_debt_usd.others)} of bad debt`,
    `for ${free('door')} of ${run('Climb, one source', 'door').minutes} minutes`,
    `${loans(LONG, STRICT)} of loans in the two hours and ${loans(CLIMB, STRICT)} in the climb`,
    `${all(LONG, BOTH)} in the two hours and ${all(CLIMB, BOTH)} in the climb`,
    `finished ${[...deep][0]} liquidations`,
    `${instructions(BOTH)} instructions`,
  ];
}

const page = read(PAGE), from = page.indexOf(START), to = page.indexOf(END);
if (from < 0 || to < from) throw new Error(`${PAGE} has no place for the table`);
const wanted = page.slice(0, from) + [START, ...table, END].join('\n') + page.slice(to + END.length);
if (wanted !== page && process.argv.includes('--check')) throw new Error(`${PAGE} is out of date. Run node scripts/compare-table.ts`);
if (wanted !== page) writeFileSync(PAGE, wanted);
const missing = facts().filter((fact) => !page.includes(fact));
if (missing.length) throw new Error(`${PAGE} doesn't say:\n${missing.join('\n')}`);
console.log(`${PAGE} says what the saved runs say`);
