FROM collector.metrics
SELECT
  time_bucket(INTERVAL '4 hours', time) AS bucket,
  min(value) AS min,
  quantile_cont(value, 0.5) AS p50,
  quantile_cont(value, 0.99) AS p99,
  max(value) AS max
WHERE name = 'request.duration'
GROUP BY ALL
ORDER BY bucket
