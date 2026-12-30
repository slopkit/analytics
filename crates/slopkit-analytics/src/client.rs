//! Batched analytics client (mirrors `index.ts`).

use std::fmt;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::sync::Mutex as AsyncMutex;

use crate::auth::authorization_header;
use crate::chunk::{json_byte_length, pack_chunks};
use crate::types::{
    EventCall, MetricOpts, MetricPoint, DEFAULT_TIMEOUT_MS, EVENT_BATCH_MAX_BYTES, MAX_QUEUED,
    METRIC_BATCH_MAX_BYTES, SINGLE_ITEM_MAX_BYTES,
};

#[derive(Debug, Clone)]
pub struct AnalyticsError(pub String);

impl fmt::Display for AnalyticsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for AnalyticsError {}

#[derive(Debug, Clone, Default)]
pub struct AnalyticsOptions {
    pub host: String,
    pub write_key: Option<String>,
    /// Accepted for API parity with the JS SDK; flushing is explicit here.
    pub flush_interval_ms: Option<u64>,
    /// How long one POST may take (connect to last byte). Defaults to
    /// [`DEFAULT_TIMEOUT_MS`], so a collector that stops answering cannot
    /// hold `flush` forever.
    pub timeout_ms: Option<u64>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Event,
    Metric,
}

#[derive(Clone)]
struct Queued {
    kind: Kind,
    body: Value,
}

struct Inner {
    host: String,
    write_key: Option<String>,
    /// `Err` when no client could be built, e.g. a host without a CA bundle
    /// (the platform verifier loads it up front). Flushes then fail like an
    /// unreachable collector instead of panicking.
    client: Result<reqwest::Client, String>,
    queue: Mutex<Vec<Queued>>,
    flush_lock: AsyncMutex<()>,
}

#[derive(Clone)]
pub struct Analytics {
    inner: Arc<Inner>,
}

/// Install rustls' ring provider as the process default, unless the
/// application already installed one. reqwest is built without a provider of
/// its own (`rustls-no-provider`), so an HTTPS client needs one in place.
pub fn ensure_crypto_provider() {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        // Losing a race to another thread's install is fine: one is in place.
        // rustls 0.23.48 deprecates ring's provider (no post-quantum key
        // exchange); SlopKit stays on ring by choice, so allow it.
        #[allow(deprecated)]
        let provider = rustls::crypto::ring::default_provider();
        let _ = provider.install_default();
    }
}

/// Create an analytics client for a local or hosted collector.
pub fn create_analytics(opts: AnalyticsOptions) -> Analytics {
    ensure_crypto_provider();
    let timeout = Duration::from_millis(opts.timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS));
    let client = reqwest::Client::builder()
        .timeout(timeout)
        .connect_timeout(timeout)
        .build()
        .map_err(|err| err.to_string());
    Analytics {
        inner: Arc::new(Inner {
            host: opts.host.trim_end_matches('/').to_string(),
            write_key: opts.write_key,
            client,
            queue: Mutex::new(Vec::new()),
            flush_lock: AsyncMutex::new(()),
        }),
    }
}

impl Analytics {
    fn enqueue(&self, kind: Kind, mut body: Value) {
        if kind == Kind::Metric {
            let valid = body.get("value").and_then(Value::as_f64).is_some();
            if !valid {
                return;
            }
        }
        if kind == Kind::Event {
            let has_identity = body
                .get("userId")
                .and_then(Value::as_str)
                .is_some_and(|v| !v.is_empty())
                || body
                    .get("anonymousId")
                    .and_then(Value::as_str)
                    .is_some_and(|v| !v.is_empty());
            if !has_identity {
                return;
            }
            if body.get("type").and_then(Value::as_str) == Some("track")
                && !body
                    .get("event")
                    .and_then(Value::as_str)
                    .is_some_and(|v| !v.trim().is_empty())
            {
                return;
            }
        }
        if let Some(map) = body.as_object_mut() {
            let id_key = "messageId";
            if !map.get(id_key).is_some_and(|v| !v.is_null()) {
                map.insert(
                    id_key.to_string(),
                    Value::String(uuid::Uuid::new_v4().to_string()),
                );
            }
            let time_key = if kind == Kind::Metric {
                "time"
            } else {
                "timestamp"
            };
            if !map.get(time_key).is_some_and(|v| !v.is_null()) {
                map.insert(time_key.to_string(), Value::String(chrono_like_now()));
            }
        }
        if json_byte_length(&body) > SINGLE_ITEM_MAX_BYTES {
            return;
        }
        if kind == Kind::Metric
            && json_byte_length(&json!({"metrics": [body.clone()]})) > METRIC_BATCH_MAX_BYTES
        {
            return;
        }
        let mut queue = self.inner.queue.lock().expect("analytics queue");
        queue.push(Queued { kind, body });
        keep_newest(&mut queue);
    }

