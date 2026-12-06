import { statSync } from "node:fs";
import type { DuckDBConnection } from "@duckdb/node-api";

/** The WAL size of the first "still failing" warning; each later one doubles. */
export const WARN_WAL_BYTES = 64 * 1024 * 1024;

export type CheckpointResult = "ok" | "failed";

/**
 * Checkpoints after an ingest without ever failing it: the rows are stored
 * already. Before, a refused CHECKPOINT answered the ingest 503, every SDK
 * resent the batch, and the WAL grew by gigabytes a day.
 *
 * DuckDB refuses CHECKPOINT while another write transaction is open, and
 * FORCE CHECKPOINT waits for it rather than aborting it, so neither helps
 * against a transaction that never ends. What this can do is say so: the
 * first failure is logged, and again each time the WAL doubles past
 * `warnAtBytes`. Restarting the collector replays and truncates the WAL.
 */
export class Checkpointer {
  private failing = false;
  private nextWarnAt: number;
  private running: Promise<CheckpointResult> | undefined;

  constructor(
    private readonly connection: DuckDBConnection,
    private readonly walPath: string | undefined,
    private readonly warnAtBytes = WARN_WAL_BYTES,
    private readonly log: (message: string) => void = (m) => console.error(m),
  ) {
    this.nextWarnAt = warnAtBytes;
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

  private async attempt(): Promise<CheckpointResult> {
    try {
      await this.connection.run("CHECKPOINT");
      if (this.failing) {
        this.failing = false;
        this.nextWarnAt = this.warnAtBytes;
        this.log("checkpoint: succeeding again");
      }
      return "ok";
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const wal = this.walBytes();
      if (!this.failing) {
        this.failing = true;
        this.log(`checkpoint failed (wal ${wal} bytes): ${message}`);
      } else if (wal >= this.nextWarnAt) {
        while (this.nextWarnAt <= wal) this.nextWarnAt *= 2;
        this.log(`checkpoint still failing (wal ${wal} bytes): ${message}`);
      }
      return "failed";
    }
  }
}
