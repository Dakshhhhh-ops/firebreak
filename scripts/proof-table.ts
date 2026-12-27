// Writes the recorded runs into README.md and docs/PROOF.md and draws the README's picture, so they can't drift from deployments/testnet.json and testnet-door.json.
//   node scripts/proof-table.ts           rewrites the blocks between the markers and docs/img/attack*.svg
//   node scripts/proof-table.ts --check   fails if any of that is out of date, if a number in the README differs from its source, or if a placeholder is left
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { countRace } from '../packages/web/scripts/race-counts.mjs';
import { attackOf, attackPicture, day, dollars } from './attack-picture.ts';
import type { DoorRecord } from './door-lib.ts';
import type { TwinPool, Twins, TwinStep, TxEntry } from './lib.ts';

type Step = { step: string; tx?: { hash: string; ok: boolean; error?: string } };
type Contracts = Record<string, { id: string }>;
/** The fields of a census that the README's numbers come from. */
type CensusPool = {
  status: number; can_install: string; backstop_data: { tokens: number }; money: { supplied_usd: number; borrowed_usd: number };
  contract: { owner_control: { account: { thresholds: { med: number }; signers: { weight: number }[] } } };
};
type DemandPool = { group: string; writes: { before: number; after: number; time: string }[]; now: { status: number; install_route: string } };
const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const json = (path: string) => JSON.parse(read(path));
const record = json('deployments/testnet.json') as {
  contracts: Contracts;
  scenario: { steps: Step[] };
  sandbox: { contracts: Contracts };
  status_admin: { contracts: Contracts; steps: Step[] };
  twins?: Twins;
};
const door = json('deployments/testnet-door.json') as DoorRecord;

const EXPLORER = 'https://stellar.expert/explorer/testnet';

/** The start of the recorded step's name, what a reader should see, and whether the network accepted or refused it. */
const MAIN: [string, string, 'accepted' | 'refused'][] = [
  ['Trigger at a normal price', 'At a normal price nobody can trigger', 'refused'],
  ['Trigger in Active mode', 'After a bad price an outsider stops new borrowing', 'accepted'],
  ['Borrow of 50,000 tUSDC', 'The 50,000 tUSDC loan that a dry run still allowed before the stop', 'refused'],
  ['Supplier withdraws', 'A supplier still gets money out', 'accepted'],
  ['Outsider calls the guardian', 'An outsider tries to lift the stop', 'refused'],
  ['Recovery after', 'After 6 normal prices and about 30 minutes an outsider reopens the pool', 'accepted'],
];
const OWNERS: [string, string, 'accepted' | 'refused'][] = [
  ['The other DAO tries to accept', 'A guardian with other owners tries to take a spare admin contract', 'refused'],
  ['Hand-over with three of the seven', 'Three of seven signatures try to hand the pool over', 'refused'],
  ['Multisig makes the guardian accept it', 'Four signatures complete the hand-over', 'accepted'],
  ['Trigger in Active mode', 'An outsider stops borrowing through the pool\'s own admin contract', 'accepted'],
  ['Borrow of 50,000 tUSDC', 'The loan after the stop', 'refused'],
  ['Multisig lifts the freeze with the lane closed', 'The owners overrule Firebreak', 'accepted'],
  ['Multisig accepts it', 'The owners take full control back', 'accepted'],
];

function rows(steps: Step[], wanted: typeof MAIN): string[] {
  return wanted.map(([name, text, outcome]) => {
    const tx = steps.find((s) => s.step.startsWith(name))?.tx;
    if (!tx) throw new Error(`testnet.json has no recorded step "${name}"`);
    if (tx.ok !== (outcome === 'accepted')) throw new Error(`"${name}" was not ${outcome} on the ledger`);
    return `| ${text} | ${outcome}${tx.error ? ` (${tx.error})` : ''} | [${tx.hash.slice(0, 8)}](${EXPLORER}/tx/${tx.hash}) |`;
  });
}
const contract = (label: string, c?: { id: string }) => `| ${label} | [${c!.id}](${EXPLORER}/contract/${c!.id}) |`;

const head = '| What happens | The network\'s answer | Transaction |\n|---|---|---|';
const proof = [
  '**The emergency stop on our main test pool**', '', head, ...rows(record.scenario.steps, MAIN), '',
  '**The route for Fixed v2.1**, on our own pool with the same admin contract code as mainnet and a real 4-of-7 multisig', '', head, ...rows(record.status_admin.steps, OWNERS), '',
  '| Contract on testnet | Address |', '|---|---|',
  contract('Main pool', record.contracts.pool), contract('Its guardian', record.contracts.guardian), contract('Its policy engine', record.contracts.policy_engine),
  contract('Pool behind a status-only admin', record.status_admin.contracts.pool), contract('Public sandbox pool', record.sandbox.contracts.pool),
];

