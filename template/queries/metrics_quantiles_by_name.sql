FROM collector.metrics
SELECT
  name,
  min(value) AS min,
  quantile_cont(value, 0.5) AS p50,
  quantile_cont(value, 0.99) AS p99,
  max(value) AS max,
  count(*) AS n
GROUP BY ALL
ORDER BY p99 DESC
