import type { DuckDBConnection } from "@duckdb/node-api";

/** One table change, in the shape gawk's provider contract streams. */
export type ChangeEvent = {
  instance: string;
  tables: string[];
  seq: number;
};

type Subscriber = {
  instance: string;
  send: (event: ChangeEvent) => void;
};

const BACKLOG = 1024;

/**
 * Per-instance change sequence and the in-memory backlog for `/ws/events`.
 *
 * gawk resumes a stream with `Last-Event-ID`, so the sequence must survive a
 * collector restart. It lives in `collector_change_seq`; the retained events
 * only cover this process, which is what the gawk contract allows after a
 * restart.
 */
export class ChangeLog {
  private readonly connection: DuckDBConnection;
  private readonly subscribers = new Set<Subscriber>();
  private readonly backlog: ChangeEvent[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(connection: DuckDBConnection) {
    this.connection = connection;
  }

  /** Record one committed ingest and fan it out to live subscribers. */
  async record(instance: string, tables: string[]): Promise<ChangeEvent> {
    const run = this.queue.then(() => this.persist(instance, tables));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async persist(instance: string, tables: string[]): Promise<ChangeEvent> {
    const stmt = await this.connection.prepare(
      `INSERT INTO collector_change_seq (instance, seq) VALUES ($1, 1)
       ON CONFLICT (instance) DO UPDATE SET seq = collector_change_seq.seq + 1
       RETURNING seq`,
    );
    stmt.bindVarchar(1, instance);
    const reader = await stmt.runAndReadAll();
    const seq = Number((reader.getRowObjectsJS()[0] as { seq: number | bigint }).seq);
    const event: ChangeEvent = { instance, tables: [...new Set(tables)], seq };
    this.backlog.push(event);
    if (this.backlog.length > BACKLOG) this.backlog.splice(0, this.backlog.length - BACKLOG);
    for (const sub of this.subscribers) {
      if (sub.instance === instance || sub.instance === "root") sub.send(event);
    }
    return event;
  }

  /**
   * Subscribe for one instance (`root` receives every instance). Events in the
   * retained backlog above `lastSeq` are replayed before live events start.
   */
  subscribe(instance: string, lastSeq: number, send: (event: ChangeEvent) => void): () => void {
    for (const event of this.backlog) {
      if (event.seq > lastSeq && (event.instance === instance || instance === "root")) {
        send(event);
      }
    }
    const sub: Subscriber = { instance, send };
    this.subscribers.add(sub);
    return () => {
      this.subscribers.delete(sub);
    };
  }
}

/** Server-sent events response for one authenticated instance. */
export function changeStreamResponse(
  req: Request,
  changes: ChangeLog,
  instance: string,
): Response {
  const encoder = new TextEncoder();
  const requested = Number(req.headers.get("last-event-id") ?? "0");
  const lastSeq = Number.isFinite(requested) && requested > 0 ? requested : 0;
  let cleanup = () => {};

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      // Flush headers before the first event so a browser or proxy does not
      // hold the connection in "waiting for response".
      controller.enqueue(encoder.encode(`: connected\n\n`));
      const send = (event: ChangeEvent) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`),
          );
        } catch {
          closed = true;
          cleanup();
        }
      };
      const unsubscribe = changes.subscribe(instance, lastSeq, send);
      const keepAlive = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: keep-alive\n\n`));
        } catch {
          closed = true;
          cleanup();
        }
      }, 15_000);
      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(keepAlive);
        unsubscribe();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      req.signal.addEventListener("abort", cleanup, { once: true });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(body, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
