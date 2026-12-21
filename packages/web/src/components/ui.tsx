import type { ReactNode } from "react";
import { STATUS } from "../data/census";

export type Source = "LIVE TESTNET" | "MAINNET SNAPSHOT" | "SPEC SAMPLE" | "RECORDED" | "ON-CHAIN HISTORY" | "NOT RUN" | "NOT DEPLOYED" | "SOURCED DOCS";

export function SourceBadge({ source, title }: { source: Source; title?: string }) {
  const tone = source === "NOT RUN" || source === "NOT DEPLOYED" ? "missing" : source === "SPEC SAMPLE" ? "sample" : "real";
  return (
    <span className={`badge badge-${tone}`} title={title}>
      <span aria-hidden="true" className="badge-dot" />
      {source}
    </span>
  );
}

export function Panel({ title, source, sourceTitle, children, id }: { title: string; source?: Source; sourceTitle?: string; children: ReactNode; id?: string }) {
  return (
    <section className="panel" aria-labelledby={id ?? undefined}>
      <header className="panel-head">
        <h2 id={id}>{title}</h2>
        {source && <SourceBadge source={source} title={sourceTitle} />}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty" role="status">
      <p className="empty-title">{title}</p>
      <div className="empty-body">{children}</div>
    </div>
  );
}

const ICON = { active: "○", "on-ice": "◆", frozen: "■", setup: "△" } as const;

export function StatusPill({ status }: { status: number | null }) {
  if (status === null || !(status in STATUS)) return <span className="pill pill-unknown">unknown</span>;
  const s = STATUS[status];
  return (
    <span className={`pill pill-${s.severity}`} title={s.meaning}>
      <span aria-hidden="true">{ICON[s.severity]}</span> {status} · {s.name}
    </span>
  );
}

export const short = (id: string) => (id.length > 20 && !id.includes("…") ? `${id.slice(0, 8)}…${id.slice(-5)}` : id);

export function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="ext">
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function Code({ children }: { children: string }) {
  return <pre className="code"><code>{children}</code></pre>;
}
