import type { Score } from "./types";

// The offline write queue for product-event scores.
//
// Every score change is written to this phone's storage first, shown at once,
// and sent to the server afterwards. A change stays queued until the server
// has confirmed it, across reloads and dead zones. Nothing here touches the
// network directly: the caller supplies `send`, so the logic is unit-testable.
//
// Rules:
//  - One queued change per player and hole. A newer change replaces an older
//    one that has not been sent, so quick taps become a single write.
//  - Sending waits for a short pause in tapping (`debounceMs`).
//  - A network failure keeps the change and retries with a growing delay.
//  - A refusal from the server (not allowed, invalid) marks the change
//    `failed`: it stays visible until the golfer retries or discards it.
//  - Between two phones the last write to reach the server wins. The server
//    keeps no revision yet, so a stale offline edit can overwrite a newer one;
//    see docs/architecture.md.

export interface PendingScore {
  /** `${roundPlayerId}:${hole}` */
  key: string;
  roundId: string;
  roundPlayerId: string;
  hole: number;
  /** null clears the hole. */
  strokes: number | null;
  /** Grows with every local change, so a reply can be matched to its edit. */
  seq: number;
  queuedAt: string;
  state: "pending" | "failed";
  error?: string;
}

export type SendResult =
  | { ok: true; rows: Score[] }
  /** `retry: true` for no signal or a server hiccup; false for a refusal. */
  | { ok: false; retry: boolean; message: string };

type KeyValue = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface ScoreQueueOptions {
  storage: KeyValue | null;
  storageKey: string;
  send: (ops: PendingScore[]) => Promise<SendResult>;
  /** Called after anything the UI shows has changed. */
  onChange?: () => void;
  debounceMs?: number;
  /** Retry delays grow from `retryBaseMs`, doubling up to `retryMaxMs`. */
  retryBaseMs?: number;
  retryMaxMs?: number;
  now?: () => number;
}

export const scoreKey = (roundPlayerId: string, hole: number) => `${roundPlayerId}:${hole}`;

export class ScoreQueue {
  private ops = new Map<string, PendingScore>();
  /** Confirmed rows a refresh that began earlier may not contain yet. */
  private settled = new Map<string, { row: Score; at: number }>();
  private inFlight = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;
  private failures = 0;
  private disposed = false;
  /** False once the phone has refused to store the queue. */
  storageOk = true;
  /** True while the last send failed for lack of a connection. */
  unreachable = false;

  private readonly debounceMs: number;
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;
  private readonly now: () => number;

  constructor(private readonly opts: ScoreQueueOptions) {
    this.debounceMs = opts.debounceMs ?? 400;
    this.retryBaseMs = opts.retryBaseMs ?? 1000;
    this.retryMaxMs = opts.retryMaxMs ?? 30_000;
    this.now = opts.now ?? Date.now;
    this.restore();
    if (this.count("pending") > 0) this.schedule(0);
  }

  // --- reading ---------------------------------------------------------------

  all(): PendingScore[] {
    return [...this.ops.values()];
  }
  count(state: PendingScore["state"]): number {
    return this.all().filter((op) => op.state === state).length;
  }

  /** Server scores with this phone's unconfirmed changes laid over them. */
  overlay(scores: Score[]): Score[] {
    if (this.ops.size === 0 && this.settled.size === 0) return scores;
    const byKey = new Map(scores.map((s) => [scoreKey(s.round_player_id, s.hole_number), s]));
    for (const [key, { row }] of this.settled) byKey.set(key, row);
    for (const op of this.ops.values()) {
      const base = byKey.get(op.key);
      byKey.set(op.key, {
        id: base?.id ?? `local-${op.key}`,
        round_id: op.roundId,
        round_player_id: op.roundPlayerId,
        hole_number: op.hole,
        strokes: op.strokes,
        pickup_flag: base?.pickup_flag ?? false,
        updated_by: base?.updated_by ?? null,
        updated_at: op.queuedAt,
      });
    }
    return [...byKey.values()];
  }

  // --- writing ---------------------------------------------------------------

  enqueue(input: { roundId: string; roundPlayerId: string; hole: number; strokes: number | null }) {
    const key = scoreKey(input.roundPlayerId, input.hole);
    this.seq += 1;
    this.ops.set(key, {
      key,
      ...input,
      seq: this.seq,
      queuedAt: new Date(this.now()).toISOString(),
      state: "pending",
    });
    this.persist();
    this.changed();
    this.schedule(this.debounceMs);
  }

