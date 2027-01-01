import { expect, test } from "vitest";
import { render } from "../../test/text";
import { OPENED_POOLS } from "../../../census/src/pool";
import { Account, Answer } from "./Account";

const ID = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7"; // a well-formed address, never asked for

test("while mainnet is read, the page says how many pools it looks in, and then what it found so far", () => {
  expect(render(<Account id={ID} />).text).toBe(`Looking for this account in ${OPENED_POOLS.length} pools on mainnet…`);
  expect(render(<Answer id={ID} state={{ kind: "loading", found: ["FixedV2.1"] }} retry={() => {}} />).text).toContain(
    "Found something in FixedV2.1. Reading what it checks.",
  );
});

test("when mainnet can't be read, the page says that this tells nothing about the account, and offers to try again", () => {
  const { html, text } = render(<Answer id={ID} state={{ kind: "error", message: "timeout" }} retry={() => {}} />);
  expect(text).toContain("We couldn't read mainnet. We tried 5 times. This says nothing about the account.");
  expect(text).toContain("timeout");
  expect(html).toContain(">Try again</button>");
  expect(text).not.toContain("What we read");
});
