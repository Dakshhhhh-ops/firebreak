// What the robot of scripts/newcomer.ts has found when it attacked the test pools on this site.
/** Why a check did not pass. `site`: this page, its pools or their lock did something wrong, or the page could not be opened. `network`: Stellar's test servers were down, which we asked them ourselves.
 * `host`: the site's host took the robot for an attacker. `robot`: it broke by itself. `unclear`: none of these is proven. */
export type Cause = "site" | "network" | "host" | "robot" | "unclear";
/** One visit. `open` and `locked`: its loans at the pool without a lock and at the one with ours. `why`: what the page or the network said. `servers`: what Stellar's test servers said to the robot after a check that did not pass. */
export interface RobotRun {
  at: string;
  ok: boolean;
  cause?: Cause;
  why: string;
  servers?: string;
  seconds: number;
  open: string | null;
  locked: string | null;
  site: string;
  job: string | null;
}
/** summary.json on the branch newcomer. `newest`: the last three, the newest first. `last_fault`: the newest one with the cause `site`. */
export interface Checked {
  runs: number;
  passed: number;
  newest: RobotRun[];
  last_passed: RobotRun | null;
  last_fault: RobotRun | null;
}

/** What the robot knows after a visit that did not pass. */
export interface Evidence {
  /** The page, or the test network's own record, shows a fault that no server can be blamed for. */
  proven: boolean;
  checkpoint: boolean;
  /** What the page told the visitor at the end. */
  said: string;
  /** Test servers that the attack needs, and that are down right after the visit. */
  down: string[];
  /** The same servers, if they failed a request during the visit. */
  stumbled: string[];
}
/** Blames the network only if it is down when we ask it ourselves, and never for a fault that is proven to be ours. */
export function causeOf({ proven, checkpoint, said, down, stumbled }: Evidence): Cause {
  if (checkpoint) return "host";
  if (proven) return "site";
  if (down.length) return "network";
  return stumbled.length || /visitor|somebody/i.test(said) ? "unclear" : "site";
}

/** Milliseconds. An older check says nothing about the site as it is now. */
const OLD = 6 * 3_600_000;
/** `fault`: a fault of ours that no later check has cleared, although a newer check ended without an answer. */
export interface News {
  state: "passed" | "not passed" | "three" | "old";
  ago: number;
  cause: Cause;
  passed: RobotRun | null;
  fault: RobotRun | null;
}
/** The state of the newest check. One that did not pass is never hidden behind an older one that did, and a fault of ours never behind a network that is down. */
export function news({ newest, last_passed: passed, last_fault }: Checked, now: number): News | null {
  const [last] = newest;
  if (!last) return null;
  const ago = Math.max(0, (now - Date.parse(last.at)) / 1000),
    cause = last.cause ?? "site";
  const fault = last_fault && last_fault.at !== last.at && (!passed || last_fault.at > passed.at) ? last_fault : null;
  return {
    state:
      ago * 1000 > OLD
        ? "old"
        : last.ok
          ? "passed"
          : newest.length > 2 && newest.every((r) => !r.ok)
            ? "three"
            : "not passed",
    ago,
    cause,
    passed,
    fault,
  };
}
