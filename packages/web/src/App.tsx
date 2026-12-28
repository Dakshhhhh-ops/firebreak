import { Component, type ComponentType, lazy, type ReactNode, Suspense, useEffect, useRef, useState } from "react";
import { Story } from "./pages/Story";
import "./story.css";

const pages: Record<string, { name: string; title: string; experiment?: true; Page: ComponentType<{ arg: string }> }> = {
  overview: { name: "Overview", title: "Firebreak: a lock for Blend pools that checks the price inside each loan", Page: Story },
  rob: { name: "Try to steal", title: "Try to steal from it", Page: lazy(() => import("./pages/Rob").then((m) => ({ default: m.Rob }))) },
  door: { name: "The lock", title: "The lock", Page: lazy(() => import("./pages/Door").then((m) => ({ default: m.Door }))) },
  check: { name: "Check a pool", title: "Check a pool", Page: lazy(() => import("./pages/Check").then((m) => ({ default: m.Check }))) },
  stop: { name: "Emergency stop", title: "The emergency stop", Page: lazy(() => import("./pages/Stop").then((m) => ({ default: m.Stop }))) },
  live: { name: "Live", title: "Live testnet pool", Page: lazy(() => import("./pages/Live").then((m) => ({ default: m.Live }))) },
  proof: { name: "Proof", title: "Check our claims yourself", Page: lazy(() => import("./pages/Proof").then((m) => ({ default: m.Proof }))) },
  test: { name: "Run our tests", title: "Run our tests in your browser", Page: lazy(() => import("./pages/Test").then((m) => ({ default: m.Test }))) },
  replay: { name: "Replay", title: "YieldBlox replay", Page: lazy(() => import("./pages/Home").then(m => ({ default: m.Home }))) },
  policy: { name: "Policy", title: "Try a policy", Page: lazy(() => import("./pages/Policy").then((m) => ({ default: m.Policy }))) },
  evidence: { name: "Evidence", title: "Evidence", Page: lazy(() => import("./pages/Evidence").then((m) => ({ default: m.Evidence }))) },
  limits: { name: "Limits", title: "Limits", Page: lazy(() => import("./pages/Limits").then((m) => ({ default: m.Limits }))) },
  // Nothing links to these two. Their addresses stay, for old links.
  risk: { name: "Risk", title: "Market risk", experiment: true, Page: lazy(() => import("./experiments/Risk").then((m) => ({ default: m.Risk }))) },
  resilience: { name: "Resilience Lab", title: "Resilience Lab", experiment: true, Page: lazy(() => import("./experiments/Resilience").then((m) => ({ default: m.Resilience }))) },
};
const decode = (s: string) => {
  try { return decodeURIComponent(s); } catch { return s; }
};
const current = () => {
  // "#/check/CB..." is the check page for that pool.
  const [key, arg = ""] = location.hash.replace(/^#\/?/, "").split("/");
  if (key === "overview" && arg === "dry-run") return { key: "stop", arg };
  return Object.hasOwn(pages, key) ? { key, arg: decode(arg) } : { key: "overview", arg: "" };
};

/** A page file that doesn't arrive, on a bad connection or after a new version went online, must not leave an empty window. */
class Boundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="page-copy">
      <h1>This page didn't load</h1>
      <p>The connection dropped, or a newer version of the site has just gone online.</p>
      <p><button className="primary" onClick={() => location.reload()}>Load it again</button></p>
    </div>;
  }
}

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
  const { title, experiment, Page } = pages[key];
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
        <nav className="site-nav" aria-label="Pages">
          {["overview","rob","door","check","live","proof"].map(k =>
            <a key={k} href={`#/${k}`} aria-current={k === key ? "page" : undefined} onClick={() => setMenu(false)}>{pages[k].name}</a>)}
          <button ref={toggle} aria-expanded={menu} aria-controls="all-pages" onClick={() => setMenu(!menu)}>
            <span className="desktop-label">More</span><span className="phone-label">Menu</span>
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m3 6 5 5 5-5" stroke="currentColor" strokeWidth="1.6" fill="none"/></svg>
          </button>
          <div id="all-pages" hidden={!menu}>
            {menu && Object.entries(pages).filter(([,p]) => !p.experiment).map(([k,p]) =>
              <a key={k} href={`#/${k}`} aria-current={k === key ? "page" : undefined} onClick={() => setMenu(false)}>{k==="live"?"Live testnet":p.name}</a>)}
          </div>
        </nav>
        <a className="pool-link" aria-current={key === "check" ? "page" : undefined} href="#/check">Check a pool</a>
      </header>
      <main className={key==="overview" || key==="stop" ? "showcase" : undefined} ref={main} tabIndex={-1}>
        {experiment && <p className="missing"><strong>An experiment. Not deployed, and not part of the lock.</strong></p>}
        <Boundary key={key}><Suspense fallback={<p className="loading" style={{ minHeight: "100vh" }}>Loading…</p>}><Page arg={arg} /></Suspense></Boundary>
      </main>
      <footer>
        <p>Firebreak is unaudited and runs only on Stellar's test network. The mainnet pools named here don't use it, and their owners have not endorsed it. It is not the other Stellar project called Firebreak, which protects single loans from issuer clawbacks. Every measured figure on this site is read from a file in the repository or from the chain.</p>
        <p><a href="https://github.com/Dakshhhhh-ops/firebreak">Source code</a></p>
      </footer>
    </>
  );
}
