// Repeatable tournament data for the browser tests and the performance
// baseline. Everything here is generated in memory and served by the mock
// backend in mockSupabase.ts: no test ever talks to a real database.
//
// Sizes follow the events this app is used for (a 16-player trip, a 32-player
// trip). The 32-player "complete" fixture holds 2,304 score rows, which is
// past the 1,000 rows a single API response returns by default.

export const ORGANIZER_ID = "00000000-0000-4000-8000-000000000001";
export const ORGANIZER_EMAIL = "organizer@example.com";

type Row = Record<string, unknown>;
export interface MockDb {
  events: Row[];
  teams: Row[];
  event_players: Row[];
  rounds: Row[];
  games: Row[];
  round_players: Row[];
  scores: Row[];
  courses: Row[];
  tees: Row[];
  [table: string]: Row[];
}

export type RoundPlan = { format: "fourball" | "scramble"; status: "pending" | "active" | "final" };

export interface TournamentSpec {
  /** Prefix for every id, so several tournaments can share one database. */
  key: string;
  name: string;
  joinCode: string;
  players: number; // multiple of 8
  rounds: RoundPlan[];
  /** Organizer's user id (defaults to the signed-in test organizer). */
  organizerId?: string;
  /** Holes already scored in each active round's matches. */
  activeThru?: number;
  seed?: number;
}

/** Hayward Golf Club's real card: par, yards, handicap rank. */
const CARD: [number, number, number][] = [
  [4, 382, 7], [4, 336, 15], [3, 176, 17], [5, 512, 13], [4, 377, 9], [4, 441, 1],
  [4, 414, 3], [3, 186, 11], [5, 533, 5], [4, 451, 2], [4, 395, 10], [3, 209, 12],
  [5, 494, 14], [3, 195, 16], [5, 511, 8], [4, 285, 18], [4, 395, 6], [4, 386, 4],
];
const HOLES = CARD.map(([par, yards, si], i) => ({ hole: i + 1, par, si, yards }));
const FIRST = ["Hunter", "Mike", "Dave", "Sully", "Brett", "Kyle", "Nate", "Tom", "Andy", "Chris", "Erik", "Gus", "Ivan", "Jake", "Lars", "Owen"];

function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function emptyDb(): MockDb {
  return {
    events: [], teams: [], event_players: [], rounds: [], games: [], round_players: [], scores: [],
    courses: [
      { id: "course-hayward", name: "Hayward Golf Club", location: "Hayward, WI", created_by: ORGANIZER_ID, created_at: "2026-01-01T00:00:00Z" },
      { id: "course-bigfish", name: "Big Fish Golf Club", location: "Hayward, WI", created_by: ORGANIZER_ID, created_at: "2026-01-01T00:00:01Z" },
    ],
    tees: [
      { id: "tee-hayward-white", course_id: "course-hayward", name: "White", yardage: 6071, rating: 69.2, slope: 121, par: 72, hole_data: HOLES, created_by: ORGANIZER_ID, created_at: "2026-01-01T00:00:00Z" },
      { id: "tee-hayward-blue", course_id: "course-hayward", name: "Blue", yardage: 6518, rating: 71.3, slope: 125, par: 72, hole_data: HOLES, created_by: ORGANIZER_ID, created_at: "2026-01-01T00:00:01Z" },
      { id: "tee-bigfish-white", course_id: "course-bigfish", name: "White", yardage: 6190, rating: 70.1, slope: 128, par: 72, hole_data: HOLES, created_by: ORGANIZER_ID, created_at: "2026-01-01T00:00:02Z" },
    ],
  };
}

