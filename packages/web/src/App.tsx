import { type ComponentType, lazy, Suspense, useEffect, useRef, useState } from "react";
import { Home } from "./pages/Home";

/** A side page is not in the menu. Evidence links to it. */
const pages: Record<string, { name: string; title: string; side?: true; Page: ComponentType<{ arg: string }> }> = {
  replay: { name: "Overview", title: "Firebreak: stop new loans when a pool's price is false", Page: Home },
  door: { name: "Price door", title: "The price door", Page: lazy(() => import("./pages/Door").then((m) => ({ default: m.Door }))) },
  check: { name: "Check a pool", title: "Check a pool", Page: lazy(() => import("./pages/Check").then((m) => ({ default: m.Check }))) },
  live: { name: "Live", title: "Live testnet pool", Page: lazy(() => import("./pages/Live").then((m) => ({ default: m.Live }))) },
  proof: { name: "Proof", title: "Check our claims yourself", Page: lazy(() => import("./pages/Proof").then((m) => ({ default: m.Proof }))) },
  policy: { name: "Policy", title: "Try a policy", Page: lazy(() => import("./pages/Policy").then((m) => ({ default: m.Policy }))) },
  resilience: { name: "Resilience Lab", title: "Resilience Lab", side: true, Page: lazy(() => import("./pages/Resilience").then((m) => ({ default: m.Resilience }))) },
  risk: { name: "Risk", title: "Market risk", side: true, Page: lazy(() => import("./pages/Risk").then((m) => ({ default: m.Risk }))) },
  evidence: { name: "Evidence", title: "Evidence", Page: lazy(() => import("./pages/Evidence").then((m) => ({ default: m.Evidence }))) },
  limits: { name: "Limits", title: "Limits", Page: lazy(() => import("./pages/Limits").then((m) => ({ default: m.Limits }))) },
};
const decode = (s: string) => {
  try { return decodeURIComponent(s); } catch { return s; }
};
const current = () => {
  // "#/check/CB..." is the check page for that pool.
  const [key, arg = ""] = location.hash.replace(/^#\/?/, "").split("/");
  return Object.hasOwn(pages, key) ? { key, arg: decode(arg) } : { key: "replay", arg: "" };
};

export function App() {
  const [{ key, arg }, setAt] = useState(current);
  const shown = useRef(key);
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    const go = () => {
      const next = current();
      setAt(next);
      if (next.key === shown.current) return;
      shown.current = next.key;
      scrollTo(0, 0);
      main.current?.focus({ preventScroll: true });
    };
    addEventListener("hashchange", go);
    return () => removeEventListener("hashchange", go);
  }, []);
  const { title, Page } = pages[key];
  useEffect(() => {
    document.title = key === "replay" ? title : `${title} · Firebreak for Blend pools`;
  }, [key, title]);
  return (
    <>
      <button className="skip" onClick={() => main.current?.focus()}>Skip to content</button>
      <header className="top">
        <a className="brand" href="#/replay">
          <svg viewBox="0 0 28 20" aria-hidden="true"><path d="M0 0h11v20H0zM17 0h11v20H17z" /></svg>
          Firebreak
        </a>
        <nav aria-label="Pages">
          {Object.entries(pages).filter(([, p]) => !p.side).map(([k, p]) => <a key={k} href={`#/${k}`} aria-current={k === key ? "page" : undefined}>{p.name}</a>)}
        </nav>
      </header>
      <main ref={main} tabIndex={-1}>
        <Suspense fallback={<p className="loading">Loading…</p>}><Page arg={arg} /></Suspense>
      </main>
      <footer>
        <p>Firebreak is unaudited and runs only on Stellar's test network. The mainnet pools named here don't use it, and their owners have not endorsed it. It is not the other Stellar project called Firebreak, which protects single loans from issuer clawbacks. Every measured figure on this site is read from a file in the repository or from the chain.</p>
        <p><a href="https://github.com/Dakshhhhh-ops/firebreak">Source code</a></p>
      </footer>
    </>
  );
}
