import { expect, fixtures, openEvent, refocus, test } from "./support/app";
import type { MockSupabase } from "./support/mockSupabase";

// How much the live event screen asks the server for. See
// docs/performance/baseline.md for the numbers these protect.

const reads = (mock: MockSupabase, table: string) =>
  mock.requests("rest").filter((r) => r.target === table && r.method === "GET");

test.describe("loading an event", () => {
  test("every score loads for an event with more than 1,000 of them", async ({ page, backend }) => {
    const mock = await backend(fixtures.mediumComplete());
    await mock.signIn(page);
    await openEvent(page, "m-event");
    await expect(page.locator(".board-teams")).toBeVisible();

    const scoreReads = reads(mock, "scores");
    expect(scoreReads[0].matched).toBe(2304);
    expect(scoreReads.reduce((sum, r) => sum + (r.returned ?? 0), 0)).toBe(2304);
    expect(scoreReads).toHaveLength(3);
  });

  test("every score still loads when the server caps a response below the page size", async ({ page, backend }) => {
    const mock = await backend(fixtures.smallComplete());
    mock.maxRows = 250;
    await mock.signIn(page);
    await openEvent(page, "s-event");
    await expect(page.locator(".board-teams")).toBeVisible();

    const scoreReads = reads(mock, "scores");
    expect(scoreReads.reduce((sum, r) => sum + (r.returned ?? 0), 0)).toBe(864);
    expect(scoreReads).toHaveLength(4);
  });

  test("a refresh does not re-read courses and tees", async ({ page, backend }) => {
    const mock = await backend(fixtures.small());
    await mock.signIn(page);
    await openEvent(page, "s-event");
    await expect(page.locator(".board-teams")).toBeVisible();
    expect(reads(mock, "courses")).toHaveLength(1);
    expect(reads(mock, "tees")).toHaveLength(1);
    expect(reads(mock, "games")).toHaveLength(1);

    mock.clearLog();
    await refocus(page);
    await expect.poll(() => reads(mock, "scores").length).toBe(1);
    await page.waitForTimeout(200);
    expect(reads(mock, "courses")).toHaveLength(0);
    expect(reads(mock, "tees")).toHaveLength(0);
    expect(mock.requests("rest")).toHaveLength(7);
  });

  test("courses and tees are read again when a round's status changes", async ({ page, backend }) => {
    const db = fixtures.small();
    const mock = await backend(db);
    await mock.signIn(page);
    await openEvent(page, "s-event");
    await expect(page.locator(".board-teams")).toBeVisible();

    // Another phone finishes round 2.
    db.rounds.find((r) => r.id === "s-r2")!.status = "final";
    mock.clearLog();
    await refocus(page);
    await expect.poll(() => reads(mock, "tees").length).toBe(1);
    expect(reads(mock, "courses")).toHaveLength(1);
  });
});