    /// Items waiting for the next flush.
    pub fn queued(&self) -> usize {
        self.inner.queue.lock().expect("analytics queue").len()
    }

    fn event(&self, kind: &str, body: EventCall) {
        let mut value = serde_json::to_value(&body).unwrap_or_else(|_| json!({}));
        if let Some(map) = value.as_object_mut() {
            map.insert("type".to_string(), Value::String(kind.to_string()));
        }
        self.enqueue(Kind::Event, value);
    }

    pub fn events_track(&self, body: EventCall) {
        self.event("track", body);
    }

    pub fn events_identify(&self, body: EventCall) {
        self.event("identify", body);
    }

    pub fn events_page(&self, body: EventCall) {
        self.event("page", body);
    }

    pub fn events_screen(&self, body: EventCall) {
        self.event("screen", body);
    }

    pub fn events_group(&self, body: EventCall) {
        self.event("group", body);
    }

    pub fn events_alias(&self, body: EventCall) {
        self.event("alias", body);
    }

    /// Queue a metric point. `unit` defaults to none.
    pub fn metrics_record(&self, name: &str, value: f64, opts: MetricOpts) {
        let body = serde_json::to_value(MetricPoint {
            name: name.to_string(),
            value,
            unit: opts.unit,
            attributes: opts.attributes,
            time: opts.time,
            kind: opts.kind,
            message_id: opts.message_id,
        })
        .unwrap_or_else(|_| json!({}));
        self.enqueue(Kind::Metric, body);
    }

    pub fn metrics_record_many(&self, points: &[MetricPoint]) {
        for point in points {
            let body = serde_json::to_value(point).unwrap_or_else(|_| json!({}));
            self.enqueue(Kind::Metric, body);
        }
    }

    /// Send everything queued. Serialized so concurrent flushes do not race.
    pub async fn flush(&self) -> Result<(), AnalyticsError> {
        let _guard = self.inner.flush_lock.lock().await;
        self.flush_once().await
    }

    pub fn close(&self) {
        // No background timer; flushing is explicit.
    }

    async fn flush_once(&self) -> Result<(), AnalyticsError> {
        let snapshot: Vec<Queued> = {
            let mut queue = self.inner.queue.lock().expect("analytics queue");
            std::mem::take(&mut *queue)
        };
        if snapshot.is_empty() {
            return Ok(());
        }
        let events: Vec<Queued> = snapshot
            .iter()
            .filter(|i| i.kind == Kind::Event)
            .map(clone_queued)
            .collect();
        let metrics: Vec<Queued> = snapshot
            .iter()
            .filter(|i| i.kind == Kind::Metric)
            .map(clone_queued)
            .collect();

        let event_chunks = pack_chunks(
            &events,
            EVENT_BATCH_MAX_BYTES,
            |batch| json!({"batch": batch.iter().map(|i| i.body.clone()).collect::<Vec<_>>()}),
        );
        let metric_chunks = pack_chunks(
            &metrics,
            METRIC_BATCH_MAX_BYTES,
            |batch| json!({"metrics": batch.iter().map(|i| i.body.clone()).collect::<Vec<_>>()}),
        );

        let mut failed: Vec<Queued> = Vec::new();
        let mut first_error: Option<AnalyticsError> = None;

        let mut posts = Vec::new();
        for chunk in &event_chunks {
            posts.push(("/v1/batch", event_bodies(chunk), chunk));
        }
        for chunk in &metric_chunks {
            posts.push(("/v1/metrics", metric_bodies(chunk), chunk));
        }
        for (path, body, chunk) in posts {
            if let Err(err) = self.post_chunk(path, body, chunk, &mut failed).await {
                first_error.get_or_insert(err);
            }
        }

        if !failed.is_empty() {
            let mut queue = self.inner.queue.lock().expect("analytics queue");
            let mut next: Vec<Queued> = failed;
            next.extend(queue.drain(..));
            *queue = next;
            keep_newest(&mut queue);
        }
        match first_error {
            Some(err) => Err(err),
            None => Ok(()),
        }
    }

