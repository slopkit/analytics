FROM metrics
SELECT time, name, value, unit, attributes::JSON AS attributes
ORDER BY time DESC
LIMIT 200
