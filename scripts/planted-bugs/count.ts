// Counts what became of the mistakes that cargo-mutants planted in the contracts: eval/planted-bugs/README.md
//   node scripts/planted-bugs/count.ts parts                       the list of jobs, for the workflow
//   node scripts/planted-bugs/count.ts part <target> <number> <mutants.out>   one part's results, a line for each mistake
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Run { target: string; package: string; features?: string; parts: number; only?: string }
/** `noticed`: a test failed. `hung`: the tests didn't come to an end in time. `missed`: every test passed. */
export type Fate = 'noticed' | 'missed' | 'did not compile' | 'hung';
export interface Line { mistake: string; fate: Fate; test?: string }
export interface Head { target: string; part: number; tests: number; source: Record<string, string>; commit: string; tool: string }

const FATE: Record<string, Fate> = {
  CaughtMutant: 'noticed', MissedMutant: 'missed', Unviable: 'did not compile', Timeout: 'hung',
};
const root = join(import.meta.dirname, '../..');
export const runs: Run[] = JSON.parse(readFileSync(join(import.meta.dirname, 'runs.json'), 'utf8'));

export const sha256 = (path: string) =>
  createHash('sha256').update(readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n')).digest('hex');

/** The first test that failed, from the log that nextest wrote. */
export const firstFailure = (log: string) => log.match(/^\s+(?:FAIL|ABORT|SIG\w+|TIMEOUT) \[[^\]]*\](?: \([^)]*\))? \S+ (\S+)/m)?.[1];

function part(target: string, number: number, dir: string): string[] {
  const { outcomes, cargo_mutants_version } = JSON.parse(readFileSync(join(dir, 'outcomes.json'), 'utf8'));
  const planted: { name: string; file: string }[] = JSON.parse(readFileSync(join(dir, 'mutants.json'), 'utf8'));
  const log = (o: any) => readFileSync(join(dir, o.log_path), 'utf8');
  const [first, ...rest] = outcomes;
  if (first.scenario !== 'Baseline' || first.summary !== 'Success') throw new Error('the tests fail on the unbroken code');
  const lines = rest.map((o: any): Line => {
    const fate = FATE[o.summary];
    if (!fate) throw new Error(`unknown outcome ${o.summary}`);
    const test = fate === 'noticed' ? firstFailure(log(o)) : undefined;
    if (fate === 'noticed' && !test) throw new Error(`no failed test in the log of ${o.scenario.Mutant.name}`);
    return { mistake: o.scenario.Mutant.name, fate, test };
  });
  const missing = planted.filter((m) => !lines.some((l: Line) => l.mistake === m.name));
  if (missing.length || lines.length !== planted.length) throw new Error(`${missing.length} of ${planted.length} have no result`);
  const head: Head = {
    target, part: number,
    tests: Number(log(first).match(/Summary \[[^\]]*\]\s+(\d+) tests? run: \1 passed/)![1]),
    source: Object.fromEntries([...new Set(planted.map((m) => m.file))].sort().map((f) => [f, sha256(f)])),
    commit: process.env.GITHUB_SHA ?? 'local', tool: `cargo-mutants ${cargo_mutants_version}`,
  };
  return [head, ...lines].map((l) => JSON.stringify(l));
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'parts') {
    const parts = runs.flatMap((r) => Array.from({ length: r.parts }, (_, i) => ({
      ...r, part: i, args: [`-p ${r.package}`, r.features && `--features ${r.features}`].filter(Boolean).join(' '),
    })));
    console.log(JSON.stringify(parts));
  } else if (command === 'part') {
    console.log(part(args[0], Number(args[1]), args[2]).join('\n'));
  }
}
