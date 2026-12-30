// One press: a wallet made in this tab sends the visitor's own loan at a false price to lock v3, and links the failed transaction.
import { useState } from "react";
import v3Json from "../generated/v3.json";
import { verdict } from "../lib/door";
import { asV3, judge, type Judged } from "../lib/judge";
import { ContractLink, Tx } from "../ui";

const v3 = asV3(v3Json);
const STEPS: [Judged["stage"], string][] = [
  ["keys", "Make three keys in this tab"],
  ["money", "Get them test money from Stellar's faucet"],
  ["lie", "Make both price sources lie, and buy the token you leave as security"],
  ["loan", "Your wallet asks lock v3 for the big loan"],
  ["back", "Set the prices back to true for the next visitor"],
];

export function JudgeWallet() {
  const [j, setJ] = useState<Partial<Judged> | null>(null);
  if (!v3) return null;
  const busy = !!j && j.stage !== "over",
    at = STEPS.findIndex(([s]) => s === j?.stage);
  const press = () => {
    if (busy) return;
    let now: Partial<Judged> = {};
    void judge(v3, (news) => setJ((now = { ...now, ...news })));
  };
  return (
    <section className="play" aria-labelledby="judge">
      <h2 id="judge">Your own wallet, one press</h2>
      <p>
        This page makes a new test-network wallet, gets it free test money from Stellar's faucet, and sends your own
        request for a loan at a false price to lock v3, <ContractLink id={v3.contracts.new_lock.id} />. Two more keys
        made here write the false price into both price sources in the same ledger. No Freighter, no extension. The lock
        fails your loan, so it lands as a failed transaction: stellar.expert will show it as "Failed".
      </p>
      <p className="muted">
        The secret keys live only in this tab's memory: never stored, never logged, gone when you close or reload it.
        They sign test-network transactions and nothing else, and the page checks that the network is Stellar's test
        network before every signature.
      </p>
      <div className="actions">
        <button className="primary" aria-disabled={busy} onClick={press}>
          {busy ? "Running…" : j ? "Again, with a new wallet" : "Make a wallet and attack"}
        </button>
      </div>
      {j && (
        <ol className="moves" aria-live="polite">
          {STEPS.map(([s, words], i) => (
            <li key={s} className={i < at || j.stage === "over" ? "done" : undefined}>
              <span>
                {words}
                {s === "money" && j.you && (
                  <>
                    {" "}
                    <span className="muted">(your wallet: {j.you})</span>
                  </>
                )}
                {i === at && busy && <span className="muted now"> …</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
      {j?.answer && (
        <p>
          <strong className={verdict(j.answer, 0) === "refused" ? "good" : "bad"}>
            {j.label ? `Refused: ${j.label}.` : `The network answered "${j.answer}".`}
          </strong>{" "}
          {j.words}{" "}
          {j.hash ? (
            <>
              Your transaction: <Tx hash={j.hash} />.{" "}
              {j.failed
                ? `stellar.expert shows it as "Failed", with your submit call and its amounts: nothing moved, only the fee was paid. It doesn't show the error number. The network's own record of the transaction, which this page read, names it: ${j.label ?? "none"}.`
                : "stellar.expert shows it as successful, because the lock answered inside it. It lent nothing."}
            </>
          ) : (
            "The network refused it before the ledger, so there is no transaction to link."
          )}{" "}
          {j.ms !== undefined && <span className="muted">Answered {(j.ms / 1000).toFixed(1)} s after the press.</span>}
        </p>
      )}
      {j?.trouble && <p className="bad">{j.trouble}</p>}
    </section>
  );
}
