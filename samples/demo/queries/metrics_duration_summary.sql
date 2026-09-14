FROM collector.metrics
SELECT
  min(value) AS min,
  quantile_cont(value, 0.5) AS p50,
  quantile_cont(value, 0.99) AS p99,
  max(value) AS max,
  count(*) AS n
WHERE name = 'request.duration'
