// What runs inside the visited page: it only looks.
import type { Page } from "playwright";

/** Writes down every sentence the page tells the visitor, with the time. */
export function watch() {
  const said: [number, string][] = ((window as never as { __said: [number, string][] }).__said = []),
    last = new WeakMap<Element, string>();
  const look = () => {
    for (const el of document.querySelectorAll("[role=status], [aria-live]")) {
      const text = el.textContent?.trim().replace(/\s+/g, " ") ?? "";
      if (last.get(el) === text) continue;
      last.set(el, text);
      if (text) said.push([Date.now(), text]);
    }
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true });
}

/** Text that ends outside the window or its box, and text that lies on other text. Tables that can be scrolled sideways are fine. */
export function cutOrCovered(): string[] {
  const width = document.documentElement.clientWidth,
    faults = new Set<string>();
  const wide = document.documentElement.scrollWidth - width;
  if (wide > 0) {
    const free = (e: Element | null): boolean =>
      !e || e === document.body || (getComputedStyle(e).overflowX === "visible" && free(e.parentElement));
    const by = [...document.querySelectorAll("body *")]
      .filter((e) => e.getBoundingClientRect().right > width + 0.5 && free(e.parentElement))
      .at(-1);
    faults.add(
      `the page is ${wide} px too wide${by ? `, up to ${Math.round(by.getBoundingClientRect().right)} px by <${by.tagName.toLowerCase()} class="${by.getAttribute("class") ?? ""}">` : ""}`,
    );
  }
  // What sticks to the edge of the window covers only what the visitor can scroll out from under it. So it is judged in its own place, at the end of what it belongs to.
  const stuck = [...document.querySelectorAll<HTMLElement>("body *")]
    .filter((e) => getComputedStyle(e).position === "sticky")
    .map((e) => [e, e.style.position] as const);
  for (const [e] of stuck) e.style.position = "static";
  const boxes: { x1: number; x2: number; y1: number; y2: number; node: Text; text: string }[] = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode as Text,
      el = node.parentElement,
      text = node.data.trim().slice(0, 50);
    if (
      !text ||
      !el ||
      el.closest("script, style, noscript, select, svg, .skip") ||
      !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
      continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    next: for (const r of range.getClientRects()) {
      if (r.width < 2 || r.height < 2) continue;
      for (let p: HTMLElement | null = el; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p),
          b = p.getBoundingClientRect();
        if (s.position === "fixed") continue next;
        const out = r.right > b.right + 2 || r.left < b.left - 2,
          over = r.bottom > b.bottom + r.height / 3 || r.top < b.top - r.height / 3;
        if (/auto|scroll/.test(s.overflowX) && out) continue next; // the visitor can scroll there
        if (/auto|scroll/.test(s.overflowY) && over) continue next;
        if (/hidden|clip/.test(s.overflowX + s.overflowY) && (out || over)) {
          if (b.width > 2 && b.height > 2) faults.add(`cut off: "${text}"`); // smaller boxes hold text for screen readers
          continue next;
        }
      }
      if (r.left < -1 || r.right > width + 1) faults.add(`outside the window: "${text}"`);
      // Lines stand closer than their boxes are high, so only the middle half counts.
      boxes.push({ x1: r.left, x2: r.right, y1: r.top + r.height / 4, y2: r.bottom - r.height / 4, node, text });
    }
  }
  boxes.sort((a, b) => a.y1 - b.y1);
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length && boxes[j].y1 < boxes[i].y2 - 1; j++) {
      const a = boxes[i],
        b = boxes[j];
      if (a.node !== b.node && Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 3)
        faults.add(`"${a.text}" lies on "${b.text}"`);
    }
  for (const [e, was] of stuck) e.style.position = was;
  return [...faults].slice(0, 20);
}

/** Goes through the page with the Tab key alone. Returns what can be clicked but was never reached, and what shows no mark when it is reached. */
export async function stops(page: Page): Promise<string[]> {
  type W = { __left: Set<Element>; __bare: Set<string> };
  await page.evaluate(() => {
    const w = window as never as W;
    w.__left = new Set(
      [...document.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, summary")].filter(
        (e) => !(e as HTMLButtonElement).disabled && e.checkVisibility({ visibilityProperty: true }),
      ),
    );
    w.__bare = new Set();
    (document.activeElement as HTMLElement | null)?.blur();
    scrollTo(0, 0);
  });
  for (let i = 0, body = 0; i < 600 && body < 2; i++) {
    await page.keyboard.press("Tab");
    const [left, nowhere] = await page.evaluate(() => {
      const w = window as never as W,
        e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body) return [w.__left.size, true] as const;
      const s = getComputedStyle(e);
      // The mark of a slider sits on its thumb, which a script can't see.
      if (
        w.__left.has(e) &&
        (e as HTMLInputElement).type !== "range" &&
        s.outlineStyle === "none" &&
        s.boxShadow === "none"
      )
        w.__bare.add(
          `no mark around "${e.innerText?.trim().slice(0, 40) || e.getAttribute("aria-label") || e.tagName}"`,
        );
      w.__left.delete(e);
      // The Tab key stops once in a group of radio buttons. The arrow keys do the rest.
      if (e instanceof HTMLInputElement && e.type === "radio")
        for (const o of [...w.__left]) if (o instanceof HTMLInputElement && o.name === e.name) w.__left.delete(o);
      return [w.__left.size, false] as const;
    });
    if (!left) break;
    if (nowhere) body++;
  }
  return page.evaluate(() => {
    const w = window as never as W;
    return [...w.__left]
      .map(
        (e) =>
          `the Tab key never reaches "${(e as HTMLElement).innerText?.trim().slice(0, 40) || e.getAttribute("aria-label") || e.tagName}"`,
      )
      .concat([...w.__bare])
      .slice(0, 20);
  });
}
