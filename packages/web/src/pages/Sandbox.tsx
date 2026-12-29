import { type ReactNode, useCallback, useEffect, useState } from "react";
import {
  addr,
  blendRequests,
  connect,
  dryRun,
  exists,
  fund,
  isThrowaway,
  ledgerTime,
  Refused,
  type Sim,
  simulate,
  submit,
  throwawayKey,
} from "../lib/chain";
import type { Sandbox as Box } from "../lib/data";
import { count, int, price, short } from "../lib/format";
import { sleep } from "../lib/helpers";
import { readState, type State } from "../lib/pool";
import { Section, Tx } from "../ui";
import { xdr } from "@stellar/stellar-sdk";
import type { Incident } from "../../../sdk/src/firebreak";
import { checkEvidence } from "../lib/evidence";
import { testnetChain } from "../lib/proof";

/** Decimals of both tokens. */
const UNIT = 1e7;
const LEDGER_SECONDS = 5;
interface View extends State {
  funded: boolean;
  balance: bigint;
}
/** `unsent`: the loan was only asked for, so the hash is that of the price before it. */
interface Outcome {
  text: string;
  hash?: string;
  bad?: boolean;
  unsent?: true;
}

/** Seconds without a new price after which the visitor who left the pool like this is gone. */
const GONE = 40;
/** Milliseconds in which a run may start over because other visitors changed the price or the pool. */
const PATIENCE = 180_000;

