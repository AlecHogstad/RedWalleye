import { useState } from "react";
import { Link } from "react-router-dom";
import { FORMAT_REGISTRY } from "../scoring/formats";
import type { Format } from "../types";
import { updateRoundMatches, type RoundWithGame } from "./api";
import { pairingStatus, randomPairings } from "./pairings";
import type { EventPlayer, RoundMatch, Team } from "./types";
import { Card, colors, serifItalicStyle, buttonStyle, ghostButtonStyle } from "./ui";

// Match pairings (spec §7) — per round, for the two-team head-to-head formats.
// "Random" shuffles each team into the round's match slots; re-roll until it
// looks right. Seat-by-seat manual edits happen in the scoring view's matchup
// builder, which reads and writes the same matches_json.

function plugin(format: string | undefined) {
  return format ? FORMAT_REGISTRY[format as Format] : undefined;
}

/** A fresh 32-bit seed per tap — the only randomness; the shuffle is pure. */
function newSeed(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0];
}

export default function PairingsSection({
  eventId,
  rounds,
  teams,
  players,
  onChanged,
}: {
  eventId: string;
  rounds: RoundWithGame[];
  teams: Team[];
  /** Active players only. */
  players: EventPlayer[];
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [teamARow, teamBRow] = teams;
  const idsOf = (team: Team | undefined) =>
    team ? players.filter((p) => p.team_id === team.id).map((p) => p.id) : [];
  const teamA = idsOf(teamARow);
  const teamB = idsOf(teamBRow);
  const nameOf = new Map(players.map((p) => [p.id, p.name]));
  const canPair = teamA.length > 0 && teamB.length > 0;

  const roll = async (roundId: string, seats: number, hasExisting: boolean) => {
    if (busy) return;
    if (hasExisting && !window.confirm("Replace this round's pairings with a new random draw?")) {
      return;
    }
    setBusy(roundId);
    setError(null);
    try {
      const matches = randomPairings({ teamA, teamB, seatsPerSide: seats, seed: newSeed() });
      await updateRoundMatches(roundId, matches);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const sideLabel = (side: (string | null)[] | undefined, seats: number) =>
    Array.from({ length: seats }, (_, i) => {
      const id = side?.[i];
      return id ? (nameOf.get(id) ?? "Removed player") : "Open seat";
    });

  const configured = rounds
    .map((r, i) => ({ ...r, number: i + 1 }))
    .filter((r) => r.game && r.round.course_id);

  return (
    <Card>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
        <div style={{ fontSize: 15, fontWeight: 600 }}>Pairings</div>
        <Link
          to={`/e/${eventId}`}
          style={{ ...serifItalicStyle, fontSize: 13, color: colors.accent }}
        >
          edit seat by seat →
        </Link>
      </div>

      {configured.length === 0 && (
        <p style={{ color: colors.muted, fontSize: 14, lineHeight: 1.6, margin: "10px 0 0" }}>
          Set up a round's course and format first — pairings are drawn per round.
        </p>
      )}
      {configured.length > 0 && !canPair && (
        <p style={{ color: colors.muted, fontSize: 14, lineHeight: 1.6, margin: "10px 0 0" }}>
          Put players on both teams to draw pairings. This can wait until the day.
        </p>
      )}

      {configured.map(({ round, game, number }) => {
        const p = plugin(game?.type);
        const seats = p?.seatsPerSide ?? 2;
        const matches: RoundMatch[] = round.matches_json ?? [];
        const status = pairingStatus(matches, teamA, teamB, seats);
        const pending = round.status === "pending";
        const notes: string[] = [];
        if (!status.unset) {
          if (status.openSeats) notes.push(`${status.openSeats} open seat${status.openSeats === 1 ? "" : "s"}`);
          if (status.unplaced.length) notes.push(`${status.unplaced.length} not playing`);
          if (status.stale.length) notes.push(`${status.stale.length} no longer on that team`);
          if (status.duplicates.length) notes.push(`${status.duplicates.length} seated twice`);
        }

        return (
          <div key={round.id} style={{ borderTop: `1px solid ${colors.border}`, marginTop: 12, paddingTop: 12 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>
                  Round {number}
                  {p ? ` · ${p.labels.long}` : ""}
                </div>
                <div
                  style={{
                    fontSize: 13,
                    marginTop: 2,
                    color: status.complete ? colors.good : notes.length ? colors.danger : colors.muted,
                  }}
                >
                  {status.unset
                    ? "Not paired yet"
                    : status.complete
                      ? "Everyone's paired"
                      : notes.join(" · ")}
                </div>
              </div>
              {pending && canPair && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void roll(round.id, seats, !status.unset)}
                  style={{
                    ...(status.unset ? buttonStyle : ghostButtonStyle),
                    padding: status.unset ? "9px 14px" : ghostButtonStyle.padding,
                    fontSize: 12,
                    opacity: busy !== null ? 0.6 : 1,
                    whiteSpace: "nowrap",
                  }}
                >
                  {busy === round.id ? "Drawing…" : status.unset ? "Random pairings" : "Re-roll"}
                </button>
              )}
            </div>

            {!status.unset &&
              matches.map((m, mi) => (
                <div
                  key={mi}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr auto 1fr",
                    gap: 8,
                    alignItems: "center",
                    padding: "8px 0 0",
                    fontSize: 13,
                  }}
                >
                  <div>
                    {sideLabel(m.sideA, seats).map((n, i) => (
                      <div key={i} style={{ color: n === "Open seat" ? colors.muted : colors.text }}>
                        {n}
                      </div>
                    ))}
                  </div>
                  <span style={{ ...serifItalicStyle, color: colors.muted }}>vs</span>
                  <div style={{ textAlign: "right" }}>
                    {sideLabel(m.sideB, seats).map((n, i) => (
                      <div key={i} style={{ color: n === "Open seat" ? colors.muted : colors.text }}>
                        {n}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
          </div>
        );
      })}

      {error && <p style={{ color: colors.danger, fontSize: 13, marginTop: 12 }}>{error}</p>}
    </Card>
  );
}
