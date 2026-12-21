import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  createCourse,
  createTee,
  currentUserId,
  deleteTee,
  listCourses,
  listTees,
  updateCourse,
  updateTee,
} from "./api";
import { hasScorecard, teeIsComplete } from "./courses";
import type { Course, Tee, TeeHole } from "./types";
import { Screen, TopBar, SectionTitle, colors, capsStyle, headlineStyle, inputStyle, labelStyle, buttonStyle, actionStyle } from "./ui";

// The shared course library (the manual end of O-96). Any signed-in organizer
// can add a course by name; a course only scores properly once it has a
// scorecard — par + stroke index for all 18 holes, and at least one tee set
// with its rating and slope. This page lists the library and edits one card.

// --- list --------------------------------------------------------------------

export function CoursesPage() {
  const navigate = useNavigate();
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [tees, setTees] = useState<Tee[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([listCourses(), listTees()])
      .then(([c, t]) => {
        if (!active) return;
        setCourses(c);
        setTees(t);
      })
      .catch((err) => active && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      active = false;
    };
  }, []);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createCourse(name);
      navigate(`/app/courses/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Screen>
      <TopBar back={{ to: "/app", label: "All events" }} right="Tournament Pass" />
      <div style={{ padding: "20px 24px 40px" }}>
        <h1 style={headlineStyle}>Courses</h1>
        <p style={{ color: colors.muted, fontSize: 14, lineHeight: 1.5, margin: "12px 0 28px" }}>
          Shared by every event. A course needs a scorecard before handicap strokes land on the
          right holes.
        </p>

        {courses === null && !error && <p style={{ color: colors.muted, fontSize: 14 }}>Loading…</p>}
        {courses !== null && courses.length > 0 && (
          <div style={{ borderBottom: `1px solid ${colors.border}` }}>
            {courses.map((c) => {
              const ready = hasScorecard(tees, c.id);
              const count = tees.filter((t) => t.course_id === c.id).length;
              return (
                <Link
                  key={c.id}
                  to={`/app/courses/${c.id}`}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: "16px 0",
                    borderTop: `1px solid ${colors.border}`,
                    textDecoration: "none",
                    color: colors.text,
                  }}
                >
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: 20, fontWeight: 400, letterSpacing: "-0.02em" }}>{c.name}</span>
                    {c.location && <span style={{ display: "block", color: colors.muted, fontSize: 13, marginTop: 2 }}>{c.location}</span>}
                  </span>
                  <span style={{ ...capsStyle, color: ready ? colors.muted : colors.warm, whiteSpace: "nowrap" }}>
                    {ready ? `${count} ${count === 1 ? "tee" : "tees"}` : "Needs scorecard"}
                  </span>
                </Link>
              );
            })}
          </div>
        )}

        <form onSubmit={add} style={{ marginTop: 36 }}>
          <SectionTitle>Add a course</SectionTitle>
          <label htmlFor="course-name" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
            Course name
          </label>
          <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
            <input id="course-name" style={{ ...inputStyle, flex: 1 }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Course name" />
            <button type="submit" disabled={busy || !name.trim()} style={{ ...buttonStyle, opacity: busy || !name.trim() ? 0.6 : 1 }}>
              Add
            </button>
          </div>
        </form>
        {error && <p style={{ color: colors.danger, fontSize: 13 }}>{error}</p>}
      </div>
    </Screen>
  );
}

// --- editor ------------------------------------------------------------------

interface HoleDraft { par: string; si: string }
interface TeeDraft {
  key: string;
  id: string | null; // null = not saved yet
  mine: boolean;
  name: string;
  yardage: string;
  rating: string;
  slope: string;
  /** Per-hole yards already stored for this tee, kept through a save. */
  yards: Record<number, number>;
}

const blankHoles = (): HoleDraft[] => Array.from({ length: 18 }, () => ({ par: "4", si: "" }));
const num = (s: string): number | null => (s.trim() === "" || !Number.isFinite(Number(s)) ? null : Number(s));

/** What still stops the card from scoring, in plain words (empty = good). */
export function scorecardProblems(holes: HoleDraft[], tees: Pick<TeeDraft, "name" | "rating" | "slope">[]): string[] {
  const out: string[] = [];
  const pars = holes.map((h) => num(h.par));
  if (pars.some((p) => p == null || !Number.isInteger(p) || p < 3 || p > 6)) out.push("Every hole needs a par from 3 to 6.");
  const sis = holes.map((h) => num(h.si));
  if (sis.some((s) => s == null || !Number.isInteger(s) || s < 1 || s > 18)) {
    out.push("Every hole needs a handicap rank from 1 to 18.");
  } else if (new Set(sis).size !== 18) {
    const seen = new Set<number>();
    const dup = sis.find((s) => (seen.has(s as number) ? true : (seen.add(s as number), false)));
    out.push(`Handicap rank ${dup} is used more than once. Each of 1 to 18 appears exactly once.`);
  }
  if (tees.length === 0) out.push("Add at least one tee set.");
  for (const t of tees) {
    const label = t.name.trim() || "A tee";
    if (!t.name.trim()) out.push("Every tee set needs a name.");
    const rating = num(t.rating);
    const slope = num(t.slope);
    if (rating == null || rating < 55 || rating > 85) out.push(`${label}: course rating should be between 55 and 85.`);
    if (slope == null || !Number.isInteger(slope) || slope < 55 || slope > 155) out.push(`${label}: slope should be a whole number from 55 to 155.`);
  }
  const names = tees.map((t) => t.name.trim().toLowerCase()).filter(Boolean);
  if (new Set(names).size !== names.length) out.push("Two tee sets share a name.");
  return [...new Set(out)];
}

export function CourseEditorPage() {
  const { courseId = "" } = useParams<{ courseId: string }>();
  const [course, setCourse] = useState<Course | null | undefined>(undefined);
  const [uid, setUid] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [holes, setHoles] = useState<HoleDraft[]>(blankHoles);
  const [tees, setTees] = useState<TeeDraft[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hydrate = (c: Course, rows: Tee[], me: string | null) => {
    setCourse(c);
    setName(c.name);
    setLocation(c.location ?? "");
    const mineRows = rows.filter((t) => t.course_id === c.id);
    // The card is shared by every tee; read it off the most complete one.
    const source = mineRows.find((t) => teeIsComplete(t)) ?? mineRows.find((t) => (t.hole_data ?? []).length === 18);
    setHoles(
      source
        ? [...source.hole_data].sort((a, b) => a.hole - b.hole).map((h) => ({ par: String(h.par), si: String(h.si) }))
        : blankHoles(),
    );
    setTees(
      mineRows
        .sort((a, b) => (b.yardage ?? 0) - (a.yardage ?? 0))
        .map((t) => ({
          key: t.id,
          id: t.id,
          mine: t.created_by === me,
          name: t.name,
          yardage: t.yardage != null ? String(t.yardage) : "",
          rating: t.rating != null ? String(t.rating) : "",
          slope: t.slope != null ? String(t.slope) : "",
          yards: Object.fromEntries((t.hole_data ?? []).filter((h) => h.yards).map((h) => [h.hole, h.yards as number])),
        })),
    );
    setRemoved([]);
  };

  useEffect(() => {
    let active = true;
    Promise.all([listCourses(), listTees(), currentUserId()])
      .then(([cs, ts, me]) => {
        if (!active) return;
        setUid(me);
        const c = cs.find((x) => x.id === courseId) ?? null;
        if (c) hydrate(c, ts, me);
        else setCourse(null);
      })
      .catch((err) => active && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      active = false;
    };
  }, [courseId]);

  const problems = useMemo(() => scorecardProblems(holes, tees), [holes, tees]);
  const par = holes.reduce((sum, h) => sum + (num(h.par) ?? 0), 0);
  const touch = () => {
    setSaved(false);
    setError(null);
  };
  const setHole = (i: number, patch: Partial<HoleDraft>) => {
    touch();
    setHoles((prev) => prev.map((h, j) => (j === i ? { ...h, ...patch } : h)));
  };
  const setTee = (key: string, patch: Partial<TeeDraft>) => {
    touch();
    setTees((prev) => prev.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  };

  const save = async () => {
    if (!course || busy || problems.length > 0) return;
    setBusy(true);
    setError(null);
    try {
      if (course.created_by === uid && (name.trim() !== course.name || (location.trim() || null) !== course.location)) {
        await updateCourse(course.id, { name, location });
      }
      for (const id of removed) await deleteTee(id);
      for (const t of tees) {
        if (!t.mine && t.id) continue; // someone else's tee: left as it is
        const hole_data: TeeHole[] = holes.map((h, i) => ({
          hole: i + 1,
          par: Number(h.par),
          si: Number(h.si),
          ...(t.yards[i + 1] ? { yards: t.yards[i + 1] } : {}),
        }));
        const input = { name: t.name, rating: num(t.rating), slope: num(t.slope), yardage: num(t.yardage), hole_data };
        if (t.id) await updateTee(t.id, input);
        else await createTee(course.id, input);
      }
      const [cs, ts] = await Promise.all([listCourses(), listTees()]);
      const fresh = cs.find((x) => x.id === course.id);
      if (fresh) hydrate(fresh, ts, uid);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const cell: React.CSSProperties = { ...inputStyle, padding: "8px 6px", textAlign: "center", fontSize: 15 };
  const foreign = tees.some((t) => t.id && !t.mine);

  const sectionStyle: React.CSSProperties = { borderTop: `1px solid ${colors.border}`, padding: "24px 0 28px" };
  const sectionHead: React.CSSProperties = { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 };
  const noteStyle: React.CSSProperties = { color: colors.muted, fontSize: 13, lineHeight: 1.5 };
  const rowLabel: React.CSSProperties = { ...capsStyle, fontSize: 10, color: colors.muted };

  return (
    <Screen>
      <TopBar back={{ to: "/app/courses", label: "Courses" }} right="Scorecard" />
      <div style={{ padding: "20px 24px 40px" }}>
        {course === undefined && !error && <p style={{ color: colors.muted, fontSize: 14 }}>Loading…</p>}
        {course === undefined && error && <p style={{ color: colors.danger, fontSize: 13 }}>{error}</p>}
        {course === null && <h1 style={headlineStyle}>Course not found</h1>}

        {course && (
          <>
            <h1 style={{ ...headlineStyle, marginBottom: 28 }}>{name.trim() || "Untitled course"}</h1>

            <section style={sectionStyle}>
              <label style={{ ...labelStyle, marginTop: 0 }} htmlFor="c-name">Course name</label>
              <input id="c-name" style={inputStyle} value={name} disabled={course.created_by !== uid} onChange={(e) => { touch(); setName(e.target.value); }} />
              <label style={labelStyle} htmlFor="c-loc">Location</label>
              <input id="c-loc" style={inputStyle} value={location} disabled={course.created_by !== uid} placeholder="Hayward, WI" onChange={(e) => { touch(); setLocation(e.target.value); }} />
              {course.created_by !== uid && (
                <p style={{ ...noteStyle, margin: "10px 0 0" }}>
                  Added by someone else. You can add tee sets, but not rename it.
                </p>
              )}
            </section>

            <section style={sectionStyle}>
              <div style={sectionHead}>
                <SectionTitle>Tee sets</SectionTitle>
                <span style={noteStyle}>From the scorecard</span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1.5fr 1fr 1fr 1fr auto", gap: 6, marginTop: 16, alignItems: "center" }}>
                {["Name", "Yards", "Rating", "Slope", ""].map((h) => (
                  <div key={h} style={rowLabel}>{h}</div>
                ))}
                {tees.map((t) => {
                  const locked = Boolean(t.id) && !t.mine;
                  return [
                    <input key={`${t.key}n`} aria-label="Tee name" style={{ ...cell, textAlign: "left", paddingLeft: 10 }} value={t.name} disabled={locked} onChange={(e) => setTee(t.key, { name: e.target.value })} placeholder="Blue" />,
                    <input key={`${t.key}y`} aria-label={`${t.name || "Tee"} yards`} style={cell} inputMode="numeric" value={t.yardage} disabled={locked} onChange={(e) => setTee(t.key, { yardage: e.target.value })} />,
                    <input key={`${t.key}r`} aria-label={`${t.name || "Tee"} rating`} style={cell} inputMode="decimal" value={t.rating} disabled={locked} onChange={(e) => setTee(t.key, { rating: e.target.value })} placeholder="71.3" />,
                    <input key={`${t.key}s`} aria-label={`${t.name || "Tee"} slope`} style={cell} inputMode="numeric" value={t.slope} disabled={locked} onChange={(e) => setTee(t.key, { slope: e.target.value })} placeholder="125" />,
                    <button key={`${t.key}x`} type="button" aria-label={`Remove ${t.name || "tee"}`} disabled={locked}
                      style={{ background: "none", border: "none", padding: "8px 0 8px 8px", fontSize: 15, cursor: locked ? "default" : "pointer", color: colors.muted, opacity: locked ? 0.3 : 1 }}
                      onClick={() => { touch(); if (t.id) setRemoved((r) => [...r, t.id as string]); setTees((prev) => prev.filter((x) => x.key !== t.key)); }}>
                      ✕
                    </button>,
                  ];
                })}
              </div>
              <button type="button" style={{ ...actionStyle, padding: "14px 0 0" }}
                onClick={() => { touch(); setTees((prev) => [...prev, { key: `new-${Date.now()}-${prev.length}`, id: null, mine: true, name: "", yardage: "", rating: "", slope: "", yards: {} }]); }}>
                Add tee set
              </button>
              {foreign && (
                <p style={{ ...noteStyle, margin: "12px 0 0" }}>
                  Greyed-out tee sets were added by someone else and stay as they are.
                </p>
              )}
            </section>

            <section style={sectionStyle}>
              <div style={sectionHead}>
                <SectionTitle>Holes</SectionTitle>
                <span style={noteStyle}>Par {par}</span>
              </div>
              <p style={{ ...noteStyle, margin: "10px 0 16px" }}>
                HDCP is the handicap row on the card: 1 is the hardest hole, 18 the easiest.
              </p>
              {[0, 9].map((start) => (
                <div key={start} style={{ display: "grid", gridTemplateColumns: "auto repeat(9, 1fr)", gap: 4, alignItems: "center", marginBottom: 16 }}>
                  <div style={rowLabel}>Hole</div>
                  {holes.slice(start, start + 9).map((_, i) => (
                    <div key={i} style={{ textAlign: "center", fontSize: 14, color: colors.muted }}>{start + i + 1}</div>
                  ))}
                  <div style={rowLabel}>Par</div>
                  {holes.slice(start, start + 9).map((h, i) => (
                    <input key={i} aria-label={`Hole ${start + i + 1} par`} style={{ ...cell, padding: "8px 2px" }} inputMode="numeric" maxLength={1} value={h.par} onChange={(e) => setHole(start + i, { par: e.target.value })} />
                  ))}
                  <div style={rowLabel}>HDCP</div>
                  {holes.slice(start, start + 9).map((h, i) => (
                    <input key={i} aria-label={`Hole ${start + i + 1} handicap rank`} style={{ ...cell, padding: "8px 2px" }} inputMode="numeric" maxLength={2} value={h.si} onChange={(e) => setHole(start + i, { si: e.target.value })} />
                  ))}
                </div>
              ))}
            </section>

            <section style={{ ...sectionStyle, paddingBottom: 0 }}>
              {problems.length > 0 ? (
                <>
                  <SectionTitle>Still to fix</SectionTitle>
                  <ul style={{ margin: "12px 0 0", paddingLeft: 18, color: colors.text, fontSize: 14, lineHeight: 1.6 }}>
                    {problems.map((p) => <li key={p}>{p}</li>)}
                  </ul>
                </>
              ) : (
                <p style={{ margin: 0, color: colors.good, fontSize: 14 }}>
                  {saved ? "Saved. This course is ready to score." : "Scorecard looks complete."}
                </p>
              )}
              <button type="button" onClick={() => void save()} disabled={busy || problems.length > 0}
                style={{ ...buttonStyle, width: "100%", marginTop: 20, opacity: busy || problems.length > 0 ? 0.6 : 1 }}>
                {busy ? "Saving…" : "Save scorecard"}
              </button>
              {error && <p style={{ color: colors.danger, fontSize: 13, margin: "10px 0 0" }}>{error}</p>}
            </section>
          </>
        )}
      </div>
    </Screen>
  );
}
