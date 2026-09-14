FROM collector.events
SELECT
  date_trunc('day', timestamp) AS day,
  event,
  count(*) AS n
GROUP BY ALL
ORDER BY day, event
