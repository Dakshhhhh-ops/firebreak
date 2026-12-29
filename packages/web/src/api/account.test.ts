import { readFileSync } from "node:fs";
import { Contract, Keypair, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { expect, test, vi } from "vitest";
import { checkAccount, positionKey } from "../../../census/src/account";
import { Chain, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import { checkPool, KNOWN_V2_POOLS, OPENED_POOLS } from "../../../census/src/pool";
import { type Recording, replayTransport, type Transport } from "../../../census/src/transport";
import { LENDER } from "../lib/holders";
import { typed } from "../lib/lookup";
import { Answer } from "../pages/Account";
import { Check } from "../pages/Check";
import { answer } from "./account";

const log = vi.spyOn(console, "error").mockImplementation(() => {});
// One real run for a public vault that lends to FixedV2.1. The names of the keys that sign for the pool are left out.
const rec = JSON.parse(readFileSync(new URL("../../test/account-recorded.json", import.meta.url), "utf8")) as Recording;
const POOL = KNOWN_V2_POOLS["FixedV2.1"],
  ORACLE = "CCVTVW2CVA7JLH4ROQGP3CU4T3EXVCK66AZGSM4MUQPXAI4QHCZPOATS";
const NOBODY = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1)).publicKey(); // made here, no person's address

type Entry = { key: string; xdr: string };
type Shares = Record<"supply" | "collateral" | "liabilities", Record<string, bigint>>;
interface Change {
  shares?: Partial<Shares> | null;
  without?: string[];
  broken?: string;
}
/** The recorded answers for any address, with other shares in FixedV2.1 (null: none), without some pools, or with one function that fails. */
function changed(who: string, { shares, without = [], broken }: Change = {}): Transport {
  const base = replayTransport(rec),
    asked = Object.entries(rec).find(([k]) => k.includes(positionKey(POOL, LENDER)))![1] as {
      entries: Entry[];
      latestLedger: number;
    };
  const map = (m: Record<string, bigint> = {}) =>
    xdr.ScVal.scvMap(
      Object.entries(m).map(
        ([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvU32(+k), val: nativeToScVal(v, { type: "i128" }) }),
      ),
    );
  const entries = asked.entries.flatMap((e): Entry[] => {
    if (without.some((id) => e.key === new Contract(id).getFootprint().toXDR("base64"))) return [];
    if (e.key !== positionKey(POOL, LENDER)) return [e];
    if (shares === null) return [];
    if (!shares) return [{ ...e, key: positionKey(POOL, who) }];
    const d = (xdr.LedgerEntryData.fromXDR(e.xdr, "base64") as any).contractData;
    const val = xdr.ScVal.scvMap(
      (["collateral", "liabilities", "supply"] as const).map(
        (k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: map(shares[k]) }),
      ),
    );
    return [
      {
        key: positionKey(POOL, who),
        xdr: xdr.LedgerEntryData.contractData(
          new xdr.ContractDataEntry({ ext: d.ext, contract: d.contract, key: d.key, durability: d.durability, val }),
        ).toXDR("base64"),
      },
    ];
  });
  return {
    ...base,
    rpc: async (url, method, params) => {
      if (method === "getLedgerEntries" && (params as { keys: string[] }).keys.length > 1) return { ...asked, entries };
      if (
        broken &&
        method === "simulateTransaction" &&
        atob((params as { transaction: string }).transaction).includes(broken)
      )
        return { error: "HostError: broken on purpose", latestLedger: 1 };
      return base.rpc(url, method, params);
    },
  };
}
const ask = async (who: string, change?: Change) => {
  const a = await answer("GET", `/api/account?address=${who}`, { transport: changed(who, change) });
  return { ...a, body: a.body as any };
};
/** The same answer on the page, as plain text. */
const page = async (who: string, change?: Change) => {
  const check = await checkAccount(changed(who, change), MAINNET_RPC_BACKUP, who);
  return renderToStaticMarkup(createElement(Answer, { id: who, state: { kind: "done", check }, retry: () => {} }))
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
};
const LENDS =
  "This account has a deposit in FixedV2.1, which lends today and takes each price from one source. If that source is wrong, the pool has no second price to compare it with.";
