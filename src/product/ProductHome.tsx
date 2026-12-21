import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "./AuthProvider";
import { listMyEvents } from "./api";
import type { EventRow } from "./types";
import {
  Screen,
  TopBar,
  StatusPill,
  buttonStyle,
  capsStyle,
  colors,
  headlineStyle,
  linkStyle,
} from "./ui";

// Organizer home: the landing after sign-in. Lists the events you own and the
// one action that starts a new one. A list, so the headline stays plain.

export default function ProductHome() {
  const { user, signOut } = useAuth();
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listMyEvents()
      .then((rows) => active && setEvents(rows))
      .catch((err) => active && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      active = false;
    };
  }, []);

  return (
    <Screen>
      <TopBar
        right={
          <button
            type="button"
            onClick={() => void signOut()}
            style={{ ...linkStyle, ...capsStyle, textDecoration: "none" }}
          >
            Sign out
          </button>
        }
      />
      <div style={{ padding: "20px 24px 40px", display: "flex", flexDirection: "column", flex: 1 }}>
        <h1 style={headlineStyle}>Your events</h1>
        <p style={{ color: colors.muted, fontSize: 13, margin: "12px 0 28px" }}>{user?.email}</p>

        {error && <p style={{ color: colors.danger, fontSize: 13 }}>{error}</p>}
        {events === null && !error && (
          <p style={{ color: colors.muted, fontSize: 14 }}>Loading…</p>
        )}
        {events !== null && events.length === 0 && (
          <p style={{ color: colors.muted, fontSize: 15, lineHeight: 1.5, margin: "0 0 8px" }}>
            No events yet. Start one and you get an invite link to send to the group.
          </p>
        )}
        {events !== null && events.length > 0 && (
          <div style={{ borderBottom: `1px solid ${colors.border}` }}>
            {events.map((ev) => (
              <Link
                key={ev.id}
                to={`/app/event/${ev.id}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "18px 0",
                  borderTop: `1px solid ${colors.border}`,
                  textDecoration: "none",
                  color: colors.text,
                }}
              >
                <span style={{ fontSize: 20, fontWeight: 400, letterSpacing: "-0.02em" }}>
                  {ev.name}
                </span>
                <StatusPill status={ev.status} />
              </Link>
            ))}
          </div>
        )}

        <Link to="/app/new" style={{ ...buttonStyle, width: "100%", marginTop: 28 }}>
          New event
        </Link>
        <Link
          to="/app/courses"
          style={{ ...linkStyle, alignSelf: "center", marginTop: 20 }}
        >
          Courses and scorecards
        </Link>
      </div>
    </Screen>
  );
}
