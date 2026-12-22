// Data layer for the product surface. Thin wrappers over the product Supabase
// client that return typed rows (src/product/types.ts). RLS does the authz —
// these functions just shape the calls. Every write that lands a row the
// organizer owns sets organizer_id = the signed-in uid so the events_insert
// policy (organizer_id = auth.uid()) passes.

import type { HouseRules } from "../types";
import { getProductClient } from "./supabase";
import type {
  Course,
  Tee,
  TeeHole,
  RoundMatch,
  EventPlayer,
  EventRow,
  Game,
  Round,
  RoundPlayer,
  Score,
  Team,
} from "./types";

/** Human-friendly join codes: no 0/O/1/I ambiguity, uppercase, 6 chars. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function randomJoinCode(len = 6): string {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  let out = "";
  for (let i = 0; i < len; i += 1) {
    out += CODE_ALPHABET[arr[i] % CODE_ALPHABET.length];
  }
  return out;
}

export interface NewEventInput {
  name: string;
  /** Planning headcount ("16 guys are coming"). Editable until the event starts. */
  expectedPlayers: number;
  /** Rounds to seed as placeholders — course & format get set on the dashboard. */
  rounds: number;
}

/**
 * Insert a draft event owned by the signed-in organizer. Generates a unique
 * join_code client-side and retries on the (rare) unique-collision so the
 * organizer never sees a raw constraint error.
 */
export async function createEvent(input: NewEventInput): Promise<EventRow> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");

  const { data: auth } = await client.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) throw new Error("You must be signed in to create an event.");

  const name = input.name.trim();
  if (!name) throw new Error("Event name is required.");

  let event: EventRow | null = null;
  const MAX_ATTEMPTS = 5;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const { data, error } = await client
      .from("events")
      .insert({
        organizer_id: uid,
        name,
        expected_players: input.expectedPlayers,
        join_code: randomJoinCode(),
      })
      .select()
      .single();

    if (!error && data) {
      event = data as EventRow;
      break;
    }
    // 23505 = unique_violation. Only join_code is unique here, so retry with a
    // fresh code. Anything else is a real failure — surface it.
    if (error && error.code === "23505" && attempt < MAX_ATTEMPTS - 1) continue;
    if (error) throw new Error(error.message);
  }
  if (!event) throw new Error("Could not generate a unique join code. Please try again.");

  // Seed the requested number of rounds as placeholders (no course/format yet —
  // the dashboard's Rounds section fills those in). If this fails, drop the
  // event so a retry starts clean (rounds cascade with it).
  const count = Math.max(0, Math.floor(input.rounds));
  if (count > 0) {
    const { error: roundsErr } = await client.from("rounds").insert(
      Array.from({ length: count }, () => ({
        event_id: event!.id,
        status: "pending",
        created_by: uid,
      })),
    );
    if (roundsErr) {
      await client.from("events").delete().eq("id", event.id);
      throw new Error(roundsErr.message);
    }
  }
  return event;
}

/** Patch event details (name / headcount). Draft-stage only in the UI; RLS
 *  limits it to the organizer regardless. */
export async function updateEvent(
  id: string,
  patch: { name?: string; expectedPlayers?: number | null },
): Promise<EventRow> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");

  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    const trimmed = patch.name.trim();
    if (!trimmed) throw new Error("Event name is required.");
    row.name = trimmed;
  }
  if (patch.expectedPlayers !== undefined) row.expected_players = patch.expectedPlayers;

  const { data, error } = await client.from("events").update(row).eq("id", id).select().single();
  if (error) throw new Error(error.message);
  return data as EventRow;
}

/** A single event by id. RLS returns it only to its organizer or a bound
 *  player; anyone else gets null (no row, not an error). */
export async function getEventById(id: string): Promise<EventRow | null> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");

  const { data, error } = await client.from("events").select().eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as EventRow | null) ?? null;
}

/** The organizer's own events, newest first. RLS scopes this to events they own
 *  (plus any they've joined as a player, which the home screen filters out). */
export async function listMyEvents(): Promise<EventRow[]> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");

  const { data: auth } = await client.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) return [];

  const { data, error } = await client
    .from("events")
    .select()
    .eq("organizer_id", uid)
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as EventRow[];
}

/** Events this account plays in but does not run, newest first. RLS lets a
 *  member read the events they have joined, so "not mine" is the whole filter. */