/** A pool anyone may attack: its price feed, tokens and stop are open to every visitor. */
export function Sandbox({
  box,
  wallet,
  setWallet,
}: {
  box: Box;
  wallet: string | null;
  setWallet: (w: string | null) => void;
}) {
  const c = box.contracts,
    pool = c.pool.id,
    engine = c.policy_engine.id,
    asset = c.token_xlm.id;
  const collateral = BigInt(box.attack.collateral),
    borrow = BigInt(box.attack.borrow);
  const [view, setView] = useState<View | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState<{ step: string; stage: string } | null>(null);
  const [out, setOut] = useState<Record<string, Outcome>>({});
  // The loan as it looked while the bad price was accepted. Sent after the stop, it fails on the network where anyone can see it.
  const [loan, setLoan] = useState<Sim | null>(null);
  const [auto, setAuto] = useState<"running" | "done" | "failed" | null>(null);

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
  const open = view?.open ?? null,
    isOpen = open !== null;
  useEffect(() => {
    void refresh();
    const t = setInterval(() => document.visibilityState === "visible" && void refresh(), isOpen ? 5_000 : 20_000);
    return () => clearInterval(t);
  }, [refresh, isOpen]);
  // A saved loan belongs to the wallet that prepared it.
  useEffect(() => {
    setLoan(null);
    setOut({});
  }, [wallet]);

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
    setOut((o) => {
      const { [step]: _, ...rest } = o;
      return r ? { ...rest, [step]: r } : rest;
    });
    setBusy(null);
  }
  /** Sends a call that should work, and says so. */
  const call = async (
    who: string,
    stage: (s: string) => void,
    contract: string,
    fn: string,
    args: xdr.ScVal[],
    text: string,
  ): Promise<Outcome> => {
    const r = await submit(who, contract, fn, args, stage);
    return r.ok
      ? { text, hash: r.hash }
      : { text: `The call failed. ${r.code ? new Refused(r.code, r.by).message : ""}`, hash: r.hash, bad: true };
  };
  const loanArgs = (who: string) =>
    blendRequests(who, [
      { address: asset, amount: collateral, request_type: 2 },
      { address: c.token_usd.id, amount: borrow, request_type: 4 },
    ]);
  const key = [addr(pool), addr(asset)];

  /** Publishes prices, then asks Blend, without sending, whether it would now make the loan. Returns that dry run if Blend would. */
  const publish = async (
    who: string,
    stage: (s: string) => void,
    bad: boolean,
    ask = true,
  ): Promise<Outcome & { sim?: Sim }> => {
    const r = await call(who, stage, c.feed.id, "stage", [xdr.ScVal.scvBool(bad)], "Published.");
    if (r.bad || !ask) return r;
    stage("Asking Blend for the loan, without sending it");
    try {
      const sim = await dryRun(who, pool, "submit", loanArgs(who));
      return {
        hash: r.hash,
        unsent: true,
        sim: bad ? sim : undefined,
        text: bad
          ? "Published. Blend would now make the loan. We kept that request to send after the stop."
          : "Published. Blend would already make this loan, which it shouldn't at a normal price.",
        bad: !bad,
      };
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return { hash: r.hash, unsent: true, text: `Published. ${e.message} It answered ${e.label}.`, bad };
    }
  };
  const trigger = async (who: string, stage: (s: string) => void) => {
    const r = await call(who, stage, engine, "trigger", key, "New borrowing is stopped.");
    if (r.bad) return r;
    // Checked right away: the next price someone publishes here replaces the ones behind this freeze.
    const i = (await simulate<Incident | null>(engine, "open_incident", key).catch(() => null))?.value;
    if (!i?.evidence_hash) return r;
    stage("Checking the evidence it stored");
    const e = (await checkEvidence(testnetChain(), engine, i).catch(() => null))?.result;
    return e === "match" || e === "differs"
      ? {
          ...r,
          text: `${r.text} The evidence it stored ${e === "match" ? "matches" : "does not match"} the prices on the feed.`,
        }
      : r;
  };
  const recover = (who: string, stage: (s: string) => void) =>
    call(who, stage, engine, "recover", key, "The pool is open again.");
  /** Sends the loan Blend would have made before the stop. Being refused with 1206 is the good outcome. */
  const sendLoan = async (who: string, stage: (s: string) => void, sim: Sim): Promise<Outcome> => {
    const r = await submit(who, pool, "submit", loanArgs(who), stage, sim);
    return r.ok
      ? {
          hash: r.hash,
          text: "The loan went through. The stop did not hold, or someone reopened the pool first.",
          bad: true,
        }
      : {
          hash: r.hash,
          text: r.code
            ? `${new Refused(r.code, r.by).message} It answered ${new Refused(r.code, r.by).label}.`
            : "It failed on the network.",
          bad: r.code !== 1206,
        };
  };
  /** Waits until the contract would let anyone reopen the pool: the minimum hold has to pass. */
  const untilRecoverable = async (who: string, stage: (s: string) => void) => {
    stage("Waiting until the contract allows it");
    for (let i = 0; ; i++) {
      try {
        return void (await dryRun(who, engine, "recover", key));
      } catch (e) {
        // 6: the hold has not passed. 7: too few normal prices yet.
        if (!(e instanceof Refused) || ![6, 7].includes(e.code) || i >= 24) throw e;
        await sleep(5000);
      }
    }
  };
  const stagePrice = (step: string, bad: boolean) =>
    run(step, async (stage) => {
      setLoan(null);
      const { sim, ...r } = await publish(wallet!, stage, bad, step !== "normal-again");
      if (sim) setLoan(sim);
      return r;
    });

  /** Someone else may have done this step a moment before us. That is the same result. */
  const unless = async (code: number, text: string, job: () => Promise<Outcome>): Promise<Outcome> => {
    const r = await job().catch((e) => {
      if (e instanceof Refused && e.code === code) return null;
      throw e;
    });
    return !r || r.text.includes(new Refused(code, engine).message) ? { text } : r;
  };
  /** Waits while another visitor's run is under way. Says whether the pool was left stopped. */
  const myTurn = async (stage: (s: string) => void, until: number) => {
    for (;;) {
      const [s, now] = await Promise.all([readState(pool, engine, asset), ledgerTime()]);
      if (now - (s.lastTs ?? 0) > GONE || Date.now() > until || (!s.open && !s.verdict?.tripped)) return !!s.open;
      stage("Another visitor is at it. Waiting for your turn");
      await sleep(3000 + Math.random() * 4000);
    }
  };

  /** Every step in order with a key made here. Starts over if other visitors got in the way. Stops at the first step that goes wrong for another reason; the single buttons then carry on from there. */
  async function runAll() {
    let step = "connect";
    const stage = (s: string) => setBusy({ step, stage: s });
    const next = async (id: string, job: () => Promise<Outcome>) => {
      step = id;
      stage("Asking the network");
      const r = await job();
      setOut((o) => ({ ...o, [id]: r }));
      void refresh();
      if (r.bad) throw null;
    };
    setAuto("running");
    try {
      stage("Making a test key");
      const who = await throwawayKey();
      setWallet(who);
      step = "fund";
      stage("Asking Friendbot for free test XLM");
      const hash = (await exists(who)) ? undefined : await fund(who);
      setOut({ fund: { text: hash ? "Funded." : "Already funded.", hash } });
      const reopen = async () => {
        await next("normal-again", () => publish(who, stage, false, false));
        await next("recover", () =>
          unless(5, "Another visitor has just reopened the pool.", async () => {
            await untilRecoverable(who, stage);
            return recover(who, stage);
          }),
        );
      };
      for (const until = Date.now() + PATIENCE; ;) {
        try {
          if (await myTurn(stage, until)) await reopen();
          await next("normal", () => publish(who, stage, false));
          let sim: Sim | undefined;
          await next("bad", async () => {
            const { sim: s, ...r } = await publish(who, stage, true);
            sim = s;
            return r;
          });
          await next("stop", () =>
            unless(4, "Another visitor has just stopped new borrowing.", () => trigger(who, stage)),
          );
          await next("loan", () => sendLoan(who, stage, sim!));
          await reopen();
          break;
        } catch (e) {
          // null: a step ran and had another result than it should. Refused: the contract said no before it was sent.
          if ((e && !(e instanceof Refused)) || Date.now() > until) throw e;
          stage("Probably another visitor changed the price. Starting over");
          await sleep(Math.random() * 15_000);
          setOut(({ fund }) => ({ fund }));
        }
      }
      setAuto("done");
    } catch (e) {
      if (e) setOut((o) => ({ ...o, [step]: { text: (e as Error).message, bad: true } }));
      setAuto("failed");
    }
    setBusy(null);
    void refresh();
  }

  const v = view,
    feedPrice = v?.verdict ? price(Number(v.verdict.current) / 10 ** v.decimals) : null;
  const usd = int(Number(borrow) / UNIT),
    coll = int(Number(collateral) / UNIT);
  const ready = !!v?.funded && v.balance >= collateral;
  const stopped = !!open && open.mode === 1 && v!.status >= 2;
  const wait = open && v?.policy ? Math.max(0, open.opened_ledger + v.policy.min_hold_ledgers - v.ledger) : 0;
  const hold = v?.policy?.min_hold_ledgers;

  const steps: {
    id: string;
    title: string;
    body: ReactNode;
    button: string;
    can: boolean;
    done?: boolean;
    go: () => void;
  }[] = [
    {
      id: "connect",
      title: "Connect a testnet wallet",
      button: "Connect a testnet wallet",
      can: !wallet,
      done: !!wallet,
      body: wallet ? (
        <>
          {isThrowaway(wallet) ? "Using a throwaway test key," : "Connected as"}{" "}
          <span className="mono">{short(wallet)}</span>.
        </>
      ) : (
        "Use a wallet set to Testnet. It will ask you to sign from step 3 on."
      ),
      go: () => run("connect", async () => setWallet(await connect())),
    },
    {
      id: "fund",
      title: "Get free test XLM",
      button: "Fund with Friendbot",
      can: !!wallet && !!v && !v.funded,
      done: v?.funded,
      body: "Friendbot is the test network's faucet. The XLM pays the fees and is what you pledge for the loan.",
      go: () => run("fund", async () => ({ hash: await fund(wallet!), text: "Funded." })),
    },
    {
      id: "normal",
      title: `Ask to borrow ${usd} sUSD against ${coll} XLM`,
      button: "Publish normal prices and ask",
      can: ready && !open,
      body: "At the normal price Blend should refuse, because the XLM you pledge is worth too little.",
      go: () => stagePrice("normal", false),
    },
    {
      id: "bad",
      title: "Fake the price and ask again",
      button: "Publish the bad price and ask",
      can: ready && !open,
      body: "The same loan should now be allowed. We don't send it yet.",
      go: () => stagePrice("bad", true),
    },
    {
      id: "stop",
      title: "Pull the stop",
      button: "Trigger the stop",
      can: ready && !open && !!v?.verdict?.tripped,
      done: stopped,
      body: "You have no special rights here. The contract checks the price itself and stops new borrowing.",
      go: () => run("stop", (s) => trigger(wallet!, s)),
    },
    {
      id: "loan",
      title: "Send the loan anyway",
      button: "Send the loan",
      can: stopped && !!loan,
      body: "This is the request Blend would have accepted a moment ago. It should fail on the network. Your wallet may warn you about that.",
      go: () => run("loan", (s) => sendLoan(wallet!, s, loan!)),
    },
    {
      id: "normal-again",
      title: "Bring the price back",
      button: "Publish normal prices",
      can: ready && !!open,
      body: "Nobody can reopen the pool before the price is normal again.",
      go: () => stagePrice("normal-again", false),
    },
    {
      id: "recover",
      title: "Reopen the pool",
      button: "Reopen the pool",
      can: ready && !!open && !open.dao_only && wait === 0,
      body: (
        <>
          Anyone can do this once prices are normal and{" "}
          {hold === undefined
            ? "the waiting time has"
            : `${count(hold, "ledger")} (about ${hold * LEDGER_SECONDS} seconds) have`}{" "}
          passed.
          {open?.dao_only ? (
            <strong> This incident can only be closed by the pool's owners.</strong>
          ) : (
            wait > 0 && <strong> {count(wait, "ledger")} to go.</strong>
          )}
        </>
      ),
      go: () => run("recover", (s) => recover(wallet!, s)),
    },
  ];

  return (
    <Section
      id="attack"
      title="Run the attack yourself"
      note={
        <>
          <p>
            This is a second pool, made for visitors. Its price feed is a public toy: anyone can set it to a normal or a
            bad price. The prices are invented, and nothing here is worth anything.
          </p>
          <p>The recovery time is very short so you can see the whole cycle. A real pool would wait much longer.</p>
          <p>
            Here the loan is only sent after the stop. A prepared attacker would not wait, and{" "}
            <a href="#/evidence/prepared">can win that race</a>.
          </p>
        </>
      }
    >
      <p aria-live="polite">
        {!v && !offline && "Reading the visitors' pool from testnet…"}
        {offline && "Testnet can't be reached, so the steps below can't run. "}
        {v && (
          <>
            <strong>{open ? "New borrowing is stopped" : "The visitors' pool is open"}.</strong>
            {feedPrice && ` The feed says ${feedPrice} per XLM.`}
          </>
        )}
        {open &&
          !loan &&
          !out.loan &&
          " Another visitor may have left it like this. Do steps 1 and 2, then reopen it with steps 7 and 8."}
      </p>
      <div className="auto">
        <h3>No wallet? Let the page do it</h3>
        <p>
          The button makes a test key in this page, gets free test XLM for it and runs all the steps below in order. It
          takes about a minute. The key works on the test network only, stays in this page's memory and is gone when you
          close it.
        </p>
        <button className="primary" disabled={busy !== null || offline} onClick={() => void runAll()}>
          {auto === null
            ? "Use a throwaway test key and run every step"
            : auto === "running"
              ? "Running…"
              : "Run every step again"}
        </button>
        <div role="status">
          {auto === "running" && busy && (
            <p className="loading">
              Step {steps.findIndex((s) => s.id === busy.step) + 1} of {steps.length}: {busy.stage}…
            </p>
          )}
          {auto === "done" && (
            <p className="good">
              All steps ran. The loan that the bad price allowed was refused after the stop, and the pool is open again.
            </p>
          )}
          {auto === "failed" && (
            <p className="bad">
              It stopped at a step marked below, which says why. You can run it again, or go on with the single buttons.
            </p>
          )}
        </div>
        {auto !== null && (
          <ul className="receipts">
            {steps.map(
              (s) =>
                out[s.id]?.hash && (
                  <li key={s.id}>
                    {s.title}
                    {s.id === "loan" && !out[s.id].bad && ", refused as it should be"}
                    {out[s.id].unsent && ", the price we published"}: <Tx hash={out[s.id].hash!} />
                  </li>
                ),
            )}
          </ul>
        )}
      </div>
      <h3>Or do it step by step</h3>
      <ol className="try">
        {steps.map((s) => (
          <li key={s.id} className={s.done ? "done" : undefined}>
            <h3>{s.title}</h3>
            <p>{s.body}</p>
            {!(s.done && s.id !== "stop") && (
              <button disabled={!s.can || busy !== null || offline} onClick={s.go}>
                {s.button}
              </button>
            )}
            <div aria-live="polite">
              {busy?.step === s.id && <p className="loading">{busy.stage}…</p>}
              {busy?.step !== s.id && out[s.id] && (
                <p className={out[s.id].bad ? "bad" : "good"}>
                  {out[s.id].text}{" "}
                  {out[s.id].hash && (
                    <>
                      {out[s.id].unsent && "The price we published: "}
                      <Tx hash={out[s.id].hash!} />
                    </>
                  )}
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}
