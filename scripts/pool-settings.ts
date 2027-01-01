// Reads the settings of the visitors' test pools from the network, and asks the network for the largest loan that each pool would pay. Sends nothing, needs no key.
//   node scripts/pool-settings.ts   writes deployments/testnet-pool-settings.json
// The first screen of the site calculates with these settings, and packages/web/src/lib/loan.test.ts compares it with these answers.
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { Chain, RequestType, scValToNative, stellarAsset } from "../packages/sdk/src/index.ts";
import { DEPLOYMENTS, loadRecord } from "./lib.ts";

interface Reserve {
  config: { c_factor: number; l_factor: number; decimals: number };
  data: { b_rate: bigint; d_rate: bigint };
}
const chain = new Chain(),
  rounded = 10_000n;
await chain.assertTestnet();
/** One pair whose sources tell the truth between two visitors, and one whose sources have never told it. */
const pairs = { normal: "testnet-worst-visitors.json", always_false: "testnet-worst-always.json" };
const out = {
  read_at: new Date().toISOString(),
  ledger: 0,
  pools: {} as Record<string, string>,
  reserves: {} as Record<string, object>,
  policy: {},
  largest_loans: [] as object[],
};
const same = new Set<string>();

for (const [prices, file] of Object.entries(pairs)) {
  const rec = loadRecord(join(DEPLOYMENTS, file)) as any,
    id = (n: string): string => rec.contracts[n].id,
    tokens = ["token_xlm", "collateral"] as const;
  // An account with enough of the collateral that has nothing in these pools yet.
  const holders = (
    await (
      await fetch(`https://horizon-testnet.stellar.org/accounts?limit=50&asset=${rec.asset.code}:${rec.asset.issuer}`)
    ).json()
  )._embedded.records as { id: string; balances: { asset_code?: string; balance: string }[] }[];
  const empty = async (who: string) =>
    (
      await Promise.all(
        ["open_pool", "new_pool"].map((p) =>
          chain.view<{ collateral: Map<number, bigint> }>(id(p), "get_positions", { address: who }),
        ),
      )
    ).every((p) => [...new Map(p.collateral)].length === 0);
  let who = "";
  for (const h of holders)
    if (
      Number(h.balances.find((b) => b.asset_code === rec.asset.code)!.balance) * 1e7 >= Number(rec.collateral) &&
      (await empty(h.id))
    ) {
      who = h.id;
      break;
    }
  if (!who) throw new Error("nobody holds enough of the collateral");

  for (const [pool, ask] of [
    ["open_pool", "open_pool"],
    ["new_pool", "new_lock"],
  ]) {
    out.pools[`${prices}.${pool}`] = id(pool);
    const reserves = Object.fromEntries(
      await Promise.all(
        tokens.map(async (t) => {
          const {
            config: { c_factor, l_factor, decimals },
          } = await chain.view<Reserve>(id(pool), "get_reserve", { asset: id(t) });
          return [
            t,
            { c_factor, l_factor, decimals, feed_decimals: await chain.view<number>(id("feed_a"), "decimals") },
          ];
        }),
      ),
    );
    const { price } = await chain.view<{ price: bigint }>(id("feed_a"), "lastprice", {
      asset: stellarAsset(id("token_xlm")),
    });
    const { records, min_history, max_dev_bps, max_age, refs, ref_max_dev_bps, require_ref } = await chain.view<any>(
      id("engine"),
      "policy",
      { pool: id("new_pool"), asset: id("collateral") },
    );
    out.reserves = { ...reserves, token_xlm: { ...reserves.token_xlm, price: String(price) } };
    out.policy = {
      records,
      min_history,
      max_dev_bps,
      max_age: Number(max_age),
      ref_max_age: Number(refs[0].max_age),
      ref_max_dev_bps,
      require_ref,
    };
    same.add(JSON.stringify([out.reserves, out.policy]));

    const pays = async (amount: bigint) => {
      const requests = [
        { address: id("collateral"), amount: BigInt(rec.collateral), request_type: RequestType.SupplyCollateral },
        { address: id("token_xlm"), amount, request_type: RequestType.Borrow },
      ];
      const op = await chain.callOp(id(ask), "submit", { from: who, spender: who, to: who, requests });
      try {
        const { result } = await chain.simulate(await chain.build(who, op, "0"), "submit");
        // The lock says no in a call that succeeds.
        if (pool !== "open_pool" && !JSON.stringify(scValToNative(result!.retval)).startsWith('["Done"')) return null;
        return true;
      } catch (e) {
        // 1205: Blend finds the collateral worth too little. Anything else means that the question was wrong.
        if (/#1205\)/.test(String((e as Error).message))) return false;
        throw e;
      }
    };
    // To the nearest thousandth of a token.
    let yes = rounded,
      no = 2_000n * 10_000_000n;
    if ((await pays(yes)) === null) {
      console.log(
        `${prices} ${pool}: left out. The prices are older than ten minutes, so the lock lends nothing. Ask again after a visitor's run`,
      );
      continue;
    }
    if (!(await pays(yes)) || (await pays(no))) throw new Error(`${pool}: the largest loan is not between these two`);
    while (no - yes > rounded) {
      const mid = (yes + no) / 2n;
      if (await pays(mid)) yes = mid;
      else no = mid;
    }
    out.largest_loans.push({
      prices,
      pool,
      collateral_price: prices === "normal" ? rec.prices.normal : rec.prices.bad,
      collateral: rec.collateral,
      pays: String(yes),
      refuses: String(no),
    });
    console.log(out.largest_loans.at(-1));
  }
}
if (same.size !== 1) throw new Error("the pools have different settings");
out.ledger = (await chain.server.getLatestLedger()).sequence;
writeFileSync(join(DEPLOYMENTS, "testnet-pool-settings.json"), `${JSON.stringify(out, null, 2)}\n`);
