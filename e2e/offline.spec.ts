import { expect, fixtures, goTo, openEvent, refocus, stepperValue, test } from "./support/app";
import type { MockSupabase } from "./support/mockSupabase";
import type { Page } from "@playwright/test";

// Scoring through bad signal on a product event. The backend is unreachable
// (or drops uploads) at the network layer; the app is the real build.

const hole12 = (mock: MockSupabase) => mock.db.scores.filter((s) => s.round_id === "s-r2" && s.hole_number === 12);
const scoreWrites = (mock: MockSupabase) => mock.requests("rest").filter((r) => r.target === "scores" && r.method === "POST");
const badge = (page: Page) => page.locator(".sync");
const note = (page: Page) => page.locator(".save-note");

async function openScorecard(page: Page) {
  await openEvent(page, "s-event");
  await goTo(page, "Rounds");
  await page.locator("a.match").first().click();
  await page.getByRole("button", { name: "Hole 12" }).click(); // a par 3 nobody has played
}

test.describe("scoring with no signal", () => {
  test("scores entered offline stay on screen and are sent when signal returns", async ({ page, backend }) => {
    const mock = await backend(fixtures.small());
    await mock.signIn(page);
    await openScorecard(page);
    await expect(badge(page)).toHaveText("Live");

    mock.offline = true;
    for (const name of ["Hunter", "Dave", "Mike", "Sully"]) {
      await page.getByRole("button", { name: `Add a stroke for ${name}` }).click();
    }
    await page.getByRole("button", { name: "Add a stroke for Sully" }).click(); // a bogey
    await expect(badge(page)).toHaveText("Offline");
    await expect(note(page)).toContainText("4 scores saved on this phone");
    expect(hole12(mock)).toHaveLength(0);

    // The screen refreshing from a server that never got them must not wipe them.
    await refocus(page);
    await page.waitForTimeout(500);
    await expect(stepperValue(page, 3)).toContainText("4");

    mock.offline = false;
    await refocus(page); // what the browser's "online" event and the next poll do
    await expect(badge(page)).toHaveText("Live");
    await expect(note(page)).toHaveCount(0);
    expect(hole12(mock).map((s) => s.strokes).sort()).toEqual([3, 3, 3, 4]);
    for (const i of [0, 1, 2]) await expect(stepperValue(page, i)).toContainText("3");
    await expect(stepperValue(page, 3)).toContainText("4");
  });

  test("scores entered offline survive closing and reopening the app", async ({ page, backend }) => {
    const mock = await backend(fixtures.small());
    await mock.signIn(page);
    await openScorecard(page);

    mock.offline = true;
    await page.getByRole("button", { name: "Add a stroke for Hunter" }).click();
    await expect(stepperValue(page, 0)).toContainText("3");
    await page.reload(); // still no signal: the event opens from this phone's copy
    await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
    await expect(badge(page)).toHaveText("Offline");
    await goTo(page, "Rounds");
    await page.locator("a.match").first().click();
    await page.getByRole("button", { name: /^Hole 12\b/ }).click();
    await expect(stepperValue(page, 0)).toContainText("3");
    expect(hole12(mock)).toHaveLength(0);

    mock.offline = false;
    await refocus(page);
    await expect(badge(page)).toHaveText("Live");
    expect(hole12(mock).map((s) => s.strokes)).toEqual([3]);
  });

  test("a weak signal that loads but drops uploads does not lose the score", async ({ page, backend }) => {
    const mock = await backend(fixtures.small());
    await mock.signIn(page);
    await openScorecard(page);

    mock.dropScoreWrites = true;
    await page.getByRole("button", { name: "Add a stroke for Hunter" }).click();
    await expect.poll(() => mock.dropped.some((r) => r.endsWith("/scores"))).toBe(true);
    await refocus(page); // this refresh succeeds and brings server data without the score
    await page.waitForTimeout(600);
    await expect(stepperValue(page, 0)).toContainText("3");
    await expect(note(page)).toContainText("1 score saved on this phone");

    mock.dropScoreWrites = false;
    await refocus(page);
    await expect.poll(() => hole12(mock).length).toBe(1);
    await expect(badge(page)).toHaveText("Live");
  });
});

