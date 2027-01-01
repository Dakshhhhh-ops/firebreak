// Keeps lock v3's two test feeds younger than its ten-minute rule, so the live answer on #/rob is about the price and not its age.
// stage(false) writes 20 rounds at the fixed test price that the deployer allowed (1.057 for sUSTRY), NOT the mainnet price. Anyone may call it, so the wallet is new each time and needs no key of ours.
//   node scripts/keep-v3-fresh.ts          stage(false) on both feeds, then a dry run of the honest loan, which must be Done
//   node scripts/keep-v3-fresh.ts stale    sends the honest loan once while the feeds are too old and saves lock v3's refusal in deployments/testnet-lock-v3-stale.json
import { join } from "node:path";
import { Chain, Keypair, RequestType, scValToNative, stellarAsset } from "../packages/sdk/src/index.ts";
import { answerOf } from "./door-lib.ts";
import { DEPLOYMENTS, fund, keep, loadRecord, saveRecord } from "./lib.ts";
import { buy, type WorstRecord } from "./worst-price-log.ts";

const rec = loadRecord<WorstRecord & { small_loan: string; collateral: string; policy: { max_age: string } }>(
  join(DEPLOYMENTS, "testnet-lock-v3.json"),
)!;
const id = (n: string) => rec.contracts[n].id,
  chain = new Chain(),
  me = Keypair.random();
await chain.assertTestnet();
await fund(chain, me.publicKey());
const who = me.publicKey(),
  honest = {
    from: who,
    spender: who,
    to: who,
    requests: [
      { address: id("collateral"), amount: BigInt(rec.collateral), request_type: RequestType.SupplyCollateral },
      { address: id("token_xlm"), amount: BigInt(rec.small_loan), request_type: RequestType.Borrow },
    ],
  };
const age = async () => {
  const p = await chain.view<{ timestamp: bigint } | null>(id("feed_a"), "lastprice", {
    asset: stellarAsset(id("collateral")),
  });
  return Number((await chain.server.getLatestLedger()).closeTime) - Number(p?.timestamp ?? 0);
};

if (process.argv[2] === "stale") {
  const old = await age();
  if (old <= Number(rec.policy.max_age))
    throw new Error(`the feed was written ${old} s ago: not too old, nothing to record`);
  await buy(chain, rec, me);
  const sent = await chain.invoke(me, id("new_lock"), "submit", honest),
    answer = answerOf(sent);
  if (answer !== "Refused: CannotJudge") throw new Error(`lock v3 answered ${answer}`);
  saveRecord(
    {
      step: `An honest loan while the judged test feed is ${old} s old, more than the ${rec.policy.max_age} s the lock accepts`,
      answer,
      age_s: old,
      wallet: who,
      tx: keep(sent),
    },
    join(DEPLOYMENTS, "testnet-lock-v3-stale.json"),
  );
  console.log(`honest loan at feeds ${old} s old: ${answer}, ${sent.hash}`);
} else {
  for (const f of ["feed_a", "feed_b"])
    console.log(`${f} stage(false):`, (await chain.invoke(me, id(f), "stage", { bad: false })).hash);
  // A dry run from the wallet that holds the collateral would need sUSTRY; the deployer holds it, so ask as the deployer, as the site does.
  const op = await chain.callOp(id("new_lock"), "submit", {
    ...honest,
    from: rec.accounts.deployer,
    spender: rec.accounts.deployer,
    to: rec.accounts.deployer,
  });
  const said = scValToNative(
    (await chain.simulate(await chain.build(rec.accounts.deployer, op), "honest loan")).result!.retval,
  );
  const answer = Array.isArray(said) && said[0] === "Refused" ? `Refused ${said[2]}` : "Done";
  console.log(`feeds ${await age()} s old, honest loan at lock v3 (dry run): ${answer}`);
  if (answer !== "Done") process.exitCode = 1;
}
