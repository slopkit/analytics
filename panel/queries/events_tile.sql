FROM events
SELECT
  count(*) AS total,
  count(DISTINCT coalesce(nullif(event, ''), type)) AS unique_names,
  count(*) FILTER (WHERE timestamp >= now() - INTERVAL 24 HOUR) AS last_24h
