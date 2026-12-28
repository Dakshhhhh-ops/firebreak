import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Contract, StrKey, xdr } from '@stellar/stellar-sdk';
import { expect, it } from 'vitest';
import { find, kindOf, reaches, SAVED, table, type Saved } from '../src/readers.ts';
import { couldAsk, tokensIn } from '../src/readers-check.ts';
import { addressesIn, asNumber, calls, countCalls, FEED_LIST, head, loads, places, readCode, records, writeBefore, type Code, type Held } from '../src/readers-scan.ts';

const id = (n: number) => Buffer.alloc(32, n), name = (n: number) => FEED_LIST[n].address;
const [A, B, C] = [1, 2, 3].map(id), raw = (b: Buffer) => b.toString('latin1');
const u32 = (...n: number[]) => Buffer.concat(n.map((x) => { const b = Buffer.alloc(4); b.writeUInt32BE(x); return b; }));
const contract = (b: Buffer) => new Contract(StrKey.encodeContract(b)).address().toScAddress();
const own = xdr.ScVal.scvLedgerKeyContractInstance(), persistent = xdr.ContractDataDurability.persistent;

/** The network's record of one call, as it stands in a ledger file. */
const called = (from: Buffer | null, to: Buffer, fn: string, ok: boolean) => Buffer.from(new xdr.DiagnosticEvent({
  inSuccessfulContractCall: ok,
  event: new xdr.ContractEvent({
    ext: (xdr.ExtensionPoint as any).v0(), contractId: from && (contract(from) as any).contractId, type: xdr.ContractEventType.diagnostic,
    body: (xdr.ContractEventBody as any).v0(new xdr.ContractEventV0({ topics: [xdr.ScVal.scvSymbol('fn_call'), xdr.ScVal.scvBytes(to), xdr.ScVal.scvSymbol(fn)], data: xdr.ScVal.scvU32(1) })),
  }),
}).toXDR());

it('reads who called whom, with which function, and if it worked', () => {
  const file = Buffer.concat([Buffer.alloc(80, 7), called(null, A, 'submit', true), called(A, B, 'lastprice', true), called(B, C, 'read_price_data_for_feed', false), u32(1, 2, 3)]);
  expect([...calls(file)]).toEqual([
    { from: null, to: raw(A), fn: 'submit', ok: true }, { from: raw(A), to: raw(B), fn: 'lastprice', ok: true }, { from: raw(B), to: raw(C), fn: 'read_price_data_for_feed', ok: false },
  ]);
  const c = { used: new Map(), asked: new Map(), other: new Map(), ledgers: 0, silent: 0, all: 0 };
  countCalls(file, new Set([raw(A)]), c);
  countCalls(Buffer.alloc(200), new Set(), c);
  expect([c.all, c.ledgers, c.silent, [...c.used.keys()], c.asked.size]).toEqual([3, 2, 1, [raw(A), raw(B)], 3]); // the call that failed is no use of C
});

it('finds addresses in a record of a state file, in pieces of any size', async () => {
  const entry = (key: xdr.ScVal, val: xdr.ScVal, who: Buffer) => Buffer.from(xdr.BucketEntry.fromXDR(Buffer.concat([
    u32(0, 7, 6, 0), Buffer.from(xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: contract(who), key, durability: persistent })).toXDR()).subarray(4), Buffer.from(val.toXDR()), u32(0),
  ])).toXDR());
  const holds = entry(xdr.ScVal.scvSymbol('Oracle'), xdr.ScVal.scvVec([xdr.ScVal.scvAddress(contract(B)), xdr.ScVal.scvU32(18)]), A);
  const holdsNot = entry(xdr.ScVal.scvSymbol('Hash'), xdr.ScVal.scvBytes(B), A); // the same bytes, but not as an address
  const gone = Buffer.concat([u32(1), Buffer.from(xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: contract(C), key: own, durability: persistent })).toXDR())]);
  const file = Buffer.concat([holds, holdsNot, gone].flatMap((r) => [u32((r.length | 0x80000000) >>> 0), r]));
  async function* pieces(size: number) { for (let i = 0; i < file.length; i += size) yield file.subarray(i, i + size); }
  for (const size of [1, 50, file.length]) {
    const seen: unknown[] = [];
    await records(pieces(size), (b, start, end) => {
      const h = head(b, start)!;
      seen.push([h.type, h.gone, raw(b.subarray(h.body + 4, h.body + 36)), h.gone ? [] : addressesIn(b, h.body + 36, end, new Set([raw(B)]))]);
    });
    expect(seen).toEqual([[6, false, raw(A), [raw(B)]], [6, false, raw(A), []], [6, true, raw(C), []]]);
  }
  await expect(records(pieces(9), () => {})).resolves.toBeUndefined();
  await expect(records((async function* () { yield file.subarray(0, 40); })(), () => {})).rejects.toThrow('inside a record');
});