/** Add one tournament to a database. Returns the ids tests most often need. */
export function addTournament(db: MockDb, spec: TournamentSpec) {
  if (spec.players % 8 !== 0) throw new Error("players must be a multiple of 8");
  const rand = prng(spec.seed ?? 1);
  const k = spec.key;
  const eventId = `${k}-event`;
  const anyStarted = spec.rounds.some((r) => r.status !== "pending");
  const allFinal = spec.rounds.every((r) => r.status === "final");
  db.events.push({
    id: eventId, organizer_id: spec.organizerId ?? ORGANIZER_ID, name: spec.name, starts_on: null, ends_on: null,
    status: allFinal ? "final" : anyStarted ? "active" : "draft", payment_status: "unpaid",
    join_code: spec.joinCode, expected_players: spec.players, created_at: "2026-06-01T00:00:00Z",
  });
  const teamIds = [`${k}-team-a`, `${k}-team-b`];
  db.teams.push(
    { id: teamIds[0], event_id: eventId, name: "Team Musky", color: null, ordinal: 0, created_at: "2026-06-01T00:00:00Z" },
    { id: teamIds[1], event_id: eventId, name: "Team Pike", color: null, ordinal: 1, created_at: "2026-06-01T00:00:01Z" },
  );

  // Players alternate teams. The first four share a handicap so their match
  // can be tied on purpose; the rest are spread from scratch to 30.
  const playerIds: string[] = [];
  for (let i = 0; i < spec.players; i += 1) {
    const id = `${k}-p${String(i + 1).padStart(3, "0")}`;
    playerIds.push(id);
    const lap = Math.floor(i / FIRST.length);
    db.event_players.push({
      id, event_id: eventId, name: lap ? `${FIRST[i % FIRST.length]} ${lap + 1}` : FIRST[i],
      handicap: i < 4 ? 10 : Math.round(rand() * 300) / 10, team_id: teamIds[i % 2],
      claimed_by: null, status: "active", created_at: `2026-06-01T00:01:${String(i % 60).padStart(2, "0")}.${String(i).padStart(3, "0")}Z`,
    });
  }
  // One golfer who dropped out after signing up.
  db.event_players.push({
    id: `${k}-p-withdrawn`, event_id: eventId, name: "Walt", handicap: 22, team_id: teamIds[0],
    claimed_by: null, status: "withdrawn", created_at: "2026-06-01T00:09:00Z",
  });
  const sideA = playerIds.filter((_, i) => i % 2 === 0);
  const sideB = playerIds.filter((_, i) => i % 2 === 1);

  const roundIds: string[] = [];
  spec.rounds.forEach((plan, ri) => {
    const roundId = `${k}-r${ri + 1}`;
    roundIds.push(roundId);
    const seats = plan.format === "scramble" ? 4 : 2;
    const matches = [];
    for (let m = 0; m * seats < sideA.length; m += 1) {
      matches.push({ sideA: sideA.slice(m * seats, (m + 1) * seats), sideB: sideB.slice(m * seats, (m + 1) * seats) });
    }
    const started = plan.status !== "pending";
    db.rounds.push({
      id: roundId, event_id: eventId, course_id: "course-hayward", tee_id: started ? "tee-hayward-white" : null,
      round_date: null, status: plan.status, matches_json: matches, created_by: spec.organizerId ?? ORGANIZER_ID,
      created_at: `2026-06-02T00:00:0${ri}Z`,
    });
    db.games.push({ id: `${k}-g${ri + 1}`, event_id: eventId, round_id: roundId, type: plan.format, config_json: {}, created_at: `2026-06-02T00:00:0${ri}Z` });
    if (!started) return;

    const rpId = (pid: string) => `${roundId}-rp-${pid.slice(k.length + 1)}`;
    for (const pid of playerIds) {
      db.round_players.push({ id: rpId(pid), round_id: roundId, event_player_id: pid, user_id: null, created_at: "2026-06-03T00:00:00Z" });
    }
    matches.forEach((match, mi) => {
      // A final round is fully scored. In an active round the matches are at
      // different points, and the last one has a half-filled hole (one side
      // has posted, the other has not).
      const thru = plan.status === "final" ? 18 : Math.max(0, (spec.activeThru ?? 7) - mi);
      const scorers = plan.format === "scramble" ? [match.sideA[0], match.sideB[0]] : [...match.sideA, ...match.sideB];
      const tied = ri === 0 && mi === 0 && plan.format === "fourball";
      for (let hole = 1; hole <= thru; hole += 1) {
        const par = CARD[hole - 1][0];
        const shared = par + Math.floor(rand() * 3) - 1;
        scorers.forEach((pid, si) => {
          const partial = plan.status === "active" && mi === matches.length - 1 && hole === thru && si % 2 === 1;
          if (partial) return;
          db.scores.push({
            id: `${rpId(pid)}-h${hole}`, round_id: roundId, round_player_id: rpId(pid), hole_number: hole,
            strokes: tied ? shared : Math.max(1, par + Math.floor(rand() * 4) - 1), pickup_flag: false,
            updated_by: null, updated_at: "2026-06-03T12:00:00Z",
          });
        });
      }
    });
  });
  return { eventId, teamIds, playerIds, roundIds };
}

const FOURBALL_FINAL: RoundPlan = { format: "fourball", status: "final" };

/** The named fixtures. Each call builds a fresh database. */
export const fixtures = {
  /** 16 players, 3 rounds: one finished, one in play, a scramble still to come. */
  small(): MockDb {
    const db = emptyDb();
    addTournament(db, {
      key: "s", name: "Hayward Invitational", joinCode: "WALLEY", players: 16,
      rounds: [FOURBALL_FINAL, { format: "fourball", status: "active" }, { format: "scramble", status: "pending" }],
    });
    return db;
  },
  /** 16 players, 3 rounds, nothing started: for the start-a-round journey. */
  smallNotStarted(): MockDb {
    const db = emptyDb();
    addTournament(db, {
      key: "s", name: "Hayward Invitational", joinCode: "WALLEY", players: 16,
      rounds: [{ format: "fourball", status: "pending" }, { format: "scramble", status: "pending" }, { format: "fourball", status: "pending" }],
    });
    return db;
  },
  /** 16 players, 3 finished four-ball rounds: 864 score rows. */
  smallComplete(): MockDb {
    const db = emptyDb();
    addTournament(db, { key: "s", name: "Hayward Invitational", joinCode: "WALLEY", players: 16, rounds: [FOURBALL_FINAL, FOURBALL_FINAL, FOURBALL_FINAL] });
    return db;
  },
  /** 32 players, 4 rounds in mixed states, plus a second organizer's event. */
  medium(): MockDb {
    const db = emptyDb();
    addTournament(db, {
      key: "m", name: "Northwoods Cup", joinCode: "NORTHW", players: 32, seed: 7,
      rounds: [FOURBALL_FINAL, FOURBALL_FINAL, { format: "fourball", status: "active" }, { format: "scramble", status: "pending" }],
    });
    addTournament(db, {
      key: "o", name: "Musky Cup", joinCode: "MUSKY1", players: 16, seed: 11, organizerId: "00000000-0000-4000-8000-0000000000ff",
      rounds: [{ format: "fourball", status: "active" }],
    });
    return db;
  },
  /** 32 players, 4 finished four-ball rounds: 2,304 score rows. */
  mediumComplete(): MockDb {
    const db = emptyDb();
    addTournament(db, { key: "m", name: "Northwoods Cup", joinCode: "NORTHW", players: 32, seed: 7, rounds: [FOURBALL_FINAL, FOURBALL_FINAL, FOURBALL_FINAL, FOURBALL_FINAL] });
    return db;
  },
};
