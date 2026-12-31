import { Component, type ComponentType, lazy, type ReactNode, Suspense, useEffect, useRef, useState } from "react";
import { stillGoing } from "./lib/done";
import { moreOn, stopsOn } from "./lib/tour";
import { TourBar } from "./pages/Run";
import { FullStory, Story } from "./pages/Story";
import "./story.css";

const pages: Record<string, { name: string; title: string; experiment?: true; Page: ComponentType<{ arg: string }> }> =
  {
    overview: { name: "Overview", title: "Firebreak: a lock for lending pools on Stellar", Page: Story },
    story: { name: "The full story", title: "February's attack, and the lock", Page: FullStory },
    run: {
      name: "Try it",
      title: "Run it yourself",
      Page: lazy(() => import("./pages/Run").then((m) => ({ default: () => <m.Run stops={stops} more={more} /> }))),
    },
    rob: {
      name: "Try to steal",
      title: "Try to steal from it",
      Page: lazy(() => import("./pages/Rob").then((m) => ({ default: m.Rob }))),
    },
    famous: {
      name: "Famous thefts",
      title: "Famous thefts, run again",
      Page: lazy(() => import("./pages/Famous").then((m) => ({ default: m.Famous }))),
    },
    open: {
      name: "Open your own pool",
      title: "Open your own pool",
      Page: lazy(() => import("./pages/Own").then((m) => ({ default: m.Own }))),
    },
    door: {
      name: "How it works",
      title: "How the lock works",
      Page: lazy(() => import("./pages/Door").then((m) => ({ default: m.Door }))),
    },
    "dry-run": {
      name: "Mainnet dry run",
      title: "Installing the lock on the two pools that lend today, asked of mainnet",
      Page: lazy(() => import("./pages/DryRun").then((m) => ({ default: () => <m.DryRun /> }))),
    },
    check: {
      name: "Check a pool",
      title: "Test or check a pool",
      Page: lazy(() => import("./pages/Check").then((m) => ({ default: m.Check }))),
    },
    plan: {
      name: "Plan a pool",
      title: "Plan a pool",
      Page: lazy(() =>
        import("./pages/Plan").then((m) => ({ default: ({ arg }: { arg: string }) => <m.Plan key={arg} arg={arg} /> })),
      ),
    },
    price: {
      name: "Check a price",
      title: "Is the price your app reads fit to use now?",
      Page: lazy(() => import("./pages/Price").then((m) => ({ default: m.Price }))),
    },
    app: {
      name: "Protect your app's users",
      title: "Protect your app's users",
      Page: lazy(() => import("./pages/AnyApp").then((m) => ({ default: m.AnyApp }))),
    },
    copy: {
      name: "Copy of a real pool",
      title: "Try a false price on a copy of a real pool",
      Page: lazy(() => import("./pages/RealCopy").then((m) => ({ default: m.RealCopy }))),
    },
    stop: {
      name: "Emergency stop",
      title: "The emergency stop",
      Page: lazy(() => import("./pages/Stop").then((m) => ({ default: m.Stop }))),
    },
    live: {
      name: "Live",
      title: "Live testnet pool",
      Page: lazy(() => import("./pages/Live").then((m) => ({ default: m.Live }))),
    },
    proof: {
      name: "Proof",
      title: "Check our claims yourself",
      Page: lazy(() => import("./pages/Proof").then((m) => ({ default: m.Proof }))),
    },
    status: {
      name: "Working now",
      title: "Working now: every part, read live",
      Page: lazy(() => import("./pages/Status").then((m) => ({ default: m.Status }))),
    },
    test: {
      name: "Run our tests",
      title: "Run our tests in your browser",
      Page: lazy(() => import("./pages/Test").then((m) => ({ default: m.Test }))),
    },
    replay: {
      name: "Replay",
      title: "YieldBlox replay",
      Page: lazy(() => import("./pages/Home").then((m) => ({ default: m.Home }))),
    },
    policy: {
      name: "Policy",
      title: "Try a policy",
      Page: lazy(() => import("./pages/Policy").then((m) => ({ default: m.Policy }))),
    },
    evidence: {
      name: "Evidence",
      title: "Evidence",
      Page: lazy(() => import("./pages/Evidence").then((m) => ({ default: m.Evidence }))),
    },
    limits: {
      name: "Limits",
      title: "What gets through",
      Page: lazy(() => import("./pages/GetsThrough").then((m) => ({ default: m.GetsThrough }))),
    },
    watch: {
      name: "Shadow watch",
      title: "Shadow watch: the frozen rule on real mainnet data, read-only",
      Page: lazy(() => import("./pages/Watch").then((m) => ({ default: m.Watch }))),
    },
    alarm: {
      name: "Lender alarm",
      title: "Lender alarm: when the rule would refuse your pool's price",
      Page: lazy(() => import("./pages/LenderAlarm").then((m) => ({ default: m.LenderAlarm }))),
    },
    earlier: {
      name: "Earlier versions",
      title: "Earlier versions",
      Page: lazy(() =>
        import("./pages/Earlier").then((m) => ({
          default: () => <m.Earlier pages={OLDER.map((k) => [k, pages[k].name])} />,
        })),
      ),
    },
    archive: {
      name: "Archive",
      title: "Archive",
      Page: lazy(() =>
        import("./pages/Archive").then((m) => ({
          default: () => <m.Archive names={Object.fromEntries(Object.entries(pages).map(([k, p]) => [k, p.name]))} />,
        })),
      ),
    },
    risk: {
      name: "Risk",
      title: "Market risk",
      experiment: true,
      Page: lazy(() => import("./experiments/Risk").then((m) => ({ default: m.Risk }))),
    },
    resilience: {
      name: "Resilience Lab",
      title: "Resilience Lab",
      experiment: true,
      Page: lazy(() => import("./experiments/Resilience").then((m) => ({ default: m.Resilience }))),
    },
  };
