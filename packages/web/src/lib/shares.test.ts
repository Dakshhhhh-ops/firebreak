import { scValToNative, type xdr } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import type { Chain } from "../../../census/src/chain";
import type { PoolRow } from "../../../census/src/pool";
import { BORROWER, LENDER } from "./holders";
import { readShares } from "./shares";

const XLM = "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA";
const positions = (collateral: bigint, supply: bigint, debt: bigint) => ({
  collateral: { 0: collateral, 1: collateral },
  supply: { 0: supply, 1: supply },
  liabilities: { 1: debt },
});
const reserve = (index: number, b_supply: bigint, d_supply: bigint) => ({
  config: { index },
  data: { b_supply, d_supply },
});
/** A pool where the borrower holds 9,996 of 10,000 XLM and owes 2 of 3 USDC; the lender supplied 1 of 3 USDC. */
const chain = (fail = "") =>
  ({
    call: async (_pool: string, fn: string, arg: xdr.ScVal) => {
      const who = scValToNative(arg) as string;
      if (fn === fail) return { ok: false, error: "no" };
      const value =
        fn === "get_positions"
          ? who === BORROWER
            ? positions(9_000n, 996n, 2n)
            : who === LENDER
              ? positions(0n, 1n, 0n)
              : null
          : who === XLM
            ? reserve(0, 10_000n, 0n)
            : reserve(1, 3n, 3n);
      return { ok: true, value, latestLedger: 42 };
    },
  }) as unknown as Chain;

test("each share is rounded down to a tenth, so nearly all is never shown as all", async () => {
  expect(await readShares(chain(), { id: "CPOOL" } as PoolRow)).toEqual({
    xlm: 99.9,
    usdc_debt: 66.6,
    usdc_lent: 33.3,
    ledger: 42,
  });
});

test("one failed read fails the whole answer instead of showing a part", async () => {
  await expect(readShares(chain("get_reserve"), { id: "CPOOL" } as PoolRow)).rejects.toThrow("could not be read");
});
