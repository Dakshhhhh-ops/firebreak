import { useCallback, useEffect, useState } from "react";
import { testnet } from "../data/deployments";
import { STATUS } from "../data/census";
import { addr, connectWallet, expertContract, expertTx, invokeSigned, readPoolStatus } from "../chain/stellar";
import { Code, Empty, Ext, Panel, StatusPill, short } from "../components/ui";

type Live = { status: number | null; error: string | null; at: Date | null };

function usePoolStatus(id: string | null) {
  const [s, setS] = useState<Live>({ status: null, error: null, at: null });
  const refresh = useCallback(async () => {
    if (!id) return;
    try {
      setS({ status: await readPoolStatus(id), error: null, at: new Date() });
    } catch (e) {
      setS((p) => ({ ...p, error: (e as Error).message, at: new Date() }));
    }
  }, [id]);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 10000);
    return () => clearInterval(t);
  }, [refresh]);
  return { ...s, refresh };
}

export function Arena() {
  const head = (
    <header className="page-head">
      <p className="kicker">03 · Arena</p>
      <h1>Pull the brake</h1>
      <p className="lede">
        Anyone can call <code>permissionless_trip</code>. The contract re-reads the pool's oracle, compares the latest price with the median of the
        same feed's history, and only then sets status 2: no new borrows, while withdraw, repay and liquidations continue.
      </p>
    </header>
  );
  if (!testnet || !testnet.guardedPool || !testnet.policyOracle) {
    return (
      <>
        {head}
        <Panel title="Testnet demo pool" source="NOT DEPLOYED">
          <Empty title="No testnet deployment found">
            <p>
              The arena reads contract IDs from <code>deployments/testnet.json</code>
              {testnet ? ", which exists but is missing the guarded pool or the policy-oracle ID" : ", which has not been written yet"}. Deploy, then reload:
            </p>
            <Code>{"scripts/deploy-testnet.sh"}</Code>
          </Empty>
        </Panel>
      </>
    );
  }
  return <>{head}<ArenaLive pool={testnet.guardedPool} oracle={testnet.policyOracle} open={testnet.openPool} /></>;
}

function ArenaLive({ pool, oracle, open }: { pool: string; oracle: string; open: string | null }) {
  const guarded = usePoolStatus(pool);
  const openPool = usePoolStatus(open);
  const [wallet, setWallet] = useState<string | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [result, setResult] = useState<{ hash: string | null; error: string | null } | null>(null);

  async function trip() {
    setResult(null);
    try {
      const who = wallet ?? (await connectWallet());
      setWallet(who);
      const hash = await invokeSigned(who, oracle, "permissionless_trip", [addr(pool)], setStage);
      setResult({ hash, error: null });
    } catch (e) {
      const err = e as Error & { hash?: string };
      setResult({ hash: err.hash ?? null, error: err.message });
    } finally {
      setStage(null);
      guarded.refresh();
    }
  }

  const sev = guarded.status !== null ? STATUS[guarded.status]?.severity : null;

  return (
    <div className="arena">
      <Panel title="Protected demo pool" source="LIVE TESTNET" sourceTitle="soroban-testnet RPC, get_config() every 10 s">
        <p className="mono sub"><Ext href={expertContract(pool)}>{short(pool)}</Ext></p>
        <div className={`gauge gauge-${sev ?? "unknown"}`} aria-live="polite">
          <StatusPill status={guarded.status} />
          <p>{guarded.status !== null ? STATUS[guarded.status]?.meaning : guarded.error ? `Status read failed: ${guarded.error}` : "Reading status…"}</p>
          {guarded.at && <p className="muted mono">read {guarded.at.toLocaleTimeString()}</p>}
        </div>
        {open && (
          <p className="foot">
            Unprotected twin <Ext href={expertContract(open)}>{short(open)}</Ext>: <StatusPill status={openPool.status} />
          </p>
        )}
      </Panel>

      <Panel title="The brake" source="LIVE TESTNET">
        <button className="brake" onClick={trip} disabled={stage !== null} aria-describedby="brake-help">
          <span className="brake-handle" aria-hidden="true" />
          {stage ? `${stage}…` : wallet ? "Pull the brake" : "Connect wallet & pull the brake"}
        </button>
        <p id="brake-help" className="foot">
          Calls <code>permissionless_trip(pool)</code> on policy-oracle <Ext href={expertContract(oracle)}>{short(oracle)}</Ext> from your testnet
          wallet. If the price check does not hold, the contract rejects the call and nothing changes.
          {wallet && <> Signed as <span className="mono">{short(wallet)}</span>.</>}
        </p>
        {result && (
          <div className={result.error ? "result result-err" : "result result-ok"} role="status">
            {result.error ? <p>✕ {result.error}</p> : <p>✓ Trip confirmed.</p>}
            {result.hash && <p>Tx <Ext href={expertTx(result.hash)}><span className="mono">{result.hash}</span></Ext></p>}
          </div>
        )}
      </Panel>
    </div>
  );
}
