// Ten simulated visitors take the tour of JUDGE.md at the same moment, each in a real browser. The rules and the results: scripts/ten-visitors/README.md
//   node visitors.ts plan               names a ledger that doesn't exist yet, waits for it, and draws from its hash
//   node visitors.ts visit <a|b>        sends the visitors of this machine. PLAN holds what plan printed
//   node visitors.ts links <folder>     opens every link the visitors saw, once
//   node visitors.ts table <folder>     counts the saved visits again and looks up every transaction on the test network
//   node visitors.ts unpack <file>      makes the folder of an older round again from its .jsonl, which holds one log per line
import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  chromium,
  devices,
  firefox,
  webkit,
  type BrowserContextOptions,
  type BrowserType,
  type LaunchOptions,
  type Locator,
  type Page,
} from "playwright";
import { cutOrCovered, stops, watch } from "./in-page.ts";
import { judge, liveFault, rec, type Judged, type Seen } from "./judge.ts";

export const SITE = process.env.SITE ?? "https://firebreak-stellar.vercel.app";
const OUT = process.env.OUT ?? "out";
/** Fixed v2.1 on the main network, the pool that JUDGE.md names. */
const POOL = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";
/** All ten press the big button within this many seconds, and nobody presses it more often than this. */
const WINDOW = 10,
  PRESSES = 3;

