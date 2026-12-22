import type { Page } from "@playwright/test";
import { expect, fixtures, goTo, openEvent, refocus, test } from "./support/app";
import type { MockSupabase } from "./support/mockSupabase";

// How much the live event screen asks the server for. See
// docs/performance/baseline.md for the numbers these protect.

const reads = (mock: MockSupabase, table: string) =>
  mock.requests("rest").filter((r) => r.target === table && r.method === "GET");
const feed = (mock: MockSupabase) => mock.requests("rpc").filter((r) => r.target === "event_changes");

async function open(page: Page, mock: MockSupabase, eventId: string) {
  await mock.signIn(page);
  await openEvent(page, eventId);
  await expect(page.locator(".board-teams")).toBeVisible();
}

test.describe("loading an event", () => {
  test("opens in three requests and refreshes in one that carries no unchanged scores", async ({ page, backend }) => {
    const mock = await backend(fixtures.small());
    await open(page, mock, "s-event");
    expect(feed(mock)).toHaveLength(1);
    expect(feed(mock)[0].returned).toBe(374);
    expect(reads(mock, "courses")).toHaveLength(1);
    expect(reads(mock, "tees")).toHaveLength(1);
    expect(mock.requests("rest")).toHaveLength(2);

    mock.clearLog();
    await refocus(page);
    await expect.poll(() => feed(mock).length).toBe(1);
    await page.waitForTimeout(200);
    expect(feed(mock)[0].returned).toBe(0);
    expect(mock.log).toHaveLength(1);
  });

  test("every score loads for an event with more than 1,000 of them", async ({ page, backend }) => {
    const mock = await backend(fixtures.mediumComplete());
    await open(page, mock, "m-event");
    expect(feed(mock)[0].matched).toBe(2304);
    expect(feed(mock)[0].returned).toBe(2304);
  });

  test("a score another phone enters or corrects arrives on the next refresh", async ({ page, backend }) => {
    const db = fixtures.small();
    const mock = await backend(db);
    await open(page, mock, "s-event");
    await goTo(page, "Rounds");
    await page.locator("a.match").first().click();
    await page.getByRole("button", { name: "Hole 12" }).click();
    const rp = String(db.round_players.find((r) => r.round_id === "s-r2")!.id);
    const stamp = () => new Date().toISOString();

    // Another phone enters a 7 on hole 12 for the first player in the match.
    const row = { id: "other-phone-1", round_id: "s-r2", round_player_id: rp, hole_number: 12, strokes: 7, pickup_flag: false, updated_by: null, updated_at: stamp() };
    db.scores = db.scores.filter((s) => !(s.round_player_id === rp && s.hole_number === 12));
    db.scores.push(row);
    mock.clearLog();
    await refocus(page);
    await expect.poll(() => feed(mock)[0]?.returned).toBe(1);
    await expect(page.locator(".stepper").first()).toContainText("7");

    // Then corrects it to a 5: same row, newer timestamp.
    row.strokes = 5;
    row.updated_at = stamp();
    mock.clearLog();
    await refocus(page);
    await expect.poll(() => feed(mock)[0]?.returned).toBe(1);
    await expect(page.locator(".stepper").first()).toContainText("5");
  });

  test("courses and tees are read again when a round's status changes", async ({ page, backend }) => {
    const db = fixtures.small();
    const mock = await backend(db);
    await open(page, mock, "s-event");

    // Another phone finishes round 2.
    db.rounds.find((r) => r.id === "s-r2")!.status = "final";
    mock.clearLog();
    await refocus(page);
    await expect.poll(() => reads(mock, "tees").length).toBe(1);
    expect(reads(mock, "courses")).toHaveLength(1);
  });
});

// A database that has not had migration …001400 applied answers "no such
// function". The app then reads the tables, as it did before Phase 4.
test.describe("loading an event from a database without the changes function", () => {
  test("falls back to reading the tables and does not ask for the function again", async ({ page, backend }) => {
    const mock = await backend(fixtures.small());
    mock.changesFeed = false;
    await open(page, mock, "s-event");
    expect(feed(mock)).toHaveLength(1);
    expect(reads(mock, "games")).toHaveLength(1);

    mock.clearLog();
    await refocus(page);
    await expect.poll(() => reads(mock, "scores").length).toBe(1);
    await page.waitForTimeout(200);
    expect(feed(mock)).toHaveLength(0);
    expect(reads(mock, "courses")).toHaveLength(0);
    expect(mock.requests("rest")).toHaveLength(7);
  });

  test("every score loads for an event with more than 1,000 of them", async ({ page, backend }) => {
    const mock = await backend(fixtures.mediumComplete());
    mock.changesFeed = false;
    await open(page, mock, "m-event");
    const scoreReads = reads(mock, "scores");
    expect(scoreReads[0].matched).toBe(2304);
    expect(scoreReads.reduce((sum, r) => sum + (r.returned ?? 0), 0)).toBe(2304);
    expect(scoreReads).toHaveLength(3);
  });

  test("every score still loads when the server caps a response below the page size", async ({ page, backend }) => {
    const mock = await backend(fixtures.smallComplete());
    mock.changesFeed = false;
    mock.maxRows = 250;
    await open(page, mock, "s-event");
    const scoreReads = reads(mock, "scores");
    expect(scoreReads.reduce((sum, r) => sum + (r.returned ?? 0), 0)).toBe(864);
    expect(scoreReads).toHaveLength(4);
  });
});
