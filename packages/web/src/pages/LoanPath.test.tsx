import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import worstJson from "../generated/worst.json";
import { LoanPath, loans } from "./LoanPath";

const plain = (at: number) =>
  renderToStaticMarkup(<LoanPath start={at} />)
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

test.skipIf(!worstJson)(
  "each recorded loan stops where its record says, and the one that beats the lock is among them",
  () => {
    const all = loans();
    expect(all.map((l) => [l.name, l.lock, l.inside.end, l.step.answer, l.step.usd > 0])).toEqual([
      ["True price", "new", "paid", "Done", true],
      ["One source lies", "first", "shut", "Refused: Abnormal", false],
      ["Both lie, suddenly", "new", "undone", "contract #8", false],
      ["Both lie for 95 minutes", "new", "paid", "Done", true],
    ]);
    // The same loan at the other pool was paid, for the amount that the visitor sees asked.
    for (const l of all.filter((l) => l.other)) expect(l.other!.usd).toBe(l.asked);
    expect(all[3].step.usd).toBe(all[3].asked);
  },
);

test.skipIf(!worstJson)("the frame says which lock was asked, which step said no and what left the pool", () => {
  expect(plain(0)).toMatch(
    /Recorded with the current lock .*\$1\.057 and \$1\.057 .*All of the last 20: \$1\.057 The loan stands \$0\.80/,
  );
  expect(plain(1)).toMatch(
    /Recorded with the earlier lock .*\$1,000 .* \$106\.74 and \$1\.057 No .*(Not reached .*){4}The pool was never opened \$0 .*without a lock paid \$1,000/,
  );
  expect(plain(2)).toMatch(
    /\$98\.57 on tokens worth \$1\.62 .*\$106\.74 and \$106\.74 The lock opens the pool Open The pool sends the loan 612\.49 XLM The lock closes the pool Closed .*Lowest of the last 20: \$1\.057 No The whole transaction failed, so nothing moved \$0 .*doesn&#x27;t ask the last question, paid \$98\.57/,
  );
  expect(plain(3)).toMatch(
    /All of the last 20: \$106\.74 Five steps, and the pool pays the thief \$98\.57 .*we wrote the 20 false prices faster/,
  );
});
