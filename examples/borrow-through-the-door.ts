// An app borrows from a pool that has the price door, with Blend's own toolkit. Testnet only, with a new wallet from friendbot.
//   cd examples && npm ci && node borrow-through-the-door.ts      about 100 seconds, and 40 more for the install. Needs Node 22.18 or newer and no key
// The same loans go to two equal pools, one without the door and one with it: 10 sUSDC at the normal price, 1,000 sUSDC at February's false one.
// Everybody shares these pools and their two test feeds. If it stops with an error, somebody else may have changed the prices in between: run it again.
import { ContractErrorType, PoolContractV2, PoolV2, RequestType, parseError, parseResult, type Request } from '@blend-capital/blend-sdk';
import { Contract, Keypair, Networks, TransactionBuilder, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import record from '../deployments/testnet-door.json' with { type: 'json' };

const { open_pool, door_pool, door, token_usdc, collateral, feed_a, feed_b } = record.contracts;

// ---------------------------------------------------------------- what changes in this script: two lines, and one new case. A web app needs more, see blend-ui
const withoutDoor = {
  callee: open_pool.id,
  read: readPool,
};
const withDoor = {
  callee: door.id, // 1. the loan goes to the door, not to the pool
  read: readDoor, // 2. the door answers in its own words
};
/** Blend's own parser. It expects the new position, so it throws on every answer of the door, also when the loan was paid. */
function readPool(answer: string): string {
  PoolContractV2.parsers.submit(answer);
  return 'paid';
}
/** 3. `Refused` is an answer and not an error: the simulation succeeds, the transaction succeeds, and nothing was lent. */
function readDoor(answer: string): string {
  const [outcome, asset, why] = scValToNative(xdr.ScVal.fromXDR(answer, 'base64')) as [string, string, number];
  return outcome === 'Done' ? 'paid' : `REFUSED, nothing was lent. ${record.rules.find((r) => r.asset === asset)?.symbol}: ${REASONS[why]}`;
}
/** In words for a user, by the number that the door returns. Same order as `Why` in contracts/firebreak-door/src/lib.rs. */
const REASONS = [
  '',
  "this pool's owner has set no price rule for it.",
  'its price has just jumped, or its two price sources disagree. Try again later.',
  'its price is missing or too old. Try again in a few minutes.',
  'its second price source did not answer in time. Try again in a few minutes.',
  'the pool still uses another price than the one that was checked. Try again in a few minutes.',
  'the contract that checks prices failed. Try again later.',
];

/** 4. An app's loan through the door: send it, read what the door returned, and treat `Refused` as a failure. packages/sdk has it as `lockDone`. */
// app-lines:start
async function borrowThroughDoor(...requests: Request[]): Promise<string> {
  const { hash, done } = await send(submit(door.id, ...requests)); // the network says SUCCESS for a refusal too
  const [outcome, asset, why] = scValToNative(done.returnValue!) as [string, string, number]; // so read the door's answer
  if (outcome === 'Refused') throw new Error(`Refused, nothing was lent: ${REASONS[why]} (${asset}, ${link(hash)})`);
  return hash; // Done: the loan was paid
}
// app-lines:end

// ---------------------------------------------------------------- the same for both pools
/** What an app builds today. */
const submit = (callee: string, ...requests: Request[]) => new PoolContractV2(callee).submit({ from: user, spender: user, to: user, requests });
const borrow = (tokens: number): Request => ({ request_type: RequestType.Borrow, address: token_usdc.id, amount: BigInt(tokens * 1e7) });
const pledge: Request = { request_type: RequestType.SupplyCollateral, address: collateral.id, amount: BigInt(record.collateral) };

async function send(operation: string) {
  const tx = new TransactionBuilder(account, { fee: '1000000', networkPassphrase: network.passphrase }).addOperation(xdr.Operation.fromXDR(operation, 'base64')).setTimeout(120).build();
  // Not `server.prepareTransaction`. It drops the answer, so the user would sign a loan that is already known to be refused.
  const simulated = await server.simulateTransaction(tx);
  // The door with the worst-price rule (docs/WORST-PRICE.md) has an error 8. Blend's parser takes it for an amount below zero, and this script sends none.
  if (rpc.Api.isSimulationError(simulated) && door.wasm_sha256.startsWith('3e0ff529') && simulated.error.startsWith('HostError: Error(Contract, #8)')) throw new Error('NOT COVERED: at the worst of the recent prices, the collateral would not cover the debt. Ask for a little less, or bring more collateral.');
  if (rpc.Api.isSimulationError(simulated)) throw new Error(`${ContractErrorType[parseError(simulated).type]}: ${simulated.error.split('\n')[0]}`);
  const ready = rpc.assembleTransaction(tx, simulated).build();
  ready.sign(wallet);
  const { hash } = await server.sendTransaction(ready);
  const done = await server.pollTransaction(hash, { attempts: 60 });
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`${link(hash)} ${done.status}`);
  while ((await server.getLatestLedger()).sequence <= done.ledger) await sleep(1_000); // a node that is a ledger behind would answer the next call from the old state
  return { hash, simulated, done };
}
/** Read at the pool as always, never at the door. */
async function debt(poolId: string): Promise<string> {
  const pool = await PoolV2.load(network, poolId);
  return (await pool.loadUser(user)).getLiabilitiesFloat(pool.reserves.get(token_usdc.id)!).toLocaleString('en-US', { maximumFractionDigits: 2 });
}
async function onBothPools(what: string, ...requests: Request[]) {
  console.log(`\n${what}`);
  for (const [name, pool, { callee, read }] of [['pool without the door', open_pool.id, withoutDoor], ['pool with the door', door_pool.id, withDoor]] as const) {
    const { hash, simulated, done } = await send(submit(callee, ...requests));
    const [before, after] = [parseResult(simulated, read), parseResult(done, read)];
    console.log(`  ${name.padEnd(24)}${after}\n${''.padEnd(26)}The wallet owes ${await debt(pool)} sUSDC there. ${link(hash)}`);
    if (after !== 'paid') console.log(`${''.padEnd(26)}${before === after ? 'The simulation had said so too. A real app stops there, before the user signs. We sent it to have a transaction to show.' : 'The simulation had still said that it works.'}`);
  }
}
/** Our two test feeds let anybody write these prices. `bad` makes the newest price of XLM 106.74 instead of 1.057. */
const stage = async (feed: string, bad: boolean) => link((await send(new Contract(feed).call('stage', xdr.ScVal.scvBool(bad)).toXDR('base64'))).hash);
const link = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// One dropped connection should not end the run. This also covers the requests that Blend's toolkit makes by itself.
const fetchOnce = globalThis.fetch;
globalThis.fetch = async (...request) => {
  for (let i = 1; ; i++) try { return await fetchOnce(...request); } catch (e) { if (i === 6) throw e; await sleep(1_000 * i); }
};
const network = { rpc: 'https://soroban-testnet.stellar.org', passphrase: Networks.TESTNET };
const server = new rpc.Server(network.rpc);
const wallet = Keypair.random(), user = wallet.publicKey();
await server.fundAddress(user);
const account = await server.getAccount(user);
console.log(`a new wallet from friendbot: ${user}`);
await stage(feed_b.id, false);
console.log(`normal prices in both feeds: ${await stage(feed_a.id, false)}`);
await onBothPools(`${Number(record.collateral) / 1e7} XLM as collateral and a loan of 10 sUSDC, at the normal price`, pledge, borrow(10));
try {
  console.log(`\none false price, 106.74 for XLM instead of 1.057: ${await stage(feed_a.id, true)}`);
  await onBothPools('a loan of 1,000 sUSDC on the same collateral, at the false price', borrow(1_000));
  console.log('\nthe same loan as an app sends it, through borrowThroughDoor');
  await borrowThroughDoor(borrow(1_000)).then(
    (hash) => { throw new Error(`the door paid a loan at the false price: ${link(hash)}`); },
    (e: Error) => console.log(`  ${e.message}\n  The app shows this to the user as a failed loan.`),
  );
} finally {
  console.log(`\nnormal prices again: ${await stage(feed_a.id, false)}`);
}