// ---- the price door
const utc = (t: string) => `${day(t)}, ${t.slice(11, 16)} UTC`;
const link = (text: string, tx: TxEntry) => `[${text}](${EXPLORER}/tx/${tx.hash})`;

/** The README's first screen: the picture, then the same loans with their transactions. attackOf refuses a record in which one of them ended differently. */
function attackBlock(d: DoorRecord): string[] {
  const run = attackOf(d), asked = d.loans.map((l) => dollars(l.usd)), honest = dollars(run.honest.door.usd), last = run.loans.at(-1)!;
  const got = (p: 'open' | 'door') => dollars(run.loans.reduce((n, l) => n + l[p].usd, 0));
  const pool = (p: 'open' | 'door') => `[${p === 'open' ? 'Without' : 'With'} Firebreak](${EXPLORER}/contract/${d.contracts[`${p}_pool`].id})`;
  const alt = `The same false price hits two equal lending pools. Before it, both pay an honest loan of ${honest}. At the false price the pool without Firebreak pays the attacker's loans of ${asked.join(', ')}, together ${got('open')}. The pool with Firebreak refuses all of them, so the attacker gets ${got('door')}. The last loan is transaction ${last.open.tx.hash} on the pool without it and ${last.door.tx.hash} on the pool with it.`;
  return [
    `<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/attack-still.svg"><img src="docs/img/attack.svg" width="700" alt="${alt}"></picture>`, '',
    `The last loan, ${asked.at(-1)}: ${link('paid', last.open.tx)} without Firebreak, ${link('refused', last.door.tx)} with it. **What still gets past the door:** once its second price source was false too, it ${link(`paid ${dollars(run.loss.usd)}`, run.loss.tx)} for collateral worth ${dollars(Number(d.collateral) / 1e7 * d.prices.normal)}.`, '',
    '<details><summary>Every loan with its transaction</summary>', '',
    `| Who asks for how much | ${pool('open')} | ${pool('door')} |`, '|---|---|---|',
    `| An honest user, ${honest} at the normal price | ${link('paid', run.honest.open)} | ${link('paid', run.honest.door.tx)} |`,
    ...run.loans.map((l, i) => `| The attacker, ${asked[i]} at the false price | ${link('paid', l.open.tx)} | ${link('refused', l.door.tx)} |`),
    `| **The attacker got** | **${got('open')}** | **${got('door')}** |`,
    `| What still gets past the door: ${dollars(run.loss.usd)} for collateral worth ${dollars(Number(d.collateral) / 1e7 * d.prices.normal)}, once its second price source is false too | not asked | **${link('paid', run.loss.tx)}** |`, '',
    `Recorded on ${day(run.from)}, ${run.from.slice(11, 16)} to ${run.to.slice(11, 16)} UTC, on Stellar's test network, where tokens are worth nothing, at 1/${Math.round(Number(d.loans[0].february_amount) / (Number(d.loans[0].amount) / 1e7))} of February's amounts. We ${link('set the false price', run.false_price)}. No bot was running, and nobody sent a stop. "Refused" is the door's own answer: the transaction went through and moved no money. Straight at the pool, past the door, the same loans failed (${run.loans.map((l, i) => link(`${i + 1}`, l.straight.tx)).join(', ')}).`, '',
    '</details>',
  ];
}

/** Every step of the door's recorded story, also the loan it lost. */
function doorBlock({ contracts, story }: DoorRecord): string[] {
  const pool = { open: 'without', door: 'with', both: 'both' };
  return [
    '| Pool | What happens | Answer | What the network shows afterwards |', '|---|---|---|---|',
    ...story!.steps.map((s) => `| ${pool[s.pool]} | ${s.step} | ${link(s.answer, s.tx)} | ${s.observed} |`), '',
    '| Contract on testnet | Address |', '|---|---|',
    contract('Pool without the door', contracts.open_pool), contract('Pool with the door', contracts.door_pool), contract('The door', contracts.door), contract('Its policy engine', contracts.engine),
    contract('Price source A, which both pools use', contracts.feed_a), contract('Price source B, the door\'s second source', contracts.feed_b),
  ];
}

