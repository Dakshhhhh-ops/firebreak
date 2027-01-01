import { expect, test } from "vitest";
import { render } from "../../test/text";
import { jumps } from "../../../census/src/lock";
import type { PriceSource } from "../../../census/src/prices";
import censusJson from "../generated/census.json";
import type { Census } from "../lib/data";
import { OWNER_RECORD } from "../lib/owner-record";
import { Alerts, Level, OwnerCalls, PriceNow, StopFacts } from "./PoolFacts";

const pool = (censusJson as unknown as Census | null)?.pools.find((p) => p.name === "FixedV2.1");
/** A feed for each priced reserve that says what the pool gets, and no second source. */
const feeds = (): PriceSource[] =>
  pool!.reserves
    .filter((r) => r.price !== null)
    .map((r) => ({
      asset: r.asset,
      kind: "feed",
      feed: "C",
      feed_asset: null,
      max_dev_pct: 20,
      rounds: 20,
      newest_ts: 0,
      price: r.price,
      second: null,
    }));

test.skipIf(!pool)("the price table has one row per fed asset, and says None where no second source answered", () => {
  const { html, text } = render(<PriceNow row={pool!} prices={feeds()} />);
  expect(text).toContain("The price it gets right now");
  expect(html.match(/<tr>/g)).toHaveLength(feeds().length + 1);
  expect(text.match(/ None /g)).toHaveLength(feeds().length);
  expect(render(<PriceNow row={pool!} prices={[]} />).html).toBe("");
});

test.skipIf(!pool)("what can be changed is only told for a pool whose price source is known to be fixed", () => {
  expect(
    render(<StopFacts row={pool!} locks={{ oracle_fixed: false, adapter_add_only: false }} jumps={[]} />).html,
  ).toBe("");
  const { text } = render(
    <StopFacts
      row={pool!}
      locks={{ oracle_fixed: true, adapter_add_only: true }}
      jumps={jumps(pool!.reserves, feeds())}
    />,
  );
  expect(text).toContain("The price source is fixed.");
  expect(text).toContain("The contract in between is fixed too.");
});

test("the owners' status calls are listed from the ledger record, each with its transaction", () => {
  const { html, text } = render(<OwnerCalls />);
  expect(text).toContain(`Read on the public ledger on ${OWNER_RECORD.read_on}.`);
  for (const c of OWNER_RECORD.calls) expect(html).toContain(c.hash);
  expect(text).toContain("We don't know why anyone made these calls.");
});

test("level 4 is told as the stricter stop, with what it costs; level 2 only as the owners' option", () => {
  expect(render(<Level level={2} />).text).toContain(
    "The policy file for this pool uses level 2. Level 4 is the stricter choice",
  );
  expect(render(<Level level={4} />).text).toContain(
    "The policy file for this pool uses level 4. Level 4 costs something",
  );
  const alerts = render(<Alerts />).text;
  expect(alerts).toContain("It only warns you. It moves no money and stops nothing");
});
