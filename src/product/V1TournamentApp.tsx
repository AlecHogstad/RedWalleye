import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import {
  MemoryRouter,
  UNSAFE_LocationContext as LocationContext,
  UNSAFE_RouteContext as RouteContext,
  Link,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import type {
  Match,
  MatchSideGames,
  Player,
  Round as V1Round,
  TournamentState,
} from "../types";
import { StoreContext, type StoreValue } from "../store/store";
import { ConfirmProvider } from "../components/ConfirmDialog";
import {
  ScorePill,
  TournamentHeader,
  useRememberMatch,
  type MenuItem,
} from "../components/TournamentNav";
import { brandTeamColor } from "../theme/tokens";
import HomePage from "../pages/HomePage";
import RoundsPage from "../pages/RoundsPage";
import MatchPage from "../pages/MatchPage";
import StartRoundPage from "../pages/StartRoundPage";
import MatchupsPage from "../pages/MatchupsPage";
import TickerPage from "../pages/TickerPage";
import PlayerPage from "../pages/PlayerPage";
import { FORMAT_REGISTRY } from "../scoring/formats";
import type { Format, HouseRules } from "../types";
import {
  ensureSession,
  getEventById,
  listTeams,
  listEventPlayers,
  listEventRoundsAndRules,
  getEventChanges,
  listCourses,
  listTees,
  listRoundPlayers,
  listScores,
  startRound as apiStartRound,
  finishRound as apiFinishRound,
  reopenRound as apiReopenRound,
  setRoundCourse,
  updateRoundMatches,
  upsertScores,
  localUserId,
  isNetworkError,
  type RoundWithGame,
} from "./api";
import type {
  Course as ProductCourse,
  EventPlayer,
  EventRow,
  RoundMatch,
  RoundPlayer,
  Score,
  Team as ProductTeam,
  Tee,
} from "./types";
import { teeIdForName, teeNameForRound, toCourseDef } from "./courses";
import { ScoreQueue } from "./scoreQueue";
import { Page, Card, colors, displayStyle } from "./ui";

// ============================================================================
// Tournament Pass → v1 bridge. V1 IS the spec for the player experience: this
// module renders the ACTUAL v1 pages (HomePage, RoundsPage, MatchPage,
// TickerPage, …) unchanged, by assembling their TournamentState from product
// rows and mapping their store actions onto the product API. The v1 pages
// navigate with absolute paths (/match/:id …), so they run inside their own
// MemoryRouter, mounted at /e/:eventId; v1's own back pills handle
// navigation, exactly like the app.
// ============================================================================

const POLL_MS = 15_000;
/** How long this phone trusts its copy of the course list before re-reading it. */
const STATIC_MAX_AGE_MS = 5 * 60_000;
/** A refresh asks only for scores changed since the last one. Every so often
 *  it asks for all of them, which repairs anything a change-only read missed. */
const FULL_READ_EVERY_MS = 5 * 60_000;
/** Each change-only read reaches back this far past the last one, so a score
 *  that was being saved while the last read ran is not skipped. */
const SINCE_OVERLAP_MS = 10_000;

// The last event data this phone loaded, kept so the event still opens when
// there is no signal. One event at a time; tied to the signed-in user.
const SNAPSHOT_PREFIX = "tp.snap.v1.";
const QUEUE_PREFIX = "tp.queue.v1.";

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
function saveSnapshot(eventId: string, uid: string | null, data: ProductData) {
  const store = storage();
  if (!store) return;
  try {
    for (let i = store.length - 1; i >= 0; i -= 1) {
      const key = store.key(i);
      if (key?.startsWith(SNAPSHOT_PREFIX) && key !== SNAPSHOT_PREFIX + eventId) store.removeItem(key);
    }
    store.setItem(SNAPSHOT_PREFIX + eventId, JSON.stringify({ uid, data }));
  } catch {
    // Full or blocked storage: the event simply will not open offline.
  }
}
function readSnapshot(eventId: string, uid: string | null): ProductData | null {
  try {
    const raw = storage()?.getItem(SNAPSHOT_PREFIX + eventId);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { uid: string | null; data: ProductData };
    return saved.uid === uid && saved.data?.event?.id === eventId ? saved.data : null;
  } catch {
    return null;
  }
}

/** What the header and the note under it say about saving. */
interface SaveState {
  offline: boolean;
  pending: number;
  failed: number;
  storageOk: boolean;
  retry: () => void;
  discard: () => void;
}
const TEAM_COLORS = ["#de4f2c", "#1e4a2b"]; // A orange, B green (v1 seed)
/** matchId codec: product matches are (roundId, index) pairs. */
const matchId = (roundId: string, idx: number) => `${roundId}~${idx}`;
const parseMatchId = (id: string): { roundId: string; idx: number } => {
  const at = id.lastIndexOf("~");
  return { roundId: id.slice(0, at), idx: Number(id.slice(at + 1)) };
};

function seatsFor(format: string): number {
  const plugin = FORMAT_REGISTRY[format as Format];
  return plugin ? plugin.seatsPerSide : 2;
}

interface ProductData {
  event: EventRow;
  teams: ProductTeam[];
  players: EventPlayer[];
  rounds: RoundWithGame[];
  courses: ProductCourse[];
  tees: Tee[];
  roundPlayers: RoundPlayer[];
  scores: Score[];
  houseRules: HouseRules | null;
}

/** The whole mapping: product rows → the exact TournamentState v1 renders. */
function buildState(d: ProductData): TournamentState {
  const teamIdOf = new Map<string, "tA" | "tB">();
  d.teams.forEach((t, i) => teamIdOf.set(t.id, i === 0 ? "tA" : "tB"));

  const activePlayers = d.players.filter((p) => p.status === "active");
  const activeIds = new Set(activePlayers.map((p) => p.id));
  const players: Player[] = activePlayers.map((p) => ({
    id: p.id,
    name: p.name,
    handicap: p.handicap ?? 0,
    teamId: (p.team_id ? teamIdOf.get(p.team_id) : undefined) ?? "tA",
  }));

  // round_player → event_player (and back), per round, for score mapping.
  const rpToEp = new Map<string, string>();
  const epToRp = new Map<string, string>(); // `${roundId}:${epId}` → rpId
  for (const rp of d.roundPlayers) {
    if (rp.event_player_id) {
      rpToEp.set(rp.id, rp.event_player_id);
      epToRp.set(`${rp.round_id}:${rp.event_player_id}`, rp.id);
    }
  }

  // scores by round_player, then hole.
  const holesByRp = new Map<string, Record<number, number | undefined>>();
  for (const s of d.scores) {
    if (s.strokes == null) continue;
    const h = holesByRp.get(s.round_player_id) ?? {};
    h[s.hole_number] = s.strokes;
    holesByRp.set(s.round_player_id, h);
  }
  const holesOfEp = (roundId: string, epId: string | null) => {
    if (!epId) return {};
    const rpId = epToRp.get(`${roundId}:${epId}`);
    return rpId ? (holesByRp.get(rpId) ?? {}) : {};
  };

  const rounds: V1Round[] = [];
  const matches: Match[] = [];
  const sideGames: Record<string, MatchSideGames> = {};

  d.rounds.forEach(({ round, game }, i) => {
    const format = (game?.type ?? "fourball") as Format;
    rounds.push({
      id: round.id,
      name: `Round ${i + 1}`,
      format,
      status: round.status,
      courseId: round.course_id ?? undefined,
      teeName:
        round.status !== "pending" && round.course_id
          ? teeNameForRound(d.tees, round.course_id, round.tee_id)
          : undefined,
    });

    const seats = seatsFor(format);
    const stored = round.matches_json ?? [];
    const count =
      stored.length > 0
        ? stored.length
        : Math.max(
            1,
            Math.floor((d.event.expected_players ?? activePlayers.length) / (2 * seats)),
          );

    for (let mi = 0; mi < count; mi += 1) {
      const m: RoundMatch & { sideGames?: MatchSideGames } = stored[mi] ?? {
        sideA: [],
        sideB: [],
      };
      // Seats can still name a player who was withdrawn or removed since the
      // pairing was set; v1 only knows active players, so they drop out here.
      const seatedA = (m.sideA ?? []).filter(Boolean) as string[];
      const seatedB = (m.sideB ?? []).filter(Boolean) as string[];
      const aIds = seatedA.filter((pid) => activeIds.has(pid));
      const bIds = seatedB.filter((pid) => activeIds.has(pid));
      const id = matchId(round.id, mi);

      const scores: Match["scores"] = {};
      if (format === "scramble") {
        // v1 enters the team ball under a synthetic key; the product stores it
        // on the side's first player (the "carrier").
        // The carrier is the first SEATED player (withdrawn or not), matching
        // where setScore writes, so a withdrawal never orphans the team ball.
        if (seatedA[0]) scores["team:tA"] = holesOfEp(round.id, seatedA[0]);
        if (seatedB[0]) scores["team:tB"] = holesOfEp(round.id, seatedB[0]);
      } else {
        for (const pid of [...aIds, ...bIds]) scores[pid] = holesOfEp(round.id, pid);
      }

      matches.push({
        id,
        roundId: round.id,
        format,
        sideA: { teamId: "tA", playerIds: aIds },
        sideB: { teamId: "tB", playerIds: bIds },
        scores,
      });
      if (m.sideGames) sideGames[id] = m.sideGames;
    }
  });

  return {
    version: 1,
    courses: d.courses.map((c) => toCourseDef(c, d.tees)),
    // Always exactly two teams — v1 assumes tA/tB exist. Fall back to defaults
    // if the event's team rows haven't been seeded yet.
    teams: [0, 1].map((i) => ({
      id: i === 0 ? "tA" : "tB",
      name: d.teams[i]?.name ?? (i === 0 ? "Team A" : "Team B"),
      color: brandTeamColor(d.teams[i]?.color ?? TEAM_COLORS[i]),
    })),
    players,
    rounds,
    matches,
    sideGames,
    houseRules: d.houseRules ?? undefined,
    activity: [], // mulligans arrive with the feature toggle; derived feed works
  };
}

// --- The v1 shell (App.tsx's chrome), inside the MemoryRouter ---------------

function themeFor(pathname: string): string {
  if (pathname.startsWith("/match/")) return "theme-blue";
  return "theme-green";
}

const MENU: MenuItem[] = [
  { label: "Board", to: "/" },
  { label: "Rounds", to: "/rounds" },
  { label: "Feed", to: "/ticker" },
];

function V1Shell({ event, isOrganizer, save }: { event: EventRow; isOrganizer: boolean; save: SaveState }) {
  const { pathname } = useLocation();
  useRememberMatch();
  const back = pathname.startsWith("/player/")
    ? { to: "/", label: "← Board" }
    : pathname.startsWith("/match") ||
        pathname.startsWith("/start") ||
        pathname.startsWith("/matchups")
      ? { to: "/rounds", label: "← Rounds" }
      : null;
  const browse = back == null;

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className={`app ${themeFor(pathname)} ${browse ? "" : "no-tabs"}`}>
      {/* Header and save note pin to the top together, so the note stays
          in view while the golfer is scrolled down a scorecard. */}
      <div className="topbar-stack">
        <TournamentHeader
          title={event.name}
          back={
            back && (
              <Link className="topbar-back" to={back.to}>
                {back.label}
              </Link>
            )
          }
          status={
            <span className={`sync ${save.offline ? "offline" : "online"}`}>
              {save.failed > 0 ? "Not saved" : save.offline ? "Offline" : save.pending > 0 ? "Saving" : "Live"}
            </span>
          }
          items={MENU}
          secondary={
            isOrganizer
              ? [{ label: "Event setup and invite", href: `#/app/event/${event.id}` }]
              : [{ label: "Tournament Pass home", href: "#/welcome" }]
          }
        />

        <SaveNote save={save} />
      </div>

      <main>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/rounds" element={<RoundsPage />} />
          <Route path="/start/:roundId" element={<StartRoundPage />} />
          <Route path="/matchups/:roundId" element={<MatchupsPage />} />
          <Route path="/match/:matchId" element={<MatchPage />} />
          <Route path="/ticker" element={<TickerPage />} />
          <Route path="/player/:playerId" element={<PlayerPage />} />
        </Routes>
      </main>

      {browse && <ScorePill />}
    </div>
  );
}

