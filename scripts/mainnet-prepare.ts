// Prepares, and never sends, the smallest real step on the main network: the code of the policy engine and of lock v3 uploaded, your own policy engine,
// and your own lock v3 that is installed on no pool. Every transaction is built with the real sequence number of --source, simulated on mainnet's RPC,
// assembled with the simulated resource fee, and written unsigned to the out folder. You sign and send each yourself, with the printed command.
//   node scripts/mainnet-prepare.ts --source <G… your mainnet account> [--out mainnet-prepared] [--pool <C… a pool of your own>]
//   node --test scripts/mainnet-prepare.test.ts     the fee arithmetic, and that this file has no way to sign or send
// Without --pool the lock names your own account as its pool. It can then never be installed: install asks the pool for its admin, and an account is no pool.
// Run it again after each transaction lands: what is on the network already is skipped, and what needed it can then be simulated exactly.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Address, Operation, TransactionBuilder, contract, rpc, scValToNative, xdr } from '../packages/sdk/src/index.ts';
import { loadEvidence } from './evidence.ts';
import { EXAMPLE, ownerCalls, title, type Settings } from './new-pool.ts';

const ROOT = resolve(import.meta.dirname, '..');
const PUBLIC = 'Public Global Stellar Network ; September 2015', TESTNET = 'Test SDF Network ; September 2015';
const MAINNET_RPC = process.env.MAINNET_RPC ?? 'https://rpc.lightsail.network', TESTNET_RPC = process.env.TESTNET_RPC ?? 'https://soroban-testnet.stellar.org';
/** The network's base reserve, 0.5 XLM since protocol 10. Contract data and code are not subentries of an account, so these transactions don't change it. */
export const BASE_RESERVE = 5_000_000n;
export const CODE = {
  engine: { file: 'deployments/wasm/firebreak_policy.wasm', sha256: '52e56b1268d4677697d0d3d15fedf25517358d7c953ed31d5003216508642ec5' },
  lock: { file: 'deployments/wasm/firebreak_door_v3.wasm', sha256: '5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142' },
};

// ---------------------------------------------------------------- the arithmetic, checked by scripts/mainnet-prepare.test.ts
export const xlm = (stroops: bigint) => `${stroops < 0n ? '-' : ''}${(stroops < 0n ? -stroops : stroops) / 10_000_000n}.${String((stroops < 0n ? -stroops : stroops) % 10_000_000n).padStart(7, '0')}`;
/** What an account can spend: its balance less the reserve of its two base entries and its subentries, and less what its offers have promised to sell. */
// shortcut: sponsorships are ignored, so an account that sponsors others has less to spend than this says. Read num_sponsoring from Horizon if that matters
export const spendable = (balance: bigint, subentries: number, selling = 0n) => balance - BigInt(2 + subentries) * BASE_RESERVE - selling;
/** The most a transaction can be charged: its inclusion fee and the resource fee the simulation asked for. Unused rent and event fees are refunded after. */
export const maxFee = (inclusion: bigint, resource: bigint) => inclusion + resource;
export const total = (rows: { fee: bigint; restore?: bigint; reserve: bigint }[]) => rows.reduce((s, r) => s + r.fee + (r.restore ?? 0n) + r.reserve, 0n);

// ---------------------------------------------------------------- reading the network: getLatestLedger, getLedgerEntries, getFeeStats, simulateTransaction only
const read = (url: string) => new rpc.Server(url);
const salt = (label: string) => createHash('sha256').update(label).digest();
/** The address `deployer` gets for a contract it creates with `salt` on the network with `passphrase`, known before the contract is made. */
export const deployedAt = (deployer: string, s: Buffer, passphrase = PUBLIC) => {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: createHash('sha256').update(passphrase).digest(),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt: s })),
  }));
  return Address.contract(createHash('sha256').update(preimage.toXDR()).digest()).toString();
};
const codeKey = (hash: string) => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, 'hex') }));
const instanceKey = (id: string) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(id).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent }));
/** Live on the network, or archived and needing a restore, or not there. */
async function where(server: rpc.Server, key: xdr.LedgerKey): Promise<'live' | 'archived' | 'missing'> {
  const { entries: [e], latestLedger } = await server.getLedgerEntries(key);
  return !e ? 'missing' : (e.liveUntilLedgerSeq ?? 0) >= latestLedger ? 'live' : 'archived';
}

