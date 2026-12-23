// npm run census -- [--out <dir>] [--diff <snapshot.json>] [--record <fixture.json>] [--replay <fixture.json>]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runCensus, type CensusResult } from './census.ts';
import { diff, markdown, terminal } from './report.ts';
import { liveTransport, replayTransport, type Recording } from './transport.ts';

const here = dirname(fileURLToPath(import.meta.url));
const { values: a } = parseArgs({
  options: {
    out: { type: 'string', default: join(here, '..', 'out') },
    diff: { type: 'string' },
    record: { type: 'string' },
    replay: { type: 'string' },
    deployments: { type: 'string', default: join(here, '..', '..', '..', 'deployments') },
  },
});

const rec: Recording = {};
const t = a.replay ? replayTransport(JSON.parse(readFileSync(a.replay, 'utf8'))) : liveTransport(rec);
const r = await runCensus(t, { deploymentsDir: a.deployments! });
if (a.record) writeFileSync(a.record, JSON.stringify(rec, null, 1) + '\n');

const stamp = new Date(r.generated_at).toLocaleDateString('en-CA'); // local YYYY-MM-DD
mkdirSync(a.out!, { recursive: true });
const jsonPath = resolve(a.out!, `census-${stamp}.json`);
writeFileSync(jsonPath, JSON.stringify(r, null, 2) + '\n');
writeFileSync(resolve(a.out!, `census-${stamp}.md`), markdown(r));
console.log(terminal(r));
console.log(`\nwrote ${jsonPath} (+ .md)`);

if (a.diff) {
  const changes = diff(JSON.parse(readFileSync(a.diff, 'utf8')) as CensusResult, r);
  console.log(`\ndiff vs ${a.diff}: ${changes.length ? `${changes.length} change(s)` : 'no change'}`);
  for (const c of changes) console.log(`  ${c}`);
}
