import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import worstJson from "../generated/worst.json";
import { worstStory } from "../lib/door";
import { Limits } from "./Limits";

test("the lock's limits come before the emergency stop's, and the loss is the recorded one", () => {
  const loss = worstStory(worstJson)?.held, html = renderToStaticMarkup(<Limits />);
  const at = ["Limits of the lock", "Two price sources that keep lying together get through.", ...(loss ? [loss.tx.hash] : []), "A price pushed up slowly gets through.", "Limits of the emergency stop"].map((x) => html.indexOf(x));
  expect(at[0]).toBeGreaterThan(0);
  expect(at).toEqual([...at].sort((a, b) => a - b));
});