export interface Visitor {
  name: string;
  what: string;
  on: "a" | "b";
  type: BrowserType;
  screen: BrowserContextOptions;
  launch?: LaunchOptions;
  slow?: boolean;
  keyboard?: boolean;
}
const big = { viewport: { width: 1920, height: 1080 } };
export const VISITORS: Visitor[] = [
  { name: "chrome", what: "Chromium, big screen", on: "a", type: chromium, screen: big },
  { name: "firefox", what: "Firefox, big screen", on: "a", type: firefox, screen: big },
  { name: "safari", what: "WebKit (Safari's engine), big screen", on: "b", type: webkit, screen: big },
  { name: "iphone", what: "WebKit, iPhone 15", on: "b", type: webkit, screen: devices["iPhone 15"] },
  { name: "android", what: "Chromium, Pixel 7", on: "a", type: chromium, screen: devices["Pixel 7"] },
  { name: "tablet", what: "WebKit, iPad", on: "b", type: webkit, screen: devices["iPad (gen 7)"] },
  {
    name: "laptop",
    what: "Firefox, small laptop",
    on: "b",
    type: firefox,
    screen: { viewport: { width: 1280, height: 600 } },
  },
  // The numbers of "Slow 3G" in Chrome's own tools.
  { name: "slow", what: "Chromium, phone on slow 3G", on: "a", type: chromium, screen: devices["Pixel 5"], slow: true },
  {
    name: "keyboard",
    what: "Chromium, keyboard only",
    on: "a",
    type: chromium,
    screen: { viewport: { width: 1280, height: 800 } },
    keyboard: true,
  },
  // The browser's own setting for the size of text: 32 instead of 16.
  {
    name: "large-text",
    what: "Chromium, text at 200%, reduced motion",
    on: "b",
    type: chromium,
    screen: { viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" },
    launch: { args: ["--blink-settings=defaultFontSize=32,defaultFixedFontSize=26"] },
  },
];

export interface Plan {
  ledger: number;
  hash: string;
  press_at: number;
  offsets: Record<string, number>;
  twice: string[];
}
export interface Step {
  step: string;
  ok: boolean;
  seconds: number;
  note: string;
}
/** One press of the big button. Times are in seconds after the press. `said`: what the page told the visitor, and when. */
export interface Press {
  visit: 1 | 2;
  at: number;
  seconds: number;
  queue: number;
  label: string;
  said: [number, string][];
  seen: Seen | null;
}
export interface Visit {
  visitor: string;
  what: string;
  browser: string;
  usable: Record<string, number>;
  steps: Step[];
  presses: Press[];
  console: string[];
  failed: string[];
  layout: string[];
  unreachable: string[];
  links: [page: string, href: string, text: string][];
}
export interface Saved {
  machine: string;
  site: string;
  script: string;
  started: string;
  plan: Plan;
  visits: Visit[];
  judged?: Judged[];
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const utc = (ms = Date.now()) => `${new Date(ms).toISOString().slice(0, 19).replace("T", " ")} UTC`;
export const words = (e: unknown) =>
  String((e as Error)?.message ?? e)
    .split("\n")[0]
    .slice(0, 300);
const secs = (since: number) => Math.round((Date.now() - since) / 100) / 10;

async function plan() {
  const horizon = "https://horizon-testnet.stellar.org";
  const newest = async () =>
    (await (await fetch(`${horizon}/ledgers?order=desc&limit=1`)).json())._embedded.records[0].sequence as number;
  const now = await newest(),
    ledger = now + 3;
  console.log(
    `${utc()}: the newest ledger is ${now}. The draw is the hash of ledger ${ledger}, which doesn't exist yet.`,
  );
  let hash = "";
  while (!hash) {
    await sleep(2_000);
    const r = await fetch(`${horizon}/ledgers/${ledger}`);
    if (r.ok) hash = (await r.json()).hash;
  }
  const byte = (i: number) => parseInt(hash.slice(2 * i, 2 * i + 2), 16);
  const offsets = Object.fromEntries(VISITORS.map((v, i) => [v.name, Math.round((byte(i) / 256) * WINDOW * 10) / 10]));
  const twice = VISITORS.map((v, i) => [v.name, byte(10 + i)] as const)
    .sort((a, b) => a[1] - b[1])
    .slice(0, 2)
    .map(([n]) => n);
  const p: Plan = { ledger, hash, press_at: Date.now() + Number(process.env.MINUTES ?? 7) * 60_000, offsets, twice };
  console.log(
    `${utc()}: its hash is ${hash}. Everybody presses the big button within ${WINDOW} seconds after ${utc(p.press_at)}:`,
    offsets,
    "Two come back:",
    twice,
  );
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `plan=${JSON.stringify(p)}\n`);
}

/** Presses a button or a link the way this visitor would. Returns how often the keyboard visitor needed the Tab key. */
export async function press(v: Visitor, page: Page, target: Locator): Promise<number> {
  await target.waitFor({ timeout: 60_000 });
  if (v.keyboard) {
    const tabs = await tabTo(page, target);
    await page.keyboard.press("Enter");
    return tabs;
  }
  await (v.screen.hasTouch ? target.tap() : target.click());
  return 0;
}
async function tabTo(page: Page, target: Locator): Promise<number> {
  const el = (await target.elementHandle())!;
  for (let i = 0; i < 400; i++) {
    if (await el.evaluate((e) => e === document.activeElement)) return i;
    await page.keyboard.press("Tab");
  }
  throw new Error("the Tab key never got there");
}

export const ROB = /^try to steal$/i,
  AGAIN = /^(try again|do it again)$/i,
  BUSY = /running/i;
const robButton = (page: Page) =>
  page
    .getByRole("button", { name: ROB })
    .or(page.getByRole("button", { name: AGAIN }))
    .first();

/** Presses the big button and waits for the end, up to four minutes. */
export async function rob(v: Visitor, page: Page, visit: 1 | 2 = 1): Promise<Press> {
  const button = robButton(page);
  await button.waitFor({ timeout: 60_000 });
  const box = await (await button.elementHandle())!.evaluateHandle(
    (e) => e.closest("section") ?? document.querySelector("main")!,
  );
  const at = Date.now();
  await press(v, page, button);
  await page
    .getByRole("button", { name: BUSY })
    .first()
    .waitFor({ timeout: 10_000 })
    .catch(() => {});
  const done = page.getByRole("button", { name: AGAIN }).first();
  const over = await done.waitFor({ timeout: 240_000 }).then(
    () => true,
    () => false,
  );
  const end = Date.now();
  const said = ((await page.evaluate(() => (window as never as { __said: [number, string][] }).__said)) ?? [])
    .filter(([t]) => t >= at - 50 && t <= end + 500)
    .map(([t, s]) => [Math.round((t - at) / 100) / 10, s] as [number, string]);
  const seen = await box
    .evaluate((section) => ({
      said: section.querySelector("[role=status]")?.textContent?.trim() ?? "",
      rows: [...section.querySelectorAll("tr")].map((tr) =>
        [...tr.children].map((td) => ({
          text: (td as HTMLElement).innerText.trim(),
          tx: [...td.querySelectorAll('a[href*="/tx/"]')].map((a) => (a as HTMLAnchorElement).href.split("/tx/")[1]),
        })),
      ),
      links: [...section.querySelectorAll('a[href*="/tx/"]')].map(
        (a) => (a as HTMLAnchorElement).href.split("/tx/")[1],
      ),
    }))
    .catch(() => null);
  const queue = said.reduce(
    (n, [t, s], i) => (/your turn|another visitor (is|has)/i.test(s) ? n + (said[i + 1]?.[0] ?? secs(at)) - t : n),
    0,
  );
  return {
    visit,
    at,
    seconds: Math.round((end - at) / 100) / 10,
    queue: Math.round(queue * 10) / 10,
    label: over ? (await done.innerText()).trim() : "no end within 240 seconds",
    said,
    seen,
  };
}

export const LIVE = /throwaway test key|run every step again/i;
/** Presses the button of the live page and waits for the end, up to five minutes. `why`: what stands at the step where it stopped. */
export async function live(v: Visitor, page: Page): Promise<{ text: string; why: string }> {
  await press(v, page, page.getByRole("button", { name: LIVE }).first());
  await page.waitForTimeout(1_000);
  const end = page.getByText(/^(All steps ran|It stopped at a step)/).first();
  await end.waitFor({ timeout: 300_000 });
  return { text: await end.innerText(), why: (await page.locator(".try p.bad").allInnerTexts()).join(" | ") };
}

/** On the emergency stop's page: the dry run has to reach its second picture by itself. */
export async function dryRun(v: Visitor, page: Page): Promise<string> {
  await press(v, page, page.getByRole("button", { name: /^play dry run/i }));
  const at = Date.now(),
    picture = page.locator(".story-copy .tour-tag");
  await picture
    .filter({ hasText: /^\s*02/ })
    .waitFor({ timeout: 15_000 })
    .catch(async () => {
      throw new Error(`the dry run stands still at ${(await picture.innerText()).replace(/\s+/g, " ")}`);
    });
  return `picture 2 after ${secs(at)} s`;
}

/** Two at a time on each machine ask the main network: its public servers limit how much one address may ask. */
let asking = 0;
async function inTurn<T>(job: () => Promise<T>): Promise<T> {
  while (asking >= 2) await sleep(500);
  asking++;
  try {
    return await job();
  } finally {
    asking--;
  }
}

/** The site asks one main network server first and a spare one second. Our recorders need the first, so only two of the ten really ask it. The others are answered by a third one. */
const FIRST = "https://mainnet.sorobanrpc.com/**",
  THIRD = "https://soroban-rpc.mainnet.stellar.gateway.fm";
const spare = async (v: Visitor, page: Page, on: boolean) => {
  if (["firefox", "safari"].includes(v.name)) return;
  if (on)
    await page.route(FIRST, async (route) => {
      // Firefox also takes zstd, which route.fetch can't unpack.
      const r = await route.fetch({ url: THIRD, headers: { ...route.request().headers(), "accept-encoding": "gzip" } });
      await route.fulfill({
        status: r.status(),
        headers: { "access-control-allow-origin": "*" },
        contentType: "application/json",
        body: await r.text(),
      });
    });
  else await page.unroute(FIRST);
};

/** A browser for this visitor, with everything that goes wrong written down. */
export async function open(v: Visitor, visit: Pick<Visit, "console" | "failed">) {
  const browser = await v.type.launch(v.launch);
  const context = await browser.newContext(v.screen);
  const page = await context.newPage();
  await listen(page, visit);
  if (v.slow) {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 2000,
      downloadThroughput: 50_000,
      uploadThroughput: 50_000,
    });
  }
  return { browser, context, page };
}
export async function listen(page: Page, visit: Pick<Visit, "console" | "failed">) {
  const where = () => page.url().split("#")[1] ?? "/",
    short = (url: string) => url.replace(/\?.*/, "?…").slice(0, 160);
  await page.addInitScript(watch);
  page.on(
    "console",
    (m) => m.type() === "error" && visit.console.push(`${utc()} ${where()}: ${m.text().slice(0, 300)}`),
  );
  page.on("pageerror", (e) => visit.console.push(`${utc()} ${where()}: ${words(e)}`));
  page.on("requestfailed", (r) =>
    visit.failed.push(`${utc()} ${where()}: ${r.method()} ${short(r.url())} ${r.failure()?.errorText}`),
  );
  page.on("response", async (r) => {
    const at = `${utc()} ${where()}: ${r.request().method()} ${short(r.url())} answered ${r.status()}`,
      rpc = r.request().method() === "POST";
    const body = rpc || r.status() >= 400 ? await r.text().catch((e) => `(no body: ${words(e)})`) : "";
    if (r.status() >= 400 || (rpc && !/^\s*\{/.test(body))) visit.failed.push(`${at} ${body.slice(0, 120)}`);
  });
}

/** The whole tour without pressing anything that uses the shared test pools. */
const LOOK = process.env.LOOK === "true";

/** The site's host can put a page of its own in front that checks for robots. We don't try to pass it: the visitor leaves, nobody else on this machine starts, and the visit says nothing about our site. */
export const CHECKPOINT = "met the host's checkpoint for robots",
  stopped = (r: { headers(): Record<string, string> }) => "x-vercel-mitigated" in r.headers();
let closed = false;

async function tour(v: Visitor, plan: Plan): Promise<Visit> {
  const visit: Visit = {
    visitor: v.name,
    what: v.what,
    browser: "",
    usable: {},
    steps: [],
    presses: [],
    console: [],
    failed: [],
    layout: [],
    unreachable: [],
    links: [],
  };
  if (closed) return { ...visit, steps: [{ step: "start page", ok: false, seconds: 0, note: CHECKPOINT }] };
  const { browser, page } = await open(v, visit);
  let met = false;
  page.on("response", (r) => {
    if (stopped(r)) {
      met = closed = true;
      void browser.close();
    }
  });
  visit.browser = `${v.type.name()} ${browser.version()}`;
  const button = (name: RegExp) => page.getByRole("button", { name }).first();
  const heading = () => page.locator("main h1").first().waitFor({ timeout: 90_000 });
  /** Every step is tried, whatever happened before it. Afterwards the page is looked at. */
  const step = async (name: string, job: () => Promise<string | void>, look = true) => {
    if (met) return;
    const at = Date.now();
    let ok = true,
      note: string;
    try {
      note = (await job()) ?? "";
    } catch (e) {
      ok = false;
      note = met ? CHECKPOINT : words(e);
    }
    visit.steps.push({ step: name, ok, seconds: secs(at), note });
    console.log(`${utc()} ${v.name}: ${name} ${ok ? "ok" : "FAILED"} ${secs(at)} s ${note}`);
    if (!look || met) return;
    try {
      // Some parts only show up when the visitor gets there.
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += innerHeight / 2) {
          scrollTo(0, y);
          await new Promise((r) => setTimeout(r, 60));
        }
        await new Promise((r) => setTimeout(r, 1000));
        scrollTo(0, 0);
      });
      await page.screenshot({
        path: join(OUT, "shots", `${v.name}-${name.replaceAll(" ", "-")}.jpg`),
        fullPage: true,
        type: "jpeg",
        quality: 50,
        scale: "css",
        timeout: 60_000,
      });
      for (const fault of await page.evaluate(cutOrCovered)) visit.layout.push(`${name}: ${fault}`);
      for (const [href, text] of await page.$$eval("a[href]", (as) =>
        as.map((a) => [a.getAttribute("href")!, (a as HTMLElement).innerText.trim().slice(0, 60)] as const),
      ))
        visit.links.push([name, href, text]);
      if (v.keyboard) for (const el of await stops(page)) visit.unreachable.push(`${name}: ${el}`);
    } catch (e) {
      visit.layout.push(`${name}: could not be looked at: ${words(e)}`);
    }
  };
  const go = async (hash: string) => {
    const at = Date.now(),
      name = (h = "") => h.split("/")[1] ?? "",
      from = page.url().split("#")[1];
    // From one page to another inside the site, the old heading must be gone first.
    const old =
      from !== undefined && name(from) !== name(hash)
        ? await page
            .locator("main h1")
            .first()
            .innerText()
            .catch(() => "")
        : "";
    await page.goto(`${SITE}/${hash}`, { timeout: 120_000, waitUntil: "commit" });
    if (old) await page.locator("main h1").filter({ hasNotText: old }).first().waitFor({ timeout: 90_000 });
    await heading();
    return at;
  };
  const pressRob = async (nth: 1 | 2, first?: number) => {
    await robButton(page).waitFor({ timeout: 90_000 });
    if (first) await sleep(first - Date.now());
    const mine: Press[] = [];
    do {
      if (mine.length) await sleep(5_000); // reads the sentence
      const p = await rob(v, page, nth);
      mine.push(p);
      visit.presses.push(p);
    } while (/try again/i.test(mine.at(-1)!.label) && mine.length < PRESSES);
    const last = mine.at(-1)!;
    if (!/do it again/i.test(last.label))
      throw new Error(`${mine.length} presses, no result: ${last.seen?.said || last.label}`);
    return `result after ${mine.length} press${mine.length > 1 ? "es" : ""}, ${secs(mine[0].at)} s: ${last.seen?.said}`;
  };

  await step("start page", async () => {
    const at = await go("");
    await page.getByRole("button").or(page.getByRole("link")).first().waitFor();
    visit.usable["start page"] = secs(at);
    await page.getByRole("heading", { name: "Who needs it?" }).waitFor();
  });
  await step("recorded attack", async () => {
    // The new start page has a link that plays it at once.
    const link = page.getByRole("link", { name: /^play the recorded attack/i }),
      direct = await link.count();
    const at = direct ? Date.now() : await go("#/replay");
    if (direct) await press(v, page, link);
    await button(/play.*(both pools|again)|^play/i).waitFor({ timeout: 90_000 });
    visit.usable["recorded attack"] = secs(at);
    if (!direct) await press(v, page, button(/play/i));
    const end = page.getByText(/it is over/i).first();
    await end.waitFor({ timeout: 90_000 });
    return end.innerText();
  });
  await step("thief page", async () => {
    const at = await go("#/rob");
    await button(ROB).waitFor({ timeout: 60_000 });
    visit.usable["thief page"] = secs(at);
  });
  if (!LOOK) await step("try to steal", () => pressRob(1, plan.press_at + plan.offsets[v.name] * 1000));
  await step(
    "attack log",
    async () => {
      await go("#/door");
      const log = page.locator("section", { has: page.getByRole("heading", { name: /attack log/i }) }).first();
      await log.scrollIntoViewIfNeeded({ timeout: 10_000 });
      const text = await log.innerText();
      if (/can't be read right now/.test(text)) throw new Error("the newest count could not be read");
      const [, shown] = text.match(/attacked the pool with Firebreak ([\d,]+) times/) ?? [];
      if (!shown) throw new Error("no count of the attacks");
      return `${shown} attacks, ${text.match(/Counted on [^.]*/)?.[0] ?? "no date"}`;
    },
    false,
  );
  await spare(v, page, true);
  await step("check a pool", () =>
    inTurn(async () => {
      const at = await go("#/check");
      const field = page.getByRole("textbox").first();
      visit.usable["check a pool"] = secs(at);
      if (v.keyboard) {
        await tabTo(page, field);
        await page.keyboard.type(POOL);
        await page.keyboard.press("Enter");
      } else {
        await field.fill(POOL);
        await press(v, page, button(/^check$/i));
      }
      const answer = page.getByText(/^(Our lock|We can't tell if our lock|We couldn't read mainnet)/).first();
      await answer.waitFor({ timeout: 90_000 });
      await page.getByText("Reading the price sources").waitFor({ state: "hidden", timeout: 60_000 });
      const text = (await answer.innerText()).split("\n")[0];
      if (!/^Our lock fits this pool/.test(text)) throw new Error(text);
      await page
        .getByText(/^This pool could install the emergency stop/)
        .first()
        .waitFor({ timeout: 10_000 });
      return text;
    }),
  );
  if (v.name === "chrome" || v.name === "iphone")
    await step("BLNT Fixed", () =>
      inTurn(async () => {
        await go("#/check");
        const at = Date.now();
        await press(v, page, page.getByRole("link", { name: "BLNT Fixed", exact: true }));
        // The section that names this pool: the answer about the pool before it must not count.
        const section = page.locator("section[aria-labelledby=answer]", {
          has: page.locator('a[href*="CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7"]'),
        });
        await section.or(page.getByText("We couldn't read mainnet")).first().waitFor({ timeout: 90_000 });
        await page.getByText("Reading the price sources").waitFor({ state: "hidden", timeout: 60_000 });
        const text = await page.locator("main").innerText(),
          missing = text.match(
            /Some of the pool couldn't be read|We couldn't read .*|The price sources didn't load/,
          )?.[0];
        if (missing) throw new Error(missing);
        const lock = (await section.innerText()).match(/^Our lock .*|^We can't tell .*/m)?.[0] ?? "";
        if (!/^Our lock fits this pool/.test(lock)) throw new Error(lock || "no answer about the lock");
        return `${lock} (whole answer after ${secs(at)} s)`;
      }),
    );
  await step("live page", async () => {
    const at = await go("#/live");
    await button(LIVE).waitFor({ timeout: 60_000 });
    visit.usable["live page"] = secs(at);
    if (LOOK) return "only looked at";
    for (let i = 1; ; i++) {
      const { text, why } = await live(v, page);
      if (/^All steps ran/.test(text)) return `press ${i}: ${text}`;
      visit.steps.push({ step: `live page, press ${i} stopped`, ok: true, seconds: secs(at), note: why });
      if (i === PRESSES) throw new Error(`${text} ${why}`);
      await sleep(5_000);
    }
  });
  await step("proof page", () =>
    inTurn(async () => {
      const at = await go("#/proof");
      const all = button(/check all/i);
      await all.waitFor({ timeout: 60_000 });
      visit.usable["proof page"] = secs(at);
      let answers = 0;
      const count = (r: { request(): { method(): string }; ok(): boolean }) => {
        if (r.request().method() === "POST" && r.ok()) answers++;
      };
      page.on("response", count);
      const claims = (await all.innerText()).match(/\d+/)?.[0];
      await press(v, page, all);
      const end = page.getByText(/\d+ confirmed, \d+ failed/).first();
      await end.waitFor({ timeout: 240_000 });
      page.off("response", count);
      const text = `${await end.innerText()} ${answers} answers from the networks' servers`;
      if (!answers) throw new Error(`${text}: it asked nobody`);
      if (!text.startsWith(`${claims} confirmed, 0 failed, 0 `))
        throw new Error(
          `${text} ${(await page.locator(".claims li", { has: page.locator(".badge.fail, .badge.unknown") }).allInnerTexts()).join(" | ").replace(/\s+/g, " ").slice(0, 500)}`,
        );
      return text;
    }),
  );
  await spare(v, page, false);
  await step("policy slider", async () => {
    const at = await go("#/policy");
    const slider = page.getByRole("slider").first(),
      result = page.locator("section[aria-labelledby=modes], section[aria-labelledby=list]");
    await result.last().waitFor({ timeout: 90_000 });
    visit.usable["policy slider"] = secs(at);
    // The number at the slider changes by itself. What counts is that the rule ran again and found something else.
    const read = async () => (await result.allInnerTexts()).join("\n"),
      before = await read();
    const row = (t: string) =>
      ["Incidents recorded", "Time stopped in total"]
        .map((r) => t.match(new RegExp(`${r}.*`))?.[0].replace(/\s+/g, " "))
        .join(", ");
    if (v.keyboard) {
      await tabTo(page, slider);
      await page.keyboard.press("Home");
    } else {
      await slider.scrollIntoViewIfNeeded();
      const b = (await slider.boundingBox())!,
        y = b.height / 2;
      if (v.screen.hasTouch) await slider.tap({ position: { x: 2, y } });
      else {
        await page.mouse.move(b.x + b.width / 2, b.y + y);
        await page.mouse.down();
        await page.mouse.move(b.x + 2, b.y + y, { steps: 5 });
        await page.mouse.up();
      }
    }
    await sleep(1_000);
    const after = await read(),
      at1 = await slider.getAttribute("aria-valuetext");
    if (after === before) throw new Error(`the slider stands at ${at1}, the result is the same: ${row(before)}`);
    return `${row(before)} -> at ${at1}: ${row(after)}`;
  });
  await step("limits", async () => {
    visit.usable.limits = secs(await go("#/limits"));
  });
  if (["chrome", "safari", "iphone"].includes(v.name))
    await step("emergency stop", async () => {
      await go("#/overview");
      await press(v, page, page.locator("main").getByRole("link", { name: "emergency stop", exact: true }));
      return dryRun(v, page);
    });
  if (!LOOK && plan.twice.includes(v.name))
    await step("second visit", async () => {
      await page.goto("about:blank");
      visit.usable["start page, second time"] = secs(await go(""));
      await go("#/rob");
      return pressRob(2);
    });
  await browser.close();
  return visit;
}

async function visit(machine: string) {
  mkdirSync(join(OUT, "shots"), { recursive: true });
  const plan: Plan = JSON.parse(process.env.PLAN!),
    started = Date.now();
  const answer = await fetch(SITE);
  if (answer.headers.has("x-vercel-mitigated")) throw new Error(`${CHECKPOINT}: nobody starts`);
  const script = (await answer.text()).match(/assets\/index-[\w-]+\.js/)?.[0] ?? "unknown";
  console.log(`${utc()}: ${SITE} serves ${script}`);
  const visits = await Promise.all(
    VISITORS.filter((v) => v.on === machine).map(async (v) => {
      // One after another, on both machines together: a crowd that loads the site in one moment looks like an attack to its host.
      await sleep(Math.max(started, plan.press_at - 390_000) + VISITORS.indexOf(v) * 25_000 - Date.now());
      return tour(v, plan);
    }),
  );
  const saved: Saved = {
    machine,
    site: process.env.VERSION ?? SITE,
    script,
    started: new Date(started).toISOString(),
    plan,
    visits,
  };
  writeFileSync(join(OUT, `${machine}.json`), JSON.stringify(saved, null, 1) + "\n");
}

export const load = (folder: string): Saved[] =>
  ["a.json", "b.json"]
    .filter((f) => readdirSync(folder).includes(f))
    .map((f) => JSON.parse(readFileSync(join(folder, f), "utf8")));

/** Every link once, a few at a time. Links into the site must not end up on the start page. */
async function links(folder: string) {
  const all = new Map<string, string>();
  for (const s of load(folder))
    for (const visit of s.visits)
      for (const [page, href, text] of visit.links) if (!all.has(href)) all.set(href, `${page}: "${text}"`);
  const bad: string[] = [],
    outside = [...all.keys()].filter((h) => /^https?:/.test(h)),
    inside = [...all.keys()].filter((h) => h.startsWith("#")),
    files = [...all.keys()].filter((h) => h.startsWith("/"));
  const get = async (url: string) => {
    for (let i = 1; ; i++) {
      const status = await fetch(url, {
        signal: AbortSignal.timeout(20_000),
        headers: new URL(url).origin === new URL(SITE).origin ? {} : { "user-agent": "Mozilla/5.0 (link check)" },
      }).then(
        (r) => r.status,
        () => 0,
      );
      if (status && status !== 429 && status < 500) return status;
      if (i === 4) return status;
      await sleep(5_000 * i);
    }
  };
  // The explorer is one page for every address, so its answer says nothing. The transactions are looked up on the network itself, by `table`.
  const asked = [...outside.filter((h) => !h.startsWith("https://stellar.expert/")), ...files.map((f) => SITE + f)];
  const queue = [...asked];
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      for (let u; (u = queue.shift());) {
        const s = await get(u);
        if (s >= 400 || !s)
          bad.push(`${u} answered ${s || "nothing"} (${all.get(u) ?? all.get(u.slice(SITE.length))})`);
        await sleep(300);
      }
    }),
  );
  const browser = await chromium.launch(),
    page = await browser.newPage();
  const first = await page.goto(SITE);
  if (first && stopped(first)) throw new Error(CHECKPOINT);
  const h1 = page.locator("main h1").first(),
    start = await h1.innerText();
  for (const h of inside) {
    // Inside the open page, so that the site is loaded only once.
    await page.evaluate((to) => {
      location.hash = to;
    }, h);
    await sleep(1_500);
    await h1.waitFor();
    if (!/^#\/?(overview(\/.*)?)?$/.test(h) && (await h1.innerText()) === start)
      bad.push(`${h} shows the start page (${all.get(h)})`);
  }
  await browser.close();
  const result = {
    checked: asked.length + inside.length,
    not_checked: outside.length - asked.length + files.length,
    bad,
  };
  console.log(result);
  writeFileSync(join(folder, "links.json"), JSON.stringify(result, null, 1) + "\n");
}

