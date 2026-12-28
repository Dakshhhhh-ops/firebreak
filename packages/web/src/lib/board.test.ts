import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";
import moves from "../../../../eval/price-board/moves.json";
import { board, FRESH, twoFresh } from "./board";
import type { Checked, Sources, Token } from "./sources";

test("the headline on #/price is what the script computes from the saved rounds", () => {
  execFileSync("node", ["../../eval/price-board/moves.mjs", "--check"], { stdio: "pipe" });
  expect(moves.after).toMatchObject({ tokens: 44, moved: 28, xlm_moved: false });
}, 120000);

const c = (age: number, second: number | null) =>
  ({ judged: { age_seconds: age }, second: second === null ? null : { age_seconds: second } }) as unknown as Checked;
test("two fresh means both companies at most ten minutes old", () => {
  expect(twoFresh(c(FRESH, FRESH))).toBe(true);
  expect(twoFresh(c(FRESH + 1, 0))).toBe(false);
  expect(twoFresh(c(0, FRESH + 1))).toBe(false);
  expect(twoFresh(c(0, null))).toBe(false);
  expect(twoFresh(null)).toBe(false);
});
test("a token whose read fails is reported as unread, the others still come", async () => {
  const list: Token[] = ["A", "B"].map((x) => ({ symbol: x, address: null, label: x }));
  const s = {
    token: async (k: string) => list.find((t) => t.symbol === k)!,
    check: async (t: Token) => {
      if (t.symbol === "A") throw new Error("HTTP 503");
      return "no feed";
    },
  } as unknown as Sources;
  const got: unknown[] = [];
  expect(await board(s, (r) => got.push(r), list)).toBe(2);
  expect(got).toEqual(
    expect.arrayContaining([expect.objectContaining({ error: "HTTP 503" }), { token: list[1], checked: null }]),
  );
});
