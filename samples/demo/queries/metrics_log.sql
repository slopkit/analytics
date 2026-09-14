FROM collector.metrics
SELECT time, name, value, unit, attributes
ORDER BY time DESC
LIMIT 200
