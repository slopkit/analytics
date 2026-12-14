CREATE TABLE IF NOT EXISTS collector_config (
  opt_out BOOLEAN NOT NULL
);
INSERT INTO collector_config SELECT false
WHERE NOT EXISTS (SELECT 1 FROM collector_config);

CREATE TABLE IF NOT EXISTS events (
  message_id VARCHAR,
  type VARCHAR,
  event VARCHAR,
  user_id VARCHAR,
  anonymous_id VARCHAR,
  timestamp TIMESTAMP,
  received_at TIMESTAMP,
  properties VARIANT,
  traits VARIANT,
  context VARIANT,
  instance VARCHAR
);

CREATE TABLE IF NOT EXISTS metrics (
  message_id VARCHAR,
  name VARCHAR,
  type VARCHAR,
  unit VARCHAR,
  attributes VARIANT,
  time TIMESTAMP,
  received_at TIMESTAMP,
  value DOUBLE,
  count BIGINT,
  sum DOUBLE,
  min DOUBLE,
  max DOUBLE,
  buckets VARIANT,
  instance VARCHAR
);

CREATE TABLE IF NOT EXISTS otel_spans (
  message_id VARCHAR,
  trace_id VARCHAR,
  span_id VARCHAR,
  start_time TIMESTAMP,
  end_time TIMESTAMP,
  received_at TIMESTAMP,
  payload VARIANT,
  instance VARCHAR
);

CREATE TABLE IF NOT EXISTS otel_logs (
  message_id VARCHAR,
  time TIMESTAMP,
  received_at TIMESTAMP,
  payload VARIANT,
  instance VARCHAR
);

CREATE TABLE IF NOT EXISTS relay_outbox (
  message_id VARCHAR,
  path VARCHAR,
  body VARIANT,
  relay_state VARCHAR,
  received_at TIMESTAMP
);

-- Monotonic per-instance change sequence for the /ws/events stream. The
-- sequence is persisted so a gawk provider can resume after a collector
-- restart; the retained event backlog itself is in memory.
CREATE TABLE IF NOT EXISTS collector_change_seq (
  instance VARCHAR PRIMARY KEY,
  seq UBIGINT NOT NULL
);

-- Function Coverage: one row per executed function (or per file when the
-- sensor only knows files, granularity = 'script'). Fixed columns, not a
-- VARIANT bag: Hunt queries these by Request Key, Scenario and Step.
CREATE TABLE IF NOT EXISTS function_coverage (
  message_id VARCHAR,
  time TIMESTAMP,
  received_at TIMESTAMP,
  service VARCHAR,
  trace_id VARCHAR,
  request_key VARCHAR,
  scenario VARCHAR,
  step VARCHAR,
  file VARCHAR,
  function_name VARCHAR,
  line INTEGER,
  col INTEGER,
  end_line INTEGER,
  end_col INTEGER,
  count BIGINT,
  granularity VARCHAR,
  exact BOOLEAN,
  language VARCHAR,
  instance VARCHAR
);

-- Sample-based profiles: one row per distinct stack in a profile.
-- frames is a JSON array of strings, leaf first (the pprof order).
CREATE TABLE IF NOT EXISTS profile_samples (
  message_id VARCHAR,
  profile_id VARCHAR,
  time TIMESTAMP,
  received_at TIMESTAMP,
  service VARCHAR,
  trace_id VARCHAR,
  request_key VARCHAR,
  scenario VARCHAR,
  step VARCHAR,
  sample_type VARCHAR,
  unit VARCHAR,
  period BIGINT,
  frames VARIANT,
  value BIGINT,
  instance VARCHAR
);
