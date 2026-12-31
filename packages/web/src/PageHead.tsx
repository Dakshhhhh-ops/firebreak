import { type ReactNode, useId } from "react";

// A different symbol for each tool, all mounted on the same relay as the overview.
const tools = {
  replay: ["YieldBlox replay", "M5 9a8 8 0 1 1 0 6M5 4v5h5M11 9l4 3-4 3z"],
  run: ["Run it yourself", "M4 5h9M4 12h9M4 19h9M16 5l1.8 1.8L21 3.5M16 12l1.8 1.8L21 10.5M17 17l4 2-4 2z"],
  rob: [
    "Try to steal",
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v10M15 9H10.5a1.5 1.5 0 0 0 0 3h3a1.5 1.5 0 0 1 0 3H9",
  ],
  famous: ["Famous thefts", "M4 5v5h5M4.6 10A8 8 0 1 1 4 14M12 8v5l3 2"],
  open: ["Open your own pool", "M3 20h12M5 20v-8h8v8M3 12l6-6 6 6M19 3v8M15 7h8"],
  plan: ["Plan a pool", "M6 4h12v16H6zM9 4v-1h6v1M9 10l2 2 4-4M9 16h6"],
  check: ["Check a pool", "M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M7 11l2 2 5-5"],
  app: ["Protect your app's users", "M4 4h7v7H4zM13 13h7v7h-7zM17 4v7M13.5 7.5h7M4 17h7M8 13.5l3 3.5-3 3.5"],
  price: ["Check a price", "M4 4h8l8 8-8 8-8-8zM8 8h.1M11 13l1.5 1.5 3-3"],
  dryrun: ["Mainnet dry run", "M4 5h16v14H4zM8 9l3 3-3 3M13 15h4"],
  copy: ["A copy of a real pool", "M4 8h11v12H4zM9 8V4h11v12h-5M7 12h5M7 16h5"],
  live: ["Live demo", "M2 12h5l3-8 4 16 3-8h5"],
  test: ["Run our tests", "M9 3h6M10 3v6L4.5 18.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.5 15h9"],
  policy: ["Policy", "M3 6h8m4 0h6M3 12h2m4 0h12M3 18h11m4 0h3M11 4v4h4V4zM5 10v4h4v-4zM14 16v4h4v-4z"],
  resilience: ["Resilience Lab", "M12 3v3m0 12v3M3 12h3m12 0h3M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M9 15l2-4 4-2-2 4z"],
  risk: ["XLM market risk", "M3 20h18M5 16v-4m5 4V8m5 8v-6m5 6V4"],
  evidence: ["Evidence", "M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4"],
  earlier: ["Earlier versions", "M4 6v5h5M4.6 11a8 8 0 1 1-.4 4M12 8v5l3 2"],
  archive: ["Archive", "M3 5h18v4H3zM5 9v11h14V9M10 13h4"],
  limits: ["What gets through", "M12 3L2 20h20zM12 10v4m0 3v.1"],
  status: ["Working now", "M4 12h4l2-5 4 10 2-5h4"],
};

type HeadProps = { tool: keyof typeof tools; context?: string; children: ReactNode };

export function PageHead({ tool, context, children }: HeadProps) {
  const [name, glyph] = tools[tool];
  return (
    <header className="page-head">
      <div className="page-copy">
        <p className="kicker">
          {name}
          {context && <> · {context}</>}
        </p>
        {children}
      </div>
      <Instrument glyph={glyph} />
    </header>
  );
}

function Instrument({ glyph }: { glyph: string }) {
  const id = useId();
  return (
    <svg aria-hidden="true" className="instrument" viewBox="0 0 360 280" fill="none">
      <defs>
        <linearGradient id={id + "cap"} x2=".65" y2="1">
          <stop stopColor="#e3d6ff" />
          <stop offset=".45" stopColor="#a489ff" />
          <stop offset="1" stopColor="#6540c8" />
        </linearGradient>
        <linearGradient id={id + "wall"}>
          <stop stopColor="#5632b3" />
          <stop offset=".25" stopColor="#8460f0" />
          <stop offset=".52" stopColor="#351676" />
          <stop offset=".9" stopColor="#734edf" />
          <stop offset="1" stopColor="#462398" />
        </linearGradient>
        <linearGradient id={id + "metal"}>
          <stop stopColor="#767581" />
          <stop offset=".18" stopColor="#282730" />
          <stop offset=".46" stopColor="#55545f" />
          <stop offset=".55" stopColor="#1d1c23" />
          <stop offset=".97" stopColor="#404047" />
          <stop offset="1" stopColor="#83818e" />
        </linearGradient>
        <path
          id={id + "tile"}
          d="M93 130L165 91Q180 83 195 91L267 130Q282 138 267 146L195 185Q180 193 165 185L93 146Q78 138 93 130Z"
        />
      </defs>
      <circle cx="180" cy="140" r="116" stroke="#554976" />
      <circle
        cx="180"
        cy="140"
        r="116"
        stroke="#9985ed"
        pathLength="48"
        strokeDasharray=".01 .99"
        strokeLinecap="round"
        strokeWidth="5"
      />
      <g className="satellite">
        <circle cx="180" cy="24" r="13" fill="#bbaaff" opacity=".2" />
        <circle cx="180" cy="24" r="6" fill="#f3edff" />
      </g>
      <path
        d="M86 138h188v18Q274 160 267 164L195 203Q180 211 165 203L93 164Q86 160 86 156Z"
        fill={`url(#${id}metal)`}
      />
      <use href={"#" + id + "tile"} y="6" fill="#15151b" stroke="#966ef4" strokeWidth="2" />
      <use href={"#" + id + "tile"} fill="#26262e" stroke="#aaa9b7" strokeWidth="2" />
      <g transform="translate(18 -8) scale(.9)">
        <path
          d="M86 138h188v21Q274 163 267 167L195 206Q180 214 165 206L93 167Q86 163 86 159Z"
          fill={`url(#${id}wall)`}
        />
        <use href={"#" + id + "tile"} fill={`url(#${id}cap)`} stroke="#e9e0ff" strokeWidth="1.5" />
        <use href={"#" + id + "tile"} transform="translate(14.4 11) scale(.92)" stroke="#eee7ff" opacity=".6" />
        <path
          d={glyph}
          transform="translate(180 138) scale(4 3) translate(-12 -12)"
          stroke="white"
          strokeWidth="1.9"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}
