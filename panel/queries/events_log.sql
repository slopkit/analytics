FROM events
SELECT
  timestamp,
  type,
  coalesce(nullif(event, ''), type) AS event,
  identity(user_id, anonymous_id) AS identity,
  properties,
  context
ORDER BY timestamp DESC
LIMIT 200