/** Blend v2.1's pool factory: examples/new-pool.json, and in packages/census/snapshots/census-2026-12-27.json the factory ("PoolFact") of backstop CCS4AZ5…,
 * the one Fixed v2.1 names. Its pool code is vendor/blend-v2/pool.wasm (pool_hash a41fc53d…), as at the v2 factory CDSYOAVX… of vendor/README.md, whose
 * backstop's LP token holds 11 BLND and 0.02 USDC (same census file), so no pool there can ever reach the threshold. */
export const BLEND = {
  factory: 'CACUXRNBUFV7BFPKUDLVJFQI6H7EHHNSJPOFJSCWJCYUUYMORM6C63AL', backstop: 'CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ', lp: 'CASYAKK3SHDN6S2E6IUOBVRXT3KKPVQCVQO4GNBDTVE6XZQQMW4UMIHE',
  blnd: 'CD25MNVTZDL4Y3XBCPCJXGXATV5WUHHOWMYFF4YBEGU5FCPGMYTVG5JY', usdc: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75', xlm: 'CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA',
  factoryWasm: 'vendor/blend-v2/pool_factory.wasm', poolWasm: 'vendor/blend-v2/pool.wasm',
};
const SOURCE_STATUS = 'https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/status.rs';
const SOURCE_THRESHOLD = 'https://github.com/blend-capital/blend-contracts-v2/blob/main/backstop/src/backstop/pool.rs';
const SOURCE_ACTIONS = 'https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/pool.rs';

/** Blend's backstop rule, in its own integer steps (backstop/src/backstop/pool.rs, load_pool_backstop_data and is_pool_above_threshold):
 * the pool's LP tokens count as BLND and USDC at the LP's share of each, floored to whole tokens, and BLND^4 * USDC has to reach 100k^5. */
export function meetsThreshold(tokens: bigint, supply: bigint, blnd: bigint, usdc: bigint): boolean {
  const S = 10_000_000n, perBlnd = (blnd * S) / supply, perUsdc = (usdc * S) / supply;
  const b = (tokens * perBlnd) / S / S, u = (tokens * perUsdc) / S / S;
  return b ** 4n * u >= 10n ** 25n;
}
/** The fewest LP tokens, in stroops, that meet the rule. Undefined if even 10^30 tokens don't. */
export function minBackstop(supply: bigint, blnd: bigint, usdc: bigint): bigint | undefined {
  let lo = 0n, hi = 10n ** 37n;
  if (!meetsThreshold(hi, supply, blnd, usdc)) return undefined;
  while (hi - lo > 1n) { const mid = (lo + hi) / 2n; if (meetsThreshold(mid, supply, blnd, usdc)) hi = mid; else lo = mid; }
  return hi;
}
/** Blend's own spot price of one LP token in USDC, without fees or slippage: the LP is 20% USDC, so five times its USDC per token. In stroops of USDC. */
export const lpSpotCost = (tokens: bigint, supply: bigint, usdc: bigint) => (tokens * ((usdc * 10_000_000n) / supply) * 5n) / 10_000_000n;

