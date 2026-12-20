import { describe, expect, it } from "vitest";
import {
  eventReadiness,
  matchSlotCount,
  pairingStatus,
  randomPairings,
  seededRandom,
  shuffled,
} from "./pairings";

const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

describe("seededRandom / shuffled", () => {
  it("is deterministic for a seed and differs across seeds", () => {
    const a = shuffled(ids("p", 8), seededRandom(42));
    const b = shuffled(ids("p", 8), seededRandom(42));
    const c = shuffled(ids("p", 8), seededRandom(43));
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect([...a].sort()).toEqual(ids("p", 8).sort());
  });

  it("does not mutate its input", () => {
    const src = ids("p", 5);
    shuffled(src, seededRandom(1));
    expect(src).toEqual(ids("p", 5));
  });
});

describe("matchSlotCount", () => {
  it("covers the bigger team", () => {
    expect(matchSlotCount(8, 8, 2)).toBe(4);
    expect(matchSlotCount(8, 8, 4)).toBe(2);
    expect(matchSlotCount(8, 8, 1)).toBe(8);
    expect(matchSlotCount(5, 4, 2)).toBe(3);
    expect(matchSlotCount(0, 0, 2)).toBe(0);
  });
});

describe("randomPairings", () => {
  it("8-a-side four-ball → four 2v2 matches, sides from the right teams, nobody twice", () => {
    const teamA = ids("a", 8);
    const teamB = ids("b", 8);
    const matches = randomPairings({ teamA, teamB, seatsPerSide: 2, seed: 7 });
    expect(matches).toHaveLength(4);
    for (const m of matches) {
      expect(m.sideA).toHaveLength(2);
      expect(m.sideB).toHaveLength(2);
      for (const id of m.sideA) expect(teamA).toContain(id);
      for (const id of m.sideB) expect(teamB).toContain(id);
    }
    const seated = matches.flatMap((m) => [...m.sideA, ...m.sideB]);
    expect(new Set(seated).size).toBe(16);
    expect(pairingStatus(matches, teamA, teamB, 2).complete).toBe(true);
  });

  it("is reproducible for a seed and re-rolls with a new one", () => {
    const input = { teamA: ids("a", 8), teamB: ids("b", 8), seatsPerSide: 2 };
    expect(randomPairings({ ...input, seed: 1 })).toEqual(randomPairings({ ...input, seed: 1 }));
    expect(randomPairings({ ...input, seed: 1 })).not.toEqual(randomPairings({ ...input, seed: 2 }));
  });

  it("scramble seats four a side; singles one", () => {
    const teamA = ids("a", 8);
    const teamB = ids("b", 8);
    expect(randomPairings({ teamA, teamB, seatsPerSide: 4, seed: 3 })).toHaveLength(2);
    expect(randomPairings({ teamA, teamB, seatsPerSide: 1, seed: 3 })).toHaveLength(8);
  });

  it("uneven rosters leave open seats instead of benching anyone", () => {
    const teamA = ids("a", 5);
    const teamB = ids("b", 4);
    const matches = randomPairings({ teamA, teamB, seatsPerSide: 2, seed: 9 });
    expect(matches).toHaveLength(3);
    const status = pairingStatus(matches, teamA, teamB, 2);
    expect(status.unplaced).toEqual([]);
    expect(status.openSeats).toBe(3); // 12 seats, 9 golfers
    expect(status.complete).toBe(false);
    // open seats sit at the end of a side, never between golfers
    expect(matches[2].sideA).toEqual([expect.any(String), null]);
    expect(matches[2].sideB).toEqual([null, null]);
  });

  it("no players → no matches", () => {
    expect(randomPairings({ teamA: [], teamB: [], seatsPerSide: 2, seed: 1 })).toEqual([]);
  });
});

