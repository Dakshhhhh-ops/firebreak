import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { replayTransport, type Recording } from "../../../census/src/transport";
import { answer } from "../api/status";
import { HeartbeatLine, LiveStatus, type Status } from "./Heartbeat";

// What the endpoint answered from its real run of 29 Dec 2026.
const rec = JSON.parse(readFileSync(new URL("../../test/status-recorded.json", import.meta.url), "utf8")) as Recording;
const at = Number(
  Object.entries(rec)
    .filter(([k]) => k.includes("getHealth"))
    .map(([, v]) => (v as { latestLedgerCloseTime: string }).latestLedgerCloseTime)[0],
);
const real = async () =>
  (await answer("GET", "/api/status", { transport: replayTransport(rec), clock: () => at })).body as unknown as Status;

test("the start page line: both pools and how old the reading is; its place is kept while it loads", async () => {
  const s = await real();
  const line = renderToStaticMarkup(
    <HeartbeatLine got={{ kind: "done", s, at: 0 }} now={Date.parse(s.time) + 12_000} />,
  );
  expect(line).toContain("Now, on real mainnet prices, read-only: Fixed v2.1 calm, BLNT Fixed calm, 12 s ago.");
  expect(line).toContain('href="#/price"');
  for (const got of [{ kind: "loading" }, { kind: "error", why: "x" }] as const)
    expect(renderToStaticMarkup(<HeartbeatLine got={got} />)).toContain("visibility:hidden");
});

test("#/price: one row per pool and asset, a refusal stands out, a pool that couldn't be read says why", async () => {
  const s = await real();
  s.pools[0].assets![0] = { ...s.pools[0].assets![0], lock: "refuse now", reason: "Deviation" };
  s.pools[1] = {
    ...s.pools[1],
    assets: undefined,
    lock: "cannot judge",
    error: "read_failed",
    why: "Mainnet could not be read.",
  };
  const page = renderToStaticMarkup(<LiveStatus got={{ kind: "done", s, at: 0 }} />);
  expect(page.match(/<tr>/g)?.length).toBe(1 + 3 + 1);
  expect(page).toContain("<strong>refuse now</strong>");
  expect(page).toContain("cannot judge: Mainnet could not be read.");
  expect(page).toContain("Middle of the 19 before");
  for (const f of ['"/api/status"', "format=svg", "format=rss"]) expect(page).toContain(f);
  const failed = renderToStaticMarkup(<LiveStatus got={{ kind: "error", why: "The status could not be reached." }} />);
  expect(failed).toContain("This says nothing about their prices.");
});
