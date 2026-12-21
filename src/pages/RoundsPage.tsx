import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FORMAT_LABELS, FORMAT_RULE_SECTIONS, type HouseRules, type Match, type Player, type Round, type Side } from "../types";
import { isScrambleFieldMatch, type ScoringContext } from "../scoring/engine";
import { computeStandings } from "../scoring/standings";
import { matchStateFor, placementPointsFor } from "../scoring/formats";
import { useConfirm } from "../components/ConfirmDialog";
import { usePlayerMap, useRoundContexts, useStore } from "../store/store";
import { ROUND_DEFAULTS } from "../data/seed";
import { CheckFlag } from "../components/CheckFlag";
import { RulesArt } from "../components/RulesArt";

function sideNames(side: Side, players: ReturnType<typeof usePlayerMap>): string {
  return side.playerIds
    .map((id) => players[id]?.name ?? "?")
    .join(" / ");
}

/** Format a points total, showing a half as .5 (e.g. 1.5) and whole otherwise. */
function fmtPts(p: number): string {
  return p % 1 === 0 ? String(p) : p.toFixed(1);
}

/** Points with a proper ½ for the stamp ("8½"). */
function fmtHalf(n: number): string {
  const whole = Math.floor(n);
  const half = n - whole >= 0.5;
  if (whole === 0 && half) return "½";
  return `${whole}${half ? "½" : ""}`;
}

/** The expected venue name for a round that hasn't been started yet,
 *  or "" when its default course isn't on this device. */
function pendingVenue(
  roundId: string,
  courses: { id: string; name: string }[],
): string {
  const def = ROUND_DEFAULTS[roundId];
  const course = def && courses.find((c) => c.id === def.courseId);
  return course ? course.name : "";
}

