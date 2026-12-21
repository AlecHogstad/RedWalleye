import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { matchStateFor } from "../scoring/formats";
import { useRoundContexts, useStore } from "../store/store";

/** One destination in the full-screen menu. `href` leaves the tournament
 *  router (e.g. back to the organizer's event setup). */
export interface MenuItem {
  label: string;
  to?: string;
  href?: string;
}

const LAST_MATCH_KEY = "rw.lastMatch";

/** Remembers the match this phone last had open, so the score pill can go
 *  straight back to it. Call once from the shell. */
export function useRememberMatch(): void {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!pathname.startsWith("/match/")) return;
    try {
      localStorage.setItem(LAST_MATCH_KEY, pathname.slice("/match/".length));
    } catch {
      // Private mode: the pill falls back to the rounds list.
    }
  }, [pathname]);
}

/** Where "score" should take this phone right now, or null when no round is
 *  being played. */
export function useScoreTarget(): { to: string; label: string } | null {
  const { state } = useStore();
  const contexts = useRoundContexts();
  const { pathname } = useLocation();
  return useMemo(() => {
    const round = state.rounds.find((r) => r.status === "active");
    if (!round) return null;
    let lastId: string | null = null;
    try {
      lastId = localStorage.getItem(LAST_MATCH_KEY);
    } catch {
      lastId = null;
    }
    const match = state.matches.find((m) => m.id === lastId && m.roundId === round.id);
    if (!match) return { to: "/rounds", label: `Score ${round.name}` };
    const st = matchStateFor(match, state.players, contexts[round.id], state.houseRules);
    if (st.complete || st.thru >= 18) return { to: `/match/${match.id}`, label: "Open your match" };
    return { to: `/match/${match.id}`, label: `Score hole ${st.thru + 1}` };
    // pathname: re-read the remembered match after leaving a scorecard.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.rounds, state.matches, state.players, state.houseRules, contexts, pathname]);
}

/** The header: event name on the left (or a back link on interior screens),
 *  live status, and the Menu button. Replaces the bottom tab bar, which
 *  stacked on top of the browser's own toolbar on phones. */
export function TournamentHeader({
  title,
  back,
  status,
  items,
  secondary = [],
}: {
  title: string;
  back: ReactNode | null;
  status: ReactNode;
  items: MenuItem[];
  secondary?: MenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const score = useScoreTarget();

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open]);

  const isCurrent = (to?: string) =>
    to != null && (to === "/" ? pathname === "/" : pathname.startsWith(to));

  const renderItem = (item: MenuItem, className: string) =>
    item.to != null ? (
      <Link
        key={item.label}
        className={`${className} ${isCurrent(item.to) ? "current" : ""}`}
        to={item.to}
        onClick={() => setOpen(false)}
      >
        {item.label}
      </Link>
    ) : (
      <a key={item.label} className={className} href={item.href}>
        {item.label}
      </a>
    );

  return (
    <>
      <header className="topbar">
        {back ?? <span className="wordmark">{title}</span>}
        <span className="spacer" />
        {status}
        <button
          type="button"
          className="menu-btn"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          Menu
        </button>
      </header>

      {open && (
        <div className="menu-screen" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="menu-top">
            <span className="wordmark">{title}</span>
            <span className="spacer" />
            <button type="button" className="menu-btn" autoFocus onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
          <nav className="menu-links">{items.map((i) => renderItem(i, "menu-link"))}</nav>
          {secondary.length > 0 && (
            <div className="menu-secondary">
              {secondary.map((i) => renderItem(i, "menu-sub"))}
            </div>
          )}
          {score && (
            <Link className="score-pill in-menu" to={score.to} onClick={() => setOpen(false)}>
              {score.label}
              <span aria-hidden="true">→</span>
            </Link>
          )}
        </div>
      )}
    </>
  );
}

/** The pinned way back to scoring, shown on the browse screens while a round
 *  is being played. */
export function ScorePill() {
  const score = useScoreTarget();
  if (!score) return null;
  return (
    <Link className="score-pill pinned" to={score.to}>
      {score.label}
      <span aria-hidden="true">→</span>
    </Link>
  );
}
