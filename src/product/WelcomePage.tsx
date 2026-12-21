import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "./AuthProvider";
import {
  Screen,
  Rings,
  colors,
  headlineStyle,
  answerStyle,
  capsStyle,
  inputStyle,
  buttonStyle,
  ghostButtonStyle,
} from "./ui";

// The front door. Two kinds of people arrive here and each gets one obvious
// next step: someone running a trip (→ account → new event) and someone who
// was handed a code instead of a link (→ the join screen). Players with a link
// or QR never see this page — the link drops them straight on /j/:code.

/** Event codes are 6 letters/digits; people type them with spaces, dashes and
 *  lower case, and sometimes paste the whole invite link. */
export function normalizeJoinCode(raw: string): string {
  const fromLink = raw.match(/\/j\/([A-Za-z0-9]+)/);
  return (fromLink ? fromLink[1] : raw).replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

const panelHeading = {
  fontWeight: 300,
  fontSize: 26,
  lineHeight: 1.05,
  letterSpacing: "-0.035em",
  margin: 0,
} as const;

export default function WelcomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const organizer = user && !user.is_anonymous;
  const clean = normalizeJoinCode(code);

  const join = (e: FormEvent) => {
    e.preventDefault();
    if (clean) navigate(`/j/${clean}`);
  };

  return (
    <Screen tone="pine">
      <Rings cy={310} />
      <div
        style={{
          position: "relative",
          padding: "26px 24px 16px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottom: `1px solid ${colors.darkLine}`,
        }}
      >
        <div style={{ ...capsStyle, fontSize: 12, letterSpacing: "0.24em" }}>Tournament Pass</div>
        {!organizer && (
          <Link to="/login" style={{ fontSize: 14, textDecoration: "none", color: colors.onDarkMuted }}>
            Sign in
          </Link>
        )}
      </div>

      <div style={{ position: "relative", flex: 1, padding: "56px 24px 48px", display: "flex", flexDirection: "column", gap: 22 }}>
        <h1 style={{ ...headlineStyle, fontSize: 54, color: "#9fb3a3" }}>
          Your trip,
          <br />
          scored
          <br />
          <span style={{ ...answerStyle, fontSize: "1.12em", color: colors.onDark }}>properly.</span>
        </h1>
        <p style={{ margin: 0, maxWidth: 290, fontSize: 15, lineHeight: 1.45, color: colors.onDarkMuted }}>
          Team matches that stay fair across every handicap, scored on the course, with a
          board the whole group can watch.
        </p>
      </div>

      <div
        style={{
          position: "relative",
          background: colors.surface,
          color: colors.text,
          padding: "26px 24px",
          display: "flex",
          flexDirection: "column",
          gap: 20,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h2 style={panelHeading}>Running a trip?</h2>
          {organizer ? (
            <Link to="/app" style={buttonStyle}>
              Go to your events
            </Link>
          ) : (
            <Link to="/signup" style={buttonStyle}>
              Create an event
            </Link>
          )}
        </div>

        <form
          onSubmit={join}
          style={{ borderTop: `1px solid ${colors.border}`, paddingTop: 18, display: "flex", flexDirection: "column", gap: 10 }}
        >
          <label htmlFor="welcome-code" style={panelHeading}>
            Playing in one?
          </label>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 14 }}>
            <input
              id="welcome-code"
              style={{ ...inputStyle, flex: 1, minWidth: 0, fontSize: 20, letterSpacing: "0.04em", textTransform: "uppercase" }}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Invite code"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
            />
            <button type="submit" disabled={!clean} style={{ ...ghostButtonStyle, opacity: clean ? 1 : 0.5 }}>
              Join
            </button>
          </div>
        </form>
      </div>
    </Screen>
  );
}