export default function RoundsPage() {
  const { state, finishRound, reopenRound } = useStore();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const players = usePlayerMap();
  const contexts = useRoundContexts();
  const teamMap = useMemo(
    () => Object.fromEntries(state.teams.map((t) => [t.id, t])),
    [state.teams],
  );

  const anyActive = state.rounds.some((r) => r.status === "active");
  const [rulesRoundId, setRulesRoundId] = useState<string | null>(null);
  // The round being played is open; the others are one-line rows until
  // tapped. With nothing in play, the next round to start is the open one.
  const focusId =
    state.rounds.find((r) => r.status === "active")?.id ??
    state.rounds.find((r) => r.status === "pending")?.id ??
    null;
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const isOpen = (id: string) => toggled[id] ?? id === focusId;
  const rulesRound = rulesRoundId
    ? state.rounds.find((r) => r.id === rulesRoundId)
    : null;

  const confirmFinish = async (round: Round) => {
    const matches = state.matches.filter((m) => m.roundId === round.id);
    const incomplete = matches.filter(
      (m) => !matchStateFor(m, state.players, contexts[round.id], state.houseRules).complete,
    ).length;
    const ok = await confirm({
      title: `Finish ${round.name}?`,
      message: "This unlocks the other rounds.",
      detail: incomplete > 0 ? `${incomplete} match(es) aren't finished.` : undefined,
      confirmLabel: "Finish round",
    });
    if (ok) finishRound(round.id);
  };

  return (
    <div className="rounds-page">
      <header className="page-head">
        <h1 className="headline">Rounds</h1>
      </header>
      {state.rounds.map((round) => {
        const matches = state.matches.filter((m) => m.roundId === round.id);
        const ctx = contexts[round.id];
        const locked = round.status === "pending" && anyActive;
        const startable = round.status === "pending" && !anyActive;

        // The verdict stamp for a finished round — winner's color, or ink on
        // a split. Per-round totals come from computeStandings scoped to just
        // this round's matches.
        let verdict: string | null = null;
        if (round.status === "final") {
          const table = computeStandings(matches, state.players, { [round.id]: ctx }, state.houseRules);
          const a = table.find((t) => t.teamId === "tA")?.points ?? 0;
          const b = table.find((t) => t.teamId === "tB")?.points ?? 0;
          const winner = a > b ? teamMap.tA : b > a ? teamMap.tB : null;
          const score = `${fmtHalf(Math.max(a, b))}–${fmtHalf(Math.min(a, b))}`;
          verdict = winner ? `${winner.name} won ${score}` : `Split ${score}`;
        }
        const open = isOpen(round.id);
        const venue =
          round.status !== "pending"
            ? `${ctx.course.name}${ctx.tee ? ` · ${ctx.tee.name} tees` : ""}`
            : pendingVenue(round.id, state.courses);
        const statusText =
          round.status === "active"
            ? "In play"
            : round.status === "final"
              ? verdict
              : locked
                ? "Locked"
                : "Up next";

        return (
          <section
            className={`round ${round.status} ${open ? "open" : ""}`}
            key={round.id}
          >
            <button
              type="button"
              className="round-row"
              aria-expanded={open}
              onClick={() => setToggled((t) => ({ ...t, [round.id]: !open }))}
            >
              <span className="round-row-text">
                <span className="round-row-title">
                  {round.name} · {FORMAT_LABELS[round.format]}
                </span>
                {venue && <span className="round-row-venue">{venue}</span>}
              </span>
              <span className="round-row-status">{statusText}</span>
              <span className="round-row-chev" aria-hidden="true">
                {open ? "−" : "+"}
              </span>
            </button>

            {open && (
              <div className="round-body">
                <div className="round-matches">
                  {matches.map((m) => (
                    <MatchRow
                      key={m.id}
                      match={m}
                      roundMatches={matches}
                      players={players}
                      playerList={state.players}
                      teamMap={teamMap}
                      ctx={ctx}
                      houseRules={state.houseRules}
                      clickable={round.status !== "pending"}
                    />
                  ))}
                </div>

                {(round.status === "pending" ||
                  startable ||
                  round.status === "active" ||
                  (round.status === "final" && !anyActive)) && (
                  <div className="round-card-foot">
                    {round.status === "pending" && (
                      <button
                        className="btn ghost"
                        onClick={() => navigate(`/matchups/${round.id}`)}
                      >
                        Set matchups
                      </button>
                    )}
                    {startable && (
                      <button className="btn" onClick={() => navigate(`/start/${round.id}`)}>
                        Start {round.name}
                      </button>
                    )}
                    {round.status === "active" && (
                      <button className="btn ghost" onClick={() => confirmFinish(round)}>
                        Finish {round.name}
                      </button>
                    )}
                    {round.status === "final" && !anyActive && (
                      <p className="hint center" style={{ padding: 0 }}>
                        Round is final.{" "}
                        <button className="linklike" onClick={() => reopenRound(round.id)}>
                          Reopen
                        </button>{" "}
                        if something needs fixing.
                      </p>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  className="linklike round-scoring-link"
                  onClick={() => setRulesRoundId(round.id)}
                >
                  How this round is scored
                </button>
              </div>
            )}
          </section>
        );
      })}

      {rulesRound && (
        <>
          <button
            type="button"
            className="sheet-backdrop"
            aria-label="Dismiss"
            onClick={() => setRulesRoundId(null)}
          />
          <div
            className="bottom-sheet rules-sheet"
            role="dialog"
            aria-labelledby="scoring-sheet-title"
          >
            <div className="rules-sheet-body">
              <div className="rules-sheet-content">
                <RulesArt format={rulesRound.format} className="rules-art" />
                <h3 id="scoring-sheet-title" className="bottom-sheet-title">
                  {rulesRound.name}: {FORMAT_LABELS[rulesRound.format]}
                </h3>
                <div className="rules-sections">
                  {FORMAT_RULE_SECTIONS[rulesRound.format].map((s) => (
                    <div className="rules-section" key={s.label}>
                      <span className="rules-section-label">{s.label}</span>
                      <p className="rules-section-text">{s.text}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn ghost bottom-sheet-skip"
              onClick={() => setRulesRoundId(null)}
            >
              Got it
            </button>
          </div>
        </>
      )}

      <p className="hint center">
        One person starts each round (that's when the course and tees get picked).
        Scores sync live to every phone.
      </p>
    </div>
  );
}

function MatchRow({
  match,
  roundMatches,
  players,
  playerList,
  teamMap,
  ctx,
  houseRules,
  clickable,
}: {
  match: Match;
  roundMatches: Match[];
  players: ReturnType<typeof usePlayerMap>;
  playerList: Player[];
  teamMap: Record<string, { name: string; color: string }>;
  ctx: ScoringContext;
  houseRules: HouseRules | undefined;
  clickable: boolean;
}) {
  const st = useMemo(
    () => matchStateFor(match, playerList, ctx, houseRules),
    [match, playerList, ctx, houseRules],
  );

  const field = isScrambleFieldMatch(match);
  const colorA = teamMap[match.sideA.teamId]?.color;
  const colorB = teamMap[match.sideB.teamId]?.color;
  const placementPts = field ? placementPointsFor(match, roundMatches, ctx, houseRules) : null;
  const leadColor =
    st.leader === "A" ? colorA : st.leader === "B" ? colorB : undefined;

  const body = field ? (
    <div className="sides">
      <div className="side a" style={{ flex: 1 }}>
        <div className="row" style={{ gap: 6 }}>
          <span className="dot" style={{ background: colorA }} />
          <span className="names">{sideNames(match.sideA, players)}</span>
        </div>
      </div>
      <div className="status">
        <div className="result" style={{ color: colorA }}>
          {st.thru === 0 ? "—" : st.overall.resultText.replace(/ thru.*/, "")}
        </div>
        <div className="lead">
          {st.thru === 0 ? (
            "not started"
          ) : (
            <>
              {st.complete && <CheckFlag size={10} />}{" "}
              {placementPts != null
                ? `${fmtPts(placementPts)} pts · final`
                : st.complete
                  ? "18 holes · final"
                  : `thru ${st.thru}`}
            </>
          )}
        </div>
      </div>
    </div>
  ) : (
    <div className="sides">
      <div className="side a">
        <div className="row" style={{ gap: 6 }}>
          <span className="dot" style={{ background: colorA }} />
          <span className="names">{sideNames(match.sideA, players)}</span>
        </div>
      </div>
      <div className="status">
        <div className="result" style={{ color: leadColor }}>
          {st.thru === 0 ? "—" : st.overall.resultText.replace(/ thru.*/, "")}
        </div>
        <div className="lead">
          {st.thru === 0 ? (
            "not started"
          ) : (
            <>
              {st.complete && <CheckFlag size={10} />} {fmtPts(st.points.a)}–
              {fmtPts(st.points.b)} pts · {st.complete ? "final" : `thru ${st.thru}`}
            </>
          )}
        </div>
      </div>
      <div className="side b">
        <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
          <span className="names">{sideNames(match.sideB, players)}</span>
          <span className="dot" style={{ background: colorB }} />
        </div>
      </div>
    </div>
  );

  if (!clickable) {
    return <div className={`match ${st.complete ? "won" : ""}`}>{body}</div>;
  }
  return (
    <Link className={`match ${st.complete ? "won" : ""}`} to={`/match/${match.id}`}>
      {body}
    </Link>
  );
}
