//! Alerts for people who lend in a pool that `shadow-pool` watches. They warn and do nothing else.
//!
//! Where they go is read from the environment only, because each address is a secret: it is never
//! printed, written or put in an error. The alerts log next to the recorder's log is the memory: what
//! was raised, what ended and what was delivered, so a restart repeats nothing and loses nothing.
//! Line types: `alert` (raised, ended or one-time) and `delivery`.
//!
//! Each target has its own thread and queue. A target that is down holds up neither the recorder nor
//! the other targets. A message can arrive twice if its answer got lost on the way. One that can't be
//! delivered within [`KEEP_TRYING`] is dropped, and the log says so.

use crate::{
    feed::utc,
    shadow::{append, open_lines, unix_now},
};
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashSet},
    fs::File,
    io::{BufRead, BufReader},
    path::Path,
    sync::mpsc::{sync_channel, Receiver, SyncSender},
    thread::{self, sleep},
    time::{Duration, Instant},
};

const WEBHOOK: &str = "FIREBREAK_ALERT_WEBHOOK";
const DISCORD: &str = "FIREBREAK_ALERT_DISCORD";
const TELEGRAM_TOKEN: &str = "FIREBREAK_ALERT_TELEGRAM_TOKEN";
const TELEGRAM_CHAT: &str = "FIREBREAK_ALERT_TELEGRAM_CHAT";

/// A message that could not be delivered for this long is dropped, and the log says so.
const KEEP_TRYING: u64 = 24 * 3600;
/// A message that arrives later than this after it was raised says when it was raised.
const LATE: u64 = 300;
const DOES_NOT: &str = "This only warns you. It moves no money and stops nothing: the pool is not \
    connected to Firebreak and works as before. It does not come from the pool's owners.";

enum Kind {
    Webhook,
    Discord,
    Telegram { chat: String },
}

/// No `Debug`: the URL is a secret.
pub struct Target {
    kind: Kind,
    url: String,
}

impl Target {
    fn name(&self) -> &'static str {
        match self.kind {
            Kind::Webhook => "webhook",
            Kind::Discord => "discord",
            Kind::Telegram { .. } => "telegram",
        }
    }

    fn body(&self, message: &Value, now: u64) -> Value {
        let mut text = message["text"].as_str().unwrap_or_default().to_string();
        let raised = message["raised_at"].as_u64().unwrap_or(now);
        if now > raised + LATE {
            text = format!("(Sent late. Raised {}.)\n{text}", time(raised));
        }
        let quiet = message["quiet"] == true;
        match &self.kind {
            Kind::Webhook => message.clone(),
            // 4096 is Discord's "no notification sound" flag.
            Kind::Discord => json!({ "content": text, "allowed_mentions": { "parse": [] },
                "flags": if quiet { 4096 } else { 0 } }),
            Kind::Telegram { chat } => json!({ "chat_id": chat, "text": text,
                "disable_notification": quiet, "disable_web_page_preview": true }),
        }
    }

    /// The error says what happened and never where: the address is a secret.
    fn send(&self, http: &ureq::Agent, message: &Value) -> Result<(), String> {
        let answer = http
            .post(&self.url)
            .send_json(self.body(message, unix_now()));
        match answer {
            Ok(r) if r.status().is_success() => Ok(()),
            Ok(r) => Err(format!("answered HTTP {}", r.status().as_u16())),
            Err(ureq::Error::StatusCode(n)) => Err(format!("answered HTTP {n}")),
            Err(ureq::Error::Timeout(_)) => Err("did not answer in time".into()),
            Err(ureq::Error::BadUri(_)) => Err("is not a valid address".into()),
            Err(_) => Err("could not be reached".into()),
        }
    }
}

fn agent() -> ureq::Agent {
    // No redirects: the address, which is the secret, must not be used to talk to anyone else.
    let config = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(10)))
        .max_redirects(0);
    config.build().into()
}