// ---- the emergency stop: two pools, one attack
const twinPools = ({ contracts }: Twins) => (['control', 'protected'] as const).map((p) => `[${p === 'control' ? 'Without' : 'With'} Firebreak](${EXPLORER}/contract/${contracts[`${p}_pool`].id})`).join(' | ');
const races = countRace(json('eval/race.json'))!;

function twinsBlock(t: Twins): string[] {
  const { steps = [], summary, race } = t;
  if (!summary || !race?.rounds.length) throw new Error('testnet.json has no finished twins story or no race rounds');
  const step = (part: TwinStep['part'], pool: TwinStep['pool'], name: string, ok: boolean): TwinStep => {
    const s = steps.find((x) => x.part === part && x.pool === pool && x.step.startsWith(name));
    if (!s) throw new Error(`testnet.json has no twins step "${name}" on ${pool}`);
    if (s.tx.ok !== ok) throw new Error(`"${name}" on ${pool} was not ${ok ? 'accepted' : 'refused'} on the ledger`);
    return s;
  };
  const answer = ({ tx }: TwinStep, yes: string) => link(tx.ok ? yes : `refused (${tx.error})`, tx);
  const price = (s: TwinStep) => `| ${s.step} | ${link('published', s.tx)} | same price |`;
  const loans = steps.filter((s) => s.part === 'attack' && s.pool === 'control' && s.loan !== undefined);
  const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
  const total = (p: TwinPool) => `lent ${usd(summary[p].lent_usd)}, refused ${usd(summary[p].refused_usd)}`;
  const won = race.rounds.filter((r) => r.borrow.ok).length;
  if (won !== race.attacker_won) throw new Error(`the attacker's loans went through in ${won} rounds, but the record says ${race.attacker_won}`);
  return [
    `| What happens | ${twinPools(t)} |`, '|---|---|---|',
    price(step('attack', 'both', 'Bad price', true)),
    `| An outsider calls \`trigger\` | nothing to call | ${answer(step('attack', 'protected', 'Trigger', true), 'borrowing stopped')} |`,
    ...loans.map(({ step: name }) => `| ${name} | ${answer(step('attack', 'control', name, true), 'lent')} | ${answer(step('attack', 'protected', name, false), 'lent')} |`),
    `| **In total** | **${total('control')}** | **${total('protected')}** |`,
    price(step('honest', 'both', 'A large but ordinary move', true)),
    `| An outsider calls \`trigger\` | nothing to call | ${answer(step('honest', 'protected', 'Trigger', false), '')} |`,
    `| An ordinary loan | ${answer(step('honest', 'control', 'The user borrows', true), 'lent')} | ${answer(step('honest', 'protected', 'The user borrows', true), 'lent')} |`,
    '',
    '**Here we sent the trigger before the first loan.** It shows what the stop does, not that it always comes in time.', '',
    `**We also recorded races on the protected pool,** one trigger against one attack. The attacker won ${won} of ${race.rounds.length}: ${race.rounds.map((r, i) => link(`${i + 1} ${r.borrow.ok ? 'lent' : 'refused'}`, r.borrow)).join(', ')}. These rounds are a demonstration. The ${races.setups.reduce((n, s) => n + s.rounds, 0)} counted rounds in [RACE.md](RACE.md) are the measurement.`,
  ];
}
if (!record.twins) throw new Error('testnet.json has no twins');