it('says where an address is stored, and never whose entry it is', () => {
  const [feed, other] = [name(0), name(1)], account = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
  expect(places({ Config: { oracle: feed, admin: account }, Sources: [{ 12: other }], [account]: { feed }, [`Stellar,${feed}`]: 1 }, new Set([feed, other]))).toEqual([
    [feed, 'Config.oracle'], [other, 'Sources.*.*'], [feed, '*.feed'], [feed, '* (key)'],
  ]);
});

it('reads from a code what it offers and what it asks for', () => {
  const leb = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...leb(n >> 7)]), text = (s: string) => [...leb(s.length), ...Buffer.from(s)];
  const section = (kind: number, body: number[]) => [kind, ...leb(body.length), ...body];
  const exported = (...names: string[]) => section(7, [names.length, ...names.flatMap((n) => [...text(n), 0, 0])]);
  const wasm = (...parts: number[][]) => Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...parts.flat()]);
  const written = FEED_LIST[0].address;
  expect(readCode(wasm(
    exported('submit', 'lastprice', '_'), section(10, [1, ...loads('lastprice'), 0x0b]), section(11, [...Buffer.from(`read_price_data_for_feed ${written}`)]),
    section(0, [...text('contractspecv0'), ...Buffer.from('max_age median_of')]), section(0, [...text('contractmetav0'), ...Buffer.from('source_repo\0\0\0\x1cgithub:some-team/some.repo\0\0')]),
  ))).toEqual({ functions: ['lastprice', 'submit'], offers: ['lastprice'], asks: ['lastprice', 'read_price_data_for_feed', 'read_price_data', 'read_price'], checks: ['median'], written: [written], repo: 'some-team/some.repo' });
  // Some compilers write a short name as text, others as a number among the data.
  expect(readCode(wasm(exported('borrow'), section(11, [...Buffer.from('pricetimestamplastpricemax_price')]))).asks).toEqual(['lastprice']);
  const number = Buffer.alloc(8);
  number.writeBigUInt64LE(asNumber('prices'));
  expect(readCode(wasm(exported('borrow'), section(11, [1, ...number]))).asks).toEqual(['prices']);
  // Offering a function isn't asking for it, and a code without a description tells us nothing about checks.
  expect(readCode(wasm(exported('lastprice'), section(10, [0x0b]), section(11, [...Buffer.from('price twap')])))).toEqual({ functions: ['lastprice'], offers: ['lastprice'], asks: [], checks: ['?'], written: [], repo: null });
});

it('knows a short name as the network writes it', () => {
  let n = 0n, shift = 0n, text = '';
  for (const b of loads('lastprice').subarray(1)) { n |= BigInt(b & 127) << shift; shift += 7n; }
  expect([n, n & 255n]).toEqual([asNumber('lastprice'), 14n]);
  for (n >>= 8n; n; n >>= 6n) text = '_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'[Number(n & 63n) - 1] + text;
  expect(text).toBe('lastprice');
});

it('follows a contract back to its first write', () => {
  const change = (kind: number, written: number, who: Buffer) => Buffer.concat([u32(kind, written, 6, 0, 1), who, u32(20, 1, 19)]);
  const me = raw(A), bytes = A;
  expect(writeBefore(Buffer.concat([u32(9, 9), change(3, 500, bytes), change(1, 900, bytes), change(3, 100, B)]), me, 900)).toEqual({ created: false, before: 500 });
  expect(writeBefore(Buffer.concat([u32(9, 9), change(0, 900, bytes), change(3, 900, bytes), change(1, 900, bytes)]), me, 900)).toEqual({ created: true, before: null });
  expect(writeBefore(Buffer.concat([u32(9, 9), change(4, 900, bytes)]), me, 900)).toEqual({ created: false, before: null }); // back from the archive
});

