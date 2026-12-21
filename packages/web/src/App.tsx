import { useEffect, useState } from "react";
import { Census } from "./pages/Census";
import { Replay } from "./pages/Replay";
import { Arena } from "./pages/Arena";
import { Risk } from "./pages/Risk";
import { Adopt } from "./pages/Adopt";
import { Limits } from "./pages/Limits";
import { loadCensus } from "./data/census";
import { loadReplay } from "./data/replay";
import { testnet } from "./data/deployments";

const census = loadCensus();
const replay = loadReplay();

const NAV = [
  { path: "census", label: "Census", hint: "emergency latency, live pools" },
  { path: "replay", label: "Replay", hint: "YieldBlox, 22 Feb 2026" },
  { path: "arena", label: "Arena", hint: "pull the brake on testnet" },
  { path: "risk", label: "Risk pages", hint: "user transparency" },
  { path: "adopt", label: "Adopt", hint: "one tx / one vote" },
  { path: "limits", label: "Limits", hint: "what the check misses" },
];

function useRoute() {
  const read = () => window.location.hash.replace(/^#\/?/, "") || "census";
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => {
      setRoute(read());
      document.getElementById("main")?.focus();
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export function App() {
  const route = useRoute();
  const [page, arg] = route.split("/");

  return (
    <div className="shell">
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>
        Skip to content
      </a>
      <aside className="rail">
        <a className="brand" href="#/census" aria-label="Firebreak home">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
          <span className="brand-word">Firebreak</span>
        </a>
        <p className="brand-sub">Emergency lane for governed Stellar pools &amp; vaults</p>
        <nav aria-label="Sections">
          <ol className="nav">
            {NAV.map((n, i) => (
              <li key={n.path}>
                <a href={`#/${n.path}`} aria-current={page === n.path ? "page" : undefined}>
                  <span className="nav-no">{String(i + 1).padStart(2, "0")}</span>
                  <span className="nav-label">{n.label}</span>
                  <span className="nav-hint">{n.hint}</span>
                </a>
              </li>
            ))}
          </ol>
        </nav>
        <dl className="feeds" aria-label="Data feeds">
          <div><dt>Census</dt><dd className={census.snapshot.origin === "census" ? "ok" : "warn"}>{census.snapshot.origin === "census" ? "snapshot" : "spec sample"}</dd></div>
          <div><dt>Replay</dt><dd className={replay.report ? "ok" : "warn"}>{replay.report ? "report loaded" : "not run"}</dd></div>
          <div><dt>Testnet</dt><dd className={testnet ? "ok" : "warn"}>{testnet ? "deployed" : "not deployed"}</dd></div>
        </dl>
      </aside>
      <main id="main" tabIndex={-1}>
        {page === "census" && <Census data={census} />}
        {page === "replay" && <Replay data={replay} />}
        {page === "arena" && <Arena />}
        {page === "risk" && <Risk data={census} poolId={arg ? decodeURIComponent(arg) : null} />}
        {page === "adopt" && <Adopt />}
        {page === "limits" && <Limits />}
        {!NAV.some((n) => n.path === page) && (
          <p className="lede">No such page. <a href="#/census">Back to the census</a>.</p>
        )}
      </main>
    </div>
  );
}
