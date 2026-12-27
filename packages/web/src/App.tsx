import { type ComponentType, lazy, Suspense, useEffect, useRef, useState } from "react";
import { Story } from "./pages/Story";
import "@fontsource-variable/dm-sans";
import "./story.css";

const pages: Record<string, { name: string; title: string; Page: ComponentType<{ arg: string }> }> = {
  overview: { name: "Overview", title: "Firebreak · A circuit breaker for Blend pools", Page: Story },
  replay: { name: "Replay", title: "YieldBlox replay", Page: lazy(() => import("./pages/Home").then(m => ({ default: m.Home }))) },
  door: { name: "Price door", title: "The price door", Page: lazy(() => import("./pages/Door").then((m) => ({ default: m.Door }))) },
  check: { name: "Check a pool", title: "Check a pool", Page: lazy(() => import("./pages/Check").then((m) => ({ default: m.Check }))) },
  live: { name: "Live", title: "Live testnet pool", Page: lazy(() => import("./pages/Live").then((m) => ({ default: m.Live }))) },
  proof: { name: "Proof", title: "Check our claims yourself", Page: lazy(() => import("./pages/Proof").then((m) => ({ default: m.Proof }))) },
  policy: { name: "Policy", title: "Try a policy", Page: lazy(() => import("./pages/Policy").then((m) => ({ default: m.Policy }))) },
  resilience: { name: "Resilience Lab", title: "Resilience Lab", Page: lazy(() => import("./pages/Resilience").then((m) => ({ default: m.Resilience }))) },
  risk: { name: "Risk", title: "Market risk", Page: lazy(() => import("./pages/Risk").then((m) => ({ default: m.Risk }))) },
  evidence: { name: "Evidence", title: "Evidence", Page: lazy(() => import("./pages/Evidence").then((m) => ({ default: m.Evidence }))) },
  limits: { name: "Limits", title: "Limits", Page: lazy(() => import("./pages/Limits").then((m) => ({ default: m.Limits }))) },
};
const decode = (s: string) => {
  try { return decodeURIComponent(s); } catch { return s; }
};
const current = () => {
  // "#/check/CB..." is the check page for that pool.
  const [key, arg = ""] = location.hash.replace(/^#\/?/, "").split("/");
  return Object.hasOwn(pages, key) ? { key, arg: decode(arg) } : { key: "overview", arg: "" };
};

export function App() {
  const [{ key, arg }, setAt] = useState(current);
  const [menu, setMenu] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const shown = useRef(key);
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    const go = () => {
      const next = current();
      setMenu(false);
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
    document.title = key === "overview" ? title : `${title} · Firebreak for Blend pools`;
  }, [key, title]);
  return (
    <>
      <button className="skip" onClick={() => main.current?.focus()}>Skip to content</button>
      <header className="mast" onKeyDown={e => {
        if (e.key === "Escape" && menu) { setMenu(false); toggle.current?.focus(); }
      }} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false); }}>
        <a className="wordmark" href="#/overview" onClick={() => setMenu(false)}>
          <svg viewBox="0 0 34 34" width="32" height="32" aria-hidden="true"><path fill="currentColor" d="M6 2H18L12 32H0ZM22 2H34L28 32H16Z" /></svg>
          Firebreak
        </a>
        <nav className="links" aria-label="Pages">
          {["overview","replay","door","resilience","risk"].map(k =>
            <a key={k} href={`#/${k}`} aria-current={k === key ? "page" : undefined} onClick={() => setMenu(false)}>{pages[k].name}</a>)}
          <button ref={toggle} aria-expanded={menu} aria-controls="all-pages" onClick={() => setMenu(!menu)}>
            <span className="desktop-label">More</span><span className="phone-label">Menu</span>
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m3 6 5 5 5-5" stroke="currentColor" strokeWidth="1.6" fill="none"/></svg>
          </button>
          <div id="all-pages" hidden={!menu}>
            {menu && Object.entries(pages).map(([k,p]) =>
              <a key={k} href={`#/${k}`} aria-current={k === key ? "page" : undefined} onClick={() => setMenu(false)}>{k==="live"?"Live testnet":p.name}</a>)}
          </div>
        </nav>
        <a className="pool-link" href="#/check">Check a pool <span aria-hidden="true">↗</span></a>
      </header>
      <main className={key==="overview" ? "showcase" : undefined} ref={main} tabIndex={-1}>
        <Suspense fallback={<p className="loading">Loading…</p>}><Page arg={arg} /></Suspense>
      </main>
      <footer>
        <p>Firebreak is unaudited and runs only on Stellar's test network. The mainnet pools named here don't use it, and their owners have not endorsed it. It is not the other Stellar project called Firebreak, which protects single loans from issuer clawbacks. Every measured figure on this site is read from a file in the repository or from the chain.</p>
        <p><a href="https://github.com/Dakshhhhh-ops/firebreak">Source code</a></p>
      </footer>
    </>
  );
}
