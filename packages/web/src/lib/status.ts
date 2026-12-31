// The board on #/status: one row per part, each its last result and how old it is, read now in the browser.
// Workflows from GitHub's public API, one read each, kept in sessionStorage for a few minutes. Contracts and accounts from testnet.
import { xdr } from "@stellar/stellar-sdk";
import statusJson from "../generated/status.json";
import { addr } from "../../../census/src/chain";
import { testnetChain } from "./proof";
import { safeGet, safeSet } from "./store";

export interface Parts {
  crons: Record<string, string[]>;
  lock: { id: string; feed: string; asset: string; max_age: number } | null;
  delay: { id: string; admin: string; wasm: string; at: string } | null;
  multisig: { owner: string; signers: number; master: number; med: number } | null;
  through: { hash: string; answer: string; lock: string } | null;
}
export const PARTS = statusJson as Parts;
export const REPO = "Dakshhhhh-ops/firebreak";

export type Light = "green" | "amber" | "red";
export interface Row {
  part: string;
  light: Light;
  /** The last result, in words. */
  said: string;
  /** When that result happened, in ms. Null if nothing says. */
  at: number | null;
  /** Older than this (ms) is late. Null: no schedule, any age counts. */
  allow: number | null;
  href: string | null;
}

/** Does a cron field allow this value. Handles *, n, a-b, a,b and steps (/n), the forms in our workflow files. */
function fits(field: string, v: number) {
  return field.split(",").some((p) => {
    const [range, step] = p.split("/");
    const [lo, hi] =
      range === "*"
        ? [0, Infinity]
        : range.includes("-")
          ? range.split("-").map(Number)
          : [Number(range), step ? Infinity : Number(range)];
    return v >= lo && v <= hi && (v - lo) % Number(step ?? 1) === 0;
  });
}
/** The longest wait between two runs of a cron schedule, in ms, over one week (UTC, as GitHub reads it).
 * shortcut: day-of-month and month are taken as "*", true of every schedule we have; read them too if one ever sets them. */
export function cronEvery(cron: string): number {
  const [min, hour, , , dow] = cron.trim().split(/\s+/);
  const hits: number[] = [];
  for (let m = 0; m < 7 * 24 * 60; m++) {
    const day = Math.floor(m / 1440),
      h = Math.floor(m / 60) % 24;
    if (fits(min, m % 60) && fits(hour, h) && (fits(dow, day) || (day === 0 && fits(dow, 7)))) hits.push(m);
  }
  if (!hits.length) throw new Error(`the schedule "${cron}" never runs`);
  const gaps = hits.map((m, i) => (i ? m - hits[i - 1] : m + 7 * 1440 - hits.at(-1)!));
  return Math.max(...gaps) * 60_000;
}
/** GitHub starts scheduled runs late, often by half an hour or more: a part is on time for its interval and as much again, at least an hour more. */
export const allowFor = (every: number) => every + Math.max(every, 3_600_000);

/** Red: the last result failed. Amber: unknown, or later than its schedule allows. Green: passed and on time. */
export function lightOf(passed: boolean | null, at: number | null, allow: number | null, now: number): Light {
  if (passed === false) return "red";
  if (passed === null || at === null) return "amber";
  return allow !== null && now - at > allow ? "amber" : "green";
}

/** The workflows on the board. `anyBranch`: started by hand from other branches, never run on main. */
export const WORKFLOWS: { file: string; part: string; anyBranch?: true }[] = [
  { file: "ci.yml", part: "Tests (ci)" },
  { file: "proof.yml", part: "Proof of the README's numbers (proof)" },
  { file: "kani.yml", part: "Kani proofs (kani)" },
  { file: "evidence-mutants.yml", part: "Mutation tests (mutants)", anyBranch: true },
  { file: "evidence-coverage.yml", part: "Coverage (coverage)" },
  { file: "outside-checks.yml", part: "Scout and CodeQL (outside-checks)" },
  { file: "site-check.yml", part: "A new visitor on the site online (site-check)" },
  { file: "evidence-newcomer.yml", part: "A newcomer's whole visit (newcomer)" },
  { file: "evidence-ten-visitors.yml", part: "Ten visitors at once (ten-visitors)", anyBranch: true },
  { file: "evidence-rehearsal.yml", part: "Rehearsal on copies of real pools (rehearsal)", anyBranch: true },
];

