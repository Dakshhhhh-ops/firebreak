import { execFileSync } from "node:child_process";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import moves from "../../../../eval/price-board/moves.json";
import { board, FRESH, one, twoFresh } from "./board";
import type { PriceAnswer } from "./price-answer";
import type { Token } from "./sources";

test("the headline on #/price is what the script computes from the saved rounds", () => {
  execFileSync("node", ["../../eval/price-board/moves.mjs", "--check"], { stdio: "pipe" });
  expect(moves.after).toMatchObject({ tokens: 44, moved: 28, xlm_moved: false });
}, 120000);

const a = (age: number, second: number | null) =>
  ({ age_seconds: age, second_source: second === null ? null : { age_seconds: second } }) as unknown as PriceAnswer;
test("two fresh means both companies at most ten minutes old", () => {
  expect(twoFresh(a(FRESH, FRESH))).toBe(true);
  expect(twoFresh(a(FRESH + 1, 0))).toBe(false);
  expect(twoFresh(a(0, FRESH + 1))).toBe(false);
  expect(twoFresh(a(0, null))).toBe(false);
  expect(twoFresh(null)).toBe(false);
});

const list: Token[] = ["A", "B", "C"].map((x) => ({ symbol: x, address: null, label: x }));
const reply = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Retry-After": "1" } });
test("each token goes through /api/price; a busy answer is waited out, no price is no price, a failure is unread", async () => {
  const asked: string[] = [];
  let busy = 1;
  const get = (async (url: string) => {
    asked.push(url);
    if (url.includes("=A&")) return busy-- > 0 ? reply(429) : reply(200, a(10, 10));
    if (url.includes("=B&")) return reply(404);
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  const rows: unknown[] = [];
  await board(
    list,
    (r) => rows.push(r),
    get,
    async () => {},
  );
  expect(asked.filter((u) => u.startsWith("/api/price?asset=A"))).toHaveLength(2);
  expect(rows).toEqual(
    expect.arrayContaining([
      { token: list[0], answer: a(10, 10) },
      { token: list[1], answer: null },
      { token: list[2], answer: null, error: "Failed to fetch" },
    ]),
  );
  expect((await one(list[0], (async () => reply(503)) as typeof fetch, async () => {})).error).toBe("HTTP 503");
});
test("when every read fails, the board says so and counts no token as lacking a second source", async () => {
  const { BoardStatus } = await import("../pages/Price");
  const rows = list.map((token) => ({ token, answer: null, error: "Failed to fetch" }));
  const h = renderToStaticMarkup(<BoardStatus total={3} rows={rows} failed={null} />);
  expect(h).toContain("couldn&#x27;t read any of the 3 tokens");
  expect(h).not.toContain("two companies");
  const some = renderToStaticMarkup(
    <BoardStatus total={3} rows={[...rows.slice(0, 2), { token: list[2], answer: a(1, 1) }]} failed={null} />,
  );
  expect(some).toContain("Of the 1 read, 1 has two companies");
  expect(some).toContain("2 couldn&#x27;t be read, and aren&#x27;t counted");
});
test("a read that never answers is labelled unread after the time limit, not counted, and the board goes on", async () => {
  const { within } = await import("./board");
  await expect(within(new Promise(() => {}), 10, "Read")).rejects.toThrow("Read: no answer within 0.01 s");
  const busy = (async () => reply(429)) as typeof fetch;
  let pauses = 0;
  expect(await one(list[0], busy, async () => void pauses++)).toEqual({
    token: list[0],
    answer: null,
    error: "HTTP 429, our endpoint was busy",
  });
  expect(pauses).toBe(1);
});
test("a failure answered as HTTP 200 with its real status is read by that status", async () => {
  const soft = (s: number) =>
    (async () => reply(200, { verdict: "cannot_judge", error: "x", http_status: s })) as typeof fetch;
  expect(await one(list[0], soft(404))).toEqual({ token: list[0], answer: null });
  expect((await one(list[0], soft(503), async () => {})).error).toBe("HTTP 503");
  expect((await one(list[0], (async () => new Response("<html>", { status: 200 })) as typeof fetch)).error).toBe(
    "The answer wasn't JSON",
  );
});
