import { expect, test } from "vitest";
import { render } from "../../test/text";
import { Breaker } from "./Breaker";
import { Dial } from "./Dial";

test("the dial shows its shutters only when the lock is there, and the answer as its class", () => {
  const shut = render(<Dial lock told="refused" />).html,
    open = render(<Dial lock={false} told="paid" />).html;
  expect(shut).toContain('class="dial refused"');
  expect(shut).toContain('class="leaf left"');
  expect(open).toContain('class="dial paid"');
  expect(open).not.toContain('class="leaf');
  // Decoration only: screen readers skip it.
  expect(shut).toContain('aria-hidden="true"');
});

test("the breaker's relay closes when it is engaged", () => {
  expect(render(<Breaker engaged />).html).toContain('class="relay closed"');
  expect(render(<Breaker engaged={false} />).html).not.toContain("relay closed");
});
