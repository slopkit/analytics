//! SlopKit product analytics SDK.
//!
//! A batched HTTP client for a local or hosted collector, mirroring the
//! TypeScript `@slopkit/analytics` package: `events.*`, `metrics.record` /
//! `metrics.recordMany`, and `flush`.
//!
//! ```no_run
//! use slopkit_analytics::{create_analytics, AnalyticsOptions, EventCall};
//!
//! # async fn run() {
//! let analytics = create_analytics(AnalyticsOptions {
//!     host: "https://analytics.slopkit.dev".into(),
//!     write_key: Some("wk".into()),
//!     ..Default::default()
//! });
//! analytics.events_track(EventCall {
//!     anonymous_id: Some("id".into()),
//!     event: Some("session.created".into()),
//!     properties: Some(serde_json::json!({"backend": "nix"})),
//!     ..Default::default()
//! });
//! let _ = analytics.flush().await;
//! # }
//! ```

mod auth;
mod chunk;
#[cfg(feature = "cli")]
pub mod cli;
mod client;
mod types;

pub use client::{
    create_analytics, ensure_crypto_provider, Analytics, AnalyticsError, AnalyticsOptions,
};
pub use types::{
    EventCall, MetricOpts, MetricPoint, EVENT_BATCH_MAX_BYTES, LOCAL_COLLECTOR, MAX_QUEUED,
    METRIC_BATCH_MAX_BYTES, SINGLE_ITEM_MAX_BYTES,
};
