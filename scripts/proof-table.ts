// Writes the recorded runs into README.md and docs/PROOF.md and draws the README's picture, so they can't drift from deployments/testnet.json and testnet-door.json.
//   node scripts/proof-table.ts           rewrites the blocks between the markers and docs/img/attack*.svg
//   node scripts/proof-table.ts --check   fails if any of that is out of date, if a number in one of the PAGES differs from its source, if a link between our pages leads nowhere, or if a placeholder is left
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { countRace } from '../packages/web/scripts/race-counts.mjs';
import { attackOf, attackPicture, day, dollars } from './attack-picture.ts';
import type { DoorRecord } from './door-lib.ts';
import { liveBlock, marketFacts, poolsTable } from './market-facts.ts';
import type { TwinPool, Twins, TwinStep, TxEntry } from './lib.ts';

type Step = { step: string; tx?: { hash: string; ok: boolean; error?: string } };
type Contracts = Record<string, { id: string }>;
/** The fields of a census that the README's numbers come from. */
type CensusPool = {
  status: number; can_install: string; backstop_data: { tokens: number }; money: { supplied_usd: number; borrowed_usd: number };
  contract: { owner_control: { account: { thresholds: { med: number }; signers: { weight: number }[] } } };
};
type DemandPool = { group: string; writes: { before: number; after: number; time: string; by: string }[]; now: { status: number; install_route: string; admin_code?: string; supplied_usd: number } };
const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const json = (path: string) => JSON.parse(read(path));
const record = json('deployments/testnet.json') as {
  contracts: Contracts;
  scenario: { steps: Step[] };
  sandbox: { contracts: Contracts };
  status_admin: { contracts: Contracts; steps: Step[] };
  twins?: Twins;
};
const door = json('deployments/testnet-door.json') as DoorRecord, attacked = json('deployments/testnet-attack.json') as DoorRecord;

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

