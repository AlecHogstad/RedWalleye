import { describe, expect, it } from "vitest";
import { courses as seedCourses } from "../data/seed";
import { courseHandicap } from "../scoring/engine";
import {
  PLACEHOLDER_TEE,
  hasScorecard,
  teeIdForName,
  teeIsComplete,
  teeNameForRound,
  teeRowsFromCourseDef,
  toCourseDef,
  usableTees,
} from "./courses";
import type { Course, Tee } from "./types";

const course: Course = { id: "c1", name: "Hayward Golf Club", location: null, created_by: null, created_at: "" };

/** Load a v1 seed course into product-shaped tee rows. */
function teesFor(seedId: string, courseId = "c1"): Tee[] {
  const def = seedCourses.find((c) => c.id === seedId)!;
  return teeRowsFromCourseDef(def).map((row, i) => ({
    ...row,
    id: `t${i}`,
    course_id: courseId,
    created_by: null,
    created_at: "",
  }));
}

describe("teeIsComplete", () => {
  const [tee] = teesFor("hayward");

  it("accepts a full real card", () => {
    expect(teeIsComplete(tee)).toBe(true);
  });

  it("rejects a missing rating or slope", () => {
    expect(teeIsComplete({ ...tee, rating: null })).toBe(false);
    expect(teeIsComplete({ ...tee, slope: null })).toBe(false);
  });

  it("rejects a short card, a repeated stroke index, or a silly par", () => {
    expect(teeIsComplete({ ...tee, hole_data: tee.hole_data.slice(0, 9) })).toBe(false);
    const dupSi = tee.hole_data.map((h, i) => (i === 0 ? { ...h, si: tee.hole_data[1].si } : h));
    expect(teeIsComplete({ ...tee, hole_data: dupSi })).toBe(false);
    const badPar = tee.hole_data.map((h, i) => (i === 0 ? { ...h, par: 9 } : h));
    expect(teeIsComplete({ ...tee, hole_data: badPar })).toBe(false);
  });
});

describe("toCourseDef", () => {
  it("round-trips every seeded course: same pars, stroke indexes, tees", () => {
    for (const def of seedCourses) {
      const out = toCourseDef({ ...course, name: def.name }, teesFor(def.id));
      expect(out.holes.map((h) => [h.number, h.par, h.strokeIndex])).toEqual(
        def.holes.map((h) => [h.number, h.par, h.strokeIndex]),
      );
      expect(out.holes.map((h) => h.yards)).toEqual(def.holes.map((h) => h.yards));
      expect([...out.tees].sort((a, b) => a.name.localeCompare(b.name))).toEqual(
        [...def.tees].sort((a, b) => a.name.localeCompare(b.name)),
      );
    }
  });

  it("gives the same course handicaps as the v1 seed course", () => {
    const def = seedCourses.find((c) => c.id === "hayward")!;
    const out = toCourseDef(course, teesFor("hayward"));
    for (const tee of def.tees) {
      const mine = out.tees.find((t) => t.name === tee.name)!;
      for (const index of [3, 8.7, 15, 27]) {
        expect(courseHandicap(index, { course: out, tee: mine })).toBe(
          courseHandicap(index, { course: def, tee }),
        );
      }
    }
  });

  it("lists tees longest first", () => {
    const out = toCourseDef(course, teesFor("hayward"));
    const yardages = out.tees.map((t) => t.yardage);
    expect(yardages).toEqual([...yardages].sort((a, b) => b - a));
  });

  it("falls back to a placeholder card when the course has no usable tee", () => {
    const out = toCourseDef(course, []);
    expect(out.tees).toEqual([PLACEHOLDER_TEE]);
    expect(out.holes).toHaveLength(18);
    expect(out.holes.every((h) => h.par === 4)).toBe(true);
    expect(hasScorecard([], "c1")).toBe(false);
  });

  it("ignores other courses' tees and incomplete tees", () => {
    const other = teesFor("bigfish", "c2");
    const broken = { ...teesFor("hayward")[0], id: "bad", rating: null };
    expect(toCourseDef(course, [...other, broken]).tees).toEqual([PLACEHOLDER_TEE]);
    expect(usableTees([...other, broken], "c2")).toHaveLength(other.length);
  });
});

describe("tee ↔ round mapping", () => {
  const tees = teesFor("hayward");

  it("maps a v1 tee name to its row id, and back", () => {
    const blue = tees.find((t) => t.name === "Blue")!;
    expect(teeIdForName(tees, "c1", "Blue")).toBe(blue.id);
    expect(teeNameForRound(tees, "c1", blue.id)).toBe("Blue");
  });

  it("placeholder tee has no row; an unset or stale tee falls back sensibly", () => {
    expect(teeIdForName([], "c1", PLACEHOLDER_TEE.name)).toBeNull();
    expect(teeNameForRound([], "c1", null)).toBe(PLACEHOLDER_TEE.name);
    expect(teeNameForRound(tees, "c1", null)).toBe("Black"); // longest
    expect(teeNameForRound(tees, "c1", "deleted-tee")).toBe("Black");
  });
});
