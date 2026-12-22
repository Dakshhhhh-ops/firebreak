import { type ComponentType, lazy, Suspense, useEffect, useRef, useState } from "react";
import { Home } from "./pages/Home";

const pages: Record<string, { name: string; title: string; Page: ComponentType }> = {
  replay: { name: "Overview", title: "An emergency brake for Blend pools", Page: Home },
  live: { name: "Live", title: "Live testnet pool", Page: lazy(() => import("./pages/Live").then((m) => ({ default: m.Live }))) },
  policy: { name: "Policy", title: "Try a policy", Page: lazy(() => import("./pages/Policy").then((m) => ({ default: m.Policy }))) },
  evidence: { name: "Evidence", title: "Evidence", Page: lazy(() => import("./pages/Evidence").then((m) => ({ default: m.Evidence }))) },
  limits: { name: "Limits", title: "Limits", Page: lazy(() => import("./pages/Limits").then((m) => ({ default: m.Limits }))) },
};
const current = () => {
  const key = location.hash.replace(/^#\/?/, "");
  return key in pages ? key : "replay";
};

export function App() {
  const [key, setKey] = useState(current);
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    const go = () => {
      setKey(current());
      scrollTo(0, 0);
      main.current?.focus({ preventScroll: true });
    };
    addEventListener("hashchange", go);
    return () => removeEventListener("hashchange", go);
  }, []);
  const { title, Page } = pages[key];
  useEffect(() => {
    document.title = `${title} · Firebreak`;
  }, [title]);
  return (
    <>
      <button className="skip" onClick={() => main.current?.focus()}>Skip to content</button>
      <header className="top">
        <a className="brand" href="#/replay">
          <svg viewBox="0 0 28 20" aria-hidden="true"><path d="M0 0h11v20H0zM17 0h11v20H17z" /></svg>
          Firebreak
        </a>
        <nav aria-label="Pages">
          {Object.entries(pages).map(([k, p]) => <a key={k} href={`#/${k}`} aria-current={k === key ? "page" : undefined}>{p.name}</a>)}
        </nav>
      </header>
      <main ref={main} tabIndex={-1}>
        <Suspense fallback={<p className="loading">Loading…</p>}><Page /></Suspense>
      </main>
      <footer>
        <p>Firebreak is unaudited and runs only on Stellar's test network. Every measured figure on this site is read from a file in the repository or from the chain.</p>
        <p><a href="https://github.com/Dakshhhhh-ops/firebreak">Source code</a></p>
      </footer>
    </>
  );
}
