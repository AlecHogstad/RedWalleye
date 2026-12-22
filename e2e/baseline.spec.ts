import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, fixtures, goTo, openEvent, refocus, test } from "./support/app";
import type { MockSupabase } from "./support/mockSupabase";
import type { MockDb } from "./support/fixtures";

// The performance baseline. Not a pass/fail suite: it measures the current
// build and writes docs/performance/latest.json, printing each number beside
// the committed docs/performance/baseline.json. Run with `npm run perf:baseline`.
//
// The backend is a local mock, so request COUNTS and payload BYTES are exact
// and comparable between runs; wall-clock times are local-machine numbers,
// useful only relative to each other on the same machine.

const OUT = "docs/performance";
const results: Record<string, number | string> = {};
const record = (key: string, value: number | string) => {
  results[key] = typeof value === "number" ? Math.round(value * 10) / 10 : value;
};

const summarize = (mock: MockSupabase) => ({
  requests: mock.log.length,
  bytes: mock.log.reduce((sum, r) => sum + r.bytes, 0),
});

async function open(page: Page, backend: (db: MockDb) => Promise<MockSupabase>, db: MockDb, eventId: string) {
  const mock = await backend(db);
  await mock.signIn(page);
  const started = Date.now();
  await openEvent(page, eventId);
  await expect(page.locator(".board-teams")).toBeVisible();
  return { mock, ms: Date.now() - started };
}

test.describe.configure({ mode: "serial" });

test("bundle size", () => {
  const dir = "dist-e2e/assets";
  const files = readdirSync(dir);
  const size = (pick: (f: string) => boolean, gz = false) =>
    files.filter(pick).reduce((sum, f) => sum + (gz ? gzipSync(readFileSync(join(dir, f))).length : statSync(join(dir, f)).size), 0);
  const js = (f: string) => f.endsWith(".js");
  const css = (f: string) => f.endsWith(".css");
  const font = (f: string) => /\.woff2?$/.test(f);
  record("bundle.js.files", files.filter(js).length);
  record("bundle.js.kB", size(js) / 1000);
  record("bundle.js.gzip.kB", size(js, true) / 1000);
  record("bundle.css.gzip.kB", size(css, true) / 1000);
  record("bundle.fonts.files", files.filter(font).length);
  record("bundle.fonts.kB", size(font) / 1000);
});

for (const [name, make, eventId] of [
  ["small", fixtures.small, "s-event"],
  ["medium", fixtures.medium, "m-event"],
] as const) {
  test(`event load and refresh: ${name}`, async ({ page, backend }) => {
    const { mock, ms } = await open(page, backend, make(), eventId);
    const first = summarize(mock);
    record(`${name}.load.requests`, first.requests);
    record(`${name}.load.kB`, first.bytes / 1000);
    record(`${name}.load.ms.local`, ms);
    record(`${name}.load.coursesAndTees.kB`, mock.log.filter((r) => r.target === "courses" || r.target === "tees").reduce((s, r) => s + r.bytes, 0) / 1000);

    // One refresh, as the 15-second poll does it.
    const cdp = await page.context().newCDPSession(page);
    const scriptSeconds = async () => {
      const { metrics } = await cdp.send("Performance.getMetrics");
      return metrics.find((m) => m.name === "ScriptDuration")?.value ?? 0;
    };
    await cdp.send("Performance.enable");
    mock.clearLog();
    const before = await scriptSeconds();
    const rounds = 5;
    for (let i = 0; i < rounds; i += 1) {
      const settled = mock.log.length;
      await refocus(page);
      await expect.poll(() => mock.log.length).toBeGreaterThan(settled);
      await page.waitForTimeout(150);
    }
    const refresh = summarize(mock);
    record(`${name}.refresh.requests`, refresh.requests / rounds);
    record(`${name}.refresh.kB`, refresh.bytes / rounds / 1000);
    record(`${name}.refresh.script.ms.local`, ((await scriptSeconds()) - before) * 1000 / rounds);

    // Opening a scorecard from the rounds list.
    await goTo(page, "Rounds");
    const t0 = Date.now();
    await page.locator("a.match").first().click();
    await expect(page.locator(".hole-head")).toBeVisible();
    record(`${name}.scorecard.open.ms.local`, Date.now() - t0);
  });
}

