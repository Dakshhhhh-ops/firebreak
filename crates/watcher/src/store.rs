//! SQLite store: alerts (every decision), trips (on-chain actions + outcomes), cursor.
//! The API (`packages/api`) reads this file read-only with `node:sqlite`.
use anyhow::Result;
use rusqlite::{params, Connection, OptionalExtension};

pub struct Store {
    conn: Connection,
}

pub const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY, pool TEXT NOT NULL, ledger INTEGER NOT NULL, ts INTEGER NOT NULL,
  kind TEXT NOT NULL, classes TEXT NOT NULL, message TEXT NOT NULL, mode TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS trips (
  id INTEGER PRIMARY KEY, pool TEXT NOT NULL, ledger INTEGER NOT NULL, ts INTEGER NOT NULL,
  lane TEXT NOT NULL, level INTEGER NOT NULL, signals INTEGER NOT NULL, evidence_hash TEXT NOT NULL,
  status TEXT NOT NULL, tx_hash TEXT, mode TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cursor (key TEXT PRIMARY KEY, value TEXT NOT NULL);
";

pub struct AlertRow<'a> {
    pub pool: &'a str,
    pub ledger: u32,
    pub ts: u64,
    pub kind: &'a str,
    pub classes: &'a str,
    pub message: &'a str,
    pub mode: &'a str,
    pub json: &'a str,
}

pub struct TripRow<'a> {
    pub pool: &'a str,
    pub ledger: u32,
    pub ts: u64,
    pub lane: &'a str,
    pub level: u32,
    pub signals: u32,
    pub evidence_hash: &'a str,
    pub status: &'a str,
    pub tx_hash: Option<&'a str>,
    pub mode: &'a str,
    pub json: &'a str,
}

impl Store {
    pub fn open(path: &str) -> Result<Self> {
        if let Some(dir) = std::path::Path::new(path).parent() {
            if !dir.as_os_str().is_empty() {
                std::fs::create_dir_all(dir)?;
            }
        }
        let conn = Connection::open(path)?;
        conn.execute_batch(SCHEMA)?;
        Ok(Store { conn })
    }

    pub fn memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(SCHEMA)?;
        Ok(Store { conn })
    }

    pub fn alert(&self, a: AlertRow) -> Result<()> {
        self.conn.execute(
            "INSERT INTO alerts (pool, ledger, ts, kind, classes, message, mode, json) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![a.pool, a.ledger, a.ts as i64, a.kind, a.classes, a.message, a.mode, a.json],
        )?;
        Ok(())
    }

    pub fn trip(&self, t: TripRow) -> Result<()> {
        self.conn.execute(
            "INSERT INTO trips (pool, ledger, ts, lane, level, signals, evidence_hash, status, tx_hash, mode, json) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
            params![t.pool, t.ledger, t.ts as i64, t.lane, t.level, t.signals, t.evidence_hash, t.status, t.tx_hash, t.mode, t.json],
        )?;
        Ok(())
    }

    pub fn clear_mode(&self, mode: &str) -> Result<()> {
        self.conn.execute("DELETE FROM alerts WHERE mode = ?1", [mode])?;
        self.conn.execute("DELETE FROM trips WHERE mode = ?1", [mode])?;
        Ok(())
    }

    pub fn cursor(&self, key: &str) -> Result<Option<String>> {
        Ok(self.conn.query_row("SELECT value FROM cursor WHERE key = ?1", [key], |r| r.get(0)).optional()?)
    }

    pub fn set_cursor(&self, key: &str, value: &str) -> Result<()> {
        self.conn.execute("INSERT INTO cursor (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value])?;
        Ok(())
    }

    pub fn count(&self, table: &str) -> Result<i64> {
        let sql = match table {
            "alerts" => "SELECT COUNT(*) FROM alerts",
            "trips" => "SELECT COUNT(*) FROM trips",
            _ => anyhow::bail!("unknown table"),
        };
        Ok(self.conn.query_row(sql, [], |r| r.get(0))?)
    }
}
