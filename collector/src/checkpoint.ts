import { statSync } from "node:fs";
import type { DuckDBConnection } from "@duckdb/node-api";

/** The WAL size that warns even before `WARN_AFTER_MS`; each later warning doubles it. */
export const WARN_WAL_BYTES = 64 * 1024 * 1024;

/** How long checkpoints may keep failing before the first warning. */
export const WARN_AFTER_MS = 60_000;

export type CheckpointResult = "ok" | "failed";

export type CheckpointerOptions = {
  warnAtBytes?: number;
  warnAfterMs?: number;
  log?: (message: string) => void;
  now?: () => number;
  /** Says what else runs on the database, for the warning. */
  describeBlockers?: () => Promise<string>;
};

/**
 * Checkpoints between ingests, never inside one: the rows are in the WAL when
 * the request is answered, and a start replays it. Before, a refused CHECKPOINT
 * answered the ingest 503, every SDK resent the batch, and the WAL grew by
 * gigabytes a day.
 *
 * DuckDB refuses CHECKPOINT while a write transaction on another connection
 * is open. The collector writes on one connection, so the other one is a
 * Quack session. A refusal that lasts a few seconds is normal and the next
 * attempt succeeds, so it is not logged. A refusal that lasts `warnAfterMs`, or
 * a WAL that reaches `warnAtBytes`, is: once, with the Quack queries running at
 * that moment, then again each time the WAL doubles. FORCE CHECKPOINT would
 * wait for the blocker and stall every ingest behind it instead. Restarting the
 * collector replays and truncates the WAL.
 */
export class Checkpointer {
  /** Rows were stored since the last checkpoint started. */
  dirty = false;
  private failingSince: number | undefined;
  private warned = false;
  private nextWarnAt: number;
  private running: Promise<CheckpointResult> | undefined;
  private readonly warnAtBytes: number;
  private readonly warnAfterMs: number;
  private readonly log: (message: string) => void;
  private readonly now: () => number;
  private readonly describeBlockers: (() => Promise<string>) | undefined;

  private readonly connection: DuckDBConnection;
  private readonly walPath: string | undefined;

  constructor(connection: DuckDBConnection, walPath: string | undefined, opts: CheckpointerOptions = {}) {
    this.connection = connection;
    this.walPath = walPath;
    this.warnAtBytes = opts.warnAtBytes ?? WARN_WAL_BYTES;
    this.warnAfterMs = opts.warnAfterMs ?? WARN_AFTER_MS;
    this.log = opts.log ?? ((m) => console.error(m));
    this.now = opts.now ?? Date.now;
    this.describeBlockers = opts.describeBlockers;
    this.nextWarnAt = this.warnAtBytes;
  }

  /** True while the last attempt was refused. */
  get failing(): boolean {
    return this.failingSince !== undefined;
  }

  /** One checkpoint at a time; a call while one runs shares it. */
  run(): Promise<CheckpointResult> {
    this.running ??= this.attempt().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private walBytes(): number {
    if (!this.walPath) return 0;
    try {
      return statSync(this.walPath).size;
    } catch {
      return 0;
    }
  }

  private seconds(): number {
    return Math.round((this.now() - (this.failingSince ?? this.now())) / 1000);
  }

  private async attempt(): Promise<CheckpointResult> {
    // Before the checkpoint, so rows stored while it runs get the next one.
    this.dirty = false;
    try {
      await this.connection.run("CHECKPOINT");
      if (this.warned) this.log(`checkpoint: succeeding again after ${this.seconds()} s`);
      this.failingSince = undefined;
      this.warned = false;
      this.nextWarnAt = this.warnAtBytes;
      return "ok";
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.failingSince ??= this.now();
      const wal = this.walBytes();
      const late = this.now() - this.failingSince >= this.warnAfterMs;
      if (wal >= this.nextWarnAt || (late && !this.warned)) {
        while (this.nextWarnAt <= wal) this.nextWarnAt *= 2;
        const first = !this.warned;
        this.warned = true;
        const blockers = first ? `; quack queries running: ${await this.blockers()}` : "";
        this.log(
          `checkpoint ${first ? "failing" : "still failing"} for ${this.seconds()} s (wal ${wal} bytes): ${message}${blockers}`,
        );
      }
      return "failed";
    }
  }

  private async blockers(): Promise<string> {
    if (!this.describeBlockers) return "unknown";
    try {
      return await this.describeBlockers();
    } catch (err) {
      return `unknown (${err instanceof Error ? err.message : String(err)})`;
    }
  }
}

/** The Quack sessions and their queries, for a refused checkpoint's warning. */
export async function describeQuackQueries(connection: DuckDBConnection): Promise<string> {
  const reader = await connection.runAndReadAll(
    `SELECT connection_id, state, query_started_at::VARCHAR AS started, left(query, 200) AS query
     FROM quack_active_connections() ORDER BY query_started_at`,
  );
  const rows = reader.getRowObjectsJS() as Array<Record<string, string | null>>;
  if (rows.length === 0) return "none";
  return rows
    .map((r) => `[${r.connection_id} ${r.state} since ${r.started}] ${r.query ?? ""}`)
    .join(" | ");
}

/** How often to checkpoint new rows, and to retry a refused checkpoint. */
export const CHECKPOINT_RETRY_MS = 5_000;

export function checkpointRetryNeeded(
  walPath: string | undefined,
  warnAtBytes = WARN_WAL_BYTES,
): boolean {
  if (!walPath) return false;
  try {
    return statSync(walPath).size >= warnAtBytes;
  } catch {
    return false;
  }
}

/**
 * One checkpoint per interval for all rows stored in it, so no request waits
 * for one. Also retry while the last attempt was refused, so the checkpoint
 * lands as soon as the blocker ends and a lasting one is warned about on time,
 * and collapse the WAL a crash left as soon as the replay has applied it.
 */
export function startCheckpointRetry(
  checkpointer: Pick<Checkpointer, "run" | "failing" | "dirty">,
  walPath: string | undefined,
  intervalMs = CHECKPOINT_RETRY_MS,
  warnAtBytes = WARN_WAL_BYTES,
): () => void {
  if (!walPath) return () => {};
  void checkpointer.run();
  const timer = setInterval(() => {
    if (checkpointer.dirty || checkpointer.failing || checkpointRetryNeeded(walPath, warnAtBytes)) {
      void checkpointer.run();
    }
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
