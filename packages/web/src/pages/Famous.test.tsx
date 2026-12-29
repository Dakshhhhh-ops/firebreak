import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { compute } from "../../../../eval/attacks-elsewhere/count.ts";
import { calculated, type Case, crashOf, DATA } from "../lib/famous";
import { Famous, millions, outcome, Picture, said } from "./Famous";

const d = DATA!,
  rows = compute().rows,
  find = (id: string) => d.cases.find((c) => c.id === id)!;
const text = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
const answers = (c: Case) => calculated(c.asks, d.policy),
  end = (c: Case) => outcome(c, answers(c), d.policy.max_dev_bps);

test("before a press the list has all 20, the losses not folded, and every tag is the count's", () => {
  const html = renderToStaticMarkup(<Famous />),
    list = html.slice(html.indexOf('id="cases"')),
    t = text(html);
  expect(list).not.toContain("<details");
  for (const { c, v } of rows) {
    const at = list.indexOf(
      `<strong>${c.protocol}</strong> <small>${new Date(find(c.id).date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`,
    );
    expect([c.id, at > 0]).toEqual([c.id, true]);
    const item = text(list.slice(at, list.indexOf("</button>", at)));
    expect(item).toContain(millions(c.loss_usd));
    expect([c.id, /No prices found|Refused|Lock paid|\d+ of \d+ refused/.exec(item)![0]]).toEqual([
      c.id,
      c.prices !== "real"
        ? "No prices found"
        : v.answer === "refused by the jump rule"
          ? v.loans!.every((l) => l.refused)
            ? "Refused"
            : `${v.loans!.filter((l) => l.refused).length} of ${v.loans!.length} refused`
          : "Lock paid",
    ]);
  }
  expect(t).toContain("It is not the whole lock. It refuses 14, 4 of them only in part, and lets 2 through.");
  expect(t).toContain("14 refused, 4 of them only in part. 2 where our lock paid, 4 without prices.");
  expect(t).toContain(
    "None of these protocols used our lock. Only YieldBlox was on Stellar. We assume that somebody had stored each price every five minutes",
  );
  for (const tag of ["17 of 18", "27 of 28", "138 of 187", "4 of 5"]) expect(t).toContain(`${tag} refused`);
  const sums = [...text(list).matchAll(/\$([\d.]+) million/g)].map((m) => +m[1]);
  expect(sums).toHaveLength(20);
  expect(sums).toEqual([...sums].sort((a, b) => b - a));
  expect(t).toContain("422 refused");
  expect(t).toContain("The rule would have refused 5 of 1,023.");
});

test("a theft without prices gets no button and no answer", () => {
  for (const c of d.cases.filter((x) => !x.asks.length)) {
    const t = renderToStaticMarkup(<Famous arg={c.id} />);
    expect(t).toContain("No prices found, so there is nothing to run.");
    expect(t).not.toMatch(/button class="primary"|class="duel"/);
  }
});

test("the sentence after a run: refused, partly refused, paid, and the crash", () => {
  expect(end(find("cream-2021-10"))).toBe(
    "Our lock refused. The price was up to 100% away from the middle of the 19 prices before it. The limit is 7.5%.",
  );
  expect(end(find("warp-2020-12"))).toBe(
    "Our lock refused 4 of 5 price checks. The rest got through. The limit is 7.5%.",
  );
  expect(end(find("blizz-2022-05"))).toContain("Our lock refused 138 of 187 loans, with 91.7% of the money.");
  for (const id of ["uwu-2024-06", "venus-2022-05"]) expect(end(find(id))).toMatch(/^Our lock paid too\./);
  expect(end(crashOf(d))).toBe(
    "Our lock lends for 567 honest loans and refuses 422. We count all of those as false alarms: the coin really crashed, and its price moved faster than our limit of 7.5%.",
  );
});

test("the picture shows a result only when the run is over, and never a sum that the lock would have saved", () => {
  const c = find("moola-2022-10"),
    show = (part: number) => text(renderToStaticMarkup(<Picture c={c} answers={answers(c)} part={part} />));
  expect(show(0.5)).toContain("Not run yet");
  expect(show(1)).toMatch(/Paid It paid 28 loans Mostly refused 27 of 28 loans refused/);
  for (const x of d.cases.filter((x) => x.asks.length)) {
    const t = text(renderToStaticMarkup(<Picture c={x} answers={answers(x)} part={1} />));
    expect([x.id, /million|NaN|Infinity|undefined|null/.test(t)]).toEqual([x.id, false]);
  }
});

test("prices from a fraction of a cent to more than a billion billion", () => {
  expect([
    said(0.000279299, "ETH"),
    said(1.3737829848e18, "dollars"),
    said(20926.79, "dollars"),
    said(1, "times its price before"),
  ]).toEqual(["0.0002793 ETH", "$1.4 × 10¹⁸", "$20,930", "1×"]);
});
