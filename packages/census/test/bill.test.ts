import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Address, Networks, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import { CUSHION, type Costs, billTable, recorded, yearly } from '../src/bill.ts';

const root = join(import.meta.dirname, '..', '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const page = read('docs/INSTALL.md'), costs = JSON.parse(read('eval/install-costs.json')) as Costs;
const evidence = (hash: string) => JSON.parse(read(`deployments/evidence/${hash}.json`)) as { envelopeXdr: string; resultMetaXdr: string };

test('the page shows the bill as computed: if not, run `npm run bill` and paste it between the markers', () => {
  expect(page.split(/<!-- bill:start.*-->\n/)[1].split('\n<!-- bill:end -->')[0]).toBe(billTable());
  const y = yearly(costs), year = Math.max(y.first, y.later);
  expect(read('docs/WHY-SIGN.md')).toContain(`**About ${Math.round(year)} XLM a year, $${Math.round(year * costs.xlm_usd)} on 27 December,**`);
});

test('the bill counts what the record holds', () => {
  const r = recorded();
  for (const g of [r.rehearse, r.hand_over, r.policy, r.overrule, r.leave]) expect(g.signatures).toBe(4 * g.calls);
  expect([r.seconds_in, r.seconds_out]).toEqual([145, 15]); // "2 min 25 s" and "15 s" on the page
  const y = yearly(costs, r);
  expect(y.transactions).toBe(11);
  expect(y.later).toBeCloseTo(y.code + y.data + r.trigger.xlm / 3 + r.recover.xlm, 9);
  // Two ways to the same price: the upload is 120 days of storage and next to nothing else.
  expect(y.upload).toBeCloseTo((y.code * costs.first_lifetime_ledgers) / 6_307_200, 1);
  expect(costs.same_code_per_year.mainnet).toBeCloseTo(costs.same_code_per_year.testnet, 6);
});

test('a dry run asks for 15% more than the network keeps, as the three costliest recorded transactions show', () => {
  for (const hash of ['bd3e420c4653980f7cb6905a8496510f5af801410a282e48f504d0b0f1a173d2', '67706e2aebe4c2ccb8794e336d241db0c68861f759d8082b95f9a52c66a6963f', '05ff044deb3f76d1cba709e086d6242b6947b3e0afb1e57475ad1ada94fb08a9']) {
    const e = evidence(hash), meta: any = xdr.TransactionMeta.fromXDR(e.resultMetaXdr, 'base64'), paid = (meta.v4 ?? meta.v3).sorobanMeta.ext.v1;
    const asked = Number((xdr.TransactionEnvelope.fromXDR(e.envelopeXdr, 'base64') as any).v1.tx.ext.sorobanData.resourceFee);
    expect((asked - Number(paid.totalNonRefundableResourceFeeCharged)) / Number(paid.totalRefundableResourceFeeCharged)).toBeCloseTo(CUSHION, 2);
  }
});

test('each command on the page is what its linked transaction called', () => {
  const rows = [...page.matchAll(/`call \$(\w+) (\w+)[^`]*`.*\/testnet\/tx\/(\w{64})\)/g)];
  expect(rows).toHaveLength(17);
  const { contracts } = JSON.parse(read('deployments/testnet.json')).status_admin;
  const names: Record<string, string> = { ENGINE: contracts.policy_engine.id, GUARDIAN: contracts.guardian.id, SPARE: contracts.rehearsal.id, STATUS_ADMIN: contracts.status_admin.id };
  for (const [, contract, fn, hash] of rows) {
    const call = (TransactionBuilder.fromXDR(evidence(hash).envelopeXdr, Networks.TESTNET) as any).operations[0].func.invokeContract;
    expect([Address.fromScAddress(call.contractAddress).toString(), String(call.functionName)], hash).toEqual([names[contract], fn]);
  }
});

test('what the page says about the price of storage follows from the stored settings', () => {
  const { bytes, target_bytes } = costs.mainnet_contract_data, gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;
  // The network's formula: -17000 + 27000 * bytes / target, and never below 1000 stroops per KB.
  expect(-17_000 + (27_000 * bytes) / target_bytes).toBeLessThan(1000);
  expect(page).toContain(`stores more than ${gb((target_bytes * 18) / 27)} of contract data. On 27 Dec it was ${gb(bytes)}. At ${gb(target_bytes)}, the network's target, it is ten times as high`);
  expect(costs.longest_lifetime_ledgers / 17_280).toBe(180);
  expect(costs.code.reduce((n, c) => n + c.upload, 0)).toBeLessThan(70);
});
