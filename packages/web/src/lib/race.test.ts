import { expect, test } from "vitest";
// @ts-expect-error a build script without types
import { countRace } from "../../scripts/race-counts.mjs";

const tx = (ledger: number, ok = true) => ({ ledger, ok, closed_at: ledger * 5 });
const round = (winner: string, pilot = false, late = 0) => ({
  pilot,
  price: tx(10),
  results: {
    one: { winner, attacks: [tx(11, winner === "attacker")], triggers: [tx(11 + late)] },
    four: {
      winner: "firebreak",
      attacks: [tx(11, false)],
      triggers: [tx(11), tx(11, false), tx(11, false), tx(11, false)],
    },
  },
});
/** The pool's own check refuses the price of ledger 20 and accepts the one of ledger 32. */
const feb = (trigger: number | null, pilot = false) => ({
  pilot,
  first: tx(20),
  second: tx(32),
  trigger: trigger && tx(trigger),
  open: [tx(21, false), tx(32)],
  guarded: [tx(21, false), tx(32, trigger === null || trigger > 32)],
});

test("counts who won and leaves pilot rounds out", () => {
  const r = countRace({
    race: [round("attacker", true), round("attacker"), round("firebreak", false, 1), round("attacker")],
    february: [],
    void: [{ pilot: true }, { pilot: false }],
  });
  expect(r.setups).toEqual([
    { id: "one", rounds: 3, attacker_won: 2, triggers: 1, attacks: 1 },
    { id: "four", rounds: 3, attacker_won: 0, triggers: 4, attacks: 1 },
  ]);
  expect(r).toMatchObject({ sent: 21, sent_in_first_ledger: 20, void_rounds: 1, february: null });
});

test("shows February only with 20 counted rounds, and counts the rounds it lost", () => {
  const count = (february: unknown[]) => countRace({ race: [round("attacker")], february, void: [] }).february;
  const early = Array.from({ length: 18 }, () => feb(21));
  expect(count([...early, feb(22), feb(21, true)])).toBeNull();
  expect(count([...early, feb(22), feb(null), feb(21, true)])).toEqual({
    rounds: 20,
    paid_with_check_only: 20,
    paid_with_firebreak: 1,
    stopped_before_second: 19,
    lead_s: [50, 55],
  });
});

test("gives nothing without counted rounds", () => {
  expect(countRace(null)).toBeNull();
  expect(countRace({ race: [round("attacker", true)], february: [], void: [] })).toBeNull();
});
