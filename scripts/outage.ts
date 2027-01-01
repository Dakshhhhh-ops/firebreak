// When Stellar's test network is down, `try-door.sh` says so and shows a saved run. Only a network that really failed leads there: never a refusal, a wrong result or a fault of ours.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BLEND_REFUSES, nameOf, type Round } from "./door-lib.ts";
import { ROOT } from "./lib.ts";

export const SAVED_RUN = join(ROOT, "deployments", "try-door-saved.json");
/** What `node scripts/door.ts try --save` printed. `door`: the address of the lock that was attacked. */
export interface SavedRun {
  saved_at: string;
  door: string;
  lines: string[];
}
/** Neither success (0) nor a wrong result (1): the usual code for "try again later". */
export const OUTAGE = 75;

const GIVEN_UP = "the test network was given up";
/** `down`: why the network was given up, or null while it answers. */
export interface Network {
  down: string | null;
}
/**
 * Every request goes through here. One that gets no answer, or the answer that the server is too busy, is sent again until `patience` is over. Then the network counts as down and every other request fails at once.
 * So the code above never meets a network failure before `down` is set, and whatever went wrong before that is no network failure.
 * Sending again is harmless: the network takes a signed transaction only once.
 */
export function watchNetwork({ patience = 60_000, pause = 2_000, limit = 20_000 } = {}): Network {
  const real = globalThis.fetch,
    net: Network = { down: null };
  let newest = 0,
    since = Date.now(),
    told = false;
  globalThis.fetch = async (input, init) => {
    const host = new URL(input instanceof Request ? input.url : input).host,
      body = typeof init?.body === "string" ? init.body : "";
    for (const started = Date.now(); ; await new Promise((r) => setTimeout(r, pause))) {
      if (net.down) throw new Error(GIVEN_UP);
      let trouble: string;
      try {
        // The faucet waits for a ledger before it answers.
        const r = await real(input, {
            ...init,
            signal: AbortSignal.timeout(host.startsWith("friendbot") ? 3 * limit : limit),
          }),
          bytes = await r.arrayBuffer(),
          text = new TextDecoder().decode(bytes);
        const ledger = /"getLatestLedger"/.test(body) && r.ok ? Number(text.match(/"sequence":\s*(\d+)/)?.[1] ?? 0) : 0;
        if (ledger > newest) [newest, since] = [ledger, Date.now()];
        if (ledger && ledger === newest && Date.now() - since > 1.5 * patience)
          trouble = net.down = `it has closed no ledger for ${Math.round((Date.now() - since) / 1000)} seconds`;
        else if (r.status === 429 || r.status >= 500) trouble = `${host} answers with error ${r.status}`;
        else if (/"code":\s*-32004\b/.test(text)) trouble = `${host} says that it is too busy`;
        else return new Response(bytes, { status: r.status, statusText: r.statusText, headers: r.headers });
      } catch (e) {
        const { name, cause } = e as Error & { cause?: { code?: string } };
        if (name !== "TimeoutError" && !cause) throw e; // no network error, but a request that can't be sent
        trouble = `${host} doesn't answer${cause?.code ? ` (${cause.code})` : ""}`;
      }
      if (!told)
        (console.log(`        waiting: ${trouble}. Asking again for up to ${patience / 1_000} seconds`), (told = true));
      if (Date.now() - started >= patience)
        net.down ??= `${trouble}, for ${Math.round((Date.now() - started) / 1000)} seconds now`;
    }
  };
  return net;
}

/** What the network had answered before it failed and is not as it should be. If there is any of it, no saved run is shown. */
export function wrongAnswers(r: Pick<Round, "tries" | "loans">): string[] {
  const refused = [BLEND_REFUSES, "Refused: Abnormal"],
    none = ["", "not sent", GIVEN_UP];
  return [
    ...r.tries
      .filter(
        (t) =>
          (t.pool === "open" ? !t.paid && t.answer !== "Done" : t.paid || !refused.includes(t.answer)) &&
          (t.paid || !none.includes(t.answer)),
      )
      .map((t) => `${nameOf(t)}: ${t.paid ? "PAID" : t.answer}`),
    ...r.loans
      .filter((l) => !l.worked && l.answer !== "Done" && !none.includes(l.answer))
      .map((l) => `a normal loan: ${l.answer}`),
  ];
}

/** Every line says that it is not happening now. `door`: the lock that this repository uses today. */
export function savedRun(door: string, run: SavedRun = JSON.parse(readFileSync(SAVED_RUN, "utf8"))): string[] {
  const mark = `saved run of ${run.saved_at.slice(0, 16).replace("T", " ")} UTC, not happening now | `;
  return [
    ...(run.door === door ? [] : [`This run attacked an earlier copy of the lock, ${run.door}.`]),
    ...run.lines.flatMap((l) => l.split("\n")),
  ].map((l) => mark + l);
}