export async function listPlayingEvents(): Promise<EventRow[]> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");

  const { data: auth } = await client.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) return [];

  const { data, error } = await client
    .from("events")
    .select()
    .neq("organizer_id", uid)
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as EventRow[];
}

// ---------------------------------------------------------------------------
// Courses (global library) & rounds — the wizard's "Rounds & courses" step.
// ---------------------------------------------------------------------------

/** The global course library, A→Z. Readable by any signed-in user. */
export async function listCourses(): Promise<Course[]> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client.from("courses").select().order("name");
  if (error) throw new Error(error.message);
  return (data ?? []) as Course[];
}

/** Add a course to the shared library (minimal entry — name + optional
 *  location; tees/scorecard come with the full course picker, O-96). */
export async function createCourse(name: string, location?: string): Promise<Course> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data: auth } = await client.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) throw new Error("You must be signed in.");

  const trimmed = name.trim();
  if (!trimmed) throw new Error("Course name is required.");

  const { data, error } = await client
    .from("courses")
    .insert({ name: trimmed, location: location?.trim() || null, created_by: uid })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as Course;
}

/** Rename a course / set its location. RLS: only whoever added it. */
export async function updateCourse(
  id: string,
  patch: { name?: string; location?: string | null },
): Promise<Course> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    const trimmed = patch.name.trim();
    if (!trimmed) throw new Error("Course name is required.");
    row.name = trimmed;
  }
  if (patch.location !== undefined) row.location = patch.location?.trim() || null;
  const { data, error } = await client.from("courses").update(row).eq("id", id).select();
  if (error) throw new Error(error.message);
  const updated = ((data ?? []) as Course[])[0];
  if (!updated) throw new Error("Only the person who added this course can rename it.");
  return updated;
}

/** Every tee in the shared library (small table; filtered client-side). */
export async function listTees(): Promise<Tee[]> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client.from("tees").select().order("name");
  if (error) throw new Error(error.message);
  return (data ?? []) as Tee[];
}

export interface TeeInput {
  name: string;
  rating: number | null;
  slope: number | null;
  yardage: number | null;
  hole_data: TeeHole[];
}

function teeRow(input: TeeInput): Record<string, unknown> {
  const name = input.name.trim();
  if (!name) throw new Error("Each tee needs a name.");
  return {
    name,
    rating: input.rating,
    slope: input.slope,
    yardage: input.yardage,
    par: input.hole_data.reduce((sum, h) => sum + h.par, 0),
    hole_data: input.hole_data,
  };
}

/** Add a tee set (with its scorecard) to a course. */
export async function createTee(courseId: string, input: TeeInput): Promise<Tee> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const uid = await currentUserId();
  if (!uid) throw new Error("You must be signed in.");
  const { data, error } = await client
    .from("tees")
    .insert({ ...teeRow(input), course_id: courseId, created_by: uid })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as Tee;
}

/** Update a tee set. RLS: only whoever added it. */
export async function updateTee(id: string, input: TeeInput): Promise<Tee> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client.from("tees").update(teeRow(input)).eq("id", id).select();
  if (error) throw new Error(error.message);
  const updated = ((data ?? []) as Tee[])[0];
  if (!updated) throw new Error("Only the person who added this tee can change it.");
  return updated;
}

export async function deleteTee(id: string): Promise<void> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client.from("tees").delete().eq("id", id).select("id");
  if (error) throw new Error(error.message);
  if ((data ?? []).length === 0) throw new Error("Only the person who added this tee can remove it.");
}

/** A round plus its format (the round's `games` row, when one exists). */
export interface RoundWithGame {
  round: Round;
  game: Game | null;
}

/** An event's rounds in play order (date, then creation), each with its game. */
export async function listEventRounds(eventId: string): Promise<RoundWithGame[]> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");

  const [roundsRes, gamesRes] = await Promise.all([
    client
      .from("rounds")
      .select()
      .eq("event_id", eventId)
      .order("round_date", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: true }),
    client.from("games").select().eq("event_id", eventId).not("round_id", "is", null),
  ]);
  if (roundsRes.error) throw new Error(roundsRes.error.message);
  if (gamesRes.error) throw new Error(gamesRes.error.message);

  const gameByRound = new Map<string, Game>();
  for (const g of (gamesRes.data ?? []) as Game[]) {
    if (g.round_id) gameByRound.set(g.round_id, g);
  }
  return ((roundsRes.data ?? []) as Round[]).map((round) => ({
    round,
    game: gameByRound.get(round.id) ?? null,
  }));
}

