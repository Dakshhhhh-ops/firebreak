// The four false prices that a visitor can try on the copy. Each one is the same story at the pool as it is and at the pool with our lock.
import { type Came, type Codes, type Copy, RealCopy } from "./copy.ts";

export type Lie = "one" | "all" | "long" | "out";
/** How many times too high XLM looks. */
export const TIMES = 100;
/** What the thief leaves, in XLM, and asks for, in USDC. A made-up request, not the most that this pool would pay. */
export const BRINGS = 10_000,
  ASKS = 50_000;
/** An honest loan first, on the same security. Somebody with this debt is the one who takes security out later. */
export const HONEST = 500;
/** Of the security behind that debt, so much is taken out. */
export const TAKES = 9_900;
/** False prices in a row until the last request. Reflector shows the lock 21 prices, so with 21 false ones no true price is left. */
export const FALSE_ROUNDS: Record<Lie, number> = { one: 2, all: 2, long: 21, out: 2 };
export const MINUTES = 5;

export interface Side {
  honest: Came;
  /** At the first false price. */ early: Came;
  /** At the last one. */ late: Came;
  /** With the lock: the same request straight at the pool. */ around: Came | null;
}
export interface Story {
  lie: Lie;
  open: Side;
  lock: Side;
  price: number;
}

function side(codes: Codes, copy: Copy, lie: Lie, locked: boolean, make: () => RealCopy): Side {
  const w = make(),
    at = locked ? "lock" : "pool";
  // Whoever takes security out was in debt before anything went wrong. That request goes straight to the pool in both cases.
  if (locked) w.lockIn();
  w.next();
  const honest = w.borrow(at, lie === "out" ? "debtor" : "honest", BRINGS, HONEST);
  const ask = () => (lie === "out" ? w.takeOut("pool", "debtor", TAKES) : w.borrow(at, "thief", BRINGS, ASKS));
  const lies = () => w.next(TIMES, lie === "all" || lie === "long" ? TIMES : 1);
  lies();
  const early = ask();
  for (let n = 1; n < FALSE_ROUNDS[lie]; n++) lies();
  const late = ask();
  return { honest, early, late, around: locked && lie !== "out" ? w.borrow("pool", "stranger", BRINGS, ASKS) : null };
}
export const story = (codes: Codes, copy: Copy, lie: Lie, make = () => new RealCopy(codes, copy)): Story => ({
  lie,
  open: side(codes, copy, lie, false, make),
  lock: side(codes, copy, lie, true, make),
  price: Number(copy.prices.XLM) / 1e14,
});