/** The README's first proof: the picture, and one attack of the attack log that the network itself shows (verify.ts reads its amounts and answers). docs/PROOF.md has every loan of the picture. attackOf refuses a record in which one of them ended differently. */
function attackBlocks(d: DoorRecord): { short: string[]; loans: string[] } {
  const run = attackOf(d), asked = d.loans.map((l) => dollars(l.usd)), honest = dollars(run.honest.door.usd), pair = attacked.pair!;
  if (!pair.open.ok || pair.straight.ok || !pair.door.ok) throw new Error('testnet-attack.json: the pair ended in another way than README.md says');
  const got = (p: 'open' | 'door') => dollars(run.loans.reduce((n, l) => n + l[p].usd, 0));
  const pool = (p: 'open' | 'door') => `[${p === 'open' ? 'Without' : 'With'} Firebreak](${EXPLORER}/contract/${d.contracts[`${p}_pool`].id})`;
  const alt = `The same false price hits two equal lending pools. The one without Firebreak pays the attacker ${got('open')} in ${asked.length} loans, and the one with it pays ${got('door')}.`, scale = `1/${Math.round(Number(d.loans[0].february_amount) / (Number(d.loans[0].amount) / 1e7))} of February's amounts`;
  const picture = `<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/attack-still.svg"><img src="docs/img/attack.svg" width="700" alt="${alt}"></picture>`;
  const short = [
    picture, '',
    "The picture is [February's loans](docs/PROOF.md#the-price-door) again, made small and with test money. A second attack can be checked on the network itself. At a false price, somebody in debt asks each pool for 150 XLM of the collateral back:", '',
    `- Without the lock, [150 XLM left the pool](${EXPLORER}/tx/${pair.open.hash}).`,
    `- With the lock, [the transaction failed](${EXPLORER}/tx/${pair.straight.hash}).`, '',
    `That one went straight at the pool, where every such request fails. The only way in is the lock, and it ${link('refused the same request', pair.door)} because of the price. The explorer calls that one "successful", because the lock answered instead of failing.`,
  ];
  const loans = [
    `| Who asks for how much | ${pool('open')} | ${pool('door')} |`, '|---|---|---|',
    `| An honest user, ${honest} at the normal price | ${link('paid', run.honest.open)} | ${link('paid', run.honest.door.tx)} |`,
    ...run.loans.map((l, i) => `| The attacker, ${asked[i]} at the false price | ${link('paid', l.open.tx)} | ${link('refused', l.door.tx)} |`),
    `| **The attacker got** | **${got('open')}** | **${got('door')}** |`,
    `| What still gets past the lock: ${dollars(run.loss.usd)} for collateral worth ${dollars(Number(d.collateral) / 1e7 * d.prices.normal)}, once its second price source is false too | not asked | **${link('paid', run.loss.tx)}** |`, '',
    `Recorded on ${day(run.from)}, ${run.from.slice(11, 16)} to ${run.to.slice(11, 16)} UTC, on Stellar's test network, where tokens are worth nothing, at ${scale}. We ${link('set the false price', run.false_price)}. No bot was running, and nobody sent a stop. "Refused" is the lock's own answer: the transaction went through and moved no money. Straight at the pool, past the lock, the same loans failed (${run.loans.map((l, i) => link(`${i + 1}`, l.straight.tx)).join(', ')}).`,
  ];
  return { short, loans };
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

// ---- the numbers in the sentences of the pages that most people read
const PAGES = ['README.md', 'JUDGE.md', 'docs/WHO-NEEDS-IT.md'];
/** Parts of other pages that are checked in the same way: what stands between their `checked` marks. */
const PARTS = ['docs/VERIFICATION.md', 'docs/DETAILS.md'];
function checkedPart(path: string): string {
  const parts = [...read(path).matchAll(/<!-- checked:start[^>]*-->([^]*?)<!-- checked:end -->/g)].map((m) => m[1]);
  if (!parts.length) throw new Error(`${path} has no part between checked marks`);
  return parts.join('\n');
}
/**
 * Every one of them, worked out again from its file, in the words these pages use. A number that is not in here has no source, and the check fails.
 * No count may hold the same thing twice. Where a file does that, this takes it out again.
 */
function facts(): string[] {
  const { starts, borrowed_usd_without_firebreak: borrowed } = json('eval/replay-yieldblox.json');
  const [loan1, , loan3] = starts.first_bad_round.seconds_to_each_borrow, night = new Date(starts.first_bad_round.ts * 1000).toISOString().slice(0, 10);
  const onIce = Date.parse(`${night}T${read('docs/SPEC.md').match(/\| (\d\d:\d\d:\d\d) \| \d+ \| Pool goes on ice/)![1]}Z`) / 1000;
  const alone = races.setups.filter((s) => s.triggers === 1 && s.attacks === 1), sum = (k: 'rounds' | 'attacker_won') => alone.reduce((n, s) => n + s[k], 0);
  const feb = races.february!;
  if (feb.paid_with_firebreak || feb.paid_with_check_only !== feb.rounds) throw new Error('the README says the stop always won behind the pool\'s own check, and eval/race.json says otherwise');
  const run = attackOf(door), worth = dollars(Number(door.collateral) / 1e7 * door.prices.normal);
  const census = json(`packages/census/snapshots/${readdirSync('packages/census/snapshots').filter((f) => f.endsWith('.json')).sort().pop()}`);
  const { contract: { owner_control: { account } } } = (census.pools as CensusPool[]).find((p) => p.can_install === 'yes' && p.status <= 1)!, million = (n: number) => `$${(n / 1e6).toFixed(2)}M`;
  const signatures = `${account.thresholds.med} of ${account.signers.filter((s) => s.weight > 0).length} signatures`;
  const [, xlm, debt] = read('packages/web/src/lib/holders.ts').match(/xlm: ([\d.]+), usdc_debt: ([\d.]+)/)!;
  const { earlier, later } = json('eval/fixed-v2.1-example.json').reserves[0].periods;
  const share = '5%', { from, to, total: judged, flash_loans: flash, hourly_limit: { door: { requests, refused: { [share]: ceiling } } } } = json('eval/real-loans/results.json');
  const demand = readdirSync('packages/census/demand').filter((f) => f.endsWith('.json')).sort().pop();
  const all = (json(`packages/census/demand/${demand}`).pools as DemandPool[]).filter((p) => p.group !== 'Scheduled').map((p) => ({ ...p, opened: p.writes.find((w) => w.before === 6 && w.after !== 6)!.time }));
  // An account that can sign, a vote, or a contract whose function list has a call to anything: `invoke` at ce84b965, `execute` at c514d35e.
  const full = all.filter((p) => ['admin-key', 'governor-vote'].includes(p.now.install_route) || /^(ce84b965|c514d35e)/.test(p.now.admin_code ?? ''));
  const young = all.filter((p) => p.opened >= '2026');
  if (full.some((p) => p.now.status < 2)) throw new Error('docs/WHO-NEEDS-IT.md says new loans are off in every pool whose admin has the full role, and the census says otherwise');
  const off = all.flatMap((p) => p.writes.filter((w) => w.before < 2 && w.after >= 2 && w.after < 6).map((w) => ({ ...w, holds: p.now.supplied_usd }))), by = (who: string) => off.filter((w) => w.by === who).length;
  const other = young.filter((p) => p.group !== 'Blend v2').length, small = off.filter((w) => w.holds < 1000).length, ran = (code: string) => young.filter((p) => p.group === code).length;
  /** Native code and built files, from the table under "Run it yourself". The systematic search makes the same calls on both, so they count once. The random one starts from other seeds, so they add up. */
  const calls = (row: string, same: boolean) => {
    const [native, built] = [...read('docs/DOOR-ATTACKS.md').split('\n').find((l) => l.startsWith(`| ${row} |`))!.matchAll(/([\d,]+) calls/g)].map((m) => Number(m[1].replaceAll(',', '')));
    if (same !== (native === built)) throw new Error(`docs/DOOR-ATTACKS.md: "${row}" ran ${native} and ${built} calls, and the README ${same ? 'counts them once' : 'adds them up'}`);
    return (same ? native : native + built).toLocaleString('en-US');
  };
  const outside = read('docs/OUTSIDE-CHECKS.md'), twice = Number(outside.match(/counts each of the (\d+) places twice/)![1]);
  const [found, fixed, left] = [1, 2, 3].map((i) => [...outside.matchAll(/^\| \[[^|]+\|[^|]+\| (\d+) \| (\d+) \| (\d+) \|$/gm)].reduce((n, m) => n + Number(m[i]), 0));
  if (found !== fixed + left) throw new Error(`docs/OUTSIDE-CHECKS.md: ${fixed} fixed and ${left} left do not make ${found}`);
  const watched = 1798381200, rounds = read('eval/live-shadow-fixed-v2.1.jsonl').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => 'backfilled' in r && r.ts <= watched);
  const passed = json('eval/second-sources/results.json').requests.total;
  if (passed.allowed !== passed.requests) throw new Error('the README says every request would have passed with a second source, and eval/second-sources/results.json says otherwise');
  const users = (JSON.parse(read('eval/ten-users/summary.json')) as { run: string; calls: number; disagreements: unknown[]; episodes: { short_usd: number }[] }[]).filter((r) => /^(history|second-source)/.test(r.run));
  if (users.length !== 4 || users.some((r) => r.disagreements.length)) throw new Error('README.md says that all calls of the ten users were answered as the rules say, and eval/ten-users/summary.json says otherwise');
  // README.md and JUDGE.md name one pool for every loan that can't be judged
  const blent = read('eval/real-loans/verdicts.csv').split('\n').filter((l) => l.includes(',YieldBlent,borrow,')), unjudged = blent.filter((l) => l.includes(",can't be judged,")).length;
  if (unjudged !== judged["can't be judged"]) throw new Error(`eval/real-loans/verdicts.csv has ${unjudged} loans at YieldBlent that can't be judged, and results.json has ${judged["can't be judged"]} in all`);
  const { read_at: counted, paid_back: paid, lend_today: { all: again } } = json('eval/lenders/results.json');
  type Sizes = Record<'ordinary' | 'contracts', { over_1: number }>;
  const { that_lend: lenders, all_15: anywhere, pools: counts } = json('packages/census/depositors/results.json') as { that_lend: Sizes; all_15: Sizes; pools: (Sizes & { pool: string; lends: boolean; largest_pct: number })[] };
  const overOne = (s: Sizes) => (s.ordinary.over_1 + s.contracts.over_1).toLocaleString('en-US'), at = (name: string) => counts.find((p) => p.pool === name)!;
  if (counts.filter((p) => p.lends).length !== 2) throw new Error('our pages count the lenders of two pools, and packages/census/depositors/results.json says otherwise');
  const grid = json('eval/settings/results.json') as { settings: number; region: { without_second_source: { settings: number } }; beat_ours: { settings: number }; rows: { february_refused: number }[] };
  if (grid.rows.some((r) => r.february_refused !== 3)) throw new Error('our pages say that every setting refuses February, and eval/settings/results.json says otherwise');
  const adapter = read('packages/adapter/blend-ui/app.patch').split('\n').filter((l) => /^\+(?!\+\+ )/.test(l)).length + 1; // and the one in package.json that names the library
  const patch = read('examples/blend-ui/lock.patch').split('\n');
  const [, logEnds] = read('scripts/attack-log.ts').match(/ENDS_AT = '(.+?)'/)!;
  return [
    ...marketFacts(),
    day(starts.first_bad_round.ts * 1000), `In ${day(starts.first_bad_round.ts * 1000).replace(/^\d+ /, '')} one price`, `about ${million(borrowed)}`, `three loans in ${loan3 - loan1} seconds`, `${Math.floor((onIce - starts.first_bad_round.ts - loan3) / 60)} minutes after the last`,
    `within ${loan1 - 1} seconds blocks all three loans, ${million(borrowed)}`, `From ${loan3} seconds on it blocks none`, `${loan1} seconds before the first of the three loans`,
    `honest loan of ${dollars(run.honest.door.usd)}`, `ask each for ${dollars(door.loans[1].usd)}`, `paid ${dollars(run.loss.usd)} for collateral worth ${worth}`,
    `${sum('attacker_won')} of ${sum('rounds')}`,
    `${judged.loans} real loans`, `${flash.fully_repaid_in_the_same_transaction} were repaid in the same transaction`, `${unjudged} of the ${blent.length} plain loans at YieldBlent, whose price contract always answers 1 for USDC`, `${[...read('eval/model-runs/run-2-native.txt').matchAll(/ (\d+) calls, no difference/g)].reduce((n, [, calls]) => n + Number(calls), 0).toLocaleString('en-US')} more`, `all ${users.reduce((n, r) => n + r.calls, 0).toLocaleString('en-US')} calls were answered`, `lent ${dollars(users.reduce((n, r) => n + r.episodes.reduce((m, e) => m + e.short_usd, 0), 0))} that nothing covered`, `${flash.fully_repaid_in_the_same_transaction} of the ${judged.loans} were repaid in the same transaction`, `${new Date(from).getUTCDate()} to ${day(to)}`, `passed ${judged.allowed}. The other ${judged["can't be judged"]} it could not judge`,
    `the losses of ${paid.lenders} accounts`, `below $${Math.round(paid.median_usd)}`, `${paid.largest_pct_of_money}% of the money. Another ${paid.too_small_to_be_paid} accounts`, `${paid.contracts} of the ${paid.lenders} are contracts`,
    `On ${day(counted)} at most ${again.lend_again} of the ${paid.lenders}, or ${again.lend_again_pct}%`, `${again.lend_today} have $1 or more in any of the 15 opened pools, ${again.only_in_yieldblox} of them only in YieldBlox`, `${again.lend_again} is an upper limit`,
    `${overOne(lenders)} accounts have deposits of more than $1`, `${lenders.contracts.over_1} of them are contracts`, `${Math.round(at('FixedV2.1').largest_pct)}% of the deposits in the larger pool`, `In all 15 opened pools it is ${overOne(anywhere)} accounts, but ${overOne(at('FixedV2'))} of those are in Fixed V2`,
    `${grid.settings} settings`, `${grid.region.without_second_source.settings} pass as many real loans as ours`, `${grid.beat_ours.settings} did better than ours there`,
    `Until ${day(logEnds)}`,
    `At ${share} of what lenders had`, `refused ${ceiling.requests} of ${requests}`,
    signatures, `${xlm}% of the XLM`, `${debt}% of the USDC debt`, `${Math.floor((later.to_ts - earlier.from_ts) / (365.25 * 7200))} months`,
    `${young.length} of the ${all.length} opened in 2026`, `${young.filter((p) => p.opened >= '2026-09-30').length} of them since 30 September`, `${other} of the ${young.length} run a fork's own code`,
    `Of the ${all.length} opened pools we found, ${young.length} opened in 2026, ${ran('Precept')} of them on Precept's code`, `${ran('BLNT V3')} run BLNT's, and ${ran('Precept')} run Precept's`,
    `in ${all.filter((p) => p.group === 'Precept').length} of the ${all.length} pools`,
    `Since ${day(off.map((w) => w.time).sort()[0])} new loans were switched off ${off.length} times`, `${by('admin')} times by a pool`, `${by('rule')} times by Blend`, `${small} of the ${off.length} were on pools that hold less than $1,000 today`,
    `${calls('Every kind of request, alone and in every pair', true)} systematic`, `${calls('Random calls by five people', false)} random calls`, `${found - twice} findings`, `fixed ${fixed} and left ${left - twice}`,
    `${read('CLAIMS.md').match(/(\d+) checks, 0 failed/)![1]} ok, 0 failed`,
    `Of the ${rounds.length.toLocaleString('en-US')} rounds until ${utc(new Date(watched * 1000).toISOString())}, we saw ${rounds.filter((r) => !r.backfilled).length} live`,
    `${patch.filter((l) => /^\+(?!\+\+ )/.test(l)).length} lines in ${patch.filter((l) => l.startsWith('diff --git')).length} files`,
    `${adapter} added lines`, `library of ${read('packages/adapter/src/index.ts').trimEnd().split('\n').length} lines`,
    // Not in a file of ours. Checked by hand, and each has its link or command and its row in CLAIMS.md.
    '514 payments', '27 February 2026', '59,619,554.85 XLM', '982,541.44 USDC', '13,323.03 EURC', '59,329,560.1 XLM', '22 December 2026', '24 December 2026', '$120,000', '$42,500', 'July 2026', '9 November 2026',
    '28 December, 08:36 UTC', '4 November', '10 November 2026', '27 December 2026', '15 December 2026, 22:51 UTC', 'at most 10% a round', 'after 10 to 20 minutes', 'all 69 rounds', 'all 83 tests pass', 'all 61 mistakes', '17 claims', '17 passed, 0 failed', '150 XLM of the collateral back', '150 XLM left the pool', '1 recorded but not checked', '42 transactions',
    'Node 22.18', '10 to 20 seconds', 'About 5 minutes', '1 to 2 minutes', 'then 1 to 2', '15 s', '100 s', '40 more for the install', '2 to 3 minutes', '2 minutes there', '1 s', '2 s once built',
  ];
}
/** Without the blocks that this script writes. They are compared as a whole. */
const prose = (page: string) => page.replace(/<!-- (attack|live|pools):start[^]*?\1:end -->/g, '');
function wrongNumbers(pages: string): string[] {
  // Names, links and the numbers of steps are not claims about a number.
  let text = prose(pages).replace(/<!--[^]*?-->|\]\([^)]*\)|<img[^>]*>|^\| \d \||v2\.1/gm, ' ');
  const claims = read('CLAIMS.md'), problems: string[] = [];
  // The longest one first, so that a short one can't bite a piece out of it.
  for (const fact of facts().sort((a, b) => b.length - a.length)) {
    if (!text.includes(fact)) problems.push(`no page says "${fact}", which is what its source says now`);
    if (!fact.match(/[$\d][\d.,/:]*(?<=\d)[%M]?/g)!.every((n) => claims.includes(n))) problems.push(`CLAIMS.md has no row for "${fact}"`);
    text = text.replaceAll(fact, ' ');
  }
  return [...problems, ...(text.match(/\S*\d\S*/g) ?? []).map((n) => `${n} is in ${[...PAGES, ...PARTS].join(' or ')}, and scripts/proof-table.ts knows no source for it`)];
}

