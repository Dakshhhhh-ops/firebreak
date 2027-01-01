// The picture at the top of the README: one recorded attack on two pools, drawn from the story in deployments/testnet-door.json. Written and checked by scripts/proof-table.ts.
import type { DoorRecord, DoorStep } from "./door-lib.ts";

export const dollars = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
export const day = (t: string | number) =>
  new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** The recorded steps that the README shows. Throws if one of them ended in another way than the README says. */
export function attackOf({ contracts, loans, story }: DoorRecord) {
  if (!story?.finished_at) throw new Error("testnet-door.json has no finished story");
  const ended = (
    on: "open_pool" | "door_pool" | "door",
    answer: string,
    paid: boolean,
    which: (s: DoorStep) => boolean,
  ): DoorStep & { usd: number } => {
    const s = story.steps.find((x) => x.tx.on === contracts[on].id && which(x)),
      usd = s?.usd ?? NaN;
    if (s?.answer !== answer || !(paid ? usd > 0 : usd === 0))
      throw new Error(`"${s?.step}" at ${on} came to "${s?.answer}" and ${usd} USD, and the README says otherwise`);
    return { ...s, usd };
  };
  const neighbour = story.setup.find((t) => t.on === contracts.open_pool.id && t.note?.startsWith("an ordinary user"));
  if (!neighbour?.ok) throw new Error("testnet-door.json has no ordinary loan at the open pool");
  return {
    from: story.steps[0].tx.closed_at,
    to: story.steps.at(-1)!.tx.closed_at,
    false_price: story.steps.find((s) => s.pool === "both")!.tx,
    honest: { open: neighbour, door: ended("door", "Done", true, (s) => s.usd! > 0) },
    loans: loans.map((_, i) => ({
      open: ended("open_pool", "Done", true, (s) => s.loan === i),
      straight: ended("door_pool", "contract #1224", false, (s) => s.loan === i),
      door: ended("door", "Refused: Abnormal", false, (s) => s.loan === i),
    })),
    loss: ended("door", "Done", true, (s) => s.step.startsWith("A LOSS")),
  };
}

const INK = "#13212e",
  MUTED = "#4d5d6c",
  LINE = "#cfd7de",
  WASH = "#f1f4f6",
  PAID = "#b23a0a",
  REFUSED = "#7052d5";
const SECONDS = 14;
/** Percent of the run at which each thing happens, first the honest loan. The order is the recorded one. After the last one the result stays on screen. */
const PRICE = 18,
  AT = { open: [6, 27, 34, 41], door: [10, 50, 57, 64] };

/** Without `moving` it is the last frame. Viewers that ask for less motion get that frame from the moving one too. */
export function attackPicture(record: DoorRecord, moving: boolean): string {
  const run = attackOf(record),
    { normal, bad } = record.prices;

  const rules = new Map<string, string>();
  /** Shown from `from` to `to` percent. What lasts to the end is also what a still picture shows. */
  const during = (from: number, to = 100) => {
    const name = `s${from}-${to}`,
      last = to === 100;
    const hidden = [
      from > 0 && `0%,${from}%{opacity:0}`,
      `${from && from + 1}%,${last ? 100 : to}%{opacity:1}`,
      !last && `${to + 1}%,100%{opacity:0}`,
    ]
      .filter(Boolean)
      .join("");
    rules.set(name, `.${name}{${last ? "" : "opacity:0;"}animation-name:${name}}@keyframes ${name}{${hidden}}`);
    return `class="s ${name}"`;
  };
  const text = (x: number, y: number, size: number, words: string, more = "") =>
    `<text x="${x}" y="${y}" font-size="${size}" ${more}>${words}</text>`;
  const bold = 'font-weight="700"',
    end = 'text-anchor="end"';

  const column = (pool: "open" | "door", x: number) => {
    const held = pool === "door",
      right = x + 350,
      colour = held ? REFUSED : PAID,
      [honest, ...at] = AT[pool];
    const got = run.loans.map((_, i) => run.loans.slice(0, i + 1).reduce((n, l) => n + l[pool].usd, 0));
    const row = (i: number, words: string, when: number, answer: string, fill: string) => {
      const y = 204 + i * 54;
      return (
        text(x + 20, y + 33, 28, words) +
        text(right, y + 32, 25, "asked for", `fill="${MUTED}" ${end} ${during(0, when)}`) +
        `<g ${during(when)}><rect x="${right - 146}" y="${y + 2}" width="146" height="42" rx="5" fill="${fill}"/>${text(right - 73, y + 32, 25, answer, `fill="#fff" ${bold} text-anchor="middle"`)}</g>`
      );
    };
    return [
      `<rect x="${x}" y="112" width="370" height="420" rx="8" fill="${WASH}"/>`,
      text(x + 20, 152, 29, held ? "With Firebreak" : "Without Firebreak", bold),
      text(x + 20, 187, 26, held ? "Checks the price first" : "Lends at any price", `fill="${MUTED}"`),
      row(0, `${dollars(run.honest.door.usd)}, honest`, honest, "PAID", MUTED),
      ...record.loans.map((l, i) => row(i + 1, dollars(l.usd), at[i], held ? "REFUSED" : "PAID", colour)),
      `<path d="M${x + 20} 430H${right}" stroke="${LINE}" stroke-width="2"/>`,
      text(x + 20, 473, 25, "Attacker got", `fill="${MUTED}"`),
      ...(held
        ? [text(right, 476, 44, dollars(got.at(-1)!), `fill="${colour}" ${bold} ${end}`)]
        : [0, ...got].map((n, i) =>
            text(
              right,
              476,
              44,
              dollars(n),
              `fill="${i ? colour : INK}" ${bold} ${end} ${during(i ? at[i - 1] : 0, i < at.length ? at[i] : 100)}`,
            ),
          )),
      `<g ${during(at.at(-1)!)}>${text(x + 20, 514, 23, `Last one: <tspan font-family="Consolas,Menlo,DejaVu Sans Mono,monospace">${run.loans.at(-1)![pool].tx.hash.slice(0, 16)}</tspan>`, `fill="${MUTED}"`)}</g>`,
    ].join("\n");
  };

  const body = [
    text(20, 48, 31, "The same false price hits two equal pools", bold),
    text(20, 92, 27, "Price of the token:", `fill="${MUTED}"`),
    text(250, 93, 31, `${normal}`, `${bold} ${during(0, PRICE)}`),
    text(250, 93, 31, `${bad}, up from ${normal}`, `fill="${PAID}" ${bold} ${during(PRICE)}`),
    column("open", 20),
    column("door", 410),
    text(20, 570, 26, `Real transactions on Stellar's test network, ${day(run.from)}.`, `fill="${MUTED}"`),
    text(20, 602, 26, "Test tokens. We set the false price. No bot was running.", `fill="${MUTED}"`),
  ].join("\n");
  const style = `<style>.s{animation-duration:${SECONDS}s;animation-iteration-count:3;animation-fill-mode:both}${[...rules.values()].join("")}@media (prefers-reduced-motion:reduce){.s{animation:none}}</style>`;
  const still = `<style>${[...rules]
    .filter(([name]) => !name.endsWith("-100"))
    .map(([name]) => `.${name}{opacity:0}`)
    .join("")}</style>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 620" font-family="Segoe UI,Helvetica Neue,Helvetica,Arial,sans-serif" fill="${INK}">
${moving ? style : still}
<rect x="1" y="1" width="798" height="618" rx="12" fill="#fff" stroke="${LINE}" stroke-width="2"/>
${body}
</svg>
`;
}