const stops = stopsOn(Object.keys(pages)),
  more = moreOn(Object.keys(pages));
/** The menu. Every other page, the older ones too, is on the page "Archive", which the menu calls "More". */
const NAV = ["run", "price", "proof", "limits", "archive"];
/** What belongs to our first try, the emergency stop. The page "Earlier versions" links to it. */
const OLDER = ["stop", "live", "replay", "policy", "evidence"];
const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const current = () => {
  // "#/check/CB..." is the check page for that pool.
  const [key, arg = ""] = location.hash.replace(/^#\/?/, "").split("/");
  if (key === "overview" && arg === "dry-run") return { key: "stop", arg };
  return Object.hasOwn(pages, key) ? { key, arg: decode(arg) } : { key: "overview", arg: "" };
};

const LOADING = (
  <p className="loading" style={{ minHeight: "100vh" }}>
    Loading…
  </p>
);
/** A page file that doesn't arrive, on a bad connection or after a new version went online, must not leave an empty window. */
class Boundary extends Component<{ children: ReactNode }> {
  state: { failed: boolean; run?: string; stays?: true } = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  /** After a new version the old page files are gone, and loading the site again helps. Once: if that didn't help, the visitor is told. */
  componentDidCatch() {
    const run = stillGoing(),
      key = "firebreak.reloaded";
    try {
      if (!run && Date.now() - Number(sessionStorage.getItem(key)) > 600_000) {
        sessionStorage.setItem(key, String(Date.now()));
        return location.reload();
      }
    } catch {} // Without a mark there it could go on for ever.
    this.setState({ stays: true, run });
  }
  render() {
    const { failed, run, stays } = this.state;
    if (!failed) return this.props.children;
    if (!stays) return LOADING;
    return (
      <div className="page-copy">
        <h1>This page didn't load</h1>
        <p>The connection dropped, or a newer version of the site has just gone online.</p>
        {run && (
          <p>
            Your run on the page "{pages[run].name}" isn't over, and loading the site again would lose it.{" "}
            <a href={`#/${run}`}>Go back to it</a> first.
          </p>
        )}
        <p>
          <button className="primary" onClick={() => location.reload()}>
            Load it again
          </button>
        </p>
      </div>
    );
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
  const link = (k: string) => (
    <a key={k} href={`#/${k}`} aria-current={k === key ? "page" : undefined} onClick={() => setMenu(false)}>
      {k === "archive" ? "More" : pages[k].name}
    </a>
  );
  return (
    <>
      <button className="skip" onClick={() => main.current?.focus()}>
        Skip to content
      </button>
      <header
        className="mast"
        onKeyDown={(e) => {
          if (e.key === "Escape" && menu) {
            setMenu(false);
            toggle.current?.focus();
          }
        }}
        onBlur={(e) => {
          if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setMenu(false);
        }}
      >
        <a className="wordmark" href="#/overview" onClick={() => setMenu(false)}>
          <svg viewBox="0 0 34 34" width="32" height="32" aria-hidden="true">
            <path fill="currentColor" d="M6 2H18L12 32H0ZM22 2H34L28 32H16Z" />
          </svg>
          Firebreak
        </a>
        <nav className="site-nav" aria-label="Pages">
          {NAV.map(link)}
          <button
            ref={toggle}
            aria-expanded={menu}
            aria-controls="all-pages"
            onClick={(e) => {
              setMenu(!menu);
              e.currentTarget.focus(); /* Safari doesn't, and then Escape wouldn't get here */
            }}
          >
            Menu
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <path d="m3 6 5 5 5-5" stroke="currentColor" strokeWidth="1.6" fill="none" />
            </svg>
          </button>
          <div id="all-pages" hidden={!menu}>
            {menu && ["overview", ...NAV].map(link)}
          </div>
        </nav>
        <a className="pool-link" aria-current={key === "run" ? "page" : undefined} href="#/run">
          Try it
        </a>
      </header>
      <main className={key === "story" || key === "stop" ? "showcase" : undefined} ref={main} tabIndex={-1}>
        {experiment && (
          <p className="missing">
            <strong>An experiment. Not deployed, and not part of the lock.</strong>
          </p>
        )}
        <Boundary key={key}>
          <Suspense fallback={LOADING}>
            <Page arg={arg} />
          </Suspense>
        </Boundary>
      </main>
      <TourBar stops={stops} page={key} arg={arg} />
      <footer>
        <p>
          Firebreak is unaudited and runs only on Stellar's test network. The mainnet pools named here don't use it, and
          their owners have not endorsed it. It is not the other Stellar project called Firebreak, which protects single
          loans from issuer clawbacks. Every measured figure on this site is read from a file in the repository or from
          the chain.
        </p>
        <p>
          <a href="https://github.com/Dakshhhhh-ops/firebreak">Source code</a>
        </p>
      </footer>
    </>
  );
}
