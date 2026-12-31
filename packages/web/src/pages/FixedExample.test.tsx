import { expect, test } from "vitest";
import { render } from "../../test/text";
import { fixed, FixedV21 } from "./FixedExample";

test.skipIf(!fixed)("the FixedV2.1 example recommends Shadow only, and says it is not endorsed and not blind", () => {
  const { text } = render(<FixedV21 e={fixed!} />);
  expect(text).toContain("FixedV2.1: watch it in Shadow only");
  expect(text).toContain(
    "Example, not endorsed by the pool's owners. Made after seeing the holdout, so it is not blind.",
  );
  expect(text).toContain("We recommend Shadow only for this pool.");
  expect(text).toContain("This only reads. The pool is not connected to Firebreak.");
});