/** One quiet line under the header, shown only when the golfer needs to know
 *  something about saving: no signal, a refused score, or blocked storage. */
function SaveNote({ save }: { save: SaveState }) {
  const n = (count: number) => `${count} ${count === 1 ? "score" : "scores"}`;
  if (save.failed > 0) {
    return (
      <div className="save-note warn" role="alert">
        <span>{n(save.failed)} could not be saved.</span>
        <button type="button" onClick={save.retry}>Try again</button>
        <button type="button" onClick={save.discard}>Discard</button>
      </div>
    );
  }
  if (!save.storageOk) {
    return (
      <div className="save-note warn" role="alert">
        <span>This phone is not letting the app keep scores. Leave it open until the header says Live.</span>
      </div>
    );
  }
  if (save.offline) {
    return (
      <div className="save-note" role="status">
        <span>
          {save.pending > 0
            ? `No signal. ${n(save.pending)} saved on this phone, sent when it returns.`
            : "No signal. Scores you enter are saved on this phone and sent when it returns."}
        </span>
      </div>
    );
  }
  return null;
}

/** A blank route context — what a top-level router starts from. */
const ROOT_ROUTE_CONTEXT = { outlet: null, matches: [], isDataRoute: false };

// --- The provider: product data in, StoreValue out ---------------------------

