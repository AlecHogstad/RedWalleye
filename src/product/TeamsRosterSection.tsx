import { useEffect, useState, type FormEvent } from "react";
import {
  listTeams,
  createDefaultTeams,
  renameTeam,
  listEventPlayers,
  addEventPlayer,
  updateEventPlayer,
  removeEventPlayer,
  reinstateEventPlayer,
} from "./api";
import type { EventPlayer, EventRow, Team } from "./types";
import { Card, colors, inputStyle, labelStyle, buttonStyle, ghostButtonStyle, SectionTitle, actionStyle, smallButtonStyle } from "./ui";

// Wizard step 3 — Teams & roster on the event dashboard. Two captain teams
// (the engine is 2-team head-to-head; individual/N-team modes arrive with the
// stroke-play format), renameable while the event is a draft. The roster is
// optional pre-entry: most players arrive via the share link and claim these
// slots (O-92) — but the organizer can type names/handicaps now, assign teams,
// and remove anyone. Removal stays available after tee-off: a player with no
// scores is deleted, one who has scored is withdrawn (scores kept, out of
// standings and pairings) and can be reinstated.

export default function TeamsRosterSection({
  event,
  editable,
  onChanged,
}: {
  event: EventRow;
  editable: boolean;
  /** Called after any team or roster change, so the dashboard's readiness
   *  checklist and pairings stay current. */
  onChanged?: () => void;
}) {
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [players, setPlayers] = useState<EventPlayer[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Team rename
  const [editingTeam, setEditingTeam] = useState<string | null>(null);
  const [teamName, setTeamName] = useState("");

  // Add player form
  const [newName, setNewName] = useState("");
  const [newHcp, setNewHcp] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([listTeams(event.id), listEventPlayers(event.id)])
      .then(async ([t, p]) => {
        if (!active) return;
        // First visit on a fresh event: seed Team A / Team B.
        if (t.length === 0 && editable) {
          try {
            t = await createDefaultTeams(event.id);
            onChanged?.();
          } catch {
            /* non-fatal — renders team-less; next load retries */
          }
        }
        if (!active) return;
        setTeams(t);
        setPlayers(p);
      })
      .catch((err) => active && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      active = false;
    };
  }, [event.id, editable]);

  const saveTeamName = async (teamId: string) => {
    setBusy(true);
    setError(null);
    try {
      const updated = await renameTeam(teamId, teamName);
      setTeams((prev) => (prev ?? []).map((t) => (t.id === teamId ? updated : t)));
      setEditingTeam(null);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const addPlayer = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !newName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const hcp = newHcp.trim() === "" ? null : Number(newHcp);
      if (hcp !== null && (!Number.isFinite(hcp) || hcp < -10 || hcp > 54)) {
        throw new Error("Handicap must be a number between -10 and 54.");
      }
      const created = await addEventPlayer(event.id, newName, hcp);
      setPlayers((prev) => [...(prev ?? []), created]);
      setNewName("");
      setNewHcp("");
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const assign = async (playerId: string, teamId: string | null) => {
    setError(null);
    try {
      const updated = await updateEventPlayer(playerId, { teamId });
      setPlayers((prev) => (prev ?? []).map((p) => (p.id === playerId ? updated : p)));
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  /** The organizer's correction to a handicap (players enter their own when
   *  they join). Blank clears it; anything unreadable is left alone. */
  const saveHandicap = async (player: EventPlayer, raw: string) => {
    const text = raw.trim().replace(",", ".");
    const next = text === "" ? null : Number(text);
    if (next !== null && (!Number.isFinite(next) || next < -10 || next > 54)) {
      setError("Handicap must be a number between -10 and 54.");
      return;
    }
    if (next === (player.handicap ?? null)) return;
    setError(null);
    try {
      const updated = await updateEventPlayer(player.id, { handicap: next });
      setPlayers((prev) => (prev ?? []).map((p) => (p.id === player.id ? updated : p)));
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const remove = async (player: EventPlayer) => {
    if (
      !editable &&
      !window.confirm(
        `Remove ${player.name}? If they've entered scores they'll be withdrawn instead: scores are kept and you can reinstate them.`,
      )
    ) {
      return;
    }
    setError(null);
    try {
      const outcome = await removeEventPlayer(player.id);
      setPlayers((prev) =>
        outcome === "removed"
          ? (prev ?? []).filter((x) => x.id !== player.id)
          : (prev ?? []).map((x) => (x.id === player.id ? { ...x, status: "withdrawn" } : x)),
      );
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const reinstate = async (playerId: string) => {
    setError(null);
    try {
      const updated = await reinstateEventPlayer(playerId);
      setPlayers((prev) => (prev ?? []).map((p) => (p.id === playerId ? updated : p)));
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const active = (players ?? []).filter((p) => p.status === "active");
  const withdrawn = (players ?? []).filter((p) => p.status === "withdrawn");
  const canRemove = event.status !== "final";
  const countLabel =
    event.expected_players != null
      ? `${active.length} of ${event.expected_players}`
      : `${active.length}`;

  return (
    <>
      <Card>
        <SectionTitle>Teams</SectionTitle>
        {teams === null && !error && (
          <p style={{ color: colors.muted, fontSize: 14, margin: "10px 0 0" }}>Loading…</p>
        )}
        {teams?.map((team) => (
          <div
            key={team.id}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "10px 0 0",
            }}
          >
            {editingTeam === team.id ? (
              <form
                style={{ display: "flex", gap: 8, flex: 1 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveTeamName(team.id);
                }}
              >
                <input
                  style={{ ...inputStyle, flex: 1 }}
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  autoFocus
                  required
                />
                <button type="submit" disabled={busy} style={smallButtonStyle}>
                  Save
                </button>
                <button type="button" style={ghostButtonStyle} onClick={() => setEditingTeam(null)}>
                  Cancel
                </button>
              </form>
            ) : (
              <>
                <div style={{ fontSize: 16, fontWeight: 500 }}>
                  {team.name}{" "}
                  <span style={{ color: colors.muted, fontSize: 13 }}>
                    · {active.filter((p) => p.team_id === team.id).length} players
                  </span>
                </div>
                {editable && (
                  <button
                    type="button"
                    style={actionStyle}
                    onClick={() => {
                      setEditingTeam(team.id);
                      setTeamName(team.name);
                    }}
                  >
                    Rename
                  </button>
                )}
              </>
            )}
          </div>
        ))}
      </Card>

      <Card>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
          <SectionTitle>Roster</SectionTitle>
          <span style={{ color: colors.muted, fontSize: 13 }}>{countLabel} players</span>
        </div>
        <p style={{ color: colors.muted, fontSize: 13, lineHeight: 1.5, margin: "8px 0 0" }}>
          Add names now or just share the link. Players enter their own handicap when
          they join; you can correct it here.
        </p>

        {players !== null &&
          active.map((p) => (
            <div
              key={p.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "10px 0",
                borderBottom: `1px solid ${colors.border}`,
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis" }}>
                  {p.name}
                </div>
                <div style={{ color: colors.muted, fontSize: 12, marginTop: 1 }}>
                  {p.claimed_by ? "Joined" : "Not joined yet"}
                </div>
              </div>
              <input
                aria-label={`Handicap for ${p.name}`}
                key={`${p.id}:${p.handicap ?? ""}`}
                defaultValue={p.handicap ?? ""}
                placeholder="HCP"
                inputMode="decimal"
                disabled={!canRemove}
                onBlur={(e) => void saveHandicap(p, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                style={{
                  ...inputStyle,
                  width: 52,
                  padding: "8px 0",
                  fontSize: 14,
                  textAlign: "right",
                  borderBottomColor: colors.border,
                }}
              />
              <select
                aria-label={`Team for ${p.name}`}
                style={{ ...inputStyle, width: 104, padding: "8px 0", fontSize: 14, borderBottomColor: colors.border }}
                value={p.team_id ?? ""}
                disabled={!editable}
                onChange={(e) => void assign(p.id, e.target.value || null)}
              >
                <option value="">No team</option>
                {(teams ?? []).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              {canRemove && (
                <button
                  type="button"
                  onClick={() => void remove(p)}
                  style={{ ...actionStyle, color: colors.danger }}
                >
                  Remove
                </button>
              )}
            </div>
          ))}

        {withdrawn.map((p) => (
          <div
            key={p.id}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "10px 0",
              borderBottom: `1px solid ${colors.border}`,
            }}
          >
            <div style={{ flex: 1, minWidth: 0, color: colors.muted }}>
              <div style={{ fontSize: 14, fontWeight: 600, textDecoration: "line-through" }}>{p.name}</div>
              <div style={{ fontSize: 12, marginTop: 1 }}>Withdrawn · scores kept</div>
            </div>
            {canRemove && (
              <button
                type="button"
                onClick={() => void reinstate(p.id)}
                style={actionStyle}
              >
                Reinstate
              </button>
            )}
          </div>
        ))}

        {editable && (
          <form onSubmit={addPlayer}>
            <div style={{ display: "flex", gap: 10, alignItems: "flex-end" }}>
              <div style={{ flex: 1 }}>
                <label style={labelStyle} htmlFor="pl-name">Name</label>
                <input
                  id="pl-name"
                  style={inputStyle}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Mike"
                />
              </div>
              <div style={{ width: 90 }}>
                <label style={labelStyle} htmlFor="pl-hcp">HCP</label>
                <input
                  id="pl-hcp"
                  style={inputStyle}
                  value={newHcp}
                  onChange={(e) => setNewHcp(e.target.value)}
                  placeholder="12.4"
                  inputMode="decimal"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !newName.trim()}
                style={{ ...buttonStyle, opacity: busy || !newName.trim() ? 0.6 : 1 }}
              >
                Add
              </button>
            </div>
          </form>
        )}

        {error && <p style={{ color: colors.danger, fontSize: 13, marginTop: 12 }}>{error}</p>}
      </Card>
    </>
  );
}
