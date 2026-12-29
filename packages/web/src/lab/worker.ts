// Runs the contract files away from the page, so that the page stays usable. run.ts gives the orders.
import { attempt } from "./attack.ts";
import { check, CHECKS } from "./checks.ts";
import { own, type Own } from "./own.ts";
import { add, type Tally } from "./tally.ts";
import { SETTINGS } from "./settings.ts";
import { type Codes, World } from "./world.ts";

export type Order =
  | { codes: Codes }
  | { seed: number; from: number; to: number }
  | { own: Own }
  | { check: { seed: number; from: number; to: number } };
let w: World;
const page = self as unknown as { onmessage: (e: MessageEvent<Order>) => void; postMessage: (x: unknown) => void };
page.onmessage = ({ data }) => {
  if ("codes" in data) {
    w = new World(data.codes, SETTINGS);
    page.postMessage("ready");
  } else if ("check" in data) {
    const { seed, from, to } = data.check;
    let found = null;
    for (let n = from; n < to && !found; n++) {
      const { check: i, wrong } = check(w, SETTINGS, seed, n);
      if (wrong) found = { n, test: CHECKS[i].name, said: wrong };
    }
    page.postMessage(found);
  } else if ("own" in data) page.postMessage(own(w, data.own));
  else {
    const t: Tally = {};
    for (let n = data.from; n < data.to; n++) add(t, attempt(w, data.seed, n), n);
    page.postMessage(t);
  }
};
