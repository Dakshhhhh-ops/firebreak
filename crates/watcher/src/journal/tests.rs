use super::*;
use anyhow::bail;

fn item(id: u32, at: u64) -> Value {
    json!({"id":id,"pool":"p","asset":"x","mode":1,"outcome":0,"opened_ts":at,
    "opened_ledger":id,"closed_ledger":0,"dao_only":false,"evidence_hash":"ab".repeat(32)})
}

fn closed(id: u32, at: u64) -> Value {
    let mut v = item(id, at);
    v["closed_ledger"] = json!(id + 1);
    v["outcome"] = json!(1);
    v
}

struct Mock(Vec<Value>, u64);
impl Source for Mock {
    fn head(&self) -> Result<(u32, u32, u64)> {
        Ok((self.0.len() as u32, 500, self.1))
    }
    fn read(&self, id: u32, _: u32) -> Result<Value> {
        let v = &self.0[id as usize - 1];
        if v.is_null() {
            bail!("missing id");
        }
        Ok(v.clone())
    }
    fn close_time(&self, _: u32) -> Option<u64> {
        Some(self.1)
    }
}

fn drain(j: &Journal) -> Vec<String> {
    let mut kinds = vec![];
    j.drain(|v| {
        kinds.push(v["event"].as_str().unwrap().to_owned());
        Ok(())
    })
    .unwrap();
    kinds
}

#[test]
fn restart_recovers_missed_open_close_and_pending_delivery() {
    let file = std::env::temp_dir().join(format!(
        "fb-{}-{}.sqlite3",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    {
        let mut j = Journal::open(&file, "one").unwrap();
        j.reconcile(&Mock(vec![item(1, 1)], 10)).unwrap();
        assert!(j.drain(|_| bail!("output unavailable")).is_err());
    }
    {
        let mut j = Journal::open(&file, "one").unwrap();
        let s = Mock(vec![closed(1, 1), closed(2, 20), item(3, 40)], 60);
        j.reconcile(&s).unwrap();
        assert_eq!(
            drain(&j),
            [
                "incident_observed",
                "incident_closed",
                "incident_observed",
                "incident_closed",
                "incident_observed",
                "repeated_incidents"
            ]
        );
        j.reconcile(&s).unwrap();
        assert!(drain(&j).is_empty());
        assert_eq!(j.report().unwrap()["open"], 1);
        assert_eq!(
            Journal::open(&file, "two").unwrap().checkpoint().unwrap(),
            0
        );
    }
    std::fs::remove_file(file).unwrap();
}

#[test]
fn gaps_are_retryable_and_count_regressions_do_not_rewind() {
    let mut j = Journal::open(Path::new(":memory:"), "p").unwrap();
    let mut s = Mock(vec![item(1, 1), Value::Null, item(3, 3)], 30);
    assert!(j.reconcile(&s).is_err());
    assert_eq!(j.checkpoint().unwrap(), 1);
    assert!(j.report().unwrap()["last_complete_ledger"].is_null());
    s.0[1] = item(2, 2);
    j.reconcile(&s).unwrap();
    assert_eq!(j.checkpoint().unwrap(), 3);
    s.0[0]["evidence_hash"] = json!("cd".repeat(32));
    assert!(j.reconcile(&s).is_err());
    s.0.clear();
    assert!(j.reconcile(&s).is_err());
}

#[test]
fn continuous_openings_do_not_spam_review_at_hour_boundary() {
    let mut j = Journal::open(Path::new(":memory:"), "p").unwrap();
    for i in 1..=20 {
        j.record(&closed(i, u64::from(i) * 1200), 30000, None)
            .unwrap();
    }
    assert_eq!(
        drain(&j)
            .iter()
            .filter(|k| *k == "repeated_incidents")
            .count(),
        1
    );
}

#[test]
fn review_counts_distinct_incidents_and_rearms_after_a_quiet_period() {
    let mut j = Journal::open(Path::new(":memory:"), "p").unwrap();
    for (id, at, review) in [
        (1, 1, false),
        (2, 20, false),
        (2, 20, false),
        (3, 40, true),
        (4, 50, false),
        (5, 3650, false),
        (6, 3651, false),
        (7, 3652, true),
    ] {
        j.record(&closed(id, at), 4000, None).unwrap();
        assert_eq!(drain(&j).iter().any(|s| s == "repeated_incidents"), review);
    }
}

#[test]
fn escalation_is_advisory_and_stops_on_close() {
    let mut j = Journal::open(Path::new(":memory:"), "p").unwrap();
    let v = item(1, 1);
    j.record(&v, 900, None).unwrap();
    assert_eq!(drain(&j), ["incident_observed"]);
    for (delay, stage) in STAGES {
        j.record(&v, 1 + delay, None).unwrap();
        j.record(&v, 2 + delay, None).unwrap();
        assert_eq!(drain(&j), [stage]);
    }
    j.record(&closed(1, 1), 90000, None).unwrap();
    assert_eq!(drain(&j), ["incident_closed"]);
    let mut shadow = item(2, 2);
    shadow["mode"] = json!(0);
    j.record(&shadow, 90000, None).unwrap();
    assert_eq!(drain(&j), ["incident_observed"]);
}

#[test]
fn paged_backfill_commits_contiguous_batches() {
    let mut j = Journal::open(Path::new(":memory:"), "p").unwrap();
    let s = Mock((1..=40).map(|i| closed(i, u64::from(i))).collect(), 100);
    assert!(!j.reconcile(&s).unwrap());
    assert_eq!(j.checkpoint().unwrap(), BATCH);
    assert!(j.reconcile(&s).unwrap());
    assert_eq!(j.checkpoint().unwrap(), 40);
}

#[test]
fn after_outage_only_latest_due_stage_is_escalated_and_lag_is_reported() {
    let mut j = Journal::open(Path::new(":memory:"), "p").unwrap();
    let mut incident = item(1, 1);
    incident["dao_only"] = json!(true);
    let mut s = Mock(vec![incident], 25000);
    j.reconcile(&s).unwrap();
    assert_eq!(
        drain(&j),
        ["incident_observed", "dao_only", "incident_assessment"]
    );
    let r = j.report().unwrap();
    assert_eq!(r["recent"][0]["notices"][2]["delivered"], true);
    s.1 = 15000;
    assert!(j.reconcile(&s).is_err());
    assert_eq!(j.report().unwrap()["last_complete_ts"], 25000);
}