/// The targets set in the environment. `var` is `std::env::var` outside of tests.
pub fn targets(var: &dyn Fn(&str) -> Option<String>) -> Result<Vec<Target>> {
    let get = |k: &str| {
        var(k)
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
    };
    let mut out = Vec::new();
    if let Some(url) = get(WEBHOOK) {
        ensure!(
            url.starts_with("https://") || url.starts_with("http://"),
            "{WEBHOOK} must start with https:// or http://"
        );
        let kind = Kind::Webhook;
        out.push(Target { kind, url });
    }
    if let Some(url) = get(DISCORD) {
        ensure!(
            url.starts_with("https://") && url.contains("/api/webhooks/"),
            "{DISCORD} must be the webhook URL that Discord shows"
        );
        let kind = Kind::Discord;
        out.push(Target { kind, url });
    }
    match (get(TELEGRAM_TOKEN), get(TELEGRAM_CHAT)) {
        (Some(token), Some(chat)) => {
            let ok = |c: char| c.is_ascii_alphanumeric() || ":_-".contains(c);
            ensure!(
                token.contains(':') && token.chars().all(ok),
                "{TELEGRAM_TOKEN} must be the token that BotFather shows"
            );
            out.push(Target {
                kind: Kind::Telegram { chat },
                url: format!("https://api.telegram.org/bot{token}/sendMessage"),
            });
        }
        (None, None) => {}
        _ => bail!("set both {TELEGRAM_TOKEN} and {TELEGRAM_CHAT}, or neither"),
    }
    Ok(out)
}

/// Sends one labelled message to every target and says which ones took it.
pub fn test_alert(targets: &[Target], pool: &str) -> Result<()> {
    ensure!(
        !targets.is_empty(),
        "no alert target is set. Set {WEBHOOK}, {DISCORD}, or {TELEGRAM_TOKEN} and {TELEGRAM_CHAT}"
    );
    let now = unix_now();
    let text = format!(
        "TEST, nothing happened. Alerts about {pool} will arrive here.\nSent {}.\n{DOES_NOT}",
        time(now)
    );
    let message = json!({ "source": "firebreak-watcher", "version": 1, "id": "test", "test": true,
        "kind": "test", "event": "info", "quiet": false, "pool": { "name": pool }, "raised_at": now,
        "text": text, "does_not": DOES_NOT });
    let http = agent();
    let mut failed = 0;
    for t in targets {
        match t.send(&http, &message) {
            Ok(()) => println!("{}: test message sent", t.name()),
            Err(e) => {
                failed += 1;
                println!("{}: NOT sent, the address {e}", t.name());
            }
        }
    }
    ensure!(failed == 0, "{failed} of {} targets failed", targets.len());
    Ok(())
}

/// Unix seconds as "2026-12-23 19:40:26 UTC".
pub fn time(ts: u64) -> String {
    utc(ts).replace('T', " ").replace('Z', " UTC")
}

/// What a message is about.
#[derive(Clone, Default)]
pub struct Note {
    /// One plain sentence.
    pub sentence: String,
    /// The numbers and the ledger, in words.
    pub numbers: String,
    pub reserve: Option<String>,
    pub ledger: u32,
    /// The same numbers for programs.
    pub facts: Value,
}

/// The state of one thing we watch, for example "would-be stop on XLM". A thing that can't be told
/// right now is simply not reported, and then nothing changes.
pub enum Check {
    /// `key` tells one problem from the next of the same kind.
    Bad { key: u64, note: Note },
    /// What to say if it had been bad.
    Fine(Note),
    /// It was bad and is over, and nobody was told.
    Missed(Note),
}

struct Delivery {
    id: String,
    target: &'static str,
    ok: bool,
    tries: u32,
}

const CAPACITY: usize = 32;

// The append-only alert log doubles as a FIFO. Each destination has its own
// cursor, so even a day-long outage needs only CAPACITY messages in memory.
struct Outbox {
    name: &'static str,
    reader: BufReader<File>,
    delivered: HashSet<String>,
    tx: SyncSender<Value>,
    pending: usize,
}

impl Outbox {
    fn refill(&mut self) -> Result<()> {
        let mut line = String::new();
        while self.pending < CAPACITY {
            line.clear();
            if self.reader.read_line(&mut line)? == 0 {
                break;
            }
            let row: Value = serde_json::from_str(&line)?;
            if row["type"] != "alert"
                || !row["targets"]
                    .as_array()
                    .is_some_and(|ts| ts.iter().any(|t| t == self.name))
            {
                continue;
            }
            let id = row["message"]["id"].as_str().context("missing alert id")?;
            if self.delivered.remove(id) {
                continue;
            }
            self.tx
                .try_send(row["message"].clone())
                .map_err(|_| anyhow::anyhow!("{} worker unavailable", self.name))?;
            self.pending += 1;
        }
        Ok(())
    }
}

