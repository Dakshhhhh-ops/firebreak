// The questions that same-js.ts asks our JavaScript, and for each file one mistake that they have to notice.
import type { dice } from "./same-js.ts";

type Dice = ReturnType<typeof dice>;
interface Probe {
  control: readonly [string, string];
  questions(d: Dice, n: number): Iterable<any>;
  ask(m: any, question: any): unknown;
}

const NOW = 100_000;
/** Prices next to each other, so that ties and every limit come up often, and a few odd ones. */
const price = (d: Dice) =>
  d.next() < 0.85
    ? BigInt(980 + d.upTo(40))
    : d.pick([0n, -1n, 1n, 2n, 1000n, 2n ** 32n, 42_949_673n, 429_496_730_495n, 10n ** 30n]);

export const PROBES: Record<string, Probe> = {
  "packages/web/src/lib/decide.ts": {
    control: ["r.ts < last && r.ts >= oldest", "r.ts <= last && r.ts >= oldest"],
    *questions(d, n) {
      for (let i = 0; i < n; i++) {
        let ts = NOW + d.pick([0, 0, 0, 59, 60, 61, -599, -600, -601]);
        const rounds = Array.from({ length: d.upTo(24) }, () => {
          const r = { price: price(d), ts };
          ts -= d.pick([300, 300, 300, 300, 299, 301, 0, -300, 900]);
          return r;
        });
        const refs = Array.from({ length: d.upTo(7) }, () => ({
          price: price(d),
          ts: NOW + d.pick([0, 0, 60, 61, -600, -601]),
          max_age: 600,
        }));
        const cfg = {
          records: d.pick([1, 2, 3, 5, 18, 19, 20, 25]),
          min_history: d.upTo(5),
          max_dev_bps: d.upTo(300),
          max_age: 600,
          resolution: 300,
          ref_max_dev_bps: d.upTo(300),
          require_ref: d.next() < 0.3,
        };
        yield { asked: [NOW, rounds, refs, cfg], amount: [price(d), d.upTo(20), d.upTo(20)] };
      }
    },
    ask: (m, q) => [m.decide(...q.asked), m.rescale(...q.amount)],
  },
};
