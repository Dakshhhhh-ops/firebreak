// Counts what each check of scripts/verify.ts says, and prints it.
let bad = 0;
let good = 0;
export function report(ok: boolean, what: string, detail = ""): void {
  if (ok) good++;
  else bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || !detail ? "" : `: ${detail}`}`);
}
/** Nothing on the chain or in the evidence shows it, so it is no `ok`. */
let unchecked = 0;
export function recorded(what: string): void {
  unchecked++;
  console.log(`     recorded, not checked: ${what}`);
}
export async function attempt(what: string, run: () => Promise<string | null>): Promise<void> {
  const problem = await run().catch((e) => String(e));
  report(problem === null, what, problem ?? "");
}

/** Twelve at a time: Horizon allows 3,600 requests an hour per address, and one run needs about 200. */
export async function inParallel<T>(items: T[], run: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: 12 }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
    }),
  );
}

/** The last line. The exit code is 1 if anything failed. */
export function finish(note = ""): void {
  console.log(`\n${good} ok, ${bad} failed${unchecked ? `, ${unchecked} recorded but not checked` : ""}${note}`);
  process.exitCode = bad ? 1 : 0;
}