describe("pairingStatus", () => {
  const teamA = ["a1", "a2"];
  const teamB = ["b1", "b2"];

  it("flags an untouched round as unset", () => {
    expect(pairingStatus([], teamA, teamB, 2).unset).toBe(true);
    expect(pairingStatus([{ sideA: [null, null], sideB: [] }], teamA, teamB, 2).unset).toBe(true);
  });

  it("counts open seats, including ones missing from a short array", () => {
    const s = pairingStatus([{ sideA: ["a1"], sideB: ["b1", null] }], teamA, teamB, 2);
    expect(s.openSeats).toBe(2);
    expect(s.unplaced).toEqual(["a2", "b2"]);
    expect(s.complete).toBe(false);
  });

  it("flags players seated twice or no longer on that team", () => {
    const s = pairingStatus(
      [
        { sideA: ["a1", "a1"], sideB: ["b1", "gone"] },
      ],
      teamA,
      teamB,
      2,
    );
    expect(s.duplicates).toEqual(["a1"]);
    expect(s.stale).toEqual(["gone"]);
    expect(s.complete).toBe(false);
  });

  it("a player seated on the wrong side is stale", () => {
    const s = pairingStatus([{ sideA: ["b1", "a2"], sideB: ["a1", "b2"] }], teamA, teamB, 2);
    expect(s.stale.sort()).toEqual(["a1", "b1"]);
  });
});

describe("eventReadiness", () => {
  const players = [
    ...ids("a", 4).map((id) => ({ id, teamId: "A" })),
    ...ids("b", 4).map((id) => ({ id, teamId: "B" })),
  ];
  const paired = randomPairings({ teamA: ids("a", 4), teamB: ids("b", 4), seatsPerSide: 2, seed: 5 });
  const round = { configured: true, hasScorecard: true, status: "pending" as const, seatsPerSide: 2, matches: paired };
  const base = { rounds: [round], players, teamIds: ["A", "B"], expectedPlayers: 8 };
  const byId = (items: ReturnType<typeof eventReadiness>) =>
    Object.fromEntries(items.map((i) => [i.id, i]));

  it("everything set → every item ok", () => {
    expect(eventReadiness(base).every((i) => i.ok)).toBe(true);
  });

  it("a course with no scorecard is flagged but blocks nothing else", () => {
    const items = byId(eventReadiness({ ...base, rounds: [{ ...round, hasScorecard: false }] }));
    expect(items.scorecards.ok).toBe(false);
    expect(items.scorecards.detail).toContain("1 round on a course with no scorecard");
    expect(items.rounds.ok).toBe(true);
    expect(items.pairings.ok).toBe(true);
  });

  it("a brand-new event is all pending but never throws", () => {
    const items = byId(eventReadiness({ rounds: [], players: [], teamIds: [], expectedPlayers: null }));
    expect(items.rounds.ok).toBe(false);
    expect(items.roster.ok).toBe(false);
    expect(items.teams.ok).toBe(false);
    expect(items.pairings.ok).toBe(false);
  });

  it("an unconfigured round blocks rounds, but not pairings for the rounds that are set", () => {
    const items = byId(
      eventReadiness({ ...base, rounds: [round, { ...round, configured: false, matches: [] }] }),
    );
    expect(items.rounds.ok).toBe(false);
    expect(items.rounds.detail).toContain("1 round still needs");
    expect(items.pairings.ok).toBe(true);
    const none = byId(eventReadiness({ ...base, rounds: [{ ...round, configured: false, matches: [] }] }));
    expect(none.pairings.ok).toBe(false);
    expect(none.pairings.detail).toBe("Set up a round first");
  });

  it("roster short of the expected headcount is pending", () => {
    const items = byId(eventReadiness({ ...base, expectedPlayers: 16 }));
    expect(items.roster.ok).toBe(false);
    expect(items.roster.detail).toBe("8 of 16 players in");
  });

  it("unassigned players and uneven sides are called out", () => {
    const unassigned = byId(
      eventReadiness({ ...base, players: [...players, { id: "x", teamId: null }], expectedPlayers: null }),
    );
    expect(unassigned.teams.ok).toBe(false);
    expect(unassigned.teams.detail).toBe("1 player not on a team");

    const uneven = byId(
      eventReadiness({ ...base, players: [...players, { id: "a5", teamId: "A" }], expectedPlayers: null }),
    );
    expect(uneven.teams.detail).toBe("Uneven sides: 5 vs 4");
    // the new golfer isn't in a match yet
    expect(uneven.pairings.ok).toBe(false);
  });

  it("pairings pending until every pending round is fully paired; started rounds don't count", () => {
    const items = byId(eventReadiness({ ...base, rounds: [{ ...round, matches: [] }] }));
    expect(items.pairings.ok).toBe(false);
    const started = byId(
      eventReadiness({ ...base, rounds: [{ ...round, status: "active", matches: [] }] }),
    );
    expect(started.pairings.ok).toBe(true);
  });
});
