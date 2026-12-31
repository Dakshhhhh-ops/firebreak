// What people see when they share the site's link: the tags in index.html and the picture from `npm run share`.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import doorJson from "./generated/door.json";
import { asDoor } from "./lib/door";
import { usd } from "./lib/format";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const tag = (name: string) => html.match(new RegExp(`"${name}" content="([^"]+)"`))?.[1];

test("a shared link has the page's own words, and a picture of the recorded run", () => {
  const title = html.match(/<title>(.+)<\/title>/)![1];
  expect(tag("og:title")).toBe(title);
  // One name and one first line everywhere: in the README, in the tab and under a shared link.
  const [, name, line] = readFileSync(new URL("../../../README.md", import.meta.url), "utf8").match(
    /^# (.+)\r?\n[^]*?^\*\*(.+)\*\*\r?$/m,
  )!;
  expect(title.startsWith(`${name}: `)).toBe(true);
  expect(tag("description")).toContain(line);
  expect(readFileSync(new URL("App.tsx", import.meta.url), "utf8")).toContain(`title: "${title}"`);
  expect(tag("og:description")).toBe(tag("description"));
  const got = (at: "open" | "door") => usd(asDoor(doorJson)!.run!.loans.reduce((n, l) => n + l[at].usd, 0));
  // If this fails, the run has changed: `npm run share` draws the picture and writes this text.
  expect(tag("og:image:alt")).toContain(
    `Without Firebreak: paid, the attacker got ${got("open")}. With Firebreak, a lock on the pool that opens only for a checked price: refused, the attacker got ${got("door")}.`,
  );
  const png = readFileSync(new URL(`../public/${tag("og:image")!.split("/").pop()}`, import.meta.url));
  expect([png.readUInt32BE(16), png.readUInt32BE(20)].map(String)).toEqual([
    tag("og:image:width"),
    tag("og:image:height"),
  ]);
  // WhatsApp's limit.
  expect(png.length).toBeLessThan(300_000);
});

test("without JavaScript the page still has the three steps and the headline transactions, as full links", () => {
  const noscript = html.match(/<noscript>([^]*)<\/noscript>/)![1];
  const top = readFileSync(new URL("../../../README.md", import.meta.url), "utf8").match(
    /<!-- top:start[^]*?<!-- top:end -->/,
  )![0];
  const txs = top.match(/https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}/g)!;
  expect(txs).toHaveLength(2);
  for (const x of [
    "https://firebreak-stellar.vercel.app/#/rob",
    "https://firebreak-stellar.vercel.app/#/proof",
    "node scripts/verify-claims.ts",
    "https://github.com/Dakshhhhh-ops/firebreak",
    ...txs,
  ])
    expect(noscript).toContain(x);
});
