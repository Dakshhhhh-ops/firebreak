import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import doorJson from "../generated/door.json";
import { asDoor } from "../lib/door";
import { usd } from "../lib/format";
import { Limits } from "./Limits";

test("the lock's limits come before the emergency stop's, and the loss is the recorded one", () => {
  const loss = asDoor(doorJson)!.run!.loss!, html = renderToStaticMarkup(<Limits />);
  const at = ["Limits of the lock", "Two wrong price sources at once get through.", usd(loss.usd), loss.tx.hash, "A price pushed up slowly gets through.", "Limits of the emergency stop"].map((x) => html.indexOf(x));
  expect(at[0]).toBeGreaterThan(0);
  expect(at).toEqual([...at].sort((a, b) => a - b));
});
