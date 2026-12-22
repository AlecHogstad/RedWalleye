# Performance and reliability baseline

Phase 0 of the production-readiness work. Measured on 2026-12-21 at commit
`c46e987` (main, after the redesign merge). Nothing in the app changed in this
phase: it adds tests, fixtures and this record.

Rerun any time with:

```bash
npm run perf:baseline   # writes docs/performance/latest.json, prints it beside baseline.json
npm run test:e2e        # the journey tests
```

`baseline.json` is the committed record of the numbers below. After a phase
lands, run `perf:baseline` and compare `latest.json` against it.

## How it is measured

The real production build is served locally and driven in a mobile-sized
Chromium. The backend is a mock at the network layer
(`e2e/support/mockSupabase.ts`) fed by generated tournaments
(`e2e/support/fixtures.ts`). No measurement touches a real database.

What that makes trustworthy, and what it does not:

- **Request counts and payload sizes are exact** and comparable run to run.
  Sizes are uncompressed JSON; over the wire the real API compresses them.
- **Times are local-machine numbers** (suffix `.local`). They have no network
  latency in them. Use them only to compare one run with another on the same
  machine.
- **The mock applies no access rules**, so nothing here is evidence about who
  can read or write what. That is Phase 1, against a test database.

## Fixtures

| Fixture | Players | Rounds | Score rows | State |
|---|---|---|---|---|
| `small` | 16 (+1 withdrawn) | 3 | 374 | one final, one in play with partial cards, a scramble pending |
| `smallNotStarted` | 16 (+1 withdrawn) | 3 | 0 | nothing started |
| `smallComplete` | 16 (+1 withdrawn) | 3 | 864 | all final |
| `medium` | 32 (+1 withdrawn) | 4 | 1,350 across both events | two final, one in play, a scramble pending; plus a second organizer's event |
| `mediumComplete` | 32 (+1 withdrawn) | 4 | 2,304 | all final |

Each includes two teams, mixed handicaps, one deliberately tied match, and a
half-posted hole in the round in play. They are deterministic: the same call
builds the same data.

## Results: product events (`/e/:eventId`)

### Reads

| Metric | 16 players | 32 players |
|---|---|---|
| Requests to open an event | 11 | 11 |
| Payload to open an event | 79 kB | 203 kB |
| Requests per refresh | 10 | 10 |
| Payload per refresh | 79 kB | 203 kB |
| Of which course and tee library | 3 kB | 3 kB |

A refresh re-reads everything, every 15 seconds, on every phone, changed or
not. Measured idle for one minute on the 16-player event: **40 requests and
315 kB per phone per minute.**

Projected (arithmetic, not a measurement) over a 4.5-hour round:

- one phone: 10,800 requests
- 16 phones: 172,800 requests and about 1.4 GB of uncompressed JSON

The course and tee library is a small share of the payload here because the
mock holds two courses. It grows with the shared library, not with the event.

### Writes

| Metric | Value |
|---|---|
| Requests per score tap | 2 (an auth lookup, then the write) |
| Four quick taps to reach one intended score | 8 requests, 4 writes |

### Completeness

| Event | Score rows stored | Rows the app received |
|---|---|---|
| 16 players, 3 rounds, complete | 864 | 864 |
| 32 players, 4 rounds, complete | 2,304 | **1,000** |

