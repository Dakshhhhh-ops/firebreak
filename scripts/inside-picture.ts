// The README's picture of one refused loan from the inside, drawn from what the network kept of it (deployments/evidence).
//   node scripts/inside-picture.ts   writes docs/img/inside-light.svg and inside-dark.svg. packages/web/src/lib/inside.test.ts fails if they are out of date.
// Needs the packages of packages/web (npm ci there).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Inside } from '../packages/web/src/lib/inside.ts'; // the web's data build has already read the record with it

const root = fileURLToPath(new URL('../', import.meta.url));
const json = (path: string) => JSON.parse(readFileSync(root + path, 'utf8'));

const COLOURS = {
  light: { page: '#ffffff', ink: '#13212e', dim: '#4d5d6c', line: '#7052d5', on: '#ffffff', no: '#b23a0a' },
  dark: { page: '#151515', ink: '#f5f4f2', dim: '#bcbac3', line: '#bbaaff', on: '#181422', no: '#ff967e' },
};
export type Theme = keyof typeof COLOURS;
export const fileOf = (theme: Theme) => `docs/img/inside-${theme}.svg`;

/** The loan with both price sources false that the lock refused. Throws if its record says anything else. */
export function refusedLoan(steps: Record<string, Inside>): Inside {
  const story = json('deployments/testnet-worst-price.json').story.steps as { pool: string; step: string; tx: { hash: string } }[];
  const s = steps[story.find((x) => x.pool === 'new' && x.step.startsWith('THE ATTACK'))!.tx.hash];
  if (s?.end !== 'undone') throw new Error('The record of the refused loan does not have the five steps that the picture shows');
  return s;
}

export function insidePicture(s: Inside, theme: Theme): string {
  const c = COLOURS[theme], low = s.prices[0][0], count = s.prices.reduce((n, [, times]) => n + times, 0), sent = `${s.sent.toFixed(2)} XLM`;
  const rows: [string, string][] = [
    ['Two price sources agree', `Both say $${s.newest}. Both lie`],
    ['Our lock opens the pool', 'Blend’s own code, unchanged'],
    [`The pool sends ${sent}`, 'Still inside the same transaction'],
    ['Our lock closes the pool', 'It was open for this one loan only'],
    ['Not covered at the lowest price', `$${low}, the lowest of the last ${count}`],
  ];
  const text = (x: number, y: number, size: number, fill: string, words: string, more = '') => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${more}>${words}</text>`;
  const row = ([what, more]: [string, string], i: number) => {
    const y = 60 + i * 104, last = i === rows.length - 1, fill = last ? c.no : c.line;
    return [
      !last && `<path d="M54 ${y}v104" stroke="${c.line}" stroke-width="4"/>`,
      `<circle cx="54" cy="${y}" r="27" fill="${fill}"/>`,
      last ? `<path d="M44 ${y - 10}l20 20m0-20-20 20" stroke="${c.on}" stroke-width="5" stroke-linecap="round"/>` : text(54, y + 10, 29, c.on, String(i + 1), 'font-weight="700" text-anchor="middle"'),
      text(104, y - 2, 32, c.ink, what, 'font-weight="700"'), text(104, y + 32, 27, c.dim, more),
    ].filter(Boolean).join('');
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640" font-family="'DM Sans','Segoe UI',Helvetica,Arial,sans-serif"><rect width="640" height="640" rx="12" fill="${c.page}"/>${rows.map(row).join('')}`
    + `<rect x="24" y="536" width="592" height="84" rx="8" fill="none" stroke="${c.line}" stroke-width="3"/>${text(48, 589, 30, c.ink, 'All undone. The thief gets', 'font-weight="700"')}${text(592, 595, 48, c.line, '$0', 'font-weight="700" text-anchor="end"')}</svg>\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = refusedLoan(json('packages/web/src/generated/inside.json'));
  for (const theme of Object.keys(COLOURS) as Theme[]) writeFileSync(root + fileOf(theme), insidePicture(s, theme));
}