/** A fee read from a transaction we sent on testnet: what it was charged for its resources, of that the rent, and the hash. */
interface Measured { resource: bigint; rent: bigint; hash: string }
function measured(record: string, what: string): Measured {
  const rec = JSON.parse(readFileSync(join(ROOT, 'deployments', record), 'utf8')) as { transactions: { what: string; hash: string }[] };
  const hash = rec.transactions.find((t) => t.what === what)?.hash;
  const e = hash && loadEvidence(join(ROOT, 'deployments', 'evidence')).get(hash);
  if (!e) throw new Error(`no saved testnet transaction "${what}" in deployments/${record}`);
  const v1 = JSON.parse(JSON.stringify(xdr.TransactionMeta.fromXDR(e.resultMetaXdr, 'base64'), (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).v4.soroban_meta.ext.v1;
  return { resource: BigInt(v1.total_non_refundable_resource_fee_charged) + BigInt(v1.total_refundable_resource_fee_charged), rent: BigInt(v1.rent_fee_charged), hash };
}

interface Tx { part: 'A' | 'B'; label: string; what: string; op: xdr.Operation; state?: 'live' | 'archived' | 'missing'; mainnet: boolean; why?: string; record?: [string, string] }
interface Prepared { part: 'A' | 'B'; label: string; what: string; exact: boolean; fee: bigint; restore?: bigint; rent?: bigint; reserve: bigint; file?: string; note?: string }

async function main() {
  const { values: o } = parseArgs({ options: { source: { type: 'string' }, out: { type: 'string', default: 'mainnet-prepared' }, pool: { type: 'string' }, option: { type: 'string', default: 'a' } } });
  if (!o.source || !/^G[A-Z2-7]{55}$/.test(o.source) || !['a', 'b'].includes(o.option!)) throw new Error('usage: node scripts/mainnet-prepare.ts --source <G… your mainnet account> [--out <dir>] [--pool <C… a pool of your own> | --option b]');
  if (o.pool && !/^C[A-Z2-7]{55}$/.test(o.pool)) throw new Error(`--pool ${o.pool}: a contract address, C…`);
  if (o.pool && o.option === 'b') throw new Error('--option b opens a pool of its own, so it takes no --pool');
  const B = o.option === 'b';
  const source = o.source, pool = o.pool ?? source, out = resolve(ROOT, o.out!);
  const wasm = Object.fromEntries(Object.entries(CODE).map(([k, c]) => {
    const bytes = readFileSync(join(ROOT, c.file));
    if (createHash('sha256').update(bytes).digest('hex') !== c.sha256) throw new Error(`${c.file} is not the file whose sha256 is ${c.sha256}`);
    return [k, bytes];
  })) as Record<keyof typeof CODE, Buffer>;

  const net = read(MAINNET_RPC), test = read(TESTNET_RPC);
  const [{ passphrase }, latest] = await Promise.all([net.getNetwork(), net.getLatestLedger()]);
  if (passphrase !== PUBLIC) throw new Error(`${MAINNET_RPC} is not the main network: ${passphrase}`);
  const a = await net.getAccountEntry(source).catch(() => { throw new Error(`${source} doesn't exist on the main network. Fund it first`); });
  const balance = BigInt(a.balance), seq = BigInt(a.seqNum), subs = a.numSubEntries;
  const free = spendable(balance, subs, a.ext.type === 'v1' ? BigInt(a.ext.v1.liabilities.selling) : 0n);
  const stats = await net.getFeeStats();
  // The inclusion fee bids for a place in the ledger; 90% of recent Soroban transactions paid this or less, and never below the minimum of 100 stroops.
  const inclusion = [100n, BigInt(stats.sorobanInclusionFee.p90)].reduce((x, y) => (y > x ? y : x));
  const build = (op: xdr.Operation, passphrase: string, s: bigint) => new TransactionBuilder({ accountId: () => source, sequenceNumber: () => String(s), incrementSequenceNumber() {} } as never, { fee: String(inclusion), networkPassphrase: passphrase }).addOperation(op).setTimeout(0).build();
  const view = async (id: string, fn: string, args: xdr.ScVal[] = []) => {
    const sim = await net.simulateTransaction(build(Operation.invokeContractFunction({ contract: id, function: fn, args }), PUBLIC, seq));
    if (rpc.Api.isSimulationError(sim)) throw new Error(`${fn} on ${id}: ${sim.error.split('\n')[0]}`);
    return scValToNative(sim.result!.retval);
  };

  const engine = deployedAt(source, salt(`firebreak policy engine for ${pool}`)), lock = deployedAt(source, salt(`firebreak lock v3 for ${pool}`));
  const create = (code: Buffer, label: string, args: Record<string, unknown>) =>
    Operation.createCustomContract({ address: new Address(source), wasmHash: createHash('sha256').update(code).digest(), salt: salt(label), constructorArgs: contract.Spec.fromWasm(code).funcArgsToScVals('__constructor', args) });
  const [code, made] = await Promise.all([
    Promise.all((['engine', 'lock'] as const).map((k) => where(net, codeKey(CODE[k].sha256)))),
    Promise.all([engine, lock].map((id) => where(net, instanceKey(id)))),
  ]);
  const live = { engine: code[0] === 'live', lock: code[1] === 'live' };
  const plan: Tx[] = [
    { part: 'A', label: 'upload the policy engine code', what: `${CODE.engine.file}, sha256 ${CODE.engine.sha256.slice(0, 8)}…: the code of the engine that judges prices. Once for every pool on the network`, op: Operation.uploadContractWasm({ wasm: wasm.engine }), state: code[0], mainnet: true },
    { part: 'A', label: 'upload lock v3 code', what: `${CODE.lock.file}, sha256 ${CODE.lock.sha256.slice(0, 8)}…: the code of the lock. Once for every pool on the network`, op: Operation.uploadContractWasm({ wasm: wasm.lock }), state: code[1], mainnet: true },
    { part: 'A', label: 'create your policy engine', what: `${engine}, with you as its dao and guardian. It has no power over any pool`, op: create(wasm.engine, `firebreak policy engine for ${pool}`, { dao: source, guardian: source }), state: made[0], mainnet: live.engine, why: 'the policy engine code' },
    { part: 'A', label: 'create your lock', what: `${lock}, owned by you, its engine the one above, its pool ${pool === source ? 'your own account, so it can never be installed' : pool}. It does nothing until install`, op: create(wasm.lock, `firebreak lock v3 for ${pool}`, { owner: source, pool, engine }), state: made[1], mainnet: live.lock, why: 'the lock code' },
  ];

  let tiny = '', oracle = '';
  if (B) {
    // ---------------------------------------------------------------- option B: a tiny Blend pool of your own, with the lock on it
    const ex = JSON.parse(readFileSync(EXAMPLE, 'utf8')) as Settings;
    const s: Settings = { ...ex, owner: source, pool: { ...ex.pool, name: 'Firebreak tiny XLM USDC' }, assets: ex.assets.filter((x) => x.symbol === 'XLM' || x.symbol === 'USDC'), insurance: { ...ex.insurance, from: source } };
    oracle = s.pool.oracle;
    if (s.pool_factory !== BLEND.factory) throw new Error(`examples/new-pool.json names the factory ${s.pool_factory}, not ${BLEND.factory}`);
    const spec = { factory: contract.Spec.fromWasm(readFileSync(join(ROOT, BLEND.factoryWasm))), pool: contract.Spec.fromWasm(readFileSync(join(ROOT, BLEND.poolWasm))), engine: contract.Spec.fromWasm(wasm.engine), door: contract.Spec.fromWasm(wasm.lock) };
    const poolSalt = salt(`firebreak tiny pool for ${source}`);
    const deploy = Operation.invokeContractFunction({ contract: BLEND.factory, function: 'deploy', args: spec.factory.funcArgsToScVals('deploy', { admin: source, name: s.pool.name, salt: poolSalt, oracle: s.pool.oracle, backstop_take_rate: s.pool.backstop_take_rate, max_positions: s.pool.max_positions, min_collateral: BigInt(s.pool.min_collateral) }) });
    const first = await net.simulateTransaction(build(deploy, PUBLIC, seq));
    if (rpc.Api.isSimulationError(first)) throw new Error(`deploy on Blend's factory: mainnet refuses it: ${first.error.split('\n')[0]}`);
    tiny = String(scValToNative(first.result!.retval));
    const lockB = deployedAt(source, salt(`firebreak lock v3 for ${tiny}`));
    const poolState = await where(net, instanceKey(tiny));
    const at = { pool: tiny, engine, door: lockB } as Record<string, string>;
    // The testnet runs of the same calls on the same pool code: scripts/test-pool.ts and scripts/install-lock.ts on 29 Dec 2026, saved in deployments/evidence.
    // Their lock was the build before v3 (firebreak_door_worst_price.wasm); v3's own create is simulated on testnet instead.
    const RECORDS: Record<string, [string, string]> = {
      'queue_set_reserve XLM': ['testnet-test-pool.json', "announce XLM with the example's loan rules"], 'set_reserve XLM': ['testnet-test-pool.json', 'add XLM'],
      'queue_set_reserve USDC': ['testnet-test-pool.json', "announce USDC with the example's loan rules"], 'set_reserve USDC': ['testnet-test-pool.json', 'add USDC'],
      'set_policy XLM': ['testnet-install-lock.json', '5. set_policy for XLM on the policy engine'], 'set_rule XLM': ['testnet-install-lock.json', '6. set_rule for XLM on the door'],
      'set_policy USDC': ['testnet-install-lock.json', '7. set_policy for sUSDC on the policy engine'], 'set_rule USDC': ['testnet-install-lock.json', '8. set_rule for sUSDC on the door'],
      'propose_admin ': ['testnet-install-lock.json', '9. propose_admin on the pool'], 'install ': ['testnet-install-lock.json', '10. install on the door'],
    };
    plan.push({ part: 'B', label: 'deploy your tiny pool', what: `${tiny} on Blend's v2.1 factory ${BLEND.factory}, you its admin, its price Reflector's feed of the Stellar exchange ${s.pool.oracle}. It starts in Setup`, op: deploy, state: poolState, mainnet: true, record: ['testnet-test-pool.json', "create the pool on Blend's factory"] });
    for (const st of ownerCalls(s, { salt: poolSalt, pool: tiny, engine, door: lockB })) {
      if (st.call === 'upload' || st.call === 'deploy' || (st.on === 'engine' && st.call === 'create')) continue; // the uploads and the engine are part A's
      if (st.who === 'insurer') break; // the backstop deposit and the status calls come after, in the answer below
      const label = `${title(st)}`.replace('the door', 'the lock');
      const op = st.call === 'create'
        ? create(wasm.lock, `firebreak lock v3 for ${tiny}`, st.args)
        : Operation.invokeContractFunction({ contract: at[st.on], function: st.call, args: spec[st.on as 'pool' | 'engine' | 'door'].funcArgsToScVals(st.call, st.args) });
      plan.push({ part: 'B', label, what: st.what.replaceAll('door', 'lock'), op, ...(st.call === 'create' && { state: await where(net, instanceKey(lockB)) }), mainnet: st.call === 'create' && live.lock, why: st.call === 'create' ? 'the lock code' : 'the calls before it', record: st.call === 'create' ? undefined : RECORDS[`${st.call} ${st.asset ?? ''}`] });
    }
  }

  console.log(`Prepared for the main network at ledger ${latest.sequence}, as ${source}. Nothing is signed or sent.
Balance ${xlm(balance)} XLM, of which ${xlm(free)} can be spent (${2 + subs} entries hold ${xlm(BigInt(2 + subs) * BASE_RESERVE)} in reserve). Sequence ${seq}.
Inclusion fee ${inclusion} stroops a transaction (the 90th percentile of recent Soroban fees, at least 100). RPC: ${MAINNET_RPC}\n`);
  mkdirSync(out, { recursive: true });
  for (const f of readdirSync(out)) if (f.endsWith('.xdr')) rmSync(join(out, f)); // the last run's transactions only, so --out can never wipe a folder
  const rows: Prepared[] = [];
  let next = seq;
  for (const [i, t] of plan.entries()) {
    if (t.state === 'live') { console.log(`${t.part}${i + 1}. ${t.label}: on the network already, skipped`); continue; }
    if (t.state === 'archived' && t.label.startsWith('upload')) console.log(`${t.label}: the code is archived on the network; this upload restores it`);
    const file = join(out, `${rows.length + 1}-${t.label.replaceAll(/[^a-zA-Z0-9]+/g, '-')}.xdr`);
    // Simulated on mainnet, and written, only if everything it needs is on mainnet already. The ones that wait for others get no sequence number yet.
    if (t.mainnet) {
      const tx = build(t.op, PUBLIC, next), sim = await net.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) throw new Error(`${t.label}: mainnet refuses it: ${sim.error.split('\n')[0]}`);
      const ready = rpc.assembleTransaction(tx, sim).build();
      writeFileSync(file, ready.toXDR() + '\n');
      const restore = rpc.Api.isSimulationRestore(sim) ? BigInt(sim.restorePreamble.minResourceFee) : undefined;
      const m = t.record && measured(...t.record);
      const note = [restore === undefined ? '' : 'an entry it reads is archived: a restore transaction has to go first.', m ? `For comparison, the same call on testnet was charged ${xlm(m.resource)} for resources (${t.record![0]}, tx ${m.hash.slice(0, 8)}…).` : ''].filter(Boolean).join(' ');
      rows.push({ part: t.part, label: t.label, what: t.what, exact: true, fee: maxFee(inclusion, BigInt(sim.minResourceFee)), restore, reserve: 0n, file, note: note || undefined });
      next++;
      continue;
    }
    if (t.record) {
      const m = measured(...t.record);
      rows.push({ part: t.part, label: t.label, what: t.what, exact: false, fee: maxFee(inclusion, m.resource), rent: m.rent, reserve: 0n,
        note: `estimate: it needs ${t.why} on mainnet first. The same call on the same code, sent on testnet in our run (${t.record[0]}, tx ${m.hash.slice(0, 8)}…), charged ${xlm(m.resource)} for resources, ${xlm(m.rent)} of it rent; plus this inclusion fee` });
    } else {
      // The code it needs isn't on mainnet yet, so mainnet can't simulate it. Testnet has the same code: the same work there, priced with testnet's fees.
      const sim = await test.simulateTransaction(build(t.op, TESTNET, 0n)).catch((e: Error) => ({ error: e.message }) as never);
      rows.push({ part: t.part, label: t.label, what: t.what, exact: false, fee: rpc.Api.isSimulationError(sim) ? 0n : maxFee(inclusion, BigInt(sim.minResourceFee)), reserve: 0n,
        note: `not written: it needs ${t.why} on mainnet first. ${rpc.Api.isSimulationError(sim) ? 'No estimate: testnet refused the same call' : 'Estimate from the same call simulated on testnet'}. Run this script again once that has landed` });
    }
  }

  console.log('\n#   what                                       fee XLM        reserve XLM  exact?');
  for (const [i, r] of rows.entries()) {
    console.log(`${(r.part + (i + 1)).padEnd(3)} ${r.label.padEnd(42)} ${xlm(r.fee).padStart(13)}  ${xlm(r.reserve).padStart(11)}  ${r.exact ? 'exact, simulated on mainnet' : 'estimate'}`);
    console.log(`    ${r.what}`);
    if (r.restore !== undefined) console.log(`    + restore first: ${xlm(r.restore)} XLM`);
    if (r.note) console.log(`    ${r.note}`);
  }
  const sum = (part?: 'A' | 'B') => { const p = rows.filter((r) => !part || r.part === part), all = total(p), exact = total(p.filter((r) => r.exact)); return `${xlm(all)} XLM: ${xlm(exact)} exact, ${xlm(all - exact)} estimated`; };
  const all = total(rows);
  console.log(`\n${B ? `Part A ${sum('A')}. Part B ${sum('B')}.\n` : ''}Total ${sum()}. ${all <= free ? 'The account can pay it' : `The account can spend ${xlm(free)}: short by ${xlm(all - free)}`}.
The fees are the most each transaction can be charged; the network refunds the rent and event fees it didn't use. The resource fee holds the rent for each new entry's first lifetime on the network; mainnet's simulation doesn't split it out, testnet's saved results do.${rows.some((r) => r.rent !== undefined) ? ' Those testnet figures are what was charged after the refund, mainnet\'s the most before it: for the pool deploy mainnet asks about twice what testnet charged, so read those estimates as up to twice as high.' : ''} No account reserve changes: contract code and data are not subentries of an account.
Contract storage has to be extended later to stay live (scripts/keep-v3-fresh.ts does it for testnet; docs/ADOPT.md puts it at 230 XLM a year).`);

  const written = rows.filter((r) => r.file);
  if (written.length) {
    console.log(`\nSign and send each, in this order, with the official stellar CLI and your own key (replace <your key alias>). Each needs the one before it to have landed: the sequence numbers follow on from ${seq}.`);
    for (const r of written) console.log(`stellar tx sign --sign-with-key <your key alias> --network-passphrase "${PUBLIC}" --rpc-url ${MAINNET_RPC} < ${r.file!.replace(ROOT + '\\', '').replaceAll('\\', '/')} | stellar tx send --network-passphrase "${PUBLIC}" --rpc-url ${MAINNET_RPC}`);
    console.log(`Unsigned transactions written to ${out}. They expire with the sequence number: if the account sends anything else first, run this again.`);
  }
  if (o.pool) console.log(`\nInstalling it on ${o.pool}, your own pool, would add (docs/ADOPT.md): set_policy on the engine and set_rule on the lock for each asset, propose_admin on the pool, install on the lock. None of them can be simulated before the lock exists; our install on a test pool took 0.21 test XLM for 8 transactions. scripts/install-lock.ts builds them, on testnet only.`);
  if (B) {
    // ---------------------------------------------------------------- what the tiny pool can show without a backstop: read from mainnet now
    const [supply, blnd, usdc, decimals, xlmPrice] = await Promise.all([
      view(BLEND.lp, 'get_total_supply'), view(BLEND.lp, 'get_balance', [new Address(BLEND.blnd).toScVal()]), view(BLEND.lp, 'get_balance', [new Address(BLEND.usdc).toScVal()]),
      view(oracle, 'decimals'), view(oracle, 'lastprice', [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stellar'), new Address(BLEND.xlm).toScVal()])]),
    ]).then((r) => r.map((v) => (typeof v === 'object' && v ? v : BigInt(v)))) as [bigint, bigint, bigint, bigint, { price: bigint; timestamp: bigint }];
    const need = minBackstop(supply, blnd, usdc), cost = need === undefined ? undefined : lpSpotCost(need, supply, usdc);
    const usdPerXlm = Number(xlmPrice.price) / 10 ** Number(decimals);
    console.log(`\nCan the tiny pool lend without a backstop? No.
Blend v2 lends only when the pool's status is Active (0 or 1): every status above 1 refuses a borrow, and above 3 a deposit too (require_action_allowed, ${SOURCE_ACTIONS}).
A new pool starts in Setup (6). The admin may set 2, 3 or 4 at any time, but 0 only if the backstop threshold is met, and update_status gives 1 only then too; without it the pool stays On Ice (3) (${SOURCE_STATUS}).
The threshold: the pool's backstop LP tokens, counted as the BLND and USDC they hold and floored to whole tokens, must reach BLND^4 x USDC >= 100,000^5 (${SOURCE_THRESHOLD}).
At ledger ${latest.sequence} the LP token ${BLEND.lp} of backstop ${BLEND.backstop} holds ${xlm(blnd)} BLND and ${xlm(usdc)} USDC for ${xlm(supply)} tokens.
So the least backstop deposit is ${need === undefined ? 'more than can exist' : `${xlm(need)} LP tokens`}${cost === undefined ? '' : `, about ${xlm(cost)} USDC at Blend's own spot price of the LP (no fees, no slippage; an estimate), about ${(Number(cost) / 1e7 / usdPerXlm).toFixed(0)} XLM at Reflector's ${usdPerXlm.toFixed(4)} USD an XLM, taking 1 USDC as 1 USD`}.
That deposit comes after these transactions: buy BLND and USDC, join the LP, deposit on the backstop for this pool, then set_status 3 on the lock and update_status on the pool (examples/new-pool.json has 500 tokens in its plan). These are not prepared here.
Without it, this pool can show on mainnet: the lock created naming a real Blend pool, its rules set, the hand-over (propose_admin, install), the pool closed to loans that skip the lock, give_back, and, after set_status 3, deposits and withdrawals. Not a loan: Blend itself refuses every borrow in On Ice, before the lock is asked.
With the backstop met: an honest borrow through the lock answers Done. A refusal can't use a false price on mainnet; ours is Reflector's and can't be faked. A realistic one is a price older than the owner allows: a second source with a short max_age (Chainlink's XLM price moves only every 0.5% or once a day, eval/second-sources/README.md) gives Refused(XLM, NoSecondSource) whenever it is older. A borrow over the hourly ceiling fails with OverCeiling rather than Refused.`);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