async function table(folder: string) {
  const saved = load(folder),
    lines: string[] = [],
    faults: string[] = [];
  const say = (s = "") => {
    lines.push(s);
    console.log(s);
  };
  const { plan, script } = saved[0],
    all = saved.flatMap((s) => s.visits),
    judged: Judged[] = [];
  const met = all.filter((v) => v.steps.some((s) => s.note === CHECKPOINT)).map((v) => v.visitor);
  const visits = all
    .map((v) => ({ ...v, steps: v.steps.filter((s) => s.note !== CHECKPOINT) }))
    .filter((v) => v.steps.length);
  const pressed = visits.flatMap((v) => v.presses.slice(0, 1).map((p) => p.at));
  say(
    `Site: ${saved[0].site}, ${script}. The draw: ledger ${plan.ledger}, hash ${plan.hash}.${pressed.length ? ` The first presses came within ${Math.ceil((Math.max(...pressed) - Math.min(...pressed)) / 1000)} seconds, from ${utc(Math.min(...pressed))} on.` : ""}`,
  );
  say();
  say(
    "| Visitor | Steps passed | Start page usable after | Big button: end of the first press | Presses until a true result | From the first press to the result | Of that, waiting for a turn | Console errors | Cut off or covered |",
  );
  say("|---|---|---|---|---|---|---|---|---|");
  for (const v of visits) {
    const mine: (Judged & { of: Press })[] = [];
    for (const [i, p] of v.presses.entries())
      mine.push({ visitor: v.visitor, press: i + 1, visit: p.visit, ...(await judge(p)), of: p });
    judged.push(...mine.map(({ of, ...j }) => j));
    const first = mine.filter((j) => j.visit === 1),
      good = first.findIndex((j) => j.outcome === "true result"),
      steps = v.steps.filter((s) => !/stopped$/.test(s.step));
    const until = first.slice(0, good < 0 ? undefined : good + 1),
      end = until.at(-1)?.of;
    say(
      `| ${v.what} | ${steps.filter((s) => s.ok).length} of ${steps.length} | ${v.usable["start page"] ?? "-"} s | ${first[0]?.outcome ?? "never pressed"} | ${good < 0 ? `none in ${first.length}` : good + 1} | ${good < 0 ? "-" : `${Math.round((end!.at - first[0].of.at) / 1000 + end!.seconds)} s`} | ${Math.round(until.reduce((n, j) => n + j.of.queue, 0))} s | ${v.console.length} | ${v.layout.length} |`,
    );
    for (const s of steps.filter((s) => !s.ok)) faults.push(`${v.visitor}, ${s.step}: ${s.note}`);
    for (const j of mine.filter((j) => j.outcome !== "true result"))
      faults.push(`${v.visitor}, press ${j.press}: ${j.outcome}. ${j.why}`);
  }
  const count = (o: Judged["outcome"]) => judged.filter((j) => j.outcome === o).length;
  say();
  say(
    `${judged.length} presses: ${count("true result")} ended with a true result, ${count("told to try again")} with a sentence that says to try again, ${count("failure")} with a failure. Of the ${visits.length} first presses ${judged.filter((j) => j.press === 1 && j.outcome === "true result").length} gave one.`,
  );
  const ran = visits.flatMap((v) => v.steps.filter((s) => s.step === "live page" && s.ok && /^press/.test(s.note)));
  say();
  // The page's own sentence is not enough: the loan it says was refused has to be on the test network.
  // The page also links its own recorded transactions. Those stand on everybody's page, a visitor's own on one.
  const shown = (v: Visit) => [
    ...new Set(
      v.links
        .filter(([page, href]) => page === "live page" && href.includes("/testnet/tx/"))
        .map(([, href]) => href.split("/tx/")[1]),
    ),
  ];
  const everywhere = visits.flatMap(shown);
  let confirmed = 0;
  for (const v of visits.filter((v) => ran.some((s) => v.steps.includes(s)))) {
    const why = await liveFault(shown(v).filter((h) => everywhere.filter((e) => e === h).length === 1));
    if (why) faults.push(`${v.visitor}, live page: it says that all steps ran, but ${why}`);
    else confirmed++;
  }
  say(
    `Live page: ${ran.length} of ${visits.length} finished within ${PRESSES} presses, ${ran.filter((s) => s.note.startsWith("press 1:")).length} at the first one. The test network confirms the bad price and the refused loan of ${confirmed}.`,
  );
  say();
  if (met.length) say(`${met.join(", ")} ${CHECKPOINT}. What they missed is not counted.\n`);
  for (const f of faults) say(`- ${f}`);
  writeFileSync(join(folder, "judged.json"), JSON.stringify(judged, null, 1) + "\n");
  writeFileSync(
    join(folder, "pools.json"),
    JSON.stringify(
      { contracts: rec.contracts, loans: rec.loans, small_loan: rec.small_loan, prices: rec.prices },
      null,
      1,
    ) + "\n",
  );
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
}

if (import.meta.main) {
  const [command, arg = ""] = process.argv.slice(2);
  if (command === "plan") await plan();
  else if (command === "visit") await visit(arg);
  else if (command === "links") await links(arg);
  else if (command === "table") await table(arg);
  else if (command === "unpack") {
    const folder = arg.replace(/\.jsonl$/, "");
    if (folder === arg) throw new Error("unpack needs a .jsonl file");
    mkdirSync(folder);
    for (const line of readFileSync(arg, "utf8").trimEnd().split("\n")) {
      const { file, content } = JSON.parse(line);
      writeFileSync(join(folder, file), JSON.stringify(content, null, 1) + "\n");
    }
  } else throw new Error("plan, visit <a|b>, links <folder>, table <folder> or unpack <file>");
}
