// The routes that have no test of their own: each one renders from the build's data alone, with no network (effects don't run here).
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Resilience } from "../experiments/Resilience";
import { Risk } from "../experiments/Risk";
import { Archive, GROUPS } from "./Archive";
import { Earlier } from "./Earlier";
import { Evidence } from "./Evidence";
import { Home } from "./Home";
import { Live } from "./Live";
import { Policy } from "./Policy";
import { Stop } from "./Stop";

const pages = {
  replay: <Home arg="" />,
  evidence: <Evidence arg="" />,
  live: <Live />,
  policy: <Policy />,
  stop: <Stop arg="" />,
  risk: <Risk />,
  resilience: <Resilience />,
};

for (const [route, page] of Object.entries(pages))
  test(`#/${route} renders with text in it`, () => {
    const html = renderToStaticMarkup(page);
    expect(
      html
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim().length,
    ).toBeGreaterThan(100);
    expect(html).not.toMatch(/undefined|NaN/);
  });

test("the archive links every page it lists, by the name the menu gives it", () => {
  const keys = GROUPS.flatMap(([, p]) => p.map(([k]) => k)),
    html = renderToStaticMarkup(<Archive names={Object.fromEntries(keys.map((k) => [k, `Name of ${k}`]))} />);
  for (const k of keys) {
    expect(html).toContain(`href="#/${k}"`);
    expect(html).toContain(`Name of ${k}`);
  }
});

test("the page of earlier versions links each one it is given", () => {
  const html = renderToStaticMarkup(
    <Earlier
      pages={[
        ["stop", "Emergency stop"],
        ["live", "Live"],
      ]}
    />,
  );
  expect(html).toContain('href="#/stop"');
  expect(html).toContain("Emergency stop");
  expect(html).toContain('href="#/live"');
});
