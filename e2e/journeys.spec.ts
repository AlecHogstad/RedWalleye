import { ORGANIZER_ID } from "./support/fixtures";
import { expect, fixtures, goTo, openEvent, refocus, stepperValue, test } from "./support/app";
import { emptyDb } from "./support/fixtures";

// The journeys a trip depends on, run against the real build with a mock
// backend. They pin today's behaviour so later phases can change the data
// layer underneath without changing what golfers see.

test.describe("organizer", () => {
  test("signs up, creates an event and gets an invite code", async ({ page, backend }) => {
    const mock = await backend(emptyDb());
    await page.goto("#/app");
    await expect(page.getByRole("heading", { name: /Your trip/ })).toBeVisible();
    await page.getByRole("link", { name: "Create an event" }).click();
    await page.getByLabel("Name").fill("Alec");
    await page.getByLabel("Email").fill("organizer@example.com");
    await page.getByLabel("Password").fill("walleye123");
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page.getByRole("heading", { name: "New event" })).toBeVisible();
    await page.getByLabel("Event name").fill("Hayward Invitational");
    await page.getByLabel("Players").fill("8");
    await page.getByLabel("Rounds").fill("2");
    await page.getByRole("button", { name: "Create event" }).click();

    await expect(page.getByText("Invite code")).toBeVisible();
    expect(mock.db.events).toHaveLength(1);
    expect(mock.db.events[0]).toMatchObject({ name: "Hayward Invitational", organizer_id: ORGANIZER_ID, status: "draft" });
    expect(mock.db.rounds).toHaveLength(2);
    expect(String(mock.db.events[0].join_code)).toMatch(/^[A-Z0-9]{6}$/);
  });

  test("starts a round, which enrols every active player", async ({ page, backend }) => {
    const mock = await backend(fixtures.smallNotStarted());
    await mock.signIn(page);
    await openEvent(page, "s-event");
    await goTo(page, "Rounds");
    await page.getByRole("button", { name: /^Start Round 1/ }).click();
    await page.getByRole("button", { name: /Hayward Golf Club/ }).click();
    await page.getByRole("button", { name: /^White/ }).click();
    await page.getByRole("button", { name: /^Start round — White tees/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Start round" }).click();

    await expect(page.getByRole("button", { name: "Finish Round 1" })).toBeVisible();
    expect(mock.db.rounds.map((r) => r.status)).toEqual(["active", "pending", "pending"]);
    expect(mock.db.rounds[0].tee_id).toBe("tee-hayward-white");
    expect(mock.db.round_players).toHaveLength(16); // the withdrawn golfer is not enrolled
    expect(mock.db.events[0].status).toBe("active");
    // The other rounds lock while this one is in play.
    await expect(page.getByRole("button", { name: /Round 2 · Scramble.*Locked/ })).toBeVisible();
  });

  test("finishes a round and the board carries the result", async ({ page, backend }) => {
    const mock = await backend(fixtures.small());
    await mock.signIn(page);
    await openEvent(page, "s-event");
    await goTo(page, "Rounds");
    await page.getByRole("button", { name: "Finish Round 2" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Finish round" }).click();

    await expect(page.getByRole("button", { name: /^Start Round 3/ })).toBeVisible();
    expect(mock.db.rounds.map((r) => r.status)).toEqual(["final", "final", "pending"]);
    await goTo(page, "Board");
    await expect(page.getByText("Team Musky", { exact: true })).toBeVisible();
    await expect(page.getByText("Nothing scored yet")).toHaveCount(0);
  });

  test("signs out, then signs back in", async ({ page, backend }) => {
    const mock = await backend(fixtures.small());
    await mock.signIn(page);
    await page.goto("#/app");
    await expect(page.getByRole("heading", { name: "Your events" })).toBeVisible();
    await expect(page.getByText("Hayward Invitational")).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: /Your trip/ })).toBeVisible();

    await page.goto("#/login");
    await page.getByLabel("Email").fill("organizer@example.com");
    await page.getByLabel("Password").fill("walleye123");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Your events" })).toBeVisible();
  });
});