// ---- the links between our pages
/** The names that GitHub gives to the headings of a page. */
function headings(page: string): Set<string> {
  const names = new Set<string>();
  for (const [, title] of page.replace(/^```[^]*?^```/gm, '').matchAll(/^#{1,6} (.+)$/gm)) {
    const name = title.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-');
    let free = name;
    for (let n = 1; names.has(free); n++) free = `${name}-${n}`;
    names.add(free);
  }
  return names;
}
function deadLinks(path: string, page: string): string[] {
  const links = [...page.replace(/^```[^]*?^```|`[^`\n]*`/gm, '').matchAll(/\]\(([^)\s]+)\)|(?:src|srcset|href)="([^"]+)"/g)].map((m) => m[1] ?? m[2]).filter((l) => !/^[a-z]+:/.test(l));
  return links.filter((link) => {
    const [file, heading] = decodeURIComponent(link).split('#'), target = file ? posix.join(posix.dirname(path), file) : path;
    return !existsSync(target) || (heading && target.endsWith('.md') && !headings(read(target)).has(heading));
  }).map((link) => `${path}: ${link} leads nowhere`);
}

// ---- write or check
function fill(text: string, name: string, lines: string[]): string {
  const start = `<!-- ${name}:start (scripts/proof-table.ts) -->`, end = `<!-- ${name}:end -->`;
  const from = text.indexOf(start), to = text.indexOf(end);
  if (from < 0 || to < from) throw new Error(`no ${name} markers`);
  return text.slice(0, from) + [start, ...lines, end].join('\n') + text.slice(to + end.length);
}
const readme = read('README.md'), attack = attackBlocks(door);
const files: Record<string, string> = {
  'README.md': fill(readme, 'attack', attack.short),
  'docs/WHO-NEEDS-IT.md': fill(fill(read('docs/WHO-NEEDS-IT.md'), 'pools', poolsTable()), 'live', liveBlock()),
  'docs/PROOF.md': fill(fill(fill(fill(read('docs/PROOF.md'), 'loans', attack.loans), 'proof', proof), 'twins', twinsBlock(record.twins)), 'door', doorBlock(door)),
  'docs/img/attack.svg': attackPicture(door, true),
  'docs/img/attack-still.svg': attackPicture(door, false),
};
const stale = Object.keys(files).filter((path) => !existsSync(path) || read(path) !== files[path]);
if (process.argv.includes('--check')) {
  const left = readme.match(/\b[A-Z_]*PLACEHOLDER\b|\bTODO\b/);
  if (left) throw new Error(`README.md still contains ${left[0]}`);
  if (stale.length) throw new Error(`out of date: ${stale.join(', ')}. Run node scripts/proof-table.ts`);
  const pages = [...PAGES.map(read), ...PARTS.map(checkedPart)].join('\n'), markdown = execFileSync('git', ['ls-files', '*.md'], { encoding: 'utf8' }).trim().split('\n').filter((path) => existsSync(path));
  const wrong = [...wrongNumbers(pages), ...markdown.flatMap((path) => deadLinks(path, read(path)))];
  if (wrong.length) throw new Error(wrong.join('\n'));
  // The check checks itself: with one digit changed, any of the numbers must be caught, and so must a link to nowhere.
  for (const fact of facts()) if (!wrongNumbers(prose(pages).replaceAll(fact, fact.replace(/\d/, (d) => `${(+d + 1) % 10}`))).length) throw new Error(`a wrong "${fact}" would go unnoticed`);
  if (deadLinks('README.md', '[a](docs/NONE.md) [b](JUDGE.md#none) [c](JUDGE.md#judge-guide)').length !== 2) throw new Error('a dead link would go unnoticed');
  console.log(`README.md, docs/PROOF.md and the picture match the recorded runs. Every number in ${PAGES.join(', ')} and in the checked parts of ${PARTS.join(' and ')} matches its source, and every link between our ${markdown.length} pages leads somewhere`);
} else {
  for (const path of stale) writeFileSync(path, files[path]);
  console.log(stale.length ? `updated ${stale.join(', ')}` : 'nothing to update');
}