pub struct Alerter {
    file: File,
    pool: Value,
    /// Open problems: (kind, reserve) to key.
    active: BTreeMap<(String, String), u64>,
    raised: u64,
    queues: Vec<Outbox>,
    done: Receiver<Delivery>,
}

impl Alerter {
    /// `first_wait`: seconds before the first repeat. Each further one waits five times longer, at most 10 minutes.
    pub fn open(
        path: &Path,
        pool: Value,
        targets: Vec<Target>,
        first_wait: Duration,
    ) -> Result<Self> {
        let (file, lines) = open_lines(path)?;
        let (mut active, mut raised) = (BTreeMap::new(), 0);
        let mut delivered = HashSet::new();
        for v in &lines {
            let text = |k: &str| v[k].as_str().unwrap_or_default().to_string();
            match v["type"].as_str() {
                Some("alert") => {
                    raised += 1;
                    let slot = (text("kind"), text("reserve"));
                    match v["event"].as_str() {
                        Some("start") => {
                            active.insert(slot, v["key"].as_u64().context("bad alerts log")?);
                        }
                        Some("end") => {
                            active.remove(&slot);
                        }
                        _ => {}
                    }
                }
                Some("delivery") => {
                    delivered.insert((text("id"), text("target")));
                }
                _ => {}
            }
        }
        drop(lines);
        let (report, done) = sync_channel(CAPACITY * targets.len());
        let mut queues = Vec::new();
        for t in targets {
            let (tx, rx) = sync_channel(CAPACITY);
            let report = report.clone();
            let name = t.name();
            queues.push(Outbox {
                name,
                tx,
                pending: 0,
                reader: BufReader::new(File::open(path)?),
                delivered: delivered
                    .iter()
                    .filter(|(_, target)| target == name)
                    .map(|(id, _)| id.clone())
                    .collect(),
            });
            thread::spawn(move || deliver(&t, &rx, &report, first_wait));
        }
        let mut a = Alerter {
            file,
            pool,
            active,
            raised,
            queues,
            done,
        };
        a.refill()?;
        Ok(a)
    }

    fn refill(&mut self) -> Result<()> {
        self.queues.iter_mut().try_for_each(Outbox::refill)
    }

    /// Reports the present state of one thing. Sends only if it changed. The end is a quiet message.
    pub fn check(&mut self, kind: &str, check: Check) -> Result<()> {
        let reserve = match &check {
            Check::Bad { note, .. } | Check::Fine(note) | Check::Missed(note) => {
                note.reserve.clone()
            }
        };
        let slot = (kind.to_string(), reserve.unwrap_or_default());
        let open = self.active.get(&slot).copied();
        match check {
            Check::Bad { key, note } if open != Some(key) => {
                self.raise(kind, "start", key, note, false)?;
                self.active.insert(slot, key);
            }
            Check::Fine(note) => {
                if let Some(key) = open {
                    self.raise(kind, "end", key, note, true)?;
                    self.active.remove(&slot);
                }
            }
            Check::Missed(note) => self.once(kind, note, false)?,
            Check::Bad { .. } => {}
        }
        Ok(())
    }

    pub fn is_open(&self, kind: &str) -> bool {
        self.active.keys().any(|(k, _)| k == kind)
    }

    /// Something that happened once and has no end.
    pub fn once(&mut self, kind: &str, note: Note, quiet: bool) -> Result<()> {
        self.raise(kind, "info", 0, note, quiet)
    }

    fn raise(&mut self, kind: &str, event: &str, key: u64, n: Note, quiet: bool) -> Result<()> {
        let now = unix_now();
        let text = format!(
            "{}{}\n{}\n{DOES_NOT}",
            if event == "end" { "Over: " } else { "" },
            n.sentence,
            n.numbers
        );
        let id = format!("{now}-{}", self.raised);
        let message = json!({ "source": "firebreak-watcher", "version": 1, "id": id, "test": false,
            "kind": kind, "event": event, "quiet": quiet, "pool": self.pool, "reserve": n.reserve,
            "ledger": n.ledger, "raised_at": now, "facts": n.facts, "text": text, "does_not": DOES_NOT });
        let names: Vec<_> = self.queues.iter().map(|q| q.name).collect();
        append(
            &mut self.file,
            &json!({ "type": "alert", "kind": kind, "reserve": n.reserve.unwrap_or_default(), "event": event,
                "key": key, "targets": names, "message": message }),
        )?;
        self.raised += 1;
        self.refill()?;
        println!("alert: {kind} {event}");
        Ok(())
    }

