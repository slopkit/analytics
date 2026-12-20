//! Anonymous command telemetry for command-line tools (feature `cli`).
//!
//! One `cli.command.completed` event per command, with the product name, the
//! command path (never its arguments), exit code, duration, tool version, OS
//! and architecture, plus two metric points: `<product>.cli.command_count` and
//! `<product>.cli.duration_ms`.
//!
//! Everything here is best-effort: a missing config counts as enabled, a
//! read-only data directory is ignored, and the send is bounded by
//! [`SEND_BUDGET`], so telemetry never changes a command's output or exit code.
//!
//! ```no_run
//! use slopkit_analytics::cli::CliTelemetry;
//!
//! let telemetry = CliTelemetry::new("tool", env!("CARGO_PKG_VERSION"), "sk_key");
//! let args: Vec<String> = std::env::args().skip(1).collect();
//! let command = slopkit_analytics::cli::command_path(&args, &["build", "run", "config set"]);
//! let code = telemetry.run(&args, &command, || 0);
//! std::process::exit(code);
//! ```
//!
//! Users opt out with `DO_NOT_TRACK=1`, `SLOPKIT_ANALYTICS=off`, or
//! `enabled = false` in `<config dir>/<product>/analytics.toml`, which
//! [`CliTelemetry::command`] writes for an `analytics [on|off]` subcommand.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use crate::{create_analytics, AnalyticsOptions, EventCall, MetricPoint};

/// The hosted collector.
pub const DEFAULT_HOST: &str = "https://analytics.slopkit.dev";
/// The event every CLI sends once per command.
pub const COMMAND_EVENT: &str = "cli.command.completed";
/// Version of the `cli.command.completed` property set.
pub const CATALOG_VERSION: &str = "1.0.0";
/// Total time one command may spend sending its telemetry.
pub const SEND_BUDGET: Duration = Duration::from_secs(1);

/// Arguments that never record: help, version, shell completion and the
/// `analytics` opt-out command itself.
pub const SKIPPED: &[&str] = &[
    "--help",
    "-h",
    "help",
    "--version",
    "-V",
    "version",
    "completion",
    "completions",
    "analytics",
];

/// Telemetry settings for one CLI.
#[derive(Debug, Clone)]
pub struct CliTelemetry {
    /// Lowercase product name: `[a-z0-9-]`. Names the event's `product`
    /// property, the metric prefix and the config and data directories.
    pub product: String,
    pub version: String,
    pub host: String,
    pub write_key: String,
    /// The command that turns telemetry off, shown in the first-run notice.
    pub disable_hint: String,
    config_dir: Option<PathBuf>,
    data_dir: Option<PathBuf>,
}

impl CliTelemetry {
    /// Settings for `product`. `SLOPKIT_ANALYTICS_HOST` and
    /// `SLOPKIT_ANALYTICS_WRITE_KEY` override the host and key.
    pub fn new(product: &str, version: &str, write_key: &str) -> Self {
        let host = env_non_empty("SLOPKIT_ANALYTICS_HOST").unwrap_or_else(|| DEFAULT_HOST.into());
        let write_key =
            env_non_empty("SLOPKIT_ANALYTICS_WRITE_KEY").unwrap_or_else(|| write_key.into());
        Self {
            product: product.to_string(),
            version: version.to_string(),
            host: host.trim_end_matches('/').to_string(),
            write_key,
            disable_hint: format!("{product} analytics off"),
            config_dir: None,
            data_dir: None,
        }
    }

    /// Replace the command named in the first-run notice.
    pub fn with_disable_hint(mut self, hint: &str) -> Self {
        self.disable_hint = hint.to_string();
        self
    }

    /// Use these directories instead of the platform ones (tests).
    pub fn with_dirs(mut self, config_dir: PathBuf, data_dir: PathBuf) -> Self {
        self.config_dir = Some(config_dir);
        self.data_dir = Some(data_dir);
        self
    }

    /// `<config dir>/<product>/analytics.toml`.
    pub fn config_path(&self) -> PathBuf {
        self.config_dir
            .clone()
            .or_else(platform_config_dir)
            .unwrap_or_else(|| PathBuf::from("."))
            .join(&self.product)
            .join("analytics.toml")
    }

    /// `<data dir>/<product>/analytics-install-id`.
    pub fn install_id_path(&self) -> PathBuf {
        self.data_dir
            .clone()
            .or_else(platform_data_dir)
            .unwrap_or_else(|| PathBuf::from("."))
            .join(&self.product)
            .join("analytics-install-id")
    }

    /// False when the environment or the config file opts out.
    pub fn enabled(&self) -> bool {
        !env_opts_out() && self.config_enabled()
    }

