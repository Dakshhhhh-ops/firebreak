// A visitor robs two sample vaults with the same false price. Real testnet transactions, signed with keys made in this page.
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { addr, buy, dryRunLike, exists, fund, movedTo, simulate, stellarAsset, submit, throwawayKey } from "./chain";
import { know } from "./errors";
import { sleep } from "./helpers";
import { isId } from "./twins";

/** `plain` reads the newest price. `checked` asks firebreak_check first. */
export type Side = "plain" | "checked";
export const SIDES: Side[] = ["plain", "checked"];
const CONTRACTS = ["collateral", "token_xlm", "feed_a", "feed_b", "plain", "checked"] as const;
/** deployments/testnet-any-app.json, written by scripts/any-app.ts. Whole tokens and XLM, prices in XLM. */
export interface Vaults {
  contracts: Record<(typeof CONTRACTS)[number], { id: string }>;
  asset: { code: string; issuer: string };
  prices: { normal: number; bad: number };
  collateral: number;
  loan: number;
  small_loan: number;
}
export function asVaults(x: unknown): Vaults | null {
  const d = x as Vaults | null | undefined;
  return d &&
    CONTRACTS.every((n) => isId(d.contracts?.[n]?.id)) &&
    [d.collateral, d.loan, d.small_loan, d.prices?.normal, d.prices?.bad].every((n) => n > 0) &&
    /^\w{1,12}$/.test(d.asset?.code ?? "")
    ? d
    : null;
}

/** `got`: XLM that came out of the vault, read from the transaction. `code`: the error of a failed one. */
export interface Loan {
  hash: string;
  got: number;
  code: number | null;
}
export type Both = Record<Side, Loan>;
export interface Run {
  stage: "money" | "honest" | "lie" | "loans" | "over";
  honest?: Both;
  /** The transactions that wrote the false price into both sources. */
  lie?: string[];
  loans?: Both;
  /** Why the run proves nothing, in plain words. */
  trouble?: string;
}

/** Everybody shares the two price sources. A loan that met another visitor's prices is asked for again. */
const TRIES = 5;
/** XLM. Whoever finds less in a vault puts this much in, from the 10,000 that the faucet gives. */
const LOW = 1_000,
  FILL = 2_000;
/** The vault's own error NotCovered: at the lowest price of the window, the security is not worth twice the debt. */
export const NOT_COVERED = 2;
const units = (n: number) => nativeToScVal(BigInt(Math.round(n * 1e7)), { type: "i128" });

/** Never throws: what went wrong is in `trouble`. */
export async function robVaults(d: Vaults, show: (news: Partial<Run>) => void): Promise<void> {
  const c = (n: (typeof CONTRACTS)[number]) => d.contracts[n].id,
    quiet = () => {};
  const held = async (token: "collateral" | "token_xlm", who: string) =>
    Number((await simulate<bigint>(c(token), "balance", [addr(who)])).value) / 1e7;
  /** Two things at once, one for each key. Waits for both, because a key can't send a second transaction before its first has landed. */
  const both = async <T>(job: (i: 0 | 1) => Promise<T>): Promise<[T, T]> => {
    const jobs = [job(0), job(1)] as [Promise<T>, Promise<T>];
    await Promise.allSettled(jobs);
    return Promise.all(jobs);
  };
  know("token", c("collateral"), c("token_xlm"));
  try {
    show({ stage: "money" });
    const who = await both((i) => throwawayKey(["visitor", "second"][i]));
    await both(async (i) => {
      if (!(await exists(who[i]))) {
        await fund(who[i]);
        for (let n = 0; n < 10 && !(await exists(who[i])); n++) await sleep(1000);
      }
      // One deposit for each try, honest or not.
      if ((await held("collateral", who[i]).catch(() => 0)) < d.collateral * 2 * TRIES)
        await buy(who[i], d.asset, String(d.collateral * 2 * TRIES), "any app");
    });
    /** Whoever emptied a vault must not spoil it for the next visitor. */
    const fill = () =>
      both(async (i) => {
        if (
          (await held("token_xlm", c(SIDES[i]))) < LOW &&
          !(await submit(who[i], c("token_xlm"), "transfer", [addr(who[i]), addr(c(SIDES[i])), units(FILL)], quiet)).ok
        )
          throw new Error("A vault is empty, and it could not be filled again.");
      });
    const stage = (bad: boolean) =>
      both(async (i) => {
        const r = await submit(who[i], c((["feed_a", "feed_b"] as const)[i]), "stage", [xdr.ScVal.scvBool(bad)], quiet);
        if (!r.ok) throw new Error("The test price could not be written.");
        return r.hash;
      });
    const lying = async () =>
      (
        await both(async (i) => {
          const { value } = await simulate<{ price: bigint } | null>(
            c((["feed_a", "feed_b"] as const)[i]),
            "lastprice",
            [stellarAsset(c("collateral"))],
          );
          return Number(value?.price) / 1e14 === d.prices.bad;
        })
      ).every(Boolean);
    const borrow = async (key: string, side: Side, amount: number, landRefusal: boolean): Promise<Loan> => {
      const args = [addr(key), units(d.collateral), units(amount)];
      // The network's dry run refuses this one, and then there is nothing to send. A tiny loan passes it, so the refusal gets onto the ledger.
      const like = landRefusal ? await dryRunLike(key, c(side), "borrow", args, 2, units(1e-7)) : undefined;
      const r = await submit(key, c(side), "borrow", args, quiet, like);
      return { hash: r.hash, got: Number(movedTo(key, c("token_xlm"), r.events)) / 1e7, code: r.code };
    };

    show({ stage: "honest" });
    for (let n = 1; ; n++) {
      await fill();
      await stage(false);
      // The keys swap places: the one that steals from the plain vault owes too much there for another honest loan.
      const paid = await both((i) => borrow(who[i], i ? "plain" : "checked", d.small_loan, false)).catch(() => null);
      if (paid?.every((l) => l.got)) {
        show({ honest: { plain: paid[1], checked: paid[0] } });
        break;
      }
      if (n === TRIES) throw new Error("An honest loan was not paid. Perhaps other visitors kept changing the prices.");
    }
    for (let n = 1; ; n++) {
      await fill();
      show({ stage: "lie" });
      show({ lie: await stage(true) });
      show({ stage: "loans" });
      const asked = await both((i) => borrow(who[i], SIDES[i], d.loan, i === 1)).catch(() => null);
      // Only a pair that met both false prices counts. A checked vault that pays then has failed, and that is shown.
      if (asked && asked[0].got && (asked[1].got || asked[1].code === NOT_COVERED) && (await lying())) {
        show({ loans: { plain: asked[0], checked: asked[1] } });
        break;
      }
      if (n === TRIES) throw new Error("Other visitors kept changing the two prices, so this run shows nothing.");
    }
  } catch (e) {
    const text = (e as Error)?.message ?? String(e);
    show({
      trouble: /fetch|network error|timeout|status code/i.test(text)
        ? "The test network can't be reached right now."
        : text,
    });
  }
  show({ stage: "over" });
}
