import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import worstJson from "../generated/worst.json";
import { LoanPath, loans } from "./LoanPath";

const plain = (at: number) => renderToStaticMarkup(<LoanPath start={at} />).replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test.skipIf(!worstJson)("each recorded loan stops where its record says, and the one that beats the lock is among them", () => {
  const all = loans();
  expect(all.map((l) => [l.name, l.lock, l.stop, l.step.answer, l.step.usd > 0])).toEqual([
    ["True price", "new", undefined, "Done", true],
    ["One source lies", "first", 0, "Refused: Abnormal", false],
    ["Both lie, suddenly", "new", 2, "contract #8", false],
    ["Both lie for 95 minutes", "new", undefined, "Done", true],
  ]);
  // The same loan at the other pool was paid, for the amount that the visitor sees asked.
  for (const l of all.filter((l) => l.other)) expect(l.other!.usd).toBe(l.asked);
  expect(all[3].step.usd).toBe(all[3].asked);
});

test.skipIf(!worstJson)("the frame says which lock was asked, which question said no and what left the pool", () => {
  expect(plain(0)).toMatch(/Recorded with the new version of the lock .*Three times yes\. The pool pays \$0\.80/);
  expect(plain(1)).toMatch(/Recorded with the first version of the lock .*\$1,000 .* \$106\.74 and \$1\.06 No .*Not asked .*Not asked Question 1 says no\. The pool pays \$0 .*without a lock paid \$1,000/);
  expect(plain(2)).toMatch(/\$98\.57 on tokens worth \$1\.62 .*Lowest: \$1\.06 No Question 3 says no\. The pool pays \$0 .*no check 3, paid \$98\.57/);
  expect(plain(3)).toMatch(/Lowest: \$106\.74 Three times yes\. The pool pays the thief \$98\.57 .*we wrote the 20 false prices faster/);
});
