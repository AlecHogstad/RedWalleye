import { expect, test } from "@playwright/test";

// The original Red Walleye trip app (the routes outside /app, /e, /j). It
// syncs to a live project, so here every Supabase host is unreachable: the
// app runs as a phone with no signal, and nothing can be written anywhere.
// That also makes this the offline check for the legacy write queue.

test("legacy trip app: a score entered with no signal survives a reload", async ({ page, context }) => {
  await context.route(/supabase\.co/, (route) => route.abort("internetdisconnected"));
  await context.routeWebSocket(/supabase\.co/, (ws) => ws.close());
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto("#/rounds");
  await page.getByRole("button", { name: /^Start Round 1/ }).click();
  await page.getByRole("button", { name: /^Start round/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Start round" }).click();
  await expect(page.getByRole("button", { name: "Finish Round 1" })).toBeVisible();

  await page.locator("a.match").first().click();
  const add = page.getByRole("button", { name: /^Add a stroke for / }).first();
  await add.click();
  await add.click();
  const first = page.locator(".stepper").first();
  const shown = (await first.innerText()).replace(/\s/g, "");
  expect(shown).toMatch(/^−\d\+$/);

  await page.reload();
  await page.getByRole("button", { name: /^Hole 1\b/ }).first().click();
  await expect(page.locator(".stepper").first()).toHaveText(new RegExp(shown.slice(1, -1)));
  expect(errors).toEqual([]);
});
