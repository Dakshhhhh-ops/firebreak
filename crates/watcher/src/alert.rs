//! Alert sinks: console (always) and a generic JSON webhook (FIREBREAK_WEBHOOK_URL, optional).
use serde_json::Value;

pub struct Sinks {
    pub console: bool,
    webhook: Option<String>,
    http: reqwest::Client,
}

impl Sinks {
    pub fn from_env(console: bool) -> Self {
        Sinks { console, webhook: std::env::var("FIREBREAK_WEBHOOK_URL").ok().filter(|s| !s.is_empty()), http: reqwest::Client::new() }
    }

    pub async fn send(&self, line: &str, payload: &Value) {
        if self.console {
            println!("{line}");
        }
        if let Some(url) = &self.webhook {
            // An alert sink failing must never stop the watcher.
            if let Err(e) = self.http.post(url).json(payload).send().await {
                eprintln!("webhook failed: {e}");
            }
        }
    }
}
