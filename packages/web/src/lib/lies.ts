// Every kind of lie on the page "What gets through", and what each lock did with it. The numbers are in generated/getsthrough.json.
import json from "../generated/getsthrough.json";

/** One kind of lie in the big count: how many were simulated, and how many of them each lock stopped. */
export interface Simulated {
  kind: string;
  honest: boolean;
  all: number;
  old_stopped: number;
  new_stopped: number;
}
export const facts = json as Omit<typeof json, "simulated"> & { simulated: Simulated[] | null };

/** `some`: refused in our own test, but the big count found moments at which it paid. */
export type Answer = "paid" | "some" | "refused" | "not run";
/** `kinds`: the names of the same lie in eval/big-tests/methods.json. */
export interface Lie {
  id: string;
  none: Answer;
  old: Answer;
  new: Answer;
  kinds: string[];
}

/** What our own runs showed. A pool without a lock takes the price it gets, so "not run" there means that we saw no need. */
export const TRIED: Lie[] = [
  {
    id: "all-long",
    none: "paid",
    old: "paid",
    new: "paid",
    kinds: ["A and B lie, 20 rounds", "all lie, 20 rounds", "all lie, 21 rounds"],
  },
  {
    id: "all-climb",
    none: "not run",
    old: "paid",
    new: "paid",
    kinds: ["all climb, 1% a round, 60 rounds", "all climb, 5% a round, 20 rounds"],
  },
  {
    id: "silent",
    none: "not run",
    old: "not run",
    new: "paid",
    kinds: [
      "all silent for 10 rounds, then lie for 10",
      "all silent for 20 rounds, then lie for 1",
      "all silent for 256 rounds, then lie for 10",
      "all silent for 256 rounds, then lie for 19",
    ],
  },
  { id: "new-feed", none: "not run", old: "not run", new: "paid", kinds: [] },
  { id: "own-past", none: "not run", old: "not run", new: "paid", kinds: [] },
  { id: "take-out", none: "paid", old: "paid", new: "paid", kinds: [] },
  { id: "small", none: "not run", old: "paid", new: "paid", kinds: [] },
  { id: "still", none: "not run", old: "paid", new: "paid", kinds: ["all stand still, new time stamps, 60 rounds"] },
  {
    id: "all-short",
    none: "paid",
    old: "paid",
    new: "refused",
    kinds: ["A and B lie, 1 round", "all lie, 1 round", "all lie, 10 rounds", "all lie, 19 rounds"],
  },
  { id: "one-short", none: "paid", old: "refused", new: "refused", kinds: ["A alone lies, 1 round"] },
  { id: "one-long", none: "not run", old: "refused", new: "refused", kinds: ["A alone lies, 20 rounds"] },
  { id: "one-climb", none: "paid", old: "refused", new: "not run", kinds: ["A alone climbs, 1% a round, 60 rounds"] },
  {
    id: "missing",
    none: "not run",
    old: "refused",
    new: "refused",
    kinds: ["all stop, their last price is 20 minutes old"],
  },
];

/** Our own run, corrected by the count: it can turn a win into a loss, never a loss into a win. */
export function answer(own: Answer, paid: number, all: number): Answer {
  if (own === "paid" || !all) return own;
  if (own === "refused") return paid ? "some" : own;
  return paid === all ? "paid" : paid ? "some" : "refused";
}

const PLACE: Answer[] = ["paid", "some", "not run", "refused"];
export interface Shown extends Lie {
  counts: Simulated[];
}
/** The rows as the page shows them: where the new lock pays the thief comes first. */
export function rows(simulated: Simulated[] | null): Shown[] {
  return TRIED.map((lie) => {
    const counts = simulated?.filter((s) => lie.kinds.includes(s.kind)) ?? [],
      sum = (of: (s: Simulated) => number) => counts.reduce((n, s) => n + of(s), 0);
    const all = sum((s) => s.all),
      none = lie.none === "paid" || all === 0 ? lie.none : "paid";
    return {
      ...lie,
      counts,
      none,
      old: answer(
        lie.old,
        sum((s) => s.all - s.old_stopped),
        all,
      ),
      new: answer(
        lie.new,
        sum((s) => s.all - s.new_stopped),
        all,
      ),
    };
  }).sort((a, b) => PLACE.indexOf(a.new) - PLACE.indexOf(b.new));
}