export default function V1TournamentApp() {
  const { eventId = "" } = useParams<{ eventId: string }>();
  const [data, setData] = useState<ProductData | null>(null);
  const [uid, setUid] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reachable, setReachable] = useState(true);
  const [browserOnline, setBrowserOnline] = useState(() => navigator.onLine !== false);
  const [queue, setQueue] = useState<ScoreQueue | null>(null);
  const [queueTick, setQueueTick] = useState(0);

  const dataRef = useRef<ProductData | null>(null);
  dataRef.current = data;
  const uidRef = useRef<string | null>(null);
  uidRef.current = uid;
  const queueRef = useRef<ScoreQueue | null>(null);
  /** Scores held between refreshes, the server time to ask from next, and
   *  when every score was last read. Null until the first read lands. */
  const feedRef = useRef<{ scores: Map<string, Score>; since: string; fullAt: number } | null>(null);
  /** False once the database has said it lacks `event_changes`. */
  const feedSupported = useRef(true);
  const loadSeq = useRef(0);
  const appliedSeq = useRef(0);
  const staticRef = useRef<{ courses: ProductCourse[]; tees: Tee[]; at: number; signature: string } | null>(null);
  queueRef.current = queue;

  /** Courses and tees do not change while people play, and they are the same
   *  for every event, so they are read on opening and again only when a
   *  round's course, tees or status changes, or after STATIC_MAX_AGE_MS. */
  const loadStatic = useCallback(async (rounds: RoundWithGame[]) => {
    const signature = rounds
      .map(({ round: r }) => `${r.id}:${r.course_id}:${r.tee_id ?? ""}:${r.status}`)
      .join("|");
    const held = staticRef.current;
    if (!held || held.signature !== signature || Date.now() - held.at > STATIC_MAX_AGE_MS) {
      const [courses, tees] = await Promise.all([listCourses(), listTees()]);
      staticRef.current = { courses, tees, at: Date.now(), signature };
    }
    return staticRef.current!;
  }, []);

  /** One request: the small tables whole and only the scores that changed.
   *  Returns false when the database cannot do it, so the caller reads the
   *  tables instead. */
  const loadChanges = useCallback(async (): Promise<boolean> => {
    const startedAt = Date.now();
    const seq = ++loadSeq.current;
    const held = feedRef.current;
    const full = !held || startedAt - held.fullAt > FULL_READ_EVERY_MS;
    const res = await getEventChanges(eventId, full ? null : held.since);
    if (res.status === "unsupported") return false;
    if (res.status === "denied") {
      setDenied(true);
      return true;
    }
    const c = res.changes;
    const { courses, tees } = await loadStatic(c.rounds);
    // A slower, older answer must not undo a newer one.
    if (seq < appliedSeq.current) return true;
    appliedSeq.current = seq;

    const scores = full ? new Map<string, Score>() : new Map(feedRef.current?.scores ?? held.scores);
    for (const s of c.scores) scores.set(s.id, s);
    // A score goes when its round enrolment does (a round deleted or
    // re-drawn); nothing else removes one.
    const enrolled = new Set(c.roundPlayers.map((rp) => rp.id));
    for (const [id, s] of scores) if (!enrolled.has(s.round_player_id)) scores.delete(id);
    feedRef.current = {
      scores,
      since: new Date(new Date(c.serverTime).getTime() - SINCE_OVERLAP_MS).toISOString(),
      fullAt: full ? startedAt : held.fullAt,
    };

    const next = {
      event: c.event,
      teams: c.teams,
      players: c.players,
      rounds: c.rounds,
      courses,
      tees,
      roundPlayers: c.roundPlayers,
      scores: [...scores.values()],
      houseRules: c.houseRules,
    };
    setData(next);
    setReachable(true);
    queueRef.current?.refreshed(startedAt);
    saveSnapshot(eventId, uidRef.current, next);
    return true;
  }, [eventId, loadStatic]);

  const load = useCallback(async () => {
    if (feedSupported.current) {
      if (await loadChanges()) return;
      feedSupported.current = false;
    }
    // The database has no `event_changes` yet: read the tables.
    const startedAt = Date.now();
    const ev = await getEventById(eventId);
    if (!ev) {
      setDenied(true);
      return;
    }
    const [teams, players, { rounds, houseRules }] = await Promise.all([
      listTeams(eventId),
      listEventPlayers(eventId),
      listEventRoundsAndRules(eventId),
    ]);
    const roundIds = rounds.map((r) => r.round.id);
    const [{ courses, tees }, roundPlayers, scores] = await Promise.all([
      loadStatic(rounds),
      listRoundPlayers(roundIds),
      listScores(roundIds),
    ]);
    const next = { event: ev, teams, players, rounds, courses, tees, roundPlayers, scores, houseRules };
    setData(next);
    setReachable(true);
    queueRef.current?.refreshed(startedAt);
    saveSnapshot(eventId, uidRef.current, next);
  }, [eventId, loadChanges, loadStatic]);

  /** Refresh from the server. With no signal, fall back to what this phone
   *  last loaded and say so; anything else is a real error. */
  const refresh = useCallback(async () => {
    try {
      await load();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!isNetworkError(message) && navigator.onLine !== false) throw err;
      setReachable(false);
      if (!dataRef.current) {
        const saved = readSnapshot(eventId, uidRef.current);
        if (!saved) throw err;
        setData(saved);
      }
    }
  }, [eventId, load]);

  useEffect(() => {
    let active = true;
    (async () => {
      // The session lives on the phone, so this works with no signal. Only a
      // phone that has never joined needs the network here.
      await ensureSession();
      const me = await localUserId();
      if (!active) return;
      uidRef.current = me;
      setUid(me);
      // Show what this phone last loaded straight away, then refresh. With no
      // signal the refresh can take several seconds to give up.
      if (!dataRef.current) {
        const saved = readSnapshot(eventId, me);
        if (saved) {
          dataRef.current = saved;
          setData(saved);
        }
      }
      await refresh();
    })().catch((err) => active && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      active = false;
    };
  }, [eventId, refresh]);

  // The score queue for this user and event. Changes made here are stored on
  // the phone first and sent afterwards; see scoreQueue.ts.
  useEffect(() => {
    if (!uid || !eventId) return;
    const q = new ScoreQueue({
      storage: storage(),
      storageKey: `${QUEUE_PREFIX}${uid}.${eventId}`,
      send: (ops) => upsertScores(ops, uid),
      onChange: () => setQueueTick((n) => n + 1),
    });
    queueRef.current = q;
    setQueue(q);
    return () => {
      q.dispose();
      setQueue(null);
    };
  }, [uid, eventId]);

  useEffect(() => {
    const tick = () => {
      queueRef.current?.flushNow();
      void refresh().catch(() => {});
    };
    const t = window.setInterval(tick, POLL_MS);
    const onHide = () => {
      if (document.visibilityState === "hidden") queueRef.current?.flushNow();
    };
    const onOnline = () => {
      setBrowserOnline(true);
      tick();
    };
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener("focus", tick);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.clearInterval(t);
      window.removeEventListener("focus", tick);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [refresh]);

  // What the screens render: server data with this phone's unsent scores laid
  // over it, so a refresh can never wipe a score that is still waiting.
  const offline = !browserOnline || !reachable || Boolean(queue?.unreachable);
  const state = useMemo(
    () => (data ? buildState(queue ? { ...data, scores: queue.overlay(data.scores) } : data) : null),
    // queueTick changes whenever the queue's contents do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, queue, queueTick],
  );

  // ---- store actions, mapped to the product API ----------------------------

  const warn = (what: string) => () =>
    console.warn(`[tournament-pass] ${what} is managed on the organizer dashboard.`);

  const setScore = useCallback(
    (mid: string, scoreKey: string, hole: number, value: number | null) => {
      const d = dataRef.current;
      if (!d) return;
      const { roundId, idx } = parseMatchId(mid);
      const rw = d.rounds.find((r) => r.round.id === roundId);
      if (!rw) return;
      const stored = rw.round.matches_json?.[idx];
      let epId: string | null | undefined;
      if (scoreKey.startsWith("team:")) {
        const side = scoreKey === "team:tA" ? stored?.sideA : stored?.sideB;
        epId = (side ?? []).find(Boolean);
      } else {
        epId = scoreKey;
      }
      if (!epId) return;
      const rp = d.roundPlayers.find(
        (r) => r.round_id === roundId && r.event_player_id === epId,
      );
      if (!rp) {
        console.warn("[tournament-pass] no enrollment for player in round (round not started?)");
        return;
      }
      // Stored on the phone and shown at once; sent after a short pause.
      queueRef.current?.enqueue({ roundId, roundPlayerId: rp.id, hole, strokes: value });
    },
    [],
  );

  const writeMatches = useCallback(
    async (roundId: string, next: (RoundMatch & { sideGames?: MatchSideGames })[]) => {
      setData((prev) =>
        prev
          ? {
              ...prev,
              rounds: prev.rounds.map((r) =>
                r.round.id === roundId
                  ? { ...r, round: { ...r.round, matches_json: next } }
                  : r,
              ),
            }
          : prev,
      );
      try {
        await updateRoundMatches(roundId, next);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        void load().catch(() => {});
      }
    },
    [load],
  );

  const store = useMemo<StoreValue | null>(() => {
    if (!state || !data) return null;
    const allPending = data.rounds.every(({ round }) => round.status === "pending");
    return {
      state,
      syncStatus: offline ? "offline" : "online",
      setScore,
      updatePlayer: warn("player editing"),
      updateHole: warn("hole editing"),
      startRound: (roundId, courseId, teeName) => {
        void (async () => {
          await setRoundCourse(roundId, courseId, teeIdForName(data.tees, courseId, teeName));
          await apiStartRound(roundId, data.event.id);
          await load();
        })().catch((err) => setError(err instanceof Error ? err.message : String(err)));
      },
      finishRound: (roundId) => {
        void apiFinishRound(roundId)
          .then(load)
          .catch((err) => setError(err instanceof Error ? err.message : String(err)));
      },
      reopenRound: (roundId) => {
        void apiReopenRound(roundId)
          .then(load)
          .catch((err) => setError(err instanceof Error ? err.message : String(err)));
      },
      resetAll: warn("reset"),
      resyncDevice: () => void load(),
      rostersEditable: allPending,
      updateTeam: warn("team editing"),
      addPlayer: warn("roster editing"),
      removePlayer: warn("roster editing"),
      setTeamRoster: warn("roster editing"),
      setMatchup: (mid, sideAIds, sideBIds) => {
        const d = dataRef.current;
        if (!d) return;
        const { roundId, idx } = parseMatchId(mid);
        const rw = d.rounds.find((r) => r.round.id === roundId);
        if (!rw) return;
        const format = (rw.game?.type ?? "fourball") as Format;
        const seats = seatsFor(format);
        const base: (RoundMatch & { sideGames?: MatchSideGames })[] =
          rw.round.matches_json && rw.round.matches_json.length > 0
            ? rw.round.matches_json.map((m) => ({ ...m }))
            : state.matches
                .filter((m) => m.roundId === roundId)
                .map(() => ({ sideA: [], sideB: [] }));
        const pad = (ids: string[]) =>
          Array.from({ length: seats }, (_, i) => ids[i] ?? null);
        base[idx] = { ...base[idx], sideA: pad(sideAIds), sideB: pad(sideBIds) };
        void writeMatches(roundId, base);
      },
      startDraft: warn("the draft"),
      draftPick: warn("the draft"),
      undoLastPick: warn("the draft"),
      resetDraft: warn("the draft"),
      updateSideGames: (mid, patch) => {
        const d = dataRef.current;
        if (!d) return;
        const { roundId, idx } = parseMatchId(mid);
        const rw = d.rounds.find((r) => r.round.id === roundId);
        if (!rw) return;
        const base: (RoundMatch & { sideGames?: MatchSideGames })[] = (
          rw.round.matches_json ?? []
        ).map((m) => ({ ...m }));
        if (!base[idx]) return;
        base[idx] = {
          ...base[idx],
          sideGames: { ...(base[idx].sideGames ?? {}), ...patch },
        };
        void writeMatches(roundId, base);
      },
      // Read-only here: house rules are edited on the organizer dashboard.
      houseRulesEditable: false,
      setFormatRules: warn("house rules"),
      setSideGameRules: warn("house rules"),
      resetHouseRules: warn("house rules"),
      addMulligan: () => {
        warn("mulligans (enable them in event settings — coming soon)")();
        return "";
      },
      removeMulligan: warn("mulligans"),
      attachMulliganPhoto: async () => warn("mulligan photos")(),
    };
  }, [state, data, setScore, writeMatches, load, offline]);

  // ---- render ---------------------------------------------------------------

  if (error && !data) {
    return (
      <Page center>
        <Card>
          <h1 style={{ ...displayStyle, fontSize: 20, margin: "0 0 8px" }}>Something went wrong</h1>
          <p style={{ color: colors.danger, fontSize: 14, lineHeight: 1.6 }}>{error}</p>
        </Card>
      </Page>
    );
  }
  if (denied) {
    return (
      <Page center>
        <Card>
          <h1 style={{ ...displayStyle, fontSize: 20, margin: "0 0 8px" }}>No access to this event</h1>
          <p style={{ color: colors.muted, fontSize: 14, lineHeight: 1.6 }}>
            You're not on this event's roster on this device. Open the invite link the
            organizer shared to join (or rejoin with your PIN).
          </p>
        </Card>
      </Page>
    );
  }
  if (!store || !data) {
    return (
      <Page center>
        <p style={{ color: colors.muted, textAlign: "center" }}>Loading…</p>
      </Page>
    );
  }

  const isOrganizer = uid != null && uid === data.event.organizer_id;

  return (
    <StoreContext.Provider value={store}>
      <ConfirmProvider>
        {/* The app's HashRouter is already above us, and React Router refuses a
            router inside a router. Clearing the location context lets this
            MemoryRouter stand alone; clearing the route context stops its
            <Routes> from matching relative to the outer "/e/:eventId" route.
            Together, v1's absolute paths ("/rounds", "/match/…") resolve
            inside the event instead of the outer app. */}
        <LocationContext.Provider value={null as never}>
          <RouteContext.Provider value={ROOT_ROUTE_CONTEXT}>
            <MemoryRouter>
              <V1Shell
                event={data.event}
                isOrganizer={isOrganizer}
                save={{
                  offline,
                  pending: queue?.count("pending") ?? 0,
                  failed: queue?.count("failed") ?? 0,
                  storageOk: queue?.storageOk ?? true,
                  retry: () => queue?.retryFailed(),
                  discard: () => queue?.discardFailed(),
                }}
              />
            </MemoryRouter>
          </RouteContext.Provider>
        </LocationContext.Provider>
      </ConfirmProvider>
    </StoreContext.Provider>
  );
}
