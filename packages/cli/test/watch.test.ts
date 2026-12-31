// The lender alarm on recorded mainnet rounds, so it runs offline: a normal round, then one with a jumped XLM price.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { checkAccount, positionKey } from "../../census/src/account";
import { MAINNET_RPC_BACKUP } from "../../census/src/chain";
import { type Recording, replayTransport, type Transport } from "../../census/src/transport";
import { alertOf, isAlert, readSupply, supplyLine } from "../src/alarm";
import { run } from "../src/main";
import { jumped } from "./recorded";

const recorded = (f: string) => JSON.parse(readFileSync(new URL(`../../web/test/${f}`, import.meta.url), "utf8"));
const pool = recorded("verdict-recorded.json") as Recording;
const account = recorded("account-recorded.json") as Recording;
const closed = Number(
  (Object.entries(pool).find(([k]) => k.includes("getHealth"))![1] as { latestLedgerCloseTime: string })
    .latestLedgerCloseTime,
);
const FIXED = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";
// A public vault that lends to FixedV2.1 (packages/web/src/lib/holders.ts), in the account recording.
const LENDER = "CCSPXH3TNN72F5V6N44XT3BMGH6ZO7REUEJOFLFH6AGES2HGCGESW7YF";

/** The account recording, answering a question for one position as the whole recorded question answered it. */
const accountT = (): Transport => {
  const base = replayTransport(account);
  const asked = Object.entries(account).find(([k]) => k.includes(positionKey(FIXED, LENDER)))![1] as {
    entries: { key: string; xdr: string }[];
    latestLedger: number;
  };
  return {
    ...base,
    rpc: async (url, method, params) => {
      const keys = (params as { keys?: string[] }).keys;
      if (method === "getLedgerEntries" && keys?.length === 1 && keys[0].length > 100)
        return { ...asked, entries: asked.entries.filter((e) => e.key === keys[0]) };
      return base.rpc(url, method, params);
    },
  };
};

/** Readings in turn: each sleep moves to the next one. Supply questions go to the account recording. */
function rounds(list: ("ok" | "jumped")[]) {
  let i = 0;
  const sup = accountT();
  const transport: Transport = {
    getJson: (url) => (list[i] === "ok" ? replayTransport(pool) : jumped()).getJson(url),
    rpc: async (url, method, params) => {
      const now = list[i] === "ok" ? replayTransport(pool) : jumped();
      return now.rpc(url, method, params).catch(() => sup.rpc(url, method, params));
    },
  };
  const posted: { url: string; body: any }[] = [];
  return {
    posted,
    o: {
      transport,
      clock: () => closed + 5,
      sleep: async () => void i++,
      post: async (url: string, body: unknown) => (posted.push({ url, body }), { ok: true, status: 200 }),
      rounds: list.length,
    },
  };
}

test("one alert when the rule starts to refuse, none while it goes on, and again after it cleared", async () => {
  const { o, posted } = rounds(["ok", "jumped", "jumped", "ok", "jumped"]);
  const out: string[] = [];
  const code = await run(["watch", "FixedV2.1", "--webhook", "https://example.com/mine"], (l) => out.push(l), o);
  const text = out.join("\n");
  expect(code).toBe(0);
  expect(out[0]).toBe(`Watching FixedV2.1 (${FIXED}). Each line is one price round.`);
  expect(out[1]).toMatch(/^round of .* IST, \d+ s old, ledger \d+: the rule would let every price through\.$/);
  expect(text.match(/^ALERT /gm)).toHaveLength(2);
  expect(text).toContain("the lock's rule would refuse XLM (7302 Abnormal");
  expect(posted).toHaveLength(2);
  expect(posted[0].url).toBe("https://example.com/mine");
  expect(posted[0].body).toMatchObject({ pool: FIXED, name: "FixedV2.1", refused: [{ symbol: "XLM", code: 7302 }] });
  expect(posted[0].body).not.toHaveProperty("supplied_usd");
  // It warns only. No advice, no amounts at risk.
  expect(text).not.toMatch(/withdraw|could borrow|at risk|protect/i);
});

test("no webhook given: nothing is sent", async () => {
  const { o, posted } = rounds(["ok", "jumped"]);
  await run(["watch", "FixedV2.1"], () => {}, o);
  expect(posted).toHaveLength(0);
});

