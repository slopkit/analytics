FROM collector.metrics
SELECT
  variant_extract(attributes, 'route')::VARCHAR AS route,
  quantile_cont(value, 0.5) AS p50,
  quantile_cont(value, 0.99) AS p99,
  min(value) AS min,
  max(value) AS max,
  count(*) AS n
WHERE name = 'request.duration'
GROUP BY ALL
ORDER BY p99 DESC
