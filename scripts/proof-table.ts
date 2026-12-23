// Writes the proof links in README.md from deployments/testnet.json, so they can't drift from the recorded run.
//   node scripts/proof-table.ts           rewrites the block between the proof markers
//   node scripts/proof-table.ts --check   fails if the block is out of date or the README has a placeholder left
import { readFileSync, writeFileSync } from 'node:fs';

type Step = { step: string; tx?: { hash: string; ok: boolean; error?: string } };
type Contracts = Record<string, { id: string }>;
const record = JSON.parse(readFileSync('deployments/testnet.json', 'utf8')) as {
  contracts: Contracts;
  scenario: { steps: Step[] };
  sandbox: { contracts: Contracts };
  status_admin: { contracts: Contracts; steps: Step[] };
};

const EXPLORER = 'https://stellar.expert/explorer/testnet';
const START = '<!-- proof:start (scripts/proof-table.ts) -->';
const END = '<!-- proof:end -->';

/** The start of the recorded step's name, what a reader should see, and whether the network accepted or refused it. */
const MAIN: [string, string, 'accepted' | 'refused'][] = [
  ['Trigger at a normal price', 'At a normal price nobody can trigger', 'refused'],
  ['Trigger in Active mode', 'After a bad price an outsider stops new borrowing', 'accepted'],
  ['Borrow of 50,000 tUSDC', 'The same 50,000 tUSDC loan that worked before', 'refused'],
  ['Supplier withdraws', 'A supplier still gets money out', 'accepted'],
  ['Outsider calls the guardian', 'An outsider tries to lift the stop', 'refused'],
  ['Recovery after', 'After 6 normal prices and about 30 minutes an outsider reopens the pool', 'accepted'],
];
const OWNERS: [string, string, 'accepted' | 'refused'][] = [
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
const block = [
  START,
  '**The brake on our main test pool**', '', head, ...rows(record.scenario.steps, MAIN), '',
  '**The route for Fixed v2.1**, on our own pool with the same admin contract code as mainnet and a real 4-of-7 multisig', '', head, ...rows(record.status_admin.steps, OWNERS), '',
  '| Contract on testnet | Address |', '|---|---|',
  contract('Main pool', record.contracts.pool), contract('Its guardian', record.contracts.guardian), contract('Its policy engine', record.contracts.policy_engine),
  contract('Pool behind a status-only admin', record.status_admin.contracts.pool), contract('Public sandbox pool', record.sandbox.contracts.pool),
  END,
].join('\n');

const readme = readFileSync('README.md', 'utf8');
const nl = readme.includes('\r\n') ? '\r\n' : '\n';
const from = readme.indexOf(START), to = readme.indexOf(END);
if (from < 0 || to < from) throw new Error('README.md has no proof markers');
const next = readme.slice(0, from) + block.replaceAll('\n', nl) + readme.slice(to + END.length);
if (process.argv.includes('--check')) {
  const left = readme.match(/\b[A-Z_]*PLACEHOLDER\b|\bTODO\b/);
  if (left) throw new Error(`README.md still contains ${left[0]}`);
  if (next !== readme) throw new Error('README.md proof links are out of date: run node scripts/proof-table.ts');
  console.log('README proof links match deployments/testnet.json');
} else if (next !== readme) {
  writeFileSync('README.md', next);
  console.log('README.md updated');
}