// ---- the numbers in the sentences of the README and of its longer part, docs/WHO-NEEDS-IT.md
/** Every one of them, worked out again from its file, in the words these two pages use. A number that is not in here has no source, and the check fails. */
function facts(): string[] {
  const { starts, borrowed_usd_without_firebreak: borrowed } = json('eval/replay-yieldblox.json');
  const [loan1, , loan3] = starts.first_bad_round.seconds_to_each_borrow, night = new Date(starts.first_bad_round.ts * 1000).toISOString().slice(0, 10);
  const onIce = Date.parse(`${night}T${read('docs/SPEC.md').match(/\| (\d\d:\d\d:\d\d) \| \d+ \| Pool goes on ice/)![1]}Z`) / 1000;
  const alone = races.setups.filter((s) => s.triggers === 1 && s.attacks === 1), sum = (k: 'rounds' | 'attacker_won') => alone.reduce((n, s) => n + s[k], 0);
  const feb = races.february!;
  if (feb.paid_with_firebreak || feb.paid_with_check_only !== feb.rounds) throw new Error('the README says the pool with only the check always paid and the other never did, and eval/race.json says otherwise');
  const census = json(`packages/census/snapshots/${readdirSync('packages/census/snapshots').filter((f) => f.endsWith('.json')).sort().pop()}`);
  const opened = (census.pools as CensusPool[]).filter((p) => p.status !== 6 && p.backstop_data.tokens > 0), able = opened.filter((p) => p.can_install === 'yes'), lending = able.filter((p) => p.status <= 1);
  const { money, contract: { owner_control: { account } } } = lending[0], million = (n: number) => `$${(n / 1e6).toFixed(2)}M`;
  const [, xlm, debt] = read('packages/web/src/lib/holders.ts').match(/xlm: ([\d.]+), usdc_debt: ([\d.]+)/)!;
  const { earlier, later } = json('eval/fixed-v2.1-example.json').reserves[0].periods, rule = json('eval/thresholds.json').policy;
  const share = '5%', { from, to, total: judged, hourly_limit: { door: { requests, refused: { [share]: ceiling } } } } = json('eval/real-loans/results.json');
  const demand = readdirSync('packages/census/demand').filter((f) => f.endsWith('.md')).sort().pop(), history = read(`packages/census/demand/${demand}`), install = read('docs/INSTALL.md');
  const [, pools, since] = history.match(/status changes on (\d+) pools, from (\d{4})-04-/)!, [, offs, byAdmin, byRule] = history.match(/switched off (\d+) times, on \d+ pools:\*\* (\d+) times by the pool's admin, (\d+) times by/)!;
  const all = (json(`packages/census/demand/${demand!.replace('.md', '.json')}`).pools as DemandPool[]).filter((p) => p.group !== 'Scheduled').map((p) => ({ ...p, opened: p.writes.find((w) => w.before === 6 && w.after !== 6)!.time }));
  const young = all.filter((p) => p.opened >= '2026'), full = all.filter((p) => ['admin-key', 'governor-vote'].includes(p.now.install_route));
  if (full.some((p) => p.now.status < 2)) throw new Error('the README says new loans are off in every pool whose admin has the full role, and the census says otherwise');
  const [, xlmYear, usdYear] = install.match(/about (\d+) XLM a year \((\$\d+)\)/)!, [, goIn] = install.match(/The owners sign (\d+) transactions/)!, [, getOut] = install.match(/\| Leaving \|.*?\| (\d+) transactions/)!;
  const live = json('eval/forward/rule.json');
  /** Native code and built files together, from the table under "Run it yourself". */
  const calls = (row: string) => [...read('docs/DOOR-ATTACKS.md').split('\n').find((l) => l.startsWith(`| ${row} |`))!.matchAll(/([\d,]+) calls/g)].reduce((n, m) => n + Number(m[1].replaceAll(',', '')), 0).toLocaleString('en-US');
  const [, logEnds] = read('scripts/attack-log.ts').match(/ENDS_AT = '(.+?)'/)!, [, publish] = read('scripts/attack-job.sh').match(/ATTACK_PUBLISH_SECONDS:-(\d+)/)!;
  return [
    day(starts.first_bad_round.ts * 1000), `about ${million(borrowed)}`, `three loans in ${loan3 - loan1} seconds`, `${Math.floor((onIce - starts.first_bad_round.ts - loan3) / 60)} minutes after the last one`,
    `${feb.rounds - feb.paid_with_firebreak} of ${feb.rounds}`, `${sum('attacker_won')} of ${sum('rounds')}`,
    `${judged.loans} real loans`, `${new Date(from).getUTCDate()} to ${day(to)}`, `refused ${judged.refused}`, `could not judge ${judged["can't be judged"]} of them`, utc(live.start_utc), utc(live.end_utc), `Until ${day(logEnds)}`, `about every ${+publish / 60} minutes`,
    `At ${share} of what lenders had`, `refused ${ceiling.requests} of ${requests}`, `${ceiling.by_pool.YieldBlent.refused} of them in one small pool`,
    utc(census.generated_at), `${opened.length} opened pools`, `${able.length} could`, `${lending.length} of those`, `${million(money.supplied_usd)} supplied`, `${million(money.borrowed_usd)} borrowed`,
    `${account.thresholds.med} of its owners' ${account.signers.filter((s) => s.weight > 0).length} signatures`, `${xlm}% of the XLM`, `${debt}% of the USDC debt`, `${Math.floor((later.to_ts - earlier.from_ts) / (365.25 * 7200))} months`,
    `${pools} opened pools we found on Blend and its forks`, `${young.length} opened in 2026`, `${young.filter((p) => p.opened >= '2026-09-30').length} of them since 30 September`, `${young.filter((p) => p.group !== 'Blend v2').length} of those ${young.length} run`,
    `${full.length} of the ${all.length} have`, `off in all ${full.length}`, `those ${all.length} pools`, `Since April ${since}`, `${offs} times:`, `${byAdmin} times by a pool`, `${byRule} times by Blend`,
    `${goIn} transactions to go in, ${getOut} to get out`, `about ${xlmYear} XLM a year (${usdYear})`,
    `${calls('Every kind of request, alone and in every pair')} systematic`, `${calls('Random calls by five people')} random calls`,
    `${read('CLAIMS.md').match(/(\d+) checks, 0 failed/)![1]} ok, 0 failed`, `${rule.normal_rounds} normal prices`, `${(rule.min_hold_ledgers * 5) / 60} minutes`,
    // Not in a file of ours. Checked by hand, and each has its link and its row in CLAIMS.md.
    '514 payments', '27 February 2026', '59,619,554.85 XLM', '982,541.44 USDC', '13,323.03 EURC', '22 December 2026', '24 December 2026', '$120,000', '105,000 USDC', '$42,500', '4-of-7 group', '27 December 2026', '15 December 2026, 22:51 UTC',
  ];
}
/** Without the block that this script writes. It is compared as a whole. */
const prose = (readme: string) => readme.replace(/<!-- attack:start[^]*?attack:end -->/, '');
function wrongNumbers(pages: string): string[] {
  // Names, links and commands are not claims about a number.
  let text = prose(pages).replace(/<!--[^]*?-->|```[^]*?```|`[^`]*`|\]\([^)]*\)|<img[^>]*>|^\d\. |v2\.1|Node 22\.18/gm, ' ');
  const claims = read('CLAIMS.md'), problems: string[] = [];
  for (const fact of facts()) {
    if (!text.includes(fact)) problems.push(`neither page says "${fact}", which is what its source says now`);
    if (!fact.match(/[$\d][\d.,/:]*(?<=\d)[%M]?/g)!.every((n) => claims.includes(n))) problems.push(`CLAIMS.md has no row for "${fact}"`);
    text = text.replaceAll(fact, ' ');
  }
  return [...problems, ...(text.match(/\S*\d\S*/g) ?? []).map((n) => `${n} is in README.md or docs/WHO-NEEDS-IT.md, and scripts/proof-table.ts knows no source for it`)];
}

// ---- write or check
function fill(text: string, name: string, lines: string[]): string {
  const start = `<!-- ${name}:start (scripts/proof-table.ts) -->`, end = `<!-- ${name}:end -->`;
  const from = text.indexOf(start), to = text.indexOf(end);
  if (from < 0 || to < from) throw new Error(`no ${name} markers`);
  return text.slice(0, from) + [start, ...lines, end].join('\n') + text.slice(to + end.length);
}
const readme = read('README.md');
const files: Record<string, string> = {
  'README.md': fill(readme, 'attack', attackBlock(door)),
  'docs/PROOF.md': fill(fill(fill(read('docs/PROOF.md'), 'proof', proof), 'twins', twinsBlock(record.twins)), 'door', doorBlock(door)),
  'docs/img/attack.svg': attackPicture(door, true),
  'docs/img/attack-still.svg': attackPicture(door, false),
};
const stale = Object.keys(files).filter((path) => !existsSync(path) || read(path) !== files[path]);
if (process.argv.includes('--check')) {
  const left = readme.match(/\b[A-Z_]*PLACEHOLDER\b|\bTODO\b/);
  if (left) throw new Error(`README.md still contains ${left[0]}`);
  if (stale.length) throw new Error(`out of date: ${stale.join(', ')}. Run node scripts/proof-table.ts`);
  const pages = readme + read('docs/WHO-NEEDS-IT.md'), wrong = wrongNumbers(pages);
  if (wrong.length) throw new Error(wrong.join('\n'));
  // The check checks itself: with one digit changed, any of the numbers must be caught.
  for (const fact of facts()) if (!wrongNumbers(prose(pages).replaceAll(fact, fact.replace(/\d/, (d) => `${(+d + 1) % 10}`))).length) throw new Error(`a wrong "${fact}" would go unnoticed`);
  console.log('README.md, docs/PROOF.md and the picture match the recorded runs, and every number in the README and docs/WHO-NEEDS-IT.md matches its source');
} else {
  for (const path of stale) writeFileSync(path, files[path]);
  console.log(stale.length ? `updated ${stale.join(', ')}` : 'nothing to update');
}
