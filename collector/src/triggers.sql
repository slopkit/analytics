CREATE TRIGGER IF NOT EXISTS events_relay_outbox
AFTER INSERT ON events
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT
INSERT INTO relay_outbox (message_id, path, body, relay_state, received_at)
SELECT
  message_id,
  '/v1/batch',
  {
    'batch': [struct_pack(
      type := type,
      event := event,
      userId := user_id,
      anonymousId := anonymous_id,
      messageId := message_id,
      timestamp := timestamp,
      properties := properties,
      traits := traits,
      context := context
    )]
  }::VARIANT,
  CASE WHEN (SELECT opt_out FROM collector_config LIMIT 1) THEN 'skipped' ELSE 'pending' END,
  received_at
FROM new_rows;

CREATE TRIGGER IF NOT EXISTS metrics_relay_outbox
AFTER INSERT ON metrics
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT
INSERT INTO relay_outbox (message_id, path, body, relay_state, received_at)
SELECT
  message_id,
  '/v1/metrics',
  {
    'metrics': [struct_pack(
      name := name,
      type := type,
      unit := unit,
      attributes := attributes,
      value := value,
      time := time,
      messageId := message_id,
      count := count,
      sum := sum,
      min := min,
      max := max,
      buckets := buckets
    )]
  }::VARIANT,
  CASE WHEN (SELECT opt_out FROM collector_config LIMIT 1) THEN 'skipped' ELSE 'pending' END,
  received_at
FROM new_rows;

CREATE TRIGGER IF NOT EXISTS otel_spans_relay_outbox
AFTER INSERT ON otel_spans
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT
INSERT INTO relay_outbox (message_id, path, body, relay_state, received_at)
SELECT
  message_id,
  '/v1/traces',
  {
    'resourceSpans': [{
      'scopeSpans': [{'spans': [payload]}]
    }]
  }::VARIANT,
  CASE WHEN (SELECT opt_out FROM collector_config LIMIT 1) THEN 'skipped' ELSE 'pending' END,
  received_at
FROM new_rows;

CREATE TRIGGER IF NOT EXISTS otel_logs_relay_outbox
AFTER INSERT ON otel_logs
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT
INSERT INTO relay_outbox (message_id, path, body, relay_state, received_at)
SELECT
  message_id,
  '/v1/logs',
  {
    'resourceLogs': [{
      'scopeLogs': [{'logRecords': [payload]}]
    }]
  }::VARIANT,
  CASE WHEN (SELECT opt_out FROM collector_config LIMIT 1) THEN 'skipped' ELSE 'pending' END,
  received_at
FROM new_rows;
