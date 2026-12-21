import { expect, fixtures, openEvent, test } from "./support/app";

// Defects the Phase 0 baseline found, written as the behaviour we want.
// Each is marked `test.fail`: it is expected to fail today, and the suite
// goes red the day one starts passing, which is the cue to remove the mark.
// See docs/performance/baseline.md.

test.describe("known defects (expected to fail until fixed)", () => {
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
});
