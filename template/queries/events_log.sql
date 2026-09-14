FROM collector.events
SELECT
  timestamp,
  type,
  event,
  identity(user_id, anonymous_id) AS identity,
  properties
ORDER BY timestamp DESC
LIMIT 200
