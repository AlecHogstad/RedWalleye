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
import { InviteBlock, SetupChecklist } from "./ReviewShareCard";
import RoundsSection from "./RoundsSection";
import TeamsRosterSection from "./TeamsRosterSection";
import EventDetailsCard from "./EventDetailsCard";
import {
  Screen,
  TopBar,
  StatusPill,
  buttonStyle,
  capsStyle,
  colors,
  ghostButtonStyle,
  headlineStyle,
} from "./ui";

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

  const draft = event?.status === "draft";
  const toGo = readiness?.filter((i) => !i.ok).length ?? 0;
  const pad = { padding: "0 24px" } as const;

  return (
    <Screen>
      <TopBar
        back={{ to: "/app", label: "Events" }}
        right={event ? <StatusPill status={event.status} /> : "Tournament Pass"}
      />

      <div style={{ ...pad, paddingTop: 20 }}>
        {error && <p style={{ color: colors.danger, fontSize: 14 }}>{error}</p>}
        {event === undefined && !error && (
          <p style={{ color: colors.muted, fontSize: 14 }}>Loading…</p>
        )}
        {event === null && !error && (
          <p style={{ color: colors.muted, fontSize: 14 }}>Event not found.</p>
        )}
      </div>

      {event && (
        <>
          <header style={{ ...pad, paddingBottom: 24 }}>
            <div style={{ ...capsStyle, color: colors.muted, marginBottom: 12 }}>
              {draft ? "Set up event" : "Event"}
            </div>
            {/* The event's name: a proper name, so never italic. */}
            <h1 style={headlineStyle}>{event.name}</h1>
            <p style={{ color: colors.muted, fontSize: 14, lineHeight: 1.5, margin: "14px 0 0" }}>
              {draft
                ? readiness && toGo === 0
                  ? "Ready to play. Everything stays editable until the first round starts."
                  : "Come back here as often as the group chat needs. Everything stays editable until the first round starts."
                : "Play has started, so formats and house rules are locked. Roster and pairings for rounds not yet started can still change."}
            </p>
          </header>

          <InviteBlock event={event} />

          <div style={{ ...pad, paddingTop: 24, paddingBottom: 8 }}>
            <div style={{ ...capsStyle, color: colors.muted, marginBottom: 12 }}>
              {readiness == null
                ? "Checklist"
                : toGo === 0
                  ? "Checklist: all set"
                  : `Checklist: ${toGo} to go`}
            </div>
            <SetupChecklist items={readiness} />
            <Link
              to={`/e/${event.id}`}
              style={{ ...(draft ? ghostButtonStyle : buttonStyle), width: "100%", marginTop: 20 }}
            >
              {draft ? "Preview the scoring view" : "Open the board"}
            </Link>
          </div>

          <div style={{ ...pad, paddingTop: 20, paddingBottom: 40 }}>
            <EventDetailsCard event={event} editable={draft} onSaved={setEvent} />

            <div id="setup-rounds" style={{ scrollMarginTop: 12 }}>
              <RoundsSection
                eventId={event.id}
                editable={draft}
                onChanged={refresh}
                onLifecycle={() => {
                  void getEventById(event.id).then((ev) => ev && setEvent(ev));
                }}
              />
            </div>

            {summary && (
              <HouseRulesSection eventId={event.id} rounds={summary.rounds} editable={draft} />
            )}

            <div id="setup-teams" style={{ scrollMarginTop: 12 }}>
              <TeamsRosterSection event={event} editable={draft} onChanged={refresh} />
            </div>

            {summary && (
              <div id="setup-pairings" style={{ scrollMarginTop: 12 }}>
                <PairingsSection
                  eventId={event.id}
                  rounds={summary.rounds}
                  teams={summary.teams}
                  players={summary.players}
                  onChanged={refresh}
                />
              </div>
            )}
          </div>
        </>
      )}
    </Screen>
  );
}
