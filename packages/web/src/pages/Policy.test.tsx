import { expect, test } from "vitest";
import { render } from "../../test/text";
import thresholdsJson from "../generated/thresholds.json";
import type { Thresholds } from "../lib/data";
import { Policy } from "./Policy";

const th = thresholdsJson as unknown as Thresholds | null;

test.skipIf(!th)(
  "the builder opens on USTRY with our own thresholds, and the file to take away holds exactly them",
  () => {
    const p = th!.policy,
      { html, text } = render(<Policy />);
    expect(text).toContain("See what a policy would have done before you give it any power");
    expect(html).toContain('<option value="USTRY" selected="">');
    expect(text).toContain("These are our thresholds");
    // The reset button is off while nothing was changed.
    expect(html).toMatch(/<button type="button" disabled="">/);
    for (const [k, v] of Object.entries({
      records: p.records,
      max_dev_bps: p.max_dev_bps,
      min_hold_ledgers: p.min_hold_ledgers,
    }))
      expect(text).toContain(`"${k}": ${v}`);
    expect(text).toContain("A new policy always starts in Shadow.");
    // The price history is fetched in an effect, so on the server the page is still loading it.
    expect(text).toContain("Loading price history…");
  },
);
