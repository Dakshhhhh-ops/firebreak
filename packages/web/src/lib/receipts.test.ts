import { expect, test } from "vitest";
import { callsOf, compare, digest, type Receipt, readLog } from "./receipts";

const row = (hash: string, ledger: number, successful = true) => ({
  hash,
  ledger,
  successful,
  envelope_xdr: `signed ${hash}`,
  result_xdr: "result",
});
const mine = async (r: ReturnType<typeof row>, source = "A"): Promise<Receipt> => ({
  hash: r.hash,
  source,
  ledger: r.ledger,
  ok: r.successful,
  digest: await digest(r.envelope_xdr, r.result_xdr),
});
/** A server with these transactions, two on a page. */
const server = (rows: ReturnType<typeof row>[], asked: string[] = []) =>
  (async (url: string) => {
    asked.push(url);
    const from = BigInt(new URL(url).searchParams.get("cursor")!) / 2n ** 32n;
    return Response.json({ _embedded: { records: rows.filter((r) => BigInt(r.ledger) > from).slice(0, 2) } });
  }) as unknown as typeof fetch;
const quick = (get: typeof fetch) => ({ get, wait: 0 });

test("everything as recorded, several on one page", async () => {
  const rows = [row("a", 5), row("b", 6, false), row("c", 9)],
    asked: string[] = [];
  const c = await compare(await Promise.all(rows.map((r) => mine(r))), () => {}, quick(server(rows, asked)));
  expect(c).toMatchObject({ asked: 3, same: 3, different: [], unreachable: 0, requests: 2 });
  expect(asked[0]).toContain("/accounts/A/transactions?include_failed=true&order=asc");
});

test("another result, the opposite outcome, another ledger and a missing transaction all fail", async () => {
  const rows = [row("a", 5), row("b", 6), row("c", 7)],
    list = await Promise.all(rows.map((r) => mine(r)));
  list[0].digest = "0".repeat(16);
  list[1].ok = false;
  list[2].ledger = 6;
  list.push(await mine(row("d", 8)));
  const c = await compare(list, () => {}, quick(server(rows)));
  expect([c.same, c.unreachable]).toEqual([0, 0]);
  expect(Object.fromEntries(c.different.map((d) => [d.hash, d.why]))).toMatchObject({
    a: expect.stringContaining("content"),
    b: expect.stringContaining("opposite"),
    c: expect.stringContaining("another ledger"),
    d: expect.stringContaining("doesn't have it"),
  });
});

test("a server that is down or has been wiped is not a pass and not a failure", async () => {
  const list = [await mine(row("a", 5)), await mine(row("b", 6), "B")];
  for (const get of [
    async () => new Response("", { status: 404 }),
    async () => new Response("", { status: 503 }),
    async () => {
      throw new Error("offline");
    },
  ])
    expect(await compare(list, () => {}, quick(get as unknown as typeof fetch))).toMatchObject({
      asked: 2,
      same: 0,
      different: [],
      unreachable: 2,
      why: expect.any(String),
    });
});

test("a stopped comparison counts only what it has seen", async () => {
  const halt = new AbortController(),
    list = await Promise.all([1, 2, 3, 4, 5].map((n) => mine(row(String(n), n), `account ${n}`)));
  const c = await compare(list, () => halt.abort(), { ...quick(server([])), signal: halt.signal });
  expect(c.asked).toBeLessThan(5);
});

test("a log: the newest rounds first, and which calls worked on the network", async () => {
  const line = (n: number) =>
    JSON.stringify({
      type: "round",
      ledgers: [n, n + 3],
      attacks: [{ wallet: "A", tx: `${n}a`, answer: "contract #8" }],
      honest: [
        { wallet: "B", tx: `${n}b`, answer: "Done" },
        { wallet: "C", tx: `${n}c`, answer: "Refused: Abnormal" },
        { wallet: "D", tx: null, answer: "not landed" },
      ],
    });
  expect(callsOf(line(7)).map((c) => [c.hash, c.ledger, c.ok])).toEqual([
    ["7a", 7, false],
    ["7b", 7, true],
    ["7c", 7, true],
  ]);
  const get = (async (url: string) =>
    url.includes("api.github")
      ? Response.json({ tree: [{ path: "logs/x-1.jsonl" }, { path: "logs/x-2.jsonl" }, { path: "summary.json" }] })
      : new Response(
          url.endsWith("x-2.jsonl") ? `${line(8)}\n${line(9)}\n{"half` : `${line(7)}\n`,
        )) as unknown as typeof fetch;
  const four = await readLog("worst-price-log", 4, get);
  expect([four.rounds, four.calls.map((c) => c.hash)]).toEqual([2, ["9a", "9b", "9c", "8a", "8b", "8c"]]);
  expect((await readLog("worst-price-log", 99, get)).rounds).toBe(3);
});
