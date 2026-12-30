FROM events
SELECT
  timestamp,
  type,
  coalesce(nullif(event, ''), type) AS event,
  coalesce(user_id, anonymous_id) AS identity,
  properties::JSON AS properties,
  context::JSON AS context
ORDER BY timestamp DESC
LIMIT 200
