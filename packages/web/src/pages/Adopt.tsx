import { useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { proposals, testnet } from "../data/deployments";
import { addr, connectWallet, expertTx, invokeSigned } from "../chain/stellar";
import { Code, Empty, Ext, Panel } from "../components/ui";

const isContract = (s: string) => StrKey.isValidContract(s.trim());

export function Adopt() {
  const [vault, setVault] = useState(testnet?.vault ?? "");
  const [guardian, setGuardian] = useState(testnet?.guardian ?? "");
  const [stage, setStage] = useState<string | null>(null);
  const [out, setOut] = useState<{ hash: string | null; error: string | null } | null>(null);
  const valid = isContract(vault) && isContract(guardian);

  async function send() {
    setOut(null);
    try {
      const who = await connectWallet();
      const hash = await invokeSigned(who, vault.trim(), "set_emergency_manager", [addr(guardian.trim())], setStage);
      setOut({ hash, error: null });
    } catch (e) {
      const err = e as Error & { hash?: string };
      setOut({ hash: err.hash ?? null, error: err.message });
    } finally {
      setStage(null);
    }
  }

  return (
    <>
      <header className="page-head">
        <p className="kicker">05 · Adopt</p>
        <h1>One transaction for a vault. One vote for a pool.</h1>
        <p className="lede">Firebreak never takes more than the emergency lever. The Manager or the DAO keeps everything else and can remove it.</p>
      </header>

      <ol className="steps">
        <li>
          <Panel title="Path A · DeFindex vault: make the guardian the EmergencyManager" source={testnet ? "LIVE TESTNET" : "NOT DEPLOYED"}>
            <p>
              The vault Manager sends <code>set_emergency_manager</code>. No vote. The guardian gets only <code>pause_strategy</code> and{" "}
              <code>rescue</code>; it never exposes <code>unpause_strategy</code>.
            </p>
            <div className="form">
              <label>Vault contract ID<input value={vault} onChange={(e) => setVault(e.target.value)} placeholder="C…" spellCheck={false} aria-invalid={vault !== "" && !isContract(vault)} /></label>
              <label>Guardian contract ID<input value={guardian} onChange={(e) => setGuardian(e.target.value)} placeholder="C…" spellCheck={false} aria-invalid={guardian !== "" && !isContract(guardian)} /></label>
            </div>
            <Code>{`vault.set_emergency_manager(\n  ${guardian.trim() || "<GUARDIAN_ID>"}\n)  // signed by the vault Manager`}</Code>
            <button className="btn" disabled={!valid || stage !== null} onClick={send}>
              {stage ? `${stage}…` : "Sign as Manager on testnet"}
            </button>
            {!testnet && <p className="foot">No <code>deployments/testnet.json</code> yet, so IDs are not prefilled.</p>}
            {out && (
              <div className={out.error ? "result result-err" : "result result-ok"} role="status">
                {out.error ? <p>✕ {out.error}</p> : <p>✓ Guardian is now the EmergencyManager.</p>}
                {out.hash && <p>Tx <Ext href={expertTx(out.hash)}><span className="mono">{out.hash}</span></Ext></p>}
              </div>
            )}
          </Panel>
        </li>
        <li>
          <Panel title="Path B · Blend pool: governor proposal" source={proposals.length ? "SOURCED DOCS" : "NOT RUN"}>
            <p>
              Calldata for <code>pool.propose_admin(guardian)</code> then <code>guardian.accept_pool_admin(pool)</code>. Through the YieldBlox
              governor that is one vote of 120,960 ledgers, once, to buy a one-ledger emergency lane. Not submitted on mainnet by us.
            </p>
            {proposals.length ? (
              proposals.map((p) => (
                <details key={p.file} open>
                  <summary className="mono">{p.file}</summary>
                  <Code>{JSON.stringify(p.json, null, 2)}</Code>
                </details>
              ))
            ) : (
              <Empty title="Proposal file not generated yet">
                <p>Expected at <code>proposals/yieldblox-governor-adopt-firebreak.json</code>.</p>
              </Empty>
            )}
          </Panel>
        </li>
      </ol>
    </>
  );
}