test.describe("player", () => {
  test("joins with the invite code, confirms a handicap and lands in the event", async ({ page, backend }) => {
    const mock = await backend(fixtures.smallNotStarted());
    await page.goto("#/welcome");
    await page.getByLabel("Playing in one?").fill("wal-ley");
    await page.getByRole("button", { name: "Join" }).click();
    await page.getByRole("button", { name: /Mike/ }).click();

    await expect(page.getByRole("heading", { name: "Your handicap" })).toBeVisible();
    await expect(page.getByLabel("Handicap")).toHaveValue("10");
    await page.getByLabel("Handicap").fill("abc");
    await page.getByRole("button", { name: "Save and continue" }).click();
    await expect(page.getByRole("alert")).toContainText("Enter your handicap as a number");
    await page.getByLabel("Handicap").fill("18.4");
    await page.getByRole("button", { name: "Save and continue" }).click();

    await expect(page.getByRole("heading", { name: /You're in,\s*Mike/ })).toBeVisible();
    const mike = mock.db.event_players.find((p) => p.name === "Mike")!;
    expect(mike.handicap).toBe(18.4);
    expect(String(mike.claimed_by)).toMatch(/^anon-/);
    await page.getByRole("button", { name: /Go to the event/ }).click();
    await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
    await expect(page.getByText("Team Pike")).toBeVisible();
  });

  test("adds themselves when their name is not on the list", async ({ page, backend }) => {
    const mock = await backend(fixtures.smallNotStarted());
    await page.goto("#/j/WALLEY");
    await page.getByRole("button", { name: /add me/i }).click();
    await page.getByLabel("Your name").fill("Charlie");
    await page.getByLabel(/Handicap/).fill("12.4");
    await page.getByRole("button", { name: "Join event" }).click();
    await expect(page.getByRole("heading", { name: /You're in,\s*Charlie/ })).toBeVisible();
    expect(mock.db.event_players.at(-1)).toMatchObject({ name: "Charlie", handicap: 12.4, team_id: null });
  });

  test("is told when an invite code does not exist", async ({ page, backend }) => {
    await backend(fixtures.small());
    await page.goto("#/j/NOPE99");
    await expect(page.getByRole("heading", { name: /Invite\s*not found/ })).toBeVisible();
  });
});

test.describe("scoring", () => {
  test("enters, edits and clears a score, and it survives a refresh", async ({ page, backend }) => {
    const mock = await backend(fixtures.smallNotStarted());
    // Round 1 in play with nothing scored yet.
    const round = mock.db.rounds[0];
    Object.assign(round, { status: "active", tee_id: "tee-hayward-white" });
    mock.db.events[0].status = "active";
    for (const p of mock.db.event_players.filter((x) => x.status === "active")) {
      mock.db.round_players.push({ id: `rp-${p.id}`, round_id: round.id, event_player_id: p.id, user_id: null, created_at: "2026-06-03T00:00:00Z" });
    }
    await mock.signIn(page);
    await openEvent(page, "s-event");
    await goTo(page, "Rounds");
    await page.locator("a.match").first().click();
    await expect(page.getByText("Hunter + Dave vs Mike + Sully")).toBeVisible();

    // Enter: the first tap posts par. Edit: the next adds a stroke.
    await page.getByRole("button", { name: "Add a stroke for Hunter" }).click();
    await expect(stepperValue(page, 0)).toContainText("4");
    await page.getByRole("button", { name: "Add a stroke for Hunter" }).click();
    await expect(stepperValue(page, 0)).toContainText("5");
    const rowFor = (name: string) => {
      const p = mock.db.event_players.find((x) => x.name === name)!;
      return mock.db.scores.find((s) => s.round_player_id === `rp-${p.id}` && s.hole_number === 1);
    };
    await expect.poll(() => rowFor("Hunter")?.strokes).toBe(5);

    // Clear: stepping down past 1 removes the entry.
    await page.getByRole("button", { name: "Add a stroke for Dave" }).click();
    for (let i = 0; i < 4; i += 1) await page.getByRole("button", { name: "Subtract a stroke for Dave" }).click();
    await expect(stepperValue(page, 1)).toContainText("–");
    await expect.poll(() => rowFor("Dave")?.strokes).toBeNull();

    await page.reload();
    await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
    await goTo(page, "Rounds");
    await page.locator("a.match").first().click();
    await page.getByRole("button", { name: /^Hole 1\b/ }).first().click();
    await expect(stepperValue(page, 0)).toContainText("5");
    await expect(stepperValue(page, 1)).toContainText("–");

    await goTo(page, "Board");
    await expect(page.getByText("Team Musky", { exact: true })).toBeVisible();
  });

  test("a second phone sees a score after its next refresh", async ({ page, backend, context }) => {
    const mock = await backend(fixtures.small());
    await mock.signIn(context);
    const other = await context.newPage();
    for (const p of [page, other]) {
      await openEvent(p, "s-event");
      await goTo(p, "Rounds");
      await p.locator("a.match").first().click();
      await p.getByRole("button", { name: "Hole 12" }).click();
    }
    await page.getByRole("button", { name: "Add a stroke for Hunter" }).click();
    await expect(stepperValue(page, 0)).toContainText("3"); // hole 12 is a par 3
    await expect.poll(() => mock.db.scores.some((s) => s.round_id === "s-r2" && s.hole_number === 12)).toBe(true);
    await refocus(other);
    await expect(stepperValue(other, 0)).toContainText("3");
  });
});