const NOTHING = "This account has nothing in the 15 pools we read.";

test("a vault with a deposit: what it lent, how the pool checks its prices, and what the lock would leave open", async () => {
  const { status, cache, body } = await ask(LENDER),
    [pool] = body.pools;
  expect([status, cache, body.summary, body.complete, body.pools_read, body.pools.length]).toEqual([
    200,
    true,
    LENDS,
    true,
    15,
    1,
  ]);
  // Shares and rate from the recording, by whole numbers.
  const [shares, reserve] = await Promise.all([
    changed(LENDER).rpc("", "getLedgerEntries", { keys: ["", ""] }),
    new Chain(replayTransport(rec), MAINNET_RPC_BACKUP).call(
      POOL,
      "get_reserve",
      nativeToScVal(pool.tokens[0].asset, { type: "address" }),
    ),
  ]);
  const p = scValToNative(
      (
        xdr.LedgerEntryData.fromXDR(
          (shares as { entries: Entry[] }).entries.find((e) => e.key === positionKey(POOL, LENDER))!.xdr,
          "base64",
        ) as any
      ).contractData.val,
    ) as Shares,
    r = (reserve as { value: any }).value;
  expect(BigInt(Math.round(pool.tokens[0].lent * 1e7))).toBe(
    (((p.supply[1] ?? 0n) + (p.collateral[1] ?? 0n)) * (r.data.b_rate as bigint)) / 10n ** 12n,
  );
  expect(pool.tokens).toMatchObject([{ symbol: "USDC", borrowed: 0 }]);
  expect(pool.price_checks.text).toEqual([
    "XLM: one source. A price more than 60% away from the one before is refused once. If it comes a second time, it passes.",
    "USDC and EURC: one source. A price more than 20% away from the one before is refused once. If it comes a second time, it passes.",
    "We found no second source that it compares these prices with.",
  ]);
  expect(pool.lock.fit).toBe("door+switch");
  for (const x of [
    "New loans.",
    "People already in debt can still take collateral out",
    "A false price can still start a liquidation",
  ])
    expect(pool.lock.checks).toContain(x);
  const text = await page(LENDER);
  for (const x of [
    ...LENDS.split(/(?<=\.) (?=If)/),
    "Our lock fits this pool, with a small contract in between.",
    pool.lock.checks,
    "no pool uses Firebreak",
    "We don't store the address.",
  ])
    expect(text).toContain(x);
  expect(text).not.toMatch(/unsafe|vulnerable|The debt here/);
});

test("an ordinary account with a deposit and a debt", async () => {
  const { body } = await ask(NOBODY, { shares: { collateral: { 1: 500_0000000n }, liabilities: { 0: 20_0000000n } } });
  expect(body.summary).toBe(LENDS);
  const [xlm, usdc] = body.pools[0].tokens;
  expect([xlm.symbol, xlm.lent, usdc.symbol, usdc.borrowed]).toEqual(["XLM", 0, "USDC", 0]);
  expect(xlm.borrowed).toBeGreaterThan(20); // with interest
  expect(usdc.lent).toBeGreaterThan(500);
  expect(
    await page(NOBODY, { shares: { collateral: { 1: 500_0000000n }, liabilities: { 0: 20_0000000n } } }),
  ).toContain("The debt here A false price could also start a liquidation");
  expect((await ask(NOBODY, { shares: { liabilities: { 0: 20_0000000n } } })).body.summary).toContain(
    "has a debt in FixedV2.1, and we found no deposit.",
  );
});

test("nothing found, also when an old entry is empty", async () => {
  for (const shares of [null, {}, { supply: { 1: 0n } }]) {
    const { status, cache, body } = await ask(NOBODY, { shares });
    expect([status, cache, body.pools, body.complete]).toEqual([200, true, [], true]);
    expect(body.summary).toContain(NOTHING);
  }
  expect(await page(NOBODY, { shares: null })).toContain(NOTHING);
});