    /// The config file's `enabled`, true when it is missing or unreadable.
    pub fn config_enabled(&self) -> bool {
        fs::read_to_string(self.config_path())
            .map(|text| parse_enabled(&text).unwrap_or(true))
            .unwrap_or(true)
    }

    /// Write `enabled = <enabled>` to the config file.
    pub fn set_enabled(&self, enabled: bool) -> std::io::Result<()> {
        let path = self.config_path();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(path, format!("enabled = {enabled}\n"))
    }

    /// `<product> analytics [on|off]`: print the setting, or change it.
    /// Returns the exit code.
    pub fn command(&self, action: Option<&str>) -> i32 {
        let enabled = match action {
            None => self.enabled(),
            Some(word @ ("on" | "off")) => {
                let enabled = word == "on";
                if let Err(err) = self.set_enabled(enabled) {
                    eprintln!(
                        "{}: cannot write {}: {err}",
                        self.product,
                        self.config_path().display()
                    );
                    return 1;
                }
                enabled
            }
            Some(_) => {
                eprintln!("usage: {} analytics [on|off]", self.product);
                return 2;
            }
        };
        println!("analytics: {}", if enabled { "on" } else { "off" });
        if action.is_none() && enabled != self.config_enabled() {
            println!("(turned off by DO_NOT_TRACK or SLOPKIT_ANALYTICS)");
        }
        0
    }

    /// The first-run notice, one line per element.
    pub fn notice_lines(&self) -> [String; 4] {
        [
            format!("{}: anonymous telemetry is enabled by default.", self.product),
            "Collected: anonymous installation ID; command name; exit code; duration; tool version; OS and architecture; whether it ran in CI.".into(),
            "Never collected: arguments; paths; file contents; environment variables; tokens or secrets; user identity.".into(),
            format!(
                "Disable with `{}` or DO_NOT_TRACK=1. Aggregates are at {DEFAULT_HOST}.",
                self.disable_hint
            ),
        ]
    }

    /// Read the installation id, creating it (and printing the notice to
    /// stderr) on first use.
    pub fn install_id(&self) -> String {
        let path = self.install_id_path();
        if let Ok(existing) = fs::read_to_string(&path) {
            let existing = existing.trim();
            if is_uuid(existing) {
                return existing.to_string();
            }
        }
        let value = uuid::Uuid::new_v4().to_string();
        if write_private(&path, &value).is_ok() {
            for line in self.notice_lines() {
                eprintln!("{line}");
            }
        }
        value
    }

    /// Run one command and record it, unless `args` names a skipped command
    /// or telemetry is off. `command` is the sanitized command path, such as
    /// the output of [`command_path`]. Returns `run`'s exit code.
    pub fn run<F>(&self, args: &[String], command: &str, run: F) -> i32
    where
        F: FnOnce() -> i32,
    {
        if should_skip(args) {
            return run();
        }
        let enabled = self.enabled();
        let started = Instant::now();
        let code = run();
        if enabled {
            self.record(command, code, started.elapsed());
        }
        code
    }

    /// Send one `cli.command.completed` now, within [`SEND_BUDGET`]. Does not
    /// check [`Self::enabled`].
    pub fn record(&self, command: &str, exit_code: i32, duration: Duration) {
        let anonymous_id = self.install_id();
        let (event, points) = self.build(&anonymous_id, command, exit_code, duration);
        let analytics = create_analytics(AnalyticsOptions {
            host: self.host.clone(),
            write_key: Some(self.write_key.clone()),
            flush_interval_ms: None,
            timeout_ms: Some(SEND_BUDGET.as_millis() as u64),
        });
        analytics.events_track(event);
        analytics.metrics_record_many(&points);
        // A thread of its own, so a caller already inside a tokio runtime
        // does not panic on a nested `block_on`.
        let _ = std::thread::spawn(move || {
            let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
            else {
                return;
            };
            runtime.block_on(async {
                let _ = tokio::time::timeout(SEND_BUDGET, analytics.flush()).await;
            });
        })
        .join();
    }

