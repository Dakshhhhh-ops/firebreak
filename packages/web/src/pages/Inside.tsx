// The five steps inside one loan at our lock. The same list for a recorded loan on the lock's page and for the visitor's own.
import type { ReactNode } from "react";
import { xlm } from "../lib/format";
import type { Inside } from "../lib/inside";

const said = (price: number) => `$${price}`;
/** `lie`: the thief's loan. `amount`: what came out of the pool in the end, in dollars. */
export function Steps({
  s,
  lie,
  amount,
  children,
}: {
  s: Inside;
  lie?: boolean;
  amount: string;
  children?: ReactNode;
}) {
  const low = s.prices[0][0],
    newest = s.newest,
    all = s.prices.reduce((n, [, times]) => n + times, 0),
    bad = lie && s.end === "paid";
  // How many of the five went well. The one after them said no.
  const yes = { shut: 0, undone: 4, paid: 5 }[s.end];
  const rows = [
    ["Do two price sources agree?", `${said(newest)} and ${said(s.second)}`],
    ["The lock opens the pool", "Open"],
    ["The pool sends the loan", xlm(s.sent)],
    ["The lock closes the pool", "Closed"],
    [
      "Is it covered at the lowest price?",
      s.prices.length === 1 ? `All of the last ${all}: ${said(low)}` : `Lowest of the last ${all}: ${said(low)}`,
    ],
  ];
  return (
    <div className={`track${bad ? " bad" : ""}`}>
      <ol>
        {rows.map(([what, answer], i) => {
          const state = i < yes ? "yes" : i === yes ? "no" : "later";
          return (
            <li key={what} className={state}>
              <i aria-hidden="true" />
              <span>{what}</span>
              <b>
                {state === "later" ? (
                  "Not reached"
                ) : (
                  <>
                    {answer}
                    {state === "no" && <em> No</em>}
                  </>
                )}
              </b>
            </li>
          );
        })}
      </ol>
      <div className="end" role="status">
        <p>
          {s.end === "shut"
            ? "The pool was never opened"
            : s.end === "undone"
              ? "The whole transaction failed, so nothing moved"
              : bad
                ? "Five steps, and the pool pays the thief"
                : "The loan stands"}
        </p>
        <strong>{amount}</strong>
        {children}
      </div>
    </div>
  );
}
