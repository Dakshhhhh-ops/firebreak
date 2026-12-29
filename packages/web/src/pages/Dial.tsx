// One pool while somebody asks it for money. Coins that leave are the loan that landed on the ledger, the shutters close when the lock said no.
import { useId } from "react";

/** `asking`: no answer yet. */
export type Told = "idle" | "asking" | "paid" | "refused" | "unclear";

const Coin = ({ y }: { y: number }) => (
  <g>
    <path d={`M88 ${y}v9a32 11 0 0 0 64 0v-9`} />
    <ellipse cx="120" cy={y} rx="32" ry="11" />
  </g>
);

export function Dial({ lock, told }: { lock: boolean; told: Told }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg className={`dial ${told}`} viewBox="0 0 250 200" aria-hidden="true">
      <defs>
        <clipPath id={`${id}in`}>
          <circle cx="120" cy="100" r="78" />
        </clipPath>
        <linearGradient id={`${id}leaf`} x2=".4" y2="1">
          <stop stopColor="#a489ff" />
          <stop offset="1" stopColor="#5632b3" />
        </linearGradient>
      </defs>
      <circle
        className="ring"
        cx="120"
        cy="100"
        r="88"
        fill="none"
        pathLength="48"
        strokeDasharray=".01 .99"
        strokeLinecap="round"
        strokeWidth="5"
      />
      <circle className="well" cx="120" cy="100" r="78" />
      <g className="coins">
        {[138, 128, 118, 108].map((y) => (
          <Coin key={y} y={y} />
        ))}
      </g>
      <g className="coins loot">
        {[98, 88, 78].map((y) => (
          <Coin key={y} y={y} />
        ))}
      </g>
      {/* Shut, the two halves put the mark of Firebreak together. */}
      {lock && (
        <g clipPath={`url(#${id}in)`} stroke="#d2c1ff" strokeWidth="1.5">
          <g className="leaf left">
            <path fill={`url(#${id}leaf)`} d="M126 20 42 20V180H114Z" />
            <path className="mark" d="M94 70H116L110 130H88Z" />
          </g>
          <g className="leaf right">
            <path fill={`url(#${id}leaf)`} d="M126 20H198V180H114Z" />
            <path className="mark" d="M130 70H152L146 130H124Z" />
          </g>
        </g>
      )}
    </svg>
  );
}