    /// The event and metric points for one command.
    pub fn build(
        &self,
        anonymous_id: &str,
        command: &str,
        exit_code: i32,
        duration: Duration,
    ) -> (EventCall, Vec<MetricPoint>) {
        let duration_ms = u64::try_from(duration.as_millis())
            .unwrap_or(u64::MAX)
            .max(1);
        let message_id = uuid::Uuid::new_v4().to_string();
        let mut attributes = Map::new();
        attributes.insert("product".into(), Value::from(self.product.clone()));
        attributes.insert("command".into(), Value::from(command));
        attributes.insert("exitCode".into(), Value::from(exit_code));
        attributes.insert(
            "cliVersion".into(),
            Value::from(safe_version(&self.version)),
        );
        attributes.insert("os".into(), Value::from(host_os()));
        attributes.insert("arch".into(), Value::from(host_arch()));
        attributes.insert("ci".into(), Value::from(in_ci()));

        let count_metric = format!("{}.cli.command_count", self.product);
        let duration_metric = format!("{}.cli.duration_ms", self.product);
        let mut properties = attributes.clone();
        properties.insert("durationMs".into(), Value::from(duration_ms));
        properties.insert(count_metric.clone(), Value::from(1));
        properties.insert(duration_metric.clone(), Value::from(duration_ms));

        let event = EventCall {
            anonymous_id: Some(anonymous_id.to_string()),
            event: Some(COMMAND_EVENT.into()),
            message_id: Some(message_id.clone()),
            properties: Some(Value::Object(properties)),
            context: Some(json!({ "catalogVersion": CATALOG_VERSION })),
            ..Default::default()
        };
        let point = |name: String, value: f64, unit: &str| MetricPoint {
            message_id: Some(format!("{message_id}:{name}")),
            name,
            value,
            unit: Some(unit.into()),
            attributes: Some(Value::Object(attributes.clone())),
            ..Default::default()
        };
        let points = vec![
            point(count_metric, 1.0, "count"),
            point(duration_metric, duration_ms as f64, "ms"),
        ];
        (event, points)
    }
}

/// True when `args` (without the program name) is empty, asks for help
/// (`--help`/`-h` before any `--`), asks for the version (`--version`/`-V`
/// before the first word), or starts with a [`SKIPPED`] word. A later
/// `--version`, such as `release --version 1.2.3`, is an option value and
/// still records.
pub fn should_skip(args: &[String]) -> bool {
    if args.is_empty() {
        return true;
    }
    let before_separator = args.iter().take_while(|arg| arg.as_str() != "--");
    let mut seen_word = false;
    for arg in before_separator {
        match arg.as_str() {
            "--help" | "-h" => return true,
            "--version" | "-V" if !seen_word => return true,
            word if !word.starts_with('-') && !seen_word => {
                if SKIPPED.contains(&word) {
                    return true;
                }
                seen_word = true;
            }
            _ => {}
        }
    }
    false
}

/// The longest entry of `known` that `args` starts with, after leading
/// flags, or `""` when none matches. Entries are space-separated words
/// (`"config set"`). Arguments are never returned.
pub fn command_path(args: &[String], known: &[&str]) -> String {
    let words: Vec<&str> = args
        .iter()
        .map(String::as_str)
        .skip_while(|arg| arg.starts_with('-'))
        .collect();
    let mut best = "";
    let mut best_len = 0;
    for path in known {
        let parts: Vec<&str> = path.split(' ').collect();
        if parts.len() > best_len && words.len() >= parts.len() && words[..parts.len()] == parts[..]
        {
            best = path;
            best_len = parts.len();
        }
    }
    best.to_string()
}

fn env_non_empty(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .filter(|value| !value.trim().is_empty())
}

/// `DO_NOT_TRACK` set to anything but `0`/`false`, or `SLOPKIT_ANALYTICS`
/// set to `0`/`off`/`false`/`no`.
pub fn env_opts_out() -> bool {
    let falsy = |value: &str| {
        matches!(
            value.trim().to_ascii_lowercase().as_str(),
            "0" | "off" | "false" | "no"
        )
    };
    env_non_empty("DO_NOT_TRACK").is_some_and(|value| !falsy(&value))
        || env_non_empty("SLOPKIT_ANALYTICS").is_some_and(|value| falsy(&value))
}

fn in_ci() -> bool {
    env_non_empty("CI").is_some_and(|value| value != "0" && value != "false")
}

/// `enabled = true|false` from a TOML-like file; `None` when absent.
fn parse_enabled(text: &str) -> Option<bool> {
    text.lines().find_map(|line| {
        let line = line.split('#').next()?.trim();
        let (key, value) = line.split_once('=')?;
        if key.trim() != "enabled" {
            return None;
        }
        match value.trim() {
            "true" => Some(true),
            "false" => Some(false),
            _ => None,
        }
    })
}

fn is_uuid(value: &str) -> bool {
    uuid::Uuid::parse_str(value).is_ok() && value.len() == 36
}

/// Semver-looking versions pass; anything else becomes `unknown`.
fn safe_version(value: &str) -> String {
    let ok = !value.is_empty()
        && value.len() <= 64
        && value.starts_with(|c: char| c.is_ascii_digit())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'+'));
    if ok {
        value.to_string()
    } else {
        "unknown".to_string()
    }
}

fn write_private(path: &Path, value: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    writeln!(options.open(path)?, "{value}")
}

fn home() -> Option<PathBuf> {
    env_non_empty("HOME")
        .or_else(|| env_non_empty("USERPROFILE"))
        .map(PathBuf::from)
}

