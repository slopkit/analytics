FROM metrics
SELECT name, time, value, unit, attributes
ORDER BY time DESC
