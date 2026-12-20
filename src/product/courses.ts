// ---------------------------------------------------------------------------
// Course scorecards — pure mapping between the product's course library
// (`courses` + `tees` rows, each tee carrying its own hole_data) and the v1
// CourseDef the scoring engine and screens read.
//
// A course with no usable tee has no real scorecard yet. It still has to be
// playable (an organizer can add a course by name on the first tee), so it
// falls back to a clearly-labelled placeholder card: par 4s, stroke index in
// hole order, one neutral tee. Handicap strokes are only right once a real
// scorecard is entered.
// ---------------------------------------------------------------------------

import type { CourseDef, Hole, TeeSet } from "../types";
import type { Course, Tee, TeeHole } from "./types";

export const PLACEHOLDER_TEE: TeeSet = { name: "Standard", yardage: 6200, rating: 72.0, slope: 113 };

const HOLES = 18;

/** A tee is usable when it has all 18 holes with sane pars, a full 1–18
 *  stroke-index set, and the rating + slope that drive course handicap. */
export function teeIsComplete(tee: Pick<Tee, "rating" | "slope" | "hole_data">): boolean {
  if (tee.rating == null || tee.slope == null) return false;
  const holes = tee.hole_data ?? [];
  if (holes.length !== HOLES) return false;
  const numbers = new Set(holes.map((h) => h.hole));
  const indexes = new Set(holes.map((h) => h.si));
  for (let n = 1; n <= HOLES; n += 1) {
    if (!numbers.has(n) || !indexes.has(n)) return false;
  }
  return holes.every((h) => Number.isInteger(h.par) && h.par >= 3 && h.par <= 6);
}

/** Tees of one course that can drive a round, longest first. */
export function usableTees(tees: readonly Tee[], courseId: string): Tee[] {
  return tees
    .filter((t) => t.course_id === courseId && teeIsComplete(t))
    .sort((a, b) => teeYardage(b) - teeYardage(a) || a.name.localeCompare(b.name));
}

/** Total yards: the card's stated total when given, else the sum of holes. */
export function teeYardage(tee: Pick<Tee, "hole_data" | "yardage">): number {
  if (tee.yardage != null) return tee.yardage;
  return (tee.hole_data ?? []).reduce((sum, h) => sum + (h.yards ?? 0), 0);
}

export function hasScorecard(tees: readonly Tee[], courseId: string): boolean {
  return usableTees(tees, courseId).length > 0;
}

function placeholderHoles(): Hole[] {
  return Array.from({ length: HOLES }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
}

/** Product course + its tees → the CourseDef v1 renders and scores against.
 *  Par and stroke index come from the longest usable tee (v1 keeps one card
 *  per course); each usable tee contributes its rating, slope and yardage. */
export function toCourseDef(course: Course, tees: readonly Tee[]): CourseDef {
  const usable = usableTees(tees, course.id);
  if (usable.length === 0) {
    return { id: course.id, name: course.name, holes: placeholderHoles(), tees: [PLACEHOLDER_TEE] };
  }
  const card = [...usable[0].hole_data].sort((a, b) => a.hole - b.hole);
  return {
    id: course.id,
    name: course.name,
    holes: card.map((h) => ({
      number: h.hole,
      par: h.par,
      strokeIndex: h.si,
      ...(h.yards ? { yards: h.yards } : {}),
    })),
    tees: usable.map((t) => ({
      name: t.name,
      yardage: teeYardage(t),
      rating: Number(t.rating),
      slope: Number(t.slope),
    })),
  };
}

/** The tee row a v1 tee name refers to on a course (null for the placeholder). */
export function teeIdForName(tees: readonly Tee[], courseId: string, teeName: string): string | null {
  return usableTees(tees, courseId).find((t) => t.name === teeName)?.id ?? null;
}

/** The v1 tee name for a round's stored tee, falling back to the course's
 *  longest usable tee, then the placeholder. */
export function teeNameForRound(
  tees: readonly Tee[],
  courseId: string,
  teeId: string | null,
): string {
  const usable = usableTees(tees, courseId);
  return (usable.find((t) => t.id === teeId) ?? usable[0])?.name ?? PLACEHOLDER_TEE.name;
}

/** v1 CourseDef → tee rows' worth of data, for loading a known scorecard
 *  into the library (every tee shares the course's par / stroke index; only
 *  the card's listed yardage is known, so it rides on the longest tee). */
export function teeRowsFromCourseDef(
  def: CourseDef,
): { name: string; rating: number; slope: number; par: number; yardage: number; hole_data: TeeHole[] }[] {
  const par = def.holes.reduce((sum, h) => sum + h.par, 0);
  const longest = [...def.tees].sort((a, b) => b.yardage - a.yardage)[0]?.name;
  return def.tees.map((t) => ({
    name: t.name,
    rating: t.rating,
    slope: t.slope,
    par,
    yardage: t.yardage,
    hole_data: def.holes.map((h) => ({
      hole: h.number,
      par: h.par,
      si: h.strokeIndex,
      ...(t.name === longest && h.yards ? { yards: h.yards } : {}),
    })),
  }));
}
