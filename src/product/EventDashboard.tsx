import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { FORMAT_REGISTRY } from "../scoring/formats";
import type { Format } from "../types";
import {
  getEventById,
  listEventPlayers,
  listEventRounds,
  listTeams,
  listTees,
  type RoundWithGame,
} from "./api";
import { eventReadiness } from "./pairings";
import type { EventPlayer, EventRow, Team, Tee } from "./types";
import { hasScorecard } from "./courses";
import HouseRulesSection from "./HouseRulesSection";
import PairingsSection from "./PairingsSection";
import ReviewShareCard from "./ReviewShareCard";
import RoundsSection from "./RoundsSection";
import TeamsRosterSection from "./TeamsRosterSection";
import EventDetailsCard from "./EventDetailsCard";
import { Page, colors, displayStyle, ghostButtonStyle, StatusPill } from "./ui";

// Event dashboard — where an organizer lands after creating an event and the
// hub the wizard's later steps hang off: details, rounds, teams & roster,
// pairings, and the review & share card (spec §9 step 5) with its readiness
// checklist. Each section owns its own editing state; the dashboard keeps a
// read-only summary of rounds/teams/roster for the checklist and pairings,
// re-read whenever a section reports a change.

interface Summary {
  rounds: RoundWithGame[];
  teams: Team[];
  players: EventPlayer[];
  tees: Tee[];
}

export default function EventDashboard() {
  const { eventId } = useParams<{ eventId: string }>();
  const [event, setEvent] = useState<EventRow | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!eventId) return;
    let active = true;
    getEventById(eventId)
      .then((ev) => active && setEvent(ev))
      .catch((err) => active && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      active = false;
    };
  }, [eventId]);

  useEffect(() => {
    if (!eventId) return;
    let active = true;
    Promise.all([listEventRounds(eventId), listTeams(eventId), listEventPlayers(eventId), listTees()])
      .then(([rounds, teams, players, tees]) => {
        if (active) {
          setSummary({ rounds, teams, tees, players: players.filter((p) => p.status === "active") });
        }
      })
      .catch((err) => active && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      active = false;
    };
  }, [eventId, version]);

  const readiness = useMemo(() => {
    if (!summary || !event) return null;
    return eventReadiness({
      rounds: summary.rounds.map(({ round, game }) => ({
        configured: Boolean(game && round.course_id),
        hasScorecard: Boolean(round.course_id && hasScorecard(summary.tees, round.course_id)),
        status: round.status,
        seatsPerSide: FORMAT_REGISTRY[game?.type as Format]?.seatsPerSide ?? 2,
        matches: round.matches_json ?? [],
      })),
      players: summary.players.map((p) => ({ id: p.id, teamId: p.team_id })),
      teamIds: summary.teams.map((t) => t.id),
      expectedPlayers: event.expected_players,
    });
  }, [summary, event]);

  return (
    <Page>
      <Link to="/app" style={{ textDecoration: "none" }}>
        <button type="button" style={{ ...ghostButtonStyle, marginBottom: 20 }}>
          ← All events
        </button>
      </Link>

      {error && <p style={{ color: colors.danger, fontSize: 14 }}>{error}</p>}
      {event === undefined && !error && (
        <p style={{ color: colors.muted, fontSize: 14 }}>Loading…</p>
      )}
      {event === null && !error && (
        <p style={{ color: colors.muted, fontSize: 14 }}>Event not found.</p>
      )}

      {event && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20 }}>
            <h1 style={{ ...displayStyle, fontSize: 24, margin: 0 }}>{event.name}</h1>
            <StatusPill status={event.status} />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <EventDetailsCard
            event={event}
            editable={event.status === "draft"}
            onSaved={setEvent}
          />

          <ReviewShareCard event={event} items={readiness} />

          <RoundsSection
            eventId={event.id}
            editable={event.status === "draft"}
            onChanged={refresh}
            onLifecycle={() => {
              void getEventById(event.id).then((ev) => ev && setEvent(ev));
            }}
          />

          {summary && (
            <HouseRulesSection
              eventId={event.id}
              rounds={summary.rounds}
              editable={event.status === "draft"}
            />
          )}

          <TeamsRosterSection
            event={event}
            editable={event.status === "draft"}
            onChanged={refresh}
          />

          {summary && (
            <PairingsSection
              eventId={event.id}
              rounds={summary.rounds}
              teams={summary.teams}
              players={summary.players}
              onChanged={refresh}
            />
          )}
          </div>
        </>
      )}
    </Page>
  );
}