test("idle polling for one minute", async ({ page, backend }) => {
  const { mock } = await open(page, backend, fixtures.small(), "s-event");
  await page.waitForTimeout(1000);
  mock.clearLog();
  await page.waitForTimeout(60_000);
  const idle = summarize(mock);
  record("idle.requests.perMinute", idle.requests);
  record("idle.kB.perMinute", idle.bytes / 1000);
  // Projection, not a measurement: one phone, then 16 phones, over a 4.5-hour round.
  record("idle.requests.perPhone.perRound", idle.requests * 270);
  record("idle.requests.16phones.perRound", idle.requests * 270 * 16);
  record("idle.MB.16phones.perRound", (idle.bytes * 270 * 16) / 1e6);
});

test("requests per score tap", async ({ page, backend }) => {
  const { mock } = await open(page, backend, fixtures.small(), "s-event");
  await goTo(page, "Rounds");
  await page.locator("a.match").first().click();
  await page.getByRole("button", { name: "Hole 12" }).click();
  const tap = page.getByRole("button", { name: "Add a stroke for Hunter" });
  const mine = () => mock.log.filter((r) => r.target === "scores" && r.method === "POST" || r.target === "user");

  const writes = () => mock.log.filter((r) => r.target === "scores" && r.method === "POST").length;

  mock.clearLog();
  await tap.click();
  await expect.poll(writes).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  record("tap.requests.single", mine().length);

  // Par to a 7 on a par 3: four more quick taps for one intended score.
  mock.clearLog();
  for (let i = 0; i < 4; i += 1) await tap.click();
  await expect.poll(writes).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  record("tap.requests.fourQuickTaps", mine().length);
  record("tap.writes.fourQuickTaps", writes());
});

for (const [name, make, eventId, total] of [
  ["smallComplete", fixtures.smallComplete, "s-event", 864],
  ["mediumComplete", fixtures.mediumComplete, "m-event", 2304],
] as const) {
  test(`scores delivered: ${name}`, async ({ page, backend }) => {
    const { mock } = await open(page, backend, make(), eventId);
    const reads = mock.log.filter((r) => (r.target === "scores" && r.method === "GET") || r.target === "event_changes");
    record(`${name}.scores.stored`, total);
    record(`${name}.scores.delivered`, reads.reduce((sum, r) => sum + (r.returned ?? 0), 0));
    expect(reads[0]?.matched).toBe(total);
  });
}

test("offline behaviour", async ({ page, backend }) => {
  const { mock } = await open(page, backend, fixtures.small(), "s-event");
  await goTo(page, "Rounds");
  await page.locator("a.match").first().click();
  await page.getByRole("button", { name: "Hole 12" }).click();
  mock.offline = true;
  const players = ["Hunter", "Dave", "Mike", "Sully"];
  for (const p of players) await page.getByRole("button", { name: `Add a stroke for ${p}` }).click();
  await expect.poll(() => mock.dropped.filter((r) => r.startsWith("POST") && r.endsWith("/scores")).length).toBeGreaterThan(0);
  mock.offline = false;
  await refocus(page);
  await page.waitForTimeout(2500);
  const kept = mock.db.scores.filter((s) => s.round_id === "s-r2" && s.hole_number === 12).length;
  record("offline.scoresEntered", players.length);
  record("offline.scoresLostAfterReconnect", players.length - kept);
});

test.afterAll(() => {
  writeFileSync(join(OUT, "latest.json"), JSON.stringify(results, null, 2) + "\n");
  const basePath = join(OUT, "baseline.json");
  const base: Record<string, number | string> = existsSync(basePath) ? JSON.parse(readFileSync(basePath, "utf8")) : {};
  const rows = Object.entries(results).map(([k, v]) => `${k.padEnd(42)} ${String(base[k] ?? "-").padStart(10)} ${String(v).padStart(10)}`);
  console.log(`\n${"metric".padEnd(42)} ${"baseline".padStart(10)} ${"now".padStart(10)}\n${rows.join("\n")}\n`);
});
