// The visitor's own attack: they choose the lie, how long it lasts and how much they ask for.
import { series, units } from "./attack.ts";
import { type Answer, BORROW, BRING, type Round, THIEF, type World } from "./world.ts";

export interface Own {
  who: "first" | "second" | "both";
  /** So many times the true price. */ times: number;
  /** So many of the newest rounds are false. */ rounds: number;
  brings: number;
  asks: number;
}
/** What one request came to. `lost`: what the pool is short of, in dollars at the true price. Zero if the collateral covers the loan. */
export interface Came {
  answer: Answer;
  lost: number;
}
export const ROUNDS = 25;

/** Both tokens are really worth 1 dollar all the time. The lie is about what the thief brings. */
function request(w: World, a: Own, where: "lock" | "open"): Came {
  w.reset();
  const say = (lies: boolean): Round[] =>
      series(
        Array.from({ length: 40 }, (_, i) => (lies && i < a.rounds ? a.times : 1)),
        w.now - 20,
      ),
    loan = say(false);
  w.first = { collateral: say(a.who !== "second"), loan };
  w.second = { collateral: say(a.who !== "first"), loan };
  const brings = units(a.brings);
  w.mint("collateral", THIEF, brings);
  const answer = w.ask(where, THIEF, [
    [BRING, "collateral", brings],
    [BORROW, "loan", units(a.asks)],
  ]);
  // What really left the pool, not what was asked.
  return { answer, lost: answer.ok ? Math.max(0, Number(w.balance("loan", THIEF) - brings) / 1e7) : 0 };
}

export interface Verdict {
  lock: Came;
  open: Came;
  /** The same attack at the lock if the lie lasts 0, 1, 2 … rounds. */ each: Came[];
}
export const own = (w: World, a: Own): Verdict => ({
  lock: request(w, a, "lock"),
  open: request(w, a, "open"),
  each: Array.from({ length: ROUNDS + 1 }, (_, rounds) => request(w, { ...a, rounds }, "lock")),
});
