import { useMemo } from "react";
import { Link } from "react-router-dom";
import { computePlayerTotals, formatStrokesToPar, type RoundTotals } from "../scoring/engine";
import { computeStandings } from "../scoring/standings";
import { draftHasRosters, teamRosterIds, type DraftTeam } from "../store/draft";
import { rosterOf } from "../store/roster";
import { useRoundContexts, useStore } from "../store/store";
import type { Player, Team } from "../types";

function cumulativeToPar(
  byRound: Record<string, RoundTotals | null>,
  rounds: { id: string }[],
): { toPar: number; grossToPar: number; thru: number } | null {
  let toPar = 0;
  let grossToPar = 0;
  let thru = 0;
  let any = false;
  for (const r of rounds) {
    const t = byRound[r.id];
    if (!t) continue;
    toPar += t.toPar;
    // Gross-to-par: net-to-par plus the handicap strokes given back (gross − net).
    grossToPar += t.toPar + (t.gross - t.net);
    thru += t.thru;
    any = true;
  }
  return any ? { toPar, grossToPar, thru } : null;
}

/** Leaderboard: team standings on top, all 16 players with per-round
 *  gross & net below. */
export default function HomePage() {
  const { state } = useStore();
  const contexts = useRoundContexts();
  const teamMap = useMemo(
    () => Object.fromEntries(state.teams.map((t) => [t.id, t])),
    [state.teams],
  );
  const playerMap = useMemo(
    () => Object.fromEntries(state.players.map((p) => [p.id, p])),
    [state.players],
  );
  const showTeamRosters = draftHasRosters(state);

  const playerRows = useMemo((): { player: Player; team: Team | null }[] => {
    const rows: { player: Player; team: Team | null }[] = [];
    const placed = new Set<string>();

    for (const team of state.teams) {
      const ids = showTeamRosters
        ? teamRosterIds(state, team.id as DraftTeam)
        : rosterOf(state, team.id);
      for (const id of ids) {
        const player = playerMap[id];
        if (!player) continue;
        placed.add(id);
        rows.push({ player, team });
      }
    }

    // Mid-draft: keep undrafted golfers visible below the two rosters.
    if (showTeamRosters && state.draft?.status === "active") {
      for (const player of state.players) {
        if (!placed.has(player.id)) rows.push({ player, team: null });
      }
    }

    return rows;
  }, [showTeamRosters, state.teams, state.players, state.draft, playerMap]);

  const standings = useMemo(
    () => computeStandings(state.matches, state.players, contexts),
    [state.matches, state.players, contexts],
  );

  // Individual stats only make sense where everyone plays their own ball —
  // scramble rounds (one team ball) are left out of the player table.
  const statRounds = useMemo(
    () => state.rounds.filter((r) => r.format !== "scramble"),
    [state.rounds],
  );

  // player id -> per-round totals
  const totals = useMemo(() => {
    const byPlayer: Record<string, Record<string, RoundTotals | null>> = {};
    for (const p of state.players) {
      byPlayer[p.id] = {};
      for (const r of statRounds) {
        const match = state.matches.find(
          (m) =>
            m.roundId === r.id &&
            (m.sideA.playerIds.includes(p.id) || m.sideB.playerIds.includes(p.id)),
        );
        byPlayer[p.id][r.id] = match
          ? computePlayerTotals(match, p.id, state.players, contexts[r.id])
          : null;
      }
    }
    return byPlayer;
  }, [state.players, statRounds, state.matches, contexts]);

  const playerCols = useMemo(() => {
    type Col = { kind: "round"; roundId: string; label: string } | { kind: "cum" };
    const cols: Col[] = statRounds.map((r) => ({
      kind: "round",
      roundId: r.id,
      label: r.name.replace("Round ", "R"),
    }));
    cols.push({ kind: "cum" });
    return cols;
  }, [statRounds]);

  const tableGrid = {
    gridTemplateColumns: `1fr ${playerCols.map((c) => (c.kind === "cum" ? "52px" : "64px")).join(" ")}`,
  };

  const renderCumCell = (byRound: Record<string, RoundTotals | null>) => {
    const cum = cumulativeToPar(byRound, statRounds);
    return (
      <span key="cum" className="pr-cell">
        {cum ? (
          <>
            <b>{formatStrokesToPar(cum.toPar)}</b>
            <span className="pr-gross">
              {formatStrokesToPar(cum.grossToPar)}
              {cum.thru < statRounds.length * 18 ? ` ·${cum.thru}` : ""}
            </span>
          </>
        ) : (
          <span className="pr-empty">—</span>
        )}
      </span>
    );
  };

  const fmtPts = (p: number) => (p % 1 === 0 ? String(p) : p.toFixed(1));
  const [first, second] = standings;
  const gap = first && second ? first.points - second.points : 0;
  const started = standings.some((s) => s.matchesPlayed + s.matchesComplete > 0);
  const allFinal =
    state.rounds.length > 0 && state.rounds.every((r) => r.status === "final");
  const leaderName = first ? (teamMap[first.teamId]?.name ?? first.teamId) : "";

  return (
    <>
      <section className="board-band">
        <p className="caps-label">
          {allFinal ? "Final" : started ? "Standings" : "Before the first tee"}
        </p>
        {/* The one italic on this screen: the margin, which is the answer. */}
        <h1 className="headline">
          {!started ? (
            "Nothing scored yet"
          ) : gap === 0 ? (
            <>
              All <span className="answer">square</span>
            </>
          ) : (
            <>
              {leaderName} {allFinal ? "won" : "leads"} by{" "}
              <span className="answer">{fmtPts(gap)}</span>
            </>
          )}
        </h1>
        <div className="board-teams">
          {standings.map((s) => {
            const team = teamMap[s.teamId];
            return (
              <div key={s.teamId} className="board-team">
                <span className="board-pts">{fmtPts(s.points)}</span>
                <span className="board-team-name">
                  <span className="dot ring" style={{ background: team?.color }} />
                  {team?.name ?? s.teamId}
                </span>
                <span className="board-team-meta">
                  {s.matchesComplete} final · {s.matchesPlayed} in play
                </span>
              </div>
            );
          })}
        </div>
        <p className="board-note">
          Every match is three bets: front nine, back nine and the 18. 12
          points a round, 36 on the trip.
        </p>
      </section>

      <section className="section">
        <h2>Players</h2>
        <div className="card">
          <div className="ptable-row ptable-head" style={tableGrid}>
            <span>Player</span>
            {playerCols.map((col) =>
              col.kind === "round" ? (
                <span key={col.roundId} className="pr-cell">
                  {col.label}
                </span>
              ) : (
                <span key="cum" className="pr-cell">
                  ±
                </span>
              ),
            )}
          </div>
          {playerRows.map(({ player: p, team }) => {
            const playerTotals = totals[p.id] ?? {};
            return (
                <div className="ptable-row" key={p.id} style={tableGrid}>
                  <Link className="pt-name" to={`/player/${p.id}`}>
                    {team ? (
                      <span className="dot" style={{ background: team.color }} />
                    ) : (
                      <span className="dot" style={{ background: "transparent" }} />
                    )}
                    {p.name}
                  </Link>
                  {playerCols.map((col) => {
                    if (col.kind === "cum") return renderCumCell(playerTotals);
                    const t = playerTotals[col.roundId];
                    return (
                      <span key={col.roundId} className="pr-cell">
                        {t ? (
                          <>
                            <b>{t.net}</b>
                            <span className="pr-gross">
                              {t.gross}
                              {t.thru < 18 ? ` ·${t.thru}` : ""}
                            </span>
                          </>
                        ) : (
                          <span className="pr-empty">—</span>
                        )}
                      </span>
                    );
                  })}
                </div>
            );
          })}
        </div>
        <p className="hint">
          Big number = net, small = gross (·n = thru n holes). ± = cumulative
          net to par, small = gross to par, across individual-ball rounds. The
          scramble round isn't shown — one team ball, no individual scores.
          {showTeamRosters && (
            <>
              {" "}
              Teams reflect the captain draft.
            </>
          )}
        </p>
      </section>
    </>
  );
}
