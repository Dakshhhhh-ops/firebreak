// The picture at the top of the README: one recorded attack on two pools, drawn from `twins` in deployments/testnet.json. Written and checked by scripts/proof-table.ts.
import type { Twins, TwinStep } from './lib.ts';

export const dollars = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
export const day = (t: string | number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const INK = '#13212e', MUTED = '#4d5d6c', LINE = '#cfd7de', WASH = '#f1f4f6', PAID = '#b23a0a', REFUSED = '#1f5fa8';
const SECONDS = 14;
/** Percent of the run at which each thing happens. The order is the recorded one. After the last one the result stays on screen. */
const PRICE = 8, STOP = 18, LOAN = { control: [27, 37, 47], protected: [32, 42, 52] };

/** Without `moving` it is the last frame. Viewers that ask for less motion get that frame from the moving one too. */
export function attackPicture({ steps, loans }: Twins, moving: boolean): string {
  const tx = (pool: TwinStep['pool'], i: number) => {
    const s = steps!.find((x) => x.part === 'attack' && x.pool === pool && x.loan === i)!;
    if (s.tx.ok !== (pool === 'control')) throw new Error(`loan ${i + 1} on ${pool} did not end the way the picture shows it`);
    return s.tx;
  };
  const [, bad, before] = steps!.find((s) => s.part === 'attack' && s.pool === 'both')!.step.match(/([\d.]+) after ([\d.]+)$/)!;

  const rules = new Map<string, string>();
  /** Shown from `from` to `to` percent. What lasts to the end is also what a still picture shows. */
  const during = (from: number, to = 100) => {
    const name = `s${from}-${to}`, last = to === 100;
    const hidden = [from > 0 && `0%,${from}%{opacity:0}`, `${from && from + 1}%,${last ? 100 : to}%{opacity:1}`, !last && `${to + 1}%,100%{opacity:0}`].filter(Boolean).join('');
    rules.set(name, `.${name}{${last ? '' : 'opacity:0;'}animation-name:${name}}@keyframes ${name}{${hidden}}`);
    return `class="s ${name}"`;
  };
  const text = (x: number, y: number, size: number, words: string, more = '') => `<text x="${x}" y="${y}" font-size="${size}" ${more}>${words}</text>`;
  const bold = 'font-weight="700"', end = 'text-anchor="end"';

  const column = (pool: 'control' | 'protected', x: number) => {
    const held = pool === 'protected', right = x + 350, colour = held ? REFUSED : PAID, at = LOAN[pool];
    const got = at.map((_, i) => (held ? 0 : loans.slice(0, i + 1).reduce((n, l) => n + l.usd, 0)));
    const hash = tx(pool, 2).hash;
    return [
      `<rect x="${x}" y="112" width="370" height="446" rx="8" fill="${WASH}"/>`,
      text(x + 20, 152, 29, held ? 'With Firebreak' : 'Without Firebreak', bold),
      held
        ? text(x + 20, 187, 26, 'New loans: on', `fill="${MUTED}" ${during(0, STOP)}`) + text(x + 20, 187, 26, 'New loans: off', `fill="${colour}" ${bold} ${during(STOP)}`)
        : text(x + 20, 187, 26, 'New loans: on', `fill="${MUTED}"`),
      ...loans.map((l, i) => {
        const y = 204 + i * 54;
        return text(x + 20, y + 33, 28, dollars(l.usd)) + text(right, y + 32, 25, 'asked for', `fill="${MUTED}" ${end} ${during(0, at[i])}`)
          + `<g ${during(at[i])}><rect x="${right - 146}" y="${y + 2}" width="146" height="42" rx="5" fill="${colour}"/>${text(right - 73, y + 32, 25, held ? 'REFUSED' : 'PAID', `fill="#fff" ${bold} text-anchor="middle"`)}</g>`;
      }),
      `<path d="M${x + 20} 376H${right}" stroke="${LINE}" stroke-width="2"/>`,
      text(x + 20, 419, 25, 'Attacker got', `fill="${MUTED}"`),
      ...(held
        ? [text(right, 422, 44, dollars(got[2]), `fill="${colour}" ${bold} ${end}`)]
        : [0, ...got].map((n, i) => text(right, 422, 44, dollars(n), `fill="${i ? colour : INK}" ${bold} ${end} ${during(i ? at[i - 1] : 0, i < 3 ? at[i] : 100)}`))),
      `<g ${during(at[2])}>${text(x + 20, 458, 25, 'Last loan, transaction:', `fill="${MUTED}"`)}`,
      ...hash.match(/.{1,22}/g)!.map((part, i) => text(x + 20, 488 + i * 29, 26, part, 'font-family="Consolas,Menlo,DejaVu Sans Mono,monospace"')), '</g>',
    ].join('\n');
  };

  const body = [
    text(20, 48, 31, 'The same false price hits two equal pools', bold),
    text(20, 92, 27, 'Price of the token:', `fill="${MUTED}"`),
    text(250, 93, 31, before, `${bold} ${during(0, PRICE)}`),
    text(250, 93, 31, `${bad}, up from ${before}`, `fill="${PAID}" ${bold} ${during(PRICE)}`),
    column('control', 20), column('protected', 410),
    text(20, 594, 26, `Real transactions on Stellar's test network, ${day(tx('control', 0).closed_at)}.`, `fill="${MUTED}"`),
    text(20, 626, 26, 'Test tokens. The stop was sent before the first loan.', `fill="${MUTED}"`),
  ].join('\n');
  const style = `<style>.s{animation-duration:${SECONDS}s;animation-iteration-count:3;animation-fill-mode:both}${[...rules.values()].join('')}@media (prefers-reduced-motion:reduce){.s{animation:none}}</style>`;
  const still = `<style>${[...rules].filter(([name]) => !name.endsWith('-100')).map(([name]) => `.${name}{opacity:0}`).join('')}</style>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 640" font-family="Segoe UI,Helvetica Neue,Helvetica,Arial,sans-serif" fill="${INK}">
${moving ? style : still}
<rect x="1" y="1" width="798" height="638" rx="12" fill="#fff" stroke="${LINE}" stroke-width="2"/>
${body}
</svg>
`;
}
