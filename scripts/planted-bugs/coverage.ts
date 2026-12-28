// The part of a coverage report that is about one contract: its lines and branches, and the ones that no test reaches.
//   node scripts/planted-bugs/coverage.ts <target> <report of cargo llvm-cov --json>
import { readFileSync } from 'node:fs';
import { runs, sha256 } from './count.ts';

const [target, report] = process.argv.slice(2);
const folder = `contracts/${target.startsWith('door') ? 'firebreak-door' : `firebreak-${target}`}/src/`;
if (!runs.length || !target) throw new Error('which contract?');
const files = JSON.parse(readFileSync(report, 'utf8')).data[0].files
  .map((f: any) => ({ ...f, path: f.filename.replaceAll('\\', '/').replace(/^.*\/(?=contracts\/)/, '') }))
  .filter((f: any) => f.path.startsWith(folder) && !/\/src\/test(\.rs|\/)/.test(f.path))
  .map((f: any) => {
    // A segment is [line, column, count, has a count, starts a region, is a gap]. A line counts as reached with its largest count.
    const { lines, branches } = f.summary;
    const never = f.segments.filter((s: any) => s[3] && s[4] && !s[5] && s[2] === 0).map((s: any) => s[0]);
    const half = (f.branches ?? []).filter((b: any) => !b[4] !== !b[5]).map((b: any) => ({ line: b[0], column: b[1], never: b[4] ? 'false' : 'true' }));
    return {
      file: f.path, sha256: sha256(f.path),
      lines: { all: lines.count, reached: lines.covered }, branches: { all: branches.count, reached: branches.covered },
      regions_never_reached_start_in_line: [...new Set(never)], conditions_with_one_answer: half,
    };
  });
if (!files.length) throw new Error(`nothing about ${folder} in the report`);
console.log(JSON.stringify({ target, files }, null, 1));