    /// Writes down what was delivered since the last call. Does not wait.
    pub fn settle(&mut self) -> Result<()> {
        while let Ok(d) = self.done.try_recv() {
            self.write(d)?;
        }
        Ok(())
    }

    /// Waits until everything is delivered or the time is up. The rest is sent by the next run.
    pub fn finish(&mut self, limit: Duration) -> Result<()> {
        let until = Instant::now() + limit;
        while self.queues.iter().any(|q| q.pending > 0) {
            let left = until.saturating_duration_since(Instant::now());
            let Ok(d) = self.done.recv_timeout(left) else {
                eprintln!("undelivered alerts remain in the log for the next run");
                break;
            };
            self.write(d)?;
        }
        Ok(())
    }

    fn write(&mut self, d: Delivery) -> Result<()> {
        append(
            &mut self.file,
            &json!({ "type": "delivery", "id": d.id, "target": d.target, "ok": d.ok,
                "tries": d.tries, "at": unix_now() }),
        )?;
        let q = self
            .queues
            .iter_mut()
            .find(|q| q.name == d.target)
            .context("unknown delivery target")?;
        q.pending -= 1;
        q.refill()
    }
}

/// One target's thread: messages in order, each until it is delivered or too old.
fn deliver(
    t: &Target,
    queue: &Receiver<Value>,
    report: &SyncSender<Delivery>,
    first_wait: Duration,
) {
    let http = agent();
    for message in queue {
        let raised = message["raised_at"].as_u64().unwrap_or(0);
        let (mut tries, mut wait) = (0, first_wait);
        let ok = loop {
            tries += 1;
            let Err(e) = t.send(&http, &message) else {
                break true;
            };
            if tries == 1 {
                eprintln!("{}: the {} address {e}; trying again", unix_now(), t.name());
            }
            if unix_now() > raised + KEEP_TRYING {
                eprintln!("{}: gave up on one {} alert", unix_now(), t.name());
                break false;
            }
            sleep(wait);
            wait = (wait * 5).min(Duration::from_secs(600));
        };
        let id = message["id"].as_str().unwrap_or_default().to_string();
        let target = t.name();
        if report
            .send(Delivery {
                id,
                target,
                ok,
                tries,
            })
            .is_err()
        {
            return;
        }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::{
        fs,
        io::{Read, Write},
        net::TcpListener,
        path::PathBuf,
        sync::{Arc, Mutex},
    };

    /// A local endpoint: answers with the given statuses in turn, then 200, and keeps what it got.
    /// Status 0 means it takes the connection and never answers.
    pub struct Fake {
        pub url: String,
        got: Arc<Mutex<Vec<(String, Value)>>>,
    }

    impl Fake {
        pub fn new(statuses: &[u16]) -> Fake {
            let statuses = statuses.to_vec();
            let mut statuses = statuses.into_iter();
            Fake::answering(move |_| (statuses.next().unwrap_or(200), String::new()))
        }

        /// The same with a body in the answer. Gets the body of the request.
        pub fn answering(mut answer: impl FnMut(&Value) -> (u16, String) + Send + 'static) -> Fake {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}/SECRET", listener.local_addr().unwrap());
            let got = Arc::new(Mutex::new(Vec::new()));
            let keep = got.clone();
            thread::spawn(move || {
                let mut hung = Vec::new();
                for stream in listener.incoming() {
                    let mut s = stream.unwrap();
                    let (mut raw, mut buf) = (Vec::new(), [0; 4096]);
                    let (path, body) = loop {
                        let n = s.read(&mut buf).unwrap();
                        raw.extend_from_slice(&buf[..n]);
                        let text = String::from_utf8_lossy(&raw).to_string();
                        let Some((head, body)) = text.split_once("\r\n\r\n") else {
                            continue;
                        };
                        let path = head.split(' ').nth(1).unwrap().to_string();
                        if let Ok(v) = serde_json::from_str(body) {
                            break (path, v);
                        }
                    };
                    let (status, text) = answer(&body);
                    keep.lock().unwrap().push((path, body));
                    if status == 0 {
                        hung.push(s);
                        continue;
                    }
                    let answer = format!(
                        "HTTP/1.1 {status} X\r\nLocation: /elsewhere\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
                        text.len()
                    );
                    s.write_all(answer.as_bytes()).unwrap();
                }
            });
            Fake { url, got }
        }

        pub fn bodies(&self) -> Vec<Value> {
            self.got
                .lock()
                .unwrap()
                .iter()
                .map(|g| g.1.clone())
                .collect()
        }

        pub fn target(&self) -> Target {
            self.of(Kind::Webhook)
        }

        fn of(&self, kind: Kind) -> Target {
            let url = self.url.clone();
            Target { kind, url }
        }
    }

    pub fn path(name: &str) -> PathBuf {
        let file = format!("firebreak-alerts-{}-{name}.jsonl", std::process::id());
        let path = std::env::temp_dir().join(file);
        let _ = fs::remove_file(&path);
        path
    }

    pub fn open(path: &Path, targets: Vec<Target>) -> Alerter {
        let pool = json!({ "name": "Test pool" });
        Alerter::open(path, pool, targets, Duration::from_millis(5)).unwrap()
    }

    const WAIT: Duration = Duration::from_secs(8);

    #[test]
    fn backlog_spills_to_disk_and_drains_in_order() {
        let (p, fake) = (path("overflow"), Fake::new(&[]));
        let mut a = open(&p, vec![fake.target()]);
        for i in 0..CAPACITY + 4 {
            let n = Note {
                ledger: i as u32,
                ..note("incident")
            };
            a.once("test", n, false).unwrap();
        }
        assert_eq!(a.queues[0].pending, CAPACITY);
        a.finish(WAIT).unwrap();
        assert_eq!(a.queues[0].pending, 0);
        drop(a);
        open(&p, vec![fake.target()]).finish(WAIT).unwrap();
        let got: Vec<_> = fake
            .bodies()
            .iter()
            .map(|v| v["ledger"].as_u64().unwrap())
            .collect();
        assert_eq!(got, (0..CAPACITY as u64 + 4).collect::<Vec<_>>());
    }

    fn note(sentence: &str) -> Note {
        Note {
            sentence: sentence.into(),
            numbers: "Ledger 7.".into(),
            reserve: Some("XLM".into()),
            ledger: 7,
            facts: Value::Null,
        }
    }

    fn bad(key: u64) -> Check {
        let note = note("It broke.");
        Check::Bad { key, note }
    }

    fn fine() -> Check {
        Check::Fine(note("It works."))
    }

    #[test]
    fn a_problem_is_sent_once_and_its_end_once_and_quietly() {
        let (p, fake) = (path("once"), Fake::new(&[]));
        let mut a = open(&p, vec![fake.target()]);
        for check in [
            fine(),
            bad(1),
            bad(1),
            bad(1),
            fine(),
            fine(),
            bad(2),
            bad(3),
        ] {
            a.check("stop", check).unwrap();
        }
        a.finish(WAIT).unwrap();
        let got = fake.bodies();
        let events: Vec<_> = got.iter().map(|g| (&g["event"], &g["quiet"])).collect();
        let (start, end) = (json!("start"), json!("end"));
        let (yes, no) = (json!(true), json!(false));
        assert_eq!(
            events,
            [(&start, &no), (&end, &yes), (&start, &no), (&start, &no)]
        );
        let text = got[0]["text"].as_str().unwrap();
        assert!(
            text.starts_with("It broke.\nLedger 7.\nThis only warns you."),
            "{text}"
        );
        assert!(text.contains("moves no money and stops nothing"));
        assert!(got[1]["text"]
            .as_str()
            .unwrap()
            .starts_with("Over: It works."));
        fs::remove_file(p).unwrap();
    }

    #[test]
    fn a_restart_repeats_nothing_and_sends_what_was_not_delivered() {
        let p = path("restart");
        let down = Fake::new(&[500; 1000]);
        let mut a = open(&p, vec![down.target()]);
        a.check("stop", bad(1)).unwrap();
        a.finish(Duration::from_millis(50)).unwrap();
        drop(a);
        let up = Fake::new(&[]);
        let mut a = open(&p, vec![up.target()]);
        a.check("stop", bad(1)).unwrap();
        a.finish(WAIT).unwrap();
        assert_eq!(up.bodies().len(), 1);
        drop(a);
        let mut a = open(&p, vec![up.target()]);
        a.check("stop", bad(1)).unwrap();
        a.finish(WAIT).unwrap();
        assert_eq!(up.bodies().len(), 1);
        a.check("stop", fine()).unwrap();
        a.finish(WAIT).unwrap();
        assert_eq!(up.bodies()[1]["event"], "end");
        fs::remove_file(p).unwrap();
    }

    #[test]
    fn a_dead_target_is_retried_and_holds_nobody_up() {
        let p = path("dead");
        let (hangs, fails) = (Fake::new(&[0; 9]), Fake::new(&[503, 429, 302]));
        let mut a = open(&p, vec![hangs.of(Kind::Discord), fails.target()]);
        let start = Instant::now();
        a.check("stop", bad(1)).unwrap();
        a.settle().unwrap();
        assert!(start.elapsed() < Duration::from_secs(1));
        a.finish(Duration::from_secs(4)).unwrap();
        // Three failures, among them a redirect that is not followed, then it arrives.
        let paths: Vec<_> = fails
            .got
            .lock()
            .unwrap()
            .iter()
            .map(|g| g.0.clone())
            .collect();
        assert_eq!(paths, ["/SECRET"; 4]);
        let log = fs::read_to_string(&p).unwrap();
        assert!(log.contains(r#""target":"webhook","tries":4"#), "{log}");
        assert!(!log.contains("SECRET") && !log.contains("127.0.0.1"));
        fs::remove_file(p).unwrap();
    }

    #[test]
    fn each_service_gets_its_own_format() {
        let fake = Fake::new(&[]);
        let message = json!({ "text": "Hello", "quiet": true, "raised_at": 1_000_000 });
        let discord = fake.of(Kind::Discord).body(&message, 1_000_000);
        assert_eq!(
            discord,
            json!({ "content": "Hello", "allowed_mentions": { "parse": [] }, "flags": 4096 })
        );
        let kind = Kind::Telegram { chat: "42".into() };
        let telegram = fake.of(kind).body(&message, 1_000_000 + 301);
        assert_eq!(telegram["chat_id"], "42");
        assert_eq!(telegram["disable_notification"], true);
        let text = "(Sent late. Raised 1970-01-12 13:46:40 UTC.)\nHello";
        assert_eq!(telegram["text"], text);
        assert_eq!(fake.target().body(&message, 0), message);
    }

    #[test]
    fn targets_come_from_the_environment_and_errors_keep_the_secret() {
        let read = |set: &[(&str, &str)]| {
            let set: BTreeMap<_, _> = set
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect();
            targets(&|k| set.get(k).cloned())
        };
        assert!(read(&[]).unwrap().is_empty());
        assert!(read(&[(WEBHOOK, "  ")]).unwrap().is_empty());
        let all = read(&[
            (WEBHOOK, "http://localhost:9/x"),
            (DISCORD, "https://discord.com/api/webhooks/1/abc"),
            (TELEGRAM_TOKEN, "1:abc"),
            (TELEGRAM_CHAT, "42"),
        ]);
        let all = all.unwrap();
        let names: Vec<_> = all.iter().map(Target::name).collect();
        assert_eq!(names, ["webhook", "discord", "telegram"]);
        assert_eq!(all[2].url, "https://api.telegram.org/bot1:abc/sendMessage");
        for wrong in [
            (WEBHOOK, "SECRET"),
            (DISCORD, "https://example.org/SECRET"),
            (TELEGRAM_TOKEN, "1:SECRET"),
        ] {
            let e = read(&[wrong]).err().unwrap();
            assert!(!format!("{e:#}").contains("SECRET"), "{e:#}");
        }
        let token = [(TELEGRAM_TOKEN, "1:SECRET/../x"), (TELEGRAM_CHAT, "42")];
        assert!(!format!("{:#}", read(&token).err().unwrap()).contains("SECRET"));
    }

    #[test]
    fn a_test_alert_is_labelled_and_reports_failure() {
        assert!(test_alert(&[], "Test pool").is_err());
        let fake = Fake::new(&[200, 404]);
        test_alert(&[fake.target()], "Test pool").unwrap();
        let got = fake.bodies();
        assert_eq!(got[0]["test"], true);
        assert!(got[0]["text"]
            .as_str()
            .unwrap()
            .starts_with("TEST, nothing happened."));
        let e = test_alert(&[fake.target()], "Test pool").unwrap_err();
        assert_eq!(e.to_string(), "1 of 1 targets failed");
    }
}
