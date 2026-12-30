FROM events
SELECT
  coalesce(nullif(event, ''), type) AS event,
  count(*) AS n,
  count(DISTINCT coalesce(user_id, anonymous_id)) AS identities
GROUP BY ALL
ORDER BY n DESC, event