/** An event's rounds and its house rules together. Both come out of the
 *  `games` table, so the live event screen reads it once instead of twice. */
export async function listEventRoundsAndRules(
  eventId: string,
): Promise<{ rounds: RoundWithGame[]; houseRules: HouseRules | null }> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");

  const [roundsRes, gamesRes] = await Promise.all([
    client
      .from("rounds")
      .select()
      .eq("event_id", eventId)
      .order("round_date", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: true }),
    client.from("games").select().eq("event_id", eventId).order("created_at"),
  ]);
  if (roundsRes.error) throw new Error(roundsRes.error.message);
  if (gamesRes.error) throw new Error(gamesRes.error.message);

  return splitGames((roundsRes.data ?? []) as Round[], (gamesRes.data ?? []) as Game[]);
}

export interface NewRoundInput {
  eventId: string;
  courseId: string;
  /** Format id from FORMAT_REGISTRY (one format per round). */
  format: string;
}

/** Create a round and its format row. The `games` row carries the engine's
 *  HouseRules blob; it starts as just `{ format }` and the house-rules editor
 *  (later step) patches config_json in place. */
export async function createRound(input: NewRoundInput): Promise<RoundWithGame> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data: auth } = await client.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) throw new Error("You must be signed in.");

  const { data: round, error: roundErr } = await client
    .from("rounds")
    .insert({
      event_id: input.eventId,
      course_id: input.courseId,
      status: "pending",
      created_by: uid,
    })
    .select()
    .single();
  if (roundErr) throw new Error(roundErr.message);

  const { data: game, error: gameErr } = await client
    .from("games")
    .insert({
      event_id: input.eventId,
      round_id: (round as Round).id,
      type: input.format,
      config_json: { format: input.format },
    })
    .select()
    .single();
  if (gameErr) {
    // Don't leave a format-less round behind — roll back the round row.
    await client.from("rounds").delete().eq("id", (round as Round).id);
    throw new Error(gameErr.message);
  }
  return { round: round as Round, game: game as Game };
}

/** Set (or change) an existing round's course + format — used for the
 *  placeholder rounds the wizard seeds, and for edits while the event is a
 *  draft. Upserts the round's games row. */
export async function setRoundSetup(args: {
  roundId: string;
  eventId: string;
  courseId: string;
  format: string;
}): Promise<RoundWithGame> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");

  const { data: round, error: roundErr } = await client
    .from("rounds")
    .update({ course_id: args.courseId })
    .eq("id", args.roundId)
    .select()
    .single();
  if (roundErr) throw new Error(roundErr.message);

  const { data: existing, error: findErr } = await client
    .from("games")
    .select()
    .eq("round_id", args.roundId)
    .maybeSingle();
  if (findErr) throw new Error(findErr.message);

  if (existing) {
    const prevConfig = ((existing as Game).config_json ?? {}) as Record<string, unknown>;
    const { data: game, error } = await client
      .from("games")
      .update({ type: args.format, config_json: { ...prevConfig, format: args.format } })
      .eq("id", (existing as Game).id)
      .select()
      .single();
    if (error) throw new Error(houseRulesLockMessage(error.message));
    return { round: round as Round, game: game as Game };
  }

  const { data: game, error: insertErr } = await client
    .from("games")
    .insert({
      event_id: args.eventId,
      round_id: args.roundId,
      type: args.format,
      config_json: { format: args.format },
    })
    .select()
    .single();
  if (insertErr) throw new Error(insertErr.message);
  return { round: round as Round, game: game as Game };
}

/** Delete a round (its games row cascades). Draft-stage editing only — the
 *  dashboard hides this once the round is underway. */
export async function deleteRound(roundId: string): Promise<void> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { error } = await client.from("rounds").delete().eq("id", roundId);
  if (error) throw new Error(error.message);
}

// ---------------------------------------------------------------------------
// Teams & roster — two captain teams (the engine is 2-team head-to-head) and
// the event_players roster the organizer pre-fills; players mostly arrive via
// the share link (O-92) and claim these slots.
// ---------------------------------------------------------------------------

