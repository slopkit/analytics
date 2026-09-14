FROM collector.events
SELECT
  event,
  count(*) AS n,
  count(DISTINCT identity(user_id, anonymous_id)) AS identities
GROUP BY ALL
ORDER BY n DESC
