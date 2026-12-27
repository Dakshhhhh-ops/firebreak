//! Read-only policy reconciliation. No signing key and no dependency from the trigger path.
use crate::rpc::{number, Rpc, TESTNET_PASSPHRASE};
use anyhow::{ensure, Context, Result};
use rusqlite::{params, Connection, TransactionBehavior};
use serde_json::{json, Value};
use std::{
    path::Path,
    time::{Duration, Instant},
};
use stellar_xdr::ScVal;

const BATCH: u32 = 32;
const STAGES: [(u64, &str); 5] = [
    (900, "recheck_evidence"),
    (1800, "confirm_sources"),
    (3600, "notify_governance"),
    (21600, "incident_assessment"),
    (86400, "formal_review"),
];

pub struct Journal {
    db: Connection,
    scope: String,
}

fn field(v: &Value, name: &str) -> Result<u64> {
    number(&v[name]).with_context(|| format!("invalid {name}"))
}

impl Journal {
    pub fn open(path: &Path, policy: &str) -> Result<Self> {
        let db = Connection::open(path)?;
        db.busy_timeout(Duration::from_secs(3))?;
        db.execute_batch("
            PRAGMA journal_mode=WAL;
            PRAGMA synchronous=FULL;
            CREATE TABLE IF NOT EXISTS incidents(
              scope TEXT, id INTEGER, pool TEXT NOT NULL, asset TEXT NOT NULL,
              opened INTEGER NOT NULL, closed_ledger INTEGER NOT NULL, closed_ts INTEGER,
              reviewing INTEGER NOT NULL, data TEXT NOT NULL,
              PRIMARY KEY(scope,id));
            CREATE INDEX IF NOT EXISTS by_pair ON incidents(scope,pool,asset,id);
            CREATE INDEX IF NOT EXISTS by_state ON incidents(scope,closed_ledger);
            CREATE TABLE IF NOT EXISTS notices(
              scope TEXT, id INTEGER, kind TEXT, created INTEGER, delivered INTEGER DEFAULT 0,
              PRIMARY KEY(scope,id,kind));
            CREATE TABLE IF NOT EXISTS progress(scope TEXT PRIMARY KEY, ledger INTEGER, checked INTEGER);
        ")?;
        Ok(Self {
            db,
            scope: format!("stellar-testnet/{policy}"),
        })
    }

    fn checkpoint(&self) -> Result<u32> {
        Ok(self.db.query_row(
            "SELECT COALESCE(MAX(id),0) FROM incidents WHERE scope=?1",
            [&self.scope],
            |r| r.get(0),
        )?)
    }

    // The largest contiguous ID is the checkpoint. Commit the row and any notices together.
    fn record(&mut self, v: &Value, now: u64, closed_ts: Option<u64>) -> Result<()> {
        let id = u32::try_from(field(v, "id")?)?;
        let opened = field(v, "opened_ts")?;
        let closed = field(v, "closed_ledger")?;
        let pool = v["pool"].as_str().context("missing pool")?;
        let asset = v["asset"].as_str().context("missing asset")?;
        let mode = field(v, "mode")?;
        let outcome = field(v, "outcome")?;
        let dao = v["dao_only"].as_bool().context("missing dao_only")?;
        ensure!(
            mode <= 1 && outcome <= 3 && (closed == 0) == (outcome == 0),
            "inconsistent outcome"
        );
        ensure!(
            opened > 0 && opened <= now && (closed == 0 || closed >= field(v, "opened_ledger")?),
            "invalid incident time"
        );
        ensure!(
            v["evidence_hash"]
                .as_str()
                .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())),
            "invalid evidence hash"
        );
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let existing: Option<String> = rusqlite::OptionalExtension::optional(tx.query_row(
            "SELECT data FROM incidents WHERE scope=?1 AND id=?2",
            params![self.scope, id],
            |r| r.get(0),
        ))?;
        let notice = |kind: &str| -> Result<()> {
            tx.execute(
                "INSERT OR IGNORE INTO notices(scope,id,kind,created) VALUES(?1,?2,?3,?4)",
                params![self.scope, id, kind, now],
            )?;
            Ok(())
        };
        if let Some(old) = existing {
            let mut prior: Value = serde_json::from_str(&old)?;
            if field(&prior, "closed_ledger")? > 0 {
                ensure!(prior == *v, "closed incident changed");
                return Ok(());
            }
            prior["closed_ledger"] = v["closed_ledger"].clone();
            prior["outcome"] = v["outcome"].clone();
            ensure!(prior == *v, "incident identity or evidence changed");
            if closed > 0 {
                tx.execute("UPDATE incidents SET data=?3,closed_ledger=?4,closed_ts=?5 WHERE scope=?1 AND id=?2",
                    params![self.scope,id,v.to_string(),closed,closed_ts])?;
                notice("incident_closed")?;
            }
        } else {
            let next: u64 = tx.query_row(
                "SELECT COALESCE(MAX(id),0)+1 FROM incidents WHERE scope=?1",
                [&self.scope],
                |r| r.get(0),
            )?;
            ensure!(next == u64::from(id), "history gap before {id}");
            let mut previous = tx.prepare(
                "SELECT opened,reviewing FROM incidents WHERE scope=?1 AND pool=?2 AND asset=?3
                AND json_extract(data,'$.mode')=?4 ORDER BY id DESC LIMIT 2",
            )?;
            let rows = previous
                .query_map(params![self.scope, pool, asset, mode], |r| {
                    Ok((r.get::<_, u64>(0)?, r.get::<_, bool>(1)?))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            ensure!(
                rows.iter().all(|(t, _)| *t <= opened),
                "opening time regressed"
            );
            let continuing = rows
                .first()
                .is_some_and(|(t, flag)| *flag && opened - t < 3600);
            let review = !continuing && rows.len() == 2 && opened - rows[1].0 < 3600;
            tx.execute(
                "INSERT INTO incidents VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                params![
                    self.scope,
                    id,
                    pool,
                    asset,
                    opened,
                    closed,
                    closed_ts,
                    continuing || review,
                    v.to_string()
                ],
            )?;
            notice("incident_observed")?;
            if review {
                notice("repeated_incidents")?;
            }
            if closed > 0 {
                notice("incident_closed")?;
            }
        }
        if closed == 0 && mode == 1 {
            if dao {
                notice("dao_only")?;
            }
            // After downtime surface only the highest overdue stage.
            if let Some((_, stage)) = STAGES
                .iter()
                .rev()
                .find(|(after, _)| now - opened >= *after)
            {
                notice(stage)?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    fn drain(&self, mut emit: impl FnMut(Value) -> Result<()>) -> Result<()> {
        let mut stmt = self.db.prepare("SELECT n.rowid,n.kind,n.created,i.data FROM notices n
          JOIN incidents i USING(scope,id) WHERE n.scope=?1 AND n.delivered=0 ORDER BY n.rowid LIMIT 256")?;
        let items = stmt
            .query_map([&self.scope], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, u64>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (row, kind, created, data) in items {
            let v: Value = serde_json::from_str(&data)?;
            emit(
                json!({"event":kind,"scope":self.scope,"incident_id":v["id"],"pool":v["pool"],"asset":v["asset"],
                "opened_ts":v["opened_ts"],"mode":v["mode"],"dao_only":v["dao_only"],"outcome":v["outcome"],
                "created":created,"review_repeated_incidents":kind=="repeated_incidents"}),
            )?;
            self.db
                .execute("UPDATE notices SET delivered=1 WHERE rowid=?1", [row])?;
        }
        Ok(())
    }

    pub fn report(&self) -> Result<Value> {
        let (open, ledger, ts, pending): (u32, Option<u32>, Option<u64>, u32) = self.db.query_row(
            "SELECT (SELECT COUNT(*) FROM incidents WHERE scope=?1 AND closed_ledger=0),
             (SELECT ledger FROM progress WHERE scope=?1),(SELECT checked FROM progress WHERE scope=?1),
             (SELECT COUNT(*) FROM notices WHERE scope=?1 AND delivered=0)",[&self.scope],|r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))?;
        let mut stmt = self.db.prepare(
            "SELECT data,closed_ts FROM incidents WHERE scope=?1 ORDER BY id DESC LIMIT 20",
        )?;
        let mut recent = vec![];
        for row in stmt.query_map([&self.scope], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, Option<u64>>(1)?))
        })? {
            let (data, closed) = row?;
            let mut v: Value = serde_json::from_str(&data)?;
            v["closed_ts"] = json!(closed);
            let mut history=self.db.prepare("SELECT kind,created,delivered FROM notices WHERE scope=?1 AND id=?2 ORDER BY rowid")?;
            let notices=history.query_map(params![self.scope,field(&v,"id")?],|r|{
                Ok(json!({"kind":r.get::<_,String>(0)?,"created":r.get::<_,u64>(1)?,"delivered":r.get::<_,bool>(2)?}))
            })?.collect::<rusqlite::Result<Vec<_>>>()?;
            v["notices"] = json!(notices);
            recent.push(v);
        }
        Ok(
            json!({"scope":self.scope,"checkpoint":self.checkpoint()?,"open":open,"pending":pending,
            "last_complete_ledger":ledger,"last_complete_ts":ts,"recent":recent}),
        )
    }

    fn reconcile(&mut self, source: &impl Source) -> Result<bool> {
        let (count, ledger, now) = source.head()?;
        let (previous, checked): (u32, u64) = self.db.query_row(
            "SELECT COALESCE(MAX(ledger),0), COALESCE(MAX(checked),0) FROM progress WHERE scope=?1",
            [&self.scope],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        ensure!(
            ledger >= previous && now >= checked,
            "RPC ledger or clock regressed, check testnet reset"
        );
        let last = self.checkpoint()?;
        ensure!(
            count >= last,
            "policy count decreased from {last} to {count}, check RPC or network reset"
        );
        let mut stmt = self
            .db
            .prepare("SELECT id FROM incidents WHERE scope=?1 AND closed_ledger=0 ORDER BY id")?;
        let open = stmt
            .query_map([&self.scope], |r| r.get::<_, u32>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);
        let end = count.min(last.saturating_add(BATCH));
        for id in open.into_iter().chain((last..end).map(|i| i + 1)) {
            let v = source
                .read(id, ledger)
                .with_context(|| format!("incident {id} unavailable"))?;
            ensure!(
                field(&v, "id")? == u64::from(id),
                "wrong record for incident {id}"
            );
            let closed = u32::try_from(field(&v, "closed_ledger")?)?;
            let ts = if closed > 0 {
                source.close_time(closed)
            } else {
                None
            };
            self.record(&v, now, ts)?;
        }
        if end == count {
            self.db.execute("INSERT INTO progress VALUES(?1,?2,?3) ON CONFLICT(scope) DO UPDATE SET ledger=?2,checked=?3 WHERE ledger<=?2",
                params![self.scope,ledger,now])?;
        }
        Ok(end == count)
    }
}

trait Source {
    fn head(&self) -> Result<(u32, u32, u64)>;
    fn read(&self, id: u32, ledger: u32) -> Result<Value>;
    fn close_time(&self, ledger: u32) -> Option<u64>;
}

struct PolicyReader<'a> {
    rpc: &'a Rpc,
    policy: &'a str,
}
impl Source for PolicyReader<'_> {
    fn head(&self) -> Result<(u32, u32, u64)> {
        let network = self.rpc.call("getNetwork", json!({}))?;
        ensure!(
            network["passphrase"] == TESTNET_PASSPHRASE,
            "expected Stellar testnet"
        );
        let s = self.rpc.simulate(self.policy, "incident_count", vec![])?;
        let count =
            number(&s.result.map_err(anyhow::Error::msg)?).context("missing incident count")?;
        let now = self.rpc.ledger_closed_at(s.ledger)?;
        Ok((count.try_into()?, s.ledger, now))
    }
    fn read(&self, id: u32, ledger: u32) -> Result<Value> {
        let s = self
            .rpc
            .simulate(self.policy, "incident", vec![ScVal::U32(id)])?;
        ensure!(s.ledger >= ledger, "RPC behind checkpoint");
        let v = s.result.map_err(anyhow::Error::msg)?;
        ensure!(!v.is_null(), "missing contract record");
        Ok(v)
    }
    fn close_time(&self, ledger: u32) -> Option<u64> {
        self.rpc.ledger_closed_at(ledger).ok()
    }
}

pub fn sync(journal: &mut Journal, rpc: &Rpc, policy: &str) -> Result<bool> {
    use std::io::Write;
    let start = Instant::now();
    let result = journal.reconcile(&PolicyReader { rpc, policy });
    journal.drain(|v| {
        writeln!(std::io::stdout().lock(), "{v}")?;
        Ok(())
    })?;
    let done = result?
        && !journal.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM notices WHERE scope=?1 AND delivered=0)",
            [&journal.scope],
            |row| row.get::<_, bool>(0),
        )?;
    // A panic here would end the journal thread without a word.
    let _ = writeln!(
        std::io::stdout(),
        "{}",
        json!({"event":"journal_sync","scope":journal.scope,"checkpoint":journal.checkpoint()?,
        "caught_up":done,"elapsed_ms":start.elapsed().as_millis()})
    );
    Ok(done)
}

#[cfg(test)]
mod tests;
