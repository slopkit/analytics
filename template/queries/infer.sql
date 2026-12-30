WITH names AS (
  FROM events
  SELECT 'event' AS kind, coalesce(nullif(event, ''), type) AS name, timestamp AS seen, variant_typeof(properties) AS shape
  UNION ALL
  FROM metrics
  SELECT 'metric', name, time, variant_typeof(attributes)
),
fields AS (
  FROM (FROM names SELECT DISTINCT kind, name, shape)
  SELECT kind, name, unnest(string_split(regexp_extract(shape, '^OBJECT\((.*)\)$', 1), ', ')) AS field
)
FROM names
LEFT JOIN (
  FROM fields SELECT kind, name, list(DISTINCT field ORDER BY field) AS fields
  WHERE field <> '' GROUP BY ALL
) USING (kind, name)
SELECT kind, name, count(*) AS n, max(seen) AS last_seen, any_value(fields) AS fields
GROUP BY kind, name
ORDER BY kind, n DESC, name
