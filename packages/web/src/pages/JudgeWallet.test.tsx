import { expect, test } from "vitest";
import { render } from "../../test/text";
import v3Json from "../generated/v3.json";
import { short } from "../lib/format";
import { asV3 } from "../lib/judge";
import { JudgeWallet } from "./JudgeWallet";

const v3 = asV3(v3Json);

test.skipIf(!v3)("one button attacks lock v3, which is named, and the page says the loan will land as failed", () => {
  const { html, text } = render(<JudgeWallet />);
  expect(text).toContain("Your own wallet, one press");
  expect(text).toContain(short(v3!.contracts.new_lock.id));
  expect(text).toContain('stellar.expert will show it as "Failed"');
  expect(html.match(/<button/g)).toHaveLength(1);
  expect(text).toContain("Make a wallet and attack");
});
