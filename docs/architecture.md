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
| Reads | realtime subscription, plus a full re-fetch every 15 s and on reconnect | one request (`event_changes`, migration …001400) every 15 s, on window focus and when the browser comes back online: the small tables whole plus the scores changed since the last answer, with a full score read every five minutes. A database without the function gets the older 7-query read. Courses and tees are read on opening, then only when a round's course, tees or status changes or after five minutes |
| Score writes | applied to a local mirror, queued in `localStorage`, flushed on a timer and when signal returns | stored in `localStorage`, shown at once, sent after a 400 ms pause in one batched request; retried until confirmed (`scoreQueue.ts`) |
| Survives reload offline | yes (tested) | yes, from the last loaded copy plus the queue (tested) |
| Requests per score | not measured | 1, however many taps it took |
| Status indicator | live / offline from the sync state | Live / Saving / Offline / Not saved, with a note under the header when action or patience is needed |
| Multi-step actions | single row writes | start round is three separate writes (enrol players, activate round, mark event active) |
| Score read size | whole table | all scores for the event, read in pages of 1,000 keyed on `id` (`fetchAllByRound` in `api.ts`), so nothing is cut off at the API's row cap |

## Offline scoring on product events (Phase 2)

`src/product/scoreQueue.ts` is the single owner of unsent scores; it is plain
TypeScript with the network injected, and unit-tested.

- A score change is written to `localStorage` before anything else
  (`tp.queue.v1.<user>.<event>`), then laid over the server data for display
  (`overlay`). A refresh can therefore never remove a score that is waiting.
- One entry per player and hole: a newer change replaces an unsent older one.
  Sending waits 400 ms after the last tap and puts everything waiting into
  one request. No auth lookup is made per write.
- No signal or a server error: the entry stays and is retried after 1 s, 2 s,
  4 s, up to every 30 s, and at once on focus, on the browser's `online`
  event and on each poll.
- A refusal (not allowed, invalid): the entry is marked failed and shown with
  Try again and Discard. If a batch is refused, each entry is re-sent alone so
  one bad score does not hold back the rest.
- A confirmed score keeps being shown until a refresh that started after the
  confirmation arrives, so a slow, older refresh cannot flash the old value.
- The last event data loaded is kept in `localStorage` (`tp.snap.v1.<event>`,
  one event, tied to the user) and shown first on open, so the event opens
  with no signal. This only helps once the page itself has loaded: with no
  service worker cache, a cold start still needs a connection.
- Queues are per user: a second account on the same phone neither sees nor
  sends the first one's unsent scores.

Decisions and limits, stated plainly:

- **Storage is `localStorage`, not IndexedDB.** The queue is a few hundred
  bytes, the write is synchronous (it is on disk before the tap returns), and
  it matches the legacy queue. It adds no dependency.
- **Between two phones, the last write to reach the server wins.** The
  `scores` table has no server-managed revision (its `updated_at` is only set
  on insert), so a phone that was offline for an hour can overwrite a newer
  correction when it reconnects. Detecting that needs a migration and belongs
  with score history in Phase 1.
- **Only scores are queued.** Starting or finishing a round, pairings and side
  games still need signal at the moment they are done.
- **Not covered by tests:** a session whose token expires while the phone is
  offline, and iOS evicting site storage. Both need a real phone.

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
3. **Offline queue.** The plan designs one from nothing. The legacy layer had
   a working, unit-tested one; the product queue follows the same approach.
4. **Service worker.** The plan (and, until this change, `CLAUDE.md`) assumes
   the app shell is cached for offline start. It is not.
5. **Scale.** The plan's 144- and 500-player fixtures are far past the events
   this is used for. The fixtures here stop at 32 players, which is enough to
   cross the 1,000-row limit.