test.describe("saving", () => {
  test("quick taps to one score make a single write with no auth lookup", async ({ page, backend }) => {
    const mock = await backend(fixtures.small());
    await mock.signIn(page);
    await openScorecard(page);
    mock.clearLog();
    for (let i = 0; i < 5; i += 1) await page.getByRole("button", { name: "Add a stroke for Hunter" }).click(); // 3, 4, 5, 6, 7
    await expect(stepperValue(page, 0)).toContainText("7");
    await expect.poll(() => hole12(mock)[0]?.strokes).toBe(7);
    await page.waitForTimeout(700);
    expect(scoreWrites(mock)).toHaveLength(1);
    expect(mock.requests("auth")).toHaveLength(0);
  });

  test("a score the server refuses is flagged, can be retried, and can be discarded", async ({ page, backend }) => {
    const mock = await backend(fixtures.small());
    await mock.signIn(page);
    await openScorecard(page);

    mock.refuseScore = (row) => row.hole_number === 12 && row.strokes === 4;
    await page.getByRole("button", { name: "Add a stroke for Hunter" }).click(); // 3: accepted
    await page.getByRole("button", { name: "Add a stroke for Dave" }).click();
    await page.getByRole("button", { name: "Add a stroke for Dave" }).click(); // 4: refused
    await expect(note(page)).toContainText("1 score could not be saved.");
    await expect(badge(page)).toHaveText("Not saved");
    expect(hole12(mock).map((s) => s.strokes)).toEqual([3]); // the good one still went through

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(note(page)).toContainText("1 score could not be saved.");

    mock.refuseScore = null;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(note(page)).toHaveCount(0);
    await expect.poll(() => hole12(mock).map((s) => s.strokes).sort()).toEqual([3, 4]);

    mock.refuseScore = () => true;
    await page.getByRole("button", { name: "Add a stroke for Mike" }).click();
    await expect(note(page)).toContainText("could not be saved");
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(note(page)).toHaveCount(0);
    await expect(stepperValue(page, 2)).toContainText("–");
  });

  test("says so when the phone will not store scores", async ({ page, backend }) => {
    const mock = await backend(fixtures.small());
    await mock.signIn(page);
    await page.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key.startsWith("tp.queue.")) throw new DOMException("QuotaExceededError");
        return set.call(this, key, value);
      };
    });
    await openScorecard(page);
    mock.offline = true;
    await page.getByRole("button", { name: "Add a stroke for Hunter" }).click();
    await expect(note(page)).toContainText("not letting the app keep scores");
    await expect(stepperValue(page, 0)).toContainText("3"); // still held in memory
  });

  test("another account on the same phone does not see or send the first one's unsent scores", async ({ page, backend }) => {
    const mock = await backend(fixtures.small());
    await mock.signIn(page);
    await openScorecard(page);
    mock.dropScoreWrites = true;
    await page.getByRole("button", { name: "Add a stroke for Hunter" }).click();
    await expect(note(page)).toContainText("1 score saved on this phone");

    // Someone else signs in on this phone and opens the same event.
    await mock.signIn(page, "00000000-0000-4000-8000-0000000000aa", { anonymous: true });
    await page.reload();
    mock.dropped = [];
    mock.dropScoreWrites = false;
    await openScorecard(page);
    await expect(stepperValue(page, 0)).toContainText("–");
    await expect(badge(page)).toHaveText("Live");
    await page.waitForTimeout(800);
    expect(scoreWrites(mock)).toHaveLength(0);
    expect(hole12(mock)).toHaveLength(0);
  });
});
