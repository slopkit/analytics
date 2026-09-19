FROM metrics
SELECT count(DISTINCT name) AS unique_names
