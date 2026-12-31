import { expect, test } from "vitest";
import { render } from "../../test/text";
import resultsJson from "../generated/results.json";
import thresholdsJson from "../generated/thresholds.json";
import type { Results, Thresholds } from "../lib/data";
import { int } from "../lib/format";
import { Evidence } from "./Evidence";

const results = resultsJson as unknown as Results | null,
  thresholds = thresholdsJson as unknown as Thresholds | null;

test("the evidence page says first what the test can't rule out, in the thresholds file's own words", () => {
  const { text } = render(<Evidence arg="" />);
  expect(text).toContain("Where the rule works, and where it fails");
  if (thresholds)
    expect(text).toContain(
      `What this can't rule out. From the thresholds file, written before the test: ${thresholds.known_bias}`,
    );
});

test.skipIf(!results)("the false alarms are counted from results.json, and the known attack was refused", () => {
  const r = results!,
    { html, text } = render(<Evidence arg="" />);
  expect(text).toContain(`${int(r.holdout.rounds)} price updates`);
  expect(text).toContain(
    `${r.other_assets.freezes_without_known_incident} false alarms on the ${r.other_assets.assets} other assets`,
  );
  expect(text).toContain(`Known attack (${r.freezes.filter((f) => f.known_incident).length})`);
  expect(text).toMatch(/USTRY \(the attack\) 22 Feb 2026, 00:15 106\.74 1\.0574 [\d,]+% 36 minutes Refused it/);
  // #/evidence/prepared jumps to the race against a prepared attacker.
  expect(html).toContain('id="prepared"');
});
