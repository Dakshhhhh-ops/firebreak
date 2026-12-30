// Reads, from Horizon, the exact calls of 22 Feb 2026 that crates/replay-lab/tests/february_on_copy.rs sends again on a copy of mainnet
// at ledger 61340351: the second 106.74 round (eval/mainnet-replay/february-txs.json) and every request of the attacker after that ledger
// (fixtures/yieldblox-2026-02/requests.json): the three loans of eval/real-loans/february.json and the two deposits of collateral between them.
// Writes february-calls.json. Read-only: public Horizon, no key, nothing signed or sent.
//   node eval/mainnet-copy/february-fetch.ts
import { readFileSync, writeFileSync } from 'node:fs';

const here = (f: string) => new URL(f, import.meta.url);
const json = (f: string) => JSON.parse(readFileSync(here(f), 'utf8'));
const round = json('../mainnet-replay/february-txs.json')['61340367'].tx as string;
const COPY = 61340351, loans = Object.keys(json('../real-loans/february.json'));
const requests = json('../../fixtures/yieldblox-2026-02/requests.json').filter((r: { ledger: number }) => r.ledger > COPY);
if (requests.filter((r: { tx: string }) => loans.includes(r.tx)).length !== loans.length) throw new Error('the three loans are not all after the copy');

const calls = [];
for (const [what, tx] of [['round', round], ...requests.map((r: { kind: string; tx: string }) => [r.kind, r.tx])]) {
  const url = `https://horizon.stellar.org/transactions/${tx}/operations`;
  const op = (await (await fetch(url)).json())._embedded.records[0];
  const t = await (await fetch(`https://horizon.stellar.org/transactions/${tx}`)).json();
  if (op.type !== 'invoke_host_function' || !op.transaction_successful) throw new Error(`${tx}: not a successful contract call`);
  // parameters: the contract, the function's name, then its arguments, each as base64 ScVal XDR
  const [contract, fn, ...args] = op.parameters.map((p: { value: string }) => p.value);
  calls.push({ what, tx, ledger: t.ledger, closed_at: t.created_at, closed: Date.parse(t.created_at) / 1000, source_account: op.source_account, contract, function: fn, args, source: url });
}
writeFileSync(here('february-calls.json'), JSON.stringify(calls, null, 1) + '\n');
console.log(`saved ${calls.length} calls`);