/** An event's teams in display order (0 = "Team A"). */
export async function listTeams(eventId: string): Promise<Team[]> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client
    .from("teams")
    .select()
    .eq("event_id", eventId)
    .order("ordinal");
  if (error) throw new Error(error.message);
  return (data ?? []) as Team[];
}

/** Seed the two default teams. Idempotent in effect: the unique
 *  (event_id, ordinal) constraint stops a double-seed — on conflict we just
 *  re-read whatever exists. */
export async function createDefaultTeams(eventId: string): Promise<Team[]> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client
    .from("teams")
    .insert([
      { event_id: eventId, name: "Team A", ordinal: 0 },
      { event_id: eventId, name: "Team B", ordinal: 1 },
    ])
    .select();
  if (error) {
    if (error.code === "23505") return listTeams(eventId); // raced another tab
    throw new Error(error.message);
  }
  return (data ?? []) as Team[];
}

export async function renameTeam(teamId: string, name: string): Promise<Team> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Team name is required.");
  const { data, error } = await client
    .from("teams")
    .update({ name: trimmed })
    .eq("id", teamId)
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as Team;
}

/** Every event_players column EXCEPT rejoin_pin, which is hidden by a
 *  column-level grant (see migration …000700) — `select *` would be denied. */
const PLAYER_COLS = "id,event_id,name,handicap,team_id,claimed_by,status,created_at";

/** The signed-in user's id (anonymous sessions included), or null. */
export async function currentUserId(): Promise<string | null> {
  const client = getProductClient();
  if (!client) return null;
  const { data } = await client.auth.getUser();
  return data.user?.id ?? null;
}

/** The roster, active players first, in creation order. */
export async function listEventPlayers(eventId: string): Promise<EventPlayer[]> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client
    .from("event_players")
    .select(PLAYER_COLS)
    .eq("event_id", eventId)
    .order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as EventPlayer[];
}

export async function addEventPlayer(
  eventId: string,
  name: string,
  handicap?: number | null,
): Promise<EventPlayer> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Player name is required.");
  const { data, error } = await client
    .from("event_players")
    .insert({ event_id: eventId, name: trimmed, handicap: handicap ?? null })
    .select(PLAYER_COLS)
    .single();
  if (error) throw new Error(error.message);
  return data as EventPlayer;
}

/** Patch a roster slot (name / handicap / team assignment). */
export async function updateEventPlayer(
  id: string,
  patch: { name?: string; handicap?: number | null; teamId?: string | null },
): Promise<EventPlayer> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name.trim();
  if (patch.handicap !== undefined) row.handicap = patch.handicap;
  if (patch.teamId !== undefined) row.team_id = patch.teamId;
  const { data, error } = await client
    .from("event_players")
    .update(row)
    .eq("id", id)
    .select(PLAYER_COLS)
    .single();
  if (error) throw new Error(error.message);
  return data as EventPlayer;
}

/** Remove a player from the event (spec §8). Before they've entered a score
 *  the slot is hard-deleted (their round enrollments cascade away). Once they
 *  have scores, they're soft-withdrawn instead: the scores stay for the audit
 *  trail, and they drop out of standings and pairings. Reversible with
 *  `reinstateEventPlayer`. RLS: organizer only. */
export async function removeEventPlayer(id: string): Promise<"removed" | "withdrawn"> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");

  const { data: enrollments, error: rpErr } = await client
    .from("round_players")
    .select("id")
    .eq("event_player_id", id);
  if (rpErr) throw new Error(rpErr.message);
  const rpIds = ((enrollments ?? []) as { id: string }[]).map((r) => r.id);

  let hasScores = false;
  if (rpIds.length > 0) {
    const { count, error: scErr } = await client
      .from("scores")
      .select("id", { count: "exact", head: true })
      .in("round_player_id", rpIds)
      .not("strokes", "is", null);
    if (scErr) throw new Error(scErr.message);
    hasScores = (count ?? 0) > 0;
  }

  if (hasScores) {
    const { error } = await client.from("event_players").update({ status: "withdrawn" }).eq("id", id);
    if (error) throw new Error(error.message);
    return "withdrawn";
  }
  const { error } = await client.from("event_players").delete().eq("id", id);
  if (error) throw new Error(error.message);
  return "removed";
}

/** Undo a withdrawal — the player and their retained scores count again. */
export async function reinstateEventPlayer(id: string): Promise<EventPlayer> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client
    .from("event_players")
    .update({ status: "active" })
    .eq("id", id)
    .select(PLAYER_COLS)
    .single();
  if (error) throw new Error(error.message);
  return data as EventPlayer;
}

