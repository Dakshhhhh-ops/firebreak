// The two equal pools, one with the emergency stop: their table and their races, from the signed transactions alone.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RequestType } from "../../packages/sdk/src/index.ts";
import { ROOT, type TxEntry } from "../lib.ts";
import { rec, seconds, signed, type Ask } from "./record.ts";
import { attempt } from "./report.ts";

export async function checkTwins(): Promise<void> {
  if (!rec.twins?.summary) return;
  const { summary, loans, steps = [], contracts: set, race } = rec.twins;
  const asks = (t: TxEntry, type: number = RequestType.Borrow) => {
    const { call, on, args = [] } = signed(t);
    return call === "submit"
      ? { on, asks: (args[3] as Ask[]).filter((r) => r.request_type === type) }
      : { on, asks: [] };
  };
  const same = (a: Ask, i: number) => a.address === set[loans[i].token].id && String(a.amount) === loans[i].amount;
  const usd = (is: number[]) => Math.round(is.reduce((n, i) => n + loans[i].usd, 0) * 100) / 100;
  await attempt(
    "twins: collateral and loans are February's divided by 1,000, with the dollar value they had then",
    async () => {
      const fixture = (f: string) => readFileSync(join(ROOT, "fixtures", f), "utf8");
      const all: { ts: number; kind: string; asset: string; amount: string; tx: string }[] = JSON.parse(
        fixture("yieldblox-2026-02/requests.json"),
      );
      const february = all.filter((r) => r.kind === "borrow").slice(-3); // the one before them was a small test two days earlier
      const pledged = all
        .filter((r) => r.kind === "supply_collateral" && r.ts > february[0].ts)
        .reduce((n, r) => n + BigInt(r.amount), 0n);
      if (rec.twins!.collateral !== String(pledged / 1000n))
        return `the collateral was ${pledged}, the record says ${rec.twins!.collateral} for a thousandth`;
      // Reflector's last XLM price before the XLM loan. USDC counts as one dollar, as in eval/replay-yieldblox.json.
      const xlm = fixture("recorded-ledgers/yieldblox-2026-02-22.jsonl")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l))
        .filter((l) => l.kind === "price" && l.symbol === "XLM" && l.closed_at < february[2].ts)
        .at(-1).price;
      const want = february.map(({ asset, amount, tx }) => {
        const small = BigInt(amount) / 1000n;
        return {
          symbol: `s${asset}`,
          token: `token_${asset.toLowerCase()}`,
          amount: String(small),
          usd: Math.round((Number(small) / 10) * (asset === "XLM" ? xlm : 1)) / 1e6,
          february_amount: String(Number(amount) / 1e7),
          february_tx: tx,
        };
      });
      const at = want.findIndex((w, i) => Object.entries(w).some(([k, v]) => loans[i]?.[k as keyof typeof w] !== v));
      return at < 0 && loans.length === want.length ? null : `loan ${at + 1} should be ${JSON.stringify(want[at])}`;
    },
  );
  for (const p of ["control", "protected"] as const)
    await attempt(
      `twins: the ${p} pool got the collateral and was asked for February's loans in order, and its row in the table adds up`,
      async () => {
        const pledge = steps.find((s) => s.part === "attack" && s.pool === p)!.tx;
        const put = asks(pledge, RequestType.SupplyCollateral);
        if (
          !pledge.ok ||
          put.on !== set[`${p}_pool`].id ||
          put.asks.length !== 1 ||
          put.asks[0].address !== set.collateral.id ||
          String(put.asks[0].amount) !== rec.twins!.collateral
        )
          return `${pledge.hash} is not the collateral`;
        const mine = steps
          .filter((s) => s.part === "attack" && s.pool === p && s.loan !== undefined)
          .sort((a, b) => a.tx.ledger - b.tx.ledger);
        if (mine.length !== loans.length) return `${mine.length} loans recorded`;
        for (const [i, s] of mine.entries()) {
          const a = asks(s.tx);
          if (s.loan !== i || a.on !== set[`${p}_pool`].id || a.asks.length !== 1 || !same(a.asks[0], i))
            return `${s.tx.hash} is not loan ${i + 1} on this pool`;
          if (s.tx.ok !== (p === "control") || (!s.tx.ok && s.tx.error !== "contract #1206"))
            return `${s.tx.hash} ended differently`;
        }
        const [lent, refused] = [true, false].map((ok) => mine.filter((s) => s.tx.ok === ok));
        const hashes = (of: typeof mine) => of.map((s) => s.tx.hash);
        const row = {
          lent_usd: usd(lent.map((s) => s.loan!)),
          refused_usd: usd(refused.map((s) => s.loan!)),
          lent: hashes(lent),
          refused: hashes(refused),
        };
        return JSON.stringify(row) === JSON.stringify(summary[p]) ? null : `the row should be ${JSON.stringify(row)}`;
      },
    );
  if (race)
    await attempt(
      "twins: every race asked for all three loans, and the winners, the seconds and the amount add up",
      async () => {
        for (const r of race.rounds) {
          const a = asks(r.borrow);
          if (a.on !== set.protected_pool.id || a.asks.length !== loans.length || !a.asks.every(same))
            return `${r.borrow.hash} is not the attack`;
          if ((r.winner === "attacker") !== r.borrow.ok || r.price.ledger > Math.min(r.borrow.ledger, r.trigger.ledger))
            return `${r.borrow.hash} has the wrong winner or order`;
          const [bad, stop] = [r.price, r.trigger].map(signed);
          if (
            bad.on !== set.feed.id ||
            bad.call !== "stage" ||
            bad.args![0] !== true ||
            stop.on !== set.protected_policy_engine.id ||
            stop.call !== "trigger"
          )
            return `${r.price.hash} and ${r.trigger.hash} are not a bad price and a trigger`;
          const [borrowed, triggered] = [seconds(r.price, r.borrow), seconds(r.price, r.trigger)];
          if (borrowed !== r.borrow_seconds || triggered !== r.trigger_seconds)
            return `the loans came after ${borrowed} s and the trigger after ${triggered} s, the record says ${r.borrow_seconds} and ${r.trigger_seconds}`;
          if (r.lent_usd !== (r.borrow.ok ? usd([0, 1, 2]) : 0)) return `${r.borrow.hash} did not lend ${r.lent_usd}`;
        }
        const won = race.rounds.filter((r) => r.borrow.ok).length;
        const lent = Math.round(won * usd([0, 1, 2]) * 100) / 100;
        return won === race.attacker_won && race.rounds.length - won === race.firebreak_won && lent === race.lent_usd
          ? null
          : `the attacker won ${won} and got ${lent}`;
      },
    );
}
