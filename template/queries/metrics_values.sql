FROM collector.metrics
SELECT name, time, value, unit
ORDER BY time
