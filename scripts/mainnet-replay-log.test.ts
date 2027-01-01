// The job that reads mainnet prices, read-only, stays green when a public server doesn't answer and says why; only a fault of ours fails it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { endpoint, run, summary, type ReplayRun } from "./mainnet-replay-log.ts";

const fails = (message: string) => () => {
  throw Object.assign(new Error(message), { stderr: Buffer.from(`trace\n${message}\n`) });
};

test("a read counts the saved results", () => {
  const r = run(() => Buffer.from(""));
  assert.equal(r.result, "read");
  assert.equal(r.yieldblox_refused, "3 of 3");
  assert.ok(r.rounds! > 80_000 && r.false_refusals! >= 0);
});

test("no answer from the servers: written down, the saved rounds judged, green", () => {
  const calls: string[][] = [];
  const r = run((args) => {
    calls.push(args);
    if (args.includes("--fetch")) fails("getEvents: fetch failed")();
    return Buffer.from("");
  });
  assert.deepEqual(calls, [["--fetch"], []]);
  assert.equal(r.result, "network");
  assert.match(r.why!, /getEvents: fetch failed/);
});

test("nothing judged at all is ours", () => {
  const r = run(fails("broken"));
  assert.equal(r.result, "ours");
  assert.match(r.why!, /broken/);
});

test("the badge shows the last read, not the last try", () => {
  const base = {
    job: null,
    why: null,
    newest_round: "2026-12-29 09:35:00 UTC",
    rounds: 88986,
    refusal_days: 4,
    yieldblox_refused: "3 of 3",
  };
  const runs: ReplayRun[] = [
    { ...base, at: "2026-12-29T10:05:00Z", result: "read", false_refusals: 11 },
    { ...base, at: "2026-12-29T15:35:00Z", result: "network", why: "no answer", false_refusals: 11 },
  ];
  const s = summary(runs);
  assert.equal(s.read_at, "2026-12-29T10:05:00Z");
  assert.equal(s.last_try!.result, "network");
  assert.deepEqual(endpoint(s), {
    schemaVersion: 1,
    label: "mainnet prices, read-only",
    message: "last read 29 Dec 10:05 UTC, false refusals 11",
    color: "blue",
  });
  assert.equal(endpoint(summary([])).message, "no read yet");
});
