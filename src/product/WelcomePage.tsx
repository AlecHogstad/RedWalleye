import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "./AuthProvider";
import {
  Page,
  Card,
  colors,
  displayStyle,
  serifItalicStyle,
  inputStyle,
  labelStyle,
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

const STEPS: Array<[string, string]> = [
  ["Set it up", "Name the event, add your rounds and courses, list who's coming."],
  ["Share one link", "Everyone taps their name to join. No accounts, no app store."],
  ["Play", "One scorekeeper per group. Handicap strokes, matches and the leaderboard update live."],
];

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
    <Page>
      <p style={{ ...serifItalicStyle, color: colors.orange, fontSize: 15, margin: 0 }}>
        golf trip scoring
      </p>
      <h1 style={{ ...displayStyle, fontSize: 32, lineHeight: 1.1, margin: "4px 0 10px" }}>
        Run your golf trip from one link
      </h1>
      <p style={{ color: colors.muted, fontSize: 15, lineHeight: 1.55, margin: "0 0 20px" }}>
        Team matches that stay fair across every handicap, scored hole by hole on
        the course, with a leaderboard the whole group can watch.
      </p>

      <Card>
        <div style={{ ...displayStyle, fontSize: 18 }}>Running a trip?</div>
        <p style={{ color: colors.muted, fontSize: 14, lineHeight: 1.5, margin: "4px 0 14px" }}>
          Create the event, then send your group the link.
        </p>
        {organizer ? (
          <Link to="/app" style={{ textDecoration: "none" }}>
            <button type="button" style={{ ...buttonStyle, width: "100%" }}>
              Go to your events →
            </button>
          </Link>
        ) : (
          <>
            <Link to="/signup" style={{ textDecoration: "none" }}>
              <button type="button" style={{ ...buttonStyle, width: "100%" }}>
                Create an event
              </button>
            </Link>
            <p style={{ fontSize: 13, color: colors.muted, margin: "12px 0 0", textAlign: "center" }}>
              Already set one up?{" "}
              <Link to="/login" style={{ color: colors.accent, fontWeight: 600 }}>
                Sign in
              </Link>
            </p>
          </>
        )}
      </Card>

      <div style={{ marginTop: 12 }}>
        <Card>
          <div style={{ ...displayStyle, fontSize: 18 }}>Playing in one?</div>
          <p style={{ color: colors.muted, fontSize: 14, lineHeight: 1.5, margin: "4px 0 0" }}>
            Open the link your organizer sent, or type the event code here.
          </p>
          <form onSubmit={join}>
            <label style={labelStyle} htmlFor="welcome-code">
              Event code
            </label>
            <div style={{ display: "flex", gap: 10 }}>
              <input
                id="welcome-code"
                style={{ ...inputStyle, flex: 1, letterSpacing: "0.2em", textTransform: "uppercase" }}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="ABC123"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
              />
              <button
                type="submit"
                disabled={!clean}
                style={{ ...ghostButtonStyle, opacity: clean ? 1 : 0.5 }}
              >
                Join
              </button>
            </div>
          </form>
        </Card>
      </div>

      <h2 style={{ ...displayStyle, fontSize: 16, margin: "28px 0 4px" }}>How it works</h2>
      <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {STEPS.map(([title, body], i) => (
          <li
            key={title}
            style={{ display: "flex", gap: 14, padding: "12px 0", borderTop: i ? `1px solid ${colors.border}` : "none" }}
          >
            <span style={{ ...displayStyle, fontSize: 22, color: colors.orange, width: 22 }}>{i + 1}</span>
            <span>
              <span style={{ display: "block", fontWeight: 600, fontSize: 15 }}>{title}</span>
              <span style={{ display: "block", color: colors.muted, fontSize: 14, lineHeight: 1.5 }}>{body}</span>
            </span>
          </li>
        ))}
      </ol>
    </Page>
  );
}