// ---------------------------------------------------------------------------
// House rules — one event-wide `games` row (round_id null) whose config_json
// is the engine's HouseRules blob: per-format and per-side-game overrides on
// top of each plugin's defaults. Editable while the event is a draft; the
// database refuses writes once the first round has started (migration
// …001000), so the lock doesn't depend on the client.
// ---------------------------------------------------------------------------

export const HOUSE_RULES_TYPE = "house_rules";

export async function getEventHouseRules(eventId: string): Promise<HouseRules | null> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client
    .from("games")
    .select()
    .eq("event_id", eventId)
    .is("round_id", null)
    .eq("type", HOUSE_RULES_TYPE)
    .order("created_at")
    .limit(1);
  if (error) throw new Error(error.message);
  const row = ((data ?? []) as Game[])[0];
  if (!row) return null;
  const cfg = (row.config_json ?? {}) as Partial<HouseRules>;
  return { formats: cfg.formats ?? {}, sideGames: cfg.sideGames ?? {} };
}

export async function saveEventHouseRules(eventId: string, rules: HouseRules): Promise<void> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data: existing, error: findErr } = await client
    .from("games")
    .select("id")
    .eq("event_id", eventId)
    .is("round_id", null)
    .eq("type", HOUSE_RULES_TYPE)
    .order("created_at")
    .limit(1);
  if (findErr) throw new Error(findErr.message);
  const id = ((existing ?? []) as { id: string }[])[0]?.id;
  const { error } = id
    ? await client.from("games").update({ config_json: rules }).eq("id", id)
    : await client
        .from("games")
        .insert({ event_id: eventId, round_id: null, type: HOUSE_RULES_TYPE, config_json: rules });
  if (error) throw new Error(houseRulesLockMessage(error.message));
}

/** Turn the database's lock error into something an organizer can read. */
function houseRulesLockMessage(message: string): string {
  return message.includes("locked once the first round starts")
    ? "The event is underway — games and house rules are locked."
    : message;
}

// ---------------------------------------------------------------------------
// Join flow (O-92) — no-account entry via the share link. The caller gets an
// anonymous session, peeks the event by code, then claims a slot or adds
// themselves through the SECURITY DEFINER RPCs (the only path an unbound
// user has into an event).
// ---------------------------------------------------------------------------

/** Make sure the browser has SOME session — anonymous if nobody is signed in.
 *  (An organizer opening their own link keeps their real session.) */
export async function ensureSession(): Promise<void> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data } = await client.auth.getSession();
  if (data.session) return;
  const { error } = await client.auth.signInAnonymously();
  if (error) {
    throw new Error(
      `Could not start a guest session (${error.message}). Anonymous sign-ins must be ` +
        "enabled: Supabase → Authentication → Sign In / Providers → Anonymous.",
    );
  }
}

export interface JoinRosterEntry {
  id: string;
  name: string;
  claimed: boolean;
}

export interface JoinEventInfo {
  event: { id: string; name: string; status: string };
  players: JoinRosterEntry[];
}

/** Peek an event by join code (names + claimed flags only). Null = bad code. */
export async function getEventByCode(code: string): Promise<JoinEventInfo | null> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client.rpc("get_event_by_code", { p_code: code });
  if (error) throw new Error(error.message);
  return (data as JoinEventInfo | null) ?? null;
}

export interface JoinResult {
  player_id: string;
  event_id: string;
  /** 4-digit recovery code — lets the player rebind on another phone. */
  rejoin_pin: string;
}

/** Claim a pre-entered roster slot (PIN required only to take over an
 *  already-claimed one). */
export async function claimSlot(code: string, playerId: string, pin?: string): Promise<JoinResult> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client.rpc("claim_slot", {
    p_code: code,
    p_player_id: playerId,
    p_pin: pin ?? null,
  });
  if (error) throw new Error(error.message);
  return data as JoinResult;
}

/** Join as someone not on the pre-entered list. */
export async function addSelf(code: string, name: string, handicap?: number | null): Promise<JoinResult> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client.rpc("add_self", {
    p_code: code,
    p_name: name,
    p_handicap: handicap ?? null,
  });
  if (error) throw new Error(error.message);
  return data as JoinResult;
}