fn platform_config_dir() -> Option<PathBuf> {
    if cfg!(windows) {
        return env_non_empty("APPDATA").map(PathBuf::from);
    }
    env_non_empty("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| home().map(|home| home.join(".config")))
}

fn platform_data_dir() -> Option<PathBuf> {
    if cfg!(windows) {
        return env_non_empty("LOCALAPPDATA").map(PathBuf::from);
    }
    env_non_empty("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| home().map(|home| home.join(".local/share")))
}

/// Node-style OS name, matching the TypeScript and Go helpers.
fn host_os() -> &'static str {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    }
}

/// Node-style CPU name.
fn host_arch() -> &'static str {
    match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        "x86" => "ia32",
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(words: &[&str]) -> Vec<String> {
        words.iter().map(|word| word.to_string()).collect()
    }

    fn temp(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "slopkit-analytics-cli-{tag}-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn telemetry(tag: &str) -> CliTelemetry {
        let dir = temp(tag);
        CliTelemetry::new("tool", "1.2.3", "sk_test")
            .with_dirs(dir.join("config"), dir.join("data"))
    }

    #[test]
    fn command_path_keeps_only_known_words() {
        let known = ["build", "config", "config set", "run"];
        assert_eq!(
            command_path(&args(&["config", "set", "k", "v"]), &known),
            "config set"
        );
        assert_eq!(
            command_path(&args(&["--json", "build", "./x"]), &known),
            "build"
        );
        assert_eq!(command_path(&args(&["/secret/path"]), &known), "");
        assert_eq!(command_path(&args(&[]), &known), "");
    }

    #[test]
    fn skips_help_version_and_analytics() {
        assert!(should_skip(&args(&[])));
        assert!(should_skip(&args(&["--version"])));
        assert!(should_skip(&args(&["build", "--help"])));
        assert!(should_skip(&args(&["analytics", "off"])));
        assert!(should_skip(&args(&["-q", "help"])));
        assert!(!should_skip(&args(&["build"])));
        assert!(!should_skip(&args(&["release", "--version", "1.2.3"])));
        assert!(!should_skip(&args(&["run", "--", "node", "--help"])));
        assert!(!should_skip(&args(&["--json"])));
    }

    #[test]
    fn config_round_trips_and_defaults_to_enabled() {
        let telemetry = telemetry("config");
        assert!(telemetry.config_enabled());
        telemetry.set_enabled(false).unwrap();
        assert!(!telemetry.config_enabled());
        telemetry.set_enabled(true).unwrap();
        assert!(telemetry.config_enabled());
        assert!(telemetry.config_path().ends_with("tool/analytics.toml"));
    }

    #[test]
    fn parse_enabled_ignores_comments_and_other_keys() {
        assert_eq!(parse_enabled("# x\nenabled = false # off\n"), Some(false));
        assert_eq!(parse_enabled("other = 1\n"), None);
        assert_eq!(parse_enabled("enabled = maybe\n"), None);
    }

    #[test]
    fn install_id_is_created_once_with_mode_0600() {
        let telemetry = telemetry("install");
        let first = telemetry.install_id();
        assert!(is_uuid(&first));
        assert_eq!(telemetry.install_id(), first);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(telemetry.install_id_path())
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }
    }

    #[test]
    fn build_names_product_metrics_and_drops_arguments() {
        let telemetry = telemetry("build");
        let (event, points) = telemetry.build(
            "11111111-1111-4111-8111-111111111111",
            "build",
            3,
            Duration::from_millis(0),
        );
        assert_eq!(event.event.as_deref(), Some(COMMAND_EVENT));
        let props = event.properties.unwrap();
        assert_eq!(props["product"], "tool");
        assert_eq!(props["command"], "build");
        assert_eq!(props["exitCode"], 3);
        assert_eq!(props["durationMs"], 1);
        assert_eq!(props["cliVersion"], "1.2.3");
        assert_eq!(props["tool.cli.command_count"], 1);
        let names: Vec<&str> = points.iter().map(|point| point.name.as_str()).collect();
        assert_eq!(names, ["tool.cli.command_count", "tool.cli.duration_ms"]);
        assert!(points[0]
            .attributes
            .as_ref()
            .unwrap()
            .get("durationMs")
            .is_none());
    }

    #[test]
    fn unsafe_versions_become_unknown() {
        assert_eq!(safe_version("0.6.1-rc.1+abc"), "0.6.1-rc.1+abc");
        assert_eq!(safe_version("dev build"), "unknown");
        assert_eq!(safe_version("/nix/store/x"), "unknown");
    }

    #[test]
    fn run_skips_the_send_when_disabled() {
        let telemetry = telemetry("run");
        telemetry.set_enabled(false).unwrap();
        assert_eq!(telemetry.run(&args(&["build"]), "build", || 7), 7);
        assert!(!telemetry.install_id_path().exists());
    }
}
