import { Keypair } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { render } from "../../test/text";
import deploymentJson from "../generated/deployment.json";
import type { Deployment } from "../lib/data";
import { int, short } from "../lib/format";
import { Sandbox } from "./Sandbox";

const box = (deploymentJson as unknown as Deployment | null)?.sandbox;
const buttons = (html: string) =>
  [...html.matchAll(/<button( disabled="")?[^>]*>([^<]+)<\/button>/g)].map(([, off, name]) => [name, !off]);

test.skipIf(!box)("before the pool is read, only the throwaway key and connecting a wallet can be pressed", () => {
  const { html, text } = render(<Sandbox box={box!} wallet={null} setWallet={() => {}} />);
  expect(text).toContain(
    `Ask to borrow ${int(Number(box!.attack.borrow) / 1e7)} sUSD against ${int(Number(box!.attack.collateral) / 1e7)} XLM`,
  );
  expect(buttons(html)).toEqual([
    ["Use a throwaway test key and run every step", true],
    ["Connect a testnet wallet", true],
    ["Fund with Friendbot", false],
    ["Publish normal prices and ask", false],
    ["Publish the bad price and ask", false],
    ["Trigger the stop", false],
    ["Send the loan", false],
    ["Publish normal prices", false],
    ["Reopen the pool", false],
  ]);
});

test.skipIf(!box)("with a wallet the first step says who is connected and has no button any more", () => {
  const wallet = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 2)).publicKey(); // made here, no person's address
  const { html, text } = render(<Sandbox box={box!} wallet={wallet} setWallet={() => {}} />);
  expect(text).toContain(`Connected as ${short(wallet)}`);
  expect(buttons(html).map(([name]) => name)).not.toContain("Connect a testnet wallet");
});