test("--address: the address's own supply in the pool, in tokens and dollars, read as the account check reads it", async () => {
  const s = await readSupply(accountT(), FIXED, LENDER);
  const a = await checkAccount(replayTransport(account), MAINNET_RPC_BACKUP, LENDER);
  const lent = a.found.find((p) => p.id === FIXED)!.holdings.filter((h) => h.lent > 0);
  expect(s.tokens.map((x) => x.amount)).toEqual(lent.map((h) => h.lent));
  expect(s.usd).toBeCloseTo(
    lent.reduce((n, h) => n + h.lent * h.price!, 0),
    6,
  );
  expect(s.usd).toBeGreaterThan(0);

  const { o, posted } = rounds(["ok", "jumped"]);
  const out: string[] = [];
  await run(["watch", FIXED, "--address", LENDER, "--webhook", "http://localhost:9/x"], (l) => out.push(l), o);
  expect(out.filter((l) => l.includes(`${LENDER} has supplied `))).toHaveLength(2);
  expect(posted[0].body.address).toBe(LENDER);
  expect(posted[0].body.supplied_usd).toBe(Math.round(s.usd * 100) / 100);
});

test("--once --json: one object, for a scheduled job", async () => {
  const { o } = rounds(["jumped"]);
  const out: string[] = [];
  await run(["watch", "FixedV2.1", "--once", "--json"], (l) => out.push(l), { ...o, rounds: 9 });
  expect(out).toHaveLength(1);
  expect(JSON.parse(out[0])).toMatchObject({ pool: FIXED, alert: true, refused: [{ symbol: "XLM", code: 7302 }] });
});

test("wrong commands end with 2 and say why", async () => {
  for (const [args, says] of [
    [["watch"], "Name one pool."],
    [["watch", "FixedV2.1", "--address", "nope"], "--address must be"],
    [["watch", "FixedV2.1", "--webhook", "ftp://x"], "--webhook must be"],
    [["watch", "FixedV2.1", "--every", "1"], "--every must be"],
  ] as const) {
    const out: string[] = [];
    expect(await run([...args], (l) => out.push(l), {})).toBe(2);
    expect(out[0]).toContain(says);
  }
});

test("isAlert and alertOf on one reading", async () => {
  const { o } = rounds(["jumped"]);
  const out: string[] = [];
  await run(["watch", "FixedV2.1", "--once", "--json"], (l) => out.push(l), o);
  const r = JSON.parse(out[0]);
  expect(isAlert(null, r)).toBe(true);
  expect(isAlert(r, r)).toBe(false);
  expect(isAlert(r, { ...r, refused: [] })).toBe(false);
  expect(alertOf(r, null).text).toMatch(/A warning only: nothing was stopped/);
});

test("an asset is not a pool: watch says so and ends with 2", async () => {
  const prices = recorded("price-recorded.json") as { rec: Recording; time: number };
  const out: string[] = [];
  const o = { transport: replayTransport(prices.rec), clock: () => prices.time, sleep: async () => {} };
  expect(await run(["watch", "XLM"], (l) => out.push(l), o)).toBe(2);
  expect(out).toEqual(["XLM: not a Blend pool the rule can read."]);
});

test("supplyLine: nothing, one token, several tokens, and a token with no price", () => {
  const at = { address: LENDER, ledger: 7 };
  expect(supplyLine({ ...at, tokens: [], usd: 0 })).toBe(`${LENDER} has supplied nothing to this pool (ledger 7).`);
  expect(supplyLine({ ...at, tokens: [{ symbol: "USDC", amount: 1234.5, usd: 1234.5 }], usd: 1234.5 })).toBe(
    `${LENDER} has supplied 1,234.5 USDC here, worth $1,234.50 at the pool's own price (ledger 7).`,
  );
  const two = [
    { symbol: "USDC", amount: 10, usd: 10 },
    { symbol: "XYZ", amount: 3, usd: null },
  ];
  expect(supplyLine({ ...at, tokens: two, usd: 10 })).toBe(
    `${LENDER} has supplied 10 USDC ($10.00), 3 XYZ (no price now) here, $10.00 in all at the pool's own prices (ledger 7).`,
  );
});
