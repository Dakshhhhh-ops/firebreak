// The lock at a pool whose admin can only set the status, from the signed transactions and their results alone.
import { RequestType, xdr } from "../../packages/sdk/src/index.ts";
import { asksForLoan, checkAnswers, checkCreation, feedOf } from "./lock.ts";
import { pairs, saved, signed, switches, type Ask } from "./record.ts";
import { attempt, report } from "./report.ts";

export async function checkSwitches(): Promise<void> {
  for (const { where, sw, blnt } of switches) {
    const id = (n: string) => sw.contracts[n].id,
      owner = sw.owners.account,
      feed = feedOf(sw.accounts.deployer);
    if (pairs.length)
      report(
        pairs[0].r.contracts.door.wasm_sha256 === sw.contracts.door.wasm_sha256,
        `${where}: the door has the same code as at the pairs of pools`,
      );
    await checkCreation(where, sw.contracts, {
      feed_a: feed,
      feed_b: feed,
      status_admin: [owner],
      engine: [owner, owner],
      switch: [owner, id("pool"), sw.closed_status],
      door: [owner, id("switch"), id("engine")],
    });
    await checkAnswers(where, sw.story?.steps ?? [], {
      ...sw,
      story: undefined,
      contracts: { ...sw.contracts, open_pool: sw.contracts.pool, door_pool: sw.contracts.pool },
    });

    const steps = (sw.story?.steps ?? []).map((s) => ({ s, ...signed(s.tx) }));
    await attempt(
      `${where} story: at one bad price February's loans were asked for in order in three places, and paid only before the door came`,
      async () => {
        // BLNT V3's price contract holds a jump back for one round, so there one loan comes too early and fails.
        const loans = steps.filter(({ s }) => s.loan !== undefined),
          mine = blnt ? loans.slice(1) : loans,
          places = [
            ["pool", "Done"],
            ["pool", "contract #1206"],
            ["door", "Refused: Abnormal"],
          ];
        const came = steps.findIndex((c) => c.call === "install");
        if (mine.length !== 9 || (blnt && (loans[0].s.tx.ok || loans[0].on !== id("pool"))))
          return `${loans.length} loans`;
        for (const [i, c] of mine.entries()) {
          const [on, answer] = places[Math.floor(i / 3)],
            at = steps.indexOf(c);
          const staged = steps.slice(0, at).findLast((p) => p.on === id("feed_a") && p.call === "stage")?.args?.[0];
          const right = c.s.loan === i % 3 && c.on === id(on) && asksForLoan(c, sw.loans[i % 3], id);
          if (!right || c.s.answer !== answer || staged !== true || at > came !== i > 2)
            return `${c.s.tx.hash} is not loan ${(i % 3) + 1} at the ${on} with the answer ${answer}`;
        }
        return null;
      },
    );
    await attempt(
      `${where} story: it shows what the switch leaves open, and the loss follows from the signed amounts`,
      async () => {
        const lost = steps.filter(({ s }) => s.lost_usd !== undefined);
        let left = BigInt(sw.collateral);
        for (const { s, args } of lost) {
          const [ask] = args![3] as Ask[];
          left -= ask.amount;
          if (
            s.lost_usd !== Math.round((100 - (Number(left) / 1e7) * sw.prices.normal) * 100) / 100 ||
            ask.request_type !== RequestType.WithdrawCollateral
          )
            return `${s.tx.hash} did not cost ${s.lost_usd}`;
        }
        return lost.length === 2 && lost[0].on === id("pool") && lost[1].on === id("door")
          ? null
          : "the two steps are missing";
      },
    );
    await attempt(`${where} story: two calls in and one call out, each with 4 signatures of the owners`, async () => {
      const moves = steps.filter((c) => ["hand_over", "install", "give_back"].includes(c.call)),
        order = moves.map((c) => c.call).join();
      for (const { s } of moves) {
        const { v1 } = xdr.TransactionEnvelope.fromXDR(saved(s.tx.hash).envelopeXdr, "base64") as unknown as {
          v1: { signatures: unknown[] };
        };
        if (v1.signatures.length !== sw.owners.threshold) return `${s.tx.hash} has ${v1.signatures.length} signatures`;
      }
      return order === "hand_over,install,give_back,hand_over,install" ? null : order;
    });
  }
}