export interface Run {
  conclusion: string | null;
  updated_at: string;
  html_url: string;
  head_branch: string;
  event: string;
  path?: string;
}
/** GitHub's hourly limit for this address is used up. `reset`: when it opens again, in seconds. */
export class RateLimited extends Error {
  constructor(readonly reset: number) {
    super("GitHub's hourly limit for your address is used up");
  }
}
export const KEEP = 10 * 60_000;
const API = `https://api.github.com/repos/${REPO}/actions`;

/**
 * The newest finished run of each workflow, in as few reads as GitHub allows: one read of main's last 100 runs, then one read
 * for each workflow not among them. All kept in this tab for KEEP. `at` is when GitHub was asked.
 */
export async function lastRuns(
  get: typeof fetch = fetch,
  store: Pick<Storage, "getItem" | "setItem"> | null = globalThis.localStorage ?? null,
  now = Date.now(),
): Promise<{ runs: Record<string, Run | null>; at: number }> {
  const key = "firebreak.status.runs";
  let kept: { runs: Record<string, Run | null>; at: number } | null = null;
  try {
    kept = JSON.parse(safeGet(key, store) ?? "null");
    if (kept && now - kept.at < KEEP) return kept;
  } catch {} // A cache that can't be read is asked again.
  const ask = async (url: string) => {
    const r = await get(url, {
      headers: { accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(15_000),
    });
    if ((r.status === 403 || r.status === 429) && r.headers.get("x-ratelimit-remaining") === "0")
      throw new RateLimited(Number(r.headers.get("x-ratelimit-reset")) || 0);
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    return ((await r.json()) as { workflow_runs: Run[] }).workflow_runs;
  };
  const runs: Record<string, Run | null> = {};
  try {
    const main = await ask(`${API}/runs?branch=main&status=completed&per_page=100`);
    for (const w of WORKFLOWS) {
      const found = main.find((r) => r.path === `.github/workflows/${w.file}`);
      // A run on main counts for every workflow; one started from another branch only for those never run on main.
      runs[w.file] =
        found ??
        (
          await ask(`${API}/workflows/${w.file}/runs?per_page=1&status=completed${w.anyBranch ? "" : "&branch=main"}`)
        )[0] ??
        null;
    }
  } catch (e) {
    // Over GitHub's hourly limit, the last answer this browser saved is shown, with its age.
    if (e instanceof RateLimited && kept) return kept;
    throw e;
  }
  const got = { runs, at: now };
  safeSet(key, JSON.stringify(got), store); // A browser that keeps nothing asks GitHub again next time.
  return got;
}

/** One workflow's row from its newest finished run. */
export function workflowRow(w: (typeof WORKFLOWS)[number], run: Run | null, crons: string[], now: number): Row {
  const allow = crons.length ? Math.min(...crons.map((c) => allowFor(cronEvery(c)))) : null;
  if (!run) return { part: w.part, light: "amber", said: "No finished run yet", at: null, allow, href: null };
  const passed =
    run.conclusion === "success"
      ? true
      : ["failure", "timed_out", "startup_failure"].includes(run.conclusion ?? "")
        ? false
        : null;
  const at = Date.parse(run.updated_at);
  return {
    part: w.part,
    light: lightOf(passed, at, allow, now),
    said: `${passed ? "Passed" : passed === false ? "Failed" : `Ended: ${run.conclusion ?? "unknown"}`}${run.head_branch === "main" ? "" : ` on the branch ${run.head_branch}`}`,
    at,
    allow,
    href: run.html_url,
  };
}

const expert = (kind: "tx" | "contract" | "account", id: string) =>
  `https://stellar.expert/explorer/testnet/${kind}/${id}`;
type Read = Omit<Row, "allow" | "light"> & { passed: boolean | null; allow?: number | null };

/** The testnet rows' names, in the order of testnetReads. */
export const TESTNET_PARTS = [
  "Lock v3",
  "Keeper: the test price lock v3 judges",
  "Owner delay v4",
  "2-of-3 owner",
  "A loan through the lock",
] as const;
const [LOCK, KEEPER, DELAY, MULTI, THROUGH] = TESTNET_PARTS;

/** The testnet rows: each reads the network now and compares with its record. */
export function testnetReads(p: Parts = PARTS, get: typeof fetch = fetch): (() => Promise<Read>)[] {
  const c = testnetChain();
  const keeper = allowFor(cronEvery(p.crons["evidence-keep-v3-fresh.yml"]?.[0] ?? "*/5 * * * *"));
  return [
    async () => {
      if (!p.lock) throw new Error("deployments/testnet-lock-v3.json is missing");
      // stellar.expert's index finds the newest transaction that called the lock; Horizon then says when and how it ended.
      const r = await get(`https://api.stellar.expert/explorer/testnet/tx?contract=${p.lock.id}&limit=1&order=desc`, {
        signal: AbortSignal.timeout(15_000),
      });
      const hash = ((await r.json()) as { _embedded?: { records?: { hash: string }[] } })._embedded?.records?.[0]?.hash;
      if (!hash)
        return {
          part: LOCK,
          passed: null,
          said: "No transaction found",
          at: null,
          href: expert("contract", p.lock.id),
        };
      const { body } = (await c.t.getJson(`${c.horizonUrl}/transactions/${hash}`)) as {
        body: { created_at: string; successful: boolean };
      };
      return {
        part: LOCK,
        passed: true,
        said: `The last transaction that called it ${body.successful ? "succeeded" : "failed"}`,
        at: Date.parse(body.created_at),
        allow: keeper,
        href: expert("tx", hash),
      };
    },
    async () => {
      if (!p.lock) throw new Error("deployments/testnet-lock-v3.json is missing");
      const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(p.lock.asset)]);
      const [price, latest] = await Promise.all([
        c.call(p.lock.feed, "lastprice", asset),
        c.t.rpc(c.rpcUrl, "getLatestLedger", {}) as Promise<{ closeTime?: string }>,
      ]);
      const written = Number((price.ok && (price.value as { timestamp?: bigint } | null)?.timestamp) || 0);
      if (!written || !latest.closeTime) throw new Error("the test feed gave no price");
      const age = Number(latest.closeTime) - written;
      return {
        part: KEEPER,
        passed: true,
        said: `Written ${age} s before the newest ledger; lock v3 accepts up to ${p.lock.max_age} s`,
        at: written * 1000,
        allow: p.lock.max_age * 1000,
        href: "https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/evidence-keep-v3-fresh.yml",
      };
    },
    async () => {
      if (!p.delay) throw new Error("deployments/testnet-owner-delay-v4.json is missing");
      const inst = await c.instance(p.delay.id);
      const admin = inst?.storage.Admin;
      const right = !!inst && inst.wasm === p.delay.wasm && admin === p.delay.admin;
      return {
        part: DELAY,
        passed: right,
        said: !inst
          ? "The contract is not on testnet"
          : right
            ? "The contract runs the recorded code, and its admin reads back as recorded"
            : "The contract's code or admin differs from deployments/testnet-owner-delay-v4.json",
        at: Date.parse(p.delay.at),
        href: expert("contract", p.delay.id),
      };
    },
    async () => {
      if (!p.multisig) throw new Error("deployments/testnet-multisig-owner.json is missing");
      const a = (await c.account(p.multisig.owner)) as {
        signers: { key: string; weight: number }[];
        thresholds: { med_threshold: number };
        last_modified_time?: string;
      } | null;
      if (!a) return { part: MULTI, passed: false, said: "The account is not on testnet", at: null, href: null };
      const own = a.signers.find((s) => s.key === p.multisig!.owner)?.weight ?? 0,
        others = a.signers.filter((s) => s.key !== p.multisig!.owner && s.weight > 0).length,
        need = a.thresholds.med_threshold;
      const right = own === p.multisig.master && others === p.multisig.signers && need === p.multisig.med;
      return {
        part: MULTI,
        passed: right,
        said: `${need} of ${others} signatures needed, its own key weight ${own}${right ? "" : ", not as recorded"}`,
        at: a.last_modified_time ? Date.parse(a.last_modified_time) : null,
        href: expert("account", p.multisig.owner),
      };
    },
    async () => {
      if (!p.through) throw new Error("deployments/testnet-through-the-lock.json is missing");
      const { status, body } = (await c.t.getJson(`${c.horizonUrl}/transactions/${p.through.hash}`)) as {
        status: number;
        body: { created_at: string; successful: boolean };
      };
      if (status !== 200)
        return {
          part: THROUGH,
          passed: false,
          said: "Testnet no longer has the recorded transaction",
          at: null,
          href: null,
        };
      return {
        part: THROUGH,
        passed: body.successful,
        said: body.successful
          ? `The recorded loan read again: it went through (${p.through.answer})`
          : "The recorded loan failed",
        at: Date.parse(body.created_at),
        href: expert("tx", p.through.hash),
      };
    },
  ];
}

/** A read that couldn't be done says so in amber: it tells nothing about the part. */
export const asRow = (r: Read, now: number): Row => ({
  ...r,
  allow: r.allow ?? null,
  light: lightOf(r.passed, r.at, r.allow ?? null, now),
});
