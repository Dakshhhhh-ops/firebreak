// The night of random calls is only worth its number if nothing missing, failed or counted twice gets into it.
import { expect, test } from "vitest";
import { addUp, countPart } from "../../../scripts/worst-price-night.ts";

const search = `seed 7: 200 cases, 3000 calls. By the door 40 lists with loans, 20 with withdrawals, 60 with fills, 240 refused. 60 fills at the pool. 500 lists only brought something and did the same without the door, 30 of them ended a liquidation
seed 7: after 60 calls that took something the debt was covered at the worst prices of the window, 40 were refused for that. Fills at a false price among them: 20 and 10
test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 108 filtered out; finished in 190.00s`;
const compared = `seed 8: 100 cases, 11000 calls, no difference
       250  door, submit: done, with request type 6
       151  door, submit: done, with request type 7
       365  pool, submit: done, with request type 6
seed 8, users at the door: 660 accepted, refused by reason [1, 2, 3, 4, 5, 6], not installed, over the ceiling, fill not alone [1, 2, 3]
seed 8, covered at the worst prices: 300
seed 8, not covered at the worst prices: 123
test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 108 filtered out; finished in 170.00s`;

test("both kinds of parts are read", () => {
  expect(countPart(search)).toEqual({
    cases: 200,
    calls: 3000,
    accepted: 0,
    paid_and_covered: 60,
    refused_by_the_rule: 40,
    auctions: 20,
    bad_debts: 0,
    systematic: 0,
    ok: true,
  });
  expect(countPart(compared)).toEqual({
    cases: 100,
    calls: 11000,
    accepted: 660,
    paid_and_covered: 300,
    refused_by_the_rule: 123,
    auctions: 250,
    bad_debts: 151,
    systematic: 0,
    ok: true,
  });
  expect(countPart(search.replace("ok. 1 passed", "FAILED. 0 passed")).ok).toBe(false);
  expect(countPart("").ok).toBe(false);
  expect(
    countPart(
      "59400 calls, and nobody in debt got anything. Refused\n59400 calls, and nobody in debt got anything. Refused\ntest result: ok. 12 passed; 0 failed",
    ),
  ).toMatchObject({ calls: 0, systematic: 118800, ok: true });
});

test("a missing job, a failure, other code and a seed used twice are named", () => {
  const job = (n: number, seeds: string[]) => ({
    job: n,
    what: "x",
    commit: "c",
    lock: "a",
    min_history: 9,
    seeds,
    cases: 1,
    calls: 10,
    accepted: 1,
    paid_and_covered: 1,
    refused_by_the_rule: 1,
    auctions: 1,
    bad_debts: 1,
    systematic: 0,
    failed: [] as string[],
  });
  const good = [job(1, ["1", "2"]), job(2, ["3"])];
  const both = {
    jobs: 2,
    seeds: 3,
    cases: 2,
    calls: 20,
    accepted: 2,
    paid_and_covered: 2,
    refused_by_the_rule: 2,
    auctions: 2,
    bad_debts: 2,
    systematic: 0,
    checked_by_the_rule: 4,
  };
  expect(addUp(good, 2)).toEqual({ total: { "min_history 9": both, all: both }, wrong: [] });
  expect(addUp([good[0], { ...good[1], min_history: 18 }], 2)).toMatchObject({
    total: { "min_history 9": { calls: 10, seeds: 2 }, "min_history 18": { calls: 10, seeds: 1 }, all: { calls: 20 } },
    wrong: [],
  });
  expect(addUp(good, 3).wrong).toHaveLength(2);
  expect(addUp([good[0], { ...good[1], failed: ["4"] }], 2).wrong).toEqual(["job 2 (x) failed with seed 4"]);
  expect(addUp([good[0], { ...good[1], lock: "b" }], 2).wrong).toHaveLength(1);
  expect(addUp([good[0], job(2, ["2"])], 2).wrong).toEqual(["seed 2 was used twice"]);
  expect(addUp([good[0], { ...good[1], calls: 0 }], 2).wrong).toHaveLength(1);
});
