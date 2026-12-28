import { memo, useId } from "react";

// A parallel projection keeps the lettering, fasteners and contacts on the same plane.
export const Breaker = memo(function Breaker({ engaged }: { engaged: boolean }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const paint = (name: string) => "url(#" + id + name + ")";
  const metal = ["#585861", "#bbbcc7", "#55555d", "#ebebef", "#98989f", "#48484e", "#b0b1bd"];
  const gradients = {
    metal,
    rim: ["#fafafa", "#858590", "#f1f1f6", "#676774"],
    plate: ["#333339", "#232328", "#393941", "#1a1a1c"],
    side: ["#101011", "#3f3f44", "#222227", "#141415", "#4b4b51", "#19191a", "#38383b"],
    rubber: ["#09090c", "#303039", "#111115"],
    key: ["#d0bdff", "#a589ff", "#8765f0", "#6b47d6"],
    keySide: ["#6342c9", "#8762f1", "#5432a2", "#321976", "#7553da", "#41219b"],
    label: ["#ffffff", "#f5ecff", "#ded3ff"],
  };
  const plane = "matrix(.925 .49 -.925 .49 310 314)";
  // Project the bottom plate, the vertical wall and the beveled cap separately.
  function slab(w: number, h: number, r: number, z: number, depth: number, side: string, top: string, edge: string) {
    const box = { x: -w / 2, y: -h / 2, width: w, height: h, rx: r };
    const span = 0.925 * ((w + h) / 2 - (2 - Math.SQRT2) * r);
    const x = 0.925 * r,
      y = 0.49 * r;
    const arc = "A" + Math.SQRT2 * x + " " + Math.SQRT2 * y + " 0 0 1 ";
    const bottom = 314 + depth + 0.49 * ((w + h) / 2 - r);
    const right = 314 + (0.49 * (w - h)) / 2,
      left = 628 - right;
    return (
      <g transform={`translate(0 ${-z})`}>
        <path
          fill={paint(side)}
          d={`M${310 + span} ${right}v${depth}
        ${arc}${310 + span - (Math.SQRT2 - 1) * x} ${right + depth + y}
        L${310 + x + (0.925 * (w - h)) / 2} ${bottom}
        ${arc}${310 - x + (0.925 * (w - h)) / 2} ${bottom}
        L${310 - span + (Math.SQRT2 - 1) * x} ${left + depth + y}
        ${arc}${310 - span} ${left + depth}v-${depth}Z`}
        />
        <rect {...box} transform={plane} fill={paint(top)} stroke={edge} strokeWidth="1.6" />
      </g>
    );
  }
  const pin = (i: number) => -80 + i * 10;
  return (
    <svg className="breaker" viewBox="0 0 620 580" aria-hidden="true">
      <defs>
        {Object.entries(gradients).map(([name, colors]) => (
          <linearGradient key={name} id={id + name} x2="1" y2={name === "side" || name === "keySide" ? 0 : 0.23}>
            {colors.map((color, i) => (
              <stop key={i} offset={i / (colors.length - 1)} stopColor={color} />
            ))}
          </linearGradient>
        ))}
        <radialGradient id={id + "light"}>
          <stop stopColor="#7758ed" stopOpacity=".44" />
          <stop offset="1" stopColor="#6640bd" stopOpacity="0" />
        </radialGradient>
        <g id={id + "pins"}>
          {Array.from({ length: 17 }, (_, i) => (
            <rect key={i} x={pin(i) - 3} y="98" width="6" height="20" rx="1.5" fill={paint("metal")} />
          ))}
        </g>
        <pattern id={id + "grid"} width="24" height="24" patternUnits="userSpaceOnUse" x="9" y="1">
          <circle cx="12" cy="12" r="2.2" fill="#64568e" />
        </pattern>
        <radialGradient id={id + "fade"}>
          <stop offset=".55" stopColor="white" />
          <stop offset="1" stopColor="#111" />
        </radialGradient>
        <mask id={id + "wash"}>
          <ellipse cx="310" cy="290" rx="329" ry="310" fill={paint("fade")} />
        </mask>
      </defs>
      <rect width="620" height="580" fill={paint("grid")} mask={paint("wash")} />
      <circle cx="310" cy="290" r="244" fill="none" stroke="#51466a" strokeWidth=".9" />
      <circle
        cx="310"
        cy="290"
        r="244"
        stroke="#8876ca"
        strokeWidth="7.6"
        fill="none"
        pathLength="64"
        strokeDasharray=".001 .999"
        strokeLinecap="round"
      />
      <circle
        cx="310"
        cy="290"
        r="244"
        stroke="#c2afff"
        strokeWidth="12"
        fill="none"
        pathLength="16"
        strokeDasharray=".001 .999"
        strokeLinecap="round"
      />
      <g className="orbital">
        <circle cx="310" cy="46" r="22" fill="#bcacff" opacity=".16" />
        <circle cx="310" cy="46" r="10" fill="#f7f3ff" />
      </g>
      <ellipse cx="310" cy="337" rx="252" ry="191" fill={paint("light")} />
      <g className="housing">
        {slab(206, 206, 25, -19, 25, "side", "plate", "#595962")}
        <g transform="translate(0 34)">
          <g transform={plane}>
            {[0, 90, 180, 270].map((a) => (
              <use key={a} href={"#" + id + "pins"} transform={`rotate(${a})`} />
            ))}
          </g>
        </g>
        {slab(211, 211, 25, -11, 6, "keySide", "key", "#c9afff")}
        {slab(219, 219, 24, 14, 25, "side", "plate", "#777780")}
        {slab(212, 212, 21, 21, 6, "metal", "rim", "#dfdfe4")}
        {slab(207, 207, 19, 24, 3, "side", "plate", "#7b7b86")}
        <g transform="translate(0 -25)">
          <g transform={plane}>
            {[-83, 83].flatMap((x) =>
              [-83, 83].map((y) => (
                <g key={x + ":" + y} transform={`translate(${x} ${y})`}>
                  <circle r="10" fill="#111" stroke="#666" />
                  <circle r="7" fill={paint("rim")} />
                  <path d="M-4 0H4M0 -4V4" stroke="#303034" strokeWidth="2.4" />
                </g>
              )),
            )}
            {[-1, 1].map((k) => (
              <g key={k} transform={`translate(0 ${k * 84})`}>
                {Array.from({ length: 19 }, (_, i) => (
                  <rect key={i} x={i * 6 - 55} y="-5" width="2.5" height={i % 3 ? 8 : 13} fill="#9a9aa4" />
                ))}
              </g>
            ))}
            <text
              transform="translate(89 0) rotate(90)"
              textAnchor="middle"
              fontFamily="monospace"
              letterSpacing="2"
              fontSize="12"
              fill="#e4e1f0"
            >
              FIREBREAK
            </text>
            {Array.from({ length: 8 }, (_, i) => (
              <rect
                key={i}
                x="-90"
                y={i * 14 - 54}
                width="9"
                height="8"
                rx="2"
                fill={engaged || i < 3 ? "#c6b2ff" : "#0a0a0a"}
              />
            ))}
          </g>
        </g>
        {slab(144, 145, 24, 31, 6, "metal", "rubber", "#919199")}
        {slab(136, 136, 21, 34, 3, "side", "rubber", "#060608")}
        <g className={engaged ? "relay closed" : "relay"}>
          {slab(123, 123, 17, 67, 33, "keySide", "key", "#d2c1ff")}
          <g transform="translate(0 -68)">
            <g transform={plane}>
              <rect x="-56" y="-56" width="112" height="112" rx="12" stroke="#e6dfff" opacity=".5" fill="none" />
              <path d="M-27 -28H-6V28H-27ZM6 -28H27V28H6Z" fill={paint("label")} />
            </g>
          </g>
        </g>
      </g>
    </svg>
  );
});
