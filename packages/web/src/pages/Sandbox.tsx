import { type ReactNode, useCallback, useEffect, useState } from "react";
import { addr, blendRequests, connect, dryRun, exists, fund, Refused, type Sim, simulate, submit } from "../lib/chain";
import type { Sandbox as Box } from "../lib/data";
import { count, int, price, short } from "../lib/format";
import { readState, type State } from "../lib/pool";
import { Section, Tx } from "../ui";
import { xdr } from "@stellar/stellar-sdk";

/** Decimals of both tokens. */
const UNIT = 1e7;
const LEDGER_SECONDS = 5;
interface View extends State { funded: boolean; balance: bigint }
interface Outcome { text: string; hash?: string; bad?: boolean }

/** A pool anyone may attack: its price feed, tokens and stop are open to every visitor. */
export function Sandbox({ box, wallet, setWallet }: { box: Box; wallet: string | null; setWallet: (w: string | null) => void }) {
  const c = box.contracts, pool = c.pool.id, engine = c.policy_engine.id, asset = c.token_xlm.id;
  const collateral = BigInt(box.attack.collateral), borrow = BigInt(box.attack.borrow);
  const [view, setView] = useState<View | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState<{ step: string; stage: string } | null>(null);
  const [out, setOut] = useState<Record<string, Outcome>>({});
  // The loan as it looked while the bad price was accepted. Sent after the stop, it fails on the network where anyone can see it.
  const [loan, setLoan] = useState<Sim | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [state, funded] = await Promise.all([readState(pool, engine, asset), wallet ? exists(wallet) : false]);
      const balance = wallet ? (await simulate<bigint>(asset, "balance", [addr(wallet)])).value : 0n;
      setView({ ...state, funded, balance });
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, [pool, engine, asset, wallet]);
  const open = view?.open ?? null;
  useEffect(() => {
    void refresh();
    const t = setInterval(() => document.visibilityState === "visible" && void refresh(), open ? 5_000 : 20_000);
    return () => clearInterval(t);
  }, [refresh, open !== null]);
  // A saved loan belongs to the wallet that prepared it.
  useEffect(() => { setLoan(null); setOut({}); }, [wallet]);

  async function run(step: string, job: (stage: (s: string) => void) => Promise<Outcome | void>) {
    const stage = (s: string) => setBusy({ step, stage: s });
    stage("Asking the network");
    let r: Outcome | void;
    try {
      r = await job(stage);
    } catch (e) {
      r = { text: (e as Error)?.message ?? "The wallet window was closed.", bad: true };
    }
    await refresh();
    setOut((o) => { const { [step]: _, ...rest } = o; return r ? { ...rest, [step]: r } : rest; });
    setBusy(null);
  }
  /** Sends a call that should work, and says so. */
  const call = async (stage: (s: string) => void, contract: string, fn: string, args: xdr.ScVal[], text: string): Promise<Outcome> => {
    const r = await submit(wallet!, contract, fn, args, stage);
    return r.ok ? { text, hash: r.hash } : { text: `The call failed. ${r.code ? new Refused(r.code).message : ""}`, hash: r.hash, bad: true };
  };
  const loanArgs = () => blendRequests(wallet!, [{ address: asset, amount: collateral, request_type: 2 }, { address: c.token_usd.id, amount: borrow, request_type: 4 }]);
  const key = [addr(pool), addr(asset)];

  /** Publishes prices, then asks Blend, without sending, whether it would now make the loan. */
  const stagePrice = (step: string, bad: boolean) => run(step, async (stage) => {
    setLoan(null);
    const r = await call(stage, c.feed.id, "stage", [xdr.ScVal.scvBool(bad)], "Published.");
    if (r.bad || step === "normal-again") return r;
    stage("Asking Blend for the loan, without sending it");
    try {
      const sim = await dryRun(wallet!, pool, "submit", loanArgs());
      if (bad) setLoan(sim);
      return { hash: r.hash, text: bad ? "Published. Blend would now make the loan. We kept that request to send after the stop." : "Published. Blend would already make this loan, which it shouldn't at a normal price.", bad: !bad };
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return { hash: r.hash, text: `Published. ${e.message} It answered ${e.label}.`, bad };
    }
  });

  const v = view, feedPrice = v?.verdict ? price(Number(v.verdict.current) / 10 ** v.decimals) : null;
  const usd = int(Number(borrow) / UNIT), coll = int(Number(collateral) / UNIT);
  const ready = !!v?.funded && v.balance >= collateral;
  const stopped = !!open && open.mode === 1 && v!.status >= 2;
  const wait = open && v?.policy ? Math.max(0, open.opened_ledger + v.policy.min_hold_ledgers - v.ledger) : 0;
  const hold = v?.policy?.min_hold_ledgers;

  const steps: { id: string; title: string; body: ReactNode; button: string; can: boolean; done?: boolean; go: () => void }[] = [
    { id: "connect", title: "Connect a testnet wallet", button: "Connect a testnet wallet", can: !wallet, done: !!wallet,
      body: wallet ? <>Connected as <span className="mono">{short(wallet)}</span>.</> : "Use a wallet set to Testnet. It will ask you to sign from step 3 on.",
      go: () => run("connect", async () => setWallet(await connect())) },
    { id: "fund", title: "Get free test XLM", button: "Fund with Friendbot", can: !!wallet && !!v && !v.funded, done: v?.funded,
      body: "Friendbot is the test network's faucet. The XLM pays the fees and is what you pledge for the loan.",
      go: () => run("fund", async () => ({ hash: await fund(wallet!), text: "Funded." })) },
    { id: "normal", title: `Ask to borrow ${usd} sUSD against ${coll} XLM`, button: "Publish normal prices and ask", can: ready && !open,
      body: "At the normal price Blend should refuse, because the XLM you pledge is worth too little.", go: () => stagePrice("normal", false) },
    { id: "bad", title: "Fake the price and ask again", button: "Publish the bad price and ask", can: ready && !open,
      body: "The same loan should now be allowed. We don't send it yet.", go: () => stagePrice("bad", true) },
    { id: "stop", title: "Pull the stop", button: "Trigger the stop", can: ready && !open && !!v?.verdict?.tripped, done: stopped,
      body: "You have no special rights here. The contract checks the price itself and stops new borrowing.",
      go: () => run("stop", (s) => call(s, engine, "trigger", key, "New borrowing is stopped.")) },
    { id: "loan", title: "Send the loan anyway", button: "Send the loan", can: stopped && !!loan,
      body: "This is the request Blend would have accepted a moment ago. It should fail on the network. Your wallet may warn you about that.",
      go: () => run("loan", async (s) => {
        const r = await submit(wallet!, pool, "submit", loanArgs(), s, loan!);
        return r.ok ? { hash: r.hash, text: "The loan went through. The stop did not hold, or someone reopened the pool first.", bad: true }
          : { hash: r.hash, text: r.code ? `${new Refused(r.code).message} It answered ${new Refused(r.code).label}.` : "It failed on the network.", bad: r.code !== 1206 };
      }) },
    { id: "normal-again", title: "Bring the price back", button: "Publish normal prices", can: ready && !!open,
      body: "The pool stays stopped until the price is normal again.", go: () => stagePrice("normal-again", false) },
    { id: "recover", title: "Reopen the pool", button: "Reopen the pool", can: ready && !!open && !open.dao_only && wait === 0,
      body: <>Anyone can do this once prices are normal and {hold === undefined ? "the waiting time has" : `${count(hold, "ledger")} (about ${hold * LEDGER_SECONDS} seconds) have`} passed.{open?.dao_only ? <strong> This incident can only be closed by the pool's owners.</strong> : wait > 0 && <strong> {count(wait, "ledger")} to go.</strong>}</>,
      go: () => run("recover", (s) => call(s, engine, "recover", key, "The pool is open again.")) },
  ];

  return (
    <Section id="attack" title="Run the attack yourself" note={<>
      <p>This is a second pool, made for visitors. Its price feed is a public toy: anyone can set it to a normal or a bad price. The prices are invented, and nothing here is worth anything.</p>
      <p>The recovery time is very short so you can see the whole cycle. A real pool would wait much longer.</p>
    </>}>
      <p aria-live="polite">
        {!v && !offline && "Reading the visitors' pool from testnet…"}
        {offline && "Testnet can't be reached, so the steps below can't run. "}
        {v && <><strong>{open ? "New borrowing is stopped" : "The visitors' pool is open"}.</strong>{feedPrice && ` The feed says ${feedPrice} per XLM.`}</>}
        {open && !loan && !out.loan && " Another visitor may have left it like this. Do steps 1 and 2, then reopen it with steps 7 and 8."}
      </p>
      <ol className="try">
        {steps.map((s) => (
          <li key={s.id} className={s.done ? "done" : undefined}>
            <h3>{s.title}</h3>
            <p>{s.body}</p>
            {!(s.done && s.id !== "stop") && <button disabled={!s.can || busy !== null || offline} onClick={s.go}>{s.button}</button>}
            <div aria-live="polite">
              {busy?.step === s.id && <p className="loading">{busy.stage}…</p>}
              {busy?.step !== s.id && out[s.id] && <p className={out[s.id].bad ? "bad" : "good"}>{out[s.id].text} {out[s.id].hash && <Tx hash={out[s.id].hash!} />}</p>}
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}