Scores are read in one unpaginated request and the API returns at most 1,000
rows by default. Past that the later rounds silently show as unscored. (The
mock reproduces the default cap; the project's actual setting was not read.)

### Offline

| Scenario | Result |
|---|---|
| Enter 4 scores with no signal, then regain signal | **4 of 4 lost** |
| Reload with no signal | event does not open |
| Header status with no signal | still reads "Live" |

A score is shown on screen, then written once with no retry and nothing kept
on the phone. When the write fails, the next refresh replaces the screen with
the server's copy.

### Local timings (relative use only)

| Metric | 16 players | 32 players |
|---|---|---|
| Open event to board visible | 276 ms | 197 ms |
| Open a scorecard | 84 ms | 60 ms |
| Script time per refresh | 2.6 ms | 4.4 ms |

Client-side work per refresh is small at these sizes. The cost of polling is
network and battery, not computation.

## Results: bundle

| Metric | Value |
|---|---|
| JavaScript | 1 file, 643 kB (186 kB gzipped) |
| CSS | 8.8 kB gzipped |
| Font files shipped | 78 files, 1.27 MB in total |

Everything is in one script: organizer screens, course editor, draft, GPS and
both data layers load for every golfer. A browser downloads only the font
files a page uses, so 1.27 MB is what is deployed, not what a phone fetches.
`src/main.tsx` still imports the pre-redesign display fonts (Alfa Slab One,
Fraunces); `FinalStamp.tsx` is the one place that still names them.

## Results: legacy trip app

Covered by one test (`e2e/legacy.spec.ts`), run with every Supabase host
unreachable: start a round, enter a score, reload, and the score is still
there. The legacy write queue does what the product path lacks. Its request
volume was not measured, because that needs its live project; from the code
(`src/sync/sync.ts`) it holds a realtime subscription and also re-fetches the
whole table every 15 seconds.

## Not measured, and why

- **Database query times and plans:** need a real database. Planned with the
  Phase 1 test project.
- **Time from tap to confirmed write:** meaningless against a local mock.
- **Real-phone load times (LCP, INP):** need a device or a throttled profile;
  to be recorded when Phase 5 starts so the before and after share a method.
- **React render counts:** script time per refresh is already a few
  milliseconds, so this was not worth instrumenting yet.

## Known defects pinned by tests

`e2e/known-defects.spec.ts` states the wanted behaviour for a finding and
marks it as expected to fail. The suite goes red when one starts passing,
which is the cue to remove the mark.

| Test | Status |
|---|---|
| Score entered offline is still there once signal returns | fixed in Phase 2, now in `e2e/offline.spec.ts` |
| Score entered offline survives closing and reopening the app | fixed in Phase 2, now in `e2e/offline.spec.ts` |
| Status badge reflects a lost connection | fixed in Phase 2, now in `e2e/offline.spec.ts` |
| Every score loads past 1,000 rows | fixed in Phase 3, now in `e2e/loading.spec.ts` |

## Progress against the targets

`baseline.json` stays as the Phase 0 record. Each phase adds a column here
from its own `npm run perf:baseline` run.

| Metric | Baseline | After Phase 2 | After Phase 3 | After Phase 4 | Target |
|---|---|---|---|---|---|
| Idle requests per phone per minute | 40 | 40 | 28 | 4 | 4 or fewer |
| Requests to open an event (16 players) | 11 | 11 | 9 | 3 | |
| Requests per refresh (16 players) | 10 | 10 | 7 | 1 | |
| Idle payload per phone per minute | 315 kB | 315 kB | 302.5 kB | 35.6 kB | |
| Requests per score tap | 2 | 1 | 1 | 1 | 1 |
| Writes for four quick taps | 4 | 1 | 1 | 1 | 1 |
| Scores lost in the offline scenario | 4 of 4 | 0 of 4 | 0 of 4 | 0 of 4 | 0 |
| Scores delivered, 2,304-row event | 1,000 | 1,000 | 2,304 | 2,304 | 2,304 |
| JavaScript bundle, gzipped | 186.1 kB | 188.5 kB | 188.9 kB | 189.5 kB | smaller initial load |

Phase 3 notes. The 32-player fixture holds 1,350 scores, so its payload
rose from 202.7 kB to 249.7 kB per load: the baseline figure was missing 350
rows. Reading past 1,000 rows costs one extra request per 1,000 scores (8 per
refresh for that fixture, against 7). The payload per refresh barely moved
because scores are most of it and every refresh still reads all of them;
that is Phase 4's job.

Phase 4 notes. The numbers in its column need migration
`20261222001400_score_changes_feed.sql` on the database. Without it the app
reads the tables and the Phase 3 column applies. A refresh is one request
carrying the small tables whole and only the scores changed since the last
one (8.9 kB for 16 players, 20.5 kB for 32, against 75.6 kB and 246.6 kB).
Every five minutes a refresh reads all scores again as a repair pass.
