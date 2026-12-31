import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { check } from "../../../cli/src/check";
import { type Recording, replayTransport } from "../../../census/src/transport";
import { TESTNET, answer as verdictApi } from "../api/verdict";
import { readPool } from "../lib/live-now";
import { CheckAnyPoolPanel, poolOf } from "./LiveNow";

vi.spyOn(console, "error").mockImplementation(() => {});
// Mainnet's real answers, read on 30 Dec 2026, for every pool the dry run (scripts/mainnet-dryrun.ts --all) asked about,
// and testnet's for Blend's own testnet pool.
const { rec, time } = JSON.parse(
  readFileSync(new URL("../../test/check-pool-recorded.json", import.meta.url), "utf8"),
) as { rec: Recording; time: number };
const clock = () => time;
// The same choice as pools([], true) in scripts/mainnet-dryrun.ts: lends today, or holds deposits.
const fit = JSON.parse(
  readFileSync(new URL("../../../census/demand/demand-2026-12-28.fit.json", import.meta.url), "utf8"),
) as { pools: { id: string; lends: boolean; supplied_usd: number }[] };
const ids = fit.pools.filter((p) => p.lends || p.supplied_usd > 0).map((p) => p.id);
const plain = (h: string) =>
  h
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ");
// The ledger the dry run's pools were read at.
const LEDGER = 66262684;

test("for every pool of the dry run, each asset's word is the word of `npx firebreak-check <pool>`, at one ledger", async () => {
  expect(ids).toHaveLength(14);
  for (const id of ids) {
    const a = await readPool(id, "mainnet", replayTransport(rec), clock);
    // The site's endpoint and the browser's read are the same answer.
    expect(a).toEqual(await verdictApi("GET", `/?pool=${id}`, { transport: replayTransport(rec), clock }));
    const got = poolOf(a),
      cli = await check(id, { transport: replayTransport(rec), clock });
    expect(got.kind).toBe("done");
    expect(cli.kind).toBe("pool");
    if (got.kind !== "done" || cli.kind !== "pool" || !("ledger" in cli.answer)) continue;
    expect(got.ledger).toBe(LEDGER);
    expect(cli.answer.ledger).toBe(LEDGER);
    const html = renderToStaticMarkup(<CheckAnyPoolPanel got={got} />),
      rows = [...html.matchAll(/<tr><td class="lead">(.*?)<\/td>(.*?)<\/tr>/g)].map(([, s, rest]) => [s, plain(rest)]),
      lines = cli.line.split("\n").slice(1, -1);
    expect(rows).toHaveLength(lines.length);
    for (const [i, [symbol, said]] of rows.entries()) {
      const line = lines[i];
      expect(line.startsWith(`  ${symbol}: `)).toBe(true);
      expect(said.includes("not checked")).toBe(line.includes(": not checked."));
      expect(said.includes("lets it through")).toBe(line.includes(": passes."));
      expect(said.includes("refuses")).toBe(line.includes(": refused,"));
      expect(said).toContain(String(LEDGER));
    }
    const text = plain(html);
    // Nothing about who runs the pool or what sits in it.
    expect(text).not.toMatch(/admin|signer|owner|\$|weak|install|takeable|at risk/i);
    expect(text).not.toContain(id);
  }
});

test("Blend's own testnet pool is checked on testnet, and only there", async () => {
  const a = await readPool(TESTNET.pool, "testnet", replayTransport(rec), clock),
    got = poolOf(a, "testnet");
  expect(got.kind).toBe("done");
  if (got.kind !== "done") return;
  expect(got.ledger).toBe(6516298);
  // Its oracle is Blend's mock, no feed we know, so the lock can't judge its prices: it says so instead of guessing.
  expect(got.assets.map((x) => `${x.symbol} ${x.reason}`)).toEqual([
    "XLM source_unknown",
    "wETH source_unknown",
    "wBTC source_unknown",
    "USDC source_unknown",
  ]);
  const text = plain(renderToStaticMarkup(<CheckAnyPoolPanel got={got} />));
  expect(text).toContain("On testnet data, read-only");
  expect(text.match(/refuses: it can't judge this price/g)).toHaveLength(4);
  // A mainnet pool asked on testnet, and testnet's XLM token, aren't testnet pools.
  for (const id of [ids[0], "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC"])
    expect(poolOf(await readPool(id, "testnet", replayTransport(rec), clock))).toMatchObject({
      kind: "error",
      message: expect.stringMatching(/isn't a Blend pool on the network you picked/),
    });
});

test("bad input, a contract that isn't a Blend pool, and a network that can't be read each get a clear message", async () => {
  const say = async (id: string, t = replayTransport(rec)) => {
    const got = poolOf(await readPool(id, "mainnet", t, clock));
    return got.kind === "error" ? got.message : "";
  };
  expect(await say("hello")).toMatch(/^That isn't a contract ID/);
  expect(await say(`G${"A".repeat(55)}`)).toMatch(/^That isn't a contract ID/);
  // A real contract that is no pool: a token that the recorded pools lend; and an address where no contract lives.
  const body = (await verdictApi("GET", `/?pool=${ids[0]}`, { transport: replayTransport(rec), clock })).body as {
    assets: { asset: string }[];
  };
  const token = body.assets[0].asset;
  expect(await say(token)).toMatch(/isn't a Blend pool/);
  expect(await say("CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4")).toMatch(/isn't a Blend pool/);
  const down = { getJson: () => Promise.reject(new Error("down")), rpc: () => Promise.reject(new Error("down")) };
  expect(await say(ids[0], down)).toMatch(/^The network could not be read, so nothing was judged/);
  const page = plain(renderToStaticMarkup(<CheckAnyPoolPanel got={{ kind: "error", message: "x" }} />));
  expect(page).toContain("On real mainnet data, read-only");
  expect(page).toContain("npx firebreak-check <pool ID>");
  expect(page).not.toMatch(/\bon mainnet\b/i);
});
