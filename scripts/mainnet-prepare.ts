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
import { Address, Operation, TransactionBuilder, contract, rpc, xdr } from '../packages/sdk/src/index.ts';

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

interface Tx { label: string; what: string; op: xdr.Operation; needs?: string }
interface Prepared { label: string; what: string; exact: boolean; fee: bigint; restore?: bigint; reserve: bigint; file?: string; note?: string }

async function main() {
  const { values: o } = parseArgs({ options: { source: { type: 'string' }, out: { type: 'string', default: 'mainnet-prepared' }, pool: { type: 'string' } } });
  if (!o.source || !/^G[A-Z2-7]{55}$/.test(o.source)) throw new Error('usage: node scripts/mainnet-prepare.ts --source <G… your mainnet account> [--out <dir>] [--pool <C… a pool of your own>]');
  if (o.pool && !/^C[A-Z2-7]{55}$/.test(o.pool)) throw new Error(`--pool ${o.pool}: a contract address, C…`);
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

  const engine = deployedAt(source, salt(`firebreak policy engine for ${pool}`)), lock = deployedAt(source, salt(`firebreak lock v3 for ${pool}`));
  const create = (code: Buffer, label: string, args: Record<string, unknown>) =>
    Operation.createCustomContract({ address: new Address(source), wasmHash: createHash('sha256').update(code).digest(), salt: salt(label), constructorArgs: contract.Spec.fromWasm(code).funcArgsToScVals('__constructor', args) });
  const plan: Tx[] = [
    { label: 'upload the policy engine code', what: `${CODE.engine.file}, sha256 ${CODE.engine.sha256.slice(0, 8)}…: the code of the engine that judges prices. Once for every pool on the network`, op: Operation.uploadContractWasm({ wasm: wasm.engine }) },
    { label: 'upload lock v3 code', what: `${CODE.lock.file}, sha256 ${CODE.lock.sha256.slice(0, 8)}…: the code of the lock. Once for every pool on the network`, op: Operation.uploadContractWasm({ wasm: wasm.lock }) },
    { label: 'create your policy engine', what: `${engine}, with you as its dao and guardian. It has no power over any pool`, op: create(wasm.engine, `firebreak policy engine for ${pool}`, { dao: source, guardian: source }), needs: 'engine' },
    { label: 'create your lock', what: `${lock}, owned by you, its engine the one above, its pool ${pool === source ? 'your own account, so it can never be installed' : pool}. It does nothing until install`, op: create(wasm.lock, `firebreak lock v3 for ${pool}`, { owner: source, pool, engine }), needs: 'lock' },
  ];
  const [code, made] = await Promise.all([
    Promise.all((['engine', 'lock'] as const).map((k) => where(net, codeKey(CODE[k].sha256)))),
    Promise.all([engine, lock].map((id) => where(net, instanceKey(id)))),
  ]);
  const state = [code[0], code[1], made[0], made[1]];
  const live = { engine: code[0] === 'live', lock: code[1] === 'live' };

  console.log(`Prepared for the main network at ledger ${latest.sequence}, as ${source}. Nothing is signed or sent.
Balance ${xlm(balance)} XLM, of which ${xlm(free)} can be spent (${2 + subs} entries hold ${xlm(BigInt(2 + subs) * BASE_RESERVE)} in reserve). Sequence ${seq}.
Inclusion fee ${inclusion} stroops a transaction (the 90th percentile of recent Soroban fees, at least 100). RPC: ${MAINNET_RPC}\n`);
  mkdirSync(out, { recursive: true });
  for (const f of readdirSync(out)) if (f.endsWith('.xdr')) rmSync(join(out, f)); // the last run's transactions only, so --out can never wipe a folder
  const rows: Prepared[] = [];
  let next = seq;
  for (const [i, t] of plan.entries()) {
    if (state[i] === 'live') { console.log(`${i + 1}. ${t.label}: on the network already, skipped`); continue; }
    if (state[i] === 'archived' && !t.needs) console.log(`${i + 1}. ${t.label}: the code is archived on the network; this upload restores it`);
    const n = String(rows.length + 1), file = join(out, `${n}-${t.label.replaceAll(' ', '-')}.xdr`);
    const build = (passphrase: string, s: bigint) => new TransactionBuilder({ accountId: () => source, sequenceNumber: () => String(s), incrementSequenceNumber() {} } as never, { fee: String(inclusion), networkPassphrase: passphrase }).addOperation(t.op).setTimeout(0).build();
    if (!t.needs || live[t.needs as 'engine' | 'lock']) {
      const tx = build(PUBLIC, next), sim = await net.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) throw new Error(`${t.label}: mainnet refuses it: ${sim.error.split('\n')[0]}`);
      const ready = rpc.assembleTransaction(tx, sim).build();
      writeFileSync(file, ready.toXDR() + '\n');
      const restore = rpc.Api.isSimulationRestore(sim) ? BigInt(sim.restorePreamble.minResourceFee) : undefined;
      rows.push({ label: t.label, what: t.what, exact: true, fee: maxFee(inclusion, BigInt(sim.minResourceFee)), restore, reserve: 0n, file, note: restore === undefined ? undefined : 'an entry it reads is archived: a restore transaction has to go first' });
      next++;
    } else {
      // The code it needs isn't on mainnet yet, so mainnet can't simulate it. Testnet has the same code: the same work there, priced with testnet's fees.
      const sim = await test.simulateTransaction(build(TESTNET, 0n)).catch((e: Error) => ({ error: e.message }) as never);
      rows.push({ label: t.label, what: t.what, exact: false, fee: rpc.Api.isSimulationError(sim) ? 0n : maxFee(inclusion, BigInt(sim.minResourceFee)), reserve: 0n,
        note: `not written: it needs the ${t.needs === 'engine' ? 'policy engine' : 'lock'} code on mainnet first. ${rpc.Api.isSimulationError(sim) ? 'No estimate: testnet refused the same call' : 'Estimate from the same call simulated on testnet'}. Run this script again once the upload has landed` });
    }
  }

  console.log('\n#  what                                  fee XLM        reserve XLM  exact?');
  for (const [i, r] of rows.entries()) {
    console.log(`${String(i + 1).padEnd(2)} ${r.label.padEnd(37)} ${xlm(r.fee).padStart(13)}  ${xlm(r.reserve).padStart(11)}  ${r.exact ? 'exact, simulated on mainnet' : 'estimate'}`);
    console.log(`   ${r.what}`);
    if (r.restore !== undefined) console.log(`   + restore first: ${xlm(r.restore)} XLM`);
    if (r.note) console.log(`   ${r.note}`);
  }
  const all = total(rows), exact = total(rows.filter((r) => r.exact));
  console.log(`\nTotal ${xlm(all)} XLM: ${xlm(exact)} exact, ${xlm(all - exact)} estimated. ${all <= free ? 'The account can pay it' : `The account can spend ${xlm(free)}: short by ${xlm(all - free)}`}.
The fees are the most each transaction can be charged; the network refunds the rent and event fees it didn't use. The resource fee holds the rent for each new entry's first lifetime on the network; the simulation doesn't split it out. No account reserve changes: contract code and data are not subentries of an account.
Contract storage has to be extended later to stay live (scripts/keep-v3-fresh.ts does it for testnet; docs/ADOPT.md puts it at 230 XLM a year).`);

  const written = rows.filter((r) => r.file);
  if (written.length) {
    console.log(`\nSign and send each, in this order, with the official stellar CLI and your own key (replace <your key alias>). Each needs the one before it to have landed: the sequence numbers follow on from ${seq}.`);
    for (const r of written) console.log(`stellar tx sign --sign-with-key <your key alias> --network-passphrase "${PUBLIC}" --rpc-url ${MAINNET_RPC} < ${r.file!.replace(ROOT + '\\', '').replaceAll('\\', '/')} | stellar tx send --network-passphrase "${PUBLIC}" --rpc-url ${MAINNET_RPC}`);
    console.log(`Unsigned transactions written to ${out}. They expire with the sequence number: if the account sends anything else first, run this again.`);
  }
  if (o.pool) console.log(`\nInstalling it on ${o.pool}, your own pool, would add (docs/ADOPT.md): set_policy on the engine and set_rule on the lock for each asset, propose_admin on the pool, install on the lock. None of them can be simulated before the lock exists; our install on a test pool took 0.21 test XLM for 8 transactions. scripts/install-lock.ts builds them, on testnet only.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
