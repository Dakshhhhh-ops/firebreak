import { createHash } from "node:crypto";
import { scValToNative } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import type { Chain } from "../../../census/src/chain";
import { evidenceBytes } from "../../../sdk/src/evidence";
import type { Incident } from "../../../sdk/src/firebreak";
import { checkEvidence } from "./evidence";

const POOL = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO",
  ASSET = "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
  FEED = "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN";
const policy = {
  feed: FEED,
  feed_asset: ["Stellar", ASSET],
  refs: [] as unknown[],
  records: 19,
  min_history: 9,
  max_dev_bps: 750,
  max_age: 600n,
  ref_max_dev_bps: 690,
  require_ref: false,
  level: 4,
  min_hold_ledgers: 360,
  normal_rounds: 6,
  band_bps: 750,
};
const T = 1_798_060_000n;
const round = (price: bigint, n: number) => ({ price, timestamp: T - BigInt(300 * n) });
const atFreeze = [round(10_674n, 0), ...Array.from({ length: 40 }, (_, n) => round(105n + BigInt(n % 3), n + 1))];
const evidence_hash = createHash("sha256")
  .update(evidenceBytes({ opened_ts: T + 5n, resolution: 300n, policy, rounds: atFreeze.slice(0, 20) }))
  .digest();
const incident = {
  id: 1,
  pool: POOL,
  asset: ASSET,
  price: 10_674n,
  opened_ts: T + 5n,
  opened_ledger: 100,
  evidence_hash,
} as unknown as Incident;

interface World {
  rounds?: unknown[];
  feedWritten?: number;
  policy?: object | null;
  policyWritten?: number;
  standard?: boolean;
}
const chain = ({ rounds = atFreeze, feedWritten = 99, policy: p = policy, policyWritten = 50, standard }: World) =>
  ({
    dataAt: async (id: string, key: Parameters<typeof scValToNative>[0]) => {
      const [name] = scValToNative(key) as string[];
      if (name === "Policy") return p && { value: p, written: policyWritten };
      return standard || id !== FEED ? null : { value: rounds, written: feedWritten };
    },
    call: async (_: string, fn: string) =>
      fn === "resolution" ? { ok: true, value: 300 } : { ok: true, value: rounds.slice(0, 20) },
  }) as unknown as Chain;
const check = async (w: World, i = incident) => (await checkEvidence(chain(w), POOL, i)).result;

test("matches the rounds of the freeze, also after newer ones were published", async () => {
  expect(await check({})).toBe("match");
  expect((await checkEvidence(chain({}), POOL, incident)).rounds).toHaveLength(20);
  expect(await check({ rounds: [round(104n, -2), round(10_674n, -1), ...atFreeze], feedWritten: 160 })).toBe("match");
  expect(await check({ standard: true })).toBe("match");
});

test("says no match only when nothing was written since", async () => {
  const other = [atFreeze[0], { ...atFreeze[1], price: 1n }, ...atFreeze.slice(2)];
  expect(await check({ rounds: other })).toBe("differs");
  expect(await check({ policy: { ...policy, max_dev_bps: 751 } })).toBe("differs");
  expect(await check({ rounds: other, feedWritten: 101 })).toBe("gone");
  expect(await check({ rounds: other, feedWritten: 100 })).toBe("gone"); // same ledger: before or after can't be told
  expect(await check({ rounds: other, standard: true })).toBe("gone");
});

test("says so when the numbers are not available any more", async () => {
  expect(await check({ rounds: atFreeze.slice(1), feedWritten: 160 })).toBe("gone");
  expect(await check({ policy: null })).toBe("gone");
  expect(await check({ policyWritten: 101 })).toBe("gone");
  expect(await check({ policy: { ...policy, refs: [{}] } })).toBe("gone");
  await expect(checkEvidence(chain({}), POOL, { ...incident, evidence_hash: undefined })).rejects.toThrow(
    "no evidence hash",
  );
});
