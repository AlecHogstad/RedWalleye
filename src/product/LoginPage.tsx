import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "./AuthProvider";
import {
  Page,
  Screen,
  TopBar,
  Card,
  colors,
  displayStyle,
  headlineStyle,
  inputStyle,
  labelStyle,
  buttonStyle,
  linkStyle,
} from "./ui";

// Organizer auth screen: sign in and sign up share one form. Plain headlines
// here: these are forms, so no italic (see the rule in ui.tsx).

export default function LoginPage({ initialMode = "in" }: { initialMode?: "in" | "up" }) {
  const { configured, loading, user, signUp, signIn } = useAuth();
  const [mode, setMode] = useState<"in" | "up">(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;

  if (!configured) {
    return (
      <Page center maxWidth={400}>
        <Card>
          <h1 style={{ ...displayStyle, fontSize: 20, margin: 0 }}>Connect Supabase</h1>
          <p style={{ color: colors.muted, fontSize: 14, lineHeight: 1.6 }}>
            Copy <code>.env.example</code> to <code>.env.local</code>, fill in your
            project's <code>VITE_SUPABASE_URL</code> and{" "}
            <code>VITE_SUPABASE_ANON_KEY</code>, then restart <code>npm run dev</code>.
          </p>
        </Card>
      </Page>
    );
  }
  if (loading) {
    return (
      <Page center maxWidth={400}>
        <p style={{ color: colors.muted, textAlign: "center" }}>Loading…</p>
      </Page>
    );
  }
  // Signed in already → into the product. The home screen owns sign-out.
  // A joined player's anonymous session is not an organizer account — they
  // still see the form. A brand-new organizer lands on the wizard, not an
  // empty list.
  if (user && !user.is_anonymous) {
    return <Navigate to={from ?? (mode === "up" ? "/app/new" : "/app")} replace />;
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const res =
      mode === "up" ? await signUp(email, password, name || undefined) : await signIn(email, password);
    setBusy(false);
    if (res.error) setError(res.error);
    else if (mode === "up")
      setNotice("Check your email — tap the link we sent to confirm your address, then sign in here.");
  };

  return (
    <Screen>
      <TopBar back={{ to: "/welcome", label: "Back" }} right="Tournament Pass" />
      <div style={{ padding: "40px 24px 24px", display: "flex", flexDirection: "column", gap: 20, flex: 1 }}>
        <h1 style={headlineStyle}>
          {mode === "in" ? (
            "Welcome back"
          ) : (
            <>
              Create your
              <br />
              account
            </>
          )}
        </h1>
        <p style={{ margin: 0, color: colors.muted, fontSize: 15, lineHeight: 1.45 }}>
          {mode === "in"
            ? "Sign in to run your events."
            : "Free. You'll set up your first event next."}
        </p>

        <form onSubmit={submit} style={{ display: "flex", flexDirection: "column" }}>
          {mode === "up" && (
            <>
              <label style={{ ...labelStyle, marginTop: 0 }} htmlFor="name">Name</label>
              <input id="name" style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="Alec" />
            </>
          )}
          <label style={{ ...labelStyle, marginTop: mode === "up" ? 20 : 0 }} htmlFor="email">Email</label>
          <input id="email" style={inputStyle} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          <label style={labelStyle} htmlFor="password">Password</label>
          <input id="password" style={inputStyle} type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={mode === "up" ? "At least 6 characters" : "Your password"} />

          {error && <p role="alert" style={{ color: colors.danger, fontSize: 14, margin: "14px 0 0" }}>{error}</p>}
          {notice && <p style={{ color: colors.good, fontSize: 14, fontWeight: 500, margin: "14px 0 0" }}>{notice}</p>}

          <button
            style={{ ...buttonStyle, width: "100%", marginTop: 24, opacity: busy ? 0.6 : 1 }}
            disabled={busy}
            type="submit"
          >
            {busy ? "…" : mode === "in" ? "Sign in" : "Create account"}
          </button>
        </form>

        <button
          onClick={() => {
            setMode(mode === "in" ? "up" : "in");
            setError(null);
            setNotice(null);
          }}
          style={{ ...linkStyle, alignSelf: "center" }}
        >
          {mode === "in" ? "Need an account? Create one" : "Have an account? Sign in"}
        </button>

        <p
          style={{
            margin: "auto 0 0",
            paddingTop: 16,
            borderTop: `1px solid ${colors.border}`,
            fontSize: 13,
            lineHeight: 1.45,
            color: colors.muted,
          }}
        >
          Just playing? You don't need an account. Open the invite link your organizer sent.
        </p>
      </div>
    </Screen>
  );
}
