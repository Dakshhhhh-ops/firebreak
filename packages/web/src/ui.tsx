import type { ReactNode } from "react";
import { short } from "./lib/format";

const EXPLORER = "https://stellar.expert/explorer/";
type Net = "testnet" | "public";
export const Tx = ({ hash, net = "testnet" }: { hash: string; net?: Net }) => (
  <Out href={`${EXPLORER}${net}/tx/${hash}`} label={`Transaction ${hash}`}>
    {short(hash)}
  </Out>
);
export const ContractLink = ({ id, net = "testnet" }: { id: string; net?: Net }) => (
  <Out href={`${EXPLORER}${net}/contract/${id}`} label={`Contract ${id}`}>
    {short(id)}
  </Out>
);
export const AccountLink = ({ id }: { id: string }) =>
  id.startsWith("C") ? (
    <ContractLink id={id} net="public" />
  ) : (
    <Out href={`${EXPLORER}public/account/${id}`} label={`Account ${id}`}>
      {short(id)}
    </Out>
  );
const Out = ({ href, label, children }: { href: string; label: string; children: ReactNode }) => (
  <a
    className="mono"
    href={href}
    target="_blank"
    rel="noreferrer"
    title={label}
    aria-label={`${children}, ${label.split(" ")[0].toLowerCase()} on the block explorer`}
  >
    {children}
  </a>
);

export interface Fact {
  n: string;
  words: string;
  beside?: string;
  href: string;
  tone?: "good" | "bad";
  hidden?: boolean;
}
/** A few huge numbers, each with its words, its other side and the link that proves it. In "$5 million", "0 of 90" and "$90 → $5" the words and the arrow are smaller. */
export const Big = ({ facts }: { facts: Fact[] }) =>
  facts.length > 0 && (
    <ul className="big">
      {facts.map(({ n, words, beside, href, tone, hidden }) => {
        return (
          <li key={words} style={hidden ? { visibility: "hidden" } : undefined}>
            <a href={href}>
              <strong className={[tone, n.includes("→") && "two"].filter(Boolean).join(" ") || undefined}>
                {n.split(/( million| of .+| → )/).map((part, i) => (i % 2 ? <small key={i}>{part}</small> : part))}
              </strong>{" "}
              <b>{words}</b>
            </a>
            {beside && <p>{beside}</p>}
          </li>
        );
      })}
    </ul>
  );

/** Heading in the left column, content in the right one. */
export const Section = ({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note?: ReactNode;
  children: ReactNode;
}) => (
  <section className="section" aria-labelledby={id}>
    <div className="section-head">
      <h2 id={id}>{title}</h2>
      {note && <div className="note">{note}</div>}
    </div>
    <div className="section-body">{children}</div>
  </section>
);

export const Missing = ({ file, children }: { file: string; children: ReactNode }) => (
  <div className="missing">
    <p>
      <strong>No data yet.</strong> {children}
    </p>
    <p>
      This part reads <code>{file}</code>, which is not in the repo at this build. No figure is shown in its place.
    </p>
  </div>
);

/** With `stack`, each row becomes a block on phones and each cell shows its `data-l` name. */
export const Table = ({ label, stack, children }: { label: string; stack?: boolean; children: ReactNode }) => (
  <div className="table-wrap" role="region" aria-label={label} tabIndex={0}>
    <table className={stack ? "stack" : undefined}>{children}</table>
  </div>
);

/** One whole split into parts. Parts at zero are not drawn; every value is also in the text next to it. */
export function Split({ label, parts }: { label: string; parts: { name: string; value: number; tone: Tone }[] }) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  return (
    <div
      className="split"
      role="img"
      aria-label={`${label}: ${parts.map((p) => `${p.name} ${total ? Math.round((100 * p.value) / total) : 0}%`).join(", ")}`}
    >
      {parts.map(
        (p) =>
          p.value > 0 && (
            <span
              key={p.name}
              className={`fill-${p.tone}`}
              style={{ flexGrow: p.value }}
              title={`${p.name}: ${((100 * p.value) / total).toFixed(1)}%`}
            />
          ),
      )}
    </div>
  );
}
export type Tone = "held" | "late" | "lost";
export const Key = ({ items }: { items: [Tone, string][] }) => (
  <ul className="key">
    {items.map(([t, s]) => (
      <li key={s}>
        <span className={`swatch fill-${t}`} />
        {s}
      </li>
    ))}
  </ul>
);

/** Shows and saves a file, unless the contract would refuse what is in it. */
export function Export({ name, data, problems }: { name: string; data: unknown; problems: string[] }) {
  if (problems.length)
    return (
      <div className="missing">
        <p>
          <strong>The contract would refuse this policy, so there is no file.</strong>
        </p>
        {problems.map((x) => (
          <p key={x}>{x}</p>
        ))}
      </div>
    );
  const json = JSON.stringify(data, null, 2);
  const save = () => {
    const url = URL.createObjectURL(new Blob([`${json}\n`], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: name }).click();
    URL.revokeObjectURL(url);
  };
  return (
    <>
      <button onClick={save}>Download the policy file</button>
      <details>
        <summary>Show the file</summary>
        <pre tabIndex={0}>{json}</pre>
      </details>
    </>
  );
}