test("a pool that can't be read is named, and then nobody hears that there is nothing", async () => {
  const [name, id] = OPENED_POOLS[7],
    { status, cache, body } = await ask(NOBODY, { shares: null, without: [id] });
  expect([status, cache, body.complete, body.not_read]).toEqual([
    200,
    false,
    false,
    [{ pool: id, name, has_something: null }],
  ]);
  expect(body.summary).toBe(
    "We can't answer yet, because we couldn't read 1 of the 15 pools. This account has nothing in the other 14.",
  );
  const text = await page(NOBODY, { shares: null, without: [id] });
  expect(text).toContain(`Not read: ${name}. This answer is not complete.`);
  expect(text).not.toContain(NOTHING);
  // The deposit is seen, its size is not.
  const half = await ask(NOBODY, { broken: "get_reserve_list" });
  expect([half.cache, half.body.pools, half.body.not_read[0].has_something]).toEqual([false, [], true]);
  expect(half.body.summary).toContain("has something in FixedV2.1, but we couldn't read how much.");
  // The amounts are right, but the lock's part is missing.
  const part = await ask(LENDER, { broken: "is_pool" });
  expect([part.cache, part.body.pools[0].lock, part.body.pools[0].tokens.length]).toEqual([false, null, 1]);
  expect(await page(LENDER, { broken: "is_pool" })).toContain("We couldn't read enough to tell.");
});

test("no network and a slow one: an error, not cached, and the address is in no log", async () => {
  const dead: Transport = {
      getJson: async () => {
        throw new Error(NOBODY);
      },
      rpc: async () => {
        throw new Error(NOBODY);
      },
    },
    never: Transport = { getJson: () => new Promise(() => {}), rpc: () => new Promise(() => {}) };
  const a = await answer("GET", `/api/account?address=${NOBODY}`, { transport: dead }),
    b = await answer("GET", `/api/account?address=${NOBODY}`, { transport: never, deadlineMs: 20 });
  expect([a.status, a.cache, a.body.error, b.status, b.body.error]).toEqual([
    503,
    undefined,
    "read_failed",
    504,
    "timeout",
  ]);
  expect(
    (
      await answer("GET", `/api/account?address=${NOBODY}`, {
        transport: changed(NOBODY, { without: OPENED_POOLS.map(([, id]) => id) }),
      })
    ).status,
  ).toBe(503);
  expect(log).toHaveBeenCalled();
  expect(JSON.stringify([log.mock.calls, a.body])).not.toContain(NOBODY);
});

test("strict about what it is asked", async () => {
  const get = async (q: string, method = "GET") => {
    const a = await answer(method, `/api/account${q}`, { transport: changed(NOBODY, { shares: null }) });
    return [a.status, a.body.error];
  };
  const secret = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1)).secret();
  for (const x of ["", "hello", `${NOBODY}x`, NOBODY.toLowerCase(), `%20${NOBODY}`, `${NOBODY.slice(0, 55)}A`, secret])
    expect(await get(`?address=${x}`)).toEqual([400, "bad_address"]);
  for (const q of ["", `?pool=${POOL}`, `?address=${NOBODY}&address=${NOBODY}`, `?address=${NOBODY}&x=1`])
    expect(await get(q)).toEqual([400, "bad_request"]);
  expect(await get("", "POST")).toEqual([405, "method_not_allowed"]);
  expect((await get(`?address=${NOBODY}`))[0]).toBe(200);
  expect([typed(` ${NOBODY} `), typed(secret)]).toEqual([NOBODY, "not-an-address"]);
});

test("the box sends an account to the new view and a pool to the old one", async () => {
  const show = (arg: string) => renderToStaticMarkup(createElement(Check, { arg }));
  expect(show(NOBODY)).toContain("Looking for this account in 15 pools");
  expect(show(POOL)).toContain("Which lock fits your pool?");
  expect(show(POOL)).not.toContain("Looking for this account");
  // A contract that isn't a pool, here a price contract, is looked up as an account.
  expect(await checkPool(new Chain(replayTransport(rec), MAINNET_RPC_BACKUP), ORACLE, [])).toEqual({
    found: false,
    why: "not-blend",
  });
});
