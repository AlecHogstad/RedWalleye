// ---------------------------------------------------------------------------
// Match pairings + event readiness — pure helpers for the organizer dashboard
// (O-100 spec §7 and §9 step 5). No Supabase, no clock, no Math.random: the
// caller passes a seed, so every shuffle is reproducible and unit-testable.
// ---------------------------------------------------------------------------

import type { RoundMatch } from "./types";

/** Small deterministic PRNG (mulberry32) → floats in [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates on a copy, driven by the supplied generator. */
export function shuffled<T>(items: readonly T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** How many matches a round needs so everyone on the bigger team plays. */
export function matchSlotCount(teamASize: number, teamBSize: number, seatsPerSide: number): number {
  const seats = Math.max(1, seatsPerSide);
  return Math.ceil(Math.max(teamASize, teamBSize) / seats);
}

export interface RandomPairingsInput {
  /** Team A's active player ids (side A is always the first team). */
  teamA: readonly string[];
  teamB: readonly string[];
  seatsPerSide: number;
  seed: number;
}

/** Shuffle each team into the round's match slots: side A from team A, side B
 *  from team B, nobody twice. Uneven or short rosters leave open (null) seats
 *  in the last matches rather than benching anyone. */
export function randomPairings(input: RandomPairingsInput): RoundMatch[] {
  const seats = Math.max(1, input.seatsPerSide);
  const rand = seededRandom(input.seed);
  const a = shuffled(input.teamA, rand);
  const b = shuffled(input.teamB, rand);
  const count = matchSlotCount(a.length, b.length, seats);
  const side = (ids: string[], match: number): (string | null)[] =>
    Array.from({ length: seats }, (_, seat) => ids[match * seats + seat] ?? null);
  return Array.from({ length: count }, (_, m) => ({ sideA: side(a, m), sideB: side(b, m) }));
}

export interface PairingStatus {
  /** No matches stored, or every seat is open. */
  unset: boolean;
  /** Seats with nobody in them (including seats missing from a short array). */
  openSeats: number;
  /** Team players who aren't in any match this round. */
  unplaced: string[];
  /** Ids seated that are no longer on that side's team (removed or moved). */
  stale: string[];
  /** Ids seated more than once. */
  duplicates: string[];
  /** Everyone plays exactly once and no seat is open. */
  complete: boolean;
}

/** Check a round's stored pairings against the current team rosters. */
export function pairingStatus(
  matches: readonly RoundMatch[],
  teamA: readonly string[],
  teamB: readonly string[],
  seatsPerSide: number,
): PairingStatus {
  const seats = Math.max(1, seatsPerSide);
  const seen = new Map<string, number>();
  const stale: string[] = [];
  let openSeats = 0;
  let filled = 0;

  const scan = (side: readonly (string | null)[] | undefined, roster: ReadonlySet<string>) => {
    const ids = (side ?? []).filter((id): id is string => Boolean(id));
    openSeats += Math.max(0, seats - ids.length);
    for (const id of ids) {
      filled += 1;
      seen.set(id, (seen.get(id) ?? 0) + 1);
      if (!roster.has(id)) stale.push(id);
    }
  };
  const setA = new Set(teamA);
  const setB = new Set(teamB);
  for (const m of matches) {
    scan(m.sideA, setA);
    scan(m.sideB, setB);
  }

  const unplaced = [...teamA, ...teamB].filter((id) => !seen.has(id));
  const duplicates = [...seen].filter(([, n]) => n > 1).map(([id]) => id);
  const unset = filled === 0;
  return {
    unset,
    openSeats,
    unplaced,
    stale,
    duplicates,
    complete:
      !unset &&
      openSeats === 0 &&
      unplaced.length === 0 &&
      stale.length === 0 &&
      duplicates.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Readiness checklist (spec §3 "ready" is a soft state — a UI checklist).
// ---------------------------------------------------------------------------

export interface ReadinessRound {
  /** Has a course and a format. */
  configured: boolean;
  /** Its course has a real scorecard (not the par-4 placeholder). */
  hasScorecard: boolean;
  status: "pending" | "active" | "final";
  seatsPerSide: number;
  matches: readonly RoundMatch[];
}

export interface ReadinessInput {
  rounds: readonly ReadinessRound[];
  /** Active players only. */
  players: readonly { id: string; teamId: string | null }[];
  /** Team ids in display order; the first two are sides A and B. */
  teamIds: readonly string[];
  expectedPlayers: number | null;
}

export interface ReadinessItem {
  id: "rounds" | "scorecards" | "roster" | "teams" | "pairings";
  label: string;
  ok: boolean;
  detail: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function eventReadiness(input: ReadinessInput): ReadinessItem[] {
  const { rounds, players, teamIds, expectedPlayers } = input;
  const [aId, bId] = teamIds;
  const teamA = players.filter((p) => aId && p.teamId === aId).map((p) => p.id);
  const teamB = players.filter((p) => bId && p.teamId === bId).map((p) => p.id);

  // Rounds
  const unconfigured = rounds.filter((r) => !r.configured).length;
  const roundsItem: ReadinessItem = {
    id: "rounds",
    label: "Rounds",
    ok: rounds.length > 0 && unconfigured === 0,
    detail:
      rounds.length === 0
        ? "Add at least one round"
        : unconfigured > 0
          ? `${plural(unconfigured, "round")} still ${unconfigured === 1 ? "needs" : "need"} a course & format`
          : `${plural(rounds.length, "round")} set`,
  };

  // Scorecards — a course added by name only plays on a placeholder card.
  const withCourse = rounds.filter((r) => r.configured);
  const noCard = withCourse.filter((r) => !r.hasScorecard).length;
  const scorecardsItem: ReadinessItem = {
    id: "scorecards",
    label: "Scorecards",
    ok: withCourse.length > 0 && noCard === 0,
    detail:
      withCourse.length === 0
        ? "Pick a course for a round first"
        : noCard > 0
          ? `${plural(noCard, "round")} on a course with no scorecard — strokes will be off until one is entered`
          : "Every course has its scorecard",
  };

  // Roster
  const short = expectedPlayers != null && players.length < expectedPlayers;
  const rosterItem: ReadinessItem = {
    id: "roster",
    label: "Roster",
    ok: players.length > 0 && !short,
    detail:
      players.length === 0
        ? "Nobody yet — share the link so players can add themselves"
        : expectedPlayers != null
          ? `${players.length} of ${expectedPlayers} players in`
          : `${plural(players.length, "player")} in`,
  };

  // Teams
  const unassigned = players.filter((p) => !p.teamId || !teamIds.includes(p.teamId)).length;
  const uneven = teamA.length !== teamB.length;
  const teamsItem: ReadinessItem = {
    id: "teams",
    label: "Teams",
    ok: players.length > 0 && unassigned === 0 && !uneven,
    detail:
      players.length === 0
        ? "Assign teams once players are in"
        : unassigned > 0
          ? `${plural(unassigned, "player")} not on a team`
          : uneven
            ? `Uneven sides: ${teamA.length} vs ${teamB.length}`
            : `${teamA.length} a side`,
  };

  // Pairings — only rounds that haven't started can still be paired. A round
  // with no course/format yet is the Rounds item's problem, not this one's.
  const configured = rounds.filter((r) => r.configured);
  const pending = configured.filter((r) => r.status === "pending");
  const incomplete = pending.filter(
    (r) => !pairingStatus(r.matches, teamA, teamB, r.seatsPerSide).complete,
  ).length;
  const pairingsItem: ReadinessItem = {
    id: "pairings",
    label: "Pairings",
    ok: configured.length > 0 && incomplete === 0,
    detail:
      configured.length === 0
        ? "Set up a round first"
        : incomplete > 0
          ? `${plural(incomplete, "round")} not fully paired — set them below or on the day`
          : "Set for every round",
  };

  return [roundsItem, scorecardsItem, rosterItem, teamsItem, pairingsItem];
}