// ---------------------------------------------------------------------------
// Round lifecycle & scoring — the slice that makes an event playable.
// Organizer starts/finishes rounds; players write their own scores
// (owns_round_player RLS path); everyone reads them for the leaderboard.
// ---------------------------------------------------------------------------

/** Start a round: enroll every active roster player, flip the round to
 *  `active`, and activate the event on its first started round (that's the
 *  moment setup locks — spec §3). */
export async function startRound(roundId: string, eventId: string): Promise<Round> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");

  const roster = (await listEventPlayers(eventId)).filter((p) => p.status === "active");
  if (roster.length === 0) throw new Error("Nobody is on the roster yet.");

  const { error: rpErr } = await client.from("round_players").upsert(
    roster.map((p) => ({ round_id: roundId, event_player_id: p.id })),
    { onConflict: "round_id,event_player_id", ignoreDuplicates: true },
  );
  if (rpErr) throw new Error(rpErr.message);

  const { data: round, error } = await client
    .from("rounds")
    .update({ status: "active" })
    .eq("id", roundId)
    .select()
    .single();
  if (error) throw new Error(error.message);

  const { error: evErr } = await client
    .from("events")
    .update({ status: "active" })
    .eq("id", eventId)
    .eq("status", "draft");
  if (evErr) throw new Error(evErr.message);

  return round as Round;
}

/** Finish a round (view-only afterwards; reopen comes with O-105). */
export async function finishRound(roundId: string): Promise<Round> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client
    .from("rounds")
    .update({ status: "final" })
    .eq("id", roundId)
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as Round;
}

/** Rows asked for per request. The API also caps a response on its side
 *  (1,000 by default), so a table that can grow past that is read in pages. */
const PAGE_ROWS = 1000;

/** Read every row a query matches, however many pages that takes. Pages are
 *  keyed on `id` (each starts after the last id seen) rather than on an
 *  offset, so a row written while we read cannot shift the pages, and a
 *  server cap smaller than PAGE_ROWS still works: we stop when the count the
 *  server reported is reached or a page comes back empty. */
async function fetchAllByRound<T extends { id: string }>(table: "round_players" | "scores", roundIds: string[]): Promise<T[]> {
  if (roundIds.length === 0) return [];
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const out: T[] = [];
  let total: number | null = null;
  let after: string | null = null;
  for (;;) {
    let query = client
      .from(table)
      .select("*", after === null ? { count: "exact" } : undefined)
      .in("round_id", roundIds)
      .order("id", { ascending: true })
      .limit(PAGE_ROWS);
    if (after !== null) query = query.gt("id", after);
    const { data, error, count } = await query;
    if (error) throw new Error(error.message);
    const page = (data ?? []) as T[];
    if (after === null) total = count ?? null;
    out.push(...page);
    if (page.length === 0) break;
    if (total !== null ? out.length >= total : page.length < PAGE_ROWS) break;
    after = page[page.length - 1].id;
  }
  return out;
}

/** Round enrollments for a set of rounds (maps round_player → event_player). */
export async function listRoundPlayers(roundIds: string[]): Promise<RoundPlayer[]> {
  return fetchAllByRound<RoundPlayer>("round_players", roundIds);
}

/** All scores for a set of rounds (leaderboard + scorecards read this). */
export async function listScores(roundIds: string[]): Promise<Score[]> {
  return fetchAllByRound<Score>("scores", roundIds);
}

/** What `event_changes` returns: the small tables whole, plus the scores
 *  changed since the time asked for (all of them when none was given). */
export interface EventChanges {
  serverTime: string;
  event: EventRow;
  teams: Team[];
  players: EventPlayer[];
  rounds: RoundWithGame[];
  houseRules: HouseRules | null;
  roundPlayers: RoundPlayer[];
  scores: Score[];
}

/** Pair each round with its game and pick out the event's house rules. */
function splitGames(rounds: Round[], games: Game[]): { rounds: RoundWithGame[]; houseRules: HouseRules | null } {
  const gameByRound = new Map<string, Game>();
  for (const g of games) {
    if (g.round_id) gameByRound.set(g.round_id, g);
  }
  const rules = games.find((g) => g.round_id === null && g.type === HOUSE_RULES_TYPE);
  const cfg = (rules?.config_json ?? {}) as Partial<HouseRules>;
  return {
    rounds: rounds.map((round) => ({ round, game: gameByRound.get(round.id) ?? null })),
    houseRules: rules ? { formats: cfg.formats ?? {}, sideGames: cfg.sideGames ?? {} } : null,
  };
}

