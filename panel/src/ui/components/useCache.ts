import { useEffect, useState } from "react";

export function useCache<T = Record<string, unknown>>(name: string) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/cache/${name}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`${name} ${res.status}`);
        return res.json() as Promise<T[]>;
      })
      .then((data) => {
        if (!cancelled) setRows(data);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [name]);
  return { rows, error };
}

export function asTime(value: unknown): number | string {
  if (typeof value === "number") return value;
  if (value instanceof Date) return value.getTime();
  const n = Date.parse(String(value ?? ""));
  return Number.isNaN(n) ? String(value ?? "") : n;
}
