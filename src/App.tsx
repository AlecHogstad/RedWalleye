import { useEffect, useState } from "react";
import { Route, Routes, useLocation, Link } from "react-router-dom";
import HomePage from "./pages/HomePage";
import RoundsPage from "./pages/RoundsPage";
import MatchPage from "./pages/MatchPage";
import StartRoundPage from "./pages/StartRoundPage";
import MatchupsPage from "./pages/MatchupsPage";
import DraftPage from "./pages/DraftPage";
import SettingsHubPage from "./pages/SettingsHubPage";
import SettingsTeamsPage from "./pages/SettingsTeamsPage";
import SettingsPlayersPage from "./pages/SettingsPlayersPage";
import SettingsCoursesPage from "./pages/SettingsCoursesPage";
import SettingsDataPage from "./pages/SettingsDataPage";
import SettingsHouseRulesPage from "./pages/SettingsHouseRulesPage";
import SettingsResetPage from "./pages/SettingsResetPage";
import TickerPage from "./pages/TickerPage";
import PlayerPage from "./pages/PlayerPage";
import GpsDemoPage from "./pages/GpsDemoPage";
import {
  ScorePill,
  TournamentHeader,
  useRememberMatch,
  type MenuItem,
} from "./components/TournamentNav";
import { ConfirmProvider } from "./components/ConfirmDialog";
import { useStore } from "./store/store";
import { watchForUpdate } from "./sync/versionCheck";
import ProductApp from "./product/ProductApp";

/** Surfaces true once a newer build has been deployed so a stale device can
 *  refresh onto it — the whole group stays on one build. No-ops in dev. */
function useUpdateReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => watchForUpdate(() => setReady(true)), []);
  return ready;
}

/** Pine leads everywhere; the scorecard sits on the dusty-sky block. */
function themeFor(pathname: string): string {
  if (pathname.startsWith("/match/")) return "theme-blue";
  return "theme-green";
}

const MENU: MenuItem[] = [
  { label: "Board", to: "/" },
  { label: "Rounds", to: "/rounds" },
  { label: "Feed", to: "/ticker" },
  { label: "Settings", to: "/settings" },
];

/** Back link for interior screens (the ones a browse screen leads into). */
function interiorBack(pathname: string): { to: string; label: string } | null {
  if (pathname.startsWith("/match/")) return { to: "/rounds", label: "← Rounds" };
  if (pathname.startsWith("/start/")) return { to: "/rounds", label: "← Rounds" };
  if (pathname.startsWith("/matchups/")) return { to: "/rounds", label: "← Rounds" };
  if (pathname === "/draft") return { to: "/settings", label: "← Settings" };
  if (pathname === "/gps") return { to: "/settings", label: "← Settings" };
  if (pathname.startsWith("/player/")) return { to: "/", label: "← Board" };
  return null;
}

/** Scroll to top on every route change — phones keep the old position otherwise. */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export default function App() {
  const { pathname } = useLocation();
  const { syncStatus } = useStore();
  const updateReady = useUpdateReady();
  useRememberMatch();
  const back = interiorBack(pathname);
  // Browse screens carry the pinned score pill; interior screens don't, which
  // keeps steppers clear of accidental taps.
  const browse = back == null && !pathname.startsWith("/settings");

  // Product surface (organizer accounts) renders outside the v1 golf-club
  // shell. Kept after all hooks above so hook order is stable across routes.
  if (
    pathname.startsWith("/welcome") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/signup") ||
    pathname.startsWith("/app") ||
    pathname.startsWith("/j/") ||
    pathname.startsWith("/e/")
  ) {
    return <ProductApp />;
  }

  return (
    <ConfirmProvider>
    <ScrollToTop />
    <div className={`app ${themeFor(pathname)} ${browse ? "" : "no-tabs"}`}>
      {updateReady && (
        <button
          className="update-banner"
          onClick={() => window.location.reload()}
        >
          New version available. Tap to update
        </button>
      )}
      <TournamentHeader
        title="Hayward Invitational"
        back={
          back && (
            <Link className="topbar-back" to={back.to}>
              {back.label}
            </Link>
          )
        }
        status={
          syncStatus === "local" ? null : (
            <span className={`sync ${syncStatus}`}>
              {syncStatus === "online" ? "Live" : "Offline"}
            </span>
          )
        }
        items={MENU}
      />

      <main>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/rounds" element={<RoundsPage />} />
          <Route path="/start/:roundId" element={<StartRoundPage />} />
          <Route path="/matchups/:roundId" element={<MatchupsPage />} />
          <Route path="/draft" element={<DraftPage />} />
          <Route path="/match/:matchId" element={<MatchPage />} />
          <Route path="/settings" element={<SettingsHubPage />} />
          <Route path="/settings/teams" element={<SettingsTeamsPage />} />
          <Route path="/settings/players" element={<SettingsPlayersPage />} />
          <Route path="/settings/courses" element={<SettingsCoursesPage />} />
          <Route path="/settings/data" element={<SettingsDataPage />} />
          <Route path="/settings/house-rules" element={<SettingsHouseRulesPage />} />
          <Route path="/settings/reset" element={<SettingsResetPage />} />
          <Route path="/ticker" element={<TickerPage />} />
          <Route path="/player/:playerId" element={<PlayerPage />} />
          <Route path="/gps" element={<GpsDemoPage />} />
        </Routes>
      </main>

      {browse && <ScorePill />}
    </div>
    </ConfirmProvider>
  );
}
