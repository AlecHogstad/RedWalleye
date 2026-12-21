import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScoreQueue, type PendingScore, type SendResult } from "./scoreQueue";
import type { Score } from "./types";

class MemoryStorage {
  data = new Map<string, string>();
  broken = false;
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.broken) throw new Error("QuotaExceededError");
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

const row = (op: PendingScore): Score => ({
  id: `srv-${op.key}`,
  round_id: op.roundId,
  round_player_id: op.roundPlayerId,
  hole_number: op.hole,
  strokes: op.strokes,
  pickup_flag: false,
  updated_by: "u1",
  updated_at: "2026-06-03T12:00:00Z",
});
const accept = (ops: PendingScore[]): SendResult => ({ ok: true, rows: ops.map(row) });
const noSignal: SendResult = { ok: false, retry: true, message: "Failed to fetch" };
const refused: SendResult = { ok: false, retry: false, message: "new row violates row-level security policy" };
const edit = (hole: number, strokes: number | null, rp = "rp1") => ({ roundId: "r1", roundPlayerId: rp, hole, strokes });

function setup(send: (ops: PendingScore[]) => Promise<SendResult>, storage: MemoryStorage | null = new MemoryStorage()) {
  const sent: PendingScore[][] = [];
  const queue = new ScoreQueue({
    storage,
    storageKey: "q",
    send: async (ops) => {
      sent.push(ops.map((o) => ({ ...o })));
      return send(ops);
    },
  });
  return { queue, sent, storage };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("ScoreQueue", () => {
  it("stores a change before sending it", () => {
    const { queue, sent, storage } = setup(async (ops) => accept(ops));
    queue.enqueue(edit(1, 4));
    expect(sent).toHaveLength(0);
    expect(JSON.parse(storage!.data.get("q")!).ops).toHaveLength(1);
    expect(queue.count("pending")).toBe(1);
  });

  it("turns quick taps on one hole into a single write of the last value", async () => {
    const { queue, sent } = setup(async (ops) => accept(ops));
    for (const strokes of [4, 5, 6, 7]) {
      queue.enqueue(edit(1, strokes));
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(400);
    expect(sent).toHaveLength(1);
    expect(sent[0].map((o) => o.strokes)).toEqual([7]);
    expect(queue.all()).toEqual([]);
  });

  it("sends changes to different holes and players together", async () => {
    const { queue, sent } = setup(async (ops) => accept(ops));
    queue.enqueue(edit(1, 4));
    queue.enqueue(edit(1, 5, "rp2"));
    queue.enqueue(edit(2, 3));
    await vi.advanceTimersByTimeAsync(400);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toHaveLength(3);
  });

  it("keeps a change through a lost connection and retries with a growing delay", async () => {
    let online = false;
    const { queue, sent, storage } = setup(async (ops) => (online ? accept(ops) : noSignal));
    queue.enqueue(edit(1, 4));
    await vi.advanceTimersByTimeAsync(400);
    expect(sent).toHaveLength(1);
    expect(queue.count("pending")).toBe(1);
    expect(queue.unreachable).toBe(true);
    expect(storage!.data.has("q")).toBe(true);

    await vi.advanceTimersByTimeAsync(1000); // 1 s
    expect(sent).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1999); // not yet 2 s
    expect(sent).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toHaveLength(3);

    online = true;
    queue.flushNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.all()).toEqual([]);
    expect(queue.unreachable).toBe(false);
    expect(storage!.data.has("q")).toBe(false);
  });

  it("never waits longer than the cap between retries", async () => {
    const { queue, sent } = setup(async () => noSignal);
    queue.enqueue(edit(1, 4));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const before = sent.length;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent.length).toBe(before + 1);
  });

  it("restores pending changes after the app is closed and reopened", async () => {
    const storage = new MemoryStorage();
    const first = setup(async () => noSignal, storage);
    first.queue.enqueue(edit(7, 5));
    first.queue.enqueue(edit(8, null));
    first.queue.dispose();

    const second = setup(async (ops) => accept(ops), storage);
    expect(second.queue.all().map((o) => [o.hole, o.strokes])).toEqual([[7, 5], [8, null]]);
    await vi.advanceTimersByTimeAsync(0);
    expect(second.sent).toHaveLength(1);
    expect(second.queue.all()).toEqual([]);
  });

  it("keeps a newer edit made while an older one is being sent", async () => {
    let release: (r: SendResult) => void = () => {};
    const replies: Promise<SendResult>[] = [];
    const { queue, sent } = setup((ops) => {
      const p = replies.length === 0 ? new Promise<SendResult>((res) => (release = res)) : Promise.resolve(accept(ops));
      replies.push(p);
      return p;
    });
    queue.enqueue(edit(1, 4));
    await vi.advanceTimersByTimeAsync(400);
    queue.enqueue(edit(1, 6)); // tapped while the 4 is in the air
    release(accept(sent[0]));
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.all().map((o) => o.strokes)).toEqual([6]);
    expect(queue.overlay([]).map((s) => s.strokes)).toEqual([6]);
    await vi.advanceTimersByTimeAsync(400);
    expect(sent[1].map((o) => o.strokes)).toEqual([6]);
    expect(queue.all()).toEqual([]);
  });

  it("flags a refused change and saves the others in the same batch", async () => {
    const { queue, sent } = setup(async (ops) => {
      if (ops.some((o) => o.hole === 2)) return refused;
      return accept(ops);
    });
    queue.enqueue(edit(1, 4));
    queue.enqueue(edit(2, 5));
    queue.enqueue(edit(3, 3));
    await vi.advanceTimersByTimeAsync(400);
    expect(sent.map((b) => b.length)).toEqual([3, 1, 1, 1]);
    expect(queue.all().map((o) => [o.hole, o.state])).toEqual([[2, "failed"]]);
    expect(queue.all()[0].error).toMatch(/row-level security/);
    // A failed change is not retried on its own.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(4);
  });

  it("retries a failed change on request, and can discard it", async () => {
    let allow = false;
    const { queue } = setup(async (ops) => (allow ? accept(ops) : refused));
    queue.enqueue(edit(1, 4));
    await vi.advanceTimersByTimeAsync(400);
    expect(queue.count("failed")).toBe(1);
    allow = true;
    queue.retryFailed();
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.all()).toEqual([]);

    allow = false;
    queue.enqueue(edit(2, 4));
    await vi.advanceTimersByTimeAsync(400);
    queue.discardFailed();
    expect(queue.all()).toEqual([]);
  });

  it("lays pending changes over server scores, including a cleared hole", () => {
    const { queue } = setup(async () => noSignal);
    const server: Score[] = [
      { id: "a", round_id: "r1", round_player_id: "rp1", hole_number: 1, strokes: 4, pickup_flag: false, updated_by: null, updated_at: "t" },
      { id: "b", round_id: "r1", round_player_id: "rp1", hole_number: 2, strokes: 5, pickup_flag: false, updated_by: null, updated_at: "t" },
    ];
    expect(queue.overlay(server)).toBe(server);
    queue.enqueue(edit(1, 6));
    queue.enqueue(edit(2, null));
    queue.enqueue(edit(3, 3));
    const shown = Object.fromEntries(queue.overlay(server).map((s) => [s.hole_number, s.strokes]));
    expect(shown).toEqual({ 1: 6, 2: null, 3: 3 });
    expect(queue.overlay(server).find((s) => s.hole_number === 1)?.id).toBe("a");
  });

  it("keeps showing a confirmed score until a refresh that began after it", async () => {
    let t = 1000;
    const queue = new ScoreQueue({ storage: new MemoryStorage(), storageKey: "q", send: async (ops) => accept(ops), now: () => t });
    queue.enqueue(edit(1, 4));
    await vi.advanceTimersByTimeAsync(400);
    const stale: Score[] = []; // a refresh that started before the write landed
    expect(queue.overlay(stale).map((s) => s.strokes)).toEqual([4]);
    queue.refreshed(900);
    expect(queue.overlay(stale).map((s) => s.strokes)).toEqual([4]);
    t = 2000;
    queue.refreshed(1500);
    expect(queue.overlay(stale)).toEqual([]);
  });

  it("reports when the phone will not store the queue, and still sends", async () => {
    const storage = new MemoryStorage();
    storage.broken = true;
    const { queue, sent } = setup(async (ops) => accept(ops), storage);
    queue.enqueue(edit(1, 4));
    expect(queue.storageOk).toBe(false);
    expect(queue.overlay([]).map((s) => s.strokes)).toEqual([4]);
    await vi.advanceTimersByTimeAsync(400);
    expect(sent).toHaveLength(1);

    const none = setup(async (ops) => accept(ops), null);
    none.queue.enqueue(edit(1, 4));
    expect(none.queue.storageOk).toBe(false);
  });

  it("ignores unreadable stored data", () => {
    const storage = new MemoryStorage();
    storage.data.set("q", "{not json");
    const { queue } = setup(async (ops) => accept(ops), storage);
    expect(queue.all()).toEqual([]);
  });
});
