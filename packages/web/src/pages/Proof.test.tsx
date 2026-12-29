import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Proof } from "./Proof";

test("the list names every claim that the page explains below, and nothing counts as confirmed before it was checked", () => {
  const h = renderToStaticMarkup(<Proof />).replace(/<!-- -->/g, ""),
    [board, below] = h.split("</header>"),
    all = below.match(/<li><h3>/g)!.length;
  expect(board.match(/<li><button class="none">/g)).toHaveLength(all);
  expect(board).toContain(`Check all ${all} claims now`);
  expect(board).toContain("says which one: today&#x27;s, or the first.");
  expect(h).not.toMatch(/class="(badge )?pass|\d+ confirmed/);
});
