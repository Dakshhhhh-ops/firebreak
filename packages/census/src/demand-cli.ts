// npm run demand -- [--out <dir>] [--replay <snapshot.json>]
// Reads mainnet and writes a snapshot, about 15 minutes. With --replay it reads nothing and computes the tables from a snapshot again.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { fitTable, runDemand, type DemandSnapshot } from './demand.ts';
import { demandMarkdown } from './demand-report.ts';
import { liveLedgers } from './history.ts';
import { liveTransport } from './transport.ts';

const { values: a } = parseArgs({
  options: { out: { type: 'string', default: join(dirname(fileURLToPath(import.meta.url)), '..', 'out') }, replay: { type: 'string' } },
});
if (a.replay) process.stdout.write(demandMarkdown(JSON.parse(readFileSync(a.replay, 'utf8')) as DemandSnapshot));
else {
  const s = await runDemand(liveTransport(), liveLedgers, (line) => console.error(line));
  const file = resolve(a.out!, `demand-${s.generated_at.slice(0, 10)}`);
  mkdirSync(a.out!, { recursive: true });
  writeFileSync(`${file}.json`, JSON.stringify(s, null, 1) + '\n');
  writeFileSync(`${file}.fit.json`, JSON.stringify(fitTable(s), null, 1) + '\n'); // for the start page
  writeFileSync(`${file}.md`, demandMarkdown(s));
  console.log(demandMarkdown(s));
  console.log(`wrote ${file}.json (+ .fit.json, .md)`);
}
