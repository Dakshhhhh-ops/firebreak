// Keeps the test pools usable: normal prices on every test feed, the two pools anyone may attack put right, then one simulated loan per pool.
// Blend refuses every loan at a price older than 24 hours (error 1210). Needs no key of ours: the wallet is new, and each feed lets anyone write its normal price.
import { Chain, Keypair, RequestType, readOpenIncident, scValToNative, sleep } from "../packages/sdk/src/index.ts";
import { DOOR_RECORD, type DoorRecord } from "./door-lib.ts";
import { fund, loadRecord } from "./lib.ts";

const UNIT = 10_000_000n;
const chain = new Chain();
await chain.assertTestnet();
const rec = loadRecord()!;
const [main, sa, box, twins] = [
  rec.contracts,
  rec.status_admin!.contracts,
  rec.sandbox!.contracts,
  rec.twins!.contracts,
];
/** The visitors' pair with the price door. The attack log's own pair (testnet-attack.json) gets normal prices in every round, and a call from here would disturb one. */
const door = loadRecord<DoorRecord>(DOOR_RECORD)!.contracts;
const me = Keypair.random();
await fund(chain, me.publicKey());

for (const feed of [main.test_feed, sa.feed, box.feed, twins.feed, door.feed_a, door.feed_b])
  await chain.invoke(me, feed.id, "stage", { bad: false });
/** A visitor may have left these two stopped. Their hold is 3 ledgers. */
for (const [engine, pool, asset] of [
  [box.policy_engine, box.pool, box.token_xlm],
  [twins.protected_policy_engine, twins.protected_pool, twins.collateral],
]) {
  const target = { pool: pool.id, asset: asset.id };
  const open = await readOpenIncident(chain, engine.id, target);
  if (!open) continue;
  while ((await chain.server.getLatestLedger()).sequence <= open.opened_ledger + 3) await sleep(2_000);
  await chain.invoke(me, engine.id, "recover", target);
}

type Request = { address: string; amount: bigint; request_type: number };
const loan = (token: { id: string }): Request => ({
  address: token.id,
  amount: UNIT,
  request_type: RequestType.Borrow,
});
const pledge = (token: { id: string }): Request => ({
  address: token.id,
  amount: 100n * UNIT,
  request_type: RequestType.SupplyCollateral,
});
const loans: [string, string, string, Request[]][] = [
  ["main pool", main.pool.id, rec.accounts.borrower, [loan(main.token_usdc)]],
  ["status-admin pool", sa.pool.id, rec.accounts.borrower, [loan(main.token_usdc)]],
  ["sandbox", box.pool.id, me.publicKey(), [pledge(box.token_xlm), loan(box.token_usd)]],
  ["twin without Firebreak", twins.control_pool.id, me.publicKey(), [pledge(twins.collateral), loan(twins.token_usdc)]],
  ["twin with Firebreak", twins.protected_pool.id, me.publicKey(), [pledge(twins.collateral), loan(twins.token_usdc)]],
  ["pool without the door", door.open_pool.id, me.publicKey(), [pledge(door.collateral), loan(door.token_usdc)]],
  [
    "pool with the door, through the door",
    door.door.id,
    me.publicKey(),
    [pledge(door.collateral), loan(door.token_usdc)],
  ],
];
for (const [name, pool, who, requests] of loans) {
  const op = await chain.callOp(pool, "submit", { from: who, spender: who, to: who, requests });
  const error: Error | null = await chain
    .build(who, op)
    .then((tx) => chain.simulate(tx, name))
    .then(
      (sim) => {
        const said = scValToNative(sim.result!.retval); // the door says no without an error
        return Array.isArray(said) && said[0] === "Refused" ? new Error(`the door answered ${said}`) : null;
      },
      (e) => e,
    );
  console.log(
    error ? `${name}: a loan is REFUSED. ${error.message}` : `${name}: a loan goes through (simulated, not sent)`,
  );
  if (error) process.exitCode = 1;
}
