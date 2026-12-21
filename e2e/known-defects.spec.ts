import { expect, fixtures, goTo, openEvent, refocus, stepperValue, test } from "./support/app";

// Defects the Phase 0 baseline found, written as the behaviour we want.
// Each is marked `test.fail`: it is expected to fail today, and the suite
// goes red the day one starts passing, which is the cue to remove the mark.
// See docs/performance/baseline.md.

test.describe("known defects (expected to fail until fixed)", () => {
  test("a score entered with no signal is still there once signal returns", async ({ page, backend }) => {
    test.fail(true, "Product events write scores fire-and-forget; a failed write is dropped (Phase 2).");
    const mock = await backend(fixtures.small());
    await mock.signIn(page);
    await openEvent(page, "s-event");
    await goTo(page, "Rounds");
    await page.locator("a.match").first().click();
    await page.getByRole("button", { name: "Hole 12" }).click();

    mock.offline = true;
    await page.getByRole("button", { name: "Add a stroke for Hunter" }).click();
    await expect(stepperValue(page, 0)).toContainText("3");
    // The write was attempted and failed at the network before signal returns.
    await expect.poll(() => mock.dropped.some((r) => r.startsWith("POST") && r.endsWith("/scores"))).toBe(true);
    mock.offline = false;
    await refocus(page); // signal is back; the screen refreshes from the server
    await page.waitForTimeout(1500);

    await expect(stepperValue(page, 0)).toContainText("3");
    expect(mock.db.scores.some((s) => s.hole_number === 12)).toBe(true);
  });

  test("a score entered with no signal survives closing and reopening the app", async ({ page, backend }) => {
    test.fail(true, "Product events keep nothing on the phone; a reload with no signal shows no event (Phase 2).");
    const mock = await backend(fixtures.small());
    await mock.signIn(page);
    await openEvent(page, "s-event");
    await goTo(page, "Rounds");
    await page.locator("a.match").first().click();
    await page.getByRole("button", { name: "Hole 12" }).click();

    mock.offline = true;
    await page.getByRole("button", { name: "Add a stroke for Hunter" }).click();
    await expect(stepperValue(page, 0)).toContainText("3");
    await page.reload();
    await expect(page.getByRole("button", { name: "Menu" })).toBeVisible({ timeout: 8000 });
  });

  test("every score loads for an event with more than 1,000 of them", async ({ page, backend }) => {
    test.fail(true, "listScores is one unpaginated request; the API returns the first 1,000 rows only (Phase 3).");
    const mock = await backend(fixtures.mediumComplete());
    await mock.signIn(page);
    await openEvent(page, "m-event");

    const scoreReads = mock.requests("rest").filter((r) => r.target === "scores" && r.method === "GET");
    const matched = scoreReads[0]?.matched ?? 0;
    const delivered = scoreReads.reduce((sum, r) => sum + (r.returned ?? 0), 0);
    expect(matched).toBe(2304);
    expect(delivered).toBeGreaterThanOrEqual(matched);
  });

  test("the status badge says so when the phone has no signal", async ({ page, backend }) => {
    test.fail(true, "The product event header always reads Live (Phase 2).");
    const mock = await backend(fixtures.small());
    await mock.signIn(page);
    await openEvent(page, "s-event");
    mock.offline = true;
    await page.context().setOffline(true);
    await refocus(page);
    await expect(page.locator(".sync")).not.toHaveText(/live/i, { timeout: 4000 });
  });
});