it('counts who reads, over adapters too, and sets the others apart', () => {
  const [pool, adapter, factory, caller, lost, ownPrice] = Array.from({ length: 6 }, (_, i) => StrKey.encodeContract(id(10 + i))), [red, reflector] = ['RedStone', 'Reflector'].map((o) => FEED_LIST.find((f) => f.operator === o)!.address);
  const code = (functions: string[], asks: string[] = []): Code => ({ functions, asks, offers: functions.filter((f) => f === 'lastprice'), checks: [], written: [], repo: null });
  const held = (wasm: string, ...to: string[]): Held => ({ archived: false, wasm, written: 5, until: 100, places: to.map((t) => [t, 'Config']), tokens: [] });
  const { readers, silent, own } = find({
    ledger: 50, prices: { [adapter]: 'aa', [ownPrice]: 'aa' }, used: { [caller]: 3 },
    asked: [[caller, reflector, 'lastprice', 3, 0], [caller, reflector, 'decimals', 9, 0], [factory, reflector, 'lastprice', 0, 4], ['', reflector, 'lastprice', 7, 0]],
    codes: { aa: code(['lastprice'], ['lastprice']), bb: code(['submit', 'get_reserve'], ['lastprice']), cc: code(['deploy']), dd: code(['swap']) },
    held: { [adapter]: held('aa', red, reflector), [pool]: held('bb', adapter), [factory]: held('cc', reflector), [caller]: { ...held('dd'), until: 49 }, [lost]: held('bb', ownPrice), [ownPrice]: held('aa') },
  }, {});
  const seen = Object.fromEntries(readers.map((r) => [r.address, [r.kind, r.feeds, r.companies, r.by, r.awake, r.used]]));
  expect(seen).toEqual({ [adapter]: ['adapter', 2, 2, 'A', true, false], [pool]: ['lending pool', 2, 2, 'A', true, false], [caller]: ['exchange', 1, 1, 'B', false, true] });
  expect([silent, own]).toEqual([[factory], [lost]]); // the factory only failed when it asked, and the other price has no feed behind it
});

it('takes the first kind that fits', () => {
  expect([['open_cdp', 'liquidate'], ['borrow', 'swap'], ['submit', 'get_reserve'], ['place_bet'], ['deposit', 'withdraw', 'total_assets'], ['deposit', 'withdraw'], ['swap_exact'], ['hello'], []].map((f) => kindOf(f, null)))
    .toEqual(['synthetic asset', 'lending pool', 'lending pool', 'bets and futures', 'vault', 'unknown', 'exchange', 'test contract', 'unknown']);
});

it('goes round in a circle of adapters only once', () => {
  const edges = new Map([['a', new Set(['b'])], ['b', new Set(['a', 'feed'])]]);
  expect([...reaches(edges, new Set(['feed']), new Set(['a', 'b']))('a')]).toEqual(['feed']);
});

it('has the table of the saved list on the page', () => {
  const saved: Saved = JSON.parse(readFileSync(SAVED, 'utf8'));
  expect(readFileSync(join(import.meta.dirname, '../../../docs/WHO-READS-PRICES.md'), 'utf8').replaceAll('\r', '')).toContain(table(saved));
  expect(new Set(saved.readers.map((r) => r.address)).size).toBe(saved.readers.length);
  for (const r of saved.readers) expect(Object.keys(r).sort()).toEqual(['address', 'awake', 'by', 'code', 'companies', 'exact', 'feeds', 'first_write', 'kind', 'since_change', 'used']); // and no names
});

it('has the totals of who could use the check on the page, and they add up', () => {
  const c = JSON.parse(readFileSync(join(import.meta.dirname, '../readers/check.json'), 'utf8')), kinds: Record<string, number> = c.of_those_with_a_second_company_for;
  const page = readFileSync(join(import.meta.dirname, '../../../docs/WHO-READS-PRICES.md'), 'utf8');
  expect(Object.values(kinds).reduce((a, b) => a + b)).toBe(c.past_prices_every_five_minutes);
  expect(c.past_prices_every_five_minutes + c.no_past_prices_every_five_minutes).toBe(116);
  for (const n of [c.no_past_prices_every_five_minutes, ...Object.values(kinds)]) expect(page).toMatch(new RegExp(`^\\| .* \\| ${n} \\|\\r?$`, 'm'));
  expect(page).toContain(`${c['every token, and all second prices fresh at that moment']} of the ${kinds['every token']}`);
  expect(page).toContain(`${c['every token, and used in the 7 days']} of those were used`);
});

it('puts a contract by the tokens that it names on the list of its feed', () => {
  const second = new Set(['A', 'CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA']);
  expect(tokensIn('[["Other","XLM"],"BTCX"]', new Set(['XLM', 'BTC']))).toEqual(['CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA']);
  expect([['A'], ['A', 'B'], ['B'], []].map((t) => couldAsk(t, second))).toEqual(['every token', 'some tokens', 'no token', "can't tell the tokens"]);
});