    async fn post_chunk(
        &self,
        path: &str,
        body: Value,
        items: &[Queued],
        failed: &mut Vec<Queued>,
    ) -> Result<(), AnalyticsError> {
        let client = match &self.inner.client {
            Ok(client) => client,
            Err(err) => {
                failed.extend(items.iter().map(clone_queued));
                return Err(AnalyticsError(format!("{path}: {err}")));
            }
        };
        let mut request = client.post(format!("{}{path}", self.inner.host));
        request = request.header("content-type", "application/json");
        for (key, value) in authorization_header(self.inner.write_key.as_deref()) {
            request = request.header(key, value);
        }
        match request.json(&body).send().await {
            Ok(response) if response.status().is_success() => Ok(()),
            Ok(response) => {
                // 429: the collector's rate limit, which stores nothing.
                let status = response.status().as_u16();
                if status == 429 || status >= 500 {
                    failed.extend(items.iter().map(clone_queued));
                }
                Err(AnalyticsError(format!("{path} {status}")))
            }
            Err(err) => {
                failed.extend(items.iter().map(clone_queued));
                Err(AnalyticsError(err.to_string()))
            }
        }
    }
}

/// Drops the oldest items past [`MAX_QUEUED`], so a collector that stays
/// down cannot grow the queue without bound.
fn keep_newest(queue: &mut Vec<Queued>) {
    if queue.len() > MAX_QUEUED {
        let excess = queue.len() - MAX_QUEUED;
        queue.drain(..excess);
    }
}

fn clone_queued(item: &Queued) -> Queued {
    Queued {
        kind: item.kind,
        body: item.body.clone(),
    }
}

fn event_bodies(chunk: &[Queued]) -> Value {
    json!({"batch": chunk.iter().map(|i| i.body.clone()).collect::<Vec<_>>()})
}

fn metric_bodies(chunk: &[Queued]) -> Value {
    json!({"metrics": chunk.iter().map(|i| i.body.clone()).collect::<Vec<_>>()})
}

fn chrono_like_now() -> String {
    // RFC3339 UTC with millis, without pulling a date crate.
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    let secs = now.as_secs();
    let millis = now.subsec_millis();
    let days = secs / 86_400;
    let (year, month, day) = civil_from_days(days as i64);
    let tod = secs % 86_400;
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{millis:03}Z",
        tod / 3600,
        (tod % 3600) / 60,
        tod % 60
    )
}

