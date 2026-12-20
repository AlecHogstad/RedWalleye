import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./AuthProvider";
import LoginPage from "./LoginPage";
import WelcomePage from "./WelcomePage";
import ProductHome from "./ProductHome";
import NewEventWizard from "./NewEventWizard";
import EventDashboard from "./EventDashboard";
import { CoursesPage, CourseEditorPage } from "./CoursesPage";
import JoinPage from "./JoinPage";
import V1TournamentApp from "./V1TournamentApp";
import { Page, colors } from "./ui";

// The product surface (organizer accounts) — its own router, rendered outside
// the v1 golf-club shell. Everything under /app requires a signed-in organizer;
// /login is the way in. AuthProvider wraps the whole thing so the session is
// shared across these routes.

function Loading() {
  return (
    <Page center>
      <p style={{ color: colors.muted, textAlign: "center" }}>Loading…</p>
    </Page>
  );
}

/** Gate: organizer screens need a real account. Visitors with no session —
 *  and joined players, whose session is anonymous — go to the front door when
 *  they simply wandered in, or to sign-in (which returns them) when they were
 *  headed somewhere specific. */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const { configured, loading, user } = useAuth();
  const location = useLocation();
  // Unconfigured → /login, which shows the "Connect Supabase" instructions
  // rather than spinning here forever.
  if (!configured) return <Navigate to="/login" replace />;
  if (loading) return <Loading />;
  if (!user || user.is_anonymous) {
    return location.pathname === "/app" ? (
      <Navigate to="/welcome" replace />
    ) : (
      <Navigate to="/login" replace state={{ from: location.pathname }} />
    );
  }
  return <>{children}</>;
}

export default function ProductApp() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/welcome" element={<WelcomePage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<LoginPage initialMode="up" />} />
        {/* Player join — deliberately NOT behind RequireAuth: players have no
            account; the page bootstraps an anonymous session itself. */}
        <Route path="/j/:code" element={<JoinPage />} />
        {/* Tournament view for joined players (anonymous sessions) AND the
            organizer — also public routing; RLS decides who sees the data. */}
        <Route path="/e/:eventId" element={<V1TournamentApp />} />
        <Route
          path="/app"
          element={
            <RequireAuth>
              <ProductHome />
            </RequireAuth>
          }
        />
        <Route
          path="/app/new"
          element={
            <RequireAuth>
              <NewEventWizard />
            </RequireAuth>
          }
        />
        <Route
          path="/app/event/:eventId"
          element={
            <RequireAuth>
              <EventDashboard />
            </RequireAuth>
          }
        />
        <Route
          path="/app/courses"
          element={
            <RequireAuth>
              <CoursesPage />
            </RequireAuth>
          }
        />
        <Route
          path="/app/courses/:courseId"
          element={
            <RequireAuth>
              <CourseEditorPage />
            </RequireAuth>
          }
        />
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Routes>
    </AuthProvider>
  );
}
