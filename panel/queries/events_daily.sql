FROM events
SELECT
  date_trunc('day', timestamp) AS day,
  coalesce(nullif(event, ''), type) AS event,
  count(*) AS n
GROUP BY ALL
ORDER BY day, event
