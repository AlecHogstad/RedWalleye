# Architecture as it stands

Written for Phase 0 of the production-readiness work (2026-12-21) to record
what the code does today, including where it differs from the improvement
plan and from older notes. It describes; it does not propose.

## One build, two data layers, one set of tournament screens

The site is a single React + TypeScript + Vite app on GitHub Pages with hash
routing. `src/App.tsx` splits it by route:

| Routes | What | Data layer |
|---|---|---|
| `/welcome`, `/login`, `/signup`, `/app/*`, `/j/:code`, `/e/:eventId` | "Tournament Pass": accounts, events, invites, courses | `src/product/api.ts` on the product Supabase project (relational tables, row-level security) |
| everything else (`/`, `/rounds`, `/match/...`, `/draft`, settings) | the original Red Walleye trip | `src/store/store.tsx` + `src/sync/sync.ts` on a second Supabase project (one key/value table, `rw_kv`) |

The tournament screens themselves (`src/pages/*`: board, rounds, scorecard,
start round, matchups) exist once. For a product event,
`src/product/V1TournamentApp.tsx` loads the event's rows, maps them into the
same `TournamentState` shape the legacy store produces (`buildState`), and
renders those pages inside a nested router. The scoring engine
(`src/scoring/engine.ts`) is pure and shared by both.

So the duplication is in the data layer and its sync, not in the UI or the
golf rules.

## How each data layer behaves

| | Legacy trip (`sync.ts`) | Product events (`V1TournamentApp.tsx` + `api.ts`) |
|---|---|---|
| Reads | realtime subscription, plus a full re-fetch every 15 s and on reconnect | full re-fetch of 10 queries every 15 s and on window focus |
| Writes | applied to a local mirror, queued in `localStorage`, flushed on a timer and when signal returns | applied on screen, then one request; a failure is shown as an error and not retried |
| Survives reload offline | yes (tested) | no |
| Requests per score tap | not measured | 2 (`auth.getUser()` then the upsert) |
| Status indicator | live / offline from the sync state | always "Live" |
| Multi-step actions | single row writes | start round is three separate writes (enrol players, activate round, mark event active) |
| Score read size | whole table | all scores for the event in one unpaginated request |

## Who may do what (product database, from the migrations)

Read from `supabase/migrations`, not yet verified by tests:

- An event is visible to its organizer and its members.
- **Any member of an event** may enter scores for it and start or finish its
  rounds (`member_scorekeeping`). This is deliberate: one scorekeeper per
  group, and anyone can tap Start Round.
- A player may edit their own roster slot; the organizer may edit any.
- Games lock once the first round starts (`lock_games_after_tee_off`).
- A player's handicap locks once the first round starts; the organizer can
  still change it, and a slot with none can be filled once.

Already enforced on `scores`: hole number 1 to 18, one row per player and
hole, foreign keys with cascade. Not enforced: a range on strokes, writes to a
finished round, any history of changes.

## Offline and install

The app has a web manifest and icons, so it can be added to a home screen.
It does **not** start offline. `vite.config.ts` ships a `selfDestroying`
service worker whose only job is to unregister the earlier precaching worker
and clear its caches, after that worker served stale builds during testing.
A phone with no signal can keep using an app that is already open; it cannot
open it cold.

## Testing and delivery

- `npm test`: Vitest unit tests for the scoring engine, activity feed, draft
  order, roster and pairing logic, sync encoding and GPS maths.
- `npm run test:e2e`: Playwright journeys against the production build with a
  mocked backend (`e2e/`). `npm run perf:baseline`: the measurements in
  `docs/performance/baseline.md`.
- `.github/workflows/ci.yml` runs type checks, unit tests, the build and the
  journeys on every pull request.
- `.github/workflows/deploy.yml` builds, tests and publishes on every push to
  `main`. There is no staging site: a merge is a release.

## Where the improvement plan and the code disagree

1. **Permissions.** The plan's matrix reserves starting, finishing and
   reopening rounds for the organizer and limits players to their own scores.
   The database deliberately allows any member to do these.
2. **Integrity.** The plan lists hole-number checks, score uniqueness and
   foreign keys as work to do. They exist.
3. **Offline queue.** The plan designs one from nothing. The legacy layer has
   a working, unit-tested one to start from.
4. **Service worker.** The plan (and, until this change, `CLAUDE.md`) assumes
   the app shell is cached for offline start. It is not.
5. **Scale.** The plan's 144- and 500-player fixtures are far past the events
   this is used for. The fixtures here stop at 32 players, which is enough to
   cross the 1,000-row limit.
