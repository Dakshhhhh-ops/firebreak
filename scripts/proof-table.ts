// Writes the proof links in README.md from deployments/testnet.json, so they can't drift from the recorded run.
//   node scripts/proof-table.ts           rewrites the blocks between the proof and the twins markers
//   node scripts/proof-table.ts --check   fails if a block is out of date or the README has a placeholder left
import { readFileSync, writeFileSync } from 'node:fs';
import type { TwinPool, Twins, TwinStep, TxEntry } from './lib.ts';

type Step = { step: string; tx?: { hash: string; ok: boolean; error?: string } };
type Contracts = Record<string, { id: string }>;
const record = JSON.parse(readFileSync('deployments/testnet.json', 'utf8')) as {
  contracts: Contracts;
  scenario: { steps: Step[] };
  sandbox: { contracts: Contracts };
  status_admin: { contracts: Contracts; steps: Step[] };
  twins?: Twins;
};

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
  '**The brake on our main test pool**', '', head, ...rows(record.scenario.steps, MAIN), '',
  '**The route for Fixed v2.1**, on our own pool with the same admin contract code as mainnet and a real 4-of-7 multisig', '', head, ...rows(record.status_admin.steps, OWNERS), '',
  '| Contract on testnet | Address |', '|---|---|',
  contract('Main pool', record.contracts.pool), contract('Its guardian', record.contracts.guardian), contract('Its policy engine', record.contracts.policy_engine),
  contract('Pool behind a status-only admin', record.status_admin.contracts.pool), contract('Public sandbox pool', record.sandbox.contracts.pool),
];

// ---- two pools, one attack
const link = (text: string, tx: TxEntry) => `[${text}](${EXPLORER}/tx/${tx.hash})`;
function twinsBlock({ steps = [], summary, race, contracts }: Twins): string[] {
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
  const pool = (label: string, p: TwinPool) => `[${label}](${EXPLORER}/contract/${contracts[`${p}_pool`].id})`;
  return [
    `| What happens | ${pool('Without Firebreak', 'control')} | ${pool('With Firebreak', 'protected')} |`, '|---|---|---|',
    price(step('attack', 'both', 'Bad price', true)),
    `| An outsider calls \`trigger\` | nothing to call | ${answer(step('attack', 'protected', 'Trigger', true), 'borrowing stopped')} |`,
    ...loans.map(({ step: name }) => `| ${name} | ${answer(step('attack', 'control', name, true), 'lent')} | ${answer(step('attack', 'protected', name, false), 'lent')} |`),
    `| **In total** | **${total('control')}** | **${total('protected')}** |`,
    price(step('honest', 'both', 'A large but ordinary move', true)),
    `| An outsider calls \`trigger\` | nothing to call | ${answer(step('honest', 'protected', 'Trigger', false), '')} |`,
    `| An ordinary loan | ${answer(step('honest', 'control', 'The user borrows', true), 'lent')} | ${answer(step('honest', 'protected', 'The user borrows', true), 'lent')} |`,
    '',
    '**Here we sent the trigger before the first loan.** It shows what the stop does, not that it always comes in time.', '',
    `**We also recorded races on the protected pool,** one trigger against one attack. The attacker won ${won} of ${race.rounds.length}: ${race.rounds.map((r, i) => link(`${i + 1} ${r.borrow.ok ? 'lent' : 'refused'}`, r.borrow)).join(', ')}. These rounds are a demonstration. The 80 counted rounds in the table above are the measurement.`,
  ];
}
if (!record.twins) throw new Error('testnet.json has no twins');

const readme = readFileSync('README.md', 'utf8');
const nl = readme.includes('\r\n') ? '\r\n' : '\n';
function fill(text: string, name: string, lines: string[]): string {
  const start = `<!-- ${name}:start (scripts/proof-table.ts) -->`, end = `<!-- ${name}:end -->`;
  const from = text.indexOf(start), to = text.indexOf(end);
  if (from < 0 || to < from) throw new Error(`README.md has no ${name} markers`);
  return text.slice(0, from) + [start, ...lines, end].join(nl) + text.slice(to + end.length);
}
const next = fill(fill(readme, 'proof', proof), 'twins', twinsBlock(record.twins));
if (process.argv.includes('--check')) {
  const left = readme.match(/\b[A-Z_]*PLACEHOLDER\b|\bTODO\b/);
  if (left) throw new Error(`README.md still contains ${left[0]}`);
  if (next !== readme) throw new Error('README.md proof links are out of date: run node scripts/proof-table.ts');
  console.log('README proof links match deployments/testnet.json');
} else if (next !== readme) {
  writeFileSync('README.md', next);
  console.log('README.md updated');
}