/** The live event screen's whole refresh in one request (migration
 *  …001400). `since` is the `serverTime` of an earlier answer; leave it out
 *  for every score. Row-level security applies as for direct reads.
 *  - "denied": the event does not exist or this user may not read it.
 *  - "unsupported": the database does not have the function yet, so the
 *    caller should read the tables instead. */
export async function getEventChanges(
  eventId: string,
  since: string | null,
): Promise<{ status: "ok"; changes: EventChanges } | { status: "denied" } | { status: "unsupported" }> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error, status } = await client.rpc("event_changes", { p_event_id: eventId, p_since: since });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883" || status === 404) return { status: "unsupported" };
    throw new Error(error.message);
  }
  if (!data) return { status: "denied" };
  const raw = data as {
    server_time: string;
    event: EventRow;
    teams: Team[];
    players: EventPlayer[];
    rounds: Round[];
    games: Game[];
    round_players: RoundPlayer[];
    scores: Score[];
  };
  return {
    status: "ok",
    changes: {
      serverTime: raw.server_time,
      event: raw.event,
      teams: raw.teams,
      players: raw.players,
      ...splitGames(raw.rounds, raw.games),
      roundPlayers: raw.round_players,
      scores: raw.scores,
    },
  };
}

/** True when an error means "could not reach the server" rather than "the
 *  server said no". Browsers word a failed fetch differently. */
export function isNetworkError(message: string): boolean {
  return /failed to fetch|networkerror|load failed|network request failed|fetch failed|timed? ?out/i.test(message);
}

/** The signed-in user's id from the session kept on this phone. No network
 *  request, so it works with no signal. */
export async function localUserId(): Promise<string | null> {
  const client = getProductClient();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session?.user.id ?? null;
}

export interface ScoreWrite {
  roundId: string;
  roundPlayerId: string;
  hole: number;
  strokes: number | null;
}

/** Write any number of holes in one request. Upserts on
 *  (round_player_id, hole_number); null strokes clears a hole. RLS: any
 *  member of the round's event may write. `retry` tells the caller whether
 *  trying again later can help (no signal, server trouble) or not (refused). */
export async function upsertScores(
  writes: ScoreWrite[],
  uid: string | null,
): Promise<{ ok: true; rows: Score[] } | { ok: false; retry: boolean; message: string }> {
  const client = getProductClient();
  if (!client) return { ok: false, retry: false, message: "Supabase project not configured." };
  const { data, error, status } = await client
    .from("scores")
    .upsert(
      writes.map((w) => ({
        round_id: w.roundId,
        round_player_id: w.roundPlayerId,
        hole_number: w.hole,
        strokes: w.strokes,
        updated_by: uid,
      })),
      { onConflict: "round_player_id,hole_number" },
    )
    .select();
  if (!error) return { ok: true, rows: (data ?? []) as Score[] };
  // No status, a server error, a timeout or throttling: worth another try.
  // An expired session (401) refreshes itself, so that is retried too.
  const retry =
    !status || status >= 500 || status === 401 || status === 408 || status === 429 || isNetworkError(error.message);
  return { ok: false, retry, message: error.message };
}

/** Save a round's match pairings (organizer only via can_manage_round).
 *  Null seats are kept — an open seat is a real thing to render. */
export async function updateRoundMatches(roundId: string, matches: RoundMatch[]): Promise<Round> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client
    .from("rounds")
    .update({ matches_json: matches })
    .eq("id", roundId)
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as Round;
}

/** Set a round's course + tees at start time (the v1 Start Round flow picks
 *  both as it starts the round). `teeId` is null for a course that has no
 *  scorecard yet. */
export async function setRoundCourse(
  roundId: string,
  courseId: string,
  teeId: string | null,
): Promise<void> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { error } = await client
    .from("rounds")
    .update({ course_id: courseId, tee_id: teeId })
    .eq("id", roundId);
  if (error) throw new Error(error.message);
}

/** Reopen a finished round (v1's escape hatch for fixing scores). */
export async function reopenRound(roundId: string): Promise<Round> {
  const client = getProductClient();
  if (!client) throw new Error("Supabase project not configured.");
  const { data, error } = await client
    .from("rounds")
    .update({ status: "active" })
    .eq("id", roundId)
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as Round;
}