/// Howard Hinnant's civil-from-days algorithm: days since 1970-01-01 to
/// (year, month, day). The shift moves the epoch to 0000-03-01.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    (year, m as u32, d as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn civil_from_days_counts_from_the_unix_epoch() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(11_016), (2000, 2, 29));
        assert_eq!(civil_from_days(19_723), (2024, 1, 1));
        assert_eq!(civil_from_days(-1), (1969, 12, 31));
    }

    #[test]
    fn stamps_this_year() {
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        // 365.2425 days a year on average; good to within a day or two.
        let year = 1970 + secs * 10_000 / (86_400 * 3_652_425);
        let stamp = chrono_like_now();
        let stamped: u64 = stamp[..4].parse().unwrap();
        assert!(stamped.abs_diff(year) <= 1, "{stamp}");
    }

    #[test]
    fn enqueue_requires_identity_and_event_name() {
        let analytics = create_analytics(AnalyticsOptions {
            host: "http://127.0.0.1:1".into(),
            ..Default::default()
        });
        // No identity → dropped.
        analytics.events_track(EventCall {
            event: Some("x".into()),
            ..Default::default()
        });
        assert_eq!(analytics.inner.queue.lock().unwrap().len(), 0);
        // Identity + event → queued, with messageId/timestamp filled.
        analytics.events_track(EventCall {
            anonymous_id: Some("a".into()),
            event: Some("x".into()),
            ..Default::default()
        });
        let queue = analytics.inner.queue.lock().unwrap();
        assert_eq!(queue.len(), 1);
        assert!(queue[0].body.get("messageId").is_some());
        assert!(queue[0].body.get("timestamp").is_some());
    }

    #[test]
    fn metric_requires_finite_value() {
        let analytics = create_analytics(AnalyticsOptions {
            host: "http://127.0.0.1:1".into(),
            ..Default::default()
        });
        analytics.metrics_record("rig.session.count", 1.0, MetricOpts::default());
        assert_eq!(analytics.inner.queue.lock().unwrap().len(), 1);
    }
}

#[cfg(test)]
mod limits {
    use super::*;

    fn unreachable() -> Analytics {
        create_analytics(AnalyticsOptions {
            host: "http://127.0.0.1:1".into(),
            timeout_ms: Some(200),
            ..Default::default()
        })
    }

    fn track(analytics: &Analytics, n: usize) {
        analytics.events_track(EventCall {
            anonymous_id: Some("a".into()),
            event: Some(format!("e{n}")),
            ..Default::default()
        });
    }

    #[test]
    fn the_queue_keeps_the_newest_items() {
        let analytics = unreachable();
        for n in 0..MAX_QUEUED + 5 {
            track(&analytics, n);
        }
        let queue = analytics.inner.queue.lock().unwrap();
        assert_eq!(queue.len(), MAX_QUEUED);
        assert_eq!(queue[0].body["event"], "e5");
    }

    #[tokio::test]
    async fn a_failed_flush_requeues_within_the_limit() {
        let analytics = unreachable();
        for n in 0..3 {
            track(&analytics, n);
        }
        assert!(analytics.flush().await.is_err());
        assert_eq!(analytics.queued(), 3);
    }

    /// A collector that answers one request with `status`.
    fn answers_once(status: &'static str) -> String {
        use std::io::{BufRead, BufReader, Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let host = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = BufReader::new(stream.try_clone().unwrap());
            let mut length = 0;
            loop {
                let mut line = String::new();
                request.read_line(&mut line).unwrap();
                if line.trim().is_empty() {
                    break;
                }
                if let Some((name, value)) = line.split_once(':') {
                    if name.eq_ignore_ascii_case("content-length") {
                        length = value.trim().parse().unwrap();
                    }
                }
            }
            request.read_exact(&mut vec![0; length]).unwrap();
            write!(
                stream,
                "HTTP/1.1 {status}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
            )
            .unwrap();
        });
        host
    }

    #[tokio::test]
    async fn a_rate_limited_batch_waits_for_the_next_flush_and_a_refused_one_does_not() {
        for (status, kept) in [("429 Too Many Requests", 1), ("400 Bad Request", 0)] {
            let analytics = create_analytics(AnalyticsOptions {
                host: answers_once(status),
                timeout_ms: Some(5_000),
                ..Default::default()
            });
            track(&analytics, 0);
            let error = analytics.flush().await.unwrap_err();
            assert_eq!(error.0, format!("/v1/batch {}", &status[..3]));
            assert_eq!(analytics.queued(), kept, "{status}");
        }
    }

    #[tokio::test]
    async fn a_silent_collector_times_out() {
        // Accepts the connection and never answers.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let host = format!("http://{}", listener.local_addr().unwrap());
        let analytics = create_analytics(AnalyticsOptions {
            host,
            timeout_ms: Some(300),
            ..Default::default()
        });
        track(&analytics, 0);
        let started = std::time::Instant::now();
        let result = analytics.flush().await;
        assert!(result.is_err());
        assert!(started.elapsed() < Duration::from_secs(5));
        drop(listener);
    }
}