  /** Send now: signal is back, the app came to the front, or Retry was tapped. */
  flushNow() {
    this.failures = 0;
    this.schedule(0);
  }

  retryFailed() {
    for (const op of this.ops.values()) {
      if (op.state === "failed") this.ops.set(op.key, { ...op, state: "pending", error: undefined });
    }
    this.persist();
    this.changed();
    this.flushNow();
  }

  discardFailed() {
    for (const op of this.all()) if (op.state === "failed") this.ops.delete(op.key);
    this.persist();
    this.changed();
  }

  /** A refresh that began at `startedAt` has been applied: confirmed rows
   *  from before it are now in the server data and need no overlay. */
  refreshed(startedAt: number) {
    let dropped = false;
    for (const [key, entry] of this.settled) {
      if (entry.at < startedAt) {
        this.settled.delete(key);
        dropped = true;
      }
    }
    if (dropped) this.changed();
  }

  dispose() {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Resolves once nothing is waiting on a timer or the network (tests). */
  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.run();
  }

  // --- internals -------------------------------------------------------------

  private schedule(delay: number) {
    if (this.disposed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, delay);
  }

  private async run(): Promise<void> {
    const batch = this.all().filter((op) => op.state === "pending" && !this.inFlight.has(op.key));
    if (batch.length === 0) return;
    await this.sendBatch(batch, true);
    if (this.disposed) return;
    // Anything edited while that request was in the air goes next.
    const waiting = this.all().some((op) => op.state === "pending" && !this.inFlight.has(op.key));
    if (!waiting || this.timer) return;
    if (this.unreachable) {
      this.schedule(Math.min(this.retryMaxMs, this.retryBaseMs * 2 ** Math.max(0, this.failures - 1)));
    } else {
      this.schedule(this.debounceMs);
    }
  }

  private async sendBatch(batch: PendingScore[], mayIsolate: boolean): Promise<void> {
    for (const op of batch) this.inFlight.add(op.key);
    let result: SendResult;
    try {
      result = await this.opts.send(batch);
    } catch (err) {
      result = { ok: false, retry: true, message: err instanceof Error ? err.message : String(err) };
    }
    for (const op of batch) this.inFlight.delete(op.key);

    if (result.ok) {
      this.failures = 0;
      this.unreachable = false;
      const at = this.now();
      for (const op of batch) {
        const row = result.rows.find((r) => scoreKey(r.round_player_id, r.hole_number) === op.key);
        if (row) this.settled.set(op.key, { row, at });
        // Only clear the entry if the golfer has not changed it again since.
        if (this.ops.get(op.key)?.seq === op.seq) this.ops.delete(op.key);
      }
    } else if (result.retry) {
      this.failures += 1;
      this.unreachable = true;
    } else if (mayIsolate && batch.length > 1) {
      // One refused row fails the whole request. Send each alone so the good
      // ones are saved and only the refused one is flagged.
      this.unreachable = false;
      for (const op of batch) {
        if (this.ops.get(op.key)?.seq === op.seq) await this.sendBatch([op], false);
      }
      return;
    } else {
      this.unreachable = false;
      for (const op of batch) {
        if (this.ops.get(op.key)?.seq === op.seq) {
          this.ops.set(op.key, { ...op, state: "failed", error: result.message });
        }
      }
    }
    this.persist();
    this.changed();
  }

  private changed() {
    this.opts.onChange?.();
  }

  private persist() {
    const { storage, storageKey } = this.opts;
    if (!storage) {
      this.storageOk = false;
      return;
    }
    try {
      if (this.ops.size === 0) {
        storage.removeItem(storageKey);
      } else {
        storage.setItem(storageKey, JSON.stringify({ seq: this.seq, ops: this.all() }));
        this.storageOk = true;
      }
    } catch {
      this.storageOk = false;
    }
  }

  private restore() {
    const { storage, storageKey } = this.opts;
    if (!storage) {
      this.storageOk = false;
      return;
    }
    try {
      const raw = storage.getItem(storageKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as { seq?: number; ops?: PendingScore[] };
      for (const op of saved.ops ?? []) {
        if (op && typeof op.key === "string" && typeof op.hole === "number") this.ops.set(op.key, op);
      }
      this.seq = Math.max(saved.seq ?? 0, ...this.all().map((op) => op.seq), 0);
    } catch {
      // Unreadable storage is treated as an empty queue; writes will show
      // whether storage works at all.
    }
  }
}
