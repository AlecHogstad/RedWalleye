import { expect, test as base, type Page } from "@playwright/test";
import { fixtures, type MockDb } from "./fixtures";
import { MockSupabase } from "./mockSupabase";

/** Every test gets a mock backend and a list of uncaught page errors, and
 *  fails if the page threw. Call `backend(db)` first to choose the data. */
export const test = base.extend<{
  backend: (db: MockDb) => Promise<MockSupabase>;
  pageErrors: string[];
}>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await use(errors);
      expect(errors, "uncaught errors in the page").toEqual([]);
    },
    { auto: true },
  ],
  backend: async ({ context }, use) => {
    await use(async (db) => {
      const mock = new MockSupabase(db);
      await mock.attach(context);
      return mock;
    });
  },
});
export { expect, fixtures };

/** The value shown in the nth score stepper on a scorecard. */
export const stepperValue = (page: Page, nth: number) => page.locator(".stepper").nth(nth);

/** Ask the event screen to refresh now, the way returning to the tab does. */
export const refocus = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

export async function openEvent(page: Page, eventId: string) {
  await page.goto(`#/e/${eventId}`);
  await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
}

export async function goTo(page: Page, item: "Board" | "Rounds" | "Feed") {
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("link", { name: item, exact: true }).click();
}
